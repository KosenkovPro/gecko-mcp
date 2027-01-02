"use strict";
// Only explicitly remembered global grants survive a native reconnect. A scope is an exact HTTP(S) origin or "*".
const grants=new Map();
const grantTypes=["read","capture","links","tabs"];
function globalSelection(values){
  return Array.isArray(values) ? grantTypes.filter(group=>values.includes(group)) : [];
}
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
  if(typeof ruleMatch==="function"&&ruleMatch(msg))return true;
  const group=groupFor(msg);
  if(!group)return false;
  const scope=grantScope(msg);
  return !!scope && (grants.get(scope)?.has(group)||grants.get("*")?.has(group));
}
function changeGrant(scope,group,enabled){
  if(!grantTypes.includes(group))return;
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
  if(!["navigate","tabs_create"].includes(msg.tool))return true;
  return await linkAllowed(msg)&&hasGrant(msg);
}
async function linkAllowed(msg){
  if(!msg.expected||safeUrl(msg.expected).origin!==safeUrl(msg.args.url).origin)return false;
  try{
    if(await target(msg.args.tabId||msg.args.sourceTabId)!==msg.expected)return false;
    const [entry]=await browser.scripting.executeScript({
      target:{tabId:msg.args.tabId||msg.args.sourceTabId},func:visibleLink,args:[msg.expected,msg.args.url]
    });
    return entry?.result===true;
  }catch{return false;}
}
