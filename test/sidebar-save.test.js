const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const {createHash,webcrypto}=require("node:crypto");
const code=name=>fs.readFileSync("extension/"+name+".js","utf8");
test("sidebar checks the feed, downloads a verified XPI and shows it without an MCP transfer",async()=>{
 const file=Buffer.from([80,75,3,4,0]), installed="0.3.9", version="0.4.0";
 const url="https://github.com/KosenkovPro/gecko-mcp/releases/download/v"+version+"/gecko-mcp.xpi";
 const feed=JSON.stringify({addons:{"gecko-mcp@kosenkov.pro":{updates:[{
   version,update_link:url,update_hash:"sha256:"+createHash("sha256").update(file).digest("hex"),
   applications:{gecko:{strict_min_version:"142.0"}}
 }]}}});
 const updateMessage={},updateAction={},events=[];
 let progress=0;
 const name="gecko-mcp-"+version+".xpi";
 const ctx={
   console,AbortController,clearTimeout,URL,Blob,TextDecoder,AbortSignal,crypto:webcrypto,setTimeout,tr:x=>x,
   document:{getElementById:k=>({updateMessage,updateAction})[k],addEventListener(){}},
   fetch:async u=>Object.defineProperty(new Response(u===url?file:feed),"url",{value:u}),
   browser:{runtime:{getManifest:()=>({version:installed}),getBrowserInfo:async()=>({version:"145"})},
     downloads:{download:async opts=>{events.push(opts.filename);return 1},
       search:async()=>[{state:progress++?"complete":"in_progress",bytesReceived:progress,exists:true,fileSize:file.length,filename:name}],
       show:async()=>events.push("shown"),cancel:async()=>events.push("cancelled")}}};
 vm.runInNewContext(code("models")+"\n"+code("updates"),ctx);
 const wait=async()=>{for(let i=0;i<100&&updateAction.disabled;i++)await new Promise(r=>setTimeout(r,10));};
 await wait();
 assert.equal(updateAction.textContent,"update");
 updateAction.onclick({isTrusted:true});
 await wait();
 assert.deepEqual(events,[name,"shown"]);
 assert.equal(updateMessage.textContent,"drag "+name);
});
