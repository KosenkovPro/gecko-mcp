"use strict";
// Grants live in this background page only. A scope is an exact HTTP(S) origin or "*".
const grants=new Map();
function groupFor(msg){
  switch(msg.tool){
    case "tabs_list":return "tabs";
    case "snapshot":case "read_page":case "wait_for":return "read";
    case "screenshot":return "capture";
    case "navigate":return "links";
  }
}
function grantScope(msg){
  if(msg.tool==="tabs_list")return "*";
  if(!msg.expected)return null;
  const origin=safeUrl(msg.expected).origin;
  if(msg.tool==="navigate" && safeUrl(msg.args.url).origin!==origin)return null;
  return origin;
}
function hasGrant(msg){
  const group=groupFor(msg);
  if(!group)return false;
  const scope=grantScope(msg);
  return !!scope && (grants.get(scope)?.has(group)||grants.get("*")?.has(group));
}
function changeGrant(scope,group,enabled){
  if(!["read","capture","links","tabs"].includes(group))return;
  if(scope!=="*"){
    if(group==="tabs" || typeof scope!=="string")return;
    try{if(safeUrl(scope).origin!==scope)return;}catch{return;}
  }
  if(enabled===true){
    if(!grants.has(scope))grants.set(scope,new Set());
    grants.get(scope).add(group);
  }else{
    grants.get(scope)?.delete(group);
    if(!grants.get(scope)?.size)grants.delete(scope);
  }
}
// Inspect links without running the site's click handlers.
function visibleLink(expected,url){
  return location.href===expected && new URL(url).origin===location.origin &&
    [...document.querySelectorAll("a[href]:not([download])")].some(a=>
      a.href===url && !a.closest('[inert],[aria-hidden="true"]') &&
      a.checkVisibility({visibilityProperty:true,opacityProperty:true}) && a.getClientRects().length);
}
async function permitted(msg){
  if(!hasGrant(msg))return false;
  if(msg.tool!=="navigate")return true;
  try{
    const [entry]=await browser.scripting.executeScript({
      target:{tabId:msg.args.tabId},func:visibleLink,args:[msg.expected,msg.args.url]
    });
    return entry?.result===true && hasGrant(msg);
  }catch{return false;}
}
