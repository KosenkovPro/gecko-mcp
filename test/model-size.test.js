const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const limit=500*1024*1024;
async function simulate(header, lengths,limitMiB) {
  let bytes=0,removed=false;
  const dir={
    async getFileHandle(){return {
      async createWritable(){return {write(chunk){bytes+=chunk.byteLength;},close(){},async abort(){}};},
      async getFile(){return {size:bytes,slice(){return new Blob();}};}
    };},
    async removeEntry(){removed=true;}
  };
  const page=vm.createContext({
    performance,panels:new Map(),browser:{storage:{local:{get:async()=>({limitMiB})}}},
    navigator:{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>dir})}},
    checkGLB:async()=>{},saveVerified:async file=>file.size
  });
  const receive=vm.runInContext(fs.readFileSync("extension/transfer.js","utf8")+"\nreceiveFile",page);
  const t={controller:new AbortController(),size:0,touch(){}};
  const response={headers:{get:k=>k==="content-length"?header:null},body:{getReader:()=>( {
    read:async()=>lengths.length?{value:{byteLength:lengths.shift()}}:{done:true}
  })}};
  try{return await receive(response,t,"glb","sketchfab-a.glb");}
  finally{if(bytes)assert(removed);}
}
test("Sketchfab accepts exactly 500 MiB",async()=>assert.equal(await simulate(limit,[limit]),limit));
test("Sketchfab refuses an oversized Content-Length",()=>assert.rejects(simulate(limit+1,[]),/500 MiB/));
test("Sketchfab enforces streamed limit without Content-Length",()=>assert.rejects(simulate(null,[limit,1]),/500 MiB/));
test("custom and unlimited limits",async()=>{
  await assert.rejects(simulate(null,[1024*1024,1],1),/1 MiB/);
  assert.equal(await simulate(null,[limit,limit],0),2*limit);
  await assert.rejects(simulate(limit,[100]),/Incomplete/);
  await assert.rejects(simulate(limit+1,[],-1),/500 MiB/);
});
