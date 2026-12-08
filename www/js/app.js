import {
  auth,
  APP_VERSION,
  PUBLIC_SITE_URL,
  loginWithGoogle,
  consumePendingRedirectAuth,
  loginWithEmail,
  registerWithEmail,
  resetPassword,
  logoutUser,
  onAuthStateChanged
} from "./firebase-config.js";
import {
  Store,
  subscribeStore,
  hydrateFromCache,
  loadInitialCoreData,
  syncUserSession,
  fetchOfficialPage,
  checkUpdateAvailable,
  normalizeArabic,
  getActiveProfile,
  isKidsModeActive,
  getBookCoverUrl,
  getAuthorAvatarUrl,
  getBrandLogoUrl,
  getUserDisplayName,
  getUserAvatarUrl,
  getVisibleBooks,
  LocalVault,
  toggleFavoriteBook,
  updatePreferences
} from "./core-sync.js";
import {
  haptic,
  Biometrics,
  BackButton,
  ShareBridge,
  ScreenControl
} from "./native-bridge.js";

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
  bannerLogoFallback: document.getElementById("banner-logo-fallback"),
  btnOpenSearch: document.getElementById("btn-open-smart-search"),
  btnAccountHub: document.getElementById("btn-account-hub"),
  headerAvatar: document.getElementById("header-user-avatar"),
  headerUserIcon: document.getElementById("header-user-icon"),
  offlineBanner: document.getElementById("offline-banner"),
  btnGoOfflineLibrary: document.getElementById("btn-go-offline-library"),
  appView: document.getElementById("app-view"),
  appFooter: document.getElementById("app-footer"),
  devCreditWrap: document.getElementById("dev-credit-wrap"),
  footerCopy: document.getElementById("footer-copy"),
  dock: document.getElementById("morphing-dock"),
  readerRoot: document.getElementById("reader-root"),
  podcastBubbleRoot: document.getElementById("podcast-bubble-root"),
  searchOverlay: document.getElementById("search-overlay"),
  searchInput: document.getElementById("smart-global-search"),
  btnClearSearch: document.getElementById("btn-clear-search"),
  btnCloseSearch: document.getElementById("btn-close-smart-search"),
  searchResults: document.getElementById("smart-global-results"),
  sheetRoot: document.getElementById("sheet-root"),
  toastRoot: document.getElementById("toast-root")
};

const Engines = {
  discovery: null,
  reader: null,
  podcast: null,
  library: null,
  author: null,
  settings: null
};

const scrollPositions = new Map();
let currentRouteKey = "discover";
let currentRouteFull = "discover";
let announcementDismissed = false;
let appUnlocked = false;
let localSearchIndexCache = [];

export function registerEngine(name, engineObj) {
  if (name && engineObj && typeof engineObj === "object") {
    Engines[name] = engineObj;
  }
}

/* ============================================================================
 * 2. أدوات الواجهة الموحّدة (الأيقونات، الإشعارات، الشرائح الزجاجية، البطاقات)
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

export function showToast(message, variant = "default", durationMs = 3200) {
  if (!els.toastRoot || !message) return;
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
  document.body.classList.remove("no-scroll");
  BackButton.remove("active_sheet");
}

export function formatGreeting() {
  const hour = new Date().getHours();
  const isSignedIn = Boolean(Store.user);
  const name = getUserDisplayName();

  if (!isSignedIn) {
    if (hour >= 5 && hour < 12) return "صباح الخير وحيّاك الله في منصة ص";
    if (hour >= 18 || hour < 5) return "مساء الخير وحيّاك الله في منصة ص";
    return "حيّاك الله في منصة ص";
  }

  const firstName = name.split(/\s+/)[0] || name;
  if (hour >= 5 && hour < 12) return `صباح الخير وحيّاك الله يا ${firstName}`;
  if (hour >= 18 || hour < 5) return `مساء الخير وحيّاك الله يا ${firstName}`;
  return `حيّاك الله يا ${firstName}`;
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
  const badgeHtml = book.isFree
    ? `<span class="book-badge-top book-badge-free">مجاني</span>`
    : canReadBookFull(book)
    ? `<span class="book-badge-top book-badge-vip">متاح لك</span>`
    : `<span class="book-badge-top book-badge-vip">للمشتركين</span>`;

  return `
    <article class="book-card ${mode === "list" ? "list-mode" : ""}" data-open-book="${escapeHtml(book.id)}">
      <div class="book-cover-stage">
        ${
          cover
            ? `<img class="book-cover-img" src="${escapeHtml(cover)}" alt="${escapeHtml(book.title)}" loading="lazy" decoding="async" />`
            : `<div class="book-cover-img" style="display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;font-weight:700;color:var(--crimson-deep);">${escapeHtml(book.title)}</div>`
        }
        <span class="book-cover-spine" aria-hidden="true"></span>
        ${mode !== "list" ? badgeHtml : ""}
        <button
          type="button"
          class="book-fav-floating ${isFav ? "is-fav" : ""}"
          data-toggle-fav="${escapeHtml(book.id)}"
          aria-label="المفضلة"
        >
          <i data-lucide="heart"></i>
        </button>
      </div>
      <div class="book-card-body">
        <h3 class="book-card-title dir-auto">${escapeHtml(book.title)}</h3>
        <button
          type="button"
          class="book-card-author"
          data-open-author="${escapeHtml(book.authorId || book.authorName)}"
        >
          <span>${escapeHtml(book.authorName)}</span>
          <span class="verified-badge" aria-hidden="true"><i data-lucide="badge-check"></i></span>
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
      const showLabel = isActive || item.showLabel;
      return `
        <button
          type="button"
          class="dock-item ${isActive ? "active" : ""} ${toneClass} ${showLabel ? "" : "icon-only"}"
          data-dock-id="${escapeHtml(item.id)}"
          aria-label="${escapeHtml(item.label || item.id)}"
        >
          <i data-lucide="${escapeHtml(item.icon)}"></i>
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
      icon: "book-open",
      label: "مكتبتي",
      onClick: () => navigate("library")
    }
  ];

  if (!kids) {
    items.push({
      id: "podcast",
      icon: "headphones",
      label: "بودكاست",
      onClick: () => navigate("podcast")
    });
  }

  renderMorphingDock(items, { activeId: activeTab, hidden: false });
}

export function setContextualDock(items) {
  renderMorphingDock(items, { hidden: false });
}

export function hideDock() {
  renderMorphingDock([], { hidden: true });
}

/* ============================================================================
 * 4. تسجيل الدخول الحقيقي (Google + البريد الإلكتروني) والصفحات الرسمية
 * ========================================================================== */

