import { AppEventBus, APP_EVENTS } from "./core/event-bus.js";
import { NativeAndroidBridge } from "./core/native-bridge.js";
import { ContentShield } from "./modules/content-shield.js";
import { FileGateways } from "./modules/file-gateways.js";
import { DeepLinksShortcuts } from "./modules/deep-links-shortcuts.js";
import { DownloadsRemindersStorage } from "./modules/downloads-reminders-storage.js";
import { StatsEngine } from "./modules/stats-engine.js";
import { BiometricPrivacy } from "./modules/biometric-privacy.js";
import { BIOMETRIC_SYNC_EVENT, syncBiometricCredentialMarker } from "./fateful-gate.js";
import { SystemTouches } from "./modules/system-touches.js";
import { PreferencesEngine } from "./modules/preferences-engine.js";
import { GoogleDriveSync } from "./modules/google-drive-sync.js";
import { initNavigationBack } from "./core/navigation-back.js";
import { I18nEngine } from "./core/i18n-engine.js";
import {
  auth,
  loginWithGoogle,
  consumePendingRedirectAuth,
  loginWithEmail,
  signInWithPasskeyToken,
  registerWithEmail,
  resetPassword,
  onAuthStateChanged,
  PRIVACY_POLICY_URL,
  DELETE_ACCOUNT_URL
} from "./firebase-config.js";
import {
  Store,
  subscribeStore,
  hydrateFromCache,
  loadInitialCoreData,
  syncUserSession,
  fetchOfficialPage,
  isKidsModeActive,
  canReadBookFull,
  isPaperOnlyBook,
  isReadingFileMissing,
  READING_FILE_MISSING_LABEL,
  safeHttpUrl,
  getActiveProfile,
  saveFamilyProfile,
  getBookCoverUrl,
  getAuthorAvatarUrl,
  getBrandLogoUrl,
  getUserDisplayName,
  getUserAvatarUrl,
  getVisibleBooks,
  isBookAuthorVerified,
  verifiedBadgeHtml,
  bookStatusButtonHtml,
  LocalVault,
  recordRecentSearch,
  clearRecentSearches,
  removeRecentSearch,
  revalidateAllOfflineEntitlements,
  updatePreferences
} from "./core-sync.js";
import { saadShareUrl } from "./deep-link-url.js";
import { rankSearchItems, normalizeSearchText, buildSmartSuggestions, parseSearchIntent } from "./search-engine.js";
import {
  haptic,
  Biometrics,
  BackButton,
  ScreenControl,
  NotificationsBridge,
  DeepLinksBridge,
  getNativeBridge
} from "./native-bridge.js";
import { DiscoveryEngine } from "./discovery-engine.js";
import { ReaderEngine } from "./reader-engine.js";
import { PodcastEngine } from "./podcast-engine.js";
import { LibraryEngine } from "./library-engine.js";
import { AuthorPortal } from "./author-portal.js";
import { SettingsEngine } from "./settings-engine.js";
import { renderBundleView, renderPackagesView } from "./deeplink-views.js";

/* انعكاس ضغطة فوري لكل زر في التطبيق */
document.addEventListener("pointerdown",(e)=>{const b=e.target.closest("button");if(!b||b.disabled)return;b.classList.remove("is-pressed");void b.offsetWidth;b.classList.add("is-pressed");setTimeout(()=>b.classList.remove("is-pressed"),300);},{passive:true});
/* ============================================================================
 * 1. مراجع عناصر الهيكل الرئيسي وحالة التوجيه والوحدات المسجّلة
 * ========================================================================== */

const els = {
  maintScreen: document.getElementById("maintenance-screen"),
  maintMessage: document.getElementById("maintenance-message"),
  btnRetryMaint: document.getElementById("btn-retry-maintenance"),
  bioScreen: document.getElementById("biometric-lock-screen"),
  bioMsg: document.getElementById("biometric-lock-msg"),
  btnBioUnlock: document.getElementById("btn-biometric-unlock"),
  appShell: document.getElementById("app-shell"),
  announcementBar: document.getElementById("announcement-bar"),
  announcementLink: document.getElementById("announcement-link"),
  announcementText: document.getElementById("announcement-text"),
  btnCloseAnnouncement: document.getElementById("btn-close-announcement"),
  bannerLogoLink: document.getElementById("banner-logo-link"),
  bannerLogoImg: document.getElementById("banner-logo-img"),
  btnTheme: document.getElementById("btn-saad-theme"),
  btnOpenSearch: document.getElementById("btn-open-smart-search"),
  offlineBanner: document.getElementById("offline-banner"),
  btnGoOfflineLibrary: document.getElementById("btn-go-offline-library"),
  appView: document.getElementById("app-view"),
  appFooter: document.getElementById("app-footer"),
  devCreditWrap: document.getElementById("dev-credit-wrap"),
  footerCopy: document.getElementById("footer-copy"),
  dock: document.getElementById("morphing-dock"),
  readerRoot: document.getElementById("reader-root"),
  podcastBubbleRoot: document.getElementById("podcast-bubble-root"),
  searchPage: document.getElementById("search-page"),
  searchInput: document.getElementById("smart-global-search"),
  btnClearSearch: document.getElementById("btn-clear-search"),
  btnCloseSearch: document.getElementById("btn-close-smart-search"),
  searchResults: document.getElementById("smart-global-results"),
  sheetRoot: document.getElementById("sheet-root"),
  toastRoot: document.getElementById("toast-root")
};

const Engines = {
  discovery: DiscoveryEngine,
  reader: ReaderEngine,
  podcast: PodcastEngine,
  library: LibraryEngine,
  author: AuthorPortal,
  settings: SettingsEngine
};

const scrollPositions = new Map();
let currentRouteKey = "discover";
let currentRouteFull = "discover";
let lastNonSearchRoute = "discover";
let saadHistoryDepth = 0;
let announcementDismissed = false;
let appUnlocked = false;
let localSearchIndexCache = [];
let offlineSearchIndexCache = [];
let searchPoolCache = null;
let searchRenderTimer = null;
let realtimeRenderTimer = null;
let routeRenderInFlight = null; // { full, promise } منع رسمين متزامنين لنفس الصفحة
let readerSecurityObserver = null;

export function registerEngine(name, engineObj) {
  if (name && engineObj && typeof engineObj === "object") {
    Engines[name] = engineObj;
  }
}

/* ============================================================================
 * 2. أدوات الواجهة الموحّدة (الأيقونات، الإشعارات، الشرائح، نافذة التأكيد)
 * ========================================================================== */

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function refreshIcons(root = document) {
  try {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons({ root });
    }
  } catch (_) {}
}

export async function runButtonAction(btn, actionFn, options = {}) {
  if (!btn || btn.dataset.busy === "1") return undefined;
  const { loadingText = "", doneText = "", doneDuration = 900 } = options;
  btn.dataset.busy = "1";
  const origHtml = btn.innerHTML;
  const origDisabled = btn.disabled;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.classList.add("is-loading");
  if (loadingText) btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${escapeHtml(loadingText)}</span>`;
  try {
    const result = await actionFn();
    if (result === false || !btn.isConnected) {
      if (btn.isConnected) {
        btn.classList.remove("is-loading");
        btn.removeAttribute("aria-busy");
        btn.innerHTML = origHtml;
        btn.disabled = origDisabled;
        delete btn.dataset.busy;
        refreshIcons(btn);
      }
      return result;
    }
    btn.classList.remove("is-loading");
    btn.removeAttribute("aria-busy");
    if (doneText) {
      btn.classList.add("is-done");
      btn.innerHTML = `<i data-lucide="check"></i><span>${escapeHtml(doneText)}</span>`;
      refreshIcons(btn);
      setTimeout(() => {
        if (!btn.isConnected) return;
        btn.classList.remove("is-done");
        btn.innerHTML = origHtml;
        btn.disabled = origDisabled;
        delete btn.dataset.busy;
        refreshIcons(btn);
      }, doneDuration);
    } else {
      btn.innerHTML = origHtml;
      btn.disabled = origDisabled;
      delete btn.dataset.busy;
      refreshIcons(btn);
    }
    return result;
  } catch (err) {
    if (btn.isConnected) {
      btn.classList.remove("is-loading", "is-done");
      btn.removeAttribute("aria-busy");
      btn.innerHTML = origHtml;
      btn.disabled = origDisabled;
      delete btn.dataset.busy;
      refreshIcons(btn);
    }
    throw err;
  }
}

export function showToast(message, variant = "default", durationMs = 3200) {
  if (!els.toastRoot || !message) return;
  // لا خطأ تقني خام للمستخدم أبداً: رسائل Firestore/الشبكة الإنجليزية تُستبدل بعربية واضحة
  if ((variant === "danger" || variant === "warning") && !/[؀-ۿ]/.test(String(message))) {
    message = "تعذر إتمام العملية حالياً، تحقق من اتصالك وحاول مرة أخرى.";
  }
  const iconMap = {
    success: "check-circle-2",
    danger: "alert-circle",
    warning: "alert-triangle",
    default: "info"
  };
  const item = document.createElement("div");
  item.className = `toast-item ${variant !== "default" ? `toast-${variant}` : ""}`;
  item.innerHTML = `
    <i data-lucide="${iconMap[variant] || "info"}"></i>
    <span>${escapeHtml(message)}</span>
  `;
  els.toastRoot.appendChild(item);
  refreshIcons(item);

  setTimeout(() => {
    item.style.opacity = "0";
    item.style.transform = "translateY(-8px) scale(0.95)";
    item.style.transition = "opacity 0.24s ease, transform 0.24s ease";
    setTimeout(() => item.remove(), 250);
  }, durationMs);
}

/**
 * شريحة تأكيد زجاجية موحّدة تعمل فوق كامل التطبيق وحتى داخل القارئ أو أي نافذة مفتوحة
 */
export function confirmAction({
  title = "تأكيد الإجراء",
  message = "هل أنت متأكد من المتابعة؟",
  confirmLabel = "تأكيد",
  cancelLabel = "إلغاء",
  danger = false,
  icon = ""
} = {}) {
  return new Promise((resolve) => {
    haptic(danger ? "warning" : "light");

    const overlay = document.createElement("div");
    overlay.className = "sheet-root";
    overlay.style.zIndex = "480";
    overlay.setAttribute("role", "alertdialog");
    overlay.setAttribute("aria-modal", "true");

    const iconName = icon || (danger ? "alert-triangle" : "help-circle");

    overlay.innerHTML = `
      <div class="sheet-panel" style="max-width:440px;" role="document">
        <div class="sheet-handle" aria-hidden="true"></div>
        <div class="sheet-header">
          <div class="sheet-title-wrap">
            <span class="sheet-title-icon" style="${
              danger ? "background:var(--danger-soft);color:var(--danger);" : ""
            }">
              <i data-lucide="${escapeHtml(iconName)}"></i>
            </span>
            <h2 class="sheet-title">${escapeHtml(title)}</h2>
          </div>
        </div>
        <div class="sheet-body" style="gap:16px;">
          <p style="font-size:0.93rem;line-height:1.8;color:var(--text-secondary);white-space:pre-line;">
            ${escapeHtml(message)}
          </p>
          <div style="display:flex;gap:10px;">
            <button type="button" class="btn btn-ghost" style="flex:1;" id="btn-saad-confirm-cancel">
              <span>${escapeHtml(cancelLabel)}</span>
            </button>
            <button type="button" class="btn ${danger ? "btn-primary" : "btn-dark"}" style="flex:1;" id="btn-saad-confirm-ok">
              <span>${escapeHtml(confirmLabel)}</span>
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    refreshIcons(overlay);

    const backId = `confirm_dialog_${Date.now()}`;
    let settled = false;

    const finish = (accepted) => {
      if (settled) return;
      settled = true;
      BackButton.remove(backId);
      overlay.remove();
      resolve(Boolean(accepted));
    };

    overlay.querySelector("#btn-saad-confirm-cancel")?.addEventListener("click", () => finish(false));
    overlay.querySelector("#btn-saad-confirm-ok")?.addEventListener("click", () => {
      haptic("light");
      finish(true);
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) finish(false);
    });

    BackButton.push(backId, () => {
      finish(false);
      return true;
    });
  });
}
if (typeof window !== "undefined") window.confirmAction = confirmAction;

