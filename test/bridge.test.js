const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac, randomBytes } = require("node:crypto");
const WebSocket = require("ws");
const withClient = require("./client");
const serverFile=process.env.PACKAGED_SERVER || "server.js";
const cliFile=require("node:path").join(require("node:path").dirname(serverFile),"download-model.js");

const connect = (port, origin = "moz-extension://abcd-1234") =>
  new WebSocket("ws://127.0.0.1:" + port + "/bridge", { origin });
async function next(ws) {
  const [data] = await once(ws, "message", {
    signal: AbortSignal.timeout(3000),
  });
  return JSON.parse(data);
}
async function pair(port, key, invalid = false) {
  const ws = connect(port);
  const { challenge } = await next(ws);
  const nonce = randomBytes(32).toString("hex");
  const sign = (role) =>
    createHmac("sha256", Buffer.from(key, "hex"))
      .update(role + ":" + challenge + nonce)
      .digest("hex");
  ws.send(JSON.stringify({ nonce, proof: sign("browser") }));
  if (invalid) {
    assert.equal((await once(ws, "close"))[0], 1008);
    return;
  }
  assert.equal((await next(ws)).proof, sign("server"));
  return ws;
}

test("MCP schema rejects code, extra arguments, invalid tabs and unsafe schemes", () =>
  withClient(async ({ rpc, call }) => {
    const { tools } = await rpc("tools/list");
    assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
    for (const [name, args] of [
      ["download_model", {url:"https://example.org/3d-models/"+"a".repeat(32)}],
      ["download_model", {url:"https://sketchfab.com/3d-models/"+"a".repeat(32),filename:"../file"}],
      ["evaluate", {}],
      ["tabs_list", { unexpected: true }],
      ["click", { tabId: -1 }],
      ["navigate", { tabId: 1, url: "file:///test" }],
    ]) {
      assert.match(
        (await call(name, args)).content[0].text,
        /invalid arguments/,
      );
    }
    assert.match((await call("tabs_list", {})).content[0].text, /pair/);
  }));
test("ordinary web origins and incorrect proofs are rejected", () =>
  withClient(async ({ port }) => {
    const ws = connect(port, "https://example.org");
    await assert.rejects(once(ws, "open"), /401|403/);
    await pair(port, "0".repeat(64), true);
  }));
test("exclusive session, reply correlation, cancellation, disconnect", () =>
  withClient(async ({ port, key, call, cancel }) => {
    const ws = await pair(port, key);
    const other = connect(port);
    assert.equal((await once(other, "close"))[0], 1008);
    const result = call("tabs_list", {});
    const cmd = await next(ws);
    ws.send(JSON.stringify({ id: "unrelated", result: "wrong" }));
    ws.send(JSON.stringify({ id: cmd.id, result: [] }));
    assert.equal((await result).content[0].text, "[]");
    const queued = call("tabs_list", {});
    const active = await next(ws);
    cancel();
    assert.equal((await next(ws)).cancel, active.id);
    assert.match((await queued).content[0].text, /cancelled/);
    const pending = call("tabs_list", {});
    await next(ws);
    ws.close();
    assert.match((await pending).content[0].text, /disconnected/);
  }));

