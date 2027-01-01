const ui=id=>document.getElementById(id);
let systemLocale="en", localeChoice="auto", lastProfile, statusValue="Checking", siteState;
const language=()=>localeChoice==="auto"?systemLocale:localeChoice;
const tr=key=>languages[language()][key] || languages.en[key];
const profileName=port=>Number(port)===8978?"Firefox":Number(port)===8977?"LibreWolf":"MCP";
const picker=ui("language");
picker.add(new Option("System","auto"));
for(const [code,name] of Object.entries(languageNames))picker.add(new Option(name,code));

function localStatus(value){
  const [head,arg]=value.split(" · ");
  if(head==="Connected")return tr("connected")+" · "+profileName(arg)+" · "+arg;
  const key={Retrying:"retrying",Checking:"checking",Disconnected:"disconnected","Connected in another window":"elsewhere","Open an existing conversation on chatgpt.com first.":"checkChat",Ready:"ready",Offline:"offline",
    "Connecting…":"connecting",Review:"wait",Running:"running",Completed:"done",
    "Denied by user":"blocked","Manual":"manual","Linked to this conversation":"connected",
    "Draft inserted. Check it in ChatGPT and press Send.":"draft",
    "Queued":"done","Local key loaded. Press Connect.":"keyLoaded"}[head];
  if(key && typeof key==="string")return tr(key)+(arg && ["Review","Running","Completed"].includes(head)?" · "+arg:"");
  if(/^(Native helper|Local pairing|Quick connect)/.test(value))return tr("helper");
  if(/^(Connection failed|Disconnected\.|Pairing timed|Quick connect|Local pairing|Background disconnected)/.test(value))return tr("failed");
  return value;
}
function statusText(value){
  statusValue=value;
  ui("status").textContent=localStatus(value);
  const port=ui("connectionBox").dataset.port;
  if(port)ui("connectedHint").textContent=(value.startsWith("Connected · ")?tr("window"):tr("connected")+" · "+profileName(port))+" · "+tr("close");
  ui("refresh").textContent=tr(value==="Ready"?"check":"retry");
  ui("refresh").hidden=value!=="Ready" && !/^(Offline|Disconnected|Connection failed|Pairing timed|Native helper|Quick connect|Local pairing)/.test(value);
}
function renderSites(){
  if(!siteState)return;
  const {session,trusted}=siteState;
  ui("sites").textContent=[
    session.length && tr("session")+" · "+session.join(", "),
    trusted.length && tr("remember")+" · "+trusted.join(", ")
  ].filter(Boolean).join(" / ");
}
function translate(){
  const lang=language();
  document.documentElement.lang=lang;
  document.documentElement.dir=lang==="ar"?"rtl":"ltr";
  picker.value=localeChoice;
  picker.options[0].textContent=tr("auto")+" · "+languageNames[systemLocale];
  document.querySelectorAll("[data-t]").forEach(el=>el.textContent=tr(el.dataset.t));
  for(const [id,key] of Object.entries({modelLabel:"models",dlAll:"all",resetSites:"clear",
    dlScope:"site",sessionSite:"session",trustSite:"remember",reject:"reject",allow:"allow"}))
    ui(id).textContent=tr(key);
  ui("modelHint").textContent=tr("login")+" · ≤ 100 MiB";
  ui("dlTitle").textContent="HTTPS · ≤ 100 MiB";
  ui("dlHint").textContent="PNG · JPEG · WebP · GLB";
  ui("guide").href="https://github.com/KosenkovPro/gecko-mcp"+(lang==="ru"?"/blob/main/README.ru.md":"#download-and-use");
  for(const [id,port] of [["nativeFox",8978],["nativeWolf",8977]]){
    ui(id).textContent=tr("connect")+" · "+profileName(port);
    ui(id).classList.toggle("preferred",port===lastProfile);
  }
  statusText(statusValue);
  renderSites();
  document.dispatchEvent(new Event("localechange"));
}
function detectLocale(value){
  if(!value)return;
  const next=resolveLanguage(value);
  if(systemLocale!==next){
    systemLocale=next;
    translate();
  }
}
function applyLanguage(value){
  localeChoice=Object.hasOwn(languages,value)?value:"auto";
  translate();
}
picker.onchange=()=>{
  applyLanguage(picker.value);
  browser.storage.local.set({language:localeChoice}).catch(()=>{});
};
browser.storage.onChanged.addListener((changes,area)=>{
  if(area!=="local")return;
  if(changes.language)applyLanguage(changes.language.newValue);
  if(changes.lastProfile){lastProfile=changes.lastProfile.newValue;translate();}
});
translate();
browser.storage.local.get(["language","lastProfile"]).then(data=>{
  lastProfile=data.lastProfile;
  applyLanguage(data.language);
}).catch(()=>{});
