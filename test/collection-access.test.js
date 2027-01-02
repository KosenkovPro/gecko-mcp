const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
function fixture(){
 const source=fs.readFileSync("extension/bulk.js","utf8");
 return vm.runInNewContext(source.slice(source.indexOf("const groupsByTool"),source.indexOf("const rulesReady"))+
  "\n;({ruleMatch,rules,agentTabs,port:p=>portNumber=p,native:b=>nativeSession=b})",
  {rules:[],agentTabs:new Set(),safeUrl:s=>new URL(s),nativeSession:true,portNumber:8978});
}
test("site collection is opt in, exact HTTPS, port bound and revocable",()=>{
 const f=fixture(),origin="https://shop.test",job=(tool,args={},expected=origin+"/orders")=>f.ruleMatch({tool,expected,args});
 assert(!job("get_images"));
 f.rules.push({spec:{origin,group:"collection"},scope:"remember",port:8978,tab:null});
 for(const name of ["read_page","snapshot","get_images","get_documents","scroll","get_dom","get_links","get_page_info","extract_data"])assert(job(name));
 for(const name of ["click","fill","upload_file","press_key","history","tabs_activate","tabs_close","download","get_html","screenshot","tabs_list"])assert(!job(name));
 f.agentTabs.add(5);assert(job("tabs_close",{tabId:5}));assert(!job("tabs_close",{tabId:4}));
 const a={sourceTabId:1,background:true,url:origin+"/order/1"};
 assert(job("tabs_create",a));assert(!job("tabs_create",{...a,background:false}));
 assert(!job("tabs_create",{...a,url:"https://other.test/"}));
 assert(job("load_all",{expectedLabel:"Показать ещё"}));
 assert(job("start_job",{mode:"scroll"}));
 for(const expectedLabel of ["Продолжить","Buy","Оплатить","Delete",""])assert(!job("load_all",{expectedLabel}));
 assert(!job("load_all",{expectedLabel:"Show more"},origin+"/checkout"));
 assert(job("download_images",{source:"https://images.test"}));
 assert(!job("download_documents",{source:"https://images.test"}));
 assert(job("download_documents",{source:origin}));
 for(const other of ["http://shop.test","https://sub.shop.test","https://shop.test:8443"])assert(!job("get_images",{},other));
 f.port(8977);assert(!job("get_images"));f.port(8978);f.native(false);assert(!job("get_images"));
 f.rules[0].scope="session";assert(job("get_images"));f.rules.length=0;assert(!job("get_images"));
});