for (const profile of ["Firefox", "LibreWolf"])
test(profile + " shares all tools with another MCP client", async () => {
  const {spawn}=require("node:child_process");
  const {createInterface}=require("node:readline");
  const prev=process.env.GECKO_MCP_PROFILE;
  process.env.GECKO_MCP_PROFILE=profile;
  try {
    await withClient(async ({port,key,call})=>{
      const ws=await pair(port,key);
      const child=spawn(process.execPath,[serverFile],{windowsHide:true,env:{
        ...process.env,GECKO_MCP_PORT:String(port),GECKO_MCP_KEY:key
      }});
      const lines=createInterface({input:child.stdout});
      const rpc=async(method,params={})=>{
        child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:1,method,params})+"\n");
        const [line]=await once(lines,"line",{signal:AbortSignal.timeout(6000)});
        return JSON.parse(line).result;
      };
      try {
        assert.ok((await rpc("initialize")).serverInfo);
        assert.deepEqual((await rpc("tools/list")).tools,require("../extension/tools"));
        const args={url:"https://sketchfab.com/3d-models/"+"a".repeat(32),format:"glb"};
        const cmd=rpc("tools/call",{name:"download_model",arguments:args});
        const req=await next(ws);
        assert.equal(req.tool,"download_model");
        assert.deepEqual(req.args,args);
        ws.send(JSON.stringify({id:req.id,result:{state:"complete"}}));
        assert.equal(JSON.parse((await cmd).content[0].text).state,"complete");
        const primary=call("tabs_list",{});
        const list=await next(ws);
        const secondary=rpc("tools/call",{name:"screenshot",arguments:{tabId:12}});
        const screen=await (async()=>{
          await new Promise(resolve=>setTimeout(resolve,80));
          ws.send(JSON.stringify({id:list.id,result:[12]}));
          return next(ws);
        })();
        assert.deepEqual(JSON.parse((await primary).content[0].text),[12]);
        assert.equal(screen.tool,"screenshot");
        const data="a".repeat(256*1024);
        ws.send(JSON.stringify({id:screen.id,result:data}));
        assert.deepEqual((await secondary).content[0],{type:"image",mimeType:"image/png",data});
        assert.ok((await rpc("tools/call",{name:"tabs_list",arguments:{extra:1}})).isError);
        const wrong=require("../model-relay").client("0".repeat(64),port);
        await assert.rejects(wrong.call(1,"download_model",args),/disconnected/);
        const cli=spawn(process.execPath,[cliFile,profile,args.url+"?utm_source=test"],{
          windowsHide:true,env:{...process.env,GECKO_MCP_PORT:String(port),GECKO_MCP_KEY:key}
        });
        const exit=once(cli,"exit");
        const cliReq=await next(ws);
        assert.equal(cliReq.tool,"download_model");
        assert.deepEqual(cliReq.args,args);
        ws.send(JSON.stringify({id:cliReq.id,result:{state:"complete"}}));
        assert.equal((await exit)[0],0);
        ws.close();
        await once(ws,"close");
        const disconnected=await rpc("tools/call",{name:"download_model",arguments:args});
        assert.ok(disconnected.isError);
        assert.match(disconnected.content[0].text,new RegExp("Alt[+]M.*"+profile+".*"+port));
      } finally {child.stdin.end();ws.close();}
    });
  } finally { if(prev===undefined)delete process.env.GECKO_MCP_PROFILE;else process.env.GECKO_MCP_PROFILE=prev; }
});

test("every registered tool round-trips through the relay to a simulated browser", () =>
  withClient(async ({key,port})=>{
    const ws=await pair(port,key);
    const client=require("../model-relay").client(key,port,true);
    try {
      const tools=require("../extension/tools");
      assert.deepEqual(await client.call(0,null,{}),tools.map(tool=>tool.name));
      for(const {name,inputSchema} of tools) {
        const args={};
        for(const field of inputSchema.required) {
          const schema=inputSchema.properties[field];
          args[field]=schema.enum?.[0] ?? (schema.type==="integer" ? 1 : "example");
        }
        if("fields" in args)args.fields={label:{type:"text"}};
        if("source" in args)args.source="https://example.org";
        if("url" in args) args.url=name==="download_model"
          ? "https://sketchfab.com/3d-models/"+"b".repeat(32) : "https://example.org/";
        if(name==="fill") args.value="Я".repeat(16000);
        const result=client.call(5,name,args);
        const cmd=await next(ws);
        assert.equal(cmd.tool,name);
        assert.deepEqual(cmd.args,args);
        ws.send(JSON.stringify({id:cmd.id,result:name}));
        assert.equal(await result,name);
      }
    } finally {client.close();ws.close();}
  }));

