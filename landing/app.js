/* ============================================================================
 * landing/app.js
 * الصفحة التعريفية الحيّة لـ app.safaqatkitabiya.com
 * - محرك فيزيائي منعدم الجاذبية بقصور ذاتي (Inertia) وبارالاكس (فأرة/لمس/إمالة)
 * - ربط مباشر وقراءة فقط من كتالوج الكتالوج العام الحقيقي لمتجر دار صفقات كتابية
 * - مستقل تماماً داخل مجلد landing دون المساس بملفات المتجر أو لوحة التحكم
 * ========================================================================== */


/* ============================================================================
 * 1. إعدادات الصفحة التعريفية والروابط المرجعية (مكان واحد واضح للتعديل)
 *    ملاحظة: روابط APK والربط العميق تُقرأ تلقائياً من settings/public في الكتالوج العام،
 *    وتعمل القيم الاحتياطية أدناه في حال عدم ضبطها في لوحة التحكم أو تعذّر الاتصال.
 * ========================================================================== */
const LANDING_CONFIG = {
  storeWebUrl: "https://safaqatkitabiya.com",
  appLandingUrl: "https://app.safaqatkitabiya.com",
  androidPackageName: "com.safaqatkitabiya.saad",

  // روابط احتياطية ثابتة (تتغلّب عليها روابط لوحة التحكم settings/public.appLinks تلقائياً إن وُجدت)
  fallbackDirectApkUrl: (window.SAAD_LANDING_CONFIG&&window.SAAD_LANDING_CONFIG.download&&window.SAAD_LANDING_CONFIG.download.url)||"",
  fallbackGooglePlayUrl: "",
  fallbackGalaxyStoreUrl: "",
  fallbackAppGalleryUrl: "",
  fallbackDeepLinkScheme: "saad://",

  // عدد الكتب المعروضة في رفوف الصفحة التعريفية
  catalogLimit: 24,

};

/* ============================================================================
 * 2. الحالة العامة (بيانات حقيقية فقط من الكتالوج العام)
 * ========================================================================== */
const State = {
  labels: {
    appName: "SAAD",
    siteName: "دار صفقات كتابية للنشر والتوزيع",
    appPromoSubtitle: ""
  },
  branding: {
    primaryColor: "#C4324B",
    primaryDark: "#A3243A",
    logoUrl: "",
    appIconUrl: "",
    faviconUrl: "",
    appPromo: null
  },
  settings: {
    currency: "ج.م",
    siteSubscriptionSalesEnabled: true,
    appLinks: {
      directApkUrl: LANDING_CONFIG.fallbackDirectApkUrl,
      directApkEnabled: true,
      googlePlayUrl: LANDING_CONFIG.fallbackGooglePlayUrl,
      googlePlayEnabled: Boolean(LANDING_CONFIG.fallbackGooglePlayUrl),
      galaxyStoreUrl: LANDING_CONFIG.fallbackGalaxyStoreUrl,
      galaxyStoreEnabled: Boolean(LANDING_CONFIG.fallbackGalaxyStoreUrl),
      appGalleryUrl: LANDING_CONFIG.fallbackAppGalleryUrl,
      appGalleryEnabled: Boolean(LANDING_CONFIG.fallbackAppGalleryUrl),
      deepLinkScheme: LANDING_CONFIG.fallbackDeepLinkScheme,
      webBaseUrl: LANDING_CONFIG.storeWebUrl
    }
  },
  categories: [],
  books: [],
  authorsCount: 0,
  verifiedAuthorIds: new Set(),
  packages: [],
  activeCategory: "all",
  searchQuery: "",
  availabilityFilter: "all",
  verifiedOnly: false,
  sortMode: "featured",
  visibleLimit: 24,
  viewMode: "shelves", // shelves | grid
  catalogError: false
};


// شارة التوثيق الصارمة: علما الجسر معاً (موثّق من الكنترول + بريد مضاف).
// أي علم ناقص = لا شارة أبداً، وكاش قديم بعلم واحد يسقط إلى غير موثّق.
function isStrictBookAuthorVerified(book) {
  return Boolean(book) && book.authorVerified === true && book.authorHasLinkedEmail === true;
}
function verifiedBadgeHtml(label = "") {
  return `<span class="verified-crimson" title="مؤلف موثّق لدى الدار"><i data-lucide="badge-check"></i>${label ? `<span class="verified-crimson-label">${label}</span>` : ""}</span>`;
}

/* ============================================================================
 * 3. أدوات مساعدة آمنة (بدون أي إيموجي)
 * ========================================================================== */
