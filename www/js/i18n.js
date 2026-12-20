/* SAAD interface languages — Arabic (default), English, Turkish.
   Switcher lives in Settings only. Dictionary maps Arabic UI strings. */
(function(){
"use strict";
var KEY="saad-lang";
var DICT={
en:{"اكتشف":"Discover","مكتبتي":"My Library","البودكاست":"Podcasts","الحساب والإعدادات":"Account & Settings","الإعدادات":"Settings","حسابي":"My Account","كل الكتب":"All Books","الروايات":"Novels","القصص القصيرة":"Short Stories","أدب الأطفال":"Children's Literature","مجاني":"Free","الكل":"All","متاح لك":"Available to you","الأعلى تقييماً":"Top Rated","مختارات على ذوقك":"Picked for your taste","عرض الكل":"View all","أكمل من حيث توقفت":"Continue where you left off","اقرأ الآن":"Read now","بحث":"Search","ابحث عن كتاب أو مؤلف":"Search for a book or author","المؤلفون":"Authors","الباقات":"Packages","اشتراكي":"My Subscription","المفضلة":"Favorites","رجوع":"Back","جديدة":"New","إعداداته":"Assistant settings","رشّح لي كتاباً":"Recommend a book","جاهز لمساعدتك":"Ready to help you","لغة الواجهة":"Interface language","العربية":"Arabic","الإنجليزية":"English","التركية":"Turkish","حفظ":"Save","إلغاء":"Cancel","تأكيد":"Confirm","حذف":"Delete","تسجيل الدخول":"Sign in","تسجيل الخروج":"Sign out","إنشاء حساب":"Create account","البريد الإلكتروني":"Email","كلمة المرور":"Password","الملفات":"Profiles","التنزيلات":"Downloads","الإشعارات":"Notifications","حول التطبيق":"About the app","سياسة الخصوصية":"Privacy policy","الشروط والأحكام":"Terms & conditions","الدعم":"Support","التحديثات":"Updates","التصنيفات":"Categories","الأكثر قراءة":"Most read","جديد الدار":"New from the house","كتب مجانية":"Free books","اشترك الآن":"Subscribe now","تفاصيل الكتاب":"Book details","نبذة":"About","المؤلف":"Author","الصفحات":"Pages","اللغة":"Language","التصنيف":"Category","إضافة للمفضلة":"Add to favorites","مشاركة":"Share","تحميل":"Download","تشغيل":"Play","إيقاف":"Pause","التالي":"Next","السابق":"Previous","إغلاق":"Close","تم":"Done","جارٍ التحميل":"Loading","لا توجد نتائج":"No results","حاول مرة أخرى":"Try again","مساء الخير":"Good evening","صباح الخير":"Good morning"},
tr:{"اكتشف":"Keşfet","مكتبتي":"Kitaplığım","البودكاست":"Podcast'ler","الحساب والإعدادات":"Hesap ve Ayarlar","الإعدادات":"Ayarlar","حسابي":"Hesabım","كل الكتب":"Tüm Kitaplar","الروايات":"Romanlar","القصص القصيرة":"Kısa Hikâyeler","أدب الأطفال":"Çocuk Edebiyatı","مجاني":"Ücretsiz","الكل":"Tümü","متاح لك":"Size açık","الأعلى تقييماً":"En yüksek puanlı","مختارات على ذوقك":"Zevkinize göre seçildi","عرض الكل":"Tümünü gör","أكمل من حيث توقفت":"Kaldığınız yerden devam edin","اقرأ الآن":"Şimdi oku","بحث":"Ara","ابحث عن كتاب أو مؤلف":"Kitap veya yazar ara","المؤلفون":"Yazarlar","الباقات":"Paketler","اشتراكي":"Aboneliğim","المفضلة":"Favoriler","رجوع":"Geri","جديدة":"Yeni","إعداداته":"Asistan ayarları","رشّح لي كتاباً":"Bana kitap öner","جاهز لمساعدتك":"Size yardım etmeye hazır","لغة الواجهة":"Arayüz dili","العربية":"Arapça","الإنجليزية":"İngilizce","التركية":"Türkçe","حفظ":"Kaydet","إلغاء":"İptal","تأكيد":"Onayla","حذف":"Sil","تسجيل الدخول":"Giriş yap","تسجيل الخروج":"Çıkış yap","إنشاء حساب":"Hesap oluştur","البريد الإلكتروني":"E-posta","كلمة المرور":"Şifre","الملفات":"Profiller","التنزيلات":"İndirilenler","الإشعارات":"Bildirimler","حول التطبيق":"Uygulama hakkında","سياسة الخصوصية":"Gizlilik politikası","الشروط والأحكام":"Şartlar ve koşullar","الدعم":"Destek","التحديثات":"Güncellemeler","التصنيفات":"Kategoriler","الأكثر قراءة":"En çok okunanlar","جديد الدار":"Yayınevinden yeni","كتب مجانية":"Ücretsiz kitaplar","اشترك الآن":"Şimdi abone ol","تفاصيل الكتاب":"Kitap ayrıntıları","نبذة":"Hakkında","المؤلف":"Yazar","الصفحات":"Sayfa","اللغة":"Dil","التصنيف":"Kategori","إضافة للمفضلة":"Favorilere ekle","مشاركة":"Paylaş","تحميل":"İndir","تشغيل":"Oynat","إيقاف":"Duraklat","التالي":"Sonraki","السابق":"Önceki","إغلاق":"Kapat","تم":"Tamam","جارٍ التحميل":"Yükleniyor","لا توجد نتائج":"Sonuç yok","حاول مرة أخرى":"Tekrar dene","مساء الخير":"İyi akşamlar","صباح الخير":"Günaydın"}};
function lang(){try{var l=localStorage.getItem(KEY);return["ar","en","tr"].indexOf(l)>=0?l:"ar"}catch(e){return"ar"}}
var originals=new WeakMap();
function translate(root){
  var l=lang(),map=DICT[l]||{};
  var walker=document.createTreeWalker(root||document.body,NodeFilter.SHOW_TEXT);
  var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
  nodes.forEach(function(n){
    if(!originals.has(n))originals.set(n,n.nodeValue);
    var src=originals.get(n),trim=src.trim();
    if(l==="ar"){if(n.nodeValue!==src)n.nodeValue=src;return}
    if(map[trim]){var v=src.replace(trim,map[trim]);if(n.nodeValue!==v)n.nodeValue=v}
  });
  document.querySelectorAll("[placeholder]").forEach(function(el){
    if(!el.dataset.i18nPh)el.dataset.i18nPh=el.getAttribute("placeholder");
    var src=el.dataset.i18nPh;el.setAttribute("placeholder",l==="ar"?src:(map[src.trim()]||src));
  });
}
function apply(){
  var l=lang();
  document.documentElement.lang=l;
  document.documentElement.dir=l==="ar"?"rtl":"ltr";
  translate(document.body);injectSwitcher();
}
function injectSwitcher(){
  if(location.hash.indexOf("settings")<0)return;
  if(document.getElementById("saad-lang-row"))return;
  var list=document.querySelector(".settings-list");if(!list)return;
  var row=document.createElement("div");row.className="settings-row";row.id="saad-lang-row";
  row.innerHTML='<div class="settings-row-main"><span class="settings-row-icon"><i data-lucide="languages"></i></span>'+
    '<div class="settings-row-text"><strong data-i18n-lang-label></strong></div></div>'+
    '<select id="saad-lang-select" aria-label="Interface language">'+
    '<option value="ar">العربية</option><option value="en">English</option><option value="tr">Türkçe</option></select>';
  list.prepend(row);
  var sel=row.querySelector("select");sel.value=lang();
  row.querySelector("[data-i18n-lang-label]").textContent=(DICT[lang()]||{})["لغة الواجهة"]||"لغة الواجهة";
  sel.addEventListener("change",function(){
    try{localStorage.setItem(KEY,sel.value)}catch(e){}
    apply();
  });
  if(window.lucide)lucide.createIcons();
}
var scheduled=false;
function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(function(){scheduled=false;apply()})}
window.SaadI18n={lang:lang,set:function(l){try{localStorage.setItem(KEY,l)}catch(e){}apply()},apply:apply,dict:DICT};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",apply);else apply();
var _readerEl=document.getElementById("reader-root");
new MutationObserver(function(mutations){
  if(!_readerEl)_readerEl=document.getElementById("reader-root");
  if(_readerEl&&mutations&&mutations.every(function(m){return _readerEl.contains(m.target);}))return;
  if(lang()==="ar"&&location.hash.indexOf("settings")<0)return;
  schedule();
}).observe(document.documentElement,{childList:true,subtree:true});
window.addEventListener("hashchange",schedule);
})();
