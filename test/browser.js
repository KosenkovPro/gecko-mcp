const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./launch");
const withClient = require("./client");
const fs = require("node:fs");
const path = require("node:path");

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
      res.end(`<!doctype html><title>Fixture</title><h1>Local test</h1>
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
  files["panel.js"] = Buffer.from(files["panel.js"]);
  files["background.js"] = Buffer.from(
    'browser.tabs.create({url:browser.runtime.getURL("panel.html")});',
  );
  files["panel.js"] = Buffer.from(
    files["panel.js"] +
      `
    (async()=>{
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
    ui("key").value="${key}";
    ui("port").value="${port}";
    ui("connect").requestSubmit();
    new MutationObserver(()=>{
      if(ui("review").hidden) return;
      if(pending.tool==="upload_file") {
        const dt=new DataTransfer();
        dt.items.add(new File(["fixture"],"fixture.txt"));
        ui("file").files=dt.files;
      }
      ui(pending.tool==="history"&&pending.args.action==="back"?"reject":"allow").click();
    }).observe(ui("review"),{attributes:true,attributeFilter:["hidden"]});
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
      for (let i = 0; i < 100; i++) {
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
    });
  } finally {
    site.close();
    storage.close();
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