function escapeHtml(str) {
  return String(str ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
function safeHttps(u){return /^https:\/\//i.test(String(u||""))?String(u):"";}
/* بحث عميق: تطبيع عربي (همزات/تاء مربوطة/تشكيل/أرقام) وتطابق متعدد الكلمات بترتيب صلة */
function normalizeAr(t){return String(t||"").toLowerCase().replace(/[\u064B-\u0652\u0640]/g,"").replace(/[إأآا]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/ؤ/g,"و").replace(/ئ/g,"ي").replace(/[^\p{L}\p{N}]+/gu," ").trim();}
function bookSearchScore(book,tokens){
  const fields=[[book.title,10],[book.authorName,7],[book.category,4],[book.branch,4],[(book.tags||[]).join(" "),3],[book.description,1]];
  let score=0;
  for(const tok of tokens){let best=0;
    for(const [val,w] of fields){const n=normalizeAr(val);if(!n)continue;
      if(n===tok)best=Math.max(best,w*3);else if(n.startsWith(tok)||n.includes(" "+tok))best=Math.max(best,w*2);else if(n.includes(tok))best=Math.max(best,w);}
    if(!best)return 0;score+=best;}
  return score;
}

/* اقتراحات فورية على نمط يوتيوب بعد حرفين: إكمالات وهاشتاقات ومؤلفون وكتب بأغلفة */
function buildLandingSuggestions(rawQuery){
  const q=normalizeAr(rawQuery); if(q.length<2)return{terms:[],authors:[],books:[]};
  const stripAl=w=>w.length>3&&w.startsWith("ال")?w.slice(2):w;
  const found=new Map();
  const add=(text,kind,base)=>{const clean=String(text||"").trim().replace(/\s+/g," ").replace(/^#\s*/,"");const norm=normalizeAr(clean);
    if(!clean||norm.length<2||norm===q)return;const key=kind+":"+norm;const prev=found.get(key);
    if(!prev||base>prev.score)found.set(key,{text:clean,kind,score:base+(prev?4:0)});else prev.score+=4;};
  const consider=(phrase,kind)=>{const clean=String(phrase||"").trim();if(!clean)return;const norm=normalizeAr(clean);if(!norm)return;
    if(norm.startsWith(q)){add(clean,kind,100);return;}
    if(norm.includes(" "+q)){add(clean,kind,74);return;}
    const words=clean.split(" "),nw=norm.split(" "),last=q.split(" ").pop();
    for(let i=0;i<nw.length;i++){const w=nw[i];
      if(w.startsWith(last)||stripAl(w).startsWith(last)||w.startsWith(stripAl(last))){add(words.slice(i).join(" "),kind,i===0?92:66);return;}}};
  const authorMap=new Map();
  for(const b of State.books){
    for(const t of b.tags||[])consider(t,"tag");
    for(const ph of [b.title,b.authorName,b.category,b.branch])consider(ph,"term");
    if(b.authorName&&normalizeAr(b.authorName).includes(q)&&!authorMap.has(b.authorName))
      authorMap.set(b.authorName,{name:b.authorName,cover:b.coverUrl||"",count:State.books.filter(x=>x.authorName===b.authorName).length});
  }
  const all=[...found.values()].sort((a,b)=>b.score-a.score||a.text.length-b.text.length);
  const tags=all.filter(x=>x.kind==="tag").slice(0,3),terms=all.filter(x=>x.kind!=="tag");
  const out=[];for(const x of terms){if(out.length<Math.max(1,7-tags.length))out.push(x);}
  for(const x of tags)out.push(x);
  for(const x of terms){if(out.length>=7)break;if(!out.includes(x))out.push(x);}
  const tokens=q.split(" ").filter(Boolean);
  const books=State.books.map(b=>({b,score:bookSearchScore(b,tokens)})).filter(x=>x.score>0)
    .sort((a,b)=>b.score-a.score).slice(0,10).map(x=>x.b);
  return{terms:out.slice(0,7),authors:[...authorMap.values()].slice(0,8),books};
}
function renderLandingSuggestions(){
  const box=document.getElementById("catalog-search-suggest");
  const input=document.getElementById("catalog-search-input");
  if(!box||!input)return;
  const raw=input.value.trim();
  if(normalizeAr(raw).length<2){box.classList.add("hidden");box.innerHTML="";return;}
  const {terms,authors,books}=buildLandingSuggestions(raw);
  if(!terms.length&&!authors.length&&!books.length){box.classList.add("hidden");box.innerHTML="";return;}
  const boldRest=(text)=>{const t=String(text||"");const i=t.toLowerCase().indexOf(raw.toLowerCase());
    if(i<0)return `<b>${escapeHtml(t)}</b>`;
    return `${escapeHtml(t.slice(0,i+raw.length))}<b>${escapeHtml(t.slice(i+raw.length))}</b>`;};
  box.innerHTML=`
    ${terms.length?`<div class="ss-terms">${terms.map(sg=>`
      <button type="button" class="ss-term ss-focusable" data-ss-term="${escapeHtml(sg.text)}">
        <i data-lucide="${sg.kind==="tag"?"hash":"search"}"></i>
        <span class="ss-term-text">${boldRest(sg.text)}</span>
        <span class="ss-term-kind">${sg.kind==="tag"?"هاشتاق":"اقتراح"}</span>
      </button>`).join("")}</div>`:""}
    ${authors.length?`<div class="ss-group-label">المؤلفون</div><div class="ss-authors">${authors.map(a=>`
      <button type="button" class="ss-author-card ss-focusable" data-ss-author="${escapeHtml(a.name)}">
        ${a.cover?`<img src="${escapeHtml(safeHttps(a.cover))}" alt="" loading="lazy" />`:`<span class="ss-author-fallback">${escapeHtml(a.name.charAt(0))}</span>`}
        <strong>${escapeHtml(a.name)}</strong><small>${a.count} إصدار</small>
      </button>`).join("")}</div>`:""}
    ${books.length?`<div class="ss-group-label">الكتب</div><div class="ss-books">${books.map(b=>`
      <button type="button" class="ss-book-card ss-focusable" data-ss-book="${escapeHtml(b.id)}">
        ${b.coverUrl?`<img src="${escapeHtml(safeHttps(b.coverUrl))}" alt="" loading="lazy" />`:`<span class="ss-book-fallback">${escapeHtml((b.title||"ص").charAt(0))}</span>`}
        <strong>${escapeHtml(b.title||"")}</strong><small>${escapeHtml(b.authorName||"")}</small>
      </button>`).join("")}</div>`:""}`;
  box.classList.remove("hidden");
  refreshIcons(box);
  box.querySelectorAll("[data-ss-term],[data-ss-author]").forEach(btn=>btn.addEventListener("click",()=>{
    input.value=btn.getAttribute("data-ss-term")||btn.getAttribute("data-ss-author")||"";
    State.searchQuery=input.value;State.visibleLimit=24;renderLiveCatalog();renderLandingSuggestions();input.focus();
  }));
  box.querySelectorAll("[data-ss-book]").forEach(btn=>btn.addEventListener("click",()=>{
    const book=State.books.find(b=>String(b.id)===btn.getAttribute("data-ss-book"));
    box.classList.add("hidden");
    if(book)openBookQuickModal(book);
  }));
}

function refreshIcons(root = document) {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons({ root });
  }
}

function formatCurrency(amount, currency = State.settings.currency || "ج.م") {
  return `${Number(amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
}

function hexToRgba(hex, alpha) {
  const clean = String(hex || "#C4324B").replace("#", "");
  if (clean.length !== 6) return `rgba(196, 50, 75, ${alpha})`; const r = parseInt(clean.slice(0, 2), 16); const g = parseInt(clean.slice(2, 4), 16); const b = parseInt(clean.slice(4, 6), 16); return `rgba(${r}, ${g},${b}, ${alpha})`; }  function getStoreBaseUrl() { return String(State.settings.appLinks?.webBaseUrl || LANDING_CONFIG.storeWebUrl).replace(/\/+$/, ""); }  function getResolvedAppLinks() { const live = State.settings.appLinks || {}; return { directApkUrl: LANDING_CONFIG.fallbackDirectApkUrl || live.directApkUrl || "", googlePlayUrl: (live.googlePlayEnabled && live.googlePlayUrl) || LANDING_CONFIG.fallbackGooglePlayUrl || "", galaxyStoreUrl: (live.galaxyStoreEnabled && live.galaxyStoreUrl) || LANDING_CONFIG.fallbackGalaxyStoreUrl || "", appGalleryUrl: (live.appGalleryEnabled && live.appGalleryUrl) || LANDING_CONFIG.fallbackAppGalleryUrl || "", deepLinkScheme: "saad://" }; }  function preferredDownloadUrl(){const l=getResolvedAppLinks();return l.googlePlayUrl||l.galaxyStoreUrl||l.appGalleryUrl||l.directApkUrl||getStoreBaseUrl();} function showToast(message, type = "info", duration = 3400) { const region = document.getElementById("landing-toast-region"); if (!region) return; while (region.children.length >= 3) region.firstElementChild?.remove();  const iconMap = { success: "check-circle-2", warning: "alert-circle", danger: "alert-circle", info: "info" };  const el = document.createElement("div"); el.className = `toast-pill ${type}`;
  el.innerHTML = `<i data-lucide="${iconMap[type] || "info"}"></i><span>${escapeHtml(message)}</span>`;
  region.appendChild(el);
  refreshIcons(el);

  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, duration);
}

/* ============================================================================
 * 4. النوافذ الزجاجية وإجراءات «تحميل APK» و«فتح تطبيق SAAD»
 * ========================================================================== */
function openModal({ title, icon = "sparkles", bodyHtml = "" }) {
  const backdrop = document.getElementById("landing-modal-backdrop");
  const titleEl = document.getElementById("landing-modal-title");
  const iconWrap = document.getElementById("landing-modal-icon-wrap");
  const bodyEl = document.getElementById("landing-modal-body");
  if (!backdrop || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  if (iconWrap) iconWrap.innerHTML = `<i data-lucide="${escapeHtml(icon)}"></i>`; bodyEl.innerHTML = bodyHtml;  backdrop.classList.remove("hidden"); document.body.classList.add("modal-open"); refreshIcons(backdrop); }  function closeModal() { const backdrop = document.getElementById("landing-modal-backdrop"); if (!backdrop) return; backdrop.classList.add("hidden"); document.body.classList.remove("modal-open"); const bodyEl = document.getElementById("landing-modal-body"); if (bodyEl) bodyEl.innerHTML = ""; }  function openDownloadOptionsModal(reasonText = "") { const links = getResolvedAppLinks(); const appName = State.labels.appName || "صاد"; const hasAny = Boolean(links.directApkUrl || links.googlePlayUrl || links.galaxyStoreUrl || links.appGalleryUrl);  openModal({ title: `تحميل تطبيق «${appName}»`,
    icon: "download",
    bodyHtml: `
      ${reasonText ? `<p style="color:var(--text-secondary);font-size:0.92rem;">${escapeHtml(reasonText)}</p>` : ""}
      ${hasAny ? `
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${links.directApkUrl ? `
            <a href="${escapeHtml(links.directApkUrl)}" target="_blank" rel="noopener" class="btn btn-crimson btn-lg">
              <i data-lucide="download"></i>
              <span>تحميل ملف APK المباشر</span>
            </a>
          ` : ""}
          ${links.googlePlayUrl ? `
            <a href="${escapeHtml(links.googlePlayUrl)}" target="_blank" rel="noopener" class="btn btn-glass-strong btn-lg">
              <i data-lucide="smartphone"></i>
              <span>التثبيت من Google Play</span>
            </a>
          ` : ""}
          ${links.galaxyStoreUrl ? `<a href="${escapeHtml(links.galaxyStoreUrl)}" target="_blank" rel="noopener" class="btn btn-glass-strong btn-lg"><i data-lucide="smartphone"></i><span>التثبيت من Galaxy Store</span></a>` : ""}
          ${links.appGalleryUrl ? `
            <a href="${escapeHtml(links.appGalleryUrl)}" target="_blank" rel="noopener" class="btn btn-glass btn-lg">
              <i data-lucide="store"></i>
              <span>التثبيت من المتجر البديل</span>
            </a>
          ` : ""}
        </div>
      ` : `
        <div style="padding:16px;border-radius:18px;background:var(--bg-canvas);border:1px solid var(--glass-stroke);display:flex;flex-direction:column;gap:10px;">
          <p style="font-size:0.92rem;color:var(--text-secondary);">
            رابط ملف الـ APK غير مضبوط بعد في إعدادات المتجر (<code>settings/public.appLinks.directApkUrl</code>) أو في إعدادات الصفحة التعريفية.
          </p>
          <a href="${escapeHtml(getStoreBaseUrl())}" target="_blank" rel="noopener" class="btn btn-crimson">
            <i data-lucide="store"></i>
            <span>الانتقال إلى متجر دار صفقات كتابية</span>
          </a>
        </div>
      `}
    `
  });
}

function handleDownloadApk() {
  const links = getResolvedAppLinks();
  const preferred = links.googlePlayUrl || links.galaxyStoreUrl || links.appGalleryUrl;
  if (preferred) { window.open(preferred, "_blank", "noopener"); return; }
  if (links.directApkUrl) {
    showToast("جاري بدء تحميل النسخة الرسمية APK...", "success", 2600);
    window.open(links.directApkUrl, "_blank", "noopener");
    return;
  }
  openDownloadOptionsModal("اختر وسيلة التثبيت المتاحة لتطبيق SAAD على جهازك:");
}

function handleOpenApp(deepPath = "home") {
  const links = getResolvedAppLinks();
  const cleanPath = String(deepPath || "home").replace(/^\/+/, "");
  const cleanScheme = String(links.deepLinkScheme || "saad://").replace(/\/+$/, "");
  const schemeName = cleanScheme.replace(/:.*/, "") || "saad";
  const customSchemeUrl = `${cleanScheme}//${cleanPath}`; const isAndroid = /android/i.test(navigator.userAgent);  const startedAt = Date.now(); let appOpened = false;  const markOpened = () => { appOpened = true; }; window.addEventListener("blur", markOpened, { once: true }); document.addEventListener("visibilitychange", () => { if (document.hidden) appOpened = true; }, { once: true });  window.location.href = isAndroid ? `intent://${cleanPath}#Intent;scheme=${schemeName};package=${LANDING_CONFIG.androidPackageName};S.browser_fallback_url=${encodeURIComponent(preferredDownloadUrl())};end` : customSchemeUrl;  setTimeout(() => { window.removeEventListener("blur", markOpened); if (!appOpened && Date.now() - startedAt < 2300) { const appName = State.labels.appName || "SAAD"; openModal({ title: `فتح تطبيق «${appName}»`,
        icon: "smartphone",
        bodyHtml: `
          <p style="color:var(--text-secondary);font-size:0.92rem;line-height:1.75;">
            يبدو أن تطبيق «${escapeHtml(appName)}» غير مثبّت على هذا الجهاز أو أن المتصفح يحتاج تأكيد الفتح يدوياً.
          </p>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <a href="${escapeHtml(customSchemeUrl)}" class="btn btn-dark-glass btn-lg">
              <i data-lucide="external-link"></i>
              <span>محاولة فتح تطبيق SAAD مرة أخرى</span>
            </a>
            ${isAndroid ? ` <a href="${escapeHtml(`intent://${cleanPath}#Intent;scheme=${links.deepLinkScheme.replace(/:.*/, "")};package=${LANDING_CONFIG.androidPackageName};end`)}" class="btn btn-glass-strong">
                <i data-lucide="smartphone"></i>
                <span>فتح عبر نظام Android Intent</span>
              </a>
            ` : ""}
            ${links.directApkUrl ? `
              <a href="${escapeHtml(links.directApkUrl)}" target="_blank" rel="noopener" class="btn btn-crimson btn-lg">
                <i data-lucide="download"></i>
                <span>تحميل APK وتثبيت التطبيق الآن</span>
              </a>
            ` : `
              <a href="${escapeHtml(getStoreBaseUrl())}" target="_blank" rel="noopener" class="btn btn-crimson">
                <i data-lucide="store"></i>
                <span>زيارة المتجر الرسمي</span>
              </a>
            `}
          </div>
        `
      });
    }
  }, 1150);
}