// الضغط على شارة التوثيق الحمراء في أي مكان يفتح نافذة تعريفية بالتوثيق ومزاياه
export function openVerifiedInfoSheet() {
  openSheet({
    title: "شارة المؤلف الموثّق",
    icon: "badge-check",
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:10px;font-size:0.9rem;line-height:1.8;">
        <p style="margin:0;">هذه الشارة الحمراء تعني أن صاحب الحساب <strong>مؤلف موثّق لدى دار صفقات كتابية</strong>: هويته مؤكدة من إدارة الدار، وحسابه مرتبط رسمياً بصفحة مؤلفه وأعماله، فتثق أن ما يصدر عنه صادر عن المؤلف نفسه لا عن منتحل.</p>
        <p style="margin:0;"><strong>مزايا التوثيق للمؤلف:</strong></p>
        <ul style="margin:0;padding-inline-start:20px;">
          <li>شارة توثيق بجانب اسمك في كل مكان بالتطبيق والموقع.</li>
          <li>بوابة «أعمالي» لمتابعة أعمالك وإحصائياتها ونشر مقتطفاتك في «نبض الكتّاب».</li>
          <li>الرد على قرّائك بشارة مؤلف موثّق في نقاشات كتبك.</li>
          <li>ثقة أكبر لدى القرّاء بأن الحساب حسابك الرسمي.</li>
        </ul>
        <p style="margin:0;"><strong>كيف توثّق حسابك؟</strong> إن كنت كاتباً لدى الدار، تواصل مع إدارة الدار شخصياً واطلب توثيق حسابك؛ تتحقق الإدارة من هويتك وتربط حسابك بصفحة مؤلفك، ثم تظهر الشارة مباشرة.</p>
      </div>`
  });
}
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    if (e.target.closest(".verified-crimson, [data-verified-info]")) {
      e.preventDefault();
      e.stopPropagation();
      openVerifiedInfoSheet();
      return;
    }
    const statusBtn = e.target.closest("[data-book-status]");
    if (statusBtn) {
      e.preventDefault();
      e.stopPropagation();
      showToast(statusBtn.getAttribute("data-book-status"), "default", 2600);
    }
  }, true);
}

export function openSheet({ title = "", icon = "sparkles", bodyHtml = "", onClose = null } = {}) {
  if (!els.sheetRoot) return;
  haptic("light");

  els.sheetRoot.innerHTML = `
    <div class="sheet-panel" role="document">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="sheet-header">
        <div class="sheet-title-wrap">
          <span class="sheet-title-icon"><i data-lucide="${escapeHtml(icon)}"></i></span>
          <h2 class="sheet-title">${escapeHtml(title)}</h2>
        </div>
        <button type="button" class="search-icon-btn" id="btn-sheet-close" aria-label="إغلاق">
          <i data-lucide="x"></i>
        </button>
      </div>
      <div class="sheet-body" id="sheet-body-slot">${bodyHtml}</div>
    </div>
  `;

  els.sheetRoot.classList.remove("hidden");
  document.body.classList.add("no-scroll");
  refreshIcons(els.sheetRoot);

  const handleClose = () => {
    closeSheet();
    if (typeof onClose === "function") onClose();
  };

  els.sheetRoot.querySelector("#btn-sheet-close")?.addEventListener("click", handleClose);
  els.sheetRoot.onclick = (e) => {
    if (e.target === els.sheetRoot) handleClose();
  };

  BackButton.push("active_sheet", () => {
    handleClose();
    return true;
  });

  return els.sheetRoot.querySelector("#sheet-body-slot");
}

export function closeSheet() {
  if (!els.sheetRoot || els.sheetRoot.classList.contains("hidden")) return;
  els.sheetRoot.classList.add("hidden");
  els.sheetRoot.innerHTML = "";
  if (!ReaderEngine.isOpen()) {
    document.body.classList.remove("no-scroll");
  }
  BackButton.remove("active_sheet");
}

export function formatGreeting() {
  const hour = new Date().getHours();
  const lang = (window.SaadI18n && window.SaadI18n.lang && window.SaadI18n.lang()) || "ar";
  const period = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : hour >= 17 && hour < 22 ? "evening" : hour >= 22 || hour < 1 ? "night" : "late";
  const phrases = {
    ar: { morning: ["مرحباً", "صباح الخير", "صباح النور", "أهلاً بك"], afternoon: ["مرحباً", "نهارك سعيد", "أهلاً بك", "طاب يومك"], evening: ["مرحباً", "مساء الخير", "مساء النور", "أهلاً بك"], night: ["مرحباً", "مساء الخير", "ليلة هادئة", "أهلاً بك"], late: ["مرحباً", "ليلة هادئة", "أهلاً بك", "سهرة طيبة"] },
    en: { morning: ["Hello", "Good morning", "Morning", "Welcome"], afternoon: ["Hello", "Good afternoon", "Welcome", "Have a good day"], evening: ["Hello", "Good evening", "Welcome", "Evening"], night: ["Hello", "Good evening", "Welcome", "Have a calm night"], late: ["Hello", "Welcome", "Have a calm night", "Still up?"] },
    tr: { morning: ["Merhaba", "Günaydın", "Hoş geldiniz", "Sabahınız güzel olsun"], afternoon: ["Merhaba", "İyi günler", "Hoş geldiniz", "Gününüz güzel olsun"], evening: ["Merhaba", "İyi akşamlar", "Hoş geldiniz", "Akşamınız güzel olsun"], night: ["Merhaba", "İyi akşamlar", "Hoş geldiniz", "Sakin bir gece dileriz"], late: ["Merhaba", "Hoş geldiniz", "Sakin bir gece dileriz", "İyi geceler"] }
  };
  const list = (phrases[lang] || phrases.ar)[period];
  let idx = Math.floor(Math.random() * list.length);
  try {
    const key = "saad-greeting-last";
    const last = localStorage.getItem(key);
    if (list.length > 1 && String(idx) === last) idx = (idx + 1) % list.length;
    localStorage.setItem(key, String(idx));
  } catch (_) {}
  const phrase = list[idx];
  if (!Store.user) return phrase;
  const firstName = (getUserDisplayName() || "").split(/\s+/)[0];
  return firstName ? `${phrase}، ${firstName}` : phrase;
}

export function renderSkeletonGrid(count = 4) {
  return `
    <div class="books-grid">
      ${Array.from({ length: count })
        .map(
          () => `
        <div class="book-card" aria-hidden="true">
          <div class="book-cover-stage skeleton"></div>
          <div class="book-card-body">
            <div class="skeleton" style="height:16px;width:82%;"></div>
            <div class="skeleton" style="height:13px;width:56%;"></div>
          </div>
        </div>
      `
        )
        .join("")}
    </div>
  `;
}

export function renderBookCardHtml(book, { mode = "grid", showProgress = false } = {}) {
  const cover = getBookCoverUrl(book);
  const isFav = Store.favorites.includes(book.id);
  const prog = Store.readingProgress[book.id];
  const pct = Math.min(100, Math.max(0, Math.round(Number(prog?.percent || 0))));

  return `
    <article class="book-card ${mode === "list" ? "list-mode" : ""}" data-open-book="${escapeHtml(book.id)}">
      <div class="book-cover-stage">
        ${
          cover
            ? `<img class="book-cover-img" src="${escapeHtml(cover)}" alt="${escapeHtml(book.title)}" loading="lazy" decoding="async" />`
            : `<div class="book-cover-img quick-peek-fallback">${escapeHtml(book.title)}</div>`
        }
        <span class="book-cover-spine" aria-hidden="true"></span>
        <div class="book-cover-actions">
          ${mode !== "list" ? bookStatusButtonHtml(book) : ""}
          <button type="button" class="book-fav-floating ${isFav ? "is-fav" : ""}" data-toggle-fav="${escapeHtml(book.id)}" aria-label="المفضلة"><i data-lucide="heart"></i></button>
        </div>
      </div>
      <div class="book-card-body">
        <h3 class="book-card-title dir-auto">${escapeHtml(book.title)}</h3>
        <button
          type="button"
          class="book-card-author"
          data-open-author="${escapeHtml(book.authorId || book.authorName)}"
        >
          <span>${escapeHtml(book.authorName)}</span>
          ${isBookAuthorVerified(book) ? verifiedBadgeHtml() : ""}
        </button>
        ${
          showProgress && pct > 0
            ? `
          <div style="margin-top:6px;">
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
        `
            : ""
        }
        <div class="book-card-meta">
          <span>${escapeHtml(book.category || "إصدار")}</span>
          ${
            book.ratingAvg > 0
              ? `
            <span class="rating-inline">
              <i data-lucide="star"></i>
              <span>${escapeHtml(book.ratingAvg.toFixed(1))}</span>
            </span>
          `
              : book.pagesCount > 0
              ? `<span>${escapeHtml(book.pagesCount)} صفحة</span>`
              : ""
          }
        </div>
      </div>
    </article>
  `;
}

/* ============================================================================
 * 3. الكبسولة السفلية المتحولة (3 تبويبات صافية أو شريط سياقي)
 * ========================================================================== */

export function renderMorphingDock(items = [], { activeId = "", hidden = false } = {}) {
  if (!els.dock) return;
  els.dock.classList.toggle("dock-hidden", Boolean(hidden));
  if (hidden) return;

  els.dock.innerHTML = items
    .map((item) => {
      const isActive = item.id === activeId;
      const toneClass = item.tone === "primary" ? "dock-primary" : item.tone === "dark" ? "dock-dark" : "";
      const showLabel = Boolean(item.showLabel); // أيقونات فقط: الاسم لا يظهر عند الضغط (أحمد 2026-12-22)
      return `
        <button
          type="button"
          class="dock-item ${isActive ? "active" : ""} ${toneClass} ${showLabel ? "" : "icon-only"}"
          data-dock-id="${escapeHtml(item.id)}"
          aria-label="${escapeHtml(item.label || item.id)}"
        >
          ${item.avatarUrl ? `<img class="dock-avatar-img" src="${escapeHtml(item.avatarUrl)}" alt="" decoding="async" onerror="this.remove()" />` : ""}
          <i data-lucide="${escapeHtml(item.icon)}" ${item.avatarUrl ? 'class="dock-avatar-fallback"' : ""}></i>
          ${showLabel && item.label ? `<span class="dock-item-label">${escapeHtml(item.label)}</span>` : ""}
          ${item.badge ? `<span class="dock-badge">${escapeHtml(item.badge)}</span>` : ""}
        </button>
      `;
    })
    .join("");

  refreshIcons(els.dock);

  els.dock.querySelectorAll("[data-dock-id]").forEach((btn) => {
    const id = btn.getAttribute("data-dock-id");
    const target = items.find((x) => x.id === id);
    if (target && typeof target.onClick === "function") {
      btn.addEventListener("click", () => {
        haptic("light");
        target.onClick();
      });
    }
  });
  // إعادة ربط زر المساعد في نفس الإطار لمنع قفزة عرض الشريط السفلي بعد كل رسم
  if (typeof window.__saSyncDockNow === "function") window.__saSyncDockNow();
}

export function restoreMainDock(activeTab = currentRouteKey) {
  const kids = isKidsModeActive();
  const items = [
    {
      id: "discover",
      icon: "compass",
      label: "اكتشف",
      onClick: () => navigate("discover")
    },
    {
      id: "library",
      icon: "library-big",
      label: "مكتبتي",
      onClick: () => navigate("library")
    }
  ];

  if (!kids) {
    items.push({
      id: "podcast",
      icon: "podcast",
      label: "بودكاست",
      onClick: () => navigate("podcast")
    });
  }
  // «مساحتي» خلف البودكاست يساراً (آخر الشريط في RTL): تنزيلات وملفات واقتباسات وتقدم
  items.push({
    id: "my-space",
    icon: "folder-open",
    label: "مساحتي",
    onClick: () => navigate("my-space")
  });
  items.push({
    id: "me",
    icon: "user-round",
    label: "أنا",
    avatarUrl: getUserAvatarUrl() || "",
    onClick: () => navigate("me")
  });

  renderMorphingDock(items, { activeId: activeTab, hidden: false });
}

export function setContextualDock(items) {
  renderMorphingDock(items, { hidden: false });
}

export function hideDock() {
  renderMorphingDock([], { hidden: true });
}

/* ============================================================================
 * 4. تسجيل الدخول الحقيقي (Google الأصلي + البريد الإلكتروني) والصفحات الرسمية
 * ========================================================================== */

let pendingLoginReason = "";
let loginReturnRoute = "discover";

/* Ahmed 2026-12-22: like Facebook/YouTube — an account is required
   from the first entry, with explicit acceptance of the terms of use
   and privacy policy. No guest entry, no browsing without an account.
   A saved session (incl. the offline account cache) enters directly;
   bumping TERMS_VERSION re-asks acceptance on the next entry. */
const TERMS_VERSION = "2026-12-22-v1";
const TERMS_ACCEPTED_KEY = "saad_terms_accepted_version";
const GATE_LABELS = {
  ar: { welcome: "أهلاً بك في SAAD", sub: "مكتبتك وبودكاستك في مكان واحد. ادخل بحسابك لتكمل من حيث توقفت على كل أجهزتك.",
    agree: "أوافق على", terms: "شروط الاستخدام", and: "و", privacy: "سياسة الخصوصية",
    needAgree: "وافق على شروط الاستخدام وسياسة الخصوصية أولاً.",
    acceptContinue: "أوافق وأكمل", create: "إنشاء حساب جديد", signin: "عندي حساب — تسجيل الدخول", updated: "حدّثنا شروط الاستخدام وسياسة الخصوصية، وافق عليها لتكمل." },
  en: { welcome: "Welcome to SAAD", sub: "Your library and podcasts in one place. Sign in to continue where you left off on all your devices.",
    agree: "I agree to the", terms: "Terms of Use", and: "and", privacy: "Privacy Policy",
    needAgree: "Please agree to the Terms of Use and Privacy Policy first.",
    acceptContinue: "Agree and continue", create: "Create a new account", signin: "I have an account — sign in", updated: "We updated our Terms of Use and Privacy Policy — please agree to continue." },
  tr: { welcome: "SAAD'a hoş geldiniz", sub: "Kütüphaneniz ve podcast'leriniz tek yerde. Tüm cihazlarınızda kaldığınız yerden devam etmek için giriş yapın.",
    agree: "Kabul ediyorum:", terms: "Kullanım Şartları", and: "ve", privacy: "Gizlilik Politikası",
    needAgree: "Önce Kullanım Şartları ve Gizlilik Politikasını kabul edin.",
    acceptContinue: "Kabul et ve devam et", create: "Yeni hesap oluştur", signin: "Hesabım var — giriş yap", updated: "Kullanım Şartları ve Gizlilik Politikamızı güncelledik — devam etmek için kabul edin." }
};
function gateLabels() {
  let lang = "ar";
  try { lang = window.SaadI18n?.lang?.() || document.documentElement.lang || localStorage.getItem("saad-lang") || "ar"; } catch (_) {}
  return GATE_LABELS[lang] || GATE_LABELS.ar;
}
function termsAccepted() {
  try { return localStorage.getItem(TERMS_ACCEPTED_KEY) === TERMS_VERSION; } catch (_) { return false; }
}
function acceptTerms() {
  try { localStorage.setItem(TERMS_ACCEPTED_KEY, TERMS_VERSION); } catch (_) {}
}
/* Ahmed 2026-12-22: an email/password account must prove the email is
   real (confirmation link) before the app and its content open. The
   link was already sent at registration but nothing enforced it, so a
   fresh account walked straight in. Google accounts arrive verified
   by Google; passkey sign-in only exists for already-verified owners. */
function emailVerificationPending() {
  const u = Store.user;
  if (!u?.uid || u.emailVerified === true) return false;
  const providers = (u.providerData || []).map((p) => p?.providerId);
  return providers.includes("password") && !providers.includes("google.com");
}
function entryGateNeeded() {
  return !Store.user?.uid || !termsAccepted() || emailVerificationPending();
}

export function promptLogin(reason = "سجّل دخولك لمزامنة قراءاتك واشتراكاتك عبر جميع أجهزتك.") {
  pendingLoginReason = reason;
  const cur = parseRoute();
  if (cur.page !== "login") loginReturnRoute = cur.full || "discover";
  navigate("login");
}

function finishLogin() {
  const back = loginReturnRoute && loginReturnRoute !== "login" ? loginReturnRoute : "discover";
  pendingLoginReason = "";
  navigate(back, { replace: true });
}

export function renderLoginPage(container) {
  const g = gateLabels();
  const signedIn = Boolean(Store.user?.uid);
  const verifyPending = emailVerificationPending();
  const reason = verifyPending
    ? `أرسلنا رابط تأكيد إلى ${Store.user?.email || "بريدك"}. افتحه لتأكيد أن البريد حقيقي، ثم عد واضغط «أكّدت، تحقق الآن». لن يفتح التطبيق قبل التأكيد.`
    : signedIn ? g.updated
    : pendingLoginReason || g.sub;
  container.innerHTML = `
    <section class="auth-page${verifyPending ? " is-verify-pending" : ""}" data-auth-page="1">
      <header class="auth-page-head">
        <img class="auth-page-logo" src="https://api.safaqatkitabiya.com/public/brand/1797766143408_ad3f2a06_251.png" alt="دار صفقات كتابية" decoding="async" />
        <h1 class="auth-page-title">${escapeHtml(verifyPending ? "أكّد بريدك الإلكتروني" : signedIn ? "الدخول إلى حسابك" : g.welcome)}</h1>
        <p class="auth-page-reason">${escapeHtml(reason)}</p>
      </header>

      ${verifyPending ? `
      <div class="auth-verify-panel">
        <button type="button" id="btn-auth-verify-check" class="btn btn-primary btn-lg btn-block">
          <i data-lucide="mail-check"></i><span>أكّدت، تحقق الآن</span>
        </button>
        <button type="button" id="btn-auth-verify-resend" class="btn btn-lg btn-block auth-passkey-btn">
          <i data-lucide="send"></i><span>إعادة إرسال رابط التأكيد</span>
        </button>
        <p class="auth-passkey-hint" id="auth-verify-hint">إن لم يصلك الرابط راجع مجلد الرسائل غير المرغوبة. إعادة الإرسال متاحة كل دقيقة.</p>
        <button type="button" id="btn-auth-verify-logout" class="footer-link-btn auth-reset-btn">تسجيل الخروج واستخدام بريد آخر</button>
      </div>` : ""}
      <label class="auth-terms-row" for="auth-terms-check">
        <input type="checkbox" id="auth-terms-check" />
        <span>${escapeHtml(g.agree)}
          <button type="button" class="footer-link-btn auth-terms-link" data-open-terms="terms">${escapeHtml(g.terms)}</button>
          ${escapeHtml(g.and)}
          <button type="button" class="footer-link-btn auth-terms-link" data-open-terms="privacy">${escapeHtml(g.privacy)}</button>
        </span>
      </label>
      <p class="auth-terms-error hidden" id="auth-terms-error" role="alert" aria-live="polite"></p>
      ${signedIn ? `
      <button type="button" id="btn-auth-accept-terms" class="btn btn-primary btn-lg btn-block">
        <i data-lucide="check"></i>
        <span>${escapeHtml(g.acceptContinue)}</span>
      </button>` : ""}

      ${signedIn ? "" : `<div class="auth-entry-options">
        <button type="button" class="btn btn-primary btn-lg auth-entry-option" data-entry-mode="register">
          <i data-lucide="user-round-plus"></i><span>${escapeHtml(g.create)}</span>
        </button>
        <button type="button" class="btn btn-lg auth-entry-option auth-entry-signin" data-entry-mode="login">
          <i data-lucide="log-in"></i><span>${escapeHtml(g.signin)}</span>
        </button>
      </div>`}
      <button type="button" id="btn-auth-google" class="btn btn-primary btn-lg btn-block auth-google-btn${signedIn ? " hidden" : ""}">
        <i data-lucide="log-in"></i>
        <span>المتابعة عبر حساب Google</span>
      </button>

      <button type="button" id="btn-auth-passkey" class="btn btn-lg btn-block auth-passkey-btn${signedIn ? " hidden" : ""}">
        <i data-lucide="fingerprint"></i>
        <span>الدخول بمفتاح مرور</span>
      </button>
      <p class="auth-passkey-hint${signedIn ? " hidden" : ""}">بصمتك أو وجهك عبر Google أو محفظة Galaxy أو Apple بحسب جهازك، إن سبق أن سجّلت مفتاح مرور من إعدادات الأمان.</p>

      <div class="auth-divider${signedIn ? " hidden" : ""}">
        <span class="auth-divider-line"></span>
        <span>أو عبر البريد الإلكتروني</span>
        <span class="auth-divider-line"></span>
      </div>

      <div class="auth-mode-switch${signedIn ? " hidden" : ""}" role="tablist">
        <button type="button" class="auth-mode-btn active" data-auth-mode="login">تسجيل الدخول</button>
        <button type="button" class="auth-mode-btn" data-auth-mode="register">حساب جديد</button>
      </div>

      <form id="form-email-auth" class="auth-form${signedIn ? " hidden" : ""}">
        <div class="field-group hidden" id="auth-name-wrap">
          <label class="field-label" for="auth-name">الاسم</label>
          <input type="text" id="auth-name" class="field-input" placeholder="اكتب اسمك الكامل" autocomplete="name" />
        </div>
        <div class="field-group">
          <label class="field-label" for="auth-email">البريد الإلكتروني</label>
          <input type="email" id="auth-email" class="field-input" placeholder="name@example.com" dir="ltr" required autocomplete="email" />
        </div>
        <div class="field-group">
          <label class="field-label" for="auth-pass">كلمة المرور</label>
          <input type="password" id="auth-pass" class="field-input" placeholder="••••••••" dir="ltr" required minlength="6" autocomplete="current-password" />
        </div>
        <button type="submit" id="btn-auth-email-submit" class="btn btn-block auth-submit-btn">
          <i data-lucide="arrow-left"></i>
          <span>دخول بالبريد</span>
        </button>
        <button type="button" id="btn-auth-reset" class="footer-link-btn auth-reset-btn">
          نسيت كلمة المرور؟
        </button>
      </form>
    </section>
  `;
  refreshIcons(container);

  if (verifyPending) {
    const hint = container.querySelector("#auth-verify-hint");
    container.querySelector("#btn-auth-verify-check")?.addEventListener("click", (e) => {
      runButtonAction(e.currentTarget, async () => {
        try {
          await auth.currentUser?.reload();
          if (auth.currentUser?.emailVerified) {
            showToast("تم تأكيد بريدك، أهلاً بك في SAAD.", "success");
            location.reload();
            return true;
          }
          if (hint) hint.textContent = "لم يصلنا التأكيد بعد. افتح رابط التأكيد في بريدك ثم حاول مجدداً.";
          return false;
        } catch (_) {
          if (hint) hint.textContent = "تعذر التحقق الآن؛ تأكد من الإنترنت وحاول مجدداً.";
          return false;
        }
      }, { loadingText: "جارٍ التحقق..." });
    });
    container.querySelector("#btn-auth-verify-resend")?.addEventListener("click", (e) => {
      const last = Number(localStorage.getItem("saad_verify_resend_at") || 0);
      const waitSec = Math.ceil((last + 60000 - Date.now()) / 1000);
      if (waitSec > 0) {
        if (hint) hint.textContent = `انتظر ${waitSec} ثانية قبل إعادة الإرسال.`;
        return;
      }
      runButtonAction(e.currentTarget, async () => {
        try {
          const { resendVerificationEmail } = await import("./firebase-config.js");
          await resendVerificationEmail();
          localStorage.setItem("saad_verify_resend_at", String(Date.now()));
          if (hint) hint.textContent = "أُرسل رابط تأكيد جديد إلى بريدك.";
          return true;
        } catch (err) {
          if (hint) hint.textContent = err?.code === "auth/too-many-requests"
            ? "طلبات كثيرة؛ انتظر قليلاً ثم حاول مجدداً."
            : "تعذر إعادة الإرسال الآن؛ حاول مجدداً.";
          return false;
        }
      }, { loadingText: "جارٍ الإرسال..." });
    });
    container.querySelector("#btn-auth-verify-logout")?.addEventListener("click", async () => {
      const { logoutUser } = await import("./firebase-config.js");
      await logoutUser().catch(() => {});
      location.hash = "#login";
      location.reload();
    });
  }

  let mode = "login";
  const nameWrap = container.querySelector("#auth-name-wrap");
  const submitBtn = container.querySelector("#btn-auth-email-submit");
  const resetBtn = container.querySelector("#btn-auth-reset");

  const termsCheck = container.querySelector("#auth-terms-check");
  const termsCard = container.querySelector(".auth-terms-row");
  const termsError = container.querySelector("#auth-terms-error");
  // Gemini Neon spec: entry buttons look disabled until consent; tapping
  // them shakes the consent card and shows an error line instead.
  const syncConsentState = () => {
    const ok = Boolean(termsCheck?.checked);
    container.querySelectorAll("[data-entry-mode], #btn-auth-google, #btn-auth-passkey, #btn-auth-accept-terms, #btn-auth-email-submit")
      .forEach((b) => { b.classList.toggle("is-awaiting-consent", !ok); b.setAttribute("aria-disabled", String(!ok)); });
    termsCard?.classList.toggle("is-consented", ok);
    if (ok && termsError) { termsError.textContent = ""; termsError.classList.add("hidden"); }
  };
  const requireTerms = () => {
    if (termsCheck?.checked) return true;
    if (termsError) { termsError.textContent = g.needAgree; termsError.classList.remove("hidden"); }
    if (termsCard) {
      termsCard.classList.remove("is-shaking");
      void termsCard.offsetWidth; // restart the shake animation
      termsCard.classList.add("is-shaking");
      termsCard.addEventListener("animationend", () => termsCard.classList.remove("is-shaking"), { once: true });
    }
    termsCheck?.focus({ preventScroll: true });
    return false;
  };
  termsCheck?.addEventListener("change", syncConsentState);
  syncConsentState();
  container.querySelectorAll("[data-open-terms]").forEach((b) =>
    b.addEventListener("click", (e) => { e.preventDefault(); openOfficialPage(b.dataset.openTerms); }));
  container.querySelector("#btn-auth-accept-terms")?.addEventListener("click", () => {
    if (!requireTerms()) return;
    acceptTerms();
    finishLogin();
  });

  const setAuthMode = (next) => {
    mode = next;
    container.querySelectorAll("[data-auth-mode]").forEach((c) => c.classList.toggle("active", c.getAttribute("data-auth-mode") === mode));
    container.querySelectorAll("[data-entry-mode]").forEach((c) => c.classList.toggle("is-chosen", c.getAttribute("data-entry-mode") === mode));
    nameWrap.classList.toggle("hidden", mode !== "register");
    resetBtn.classList.toggle("hidden", mode === "register");
    submitBtn.querySelector("span").textContent = mode === "register" ? "إنشاء الحساب" : "دخول بالبريد";
    container.querySelector("#auth-pass")?.setAttribute("autocomplete", mode === "register" ? "new-password" : "current-password");
  };
  container.querySelectorAll("[data-auth-mode]").forEach((chip) =>
    chip.addEventListener("click", () => setAuthMode(chip.getAttribute("data-auth-mode"))));
  container.querySelectorAll("[data-entry-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
      if (!requireTerms()) return;
      setAuthMode(btn.getAttribute("data-entry-mode"));
      container.querySelector("#auth-email")?.focus({ preventScroll: false });
    }));
  setAuthMode("login");

  container.querySelector("#btn-auth-google")?.addEventListener("click", (e) => {
    if (!requireTerms()) return;
    const btn = e.currentTarget;
    runButtonAction(btn, async () => {
      try {
        await loginWithGoogle();
        acceptTerms();
        showToast("حيّاك الله! تم تسجيل الدخول بنجاح.", "success");
        finishLogin();
        return true;
      } catch (err) {
        if (err?.code === "auth/unauthorized-domain") {
          showToast("دخول Google لا يعمل من رابط المعاينة؛ نفتح الدخول الرسمي، أو ادخل بالبريد هنا.", "warning");
          window.open(err.officialLoginUrl || "https://app.safaqatkitabiya.com/app/#login", "_blank", "noopener");
        } else if (err?.code !== "auth/popup-closed-by-user") {
          showToast("تعذر إتمام تسجيل الدخول حالياً، حاول مرة أخرى.", "danger");
        }
        return false;
      }
    }, { loadingText: "جارٍ الدخول..." });
  });

  container.querySelector("#btn-auth-passkey")?.addEventListener("click", (e) => {
    if (!requireTerms()) return;
    const btn = e.currentTarget;
    runButtonAction(btn, async () => {
      try {
        const { passkeyLogin } = await import("./passkey-login.js");
        const customToken = await passkeyLogin();
        await signInWithPasskeyToken(customToken);
        acceptTerms();
        showToast("أهلاً بعودتك! تم الدخول بمفتاح المرور.", "success");
        finishLogin();
        return true;
      } catch (err) {
        if (err?.name !== "NotAllowedError") {
          showToast(err?.message || "تعذر الدخول بمفتاح المرور؛ جرّب Google أو البريد.", "danger");
        }
        return false;
      }
    }, { loadingText: "جارٍ التحقق..." });
  });

  container.querySelector("#form-email-auth")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!requireTerms()) return;
    const email = container.querySelector("#auth-email").value.trim();
    const pass = container.querySelector("#auth-pass").value;
    const name = container.querySelector("#auth-name").value.trim();
    runButtonAction(submitBtn, async () => {
      try {
        if (mode === "register") {
          await registerWithEmail(name, email, pass);
          acceptTerms();
          showToast("أُنشئ حسابك. أكّد بريدك من رابط التأكيد ليفتح التطبيق.", "success");
          renderLoginPage(container);
          return true;
        } else {
          await loginWithEmail(email, pass);
          showToast("أهلاً بعودتك! تم تسجيل الدخول.", "success");
        }
        acceptTerms();
        finishLogin();
        return true;
      } catch (err) {
        const code = err?.code || "";
        const msg =
          code === "auth/invalid-credential" || code === "auth/wrong-password"
            ? "البريد الإلكتروني أو كلمة المرور غير صحيحة."
            : code === "auth/email-already-in-use"
            ? "هذا البريد مسجّل مسبقاً، جرّب تسجيل الدخول."
            : code === "auth/weak-password"
            ? "كلمة المرور قصيرة، يرجى اختيار 6 أحرف على الأقل."
            : "تعذر إتمام الطلب حالياً، تحقق من البيانات وحاول مجدداً.";
        showToast(msg, "danger");
        return false;
      }
    }, { loadingText: mode === "register" ? "جارٍ إنشاء الحساب..." : "جارٍ الدخول..." });
  });

  resetBtn?.addEventListener("click", () => {
    const email = container.querySelector("#auth-email").value.trim();
    if (!email) {
      showToast("اكتب بريدك الإلكتروني أولاً لإرسال رابط الاستعادة.", "warning");
      return;
    }
    runButtonAction(resetBtn, async () => {
      try {
        await resetPassword(email);
        showToast("أرسلنا رابط استعادة كلمة المرور إلى بريدك.", "success");
        return true;
      } catch (_) {
        showToast("تعذر إرسال رابط الاستعادة، تأكد من صحة البريد.", "danger");
        return false;
      }
    }, { loadingText: "جارٍ الإرسال..." });
  });
}

export async function openOfficialPage(pageId) {
  const fallbackTitles = {
    about: "عن دار صفقات كتابية وتطبيق SAAD",
    privacy: "سياسة الخصوصية",
    terms: "شروط الاستخدام وحقوق الملكية",
    shipping: "سياسة التوزيع والخدمات"
  };

  const slot = openSheet({
    title: fallbackTitles[pageId] || "صفحة رسمية",
    icon: "file-text",
    bodyHtml: `
      <div class="skeleton sfq-skeleton" data-sfq-pilot="skeleton-official-page" style="height:18px;width:70%;"></div>
      <div class="skeleton sfq-skeleton" data-sfq-pilot="skeleton-official-page" style="height:14px;width:100%;"></div>
      <div class="skeleton sfq-skeleton" data-sfq-pilot="skeleton-official-page" style="height:14px;width:92%;"></div>
      <div class="skeleton sfq-skeleton" data-sfq-pilot="skeleton-official-page" style="height:14px;width:85%;"></div>
    `
  });

  const data = await fetchOfficialPage(pageId);
  if (!slot) return;

  const titleEl = els.sheetRoot.querySelector(".sheet-title");
  if (titleEl && data?.title) titleEl.textContent = data.title;

  const publicLinks =
    pageId === "privacy"
      ? `<p style="margin-top:14px;line-height:1.9;">
           <a href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener">سياسة الخصوصية على موقعنا</a>
           ·
           <a href="${DELETE_ACCOUNT_URL}" target="_blank" rel="noopener">صفحة حذف الحساب والبيانات</a>
         </p>`
      : "";
  slot.innerHTML = `
    <div style="white-space:pre-line;line-height:1.95;font-size:0.93rem;color:var(--text-secondary);">
      ${escapeHtml(data?.content || "جاري تحديث محتوى هذه الصفحة من إدارة دار صفقات كتابية.")}
    </div>
    ${publicLinks}
  `;
}

/* ============================================================================
 * 5. حارس حماية القارئ السحابي الحصري (FLAG_SECURE للكتب السحابية فقط بلا ثغرات)
 * ========================================================================== */

function isLocalReaderRequest(opts) {
  if (!opts || typeof opts !== "object") return false;
  if (opts.isLocal === true || opts.localBook || opts.localBookId) return true;
  const id = String(opts.bookId || opts.book?.id || "");
  return id.startsWith("local_");
}

function getCurrentThemeColor() {
  return document.documentElement.dataset.sfqTheme === "light" ? "#C4324B" : "#140E10";
}

function syncSaadThemeButton(theme) {
  const btn = els.btnTheme || document.getElementById("btn-saad-theme");
  if (!btn) return;
  const isDark = theme !== "light";
  btn.setAttribute("aria-pressed", String(isDark));
  btn.setAttribute("aria-label", isDark ? "التبديل إلى الوضع الفاتح الورقي" : "التبديل إلى الوضع الداكن الدافئ");
  btn.title = isDark ? "الوضع الفاتح الورقي" : "الوضع الداكن الدافئ";
  btn.innerHTML = `<i data-lucide="${isDark ? "sun" : "moon"}"></i>`;
  refreshIcons(btn);
}

function toggleSaadTheme() {
  const cur = document.documentElement.dataset.sfqTheme === "light" ? "light" : "dark";
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.sfqSurface = "saad";
  document.documentElement.dataset.sfqTheme = next;
  try { localStorage.setItem("saad_theme_v1", next); } catch (_) {}
  const color = next === "dark" ? "#140E10" : "#C4324B";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  ScreenControl.configureStatusBar({ color, darkIcons: false }).catch(() => {});
  syncSaadThemeButton(next);
  document.querySelectorAll("[data-app-theme]").forEach((el) => {
    const active = el.getAttribute("data-app-theme") === next;
    el.classList.toggle("active", active);
    el.setAttribute("aria-checked", String(active));
  });
  updatePreferences({ appTheme: next }).catch(() => {});
  window.dispatchEvent(new CustomEvent("saad:theme-changed", { detail: { theme: next } }));
  haptic("light");
}

function initAppTheme() {
  let theme = "dark";
  try {
    const saved = localStorage.getItem("saad_theme_v1");
    if (saved === "auto") theme = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
    else if (saved === "light" || saved === "dark") theme = saved;
    else if (Store.prefs?.appTheme === "light") theme = "light";
  } catch (_) {}
  document.documentElement.dataset.sfqSurface = "saad";
  document.documentElement.dataset.sfqTheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  const color = theme === "dark" ? "#140E10" : "#C4324B";
  if (meta) meta.setAttribute("content", color);
  syncSaadThemeButton(theme);
  return color;
}

function initReaderSecurityGuard() {
  if (!els.readerRoot || readerSecurityObserver) return;

  readerSecurityObserver = new MutationObserver(() => {
    const hidden = els.readerRoot.classList.contains("hidden");
    const open = typeof ReaderEngine?.isOpen === "function" ? ReaderEngine.isOpen() : !hidden;

    if (hidden && !open && ScreenControl.isScreenshotProtected()) {
      // تفريغ محتوى القارئ السحابي بالكامل قبل رفع حماية FLAG_SECURE
      if (els.readerRoot.innerHTML.trim() !== "") {
        els.readerRoot.innerHTML = "";
      }
      requestAnimationFrame(() => {
        if (els.readerRoot.classList.contains("hidden") && !ReaderEngine.isOpen()) {
          ScreenControl.setScreenshotProtection(false).catch(() => {});
          ScreenControl.configureStatusBar({ color: getCurrentThemeColor(), darkIcons: document.documentElement.dataset.sfqTheme === "light" }).catch(() => {});
        }
      });
    }
  });

  readerSecurityObserver.observe(els.readerRoot, {
    attributes: true,
    attributeFilter: ["class"]
  });
}

/* ============================================================================
 * 6. استقبال ملفات PDF/EPUB/TXT من الواتساب ومدير الملفات في الهاتف
 * ========================================================================== */

async function handleIncomingExternalFile(file) {
  if (!file) return;
  const rawName = String(file.name || `document_${Date.now()}.pdf`);
  const lower = rawName.toLowerCase();
  const mime = String(file.type || "").toLowerCase();

  let format = "pdf";
  if (lower.endsWith(".epub") || mime.includes("epub")) format = "epub";
  else if (lower.endsWith(".txt") || mime.startsWith("text/")) format = "txt";
  else if (!lower.endsWith(".pdf") && !mime.includes("pdf")) {
    showToast("الصيغ المدعومة حالياً هي PDF وEPUB وTXT.", "warning");
    return;
  }

  const cleanTitle = rawName
    .replace(/\.(pdf|epub|txt)$/i, "")
    .replace(/[_-]+/g, " ")
    .trim() || "مستند مستورد";

  try {
    showToast(`جاري استيراد «${cleanTitle}» إلى مكتبتك المحلية...`, "default", 2400);

    let savedRecord = null;
    if (typeof Engines.library?.importFileRecord === "function") {
      savedRecord = await Engines.library.importFileRecord(file);
    } else {
      savedRecord = await LocalVault.saveLocalBook({
        title: cleanTitle,
        authorName: "ملف مستورد من الجهاز",
        category: "ملفات محلية",
        series: "",
        notes: "",
        tags: [],
        format,
        fileName: rawName,
        mimeType: file.type || (format === "epub" ? "application/epub+zip" : format === "txt" ? "text/plain" : "application/pdf"),
        sizeBytes: file.size || 0,
        fileBlob: file,
        coverDataUrl: ""
      });
    }

    if (!savedRecord?.id) return;
    haptic("success");
    navigate(`local-book/${encodeURIComponent(savedRecord.id)}`);

    const ctx = getAppContext();
    await ctx.openReader({
      isLocal: true,
      localBook: savedRecord,
      localBookId: savedRecord.id,
      bookId: savedRecord.id,
      title: savedRecord.title,
      authorName: savedRecord.authorName,
      format: savedRecord.format
    });
  } catch (err) {
    showToast(err?.message || "تعذر فتح الملف المستورد حالياً.", "danger");
  }
}

/* ============================================================================
 * 7. تطبيق الهوية البصرية الحية (الشعار الموحّد، البانر، التذييل، حالة الاتصال)
 * ========================================================================== */

function applyAppChrome() {
  const siteName = Store.labels?.siteName || "دار صفقات كتابية للنشر والتوزيع";
  const year = new Date().getFullYear();

  const OFFICIAL_LOGO = "https://api.safaqatkitabiya.com/public/brand/1797766143408_ad3f2a06_251.png";
  if (els.bannerLogoImg) {
    els.bannerLogoImg.alt = siteName;
    els.bannerLogoImg.classList.remove("hidden");
    els.bannerLogoImg.onerror = () => {
      if (els.bannerLogoImg.getAttribute("src") !== OFFICIAL_LOGO) els.bannerLogoImg.src = OFFICIAL_LOGO;
      els.bannerLogoImg.classList.remove("hidden");
    };
    const logoSrc = getBrandLogoUrl() || OFFICIAL_LOGO;
    if (els.bannerLogoImg.getAttribute("src") !== logoSrc) els.bannerLogoImg.src = logoSrc;
  }

  /* Ahmed 2026-12-22: no account button/avatar in the top banner —
     account lives only in the bottom dock "me" tab with his photo. */

  const bar = Store.settings?.announcementBar;
  const rawBarUrl = bar?.enabled && bar?.linkUrl ? safeHttpUrl(bar.linkUrl) : "";
  if (!announcementDismissed && bar?.enabled && bar?.text) {
    els.announcementText.textContent = bar.text;
    const internalHash = typeof bar.linkUrl === "string" && bar.linkUrl.startsWith("#") ? bar.linkUrl : "";
    els.announcementLink.href = rawBarUrl || internalHash || "#discover";
    if (rawBarUrl) {
      els.announcementLink.target = "_blank";
      els.announcementLink.rel = "noopener noreferrer";
    } else {
      els.announcementLink.removeAttribute("target");
      els.announcementLink.removeAttribute("rel");
    }
    els.announcementBar.classList.remove("hidden");
  } else {
    els.announcementBar.classList.add("hidden");
  }

  const dev = Store.branding?.developerCredit || {};
  if (dev.enabled && dev.name && els.devCreditWrap) {
    const safeDevUrl = safeHttpUrl(dev.url);
    const tag = safeDevUrl ? "a" : "div";
    const attrs = safeDevUrl ? `href="${escapeHtml(safeDevUrl)}" target="_blank" rel="noopener noreferrer"` : "";
    els.devCreditWrap.innerHTML = `
      <${tag} ${attrs} class="dev-credit-pill">
        <i data-lucide="code-2"></i>
        <span>${escapeHtml(dev.prefix || "تطوير")}</span>
        <strong>${escapeHtml(dev.name)}</strong>
      </${tag}>
    `;
    els.devCreditWrap.classList.remove("hidden");
    refreshIcons(els.devCreditWrap);
  } else {
    els.devCreditWrap?.classList.add("hidden");
  }

  if (els.footerCopy) {
    els.footerCopy.textContent = `© ${year} جميع الحقوق محفوظة لـ ${siteName}`;
  }

  if (isKidsModeActive() && Engines.podcast?.player?.currentEpisode) {
    Engines.podcast.player.stopAndDismiss();
  }

  updateConnectivityUI();
}

function updateConnectivityUI() {
  Store.online = navigator.onLine;
  els.offlineBanner?.classList.toggle("hidden", Store.online);
}

/* ============================================================================
 * 8. صفحة البحث الكاملة المستقلة (يتجاوز الهمزات والتشكيل والتاء المربوطة)
 * ========================================================================== */

const SAAD_SEARCH_STEP = 24;
const VALID_SAAD_FILTERS = new Set(["all", "book", "author", "podcast", "episode", "local"]);
const VALID_SAAD_SORTS = new Set(["relevance", "newest", "popularity", "title", "title-desc"]);
const VALID_SAAD_TIMES = new Set(["all", "today", "week", "month"]);
const SAAD_SEARCH_SETTINGS_KEY = "saad-search-settings";
function getSaadSearchSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAAD_SEARCH_SETTINGS_KEY) || "{}");
    return { showRecents: raw.showRecents !== false, showTrending: raw.showTrending !== false };
  } catch (_) {
    return { showRecents: true, showTrending: true };
  }
}
function saveSaadSearchSettings(next) {
  try { localStorage.setItem(SAAD_SEARCH_SETTINGS_KEY, JSON.stringify(next)); } catch (_) {}
}

const searchState = {
  filter: "all",
  sort: "relevance",
  freeOnly: false,
  offlineOnly: false,
  time: "all",
  limit: SAAD_SEARCH_STEP
};

function buildSaadSearchHash() {
  const params = new URLSearchParams();
  const q = els.searchInput?.value.trim() || "";
  if (q) params.set("q", q);
  if (searchState.filter !== "all") params.set("type", searchState.filter);
  if (searchState.sort !== "relevance") params.set("sort", searchState.sort);
  if (searchState.freeOnly) params.set("free", "1");
  if (searchState.offlineOnly) params.set("offline", "1");
  if (searchState.time !== "all") params.set("time", searchState.time);
  const qs = params.toString();
  return qs ? `search?${qs}` : "search";
}

function syncSaadSearchUrl() {
  if (parseRoute().page !== "search") return;
  const full = buildSaadSearchHash();
  const nextHash = `#${full}`;
  if (window.location.hash !== nextHash) {
    history.replaceState(null, "", nextHash);
  }
  currentRouteFull = full;
}

function isSaadSearchModified() {
  return (
    searchState.filter !== "all" ||
    searchState.sort !== "relevance" ||
    searchState.freeOnly ||
    searchState.offlineOnly ||
    searchState.time !== "all"
  );
}

function syncSaadSearchControlsUI(counts = null, showSubtools = false) {
  const kids = isKidsModeActive();
  const labels = {
    all: "الكل",
    book: "الكتب",
    author: "المؤلفون",
    podcast: "البودكاست",
    episode: "الحلقات",
    local: "مكتبتي"
  };
  if (kids && (searchState.filter === "author" || searchState.filter === "podcast" || searchState.filter === "episode")) {
    searchState.filter = "all";
  }
  document.querySelectorAll("[data-search-filter]").forEach((btn) => {
    const type = btn.getAttribute("data-search-filter");
    const hidden = kids && (type === "author" || type === "podcast" || type === "episode");
    btn.classList.toggle("hidden", hidden);
    const active = type === searchState.filter;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
    const count = counts && typeof counts[type] === "number" ? counts[type] : null;
    const label = labels[type] || type;
    btn.innerHTML = count !== null
      ? `<span>${escapeHtml(label)}</span><span class="search-chip-count tabular-nums">${count}</span>`
      : `<span>${escapeHtml(label)}</span>`;
  });

  const sortLabels = { relevance: "الأكثر صلة", newest: "الأحدث", popularity: "الأكثر قراءة", title: "أبجدياً (أ-ي)", "title-desc": "أبجدياً (ي-أ)" };
  const sortLabel = document.getElementById("search-sort-label");
  if (sortLabel) sortLabel.textContent = sortLabels[searchState.sort] || sortLabels.relevance;
  document.querySelectorAll("[data-search-sort]").forEach((opt) => {
    const active = opt.getAttribute("data-search-sort") === searchState.sort;
    opt.classList.toggle("is-active", active);
    opt.setAttribute("aria-selected", String(active));
  });

  const freeBtn = document.getElementById("btn-search-free");
  if (freeBtn) {
    freeBtn.classList.toggle("is-active", searchState.freeOnly);
    freeBtn.setAttribute("aria-pressed", String(searchState.freeOnly));
  }
  const offlineBtn = document.getElementById("btn-search-offline");
  if (offlineBtn) {
    offlineBtn.classList.toggle("is-active", searchState.offlineOnly);
    offlineBtn.setAttribute("aria-pressed", String(searchState.offlineOnly));
  }

  document.querySelectorAll("[data-search-time]").forEach((btn) => {
    const active = btn.getAttribute("data-search-time") === searchState.time;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const settings = getSaadSearchSettings();
  const recentsSwitch = document.getElementById("search-setting-recents");
  if (recentsSwitch) recentsSwitch.checked = settings.showRecents;
  const trendingSwitch = document.getElementById("search-setting-trending");
  if (trendingSwitch) trendingSwitch.checked = settings.showTrending;
  document.getElementById("search-subtools")?.classList.toggle("hidden", !showSubtools);
  document.getElementById("btn-search-reset")?.classList.toggle("hidden", !isSaadSearchModified());
}

function resetSaadSearchFilters() {
  searchState.filter = "all";
  searchState.sort = "relevance";
  searchState.freeOnly = false;
  searchState.offlineOnly = false;
  searchState.time = "all";
  searchState.limit = SAAD_SEARCH_STEP;
  syncSaadSearchUrl();
  renderSmartSearchResults();
}

function bindHorizontalCapsuleDrag(container) {
  if (!container) return;
  container.querySelectorAll(".search-filter-row, .search-subtools, .search-chips-scroll, .ss-authors, .ss-books").forEach((strip) => {
    if (strip.dataset.dragScrollBound === "1") return;
    strip.dataset.dragScrollBound = "1";
    let isDown = false;
    let startX = 0;
    let startScroll = 0;
    let moved = false;
    strip.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      isDown = true;
      moved = false;
      startX = e.clientX;
      startScroll = strip.scrollLeft;
    });
    strip.addEventListener("pointermove", (e) => {
      if (!isDown) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 5) {
        moved = true;
        strip.classList.add("is-dragging");
      }
      if (moved) strip.scrollLeft = startScroll - dx;
    });
    const endDrag = () => {
      if (!isDown) return;
      isDown = false;
      strip.classList.remove("is-dragging");
      if (moved) setTimeout(() => { moved = false; }, 0);
    };
    strip.addEventListener("pointerup", endDrag);
    strip.addEventListener("pointercancel", endDrag);
    strip.addEventListener("pointerleave", endDrag);
    strip.addEventListener("click", (e) => {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
      }
    }, true);
  });
}

