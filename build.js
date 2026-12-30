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
  const dir = "dist/v" + require("./package.json").version;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + "/gecko-mcp.zip", zipSync(bundle()));
  console.log(dir + "/gecko-mcp.zip");
}
