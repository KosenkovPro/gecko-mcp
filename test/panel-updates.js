// Live integration check in an isolated profile, using a real older version
// number to exercise the update button without publishing a test release.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {verify,select}=require("../extension/updates");
const files=require("../build")();
process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1";
const launch=require("./launch");
const url=JSON.parse(files["manifest.json"]).browser_specific_settings.gecko.update_url;
const feed=fetch(url).then(r=>r.json());
files["background.js"]=Buffer.from('browser.tabs.create({url:browser.runtime.getURL("panel.html")});');
files["updates.js"]=Buffer.from(String(files["updates.js"])
  .replace("const installed=browser.runtime.getManifest().version;",'const installed="0.3.3";')
  .replace("await show();","// Do not open Explorer in tests."));
launch(files,async(send,folder)=>{
  const next=select(await feed,"0.3.3");
  assert(next);
  let tab;
  for(let i=0;i<50&&!tab;i++){
    await delay(100);
    tab=(await send("browsingContext.getTree")).contexts.find(c=>c.url.endsWith("/panel.html"));
  }
  assert(tab);
  const evaluate=async expression=>(await send("script.evaluate",{
    expression,target:{context:tab.context},awaitPromise:true
  })).result.value;
  const message=()=>evaluate("document.querySelector('#updateMessage').textContent");
  for(let i=0;i<60 && !String(await message()).includes(next.version);i++)await delay(200);
  console.log(await message());
  assert((await message()).includes(next.version));
  assert.deepEqual(fs.readdirSync(folder),[]);
  const rect=JSON.parse(await evaluate("JSON.stringify(document.querySelector('#updateAction').getBoundingClientRect())"));
  await send("input.performActions",{context:tab.context,actions:[{
    type:"pointer",id:"mouse",parameters:{pointerType:"mouse"},actions:[
      {type:"pointerMove",x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)},
      {type:"pointerDown",button:0},{type:"pointerUp",button:0}
    ]
  }]});
  for(let i=0;i<100 && !String(await message()).includes(".xpi");i++)await delay(200);
  console.log(await message());
  const filename="gecko-mcp-"+next.version+".xpi";
  assert.deepEqual(fs.readdirSync(folder),[filename]);
  const data=fs.readFileSync(path.join(folder,filename));
  await verify(Uint8Array.from(data).buffer,next.hash);
  console.log("Verified XPI",data.length);
});
