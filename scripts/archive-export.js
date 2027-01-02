// Optional offline step. No path, script or network requests from MCP.
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const { zipSync } = require("fflate");
function archive(root, folder, destination) {
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(folder)) throw Error("Invalid folder");
  const dir = path.join(root, folder);
  for (const d of [root, dir, destination])
    if (
      !fs.lstatSync(d).isDirectory() ||
      fs.realpathSync(d) !== path.resolve(d)
    )
      throw Error("Use existing ordinary folders without symlinks");
  const files = Object.create(null),
    hashes = [];
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name;
    if (
      !entry.isFile() ||
      !/^([a-z0-9_-]+-)?[a-f0-9-]{36}\.(png|jpg|webp|pdf|json|txt|html)$/i.test(
        name,
      )
    )
      continue;
    const file = path.join(dir, name),
      stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync(file) !== file)
      throw Error("Unexpected link");
    bytes += stat.size;
    if (bytes > 128 * 1024 * 1024)
      throw Error("Use multiple folders up to 128 MiB each");
    const data = fs.readFileSync(file);
    hashes.push(
      crypto.createHash("sha256").update(data).digest("hex") + "  " + name,
    );
    files[name] = data;
  }
  if (!hashes.length) throw Error("No matching Gecko MCP exports");
  files["SHA256SUMS.txt"] = Buffer.from(hashes.join("\n") + "\n");
  const output = path.join(
    destination,
    "gecko-" + crypto.randomUUID() + ".zip",
  );
  fs.writeFileSync(output, zipSync(files, { level: 0 }), {
    flag: "wx",
    mode: 0o600,
  });
  return output;
}
if (require.main === module) {
  const dest =
    process.argv[3] === "--tools" && process.platform === "win32"
      ? "D:\\Projects\\Tools"
      : path.resolve(__dirname, "../dist");
  console.log(
    archive(
      path.join(os.homedir(), "Downloads", "Gecko-MCP"),
      process.argv[2] || "exports",
      dest,
    ),
  );
}
module.exports = archive;