function openBookQuickModal(book) {
  const currency = State.settings.currency || "ج.م";
  const appName = State.labels.appName || "SAAD";
  const storeBookUrl = `${getStoreBaseUrl()}/?p=book&id=${encodeURIComponent(book.id)}`;
  const canBuyPaper =
    (book.availability === "both" || book.availability === "paper_only" || !book.availability) &&
    Number(book.paperStock ?? 1) > 0;
  const hasDiscount = book.oldPaperPrice && Number(book.oldPaperPrice) > Number(book.paperPrice || 0);

  openModal({
    title: book.title || "تفاصيل الكتاب",
    icon: "book-open",
    bodyHtml: `
      <div class="modal-book-layout">
        ${book.coverUrl
          ? `<img class="modal-book-cover" src="${escapeHtml(book.coverUrl)}" alt="${escapeHtml(book.title)}" />`
          : `<div class="modal-book-cover live-book-placeholder"><i data-lucide="book-open"></i></div>`
        }
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${book.category ? `<span class="section-kicker" style="margin:0;">${escapeHtml(book.category)}</span>` : ""}
            ${book.isFree ? `<span class="book-pill-badge free">مجاني في تطبيق ${escapeHtml(appName)}</span>` : ""}
          </div>
          <h4 style="font-size:1.18rem;line-height:1.35;">${escapeHtml(book.title || "")}</h4>
          <div class="live-book-author">
            <i data-lucide="feather"></i>
            <span>${escapeHtml(book.authorName || "مؤلف الدار")}</span>
            ${isStrictBookAuthorVerified(book) ? verifiedBadgeHtml("مؤلف موثّق لدى الدار") : `<span style="color:var(--text-secondary);font-size:0.8rem;">غير موثّق بعد</span>`}
            ${book.authorUrl ? `<a href="${escapeHtml(book.authorUrl)}" target="_blank" rel="noopener" style="font-size:0.82rem;">صفحة المؤلف بالمتجر</a>` : ""}
          </div>
          ${canBuyPaper ? `
            <div style="margin-top:4px;">
              <span class="live-price tabular-nums" style="font-size:1.25rem;">${formatCurrency(book.paperPrice || 0, currency)}</span>
              ${hasDiscount ? `<span class="live-price-old tabular-nums">${formatCurrency(book.oldPaperPrice, currency)}</span>` : ""}
            </div>
          ` : ""}
          <p style="font-size:0.88rem;color:var(--text-secondary);line-height:1.75;margin-top:4px;">
            ${escapeHtml((book.description || "إصدار متوفر عبر دار صفقات كتابية للنشر والتوزيع.").slice(0, 260))}
          </p>
        </div>
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--glass-stroke);">
        ${book.hasDigitalCopy ? `
          <button type="button" id="modal-open-book-in-app" class="btn btn-crimson" style="flex:1;">
            <i data-lucide="smartphone"></i>
            <span>افتح الكتاب في تطبيق «${escapeHtml(appName)}»</span>
          </button>
        ` : ""}
        <a href="${escapeHtml(storeBookUrl)}" target="_blank" rel="noopener" class="btn btn-glass-strong" style="flex:1;">
          <i data-lucide="store"></i>
          <span>صفحة الكتاب في المتجر</span>
          <i data-lucide="arrow-up-left"></i>
        </a>
      </div>
    `
  });

  document.getElementById("modal-open-book-in-app")?.addEventListener("click", () => {
    closeModal();
    handleOpenApp(`book/${encodeURIComponent(book.id)}`);
  });
}

