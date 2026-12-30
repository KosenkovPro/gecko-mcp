// Package only the signed XPI returned by Mozilla. Gecko verifies its signature.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { unzipSync } = require("fflate");
const manifest = require("../extension/manifest.json");
const base = "https://github.com/KosenkovPro/gecko-mcp/releases";
const feed = "https://raw.githubusercontent.com/KosenkovPro/gecko-mcp/extension-updates/updates.json";

function updateManifest(xpi) {
  const zip = unzipSync(xpi);
  if (!zip["META-INF/mozilla.rsa"]?.length || !zip["META-INF/mozilla.sf"]?.length)
    throw Error("Mozilla signature files missing");
  const signed = JSON.parse(Buffer.from(zip["manifest.json"]));
  const gecko = signed.browser_specific_settings.gecko;
  const { version } = signed;
  if (!/^\d+\.\d+\.\d+$/.test(version) ||
      version !== manifest.version || version !== require("../package.json").version ||
      gecko.id !== manifest.browser_specific_settings.gecko.id ||
      gecko.update_url !== feed || manifest.browser_specific_settings.gecko.update_url !== feed ||
      gecko.strict_min_version !== manifest.browser_specific_settings.gecko.strict_min_version)
    throw Error("Inconsistent extension identity, version or feed");
  const entry = {
    version,
    update_link: base + "/download/v" + version + "/gecko-mcp.xpi",
    update_hash: "sha256:" + createHash("sha256").update(xpi).digest("hex"),
    applications: { gecko: { strict_min_version: gecko.strict_min_version } },
  };
  return { addons: { [gecko.id]: { updates: [entry] } } };
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (files.length !== 1 || !files[0].endsWith(".xpi"))
    throw Error("Expected one Mozilla-signed XPI");
  const bytes = fs.readFileSync(files[0]);
  const data = updateManifest(bytes);
  const out = path.join(__dirname, "..", "dist", "v" + manifest.version);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "gecko-mcp.xpi"), bytes);
  fs.writeFileSync(path.join(out, "updates.json"), JSON.stringify(data, null, 2) + "\n");
}
module.exports = updateManifest;
