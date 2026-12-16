(function () {
  "use strict";
  var cfg = window.SAAD_LANDING_CONFIG || {};
  var links = cfg.links || {};
  var dl = cfg.download || {};

  document.querySelectorAll("[data-link]").forEach(function (a) {
    var key = a.getAttribute("data-link");
    if (key === "email" && links.email) a.href = "mailto:" + links.email;
    else if (links[key]) a.href = links[key];
  });

  var btn = document.querySelector("[data-download]");
  var label = document.querySelector("[data-download-label]");
  var note = document.querySelector("[data-download-note]");
  if (btn && dl.url && (dl.mode === "apk" || dl.mode === "play")) {
    btn.href = dl.url;
    btn.removeAttribute("aria-disabled");
    btn.classList.remove("is-pending");
    if (dl.mode === "play") {
      btn.target = "_blank";
      btn.rel = "noopener";
      if (label) label.textContent = "حمّل من Google Play";
      if (note) note.textContent = "متاح الآن على Google Play. الاشتراكات تُشترى من المتجر بحساب موثّق، وتُفتح داخل التطبيق بنفس الحساب.";
    } else {
      btn.setAttribute("download", "");
      if (label) label.textContent = "تحميل التطبيق" + (dl.versionLabel ? " " + dl.versionLabel : "");
      if (note) note.textContent = "تحميل مباشر من دار صفقات كتابية. الاشتراكات تُشترى من المتجر بحساب موثّق، وتُفتح داخل التطبيق بنفس الحساب.";
    }
  } else if (btn) {
    btn.classList.add("is-pending");
    btn.addEventListener("click", function (e) { e.preventDefault(); });
  }

  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();

// كتب حقيقية من كتالوج الجسر العام (حقول بيضاء: غلاف/عنوان/مؤلف فقط، بلا ملفات)
(function(){
  var grid=document.getElementById("books-grid"); if(!grid) return;
  var count=document.getElementById("books-count"), status=document.getElementById("books-status"), search=document.getElementById("book-search");
  var all=[];
  function esc(s){return String(s||"").replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
  function safe(u){return /^https:\/\//i.test(u||"")?u:"";}
  function deep(id){var path="book/"+encodeURIComponent(id);
    return /Android/i.test(navigator.userAgent)?"intent://"+path+"#Intent;scheme=saad;package=com.safaqatkitabiya.saad;S.browser_fallback_url="+encodeURIComponent(location.href)+";end":"saad://"+path;}
  function render(list){
    count.textContent=list.length+" كتاباً";
    var iBook='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>';
    var iStore='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
    var iPen='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.632a2 2 0 0 1-.852.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.852z"/></svg>';
    grid.innerHTML=list.slice(0,60).map(function(b){
      var cover=safe(b.cover);
      return '<article class="book-card">'+
      (cover?'<a class="book-cover" href="'+esc(safe(b.url))+'"><img loading="lazy" src="'+esc(cover)+'" alt="غلاف كتاب '+esc(b.title)+'"></a>':'<div class="book-cover book-cover-empty">'+iBook+'<span>'+esc(b.title)+'</span></div>')+
      '<div class="shelf-board" aria-hidden="true"></div>'+
      '<h3><a href="'+esc(safe(b.url))+'">'+esc(b.title)+'</a></h3>'+
      (b.authorName?'<p class="book-author">'+iPen+'<span>'+esc(b.authorName)+'</span></p>':'')+
      '<div class="book-actions"><a class="btn btn-primary btn-small" href="'+esc(deep(b.id))+'">'+iBook+'اقرأ في صاد</a>'+
      '<a class="btn btn-glass btn-small" href="'+esc(safe(b.url))+'" aria-label="صفحة الكتاب بالمتجر">'+iStore+'</a></div></article>';
    }).join("");
    status.textContent=list.length>60?"يُعرض أول ٦٠ كتاباً — ابحث للوصول لبقية المكتبة، أو تصفح المتجر كاملاً.":"";
  }
  fetch("https://api.safaqatkitabiya.com/catalog/books.json").then(function(r){if(!r.ok)throw new Error(r.status);return r.json();})
   .then(function(d){all=(d.books||[]).filter(function(b){return b.title;});render(all);
     var ld={"@context":"https://schema.org","@type":"ItemList","name":"كتب دار صفقات كتابية في تطبيق صاد","numberOfItems":all.length,
       "itemListElement":all.slice(0,30).map(function(b,i){return{"@type":"ListItem","position":i+1,"item":{"@type":"Book","name":b.title,"author":b.authorName||undefined,"image":safe(b.cover)||undefined,"url":safe(b.url)}};})};
     var s=document.createElement("script");s.type="application/ld+json";s.textContent=JSON.stringify(ld);document.head.appendChild(s);})
   .catch(function(){count.textContent="تعذر تحميل الكتب الآن";status.innerHTML='تصفح الكتب في <a href="https://safaqatkitabiya.com/">متجر صفقات كتابية</a>.';});
  if(search)search.addEventListener("input",function(){var q=search.value.trim();
    render(!q?all:all.filter(function(b){return (b.title+" "+(b.authorName||"")+" "+(b.category||"")).indexOf(q)>-1;}));});
})();
