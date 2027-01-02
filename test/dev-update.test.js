const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const monitor=require("../scripts/dev-runtime");
const {publish,prepare}=require("../scripts/dev-update");
const bundle=require("../build");
const id="a".repeat(32),next="b".repeat(32);
test("development files stay out of packages and updates commit the marker last", t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"gecko-dev-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const plain=bundle();
  assert(!plain["dev-runtime.js"]);
  const dev=prepare(bundle(),id);
  assert(dev["dev-runtime.js"].includes(id));
  assert(JSON.parse(plain["manifest.json"]).browser_specific_settings.gecko.update_url);
  assert(!JSON.parse(dev["manifest.json"]).browser_specific_settings.gecko.update_url);
  publish(dir,dev,id);
  const marker=()=>JSON.parse(fs.readFileSync(path.join(dir,"dev-build.json"))).id;
  assert.equal(marker(),id);
  assert.throws(()=>prepare({...bundle(),"panel.js":Buffer.from("let = (")},next),SyntaxError);
  const changed=prepare(bundle(),next);
  changed["manifest.json"]=Buffer.from("{}");
  assert.throws(()=>publish(dir,changed,next),/Manifest changed/);
  assert.equal(marker(),id);
  publish(dir,prepare(bundle(),next),next);
  assert.equal(marker(),next);
});
test("no reload while busy, no repeat for stale, invalid or already attempted markers",async()=>{
  let busy=true,value=next,previous,count=0;
  const api={busy:()=>busy,read:async()=>value,previous:async()=>previous,
    remember:async x=>{previous=x;},reload:()=>{count++;}};
  const poll=monitor(id,api);
  await poll();
  busy=false;
  for(value of [id,"", "not-an-id"])await poll();
  assert.equal(count,0);
  value=next;
  await Promise.all([poll(),poll()]);
  await poll();
  await monitor(id,api)();
  assert.equal(count,1);
});


test("DEV preference gates checks and cancels pending reloads",async()=>{
  let enabled=false, reads=0, previous, count=0, cancel=true;
  const poll=monitor(id,{busy:()=>false,enabled:async()=>enabled,
    read:async()=>{reads++;return next;},previous:async()=>previous,
    remember:async x=>{previous=x;if(cancel)enabled=false;},reload:()=>count++});
  await poll();
  assert.equal(reads,0);
  enabled=true;
  await poll();
  assert.equal(previous,null);
  assert.equal(count,0);
  cancel=false;
  enabled=true;
  await poll();
  assert.equal(count,1);
  assert(!bundle()["updates.js"].includes("geckoDevAutoReload"));
  assert(prepare(bundle(),id)["updates.js"].includes("geckoDevAutoReload"));
});

test("locates loaded DEV slot by browser and build without guessing",t=>{
  const {findLoaded}=require("../scripts/dev-update");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"gecko-slot-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const slot=path.join(dir,"dev-Firefox-orders");
  publish(slot,prepare(bundle(),id),id);
  assert.equal(findLoaded(dir,"Firefox",id),slot);
  assert.equal(findLoaded(dir,"LibreWolf",id),undefined);
  assert.equal(findLoaded(dir,"Firefox",next),undefined);
  publish(path.join(dir,"dev-Firefox"),prepare(bundle(),id),id);
  assert.throws(()=>findLoaded(dir,"Firefox",id),/Ambiguous/);
});
