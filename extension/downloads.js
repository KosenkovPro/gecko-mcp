// Only session.js can grant automatic downloads. Never take a mode from MCP.
const sessionSites = new Set();
let allSites = false;
let trustedSites = new Set();
const loadedSites = browser.storage.local.get("trustedSites").then(({trustedSites:sites})=>{
  if (Array.isArray(sites)) trustedSites = new Set(sites);
}).catch(()=>{});
function resetSessionSites(){
  allSites = false;
  sessionSites.clear();
}
function allowedSite(origin){
  return allSites || sessionSites.has(origin) || trustedSites.has(origin);
}
const formats = new Map([
  ["png", ["image/png", [137,80,78,71,13,10,26,10]]],
  ["jpg", ["image/jpeg", [255,216,255]]],
  ["jpeg", ["image/jpeg", [255,216,255]]],
  ["webp", ["image/webp", [82,73,70,70]]],
  ["glb", ["model/gltf-binary", [103,108,84,70]]]
]);
function candidate(msg){
  if(msg.tool!=="download")return null;
  const u = safeUrl(msg.args.url);
  const format = u.pathname.match(/\.([a-z]+)$/i)?.[1].toLowerCase();
  if(u.protocol!=="https:" || u.origin!==safeUrl(msg.expected).origin || !formats.has(format))return null;
  return {origin:u.origin,format};
}
async function downloadChecked(msg, {origin,format}){
  const max = 100 * 1024 * 1024;
  const controller = msg.controller = new AbortController();
  const {signal} = controller;
  const timer = setTimeout(()=>controller.abort(),105000);
  try {
    const response = await fetch(msg.args.url,{
      credentials:"omit", redirect:"error", cache:"no-store", referrerPolicy:"no-referrer", signal
    });
    const [mime,signature] = formats.get(format);
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if(response.status!==200 || !response.body || (type!==mime && type!=="application/octet-stream"))
      throw Error("Unexpected download response");
    if(+response.headers.get("content-length")>max)throw Error("Download exceeds 100 MiB");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for(;;){
      const {done,value} = await reader.read();
      if(done)break;
      size+=value.length;
      if(size>max)throw Error("Download exceeds 100 MiB");
      chunks.push(value);
    }
    const blob = new Blob(chunks,{type:mime});
    const head = new Uint8Array(await blob.slice(0,12).arrayBuffer());
    if(!signature.every((byte,i)=>head[i]===byte) ||
      (format==="webp" && String.fromCharCode(...head.slice(8))!=="WEBP"))
      throw Error("File signature mismatch");
    if(format==="glb")await checkGLB(blob);
    if(await target(msg.args.tabId)!==msg.expected || !allowedSite(origin) || pending!==msg)
      throw Error("Download permission expired");
    return await saveVerified(blob,"gecko-"+crypto.randomUUID()+"."+format,format,signal);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
