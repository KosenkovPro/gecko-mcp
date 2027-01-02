// Optional integration test. web-ext creates its own temporary Firefox profile.
const {pathToFileURL}=require("node:url");
const {randomBytes}=require("node:crypto");
const {prepare,publish}=require("../scripts/dev-update");
const {bridge}=require("../bridge");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const sleep=require("node:timers/promises").setTimeout;
const once=require("node:events").once;
(async()=>{
  const {cmd}=await import(process.env.WEB_EXT_ENTRY ? pathToFileURL(process.env.WEB_EXT_ENTRY).href : "web-ext");
  const probe=require("node:net").createServer().listen(0,"127.0.0.1");
  await once(probe,"listening");
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const serviceKey=randomBytes(32).toString("hex");
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"gecko-dev-"));
  const dir=path.join(temp,"extension");
  const server=bridge(serviceKey,port,()=>{});
  const filename="gecko-test-"+randomBytes(16).toString("hex")+".xpi";
  const downloads=path.join(temp,"downloads");
  fs.mkdirSync(downloads);
  const xpi=process.env.GECKO_TEST_XPI && fs.readFileSync(process.env.GECKO_TEST_XPI);
  function build(testDownload=false){
    const id=randomBytes(16).toString("hex");
    const files=prepare(require("../build")(),id);
    if(testDownload && xpi){
      // Exercise the same four-argument path as updates.js, without installing the file.
      files["background.js"]=Buffer.concat([files["background.js"],Buffer.from(
        "\n(async()=>{const bytes=Uint8Array.from(atob('"+xpi.toString("base64")+"'),c=>c.charCodeAt(0));"+
        "await saveVerified(new Blob([bytes],{type:'application/octet-stream'}),'"+filename+"' ,'xpi',AbortSignal.timeout(10000));"+
        "const w=await browser.windows.getLastFocused();connect("+port+",'"+serviceKey+"',w.id,false);})();\n")]);
    }else files["background.js"]=Buffer.concat([files["background.js"],Buffer.from(
      "\nbrowser.windows.getLastFocused().then(w=>connect("+port+",'"+serviceKey+"',w.id,false));\n")]);
    publish(dir,files,id);
    return id;
  }
  async function check(id){
    for(let i=0;i<60;i++){
      await sleep(250);
      try {
        const s=await server.call(i,"get_status",{});
        if(s.devBuild===id && s.connected && s.port===port)return;
      } catch{}
    }
    throw Error("Build not observed: "+id);
  }
  let runner;
  try {
    const first=build(true);
    const profile=path.join(temp,"profile");
    fs.mkdirSync(profile);
    runner=await cmd.run({firefoxProfile:profile,keepProfileChanges:true,sourceDir:dir,artifactsDir:temp,firefox:process.env.FIREFOX,
      pref:{"browser.download.folderList":2,"browser.download.dir":downloads.replaceAll("\\","/"),"browser.download.useDownloadDir":true},
      noReload:true,noInput:true,args:["-headless"],target:["firefox-desktop"],startUrl:["about:blank"]});
    await check(first);
    console.log("First build connected",first);
    if(xpi){
      const saved=[downloads,path.join(os.homedir(),"Downloads")].map(d=>path.join(d,filename)).find(f=>fs.existsSync(f));
      if(!saved||!fs.lstatSync(saved).isFile()||!fs.readFileSync(saved).equals(xpi))throw Error("XPI mismatch");
      fs.unlinkSync(saved);
      console.log("Firefox saved matching XPI bytes",xpi.length);
    }
    const second=build();
    await check(second);
    console.log("Updated build connected without restarting Firefox",second);
  } finally{
    try{await runner?.exit();}finally{server.close();await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:12,retryDelay:200});}
  }
})().catch(err=>{console.error(err.message);process.exitCode=1;});
