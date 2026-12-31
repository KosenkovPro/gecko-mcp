// Run locally after --install with both MCP servers running and unpaired.
process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS = "1";
const launch = require("./launch");
const {setTimeout: delay} = require("node:timers/promises");
const files = require("../build")();
const wolf = /librewolf/i.test(process.env.BROWSER_BIN || "");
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
      return;
    }
  }
  throw Error("Quick connect failed: "+status);
});
