"use strict";
// Local, private Firefox export via the existing MCP relay only.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const sleep=require("node:timers/promises").setTimeout;

const labels={vi:"ВсеИнструменты",ozon:"Ozon",ali:"AliExpress"};
const read=(f,d)=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):d;
function save(file,obj){
  fs.writeFileSync(file+".tmp",JSON.stringify(obj,null,2),{mode:0o600,flag:"wx"});
  fs.renameSync(file+".tmp",file);
}
function route(shop,url,detail=false){
  if(!url)return;
  const u=new URL(url);
  if(u.protocol!=="https:"||u.username||u.password||u.port)return;
  const p=u.pathname;
  let id;
  if(shop==="ozon" && /^(www\.)?ozon\.ru$/.test(u.hostname)){
    if(!detail)return /^\/my\/orderlist\/?$/.test(p);
    if(/^\/my\/orderdetails\/?$/.test(p))id=u.searchParams.get("order_id");
  }
  if(shop==="ali" && /^(www\.|trade\.|shoppingcart\.)?aliexpress\.(ru|com)$/.test(u.hostname)){
    if(!detail)return /^\/(order-list|p\/order\/index\.html|orderList\.htm|orders)\/?$/.test(p);
    id=p.match(/^\/(?:order-detail|order-details|orders|order)\/(\d+)\/?$/)?.[1];
    if(/^\/(p\/order\/detail\.html|order_detail\.htm|order-detail)\/?$/.test(p))
      id=u.searchParams.get("orderId")||u.searchParams.get("order_id");
  }
  if(id && /^\d{4,32}(?:-\d{1,20}){0,4}$/.test(id))return id;
}
function queue(root,shop){
  assert(Object.hasOwn(labels,shop));
  const folder=path.join(root,labels[shop]);
  fs.mkdirSync(folder,{recursive:true});
  assert.equal(fs.realpathSync(folder),folder);
  const vi=shop==="vi";
  const list=read(vi?path.resolve(__dirname,"../dist/private-orders/orders.json"):path.join(folder,"registry.json"),[]);
  const lines=read(vi?path.join(root,"VI-lines.json"):path.join(folder,"lines.json"),vi?{}:[]);
  const count=vi?read(path.resolve(__dirname,"../dist/private-orders/coverage.json"),{}).total:null;
  const prices=new Map((vi?read(path.join(root,"VI-products.json"),[]):[]).map(x=>[x.sku,x]));
  const orders=list.map(({number})=>{
    assert(/^\d+(?:-\d+)*$/.test(number));
    const items=vi?lines[number]||[]:lines.filter(i=>i.order===number);
    const raw=path.join(folder,"details",number+".json");
    const hasRaw=!vi && fs.existsSync(raw) && read(raw,{}).number===number;
    const gaps=[];
    for(const item of items){
      const sku=String(item.sku||"");
      if(!/^[a-z0-9_-]{1,128}$/i.test(sku)){gaps.push({missing:["sku"]});continue;}
      const price=vi?prices.get(sku):item;
      const dir=path.join(folder,"products",sku);
      const card=read(path.join(dir,"card.json"),null);
      const missing=[];
      if(!price?.observedAt||!(vi?(price.availability==="Нет в наличии"||
        (price.availability==="Доступен"&&price.currentPriceRub!=null)):
        (price.availability==="unavailable"||(price.availability==="available"&&price.currentKopecks!=null))))
        missing.push("priceOrAvailability");
      const valid=card?.sku===sku&&card.shop===(shop==="ali"?"aliexpress":shop);
      if(!valid||!card.body)missing.push("description");
      for(const field of ["images","documents"]){
        const files=valid&&card[field];
        if(!Array.isArray(files)||(!files.length&&(field==="images"||!card.complete))||
          files.some(f=>!f.file||!/^[a-f0-9]{64}\.(jpg|webp|png|pdf)$/.test(f.file)||!fs.existsSync(path.join(dir,f.file))))
          missing.push(field);
      }
      if(missing.length)gaps.push({sku,missing});
    }
    return {number,stage:items.length?"items":hasRaw?"parse":"details",lines:items.length,gaps};
  });
  const result={total:count,known:orders.length,undiscovered:count==null?null:Math.max(0,count-orders.length),
    pendingEnrichment:orders.filter(o=>o.gaps.length).map(o=>o.number),
    pending:orders.filter(o=>o.stage!=="items").map(o=>o.number),orders};
  save(path.join(folder,"order-queue.json"),result);
  console.log(shop,"known",orders.length,"pending details or parsing",result.pending.length,"undiscovered",result.undiscovered??"unknown");
  return result;
}
async function scan(call,tab,shop,folder,pause=sleep){
  assert(route(shop,tab.url));
  const tabId=tab.id,origin=new URL(tab.url).origin;
  const registry=path.join(folder,"registry.json");
  const entries=new Map(read(registry,[]).map(x=>[x.number,x]));
  const visible=new Map();
  const verify=async()=>{
    const info=await call("get_page_info",{tabId});
    if(info.reason)throw Error(info.reason);
    assert(info.ready==="complete"&&route(shop,info.url)&&new URL(info.url).origin===origin,"List changed");
    return info;
  };
  let idle=0;
  for(let turn=0;turn<200;turn++){
    await verify();
    const before=visible.size;
    const buttons=[];
    for(let offset=0;offset<30000;offset+=300){
      const nodes=await call("snapshot",{tabId,offset,limit:300});
      for(const node of nodes){
        if(node.role==="button"&&!node.disabled&&/^(Показать ещ[её]|Загрузить ещ[её]|Load more|Show more)$/i.test(node.label))
          buttons.push(node);
        const number=route(shop,node.href,true);
        if(!number||new URL(node.href).origin!==origin)continue;
        visible.set(number,node.href);
        entries.set(number,{number});
      }
      if(nodes.length<300)break;
      assert(offset<29700,"Snapshot limit");
    }
    const info=await verify();
    if(visible.size)save(registry,[...entries.values()]);
    if(info.scrollY+info.viewport<info.height-2){
      await call("scroll",{tabId,y:Math.max(300,Math.floor(info.viewport*0.85))});
      await pause(900);
      continue;
    }
    if(turn && before===visible.size){
      if(++idle>=3)break;
    }else idle=0;
    if(buttons.length===1 && visible.size>before && buttons[0].selector && process.argv.includes("--more")){
      const itemSelector=shop==="ozon"?'a[href*="/my/orderdetails/"]':'a[href*="/order-detail/"],a[href*="/p/order/detail.html"]';
      let job=await call("load_all",{tabId,itemSelector,buttonSelector:buttons[0].selector,
        expectedLabel:buttons[0].label,maxIterations:1,delayMs:1800});
      while(job.state==="running"){
        await pause(900);
        job=await call("get_job_status",{jobId:job.jobId});
      }
      if(job.state!=="done")throw Error(job.reason||"List stopped");
    }else await call("scroll",{tabId,y:1800});
    await pause(1250);
  }
  assert(visible.size,"No recognized orders; inspect list layout");
  return visible;
}
async function detail(call,source,shop,number,url,folder,pause=sleep){
  assert(route(shop,source.url)&&route(shop,url,true)===number&&new URL(url).origin===new URL(source.url).origin);
  const {id:tabId}=await call("tabs_create",{sourceTabId:source.id,url,background:true});
  assert(tabId&&tabId!==source.id);
  for(let attempt=0;attempt<20;attempt++){
    await pause(1100);
    const info=await call("get_page_info",{tabId});
    if(info.reason)throw Error(info.reason);
    if(info.ready!=="complete")continue;
    const page=await call("read_page",{tabId});
    assert(page.url===url,"Detail address changed");
    if(!page.text.includes(number))continue;
    while(page.text.length<page.length){
      const part=await call("read_page",{tabId,offset:page.text.length});
      assert(part.url===url&&part.text&&part.length===page.length);
      page.text+=part.text;
    }
    const products=new Set();
    for(let offset=0;offset<30000;offset+=300){
      const nodes=await call("snapshot",{tabId,offset,limit:300});
      for(const n of nodes){
        if(!n.href)continue;
        const u=new URL(n.href);
        if(u.origin===new URL(url).origin && /^\/(product|item)\/[^/]+\/?$/.test(u.pathname))
          products.add(u.origin+u.pathname);
      }
      if(nodes.length<300)break;
    }
    const end=await call("read_page",{tabId});
    assert(end.url===url&&end.text.includes(number)&&end.length===page.length,"Detail changed");
    save(path.join(folder,"details",number+".json"),{number,text:page.text,productCandidates:[...products],at:new Date().toISOString()});
    await call("tabs_close",{tabId});
    return;
  }
  throw Error("Order number not verified");
}
async function main(){
  const [shop,dir="D:/Projects/Tools"]=process.argv.slice(2);
  const root=fs.realpathSync(dir);
  if(shop==="queue"){for(const k of Object.keys(labels))queue(root,k);return;}
  assert(["ali","ozon"].includes(shop));
  process.env.GECKO_MCP_PROFILE="Firefox";
  const relay=require("../model-relay").client(require("../bridge").getKey(false),8978,true);
  let seq=0;
  const call=(name,args={})=>relay.call(++seq,name,args);
  try{
    assert((await call("get_status")).connected,"Firefox disconnected");
    const tabs=(await call("tabs_list")).filter(t=>route(shop,t.url));
    assert(tabs.length===1,"Open exactly one matching order list");
    const folder=path.join(root,labels[shop]);
    queue(root,shop);
    const sub=path.join(folder,"details");
    fs.mkdirSync(sub,{recursive:true});
    assert.equal(fs.realpathSync(sub),sub);
    const links=await scan(call,tabs[0],shop,folder);
    const q=queue(root,shop);
    for(const o of q.orders){
      if(o.stage!=="details"||!links.has(o.number))continue;
      await detail(call,tabs[0],shop,o.number,links.get(o.number),folder);
      queue(root,shop);
      await sleep(2000);
    }
  }finally{relay.close();}
}
module.exports={route,queue,scan,detail};
if(require.main===module)main().catch(e=>{console.error(e.message.slice(0,120));process.exitCode=1;});