test("two relays isolate identical IDs, reject invalid inputs and clear queue on disconnect", () =>
  withClient(async ({key,port})=>{
    const ws=await pair(port,key);
    const relay=require("../model-relay");
    const a=relay.client(key,port,true), b=relay.client(key,port,true);
    try {
      await assert.rejects(relay.client("0".repeat(64),port,true).call(1,"tabs_list",{}),/disconnected/);
      await assert.rejects(a.call(1,"navigate",{tabId:1,url:"file:///test"}),/disconnected/);
      await assert.rejects(a.call(1,"evaluate",{}),/disconnected/);
      const first=a.call(1,"read_page",{tabId:1});
      const active=await next(ws);
      assert.equal(active.tool,"read_page");
      const queued=b.call(1,"tabs_list",{});
      await new Promise(resolve=>setTimeout(resolve,80));
      b.cancel(1);
      await assert.rejects(queued,/disconnected/);
      const other=b.call(1,"snapshot",{tabId:2});
      const messages=[];
      const both=new Promise(resolve=>{
        const receive=data=>{
          messages.push(JSON.parse(data));
          if(messages.length===2) {
            ws.off("message",receive);
            resolve();
          }
        };
        ws.on("message",receive);
      });
      a.cancel(1);
      await assert.rejects(first,/disconnected/);
      await Promise.race([both,once(AbortSignal.timeout(3000),"abort")]);
      assert.equal(messages[0].cancel,active.id);
      const cmd=messages[1];
      assert.equal(cmd.tool,"snapshot");
      ws.send(JSON.stringify({id:active.id,result:"stale"}));
      ws.send(JSON.stringify({id:cmd.id,result:"second"}));
      assert.equal(await other,"second");
      const pending=a.call(2,"tabs_list",{});
      await next(ws);
      const waiting=b.call(2,"tabs_list",{});
      await new Promise(resolve=>setTimeout(resolve,80));
      const results=Promise.allSettled([pending,waiting]);
      ws.close();
      for(const entry of await results) assert.match(entry.reason.message,/Browser disconnected/);
    } finally { a.close(); b.close(); ws.close(); }
  }));

test("waiting client resumes after late pairing and sends one download", async () => {
  const {spawn}=require("node:child_process");
  const prev=process.env.GECKO_MCP_PROFILE;
  process.env.GECKO_MCP_PROFILE="Firefox";
  try {
    await withClient(async ({key,port})=>{
      const url="https://sketchfab.com/3d-models/"+"a".repeat(32);
      const child=spawn(process.execPath,[cliFile,"Firefox",url,"--wait"],{
        windowsHide:true,env:{...process.env,GECKO_MCP_PORT:String(port),GECKO_MCP_KEY:key}
      });
      const exit=once(child,"exit",{signal:AbortSignal.timeout(10000)});
      let ws;
      try {
        const [message]=await once(child.stderr,"data",{signal:AbortSignal.timeout(5000)});
        assert.match(String(message),/browser not paired/);
        ws=await pair(port,key);
        let count=0;
        ws.on("message",()=>count++);
        const cmd=await next(ws);
        assert.equal(cmd.args.url,url);
        ws.send(JSON.stringify({id:cmd.id,result:{state:"complete"}}));
        assert.equal((await exit)[0],0);
        assert.equal(count,1);
      } finally {
        ws?.close();
        if(child.exitCode===null)child.kill();
      }
    });
  } finally { if(prev===undefined)delete process.env.GECKO_MCP_PROFILE;else process.env.GECKO_MCP_PROFILE=prev; }
});
test("an active transfer releases the command queue and has independent cancellation",()=>
  withClient(async ({key,port})=>{
    const ws=await pair(port,key);
    const relay=require("../model-relay");
    const a=relay.client(key,port,true), b=relay.client(key,port,true);
    try{
      const download=a.call(1,"download_model",{url:"https://sketchfab.com/3d-models/"+"a".repeat(32)});
      const item=await next(ws);
      ws.send(JSON.stringify({transferring:item.id}));
      const read=b.call(1,"tabs_list",{});
      const cmd=await next(ws);
      a.cancel(1);
      await assert.rejects(download,/disconnected/);
      assert.equal((await next(ws)).cancel,item.id);
      ws.send(JSON.stringify({id:cmd.id,result:[]}));
      assert.deepEqual(await read,[]);
    }finally{ws.close();a.close();b.close();}
  }));
