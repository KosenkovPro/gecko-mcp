ui("version").textContent = "v" + browser.runtime.getManifest().version;
ui("autoModels").checked=false;
let socket,
  paired = false,
  pending;
const channel = browser.runtime.connect({name:"gecko-panel"});
let confirmAttachment;
const confirmed=new Promise(resolve=>{confirmAttachment=resolve;});
const attached = new Promise(resolve=>window.addEventListener("DOMContentLoaded",resolve,{once:true})).then(()=>browser.windows.getCurrent()).then(win=>{
  if(win.incognito)throw Error("Private window");
  channel.postMessage({type:"attach",windowId:win.id});
  return confirmed;
});
let lastState;
async function diagnostics(){
  const state=lastState;
  if(!state)return;
  const lines=["Gecko MCP · "+browser.runtime.getManifest().version];
  const check=ok=>ok?"✓":"–";
  const granted=await browser.permissions.contains({permissions:["nativeMessaging"]});
  let helper=false;
  if(granted)try{
    helper=!!(await browser.runtime.sendNativeMessage("pro.kosenkov.gecko_mcp",{operation:"language"}))?.language;
  }catch{}
  lines.push(check(helper)+" Native Messaging");
  const ports=await Promise.all([8977,8978].map(async port=>{
    const own=state.paired && state.port===port;
    const available=!own && !state.elsewhere && await availableBridge(port);
    return profileName(port)+" · "+port+" · "+(own?tr("connected"):available?tr("connect"):tr("disconnected"));
  }));
  if(lastState!==state)return;
  lines.push(...ports,check(state.savedPort)+" "+tr("resume"),check(state.autoModels)+" Sketchfab · GLB",
    check(state.rememberGlb)+" "+tr("keepGlb"));
  if(state.retryCount && !state.paired)lines.push(tr("retrying"));
  lines.push(localStatus(state.status));
  ui("health").textContent=lines.join("\n");
}
ui("diagnostics").ontoggle=()=>{if(ui("diagnostics").open)diagnostics();};
ui("probe").onclick=diagnostics;
document.addEventListener("localechange",()=>{if(ui("diagnostics").open)diagnostics();});
for(const id of ["resume","rememberModels"])
  ui(id).onchange=()=>channel.postMessage({type:id,enabled:ui(id).checked});