function openSmartSearch() { haptic("light"); navigate("search"); }
async function renderSearchPage(params) {
  currentRouteKey = "search";
  document.body.classList.add("is-search-page");
  restoreMainDock("discover");
  els.appView.replaceChildren(els.searchPage);
  els.searchPage.classList.remove("hidden");

  const nextFilter = params.get("type") || "all";
  const nextSort = params.get("sort") || "relevance";
  searchState.filter = VALID_SAAD_FILTERS.has(nextFilter) ? nextFilter : "all";
  searchState.sort = VALID_SAAD_SORTS.has(nextSort) ? nextSort : "relevance";
  searchState.freeOnly = params.get("free") === "1";
  searchState.offlineOnly = params.get("offline") === "1";
  const nextTime = params.get("time") || "all";
  searchState.time = VALID_SAAD_TIMES.has(nextTime) ? nextTime : "all";
  searchState.limit = SAAD_SEARCH_STEP;

  els.searchInput.value = params.get("q") || "";
  els.btnClearSearch.classList.toggle("hidden", !els.searchInput.value);
  syncSaadSearchControlsUI();
  refreshIcons(els.searchPage);
  bindHorizontalCapsuleDrag(els.searchPage);

  const [locals, offlineBooks, offlineEpisodes] = await Promise.all([
    LocalVault.listLocalBooks().catch(() => []),
    LocalVault.listOfflineCloudBooks().catch(() => []),
    LocalVault.listOfflineEpisodes().catch(() => [])
  ]);
  localSearchIndexCache = locals;
  offlineSearchIndexCache = [...offlineBooks, ...offlineEpisodes];
  searchPoolCache = null;
  if (parseRoute().page === "search") {
    renderSmartSearchResults();
    requestAnimationFrame(() => els.searchInput.focus({ preventScroll: true }));
  }
}
function closeSmartSearch() {
  if (saadHistoryDepth > 0) {
    saadHistoryDepth -= 1;
    window.history.back();
  } else {
    navigate(lastNonSearchRoute || "discover", { replace: true });
  }
}

