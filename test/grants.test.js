const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const run=vm.runInNewContext(fs.readFileSync("extension/grants.js","utf8")+"\n({changeGrant,hasGrant,grants,visibleLink,globalSelection})",
 {URL,safeUrl:s=>new URL(s),location:{href:"https://a.com/orders",origin:"https://a.com"},
 document:{querySelectorAll:()=>[{href:"https://a.com/orders/2",closest:()=>false,checkVisibility:()=>true,getClientRects:()=>[1]}]}});
test("origin and global grants isolate privileged actions",()=>{
 const {changeGrant,hasGrant,grants,visibleLink}=run;
 const msg=(tool,expected="https://a.com/orders",url="https://a.com/orders/2")=>({tool,expected,args:{url}});
 assert(!hasGrant(msg("read_page")));
 changeGrant("https://a.com","read",true);
 for(const tool of ["read_page","snapshot","wait_for"])assert(hasGrant(msg(tool)));
 for(const url of ["https://b.com","http://a.com","https://a.com:9999"])assert(!hasGrant(msg("snapshot",url)));
 assert(!hasGrant(msg("screenshot")));
 for(const g of ["read","links","capture","tabs"])changeGrant("*",g,true);
 assert(hasGrant(msg("screenshot","https://b.com")));
 assert(hasGrant(msg("tabs_list")));
 assert(hasGrant(msg("navigate")));
 assert(!hasGrant(msg("navigate",undefined,"https://b.com")));
 assert(visibleLink("https://a.com/orders","https://a.com/orders/2"));
 assert(!visibleLink("https://a.com/orders","https://a.com/delete"));
 for(const tool of ["click","fill","upload_file","press_key","history","tabs_close","download","console_logs","dialog"])assert(!hasGrant(msg(tool)));
 grants.clear();
 assert(!hasGrant(msg("read_page")));
});

test("restore only known global permissions once",()=>{
 for(const value of [undefined,null,true,"read",{tabs:true},["click","download","https://a.com"]])
   assert.deepEqual(Array.from(run.globalSelection(value)),[]);
 assert.deepEqual(Array.from(run.globalSelection(["tabs","read","read","fill",null])),["read","tabs"]);
});
