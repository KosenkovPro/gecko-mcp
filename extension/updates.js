// The sidebar checks metadata only. Browser-managed updates stay enabled.
(() => {
  const feed = "https://raw.githubusercontent.com/KosenkovPro/gecko-mcp/extension-updates/updates.json";
  const base = "https://github.com/KosenkovPro/gecko-mcp/releases/download/v";
  const id = "gecko-mcp@kosenkov.pro";
  const semver = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;
  function compare(a,b) {
    if (!semver.test(a) || !semver.test(b)) throw Error("Invalid release");
    const x = a.split("."), y = b.split(".");
    return x[0]-y[0] || x[1]-y[1] || x[2]-y[2];
  }
  function select(data, installed) {
    const list = data?.addons?.[id]?.updates;
    if (!Array.isArray(list) || list.length !== 1) throw Error("Invalid feed");
    const {version, update_link, update_hash, applications} = list[0];
    if (typeof version !== "string" || !semver.test(version) ||
        update_link !== base+version+"/gecko-mcp.xpi" ||
        typeof update_hash !== "string" || !/^sha256:[a-f0-9]{64}$/.test(update_hash))
      throw Error("Untrusted update");
    return compare(version,installed)>0 ?
      {version, url:update_link, hash:update_hash, minimum:applications?.gecko?.strict_min_version} : null;
  }

  async function bytes(url,limit,packageFile=false) {
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(), packageFile ? 30000 : 8000);
    try {
      const response = await fetch(url,{
        cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer",
        redirect: packageFile ? "follow" : "error", signal:controller.signal
      });
      if (response.status!==200 || !response.body ||
          (response.url!==url && !(packageFile &&
            new URL(response.url).origin==="https://release-assets.githubusercontent.com")))
        throw Error("Unexpected update response");
      if (Number(response.headers.get("content-length"))>limit) throw Error("Too large");
      const reader=response.body.getReader(), chunks=[];
      let length=0;
      for (;;) {
        const {value,done}=await reader.read();
        if (done)break;
        length+=value.byteLength;
        if(length>limit)throw Error("Too large");
        chunks.push(value);
      }
      return new Blob(chunks).arrayBuffer();
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  async function verify(buffer,hash) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",buffer));
    const actual = Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
    if ("sha256:"+actual!==hash || new DataView(buffer).getUint32(0)!==0x504b0304)
      throw Error("Package integrity check failed");
  }

  if (typeof document==="undefined") {
    if (typeof module!=="undefined") module.exports={select,verify};
    return;
  }
  const text=document.getElementById("updateMessage");
  const button=document.getElementById("updateAction");
  const ru=browser.i18n.getUILanguage().startsWith("ru");
  const t=(en,rus)=>ru?rus:en;
  const installed=browser.runtime.getManifest().version;
  const checkLabel=t("Check","Проверить");
  const updateLabel=t("Update","Обновить");
  function display(message,label,action) {
    text.textContent=message;
    button.textContent=label || checkLabel;
    button.disabled=!action;
    button.onclick=action ? event=>{ if(event.isTrusted && !button.disabled)action(); } : null;
  }
  async function check() {
    display(t("Checking for updates…","Проверяем обновления…"));
    try {
      const data=await bytes(feed,32768);
      const next=select(JSON.parse(new TextDecoder().decode(data)),installed);
      if(!next)return display(t("Up to date","Версия актуальна"),checkLabel,check);
      const info=await browser.runtime.getBrowserInfo();
      if(parseInt(info.version,10)<parseInt(next.minimum,10))
        return display(t("Update your browser first","Сначала обновите браузер"),checkLabel,check);
      display(t("Available","Доступна версия")+" v"+next.version,updateLabel,()=>update(next));
    } catch {
      display(t("Could not check GitHub","Не удалось проверить GitHub"),t("Retry","Повторить"),check);
    }
  }
  async function update(next) {
    display(t("Preparing update…","Готовим обновление…"),updateLabel);
    try {
      const data=await bytes(next.url,4*1024*1024,true);
      await verify(data,next.hash);
      const file=await saveVerified(new Blob([data],{type:"application/octet-stream"}),
        "gecko-mcp-"+next.version+".xpi","xpi",AbortSignal.timeout(30000));
      const show=()=>browser.downloads.show(file.downloadId).catch(()=>{});
      display(t("Drag "+file.filename+" from Downloads into this browser and confirm.",
        "Перетащите "+file.filename+" из загрузок в окно этого браузера и подтвердите установку."),
        t("Show file","Показать файл"),show);
      await show();
    } catch {
      display(t("Could not download or verify XPI","Не удалось скачать или проверить XPI"),t("Retry","Повторить"),check);
    }
  }
  check();
})();
