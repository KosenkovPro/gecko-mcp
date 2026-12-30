// The sidebar only displays state and sends decisions. Closing it is not a disconnect.
let socket, pending, paired = false, autoModels = false, waiting = false;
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
    active: own, elsewhere: !!socket && !own,
    paired: own && paired, autoModels: own && autoModels,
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
function disconnect(reason){
  socket?.close();
  socket = null;
  paired = autoModels = false;
  clearReview();
  requests.clear();
  browser.webRequest.onCompleted.removeListener(record);
  statusText(reason);
  windowId = undefined;
}
browser.windows.onRemoved.addListener(id=>{
  if(id===windowId)disconnect("Paired window closed");
});
function connect(port,secret,id,allowModels) {
  if(socket || !Number.isInteger(port) || port<1024 || port>65535 || !/^[a-f0-9]{64}$/.test(secret)) return;
  windowId=id;
  portNumber=port;
  autoModels=allowModels===true;
  const ws = (socket = new WebSocket("ws://127.0.0.1:" + port + "/bridge"));
  statusText("Connecting…");
  setTimeout(() => {
    if (socket === ws && !paired) disconnect("Pairing timed out");
  }, 8000);
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  let challenge, key;
  ws.onclose = () => {
    if (ws === socket)
      disconnect("Disconnected. Check the server, port and key.");
  };
  ws.onmessage = async (event) => {
    if (ws !== socket) return;
    try {
      const msg = JSON.parse(event.data);
      if (!challenge) {
        if (!/^[a-f0-9]{64}$/.test(msg.challenge)) throw Error();
        challenge = msg.challenge;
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
          !(await crypto.subtle.verify(
            "HMAC",
            key,
            bytes(msg.proof),
            encode("server:" + challenge + nonce),
          ))
        )
          throw Error();
        const win = await browser.windows.get(windowId);
        if (ws !== socket || win.incognito) throw Error();
        windowId = win.id;
        paired = true;
        browser.webRequest.onCompleted.addListener(record, {
          urls: ["http://*/*", "https://*/*"],
          windowId,
        });
        statusText("Connected · " + port + " · this window only");
        key = null;
      } else if (msg.cancel) {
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
  const data = JSON.stringify({ id: msg.id, result, error });
  socket.send(
    data.length > 10000000
      ? JSON.stringify({ id: msg.id, error: "Result too large" })
      : data,
  );
  clearReview();
  statusText(error || "Completed · " + msg.tool);
}

async function executeCommand(msg,upload) {
  waiting=false;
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
    if (pending !== msg) return;

    if(msg.tool==="download_model" && autoModels)return executeCommand(msg);
    waiting=true;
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
      const win=await browser.windows.get(data.windowId).catch(()=>null);
      if(closed || !win || win.incognito || (panel.sender.tab && panel.sender.tab.windowId!==win.id))return;
      panels.set(panel,win.id);
      render(panel);
      return;
    }
    const id=panels.get(panel);
    if(id===undefined || closed)return;
    if(data.type==="connect" && !socket) return connect(data.port,data.secret,id,data.allowModels);
    if(!socket || id!==windowId)return;
    if(data.type==="stop")return disconnect("Disconnected");
    if(!paired)return;
    if(data.type==="models"){
      autoModels=data.enabled===true;
      statusText(status);
    }else if(data.type==="prompt"){
      socket.send(JSON.stringify({prompt:data.text}));
      statusText("Queued · retrieve browser_task in your MCP client");
    }else if(waiting && pending && pending.id===data.id){
      if(data.type==="allow") await executeCommand(pending,data.upload);
      if(data.type==="deny") reply(pending,null,"Denied by user");
    }
  });
});
