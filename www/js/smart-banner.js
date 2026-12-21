/* بانر ذكي متكيف (تصميم SAAD الزجاجي العائم): سلوك حسب الصفحة والتمرير والتركيز ولوحة المفاتيح */
(function(){
"use strict";

function parseRoute(loc){
 loc=loc||window.location;
 var q=new URLSearchParams(loc.search||""),p=q.get("p")||"",id=q.get("id")||"";
 var rawHash=String(loc.hash||"").replace(/^#\/?/,"");
 var hashParts=rawHash.split("?")[0].split("/").filter(Boolean);
 var hPage=hashParts[0]||"";
 var hId=hashParts[1]||"";
 return {page:p||hPage||"home",id:id||hId};
}

function classifyPagePolicy(r,flags){
 flags=flags||{};
 if(flags.readerOpen)return"hidden";
 if(flags.searchOverlay||flags.assistantOverlay)return"hidden";
 if(r.page==="search"||r.page==="assistant")return"hidden";
 if(r.page==="account"&&(r.id==="cart"||r.id==="checkout"))return"focus";
 if(/checkout|login|auth/.test(r.page))return"focus";
 if(r.page==="episode"||flags.podcastFull||(r.page==="podcast"&&!!r.id))return"minimal";
 if(/^(settings|security|my-works|subscriptions|package|packages|about|privacy|terms)$/.test(r.page))return"stable";
 return"smart";
}

function computeBannerMode(input){
 var r=input&&input.route||{page:"home",id:""};
 var flags={
  readerOpen:!!(input&&input.readerOpen),
  searchOverlay:!!(input&&input.searchOverlay),
  assistantOverlay:!!(input&&input.assistantOverlay),
  podcastFull:!!(input&&input.podcastFull)
 };
 var policy=classifyPagePolicy(r,flags);
 if(policy==="hidden")return"hidden";
 if(policy==="focus")return"focus";
 var keepVisible=!!(input&&(input.headerFocused||input.inputFocused||input.keyboardOpen));
 if(policy==="stable")return"stable";
 if(policy==="minimal"){
  if(input&&input.tucked&&!keepVisible)return"tucked";
  return"minimal";
 }
 if(input&&input.tucked&&!keepVisible)return"tucked";
 if(input&&input.compact)return"compact";
 return"full";
}

function stepScrollState(prev,nextY){
 var y=Math.max(0,Number(nextY)||0);
 var lastY=Math.max(0,Number(prev&&prev.lastY)||0);
 var d=y-lastY;
 var compact=!!(prev&&prev.compact);
 var tucked=!!(prev&&prev.tucked);
 var policy=(prev&&prev.policy)||"smart";
 var keepVisible=!!(prev&&(prev.headerFocused||prev.inputFocused||prev.keyboardOpen));
 if(y<=16){compact=false;tucked=false;}
 else{
  if(!compact&&y>=48)compact=true;
  if(keepVisible||policy==="stable"||policy==="focus"||policy==="hidden"){
   tucked=false;
  }else if(policy==="minimal"){
   if(d>6&&y>80)tucked=true;else if(d<-8)tucked=false;
  }else{
   if(d>8&&y>140)tucked=true;else if(d<-8)tucked=false;
  }
 }
 return {y:y,lastY:y,delta:d,compact:compact,tucked:tucked};
}

function isTextInput(el){
 if(!el||el.nodeType!==1)return false;
 var tag=(el.tagName||"").toLowerCase();
 if(tag==="textarea"||tag==="select")return true;
 if(tag==="input"){
  var t=(el.getAttribute("type")||"text").toLowerCase();
  return !/^(button|submit|reset|checkbox|radio|range|color|file|hidden)$/.test(t);
 }
 return el.isContentEditable===true;
}

var api={parseRoute:parseRoute,classifyPagePolicy:classifyPagePolicy,computeBannerMode:computeBannerMode,stepScrollState:stepScrollState};
if(typeof window!=="undefined")window.SaadSmartBanner=api;

var header=typeof document!=="undefined"?document.querySelector(".site-banner,.saad-header,.app-banner,.site-header"):null;
if(!header)return;

var compact=false,tucked=false,lastY=0,ticking=false;
var headerFocused=false,inputFocused=false,keyboardOpen=false;
var baseViewportH=window.visualViewport?window.visualViewport.height:window.innerHeight;
var lastRouteKey="";

function readFlags(){
 var b=document.body;
 var reader=document.getElementById("reader-root");
 return {
  readerOpen:!!(reader&&!reader.classList.contains("hidden")),
  searchOverlay:!!(b&&b.classList.contains("is-search-page")),
  assistantOverlay:!!(b&&b.classList.contains("sa-assistant-route")),
  podcastFull:!!(b&&(b.classList.contains("is-podcast-full")||b.classList.contains("is-episode-page")))
 };
}

function currentState(){
 var r=parseRoute(location),flags=readFlags();
 var policy=classifyPagePolicy(r,flags);
 return {
  route:r,
  policy:policy,
  readerOpen:flags.readerOpen,
  searchOverlay:flags.searchOverlay,
  assistantOverlay:flags.assistantOverlay,
  podcastFull:flags.podcastFull,
  compact:compact,
  tucked:tucked,
  headerFocused:headerFocused,
  inputFocused:inputFocused,
  keyboardOpen:keyboardOpen,
  lastY:lastY
 };
}

function apply(){
 var st=currentState();
 var rKey=st.route.page+"|"+st.route.id;
 if(lastRouteKey&&rKey!==lastRouteKey){
  tucked=false;
  compact=(window.scrollY||0)>=48;
  lastY=window.scrollY||0;
  st.tucked=false;st.compact=compact;st.lastY=lastY;
 }
 lastRouteKey=rKey;
 var m=computeBannerMode(st);
 header.dataset.bannerMode=m;
 header.dataset.bannerPolicy=st.policy;
 document.documentElement.dataset.bannerMode=m;
 document.documentElement.dataset.bannerPolicy=st.policy;
 header.setAttribute("aria-hidden",(m==="hidden"||m==="tucked")?"true":"false");
 if(m==="tucked"&&!headerFocused)header.setAttribute("inert","");
 else header.removeAttribute("inert");
}

function onScroll(){
 if(ticking)return;ticking=true;
 requestAnimationFrame(function(){
  ticking=false;
  var st=currentState();
  var next=stepScrollState(st,window.scrollY||0);
  lastY=next.lastY;compact=next.compact;tucked=next.tucked;
  apply();
 });
}

function onFocusChange(){
 var ae=document.activeElement;
 headerFocused=!!(ae&&header.contains(ae));
 inputFocused=isTextInput(ae);
 if(headerFocused||inputFocused||keyboardOpen)tucked=false;
 apply();
}

function onViewportResize(){
 if(!window.visualViewport)return;
 var h=window.visualViewport.height;
 if(h>baseViewportH)baseViewportH=h;
 keyboardOpen=baseViewportH>0&&(baseViewportH-h)>150;
 if(keyboardOpen)tucked=false;
 apply();
}

api.getState=currentState;
api.apply=apply;
api.reset=function(){compact=false;tucked=false;lastY=window.scrollY||0;apply();};

["pushState","replaceState"].forEach(function(k){
 var orig=history[k];
 history[k]=function(){var v=orig.apply(this,arguments);apply();return v;};
});
window.addEventListener("scroll",onScroll,{passive:true});
window.addEventListener("popstate",function(){tucked=false;lastY=window.scrollY||0;apply();});
window.addEventListener("hashchange",function(){tucked=false;lastY=0;apply();});
document.addEventListener("focusin",onFocusChange,true);
document.addEventListener("focusout",function(){setTimeout(onFocusChange,0);},true);
if(window.visualViewport)window.visualViewport.addEventListener("resize",onViewportResize);
new MutationObserver(apply).observe(document.body,{attributes:true,attributeFilter:["class"]});
var reader=document.getElementById("reader-root");
if(reader)new MutationObserver(apply).observe(reader,{attributes:true,attributeFilter:["class"]});

/* سلة صريحة في المتجر: تودي مباشرة لصفحة السلة */
var cart=document.getElementById("btn-banner-cart");
if(cart){
 var badge=document.getElementById("header-cart-badge");
 var label=function(){
  var n=badge&&!badge.classList.contains("hidden")?badge.textContent.trim():"0";
  cart.setAttribute("aria-label",n&&n!=="0"?"السلة، "+n+" منتج":"السلة");
 };
 if(badge)new MutationObserver(label).observe(badge,{childList:true,attributes:true,attributeFilter:["class"]});
 label();
 cart.addEventListener("click",function(){
  var url=location.pathname+"?p=account&id=cart";
  if(location.pathname+location.search!==url)history.pushState({},"",url);
  window.dispatchEvent(new PopStateEvent("popstate"));
 });
}
apply();
})();
