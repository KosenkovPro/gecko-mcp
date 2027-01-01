// Only the isolated, temporary model tab may initiate a transfer.
const modelLimit = 100 * 1024 * 1024;
const modelOrigin = "https://sketchfab.com";
const modelHosts = ["https://sketchfab.com/*", "https://*.sketchfab.com/*",
  "https://*.amazonaws.com/*", "https://*.cloudfront.net/*"];
const modelDelay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function chooseGlb(uid, origin, step) {
  if (location.origin !== origin || !location.pathname.replace(/\/$/, "").endsWith(uid))
    return "wrong model";
  const buttons = [...document.querySelectorAll("button,a")].filter(
    el => el.getClientRects().length && !el.disabled && el.getAttribute("aria-disabled") !== "true"
  );
  const label = el => el.innerText.trim().toLowerCase();
  if (step === "open") {
    const open = buttons.find(el => label(el) === "download 3d model");
    if (!open) return "waiting";
    open.click();
    return "opened";
  }
  // Match the smallest enclosing row, never rely on the order of formats.
  for (const button of buttons.filter(el => label(el) === "download")) {
    for (let row = button.parentElement; row; row = row.parentElement) {
      if (buttons.filter(b => row.contains(b) && label(b) === "download").length !== 1) break;
      if (/(?:^|\s)\.glb(?:$|\s)/i.test(row.innerText)) {
        button.click();
        return "clicked";
      }
    }
  }
  return "waiting";
}

async function modelStep(tabId, uid, step, signal) {
  for (let i=0; i<65; i++) {
    signal.throwIfAborted();
    const tab = await browser.tabs.get(tabId);
    if (tab.windowId !== windowId || tab.incognito) throw Error("Model tab changed");
    if (tab.url !== "about:blank" && tab.status === "complete") {
      const [entry] = await browser.scripting.executeScript({
        target: { tabId }, func: chooseGlb, args: [uid, modelOrigin, step]
      });
      if (entry?.result === "wrong model") throw Error("Unexpected model page. Check Sketchfab login.");
      if (entry?.result === (step === "open" ? "opened" : "clicked")) return;
    }
    await modelDelay(300);
  }
  throw Error(step==="open" ?
    "Sketchfab: no free download button. Check the model, sign-in and page loading." :
    "Sketchfab: no GLB option. Check sign-in, license prompt and available formats.");
}

async function modelBlob(tabId, uid, signal) {
  let link;
  const children = new Set();
  const child = tab => {
    if (tab.openerTabId === tabId && tab.windowId === windowId && !tab.incognito)
      children.add(tab.id);
  };
  // An attachment may be a download request ("other") or open in a child
  // tab. Never forward a signed URL, its query, or request headers to MCP.
  function intercept(r) {
    if (link || r.incognito || r.method !== "GET" || r.statusCode !== 200) return;
    const url = new URL(r.url);
    if (url.username || url.password || url.port && url.origin !== modelOrigin) return;
    const sameTab = r.tabId === tabId || children.has(r.tabId);
    const modelPath = url.pathname.split("/").includes(uid);
    const fromModel = [r.documentUrl, r.originUrl].some(s =>
      s?.startsWith(modelOrigin+"/3d-models/") && s.split(/[?#]/)[0].replace(/\/$/,"").endsWith(uid));
    if (!sameTab && !(modelPath && fromModel)) return;
    if (url.origin !== modelOrigin && !modelPath) return;
    const header = name => r.responseHeaders.find(h => h.name.toLowerCase()===name)?.value || "";
    const disposition = header("content-disposition");
    const type = header("content-type").split(";")[0].trim().toLowerCase();
    const glb = /\.glb$/i.test(url.pathname) || /\.glb(?:["';\s]|$)/i.test(disposition);
    if (!glb && type !== "model/gltf-binary") return;
    if (!/^(main_frame|sub_frame|other)$/.test(r.type) && !/^attachment/i.test(disposition)) return;
    link = url.href;
    return {cancel:true};
  }
  const event = browser.webRequest.onHeadersReceived;
  await modelStep(tabId, uid, "open", signal);
  event.addListener(intercept, {urls:modelHosts}, ["blocking","responseHeaders"]);
  browser.tabs.onCreated.addListener(child);
  try {
    await modelStep(tabId, uid, "glb", signal);
    for(let i=0; !link && i<150; i++){
      signal.throwIfAborted();
      await modelDelay(100);
    }
    if (!link) throw Error("GLB button clicked, but no matching file response. Check browser downloads before retrying.");
  } finally {
    event.removeListener(intercept);
    browser.tabs.onCreated.removeListener(child);
  }
  signal.throwIfAborted();
  const credentials = new URL(link).origin === modelOrigin ? "include" : "omit";
  const response = await fetch(link, {signal, credentials, cache:"no-store",redirect:"error"});
  if (!response.ok || !response.body) throw Error("Model download HTTP " + response.status);
  if (+response.headers.get("content-length") > modelLimit) throw Error("GLB exceeds 100 MiB");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > modelLimit) throw Error("GLB exceeds 100 MiB");
    chunks.push(value);
  }
  const blob = new Blob(chunks, {type:"model/gltf-binary"});
  return checkGLB(blob);
}

async function checkGLB(blob){
  const size=blob.size;
  const header = new DataView(await blob.slice(0,20).arrayBuffer());
  if(size < 24 || header.getUint32(0,true)!==0x46546c67 || header.getUint32(4,true)!==2 ||
    header.getUint32(8,true)!==size || header.getUint32(16,true)!==0x4e4f534a ||
    header.getUint32(12,true)>size-20) throw Error("Invalid or incomplete GLB");
  return blob;
}

async function saveVerified(blob, filename, format, signal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  let id;
  try {
    id = await browser.downloads.download({
      url, filename, saveAs:false, conflictAction:"uniquify"
    });
    for (;;) {
      signal.throwIfAborted();
      const [item] = await browser.downloads.search({id});
      if (!item || item.state === "interrupted") throw Error("Download interrupted");
      if (item.state === "complete") {
        if (!item.exists || item.fileSize !== blob.size) throw Error("Downloaded file missing or size mismatch");
        return { downloadId:id, state:item.state, filename:item.filename.split(/[\\/]/).pop(), bytes:item.fileSize, format };
      }
      await modelDelay(200);
    }
  } catch(e) {
    if (id !== undefined) await browser.downloads.cancel(id).catch(()=>{});
    throw e;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function downloadModel(message) {
  const {url} = message.args;
  const uid = new URL(url).pathname.replace(/\/$/, "").slice(-32);
  const controller = message.controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(Error("GLB download timed out")),105000);
  let tab;
  try {
    statusText("Opening Sketchfab · " + uid);
    tab = await browser.tabs.create({windowId, url, active:false});
    const blob = await modelBlob(tab.id, uid, controller.signal);
    statusText("Saving GLB…");
    return await saveVerified(blob, "sketchfab-"+uid+".glb", "glb", controller.signal);
  } finally {
    clearTimeout(timer);
    controller.abort();
    if(tab) {
      const current = await browser.tabs.get(tab.id).catch(()=>null);
      if(current?.windowId === windowId && current.url.split("#")[0] === url)
        await browser.tabs.remove(tab.id).catch(()=>{});
    }
  }
}