function buildSearchPool() {
  if (searchPoolCache) return searchPoolCache;
  const pool = [];
  const offlineBookIds = new Set(offlineSearchIndexCache.filter((x) => x.bookId).map((x) => String(x.bookId)));
  const offlineEpIds = new Set(offlineSearchIndexCache.filter((x) => x.episodeId).map((x) => String(x.episodeId)));
  const push = (item) => {
    pool.push({
      ...item,
      _normTitle: normalizeSearchText(item.title),
      _normSubtitle: normalizeSearchText(item.subtitle),
      _normKeywords: normalizeSearchText(item.keywords)
    });
  };

  getVisibleBooks().forEach((b) => {
    push({
      type: "book",
      route: `book/${b.id}`,
      title: b.title,
      subtitle: `${b.authorName} • ${b.category}`,
      keywords: `${b.authorName} ${b.category} ${b.branchName} ${(b.tags || []).join(" ")} ${b.description} ${b.publishYear || ""}`,
      dateMs: Number(b.createdMs || 0),
      thumb: getBookCoverUrl(b),
      tags: b.tags || [],
      suggestions: [b.title, b.authorName, b.category, b.branchName],
      isFree: b.isFree === true,
      isOffline: offlineBookIds.has(String(b.id)),
      round: false,
      popularity: Number(b.viewsCount || 0) + Number(b.readsCount || 0) * 3 + Number(b.favoritesCount || 0) * 5
    });
  });

  if (!isKidsModeActive()) {
    Store.authors.forEach((a) => {
      push({
        type: "author",
        route: `author/${a.id}`,
        title: a.name,
        subtitle: "كاتب ومؤلف لدى الدار",
        keywords: `${a.name} ${a.bio || ""}`,
        dateMs: 0,
        thumb: getAuthorAvatarUrl(a),
        suggestions: [a.name],
        round: true,
        popularity: Number(a.followersCount || 0)
      });
    });

    Store.podcastSubscriptions.forEach((pod) => {
      push({
        type: "podcast",
        route: `podcast/${pod.id}`,
        title: pod.title,
        subtitle: `بودكاست • ${pod.author || ""}`,
        keywords: `${pod.author || ""} ${pod.genre || ""} ${pod.description || ""}`,
        dateMs: Number(pod.addedAtMs || pod.subscribedAtMs || 0),
        thumb: pod.artwork || "",
        tags: pod.genre ? [pod.genre] : [],
        suggestions: [pod.title, pod.author, pod.genre],
        round: false,
        popularity: 10
      });
    });

    // حلقات وارد الاشتراكات والمحفوظة أوفلاين قابلة للبحث أيضاً
    const seenEpisodes = new Set();
    for (const ep of Store.podcastInbox || []) {
      if (!ep?.id || seenEpisodes.has(ep.id)) continue;
      seenEpisodes.add(ep.id);
      push({
        type: "episode",
        route: `episode/${ep.id}`,
        title: ep.title,
        subtitle: `حلقة • ${ep.podcastTitle || ""}`,
        keywords: `${ep.podcastTitle || ""} ${ep.description || ""}`,
        dateMs: Number(ep.pubDateMs || 0),
        thumb: ep.artwork || "",
        isOffline: offlineEpIds.has(String(ep.id)),
        round: false,
        popularity: 5
      });
    }
    for (const ep of offlineSearchIndexCache.filter((x) => x.episodeId)) {
      if (seenEpisodes.has(ep.episodeId)) continue;
      seenEpisodes.add(ep.episodeId);
      push({
        type: "episode",
        route: `episode/${ep.episodeId}`,
        title: ep.title || "حلقة محفوظة",
        subtitle: `محفوظة أوفلاين • ${ep.podcastTitle || ""}`,
        keywords: ep.podcastTitle || "",
        dateMs: Number(ep.pubDateMs || ep.savedAtMs || 0),
        thumb: ep.artwork || "",
        isOffline: true,
        round: false,
        popularity: 5
      });
    }
  }

  const visibleIds = new Set(getVisibleBooks().map((b) => b.id));
  for (const ob of offlineSearchIndexCache.filter((x) => x.bookId)) {
    if (isPaperOnlyBook(ob)) continue;
    if (visibleIds.has(ob.bookId)) continue; // موجود في الكتالوج أصلاً
    push({
      type: "book",
      route: `book/${ob.bookId}`,
      title: ob.title || "كتاب محفوظ",
      subtitle: `محفوظ أوفلاين • ${ob.authorName || ""}`,
      keywords: ob.authorName || "",
      dateMs: Number(ob.savedAtMs || 0),
      thumb: ob.coverUrl || "",
      isFree: ob.isFree === true,
      isOffline: true,
      round: false,
      popularity: 5
    });
  }

  /* بحث شامل: أي شيء في التطبيق أو في صفقات كتابية كلها —
     أقسام وإعدادات وتصنيفات ووسوم وباكجات وباقات، لا كتب ومؤلفون فقط. */
  const pageEntries = [
    ["اكتشف", "discover", "الرئيسية تصفح كتب إلكترونية كتب صوتية بودكاست مختارات توصيات جديد الدار", "قسم في التطبيق"],
    ["مكتبتي", "library", "كتب اشتراكي المتاحة لي اشتراك باقة قراءة", "قسم في التطبيق"],
    ["البودكاست", "podcast", "حلقات اشتراكات استماع برامج صوتية بودكاست عالمي", "قسم في التطبيق"],
    ["مساحتي", "my-space", "تنزيلاتي محفوظاتي ملفاتي المحلية اقتباساتي إشاراتي تقدمي أكمل القراءة أوفلاين", "قسم في التطبيق"],
    ["أنا", "me", "حسابي ملفي الشخصي اشتراكي إعدادات أمان إحصائيات شعلة خروج حذف الحساب", "قسم في التطبيق"],
    ["أعمالي", "my-works", "مؤلف نشر كتبي مسودات إحصائيات مبيعات", "قسم في التطبيق"],
    ["الحساب والإعدادات", "settings", "حسابي ملفي الشخصي تفضيلات", "قسم في التطبيق"],
    ["الإعدادات والأمان", "security", "بصمة وجه تحقق بخطوتين كلمة السر أجهزة تسجيل الدخول حماية", "في الإعدادات"],
    ["عناوين الشحن", "settings", "عنوان توصيل موقعي طلبات كتب ورقية", "في الإعدادات"],
    ["الملفات الشخصية والعائلة", "settings", "أطفال ملف إضافي رقم سري PIN عائلة", "في الإعدادات"],
    ["المظهر واللغة", "settings", "وضع ليلي داكن فاتح لغة الواجهة عربي إنجليزي تركي خط", "في الإعدادات"],
    ["باقات الاشتراك", "subscriptions", "عضوية مميز اشتراك سعر باقة مزايا VIP", "صفقات كتابية"],
    ["عروض وباكجات الدار", "bundle", "باكج عرض خصم مجموعة كتب", "صفقات كتابية"]
  ];
  for (const [title, route, keywords, subtitle] of pageEntries) {
    if (isKidsModeActive() && ["podcast", "my-works"].includes(route)) continue;
    push({ type: "page", route, title, subtitle, keywords, dateMs: 0, thumb: "", suggestions: [title], round: true, popularity: 2 });
  }
  const seenCats = new Set();
  for (const b of getVisibleBooks()) {
    for (const cat of [b.category, b.branchName]) {
      const name = String(cat || "").trim();
      if (!name || seenCats.has(name)) continue;
      seenCats.add(name);
      push({ type: "page", route: `discover?cat=${encodeURIComponent(name)}`, title: name, subtitle: "تصنيف في دار صفقات كتابية", keywords: `تصنيف كتب ${name}`, dateMs: 0, thumb: "", suggestions: [name], round: true, popularity: 4 });
    }
  }
  for (const tag of Store.tagsIndex || []) {
    const name = String(tag || "").trim();
    if (!name) continue;
    push({ type: "page", route: `search?q=${encodeURIComponent(name)}`, title: `#${name}`, subtitle: "وسم في دار صفقات كتابية", keywords: `وسم هاشتاق ${name}`, dateMs: 0, thumb: "", suggestions: [name], round: true, popularity: 3 });
  }
  for (const b of Store.bundles || []) {
    if (b.active === false || b.published === false || b.hidden === true) continue;
    push({ type: "page", route: `bundle/${b.id}`, title: b.title || b.name || "باكج كتب", subtitle: "باكج من دار صفقات كتابية", keywords: `باكج عرض ${b.description || ""}`, dateMs: Number(b.createdMs || 0), thumb: b.coverUrl || b.imageUrl || "", suggestions: [b.title || b.name], round: false, popularity: 6 });
  }
  for (const pkg of Store.packages || []) {
    if (pkg.active === false || pkg.hidden === true) continue;
    push({ type: "page", route: `package/${pkg.id}`, title: pkg.name || pkg.title || "باقة اشتراك", subtitle: "باقة اشتراك SAAD", keywords: `باقة اشتراك عضوية ${(pkg.features || []).join(" ")} ${pkg.description || ""}`, dateMs: 0, thumb: "", suggestions: [pkg.name || pkg.title], round: true, popularity: 6 });
  }

  localSearchIndexCache.forEach((lb) => {
    push({
      type: "local",
      route: `local-book/${lb.id}`,
      title: lb.title || lb.fileName || "مستند محلي",
      subtitle: `مكتبتي المحلية • ${lb.authorName || lb.format?.toUpperCase() || ""}`,
      keywords: `${lb.authorName || ""} ${lb.category || ""} ${lb.series || ""} ${lb.fileName || ""} ${lb.format || ""}`,
      dateMs: Number(lb.addedAtMs || lb.createdAtMs || 0),
      thumb: lb.coverDataUrl || "",
      isOffline: true,
      round: false,
      popularity: 3
    });
  });

  searchPoolCache = pool;
  return pool;
}

/* بحث التطبيق الشامل */
window.SaadAppSearch = function (query, limit) {
  try { return rankSearchItems(buildSearchPool(), String(query || ""), { limit: limit || 5 }); }
  catch (_) { return []; }
};
window.SaadNavigate = function (route) { navigate(route); };
window.SaadGetAuthToken = async function () {
  try { return auth.currentUser ? await auth.currentUser.getIdToken(false) : ""; }
  catch (_) { return ""; }
};


/* بحث جالكسي الذكي: عند التوقف آخر نتائج بحث، وعند الكتابة النتائج فقط */
const SAAD_LAST_SEARCH_KEY = "saad-last-search";
function getSaadLastSearchQuery() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAAD_LAST_SEARCH_KEY) || "{}");
    if (saved && typeof saved.q === "string" && saved.q.trim()) return saved.q.trim();
  } catch (_) {}
  const first = (Store.recentSearches || [])[0];
  return String(first?.query ?? first ?? "").trim();
}
function saveSaadLastSearchQuery(q) {
  try { localStorage.setItem(SAAD_LAST_SEARCH_KEY, JSON.stringify({ q, atMs: Date.now() })); } catch (_) {}
}
function saadSearchRecentsSectionHtml(recents) {
  if (!recents.length) return "";
  return `
    <section class="search-discover-section search-idle-recents" aria-label="عمليات بحث أخيرة">
      <div class="search-section-head">
        <strong class="search-section-title">عمليات بحث أخيرة</strong>
        <button type="button" class="filter-chip search-mini-btn search-clear-recents-btn" id="btn-clear-recent-searches">مسح الكل</button>
      </div>
      <div class="search-chips-wrap search-chips-scroll">
        ${recents.map((r) => {
          const rq = String(r?.query ?? r ?? "").trim();
          return `
          <span class="search-recent-chip">
            <button type="button" class="search-recent-term" data-recent-search="${escapeHtml(rq)}">
              <i data-lucide="history" style="width:14px;height:14px;"></i>
              <span>${escapeHtml(rq)}</span>
            </button>
            <button type="button" class="search-recent-del" data-remove-recent="${escapeHtml(rq)}" aria-label="حذف ${escapeHtml(rq)} من السجل" title="حذف">
              <i data-lucide="x" style="width:14px;height:14px;"></i>
            </button>
          </span>`;
        }).join("")}
      </div>
    </section>`;
}
function bindSaadSearchIdleExtras() {
  els.searchResults.querySelectorAll("[data-search-tag], [data-recent-search]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-search-tag") || btn.getAttribute("data-recent-search") || "";
      els.searchInput.value = val;
      searchState.limit = SAAD_SEARCH_STEP;
      recordRecentSearch(val).catch(() => {});
      syncSaadSearchUrl();
      renderSmartSearchResults();
      els.searchInput.focus();
    });
  });
  els.searchResults.querySelectorAll("[data-remove-recent]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      btn.disabled = true;
      try {
        await removeRecentSearch(btn.getAttribute("data-remove-recent"));
        showToast("تم حذف العنصر من سجل البحث.", "default", 2000);
      } catch (_) {
        showToast("تعذر حذف العنصر من سجل البحث.", "danger", 2000);
      } finally { btn.disabled = false; }
      renderSmartSearchResults();
    });
  });
  els.searchResults.querySelector("#btn-clear-recent-searches")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await confirmAction({
      title: "مسح سجل البحث",
      message: "هل أنت متأكد من مسح كل عمليات البحث الأخيرة؟",
      confirmLabel: "نعم، امسح الكل",
      cancelLabel: "تراجع",
      danger: true
    });
    if (!ok) return;
    btn.disabled = true;
    try {
      await clearRecentSearches();
      try { localStorage.removeItem(SAAD_LAST_SEARCH_KEY); } catch (_) {}
      showToast("تم مسح سجل البحث.", "default", 2200);
    } catch (_) {
      showToast("تعذر مسح سجل البحث.", "danger", 2200);
    } finally { btn.disabled = false; }
    renderSmartSearchResults();
  });
}