export function promptLogin(reason = "سجّل دخولك لمزامنة قراءاتك واشتراكاتك عبر جميع أجهزتك.") {
  const bodySlot = openSheet({
    title: "الدخول إلى حسابك",
    icon: "user-round",
    bodyHtml: `
      <p style="font-size:0.9rem;color:var(--text-secondary);line-height:1.7;">${escapeHtml(reason)}</p>
      <button type="button" id="btn-auth-google" class="btn btn-primary btn-lg btn-block">
        <i data-lucide="log-in"></i>
        <span>المتابعة عبر حساب Google</span>
      </button>

      <div style="display:flex;align-items:center;gap:10px;margin:4px 0;color:var(--text-muted);font-size:0.8rem;">
        <span style="flex:1;height:1px;background:var(--border-hairline);"></span>
        <span>أو عبر البريد الإلكتروني</span>
        <span style="flex:1;height:1px;background:var(--border-hairline);"></span>
      </div>

      <div class="chips-scroll" style="justify-content:center;padding:0;">
        <button type="button" class="filter-chip active" data-auth-mode="login">تسجيل الدخول</button>
        <button type="button" class="filter-chip" data-auth-mode="register">حساب جديد</button>
      </div>

      <form id="form-email-auth" style="display:flex;flex-direction:column;gap:12px;">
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
        <button type="submit" id="btn-auth-email-submit" class="btn btn-dark btn-block">
          <i data-lucide="arrow-left"></i>
          <span>دخول بالبريد</span>
        </button>
        <button type="button" id="btn-auth-reset" class="footer-link-btn" style="align-self:center;">
          نسيت كلمة المرور؟
        </button>
      </form>
    `
  });

  if (!bodySlot) return;

  let mode = "login";
  const nameWrap = bodySlot.querySelector("#auth-name-wrap");
  const submitBtn = bodySlot.querySelector("#btn-auth-email-submit");
  const resetBtn = bodySlot.querySelector("#btn-auth-reset");

  bodySlot.querySelectorAll("[data-auth-mode]").forEach((chip) => {
    chip.addEventListener("click", () => {
      mode = chip.getAttribute("data-auth-mode");
      bodySlot.querySelectorAll("[data-auth-mode]").forEach((c) => c.classList.toggle("active", c === chip));
      nameWrap.classList.toggle("hidden", mode !== "register");
      resetBtn.classList.toggle("hidden", mode === "register");
      submitBtn.querySelector("span").textContent = mode === "register" ? "إنشاء الحساب" : "دخول بالبريد";
    });
  });

  bodySlot.querySelector("#btn-auth-google")?.addEventListener("click", async () => {
    try {
      await loginWithGoogle();
      closeSheet();
      showToast("حيّاك الله! تم تسجيل الدخول بنجاح.", "success");
    } catch (err) {
      if (err?.code !== "auth/popup-closed-by-user") {
        showToast("تعذر إتمام تسجيل الدخول حالياً، حاول مرة أخرى.", "danger");
      }
    }
  });

  bodySlot.querySelector("#form-email-auth")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = bodySlot.querySelector("#auth-email").value.trim();
    const pass = bodySlot.querySelector("#auth-pass").value;
    const name = bodySlot.querySelector("#auth-name").value.trim();
    submitBtn.disabled = true;

    try {
      if (mode === "register") {
        await registerWithEmail(name, email, pass);
        showToast("تم إنشاء حسابك بنجاح، أهلاً بك في منصة ص.", "success");
      } else {
        await loginWithEmail(email, pass);
        showToast("أهلاً بعودتك! تم تسجيل الدخول.", "success");
      }
      closeSheet();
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
    } finally {
      submitBtn.disabled = false;
    }
  });

  resetBtn?.addEventListener("click", async () => {
    const email = bodySlot.querySelector("#auth-email").value.trim();
    if (!email) {
      showToast("اكتب بريدك الإلكتروني أولاً لإرسال رابط الاستعادة.", "warning");
      return;
    }
    try {
      await resetPassword(email);
      showToast("أرسلنا رابط استعادة كلمة المرور إلى بريدك.", "success");
    } catch (_) {
      showToast("تعذر إرسال رابط الاستعادة، تأكد من صحة البريد.", "danger");
    }
  });
}

