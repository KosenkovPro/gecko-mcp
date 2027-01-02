"use strict";
// Test before activation. Never attach the development runner to a real browser profile.
const fs=require("node:fs"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {randomBytes}=require("node:crypto");
const {prepare,publish}=require("./dev-update");
const root=path.resolve(__dirname,"..");
const run=(...args)=>execFileSync(process.execPath,args,{cwd:root,stdio:"inherit"});
async function main(){
  process.chdir(root);
  const [mode="check",extra]=process.argv.slice(2);
  if(extra||!["check","apply"].includes(mode))throw Error("Expected check or apply");
  run("--test",...fs.readdirSync("test").filter(f=>f.endsWith(".test.js")).map(f=>"test/"+f));
  if(mode==="apply"){
    run("scripts/dev-update.js","Firefox","--update");
    return;
  }
  const store=path.resolve("dist/local-runner");
  const entry=path.join(store,"node_modules/web-ext/index.js");
  if(!fs.existsSync(entry)){
    if(!process.env.npm_execpath)throw Error("Use npm run dev:local");
    fs.mkdirSync(store,{recursive:true});
    run(process.env.npm_execpath,"install","--prefix",store,"--no-audit","--no-fund",
      "--ignore-scripts","--no-save","web-ext@10.10.0");
  }
  if(require(path.join(store,"node_modules/web-ext/package.json")).version!=="10.10.0")
    throw Error("Unexpected web-ext version");
  process.env.WEB_EXT_ENTRY=entry;
  run("test/dev-firefox.js");
  const dir=path.resolve("dist/dev-Firefox-local");
  if(!fs.existsSync(path.join(dir,"dev-build.json"))){
    const id=randomBytes(16).toString("hex");
    publish(dir,prepare(require("../build")(),id),id);
  }
  console.log("Isolated Firefox verified. Initial manifest:",path.join(dir,"manifest.json"));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