channel.onMessage.addListener(state=>{
  confirmAttachment();
  if(!activeTransfer)renderTransfer(state.transfer);
  if(state.transferOnly)return;
  lastState=state;
  showSiteRules(state);
  ui("access").hidden=!state.grants;
  if(state.grants)refreshAccess(state);
  ui("resumeRow").hidden=state.elsewhere || !(state.savedPort || (state.paired && state.native));
  ui("resume").checked=!!state.savedPort;
  ui("rememberRow").hidden=!(state.paired && state.native && state.savedPort===state.port);
  ui("rememberModels").checked=state.rememberGlb;
  if(ui("diagnostics").open)diagnostics();
  detectLocale(state.systemLanguage);
  ui("connectionBox").classList.toggle("online",!!state.paired);
  ui("connectedHint").hidden=!state.paired;
  ui("connectionBox").dataset.port=state.paired ? String(state.port) : "";
  ui("moreDownloads").hidden=ui("downloads").hidden=!state.downloads;
  ui("tasks").hidden=!state.paired;
  ui("chatModes").hidden=state.active;
  siteState=state.downloads;
  if(state.downloads){
    ui("allSites").checked=state.downloads.allSites;
    renderSites();
  }
  if(!state.active){
    if(socket) disconnect(state.status);
    if(state.retryCount && !state.elsewhere)statusText("Retrying");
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
  ui("chatModes").hidden=false;
  ui("exchange").hidden = true;
  ui("command").value = "";
  resetOutput();
  ui("connect").hidden = false;
  ui("stop").hidden = ui("prompt").hidden = true;
  statusText(reason);
  if(reason==="Disconnected")suggestPort();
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
        const msg=JSON.parse(data);
        const valid=/^[a-f0-9]{64}$/.test(msg.challenge);
        if(valid)detectLocale(msg.language);
        finish(valid);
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
  if(!preferred){
    for(const [id,port] of [["nativeFox",8978],["nativeWolf",8977]]){
      ui(id).hidden=!available[ports.indexOf(port)];
    }
    ui("tip").hidden=!found;
    ui("profiles").hidden=!found;
  }
  ui("port").value = found || "";
  statusText(found?"Ready":"Offline");
}
ui("refresh").onclick=()=>{portEdited=false;statusText("Checking");suggestPort();};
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
browser.permissions.contains(nativePermission).then(async granted=>{
  nativeGranted=granted;
  if(granted && localeChoice==="auto"){
    try {
      const result=await browser.runtime.sendNativeMessage("pro.kosenkov.gecko_mcp",{operation:"language"});
      detectLocale(result?.language);
    } catch { /* Older helpers rely on the server language hint. */ }
  }
});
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
    ui("target").textContent = msg.expected || tr("window");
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
let displayedTransfer, savedLimit=500;
function renderTransfer(progress){
  displayedTransfer=progress;
  ui("progressBox").hidden=!progress;
  if(!progress)return;
  const {size,total,rate,eta,phase}=progress;
  const mb=n=>(n/MiB).toFixed(1);
  ui("phase").textContent=tr(phase);
  if(total)ui("meter").value=size/total;
  else ui("meter").removeAttribute("value");
  const remaining=eta ? " · ~"+Math.floor(eta/60)+":"+String(eta%60).padStart(2,"0") : "";
  ui("stats").textContent=mb(size)+(total?" / "+mb(total):"")+" MiB"+
    (phase==="receiving"?" · "+mb(rate)+" MiB/s"+remaining:"");
}
ui("cancelFile").onclick=()=>{
  if(activeTransfer)activeTransfer.controller.abort(Error("Download cancelled"));
  else if(displayedTransfer)channel.postMessage({type:"cancelTransfer",id:displayedTransfer.id});
};
function showLimit(n){
  savedLimit=n;
  ui("limit").value=[100,500,1024,5120,0].includes(n)?String(n):"custom";
  ui("limitForm").hidden=ui("limit").value!=="custom";
  ui("customLimit").value=n || 500;
  ui("limitHint").textContent="Sketchfab · HTTPS · "+(n?n+" MiB":tr("unlimited"));
}
async function setLimit(n){
  if(!validLimit(n))return;
  try {await browser.storage.local.set({limitMiB:n});showLimit(n);}
  catch{showLimit(savedLimit);ui("limitHint").textContent="Storage error";}
}
ui("limit").onchange=()=>{
  const value=ui("limit").value;
  if(value==="custom"){ui("limitForm").hidden=false;ui("customLimit").focus();}
  else setLimit(Number(value));
};
ui("limitForm").onsubmit=e=>{e.preventDefault();setLimit(ui("customLimit").valueAsNumber);};
browser.storage.onChanged.addListener((changes,area)=>{
  if(area==="local" && changes.limitMiB)readLimit().then(showLimit);
});
document.addEventListener("localechange",()=>{showLimit(savedLimit);renderTransfer(displayedTransfer);});
readLimit().then(showLimit);
let accessOrigin;
const groups=["read","capture","links","tabs"];
function renderAccess(){
  const rules=new Map(lastState?.grants||[]);
  const scope=ui("scope").value;
  ui("tabsRow").hidden=scope!=="*";
  ui("rememberAccessRow").hidden=scope!=="*" || !lastState?.native || !lastState.savedPort || lastState.savedPort!==lastState.port;
  ui("rememberAccess").checked=!!lastState?.rememberAccess;
  ui("rememberAccess").disabled=!rules.has("*");
  for(const group of groups){
    const box=ui(group+"Access");
    box.disabled=!scope || (scope!=="*" && rules.get("*")?.includes(group));
    box.checked=!!scope && (rules.get(scope)?.includes(group)||rules.get("*")?.includes(group)||false);
  }
  ui("accessList").textContent=[...rules].map(([key,list])=>
    (key==="*"?tr("everySite"):key)+" · "+list.map(g=>tr(g+"Access")).join(", ")).join("\n");
  ui("revokeAccess").disabled=!rules.size&&!lastState?.rules?.length;
}
async function refreshAccess(state,reset=false){
  const old=ui("scope").value;
  let site;
  try{
    const url=state.review?.expected || (await browser.tabs.query({active:true,currentWindow:true}))[0]?.url;
    site=safeUrl(url).origin;
  }catch{}
  if(lastState!==state)return;
  const scopes=new Set([site,...state.grants.map(([s])=>s)].filter(s=>s && s!=="*"));
  const options=[...scopes].map(s=>new Option(s,s));
  if(!site)options.unshift(new Option("—",""));
  options.push(new Option(tr("everySite"),"*"));
  ui("scope").replaceChildren(...options);
  if(!reset && accessOrigin===site && (old==="*"||scopes.has(old)))ui("scope").value=old;
  else ui("scope").value=site||"";
  accessOrigin=site;
  renderAccess();
}
ui("access").ontoggle=()=>{if(ui("access").open && lastState?.grants)refreshAccess(lastState,true);};
ui("scope").onchange=renderAccess;
for(const group of groups)ui(group+"Access").onchange=e=>{
  channel.postMessage({type:"access",scope:ui("scope").value,group,enabled:e.target.checked,id:pending?.id});
};
ui("rememberAccess").onchange=e=>channel.postMessage({type:"rememberAccess",enabled:e.target.checked});
ui("revokeAccess").onclick=()=>channel.postMessage({type:"revokeAccess"});
document.addEventListener("localechange",()=>{if(lastState?.grants)refreshAccess(lastState);});

ui("collectionPanel").ontoggle=async()=>{
  if(!ui("collectionPanel").open)return;
  const origins=new Set();
  for(const tab of await browser.tabs.query({currentWindow:true})){
    try{const url=safeUrl(tab.url);if(url.protocol==="https:"&&!tab.incognito)origins.add(url.origin);}catch{}
  }
  const box=ui("collectionSites");
  box.replaceChildren();
  ui("collectionAllow").disabled=true;
  for(const origin of [...origins].sort()){
    const item=document.createElement("label"),check=document.createElement("input");
    check.type="checkbox";check.value=origin;
    check.onchange=()=>{ui("collectionAllow").disabled=!box.querySelector("input:checked");};
    item.append(check,document.createTextNode(origin));box.append(item);
  }
};
ui("collectionAllow").onclick=()=>{
  const origins=[...ui("collectionSites").querySelectorAll("input:checked")].map(x=>x.value);
  channel.postMessage({type:"collectionSites",origins,remember:!!lastState?.native&&ui("collectionPersist").checked,id:pending?.id});
  ui("collectionPanel").open=false;
};
function showSiteRules(state){
 const ru=language()==="ru";
 ui("collectionTitle").textContent=ru?"Сбор данных с выбранных сайтов":"Collect from selected sites";
 ui("collectionHelp").textContent=ru?
   "Все клиенты MCP смогут читать страницы, прокручивать списки, нажимать «Показать ещё», переходить по ссылкам внутри сайта, открывать и закрывать свои фоновые вкладки, сохранять изображения с внешних источников страницы и PDF с сайта. До отключения, если не запомнить. Открытые сайты в этом окне:":
   "All MCP clients can read pages, scroll, load more, follow site links, open and close agent tabs, save page images including external sources and same-site PDFs. Until disconnect unless remembered. Open sites in this window:";
 ui("collectionPersistRow").hidden=!state.native;
 ui("collectionRemember").textContent=ru?"Запомнить для этого порта":"Remember for this port";
 ui("collectionAllow").textContent=ru?"Разрешить сбор для выбранных сайтов":"Allow collection on selected sites";
 const names=ru?["В этой вкладке","Для сайта до отключения","Запомнить для сайта"]:["This tab","Site until disconnect","Remember for site"];
 ui("ruleChoice").hidden=!state.rule;
 ui("ruleTitle").textContent=ru?"Разрешить это действие всем клиентам MCP":"Allow this operation for all MCP clients";
 ui("ruleSpec").textContent=state.rule?JSON.stringify(state.rule,null,2).replace(/[\u202a-\u202e\u2066-\u2069]/g,"�"):"";
 for(const [i,scope] of ["tab","session","remember"].entries()){
   const button=ui(["ruleTab","ruleSession","ruleRemember"][i]);
   button.textContent=names[i];button.disabled=(!state.review?.args?.tabId&&!state.review?.args?.sourceTabId&&i===0)||(i===2&&!state.native);
   button.onclick=()=>channel.postMessage({type:"saveRule",id:state.review?.id,scope});
 }
 ui("siteRules").replaceChildren();
 for(const r of state.rules||[]){
   const item=document.createElement("details"),summary=document.createElement("summary"),remove=document.createElement("button"),spec=document.createElement("pre");
   summary.textContent=r.spec.origin+" · "+(r.spec.group==="collection"&&ru?"Сбор данных":r.spec.group);
   spec.textContent=[names[["tab","session","remember"].indexOf(r.scope)],r.tab||"",new Date(r.created).toLocaleString(),JSON.stringify(r.spec,null,2)].join("\n");
   remove.textContent=ru?"Отозвать":"Revoke";
   remove.onclick=()=>channel.postMessage({type:"removeRule",id:r.id});
   item.append(summary,spec,remove);ui("siteRules").append(item);
 }
}

function manualUpdateHelp(){
  const ru=language()==="ru";
  ui("manualTitle").textContent=ru?"Обновление вручную":"Manual update";
  ui("manualHint").textContent=ru?
    "Установите подписанный XPI с более новой версией через меню шестерёнки → Установить дополнение из файла. Откройте в адресной строке:":
    "Use the gear menu → Install Add-on From File to install a newer signed XPI. Open in the address bar:";
  ui("devHint").textContent=ru?
    "Для локальной разработки загрузите временный DEV-манифест. После перезапуска Firefox его нужно загрузить снова:":
    "For local development, load the temporary DEV manifest again after each Firefox restart:";
}
document.addEventListener("localechange",manualUpdateHelp);
manualUpdateHelp();