export async function openOfficialPage(pageId) {
  const fallbackTitles = {
    about: "عن دار صفقات كتابية ومنصة ص",
    privacy: "سياسة الخصوصية",
    terms: "شروط الاستخدام وحقوق الملكية",
    shipping: "سياسة التوزيع والخدمات"
  };

  const slot = openSheet({
    title: fallbackTitles[pageId] || "صفحة رسمية",
    icon: "file-text",
    bodyHtml: `
      <div class="skeleton" style="height:18px;width:70%;"></div>
      <div class="skeleton" style="height:14px;width:100%;"></div>
      <div class="skeleton" style="height:14px;width:92%;"></div>
      <div class="skeleton" style="height:14px;width:85%;"></div>
    `
  });

  const data = await fetchOfficialPage(pageId);
  if (!slot) return;

  const titleEl = els.sheetRoot.querySelector(".sheet-title");
  if (titleEl && data?.title) titleEl.textContent = data.title;

  slot.innerHTML = `
    <div style="white-space:pre-line;line-height:1.95;font-size:0.93rem;color:var(--text-secondary);">
      ${escapeHtml(data?.content || "جاري تحديث محتوى هذه الصفحة من إدارة دار صفقات كتابية.")}
    </div>
  `;
}

/* ============================================================================
 * 5. تطبيق الهوية البصرية الحية (الشعار الموحّد، البانر، التذييل، حالة الاتصال)
 * ========================================================================== */

