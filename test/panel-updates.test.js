const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {select,verify}=require("../extension/updates");
const id="gecko-mcp@kosenkov.pro";
const data=Uint8Array.from([80,75,3,4,0]).buffer;
const hash="sha256:"+createHash("sha256").update(new Uint8Array(data)).digest("hex");
function catalog(changes={}){
  return {addons:{[id]:{updates:[{
    version:"0.3.10",
    update_link:"https://github.com/KosenkovPro/gecko-mcp/releases/download/v0.3.10/gecko-mcp.xpi",
    update_hash:hash, ...changes
  }]}}};
}
test("sidebar offers only a strictly newer stable release",()=>{
  assert.equal(select(catalog(),"0.3.9").version,"0.3.10");
  for(const version of ["0.3.10","0.4.0","1.0.0"])
    assert.equal(select(catalog(),version),null);
});
test("sidebar rejects unknown feeds and unexpected asset locations",()=>{
  for(const feed of [{},catalog({version:"0.3.11"}),catalog({version:"0.3.10-beta"}),
    catalog({update_link:"https://example.com/gecko-mcp.xpi"}),catalog({update_hash:"none"})])
    assert.throws(()=>select(feed,"0.3.5"));
});
test("corrupt or mismatched updates fail before saving",async()=>{
  await verify(data,hash);
  await assert.rejects(verify(data,"sha256:"+"0".repeat(64)));
  const invalid=new ArrayBuffer(16);
  await assert.rejects(verify(invalid,"sha256:"+createHash("sha256").update(new Uint8Array(invalid)).digest("hex")));
});
