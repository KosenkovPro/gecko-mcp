const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

test("native pairing creates and reuses separate local keys and returns only proofs", t => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"gecko-native-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const challenge=crypto.randomBytes(32).toString("hex");
  const runner = process.platform==="win32" ? require("../native-windows")(home,path.resolve("gecko-mcp-native.js")) : null;
  function run(port, native=false) {
    const data=Buffer.from(JSON.stringify(port==="language"?{operation:"language"}:{port,challenge}));
    const h=Buffer.alloc(4);
    h["writeUInt32"+os.endianness()](data.length);
    return spawnSync(native ? runner : process.execPath,native ? [] : ["gecko-mcp-native.js","--host"],{
      windowsHide:true,timeout:6000,
      input:Buffer.concat([h,data]),env:{...process.env,HOME:home,USERPROFILE:home}
    });
  }
  assert.equal(run(8980).status,1);
  const locale=run("language",!!runner);
  assert.equal(locale.status,0);
  assert.deepEqual(JSON.parse(locale.stdout.subarray(4)),{language:require("../bridge").systemLanguage()});
  assert(!fs.existsSync(path.join(home,".gecko-mcp")));
  const keys=[];
  for(const [port,name] of [[8977,"pairing.key"],[8978,"pairing-Firefox.key"]]){
    const first=run(port);
    assert.equal(first.status,0);
    const file=path.join(home,".gecko-mcp",name);
    const key=fs.readFileSync(file,"utf8");
    keys.push(key);
    const second=run(port,!!runner);
    assert.equal(second.status,0);
    assert(fs.readFileSync(file,"utf8")===key);
    assert(!first.stdout.equals(second.stdout));
    for(const result of [first,second]){
      const raw=result.stdout;
      assert(!raw.includes(key));
      assert.equal(raw["readUInt32"+os.endianness()](0),raw.length-4);
      const {nonce,proof,expected}=JSON.parse(raw.subarray(4));
      for(const [role,out] of [["browser",proof],["server",expected]])
        assert(crypto.createHmac("sha256",Buffer.from(key,"hex")).update(role+":"+challenge+nonce).digest("hex")===out);
    }
  }
  assert(keys[0]!==keys[1]);
});