/* بحث البودكاست العالمي: دليل Apple Podcasts كاملاً داخل بحث SAAD،
   بطاقات برامج وحلقات كاملة كبطاقات الكتب، لا اشتراكات المستخدم فقط. */
const globalPodSearch = { q: "", shows: [], episodes: [], loading: false, timer: 0, seq: 0 };
function saadGlobalPodWanted(rawQuery) {
  return rawQuery.trim().length >= 2 && !isKidsModeActive() && !searchState.freeOnly && !searchState.offlineOnly
    && ["all", "podcast", "episode"].includes(searchState.filter)
    && typeof Engines.podcast?.searchGlobal === "function";
}
function scheduleGlobalPodSearch(rawQuery) {
  const q = rawQuery.trim();
  if (!saadGlobalPodWanted(q) || globalPodSearch.q === q) return;
  clearTimeout(globalPodSearch.timer);
  globalPodSearch.timer = setTimeout(async () => {
    const seq = ++globalPodSearch.seq;
    globalPodSearch.loading = true;
    try {
      const res = await Engines.podcast.searchGlobal(q, { limit: 18 });
      if (seq !== globalPodSearch.seq) return;
      globalPodSearch.q = q;
      globalPodSearch.shows = res.shows || [];
      globalPodSearch.episodes = res.episodes || [];
    } catch (_) {
      if (seq !== globalPodSearch.seq) return;
      globalPodSearch.q = q; globalPodSearch.shows = []; globalPodSearch.episodes = [];
    } finally {
      if (seq === globalPodSearch.seq) {
        globalPodSearch.loading = false;
        if (parseRoute().page === "search" && els.searchInput.value.trim() === q) renderSmartSearchResults();
      }
    }
  }, 450);
}
function saadPodDate(ms) {
  if (!ms) return "";
  try { return new Date(ms).toLocaleDateString((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG"), { year: "numeric", month: "short", day: "numeric" }); } catch (_) { return ""; }
}
function saadPodDuration(sec) {
  const m = Math.round(Number(sec || 0) / 60);
  if (!m) return "";
  return m >= 60 ? `${Math.floor(m / 60)} س ${m % 60 ? `${m % 60} د` : ""}`.trim() : `${m} دقيقة`;
}
function globalPodLists(rawQuery, timeWindowMs) {
  if (globalPodSearch.q !== rawQuery.trim() || !saadGlobalPodWanted(rawQuery)) return { shows: [], episodes: [], loading: globalPodSearch.loading };
  const inTime = (ms) => !timeWindowMs || Number(ms || 0) >= Date.now() - timeWindowMs;
  let shows = globalPodSearch.shows.filter((x) => inTime(x.releaseDateMs));
  let episodes = globalPodSearch.episodes.filter((x) => inTime(x.pubDateMs));
  if (searchState.sort === "newest") {
    shows = [...shows].sort((a, b) => (b.releaseDateMs || 0) - (a.releaseDateMs || 0));
    episodes = [...episodes].sort((a, b) => (b.pubDateMs || 0) - (a.pubDateMs || 0));
  } else if (searchState.sort === "popularity") {
    shows = [...shows].sort((a, b) => (b.trackCount || 0) - (a.trackCount || 0));
  } else if (searchState.sort === "title" || searchState.sort === "title-desc") {
    const dir = searchState.sort === "title" ? 1 : -1;
    shows = [...shows].sort((a, b) => dir * String(a.title).localeCompare(String(b.title), "ar"));
    episodes = [...episodes].sort((a, b) => dir * String(a.title).localeCompare(String(b.title), "ar"));
  }
  return { shows, episodes, loading: false };
}
function globalPodShowCardHtml(show) {
  const isSub = Store.podcastSubscriptions.some((x) => String(x.id) === String(show.id));
  const meta = [show.genre, show.trackCount ? `${show.trackCount} حلقة` : "", saadPodDate(show.releaseDateMs)].filter(Boolean).join(" • ");
  return `
    <article class="ss-pod-card ss-focusable" data-global-show="${escapeHtml(show.id)}" role="button" tabindex="0">
      <span class="ss-pod-art">${show.artwork ? `<img src="${escapeHtml(show.artwork)}" alt="" loading="lazy" />` : `<span class="ss-book-fallback">${escapeHtml((show.title || "ب").charAt(0))}</span>`}
        <button type="button" class="ss-pod-sub ${isSub ? "is-sub" : ""}" data-global-sub="${escapeHtml(show.id)}" aria-label="${isSub ? "مشترك" : "اشتراك"}"><i data-lucide="${isSub ? "check" : "plus"}"></i></button>
      </span>
      <strong class="dir-auto">${escapeHtml(show.title)}</strong>
      <small class="dir-auto">${escapeHtml(show.author || "برنامج صوتي")}</small>
      ${meta ? `<small class="ss-pod-meta dir-auto">${escapeHtml(meta)}</small>` : ""}
      ${isSub ? `<span class="ss-pod-badge">مشترك</span>` : ""}
    </article>`;
}
function globalPodEpisodeCardHtml(ep) {
  const meta = [ep.podcastTitle, saadPodDate(ep.pubDateMs), saadPodDuration(ep.durationSec), ep.genre].filter(Boolean).join(" • ");
  return `
    <article class="ss-ep-card ss-focusable" data-global-ep="${escapeHtml(ep.id)}" role="button" tabindex="0">
      ${ep.artwork ? `<img src="${escapeHtml(ep.artwork)}" alt="" loading="lazy" />` : `<span class="ss-ep-fallback">${escapeHtml((ep.title || "ح").charAt(0))}</span>`}
      <span class="ss-ep-body">
        <strong class="dir-auto">${escapeHtml(ep.title)}</strong>
        <small class="dir-auto">${escapeHtml(meta)}</small>
        ${ep.description ? `<small class="ss-ep-desc dir-auto">${escapeHtml(ep.description.slice(0, 140))}</small>` : ""}
      </span>
      <button type="button" class="ss-ep-play" data-global-play="${escapeHtml(ep.id)}" aria-label="تشغيل الحلقة"><i data-lucide="play"></i></button>
    </article>`;
}
function globalPodSectionHtml(gp) {
  if (gp.loading) return `<div class="ss-group-label">بودكاست عالمي</div><div class="ss-pod-loading"><i data-lucide="loader-2" class="pod-spin-icon"></i><span>نبحث في دليل البودكاست العالمي…</span></div>`;
  const showShows = searchState.filter !== "episode" && gp.shows.length;
  const showEps = searchState.filter !== "podcast" && gp.episodes.length;
  if (!showShows && !showEps) return "";
  return `
    ${showShows ? `<div class="ss-group-label">بودكاست عالمي</div><div class="ss-books ss-grid ss-pod-grid">${gp.shows.map(globalPodShowCardHtml).join("")}</div>` : ""}
    ${showEps ? `<div class="ss-group-label">حلقات من العالم</div><div class="ss-ep-list">${gp.episodes.map(globalPodEpisodeCardHtml).join("")}</div>` : ""}`;
}
function bindGlobalPodCards(gp, rawQuery) {
  const showById = new Map(gp.shows.map((x) => [String(x.id), x]));
  const epById = new Map(gp.episodes.map((x) => [String(x.id), x]));
  els.searchResults.querySelectorAll("[data-global-show]").forEach((card) => {
    const go = () => { recordRecentSearch(rawQuery).catch(() => {}); navigate(`podcast/${encodeURIComponent(card.getAttribute("data-global-show"))}`); };
    card.addEventListener("click", (e) => { if (!e.target.closest("[data-global-sub]")) go(); });
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
  els.searchResults.querySelectorAll("[data-global-sub]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const show = showById.get(btn.getAttribute("data-global-sub"));
      if (!show || typeof Engines.podcast?.toggleSubscription !== "function") return;
      btn.disabled = true;
      try {
        const added = await Engines.podcast.toggleSubscription(show);
        showToast(added ? `تم الاشتراك في «${show.title}».` : `تم إلغاء الاشتراك في «${show.title}».`, "success", 2000);
      } catch (_) { showToast("تعذر تحديث الاشتراك.", "danger", 2000); }
      renderSmartSearchResults();
    });
  });
  els.searchResults.querySelectorAll("[data-global-ep]").forEach((card) => {
    const go = () => { recordRecentSearch(rawQuery).catch(() => {}); navigate(`episode/${encodeURIComponent(card.getAttribute("data-global-ep"))}`); };
    card.addEventListener("click", (e) => { if (!e.target.closest("[data-global-play]")) go(); });
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
  els.searchResults.querySelectorAll("[data-global-play]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const ep = epById.get(btn.getAttribute("data-global-play"));
      if (ep) await Engines.podcast.player.playEpisode(ep, { ctx: getAppContext() });
    });
  });
}

function renderSmartSearchResults() {
  const typedQuery = els.searchInput.value.trim();
  const isTyping = typedQuery.length > 0;
  // عند التوقف (لا كتابة) تظهر آخر نتائج بحث؛ وعند بدء الكتابة تختفي
  // النتائج السابقة والسجل وكل الأدوات، ولا يبقى إلا نتائج ما تبحث عنه.
  const idleLastQuery = isTyping ? "" : getSaadLastSearchQuery();
  const rawQuery = typedQuery || idleLastQuery;
  const showingLastResults = !isTyping && rawQuery.length > 0;
  els.searchPage.classList.toggle("is-typing", isTyping);
  els.searchPage.classList.toggle("is-idle-last", showingLastResults);
  if (!isTyping) els.searchPage.classList.remove("tools-open");
  document.getElementById("btn-search-filters-toggle")?.classList.toggle("has-active-filters", isSaadSearchModified());
  els.btnClearSearch.classList.toggle("hidden", !els.searchInput.value);
  const countEl = document.getElementById("search-result-count");
  const loadMoreWrap = document.getElementById("search-load-more-wrap");
  const loadMoreBtn = document.getElementById("btn-search-load-more");

  const normQ = normalizeSearchText(rawQuery);
  if (normQ.length < 1) {
    if (countEl) countEl.textContent = "";
    loadMoreWrap?.classList.add("hidden");
    syncSaadSearchControlsUI(null, false);
    const searchSettings = getSaadSearchSettings();
    const popularTags = searchSettings.showTrending ? Store.tagsIndex.slice(0, 10) : [];
    const recents = searchSettings.showRecents ? Store.recentSearches || [] : [];
    const kids = isKidsModeActive();
    els.searchResults.innerHTML = `
      <div class="search-empty-panel">
        <div class="search-discover-intro">
          <h2 class="search-discover-title">ابحث في SAAD</h2>
          <p class="search-hint-line">ابحث بالاسم أو الكاتب أو التصنيف — يتعرف البحث تلقائياً على الهمزات والتشكيل والأخطاء الإملائية البسيطة.</p>
        </div>

        <section class="search-discover-section" aria-label="تصفح سريع">
          <div class="search-section-head">
            <strong class="search-section-title">تصفّح سريع</strong>
          </div>
          <div class="search-quick-row search-quick-grid">
            <button type="button" class="search-quick-tile" data-saad-quick="discover">
              <span class="search-quick-icon"><i data-lucide="compass"></i></span>
              <span class="search-quick-copy"><strong>اكتشف</strong><small>كتب ومختارات لك</small></span>
            </button>
            <button type="button" class="search-quick-tile" data-saad-quick="library">
              <span class="search-quick-icon"><i data-lucide="library-big"></i></span>
              <span class="search-quick-copy"><strong>مكتبتي</strong><small>كتب متاحة باشتراكك</small></span>
            </button>
            ${!kids ? `
              <button type="button" class="search-quick-tile" data-saad-quick="podcast">
                <span class="search-quick-icon"><i data-lucide="podcast"></i></span>
                <span class="search-quick-copy"><strong>البودكاست</strong><small>حلقات واشتراكات</small></span>
              </button>
            ` : ""}
            <button type="button" class="search-quick-tile" data-saad-quick="my-space">
              <span class="search-quick-icon"><i data-lucide="folder-open"></i></span>
              <span class="search-quick-copy"><strong>مساحتي</strong><small>تنزيلاتك واقتباساتك وتقدمك</small></span>
            </button>
            <button type="button" class="search-quick-tile" data-saad-quick="me">
              <span class="search-quick-icon"><i data-lucide="user-round"></i></span>
              <span class="search-quick-copy"><strong>أنا</strong><small>حسابك واشتراكك وإعداداتك</small></span>
            </button>
          </div>
        </section>

        ${
          popularTags.length
            ? `
          <section class="search-discover-section search-tags-divider" aria-label="وسوم رائجة">
            <div class="search-section-head">
              <strong class="search-section-title">وسوم رائجة</strong>
            </div>
            <div class="search-chips-wrap search-chips-scroll">
              ${popularTags
                .map(
                  (t) => `
                <button type="button" class="filter-chip search-tag-pill" data-search-tag="${escapeHtml(t)}">
                  <i data-lucide="hash"></i>
                  <span>${escapeHtml(t)}</span>
                </button>
              `
                )
                .join("")}
            </div>
          </section>
        `
            : ""
        }
        ${
          recents.length
            ? `
          <section class="search-discover-section" aria-label="عمليات بحث أخيرة">
            <div class="search-section-head">
              <strong class="search-section-title">عمليات بحث أخيرة</strong>
              <button type="button" class="filter-chip search-mini-btn search-clear-recents-btn" id="btn-clear-recent-searches">مسح الكل</button>
            </div>
            <div class="search-chips-wrap search-chips-scroll">
              ${recents
                .map((r) => {
                  const rq = String(r?.query ?? r ?? "").trim();
                  return `
                <span class="search-recent-chip">
                  <button type="button" class="search-recent-term" data-recent-search="${escapeHtml(rq)}">
                    <i data-lucide="history" style="width:14px;height:14px;"></i>
                    <span>${escapeHtml(rq)}</span>
                  </button>
                  <button type="button" class="search-recent-del" data-remove-recent="${escapeHtml(rq)}" aria-label="حذف ${escapeHtml(rq)} من السجل" title="حذف">
                    <i data-lucide="x" style="width:14px;height:14px;"></i>
                  </button>
                </span>`;
                })
                .join("")}
            </div>
          </section>
        `
            : ""
        }
      </div>
    `;
    bindHorizontalCapsuleDrag(els.searchResults);
    refreshIcons(els.searchResults);
    els.searchResults.querySelectorAll("[data-saad-quick]").forEach((btn) => {
      btn.addEventListener("click", () => navigate(btn.getAttribute("data-saad-quick")));
    });
    els.searchResults.querySelectorAll("[data-search-tag], [data-recent-search]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-search-tag") || btn.getAttribute("data-recent-search") || "";
        els.searchInput.value = val;
        searchState.limit = SAAD_SEARCH_STEP;
        recordRecentSearch(val).catch(() => {});
        syncSaadSearchUrl();
        renderSmartSearchResults();
        els.searchInput.focus();
      });
    });
    els.searchResults.querySelectorAll("[data-remove-recent]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          await removeRecentSearch(btn.getAttribute("data-remove-recent"));
          showToast("تم حذف العنصر من سجل البحث.", "default", 2000);
        } catch (_) {
          showToast("تعذر حذف العنصر من سجل البحث.", "danger", 2000);
        } finally {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        }
        renderSmartSearchResults();
      });
    });
    els.searchResults.querySelector("#btn-clear-recent-searches")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmAction({
        title: "مسح سجل البحث",
        message: "هل أنت متأكد من مسح كل عمليات البحث الأخيرة؟",
        confirmLabel: "نعم، امسح الكل",
        cancelLabel: "تراجع",
        danger: true
      });
      if (!ok) return;
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        await clearRecentSearches();
        showToast("تم مسح سجل البحث.", "default", 2200);
      } catch (_) {
        showToast("تعذر مسح سجل البحث.", "danger", 2200);
      } finally {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
      }
      renderSmartSearchResults();
    });
    return;
  }

  if (isTyping && normQ.length >= 2) saveSaadLastSearchQuery(rawQuery);
  const pool = buildSearchPool();
  // فهم عميق: النية من كلام المستخدم نفسه، والفلتر الصريح يغلبها
  const intent = parseSearchIntent(rawQuery);
  const effQuery = intent.understood.length ? intent.query : rawQuery;
  const effFilter = searchState.filter !== "all" ? searchState.filter : (intent.type || "all");
  const effFree = searchState.freeOnly || intent.freeOnly;
  const effOffline = searchState.offlineOnly || intent.offlineOnly;
  const effTime = searchState.time !== "all" ? searchState.time : (intent.time || "all");
  const timeWindowMs = { today: 86400000, week: 7 * 86400000, month: 30 * 86400000 }[effTime] || 0;
  const rankedBase = effQuery
    ? rankSearchItems(pool, effQuery, { limit: Math.max(pool.length, 500) })
    : pool.filter((item) => effFilter === "all" || item.type === effFilter).map((item) => ({ item, score: 1 }));
  const rankedAll = rankedBase.filter(({ item }) => {
    if (effFree && !(item.type === "book" && item.isFree)) return false;
    if (effOffline && !item.isOffline) return false;
    if (timeWindowMs && !(Number(item.dateMs || 0) >= Date.now() - timeWindowMs)) return false;
    return true;
  });

  scheduleGlobalPodSearch(effQuery || rawQuery);
  const gp = globalPodLists(effQuery || rawQuery, timeWindowMs);
  const counts = { all: rankedAll.length, book: 0, author: 0, podcast: 0, episode: 0, local: 0 };
  for (const { item } of rankedAll) {
    if (counts[item.type] !== undefined) counts[item.type] += 1;
  }
  counts.podcast += gp.shows.length;
  counts.episode += gp.episodes.length;
  counts.all += gp.shows.length + gp.episodes.length;

  let matched = effFilter === "all"
    ? [...rankedAll]
    : rankedAll.filter(({ item }) => item.type === effFilter);

  if (searchState.sort === "newest") {
    matched.sort((a, b) => Number(b.item.dateMs || 0) - Number(a.item.dateMs || 0) || b.score - a.score);
  } else if (searchState.sort === "title") {
    matched.sort((a, b) => String(a.item.title).localeCompare(String(b.item.title), "ar"));
  } else if (searchState.sort === "title-desc") {
    matched.sort((a, b) => String(b.item.title).localeCompare(String(a.item.title), "ar"));
  } else if (searchState.sort === "popularity") {
    matched.sort((a, b) => Number(b.item.popularity || 0) - Number(a.item.popularity || 0) || b.score - a.score);
  }

  const showSubtools = rankedAll.some(({ item }) => item.type === "book" || item.isOffline) || effFree || effOffline;
  syncSaadSearchControlsUI(counts, showSubtools);

  const visibleMatched = matched.slice(0, searchState.limit);
  const globalCount = (effFilter === "podcast" ? gp.shows.length : effFilter === "episode" ? gp.episodes.length : effFilter === "all" ? gp.shows.length + gp.episodes.length : 0);
  if (countEl) {
    countEl.textContent = matched.length > visibleMatched.length
      ? `عرض ${visibleMatched.length + globalCount} من ${matched.length + globalCount} نتيجة`
      : `${matched.length + globalCount} نتيجة`;
  }

  const hasMore = matched.length > visibleMatched.length;
  loadMoreWrap?.classList.toggle("hidden", !hasMore);
  if (hasMore && loadMoreBtn) {
    const rem = matched.length - visibleMatched.length;
    loadMoreBtn.innerHTML = `<span>عرض المزيد (${Math.min(SAAD_SEARCH_STEP, rem)} من ${rem})</span>`;
  }

  const suggestions = isTyping ? buildSmartSuggestions(pool, rawQuery, { limit: 7 }) : [];

  if (matched.length === 0 && suggestions.length === 0 && !gp.shows.length && !gp.episodes.length && !gp.loading) {
    const emptyIdleRecents = showingLastResults && getSaadSearchSettings().showRecents ? Store.recentSearches || [] : [];
    els.searchResults.innerHTML = `
      ${showingLastResults ? `<div class="search-last-head"><strong>آخر نتائج بحث</strong><span class="search-last-term dir-auto">${escapeHtml(rawQuery)}</span></div>` : ""}
      <div class="empty-state-card sfq-empty-state" data-sfq-pilot="empty-state-task7">
        <div class="empty-state-icon sfq-empty-state__icon"><i data-lucide="search-x"></i></div>
        <h3 class="empty-state-title sfq-empty-state__title">لم نجد نتائج مطابقة</h3>
        <p class="empty-state-desc sfq-empty-state__desc">جرّب كلمة أخرى أو ابحث باسم الكاتب أو التصنيف.</p>
        ${isSaadSearchModified() ? `<button type="button" class="filter-chip" id="btn-empty-reset-search" style="margin-top:10px;"><i data-lucide="rotate-ccw"></i><span>عرض كل النتائج</span></button>` : ""}
      </div>
    `;
    if (showingLastResults) {
      els.searchResults.insertAdjacentHTML("beforeend", saadSearchRecentsSectionHtml(emptyIdleRecents));
      bindSaadSearchIdleExtras();
    }
    els.searchResults.querySelector("#btn-empty-reset-search")?.addEventListener("click", resetSaadSearchFilters);
    refreshIcons(els.searchResults);
    return;
  }

  const boldRest = (text) => {
    const t = String(text || "");
    const i = t.toLowerCase().indexOf(rawQuery.toLowerCase());
    if (i < 0) return `<b>${escapeHtml(t)}</b>`;
    return `${escapeHtml(t.slice(0, i + rawQuery.length))}<b>${escapeHtml(t.slice(i + rawQuery.length))}</b>`;
  };
  const idxOf = (item) => visibleMatched.findIndex((m) => m.item === item);
  const rowHtml = ({ item }) => `
    <div class="smart-result-row ss-focusable" data-result-idx="${idxOf(item)}" role="button" tabindex="0">
      ${item.thumb ? `<img class="smart-result-thumb ${item.round ? "round" : ""}" src="${escapeHtml(item.thumb)}" alt="" loading="lazy" />`
        : `<div class="smart-result-thumb ${item.round ? "round" : ""}">${escapeHtml((item.title || "ص").charAt(0))}</div>`}
      <div class="smart-result-info">
        <strong class="dir-auto">${escapeHtml(item.title)}</strong>
        <small class="dir-auto">${escapeHtml(item.subtitle)}</small>
      </div>
      <i data-lucide="arrow-up-left" style="width:16px;height:16px;color:var(--text-muted);"></i>
    </div>`;

  let bodyHtml = "";
  if (matched.length === 0 && isSaadSearchModified()) {
    bodyHtml = `
      <div class="empty-state-card sfq-empty-state">
        <div class="empty-state-icon sfq-empty-state__icon"><i data-lucide="search-x"></i></div>
        <h3 class="empty-state-title sfq-empty-state__title">لا توجد نتائج بالتصفية الحالية</h3>
        <p class="empty-state-desc sfq-empty-state__desc">جرّب إزالة بعض الفلاتر أو اختيار تبويب «الكل».</p>
        <button type="button" class="filter-chip" id="btn-empty-reset-search" style="margin-top:10px;"><i data-lucide="rotate-ccw"></i><span>عرض كل النتائج</span></button>
      </div>
    `;
  } else if (effFilter === "all" && searchState.sort === "relevance") {
    const authors = visibleMatched.filter(({ item }) => item.type === "author");
    const books = visibleMatched.filter(({ item }) => item.type === "book");
    const rest = visibleMatched.filter(({ item }) => !["author", "book", "podcast", "episode"].includes(item.type));
    bodyHtml = `
      ${authors.length ? `<div class="ss-group-label">المؤلفون</div><div class="ss-authors">${authors.map(({ item }) => `
        <button type="button" class="ss-author-card ss-focusable" data-result-idx="${idxOf(item)}">
          ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" />` : `<span class="ss-author-fallback">${escapeHtml((item.title || "ص").charAt(0))}</span>`}
          <strong class="dir-auto">${escapeHtml(item.title)}</strong>
          <small>مؤلف لدى الدار</small>
        </button>`).join("")}</div>` : ""}
      ${books.length ? `<div class="ss-group-label">الكتب</div><div class="ss-books">${books.map(({ item }) => `
        <button type="button" class="ss-book-card ss-focusable" data-result-idx="${idxOf(item)}">
          ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" />` : `<span class="ss-book-fallback">${escapeHtml((item.title || "ص").charAt(0))}</span>`}
          <strong class="dir-auto">${escapeHtml(item.title)}</strong>
          <small class="dir-auto">${escapeHtml(item.subtitle)}</small>
        </button>`).join("")}</div>` : ""}
      ${globalPodSectionHtml(gp)}
      ${rest.length ? `<div class="ss-group-label">نتائج أخرى</div>${rest.map(rowHtml).join("")}` : ""}
    `;
  } else if (effFilter === "author") {
    bodyHtml = `<div class="ss-group-label">المؤلفون</div><div class="ss-authors ss-grid">${visibleMatched.map(({ item }) => `
      <button type="button" class="ss-author-card ss-focusable" data-result-idx="${idxOf(item)}">
        ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" />` : `<span class="ss-author-fallback">${escapeHtml((item.title || "ص").charAt(0))}</span>`}
        <strong class="dir-auto">${escapeHtml(item.title)}</strong>
        <small>مؤلف لدى الدار</small>
      </button>`).join("")}</div>`;
  } else if (effFilter === "book") {
    bodyHtml = `<div class="ss-group-label">الكتب</div><div class="ss-books ss-grid">${visibleMatched.map(({ item }) => `
      <button type="button" class="ss-book-card ss-focusable" data-result-idx="${idxOf(item)}">
        ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" />` : `<span class="ss-book-fallback">${escapeHtml((item.title || "ص").charAt(0))}</span>`}
        <strong class="dir-auto">${escapeHtml(item.title)}</strong>
        <small class="dir-auto">${escapeHtml(item.subtitle)}</small>
      </button>`).join("")}</div>`;
  } else if (effFilter === "podcast" || effFilter === "episode") {
    bodyHtml = `${globalPodSectionHtml(gp)}${visibleMatched.length ? `<div class="ss-group-label">من اشتراكاتك ومحفوظاتك</div><div class="ss-rows-list">${visibleMatched.map(rowHtml).join("")}</div>` : ""}`;
  } else {
    bodyHtml = `<div class="ss-rows-list">${visibleMatched.map(rowHtml).join("")}</div>${effFilter === "all" ? globalPodSectionHtml(gp) : ""}`;
  }
  if (!bodyHtml.trim() && gp.loading) bodyHtml = globalPodSectionHtml(gp);

  const idleSettings = getSaadSearchSettings();
  const idleRecents = showingLastResults && idleSettings.showRecents ? Store.recentSearches || [] : [];
  els.searchResults.innerHTML = `
    ${showingLastResults ? `<div class="search-last-head"><strong>آخر نتائج بحث</strong><span class="search-last-term dir-auto">${escapeHtml(rawQuery)}</span></div>` : ""}
    ${suggestions.length ? `<div class="ss-terms" role="listbox" aria-label="اقتراحات البحث">${suggestions.map((sg) => `
      <button type="button" class="ss-term ss-focusable" data-ss-term="${escapeHtml(sg.text)}">
        <i data-lucide="${sg.kind === "tag" ? "hash" : "search"}"></i>
        <span class="ss-term-text dir-auto">${boldRest(sg.text)}</span>
        <span class="ss-term-kind">${sg.kind === "tag" ? "هاشتاق" : "اقتراح"}</span>
      </button>`).join("")}</div>` : ""}
    ${bodyHtml}
    ${showingLastResults ? saadSearchRecentsSectionHtml(idleRecents) : ""}
  `;

  bindHorizontalCapsuleDrag(els.searchResults);
  if (showingLastResults) bindSaadSearchIdleExtras();
  refreshIcons(els.searchResults);

  els.searchResults.querySelector("#btn-empty-reset-search")?.addEventListener("click", resetSaadSearchFilters);
  els.searchResults.querySelectorAll("[data-ss-term]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-ss-term") || "";
      els.searchInput.value = val;
      searchState.limit = SAAD_SEARCH_STEP;
      recordRecentSearch(val).catch(() => {});
      syncSaadSearchUrl();
      renderSmartSearchResults();
      els.searchInput.focus();
    });
  });
  bindGlobalPodCards(gp, rawQuery);
  els.searchResults.querySelectorAll("[data-result-idx]").forEach((row) => {
    const go = () => {
      const target = visibleMatched[Number(row.getAttribute("data-result-idx"))]?.item;
      recordRecentSearch(rawQuery).catch(() => {});
      if (target) navigate(target.route);
    };
    row.addEventListener("click", go);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
    });
  });
}