/* ============================================================================
 * 5. محرك الفيزياء منعدمة الجاذبية (Zero-Gravity Inertia + Parallax + Tilt)
 * ========================================================================== */
class ZeroGravityEngine {
  constructor() {
    this.reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.isReduced = this.reducedMotionQuery.matches;
    this.bodies = [];
    this.targetX = 0;
    this.targetY = 0;
    this.currentX = 0;
    this.currentY = 0;
    this.velX = 0;
    this.velY = 0;
    this.gyroEnabled = false;
    this.rafId = null;
    this.startTime = performance.now();

    this.bindInputs();
    this.scanBodies();
    this.start();
  }

  scanBodies() {
    const existing = new Map(this.bodies.map((b) => [b.el, b]));
    const next = [];

    document.querySelectorAll("[data-zg-body]").forEach((el, idx) => {
      if (existing.has(el)) {
        next.push(existing.get(el));
        return;
      }
      const depth = Number(el.getAttribute("data-zg-depth") || 12);
      const drift = Number(el.getAttribute("data-zg-drift") || 8);
      const tiltMax = Number(el.getAttribute("data-zg-tilt") || 0);
      const body = {
        el,
        depth,
        drift,
        tiltMax,
        phaseX: idx * 1.17 + 0.4,
        phaseY: idx * 0.89 + 1.2,
        speedX: 0.00055 + (idx % 4) * 0.00012,
        speedY: 0.00048 + (idx % 3) * 0.00014,
        localRx: 0,
        localRy: 0,
        targetRx: 0,
        targetRy: 0
      };

      if (tiltMax > 0) {
        let cachedRect = null;
        el.addEventListener("pointerenter", () => {
          if (!this.isReduced) cachedRect = el.getBoundingClientRect();
        });
        el.addEventListener("pointermove", (e) => {
          if (this.isReduced || e.pointerType === "touch" || !cachedRect || !cachedRect.width) return;
          const px = (e.clientX - cachedRect.left) / cachedRect.width;
          const py = (e.clientY - cachedRect.top) / cachedRect.height;
          body.targetRy = (px - 0.5) * tiltMax * 2;
          body.targetRx = (0.5 - py) * tiltMax * 2;
          el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
          el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
        }, { passive: true });
        el.addEventListener("pointerleave", () => {
          cachedRect = null;
          body.targetRx = 0;
          body.targetRy = 0;
        });
      }

      next.push(body);
    });

    this.bodies = next;
  }

