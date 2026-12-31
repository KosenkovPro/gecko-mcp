const ui = (id) => document.getElementById(id);
ui("version").textContent = "v" + browser.runtime.getManifest().version;
if (navigator.language.startsWith("ru")) {
  ui("modelLabel").textContent = "Скачивать бесплатные GLB без подтверждения в этом сеансе";
  ui("modelHint").textContent = "Войдите на Sketchfab. Отдельный ключ не нужен. После подключения панель можно закрыть. Alt+M открывает её для подтверждений. Лимит на файл — 100 МиБ.";
}
const russian=navigator.language.startsWith("ru");
if(russian){
  ui("dlTitle").textContent="Загрузки · HTTPS";
  ui("dlHint").textContent="PNG, JPEG, WebP и GLB до 100 МиБ без cookies и перенаправлений. Для остальных файлов нужно подтверждение.";
  ui("dlAll").textContent="Разрешить эти форматы со всех сайтов на время подключения";
  ui("resetSites").textContent="Сбросить разрешения для сайтов";
  ui("dlScope").textContent="Разрешить эти форматы с этого сайта";
  ui("sessionSite").textContent="На время подключения";
  ui("trustSite").textContent="Запомнить сайт";
}
ui("autoModels").checked = false;
const statusText = (text) => (ui("status").textContent = text);
let socket,
  paired = false,
  pending;
const channel = browser.runtime.connect({name:"gecko-panel"});
const attached = new Promise(resolve=>window.addEventListener("DOMContentLoaded",resolve,{once:true})).then(()=>browser.windows.getCurrent()).then(win=>{
  if(win.incognito)throw Error("Private window");
  channel.postMessage({type:"attach",windowId:win.id});
});
channel.onMessage.addListener(state=>{
  ui("downloads").hidden=!state.downloads;
  if(state.downloads){
    const {allSites,session,trusted}=state.downloads;
    ui("allSites").checked=allSites;
    ui("sites").textContent=[
      session.length && (russian?"Временно · ":"Session · ")+session.join(", "),
      trusted.length && (russian?"Сохранено · ":"Saved · ")+trusted.join(", ")
    ].filter(Boolean).join(" / ");
  }
  if(!state.active){
    if(socket) disconnect(state.status);
    if(!paired && !chatSession && state.elsewhere){
      ui("connect").hidden=true;
      statusText(state.status);
    } else if(!paired && !chatSession)ui("connect").hidden=false;
    return;
  }
  if(chatSession || (!socket && paired))return;
  socket=channel;
  paired=state.paired;
  ui("chat").hidden=ui("manual").hidden=ui("connect").hidden=true;
  ui("stop").hidden=false;
  ui("prompt").hidden=!paired;
  ui("port").value=state.port;
  ui("autoModels").checked=state.autoModels;
  statusText(state.status);
  if(!state.review)clearReview();
  else if(state.review.id!==pending?.id){
    clearReview();
    pending=state.review;
    ui("grant").hidden=!state.site;
    ui("origin").textContent=state.site||"";
    displayReview(pending);
  }
});
channel.onDisconnect.addListener(()=>{if(socket)disconnect("Background disconnected. Reopen this panel.");});
ui("autoModels").onchange=()=>{
  if(socket && paired)channel.postMessage({type:"models",enabled:ui("autoModels").checked});
};
ui("allSites").onchange=()=>channel.postMessage({type:"allSites",enabled:ui("allSites").checked});
ui("resetSites").onclick=()=>channel.postMessage({type:"resetSites"});
for(const type of ["sessionSite","trustSite"])
  ui(type).onclick=()=>channel.postMessage({type,id:pending?.id,origin:ui("origin").textContent});