/* ============================================================================
 * 9. نظام التوجيه للصفحات المستقلة وحفظ موضع التمرير
 * ========================================================================== */

export function parseRoute() {
  const rawHash = (window.location.hash || "#discover").replace(/^#\/?/, "");
  const [pathPart, qsPart] = rawHash.split("?");
  const segs = pathPart.split("/").filter(Boolean);
  const page = segs[0] || "discover";
  const id = segs[1] ? decodeURIComponent(segs[1]) : "";
  const params = new URLSearchParams(qsPart || "");
  return { page, id, params, full: rawHash || "discover" };
}

export function navigate(route, { replace = false } = {}) {
  const clean = String(route || "discover").replace(/^#\/?/, "");
  scrollPositions.set(currentRouteFull, window.scrollY || 0);

  const nextHash = `#${clean}`;
  if (window.location.hash === nextHash) {
    renderCurrentRoute({ restoreScroll: false });
    return;
  }

  if (replace) {
    window.history.replaceState(null, "", nextHash);
    renderCurrentRoute({ restoreScroll: false });
  } else {
    const curParsed = parseRoute();
    if (curParsed.page !== "search") lastNonSearchRoute = curParsed.full || "discover";
    saadHistoryDepth += 1;
    window.location.hash = nextHash;
  }
}

export function goBack(fallbackRoute = "discover") {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    navigate(fallbackRoute, { replace: true });
  }
}

export function getAppContext() {
  const ctx = {
    navigate,
    goBack,
    escapeHtml,
    refreshIcons,
    showToast,
    confirmAction,
    openSheet,
    closeSheet,
    promptLogin,
    openOfficialPage,
    restoreMainDock,
    setContextualDock,
    hideDock,
    renderBookCardHtml,
    renderSkeletonGrid,
    formatGreeting,
    els,
    Engines,
    openReader: async (opts) => {
      if (opts?.book && isPaperOnlyBook(opts.book)) {
        showToast("هذا الكتاب غير متاح للقراءة في التطبيق.", "warning");
        return;
      }
      if (opts?.book && isReadingFileMissing(opts.book)) {
        showToast(READING_FILE_MISSING_LABEL, "warning");
        return;
      }
      if (!Engines.reader || typeof Engines.reader.open !== "function") {
        showToast("محرك القارئ غير جاهز حالياً.", "default");
        return;
      }

      // القارئ نفسه يفرض FLAG_SECURE قبل أي تحميل/عرض لكتب الجسر
      // (أونلاين/أوفلاين) ويفشل مغلقاً على أندرويد؛ لا نتجاوز ذلك هنا.
      return await Engines.reader.open(opts, ctx);
    }
  };
  return ctx;
}

/* ============================================================================
 * 10. الموجّه المركزي لجميع صفحات المنصة
 * ========================================================================== */

async function renderCurrentRoute(opts = {}) {
  const { full } = parseRoute();
  if (routeRenderInFlight?.full === full) return routeRenderInFlight.promise;
  const promise = renderCurrentRouteInner(opts).finally(() => {
    if (routeRenderInFlight?.promise === promise) routeRenderInFlight = null;
  });
  routeRenderInFlight = { full, promise };
  return promise;
}

async function renderCurrentRouteInner({ restoreScroll = true } = {}) {
  const route = parseRoute();
  const { page, id, params, full } = route;

  if (isKidsModeActive() && (page === "podcast" || page === "episode")) {
    navigate("discover", { replace: true });
    return;
  }

  /* Entry gate (Ahmed 2026-12-22): no guest browsing. Every route
     needs a signed-in account (saved/offline session counts) plus
     acceptance of the current terms version. The intended route —
     including deep links — is kept and opened after sign-in. */
  document.body.classList.toggle("is-entry-gate", entryGateNeeded());
  if (entryGateNeeded()) {
    if (page !== "login") loginReturnRoute = full || "discover";
    currentRouteKey = "settings";
    els.appFooter?.classList.add("hidden");
    document.body.classList.remove("has-footer", "is-search-page");
    hideDock();
    renderLoginPage(els.appView);
    window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  if (page === "login") {
    finishLogin();
    return;
  }

  currentRouteFull = full;
  const ctx = getAppContext();
  Engines.podcast?.player?.bindContext?.(ctx);
  Engines.podcast?.player?.syncRouteVisibility?.(page, id);

  const container = els.appView;
  document.body.classList.toggle("is-search-page", page === "search");
  const showFooter = page === "discover" || page === "home";
  els.appFooter?.classList.toggle("hidden", !showFooter); // التذييلة للرئيسية فقط
  document.body.classList.toggle("has-footer", showFooter);

  if (page === "search") {
    await renderSearchPage(params);
  } else if (page === "discover" || page === "home") {
    currentRouteKey = "discover";
    restoreMainDock("discover");
    await Engines.discovery.renderDiscover(container, ctx, params);
  } else if (page === "book" && id) {
    currentRouteKey = "discover";
    await Engines.discovery.renderBookDetail(container, ctx, id, params);
  } else if (page === "author" && id) {
    currentRouteKey = "discover";
    await Engines.discovery.renderAuthorDetail(container, ctx, id);
  } else if (page === "bundle") {
    currentRouteKey = "discover";
    await renderBundleView(container, ctx, id);
  } else if (page === "package" || page === "subscriptions") {
    currentRouteKey = "settings";
    await renderPackagesView(container, ctx, page === "package" ? id : "");
  } else if (page === "library") {
    // روابط قديمة لتبويبات المساحة الشخصية تنتقل إلى «مساحتي» دون كسر
    const legacyTab = params.get("tab");
    if (legacyTab && ["reading", "local", "saved", "offline", "shelves", "marks"].includes(legacyTab)) {
      navigate(`my-space?tab=${encodeURIComponent(legacyTab)}`, { replace: true });
      return;
    }
    currentRouteKey = "library";
    restoreMainDock("library");
    await Engines.library.renderLibrary(container, ctx, params);
  } else if (page === "my-space") {
    currentRouteKey = "my-space";
    restoreMainDock("my-space");
    await Engines.library.renderMySpace(container, ctx, params);
  } else if (page === "me") {
    currentRouteKey = "me";
    restoreMainDock("me");
    await Engines.settings.renderSettings(container, ctx, params, { me: true });
  } else if (page === "local-book" && id) {
    currentRouteKey = "my-space";
    await Engines.library.renderLocalBookDetail(container, ctx, id);
  } else if (page === "podcast") {
    currentRouteKey = "podcast";
    if (id) {
      await Engines.podcast.renderShowDetail(container, ctx, id);
    } else {
      restoreMainDock("podcast");
      await Engines.podcast.renderPodcastHome(container, ctx, params);
    }
  } else if (page === "episode" && id) {
    currentRouteKey = "podcast";
    await Engines.podcast.renderEpisodeDetail(container, ctx, id, params);
  } else if (page === "my-works") {
    currentRouteKey = "settings";
    await Engines.author.renderAuthorPortal(container, ctx);
  } else if (page === "login") {
    currentRouteKey = "settings";
    setContextualDock([
      { id: "discover", icon: "compass", label: "اكتشف", onClick: () => navigate("discover") },
      { id: "library", icon: "library-big", label: "مكتبتي", onClick: () => navigate("library") },
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("discover") }
    ]);
    renderLoginPage(container);
  } else if (page === "security") {
    currentRouteKey = "settings";
    setContextualDock([
      { id: "discover", icon: "compass", label: "اكتشف", onClick: () => navigate("discover") },
      { id: "library", icon: "library-big", label: "مكتبتي", onClick: () => navigate("library") },
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("settings") }
    ]);
    if (window.SaadSecurityPage) await window.SaadSecurityPage(container);
    else container.innerHTML = '<p style="padding:24px">جارٍ التحميل...</p>';
  } else if (page === "stats") {
    currentRouteKey = "discover";
    setContextualDock([
      { id: "discover", icon: "compass", label: "اكتشف", onClick: () => navigate("discover") },
      { id: "library", icon: "library-big", label: "مكتبتي", onClick: () => navigate("library") },
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("discover") }
    ]);
    if (window.SaadStatsPage) window.SaadStatsPage(container);
    else container.innerHTML = '<p style="padding:24px">جارٍ التحميل...</p>';
  } else if (page === "settings") {
    currentRouteKey = "settings";
    setContextualDock([
      { id: "discover", icon: "compass", label: "اكتشف", onClick: () => navigate("discover") },
      { id: "library", icon: "library-big", label: "مكتبتي", onClick: () => navigate("library") },
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("discover") }
    ]);
    await Engines.settings.renderSettings(container, ctx, params);
  } else {
    navigate("discover", { replace: true });
    return;
  }

  if (!ReaderEngine.isOpen()) {
    if (restoreScroll && scrollPositions.has(full)) {
      const savedY = scrollPositions.get(full) || 0;
      requestAnimationFrame(() => window.scrollTo({ top: savedY, behavior: "instant" }));
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }
}

/* ============================================================================
 * 11. بوابة قفل البصمة الحقيقية للنظام ووضع الصيانة
 * ========================================================================== */

let lastBackgroundAtMs = 0;
const BIOMETRIC_RELOCK_AFTER_MS = 60 * 1000;

function lockAppUi() {
  appUnlocked = false;
  els.appShell?.setAttribute("inert", "");
  els.appShell?.classList.add("hidden");
  els.bioScreen?.classList.remove("hidden");
  refreshIcons(els.bioScreen);
}

function unlockAppUi() {
  appUnlocked = true;
  els.bioScreen?.classList.add("hidden");
  els.appShell?.removeAttribute("inert");
  els.appShell?.classList.remove("hidden");
}