function applyAppChrome() {
  const siteName = Store.labels?.siteName || "دار صفقات كتابية للنشر والتوزيع";
  const year = new Date().getFullYear();

  // الشعار الموحّد المجلوب تلقائياً من لوحة التحكم
  const logoSrc = getBrandLogoUrl();
  if (logoSrc && els.bannerLogoImg) {
    els.bannerLogoImg.alt = siteName;
    els.bannerLogoImg.onload = () => {
      els.bannerLogoImg.classList.remove("hidden");
      els.bannerLogoFallback?.classList.add("hidden");
    };
    els.bannerLogoImg.onerror = () => {
      els.bannerLogoImg.classList.add("hidden");
      els.bannerLogoFallback?.classList.remove("hidden");
    };
    if (els.bannerLogoImg.getAttribute("src") !== logoSrc) {
      els.bannerLogoImg.src = logoSrc;
    }
  } else {
    els.bannerLogoImg?.classList.add("hidden");
    els.bannerLogoFallback?.classList.remove("hidden");
  }

  // صورة الحساب النظيفة تماماً في يسار البانر
  const avatarSrc = getUserAvatarUrl();
  if (avatarSrc && els.headerAvatar) {
    els.headerAvatar.onload = () => {
      els.headerAvatar.classList.remove("hidden");
      els.headerUserIcon?.classList.add("hidden");
    };
    els.headerAvatar.onerror = () => {
      els.headerAvatar.classList.add("hidden");
      els.headerUserIcon?.classList.remove("hidden");
    };
    if (els.headerAvatar.getAttribute("src") !== avatarSrc) {
      els.headerAvatar.src = avatarSrc;
    }
  } else {
    els.headerAvatar?.classList.add("hidden");
    els.headerUserIcon?.classList.remove("hidden");
  }

  // شريط الإعلانات العلوي إن كان مفعّلاً من لوحة التحكم
  const bar = Store.settings?.announcementBar;
  if (!announcementDismissed && bar?.enabled && bar?.text) {
    els.announcementText.textContent = bar.text;
    els.announcementLink.href = bar.linkUrl || "#discover";
    if (bar.linkUrl?.startsWith("http")) {
      els.announcementLink.target = "_blank";
      els.announcementLink.rel = "noopener";
    } else {
      els.announcementLink.removeAttribute("target");
    }
    els.announcementBar.classList.remove("hidden");
  } else {
    els.announcementBar.classList.add("hidden");
  }

  // بطاقة المطور وسطر الحقوق المتجدد تلقائياً
  const dev = Store.branding?.developerCredit || {};
  if (dev.enabled && dev.name && els.devCreditWrap) {
    const tag = dev.url ? "a" : "div";
    const attrs = dev.url ? `href="${escapeHtml(dev.url)}" target="_blank" rel="noopener"` : "";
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

  updateConnectivityUI();
}

function updateConnectivityUI() {
  Store.online = navigator.onLine;
  els.offlineBanner?.classList.toggle("hidden", Store.online);
}

/* ============================================================================
 * 6. البحث الذكي الشامل (يتجاوز الهمزات والتشكيل والتاء المربوطة)
 * ========================================================================== */

async function openSmartSearch() {
  haptic("light");
  els.searchOverlay.classList.remove("hidden");
  document.body.classList.add("no-scroll");
  els.searchInput.value = "";
  els.btnClearSearch.classList.add("hidden");
  els.searchInput.focus();

  localSearchIndexCache = await LocalVault.listLocalBooks().catch(() => []);
  renderSmartSearchResults();

  BackButton.push("smart_search", () => {
    closeSmartSearch();
    return true;
  });
}

function closeSmartSearch() {
  if (els.searchOverlay.classList.contains("hidden")) return;
  els.searchOverlay.classList.add("hidden");
  document.body.classList.remove("no-scroll");
  BackButton.remove("smart_search");
}

function renderSmartSearchResults() {
  const rawQuery = els.searchInput.value.trim();
  els.btnClearSearch.classList.toggle("hidden", rawQuery.length === 0);

  const normQ = normalizeArabic(rawQuery);
  if (normQ.length < 2) {
    const popularTags = Store.tagsIndex.slice(0, 10);
    els.searchResults.innerHTML = `
      <div style="padding:8px 4px;">
        <p style="font-size:0.84rem;color:var(--text-secondary);margin-bottom:10px;">
          ابحث بالاسم أو الكاتب أو التصنيف — يتعرف البحث تلقائياً على اختلاف الهمزات والتشكيل.
        </p>
        ${
          popularTags.length
            ? `
          <div class="search-group-label">وسوم رائجة</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;">
            ${popularTags
              .map(
                (t) => `
              <button type="button" class="filter-chip" data-search-tag="${escapeHtml(t)}">
                <i data-lucide="hash"></i>
                <span>${escapeHtml(t)}</span>
              </button>
            `
              )
              .join("")}
          </div>
        `
            : ""
        }
      </div>
    `;
    refreshIcons(els.searchResults);
    els.searchResults.querySelectorAll("[data-search-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        els.searchInput.value = btn.getAttribute("data-search-tag");
        renderSmartSearchResults();
      });
    });
    return;
  }

  const tokens = normQ.split(" ").filter(Boolean);
  const pool = [];

  getVisibleBooks().forEach((b) => {
    pool.push({
      type: "book",
      route: `book/${b.id}`,
      title: b.title,
      subtitle: `${b.authorName} • ${b.category}`,
      thumb: getBookCoverUrl(b),
      round: false,
      hay: normalizeArabic(`${b.title} ${b.authorName} ${b.category} ${b.branchName} ${(b.tags || []).join(" ")} ${b.description}`)
    });
  });

  if (!isKidsModeActive()) {
    Store.authors.forEach((a) => {
      pool.push({
        type: "author",
        route: `author/${a.id}`,
        title: a.name,
        subtitle: "كاتب ومؤلف لدى الدار",
        thumb: getAuthorAvatarUrl(a),
        round: true,
        hay: normalizeArabic(`${a.name} ${a.bio}`)
      });
    });

    Store.podcastSubscriptions.forEach((p) => {
      pool.push({
        type: "podcast",
        route: `podcast/${p.id}`,
        title: p.title,
        subtitle: `بودكاست • ${p.author || ""}`,
        thumb: p.artwork || "",
        round: false,
        hay: normalizeArabic(`${p.title} ${p.author} ${p.genre}`)
      });
    });
  }

  localSearchIndexCache.forEach((lb) => {
    pool.push({
      type: "local",
      route: `local-book/${lb.id}`,
      title: lb.title || lb.fileName || "مستند محلي",
      subtitle: `مكتبتي المحلية • ${lb.authorName || lb.format?.toUpperCase() || ""}`,
      thumb: lb.coverDataUrl || "",
      round: false,
      hay: normalizeArabic(`${lb.title} ${lb.authorName} ${lb.category} ${lb.series} ${lb.fileName}`)
    });
  });

  const matched = pool
    .map((item) => {
      let score = 0;
      const normTitle = normalizeArabic(item.title);
      for (const tok of tokens) {
        if (!item.hay.includes(tok)) return null;
        score += normTitle.startsWith(tok) ? 14 : normTitle.includes(tok) ? 8 : 3;
      }
      return { item, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 16);

  if (matched.length === 0) {
    els.searchResults.innerHTML = `
      <div class="empty-state-card">
        <div class="empty-state-icon"><i data-lucide="search-x"></i></div>
        <h3 class="empty-state-title">لم نجد نتائج مطابقة</h3>
        <p class="empty-state-desc">جرّب كلمة أخرى أو ابحث باسم الكاتب أو التصنيف.</p>
      </div>
    `;
    refreshIcons(els.searchResults);
    return;
  }

  els.searchResults.innerHTML = matched
    .map(
      ({ item }, idx) => `
      <div class="smart-result-row" data-result-idx="${idx}">
        ${
          item.thumb
            ? `<img class="smart-result-thumb ${item.round ? "round" : ""}" src="${escapeHtml(item.thumb)}" alt="" loading="lazy" />`
            : `<div class="smart-result-thumb ${item.round ? "round" : ""}">${escapeHtml((item.title || "ص").charAt(0))}</div>`
        }
        <div class="smart-result-info">
          <strong class="dir-auto">${escapeHtml(item.title)}</strong>
          <small class="dir-auto">${escapeHtml(item.subtitle)}</small>
        </div>
        <i data-lucide="arrow-up-left" style="width:16px;height:16px;color:var(--text-muted);"></i>
      </div>
    `
    )
    .join("");

  refreshIcons(els.searchResults);

  els.searchResults.querySelectorAll("[data-result-idx]").forEach((row) => {
    row.addEventListener("click", () => {
      const target = matched[Number(row.getAttribute("data-result-idx"))]?.item;
      closeSmartSearch();
      if (target) navigate(target.route);
    });
  });
}

/* ============================================================================
 * 7. نظام التوجيه للصفحات المستقلة وحفظ موضع التمرير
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
  return {
    navigate,
    goBack,
    escapeHtml,
    refreshIcons,
    showToast,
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
      if (Engines.reader && typeof Engines.reader.open === "function") {
        return Engines.reader.open(opts);
      }
      showToast("محرك القارئ الاحترافي سيُفعّل في المرحلة القادمة مباشرة.", "default");
    }
  };
}

function bindCommonCardActions(container) {
  if (!container) return;

  container.querySelectorAll("[data-open-book]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-toggle-fav]") || e.target.closest("[data-open-author]")) return;
      haptic("light");
      navigate(`book/${encodeURIComponent(card.getAttribute("data-open-book"))}`);
    });
  });

  container.querySelectorAll("[data-open-author]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      haptic("light");
      const ref = btn.getAttribute("data-open-author");
      const byId = Store.authors.find((a) => a.id === ref);
      const byName = !byId ? Store.authors.find((a) => a.name === ref) : null;
      const targetId = byId?.id || byName?.id || ref;
      navigate(`author/${encodeURIComponent(targetId)}`);
    });
  });

  container.querySelectorAll("[data-toggle-fav]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      haptic("light");
      const bookId = btn.getAttribute("data-toggle-fav");
      const added = await toggleFavoriteBook(bookId);
      btn.classList.toggle("is-fav", added);
      showToast(added ? "أُضيف الكتاب إلى المفضلة." : "أُزيل الكتاب من المفضلة.", "success", 2000);
    });
  });
}

/* ============================================================================
 * 8. العارض المبدئي الحي للنواة (يعمل ببيانات حقيقية 100% ويفوّض لكل محرك فور إضافته)
 * ========================================================================== */

function renderPhase1BaselineDiscover(container, ctx) {
  const books = getVisibleBooks();
  const activeProfile = getActiveProfile();

  // العثور على أحدث كتاب قيد القراءة لعرض بطاقة «أكمل من حيث توقفت»
  const progressEntries = Object.values(Store.readingProgress || {})
    .filter((p) => Number(p.percent || 0) > 0 && Number(p.percent || 0) < 100)
    .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0));
  const lastProg = progressEntries[0] || null;
  const lastBook = lastProg ? books.find((b) => b.id === lastProg.bookId) : null;

  container.innerHTML = `
    <div class="page-stack">
      <section class="greeting-strip">
        <div>
          <h1 class="greeting-title">${escapeHtml(formatGreeting())}</h1>
          <p class="greeting-subtitle">
            ${
              isKidsModeActive()
                ? "مكتبة آمنة ومختارة لصغار القراء"
                : "عالمك الهادئ للقراءة والاستماع من دار صفقات كتابية"
            }
          </p>
        </div>
        ${
          Store.profiles.length > 1 || isKidsModeActive()
            ? `
          <button type="button" class="profile-pill-btn" id="btn-quick-profile">
            <i data-lucide="${isKidsModeActive() ? "shield-check" : "users"}"></i>
            <span>${escapeHtml(activeProfile.name)}</span>
          </button>
        `
            : ""
        }
      </section>

      ${
        lastBook
          ? `
        <section class="resume-hero-card" data-open-book="${escapeHtml(lastBook.id)}" style="cursor:pointer;">
          <div class="resume-cover-wrap">
            <img src="${escapeHtml(getBookCoverUrl(lastBook))}" alt="${escapeHtml(lastBook.title)}" />
          </div>
          <div class="resume-body">
            <span class="resume-kicker"><i data-lucide="book-open-check"></i><span>أكمل من حيث توقفت</span></span>
            <h2 class="resume-title dir-auto">${escapeHtml(lastBook.title)}</h2>
            <p class="resume-meta">${escapeHtml(lastBook.authorName)} • ${Math.round(Number(lastProg.percent || 0))}% مكتمل</p>
            <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.round(Number(lastProg.percent || 0)))}%"></div></div>
          </div>
          <button type="button" class="icon-btn active" aria-label="استكمال القراءة">
            <i data-lucide="play"></i>
          </button>
        </section>
      `
          : ""
      }

      <section>
        <div class="section-head">
          <div class="section-title-group">
            <i data-lucide="sparkles" class="section-title-icon"></i>
            <h2 class="section-title">إصدارات دار صفقات كتابية</h2>
          </div>
          <span class="stat-pill neutral">${books.length} كتاب</span>
        </div>

        ${
          !Store.coreLoaded && books.length === 0
            ? renderSkeletonGrid(4)
            : books.length === 0
            ? `
          <div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="book-open"></i></div>
            <h3 class="empty-state-title">لا توجد كتب متاحة حالياً</h3>
            <p class="empty-state-desc">تحقق من اتصالك بالإنترنت أو استورد كتبك المحلية في قسم مكتبتي.</p>
          </div>
        `
            : `
          <div class="books-grid">
            ${books.map((b) => renderBookCardHtml(b, { mode: "grid", showProgress: true })).join("")}
          </div>
        `
        }
      </section>
    </div>
  `;

  refreshIcons(container);
  bindCommonCardActions(container);
  container.querySelector("#btn-quick-profile")?.addEventListener("click", () => navigate("settings"));
}

