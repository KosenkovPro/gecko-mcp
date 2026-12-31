"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { homedir, endianness } = require("node:os");
const { execFileSync } = require("node:child_process");
const { createHmac, randomBytes } = require("node:crypto");
const { getKey } = require("./bridge");
const name = "pro.kosenkov.gecko_mcp";
const extension = "gecko-mcp@kosenkov.pro";
const win = process.platform === "win32";
const dir = path.join(homedir(), ".gecko-mcp", "native");
const reg = "HKCU\\Software\\Mozilla\\NativeMessagingHosts\\" + name;

function install() {
  const folder = win ? dir : path.join(homedir(),
    process.platform === "darwin" ? "Library/Application Support/Mozilla" : ".mozilla",
    "native-messaging-hosts");
  fs.mkdirSync(dir, {recursive:true, mode:0o700});
  fs.mkdirSync(folder, {recursive:true, mode:0o700});
  const manifest = path.join(folder, name + ".json");
  const runner = path.join(dir, win ? "gecko-mcp-native.bat" : "gecko-mcp-native");
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const batch = value => '"' + value.replaceAll("%","%%") + '"';
  const launch = win
    ? "@echo off\r\nsetlocal DisableDelayedExpansion\r\n"+batch(process.execPath)+" "+batch(__filename)+" --host\r\n"
    : "#!/bin/sh\nexec "+quote(process.execPath)+" "+quote(__filename)+" --host\n";
  fs.writeFileSync(runner, launch, {mode:0o700});
  fs.writeFileSync(manifest, JSON.stringify({
    name, description:"Gecko MCP local pairing", path:runner, type:"stdio",
    allowed_extensions:[extension]
  }, null, 2), {mode:0o600});
  if(win) execFileSync("reg.exe",["add",reg,"/ve","/t","REG_SZ","/d",manifest,"/f"]);
  console.log("Registered " + manifest);
}

function answer({port,challenge}) {
  if (![8977,8978].includes(port) || typeof challenge !== "string" ||
      !/^[0-9a-f]{64}$/.test(challenge)) throw Error("Invalid request");
  delete process.env.GECKO_MCP_KEY;
  delete process.env.GECKO_MCP_PROFILE;
  if (port === 8978) process.env.GECKO_MCP_PROFILE = "Firefox";
  const key = Buffer.from(getKey(true),"hex");
  const nonce = randomBytes(32).toString("hex");
  const proof = role => createHmac("sha256",key).update(role+":"+challenge+nonce).digest("hex");
  return {nonce,proof:proof("browser"),expected:proof("server")};
}

async function host() {
  let data=Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    data=Buffer.concat([data,chunk]);
    if(data.length<4)continue;
    const length=data["readUInt32"+endianness()](0);
    if(length>1024 || data.length>length+4)throw Error("Invalid size");
    if(data.length<length+4)continue;
    const result=Buffer.from(JSON.stringify(answer(JSON.parse(data.subarray(4)))));
    const header=Buffer.alloc(4);
    header["writeUInt32"+endianness()](result.length,0);
    process.stdout.write(Buffer.concat([header,result]));
    return;
  }
}
if(process.argv[2]==="--install")install();
else if(process.argv[2]==="--host")host().catch(()=>{process.exitCode=1;});
else process.exitCode=1;