async function enforceBiometricLockIfNeeded() {
  if (appUnlocked) return true;
  const nb = getNativeBridge();
  if (nb?.isNative && nb.SaadNative?.securityGetStatus) {
    const sec = await nb.SaadNative.securityGetStatus().catch(() => null);
    if (sec && typeof sec.biometricLockEnabled === "boolean") {
      if (sec.biometricLockEnabled) {
        syncBiometricCredentialMarker(true, { isNative: true });
        if (!Store.prefs.appBiometricLock) {
          updatePreferences({ appBiometricLock: true }).catch(() => {});
        }
      } else if (Store.prefs.appBiometricLock) {
        syncBiometricCredentialMarker(false, { isNative: true });
        updatePreferences({ appBiometricLock: false }).catch(() => {});
      }
      // Native Task 11 veil already guards Android launch/relock; avoid double prompt.
      unlockAppUi();
      return true;
    }
  }
  if (!Store.prefs.appBiometricLock || !Biometrics.hasCredential("app")) {
    unlockAppUi();
    return true;
  }

  lockAppUi();

  return new Promise((resolve) => {
    let verifying = false; // no duplicate taps while the system sheet is up
    const attemptUnlock = async () => {
      if (verifying) return;
      verifying = true;
      try {
        els.btnBioUnlock.disabled = true;
        els.btnBioUnlock.setAttribute("aria-busy", "true");
        els.btnBioUnlock.classList.remove("is-error", "is-cooldown");
        els.btnBioUnlock.classList.add("is-verifying");
        if (els.bioMsg) els.bioMsg.textContent = "جارٍ التحقق...";
        await Biometrics.authenticate("app", "مغلق بالسمات الحيوية");
        unlockAppUi();
        showToast("تم فتح SAAD بنجاح.", "success", 1800);
        resolve(true);
      } catch (_) {
        // Error shake, then a short cooldown so taps cannot spam the prompt.
        els.btnBioUnlock.classList.add("is-error", "is-cooldown");
        els.bioMsg.textContent = "لم يكتمل التحقق، اضغط الأيقونة للمحاولة مجدداً.";
        await new Promise((r) => setTimeout(r, 1200));
        els.btnBioUnlock.classList.remove("is-error", "is-cooldown");
        if (els.bioMsg) els.bioMsg.textContent = "اضغط الأيقونة للفتح";
      } finally {
        verifying = false;
        els.btnBioUnlock.disabled = false;
        els.btnBioUnlock.removeAttribute("aria-busy");
        els.btnBioUnlock.classList.remove("is-verifying");
      }
    };

    els.btnBioUnlock.onclick = attemptUnlock;
    attemptUnlock();
  });
}

function initBiometricRelockListeners() {
  const nb = getNativeBridge();
  // On native Android, SaadBiometricLockManager handles pause/resume relock natively.
  if (nb?.isNative && nb.SaadNative?.securityGetStatus) return;
  const onBackground = () => {
    if (Store.prefs.appBiometricLock && Biometrics.hasCredential("app")) {
      lastBackgroundAtMs = Date.now();
    }
  };
  const onForeground = () => {
    if (!Store.prefs.appBiometricLock || !Biometrics.hasCredential("app")) return;
    if (lastBackgroundAtMs && Date.now() - lastBackgroundAtMs >= BIOMETRIC_RELOCK_AFTER_MS) {
      lastBackgroundAtMs = 0;
      lockAppUi();
      enforceBiometricLockIfNeeded().then(() => {
        if (!checkMaintenanceMode()) renderCurrentRoute({ restoreScroll: true });
      });
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) onBackground();
    else onForeground();
  });
  nb?.App?.addListener?.("appStateChange", ({ isActive }) => {
    if (isActive) onForeground();
    else onBackground();
  })?.catch?.(() => {});
}

function checkMaintenanceMode() {
  const isMaint = Boolean(Store.runtime?.maintenanceMode) && !Store.roles.isDeveloper;
  if (isMaint) {
    els.maintMessage.textContent =
      Store.runtime.maintenanceMessage || "نعمل حالياً على تحسينات سريعة وسنعود إليك قريباً.";
    els.appShell.classList.add("hidden");
    els.maintScreen.classList.remove("hidden");
    refreshIcons(els.maintScreen);
    return true;
  }
  els.maintScreen.classList.add("hidden");
  els.appShell.classList.remove("hidden");
  return false;
}

/* ============================================================================
 * 12. ربط الأحداث الثابتة والإقلاع اللحظي (Local-First Bootstrap)
 * ========================================================================== */

function bindGlobalEvents() {
  els.bannerLogoLink?.addEventListener("click", (e) => {
    e.preventDefault();
    haptic("light");
    navigate("discover");
  });

  els.btnTheme?.addEventListener("click", toggleSaadTheme);
  window.addEventListener("saad:theme-changed", (e) => {
    const t = e?.detail?.theme || (document.documentElement.dataset.sfqTheme === "light" ? "light" : "dark");
    syncSaadThemeButton(t);
  });
  els.btnOpenSearch?.addEventListener("click", openSmartSearch);
  els.btnCloseSearch?.addEventListener("click", closeSmartSearch);
  els.btnClearSearch?.addEventListener("click", () => {
    clearTimeout(searchRenderTimer);
    els.searchInput.value = "";
    searchState.limit = SAAD_SEARCH_STEP;
    syncSaadSearchUrl();
    els.searchInput.focus();
    renderSmartSearchResults();
  });
  document.getElementById("btn-search-reset")?.addEventListener("click", () => {
    resetSaadSearchFilters();
    showToast("تمت إعادة ضبط فلاتر البحث.", "default", 2000);
  });
  els.searchInput?.addEventListener("input", () => {
    clearTimeout(searchRenderTimer);
    searchRenderTimer = setTimeout(() => {
      searchState.limit = SAAD_SEARCH_STEP;
      syncSaadSearchUrl();
      renderSmartSearchResults();
    }, 110);
  });
  els.searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...els.searchResults.querySelectorAll(".ss-focusable")];
      if (!items.length) return;
      e.preventDefault();
      const cur = items.findIndex((el) => el.classList.contains("ss-active"));
      const next = e.key === "ArrowDown" ? Math.min(items.length - 1, cur + 1) : Math.max(0, cur - 1);
      items.forEach((el) => el.classList.remove("ss-active"));
      items[next].classList.add("ss-active");
      items[next].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Escape" && els.searchInput.value) {
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(searchRenderTimer);
      els.searchInput.value = "";
      searchState.limit = SAAD_SEARCH_STEP;
      syncSaadSearchUrl();
      renderSmartSearchResults();
    } else if (e.key === "Enter") {
      const active = els.searchResults.querySelector(".ss-focusable.ss-active");
      if (active) { e.preventDefault(); active.click(); return; }
      clearTimeout(searchRenderTimer);
      searchState.limit = SAAD_SEARCH_STEP;
      recordRecentSearch(els.searchInput.value).catch(() => {});
      syncSaadSearchUrl();
      renderSmartSearchResults();
    }
  });
  document.querySelectorAll("[data-search-filter]").forEach((btn) => btn.addEventListener("click", () => {
    searchState.filter = btn.getAttribute("data-search-filter") || "all";
    searchState.limit = SAAD_SEARCH_STEP;
    syncSaadSearchUrl();
    renderSmartSearchResults();
  }));
  const sortSheet = document.getElementById("search-sort-sheet");
  const setSortOpen = (open) => {
    sortSheet?.classList.toggle("hidden", !open);
    document.getElementById("btn-search-sort")?.setAttribute("aria-expanded", String(open));
  };
  document.getElementById("btn-search-sort")?.addEventListener("click", () =>
    setSortOpen(sortSheet?.classList.contains("hidden")));
  document.querySelectorAll("[data-search-sort]").forEach((opt) => opt.addEventListener("click", () => {
    searchState.sort = opt.getAttribute("data-search-sort") || "relevance";
    searchState.limit = SAAD_SEARCH_STEP;
    setSortOpen(false);
    syncSaadSearchUrl();
    renderSmartSearchResults();
  }));
  document.addEventListener("click", (e) => {
    if (!sortSheet || sortSheet.classList.contains("hidden")) return;
    if (sortSheet.contains(e.target) || e.target.closest?.("#btn-search-sort")) return;
    setSortOpen(false);
  });
  document.getElementById("btn-search-free")?.addEventListener("click", () => {
    searchState.freeOnly = !searchState.freeOnly;
    searchState.limit = SAAD_SEARCH_STEP;
    syncSaadSearchUrl();
    renderSmartSearchResults();
  });
  document.getElementById("btn-search-offline")?.addEventListener("click", () => {
    searchState.offlineOnly = !searchState.offlineOnly;
    searchState.limit = SAAD_SEARCH_STEP;
    syncSaadSearchUrl();
    renderSmartSearchResults();
  });
  document.querySelectorAll("[data-search-time]").forEach((btn) => btn.addEventListener("click", () => {
    searchState.time = btn.getAttribute("data-search-time") || "all";
    searchState.limit = SAAD_SEARCH_STEP;
    syncSaadSearchUrl();
    renderSmartSearchResults();
  }));
  const searchSettingsSheet = document.getElementById("search-settings-sheet");
  const setSearchSettingsOpen = (open) => {
    searchSettingsSheet?.classList.toggle("hidden", !open);
    document.getElementById("btn-search-settings")?.setAttribute("aria-expanded", String(open));
    document.getElementById("btn-search-options")?.setAttribute("aria-expanded", String(open));
    if (open) syncSaadSearchControlsUI();
  };
  document.getElementById("btn-search-settings")?.addEventListener("click", () =>
    setSearchSettingsOpen(searchSettingsSheet?.classList.contains("hidden")));
  document.getElementById("btn-search-options")?.addEventListener("click", () =>
    setSearchSettingsOpen(searchSettingsSheet?.classList.contains("hidden")));
  document.getElementById("btn-close-search-settings")?.addEventListener("click", () => setSearchSettingsOpen(false));
  document.addEventListener("click", (e) => {
    if (!searchSettingsSheet || searchSettingsSheet.classList.contains("hidden")) return;
    if (searchSettingsSheet.contains(e.target)) return;
    if (e.target.closest?.("#btn-search-settings, #btn-search-options")) return;
    setSearchSettingsOpen(false);
  });
  document.getElementById("search-setting-recents")?.addEventListener("change", (e) => {
    saveSaadSearchSettings({ ...getSaadSearchSettings(), showRecents: e.target.checked });
    renderSmartSearchResults();
  });
  document.getElementById("search-setting-trending")?.addEventListener("change", (e) => {
    saveSaadSearchSettings({ ...getSaadSearchSettings(), showTrending: e.target.checked });
    renderSmartSearchResults();
  });
  // الكتابة بالصوت الذكية في بحث SAAD — سجل لغات قابل للتوسع:
  // لإضافة لغة جديدة مستقبلاً أضف سطراً واحداً هنا فقط، فيظهر في ضبط البحث
  // ويعمل في الكشف التلقائي وسلسلة البدائل دون أي إعادة بناء.
  const SAAD_VOICE_LANGUAGES = [
    { code: "ar-YE", label: "العربية", short: "عربي", fallbacks: ["ar-SA", "ar"] },
    { code: "en-US", label: "English", short: "EN", fallbacks: ["en-GB", "en"] },
    { code: "tr-TR", label: "Türkçe", short: "TR", fallbacks: ["tr"] }
  ];
  const voiceLangPref = () => {
    try { return localStorage.getItem("saad-voice-lang") || "auto"; } catch (_) { return "auto"; }
  };
  const detectVoiceLanguage = () => {
    const pref = voiceLangPref();
    if (pref !== "auto" && SAAD_VOICE_LANGUAGES.some((l) => l.code === pref)) return pref;
    // تلقائي: خط النص الحالي، ثم آخر لغة نجحت، ثم لغة الواجهة، ثم لغات الجهاز
    const text = els.searchInput?.value || "";
    if (/[\u0600-\u06FF]/.test(text)) return "ar-YE";
    if (/[ğşıİĞŞ]/.test(text)) return "tr-TR";
    if (/[a-zA-Z]/.test(text)) return "en-US";
    try {
      const last = localStorage.getItem("saad-voice-last-lang");
      if (last && SAAD_VOICE_LANGUAGES.some((l) => l.code === last)) return last;
    } catch (_) {}
    const ui = (document.documentElement.lang || "").toLowerCase();
    const byUi = SAAD_VOICE_LANGUAGES.find((l) => l.code.toLowerCase().startsWith(ui.split("-")[0]));
    if (byUi) return byUi.code;
    for (const nav of navigator.languages || [navigator.language]) {
      const hit = SAAD_VOICE_LANGUAGES.find((l) => l.code.toLowerCase().startsWith(String(nav).toLowerCase().split("-")[0]));
      if (hit) return hit.code;
    }
    return SAAD_VOICE_LANGUAGES[0].code;
  };
  const voiceLangChain = (startCode) => {
    const entry = SAAD_VOICE_LANGUAGES.find((l) => l.code === startCode) || SAAD_VOICE_LANGUAGES[0];
    const chain = [entry.code, ...(entry.fallbacks || [])];
    for (const l of SAAD_VOICE_LANGUAGES) if (!chain.includes(l.code)) chain.push(l.code);
    return chain;
  };
  const voiceLangLabel = (code) =>
    SAAD_VOICE_LANGUAGES.find((l) => l.code === code)?.label || code;
  // اختيار لغة الصوت في ضبط البحث: كبسولات تتولد من السجل نفسه
  const renderVoiceLangChips = () => {
    const row = document.getElementById("search-voice-lang-row");
    if (!row) return;
    const pref = voiceLangPref();
    const options = [{ code: "auto", label: "تلقائي" }, ...SAAD_VOICE_LANGUAGES];
    row.innerHTML = options.map((l) =>
      `<button type="button" class="filter-chip search-filter-chip search-voice-lang-chip${pref === l.code ? " is-active" : ""}" data-voice-lang="${l.code}" aria-pressed="${pref === l.code}"><span>${l.label}</span></button>`
    ).join("");
    row.querySelectorAll("[data-voice-lang]").forEach((chip) => chip.addEventListener("click", () => {
      try { localStorage.setItem("saad-voice-lang", chip.getAttribute("data-voice-lang")); } catch (_) {}
      renderVoiceLangChips();
      const code = chip.getAttribute("data-voice-lang");
      showToast(code === "auto" ? "لغة الصوت: تلقائي، نتعرفها من كلامك وسياقك." : `لغة الصوت: ${voiceLangLabel(code)}`, "default", 2200);
    }));
  };
  renderVoiceLangChips();

  let saadVoiceSession = null;
  const voiceBtn = document.getElementById("btn-search-voice");
  const setVoiceUi = (listening, langCode) => {
    if (!voiceBtn) return;
    voiceBtn.classList.toggle("is-listening", listening);
    voiceBtn.setAttribute("aria-pressed", String(listening));
    voiceBtn.setAttribute("aria-label", listening ? "إيقاف الكتابة بالصوت" : "الكتابة بالصوت");
    voiceBtn.title = listening
      ? `أستمع الآن (${voiceLangLabel(langCode)})، اضغط للإيقاف`
      : "الكتابة بالصوت";
  };
  const applyVoiceText = (session, interim) => {
    const parts = [session.baseText, session.finalText, interim].map((s) => (s || "").trim()).filter(Boolean);
    els.searchInput.value = parts.join(" ");
    els.btnClearSearch?.classList.toggle("hidden", !els.searchInput.value);
    searchState.limit = SAAD_SEARCH_STEP;
    syncSaadSearchUrl();
    renderSmartSearchResults();
  };
  const endVoiceSession = (session, { focus = true } = {}) => {
    if (saadVoiceSession === session) saadVoiceSession = null;
    clearTimeout(session.silenceTimer);
    setVoiceUi(false, session.lang);
    const q = els.searchInput.value.trim();
    if (q && session.gotFinal) recordRecentSearch(q).catch(() => {});
    if (focus) els.searchInput.focus({ preventScroll: true });
  };
  const stopVoiceSession = (session) => {
    session.wantListening = false;
    clearTimeout(session.silenceTimer);
    try { session.rec?.stop(); } catch (_) {}
    try { session.native?.stopSpeechRecognition?.(); } catch (_) {}
    // إن لم يصل حدث end سريعاً نغلق الواجهة بأنفسنا حتى لا تعلق
    setTimeout(() => { if (saadVoiceSession === session) endVoiceSession(session); }, 600);
  };
  const armSilenceTimer = (session) => {
    clearTimeout(session.silenceTimer);
    session.silenceTimer = setTimeout(() => {
      if (session.wantListening) {
        showToast("توقف الاستماع لعدم سماع كلام، اضغط الميكروفون للاستكمال.", "default", 2600);
        stopVoiceSession(session);
      }
    }, 7000);
  };
  const voiceErrorMessage = (err) => ({
    "not-allowed": "الميكروفون محظور لهذا الموقع. اسمح به من إعدادات المتصفح بجانب شريط العنوان ثم حاول، أو استخدم ميكروفون لوحة المفاتيح.",
    "service-not-allowed": "خدمة التعرف على الصوت محظورة في هذا المتصفح. جرّب Chrome أو استخدم ميكروفون لوحة المفاتيح.",
    "audio-capture": "الميكروفون مشغول أو غير متاح الآن. أغلق أي تطبيق يستخدمه ثم حاول مرة أخرى.",
    "network": "تعذر الوصول لخدمة التعرف على الصوت، تحقق من الاتصال ثم حاول مرة أخرى.",
    "no-speech": "لم أسمع كلاماً واضحاً، قرّب الهاتف وتحدث ثم حاول مرة أخرى.",
    "language-not-supported": "هذه اللغة غير مدعومة صوتياً في متصفحك، جرّب لغة أخرى من ضبط البحث.",
    "PERMISSION_DENIED": "لم يُسمح بالميكروفون. اسمح به من إعدادات الهاتف: التطبيقات، SAAD، الأذونات، الميكروفون، ثم حاول مرة أخرى.",
    "SERVICE_UNAVAILABLE": "خدمة التعرف على الصوت غير متاحة على هذا الجهاز، استخدم ميكروفون لوحة المفاتيح.",
    "LANGUAGE_NOT_SUPPORTED": "هذه اللغة غير مدعومة صوتياً على جهازك، جرّب لغة أخرى من ضبط البحث.",
    "LANGUAGE_UNAVAILABLE": "حزمة هذه اللغة الصوتية غير متاحة على جهازك، جرّب لغة أخرى من ضبط البحث.",
    "NO_MATCH": "لم أسمع كلاماً واضحاً، قرّب الهاتف وتحدث ثم حاول مرة أخرى.",
    "NO_SPEECH": "لم أسمع كلاماً واضحاً، قرّب الهاتف وتحدث ثم حاول مرة أخرى.",
    "NETWORK": "تعذر الوصول لخدمة التعرف على الصوت، تحقق من الاتصال ثم حاول مرة أخرى.",
    "AUDIO_CAPTURE": "الميكروفون مشغول أو غير متاح الآن. أغلق أي تطبيق يستخدمه ثم حاول مرة أخرى.",
    "RECOGNIZER_BUSY": "خدمة التعرف على الصوت مشغولة الآن، انتظر لحظة ثم حاول مرة أخرى.",
    "ABORTED": "",
    "aborted": ""
  }[err] || "تعذر التعرف على الصوت، حاول مرة أخرى.");

  const startVoiceRecognition = async (session) => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const lang = session.chain[session.chainIndex];
    session.lang = lang;
    const rec = new Recognition();
    session.rec = rec;
    rec.lang = lang;
    rec.interimResults = true;      // نتائج جزئية حية أثناء الكلام
    rec.continuous = true;          // جلسة ممتدة مع إيقاف/استكمال يدوي
    rec.maxAlternatives = 3;        // بدائل نختار أوثقها
    // معالجة على الجهاز إن توفرت حزمة اللغة (Chrome 139+): أسرع وأكثر خصوصية،
    // وإن لم تتوفر يبقى التعرف السحابي للمتصفح كما هو دون تعطيل.
    try {
      if (typeof Recognition.available === "function") {
        const status = await Recognition.available({ langs: [lang], processLocally: true });
        if (status === "available") rec.processLocally = true;
        else if (status === "downloadable" && typeof Recognition.install === "function") {
          Recognition.install({ langs: [lang], processLocally: true }).catch(() => {});
        }
      }
    } catch (_) {}
    // انحياز سياقي لمصطلحات البحث الأخيرة والرائجة إن دعمها المتصفح
    try {
      if (typeof window.SpeechRecognitionPhrase === "function" && "phrases" in rec) {
        const terms = [...document.querySelectorAll(".search-recent-term span, .search-tag-pill span")]
          .map((el) => el.textContent.trim()).filter(Boolean).slice(0, 20);
        if (terms.length) rec.phrases = terms.map((t) => new window.SpeechRecognitionPhrase(t, 2));
      }
    } catch (_) {}
    rec.onresult = (ev) => {
      session.gotResult = true;
      armSilenceTimer(session);
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        let best = result[0];
        for (let a = 1; a < result.length; a++) {
          if ((result[a].confidence || 0) > (best.confidence || 0)) best = result[a];
        }
        const text = (best?.transcript || "").trim();
        if (!text) continue;
        if (result.isFinal) {
          session.gotFinal = true;
          try { localStorage.setItem("saad-voice-last-lang", session.chain[0]); } catch (_) {}
          const cmd = text.replace(/[.!؟?،,]/g, "").trim().toLowerCase();
          if (["امسح", "مسح", "clear", "sil", "temizle"].includes(cmd)) {
            session.baseText = ""; session.finalText = "";
            applyVoiceText(session, "");
            continue;
          }
          if (["ابحث", "بحث", "search", "ara"].includes(cmd)) { stopVoiceSession(session); continue; }
          session.finalText = [session.finalText, text].filter(Boolean).join(" ");
        } else {
          interim = [interim, text].filter(Boolean).join(" ");
        }
      }
      applyVoiceText(session, interim);
    };
    rec.onspeechstart = () => { voiceBtn?.style.setProperty("--voice-level", "0.9"); armSilenceTimer(session); };
    rec.onspeechend = () => voiceBtn?.style.setProperty("--voice-level", "0.35");
    rec.onerror = (ev) => {
      const err = ev.error || "";
      // لغة غير مدعومة: نجرّب التالية في السلسلة تلقائياً دون إزعاج المستخدم
      if (err === "language-not-supported" && session.wantListening && session.chainIndex < session.chain.length - 1) {
        session.chainIndex += 1;
        session.rec = null;
        startVoiceRecognition(session).catch(() => {});
        return;
      }
      if (err === "no-speech" && session.wantListening && !session.gotResult && session.restarts < 2) {
        session.restarts += 1;
        return; // onend سيعيد التشغيل
      }
      session.wantListening = false;
      const msg = voiceErrorMessage(err);
      if (msg) showToast(msg, "warning", 4200);
      if (err === "not-allowed" || err === "service-not-allowed") els.searchInput.focus({ preventScroll: true });
    };
    rec.onend = () => {
      voiceBtn?.style.removeProperty("--voice-level");
      if (saadVoiceSession !== session) return;
      // المتصفح ينهي الجلسة من نفسه أحياناً: نستكمل ما دام المستخدم يريد الاستماع
      if (session.wantListening && session.restarts < 6) {
        session.restarts += 1;
        session.baseText = els.searchInput.value.trim();
        session.finalText = "";
        setTimeout(() => { if (session.wantListening) startVoiceRecognition(session).catch(() => endVoiceSession(session)); }, 250);
        return;
      }
      endVoiceSession(session);
    };
    setVoiceUi(true, lang);
    armSilenceTimer(session);
    rec.start();
  };

  voiceBtn?.addEventListener("click", async () => {
    if (saadVoiceSession?.wantListening) { stopVoiceSession(saadVoiceSession); return; }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    // في APK نستخدم تعرف أندرويد الأصلي أولاً دائماً: WebView لا يوفر
    // webkitSpeechRecognition بثبات، واستدعاؤه بلا إذن ميكروفون معلن
    // كان يغلق التطبيق فوراً. الإذن يطلبه النظام عند هذه الضغطة فقط.
    const native = window.Capacitor?.Plugins?.SaadNative;
    const isNativeApp = typeof window.Capacitor?.isNativePlatform === "function"
      && window.Capacitor.isNativePlatform();
    if (isNativeApp && typeof native?.startSpeechRecognition === "function") {
      const lang = detectVoiceLanguage();
      const session = {
        rec: null, native, wantListening: true, chain: voiceLangChain(lang), chainIndex: 0,
        lang, baseText: els.searchInput.value.trim(), finalText: "",
        restarts: 0, gotResult: false, gotFinal: false, silenceTimer: 0
      };
      saadVoiceSession = session;
      let listener = null;
      try {
        setVoiceUi(true, lang);
        showToast(`تحدث الآن (${voiceLangLabel(lang)})، نكتب بحثك صوتياً… اضغط الميكروفون للإيقاف.`, "default", 2600);
        listener = await native.addListener?.("speechRecognition", (ev) => {
          if (saadVoiceSession !== session) return;
          if (ev?.type === "partial" && ev.transcript) {
            session.gotResult = true;
            armSilenceTimer(session);
            applyVoiceText(session, String(ev.transcript).trim());
          } else if (ev?.type === "rms") {
            voiceBtn?.style.setProperty("--voice-level", String(ev.level ?? 0.5));
          } else if (ev?.type === "speechstart") {
            voiceBtn?.style.setProperty("--voice-level", "0.9");
            armSilenceTimer(session);
          } else if (ev?.type === "speechend") {
            voiceBtn?.style.setProperty("--voice-level", "0.35");
          }
        });
        armSilenceTimer(session);
        const res = await native.startSpeechRecognition({ lang, interimResults: true });
        const text = String(res?.transcript || res?.text || "").trim();
        if (text) {
          session.gotFinal = true;
          try { localStorage.setItem("saad-voice-last-lang", lang); } catch (_) {}
          const cmd = text.replace(/[.!؟?،,]/g, "").trim().toLowerCase();
          if (["امسح", "مسح", "clear", "sil", "temizle"].includes(cmd)) {
            session.baseText = ""; session.finalText = "";
            applyVoiceText(session, "");
          } else if (!["ابحث", "بحث", "search", "ara"].includes(cmd)) {
            session.finalText = text;
            applyVoiceText(session, "");
          }
        }
      } catch (err) {
        const msg = voiceErrorMessage(err?.code || err?.error || "");
        if (msg) showToast(msg, "warning", 5200);
      } finally {
        try { await listener?.remove?.(); } catch (_) {}
        voiceBtn?.style.removeProperty("--voice-level");
        if (saadVoiceSession === session) endVoiceSession(session);
        else setVoiceUi(false, lang);
      }
      return;
    }
    if (isNativeApp) {
      // نسخة APK أقدم بلا جسر صوتي: لا نلمس WebView حتى لا يغلق التطبيق
      els.searchInput.focus({ preventScroll: false });
      showToast("خدمة التعرف على الصوت غير متاحة على هذا الجهاز، استخدم ميكروفون لوحة المفاتيح.", "warning", 5200);
      return;
    }
    if (!Recognition) {
      // بديل عملي: نركز حقل البحث لتظهر لوحة المفاتيح بميكروفونها (سامسونج/Gboard)
      els.searchInput.focus({ preventScroll: false });
      showToast("هذا المتصفح لا يوفر التعرف على الصوت داخل الصفحة. استخدم ميكروفون لوحة المفاتيح الظاهرة الآن، أو افتح SAAD في Chrome.", "warning", 5200);
      return;
    }
    if (!window.isSecureContext) {
      showToast("الكتابة بالصوت تحتاج اتصالاً آمناً HTTPS.", "warning", 3600);
      return;
    }
    try {
      const perm = await navigator.permissions?.query?.({ name: "microphone" });
      if (perm?.state === "denied") {
        showToast(voiceErrorMessage("not-allowed"), "warning", 5200);
        els.searchInput.focus({ preventScroll: true });
        return;
      }
    } catch (_) {}
    const startLang = detectVoiceLanguage();
    const session = {
      rec: null, wantListening: true, chain: voiceLangChain(startLang), chainIndex: 0,
      lang: startLang, baseText: els.searchInput.value.trim(), finalText: "",
      restarts: 0, gotResult: false, gotFinal: false, silenceTimer: 0
    };
    saadVoiceSession = session;
    try {
      await startVoiceRecognition(session);
      showToast(`تحدث الآن (${voiceLangLabel(startLang)})، نكتب بحثك صوتياً… اضغط الميكروفون للإيقاف.`, "default", 2600);
    } catch (_) {
      session.wantListening = false;
      endVoiceSession(session);
      showToast("تعذر بدء الكتابة بالصوت، حاول مرة أخرى.", "warning", 3200);
    }
  });
  // الشريط السفلي العائم يرتفع فوق لوحة المفاتيح بدل أن يختفي خلفها
  const syncSearchBottomBar = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    const lift = document.activeElement === els.searchInput
      ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      : 0;
    document.documentElement.style.setProperty("--search-kb-lift", `${Math.round(lift)}px`);
  };
  window.visualViewport?.addEventListener("resize", syncSearchBottomBar);
  window.visualViewport?.addEventListener("scroll", syncSearchBottomBar);
  els.searchInput?.addEventListener("blur", () => {
    document.documentElement.style.setProperty("--search-kb-lift", "0px");
  });
  els.searchInput?.addEventListener("focus", syncSearchBottomBar);
  document.getElementById("btn-search-filters-toggle")?.addEventListener("click", (e) => {
    const open = els.searchPage.classList.toggle("tools-open");
    e.currentTarget.setAttribute("aria-expanded", String(open));
  });
  syncSearchBottomBar();
  document.getElementById("btn-search-load-more")?.addEventListener("click", () => {
    searchState.limit += SAAD_SEARCH_STEP;
    renderSmartSearchResults();
  });
  document.getElementById("btn-search-share")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    const url = saadShareUrl(buildSaadSearchHash());
    runButtonAction(btn, async () => {
      try {
        await navigator.clipboard.writeText(url);
        showToast("نُسخ رابط البحث.", "success");
        return true;
      } catch {
        showToast(url, "default", 5000);
        return false;
      }
    }, { loadingText: "جارٍ النسخ...", doneText: "تم النسخ" });
  });

  /* هيدر ذكي عالمي: يختفي عند النزول ويظهر عند الصعود — transform فقط بلا قفزة تخطيط */
  (() => {
    const header = document.getElementById("app-header");
    if (!header) return;
    let lastY = window.scrollY || 0;
    let ticking = false;
    const show = () => document.body.classList.remove("header-hidden");
    const keyboardOpen = () => {
      const ae = document.activeElement;
      const typing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable);
      const vv = window.visualViewport;
      const shrunk = vv && window.innerHeight - vv.height > 140;
      return Boolean(typing || shrunk || header.contains(ae));
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const y = Math.max(0, window.scrollY || 0);
        const delta = y - lastY;
        if (y < 80 || keyboardOpen() || document.body.classList.contains("no-scroll")) {
          show();
        } else if (delta > 8 && y > 140) {
          document.body.classList.add("header-hidden");
        } else if (delta < -8) {
          show();
        }
        if (Math.abs(delta) > 2) lastY = y;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("hashchange", () => { lastY = 0; show(); });
    document.addEventListener("focusin", () => { if (keyboardOpen()) show(); });
  })();

  els.btnCloseAnnouncement?.addEventListener("click", () => {
    announcementDismissed = true;
    els.announcementBar.classList.add("hidden");
  });

  els.btnGoOfflineLibrary?.addEventListener("click", () => navigate("my-space?tab=offline"));
  els.btnRetryMaint?.addEventListener("click", (e) => {
    runButtonAction(e.currentTarget, async () => {
      try {
        await loadInitialCoreData();
        if (!checkMaintenanceMode()) {
          applyAppChrome();
          renderCurrentRoute();
          showToast("عاد التطبيق للعمل بنجاح.", "success");
          return true;
        }
        showToast("التطبيق ما زال في وضع الصيانة مؤقتاً.", "warning");
        return false;
      } catch (_) {
        showToast("تعذر الاتصال بالخادم، حاول مجدداً.", "danger");
        return false;
      }
    }, { loadingText: "جارٍ المحاولة..." });
  });

  document.querySelectorAll("[data-open-page]").forEach((btn) => {
    btn.addEventListener("click", () => openOfficialPage(btn.getAttribute("data-open-page")));
  });

  window.addEventListener("hashchange", () => renderCurrentRoute({ restoreScroll: true }));
  window.addEventListener("online", () => {
    updateConnectivityUI();
    showToast("عاد الاتصال بالإنترنت.", "success", 2200);
    loadInitialCoreData().catch(() => {});
    // عودة الاتصال = إعادة فحص استحقاق كل النسخ الأوفلاين فوراً
    revalidateAllOfflineEntitlements().catch(() => {});
  });
  window.addEventListener("offline", updateConnectivityUI);
  window.addEventListener("saad:incoming-file-error", (e) => {
    showToast(e?.detail || "تعذر استيراد الملف الخارجي.", "warning", 4000);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      BackButton.dispatchTop();
    }
  });

  BackButton.initNativeListener(() => goBack("discover"), {
    onExitPrompt: (msg) => showToast(msg, "default", 2000)
  });

  subscribeStore((_, reason) => {
    if (reason === "auth_signed_out") DeepLinksShortcuts.clearCloudShortcut();
    if (
      reason === "core_loaded" ||
      reason === "auth_synced" ||
      reason === "auth_signed_out" ||
      reason === "user_profile_updated" ||
      reason === "profile_switched"
    ) {
      searchPoolCache = null;
      applyAppChrome();
      if (!checkMaintenanceMode()) {
        renderCurrentRoute({ restoreScroll: true });
      }
      return;
    }
    // مزامنة لحظية من جهاز آخر: حدّث الواجهة بهدوء دون مقاطعة القارئ
    if (String(reason).startsWith("realtime_") || reason === "entitlement_changed") {
      searchPoolCache = null;
      if (parseRoute().page === "search") renderSmartSearchResults();
      if (ReaderEngine.isOpen()) return;
      clearTimeout(realtimeRenderTimer);
      realtimeRenderTimer = setTimeout(() => {
        applyAppChrome();
        if (checkMaintenanceMode() || ReaderEngine.isOpen()) return;
        // تقدم القراءة/البودكاست يصل كل ثوانٍ أثناء التشغيل؛ إعادة رسم صفحة
        // التفاصيل كاملة عند كل مزامنة تُومضها بين هيكل ومحتوى. الصفحة
        // المفتوحة تحدّث أزرارها حياً أصلاً، فلا رسم كاملاً هنا.
        const page = parseRoute().page;
        const detailPage = ["book", "author", "podcast", "episode", "local-book"].includes(page);
        if (detailPage && reason !== "entitlement_changed") return;
        renderCurrentRoute({ restoreScroll: true });
      }, 350);
    }
    if (reason === "recent_searches_changed" && parseRoute().page === "search") {
      renderSmartSearchResults();
    }
  });
}

