// Retrieve an existing unlisted approval when the signing job was interrupted.
const { createHmac, createHash } = require("node:crypto");
const { mkdirSync, writeFileSync } = require("node:fs");
const manifest = require("../extension/manifest.json");

async function get(url) {
  const { WEB_EXT_API_KEY: iss, WEB_EXT_API_SECRET: secret } = process.env;
  if (!iss || !secret || url.origin !== "https://addons.mozilla.org")
    throw Error("Invalid AMO configuration");
  const iat = Math.floor(Date.now() / 1000);
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const input = encode({alg:"HS256",typ:"JWT"}) + "." + encode({iss,iat,exp:iat+60});
  const signature = createHmac("sha256",secret).update(input).digest("base64url");
  const res = await fetch(url,{headers:{Authorization:"JWT "+input+"."+signature}});
  if (!res.ok) throw Error("AMO request failed: HTTP "+res.status);
  return res;
}
async function recover() {
  const id = encodeURIComponent(manifest.browser_specific_settings.gecko.id);
  const url = new URL("https://addons.mozilla.org/api/v5/addons/addon/"+id+"/versions/?filter=all_with_unlisted");
  const data = await (await get(url)).json();
  const version = data.results.find(v => v.version === manifest.version && v.channel === "unlisted");
  if (!version?.file?.url || version.file.status !== "public")
    throw Error("No approved unlisted file for this version");
  const file = Buffer.from(await (await get(new URL(version.file.url))).arrayBuffer());
  if ("sha256:"+createHash("sha256").update(file).digest("hex") !== version.file.hash)
    throw Error("AMO file checksum mismatch");
  mkdirSync("dist/signed",{recursive:true});
  writeFileSync("dist/signed/recovered.xpi",file,{flag:"wx"});
}
recover().catch(error=>{console.error(error.message);process.exitCode=1;});
