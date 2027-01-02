"use strict";
const MiB=1024*1024;
const validLimit=n=>Number.isSafeInteger(n) && n>=0 && n<=Math.floor(Number.MAX_SAFE_INTEGER/MiB);
async function readLimit(){
  const {limitMiB}=await browser.storage.local.get("limitMiB");
  return validLimit(limitMiB)?limitMiB:500;
}
function enforceLimit(bytes,limit){
  if(limit && bytes>limit*MiB)throw Error("Download exceeds "+limit+" MiB");
}
let activeTransfer=null;
function publishTransfer(t,phase){
  if(t!==activeTransfer)return;
  t.phase=phase;
  const now=performance.now();
  if(phase==="receiving" && now-t.reported<300)return;
  t.reported=now;
  const rate=t.size*1000/Math.max(1,now-t.started);
  t.view={id:t.id,phase,size:t.size,total:t.total,rate,
    eta:t.total>t.size && rate?Math.ceil((t.total-t.size)/rate):0};
  if(typeof renderTransfer==="function")renderTransfer(t.view);
  else for(const [panel,id] of panels)if(id===windowId){
    try{panel.postMessage({transferOnly:true,transfer:t.view});}catch{}
  }
}
function beginTransfer(msg){
  if(activeTransfer)throw Error("A download is already running");
  const t=activeTransfer={id:crypto.randomUUID(),msg,size:0,total:0,started:performance.now(),
    reported:-Infinity,controller:new AbortController()};
  msg.controller=t.controller;
  t.touch=()=>{
    clearTimeout(t.timeout);
    t.timeout=setTimeout(()=>t.controller.abort(Error("Download stalled")),120000);
  };
  t.touch();
  publishTransfer(t,"preparing");
  return t;
}
function endTransfer(t){
  if(t!==activeTransfer)return;
  clearTimeout(t.timeout);
  t.controller.abort();
  activeTransfer=null;
  if(typeof renderTransfer==="function")renderTransfer(null);
  else for(const [panel,id] of panels)if(id===windowId){
    try{panel.postMessage({transferOnly:true,transfer:null});}catch{}
  }
}
async function tempDir(){
  const root=await navigator.storage.getDirectory();
  return root.getDirectoryHandle("gecko-transfers",{create:true});
}
// Only the persistent background page runs startup cleanup.
const cleanupReady=typeof document!=="undefined" && location.pathname.endsWith("_generated_background_page.html")
  ? (async()=>{
      const dir=await tempDir();
      for await(const name of dir.keys()){
        if(/^[a-f0-9-]{36}\.part$/.test(name))await dir.removeEntry(name);
      }
    })().catch(()=>{}) : Promise.resolve();

async function receiveFile(response,t,format,filename,verifyPermission){
  const limit=await readLimit();
  const signal=t.controller.signal;
  const length=response.headers.get("content-encoding")?0:Number(response.headers.get("content-length"));
  t.total=Number.isSafeInteger(length)&&length>0?length:0;
  enforceLimit(t.total,limit);
  await cleanupReady;
  signal.throwIfAborted();
  const dir=await tempDir(), name=t.id+".part";
  const handle=await dir.getFileHandle(name,{create:true});
  let writer;
  try{
    writer=await handle.createWritable();
    const reader=response.body.getReader();
    t.started=performance.now();
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      t.size+=value.byteLength;
      enforceLimit(t.size,limit);
      await writer.write(value);
      t.touch();
      publishTransfer(t,"receiving");
    }
    await writer.close();
    writer=null;
    signal.throwIfAborted();
    publishTransfer(t,"checkingFile");
    const file=await handle.getFile();
    if(!file.size || file.size!==t.size || (t.total && t.size!==t.total))throw Error("Incomplete download");
    const head=new Uint8Array(await file.slice(0,20).arrayBuffer());
    if(format==="glb"){
      if(filename.startsWith("gecko-") && String.fromCharCode(...head.slice(0,4))!=="glTF")throw Error("File signature mismatch");
      await checkGLB(file);
    }
    else if(format==="pdf"){
      if(String.fromCharCode(...head.slice(0,5))!=="%PDF-"||!(await file.slice(-1024).text()).includes("%%EOF"))throw Error("Invalid PDF");
    }
    else {
      const signature=formats.get(format)[1];
      if(!signature.every((b,i)=>head[i]===b) ||
        (format==="webp" && String.fromCharCode(...head.slice(8,12))!=="WEBP"))
        throw Error("File signature mismatch");
    }
    if(filename.startsWith("Gecko-MCP/")&&format!=="pdf"){
      const bitmap=await createImageBitmap(file);
      bitmap.close();
    }
    if(verifyPermission)await verifyPermission();
    publishTransfer(t,"saving");
    return await saveVerified(file,filename,format,signal,t);
  }finally{
    if(writer)await writer.abort().catch(()=>{});
    await dir.removeEntry(name).catch(()=>{});
  }
}
