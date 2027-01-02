const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),vm=require("node:vm");
const {controlsFor}=require("../scripts/orders");
const {route,scan,detail,queue}=require("../scripts/shop-history");
test("pagination after 300 nodes, no ambiguous click",async()=>{
 const button={role:"button",label:"Продолжить",selector:"#more"};
 assert.deepEqual(await controlsFor(async(_,a)=>a.offset?[button]:Array(300).fill({}),1,"main"),[button]);
 await assert.rejects(controlsFor(async()=>[button,button],1,"main"),/Ambiguous/);
});
test("Continue scrolls before click and blocks modal, checkout, captcha, unrelated button",()=>{
 const actions=[],location=new URL("https://www.vseinstrumenti.ru/user/orders/all/");
 let inside=true,modal=false;
 const base={dataset:{},closest:()=>null,checkVisibility:()=>true,isConnected:true,getAttribute:()=>null};
 const item={...base,contains:()=>false,compareDocumentPosition:()=>4,parentElement:{parentElement:{contains:()=>inside}}};
 const button={...base,innerText:"Продолжить",matches:q=>q.startsWith("button"),querySelector:()=>null,
   closest:q=>modal&&q.startsWith("dialog"),getClientRects:()=>[1],
   scrollIntoView:()=>actions.push("scroll"),click:()=>actions.push("click")};
 const document={title:"",body:{innerText:""},querySelectorAll:s=>s==="#more"?[button]:s==="article"?[item]:[]};
 const run=vm.runInNewContext(fs.readFileSync("extension/collection.js","utf8")+";collectDOM",{location,document,URL});
 const step=()=>run("collect",{buttonSelector:"#more",itemSelector:"article",expectedLabel:"Продолжить",fields:{id:{type:"attribute",attribute:"data-id"}}},location.href,true);
 assert.equal(step().reason,undefined);
 inside=false;assert.equal(step().reason,"BUTTON_MISMATCH");
 inside=true;modal=true;assert.equal(step().reason,"BUTTON_MISMATCH");
 modal=false;location.pathname="/checkout";assert.equal(step().reason,"BUTTON_MISMATCH");
 document.title="Я не робот";assert.equal(step().reason,"USER_VERIFICATION_REQUIRED");
 assert.deepEqual(actions,["scroll","click"]);
});
for(const [shop,label,home,link] of [
 ["ozon","Ozon","https://www.ozon.ru/my/orderlist/","https://www.ozon.ru/my/orderdetails/?order_id=12345678-1001"],
 ["ali","AliExpress","https://aliexpress.ru/order-list","https://aliexpress.ru/order-detail/123456789"]]){
 test(shop+" scroll, deduplicate, collect, resume without marking parsed",async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"orders-")));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const folder=path.join(root,label),tab={id:1,url:home},number=route(shop,link,true);
  fs.mkdirSync(path.join(folder,"details"),{recursive:true});
  assert(number);assert(!route(shop,link.replace(/https:\/\/[^/]+/,"https://evil.example"),true));
  let count=0,closed=false;
  const call=async(name,args)=>{
    if(name==="get_page_info")return {ready:"complete",url:args.tabId===1?home:link};
    if(name==="snapshot")return count?[{href:link},{href:link}]:[];
    if(name==="scroll"){count++;return;}
    if(name==="tabs_create")return {id:2};
    if(name==="read_page")return {text:number,url:link,length:number.length};
    if(name==="tabs_close"){closed=true;return;}
    throw Error(name);
  };
  const links=await scan(call,tab,shop,folder,async()=>{});
  assert.equal(links.size,1);
  assert.equal(queue(root,shop).orders[0].stage,"details");
  await detail(call,tab,shop,number,link,folder,async()=>{});
  assert(closed);assert.equal(queue(root,shop).orders[0].stage,"parse");
  fs.writeFileSync(path.join(folder,"lines.json"),JSON.stringify([{order:number}]));
  assert.equal(queue(root,shop).pending.length,0);
 });
}
