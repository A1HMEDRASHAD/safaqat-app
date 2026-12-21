/* SAAD interface languages — step 2: foundation + Arabic + English + Turkish.
   Source of truth: www/locales/ar.json + en.json + tr.json.
   Runtime dictionary: www/js/locales-en.js (generated, offline).
   Mode "system" follows the device language (Android per-app locale via
   SaadNative, navigator.language on web); routing ar/tr/es/fr/zh, else en.
   Only completed languages are selectable. Live cloud/user content
   (book text, titles, quotes, chat) is exempt — see SKIP. */
(function(){
"use strict";

var MODE_KEY="saad-lang-mode", KEY="saad-lang";
var COMPLETED=["ar","en","tr"];
var DICTS={en:(typeof window!=="undefined"&&window.SAAD_LOCALE_EN)||{},tr:(typeof window!=="undefined"&&window.SAAD_LOCALE_TR)||{}};
function dict(){return DICTS[lang()]||DICTS.en}
var NAMED=(typeof window!=="undefined"&&window.SAAD_LOCALE_NAMED)||{};

function route(tag){
  var t=String(tag||"").toLowerCase();
  if(t.indexOf("ar")===0)return"ar";
  if(t.indexOf("tr")===0)return"tr";
  if(t.indexOf("es")===0)return"es";
  if(t.indexOf("fr")===0)return"fr";
  if(t.indexOf("zh")===0)return"zh-CN";
  return"en";
}
function mode(){
  try{
    var m=localStorage.getItem(MODE_KEY);
    if(m==="system"||COMPLETED.indexOf(m)>=0)return m;
    var legacy=localStorage.getItem(KEY);
    if(COMPLETED.indexOf(legacy)>=0)return legacy;
  }catch(e){}
  return"system";
}
function lang(){
  var m=mode();
  if(m!=="system")return m;
  var routed=route(navigator.language||"ar");
  return COMPLETED.indexOf(routed)>=0?routed:"en";
}
function locale(){return lang()==="ar"?"ar-EG":lang()==="tr"?"tr-TR":"en-US"}
function t(key,params){
  var table=NAMED[lang()]||NAMED.ar||{};
  if(!(key in table)&&!(NAMED.ar&&key in NAMED.ar))return translateString(key);
  var text=table[key]||(NAMED.ar&&NAMED.ar[key])||key;
  if(params)Object.keys(params).forEach(function(k){text=text.split("{"+k+"}").join(String(params[k]))});
  return text;
}

/* longest-phrase-first substring replacement, Arabic-letter boundaries so
   short keys never corrupt longer words / external titles */
var phraseRegexCache=null;
function phraseRegex(){
  if(phraseRegexCache)return phraseRegexCache;
  var keys=Object.keys(DICTS.en).filter(function(k){return k.length>=2})
    .sort(function(a,b){return b.length-a.length});
  var esc=function(s){return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")};
  phraseRegexCache=new RegExp("(^|[^\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])("+keys.map(esc).join("|")+")(?![\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])","g");
  return phraseRegexCache;
}
var PUNCT={"،":",","؛":";","؟":"?","٪":"%"};
function translateString(src){
  if(src==null)return src;
  var s=String(src);
  if(lang()==="ar")return s;
  /* multi-line source strings must match single-space dictionary phrases */
  s=s.replace(/\s+/g," ");
  var trim=s.trim();
  var d=dict();if(d[trim])return s.replace(trim,d[trim]);
  if(!/[\u0600-\u06FF]/.test(s))return s;
  var out=s.replace(phraseRegex(),function(m,pre,key){return pre+(d[key]||key)});
  out=out.replace(/[،؛؟٪]/g,function(c){return PUNCT[c]||c});
  out=out.replace(/[٠-٩]/g,function(d){return String("٠١٢٣٤٥٦٧٨٩".indexOf(d))});
  return out;
}
function formatNumber(n,opts){try{return new Intl.NumberFormat(locale(),opts).format(n)}catch(e){return String(n)}}
function formatDate(d,opts){try{return new Intl.DateTimeFormat(locale(),opts||{dateStyle:"medium"}).format(d instanceof Date?d:new Date(d))}catch(e){return String(d)}}
function formatCurrency(n,currency){try{return new Intl.NumberFormat(locale(),{style:"currency",currency:currency||"EGP"}).format(n)}catch(e){return formatNumber(n)+" "+(currency||"EGP")}}

/* external / user content is exempt: book pages, titles, quotes, chat bubbles */
var SKIP=".reader-pages-host,.reader-viewport,.reader-topbar-title,.reader-topbar-chapter,.dir-auto,.book-card-title,.live-book-title,.shelf-book-title,.podcast-card-title,.episode-row-title,.podcast-show-desc,#sa-quote-inline,.sa-quote-text,.sa-quote-author,.quote-ribbon-text,.quote-ribbon-author,.sa-bubble,[data-i18n-skip],script,style,textarea";
function skipped(el){return !el||el.nodeType!==1||!!el.closest(SKIP)}
var textOriginals=new WeakMap(),textApplied=new WeakMap(),attrOriginals=new WeakMap(),attrApplied=new WeakMap();
var ATTRS=["placeholder","title","aria-label","alt"];
function translate(root){
  var l=lang();
  var scope=root&&root.nodeType===1?root:document.body;if(!scope)return;
  /* keyed static elements */
  scope.querySelectorAll&&scope.querySelectorAll("[data-i18n],[data-i18n-placeholder],[data-i18n-title],[data-i18n-aria]").forEach(function(el){
    if(el.hasAttribute("data-i18n"))el.textContent=t(el.getAttribute("data-i18n"));
    if(el.hasAttribute("data-i18n-placeholder"))el.setAttribute("placeholder",t(el.getAttribute("data-i18n-placeholder")));
    if(el.hasAttribute("data-i18n-title"))el.setAttribute("title",t(el.getAttribute("data-i18n-title")));
    if(el.hasAttribute("data-i18n-aria"))el.setAttribute("aria-label",t(el.getAttribute("data-i18n-aria")));
  });
  var walker=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
    return skipped(n.parentElement)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
  var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
  nodes.forEach(function(n){
    if(!textOriginals.has(n)||(textApplied.has(n)&&n.nodeValue!==textApplied.get(n)))textOriginals.set(n,n.nodeValue);
    var src=textOriginals.get(n),v=l==="ar"?src:translateString(src);
    if(n.nodeValue!==v)n.nodeValue=v;
    textApplied.set(n,v);
  });
  var els=scope.querySelectorAll?scope.querySelectorAll("[placeholder],[title],[aria-label],[alt]"):[];
  els.forEach(function(el){
    if(skipped(el)&&!el.closest("#reader-root"))return;
    if(el.closest(".reader-pages-host,.dir-auto,[data-i18n-skip]"))return;
    var orig=attrOriginals.get(el),applied=attrApplied.get(el);
    if(!orig){orig={};applied={};attrOriginals.set(el,orig);attrApplied.set(el,applied)}
    ATTRS.forEach(function(a){
      if(!el.hasAttribute(a))return;
      var cur=el.getAttribute(a);
      if(!(a in orig)||(a in applied&&cur!==applied[a]))orig[a]=cur;
      var v=l==="ar"?orig[a]:translateString(orig[a]);
      if(cur!==v)el.setAttribute(a,v);
      applied[a]=v;
    });
  });
  if(document.title){
    if(!translate._title||document.title!==translate._titleApplied)translate._title=document.title;
    var tv=l==="ar"?translate._title:translateString(translate._title);
    if(document.title!==tv)document.title=tv;
    translate._titleApplied=tv;
  }
}
var applying=false;
function apply(){
  if(applying)return;applying=true;
  try{
    var l=lang();
    document.documentElement.lang=l;
    document.documentElement.dir=l==="ar"?"rtl":"ltr";
    document.documentElement.classList.toggle("is-rtl",l==="ar");
    document.documentElement.classList.toggle("is-ltr",l!=="ar");
    try{localStorage.setItem(KEY,l)}catch(e){}
    translate(document.body);injectSwitcher();syncLangPicker();
  }finally{applying=false}
}
function setLang(m){
  if(m!=="system"&&COMPLETED.indexOf(m)<0)return;
  try{localStorage.setItem(MODE_KEY,m)}catch(e){}
  apply();
  var detail={mode:m,activeLocale:lang(),lang:lang(),isRtl:lang()==="ar"};
  try{window.dispatchEvent(new CustomEvent("saad:langchange",{detail:detail}))}catch(e){}
  if(window.SaadI18nEngine&&window.SaadI18nEngine.setLocale)window.SaadI18nEngine.setLocale(m);
}
/* live zero-leak scan: static UI text still containing Arabic in foreign mode */
function leakScan(){
  if(lang()==="ar"||!document.body)return{locale:lang(),leaks:0,samples:[]};
  var samples=[],count=0;
  var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
    return skipped(n.parentElement)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
  while(walker.nextNode()){
    var v=walker.currentNode.nodeValue||"";
    if(/[\u0600-\u06FF]/.test(v)){count++;if(samples.length<10)samples.push(v.trim().slice(0,80))}
  }
  return{locale:lang(),leaks:count,samples:samples};
}

var LANG_OPTIONS=[
  {code:"system",label:"تلقائي (لغة الجهاز)",labelEn:"Automatic (device language)",labelTr:"Otomatik (cihaz dili)",sub:{ar:"النظام",en:"System",tr:"Sistem"}},
  {code:"ar",label:"العربية",labelEn:"العربية",labelTr:"العربية",sub:{ar:"Arabic",en:"Arabic",tr:"Arapça"}},
  {code:"en",label:"English",labelEn:"English",labelTr:"English",sub:{ar:"الإنجليزية",en:"English",tr:"İngilizce"}},
  {code:"tr",label:"Türkçe",labelEn:"Türkçe",labelTr:"Türkçe",sub:{ar:"التركية",en:"Turkish",tr:"Türkçe"}}
];
function optionLabel(o){return lang()==="ar"?o.label:lang()==="tr"?(o.labelTr||o.labelEn):o.labelEn}
function optionSub(o){return (o.sub&&o.sub[lang()])||""}
function langLabelText(){return t("settings.language")}
function langSubText(){return t("settings.language_sub")}
function ensureLangStyles(){
  if(document.getElementById("saad-lang-style"))return;
  var st=document.createElement("style");st.id="saad-lang-style";st.setAttribute("data-i18n-skip","");
  st.textContent=[
  /* صفوف الإعدادات: لا عصر عمودي للنص أبداً — الالتفاف بدل الانضغاط */
  ".settings-row{flex-wrap:wrap;row-gap:10px}",
  ".settings-row-main{display:flex;flex:1 1 180px;min-width:min(180px,100%)}",
  ".settings-row-text{flex:1 1 auto;min-width:min(140px,100%)}",
  ".settings-row-text strong,.settings-row-text small{display:block;white-space:normal;word-break:normal;overflow-wrap:break-word;writing-mode:horizontal-tb;line-height:1.4}",
  ".saad-lang-row{flex-direction:column;align-items:stretch;gap:12px}",
  ".saad-lang-head{display:flex;align-items:center;gap:12px;min-width:0;width:100%}",
  ".saad-lang-picker{position:relative;font:inherit}",
  ".saad-lang-picker.is-full{width:100%}",
  ".saad-lang-btn{display:inline-flex;align-items:center;justify-content:space-between;gap:10px;min-height:48px;padding:10px 18px;border-radius:999px;cursor:pointer;font:inherit;font-weight:700;font-size:.95rem;color:var(--sfq-ink,#211417);background:linear-gradient(160deg,var(--sfq-surface-raised,#FFFDFB),var(--sfq-bg-alt,#F4ECE4));border:1px solid rgba(180,83,9,.35);box-shadow:0 6px 18px rgba(163,36,58,.12),inset 0 1px 0 rgba(255,255,255,.7);transition:transform .15s ease,box-shadow .15s ease}",
  ".saad-lang-picker.is-full .saad-lang-btn{width:100%}",
  ".saad-lang-btn:hover{box-shadow:0 8px 22px rgba(163,36,58,.18),inset 0 1px 0 rgba(255,255,255,.7)}",
  ".saad-lang-btn:active{transform:scale(.985)}",
  ".saad-lang-btn:focus-visible,.saad-lang-option:focus-visible{outline:none;box-shadow:var(--sfq-focus-ring,0 0 0 3px rgba(196,50,75,.28))}",
  ".saad-lang-chev{color:var(--sfq-brand,#C4324B);font-size:.85em;transition:transform .2s ease}",
  ".saad-lang-btn[aria-expanded='true'] .saad-lang-chev{transform:rotate(180deg)}",
  ".saad-lang-list{position:absolute;top:calc(100% + 8px);inset-inline-end:0;min-width:min(260px,86vw);z-index:100000;padding:6px;border-radius:22px;background:var(--sfq-surface-raised,#FFFDFB);border:1px solid rgba(180,83,9,.28);box-shadow:0 24px 48px rgba(33,20,23,.22);animation:saad-lang-in .18s cubic-bezier(.22,1,.36,1)}",
  ".saad-lang-picker.is-full .saad-lang-list{position:static;min-width:0;width:100%;margin-top:8px;box-shadow:0 14px 32px rgba(33,20,23,.14)}",
  "@keyframes saad-lang-in{from{opacity:0;transform:translateY(-6px) scale(.98)}to{opacity:1;transform:none}}",
  ".saad-lang-option{display:flex;align-items:center;justify-content:space-between;gap:14px;width:100%;min-height:52px;padding:10px 14px;border:0;border-radius:16px;background:transparent;cursor:pointer;font:inherit;text-align:start;color:var(--sfq-ink,#211417)}",
  ".saad-lang-option:hover{background:var(--sfq-bg-alt,#F4ECE4)}",
  ".saad-lang-option-text{display:flex;flex-direction:column;gap:1px;min-width:0}",
  ".saad-lang-option-text strong{font-size:1rem;line-height:1.35;white-space:normal;word-break:normal}",
  ".saad-lang-option-text small{font-size:.78rem;color:var(--sfq-text-muted,#7A6268);line-height:1.35}",
  ".saad-lang-check{flex-shrink:0;width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:.85rem;font-weight:800;opacity:0;color:#FFF8F4;background:linear-gradient(150deg,var(--sfq-brand-soft,#D94F67),var(--sfq-brand-strong,#A3243A))}",
  ".saad-lang-option.is-selected{background:linear-gradient(150deg,rgba(217,79,103,.14),rgba(180,83,9,.10));box-shadow:inset 0 0 0 1px rgba(196,50,75,.35)}",
  ".saad-lang-option.is-selected .saad-lang-check{opacity:1}",
  "@media (prefers-reduced-motion:reduce){.saad-lang-list{animation:none}.saad-lang-chev,.saad-lang-btn{transition:none}}"
  ].join("\n");
  (document.head||document.documentElement).appendChild(st);
}
function buildLangPicker(full){
  ensureLangStyles();
  var wrap=document.createElement("div");
  wrap.className="saad-lang-picker"+(full?" is-full":"");wrap.setAttribute("data-i18n-skip","");
  var btn=document.createElement("button");btn.type="button";btn.id="saad-lang-btn";btn.className="saad-lang-btn";
  btn.setAttribute("aria-haspopup","listbox");btn.setAttribute("aria-expanded","false");
  btn.innerHTML='<span class="saad-lang-btn-label"></span><span class="saad-lang-chev" aria-hidden="true">▾</span>';
  var list=document.createElement("div");list.className="saad-lang-list";list.hidden=true;
  list.setAttribute("role","listbox");
  var options=LANG_OPTIONS.map(function(o){
    var opt=document.createElement("button");opt.type="button";opt.className="saad-lang-option";
    opt.setAttribute("role","option");opt.setAttribute("aria-selected","false");
    opt.innerHTML='<span class="saad-lang-option-text"><strong></strong><small></small></span><span class="saad-lang-check" aria-hidden="true">✓</span>';
    opt.addEventListener("click",function(){closeList();setLang(o.code);syncLangPicker();btn.focus()});
    list.appendChild(opt);return opt;
  });
  wrap.appendChild(btn);wrap.appendChild(list);
  function onDoc(e){if(!wrap.contains(e.target))closeList()}
  function openList(){
    if(!list.hidden)return;list.hidden=false;btn.setAttribute("aria-expanded","true");
    document.addEventListener("pointerdown",onDoc,true);
    var cur=options[LANG_OPTIONS.map(function(o){return o.code}).indexOf(mode())]||options[0];
    cur.focus();
  }
  function closeList(){
    if(list.hidden)return;list.hidden=true;btn.setAttribute("aria-expanded","false");
    document.removeEventListener("pointerdown",onDoc,true);
  }
  btn.addEventListener("click",function(){list.hidden?openList():closeList()});
  wrap.addEventListener("keydown",function(e){
    if(e.key==="Escape"){if(!list.hidden){e.preventDefault();closeList();btn.focus()}return}
    if(e.key==="Tab"){closeList();return}
    var idx=options.indexOf(document.activeElement);
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();
      if(list.hidden){openList();return}
      var next=e.key==="ArrowDown"?(idx+1)%options.length:(idx-1+options.length)%options.length;
      options[next].focus();
    }else if(e.key==="Home"&&!list.hidden){e.preventDefault();options[0].focus()}
    else if(e.key==="End"&&!list.hidden){e.preventDefault();options[options.length-1].focus()}
  });
  wrap._sync=function(){
    var cur=LANG_OPTIONS.filter(function(o){return o.code===mode()})[0]||LANG_OPTIONS[0];
    var label=btn.querySelector(".saad-lang-btn-label");
    if(label.textContent!==optionLabel(cur))label.textContent=optionLabel(cur);
    var aria=langLabelText()+": "+optionLabel(cur);
    if(btn.getAttribute("aria-label")!==aria)btn.setAttribute("aria-label",aria);
    if(list.getAttribute("aria-label")!==langLabelText())list.setAttribute("aria-label",langLabelText());
    options.forEach(function(opt,i){
      var o=LANG_OPTIONS[i],sel=o.code===mode();
      opt.querySelector("strong").textContent=optionLabel(o);
      opt.querySelector("small").textContent=optionSub(o);
      if(opt.getAttribute("aria-selected")!==String(sel))opt.setAttribute("aria-selected",String(sel));
      if(opt.classList.contains("is-selected")!==sel)opt.classList.toggle("is-selected",sel);
    });
  };
  wrap._sync();
  return wrap;
}
function syncLangPicker(){var w=document.querySelector(".saad-lang-picker");if(w&&w._sync)w._sync()}
function injectSwitcher(){
  if(location.hash.indexOf("settings")<0)return;
  if(document.getElementById("saad-lang-row"))return;
  var slot=document.getElementById("set-lang-slot");
  var list=slot||document.querySelector(".settings-list");if(!list)return;
  var row=document.createElement("div");row.className="settings-row saad-lang-row";row.id="saad-lang-row";
  row.innerHTML='<div class="settings-row-main saad-lang-head"><span class="settings-row-icon"><i data-lucide="languages"></i></span>'+
    '<div class="settings-row-text"><strong data-i18n-lang-label></strong><small data-i18n-lang-sub></small></div></div>';
  row.querySelector("[data-i18n-lang-label]").textContent=langLabelText();
  row.querySelector("[data-i18n-lang-sub]").textContent=langSubText();
  row.appendChild(buildLangPicker(true));
  /* Android 13+ per-app language settings (native only) */
  var native=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.SaadNative;
  if(native&&native.openSystemAppLanguageSettings){
    var sysBtn=document.createElement("button");sysBtn.type="button";sysBtn.className="saad-lang-btn";
    sysBtn.textContent=t("settings.language_android");
    sysBtn.addEventListener("click",function(){
      if(window.SaadI18nEngine)window.SaadI18nEngine.openSystemSettings();
      else native.openSystemAppLanguageSettings();
    });
    row.appendChild(sysBtn);
  }
  if(slot)slot.appendChild(row);else list.prepend(row);
  if(window.lucide)lucide.createIcons();
}

var scheduled=false;
function schedule(){if(scheduled||applying)return;scheduled=true;requestAnimationFrame(function(){scheduled=false;apply()})}
window.SaadI18n={lang:lang,mode:mode,set:setLang,apply:apply,dict:DICTS,t:t,
  translateString:translateString,locale:locale,formatNumber:formatNumber,formatDate:formatDate,
  formatCurrency:formatCurrency,leakScan:leakScan,completed:COMPLETED.slice()};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",apply);else apply();
new MutationObserver(function(mutations){
  if(applying)return;
  var reader=document.getElementById("reader-root");
  if(reader&&mutations.every(function(m){return reader.contains(m.target)&&m.target.closest&&m.target.closest(".reader-pages-host,.reader-viewport")}))return;
  schedule();
}).observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:ATTRS});
window.addEventListener("hashchange",schedule);
window.addEventListener("storage",function(e){if(e.key===KEY||e.key===MODE_KEY)schedule()});

})();
