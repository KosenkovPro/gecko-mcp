// The sidebar only displays state and sends decisions. Closing it is not a disconnect.
let socket, pending, paired = false, autoModels = false, waiting = false;
let systemLanguage;
let savedPort, rememberGlb=false, nativeSession=false, retryTimer, retryCount=0;
let intendedWindow, generation=0, automatic=false;
function stopRetry(){
  clearTimeout(retryTimer);
  generation++;
  retryCount=0;
}
let savedAccess=[];
async function saveOptions(port,models,access=savedAccess){
  savedAccess=port && port===savedPort ? globalSelection(access) : [];
  stopRetry();
  savedPort=port;
  rememberGlb=!!port && models===true;
  try {
    await browser.storage.local.set({resumeMcp:port ? {port,models:rememberGlb,globalAccess:savedAccess} : null});
    statusText(status);
  } catch {
    savedAccess=[];
    savedPort=undefined;
    await browser.storage.local.remove("resumeMcp").catch(()=>{});
    rememberGlb=false;
    statusText("Could not save preferences");
  }
}
function retry(){
  if(!savedPort || socket)return;
  clearTimeout(retryTimer);
  const ticket=++generation;
  retryTimer=setTimeout(async()=>{
    if(ticket!==generation || socket || !savedPort)return;
    const wins=await browser.windows.getAll({windowTypes:["normal"]}).catch(()=>[]);
    const normal=wins.filter(w=>!w.incognito);
    const win=intendedWindow==null ? normal[0] : normal.find(w=>w.id===intendedWindow);
    if(ticket!==generation || socket || !savedPort)return;
    if(!win){if(intendedWindow==null)retry();return;}
    if(!await browser.permissions.contains({permissions:["nativeMessaging"]}))return;
    if(ticket===generation && !socket && savedPort)
      connect(savedPort,null,win.id,rememberGlb,true);
  },Math.min(30000,500*2**Math.min(retryCount++,6)));
}
const optionsReady=browser.storage.local.get("resumeMcp").then(({resumeMcp:cfg})=>{
  if([8977,8978].includes(cfg?.port)){
    savedPort=cfg.port;
    savedAccess=globalSelection(cfg.globalAccess);
    rememberGlb=cfg.models===true;
    retry();
  }
}).catch(()=>{});
browser.permissions.onRemoved.addListener(({permissions})=>{
  if(!permissions?.includes("nativeMessaging"))return;
  saveOptions(null,false);
  if(nativeSession && socket)disconnect("Disconnected");
});
let status = "Disconnected", portNumber;
const panels = new Map();
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const bytes = (value) =>
  Uint8Array.from(value.match(/../g), (b) => parseInt(b, 16));
const encode = (text) => new TextEncoder().encode(text);