  bindInputs() {
    window.addEventListener("pointermove", (e) => {
      if (this.isReduced || this.gyroEnabled) return;
      const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      this.targetX = Math.max(-1, Math.min(1, nx));
      this.targetY = Math.max(-1, Math.min(1, ny));
    }, { passive: true });

    window.addEventListener("pointerleave", () => {
      this.targetX = 0;
      this.targetY = 0;
    });

    // مستشعر إمالة الجهاز اختياري فقط عند الضغط على الزر (لا اهتزاز تلقائي على الجوال)
    const tiltBtn = document.getElementById("btn-tilt-toggle");
    if ("DeviceOrientationEvent" in window && typeof DeviceOrientationEvent.requestPermission === "function" && tiltBtn) {
      const onOrientation = (e) => {
        if (this.isReduced || e.gamma === null || e.beta === null) return;
        this.gyroEnabled = true;
        this.targetX = Math.max(-1, Math.min(1, e.gamma / 32));
        this.targetY = Math.max(-1, Math.min(1, (e.beta - 42) / 36));
      };
      tiltBtn.classList.remove("hidden");
      tiltBtn.addEventListener("click", async () => {
        try {
          const res = await DeviceOrientationEvent.requestPermission();
          if (res === "granted") {
            window.addEventListener("deviceorientation", onOrientation, { passive: true });
            tiltBtn.classList.add("active");
            showToast("تم تفعيل استجابة إمالة الجهاز.", "success", 2200);
          }
        } catch (_) {
          showToast("تعذر تفعيل مستشعر الإمالة في هذا المتصفح.", "warning", 2400);
        }
      });
    }

    this.reducedMotionQuery.addEventListener("change", (e) => {
      this.isReduced = e.matches;
      if (this.isReduced) this.stopAndReset();
      else this.start();
    });

    this.heroVisible = true;
    const heroSection = document.getElementById("top");
    if (heroSection && "IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        this.heroVisible = entries.some((en) => en.isIntersecting);
        if (!this.heroVisible) this.pause();
        else if (!this.isReduced && !document.hidden) this.start();
      }, { threshold: 0 }).observe(heroSection);
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.pause();
      else if (!this.isReduced && this.heroVisible !== false) this.start();
    });
  }

  start() {
    if (this.isReduced || this.rafId !== null || this.heroVisible === false) return;
    const step = (now) => {
      if (this.isReduced || document.hidden || this.heroVisible === false) {
        this.rafId = null;
        return;
      }

      // تكامل فيزيائي بنابض وقصور ذاتي (Damped Spring Inertia)
      const stiffness = 0.055;
      const damping = 0.80;
      this.velX = (this.velX + (this.targetX - this.currentX) * stiffness) * damping;
      this.velY = (this.velY + (this.targetY - this.currentY) * stiffness) * damping;
      this.currentX += this.velX;
      this.currentY += this.velY;

      const t = now - this.startTime;
      const isCompact = window.innerWidth < 1024;
      const scaleFactor = isCompact ? 0.55 : 1;

      for (const b of this.bodies) {
        if (!b.el.isConnected) continue;
        const driftX = Math.sin(t * b.speedX + b.phaseX) * b.drift * scaleFactor;
        const driftY = Math.cos(t * b.speedY + b.phaseY) * b.drift * scaleFactor;
        const parX = -this.currentX * b.depth * scaleFactor;
        const parY = -this.currentY * b.depth * scaleFactor;

        b.localRx += (b.targetRx - b.localRx) * 0.12;
        b.localRy += (b.targetRy - b.localRy) * 0.12;

        if (b.tiltMax > 0) {
          b.el.style.transform = `translate3d(${(driftX + parX).toFixed(2)}px,${(driftY + parY).toFixed(2)}px, 0) perspective(900px) rotateX(${b.localRx.toFixed(2)}deg) rotateY(${b.localRy.toFixed(2)}deg)`;
        } else {
          b.el.style.transform = `translate3d(${(driftX + parX).toFixed(2)}px,${(driftY + parY).toFixed(2)}px, 0)`;
        }
      }

      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  pause() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  stopAndReset() {
    this.pause();
    for (const b of this.bodies) {
      b.el.style.transform = "";
    }
  }
}

/* ============================================================================
 * 6. دوران مجسم أيقونة التطبيق 360° بقصور ذاتي عند السحب والإفلات
 * ========================================================================== */
function initInteractiveAppCube() {
  const cube = document.getElementById("hero-app-cube");
  if (!cube) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let rotX = -10;
  let rotY = 26;
  let velX = 0;
  let velY = 0.22;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let resumeTimer = null;
  let autoSpin = true;

  let cubeRafId = null;
  let heroVisible = true;
  const tick = () => {
    cubeRafId = null;
    if (document.hidden || !heroVisible) return;
    if (!reduced.matches) {
      if (!dragging) {
        if (autoSpin) {
          velY += (0.24 - velY) * 0.03;
          velX *= 0.92;
          rotX += (-10 - rotX) * 0.015;
        } else {
          velX *= 0.94;
          velY *= 0.94;
        }
        rotY = (rotY + velY) % 360;
        rotX = Math.max(-42, Math.min(42, rotX + velX));
      }
      cube.style.transform = `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
      cubeRafId = requestAnimationFrame(tick);
    } else {
      cube.style.transform = "rotateX(-12deg) rotateY(24deg)";
    }
  };
  const startCubeLoop = () => {
    if (window.innerWidth < 1024 || reduced.matches) {
      cube.style.transform = "rotateX(-12deg) rotateY(24deg)";
      return;
    }
    if (cubeRafId === null && heroVisible && !document.hidden) cubeRafId = requestAnimationFrame(tick);
  };
  reduced.addEventListener?.("change", () => {
    if (reduced.matches) cube.style.transform = "rotateX(-12deg) rotateY(24deg)";
    else startCubeLoop();
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth >= 1024 && heroVisible && !document.hidden && !reduced.matches) startCubeLoop();
  }, { passive: true });
  const heroSection = document.getElementById("top");
  if (heroSection && "IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      heroVisible = entries.some((en) => en.isIntersecting);
      if (heroVisible) startCubeLoop();
    }, { threshold: 0 }).observe(heroSection);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && heroVisible) startCubeLoop();
  });
  startCubeLoop();

  cube.addEventListener("pointerdown", (e) => {
    if (resumeTimer) clearTimeout(resumeTimer);
    dragging = true;
    autoSpin = false;
    cube.classList.add("dragging");
    lastX = e.clientX;
    lastY = e.clientY;
    cube.setPointerCapture?.(e.pointerId);
  });

  cube.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    velY = dx * 0.55;
    velX = -dy * 0.4;
    rotY += velY;
    rotX = Math.max(-42, Math.min(42, rotX + velX));
  });

  const release = () => {
    if (!dragging) return;
    dragging = false;
    cube.classList.remove("dragging");
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (!dragging) autoSpin = true;
    }, 3400);
  };

  cube.addEventListener("pointerup", release);
  cube.addEventListener("pointercancel", release);

  // تحكم بلوحة المفاتيح لإمكانية الوصول
  cube.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { rotY -= 18; autoSpin = false; }
    if (e.key === "ArrowRight") { rotY += 18; autoSpin = false; }
    if (e.key === "ArrowUp") { rotX = Math.min(42, rotX + 12); autoSpin = false; }
    if (e.key === "ArrowDown") { rotX = Math.max(-42, rotX - 12); autoSpin = false; }
  });
}

/* ============================================================================
 * 7. تطبيق الهوية الحية ورسم الرفوف الحقيقية والمدار والباقات
 * ========================================================================== */
function applyBrandingAndCopy() {
  const b = State.branding;
  const l = State.labels;
  const root = document.documentElement;

  const rawPrimary = b.primaryColor || "#C4324B";
  const rawDark = b.primaryDark || "#A3243A";
  const upP = String(rawPrimary).toUpperCase();
  const upD = String(rawDark).toUpperCase();
  const primary = (upP === "#C62828" || upP === "#9E1B32" || upP === "#9B1C1C") ? "#C4324B" : rawPrimary;
  const dark = (upD === "#A51D24" || upD === "#7E1428" || upD === "#8E1414") ? "#A3243A" : rawDark;
  const isLightTheme = document.documentElement.dataset.sfqTheme === "light";
  if (isLightTheme) {
    root.style.setProperty("--brand-500", primary);
    root.style.setProperty("--brand-600", dark);
    root.style.setProperty("--brand-soft", hexToRgba(primary, 0.10));
    root.style.setProperty("--brand-glow", hexToRgba(primary, 0.24));
    root.style.setProperty("--brand-border", hexToRgba(primary, 0.22));
  } else {
    for (const prop of ["--brand-500", "--brand-600", "--brand-soft", "--brand-glow", "--brand-border"]) {
      root.style.removeProperty(prop);
    }
  }
  const themeBtn = document.getElementById("btn-landing-theme");
  if (themeBtn) {
    const desiredIcon = isLightTheme ? "moon" : "sun";
    themeBtn.setAttribute("aria-pressed", String(!isLightTheme));
    themeBtn.setAttribute("aria-label", isLightTheme ? "التبديل إلى الوضع الداكن الدافئ" : "التبديل إلى الوضع الفاتح الورقي");
    themeBtn.setAttribute("title", isLightTheme ? "الوضع الداكن الدافئ" : "الوضع الفاتح الورقي");
    themeBtn.innerHTML = `<i data-lucide="${desiredIcon}"></i>`;
    refreshIcons(themeBtn);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isLightTheme ? primary : "#140E10");

  const appName = l.appName || "SAAD";
  const siteName = l.siteName || "دار صفقات كتابية للنشر والتوزيع";

  document.title = `${appName} | ${siteName}`;
  document.getElementById("brand-app-title").textContent = `تطبيق ${appName}`; document.getElementById("brand-site-subtitle").textContent = siteName; document.getElementById("mobile-emblem-name").textContent = `تطبيق ${appName}`;
  document.getElementById("footer-site-name").textContent = siteName;
  document.getElementById("footer-copy").textContent = `© ${new Date().getFullYear()} جميع الحقوق محفوظة لـ ${siteName}`;

  const storeBase = getStoreBaseUrl();
  document.getElementById("header-store-link")?.setAttribute("href", storeBase);
  document.getElementById("catalog-full-store-link")?.setAttribute("href", `${storeBase}/?p=catalog`); document.getElementById("packages-store-link")?.setAttribute("href", `${storeBase}/?p=subscriptions`);
  document.getElementById("footer-store-link")?.setAttribute("href", storeBase);
  document.getElementById("footer-subs-link")?.setAttribute("href", `${storeBase}/?p=subscriptions`); document.getElementById("footer-authors-link")?.setAttribute("href", `${storeBase}/?p=authors`);

  if (b.faviconUrl) {
    document.getElementById("landing-favicon")?.setAttribute("href", b.faviconUrl);
    document.getElementById("landing-apple-icon")?.setAttribute("href", b.faviconUrl);
  }

  // تطبيق أيقونة التطبيق الحقيقية على الشعار والمكعب الثلاثي الأبعاد ومجسم الجوال
  const iconSrc = b.appIconUrl || b.logoUrl || "";
  if (iconSrc) {
    const logoImg = document.getElementById("brand-logo-img");
    const logoBadge = document.getElementById("brand-logo-badge");
    if (logoImg && logoBadge) {
      logoImg.onerror = () => {
        logoImg.classList.add("hidden");
        logoBadge.classList.remove("hidden");
      };
      logoImg.onload = () => {
        logoImg.classList.remove("hidden");
        logoBadge.classList.add("hidden");
      };
      if (logoImg.getAttribute("src") !== iconSrc) logoImg.src = iconSrc;
    }

    const mobileCore = document.getElementById("mobile-app-emblem-core");
    if (mobileCore) {
      mobileCore.innerHTML = `<img src="${escapeHtml(iconSrc)}" alt="أيقونة تطبيق ${escapeHtml(appName)}" />`;
    }

    document.querySelectorAll("#hero-app-cube .cube-face").forEach((face) => {
      face.innerHTML = `<img src="${escapeHtml(iconSrc)}" alt="تطبيق ${escapeHtml(appName)}" />`; }); } else { document.querySelectorAll("#hero-app-cube .cube-face span").forEach((sp) => { sp.textContent = appName.slice(0, 2); }); }  const promo = b.appPromo; if (promo?.subtitle) { const subEl = document.getElementById("promo-subtitle-copy"); if (subEl) subEl.textContent = promo.subtitle; } if (Array.isArray(promo?.features)) { [0, 1, 2].forEach((i) => { const target = document.getElementById(`feature-dynamic-${i + 1}`);
      if (target && promo.features[i]) target.textContent = promo.features[i];
    });
  }

  // تحديث النص التوضيحي أسفل زر تحميل APK
  const links = getResolvedAppLinks();
  const apkSub = document.getElementById("apk-btn-sub");
  if (apkSub) {
    apkSub.textContent = links.directApkUrl
      ? "النسخة الرسمية المباشرة لأندرويد"
      : links.googlePlayUrl
        ? "متاح عبر المتاجر المعتمدة"
        : "خيارات التحميل والتثبيت الرسمية";
  }
}

function renderHeroFloatingCovers(zgEngine) {
  const withCovers = State.books.filter((b) => Boolean(b.coverUrl));
  const picks = (withCovers.length >= 3 ? withCovers : State.books).slice(0, 4);

  // 1. مدار سطح المكتب (4 كتب حقيقية طافية بعمق مختلف)
  const desktopLayer = document.getElementById("desktop-orbital-books");
  if (desktopLayer) {
    const depths = [24, 30, 20, 26];
    const drifts = [11, 14, 9, 12];
    desktopLayer.innerHTML = picks.map((book, idx) => `
      <button
        type="button"
        class="orbital-book-pod slot-${idx}"
        data-zg-body
        data-zg-depth="${depths[idx] || 22}"
        data-zg-drift="${drifts[idx] || 10}"
        data-open-preview="${escapeHtml(book.id)}"
        aria-label="معاينة كتاب ${escapeHtml(book.title || "")}"
      >
        ${book.coverUrl
          ? `<img src="${escapeHtml(book.coverUrl)}" alt="${escapeHtml(book.title || "")}" loading="eager" />`
          : `<div class="live-book-placeholder" style="aspect-ratio:2/3;border-radius:12px;"><i data-lucide="book-open"></i></div>`
        }
        <span>${escapeHtml(book.title || "")}</span>
      </button>
    `).join("");

    desktopLayer.querySelectorAll("[data-open-preview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = State.books.find((x) => x.id === btn.getAttribute("data-open-preview"));
        if (found) openBookQuickModal(found);
      });
    });
    refreshIcons(desktopLayer);
    zgEngine?.scanBodies();
  }

  // 2. مروحة أغلفة الجوال (3 كتب حقيقية)
  const mobileFan = document.getElementById("mobile-book-fan");
  if (mobileFan) {
    const fanPicks = picks.slice(0, 3);
    if (fanPicks.length === 0) {
      mobileFan.classList.add("hidden");
    } else {
      mobileFan.classList.remove("hidden");
      mobileFan.innerHTML = fanPicks.map((book) => `
        <button
          type="button"
          class="mobile-fan-book"
          data-open-preview="${escapeHtml(book.id)}"
          aria-label="معاينة كتاب ${escapeHtml(book.title || "")}"
        >
          ${book.coverUrl
            ? `<img src="${escapeHtml(book.coverUrl)}" alt="${escapeHtml(book.title || "")}" loading="lazy" decoding="async" />`
            : `<div class="live-book-placeholder"><i data-lucide="book-open"></i></div>`
          }
        </button>
      `).join("");

      mobileFan.querySelectorAll("[data-open-preview]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const found = State.books.find((x) => x.id === btn.getAttribute("data-open-preview"));
          if (found) openBookQuickModal(found);
        });
      });
      refreshIcons(mobileFan);
    }
  }
}

function renderCategoryPills() {
  const strip = document.getElementById("catalog-category-strip");
  if (!strip) return;

  strip.innerHTML = `
    <button type="button" class="cat-pill ${State.activeCategory === "all" ? "active" : ""}" data-cat-id="all" role="tab" aria-selected="${State.activeCategory === "all"}">
      <i data-lucide="layers"></i>
      <span>الكل (${State.books.length})</span>
    </button>
    ${State.categories.map((cat) => `
      <button type="button" class="cat-pill ${State.activeCategory === cat.id ? "active" : ""}" data-cat-id="${escapeHtml(cat.id)}" role="tab" aria-selected="${State.activeCategory === cat.id}">
        <i data-lucide="bookmark"></i>
        <span>${escapeHtml(cat.name)}</span>
      </button>
    `).join("")}
  `;

  strip.querySelectorAll("[data-cat-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      State.activeCategory = btn.getAttribute("data-cat-id") || "all"; State.visibleLimit = 24;
      renderCategoryPills();
      renderLiveCatalog();
    });
  });

  refreshIcons(strip);
}

function renderLiveCatalog() {
  const stage = document.getElementById("catalog-stage");
  if (!stage) return;

  stage.classList.toggle("shelves-view", State.viewMode === "shelves");
  stage.classList.toggle("grid-view", State.viewMode === "grid");

  if (State.catalogError && State.books.length === 0) {
    stage.innerHTML = `
      <div class="catalog-state-card glass-curved">
        <i data-lucide="alert-circle"></i>
        <h3>تعذّر الاتصال المباشر بكتالوج المتجر حالياً</h3>
        <p style="color:var(--text-secondary);max-width:460px;font-size:0.9rem;">
          تأكد من اتصالك بالإنترنت أو من السماح لنطاق هذه الصفحة بالقراءة من قاعدة بيانات المتجر، ويمكنك المحاولة مرة أخرى الآن.
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
          <button type="button" id="btn-retry-catalog" class="btn btn-crimson btn-sm">
            <i data-lucide="refresh-cw"></i>
            <span>إعادة المحاولة</span>
          </button>
          <a href="${escapeHtml(getStoreBaseUrl())}" target="_blank" rel="noopener" class="btn btn-glass-strong btn-sm">
            <i data-lucide="store"></i>
            <span>فتح المتجر مباشرة</span>
          </a>
        </div>
      </div>
    `;
    document.getElementById("btn-retry-catalog")?.addEventListener("click", () => loadLiveStoreData());
    refreshIcons(stage);
    return;
  }

  const activeCatObj = State.categories.find((c) => c.id === State.activeCategory);
  const tokens = normalizeAr(State.searchQuery).split(" ").filter(Boolean);
  let filtered = State.books.filter((book) => {
    if (State.activeCategory !== "all" && book.category !== activeCatObj?.name) return false;
    if (State.availabilityFilter === "digital" && book.availability === "paper_only") return false;
    if (State.availabilityFilter === "paper" && book.availability === "ebook_only") return false;
    if (State.availabilityFilter === "free" && !book.isFree) return false;
    if (State.verifiedOnly && !isStrictBookAuthorVerified(book)) return false;
    return true;
  }).map((book) => ({ book, score: tokens.length ? bookSearchScore(book, tokens) : 0 }))
    .filter((x) => !tokens.length || x.score > 0);
  const byTitle = (a, b) => String(a.book.title).localeCompare(String(b.book.title), "ar");
  if (tokens.length) filtered.sort((a, b) => b.score - a.score || byTitle(a, b));
  else if (State.sortMode === "newest") filtered.sort((a, b) => String(b.book.updatedAt).localeCompare(String(a.book.updatedAt)));
  else if (State.sortMode === "price-asc") filtered.sort((a, b) => (a.book.paperPrice || 0) - (b.book.paperPrice || 0));
  else if (State.sortMode === "price-desc") filtered.sort((a, b) => (b.book.paperPrice || 0) - (a.book.paperPrice || 0));
  else if (State.sortMode === "title") filtered.sort(byTitle);
  else filtered.sort((a, b) => (b.book.isFeatured - a.book.isFeatured) || byTitle(a, b));
  const totalFiltered = filtered.length;
  filtered = filtered.slice(0, State.visibleLimit).map((x) => x.book);
  const countEl = document.getElementById("catalog-results-count");
  if (countEl) countEl.textContent = totalFiltered ? `عرض ${filtered.length} من ${totalFiltered} كتاباً حقيقياً` : "";

  if (filtered.length === 0) {
    stage.innerHTML = `
      <div class="catalog-state-card glass-curved">
        <i data-lucide="book-open"></i>
        <h3>لا توجد إصدارات مطابقة لهذا التصنيف حالياً</h3>
        <p style="color:var(--text-secondary);font-size:0.9rem;">جرّب اختيار «الكل» أو البحث بكلمة مختلفة.</p>
        <button type="button" id="btn-reset-live-filter" class="btn btn-glass-strong btn-sm">
          <i data-lucide="refresh-cw"></i>
          <span>عرض جميع الإصدارات</span>
        </button>
      </div>
    `;
    document.getElementById("btn-reset-live-filter")?.addEventListener("click", () => {
      State.activeCategory = "all";
      State.searchQuery = ""; State.availabilityFilter = "all"; State.verifiedOnly = false; State.visibleLimit = 24;
      const af=document.getElementById("catalog-availability"); if(af)af.value="all";
      const vo=document.getElementById("catalog-verified-only"); if(vo)vo.checked=false;
      const inp = document.getElementById("catalog-search-input");
      if (inp) inp.value = "";
      renderCategoryPills();
      renderLiveCatalog();
    });
    refreshIcons(stage);
    return;
  }

  const currency = State.settings.currency || "ج.م";
  const appName = State.labels.appName || "SAAD";

  stage.innerHTML = `
    <div class="books-live-grid">
      ${filtered.map((book) => {
        const canBuyPaper =
          (book.availability === "both" || book.availability === "paper_only" || !book.availability) &&
          Number(book.paperStock ?? 1) > 0;
        const hasDiscount = book.oldPaperPrice && Number(book.oldPaperPrice) > Number(book.paperPrice || 0);
        const pct = hasDiscount
          ? Math.round(((book.oldPaperPrice - book.paperPrice) / book.oldPaperPrice) * 100)
          : 0;
        const isVerified = State.verifiedAuthorIds.has(book.authorId);

        return `
          <article class="live-book-card glass-curved" data-book-id="${escapeHtml(book.id)}" tabindex="0" role="button" aria-label="عرض تفاصيل ${escapeHtml(book.title || "")}">
            <div class="live-book-cover">
              ${book.coverUrl
                ? `<img src="${escapeHtml(book.coverUrl)}" alt="${escapeHtml(book.title || "")}" loading="lazy" />`
                : `<div class="live-book-placeholder"><i data-lucide="book-open"></i></div>`
              }
              <div class="live-book-badges">
                ${hasDiscount ? `<span class="book-pill-badge discount">خصم ${pct}%</span>` : ""}
                ${book.isFeatured ? `<span class="book-pill-badge featured">مختار</span>` : ""}
                ${book.isFree ? `<span class="book-pill-badge free">مجاني</span>` : ""}
                ${book.availability === "paper_only" ? `<span class="book-pill-badge">نسخة ورقية</span>` : book.availability === "ebook_only" ? `<span class="book-pill-badge">إلكتروني في SAAD</span>` : ""}
              </div>
            </div>

            <div class="live-book-meta">
              <h3 class="live-book-title">${escapeHtml(book.title || "")}</h3>
              <div class="live-book-author">
                <i data-lucide="feather"></i>
                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(book.authorName || "مؤلف الدار")}</span>
                ${isVerified ? verifiedBadgeHtml("موثّق") : ""}
              </div>

              <div class="live-book-foot">
                <div>
                  ${canBuyPaper ? `
                    <span class="live-price tabular-nums">${formatCurrency(book.paperPrice || 0, currency)}</span>${hasDiscount ? `<span class="live-price-old tabular-nums">${formatCurrency(book.oldPaperPrice, currency)}</span>` : ""}
                  ` : `
                    <span class="live-price" style="font-size:0.8rem;">تطبيق ${escapeHtml(appName)}</span>
                  `}
                </div>
                <span class="live-book-action-dot" aria-hidden="true">
                  <i data-lucide="arrow-up-left"></i>
                </span>
              </div>
            </div>
          </article>
        `;
      }).join("")}
    </div>
    ${totalFiltered > filtered.length ? `<div style="display:flex;justify-content:center;margin-top:18px;"><button type="button" id="btn-catalog-more" class="btn btn-glass-strong"><i data-lucide="library-big"></i><span>عرض المزيد من الرفوف (${totalFiltered - filtered.length} متبقٍ)</span></button></div>` : ""}
  `;
  document.getElementById("btn-catalog-more")?.addEventListener("click", () => { State.visibleLimit += 24; renderLiveCatalog(); });

  stage.querySelectorAll("[data-book-id]").forEach((card) => {
    const open = () => {
      const book = State.books.find((b) => b.id === card.getAttribute("data-book-id"));
      if (book) openBookQuickModal(book);
    };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });

  refreshIcons(stage);
}

function renderLivePackages() {
  const section = document.getElementById("packages-section");
  const grid = document.getElementById("live-packages-grid");
  if (!section || !grid) return;

  if (State.settings.siteSubscriptionSalesEnabled === false || State.packages.length === 0) {
    section.classList.add("hidden");
    return;
  }

  const currency = State.settings.currency || "ج.م";
  section.classList.remove("hidden");

  grid.innerHTML = State.packages.slice(0, 4).map((pkg) => `
    <article class="live-pkg-card ${pkg.isPopular ? "popular" : ""}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <h3>${escapeHtml(pkg.name || "باقة اشتراك")}</h3>
        ${pkg.isPopular ? `<span class="section-kicker light" style="margin:0;font-size:0.72rem;">الأكثر اختياراً</span>` : ""}
      </div>
      <div class="live-pkg-price tabular-nums">
        ${formatCurrency(pkg.price || 0, currency)}
        <span style="font-size:0.82rem;font-weight:500;opacity:0.84;"> / ${Number(pkg.durationDays || 30)} يوم</span>
      </div>
      <div class="live-pkg-meta">
        <i data-lucide="smartphone" style="width:15px;height:15px;"></i>
        <span>حتى ${Number(pkg.maxDevices || 5)} أجهزة بمزامنة فورية</span>
      </div>
      ${pkg.promoTagline ? `<p style="font-size:0.84rem;color:rgba(255,255,255,0.85);">${escapeHtml(pkg.promoTagline)}</p>` : ""}
    </article>
  `).join("");

  refreshIcons(grid);
}

/* ============================================================================
 * 8. جلب البيانات الحقيقية من الكتالوج العام (قراءة عامة فقط بدون أي تعديل)
 * ========================================================================== */

/* الباقات الحقيقية: قراءة عامة من Firestore REST (نفس مجموعة packages التي
 * يقرأها المتجر) + settings/public للعملة وإتاحة البيع. بلا مفتاح: قواعد
 * القراءة العامة تسمح، وأي فشل يبقي القسم مخفياً بدل بيانات مخترعة. */
function fsValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("nullValue" in v) return null;
  return null;
}
async function loadLivePackages() {
  const base = "https://firestore.googleapis.com/v1/projects/safaqat-kitabiya/databases/(default)/documents";
  try {
    const [pkgRes, setRes] = await Promise.all([
      fetch(`${base}/packages?pageSize=20`),
      fetch(`${base}/settings/public`)
    ]);
    if (setRes.ok) {
      const sf = (await setRes.json())?.fields || {};
      const cur = fsValue(sf.currency);
      if (cur) State.settings.currency = cur === "EGP" ? "ج.م" : cur;
      if (fsValue(sf.siteSubscriptionSalesEnabled) === false) State.settings.siteSubscriptionSalesEnabled = false;
    }
    if (!pkgRes.ok) return;
    const docs = (await pkgRes.json())?.documents || [];
    State.packages = docs.map((d) => {
      const f = d.fields || {};
      return {
        id: String(d.name || "").split("/").pop(),
        name: fsValue(f.name) || "",
        price: Number(fsValue(f.price) || 0),
        durationDays: Number(fsValue(f.durationDays) || 30),
        maxDevices: Number(fsValue(f.maxDevices) || 5),
        isPopular: fsValue(f.isPopular) === true,
        promoTagline: fsValue(f.promoTagline) || "",
        active: fsValue(f.active)
      };
    }).filter((pkg) => pkg.active !== false && pkg.name && pkg.price > 0)
      .sort((a, b) => a.durationDays - b.durationDays);
  } catch (_) { /* يبقى القسم مخفياً عند تعذر الجلب */ }
  renderLivePackages();
}

let zgEngine = null;

async function loadLiveStoreData() {
  State.catalogError = false;
  try {
    let d = null;
    for (let attempt = 0; attempt < 4 && !(d?.books?.length); attempt++) {
      try {
        const r = await fetch("https://api.safaqatkitabiya.com/catalog/books.json");
        if (r.ok) d = await r.json();
      } catch (_) {}
      if (!(d?.books?.length) && attempt < 3) await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
    }
    if (!(d?.books?.length)) {
      try { d = JSON.parse(localStorage.getItem("saad_catalog_cache_v1") || "null"); } catch (_) {}
    }
    if (!(d?.books?.length)) throw new Error("catalog-empty");
    try { localStorage.setItem("saad_catalog_cache_v1", JSON.stringify(d)); } catch (_) {}
    State.books = (d.books||[]).filter(b=>b.title).map(b=>({id:b.id,title:b.title,authorId:b.authorId,authorName:b.authorName,authorVerified:b.authorVerified===true&&b.authorHasLinkedEmail===true,authorHasLinkedEmail:b.authorHasLinkedEmail===true,authorUrl:safeHttps(b.authorUrl),category:b.category,branch:b.branch||"",description:b.description||"",tags:Array.isArray(b.tags)?b.tags:[],availability:b.availability||"",isFree:b.isFree===true,isFeatured:b.isFeatured===true,pages:Number(b.pages||0),publishYear:Number(b.publishYear||0),rating:Number(b.rating||0),paperPrice:b.paperPrice,oldPaperPrice:b.oldPaperPrice,coverUrl:safeHttps(b.coverUrl || b.cover),url:safeHttps(b.url),paperStock:1,hasDigitalCopy:b.availability!=="paper_only",updatedAt:b.updatedAt||""}));
    State.verifiedAuthorIds=new Set(State.books.filter(b=>isStrictBookAuthorVerified(b)&&b.authorId).map(b=>b.authorId));
    const cats=[...new Set(State.books.map(b=>b.category).filter(Boolean))];
    State.categories=cats.map((name,i)=>({id:"cat"+i,name}));
    State.authorsCount=Number(d.authorsCount||0)||new Set(State.books.map(b=>b.authorName).filter(Boolean)).size;
    const statBooks=document.getElementById("stat-books-count"); const statAuthors=document.getElementById("stat-authors-count");
    if(statBooks)statBooks.textContent=State.books.length?String(State.books.length):"—";
    if(statAuthors)statAuthors.textContent=State.authorsCount?String(State.authorsCount):"—";
    applyBrandingAndCopy(); renderHeroFloatingCovers(zgEngine); renderCategoryPills(); renderLiveCatalog(); renderLivePackages();
    const ld={"@context":"https://schema.org","@type":"ItemList","name":"كتب دار صفقات كتابية في تطبيق SAAD","numberOfItems":State.books.length,"itemListElement":State.books.slice(0,30).map((b,i)=>({"@type":"ListItem","position":i+1,"item":{"@type":"Book","name":b.title,"author":b.authorName,"image":b.coverUrl||undefined,"url":b.url}}))};
    const s=document.createElement("script");s.type="application/ld+json";s.textContent=JSON.stringify(ld);document.head.appendChild(s);
  } catch(err){ console.error("[Safaqat Landing] catalog",err); State.catalogError=true; applyBrandingAndCopy(); renderLiveCatalog(); }
}

/* ============================================================================
 * 9. التشغيل وربط أحداث الصفحة
 * ========================================================================== */
function bindGlobalEvents() {
  document.querySelectorAll('[data-action="download-apk"]').forEach((btn) => {
    btn.addEventListener("click", handleDownloadApk);
  });

  document.querySelectorAll('[data-action="open-app"]').forEach((btn) => {
    btn.addEventListener("click", () => handleOpenApp("home"));
  });

  document.querySelectorAll("[data-view-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-view-mode");
      if (!["shelves", "grid"].includes(mode)) return;
      State.viewMode = mode;
      document.querySelectorAll("[data-view-mode]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      renderLiveCatalog();
    });
  });

  const catalogSearchInput = document.getElementById("catalog-search-input");
  let landingSearchTimer = null;
  catalogSearchInput?.addEventListener("input", (e) => {
    State.searchQuery = e.target.value || ""; State.visibleLimit = 24;
    clearTimeout(landingSearchTimer);
    landingSearchTimer = setTimeout(() => {
      renderLiveCatalog();
      renderLandingSuggestions();
    }, 120);
  });
  catalogSearchInput?.addEventListener("focus", renderLandingSuggestions);
  catalogSearchInput?.addEventListener("keydown", (e) => {
    const box = document.getElementById("catalog-search-suggest");
    if (e.key === "Escape") { box?.classList.add("hidden"); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...(box?.querySelectorAll(".ss-focusable") || [])];
      if (!items.length) return;
      e.preventDefault();
      const cur = items.findIndex((el) => el.classList.contains("ss-active"));
      const next = e.key === "ArrowDown" ? Math.min(items.length - 1, cur + 1) : Math.max(0, cur - 1);
      items.forEach((el) => el.classList.remove("ss-active"));
      items[next].classList.add("ss-active");
      items[next].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      const active = box?.querySelector(".ss-focusable.ss-active");
      if (active) { e.preventDefault(); active.click(); }
    }
  });
  document.addEventListener("click", (e) => {
    const box = document.getElementById("catalog-search-suggest");
    if (box && !e.target.closest(".search-pill-box")) box.classList.add("hidden");
  });
  document.getElementById("catalog-availability")?.addEventListener("change", (e) => { State.availabilityFilter = e.target.value; State.visibleLimit = 24; renderLiveCatalog(); });
  document.getElementById("catalog-sort")?.addEventListener("change", (e) => { State.sortMode = e.target.value; State.visibleLimit = 24; renderLiveCatalog(); });
  document.getElementById("catalog-verified-only")?.addEventListener("change", (e) => { State.verifiedOnly = e.target.checked; State.visibleLimit = 24; renderLiveCatalog(); });

  document.getElementById("btn-landing-theme")?.addEventListener("click", (e) => {
    const cur = document.documentElement.dataset.sfqTheme === "light" ? "light" : "dark";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.sfqTheme = next;
    try { localStorage.setItem("saad_landing_theme_v1", next); } catch (_) {}
    const btn = e.currentTarget;
    btn.setAttribute("aria-pressed", String(next === "dark"));
    btn.setAttribute("aria-label", next === "light" ? "التبديل إلى الوضع الداكن الدافئ" : "التبديل إلى الوضع الفاتح الورقي");
    btn.setAttribute("title", next === "light" ? "الوضع الداكن الدافئ" : "الوضع الفاتح الورقي");
    btn.innerHTML = `<i data-lucide="${next === "dark" ? "sun" : "moon"}"></i>`;
    refreshIcons(btn);
    applyBrandingAndCopy();
  });

  document.getElementById("landing-modal-close")?.addEventListener("click", closeModal);
  document.getElementById("landing-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
}

async function enforceLandingFeature() {
  try {
    const res = await fetch("https://api.safaqatkitabiya.com/features");
    const data = await res.json();
    if (data?.flags?.["app.landing"] === false) {
      document.title = "صفحة التطبيق غير متاحة مؤقتاً | دار صفقات كتابية";
      document.body.innerHTML = '<main style="min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:system-ui;text-align:center"><div><h1>صفحة التطبيق غير متاحة مؤقتاً</h1><p>أوقفتها إدارة الدار من لوحة التحكم.</p><a href="https://safaqatkitabiya.com/" style="display:inline-block;margin-top:16px;padding:12px 22px;border-radius:16px;background:#C4324B;color:#FFF8F4;text-decoration:none;font-weight:700">العودة إلى المتجر</a></div></main>';
      return false;
    }
  } catch (_) {}
  return true;
}

function incomingDeepRoute(){
  const hash=location.hash.replace(/^#\/?/,"");
  const path=location.pathname.replace(/^\/+|\/+$/g,"");
  const q=new URLSearchParams(location.search); const p=(q.get("p")||"").toLowerCase(); const id=q.get("id")||"";
  const route=hash||path||(p?(id?`${p}/${encodeURIComponent(id)}`:p):"");
  return /^(book|author|podcast|episode|bundle|package|subscriptions|packages|discover|library|settings|my-works|assistant)(\/|$|\?)/i.test(route)?route+location.search:"";
}
async function initLanding() {
  refreshIcons(document);
  applyBrandingAndCopy();
  bindGlobalEvents();
  zgEngine = new ZeroGravityEngine();
  initInteractiveAppCube();
  const allowed = await enforceLandingFeature();
  if (!allowed) return;
  loadLiveStoreData();
  loadLivePackages();
  const incoming = incomingDeepRoute();
  if (incoming && /android/i.test(navigator.userAgent)) setTimeout(() => handleOpenApp(incoming), 350);
}

initLanding();

/* الشريط السفلي للجوال: يظهر فقط بعد تجاوز أزرار البطل حتى لا يغطيها */
(function initMobileDock() {
  var dock = document.querySelector(".mobile-action-dock");
  var heroCta = document.querySelector(".hero-cta-row");
  if (!dock || !heroCta || !("IntersectionObserver" in window)) {
    if (dock) dock.classList.add("dock-visible");
    return;
  }
  new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      dock.classList.toggle("dock-visible", !entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
  }, { threshold: 0 }).observe(heroCta);
})();
