process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1";
const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./launch");
const withClient = require("./client");
const fs = require("node:fs");
const path = require("node:path");

const profile = /librewolf/i.test(process.env.BROWSER_BIN || "") ? "LibreWolf" : "Firefox";
process.env.GECKO_MCP_PROFILE = profile;
withClient(async ({ key, port, call }) => {
  const positions = Buffer.from(
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer,
  );
  const model = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [
      {
        byteLength: 36,
        uri:
          "data:application/octet-stream;base64," +
          positions.toString("base64"),
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
  });
  const json = Buffer.from(model.padEnd(Math.ceil(model.length / 4) * 4));
  const glb = Buffer.alloc(20 + json.length);
  glb.write("glTF");
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(json.length, 12);
  glb.write("JSON", 16);
  json.copy(glb, 20);
  let authorized = false;
  const storage = http
    .createServer((req, res) => {
      if (!authorized || req.url !== "/triangle.gltf")
        return res.writeHead(403).end();
      res.writeHead(200, {
        "Content-Type": "model/gltf+json",
        "Content-Disposition": 'attachment; filename="triangle.gltf"',
      });
      res.end(model);
    })
    .listen(0, "127.0.0.1");
  await once(storage, "listening");
  const site = http
    .createServer((req, res) => {
      if(req.url==="/big.glb" || req.url==="/slow.glb"){
        const bytes=501*1024*1024;
        const header=Buffer.from(glb);
        header.writeUInt32LE(bytes,8);
        res.writeHead(200,{"Content-Type":"model/gltf-binary","Content-Length":bytes});
        res.write(header);
        const info=Buffer.alloc(8);
        info.writeUInt32LE(bytes-header.length-8,0);
        info.write("BIN",4);
        res.write(info);
        let remain=bytes-header.length-8;
        const data=Buffer.alloc(256*1024);
        function pump(){
          if(res.destroyed)return;
          if(!remain)return res.end();
          const block=data.subarray(0,remain);
          remain-=block.length;
          const ready=res.write(block);
          if(req.url==="/slow.glb")setTimeout(pump,100);
          else if(!ready)res.once("drain",pump);
          else setImmediate(pump);
        }
        pump();return;
      }
      if(req.url==="/redirect.glb")return res.writeHead(302,{Location:"/ok.glb"}).end();
      if(req.url.endsWith(".glb") && !req.url.startsWith("/file/")){
        if(req.headers.cookie)return res.writeHead(403).end();
        res.writeHead(200,{"Content-Type":"model/gltf-binary","Content-Disposition":"attachment; filename=bad.exe"});
        return res.end(req.url==="/fake.glb"?"MZ":glb);
      }
      if(require("./collection-fixture").fixture(req,res))return;
      if (req.url.startsWith("/3d-models/")) {
        const uid = req.url.slice(-32);
        res.setHeader("Content-Type","text/html");
        return res.end(`<button onclick="document.querySelector('article').hidden=false">Download 3D Model</button>
          <article hidden>This model is free
          <div>.gltf <button onclick="location.href='/wrong'">DOWNLOAD</button></div>
          <div>.glb <button onclick="const a=document.createElement('a');a.href='/file/${uid}.glb';a.download='triangle.glb';a.click()">DOWNLOAD</button></div></article>`);
      }
      if (req.url.startsWith("/file/")) {
        if (req.headers.cookie !== "fixture=active") return res.writeHead(403).end();
        res.writeHead(200, {"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="triangle.glb"'});
        res.write(glb.subarray(0, 20));
        return setTimeout(() => res.end(req.url.startsWith("/file/b") ? "" : glb.subarray(20)), 300);
      }
      if (req.url === "/download") {
        if (req.headers.cookie !== "fixture=active")
          return res.writeHead(403).end();
        authorized = true;
        return res
          .writeHead(302, {
            Location:
              "http://127.0.0.1:" + storage.address().port + "/triangle.gltf",
          })
          .end();
      }
      if (req.url === "/")
        res.setHeader(
          "Set-Cookie",
          "fixture=active; HttpOnly; SameSite=Lax; Path=/",
        );
      res.setHeader("Content-Type", "text/html");
      res.end(`<!doctype html><title>Fixture</title><h1>Local test</h1><a href="/next">Next order</a>
      <input id="q" aria-label="Search"><input type="file" id="file" onchange="document.querySelector('h1').innerText=this.files[0].name">
      <select id="s"><option>A</option><option>B</option></select>
      <button id="b" onclick="document.querySelector('h1').innerText=document.querySelector('#q').value+document.querySelector('#s').value;console.log('clicked');fetch('/ping')">Go</button>
      <button id="formats" onclick="document.getElementById('gltf').hidden=false">Download 3D Model</button>
      <a hidden id="gltf" href="/download">Download glTF</a>
      <dialog open>Review</dialog><div style="height:200vh"></div>`);
    })
    .listen(0, "127.0.0.1");
  await once(site, "listening");
  const url = "http://localhost:" + site.address().port + "/";
  // A temporary test-only panel drives the real approval controls. Never ship this harness.
  const files = process.env.PACKAGED_SERVER
    ? require("fflate").unzipSync(
        require("node:fs").readFileSync(
          require("node:path").join(
            require("node:path").dirname(process.env.PACKAGED_SERVER),
            "gecko-mcp.zip",
          ),
        ),
      )
    : require("../build")();
  // Only in this disposable test package, route the model page to the fixture.
  const origin = new URL(url).origin;
  files["bulk.js"]=Buffer.from(Buffer.from(files["bulk.js"]).toString().replace(/src\.protocol\s*!==\s*"https:"\s*\|\|\s*page\.protocol\s*!==\s*"https:"/,'src.origin!=='+JSON.stringify(origin)+'||page.origin!=='+JSON.stringify(origin)));
  files["downloads.js"]=Buffer.from(Buffer.from(files["downloads.js"]).toString().replace('u.protocol!=="https:"','u.origin!=='+JSON.stringify(origin)));
  files["models.js"] = Buffer.from(Buffer.from(files["models.js"]).toString("utf8")
    .replace('"https://sketchfab.com"', JSON.stringify(origin))
    .replace('"https://sketchfab.com/*"', '"http://localhost/*"')
    .replace("const {url} = message.args;", 'const url = message.args.url.replace("https://sketchfab.com", modelOrigin);'));
  files["manifest.json"] = Buffer.from(Buffer.from(files["manifest.json"]).toString("utf8")
    .replace("connect-src ", "connect-src " + origin + " "));
  files["panel.js"] = Buffer.from(files["panel.js"]);
  files["background.js"] = Buffer.from(
    `const openPanel = () => browser.tabs.create({url:browser.runtime.getURL("panel.html"),active:false});
    openPanel();
    const renderStatus = statusText;
    statusText = text => {
      renderStatus(text);
      if (text === "Completed · tabs_close" && !window.childClosed){window.childClosed=true;return;}
      if (text === "Completed · tabs_close") {
        const owner = windowId;
        browser.windows.create({url:"about:blank"}).then(()=>browser.windows.remove(owner));
      }
      if (waiting && pending.tool === "tabs_list" && !panels.size)
        setTimeout(openPanel,300);
    };`,
  );
  files["panel.js"] = Buffer.from(
    files["panel.js"] +
      `
    (async()=>{
    if(!location.hash){
      const initial=renderTransfer;
      renderTransfer=state=>{
        initial(state);
        if(state?.phase==="receiving" && state.total===501*1024*1024 &&
           state.rate>0 && state.eta>0 && !window.cancelTest){
          window.cancelTest=true;
          ui("cancelFile").click();
        }
      };
    }
    const watchReviews = () => {
      const approve = () => {
        if(ui("review").hidden) return;
        if(pending.tool==="read_page" && !bg.readTest){
          bg.readTest=true;
          ui("access").open=true;
          setTimeout(()=>{
            if(ui("scope").value===new URL(pending.expected).origin)ui("readAccess").click();
          },250);
          return;
        }
        if(pending.tool==="download"){
          if(pending.args.url.endsWith("/grant.glb") && !ui("grant").hidden)return ui("sessionSite").click();
          if(pending.args.url.endsWith("/deny.exe"))ui("allSites").click();
          return ui("reject").click();
        }
        if(pending.tool==="download_model") return ui("reject").click();
        if(pending.tool==="upload_file") {
          const dt=new DataTransfer();
          dt.items.add(new File(["fixture"],"fixture.txt"));
          ui("file").files=dt.files;
        }
        ui(pending.tool==="history"&&pending.args.action==="back"?"reject":"allow").click();
      };
      new MutationObserver(approve).observe(ui("review"),{attributes:true,attributeFilter:["hidden"]});
      approve();
    };
    const bg=await browser.runtime.getBackgroundPage();
    if(bg.testStarted){
      for(let i=0;i<100 && !paired;i++) await new Promise(resolve=>setTimeout(resolve,30));
      if(!paired || !socket || !ui("autoModels").checked || pending?.tool!=="tabs_list")
        throw Error("Session or pending review not restored");
      return watchReviews();
    }
    bg.testStarted=true;
    if (!ui("autoModels").getClientRects().length || ui("autoModels").checked ||
        ui("version").textContent !== "v"+browser.runtime.getManifest().version)
      throw Error("Missing version or Sketchfab session option");
    ui("manual").click();
    for(let i=0;i<50&&!paired;i++) await new Promise(resolve=>setTimeout(resolve,20));
    if(!paired||socket) throw Error("Manual startup failed");
    ui("command").value='{"tool":"evaluate","args":{}}';
    ui("import").requestSubmit();
    if(pending||!ui("review").hidden) throw Error("Invalid command accepted");
    ui("command").value='{"tool":"tabs_list","args":{}}';
    ui("import").requestSubmit();
    if(ui("review").hidden||!ui("output").hidden)throw Error("Manual review failed");
    ui("allow").click();
    for(let i=0;i<50&&ui("output").hidden;i++) await new Promise(resolve=>setTimeout(resolve,20));
    if(!Array.isArray(JSON.parse(ui("result").value))) throw Error("Missing manual response");
    ui("stop").click();
    if(ui("result").value||paired) throw Error("Manual shutdown failed");
    const loadKey=async (value,name="pairing.key")=>{
      const data=new DataTransfer();
      data.items.add(new File([value],name));
      ui("pairingFile").files=data.files;
      await ui("pairingFile").onchange({target:ui("pairingFile")});
    };
    await loadKey("invalid");
    if(ui("key").value)throw Error("Invalid key accepted");
    await suggestPort(null,async p=>p===8978);
    if(ui("port").value!=="8978")throw Error("Busy port selected");
    await suggestPort(null,async ()=>false);
    if(ui("port").value)throw Error("Unavailable port selected");
    const realProbe=availableBridge;
    availableBridge=async ()=>true;
    for (const [name,port] of [["Firefox",8978],["LibreWolf",8977]]) {
      await loadKey("${key}", "pairing-"+name+".key");
      if(ui("key").value!=="${key}"||Number(ui("port").value)!==port)throw Error("Profile import failed");
    }
    await loadKey("${key}", "other.key");
    if(ui("key").value)throw Error("Unexpected filename accepted");
    await loadKey("${key}");
    if(ui("key").value!=="${key}"||ui("pairingFile").files.length)throw Error("Key import failed");
    availableBridge=realProbe;
    if(!await availableBridge(${port})) throw Error("Real bridge discovery failed");
    ui("port").value="${port}";
    ui("port").dispatchEvent(new Event("input"));
    await suggestPort(null,async ()=>true);
    if(ui("port").value!=="${port}")throw Error("Manual port overwritten");
    ui("autoModels").checked=true;
    ui("connect").requestSubmit();
    watchReviews();
    })().catch(e=>statusText(e.message));
  `,
  );
  try {
    await launch(files, async (send, downloads) => {
      async function run(name, args) {
        const result = await call(name, args);
        if (result.isError) throw Error(name + " " + result.content[0].text);
        console.log("ok", name);
        return name === "screenshot"
          ? result.content[0].data
          : JSON.parse(result.content[0].text);
      }
      for (let i = 0; i < 30; i++) {
        if (!(await call("tabs_list", {})).isError) break;
        await delay(150);
        if (i === 29) {
          const { contexts } = await send("browsingContext.getTree");
          const tab = contexts.find((t) => t.url.startsWith("moz-extension:"));
          if (tab)
            console.error(
              await send("script.evaluate", {
                expression: "document.body.innerText",
                target: { context: tab.context },
                awaitPromise: false,
              }),
            );
          throw Error("Pairing failed");
        }
      }
      console.log("ok manual mode and pairing");
      const { id: tabId } = await run("tabs_create", { url });
      const t = { tabId };
      for (let i = 0; i < 60; i++) {
        if (
          (await send("browsingContext.getTree")).contexts.some(
            (c) => c.url === url,
          )
        )
          break;
        await delay(200);
      }
      await run("wait_for", { tabId, selector: "#q" });
      await require("./collection-fixture").testCollection(run,url,tabId);
      const download = file=>call("download",{tabId,url:url+file});
      for(const file of ["ok.glb","deny.exe","again.exe"]){
        assert.match((await download(file)).content[0].text,/Denied/);
        if(file==="ok.glb"){
          for(const name of ["grant.glb","ok.glb"]){
            const item=await run("download",{tabId,url:url+name});
            assert.equal(item.state,"complete");
            assert.match(item.filename,/^gecko-[a-f0-9-]+[.]glb$/);
            assert.deepEqual(fs.readFileSync(path.join(downloads,item.filename)),glb);
          }
        }
      }
      assert.match((await run("read_page",t)).text,/Local test/);
      assert.match((await download("big.glb")).content[0].text,/500 MiB/);
      console.log("ok default limit and per-origin grant");
      assert.match((await download("fake.glb")).content[0].text,/signature mismatch/);
      assert.equal((await download("redirect.glb")).isError,true);
      console.log("ok site permission, executable review, spoof and redirect rejection");
      const contexts = async () => (await send("browsingContext.getTree")).contexts;
      const panel = (await contexts()).find(c=>c.url.endsWith("/panel.html"));
      assert(panel);
      const evaluate=async expression=>(await send("script.evaluate",{expression,target:{context:panel.context},awaitPromise:true})).result.value;
      assert(await evaluate("ui('readAccess').checked"));
      await evaluate("ui('scope').value='*';renderAccess();ui('captureAccess').click();true");
      await delay(250);
      await evaluate("ui('linksAccess').click();true");
      await delay(250);
      assert(await evaluate("ui('limit').value='custom';ui('limit').dispatchEvent(new Event('change'));ui('customLimit').value=650;ui('limitForm').requestSubmit();true"));
      await delay(300);
      assert.equal(await evaluate("readLimit()"),650);
      assert.match((await download("slow.glb")).content[0].text,/cancel/i);
      await evaluate("ui('limit').value='0';ui('limit').dispatchEvent(new Event('change'));true");
      await delay(300);
      assert.equal(await evaluate("readLimit()"),0);
      console.log("ok custom limit, progress, cancel and unlimited");
      if(process.env.LARGE_TRANSFER){
        const big=await run("download",{tabId,url:url+"big.glb"});
        assert.equal(fs.statSync(path.join(downloads,big.filename)).size,501*1024*1024);
        console.log("ok 501 MiB download",profile);
      }
      await send("browsingContext.close",{context:panel.context});
      assert.match((await run("read_page",t)).text,/Local test/);
      assert((await run("snapshot",t)).some(n=>n.href===url+"next"));
      assert.match(await run("screenshot",t),/^iVBOR/);
      console.log("ok site and global permissions with closed panel");
      const request = {url:"https://sketchfab.com/3d-models/tree-" + "a".repeat(32)};
      const saved = await run("download_model", request);
      assert.equal(saved.state, "complete");
      assert.equal(saved.bytes, glb.length);
      assert.deepEqual(fs.readFileSync(path.join(downloads, saved.filename)), glb);
      const exec = require("node:util").promisify(require("node:child_process").execFile);
      const client = path.resolve(__dirname, "../download-model.js");
      const {stdout} = await exec(process.execPath,[client,profile,request.url+"?source=test","--wait"],{
        env:{...process.env,GECKO_MCP_PORT:String(port),GECKO_MCP_KEY:key},windowsHide:true,timeout:30000
      });
      const duplicate = JSON.parse(stdout);
      assert.equal(duplicate.state,"complete");
      assert.deepEqual(fs.readFileSync(path.join(downloads,duplicate.filename)),glb);
      console.log("ok separate MCP client saved verified GLB",profile);
      assert.notEqual(duplicate.filename, saved.filename);
      const broken = await call("download_model", {url: request.url.replace(/a{32}$/, "b".repeat(32))});
      assert(broken.isError);
      assert.match(broken.content[0].text, /incomplete GLB/);
      assert(!(await contexts()).some(c=>c.url.endsWith("/panel.html")));
      console.log("ok downloads completed with panel unloaded");
      await run("navigate",{tabId,url:url+"next"});
      await delay(300);
      assert((await run("read_page",t)).url===url+"next");
      console.log("ok same-origin navigation without panel");
      assert.equal((await run("tabs_list", {})).find(x => x.active).id, tabId);
      assert((await contexts()).some(c=>c.url.endsWith("/panel.html")));
      console.log("ok restored pending approval on reopen");
      console.log("ok background GLB, duplicate, truncated response and active tab");
      assert((await run("snapshot", t)).some((n) => n.label === "Search"));
      assert.equal(
        (await run("dialog", { tabId, action: "inspect" })).text,
        "Review",
      );
      assert((await run("dialog", { tabId, action: "dismiss" })).closed);
      await run("fill", { tabId, selector: "#q", value: "test!" });
      await run("press_key", { tabId, selector: "#q", key: "Backspace" });
      await run("select_option", { tabId, selector: "#s", value: "B" });
      await run("console_logs", t);
      await run("click", { tabId, selector: "#b" });
      assert.match((await run("read_page", t)).text, /testB/);
      assert((await run("console_logs", t)).some((m) => m.text === "clicked"));
      for (let i = 0; i < 20; i++) {
        if ((await run("network_requests", t)).length) break;
        assert(i < 19, "Missing network request");
        await delay(100);
      }
      await run("upload_file", { tabId, selector: "#file" });
      assert.match((await run("read_page", t)).text, /fixture.txt/);
      await run("scroll", { tabId, y: 100 });
      assert.match(await run("screenshot", t), /^iVBOR/);
      assert.match(
        (await call("history", { tabId, action: "back" })).content[0].text,
        /Denied/,
      );
      assert.match(
        (await call("download", { tabId, url: "https://example.org/" }))
          .content[0].text,
        /Cross-origin/,
      );
      await run("tabs_activate", t);
      assert.equal((await fetch(url + "download")).status, 403);
      await run("click", { tabId, selector: "#formats" });
      const link = (await run("snapshot", t)).find(
        (n) => n.label === "Download glTF",
      );
      assert(link);
      await run("click", { tabId, selector: link.selector });
      const file = path.join(downloads, "triangle.gltf");
      for (let i = 0; i < 300; i++) {
        if (
          fs.existsSync(file) &&
          fs.statSync(file).size === Buffer.byteLength(model)
        )
          break;
        await delay(100);
      }
      assert(authorized);
      assert.equal(fs.readFileSync(file, "utf8"), model);
      console.log(
        "ok authenticated glTF download through redirect, file bytes match",
      );
      await run("navigate", { tabId, url: url + "next" });
      await delay(300);
      await run("history", { tabId, action: "reload" });
      await run("tabs_close", t);
      // Keep another window alive to distinguish window closure from browser exit.
      for (let i=0; i<50; i++) {
        const windows = await contexts();
        if(windows.length && !windows.some(c=>c.url.endsWith("/panel.html")))break;
        assert(i<49, "Paired test window still open");
        await delay(100);
      }
      await delay(200);
      const disconnected = await call("tabs_list", {});
      assert(disconnected.isError);
      assert.match(disconnected.content[0].text, /pair|disconnected/i);
      console.log("ok paired window closure revokes background access");
    });
  } finally {
    site.close();
    storage.close();
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