async function bootstrap() {
  hydrateFromCache();
  const statusColor = initAppTheme();
  bindGlobalEvents();
  initBiometricRelockListeners();
  initReaderSecurityGuard();
  ContentShield.init();
  FileGateways.init(getAppContext());
  DeepLinksShortcuts.init(getAppContext());
  DownloadsRemindersStorage.init(getAppContext());
  StatsEngine.init(getAppContext());
  BiometricPrivacy.init(getAppContext());
  window.addEventListener(BIOMETRIC_SYNC_EVENT, (ev) => {
    if (typeof ev?.detail?.enabled === "boolean") {
      Store.prefs = { ...Store.prefs, appBiometricLock: ev.detail.enabled };
    }
  });
  SystemTouches.init(getAppContext());
  GoogleDriveSync.init(getAppContext());
  PreferencesEngine.init(Store, isKidsModeActive);
  applyAppChrome();
  refreshIcons(document.body);

  // الوضع الافتراضي خارج القارئ السحابي: التصوير متاح للتسويق والكتب المحلية
  ScreenControl.setScreenshotProtection(false).catch(() => {});
  ScreenControl.configureStatusBar({ color: statusColor, darkIcons: document.documentElement.dataset.sfqTheme === "light" }).catch(() => {});

  Engines.podcast?.player?.bindContext?.(getAppContext());

  const lockPromise = enforceBiometricLockIfNeeded();
  // إخفاء شاشة الإقلاع بعد جاهزية الإطار الأول (القفل أو التطبيق) حتى لا تحجب شاشة البصمة
  ScreenControl.hideSplash().catch(() => {});
  const unlocked = await lockPromise;
  if (!unlocked) return;

  await renderCurrentRoute({ restoreScroll: false });

  // ضمان تحديث حالة القفل الأصلي قبل استهلاك روابط/إشعارات البدء البارد
  await BiometricPrivacy.refreshStatus?.().catch(() => {});

  // تهيئة الروابط العميقة وفتح الملفات من الهاتف والواتساب وإشعارات النظام وFCM
  const routeFromBridge = async (targetRoute) => {
    if (!(await DeepLinksShortcuts.handleRoute(targetRoute))) navigate(targetRoute);
  };
  DeepLinksBridge.init({
    onRoute: routeFromBridge,
    onIncomingFile: (fileObj) => handleIncomingExternalFile(fileObj)
  }).catch(() => {});

  NotificationsBridge.init({
    topic: "saad_all", topics: ["new_books", "app_updates"],
    onNavigateRoute: routeFromBridge,
    onToast: (msg, variant) => showToast(msg, variant)
  }).catch(() => {});

  consumePendingRedirectAuth().catch(() => {});

  // ترحيل أي تنزيلات قديمة بنص صريح إلى AES-GCM في الخلفية
  LocalVault.migrateVaultEncryption().catch(() => {});

  // loadInitialCoreData و syncUserSession يُطلقان أحداث المتجر التي تعيد الرسم تلقائياً مرة واحدة فقط
  loadInitialCoreData().catch(() => {});

  onAuthStateChanged(auth, async (firebaseUser) => {
    await syncUserSession(firebaseUser);
  });
}

NativeAndroidBridge.init().then(() => I18nEngine.init()).catch(() => {});
initNavigationBack({ navigate, goBack, parseRoute, showToast, closeSheet, exitApp: () => NativeAndroidBridge.exitApp() });
AppEventBus.on(APP_EVENTS.SYSTEM_THEME_CHANGED, ({ isDark }) => {
  try { if (localStorage.getItem("saad_theme_v1") !== "auto") return; } catch (_) { return; }
  const next = isDark ? "dark" : "light";
  document.documentElement.dataset.sfqTheme = next;
  syncSaadThemeButton(next);
  NativeAndroidBridge.setSystemBarsAppearance(isDark);
});
bootstrap().then(() => { AppEventBus.emit(APP_EVENTS.APP_READY, {}); NativeAndroidBridge.notifyAppReady(); NativeAndroidBridge.setSystemBarsAppearance(document.documentElement.dataset.sfqTheme !== "light"); }).catch(() => NativeAndroidBridge.notifyAppReady());
