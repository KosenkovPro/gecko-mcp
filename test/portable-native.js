// Run only on disposable CI runners. Windows registration modifies HKCU.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const crypto = require("node:crypto");
if (process.env.GECKO_TEST_DISPOSABLE !== "1") throw Error("Requires disposable environment");
const home = os.homedir();
const win = process.platform==="win32";
const dir = path.join(home, ".gecko-mcp");
const manifest = path.join(win ? path.join(dir,"native") : path.join(home,
  process.platform==="darwin" ? "Library/Application Support/Mozilla/NativeMessagingHosts" : ".mozilla/native-messaging-hosts"),
  "pro.kosenkov.gecko_mcp.json");
for(const port of [8977,8978]){
  const server = spawnSync(process.execPath,[process.env.PACKAGED_SERVER],{
    env:{...process.env,GECKO_MCP_PORT:String(port)},input:"",timeout:20000
  });
  assert.equal(server.status,0,String(server.stderr));
  assert.match(String(server.stderr),/listening/);
  assert.doesNotMatch(String(server.stderr),/setup failed/);
  const host=JSON.parse(fs.readFileSync(manifest));
  assert.deepEqual(host.allowed_extensions,["gecko-mcp@kosenkov.pro"]);
  if(win){
    const reg=spawnSync("reg.exe",["query","HKCU\\Software\\Mozilla\\NativeMessagingHosts\\"+host.name,"/ve"]);
    assert(String(reg.stdout).includes(manifest));
  }
  const key=fs.readFileSync(path.join(dir,port===8977?"pairing.key":"pairing-Firefox.key"),"utf8");
  const challenge=crypto.randomBytes(32).toString("hex");
  const msg=Buffer.from(JSON.stringify({port,challenge}));
  const header=Buffer.alloc(4);
  header.writeUInt32LE(msg.length);
  const out=spawnSync(host.path,[manifest,host.allowed_extensions[0]],{input:Buffer.concat([header,msg]),timeout:8000});
  assert.equal(out.status,0,String(out.stderr));
  assert.equal(out.stdout.readUInt32LE(),out.stdout.length-4);
  const {nonce,proof}=JSON.parse(out.stdout.subarray(4));
  assert(proof===crypto.createHmac("sha256",Buffer.from(key,"hex")).update("browser:"+challenge+nonce).digest("hex"));
  console.log("Verified automatic registration and pairing proof",port);
}