function render(panel) {
  const id = panels.get(panel);
  const own = !!socket && windowId === id;
  panel.postMessage({
    systemLanguage: own && paired ? systemLanguage : undefined,
    transfer: own ? activeTransfer?.view : null,
    active: own, elsewhere: !!socket && !own,
    paired: own && paired, autoModels: own && autoModels,
    rules:own&&paired?rules:[],rule:own&&waiting&&pending?ruleFor(pending):null,
    grants:own && paired ? [...grants].map(([scope,groups])=>[scope,[...groups]]) : null,
    downloads: own && paired ? {allSites,session:[...sessionSites],trusted:[...trustedSites]} : null,
    rememberAccess:own && paired && savedAccess.length>0,
    native: own && nativeSession, savedPort, rememberGlb, retryCount,
    site: own && waiting ? candidate(pending)?.origin : null,
    port: own ? portNumber : null,
    status: !socket || own ? status : "Connected in another window",
    review: own && waiting ? {id:pending.id,tool:pending.tool,args:pending.args,expected:pending.expected} : null,
  });
}
function statusText(text) {
  status = text;
  if (windowId != null) {
    browser.browserAction.setBadgeText({windowId, text:waiting ? "!" : paired ? "ON" : ""}).catch(()=>{});
    browser.browserAction.setTitle({windowId, title:waiting ? "Gecko MCP · Review requested (Alt+M)" : "Gecko MCP · " + text}).catch(()=>{});
  }
  for(const panel of panels.keys()) {
    try { render(panel); } catch { panels.delete(panel); }
  }
}
function clearReview(){
  pending?.controller?.abort();
  pending = null;
  waiting = false;
}
function disconnect(reason,reconnect=false){
  const resume=reconnect && nativeSession && savedPort===portNumber;
  nativeSession=false;
  activeTransfer?.controller.abort();
  socket?.close();
  socket = null;
  grants.clear();
  resetBulk();agentTabs.clear();
  resetSessionSites();
  paired = autoModels = false;
  clearReview();
  requests.clear();
  browser.webRequest.onCompleted.removeListener(record);
  if(resume)retry();
  statusText(reason);
  windowId = undefined;
}
browser.windows.onRemoved.addListener(id=>{
  if(id===intendedWindow)stopRetry();
  if(id===windowId)disconnect("Paired window closed");
});
function connect(port,secret,id,allowModels,restoring=false) {
  if(socket || !Number.isInteger(port) || port<1024 || port>65535 || (secret===null ? ![8977,8978].includes(port) : !/^[a-f0-9]{64}$/.test(secret))) return;
  if(!restoring)stopRetry();
  nativeSession=secret===null;
  automatic=restoring;
  intendedWindow=id;
  windowId=id;
  portNumber=port;
  autoModels=allowModels===true;
  const ws = (socket = new WebSocket("ws://127.0.0.1:" + port + "/bridge"));
  statusText("Connecting…");
  setTimeout(() => {
    if (socket === ws && !paired) disconnect("Pairing timed out",true);
  }, 8000);
  let expectedProof;
  let nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  let challenge, key;
  ws.onclose = () => {
    if (ws === socket)
      disconnect("Disconnected. Check the server, port and key.",true);
  };
  ws.onmessage = async (event) => {
    if (ws !== socket) return;
    try {
      const msg = JSON.parse(event.data);
      if (!challenge) {
        if (!/^[a-f0-9]{64}$/.test(msg.challenge)) throw Error();
        challenge = msg.challenge;
        systemLanguage=typeof msg.language==="string" ? msg.language.slice(0,20) : undefined;
        if (secret === null) {
          let result;
          try {
            result=await browser.runtime.sendNativeMessage("pro.kosenkov.gecko_mcp",{port,challenge});
          } catch {
            if(socket===ws)disconnect("Native helper unavailable. Start the updated local server and retry. Manual pairing is available.");
            return;
          }
          if (socket!==ws)return;
          if (![result.nonce,result.proof,result.expected].every(v=>typeof v==="string" && /^[a-f0-9]{64}$/.test(v)))throw Error();
          nonce=result.nonce;
          expectedProof=result.expected;
          ws.send(JSON.stringify({nonce,proof:result.proof}));
          return;
        }
        key = await crypto.subtle.importKey(
          "raw",
          bytes(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign", "verify"],
        );
        secret = null;
        const proof = await crypto.subtle.sign(
          "HMAC",
          key,
          encode("browser:" + challenge + nonce),
        );
        ws.send(JSON.stringify({ nonce, proof: hex(proof) }));
      } else if (!paired) {
        if (
          expectedProof ? msg.proof !== expectedProof : !(await crypto.subtle.verify(
            "HMAC",
            key,
            bytes(msg.proof),
            encode("server:" + challenge + nonce),
          ))
        )
          throw Error();
        await loadedSites;
        const win = await browser.windows.get(windowId);
        if (ws !== socket || win.incognito) throw Error();
        windowId = win.id;
        // Restore only after verification, in the paired non-private window.
        if(nativeSession && savedPort===port){
          for(const group of savedAccess)changeGrant("*",group,true);
        }
        paired = true;
        retryCount=0;
        if(!automatic && savedPort && (!nativeSession || savedPort!==port))saveOptions(null,false);
        if([8977,8978].includes(port))browser.storage.local.set({lastProfile:port}).catch(()=>{});
        browser.webRequest.onCompleted.addListener(record, {
          urls: ["http://*/*", "https://*/*"],
          windowId,
        });
        statusText("Connected · " + port + " · this window only");
        key = expectedProof = null;
      } else if (msg.cancel) {
        if(activeTransfer?.msg.id===msg.cancel)activeTransfer.controller.abort();
        if (pending?.id === msg.cancel) { clearReview(); statusText("Cancelled or timed out"); }
      } else {
        try {
          await reviewCommand(msg);
        } catch {
          ws.send(JSON.stringify({id: msg.id, error: "Unsupported command or arguments. Check extension version."}));
        }
      }
    } catch {
      if (ws === socket) disconnect("Connection failed");
    }
  };
};

function reply(msg,result,error){
  if(!socket || !msg || pending!==msg)return;
  if(error)lastFailure=String(error).slice(0,200);
  const data = JSON.stringify({ id: msg.id, result, error });
  socket.send(
    new TextEncoder().encode(data).length > 10000000
      ? JSON.stringify({ id: msg.id, error: "Result too large" })
      : data,
  );
  clearReview();
  statusText(error || "Completed · " + msg.tool);
}

async function executeCommand(msg,upload,file) {
  if(waiting)socket.send(JSON.stringify({running:msg.id}));
  waiting=false;
  if(!file && msg.tool==="download"){
    file=candidate(msg);
    msg.once=true;
  }
  if(["export_page","download_images","download_documents"].includes(msg.tool)){
    if(activeTransfer)return reply(msg,null,"TRANSFER_BUSY");
    const ws=socket;
    pending=null;
    ws.send(JSON.stringify({transferring:msg.id}));
    let result,error;
    try{result=await saveCollection(msg);}catch(e){error=String(e);}
    if(ws===socket&&ws.readyState===WebSocket.OPEN){
      ws.send(JSON.stringify({id:msg.id,result,error}));
      if(!pending)statusText(error||"Completed · "+msg.tool);
    }
    return;
  }
  if(file || msg.tool==="download_model"){
    if(activeTransfer)return reply(msg,null,"A download is already running");
    const ws=socket;
    const t=beginTransfer(msg);
    pending=null;
    statusText("Running · "+msg.tool);
    ws.send(JSON.stringify({transferring:msg.id}));
    let result,error;
    try{result=await (file?downloadChecked(msg,file):downloadModel(msg));}
    catch(e){error=String(t.controller.signal.reason?.message==="Download stalled"?t.controller.signal.reason:e);}
    finally{endTransfer(t);}
    if(ws===socket && ws.readyState===WebSocket.OPEN){
      ws.send(JSON.stringify({id:msg.id,result,error}));
      if(!pending)statusText(error || "Completed · "+msg.tool);
    }
    return;
  }
  statusText("Running · "+msg.tool);
  try {reply(msg,await runTool(msg,upload));}
  catch(e){reply(msg,null,String(e));}
}
async function reviewCommand(msg) {
  if (pending) throw Error("Review the current command first");
  validateCommand(msg);
  pending = msg;
  try {
    if (msg.args.url) msg.args.url = safeUrl(msg.args.url).href;
    if (msg.args.tabId) msg.expected = await target(msg.args.tabId);
    if(msg.tool==="tabs_create"&&msg.args.sourceTabId)msg.expected=await target(msg.args.sourceTabId);
    await rulesReady;
    if (pending !== msg) return;
    if(diagnostics.includes(msg.tool)||jobControls.includes(msg.tool))return executeCommand(msg);

    if(msg.tool==="download" && safeUrl(msg.args.url).origin!==safeUrl(msg.expected).origin)
      throw Error("Cross-origin download");
    const file = candidate(msg);
    if(file && allowedSite(file.origin))return executeCommand(msg,null,file);
    if(msg.tool==="download_model" && autoModels)return executeCommand(msg);
    const approved=await permitted(msg);
    if(pending!==msg)return;
    if(approved && hasGrant(msg)){
      msg.granted=true;
      return executeCommand(msg);
    }
    waiting=true;
    socket.send(JSON.stringify({reviewing:msg.id,windowId,version:browser.runtime.getManifest().version}));
    statusText("Review · "+msg.tool+" · Alt+M");
  } catch(e){reply(msg,null,String(e));}
}

browser.runtime.onConnect.addListener(panel=>{
  if(panel.name!=="gecko-panel" || panel.sender?.id!==browser.runtime.id ||
    panel.sender.url!==browser.runtime.getURL("panel.html"))return;
  let closed=false;
  panel.onDisconnect.addListener(()=>{closed=true;panels.delete(panel);});
  panel.onMessage.addListener(async data=>{
    if(data.type==="attach" && !panels.has(panel)){
      await optionsReady;
      const win=await browser.windows.get(data.windowId).catch(()=>null);
      if(closed || !win || win.incognito || (panel.sender.tab && panel.sender.tab.windowId!==win.id))return;
      panels.set(panel,win.id);
      render(panel);
      return;
    }
    const id=panels.get(panel);
    if(id===undefined || closed)return;
    if(data.type==="resume" && !data.enabled && (!socket || id===windowId))
      return saveOptions(null,false);
    if(data.type==="native" && !socket)return connect(data.port,null,id,data.allowModels || (savedPort===data.port && rememberGlb));
    if(data.type==="connect" && !socket) return connect(data.port,data.secret,id,data.allowModels);
    if(!socket || id!==windowId)return;
    if(data.type==="stop"){
      saveOptions(null,false);
      return disconnect("Disconnected");
    }
    if(!paired)return;
    if(data.type==="rememberAccess" && nativeSession && savedPort===portNumber){
      return saveOptions(savedPort,rememberGlb,data.enabled===true ? [...(grants.get("*")||[])] : []);
    }
    if(data.type==="collectionSites"){
      await rulesReady;
      const scope=data.remember===true?"remember":"session";
      const origins=data.origins;
      if(!Array.isArray(origins)||!origins.length||origins.length>50)return;
      const open=new Set();
      for(const tab of await browser.tabs.query({windowId:id})){
        try{const u=safeUrl(tab.url);if(u.protocol==="https:"&&!tab.incognito)open.add(u.origin);}catch{}
      }
      if(!paired||id!==windowId||!panels.has(panel)||!origins.every(o=>open.has(o))||
          (scope==="remember"&&!nativeSession))return;
      const next=rules.filter(r=>r.spec.group!=="collection"||!origins.includes(r.spec.origin)||
        (r.scope==="remember"&&r.port!==portNumber));
      for(const origin of new Set(origins))next.push({id:crypto.randomUUID(),spec:{origin,group:"collection"},
        scope,port:portNumber,tab:null,created:Date.now()});
      if(next.length>200)return statusText("RULE_LIMIT");
      rules=next;
      await persistRules();
      const msg=pending;
      if(msg&&waiting&&msg.id===data.id&&collectionMatch(msg,ruleFor(msg))&&await permitted(msg)
          &&pending===msg&&waiting&&hasGrant(msg)){
        msg.granted=true;
        return executeCommand(msg);
      }
      return;
    }
    if(data.type==="removeRule"){
      rules=rules.filter(r=>r.id!==data.id);
      resetBulkJobs();
      return persistRules();
    }
    if(data.type==="revokeAccess"){
      grants.clear();resetBulk(true);await persistRules();
      if(savedAccess.length)return saveOptions(savedPort,rememberGlb,[]);
      return statusText(status);
    }
    if(data.type==="access"){
      changeGrant(data.scope,data.group,data.enabled);
      if(data.scope==="*" && savedAccess.length)
        saveOptions(savedPort,rememberGlb,[...(grants.get("*")||[])]);
      statusText(status);
      const msg=pending;
      if(data.enabled===true && msg && data.id===msg.id && waiting &&
          groupFor(msg)===data.group && await permitted(msg) &&
          pending===msg && waiting && hasGrant(msg)){
        msg.granted=true;
        return executeCommand(msg);
      }
      return;
    }
    if(data.type==="resume" && nativeSession && data.enabled===true)
      return saveOptions(portNumber,false);
    if(data.type==="rememberModels" && nativeSession && savedPort===portNumber){
      if(data.enabled===true)autoModels=true;
      return saveOptions(portNumber,data.enabled===true);
    }
    if(data.type==="cancelTransfer" && data.id===activeTransfer?.id && activeTransfer)
      return activeTransfer.controller.abort(Error("Download cancelled"));
    if(data.type==="allSites"){
      allSites=data.enabled===true;
      if(!allSites && activeTransfer?.msg.tool==="download" && !activeTransfer.msg.once &&
          !allowedSite(safeUrl(activeTransfer.msg.args.url).origin))activeTransfer.controller.abort();
      statusText(status);
    }else if(data.type==="resetSites"){
      resetSessionSites();
      trustedSites.clear();
      if(activeTransfer?.msg.tool==="download")activeTransfer.controller.abort();
      try { await browser.storage.local.remove("trustedSites"); statusText(status); }
      catch { statusText("Could not clear saved permissions on disk"); }
    }else if(data.type==="models"){
      autoModels=data.enabled===true;
      if(!autoModels && rememberGlb)saveOptions(savedPort,false);
      statusText(status);
    }else if(data.type==="prompt"){
      socket.send(JSON.stringify({prompt:data.text}));
      statusText("Queued · retrieve browser_task in your MCP client");
    }else if(waiting && pending && pending.id===data.id){
      if(data.type==="sessionSite" || data.type==="trustSite"){
        const file=candidate(pending);
        if(!file || file.origin!==data.origin)return;
        if(data.type==="sessionSite")sessionSites.add(file.origin);
        else {
          trustedSites.add(file.origin);
          browser.storage.local.set({trustedSites:[...trustedSites]}).catch(()=>{
            trustedSites.delete(file.origin);
            statusText("Could not persist site permission");
          });
        }
        return executeCommand(pending,null,file);
      }
      if(data.type==="saveRule"){
        const msg=pending,spec=ruleFor(msg);
        if(!spec||data.scope==="remember"&&!nativeSession||!["tab","session","remember"].includes(data.scope)||rules.length>=200)return;
        if(data.scope==="tab"&&!msg.args.tabId&&!msg.args.sourceTabId)return;
        if(["navigate","tabs_create"].includes(msg.tool)&&!await linkAllowed(msg))return;
        if(!paired||pending!==msg||!waiting)return;
        rules.push({id:crypto.randomUUID(),spec,scope:data.scope,port:portNumber,tab:data.scope==="tab"?(msg.args.tabId||msg.args.sourceTabId):null,created:new Date().toISOString()});
        await persistRules();
        if(pending===msg&&ruleMatch(msg)){msg.granted=true;await executeCommand(msg);}
        return;
      }
      if(data.type==="allow") await executeCommand(pending,data.upload);
      if(data.type==="deny") reply(pending,null,"Denied by user");
    }
  });
});
