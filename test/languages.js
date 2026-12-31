// Isolated browser profile, no dependency on the user's actual servers.
const assert=require("node:assert/strict");
const launch=require("./launch");
const {setTimeout:delay}=require("node:timers/promises");
const files=require("../build")();
process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1";
files["background.js"]=Buffer.from('browser.tabs.create({url:browser.runtime.getURL("panel.html")});');
files["panel.js"]=Buffer.from(String(files["panel.js"]).replace("suggestPort();\n// Read", 'detectLocale("ru-RU");suggestPort(null,async()=>false);\n// Read'));
launch(files,async send=>{
  let tab;
  for(let i=0;i<60&&!tab;i++){
    await delay(100);
    tab=(await send("browsingContext.getTree")).contexts.find(c=>c.url.endsWith("/panel.html"));
  }
  assert(tab);
  const evaluate=async expression=>{
    const result=await send("script.evaluate",{target:{context:tab.context},expression,awaitPromise:true});
    assert.equal(result.type,"success",result.exceptionDetails?.text);
    return result.result.value;
  };
  await delay(600);
  assert.equal(await evaluate('document.documentElement.lang'),"ru");
  assert.equal(await evaluate('document.querySelector("#refresh").hidden'),false);
  assert.equal(await evaluate('document.querySelector("#advanced").open'),false);
  const change=async code=>evaluate('(()=>{const s=document.querySelector("#language");s.value='+JSON.stringify(code)+';s.dispatchEvent(new Event("change"));return document.documentElement.lang})()');
  for(const code of Object.keys(require("../extension/languages").languages)){
    assert.equal(await change(code),code);
    assert.equal(await evaluate('document.documentElement.dir'),code==="ar"?"rtl":"ltr");
    assert.equal(await evaluate('document.body.innerText.includes("undefined")'),false);
  }
  await change("zh-Hant");
  await delay(250);
  await send("browsingContext.reload",{context:tab.context,wait:"complete"});
  await delay(400);
  assert.equal(await evaluate('document.documentElement.lang'),"zh-Hant");
  assert.equal(await change("auto"),"ru");
  console.log("OK: offline guidance, system ru-RU, 15 translations, RTL, saved selection, reset");
});
