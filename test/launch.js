const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const WebSocket = require("ws");
const { zipSync } = require("fflate");

module.exports = async function launch(files, test) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gecko-mcp-"));
  const downloads = path.join(profile, "downloads");
  fs.mkdirSync(downloads);
  fs.writeFileSync(
    path.join(profile, "user.js"),
    [
      'user_pref("browser.download.folderList", 2);',
      'user_pref("browser.download.useDownloadDir", true);',
      'user_pref("browser.download.dir", ' + JSON.stringify(downloads) + ");",
      'user_pref("browser.helperApps.neverAsk.saveToDisk", "model/gltf+json,application/octet-stream");',
    ].join("\n"),
  );
  const child = spawn(
    process.env.BROWSER_BIN || "C:/Program Files/Mozilla Firefox/firefox.exe",
    [
      "-headless",
      "-no-remote",
      "-profile",
      profile,
      "--remote-debugging-port",
      "0",
      "about:blank",
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let ws;
  try {
    const port = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(Error("No BiDi port")), 15000);
      child.on("error", reject);
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (data) => {
          const match = /WebDriver BiDi listening on ws:\/\/[^:]+:(\d+)/.exec(
            data,
          );
          if (match) {
            clearTimeout(t);
            resolve(match[1]);
          }
          if (process.env.DEBUG_BROWSER)
            console.error(String(data).slice(0, 400));
        });
    });
    ws = new WebSocket("ws://127.0.0.1:" + port + "/session");
    await once(ws, "open");
    let id = 0;
    async function send(method, params = {}) {
      ws.send(JSON.stringify({ id: ++id, method, params }));
      for (;;) {
        const [raw] = await once(ws, "message", {
          signal: AbortSignal.timeout(15000),
        });
        const msg = JSON.parse(raw);
        if (msg.id !== id) continue;
        if (msg.error) throw Error(msg.message);
        return msg.result;
      }
    }
    await send("session.new", { capabilities: { alwaysMatch: {} } });
    const archive = path.join(profile, "test.xpi");
    fs.writeFileSync(archive, zipSync(files));
    await send("webExtension.install", {
      extensionData: { type: "path", path: archive },
    });
    await test(send, downloads);
    await send("browser.close").catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 800));
  } finally {
    ws?.terminate();
    if (child.pid && child.exitCode === null) {
      const ended = once(child, "exit");
      child.kill();
      await ended;
    }
    await fs.promises.rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  }
};
