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
  function build(){
    const id=randomBytes(16).toString("hex");
    const files=prepare(require("../build")(),id);
    files["background.js"]=Buffer.concat([files["background.js"],Buffer.from(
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
    const first=build();
    runner=await cmd.run({sourceDir:dir,artifactsDir:temp,firefox:process.env.FIREFOX,
      noReload:true,noInput:true,args:["-headless"],target:["firefox-desktop"],startUrl:["about:blank"]});
    await check(first);
    console.log("First build connected");
    await check(build());
    console.log("Updated build connected without restarting Firefox");
  } finally{
    try{await runner?.exit();}finally{server.close();fs.rmSync(temp,{recursive:true,force:true});}
  }
})().catch(err=>{console.error(err.message);process.exitCode=1;});
