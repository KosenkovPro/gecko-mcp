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
test(profile + " shares only download_model with another MCP client", async () => {
  const {spawn}=require("node:child_process");
  const {createInterface}=require("node:readline");
  const prev=process.env.GECKO_MCP_PROFILE;
  process.env.GECKO_MCP_PROFILE=profile;
  try {
    await withClient(async ({port,key})=>{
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
        assert.deepEqual((await rpc("tools/list")).tools.map(t=>t.name),["download_model"]);
        const args={url:"https://sketchfab.com/3d-models/"+"a".repeat(32),format:"glb"};
        const cmd=rpc("tools/call",{name:"download_model",arguments:args});
        const req=await next(ws);
        assert.equal(req.tool,"download_model");
        assert.deepEqual(req.args,args);
        ws.send(JSON.stringify({id:req.id,result:{state:"complete"}}));
        assert.equal(JSON.parse((await cmd).content[0].text).state,"complete");
        assert.ok((await rpc("tools/call",{name:"tabs_list",arguments:{}})).isError);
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
