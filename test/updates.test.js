const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { zipSync } = require("fflate");
const updates = require("../scripts/updates");
const manifest = require("../extension/manifest.json");

// Marker files exercise packaging only. Browser signature checks are independent.
function fixture(change = {}) {
  return zipSync({
    "manifest.json": Buffer.from(JSON.stringify({ ...manifest, ...change })),
    "META-INF/mozilla.rsa": Buffer.from("fixture"),
    "META-INF/mozilla.sf": Buffer.from("fixture"),
  });
}
test("GitHub update metadata pins the version, signed bytes and Gecko ID", () => {
  const xpi = fixture();
  const data = updates(xpi).addons["gecko-mcp@kosenkov.pro"].updates;
  assert.equal(data.length, 1);
  const [entry] = data;
  assert.equal(entry.version, manifest.version);
  assert.equal(entry.update_link, "https://github.com/KosenkovPro/gecko-mcp/releases/download/v" + manifest.version + "/gecko-mcp.xpi");
  assert.equal(entry.update_hash, "sha256:" + createHash("sha256").update(xpi).digest("hex"));
  assert.equal(entry.applications.gecko.strict_min_version, "142.0");
});
test("unsigned, mismatched and redirected packages cannot generate a feed", () => {
  assert.throws(() => updates(zipSync(require("../build")())), /signature/);
  assert.throws(() => updates(fixture({version:"0.0.1"})), /Inconsistent/);
  for (const change of [{id:"other@example.org"}, {update_url:"https://example.org/"}]) {
    const gecko = {...manifest.browser_specific_settings.gecko, ...change};
    assert.throws(() => updates(fixture({browser_specific_settings:{gecko}})), /Inconsistent/);
  }
});
