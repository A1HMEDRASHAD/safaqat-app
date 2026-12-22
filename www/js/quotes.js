/* شريط الاقتباسات الأدبية — مستقل، بلا مساعد ذكاء اصطناعي */
(function(){
"use strict";
var API="https://api.safaqatkitabiya.com";
var state={quotes:[],quoteIdx:0,quoteTimer:null,quotePaused:false,books:[]};
function uiLang(){try{var l=localStorage.getItem("saad-lang");if(l==="en"||l==="tr"||l==="ar")return l;}catch(e){}return "ar";}
function L(ar,en,tr){var l=uiLang();return l==="en"?en:(l==="tr"?tr:ar);}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function norm(s){return String(s||"").toLowerCase().replace(/[\u064B-\u0652\u0670]/g,"").replace(/[إأآا]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/ؤ/g,"و").replace(/ئ/g,"ي").replace(/[^\u0600-\u06FFa-z0-9 ]/g," ").replace(/\s+/g," ").trim();}
function fetchJson(url,opts,timeoutMs){var ctrl=("AbortController" in window)?new AbortController():null;var t=ctrl?setTimeout(function(){ctrl.abort();},timeoutMs||12000):null;var o=opts||{};if(ctrl)o.signal=ctrl.signal;return fetch(url,o).then(function(r){if(t)clearTimeout(t);return r;},function(e){if(t)clearTimeout(t);throw e;});}
var style=document.createElement("style");style.textContent="    .sa-quote-inline{background:transparent!important;background-color:transparent!important;border:0!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;display:flex;flex-wrap:wrap;align-items:baseline;justify-content:center;gap:0 .5em;width:100%!important;max-width:none!important;text-align:center;font-size:clamp(.92rem,4vw,1.05rem);line-height:1.55;transition:opacity .34s ease,transform .34s ease},\n    .sa-quote-line{display:contents},\n    .sa-quote-text{flex:1 1 240px;min-width:0;width:auto;font:inherit;text-align:center;text-wrap:balance;overflow-wrap:break-word},\n    .sa-quote-inline.is-fading{opacity:0;transform:translateY(-4px)},\n    .sa-quote-mark{color:var(--sfq-brand,#C13A52);font-weight:800;line-height:1;flex:0 0 auto;font-size:.95em},\n    .sa-quote-author{display:inline-block;width:auto;margin:0;line-height:1.5;font-size:.82em;font-weight:700;color:#7E1428;white-space:nowrap;text-align:center},\n    .sa-quote-author::before{content:'— ';opacity:.7},\n    /* نفس القاعدة لأي شريط نحيف/هيرو منسوخ داخل هذه الواجهة */\n    .quote-ribbon-content,.hero-quote-content{display:block;width:100%;max-width:none},\n    .quote-ribbon-line,.hero-quote-line{display:flex;align-items:baseline;gap:8px;width:100%},\n    .quote-ribbon-text,.hero-quote-text{flex:1;min-width:0;width:100%;font:inherit;text-wrap:balance;text-align:center},\n    .hero-quote-text{text-align:inherit},\n    .quote-ribbon-author,.hero-quote-author{display:block;width:100%;text-align:center;margin-top:2px},\n    .hero-quote-author{text-align:inherit},\n    .hero-quote-host{width:100%;max-width:none;background:transparent;border:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none},";document.head.appendChild(style);
  var QUOTES_CACHE_KEY = "saad_quotes_cache_v1";
  var QUOTES_SEEN_KEY = "saad_quotes_seen_v1";
  var QUOTES_LIKED_KEY = "saad_quotes_liked_v1";
  var QUOTES_REFRESH_MS = 15 * 60 * 1000;
  var quoteQueue = [], quoteSeen = {}, quoteLiked = {}, quoteRefreshTimer = null, quoteLastId = "";
  function quoteId(q) {
    if (q && q.id) return String(q.id);
    var s = String((q && q.text) || "") + "|" + String((q && q.author) || ""), h = 0;
    for (var i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return "q" + (h >>> 0).toString(36);
  }
  function cleanQuote(q) {
    if (!q || !q.text) return null;
    var str = function (v, n) { return typeof v === "string" ? v.slice(0, n || 600) : ""; };
    var tags = Array.isArray(q.tags) ? q.tags.filter(function (t) { return typeof t === "string"; }).slice(0, 12)
      : (typeof q.tags === "string" ? q.tags.split(",").map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 12) : []);
    return { id: quoteId(q), text: str(q.text), author: str(q.author, 160),
      textEn: str(q.textEn), textTr: str(q.textTr),
      authorEn: str(q.authorEn, 160), authorTr: str(q.authorTr, 160),
      tags: tags, category: str(q.category, 120), mood: str(q.mood, 80) };
  }
  function quoteText(q) {
    var l = uiLang();
    if (l === "en" && q.textEn) return { text: q.textEn, author: q.authorEn || q.author, lang: "en", translated: true };
    if (l === "tr" && q.textTr) return { text: q.textTr, author: q.authorTr || q.author, lang: "tr", translated: true };
    return { text: q.text, author: q.author, lang: "ar", translated: l === "ar" };
  }
  function loadQuotePrefs() {
    try { quoteSeen = JSON.parse(localStorage.getItem(QUOTES_SEEN_KEY) || "{}") || {}; } catch (e) { quoteSeen = {}; }
    try { quoteLiked = JSON.parse(localStorage.getItem(QUOTES_LIKED_KEY) || "{}") || {}; } catch (e) { quoteLiked = {}; }
  }
  function saveQuotePrefs() {
    try {
      var ids = Object.keys(quoteSeen).slice(-400), seen = {};
      ids.forEach(function (id) { seen[id] = 1; });
      localStorage.setItem(QUOTES_SEEN_KEY, JSON.stringify(seen));
      localStorage.setItem(QUOTES_LIKED_KEY, JSON.stringify(quoteLiked));
    } catch (e) {}
  }
  function tasteTerms() { return {}; }
  function quoteScore(q, taste) {
    var score = 1, hay = norm([q.category, q.mood, (q.tags || []).join(" "), q.author].join(" "));
    Object.keys(taste.terms).forEach(function (t) { if (t && hay.indexOf(t) > -1) score += taste.terms[t]; });
    if (quoteLiked[q.id]) score += 6;
    if (uiLang() === "en" && q.textEn) score += 2;
    if (uiLang() === "tr" && q.textTr) score += 2;
    return score;
  }
  function rankedQuotes() {
    var taste = tasteTerms(), pool = state.quotes.slice();
    if (taste.isKids) {
      var kids = pool.filter(function (q) { return /اطفال|أطفال|kids|children|çocuk/i.test([q.category].concat(q.tags || []).join(" ")); });
      if (kids.length) pool = kids;
    }
    return pool.map(function (q) { return { q: q, score: quoteScore(q, taste) }; })
      .sort(function (a, b) { return b.score - a.score; });
  }
  function buildQuoteQueue() {
    /* ذوق على الجهاز فقط: يحترم إيقاف التخصيص وإعادة الضبط ووضع الأطفال والتنوع */
    if (window.SaadPrefsEngine && typeof window.SaadPrefsEngine.rankQuotes === "function") {
      quoteQueue = window.SaadPrefsEngine.rankQuotes(state.quotes.slice(), {
        lang: uiLang(),
        seenIds: quoteSeen,
        lastId: quoteLastId
      });
      if (!quoteQueue.length && state.quotes.length) {
        quoteSeen = {};
        quoteQueue = window.SaadPrefsEngine.rankQuotes(state.quotes.slice(), {
          lang: uiLang(),
          seenIds: {},
          lastId: quoteLastId
        });
      }
      return quoteQueue;
    }
    var ranked = rankedQuotes();
    var unseen = ranked.filter(function (x) { return !quoteSeen[x.q.id]; });
    if (!unseen.length && ranked.length) { quoteSeen = {}; unseen = ranked; }
    quoteQueue = unseen.map(function (x) {
      return { q: x.q, key: Math.pow(Math.random() || 0.0001, 1 / (1 + x.score)) };
    }).sort(function (a, b) { return b.key - a.key; }).map(function (x) { return x.q; });
    if (quoteQueue.length > 1 && quoteQueue[0].id === quoteLastId) quoteQueue.push(quoteQueue.shift());
    return quoteQueue;
  }
  function currentQuote() {
    if (!state.quotes.length) return null;
    if (!quoteQueue.length) buildQuoteQueue();
    return quoteQueue[0] || state.quotes[0];
  }
  function advanceQuote() {
    var cur = quoteQueue.shift();
    if (cur) { quoteSeen[cur.id] = 1; quoteLastId = cur.id; saveQuotePrefs(); }
    if (!quoteQueue.length) buildQuoteQueue();
    state.quoteIdx = 0;
    return currentQuote();
  }
  function setQuotes(list, fromCache) {
    var cleaned = (list || []).map(cleanQuote).filter(Boolean).slice(0, 300);
    if (!cleaned.length) return false;
    var sig = cleaned.map(function (q) { return q.id; }).join(",");
    var changed = sig !== state.quotes.map(function (q) { return q.id; }).join(",");
    state.quotes = cleaned;
    if (!fromCache) {
      try { localStorage.setItem(QUOTES_CACHE_KEY, JSON.stringify({ at: Date.now(), quotes: cleaned })); } catch (e) {}
    }
    if (changed || !quoteQueue.length) buildQuoteQueue();
    applyQuotePlacement(); paintQuote(true);
    return true;
  }
  function loadQuotes() {
    loadQuotePrefs();
    /* الكاش أولاً: تظهر المقولات أوفلاين فوراً ثم تُحدّث من السحابة */
    try {
      var cached = JSON.parse(localStorage.getItem(QUOTES_CACHE_KEY) || "null");
      if (cached && Array.isArray(cached.quotes) && cached.quotes.length) setQuotes(cached.quotes, true);
    } catch (e) {}
    refreshQuotes();
    if (quoteRefreshTimer) clearInterval(quoteRefreshTimer);
    quoteRefreshTimer = setInterval(function () { if (!document.hidden) refreshQuotes(); }, QUOTES_REFRESH_MS);
    if (!loadQuotes._bound) {
      loadQuotes._bound = true;
      window.addEventListener("online", refreshQuotes);
      document.addEventListener("visibilitychange", function () { if (!document.hidden) refreshQuotes(); });
    }
  }
  function refreshQuotes() {
    return fetchJson(API + "/catalog/quotes.json?lang=" + encodeURIComponent(uiLang()), { cache: "no-store" }).then(function (r) {
      var qs = ((r.json && r.json.quotes) || []).filter(function (q) { return q && q.text; });
      if (qs.length) setQuotes(qs, false); /* دفعة جديدة تحل محل الكاش وتدخل الدورة */
    }).catch(function () { /* أوفلاين: يبقى الكاش المعروض */ });
  }

  /* ---------- المقولة مكان الوصف + عنوان الدار ---------- */
  function descEl() {
    return document.querySelector("[data-quote-host]"); /* الاقتباس في الرئيسية والبودكاست فقط */
  }
  function applyTitleStyle() {
    var t = document.getElementById("brand-site-subtitle");
    if (t) t.classList.add("sa-site-title");
    var lt = document.querySelector(".logo-mark-text");
    if (lt) { if (lt.textContent.trim() !== "دار صفقات كتابية للنشر والتوزيع") lt.textContent = "دار صفقات كتابية للنشر والتوزيع"; lt.classList.add("sa-site-title"); }
  }
  function quoteNode() { return document.getElementById("sa-quote-inline"); }
  function applyQuotePlacement() {
    applyTitleStyle();
    var desc = descEl(), q = quoteNode();
    
    if (!true || !state.quotes.length) {
      if (q) q.remove();
      if (desc) desc.classList.remove("sa-desc-hidden");
      return;
    }
    if (desc) {
      desc.classList.add("sa-desc-hidden"); /* يُخفى لا يُحذف */
      if (!q) {
        q = document.createElement("p");
        q.id = "sa-quote-inline";
        q.setAttribute("aria-live", "polite");
        desc.parentNode.insertBefore(q, desc.nextSibling);
      }
      var wantCls=(desc.className||"").replace("sa-desc-hidden","").trim()+" sa-quote-inline"; if(q.className!==wantCls) q.className=wantCls;
      if (q.previousElementSibling !== desc) desc.parentNode.insertBefore(q, desc.nextSibling);
    } else if (q) {
      q.remove(); /* لا اقتباس خارج الرئيسية والبودكاست */
      return;
    } else {
      return;
    }
    if (q && !q.dataset.bound) {
      q.dataset.bound = "1";
      q.addEventListener("mouseenter", function () { state.quotePaused = true; });
      q.addEventListener("mouseleave", function () { state.quotePaused = false; });
      var rzT = null;
      window.addEventListener("resize", function () { clearTimeout(rzT); rzT = setTimeout(function () { paintQuote(true); }, 160); });
    }
    paintQuote(true);
  }
  function paintQuote(instant) {
    var q = quoteNode();
    if (!q || !state.quotes.length || !true) return;
    var item = currentQuote(); if (!item) return;
    var loc = quoteText(item);
    var sig = item.id + "|" + uiLang() + "|" + loc.text + "|" + (loc.author || "");
    if (q.dataset.quoteSig === sig) return;
    q.setAttribute("data-i18n-skip", "");
    var fallback = !loc.translated
      ? '<span class="sa-quote-lang-note" style="opacity:.55;font-size:.72em"> (' + L("", "Arabic", "Arapça") + ")</span>" : "";
    var html = '<span class="sa-quote-line"><span class="sa-quote-mark" aria-hidden="true">❝</span>' +
      '<span class="sa-quote-text" lang="' + loc.lang + '" dir="' + (loc.lang === "ar" ? "rtl" : "ltr") + '">' + esc(loc.text) + "</span>" +
      '<span class="sa-quote-mark" aria-hidden="true">❞</span>' + fallback + "</span>" +
      (loc.author ? '<span class="sa-quote-author" lang="' + loc.lang + '">' + esc(loc.author) + "</span>" : "");
    q.dataset.quoteSig = sig;
    if (instant) { q.innerHTML = html; return; }
    q.classList.add("is-fading");
    setTimeout(function () { if (q.dataset.quoteSig === sig) { q.innerHTML = html; } q.classList.remove("is-fading"); }, 340);
  }
  function startQuoteRotation() {
    if (state.quoteTimer) clearTimeout(state.quoteTimer);
    var tick = function () {
      /* فترة عشوائية بين 90 و240 ثانية كل مرة */
      var wait = 90000 + Math.floor(Math.random() * 150000);
      state.quoteTimer = setTimeout(function () {
        if (true && !state.quotePaused && !document.hidden && state.quotes.length > 1) {
          advanceQuote(); paintQuote(false);
        }
        tick();
      }, wait);
    };
    tick();
  }

function init(){applyQuotePlacement();loadQuotes();startQuoteRotation();
 window.addEventListener("saad:langchange",function(){var q=quoteNode();if(q)q.dataset.quoteSig="";buildQuoteQueue();paintQuote(true);});
 window.addEventListener("saad:prefs-changed",function(){loadQuotePrefs();var q=quoteNode();if(q)q.dataset.quoteSig="";buildQuoteQueue();paintQuote(true);});
 var moT=null;new MutationObserver(function(){clearTimeout(moT);moT=setTimeout(applyQuotePlacement,120);}).observe(document.body,{childList:true,subtree:true});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
