/* بانر ذكي متكيف (تصميم Gemini Neon مرتفع): الوضع حسب الصفحة والتمرير */
(function(){
"use strict";
var header=document.querySelector(".site-banner,.saad-header,.app-banner,.site-header");
if(!header)return;
var compact=false,tucked=false,lastY=0,ticking=false;
function route(){
 var q=new URLSearchParams(location.search),p=q.get("p")||"",id=q.get("id")||"";
 var h=(location.hash||"").replace(/^#\/?/,"").split("?")[0];
 return {page:p||h||"home",id:id};
}
function mode(){
 var r=route(),b=document.body;
 var reader=document.getElementById("reader-root");
 if(reader&&!reader.classList.contains("hidden"))return"hidden";
 if(b.classList.contains("is-search-page")||b.classList.contains("sa-assistant-route"))return"hidden";
 if(r.page==="search"||r.page==="assistant")return"hidden";
 if(tucked)return"tucked";
 if(r.page==="account"&&(r.id==="cart"||r.id==="checkout"))return"focus";
 if(/checkout|login|auth/.test(r.page))return"focus";
 if(compact)return"compact";
 if(/^(book|author|catalog|authors|offers|events|account|subscriptions|contract|bundle|distribution|library|podcast|settings|discover)$/.test(r.page)&&r.page!=="home")return"compact-route";
 return"full";
}
function apply(){
 var m=mode();
 header.dataset.bannerMode=m;
 document.documentElement.dataset.bannerMode=m;
 header.setAttribute("aria-hidden",(m==="hidden"||m==="tucked")?"true":"false");
}
function onScroll(){
 if(ticking)return;ticking=true;
 requestAnimationFrame(function(){
  ticking=false;var y=window.scrollY||0,d=y-lastY;lastY=y;
  if(y<=16){compact=false;tucked=false;}
  else{if(!compact&&y>=48)compact=true;if(d>8&&y>140)tucked=true;else if(d<-8)tucked=false;}
  apply();
 });
}
["pushState","replaceState"].forEach(function(k){
 var orig=history[k];history[k]=function(){var v=orig.apply(this,arguments);apply();return v;};
});
window.addEventListener("scroll",onScroll,{passive:true});
window.addEventListener("popstate",apply);
window.addEventListener("hashchange",function(){tucked=false;lastY=0;apply();});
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
