// Run locally after --install with both MCP servers running and unpaired.
process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS = "1";
const launch = require("./launch");
const {setTimeout: delay} = require("node:timers/promises");
const files = require("../build")();
const wolf = /librewolf/i.test(process.env.BROWSER_BIN || "");
// An isolated bridge lets this test run without disconnecting a paired browser.
let testBridge;
if(process.env.TEST_BRIDGE_PORT){
  const port=Number(process.env.TEST_BRIDGE_PORT);
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error("Invalid test port");
  delete process.env.GECKO_MCP_KEY;
  delete process.env.GECKO_MCP_PROFILE;
  if(!wolf)process.env.GECKO_MCP_PROFILE="Firefox";
  const {bridge,getKey}=require("../bridge");
  testBridge=bridge(getKey(true),port,()=>{});
  files["session.js"]=Buffer.from(String(files["session.js"]).replace(
    '"ws://127.0.0.1:" + port + "/bridge"', JSON.stringify("ws://127.0.0.1:"+port+"/bridge")
  ));
}
const manifest = JSON.parse(files["manifest.json"]);
manifest.permissions.push(...manifest.optional_permissions);
delete manifest.optional_permissions;
files["manifest.json"] = Buffer.from(JSON.stringify(manifest));
files["background.js"] = Buffer.from('browser.tabs.create({url:browser.runtime.getURL("panel.html")});');
files["panel.js"] = Buffer.from(String(files["panel.js"])
  +
  '\nattached.then(async()=>{while(!nativeGranted)await new Promise(r=>setTimeout(r,20));ui("' + (wolf?"nativeWolf":"nativeFox") + '").click()});');
launch(files,async send=>{
  let status;
  for(let i=0;i<60;i++){
    await delay(200);
    const tab=(await send("browsingContext.getTree")).contexts.find(t=>t.url.endsWith("/panel.html"));
    if (!tab)continue;
    status=(await send("script.evaluate",{
      expression:'document.getElementById("status")?.textContent',
      target:{context:tab.context},awaitPromise:false
    })).result?.value;
    if(status?.startsWith("Connected") && status.includes(wolf?"8977":"8978")){
      console.log(status);
      const read=async expression=>(await send("script.evaluate",{
        expression,target:{context:tab.context},awaitPromise:true
      })).result.value;
      const wait=async expression=>{
        for(let i=0;i<60;i++){
          if(await read(expression))return;
          await delay(100);
        }
        throw Error("Panel condition failed: "+expression);
      };
      await read("ui('resume').click()");
      await wait("!ui('rememberRow').hidden");
      await read("ui('rememberModels').click();ui('diagnostics').open=true");
      await wait("ui('health').textContent.includes('✓ Sketchfab') && ui('health').textContent.includes('✓ Native Messaging')");
      await wait("browser.storage.local.get('resumeMcp').then(x=>x.resumeMcp.models===true)");
      await read("ui('access').open=true");
      await delay(300);
      await read("ui('scope').value='*';renderAccess()");
      await wait("ui('rememberAccess').disabled && !ui('rememberAccess').checked");
      for(const group of ["read","capture","links","tabs"]){
        await read("ui('"+group+"Access').click()");
        await wait("lastState.grants.some(([s,g])=>s==='*'&&g.includes('"+group+"'))");
      }
      await read("ui('rememberAccess').click()");
      await wait("lastState.rememberAccess && lastState.grants[0][1].length===4");
      await read("ui('linksAccess').click()");
      await wait("browser.storage.local.get('resumeMcp').then(x=>x.resumeMcp.globalAccess.length===3)");
      const port=wolf?8977:8978;
      if(testBridge){
        testBridge.close();
        await wait("!lastState.paired");
        const {bridge,getKey}=require("../bridge");
        testBridge=bridge(getKey(false),Number(process.env.TEST_BRIDGE_PORT),()=>{});
        await wait("lastState.paired && lastState.autoModels && lastState.port==="+port);
      }
      await wait("lastState.rememberAccess && lastState.grants[0][1].length===3 && !lastState.grants[0][1].includes('links')");
      await read("ui('revokeAccess').click()");
      await wait("browser.storage.local.get('resumeMcp').then(x=>!x.resumeMcp.globalAccess.length && !lastState.grants.length)");
      await read("ui('stop').click()");
      await wait("browser.storage.local.get('resumeMcp').then(x=>x.resumeMcp===null && !lastState.paired)");
      console.log("ok saved options, diagnostics, disconnect and revocation");
      return;
    }
  }
  throw Error("Quick connect failed: "+status);
}).finally(()=>testBridge?.close());
