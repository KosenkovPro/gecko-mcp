"use strict";
// One-shot stdio MCP client for sessions without a registered Gecko tool.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const [profile, input, option] = process.argv.slice(2);
const wait = option === "--wait" ? 90000 : 0;
const deadline = Date.now() + wait;
let id = 1;
if (!["Firefox","LibreWolf"].includes(profile) ||
    !/^https:\/\/sketchfab\.com\/3d-models\/(?:[A-Za-z0-9_-]+-)?[a-f0-9]{32}\/?([?#].*)?$/.test(input)) {
  console.error("Usage: node download-model.js Firefox|LibreWolf https://sketchfab.com/3d-models/...");
  process.exit(2);
}
const port = process.env.GECKO_MCP_PORT || (profile === "Firefox" ? "8978" : "8977");
const env = {...process.env, GECKO_MCP_PORT:port, GECKO_MCP_NATIVE:"0", GECKO_MCP_RELAY_ONLY:"1"};
if (profile === "Firefox") env.GECKO_MCP_PROFILE = profile;
else delete env.GECKO_MCP_PROFILE; // Same legacy key lookup as the default server.
const child = spawn(process.execPath,[require.resolve("./server.js")],{
  env, windowsHide:true, stdio:["pipe","pipe","inherit"]
});
const lines = createInterface({input:child.stdout});
const send = (method,params,id) =>
  child.stdin.write(JSON.stringify({jsonrpc:"2.0",method,params,id})+"\n");
process.exitCode = 1;
const timeout = setTimeout(()=>child.kill(),86610000 + wait);
child.once("close",()=>clearTimeout(timeout));
child.stdin.on("error",err=>console.error(err.message));
const request = () => send("tools/call", {
  name:"download_model", arguments:{url:input.split(/[?#]/)[0],format:"glb"}
}, ++id);
let retry;
child.once("close",()=>clearTimeout(retry));
lines.on("line",line=>{
  const msg=JSON.parse(line);
  if (msg.id===1 && msg.result) {
    send("notifications/initialized",{});
    request();
  } else if (msg.id===id || msg.error) {
    const text=msg.result?.content?.[0]?.text;
    // Retry only before dispatch. A timeout after dispatch could mean the file was saved.
    if (msg.result?.isError && text?.startsWith("The browser could not do it: Server running, browser not paired.") && Date.now()<deadline) {
      if (id===2) console.error(text);
      retry=setTimeout(request,2000);
      return;
    }
    if (msg.error || msg.result?.isError || !text) console.error(msg.error?.message || text || "No download result");
    else {
      console.log(text);
      if (JSON.parse(text).state==="complete") process.exitCode=0;
    }
    child.stdin.end();
  }
});
send("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"gecko-download",version:"1"}},1);