function renderPhase1BaselineSettings(container) {
  const user = Store.user;
  const avatar = getUserAvatarUrl();
  const updateInfo = checkUpdateAvailable();

  container.innerHTML = `
    <div class="page-stack">
      <div class="section-head" style="margin-bottom:0;">
        <div class="section-title-group">
          <i data-lucide="settings-2" class="section-title-icon"></i>
          <h1 class="section-title">الإعدادات والحساب</h1>
        </div>
        <button type="button" class="icon-btn" id="btn-settings-back" aria-label="رجوع">
          <i data-lucide="arrow-right"></i>
        </button>
      </div>

      <section class="glass-card" style="padding:18px;display:flex;align-items:center;gap:14px;">
        <div class="author-avatar-overlap" style="margin-top:0;width:64px;height:64px;font-size:1.3rem;">
          ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" />` : `<i data-lucide="user-round"></i>`}
        </div>
        <div style="flex:1;min-width:0;">
          <h2 style="font-size:1.05rem;">${escapeHtml(getUserDisplayName())}</h2>
          <p style="font-size:0.82rem;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;">
            ${user ? escapeHtml(user.email) : "تتصفح حالياً كضيف"}
          </p>
          <div class="author-stats-pills" style="margin-top:6px;">
            ${
              Store.isVip
                ? `<span class="stat-pill"><i data-lucide="crown" style="width:14px;height:14px;"></i><span>اشتراك مميز نشط</span></span>`
                : `<span class="stat-pill neutral">عضوية مجانية</span>`
            }
            ${
              Store.roles.isAuthor
                ? `<span class="stat-pill"><i data-lucide="feather" style="width:14px;height:14px;"></i><span>مؤلف موثّق</span></span>`
                : ""
            }
          </div>
        </div>
      </section>

      <section class="settings-list">
        ${
          user
            ? `
          ${
            Store.roles.isAuthor || Store.roles.isAdmin || Store.roles.isDeveloper
              ? `
            <button type="button" class="settings-row" id="btn-open-author-portal">
              <div class="settings-row-main">
                <span class="settings-row-icon"><i data-lucide="feather"></i></span>
                <div class="settings-row-text">
                  <strong>بوابة المؤلف «أعمالي»</strong>
                  <small>الإحصائيات، تقييمات القرّاء، ونشر المقتطفات</small>
                </div>
              </div>
              <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
            </button>
          `
              : ""
          }
          <button type="button" class="settings-row" id="btn-signout-account">
            <div class="settings-row-main">
              <span class="settings-row-icon"><i data-lucide="log-out"></i></span>
              <div class="settings-row-text">
                <strong>تسجيل الخروج</strong>
                <small>الخروج من حسابك على هذا الجهاز</small>
              </div>
            </div>
            <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
          </button>
        `
            : `
          <button type="button" class="settings-row" id="btn-signin-account">
            <div class="settings-row-main">
              <span class="settings-row-icon"><i data-lucide="log-in"></i></span>
              <div class="settings-row-text">
                <strong>تسجيل الدخول أو إنشاء حساب</strong>
                <small>لمزامنة قراءاتك واشتراكك عبر جميع أجهزتك</small>
              </div>
            </div>
            <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
          </button>
        `
        }

        <button type="button" class="settings-row" data-settings-page="about">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="info"></i></span>
            <div class="settings-row-text">
              <strong>عن دار صفقات كتابية</strong>
              <small>الإصدار ${escapeHtml(APP_VERSION)}${updateInfo.hasUpdate ? " • يتوفر تحديث جديد" : ""}</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" data-settings-page="privacy">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="shield"></i></span>
            <div class="settings-row-text">
              <strong>سياسة الخصوصية</strong>
              <small>حماية بياناتك وخصوصية القراءة</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" data-settings-page="terms">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="file-check-2"></i></span>
            <div class="settings-row-text">
              <strong>شروط الاستخدام وحقوق الملكية</strong>
              <small>القواعد الرسمية لاستخدام المنصة</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>
      </section>
    </div>
  `;

  refreshIcons(container);
  container.querySelector("#btn-settings-back")?.addEventListener("click", () => goBack("discover"));
  container.querySelector("#btn-signin-account")?.addEventListener("click", () => promptLogin());
  container.querySelector("#btn-open-author-portal")?.addEventListener("click", () => navigate("my-works"));
  container.querySelector("#btn-signout-account")?.addEventListener("click", async () => {
    await logoutUser();
    showToast("تم تسجيل الخروج بنجاح.", "success");
    navigate("discover", { replace: true });
  });
  container.querySelectorAll("[data-settings-page]").forEach((btn) => {
    btn.addEventListener("click", () => openOfficialPage(btn.getAttribute("data-settings-page")));
  });
}

function renderStagePlaceholder(container, { icon, title, desc }) {
  container.innerHTML = `
    <div class="empty-state-card glass-surface" style="margin-top:16px;">
      <div class="empty-state-icon"><i data-lucide="${escapeHtml(icon)}"></i></div>
      <h2 class="empty-state-title">${escapeHtml(title)}</h2>
      <p class="empty-state-desc">${escapeHtml(desc)}</p>
      <button type="button" class="btn btn-primary" id="btn-placeholder-home">
        <i data-lucide="compass"></i>
        <span>العودة إلى اكتشف</span>
      </button>
    </div>
  `;
  refreshIcons(container);
  container.querySelector("#btn-placeholder-home")?.addEventListener("click", () => navigate("discover"));
}

async function renderCurrentRoute({ restoreScroll = true } = {}) {
  const route = parseRoute();
  let { page, id, params, full } = route;

  if (isKidsModeActive() && (page === "podcast" || page === "episode")) {
    navigate("discover", { replace: true });
    return;
  }

  currentRouteFull = full;
  const ctx = getAppContext();
  const container = els.appView;

  els.appFooter?.classList.toggle("hidden", page === "settings" || page === "my-works");

  if (page === "discover" || page === "home") {
    currentRouteKey = "discover";
    restoreMainDock("discover");
    if (Engines.discovery?.renderDiscover) {
      await Engines.discovery.renderDiscover(container, ctx, params);
    } else {
      renderPhase1BaselineDiscover(container, ctx);
    }
  } else if (page === "book" && id) {
    currentRouteKey = "discover";
    if (Engines.discovery?.renderBookDetail) {
      await Engines.discovery.renderBookDetail(container, ctx, id, params);
    } else {
      setContextualDock([
        { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("discover") }
      ]);
      renderStagePlaceholder(container, {
        icon: "book-open",
        title: "صفحة الكتاب المستقلة",
        desc: "ستكتمل صفحة الكتاب بالغلاف ثلاثي الأبعاد والتقييمات والتعليقات في المرحلة 2."
      });
    }
  } else if (page === "author" && id) {
    currentRouteKey = "discover";
    if (Engines.discovery?.renderAuthorDetail) {
      await Engines.discovery.renderAuthorDetail(container, ctx, id);
    } else {
      setContextualDock([
        { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("discover") }
      ]);
      renderStagePlaceholder(container, {
        icon: "feather",
        title: "صفحة الكاتب المستقلة",
        desc: "ستكتمل صفحة الكاتب بأعماله ومقتطفاته وإحصائياته في المرحلة 2."
      });
    }
  } else if (page === "library") {
    currentRouteKey = "library";
    restoreMainDock("library");
    if (Engines.library?.renderLibrary) {
      await Engines.library.renderLibrary(container, ctx, params);
    } else {
      renderStagePlaceholder(container, {
        icon: "library",
        title: "مكتبتي المعزولة واستوديو الملفات المحلية",
        desc: "ستضم كتبك المحفوظة، ملفات جهازك بغلافها التلقائي، الرفوف، وإشاراتك واقتباساتك."
      });
    }
  } else if (page === "local-book" && id) {
    currentRouteKey = "library";
    if (Engines.library?.renderLocalBookDetail) {
      await Engines.library.renderLocalBookDetail(container, ctx, id);
    } else {
      setContextualDock([
        { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("library") }
      ]);
      renderStagePlaceholder(container, {
        icon: "file-text",
        title: "استوديو الكتاب المحلي",
        desc: "تعديل الغلاف والبيانات والرفوف والمشاركة سيتفعل مع قسم مكتبتي."
      });
    }
  } else if (page === "podcast") {
    currentRouteKey = "podcast";
    if (id && Engines.podcast?.renderShowDetail) {
      await Engines.podcast.renderShowDetail(container, ctx, id);
    } else if (Engines.podcast?.renderPodcastHome) {
      restoreMainDock("podcast");
      await Engines.podcast.renderPodcastHome(container, ctx, params);
    } else {
      restoreMainDock("podcast");
      renderStagePlaceholder(container, {
        icon: "headphones",
        title: "عالم البودكاست العربي والعالمي",
        desc: "سيُبنى محرك البودكاست والفقاعة المغناطيسية والتحميل الاستباقي في المرحلة 4."
      });
    }
  } else if (page === "episode" && id) {
    currentRouteKey = "podcast";
    if (Engines.podcast?.renderEpisodeDetail) {
      await Engines.podcast.renderEpisodeDetail(container, ctx, id, params);
    } else {
      setContextualDock([
        { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("podcast") }
      ]);
      renderStagePlaceholder(container, {
        icon: "disc-3",
        title: "صفحة الحلقة المستقلة",
        desc: "ستكتمل صفحة الحلقة بالفصول الزمنية والتشغيل والتنزيل أوفلاين في المرحلة 4."
      });
    }
  } else if (page === "my-works") {
    currentRouteKey = "settings";
    if (Engines.author?.renderAuthorPortal) {
      await Engines.author.renderAuthorPortal(container, ctx);
    } else {
      setContextualDock([
        { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("settings") }
      ]);
      renderStagePlaceholder(container, {
        icon: "feather",
        title: "بوابة المؤلف «أعمالي»",
        desc: "لوحة إحصائيات الكاتب وتعليقات القرّاء ونشر المقتطفات ستُبنى في المرحلة 5."
      });
    }
  } else if (page === "settings") {
    currentRouteKey = "settings";
    setContextualDock([
      { id: "discover", icon: "compass", label: "اكتشف", onClick: () => navigate("discover") },
      { id: "library", icon: "book-open", label: "مكتبتي", onClick: () => navigate("library") },
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => goBack("discover") }
    ]);
    if (Engines.settings?.renderSettings) {
      await Engines.settings.renderSettings(container, ctx, params);
    } else {
      renderPhase1BaselineSettings(container);
    }
  } else {
    navigate("discover", { replace: true });
    return;
  }

  if (restoreScroll && scrollPositions.has(full)) {
    const savedY = scrollPositions.get(full) || 0;
    requestAnimationFrame(() => window.scrollTo({ top: savedY, behavior: "instant" }));
  } else {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

/* ============================================================================
 * 9. بوابة قفل البصمة الحقيقية للنظام ووضع الصيانة
 * ========================================================================== */

async function enforceBiometricLockIfNeeded() {
  if (appUnlocked) return true;
  if (!Store.prefs.appBiometricLock || !Biometrics.hasCredential("app")) {
    appUnlocked = true;
    els.bioScreen?.classList.add("hidden");
    return true;
  }

  els.bioScreen?.classList.remove("hidden");
  refreshIcons(els.bioScreen);

  const attemptUnlock = async () => {
    try {
      els.btnBioUnlock.disabled = true;
      await Biometrics.authenticate("app", "افتح منصة ص ببصمة جهازك");
      appUnlocked = true;
      els.bioScreen.classList.add("hidden");
      showToast("تم فتح المنصة بنجاح.", "success", 1800);
    } catch (_) {
      els.bioMsg.textContent = "لم يكتمل التحقق بالبصمة، اضغط الزر للمحاولة مجدداً.";
    } finally {
      els.btnBioUnlock.disabled = false;
    }
  };

  els.btnBioUnlock.onclick = attemptUnlock;
  attemptUnlock();
  return false;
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
 * 10. ربط الأحداث الثابتة والإقلاع اللحظي (Cache-First Bootstrap)
 * ========================================================================== */

function bindGlobalEvents() {
  els.bannerLogoLink?.addEventListener("click", (e) => {
    e.preventDefault();
    haptic("light");
    navigate("discover");
  });

  els.btnOpenSearch?.addEventListener("click", openSmartSearch);
  els.btnCloseSearch?.addEventListener("click", closeSmartSearch);
  els.btnClearSearch?.addEventListener("click", () => {
    els.searchInput.value = "";
    els.searchInput.focus();
    renderSmartSearchResults();
  });
  els.searchInput?.addEventListener("input", renderSmartSearchResults);
  els.searchOverlay?.addEventListener("click", (e) => {
    if (e.target === els.searchOverlay) closeSmartSearch();
  });

  els.btnAccountHub?.addEventListener("click", () => {
    haptic("light");
    navigate("settings");
  });

  els.btnCloseAnnouncement?.addEventListener("click", () => {
    announcementDismissed = true;
    els.announcementBar.classList.add("hidden");
  });

  els.btnGoOfflineLibrary?.addEventListener("click", () => navigate("library"));
  els.btnRetryMaint?.addEventListener("click", async () => {
    await loadInitialCoreData();
    if (!checkMaintenanceMode()) {
      applyAppChrome();
      renderCurrentRoute();
    }
  });

  document.querySelectorAll("[data-open-page]").forEach((btn) => {
    btn.addEventListener("click", () => openOfficialPage(btn.getAttribute("data-open-page")));
  });

  window.addEventListener("hashchange", () => renderCurrentRoute({ restoreScroll: true }));
  window.addEventListener("online", () => {
    updateConnectivityUI();
    showToast("عاد الاتصال بالإنترنت.", "success", 2200);
    loadInitialCoreData().catch(() => {});
  });
  window.addEventListener("offline", updateConnectivityUI);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      BackButton.dispatchTop();
    }
  });

  BackButton.initNativeListener(() => goBack("discover"));

  subscribeStore((_, reason) => {
    if (
      reason === "core_loaded" ||
      reason === "auth_synced" ||
      reason === "auth_signed_out" ||
      reason === "user_profile_updated" ||
      reason === "profile_switched"
    ) {
      applyAppChrome();
      if (!checkMaintenanceMode()) {
        renderCurrentRoute({ restoreScroll: true });
      }
    }
  });
}

async function bootstrap() {
  hydrateFromCache();
  bindGlobalEvents();
  applyAppChrome();
  refreshIcons(document.body);

  // إقلاع لحظي من البيانات المخبأة محلياً بصفر انتظار
  await enforceBiometricLockIfNeeded();
  renderCurrentRoute({ restoreScroll: false });

  // استهلاك نتيجة تسجيل الدخول المعاد توجيهه إن وُجدت
  consumePendingRedirectAuth().catch(() => {});

  // تحديث حي من Firestore
  loadInitialCoreData()
    .then(() => {
      applyAppChrome();
      if (!checkMaintenanceMode()) {
        renderCurrentRoute({ restoreScroll: true });
      }
    })
    .catch(() => {});

  // مراقبة حالة المستخدم الحقيقية ومزامنة اشتراكه وملفاته
  onAuthStateChanged(auth, async (firebaseUser) => {
    await syncUserSession(firebaseUser);
    applyAppChrome();
    if (!checkMaintenanceMode()) {
      renderCurrentRoute({ restoreScroll: true });
    }
  });

  // تفعيل حماية اللقطات تلقائياً عند التغليف الأصلي APK
  ScreenControl.setScreenshotProtection(true).catch(() => {});
}

bootstrap();