function clearReview() {
  ui("grant").hidden=true;
  pending?.controller?.abort();
  pending = null;
  ui("review").hidden = true;
  ui("file").value = "";
  ui("details").textContent = ui("target").textContent = "";
}
function disconnect(reason) {
  ui("downloads").hidden=true;
  ui("modelOptions").hidden = false;
  ui("autoModels").checked = false;
  endChat();

  socket = null;
  paired = false;
  clearReview();
  requests.clear();
  browser.webRequest.onCompleted.removeListener(record);
  ui("manual").hidden = false;
  ui("exchange").hidden = true;
  ui("command").value = "";
  resetOutput();
  ui("connect").hidden = false;
  ui("stop").hidden = ui("prompt").hidden = true;
  statusText(reason);
}
ui("stop").onclick = () => socket ? channel.postMessage({type:"stop"}) : disconnect("Disconnected");
// A listening server can already be paired. Busy peers close before the
// challenge. Never send a proof or a key during discovery.
function availableBridge(port) {
  return new Promise((resolve) => {
    const probe = new WebSocket("ws://127.0.0.1:" + port + "/bridge");
    const finish = (available) => {
      clearTimeout(timer);
      probe.onmessage = probe.onclose = probe.onerror = null;
      probe.close();
      resolve(available);
    };
    const timer = setTimeout(() => finish(false), 1200);
    probe.onclose = probe.onerror = () => finish(false);
    probe.onmessage = ({ data }) => {
      try {
        finish(/^[a-f0-9]{64}$/.test(JSON.parse(data).challenge));
      } catch {
        finish(false);
      }
    };
  });
}
let portEdited = false, lookup = 0;
ui("port").oninput = () => { portEdited = true; };
async function suggestPort(preferred, check = availableBridge) {
  const generation = ++lookup;
  if (portEdited) return;
  const ports = preferred ? [preferred] : [8977, 8978];
  const available = await Promise.all(ports.map(check));
  if (generation !== lookup || portEdited || ui("connect").hidden) return;
  const found = ports.find((_, index) => available[index]);
  ui("port").value = found || "";
  if (!found)
    statusText(preferred ? "Profile port " + preferred + " busy or offline. Check the server or enter a custom port." : "No available MCP server on 8977 or 8978. Start one or enter a custom port.");
  else statusText("Available MCP server · " + found);
}
suggestPort();
// Read the local pairing key only in the extension. Never send the file to a tab.
ui("pairingFile").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  ui("key").value = "";
  if (!file) return;
  try {
    const ports = new Map([
      ["pairing.key", null],
      ["pairing-Firefox.key", 8978],
      ["pairing-LibreWolf.key", 8977],
    ]);
    if (!ports.has(file.name) || file.size > 66) throw Error();
    const secret = (await file.text()).trim();
    if (!/^[a-f0-9]{64}$/.test(secret)) throw Error();
    if (ui("connect").hidden) return;
    await suggestPort(ports.get(file.name));
    if (ui("connect").hidden) return;
    ui("key").value = secret;
    if (ui("port").value) statusText("Local key loaded. Press Connect.");
  } catch {
    statusText("Select pairing.key, pairing-Firefox.key or pairing-LibreWolf.key.");
  }
};
let nativeGranted=false;
const nativePermission={permissions:["nativeMessaging"]};
browser.permissions.contains(nativePermission).then(granted=>{nativeGranted=granted;});
browser.permissions.onRemoved.addListener(({permissions})=>{
  if(permissions?.includes("nativeMessaging"))nativeGranted=false;
});
for (const [button,port] of [["nativeFox",8978],["nativeWolf",8977]]) {
  ui(button).onclick=async () => {
    try {
      if (!nativeGranted && !await browser.permissions.request(nativePermission))
        return statusText("Local pairing permission declined. Use manual pairing.");
      nativeGranted=true;
      await attached;
      if (ui("connect").hidden) return;
      ++lookup;
      ui("key").value="";
      channel.postMessage({type:"native",port,allowModels:ui("autoModels").checked});
    } catch { statusText("Quick connect unavailable. Use manual pairing."); }
  };
}
ui("connect").onsubmit = async (event) => {
  event.preventDefault();
  ui("chat").hidden = ui("manual").hidden = ui("connect").hidden = true;
  ui("stop").hidden = false;
  statusText("Connecting…");
  const secret = ui("key").value;
  const port = Number(ui("port").value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    return disconnect("Invalid port");
  ui("key").value = "";
  await attached;
  channel.postMessage({type:"connect",port,secret,allowModels:ui("autoModels").checked});
};
function reply(msg, result, error) {
  if (!msg || pending !== msg) return;
  if (!socket) {
    clearReview();
    ui("output").hidden = false;
    if (!error && msg.tool === "screenshot") {
      ui("image").src = "data:image/png;base64," + result;
      ui("image").hidden = false;
    } else ui("result").value = error || JSON.stringify(result, null, 2);
    statusText(error || "Completed · " + msg.tool);
    if (chatSession) chatResult(msg, error, result);
    return;
  }
  channel.postMessage({type:"deny",id:msg.id});
  clearReview();
  if(error)statusText(error);
}
ui("reject").onclick = () => reply(pending, null, "Denied by user");
ui("allow").onclick = async () => {
  const msg = pending;
  if (!msg || !paired || ui("review").hidden) return;
  await executeCommand(msg);
};
async function executeCommand(msg) {
  ui("review").hidden = true;
  try {
    let upload;
    if (msg.tool === "upload_file") {
      const file = ui("file").files[0];
      if (!file || file.size > 5242880)
        throw Error("Pick one file up to 5 MiB");
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      upload = { name: file.name, type: file.type, data };
    }
    if(pending!==msg)return;
    if(socket)channel.postMessage({type:"allow",id:msg.id,upload});
    else reply(msg, await runTool(msg, upload));
  } catch (e) {
    reply(msg, null, String(e));
  }
}
ui("prompt").onsubmit = (event) => {
  event.preventDefault();
  channel.postMessage({type:"prompt",text:ui("task").value});
  ui("task").value = "";
  statusText("Queued · retrieve browser_task in your MCP client");
};

async function reviewCommand(msg) {
  if (pending) throw Error("Review the current command first");
  validateCommand(msg);
  pending = msg;
  try {
    if (msg.args.url) msg.args.url = safeUrl(msg.args.url).href;
    if (msg.args.tabId) msg.expected = await target(msg.args.tabId);
    if (pending !== msg) return;
    displayReview(msg);
  } catch (e) {
    reply(msg, null, String(e));
  }
}
function displayReview(msg) {
    ui("name").textContent = msg.tool;
    ui("target").textContent = msg.expected || "This window";
    ui("details").textContent = JSON.stringify(msg.args, null, 2).replace(
      /[\u202a-\u202e\u2066-\u2069]/g,
      "�",
    );
    ui("file").hidden = msg.tool !== "upload_file";
    ui("review").hidden = false;
}
function resetOutput() {
  ui("output").hidden = ui("image").hidden = true;
  ui("image").removeAttribute("src");
  ui("result").value = "";
  ui("insert").hidden = true;
}
ui("manual").onclick = async () => {
  ui("modelOptions").hidden = true;
  ui("key").value = "";
  ui("chat").hidden = true;
  ui("manualSteps").hidden = false;
  ui("manual").hidden = ui("connect").hidden = true;
  try {
    const win = await browser.windows.getCurrent();
    if (win.incognito) throw Error("Private window");
    windowId = win.id;
    paired = true;
    browser.webRequest.onCompleted.addListener(record, {
      urls: ["http://*/*", "https://*/*"],
      windowId,
    });
    ui("instructions").value = chatInstructions();
    ui("stop").hidden = ui("exchange").hidden = false;
    statusText("Manual · no connection to chat");
  } catch (e) {
    disconnect(String(e));
  }
};
ui("import").onsubmit = async (event) => {
  event.preventDefault();
  if (!paired || socket || pending) return;
  resetOutput();
  try {
    const cmd = parseCommand(ui("command").value);
    ui("command").value = "";
    await reviewCommand(cmd);
  } catch (e) {
    statusText(String(e));
  }
};
for (const id of ["instructions", "result"])
  ui(id).onclick = () => {
    if (ui(id).readOnly) ui(id).select();
  };
