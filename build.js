const fs = require("node:fs");
const { zipSync } = require("fflate");

function bundle() {
  const files = {};
  for (const name of fs.readdirSync("extension")) {
    if (/^[\w.-]+\.(js|html|css|svg|json)$/.test(name))
      files[name] = fs.readFileSync("extension/" + name);
  }
  return files;
}
module.exports = bundle;
if (require.main === module) {
  fs.mkdirSync("dist", { recursive: true });
  fs.writeFileSync("dist/gecko-mcp.zip", zipSync(bundle()));
}
