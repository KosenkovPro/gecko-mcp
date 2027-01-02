// Build portable ZIPs with Unix mode bits, including on Windows hosts.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { zipSync, unzipSync } = require("fflate");
const lock = require("../vendor-lock.json");
const { version } = require("../package.json");
const output = "dist/v" + version + "/";
const targets = [
  "win-x64",
  "linux-x64",
  "linux-arm64",
  "darwin-x64",
  "darwin-arm64",
];
const root = "Gecko-MCP";
const cache = "dist/vendor/";
fs.mkdirSync(cache, { recursive: true });
function vendor(name) {
  const entry = lock.find((e) => e.file === name);
  if (!entry) throw Error("No pin for " + name);
  const file = cache + name;
  if (!fs.existsSync(file))
    execFileSync("curl", ["-fsSL", "--retry", "3", "-o", file, entry.url], {
      stdio: "inherit",
    });
  if (
    crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") !==
    entry.sha
  )
    throw Error("Hash mismatch: " + file);
  return file;
}
function build(target) {
  if (!targets.includes(target)) throw Error("Invalid platform");
  const win = target === "win-x64";
  const suffix = win ? ".exe" : "";
  const dest = target.replace(/^win-/, "windows-").replace("darwin", "macos");
  const zip = {};
  function add(name, data, execute = false) {
    zip[root + "/" + name] = [
      data,
      { os: 3, attrs: ((execute ? 0o100755 : 0o100644) << 16) >>> 0 },
    ];
  }
  function copy(file, name = file) {
    add(name, fs.readFileSync(file));
  }
  for (const file of [
    "server.js",
    "bridge.js",
    "model-relay.js",
    "download-model.js",
    "gecko-mcp-native.js",
    "native-windows.js",
    "extension/tools.js",
    "LICENSE",
    "README.md",
    "README.ru.md",
    "COLLECTION.ru.md",
    "scripts/orders.js",
    "scripts/shop-history.js",
    "SECURITY.md",
    "package.json",
    "START-HERE.txt",
  ])
    copy(file);
  copy("scripts/launcher.js", "launcher.js");
  copy(output + "gecko-mcp.zip", "gecko-mcp.zip");
  for (const [dir, meta] of Object.entries(
    require("../package-lock.json").packages,
  )) {
    if (!dir || meta.dev) continue;
    for (const rel of fs.readdirSync(dir, { recursive: true })) {
      const file = path.join(dir, rel);
      if (fs.statSync(file).isFile()) copy(file, file.replaceAll("\\", "/"));
    }
  }
  const base = "node-v24.24.0-" + target;
  if (win) {
    const bundle = unzipSync(fs.readFileSync(vendor(base + ".zip")), {
      filter: (f) => [base + "/node.exe", base + "/LICENSE"].includes(f.name),
    });
    add("node.exe", bundle[base + "/node.exe"], true);
    add("NODE-LICENSE", bundle[base + "/LICENSE"]);
  } else {
    const archive = vendor(base + ".tar.gz");
    const read = (name) =>
      execFileSync("tar", ["-xOzf", archive, base + "/" + name], {
        maxBuffer: 200 * 1024 * 1024,
      });
    add("node", read("bin/node"), true);
    add("NODE-LICENSE", read("LICENSE"));
  }
  const id = dest.replace("macos", "darwin").replace("x64", "amd64");
  const tunnel = unzipSync(
    fs.readFileSync(vendor("tunnel-client-v0.0.23-" + id + ".zip")),
  );
  for (const [name, data] of Object.entries(tunnel)) {
    if (!/^[a-zA-Z0-9._-]+$/.test(name)) throw Error("Unexpected vendor path");
    add(
      "tunnel/" + name,
      data,
      ["cloudflared" + suffix, "tunnel-client" + suffix].includes(name),
    );
  }
  if (!tunnel["tunnel-client" + suffix]) throw Error("Missing tunnel client");
  const script = win
    ? '@echo off\r\ncd /d "%~dp0" || exit /b 1\r\n".\\node.exe" launcher.js\r\nif errorlevel 1 pause\r\n'
    : '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node launcher.js\n';
  add(
    win ? "Start.cmd" : dest.startsWith("macos") ? "Start.command" : "Start.sh",
    Buffer.from(script),
    true,
  );
  const file = output + "gecko-mcp-" + version + "-" + dest + ".zip";
  fs.writeFileSync(file, zipSync(zip, { level: 3 }));
  console.log(file);
}
if (process.argv[2]) build(process.argv[2]);
else
  for (const target of targets)
    execFileSync(process.execPath, [__filename, target], { stdio: "inherit" });
