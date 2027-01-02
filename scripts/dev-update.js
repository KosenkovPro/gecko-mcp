"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const sleep = require("node:timers/promises").setTimeout;

function prepare(files, id) {
  const manifest = JSON.parse(files["manifest.json"]);
  manifest.name += " · DEV";
  delete manifest.browser_specific_settings.gecko.update_url;
  manifest.content_security_policy = manifest.content_security_policy.replace(
    "connect-src ", "connect-src 'self' ");
  manifest.background.scripts.push("dev-runtime.js");
  files["updates.js"] = Buffer.from(
    fs.readFileSync(path.join(__dirname,"dev-panel.js"),"utf8").replace("__BUILD__",id.slice(0,12)));
  files["manifest.json"] = Buffer.from(JSON.stringify(manifest,null,2));
  files["dev-runtime.js"] = Buffer.from(
    'const geckoDevBuild = "' + id + '";\n' +
    fs.readFileSync(path.join(__dirname, "dev-runtime.js"),"utf8"));
  for (const name of manifest.background.scripts)
    if (!files[name]) throw Error("Missing script "+name);
  for (const [name, bytes] of Object.entries(files))
    if (name.endsWith(".js")) new vm.Script(bytes.toString(), {filename:name});
  return files;
}

function publish(dir, files, id) {
  fs.mkdirSync(dir,{recursive:true});
  if (fs.lstatSync(dir).isSymbolicLink()) throw Error("Unexpected development folder");
  const marker = path.join(dir,"dev-build.json");
  if (fs.existsSync(marker)) {
    const current = fs.readFileSync(path.join(dir,"manifest.json"));
    if (!current.equals(files["manifest.json"]))
      throw Error("Manifest changed. Inspect permissions, then use a clean DEV folder and reinstall the temporary extension.");
  }
  const lock=path.join(dir,".building");
  const fd=fs.openSync(lock,"wx");
  try {
    // Commit the marker last. No executable content is read by the watcher.
    for(const [name,bytes] of [...Object.entries(files),["dev-build.json",JSON.stringify({id})]]) {
      if(!/^[a-z0-9._-]+$/i.test(name)) throw Error("Invalid file name");
      const file=path.join(dir,name), tmp=file+"."+id;
      fs.writeFileSync(tmp,bytes,{flag:"wx"});
      fs.renameSync(tmp,file);
    }
  } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}

function findLoaded(dir,profile,id){
  if(!/^[a-f0-9]{32}$/.test(id)||!["Firefox","LibreWolf"].includes(profile)||!fs.existsSync(dir))return;
  const names=fs.readdirSync(dir,{withFileTypes:true}).filter(entry=>{
    if(!entry.isDirectory()||!new RegExp("^dev-"+profile+"(?:-[a-z0-9]+)*$").test(entry.name))return false;
    const file=path.join(dir,entry.name,"dev-build.json");
    return fs.existsSync(file)&&fs.lstatSync(file).isFile()&&JSON.parse(fs.readFileSync(file)).id===id;
  });
  if(names.length>1)throw Error("Ambiguous DEV folder");
  if(names.length)return path.join(dir,names[0].name);
}

async function main() {
  const [profile="Firefox",mode="--update",extra]=process.argv.slice(2);
  if(extra || !["Firefox","LibreWolf"].includes(profile) ||
     !["--prepare","--prepare-next","--update","--status"].includes(mode))
    throw Error("Expected Firefox|LibreWolf and --prepare|--prepare-next|--update|--status");
  const port=profile==="Firefox"?8978:8977;
  process.env.GECKO_MCP_PROFILE=profile;
  const suffix=process.env.GECKO_DEV_SLOT||"";
  if(suffix&&!/^[a-z0-9]{1,24}$/.test(suffix))throw Error("Invalid DEV slot");
  const base=path.resolve(__dirname,"../dist/dev-"+profile+(suffix?"-"+suffix:""));
  const preparing=mode==="--prepare" || mode==="--prepare-next";
  let dir=mode==="--prepare-next" ? base+"-next" : base;
  let marker=path.join(dir,"dev-build.json");
  if(preparing && fs.existsSync(marker)){
    console.log("Existing DEV manifest",path.join(dir,"manifest.json"));
    return;
  }
  let client, seq=0;
  const status=()=>client.call(++seq,"get_status",{});
  try {
    if(!preparing){
      client=require("../model-relay").client(require("../bridge").getKey(false),port,true);
      const s=await status();
      const loaded=findLoaded(path.dirname(base),profile,s.devBuild);
      if(loaded && (!suffix || loaded===base || loaded===base+"-next")){
        dir=loaded;
        marker=path.join(dir,"dev-build.json");
      }
      if(mode==="--status") {
        console.log({profile,dir,version:s.version,autoReload:s.devAutoReload,loaded:s.devBuild||null,
          prepared:fs.existsSync(marker)?JSON.parse(fs.readFileSync(marker)).id:null});
        return;
      }
      if(!s.devBuild || s.port!==port || !s.connected) throw Error("Load the unpacked DEV manifest first");
      if(!fs.existsSync(marker) || JSON.parse(fs.readFileSync(marker)).id!==s.devBuild)
        throw Error("Loaded DEV build does not match this directory. Check --status and about:debugging.");
      if(s.devAutoReload===false) throw Error("Enable local DEV updates in the sidebar first");
      if(!s.devReconnect) throw Error("Enable native startup reconnect in the sidebar first");
      if(s.transfer || s.waiting || s.jobs?.some(j=>["running","paused"].includes(j.state)))
        throw Error("Extension is busy; finish active jobs first");
    }
    const id=crypto.randomBytes(16).toString("hex");
    const files=prepare(require("../build")(),id);
    publish(dir,files,id);
    console.log("Prepared",id,path.join(dir,"manifest.json"));
    if(!client)return;
    for(let i=0;i<20;i++) {
      await sleep(1200);
      const s=await status().catch(()=>null);
      if(s?.connected && s.port===port && s.devBuild===id){
        console.log("Verified",profile,s.version,id);
        return;
      }
    }
    throw Error("New build not confirmed. Check Alt+M and about:debugging, then run --status.");
  } finally {client?.close();}
}
module.exports={prepare,publish,findLoaded};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
