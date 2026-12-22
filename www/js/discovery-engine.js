import {
  db,
  PUBLIC_SITE_URL,
  BridgeClient,
  doc,
  updateDoc,
  deleteDoc,
  increment,
  arrayUnion,
  arrayRemove,
  runTransaction
} from "./firebase-config.js";
import {
  Store,
  normalizeArabic,
  getActiveProfile,
  isKidsModeActive,
  canReadBookFull,
  isPaperOnlyBook,
  isReadingFileMissing,
  READING_FILE_MISSING_LABEL,
  safeHttpUrl,
  getBookCoverUrl,
  getBookBackCoverUrl,
  getAuthorAvatarUrl,
  getAuthorBannerUrl,
  getVisibleBooks,
  LocalVault,
  formatBytes,
  toggleFavoriteBook,
  toggleReadLaterBook,
  toggleFollowAuthor,
  saveShelf,
  toggleBookInShelf,
  updatePreferences,
  incrementBookCounter,
  submitBookReview,
  fetchBookReviewsAndComments,
  addBookComment,
  submitSupportTicket,
  refreshBookFromCloud,
  refreshEntitlementState,
  buildOfflineEntitlement,
  isStrictlyVerifiedAuthor,
  isBookAuthorVerified,
  isStrictVerifiedInteraction,
  verifiedBadgeHtml,
  bookStatusButtonHtml,
  isBookFinished,
  markBookFinished
} from "./core-sync.js";
import { haptic, ShareBridge } from "./native-bridge.js";
import { saadShareUrl } from "./deep-link-url.js";
import { shareContent } from "./modules/file-gateways.js";
import { PreferencesEngine } from "./modules/preferences-engine.js";
import { openBookReminderSheet, getBookReminder } from "./modules/downloads-reminders-storage.js";
import {
  categoryTokens as crossTokens,
  categoryScore as crossScore,
  pickCategoryMatches,
  bookMatchText,
  showMatchText,
  episodeMatchText,
  bookAnchorText,
  bookAvailabilityLabel,
  renderCategoryRecsHtml,
  bindCategoryRecs
} from "./modules/category-recommendations.js";

/* ============================================================================
 * حالة التصفية والعرض المحلية داخل قسم الاكتشاف
 * ========================================================================== */

const discoverState = {
  contentType: "all", // all | ebook | audiobook | podcast — اكتشاف عام لكل المحتوى، بلا شراء
  category: "all",
  quickFilter: "all", // all | free | available | short | medium | long | top_rated | unread | reading
  sortBy: "smart", // smart | newest | top_rated | most_active
  authorTab: "books" // books | snippets
};

const viewedBooksSession = new Set();

/* ============================================================================
 * 1. خوارزمية الاكتشاف والترشيح الذكية (تعتمد 100% على بيانات القارئ الفعلية)
 * ========================================================================== */

function getReadOrActiveBookIds() {
  return Object.entries(Store.readingProgress || {})
    .filter(([, p]) => Number(p?.percent || 0) > 0)
    .sort((a, b) => Number(b[1]?.updatedAtMs || 0) - Number(a[1]?.updatedAtMs || 0))
    .map(([bookId]) => bookId);
}

function buildUserAffinityProfile(books) {
  const catWeights = new Map();
  const tagWeights = new Map();
  const authorWeights = new Map();

  const bump = (map, key, weight) => {
    const k = normalizeArabic(key);
    if (!k) return;
    map.set(k, (map.get(k) || 0) + weight);
  };

  const bookById = new Map(books.map((b) => [b.id, b]));

  Object.entries(Store.readingProgress || {}).forEach(([bookId, prog]) => {
    const book = bookById.get(bookId);
    if (!book) return;
    const pct = Number(prog?.percent || 0);
    const w = pct >= 70 ? 6 : pct >= 15 ? 4 : 2;
    bump(catWeights, book.category, w);
    bump(authorWeights, book.authorName, w);
    (book.tags || []).forEach((t) => bump(tagWeights, t, w * 0.7));
  });

  Store.favorites.forEach((bookId) => {
    const book = bookById.get(bookId);
    if (!book) return;
    bump(catWeights, book.category, 5);
    bump(authorWeights, book.authorName, 5);
    (book.tags || []).forEach((t) => bump(tagWeights, t, 3));
  });

  Store.readLater.forEach((bookId) => {
    const book = bookById.get(bookId);
    if (!book) return;
    bump(catWeights, book.category, 3);
    (book.tags || []).forEach((t) => bump(tagWeights, t, 2));
  });

  Store.followedAuthors.forEach((aid) => {
    const author = Store.authors.find((a) => a.id === aid);
    if (author) bump(authorWeights, author.name, 7);
  });

  return { catWeights, tagWeights, authorWeights };
}

function scoreBookForUser(book, affinity) {
  let score = 0;
  const catKey = normalizeArabic(book.category);
  const authKey = normalizeArabic(book.authorName);

  score += (affinity.catWeights.get(catKey) || 0) * 3;
  score += (affinity.authorWeights.get(authKey) || 0) * 3.5;

  (book.tags || []).forEach((t) => {
    score += (affinity.tagWeights.get(normalizeArabic(t)) || 0) * 2;
  });

  score += Number(book.ratingAvg || 0) * 2.2;
  score += Math.min(8, Math.log10(1 + Number(book.readsCount || 0) + Number(book.favoritesCount || 0) * 2) * 3);

  const daysSince = book.createdMs ? Math.max(0, (Date.now() - book.createdMs) / 86400000) : 365;
  if (daysSince <= 30) score += 4;
  else if (daysSince <= 90) score += 2;

  const pct = Number(Store.readingProgress?.[book.id]?.percent || 0);
  if (pct >= 95) score -= 12;

  return score;
}

function getSimilarBooks(targetBook, allBooks, maxCount = 6) {
  if (!targetBook) return [];
  const targetCat = normalizeArabic(targetBook.category);
  const targetAuthor = normalizeArabic(targetBook.authorName);
  const targetTags = new Set((targetBook.tags || []).map((t) => normalizeArabic(t)));

  return allBooks
    .filter((b) => b.id !== targetBook.id)
    .map((b) => {
      let score = 0;
      if (targetCat && normalizeArabic(b.category) === targetCat) score += 6;
      if (targetAuthor && normalizeArabic(b.authorName) === targetAuthor) score += 4;
      (b.tags || []).forEach((t) => {
        if (targetTags.has(normalizeArabic(t))) score += 3;
      });
      score += Number(b.ratingAvg || 0) * 0.6;
      return { book: b, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, maxCount)
    .map((x) => x.book);
}

function buildPersonalizedRows(books) {
  const rows = [];
  if (books.length === 0) return rows;

  const taste = PreferencesEngine.getActiveTasteProfile(books);
  const activePersonal = Boolean(taste.active && taste.hasSignals);

  const ranked = PreferencesEngine.rankBooksWithDiversity(books, taste, {
    readingProgress: Store.readingProgress,
    limit: 10,
    exploreEvery: 5
  });

  if (ranked.length > 0) {
    rows.push({
      id: "for_you",
      title: activePersonal ? PreferencesEngine.tr("prefs.for_you") : PreferencesEngine.tr("prefs.saad_picks"),
      icon: "sparkles",
      subtitle: taste.active ? "" : (taste.isKids ? "" : PreferencesEngine.tr("prefs.off_badge")),
      books: ranked.map((x) => x.book),
      reasons: new Map(ranked.map((x) => [x.book.id, x.reason]))
    });
  }

  if (taste.active) {
    if (taste.readAnchor?.book) {
      const anchorBook = taste.readAnchor.book;
      const similar = getSimilarBooks(anchorBook, books, 8);
      if (similar.length > 0) {
        rows.push({
          id: "because_you_read",
          title: PreferencesEngine.tr("prefs.because_read_title", { title: anchorBook.title }),
          icon: "compass",
          books: similar
        });
      }
    } else if (taste.listenAnchor?.title) {
      const listenMatches = ranked
        .filter((x) => x.reason?.type === "listened")
        .slice(0, 8)
        .map((x) => x.book);
      if (listenMatches.length > 0) {
        rows.push({
          id: "because_you_listened",
          title: PreferencesEngine.tr("prefs.because_listened_title", { title: taste.listenAnchor.title }),
          icon: "podcast",
          books: listenMatches
        });
      }
    }
  }

  const mostEngaged = [...books]
    .sort((a, b) => {
      const scoreA =
        Number(a.readsCount || 0) * 3 +
        Number(a.favoritesCount || 0) * 4 +
        Number(a.ratingAvg || 0) * 8 +
        Number(a.viewsCount || 0) * 0.4;
      const scoreB =
        Number(b.readsCount || 0) * 3 +
        Number(b.favoritesCount || 0) * 4 +
        Number(b.ratingAvg || 0) * 8 +
        Number(b.viewsCount || 0) * 0.4;
      return scoreB - scoreA;
    })
    .slice(0, 10);

  if (mostEngaged.length > 1) {
    rows.push({
      id: "trending",
      title: "الأكثر تفاعلاً",
      icon: "flame",
      books: mostEngaged
    });
  }

  const newest = [...books].sort((a, b) => b.createdMs - a.createdMs).slice(0, 10);
  if (newest.length > 1) {
    rows.push({
      id: "newest",
      title: "أحدث الإصدارات",
      icon: "clock-3",
      books: newest
    });
  }

  return rows;
}

function getDerivedCategories(books) {
  const fromDocs = (Store.categories || [])
    .map((c) => String(c.name || c.title || "").trim())
    .filter(Boolean);
  const fromBooks = books.map((b) => String(b.category || "").trim()).filter(Boolean);
  return Array.from(new Set([...fromDocs, ...fromBooks]));
}

function filterAndSortBooks(books) {
  const taste = PreferencesEngine.getActiveTasteProfile(books);

  const filtered = books.filter((b) => {
    if (discoverState.category !== "all") {
      if (normalizeArabic(b.category) !== normalizeArabic(discoverState.category)) return false;
    }

    const pages = Number(b.pagesCount || 0);
    const progPct = Number(Store.readingProgress?.[b.id]?.percent || 0);

    switch (discoverState.quickFilter) {
      case "free":
        return b.isFree === true;
      case "available":
        return canReadBookFull(b);
      case "short":
        return pages > 0 && pages <= 120;
      case "medium":
        return pages > 120 && pages <= 280;
      case "long":
        return pages > 280;
      case "top_rated":
        return Number(b.ratingAvg || 0) >= 4;
      case "unread":
        return progPct === 0;
      case "reading":
        return progPct > 0 && progPct < 100;
      default:
        return true;
    }
  });

  if (discoverState.sortBy === "newest") return filtered.sort((a, b) => b.createdMs - a.createdMs);
  if (discoverState.sortBy === "top_rated") {
    return filtered.sort((a, b) => Number(b.ratingAvg || 0) - Number(a.ratingAvg || 0) || Number(b.ratingCount || 0) - Number(a.ratingCount || 0));
  }
  if (discoverState.sortBy === "most_active") {
    return filtered.sort((a, b) => {
      const actA = Number(a.readsCount || 0) * 3 + Number(a.favoritesCount || 0) * 4 + Number(a.viewsCount || 0);
      const actB = Number(b.readsCount || 0) * 3 + Number(b.favoritesCount || 0) * 4 + Number(b.viewsCount || 0);
      return actB - actA;
    });
  }
  return PreferencesEngine.rankBooksWithDiversity(filtered, taste, {
    readingProgress: Store.readingProgress,
    limit: filtered.length,
    exploreEvery: 6
  }).map((x) => x.book);
}

/* ============================================================================
 * 2. بطاقة المعاينة السريعة (Quick Peek) وأداة «اختر لي كتاباً» الذكية
 * ========================================================================== */

function openQuickPeekSheet(book, ctx) {
  if (!book) return;
  const cover = getBookCoverUrl(book);
  const fullAccess = canReadBookFull(book);
  const paperOnly = isPaperOnlyBook(book);
  const readingFileMissing = isReadingFileMissing(book);
  const isFav = Store.favorites.includes(book.id);
  const isLater = Store.readLater.includes(book.id);

  const slot = ctx.openSheet({
    title: "معاينة سريعة",
    icon: "eye",
    bodyHtml: `
      <div class="quick-peek-head">
        <div class="quick-peek-cover">
          ${
            cover
              ? `<img src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(book.title)}" loading="lazy" decoding="async" />`
              : `<div class="quick-peek-fallback">${ctx.escapeHtml(book.title)}</div>`
          }
        </div>
        <div class="quick-peek-meta">
          <div class="quick-peek-tags">
            <span class="stat-pill">${ctx.escapeHtml(book.category || "إصدار")}</span>
            ${
              paperOnly
                ? `<span class="stat-pill neutral">نسخة ورقية</span>`
                : readingFileMissing
                ? `<span class="stat-pill neutral reading-missing-pill">${READING_FILE_MISSING_LABEL}</span>`
                : book.isFree
                ? `<span class="stat-pill neutral">مجاني</span>`
                : fullAccess
                ? `<span class="stat-pill neutral">متاح لاشتراكك</span>`
                : book.previewPercent > 0
                ? `<span class="stat-pill neutral">معاينة ${book.previewPercent}%</span>`
                : ""
            }
          </div>
          <h3 class="dir-auto" style="font-size:1.12rem;">${ctx.escapeHtml(book.title)}</h3>
          <button type="button" class="book-card-author" id="qp-open-author">
            <span>${ctx.escapeHtml(book.authorName)}</span>
            ${isBookAuthorVerified(book) ? verifiedBadgeHtml() : ""}
          </button>
          <div class="quick-peek-stats">
            ${
              book.ratingAvg > 0
                ? `<span class="rating-inline"><i data-lucide="star"></i><span>${book.ratingAvg.toFixed(1)} (${book.ratingCount})</span></span>`
                : ""
            }
            ${book.pagesCount > 0 ? `<span>${book.pagesCount} صفحة</span>` : ""}
            ${book.publishYear ? `<span>${ctx.escapeHtml(book.publishYear)}</span>` : ""}
          </div>
        </div>
      </div>

      ${
        book.description
          ? `<p class="quick-peek-desc dir-auto">${ctx.escapeHtml(book.description)}</p>`
          : ""
      }

      <div class="quick-peek-actions">
        ${paperOnly || readingFileMissing
          ? `<div class="stat-pill neutral reading-missing-pill" role="status">${paperOnly ? "غير متاح للقراءة في التطبيق" : READING_FILE_MISSING_LABEL}</div>`
          : `<button type="button" class="btn btn-primary btn-block" id="qp-read-now">
          <i data-lucide="book-open"></i>
          <span>${fullAccess ? "ابدأ القراءة الآن" : `معاينة مجانية (${book.previewPercent}%)`}</span>
        </button>`}
        <div style="display:flex;gap:10px;">
          <button type="button" class="btn btn-ghost sfq-btn sfq-btn--ghost" data-sfq-pilot="btn-ghost-qp-full-page" style="flex:1;" id="qp-full-page">
            <i data-lucide="maximize-2"></i>
            <span>صفحة الكتاب</span>
          </button>
          <button type="button" class="icon-btn ${isFav ? "active" : ""}" id="qp-fav" aria-label="المفضلة">
            <i data-lucide="heart"></i>
          </button>
          <button type="button" class="icon-btn ${isLater ? "active" : ""}" id="qp-later" aria-label="القراءة لاحقاً">
            <i data-lucide="bookmark"></i>
          </button>
        </div>
      </div>
    `
  });

  if (!slot) return;

  slot.querySelector("#qp-open-author")?.addEventListener("click", () => {
    ctx.closeSheet();
    const ref = resolveAuthorRouteId(book.authorId, book.authorName);
    ctx.navigate(`author/${encodeURIComponent(ref)}`);
  });

  slot.querySelector("#qp-full-page")?.addEventListener("click", () => {
    ctx.closeSheet();
    ctx.navigate(`book/${encodeURIComponent(book.id)}`);
  });

  slot.querySelector("#qp-read-now")?.addEventListener("click", () => {
    ctx.closeSheet();
    if (paperOnly) { ctx.showToast("هذا الكتاب غير متاح للقراءة في التطبيق.", "warning"); return; }
    if (readingFileMissing) { ctx.showToast(READING_FILE_MISSING_LABEL, "warning"); return; }
    ctx.openReader({
      source: "cloud",
      book,
      previewOnly: !fullAccess
    });
  });

  slot.querySelector("#qp-fav")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    haptic("light");
    const added = await toggleFavoriteBook(book.id);
    btn.classList.toggle("active", added);
    ctx.showToast(added ? "أُضيف إلى المفضلة." : "أُزيل من المفضلة.", "success", 2000);
  });

  slot.querySelector("#qp-later")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    haptic("light");
    const added = await toggleReadLaterBook(book.id);
    btn.classList.toggle("active", added);
    ctx.showToast(added ? "أُضيف إلى قائمة القراءة لاحقاً." : "أُزيل من قائمة القراءة لاحقاً.", "success", 2000);
  });
}

function openSmartBookPickerSheet(books, ctx) {
  if (!books.length) {
    ctx.showToast("لا توجد كتب متاحة للاختيار حالياً.", "warning");
    return;
  }

  const categories = getDerivedCategories(books);
  let chosenCat = "all";
  let chosenLen = "any";
  let currentPick = null;

  const slot = ctx.openSheet({
    title: "اختر لي كتاباً",
    icon: "dices",
    bodyHtml: `
      <p style="font-size:0.86rem;color:var(--text-secondary);">
        حدّد مزاجك القرائي والمدة المناسبة وسنرشّح لك عملاً مناسباً فوراً.
      </p>

      <div class="field-group">
        <span class="field-label">الوقت والمدة</span>
        <div class="chips-scroll" style="padding:0;">
          <button type="button" class="filter-chip active sfq-chip" data-sfq-pilot="chip-pick-len" data-pick-len="any">أي طول</button>
          <button type="button" class="filter-chip sfq-chip" data-sfq-pilot="chip-pick-len" data-pick-len="short">جلسة سريعة</button>
          <button type="button" class="filter-chip sfq-chip" data-sfq-pilot="chip-pick-len" data-pick-len="medium">قراءة مسائية</button>
          <button type="button" class="filter-chip sfq-chip" data-sfq-pilot="chip-pick-len" data-pick-len="long">رحلة مطوّلة</button>
        </div>
      </div>

      ${
        categories.length > 0
          ? `
        <div class="field-group">
          <span class="field-label">التصنيف</span>
          <div class="chips-scroll" style="padding:0;">
            <button type="button" class="filter-chip active" data-pick-cat="all">أي تصنيف</button>
            ${categories
              .map(
                (c) => `<button type="button" class="filter-chip" data-pick-cat="${ctx.escapeHtml(c)}">${ctx.escapeHtml(c)}</button>`
              )
              .join("")}
          </div>
        </div>
      `
          : ""
      }

      <div id="picker-result-box"></div>

      <div style="display:flex;gap:10px;">
        <button type="button" class="btn btn-primary" style="flex:1;" id="btn-pick-roll">
          <i data-lucide="shuffle"></i>
          <span>اقترح كتاباً آخر</span>
        </button>
        <button type="button" class="btn btn-dark" style="flex:1;" id="btn-pick-open">
          <i data-lucide="book-open"></i>
          <span>عرض الكتاب</span>
        </button>
      </div>
    `
  });

  if (!slot) return;
  const resultBox = slot.querySelector("#picker-result-box");
  const openBtn = slot.querySelector("#btn-pick-open");

  const rollPick = () => {
    haptic("medium");
    let pool = books.filter((b) => {
      if (chosenCat !== "all" && normalizeArabic(b.category) !== normalizeArabic(chosenCat)) {
        return false;
      }
      const p = Number(b.pagesCount || 0);
      if (chosenLen === "short") return p > 0 && p <= 120;
      if (chosenLen === "medium") return p > 120 && p <= 280;
      if (chosenLen === "long") return p > 280;
      return true;
    });

    if (pool.length === 0) pool = books;
    if (pool.length > 1 && currentPick) {
      pool = pool.filter((b) => b.id !== currentPick.id);
    }

    const unreadPool = pool.filter((b) => Number(Store.readingProgress?.[b.id]?.percent || 0) < 90);
    const finalPool = unreadPool.length > 0 ? unreadPool : pool;
    currentPick = finalPool[Math.floor(Math.random() * finalPool.length)];

    const cover = getBookCoverUrl(currentPick);
    resultBox.innerHTML = `
      <div class="picker-result-card sfq-card" data-sfq-pilot="card-picker-result">
        <div class="picker-result-cover">
          ${
            cover
              ? `<img src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(currentPick.title)}" loading="lazy" decoding="async" />`
              : `<div class="quick-peek-fallback">${ctx.escapeHtml(currentPick.title)}</div>`
          }
        </div>
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;">
          <span class="stat-pill" style="width:fit-content;">${ctx.escapeHtml(currentPick.category || "مختار لك")}</span>
          <h3 class="dir-auto" style="font-size:1.05rem;">${ctx.escapeHtml(currentPick.title)}</h3>
          <span style="font-size:0.84rem;color:var(--text-secondary);">${ctx.escapeHtml(currentPick.authorName)}</span>
          ${
            currentPick.description
              ? `<p style="font-size:0.8rem;color:var(--text-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${ctx.escapeHtml(currentPick.description)}</p>`
              : ""
          }
        </div>
      </div>
    `;
    openBtn.disabled = !currentPick;
  };

  slot.querySelectorAll("[data-pick-len]").forEach((btn) => {
    btn.addEventListener("click", () => {
      chosenLen = btn.getAttribute("data-pick-len");
      slot.querySelectorAll("[data-pick-len]").forEach((b) => b.classList.toggle("active", b === btn));
      rollPick();
    });
  });

  slot.querySelectorAll("[data-pick-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      chosenCat = btn.getAttribute("data-pick-cat");
      slot.querySelectorAll("[data-pick-cat]").forEach((b) => b.classList.toggle("active", b === btn));
      rollPick();
    });
  });

  slot.querySelector("#btn-pick-roll")?.addEventListener("click", rollPick);
  openBtn?.addEventListener("click", () => {
    if (!currentPick) return;
    ctx.closeSheet();
    ctx.navigate(`book/${encodeURIComponent(currentPick.id)}`);
  });

  rollPick();
}

/* ============================================================================
 * 3. عرض بطاقات الكتب (شبكة / قائمة / رفوف) مع دعم المعاينة السريعة
 * ========================================================================== */

function resolveAuthorRouteId(authorId, authorName) {
  if (authorId && Store.authors.some((a) => a.id === authorId)) return authorId;
  const byName = Store.authors.find((a) => normalizeArabic(a.name) === normalizeArabic(authorName));
  return byName?.id || authorId || authorName;
}

function renderDiscoveryBookCard(book, ctx, { mode = "grid", showProgress = true, reason = null, availabilityBadge = false } = {}) {
  const cover = getBookCoverUrl(book);
  const isFav = Store.favorites.includes(book.id);
  const prog = Store.readingProgress[book.id];
  const pct = Math.min(100, Math.max(0, Math.round(Number(prog?.percent || 0))));
  const full = canReadBookFull(book);
  const reasonTag =
    reason && (reason.type === "read" || reason.type === "listened" || reason.type === "explore")
      ? `<span class="stat-pill neutral prefs-reason-pill" style="width:fit-content;font-size:0.68rem;padding:2px 8px;margin-top:2px;">${ctx.escapeHtml(
          reason.type === "read"
            ? PreferencesEngine.tr("prefs.because_read")
            : reason.type === "listened"
            ? PreferencesEngine.tr("prefs.because_listened")
            : PreferencesEngine.tr("prefs.explore_pick")
        )}</span>`
      : "";


  return `
    <article class="book-card ${mode === "list" ? "list-mode" : ""}" data-open-book="${ctx.escapeHtml(book.id)}">
      <div class="book-cover-stage">
        ${
          cover
            ? `<img class="book-cover-img" src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(book.title)}" loading="lazy" decoding="async" />`
            : `<div class="book-cover-img quick-peek-fallback">${ctx.escapeHtml(book.title)}</div>`
        }
        <span class="book-cover-spine" aria-hidden="true"></span>
        <div class="book-cover-actions">
          ${mode !== "list" ? bookStatusButtonHtml(book) : ""}
          ${mode !== "list" ? `<button type="button" class="book-peek-floating" data-quick-peek="${ctx.escapeHtml(book.id)}" aria-label="معاينة سريعة"><i data-lucide="eye"></i></button>` : ""}
          <button type="button" class="book-fav-floating ${isFav ? "is-fav" : ""}" data-toggle-fav="${ctx.escapeHtml(book.id)}" aria-label="المفضلة"><i data-lucide="heart"></i></button>
        </div>
      </div>
      <div class="book-card-body">
        <h3 class="book-card-title dir-auto">${ctx.escapeHtml(book.title)}</h3>
        <button
          type="button"
          class="book-card-author"
          data-open-author="${ctx.escapeHtml(resolveAuthorRouteId(book.authorId, book.authorName))}"
        >
          <span>${ctx.escapeHtml(book.authorName)}</span>
          ${isBookAuthorVerified(book) ? verifiedBadgeHtml() : ""}
        </button>
        ${
          mode === "list" && book.description
            ? `<p class="book-list-excerpt dir-auto">${ctx.escapeHtml(book.description)}</p>`
            : ""
        }
        ${
          showProgress && pct > 0
            ? `<div style="margin-top:4px;"><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`
            : ""
        }
        <div class="book-card-meta">
          <span class="stat-pill ${full ? "" : "neutral"} readable-state-pill"><i data-lucide="${full ? "book-open-check" : "lock"}"></i><span>${availabilityBadge ? bookAvailabilityLabel(book) : full ? "قابل للقراءة" : "غير قابل للقراءة"}</span></span>
          <span>${ctx.escapeHtml(book.category || "إصدار")}</span>
          ${
            book.ratingAvg > 0
              ? `<span class="rating-inline"><i data-lucide="star"></i><span>${book.ratingAvg.toFixed(1)}</span></span>`
              : book.pagesCount > 0
              ? `<span>${book.pagesCount} ص</span>`
              : ""
          }
        </div>
        ${reasonTag}
      </div>
    </article>
  `;
}

function renderShelfLayout(books, ctx) {
  const perPlank = window.innerWidth >= 680 ? 5 : 3;
  const planks = [];
  for (let i = 0; i < books.length; i += perPlank) {
    planks.push(books.slice(i, i + perPlank));
  }

  return `
    <div class="books-shelf-wrap">
      ${planks
        .map(
          (row) => `
        <div class="shelf-plank">
          ${row
            .map((book) => {
              const cover = getBookCoverUrl(book);
              const pct = Math.round(Number(Store.readingProgress?.[book.id]?.percent || 0));
              return `
                <div class="shelf-book-item" data-open-book="${ctx.escapeHtml(book.id)}">
                  <div class="book-cover-stage">
                    ${
                      cover
                        ? `<img class="book-cover-img" src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(book.title)}" loading="lazy" />`
                        : `<div class="book-cover-img quick-peek-fallback">${ctx.escapeHtml(book.title)}</div>`
                    }
                    <span class="book-cover-spine" aria-hidden="true"></span>
                    ${
                      pct > 0
                        ? `<div class="shelf-book-progress"><span style="width:${Math.min(100, pct)}%"></span></div>`
                        : ""
                    }
                  </div>
                  <span class="shelf-book-title dir-auto">${ctx.escapeHtml(book.title)}</span>
                </div>
              `;
            })
            .join("")}
        </div>
      `
        )
        .join("")}
    </div>
  `;
}

function bindCardDelegates(container, booksPool, ctx) {
  const byId = new Map(booksPool.map((b) => [b.id, b]));

  container.querySelectorAll("[data-open-book]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (
        e.target.closest("[data-toggle-fav]") ||
        e.target.closest("[data-open-author]") ||
        e.target.closest("[data-quick-peek]") ||
        e.target.closest("[data-book-status]")
      ) {
        return;
      }
      haptic("light");
      ctx.navigate(`book/${encodeURIComponent(el.getAttribute("data-open-book"))}`);
    });
  });

  container.querySelectorAll("[data-open-author]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      haptic("light");
      ctx.navigate(`author/${encodeURIComponent(btn.getAttribute("data-open-author"))}`);
    });
  });

  container.querySelectorAll("[data-toggle-fav]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      haptic("light");
      const bookId = btn.getAttribute("data-toggle-fav");
      const added = await toggleFavoriteBook(bookId);
      container.querySelectorAll(`[data-toggle-fav="${CSS.escape(bookId)}"]`).forEach((b) => {
        b.classList.toggle("is-fav", added);
      });
      ctx.showToast(added ? "أُضيف الكتاب إلى المفضلة." : "أُزيل الكتاب من المفضلة.", "success", 2000);
    });
  });

  container.querySelectorAll("[data-quick-peek]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      haptic("light");
      const book = byId.get(btn.getAttribute("data-quick-peek"));
      if (book) openQuickPeekSheet(book, ctx);
    });
  });
}

/* ============================================================================
 * 4. الشاشة الرئيسية الذكية: «اكتشف» (#discover)
 * ========================================================================== */

/* نوع الكتاب: إلكتروني قابل للقراءة أو صوتي (حقول مستقبلية/حالية دفاعياً) */
export function isAudioBook(book) {
  if (!book) return false;
  const fmt = String(book.format || "").toLowerCase();
  return book.hasAudio === true || Boolean(book.audioUrl || book.audioKey) ||
    ["audio", "audiobook", "mp3", "m4b", "m4a"].includes(fmt) ||
    String(book.type || book.contentType || "").toLowerCase().includes("audio") ||
    String(book.category || "").includes("صوتي");
}
export function isEbook(book) {
  if (!book || isAudioBook(book)) return false;
  const fmt = String(book.format || "").toLowerCase();
  return book.hasEbook === true || ["pdf", "epub", "txt", "ebook"].includes(fmt);
}

/* بطاقة بودكاست شبكية أنيقة داخل الاكتشاف: غلاف مربع وعنوان ونوع */
function discoverPodCardHtml(item, kind, ctx) {
  const isEp = kind === "episode";
  const attr = isEp ? `data-discover-ep="${ctx.escapeHtml(item.id)}"` : `data-discover-show="${ctx.escapeHtml(item.id)}"`;
  const sub = isEp ? (item.podcastTitle || "بودكاست") : (item.author || item.genre || "بودكاست");
  return `
    <article class="discover-pod-card" ${attr} role="button" tabindex="0">
      <div class="discover-pod-art">${item.artwork ? `<img src="${ctx.escapeHtml(item.artwork)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="podcast"></i>`}
        <span class="discover-pod-badge"><i data-lucide="podcast"></i>${isEp ? "حلقة" : "بودكاست"}</span>
      </div>
      <strong class="discover-pod-title dir-auto">${ctx.escapeHtml(item.title || "")}</strong>
      <small class="discover-pod-sub dir-auto">${ctx.escapeHtml(sub)}</small>
    </article>`;
}


/* تجميع بودكاست اكتشف (أحمد 2026-12-22): رفوف البودكاست المزروعة بين
   رفوف الكتب لا تُبنى من اشتراكات المستخدم فقط — اشتراكاته وحلقاته أولاً
   بحسب اهتماماته، ثم تُستكمل من البودكاست العالمي/الرائج الموجود أصلاً
   (بحث iTunes العالمي عبر الجسر/الاحتياطي، وPodcast Index إن توفر) بفئات
   تناسب فئات كتبه واشتراكاته، حتى يمتلئ كل رف شبكي بلا عنصر وحيد. */
const discoverGlobalPod = { status: "idle", shows: [], episodes: [], audiobooks: [] };
const podKey = (x) => String(x.feedUrl || x.id || x.title || "").replace(/\/+$/, "").toLowerCase();
function combinedPodPools() {
  const dedupe = (own, global) => {
    const seen = new Set(); const out = [];
    for (const x of [...own, ...global]) {
      const k = podKey(x); if (!k || seen.has(k)) continue;
      seen.add(k); out.push(x);
    }
    return out;
  };
  /* اشتراكات يستمع لها فعلاً أولاً، ثم بقية اشتراكاته، ثم العالمي */
  const listened = new Set(Object.values(Store.podcastProgress || {})
    .filter((pr) => Number(pr.currentTime || 0) > 10)
    .map((pr) => String(pr.podcastId || pr.podcastTitle || "")));
  const subs = [...(Store.podcastSubscriptions || [])].sort((a, b) =>
    (listened.has(String(b.id)) || listened.has(b.title) ? 1 : 0) -
    (listened.has(String(a.id)) || listened.has(a.title) ? 1 : 0));
  const audioKeys = new Set(discoverGlobalPod.audiobooks.map(podKey));
  return {
    shows: dedupe(subs, discoverGlobalPod.shows).filter((x) => !audioKeys.has(podKey(x))),
    episodes: dedupe(Store.podcastInbox || [], discoverGlobalPod.episodes)
  };
}
async function ensureDiscoverGlobalPod(books, ctx, onReady) {
  if (discoverGlobalPod.status !== "idle" || isKidsModeActive()) return;
  const search = ctx?.Engines?.podcast?.searchGlobal;
  if (typeof search !== "function") { discoverGlobalPod.status = "failed"; return; }
  discoverGlobalPod.status = "loading";
  const readCats = Object.keys(Store.readingProgress || {})
    .map((id) => books.find((b) => String(b.id) === String(id))?.category).filter(Boolean);
  const subGenres = (Store.podcastSubscriptions || []).map((x) => x.genre).filter((g) => g && g !== "بودكاست");
  const bookCats = [...new Set(books.map((b) => b.category).filter(Boolean))];
  const terms = [...new Set([...subGenres, ...readCats, ...bookCats, "بودكاست عربي", "تاريخ", "ثقافة"])]
    .map((t) => String(t).trim()).filter((t) => t.length >= 2).slice(0, 4);
  /* كتب صوتية كبودكاست (أحمد 2026-12-22): تُقترح بكثرة برفوف بارزة
     مزروعة بين رفوف اكتشف، من البحث العالمي بمصطلحاتها الخاصة. */
  const audioTerms = ["كتاب صوتي", "رواية صوتية", "كتب مسموعة", "audiobook"];
  try {
    const [results, audioResults] = await Promise.all([
      Promise.all(terms.map((t) => search(t, { limit: 15 }).catch(() => null))),
      Promise.all(audioTerms.map((t) => search(t, { limit: 15 }).catch(() => null)))
    ]);
    const shows = []; const episodes = []; const audioShows = [];
    results.forEach((r) => { if (r) { shows.push(...(r.shows || [])); episodes.push(...(r.episodes || [])); } });
    audioResults.forEach((r) => { if (r) audioShows.push(...(r.shows || [])); });
    if (!shows.length && !episodes.length) throw new Error("empty");
    /* ترتيب العالمي بملاءمته لاهتماماته ثم شعبيته */
    const tokens = crossTokens([...subGenres, ...readCats, ...bookCats.slice(0, 4)].join(" "));
    const rank = (list, textOf) => list
      .map((x) => ({ x, score: crossScore(tokens, textOf(x)) * 10 + Math.min(20, Number(x.trackCount || 0) / 20) }))
      .sort((a, b) => b.score - a.score).map(({ x }) => x);
    discoverGlobalPod.shows = rank(shows, showMatchText);
    discoverGlobalPod.episodes = rank(episodes, episodeMatchText);
    /* الأبرز/الأشهر أولاً مع ملاءمة ذوق المستخدم */
    const kw = /كتاب صوتي|رواية صوتية|كتب مسموعة|مسموع|audiobook|audio book/i;
    const seenAudio = new Set();
    discoverGlobalPod.audiobooks = audioShows
      .filter((x) => { const k = podKey(x); if (!k || seenAudio.has(k)) return false; seenAudio.add(k); return true; })
      .map((x) => ({ x, score: (kw.test(showMatchText(x)) ? 50 : 0) + crossScore(tokens, showMatchText(x)) * 10 + Math.min(40, Number(x.trackCount || 0) / 10) }))
      .sort((a, b) => b.score - a.score).map(({ x }) => x);
    discoverGlobalPod.status = "ready";
  } catch (_) {
    discoverGlobalPod.status = "failed";
  }
  onReady?.();
}

/* قسم البودكاست داخل الاكتشاف العام: تحت الكتب دائماً، شبكة مختلطة برامج وحلقات */
function renderDiscoverPodcastHtml(ctx) {
  if (isKidsModeActive()) return "";
  const pools = combinedPodPools();
  const shows = pools.shows.slice(0, 8);
  const eps = pools.episodes.slice(0, 8);
  const mixed = [];
  for (let i = 0; i < Math.max(shows.length, eps.length); i++) {
    if (shows[i]) mixed.push(discoverPodCardHtml(shows[i], "show", ctx));
    if (eps[i]) mixed.push(discoverPodCardHtml(eps[i], "episode", ctx));
  }
  return `
    <section id="discover-podcast-section">
      <div class="section-head">
        <div class="section-title-group">
          <i data-lucide="podcast" class="section-title-icon"></i>
          <h2 class="section-title">بودكاست</h2>
        </div>
        <button type="button" class="section-action-btn" data-discover-podcast-all>
          <span>عرض الكل</span><i data-lucide="arrow-left"></i>
        </button>
      </div>
      ${mixed.length
        ? `<div class="discover-mixed-grid">${mixed.join("")}</div>`
        : `<div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="podcast"></i></div>
            <h3 class="empty-state-title">اكتشف برامج وحلقات بودكاست</h3>
            <p class="empty-state-desc">تصفح عالم البودكاست واشترك ببرامجك المفضلة لتظهر هنا.</p>
            <button type="button" class="btn btn-primary" data-discover-podcast-all>
              <i data-lucide="podcast"></i><span>فتح البودكاست</span>
            </button>
          </div>`}
    </section>`;
}

/* توصية متقاطعة من نفس الفئة: تقرأ كتاباً فيُقترح بودكاست فئته،
   وتستمع لبودكاست فتُقترح كتب الدار من فئته — شبكة واحدة مختلطة */
function renderCrossRecommendHtml(books, ctx, used = null, anchorCategory = "") {
  if (isKidsModeActive()) return "";
  const cards = [];
  let anchorLabel = "";
  const fresh = (set, id) => !used || !set.has(String(id));
  const mark = (set, id) => { if (used) set.add(String(id)); };

  /* تقرأ الآن ← بودكاست من فئة كتابك */
  const readAnchorId = getReadOrActiveBookIds()[0];
  const readBook = books.find((b) => String(b.id) === String(readAnchorId));
  if (readBook) {
    const tokens = crossTokens(`${readBook.category || ""} ${Array.isArray(readBook.tags) ? readBook.tags.join(" ") : (readBook.tags || "")}`);
    const pools = combinedPodPools();
    const podMatches = [
      ...pools.shows.map((show) => ({ item: show, kind: "show", score: crossScore(tokens, `${show.genre || ""} ${show.title || ""} ${show.author || ""}`) })),
      ...pools.episodes.map((ep) => ({ item: ep, kind: "episode", score: crossScore(tokens, `${ep.genre || ""} ${ep.podcastTitle || ""} ${ep.title || ""}`) }))
    ].filter((x) => x.score > 0 && fresh(x.kind === "show" ? used?.shows : used?.eps, x.item.id))
      .sort((a, b) => b.score - a.score).slice(0, 4);
    if (podMatches.length) {
      anchorLabel = readBook.category || readBook.title;
      podMatches.forEach((x) => { mark(x.kind === "show" ? used?.shows : used?.eps, x.item.id); cards.push(discoverPodCardHtml(x.item, x.kind, ctx)); });
    }
  }

  /* تستمع الآن ← كتب الدار من فئة بودكاستك */
  const listenProg = Object.values(Store.podcastProgress || {})
    .filter((pr) => Number(pr.currentTime || 0) > 10)
    .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0))[0];
  const listenShow = listenProg
    ? (Store.podcastSubscriptions || []).find((show) => String(show.id) === String(listenProg.podcastId) || show.title === listenProg.podcastTitle)
    : (Store.podcastSubscriptions || [])[0];
  if (listenShow || listenProg) {
    const tokens = crossTokens(`${listenShow?.genre || ""} ${listenShow?.title || listenProg?.podcastTitle || ""}`);
    const bookMatches = books
      .filter((b) => String(b.id) !== String(readAnchorId) && fresh(used?.books, b.id))
      .map((b) => ({ book: b, score: crossScore(tokens, `${b.category || ""} ${Array.isArray(b.tags) ? b.tags.join(" ") : (b.tags || "")} ${b.title || ""}`) }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 4);
    if (bookMatches.length) {
      if (!anchorLabel) anchorLabel = listenShow?.genre || listenProg?.podcastTitle || "";
      bookMatches.forEach((x) => { mark(used?.books, x.book.id); cards.push(renderDiscoveryBookCard(x.book, ctx, { mode: "grid", showProgress: true })); });
    }
  }

  if (anchorCategory && cards.length < 6) {
    const mixBooks = pickCategoryMatches(books, { anchorText: anchorCategory, textOf: bookMatchText, excludeIds: [...(used?.books || [])], limit: 3 });
    const mixShows = pickCategoryMatches(combinedPodPools().shows, { anchorText: anchorCategory, textOf: showMatchText, excludeIds: [...(used?.shows || [])], limit: 3 });
    const mixEps = pickCategoryMatches(combinedPodPools().episodes, { anchorText: anchorCategory, textOf: episodeMatchText, excludeIds: [...(used?.eps || [])], limit: 3 });
    const mix = [];
    for (let i = 0; i < 3; i++) {
      if (mixBooks[i]) mix.push({ html: renderDiscoveryBookCard(mixBooks[i], ctx, { mode: "grid", showProgress: true }), mark: () => mark(used?.books, mixBooks[i].id) });
      if (mixShows[i]) mix.push({ html: discoverPodCardHtml(mixShows[i], "show", ctx), mark: () => mark(used?.shows, mixShows[i].id) });
      if (mixEps[i]) mix.push({ html: discoverPodCardHtml(mixEps[i], "episode", ctx), mark: () => mark(used?.eps, mixEps[i].id) });
    }
    if (mix.length && (mixBooks.length || cards.length)) {
      if (!anchorLabel) anchorLabel = anchorCategory;
      mix.slice(0, 6 - cards.length).forEach((x) => { x.mark(); cards.push(x.html); });
    }
  }

  if (!cards.length) return "";
  return `
    <section class="discover-cross-section">
      <div class="section-head">
        <div class="section-title-group">
          <i data-lucide="sparkles" class="section-title-icon"></i>
          <h2 class="section-title">من نفس الفئة</h2>
          ${anchorLabel ? `<span class="stat-pill neutral" style="font-size:0.7rem;padding:2px 8px;">${ctx.escapeHtml(anchorLabel)}</span>` : ""}
        </div>
      </div>
      <div class="discover-mixed-grid">${cards.join("")}</div>
    </section>`;
}



/* خليط اكتشف (أحمد 2026-12-22): رفوف متناوبة لا كتب كلها فوق وبودكاست
   تحت — رف كتب، رف كتب فئة أخرى، رف بودكاست شبكي، رف بودكاست آخر،
   رف مختلط من نفس الفئة (كتاب وبودكاست معاً)، ثم كتب وبودكاست…
   التصنيف طريقه الكبسولات فوق الخليط، ومكتبتي/بودكاست/مساحتي لا تتغير.
   بلا رف فارغ وبلا تكرار عنصر بين الرفوف قدر الإمكان. */
function renderMixedShelvesHtml(books, smartRows, ctx) {
  const used = { books: new Set(), shows: new Set(), eps: new Set() };
  const kids = isKidsModeActive();
  const engagement = (b) => Number(b.readsCount || 0) * 3 + Number(b.favoritesCount || 0) * 4 +
    Number(b.ratingAvg || 0) * 8 + Number(b.viewsCount || 0) * 0.4;

  const bookShelf = (title, icon, pool, subtitle = "", reasons = null) => {
    const items = pool.filter((b) => !used.books.has(String(b.id))).slice(0, 5);
    if (items.length < 2) return "";
    items.forEach((b) => used.books.add(String(b.id)));
    return `
      <section class="discover-mixed-shelf" data-shelf-kind="books">
        <div class="section-head"><div class="section-title-group">
          <i data-lucide="${icon}" class="section-title-icon"></i>
          <h2 class="section-title">${ctx.escapeHtml(title)}</h2>
          ${subtitle ? `<span class="stat-pill neutral" style="font-size:0.7rem;padding:2px 8px;">${ctx.escapeHtml(subtitle)}</span>` : ""}
        </div></div>
        <div class="books-rail">${items.map((b) => renderDiscoveryBookCard(b, ctx, { mode: "grid", showProgress: true, reason: reasons?.get(b.id) || null })).join("")}</div>
      </section>`;
  };

  const podShelf = (title, entries, subtitle = "") => {
    const items = entries.filter((x) => !(x.kind === "show" ? used.shows : used.eps).has(String(x.item.id))).slice(0, 6);
    /* لا رف بعنصر وحيد أو شبه فارغ: الرف الشبكي يمتلئ أو لا يظهر */
    if (items.length < 4) return "";
    items.forEach((x) => (x.kind === "show" ? used.shows : used.eps).add(String(x.item.id)));
    return `
      <section class="discover-mixed-shelf" data-shelf-kind="podcast">
        <div class="section-head"><div class="section-title-group">
          <i data-lucide="${title.includes("كتب صوتية") ? "headphones" : "podcast"}" class="section-title-icon"></i>
          <h2 class="section-title">${ctx.escapeHtml(title)}</h2>
          ${subtitle ? `<span class="stat-pill neutral" style="font-size:0.7rem;padding:2px 8px;">${ctx.escapeHtml(subtitle)}</span>` : ""}
        </div>
        <button type="button" class="section-action-btn" data-discover-podcast-all>
          <span>عرض الكل</span><i data-lucide="arrow-left"></i>
        </button></div>
        <div class="discover-mixed-grid">${items.map((x) => discoverPodCardHtml(x.item, x.kind, ctx)).join("")}</div>
      </section>`;
  };

  /* طابور رفوف الكتب: الذوق أولاً ثم فئة بعد فئة (تدوير يومي للتنويع) */
  const taste = PreferencesEngine.getActiveTasteProfile(books);
  const rankedBooks = PreferencesEngine.rankBooksWithDiversity(books, taste, {
    readingProgress: Store.readingProgress, limit: books.length, exploreEvery: 5
  }).map((x) => x.book);
  const byCategory = new Map();
  rankedBooks.forEach((b) => {
    const cat = String(b.category || "").trim();
    if (!cat) return;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(b);
  });
  const categories = [...byCategory.entries()]
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length || engagement(b[1][0]) - engagement(a[1][0]))
    .map(([cat]) => cat);
  const dayRotate = categories.length ? Math.floor(Date.now() / 86400000) % categories.length : 0;
  const rotatedCats = [...categories.slice(dayRotate), ...categories.slice(0, dayRotate)];

  const bookQueue = [
    ...smartRows.map((row) => () => bookShelf(row.title, row.icon, row.books, row.subtitle || "", row.reasons || null)),
    ...rotatedCats.map((cat) => () => bookShelf(cat, "library-big", byCategory.get(cat)))
  ];

  /* طابور رفوف البودكاست: برامج، حلقات، ثم فئات بودكاست مختلفة */
  const pools = kids ? { shows: [], episodes: [] } : combinedPodPools();
  const shows = pools.shows;
  const eps = pools.episodes;
  const podQueue = kids ? [] : [
    () => podShelf("بودكاست", shows.map((item) => ({ item, kind: "show" }))),
    () => podShelf("حلقات بودكاست", eps.map((item) => ({ item, kind: "episode" }))),
    ...rotatedCats.slice(0, 5).map((cat) => () => podShelf("بودكاست", [
      ...pickCategoryMatches(shows, { anchorText: cat, textOf: showMatchText, limit: 6 }).map((item) => ({ item, kind: "show" })),
      ...pickCategoryMatches(eps, { anchorText: cat, textOf: episodeMatchText, limit: 6 }).map((item) => ({ item, kind: "episode" })),
      /* استكمال الرف من التجميع العام إن قلّت مطابقة الفئة */
      ...shows.map((item) => ({ item, kind: "show" })),
      ...eps.map((item) => ({ item, kind: "episode" }))
    ], cat)),
    () => podShelf("بودكاست", [
      ...shows.map((item) => ({ item, kind: "show" })),
      ...eps.map((item) => ({ item, kind: "episode" }))
    ])
  ];

  /* رف مختلط نفس الفئة: مرساة القراءة/الاستماع أولاً ثم فئات متنوعة */
  const mixedQueue = kids ? [] : [
    () => renderCrossRecommendHtml(books, ctx, used),
    ...rotatedCats.slice(0, 3).map((cat) => () => renderCrossRecommendHtml(books, ctx, used, cat))
  ];

  /* رفوف كتب صوتية بارزة مزروعة بين الرفوف (أحمد 2026-12-22) */
  const audioQueue = kids ? [] : [
    () => podShelf("كتب صوتية بارزة", discoverGlobalPod.audiobooks.map((item) => ({ item, kind: "show" }))),
    () => podShelf("كتب صوتية", discoverGlobalPod.audiobooks.map((item) => ({ item, kind: "show" })))
  ];

  const queues = { book: bookQueue, pod: podQueue, mixed: mixedQueue, audio: audioQueue };
  const pattern = kids
    ? ["book", "book", "book", "book", "book", "book"]
    : ["book", "book", "pod", "audio", "mixed", "book", "pod", "book", "audio", "mixed", "pod", "book", "pod"];
  const shelves = [];
  for (const kind of pattern) {
    let html = "";
    while (!html && queues[kind].length) html = queues[kind].shift()();
    if (html) shelves.push(html);
  }
  /* تعذّرت الشبكة ولا تجميع يكفي لرف ممتلئ: دعوة واحدة فقط في موضعها */
  if (!kids && discoverGlobalPod.status === "failed" && shows.length + eps.length < 4 && shelves.length > 1) {
    shelves.splice(2, 0, renderDiscoverPodcastHtml(ctx));
  }
  return shelves.join("");
}

function renderResumeHeroHtml(books, ctx) {
  const unfinished = Object.values(Store.readingProgress || {})
    .filter((p) => Number(p.percent || 0) > 0 && Number(p.percent || 0) < 100)
    .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0))
    .map((prog) => ({ prog, book: books.find((b) => b.id === prog.bookId) }))
    .filter((x) => x.book);
  if (unfinished.length) {
    const cards = unfinished.map(({ prog: bookProgress, book }) => {
    const pct = Math.min(100, Math.max(1, Math.round(Number(bookProgress.percent || 0))));
    const cover = getBookCoverUrl(book);
    return `
      <section class="resume-hero-card resume-carousel-card" data-resume-book-id="${ctx.escapeHtml(book.id)}">
        <div class="resume-cover-wrap">
          ${
            cover
              ? `<img src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(book.title)}" loading="lazy" decoding="async" />`
              : `<div class="quick-peek-fallback">${ctx.escapeHtml(book.title)}</div>`
          }
        </div>
        <div class="resume-body">
          <span class="resume-kicker"><i data-lucide="book-open-check"></i><span>أكمل من حيث توقفت</span></span>
          <h2 class="resume-title dir-auto">${ctx.escapeHtml(book.title)}</h2>
          <p class="resume-meta">
            ${ctx.escapeHtml(book.authorName)} • ${pct}% مكتمل${bookProgress.page ? ` • صفحة ${bookProgress.page}` : ""}
          </p>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
        <button type="button" class="icon-btn active btn-hero-resume-play" aria-label="استكمال القراءة">
          <i data-lucide="play"></i>
        </button>
      </section>`;
    }).join("");
    return `<div class="resume-carousel" role="region" aria-label="أكمل القراءة">${cards}</div>`;
  }

  if (!isKidsModeActive()) {
    const podProg = Object.values(Store.podcastProgress || {})
      .filter((p) => Number(p.currentTime || 0) > 10 && !p.completed)
      .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0))[0];

    if (podProg && podProg.episodeTitle) {
      const pct = podProg.duration > 0 ? Math.min(99, Math.round((podProg.currentTime / podProg.duration) * 100)) : 15;
      return `
        <section class="resume-hero-card" id="hero-resume-podcast" data-resume-ep-id="${ctx.escapeHtml(podProg.episodeId)}">
          <div class="resume-cover-wrap" style="height:68px;width:68px;">
            ${
              podProg.artwork
                ? `<img src="${ctx.escapeHtml(podProg.artwork)}" alt="${ctx.escapeHtml(podProg.episodeTitle)}" loading="lazy" decoding="async" />`
                : `<div class="quick-peek-fallback"><i data-lucide="podcast"></i></div>`
            }
          </div>
          <div class="resume-body">
            <span class="resume-kicker"><i data-lucide="podcast"></i><span>واصل الاستماع</span></span>
            <h2 class="resume-title dir-auto">${ctx.escapeHtml(podProg.episodeTitle)}</h2>
            <p class="resume-meta">${ctx.escapeHtml(podProg.podcastTitle || "بودكاست")} • ${pct}%</p>
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
          <button type="button" class="icon-btn active" aria-label="استكمال الاستماع">
            <i data-lucide="play"></i>
          </button>
        </section>
      `;
    }
  }

  return "";
}

function renderAuthorsPulseHtml(ctx) {
  if (isKidsModeActive()) return "";
  const authors = Store.authors.slice(0, 12);
  const snippets = [...(Store.snippets || [])]
    .sort((a, b) => {
      const aFollowed = Store.followedAuthors.includes(a.authorId) ? 1 : 0;
      const bFollowed = Store.followedAuthors.includes(b.authorId) ? 1 : 0;
      if (aFollowed !== bFollowed) return bFollowed - aFollowed;
      return Number(b.createdMs || 0) - Number(a.createdMs || 0);
    })
    .slice(0, 6);

  if (authors.length === 0 && snippets.length === 0) return "";

  return `
    ${
      authors.length > 0
        ? `
      <section>
        <div class="section-head">
          <div class="section-title-group">
            <i data-lucide="feather" class="section-title-icon"></i>
            <h2 class="section-title">كتّاب الدار</h2>
          </div>
          <span class="stat-pill neutral">${Store.authors.length} كاتب</span>
        </div>
        <div class="authors-rail">
          ${authors
            .map((a) => {
              const av = getAuthorAvatarUrl(a);
              const count = getVisibleBooks().filter(
                (b) => b.authorId === a.id || normalizeArabic(b.authorName) === normalizeArabic(a.name)
              ).length;
              return `
                <button type="button" class="author-chip-card" data-open-author="${ctx.escapeHtml(a.id)}">
                  <div class="author-chip-avatar">
                    ${av ? `<img src="${ctx.escapeHtml(av)}" alt="${ctx.escapeHtml(a.name)}" loading="lazy" />` : `<span>${ctx.escapeHtml(a.name.charAt(0))}</span>`}
                  </div>
                  <div class="author-chip-info">
                    <strong>
                      <span>${ctx.escapeHtml(a.name)}</span>
                      ${isStrictlyVerifiedAuthor(a) ? verifiedBadgeHtml() : ""}
                    </strong>
                    <small>${count} إصدار • ${a.followersCount} متابع</small>
                  </div>
                </button>
              `;
            })
            .join("")}
        </div>
      </section>
    `
        : ""
    }

    ${
      snippets.length > 0
        ? `
      <section>
        <div class="section-head sfq-section-head" data-sfq-pilot="section-head-task9">
          <div class="section-title-group sfq-section-head__group">
            <i data-lucide="quote" class="section-title-icon sfq-section-head__icon"></i>
            <h2 class="section-title sfq-section-head__title">نبض الكتّاب</h2>
          </div>
        </div>
        <div class="snippets-rail">
          ${snippets
            .map((s) => {
              const author = Store.authors.find(
                (a) => a.id === s.authorId
              );
              const name = author?.name || s.authorName || "كاتب لدى الدار";
              const av = author ? getAuthorAvatarUrl(author) : "";
              const targetId = author?.id || s.authorId || name;
              return `
                <article class="snippet-card glass-card" data-open-author="${ctx.escapeHtml(targetId)}" style="cursor:pointer;">
                  <div class="snippet-head">
                    <div class="snippet-avatar">
                      ${av ? `<img src="${ctx.escapeHtml(av)}" alt="" loading="lazy" decoding="async" />` : `<span>${ctx.escapeHtml(name.charAt(0))}</span>`}
                    </div>
                    <div style="min-width:0;flex:1;">
                      <strong style="font-size:0.88rem;display:inline-flex;align-items:center;gap:4px;">
                        <span>${ctx.escapeHtml(name)}</span>
                        ${isStrictlyVerifiedAuthor(author) ? verifiedBadgeHtml() : ""}
                      </strong>
                      ${s.bookTitle ? `<small style="display:block;font-size:0.75rem;color:var(--text-muted);">${ctx.escapeHtml(s.bookTitle)}</small>` : ""}
                    </div>
                  </div>
                  <p class="snippet-text dir-auto">${ctx.escapeHtml(s.content || s.text || "")}</p>
                </article>
              `;
            })
            .join("")}
        </div>
      </section>
    `
        : ""
    }
  `;
}

export async function renderDiscover(container, ctx, params) {
  if (params?.get("cat")) {
    discoverState.category = params.get("cat");
  }
  const requestedType = params?.get("type");
  if (["all", "ebook", "audiobook", "podcast"].includes(requestedType)) {
    discoverState.contentType = requestedType;
  }
  if (isKidsModeActive() && discoverState.contentType === "podcast") discoverState.contentType = "all";

  const books = getVisibleBooks();
  const activeProfile = getActiveProfile();
  const categories = getDerivedCategories(books);
  const viewMode = Store.prefs.booksViewMode || "grid";
  const isFiltered =
    discoverState.contentType !== "all" ||
    discoverState.category !== "all" ||
    discoverState.quickFilter !== "all" ||
    discoverState.sortBy !== "smart";

  const typeBooks =
    discoverState.contentType === "ebook" ? books.filter(isEbook)
    : discoverState.contentType === "audiobook" ? books.filter(isAudioBook)
    : discoverState.contentType === "podcast" ? []
    : books;
  const filteredBooks = filterAndSortBooks(typeBooks);
  /* صف كبسولات واحد على طريقة يوتيوب: الكل، كتب، بودكاست، كتب صوتية، ثم الفئات */
  const contentTypes = [
    { id: "all", icon: "layers", label: "الكل" },
    { id: "ebook", icon: "book-open", label: "كتب" },
    ...(isKidsModeActive() ? [] : [{ id: "podcast", icon: "podcast", label: "بودكاست" }]),
    { id: "audiobook", icon: "headphones", label: "كتب صوتية" }
  ];
  const smartRows = !isFiltered ? buildPersonalizedRows(books) : [];

  const quickFilters = [
    { id: "all", icon: "layers", label: "الكل" },
    { id: "free", icon: "gift", label: "مجاني" },
    { id: "available", icon: "check-circle-2", label: "متاح لك" },
    { id: "top_rated", icon: "star", label: "الأعلى تقييماً" },
    { id: "short", icon: "zap", label: "قصير" },
    { id: "medium", icon: "book-open", label: "متوسط" },
    { id: "long", icon: "library", label: "مطوّل" },
    { id: "reading", icon: "clock", label: "أقرؤه حالياً" },
    { id: "unread", icon: "sparkles", label: "لم أقرأه" }
  ];

  container.innerHTML = `
    <div class="page-stack">
      <section class="greeting-strip">
        <div class="greeting-top">
          <h1 class="greeting-title">${ctx.escapeHtml(ctx.formatGreeting())}</h1>
        <div class="greeting-actions">
          <button type="button" class="icon-btn sfq-icon-btn" data-sfq-pilot="icon-btn-smart-picker" id="btn-smart-picker" aria-label="اختر لي كتاباً" title="اختر لي كتاباً">
            <i data-lucide="dices"></i>
          </button>
          ${
            Store.profiles.length > 1 || isKidsModeActive()
              ? `
            <button type="button" class="profile-pill-btn" id="btn-discover-profile">
              <i data-lucide="${isKidsModeActive() ? "shield-check" : "users"}"></i>
              <span>${ctx.escapeHtml(activeProfile.name)}</span>
            </button>
          `
              : ""
          }
        </div>
        </div>
        <p class="greeting-subtitle" data-quote-host>
          ${
            isKidsModeActive()
              ? "مكتبة آمنة ومختارة لصغار القراء"
              : "اكتشف كتباً إلكترونية وصوتية وبودكاست من دار صفقات كتابية"
          }
        </p>
      </section>

      ${renderResumeHeroHtml(books, ctx)}

      <div class="discover-chips-bar">
        <button type="button" class="icon-btn discover-filter-btn ${discoverState.quickFilter !== "all" ? "active" : ""}" id="btn-discover-filters" aria-label="تصفية" title="تصفية">
          <i data-lucide="sliders-horizontal"></i>
          ${discoverState.quickFilter !== "all" ? `<span class="discover-filter-dot" aria-hidden="true"></span>` : ""}
        </button>
        <div class="chips-scroll discover-chips-row" role="tablist" aria-label="نوع المحتوى والتصنيفات">
          ${contentTypes.map((t) => `
            <button type="button" class="filter-chip ${(t.id === "all" ? discoverState.contentType === "all" && discoverState.category === "all" : discoverState.contentType === t.id && (t.id === "podcast" || t.id === "audiobook" || discoverState.category === "all")) ? "active" : ""}" data-content-type="${t.id}">
              <i data-lucide="${t.icon}"></i><span>${t.label}</span>
            </button>`).join("")}
          ${categories.map((c) => `
            <button type="button" class="filter-chip ${normalizeArabic(discoverState.category) === normalizeArabic(c) ? "active" : ""}" data-cat="${ctx.escapeHtml(c)}">
              <span>${ctx.escapeHtml(c)}</span>
            </button>`).join("")}
        </div>
      </div>

      ${
        !Store.coreLoaded && books.length === 0
          ? ctx.renderSkeletonGrid(4)
          : `
        ${!isFiltered
          ? renderMixedShelvesHtml(books, smartRows, ctx)
          : smartRows.map((row) => `
          <section>
            <div class="section-head">
              <div class="section-title-group">
                <i data-lucide="${row.icon}" class="section-title-icon"></i>
                <h2 class="section-title">${ctx.escapeHtml(row.title)}</h2>
                ${row.subtitle ? `<span class="stat-pill neutral" style="font-size:0.7rem;padding:2px 8px;">${ctx.escapeHtml(row.subtitle)}</span>` : ""}
              </div>
              <button type="button" class="section-action-btn" data-row-sort="${row.id}">
                <span>عرض الكل</span>
                <i data-lucide="arrow-left"></i>
              </button>
            </div>
            <div class="books-rail">
              ${row.books.map((b) => renderDiscoveryBookCard(b, ctx, { mode: "grid", showProgress: true, reason: row.reasons?.get(b.id) || null })).join("")}
            </div>
          </section>`).join("")}

        <section id="discover-catalog-section" ${discoverState.contentType === "podcast" ? "hidden" : ""}>
          <div class="toolbar-row" style="margin-bottom:14px;">
            <div class="section-title-group">
              <i data-lucide="book-marked" class="section-title-icon"></i>
              <h2 class="section-title">
                ${
                  discoverState.category !== "all"
                    ? ctx.escapeHtml(discoverState.category)
                    : discoverState.contentType === "audiobook"
                    ? "كتب صوتية"
                    : discoverState.contentType === "ebook"
                    ? "كتب إلكترونية"
                    : isFiltered
                    ? "نتائج التصفية"
                    : "مكتبة الدار"
                }
              </h2>
              <span class="stat-pill neutral">${filteredBooks.length}</span>
            </div>

            <div class="view-switcher">
              <button type="button" class="icon-btn ${viewMode === "grid" ? "active" : ""}" data-view-mode="grid" aria-label="عرض شبكي">
                <i data-lucide="layout-grid"></i>
              </button>
              <button type="button" class="icon-btn ${viewMode === "list" ? "active" : ""}" data-view-mode="list" aria-label="عرض قائمة">
                <i data-lucide="list"></i>
              </button>
              <button type="button" class="icon-btn ${viewMode === "shelf" ? "active" : ""}" data-view-mode="shelf" aria-label="عرض رفوف">
                <i data-lucide="library"></i>
              </button>
            </div>
          </div>

          ${
            filteredBooks.length === 0
              ? `
            <div class="empty-state-card glass-surface sfq-empty-state" data-sfq-pilot="empty-state-task5">
              <div class="empty-state-icon sfq-empty-state__icon"><i data-lucide="filter-x"></i></div>
              <h3 class="empty-state-title sfq-empty-state__title">لا توجد كتب تطابق هذا الاختيار</h3>
              <p class="empty-state-desc sfq-empty-state__desc">جرّب إزالة أحد الفلاتر أو استكشف بقية تصنيفات الدار.</p>
              <button type="button" class="btn btn-soft" id="btn-reset-filters">
                <i data-lucide="rotate-ccw"></i>
                <span>إعادة ضبط الفلاتر</span>
              </button>
            </div>
          `
              : viewMode === "shelf"
              ? renderShelfLayout(filteredBooks, ctx)
              : viewMode === "list"
              ? `<div class="books-list">${filteredBooks.map((b) => renderDiscoveryBookCard(b, ctx, { mode: "list", showProgress: true })).join("")}</div>`
              : `<div class="books-grid">${filteredBooks.map((b) => renderDiscoveryBookCard(b, ctx, { mode: "grid", showProgress: true })).join("")}</div>`
          }
        </section>

        ${discoverState.contentType === "podcast" ? renderDiscoverPodcastHtml(ctx) : ""}

        ${!isFiltered ? renderAuthorsPulseHtml(ctx) : ""}
      `
      }
    </div>
  `;

  ctx.refreshIcons(container);
  bindCardDelegates(container, books, ctx);

  container.querySelector("#btn-smart-picker")?.addEventListener("click", () => {
    openSmartBookPickerSheet(books, ctx);
  });

  container.querySelector("#btn-discover-profile")?.addEventListener("click", () => {
    ctx.navigate("settings");
  });

  container.querySelectorAll("[data-resume-book-id]").forEach((card) => card.addEventListener("click", (e) => {
    const id = e.currentTarget.getAttribute("data-resume-book-id");
    const targetBook = books.find((b) => b.id === id);
    if (!targetBook) return;
    if (e.target.closest(".btn-hero-resume-play")) {
      ctx.openReader({ source: "cloud", book: targetBook, previewOnly: !canReadBookFull(targetBook) });
    } else {
      ctx.navigate(`book/${encodeURIComponent(id)}`);
    }
  }));

  container.querySelector("#hero-resume-podcast")?.addEventListener("click", (e) => {
    const epId = e.currentTarget.getAttribute("data-resume-ep-id");
    if (epId) ctx.navigate(`episode/${encodeURIComponent(epId)}`);
  });

  container.querySelectorAll("[data-content-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      discoverState.contentType = btn.getAttribute("data-content-type");
      if (discoverState.contentType === "all") discoverState.category = "all";
      renderDiscover(container, ctx);
    });
  });
  container.querySelectorAll("[data-discover-podcast-all]").forEach((btn) =>
    btn.addEventListener("click", () => ctx.navigate("podcast")));
  container.querySelectorAll("[data-discover-show]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`podcast/${encodeURIComponent(card.getAttribute("data-discover-show"))}`)));
  container.querySelectorAll("[data-discover-ep]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`episode/${encodeURIComponent(card.getAttribute("data-discover-ep"))}`)));

  container.querySelectorAll("[data-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      discoverState.category = btn.getAttribute("data-cat");
      if (discoverState.contentType === "podcast") discoverState.contentType = "ebook";
      renderDiscover(container, ctx);
    });
  });

  container.querySelectorAll("[data-qfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      discoverState.quickFilter = btn.getAttribute("data-qfilter");
      renderDiscover(container, ctx);
    });
  });

  container.querySelector("#btn-discover-filters")?.addEventListener("click", () => {
    haptic("light");
    const slot = ctx.openSheet({
      title: "تصفية",
      icon: "sliders-horizontal",
      bodyHtml: `
        <div class="discover-filter-sheet-chips">
          ${quickFilters.map((f) => `
            <button type="button" class="filter-chip ${discoverState.quickFilter === f.id ? "active" : ""}" data-sheet-qfilter="${f.id}">
              <i data-lucide="${f.icon}"></i><span>${f.label}</span>
            </button>`).join("")}
        </div>`
    });
    if (!slot) return;
    ctx.refreshIcons(slot);
    slot.querySelectorAll("[data-sheet-qfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("light");
        discoverState.quickFilter = btn.getAttribute("data-sheet-qfilter");
        ctx.closeSheet();
        renderDiscover(container, ctx);
      });
    });
  });

  container.querySelectorAll("[data-row-sort]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      const id = btn.getAttribute("data-row-sort");
      discoverState.sortBy = id === "newest" ? "newest" : id === "trending" ? "most_active" : "smart";
      renderDiscover(container, ctx);
      container.querySelector("#discover-catalog-section")?.scrollIntoView({ behavior: "smooth" });
    });
  });

  container.querySelectorAll("[data-view-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      const nextMode = btn.getAttribute("data-view-mode");
      try { await updatePreferences({ booksViewMode: nextMode }); } catch (_) {}
      renderDiscover(container, ctx);
    });
  });

  /* ملء رفوف البودكاست من العالمي مرة واحدة، ثم إعادة رسم تحفظ موضع التمرير */
  if (!isFiltered && !isKidsModeActive()) {
    ensureDiscoverGlobalPod(books, ctx, () => {
      if (!container.isConnected || discoverState.contentType !== "all" || discoverState.category !== "all") return;
      const y = window.scrollY || 0;
      renderDiscover(container, ctx);
      window.scrollTo(0, y);
    });
  }

  container.querySelector("#btn-reset-filters")?.addEventListener("click", () => {
    discoverState.contentType = "all";
    discoverState.category = "all";
    discoverState.quickFilter = "all";
    discoverState.sortBy = "smart";
    renderDiscover(container, ctx);
  });
}

/* ============================================================================
 * 5. صفحة الكتاب المستقلة (#book/:id)
 *    غلاف 3D قابل للتدوير 360° (مع الغلاف الخلفي الحقيقي)، تحميل بتأكيد، التقييمات والتعليقات
 * ========================================================================== */

function attach3DBookInteraction(stageEl) {
  const obj = stageEl?.querySelector(".book-3d-object");
  if (!obj) return;

  let rotY = -18;
  let rotX = 4;
  let dragging = false;
  let startX = 0;
  let startY = 0;

  const applyTransform = () => {
    obj.style.transform = `rotateY(${rotY}deg) rotateX(${rotX}deg)`;
  };
  applyTransform();

  stageEl.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    obj.style.transition = "none";
    stageEl.setPointerCapture?.(e.pointerId);
  });

  stageEl.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    startX = e.clientX;
    startY = e.clientY;
    rotY = (rotY + dx * 0.72) % 360;
    rotX = Math.max(-22, Math.min(22, rotX - dy * 0.35));
    applyTransform();
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    obj.style.transition = "transform 0.3s var(--ease-spring)";
  };

  stageEl.addEventListener("pointerup", endDrag);
  stageEl.addEventListener("pointercancel", endDrag);

  stageEl.querySelector("#btn-reset-3d")?.addEventListener("click", (e) => {
    e.stopPropagation();
    rotY = -18;
    rotX = 4;
    obj.style.transition = "transform 0.45s var(--ease-spring)";
    applyTransform();
  });

  stageEl.querySelector("#btn-flip-3d")?.addEventListener("click", (e) => {
    e.stopPropagation();
    rotY = Math.abs(rotY % 360) > 90 && Math.abs(rotY % 360) < 270 ? -18 : 180;
    rotX = 0;
    obj.style.transition = "transform 0.55s var(--ease-spring)";
    applyTransform();
  });
}

function openShelvesAssignSheet(book, ctx) {
  const renderList = (slot) => {
    slot.innerHTML = `
      <form id="form-new-shelf" class="input-action-row">
        <input type="text" id="input-new-shelf" class="field-input" placeholder="أنشئ رفاً جديداً (مثلاً: قراءات الشتاء)" required />
        <button type="submit" class="btn btn-primary">
          <i data-lucide="plus"></i>
          <span>إنشاء</span>
        </button>
      </form>

      ${
        Store.shelves.length === 0
          ? `<p style="font-size:0.86rem;color:var(--text-muted);text-align:center;padding:12px 0;">لم تنشئ أي رفوف خاصة بعد.</p>`
          : `
        <div class="settings-list">
          ${Store.shelves
            .map((s) => {
              const included = s.bookIds.includes(book.id);
              return `
                <button type="button" class="settings-row" data-shelf-toggle="${ctx.escapeHtml(s.id)}">
                  <div class="settings-row-main">
                    <span class="settings-row-icon"><i data-lucide="${included ? "check-circle-2" : "folder"}"></i></span>
                    <div class="settings-row-text">
                      <strong>${ctx.escapeHtml(s.name)}</strong>
                      <small>${s.bookIds.length} كتاب</small>
                    </div>
                  </div>
                  <span class="stat-pill ${included ? "" : "neutral"}">${included ? "مضاف" : "إضافة"}</span>
                </button>
              `;
            })
            .join("")}
        </div>
      `
      }
    `;
    ctx.refreshIcons(slot);

    slot.querySelector("#form-new-shelf")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = slot.querySelector("#input-new-shelf").value.trim();
      if (!name) { ctx.showToast("اكتب اسم الرف أولاً.", "warning"); return; }
      try {
        await saveShelf({ name, bookIds: [book.id] });
        ctx.showToast(`أُضيف الكتاب إلى رف «${name}».`, "success");
        renderList(slot);
      } catch (err) { ctx.showToast(err?.message || "تعذر إنشاء الرف حالياً.", "danger"); }
    });

    slot.querySelectorAll("[data-shelf-toggle]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        haptic("light");
        const sid = btn.getAttribute("data-shelf-toggle");
        try {
          const added = await toggleBookInShelf(sid, book.id);
          ctx.showToast(added ? "أُضيف الكتاب للرف." : "أُزيل الكتاب من الرف.", "success", 1800);
          renderList(slot);
        } catch (err) { ctx.showToast(err?.message || "تعذر تحديث الرف حالياً.", "danger"); }
      });
    });
  };

  const slot = ctx.openSheet({
    title: "إضافة إلى رفوف مكتبتي",
    icon: "folder-plus",
    bodyHtml: ""
  });
  if (slot) renderList(slot);
}

function openReportBookSheet(book, ctx) {
  if (!Store.user) {
    ctx.promptLogin("سجّل دخولك لإرسال ملاحظتك أو بلاغك لإدارة الدار.");
    return;
  }

  const slot = ctx.openSheet({
    title: "إبلاغ عن خلل أو ملاحظة",
    icon: "flag",
    bodyHtml: `
      <p style="font-size:0.86rem;color:var(--text-secondary);">
        أخبرنا إن واجهت أي خلل في ملف كتاب «${ctx.escapeHtml(book.title)}» أو بياناته ليراجعه الفريق فوراً.
      </p>
      <form id="form-book-report" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group">
          <label class="field-label" for="report-reason">نوع الملاحظة</label>
          <select id="report-reason" class="field-select">
            <option value="book_file">مشكلة في فتح الكتاب أو تنسيقه</option>
            <option value="book_meta">خطأ في بيانات الكتاب أو الغلاف</option>
            <option value="comment_abuse">بلاغ عن تعليق غير لائق</option>
            <option value="suggestion">اقتراح تحسين</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="report-details">التفاصيل</label>
          <textarea id="report-details" class="field-textarea" placeholder="اكتب وصفاً موجزاً..." required></textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="btn-submit-report">
          <i data-lucide="send"></i>
          <span>إرسال الملاحظة</span>
        </button>
      </form>
    `
  });

  slot?.querySelector("#form-book-report")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = slot.querySelector("#btn-submit-report");
    btn.disabled = true;
    try {
      await submitSupportTicket({
        category: slot.querySelector("#report-reason").value,
        subject: `بلاغ كتاب: ${book.title}`,
        message: slot.querySelector("#report-details").value,
        refId: book.id
      });
      ctx.closeSheet();
      ctx.showToast("وصلت ملاحظتك إلى إدارة الدار، شكراً لاهتمامك.", "success");
    } catch (err) {
      ctx.showToast(err?.message || "تعذر إرسال الملاحظة حالياً.", "danger");
      btn.disabled = false;
    }
  });
}

async function deleteOwnReviewTransaction(bookId, reviewId) {
  const reviewRef = doc(db, "reviews", reviewId);
  const bookRef = doc(db, "books", bookId);

  await runTransaction(db, async (tx) => {
    const [revSnap, bookSnap] = await Promise.all([tx.get(reviewRef), tx.get(bookRef)]);
    if (!revSnap.exists()) return;
    const oldStars = Number(revSnap.data()?.rating || 0);
    tx.delete(reviewRef);

    if (bookSnap.exists()) {
      const bd = bookSnap.data();
      const ratingCount = Math.max(0, Number(bd.ratingCount || bd.ratingsCount || 1) - 1);
      const ratingSum = Math.max(0, Number(bd.ratingSum || oldStars) - oldStars);
      const ratingAvg = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : 0;
      tx.update(bookRef, { ratingCount, ratingSum, ratingAvg });
    }
  });
}

function formatArabicDate(ms) {
  if (!ms) return "";
  try {
    return new Intl.DateTimeFormat((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG"), { day: "numeric", month: "long", year: "numeric" }).format(new Date(ms));
  } catch (_) {
    return "";
  }
}

export async function renderBookDetail(container, ctx, bookId) {
  const visibleBooks = getVisibleBooks();
  const rawBook = Store.books.find((b) => b.id === bookId);
  const book = rawBook && !isPaperOnlyBook(rawBook) ? rawBook : null;

  if (!book) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("discover") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="book-x"></i></div>
        <h2 class="empty-state-title">الكتاب غير موجود</h2>
        <p class="empty-state-desc">ربما تم تحديث رابط هذا العمل أو لم يعد متاحاً حالياً.</p>
        <button type="button" class="btn btn-primary" id="btn-book-missing-home">
          <i data-lucide="compass"></i>
          <span>العودة إلى اكتشف</span>
        </button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-book-missing-home")?.addEventListener("click", () => ctx.navigate("discover"));
    return;
  }

  if (!viewedBooksSession.has(book.id)) {
    viewedBooksSession.add(book.id);
    incrementBookCounter(book.id, "viewsCount").catch(() => {});
  }

  const cover = getBookCoverUrl(book);
  const backCover = getBookBackCoverUrl(book);
  const fullAccess = canReadBookFull(book);
  const paperOnly = isPaperOnlyBook(book);
  const readingFileMissing = isReadingFileMissing(book);
  const isFav = Store.favorites.includes(book.id);
  const isLater = Store.readLater.includes(book.id);
  const authorRouteId = resolveAuthorRouteId(book.authorId, book.authorName);
  const prog = Store.readingProgress[book.id];
  const progPct = Math.min(100, Math.round(Number(prog?.percent || 0)));
  const offlineCopy = await LocalVault.getOfflineCloudBookMeta(book.id).catch(() => null);
  const partialDl = offlineCopy ? null : await LocalVault.getBookDownloadMeta(book.id).catch(() => null);
  const partialPct = partialDl?.total > 0 ? Math.min(99, Math.round((partialDl.downloadedBytes / partialDl.total) * 100)) : 0;
  const similarBooks = getSimilarBooks(book, visibleBooks, 6);

  const openBookInReader = () => {
    if (paperOnly) { ctx.showToast("هذا الكتاب غير متاح للقراءة في التطبيق.", "warning"); return; }
    if (readingFileMissing) { ctx.showToast(READING_FILE_MISSING_LABEL, "warning"); return; }
    ctx.openReader({
      source: "cloud",
      book,
      previewOnly: !fullAccess
    });
  };

  const shareCurrentBook = async () => {
    const res = await shareContent(
      { ...book, origin: "safaqat_cloud", type: "book" },
      { title: book.title, text: `اقرأ «${book.title}» للكاتب ${book.authorName} عبر دار صفقات كتابية وتطبيق SAAD:` }
    );
    if (res.method === "clipboard") ctx.showToast("تم نسخ رابط الكتاب للمشاركة.", "success");
    else if (res.method === "none") ctx.showToast("تعذرت المشاركة على هذا الجهاز حالياً.", "danger");
  };

  const syncContextualDock = (favActive) => {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", onClick: () => ctx.goBack("discover") },
      ...(paperOnly || readingFileMissing ? [] : [{
        id: "read",
        icon: "book-open",
        label: progPct > 0 && progPct < 100 ? "أكمل القراءة" : fullAccess ? "اقرأ الآن" : "معاينة مجانية",
        showLabel: true,
        tone: "primary",
        onClick: openBookInReader
      }]),
      {
        id: "fav",
        icon: "heart",
        label: "المفضلة",
        tone: favActive ? "dark" : "",
        onClick: async () => {
          const added = await toggleFavoriteBook(book.id);
          syncContextualDock(added);
          container.querySelector("#btn-detail-fav")?.classList.toggle("active", added);
          ctx.showToast(added ? "أُضيف إلى المفضلة." : "أُزيل من المفضلة.", "success", 1800);
        }
      },
      { id: "share", icon: "share-2", label: "مشاركة", onClick: shareCurrentBook }
    ]);
  };
  syncContextualDock(isFav);

  container.innerHTML = `
    <div class="page-stack">
      <section class="book-3d-stage" id="book-3d-stage">
        <div class="book-3d-controls">
          <button type="button" class="icon-btn" id="btn-flip-3d" aria-label="قلب الغلاف">
            <i data-lucide="rotate-cw"></i>
          </button>
          <button type="button" class="icon-btn" id="btn-reset-3d" aria-label="إعادة الزاوية">
            <i data-lucide="compass"></i>
          </button>
        </div>

        <div class="book-3d-object">
          <div class="book-3d-face book-3d-front">
            ${
              cover
                ? `<img src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(book.title)}" loading="lazy" decoding="async" />`
                : `<div class="quick-peek-fallback" style="height:100%;">${ctx.escapeHtml(book.title)}</div>`
            }
          </div>
          <div class="book-3d-face book-3d-back" style="${backCover ? "padding:0;" : ""}">
            ${
              backCover
                ? `<img src="${ctx.escapeHtml(backCover)}" alt="الغلاف الخلفي" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover;" />`
                : `
              <div style="font-weight:800;font-size:0.86rem;">${ctx.escapeHtml(book.title)}</div>
              <p style="overflow:hidden;display:-webkit-box;-webkit-line-clamp:7;-webkit-box-orient:vertical;">
                ${ctx.escapeHtml(book.description || "إصدار من دار صفقات كتابية للنشر والتوزيع.")}
              </p>
              <div style="font-size:0.72rem;opacity:0.8;">${ctx.escapeHtml(book.authorName)}</div>
            `
            }
          </div>
          <div class="book-3d-spine"><span>${ctx.escapeHtml(book.title)}</span></div>
          <div class="book-3d-pages"></div>
        </div>

        <span class="book-3d-hint">
          <i data-lucide="move-3d"></i>
          <span>اسحب الغلاف لتدويره 360°</span>
        </span>
      </section>

      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <span class="stat-pill">${ctx.escapeHtml(book.category || "إصدار")}</span>
          ${paperOnly ? `<span class="stat-pill neutral">نسخة ورقية</span>` : ""}
          ${readingFileMissing ? `<span class="stat-pill neutral reading-missing-pill">${READING_FILE_MISSING_LABEL}</span>` : ""}
          ${book.branchName ? `<span class="stat-pill neutral">${ctx.escapeHtml(book.branchName)}</span>` : ""}
          ${(book.tags || []).slice(0, 4).map((t) => `<span class="stat-pill neutral"># ${ctx.escapeHtml(t)}</span>`).join("")}
        </div>

        <div>
          <h1 class="dir-auto" style="font-size:1.45rem;">${ctx.escapeHtml(book.title)}</h1>
          <button type="button" class="book-card-author" style="margin-top:6px;font-size:0.95rem;" id="btn-detail-author">
            <i data-lucide="feather" style="width:16px;height:16px;color:var(--crimson-primary);"></i>
            <span>${ctx.escapeHtml(book.authorName)}</span>
            ${isBookAuthorVerified(book) ? verifiedBadgeHtml() : ""}
          </button>
        </div>

        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:0.88rem;color:var(--text-secondary);">
          <span class="rating-inline" style="font-size:0.96rem;">
            <i data-lucide="star"></i>
            <span>${book.ratingAvg > 0 ? book.ratingAvg.toFixed(1) : "جديد"}</span>
          </span>
          ${book.ratingCount > 0 ? `<span>(${book.ratingCount} تقييم)</span>` : ""}
          ${progPct > 0 ? `<span class="stat-pill">تقدمك: ${progPct}%</span>` : ""}
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;">
          ${paperOnly || readingFileMissing
            ? `<div class="stat-pill neutral reading-missing-pill" role="status">${paperOnly ? "غير متاح للقراءة في التطبيق" : READING_FILE_MISSING_LABEL}</div>`
            : `<button type="button" class="btn btn-primary btn-lg btn-block" id="btn-detail-read">
            <i data-lucide="book-open"></i>
            <span>${progPct > 0 && progPct < 100 ? `أكمل القراءة (${progPct}%)` : fullAccess ? "ابدأ القراءة الآن" : `معاينة مجانية (${book.previewPercent}%)`}</span>
          </button>`}

          ${paperOnly || readingFileMissing ? "" : `
          <button type="button" class="btn ${isBookFinished(book.id) ? "btn-soft" : "btn-ghost"} btn-block" id="btn-detail-finished" ${isBookFinished(book.id) ? "disabled" : ""}>
            <i data-lucide="book-open-check"></i>
            <span>${isBookFinished(book.id) ? "تم إتمام قراءة هذا الكتاب" : "أتممت القراءة"}</span>
          </button>`}

          <div class="detail-secondary-actions">
            ${paperOnly || readingFileMissing ? "" : `
            <button type="button" class="btn ${offlineCopy ? "btn-downloaded" : "btn-ghost"}" id="btn-detail-offline">
              <i data-lucide="${offlineCopy ? "check-circle-2" : "download"}"></i>
              <span id="offline-btn-label">
                ${offlineCopy ? "تم التحميل" : partialPct > 0 ? `استكمال التحميل (${partialPct}%)` : "حفظ للقراءة بدون إنترنت"}
              </span>
            </button>
            <p class="offline-size-note" id="offline-size-note" ${offlineCopy ? "" : "hidden"}>${offlineCopy ? `حجم النسخة المحفوظة على جهازك: ${formatBytes(offlineCopy.sizeBytes)}` : ""}</p>`}
            <button type="button" class="icon-btn ${isFav ? "active" : ""}" id="btn-detail-fav" aria-label="المفضلة" aria-pressed="${isFav}">
              <i data-lucide="heart"></i>
            </button>
            <button type="button" class="icon-btn ${isLater ? "active" : ""}" id="btn-detail-later" aria-label="القراءة لاحقاً" aria-pressed="${isLater}">
              <i data-lucide="bookmark"></i>
            </button>
            <button type="button" class="icon-btn ${getBookReminder(book.id) ? "active" : ""}" id="btn-detail-reminder" aria-label="ذكّرني بقراءة هذا الكتاب" aria-pressed="${Boolean(getBookReminder(book.id))}">
              <i data-lucide="bell-ring"></i>
            </button>
            <button type="button" class="icon-btn" id="btn-detail-shelf" aria-label="إضافة لرف">
              <i data-lucide="folder-plus"></i>
            </button>
            <button type="button" class="icon-btn" id="btn-detail-report" aria-label="إبلاغ عن خلل">
              <i data-lucide="flag"></i>
            </button>
          </div>
        </div>

        <div class="meta-tiles-grid">
          <div class="meta-tile">
            <small>عدد الصفحات</small>
            <strong>${book.pagesCount > 0 ? `${book.pagesCount} صفحة` : "رقمي"}</strong>
          </div>
          <div class="meta-tile">
            <small>سنة الإصدار</small>
            <strong>${ctx.escapeHtml(book.publishYear || "حديث")}</strong>
          </div>
          <div class="meta-tile">
            <small>حالة الوصول</small>
            <strong>${paperOnly ? "نسخة ورقية" : readingFileMissing ? READING_FILE_MISSING_LABEL : book.isFree ? "مجاني" : fullAccess ? "متاح بالكامل" : `معاينة ${book.previewPercent}%`}</strong>
          </div>
          <div class="meta-tile">
            <small>الصيغة</small>
            <strong>${paperOnly ? "ورقي" : readingFileMissing ? "للاستعراض والمناقشة" : ctx.escapeHtml((book.format || "PDF").toUpperCase())}</strong>
          </div>
        </div>
      </section>

      ${
        book.description
          ? `
        <section class="glass-card" style="padding:18px;">
          <div class="section-head" style="margin-bottom:10px;">
            <div class="section-title-group">
              <i data-lucide="align-right" class="section-title-icon"></i>
              <h2 class="section-title">نبذة عن الكتاب</h2>
            </div>
          </div>
          <p class="dir-auto" style="white-space:pre-line;line-height:1.9;color:var(--text-secondary);font-size:0.94rem;">
            ${ctx.escapeHtml(book.description)}
          </p>
        </section>
      `
          : ""
      }

      <section class="glass-card" style="padding:18px;" id="book-reviews-section">
        <div class="section-head">
          <div class="section-title-group">
            <i data-lucide="star" class="section-title-icon"></i>
            <h2 class="section-title">التقييمات والمراجعات</h2>
          </div>
        </div>
        <div id="reviews-container">
          <div class="skeleton" style="height:74px;width:100%;"></div>
        </div>
      </section>

      <section class="glass-card" style="padding:18px;" id="book-comments-section">
        <div class="section-head">
          <div class="section-title-group">
            <i data-lucide="message-circle" class="section-title-icon"></i>
            <h2 class="section-title" id="comments-heading">النقاش والتعليقات</h2>
          </div>
        </div>
        <div id="comments-container">
          <div class="skeleton" style="height:64px;width:100%;"></div>
        </div>
      </section>

      ${
        similarBooks.length > 0
          ? `
        <section>
          <div class="section-head">
            <div class="section-title-group">
              <i data-lucide="sparkles" class="section-title-icon"></i>
              <h2 class="section-title">أعمال قد تعجبك</h2>
            </div>
          </div>
          <div class="books-rail">
            ${similarBooks.map((b) => renderDiscoveryBookCard(b, ctx, { mode: "grid", showProgress: false, availabilityBadge: true })).join("")}
          </div>
        </section>
      `
          : ""
      }

      ${renderCategoryRecsHtml({
        anchorText: bookAnchorText(book),
        anchorLabel: book.category || "",
        podsTitle: "بودكاست من نفس الفئة",
        excludeBookIds: [book.id],
        bookLimit: 0,
        podLimit: 6,
        ctx
      })}
    </div>
  `;

  ctx.refreshIcons(container);
  attach3DBookInteraction(container.querySelector("#book-3d-stage"));
  bindCardDelegates(container, visibleBooks, ctx);
  bindCategoryRecs(container, ctx);

  container.querySelector("#btn-detail-author")?.addEventListener("click", () => {
    ctx.navigate(`author/${encodeURIComponent(authorRouteId)}`);
  });

  container.querySelector("#btn-detail-read")?.addEventListener("click", openBookInReader);

  container.querySelector("#btn-detail-finished")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await ctx.confirmAction({
      title: "أتممت القراءة",
      message: `هل أنت متأكد أنك أتممت قراءة هذا الكتاب «${book.title}»؟\nسيُحفظ في بياناتك وإحصائياتك ضمن الكتب التي قرأتها، ولن يُحذف الكتاب.`,
      confirmLabel: "نعم، أتممت القراءة",
      cancelLabel: "إلغاء",
      danger: false,
      icon: "book-open-check"
    });
    if (!ok) return;
    btn.disabled = true;
    try {
      await markBookFinished({ bookId: book.id, title: book.title, authorName: book.authorName });
    } catch (err) {
      btn.disabled = false;
      ctx.showToast(err?.message || "تعذر حفظ إتمام القراءة حالياً.", "danger");
      return;
    }
    btn.innerHTML = `<i data-lucide="book-open-check"></i><span>تم إتمام قراءة هذا الكتاب</span>`;
    ctx.refreshIcons(btn);
    ctx.showToast("حُفظ في إحصائياتك ضمن الكتب التي أتممت قراءتها.", "success");
  });

  container.querySelector("#btn-detail-fav")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const prev = btn.classList.contains("active");
    haptic("light");
    btn.classList.toggle("active", !prev);
    btn.setAttribute("aria-pressed", String(!prev));
    try {
      const added = await toggleFavoriteBook(book.id);
      btn.classList.toggle("active", added);
      btn.setAttribute("aria-pressed", String(added));
      syncContextualDock(added);
      ctx.showToast(added ? "أُضيف الكتاب إلى المفضلة." : "أُزيل الكتاب من المفضلة.", "success", 1800);
    } catch (err) {
      btn.classList.toggle("active", prev);
      btn.setAttribute("aria-pressed", String(prev));
      ctx.showToast(err?.message || "تعذر تحديث المفضلة حالياً.", "danger");
    }
  });

  container.querySelector("#btn-detail-later")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    haptic("light");
    btn.classList.toggle("active"); btn.setAttribute("aria-pressed", btn.classList.contains("active"));
    const added = await toggleReadLaterBook(book.id);
    btn.classList.toggle("active", added); btn.setAttribute("aria-pressed", added);
    ctx.showToast(added ? "أُضيف إلى قائمة القراءة لاحقاً." : "أُزيل من قائمة القراءة لاحقاً.", "success", 1800);
  });

  container.querySelector("#btn-detail-reminder")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    openBookReminderSheet({ id: book.id, title: book.title, origin: "safaqat_cloud" }, ctx, (entry) => {
      btn.classList.toggle("active", Boolean(entry));
      btn.setAttribute("aria-pressed", String(Boolean(entry)));
    });
  });

  container.querySelector("#btn-detail-shelf")?.addEventListener("click", () => {
    openShelvesAssignSheet(book, ctx);
  });

  container.querySelector("#btn-detail-report")?.addEventListener("click", () => {
    openReportBookSheet(book, ctx);
  });

  // تحميل الكتاب أوفلاين أو حذف النسخة المحفوظة — مع شريحة تأكيد زجاجية في الحالتين
  const offlineBtn = container.querySelector("#btn-detail-offline");
  let currentOfflineRecord = offlineCopy;

  offlineBtn?.addEventListener("click", async () => {
    if (currentOfflineRecord) {
      const okDel = await ctx.confirmAction({
        title: "حذف النسخة المحفوظة",
        message: `هل أنت متأكد من حذف النسخة المحفوظة من «${book.title}» (${formatBytes(currentOfflineRecord.sizeBytes)}) من هذا الجهاز؟\nسيبقى تقدمك وإشاراتك محفوظة.`,
        confirmLabel: "نعم، احذف النسخة",
        cancelLabel: "إبقاء",
        danger: true,
        icon: "trash-2"
      });
      if (!okDel) return;

      offlineBtn.disabled = true;
      offlineBtn.setAttribute("aria-busy", "true");
      try {
        await LocalVault.deleteOfflineCloudBook(book.id);
        currentOfflineRecord = null;
        const liveBtn = document.querySelector("#btn-detail-offline") || offlineBtn;
        liveBtn.className = "btn btn-ghost";
        liveBtn.innerHTML = `<i data-lucide="download"></i><span id="offline-btn-label">حفظ للقراءة بدون إنترنت</span>`;
        const sizeNoteDel = document.querySelector("#offline-size-note") || container.querySelector("#offline-size-note");
        if (sizeNoteDel) { sizeNoteDel.hidden = true; sizeNoteDel.textContent = ""; }
        ctx.refreshIcons(liveBtn);
        ctx.showToast("تمت إزالة النسخة المحفوظة من جهازك.", "default");
      } catch (err) {
        ctx.showToast(err?.message || "تعذر حذف النسخة المحفوظة حالياً.", "danger");
      } finally {
        const liveBtn = document.querySelector("#btn-detail-offline") || offlineBtn;
        liveBtn.disabled = false;
        liveBtn.removeAttribute("aria-busy");
      }
      return;
    }

    if (!fullAccess) {
      ctx.showToast("الحفظ للقراءة بدون إنترنت متاح للكتب المجانية والمشتركين.", "warning");
      return;
    }

    const okDownload = await ctx.confirmAction({
      title: "حفظ للقراءة بدون إنترنت",
      message: `هل تريد تحميل «${book.title}» وحفظه داخل جهازك لتتمكن من قراءته لاحقاً بدون اتصال بالإنترنت؟`,
      confirmLabel: "نعم، ابدأ التحميل",
      cancelLabel: "إلغاء",
      danger: false,
      icon: "download"
    });
    if (!okDownload) return;

    offlineBtn.disabled = true;
    offlineBtn.classList.add("is-downloading");
    offlineBtn.setAttribute("aria-busy", "true");
    try {
      // إعادة فحص الاستحقاق حياً قبل التنزيل، لا اعتماداً على حالة قديمة
      if (Store.user) await refreshEntitlementState().catch(() => {});
      const freshBook = (await refreshBookFromCloud(book.id)) || book;
      if (!canReadBookFull(freshBook)) {
        throw new Error("الحفظ للقراءة بدون إنترنت متاح للكتب المجانية والمشتركين.");
      }
      const result = await BridgeClient.fetchProtectedBookBytes({
        bookId: freshBook.id,
        preview: false,
        partialStore: {
          load: async () => { const m = await LocalVault.getBookDownloadMeta(freshBook.id); if (!m) return null; return { total: m.total, chunkSize: m.chunkSize, chunks: await LocalVault.getBookChunks(freshBook.id) }; },
          saveMeta: (m) => LocalVault.saveBookDownloadMeta({ bookId: freshBook.id, ...m }),
          saveChunk: (index, bytes) => LocalVault.saveBookChunk({ bookId: freshBook.id, index, blob: new Blob([bytes]) }),
          clear: () => LocalVault.deleteBookDownload(freshBook.id)
        },
        onProgress: (pct, loaded, total) => {
          const liveBtn = document.querySelector("#btn-detail-offline") || offlineBtn;
          liveBtn.classList.add("is-downloading");
          const labelNode = liveBtn.querySelector("span");
          if (labelNode) labelNode.textContent = `جاري التحميل ${pct}%`;
          liveBtn.style.setProperty("--dl-pct", pct + "%");
          const sizeNoteDl = document.querySelector("#offline-size-note") || container.querySelector("#offline-size-note");
          if (sizeNoteDl && total > 0) { sizeNoteDl.hidden = false; sizeNoteDl.textContent = `الحجم: ${formatBytes(loaded)} من ${formatBytes(total)}`; }
        }
      });

      // لا نحفظ معاينة على أنها نسخة كاملة أبداً
      if (String(result.accessMode || "").toLowerCase() !== "full") {
        throw new Error("لم يمنح الجسر النسخة الكاملة، لذلك لم تُحفظ أي نسخة أوفلاين.");
      }
      const blob = new Blob([result.buffer], { type: result.contentType || "application/pdf" });
      currentOfflineRecord = await LocalVault.saveOfflineCloudBook({
        bookId: freshBook.id,
        blob,
        format: freshBook.format || "pdf",
        title: freshBook.title,
        authorName: freshBook.authorName,
        coverUrl: cover,
        entitlement: buildOfflineEntitlement(freshBook)
      });

      // حدّث الزر الحي في الصفحة، فقد تكون أعيد رسمها أثناء التحميل
      // وبقي offlineBtn منفصلاً عن DOM فلا يظهر التغيير للمستخدم.
      const liveBtn = document.querySelector("#btn-detail-offline") || offlineBtn;
      liveBtn.disabled = false;
      liveBtn.className = "btn btn-downloaded";
      liveBtn.innerHTML = `<i data-lucide="check-circle-2"></i><span>تم التحميل</span>`;
      ctx.refreshIcons(liveBtn);
      const sizeNoteDone = document.querySelector("#offline-size-note");
      if (sizeNoteDone) { sizeNoteDone.hidden = false; sizeNoteDone.textContent = `حجم النسخة المحفوظة على جهازك: ${formatBytes(blob.size)}`; }
      haptic("success");
      ctx.showToast("تم حفظ الكتاب في جهازك للقراءة بدون إنترنت.", "success");
    } catch (err) {
      const kept = await LocalVault.getBookDownloadMeta(book.id).catch(() => null);
      const keptPct = kept?.total > 0 ? Math.min(99, Math.round((kept.downloadedBytes / kept.total) * 100)) : 0;
      ctx.showToast(keptPct > 0 ? `انقطع التحميل عند ${keptPct}% — الجزء المحمّل محفوظ، اضغط استكمال عند عودة الإنترنت.` : (err?.message || "تعذر تحميل الكتاب حالياً."), "danger");
      const liveBtn = document.querySelector("#btn-detail-offline") || offlineBtn;
      liveBtn.innerHTML = `<i data-lucide="download"></i><span id="offline-btn-label">${keptPct > 0 ? `استكمال التحميل (${keptPct}%)` : "حفظ للقراءة بدون إنترنت"}</span>`;
      ctx.refreshIcons(liveBtn);
    } finally {
      const liveBtn = document.querySelector("#btn-detail-offline") || offlineBtn;
      liveBtn.disabled = false;
      liveBtn.classList.remove("is-downloading");
      liveBtn.removeAttribute("aria-busy");
    }
  });

  loadAndRenderBookInteractions(book, container, ctx);
}

async function loadAndRenderBookInteractions(book, container, ctx) {
  const reviewsSlot = container.querySelector("#reviews-container");
  const commentsSlot = container.querySelector("#comments-container");
  const commentsHeading = container.querySelector("#comments-heading");
  if (!reviewsSlot || !commentsSlot) return;

  const { reviews, comments } = await fetchBookReviewsAndComments(book.id);
  const myUid = Store.user?.uid || "";
  const myReview = myUid ? reviews.find((r) => r.userId === myUid) : null;

  const dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  reviews.forEach((r) => {
    const s = Math.min(5, Math.max(1, Math.round(Number(r.rating || 0))));
    dist[s] += 1;
  });
  const totalRev = reviews.length;

  let selectedStars = myReview ? Number(myReview.rating) : 0;

  reviewsSlot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div class="rating-bars">
        ${[5, 4, 3, 2, 1]
          .map((star) => {
            const pct = totalRev > 0 ? Math.round((dist[star] / totalRev) * 100) : 0;
            return `
              <div class="rating-bar-row">
                <strong>${star}</strong>
                <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${pct}%"></div></div>
                <span>${pct}%</span>
              </div>
            `;
          })
          .join("")}
      </div>

      <div class="review-composer">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <strong style="font-size:0.9rem;">${myReview ? "عدّل تقييمك للكتاب" : "قيّم هذا الكتاب"}</strong>
          <div class="star-picker" id="star-picker">
            ${[1, 2, 3, 4, 5]
              .map(
                (n) => `
              <button type="button" class="star-pick-btn ${n <= selectedStars ? "lit" : ""}" data-star="${n}" aria-label="${n} نجوم">
                <i data-lucide="star"></i>
              </button>
            `
              )
              .join("")}
          </div>
        </div>
        <textarea
          id="input-review-comment"
          class="field-textarea"
          style="min-height:76px;"
          placeholder="شارك القرّاء انطباعك عن الكتاب (اختياري)..."
        >${ctx.escapeHtml(myReview?.comment || "")}</textarea>
        <button type="button" class="btn btn-primary btn-sm" style="align-self:flex-start;" id="btn-save-review">
          <i data-lucide="check"></i>
          <span>${myReview ? "تحديث التقييم" : "نشر التقييم"}</span>
        </button>
      </div>

      ${
        reviews.length === 0
          ? `<p style="font-size:0.86rem;color:var(--text-muted);text-align:center;">كن أول من يقيّم هذا العمل.</p>`
          : `
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${reviews
            .map((r) => {
              const isMine = myUid && r.userId === myUid;
              const liked = myUid && Array.isArray(r.likedBy) && r.likedBy.includes(myUid);
              return `
                <article class="interaction-card">
                  <div class="interaction-head">
                    <div style="display:flex;align-items:center;gap:6px;">
                      <strong>${ctx.escapeHtml(r.userName || "قارئ")}</strong>
                      ${isStrictVerifiedInteraction(r) ? verifiedBadgeHtml() : ""}
                    </div>
                    <small style="color:var(--text-muted);">${ctx.escapeHtml(formatArabicDate(r.createdMs))}</small>
                  </div>
                  <div class="stars-row-static">
                    ${Array.from({ length: 5 })
                      .map((_, i) => `<i data-lucide="star" class="${i < Number(r.rating || 0) ? "lit" : ""}"></i>`)
                      .join("")}
                  </div>
                  ${r.comment ? `<p class="interaction-text dir-auto">${ctx.escapeHtml(r.comment)}</p>` : ""}
                  <div class="interaction-actions">
                    <button type="button" class="btn btn-sm ${liked ? "btn-soft" : "btn-ghost"}" data-like-review="${ctx.escapeHtml(r.id)}">
                      <i data-lucide="thumbs-up"></i>
                      <span>مفيد (${Number(r.likesCount || 0)})</span>
                    </button>
                    ${
                      isMine
                        ? `
                      <button type="button" class="btn btn-sm btn-danger-soft" data-delete-review="${ctx.escapeHtml(r.id)}" aria-label="حذف تقييمي">
                        <i data-lucide="trash-2"></i>
                      </button>
                    `
                        : ""
                    }
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      `
      }
    </div>
  `;

  if (commentsHeading) {
    commentsHeading.textContent = `النقاش والتعليقات (${comments.length})`;
  }

  commentsSlot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <form id="form-book-comment" style="display:flex;flex-direction:column;gap:10px;">
        <textarea id="input-book-comment" class="field-textarea" style="min-height:82px;" required placeholder="اكتب رأيك أو استفسارك وناقش القرّاء..."></textarea>
        <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;" id="btn-post-comment">
          <i data-lucide="send"></i>
          <span>انشر التعليق</span>
        </button>
      </form>

      ${
        comments.length === 0
          ? `<p style="font-size:0.86rem;color:var(--text-muted);text-align:center;">لا توجد تعليقات هنا بعد.</p>`
          : `
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${comments
            .map((c) => {
              const isMine = myUid && c.userId === myUid;
              const liked = myUid && Array.isArray(c.likedBy) && c.likedBy.includes(myUid);
              return `
                <article class="interaction-card">
                  <div class="interaction-head">
                    <div style="display:flex;align-items:center;gap:6px;">
                      <strong>${ctx.escapeHtml(c.userName || "قارئ")}</strong>
                      ${isStrictVerifiedInteraction(c) ? verifiedBadgeHtml() : ""}
                    </div>
                    <small style="color:var(--text-muted);">${ctx.escapeHtml(formatArabicDate(c.createdMs))}</small>
                  </div>
                  <p class="interaction-text dir-auto">${ctx.escapeHtml(c.text || "")}</p>
                  <div class="interaction-actions">
                    <button type="button" class="btn btn-sm ${liked ? "btn-soft" : "btn-ghost"}" data-like-comment="${ctx.escapeHtml(c.id)}">
                      <i data-lucide="thumbs-up"></i>
                      <span>${Number(c.likesCount || 0)}</span>
                    </button>
                    ${
                      isMine
                        ? `
                      <button type="button" class="btn btn-sm btn-danger-soft" data-delete-comment="${ctx.escapeHtml(c.id)}" aria-label="حذف تعليقي">
                        <i data-lucide="trash-2"></i>
                      </button>
                    `
                        : ""
                    }
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      `
      }
    </div>
  `;

  ctx.refreshIcons(reviewsSlot);
  ctx.refreshIcons(commentsSlot);

  reviewsSlot.querySelectorAll("[data-star]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      selectedStars = Number(btn.getAttribute("data-star"));
      reviewsSlot.querySelectorAll("[data-star]").forEach((b) => {
        b.classList.toggle("lit", Number(b.getAttribute("data-star")) <= selectedStars);
      });
    });
  });

  reviewsSlot.querySelector("#btn-save-review")?.addEventListener("click", async (e) => {
    if (!Store.user) {
      ctx.promptLogin("سجّل دخولك لنشر تقييمك للكتاب.");
      return;
    }
    if (selectedStars < 1) {
      ctx.showToast("اختر عدد النجوم أولاً.", "warning");
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const comment = reviewsSlot.querySelector("#input-review-comment").value.trim();
      await submitBookReview({ bookId: book.id, rating: selectedStars, comment });
      haptic("success");
      ctx.showToast("تم حفظ تقييمك بنجاح.", "success");
      loadAndRenderBookInteractions(book, container, ctx);
    } catch (err) {
      ctx.showToast(err?.message || "تعذر حفظ التقييم حالياً.", "danger");
      btn.disabled = false;
    }
  });

  reviewsSlot.querySelectorAll("[data-like-review]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!Store.user) {
        ctx.promptLogin("سجّل دخولك للتفاعل مع مراجعات القرّاء.");
        return;
      }
      if (btn.disabled) return;
      const revId = btn.getAttribute("data-like-review");
      const target = reviews.find((r) => r.id === revId);
      const already = Array.isArray(target?.likedBy) && target.likedBy.includes(Store.user.uid);
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      btn.classList.toggle("btn-soft", !already); btn.classList.toggle("btn-ghost", already);
      btn.setAttribute("aria-pressed", !already);
      const likeSpan = btn.querySelector("span");
      const origLikeText = likeSpan?.textContent || "";
      if (likeSpan) likeSpan.textContent = origLikeText.replace(/\d+/, String(Math.max(0, Number(target?.likesCount || 0) + (already ? -1 : 1))));
      if (target) { target.likesCount = Math.max(0, Number(target.likesCount || 0) + (already ? -1 : 1)); target.likedBy = already ? (target.likedBy||[]).filter(x=>x!==Store.user.uid) : [...(target.likedBy||[]), Store.user.uid]; }
      try {
        await updateDoc(doc(db, "reviews", revId), {
          likesCount: increment(already ? -1 : 1),
          likedBy: already ? arrayRemove(Store.user.uid) : arrayUnion(Store.user.uid)
        });
        loadAndRenderBookInteractions(book, container, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        btn.classList.toggle("btn-soft", already); btn.classList.toggle("btn-ghost", !already);
        btn.setAttribute("aria-pressed", already);
        if (likeSpan) likeSpan.textContent = origLikeText;
        ctx.showToast(err?.message || "تعذر تحديث الإعجاب حالياً.", "danger");
      }
    });
  });

  reviewsSlot.querySelectorAll("[data-delete-review]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await ctx.confirmAction({
        title: "حذف التقييم",
        message: "هل أنت متأكد من حذف تقييمك ومراجعتك لهذا الكتاب؟",
        confirmLabel: "حذف التقييم",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      const revId = btn.getAttribute("data-delete-review");
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        await deleteOwnReviewTransaction(book.id, revId);
        ctx.showToast("تم حذف تقييمك.", "default");
        loadAndRenderBookInteractions(book, container, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        ctx.showToast(err?.message || "تعذر حذف تقييمك حالياً.", "danger");
      }
    });
  });

  commentsSlot.querySelector("#form-book-comment")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!Store.user) {
      ctx.promptLogin("سجّل دخولك للمشاركة في نقاش الكتاب.");
      return;
    }
    const input = commentsSlot.querySelector("#input-book-comment");
    const btn = commentsSlot.querySelector("#btn-post-comment");
    if (btn.disabled) return;
    if (!input.value.trim()) { ctx.showToast("اكتب تعليقك أولاً.", "warning"); input.focus(); return; }
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "جارٍ النشر...";
    try {
      await addBookComment({ bookId: book.id, text: input.value.trim() });
      input.value = "";
      haptic("success");
      ctx.showToast("تم نشر تعليقك.", "success");
      loadAndRenderBookInteractions(book, container, ctx);
    } catch (err) {
      ctx.showToast(err?.message || "تعذر نشر التعليق.", "danger");
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.innerHTML = orig;
    }
  });

  commentsSlot.querySelectorAll("[data-like-comment]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!Store.user) {
        ctx.promptLogin("سجّل دخولك للتفاعل مع التعليقات.");
        return;
      }
      if (btn.disabled) return;
      const cid = btn.getAttribute("data-like-comment");
      const target = comments.find((c) => c.id === cid);
      const already = Array.isArray(target?.likedBy) && target.likedBy.includes(Store.user.uid);
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      btn.classList.toggle("btn-soft", !already); btn.classList.toggle("btn-ghost", already);
      btn.setAttribute("aria-pressed", !already);
      const likeSpan = btn.querySelector("span");
      const origLikeText = likeSpan?.textContent || "";
      if (likeSpan) likeSpan.textContent = origLikeText.replace(/\d+/, String(Math.max(0, Number(target?.likesCount || 0) + (already ? -1 : 1))));
      if (target) { target.likesCount = Math.max(0, Number(target.likesCount || 0) + (already ? -1 : 1)); target.likedBy = already ? (target.likedBy||[]).filter(x=>x!==Store.user.uid) : [...(target.likedBy||[]), Store.user.uid]; }
      try {
        await updateDoc(doc(db, "comments", cid), {
          likesCount: increment(already ? -1 : 1),
          likedBy: already ? arrayRemove(Store.user.uid) : arrayUnion(Store.user.uid)
        });
        loadAndRenderBookInteractions(book, container, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        btn.classList.toggle("btn-soft", already); btn.classList.toggle("btn-ghost", !already);
        btn.setAttribute("aria-pressed", already);
        if (likeSpan) likeSpan.textContent = origLikeText;
        ctx.showToast(err?.message || "تعذر تحديث الإعجاب حالياً.", "danger");
      }
    });
  });

  commentsSlot.querySelectorAll("[data-delete-comment]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await ctx.confirmAction({
        title: "حذف التعليق",
        message: "هل أنت متأكد من حذف هذا التعليق نهائياً؟",
        confirmLabel: "حذف التعليق",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      const cid = btn.getAttribute("data-delete-comment");
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        await deleteDoc(doc(db, "comments", cid));
        ctx.showToast("تم حذف تعليقك.", "default");
        loadAndRenderBookInteractions(book, container, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        ctx.showToast(err?.message || "تعذر حذف تعليقك حالياً.", "danger");
      }
    });
  });
}

/* ============================================================================
 * 6. صفحة الكاتب المستقلة (#author/:id)
 * ========================================================================== */

const SOCIAL_ICON_MAP = {
  facebook: "facebook",
  instagram: "instagram",
  x: "twitter",
  twitter: "twitter",
  youtube: "youtube",
  tiktok: "clapperboard",
  telegram: "send",
  website: "globe"
};

export async function renderAuthorDetail(container, ctx, authorRef) {
  const refNorm = normalizeArabic(authorRef);
  let author =
    Store.authors.find((a) => a.id === authorRef) ||
    Store.authors.find((a) => normalizeArabic(a.name) === refNorm) ||
    null;

  const allVisibleBooks = getVisibleBooks();
  const authorBooks = allVisibleBooks.filter((b) => {
    if (author) {
      return (
        b.authorId === author.id ||
        normalizeArabic(b.authorName) === normalizeArabic(author.name)
      );
    }
    return b.authorId === authorRef || normalizeArabic(b.authorName) === refNorm;
  });

  if (!author && authorBooks.length > 0) {
    author = {
      id: authorBooks[0].authorId || authorRef,
      name: authorBooks[0].authorName || authorRef,
      bio: "",
      avatarUrl: "",
      bannerUrl: "",
      followersCount: 0,
      verified: false,
      isVerified: false,
      hasLinkedEmail: false,
      socialLinks: {},
      isVirtual: true
    };
  }

  if (!author) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("discover") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="user-x"></i></div>
        <h2 class="empty-state-title">ملف الكاتب غير متوفر</h2>
        <p class="empty-state-desc">تعذر العثور على صفحة هذا الكاتب حالياً.</p>
        <button type="button" class="btn btn-primary" id="btn-author-back-home">
          <i data-lucide="compass"></i>
          <span>العودة إلى اكتشف</span>
        </button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-author-back-home")?.addEventListener("click", () => ctx.navigate("discover"));
    return;
  }

  const authorSnippets = (Store.snippets || []).filter(
    (s) =>
      s.authorId === author.id ||
      (author.linkedEmail && String(s.authorEmail || "").toLowerCase() === author.linkedEmail) ||
      normalizeArabic(s.authorName) === normalizeArabic(author.name)
  );

  const avatar = getAuthorAvatarUrl(author);
  const banner = getAuthorBannerUrl(author);
  let isFollowing = Store.followedAuthors.includes(author.id);

  const totalReads = authorBooks.reduce((sum, b) => sum + Number(b.readsCount || 0) + Number(b.viewsCount || 0), 0);
  const avgAcrossBooks =
    authorBooks.filter((b) => b.ratingAvg > 0).length > 0
      ? (
          authorBooks.filter((b) => b.ratingAvg > 0).reduce((s, b) => s + b.ratingAvg, 0) /
          authorBooks.filter((b) => b.ratingAvg > 0).length
        ).toFixed(1)
      : null;

  const shareAuthor = async () => {
    const url = saadShareUrl(`author/${encodeURIComponent(author.id)}`);
    const res = await ShareBridge.shareLink({
      title: author.name,
      text: `اكتشف أعمال ومقتطفات الكاتب ${author.name} في دار صفقات كتابية:`,
      url
    });
    if (res.method === "clipboard") ctx.showToast("تم نسخ رابط صفحة الكاتب.", "success");
    else if (res.method === "none") ctx.showToast("تعذرت المشاركة على هذا الجهاز حالياً.", "danger");
  };

  const handleToggleFollow = async () => {
    if (author.isVirtual) {
      ctx.showToast("متابعة هذا الكاتب ستتوفر فور ربط ملفه الكامل.", "default");
      return;
    }
    haptic("light");
    try {
      isFollowing = await toggleFollowAuthor(author.id);
    } catch (err) {
      ctx.showToast(err?.message || "تعذر تحديث المتابعة حالياً.", "danger");
      return;
    }
    ctx.showToast(isFollowing ? `أصبحت تتابع ${author.name}.` : `تم إلغاء متابعة ${author.name}.`, "success", 2000);
    renderAuthorDetail(container, ctx, authorRef);
  };

  ctx.setContextualDock([
    { id: "back", icon: "arrow-right", label: "رجوع", onClick: () => ctx.goBack("discover") },
    {
      id: "follow",
      icon: isFollowing ? "user-check" : "user-plus",
      label: isFollowing ? "متابع" : "متابعة الكاتب",
      showLabel: true,
      tone: "dark",
      onClick: handleToggleFollow
    },
    { id: "share", icon: "share-2", label: "مشاركة", onClick: shareAuthor }
  ]);

  const socials = Object.entries(author.socialLinks || {})
    .map(([net, url]) => [net, safeHttpUrl(url)])
    .filter(([, safe]) => Boolean(safe));

  container.innerHTML = `
    <div class="page-stack">
      <section class="author-hero-card">
        <div class="author-banner">
          ${banner ? `<img src="${ctx.escapeHtml(banner)}" alt="${ctx.escapeHtml(author.name)}" decoding="async" />` : ""}
        </div>

        <div class="author-hero-body">
          <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;">
            <div class="author-avatar-overlap">
              ${
                avatar
                  ? `<img src="${ctx.escapeHtml(avatar)}" alt="${ctx.escapeHtml(author.name)}" decoding="async" />`
                  : `<span>${ctx.escapeHtml(author.name.charAt(0))}</span>`
              }
            </div>
          </div>

          <div style="margin-top:12px;">
            <h1 style="font-size:1.38rem;display:inline-flex;align-items:center;gap:7px;">
              <span>${ctx.escapeHtml(author.name)}</span>
              ${isStrictlyVerifiedAuthor(author) ? verifiedBadgeHtml() : ""}
            </h1>

            <button type="button" class="btn btn-sm ${isFollowing ? "is-following" : ""}" id="btn-author-follow"><i data-lucide="${isFollowing ? "user-check" : "user-plus"}"></i><span>${isFollowing ? "تتابع المؤلف" : "متابعة المؤلف"}</span></button>
            <div class="author-stats-pills">
              <span class="stat-pill">${authorBooks.length} إصدار</span>
              <span class="stat-pill neutral">${Number(author.followersCount || 0)} متابع</span>
              ${avgAcrossBooks ? `<span class="stat-pill neutral"><i data-lucide="star" style="width:14px;height:14px;color:var(--star-gold);"></i><span>${avgAcrossBooks}</span></span>` : ""}
              ${totalReads > 0 ? `<span class="stat-pill neutral">${totalReads} تفاعل</span>` : ""}
            </div>

            ${
              author.bio
                ? `<p class="dir-auto" style="margin-top:12px;color:var(--text-secondary);font-size:0.92rem;line-height:1.85;white-space:pre-line;">${ctx.escapeHtml(author.bio)}</p>`
                : ""
            }

            ${
              isStrictlyVerifiedAuthor(author)
                ? ""
                : `<p style="margin-top:10px;">
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-author-verify-request">
                      <i data-lucide="badge-check"></i>
                      <span>هل أنت هذا الكاتب؟ وثّق حسابك</span>
                    </button>
                  </p>`
            }

            ${
              socials.length > 0
                ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
                ${socials
                  .map(
                    ([net, url]) => `
                  <a href="${ctx.escapeHtml(url)}" target="_blank" rel="noopener" class="icon-btn" aria-label="${ctx.escapeHtml(net)}">
                    <i data-lucide="${SOCIAL_ICON_MAP[net.toLowerCase()] || "globe"}"></i>
                  </a>
                `
                  )
                  .join("")}
              </div>
            `
                : ""
            }
          </div>
        </div>
      </section>

      <div class="chips-scroll" style="padding:0;">
        <button type="button" class="filter-chip ${discoverState.authorTab === "books" ? "active" : ""}" data-author-tab="books">
          <i data-lucide="book-open"></i>
          <span>إصداراته (${authorBooks.length})</span>
        </button>
        <button type="button" class="filter-chip ${discoverState.authorTab === "snippets" ? "active" : ""}" data-author-tab="snippets">
          <i data-lucide="quote"></i>
          <span>مقتطفات وتحديثات الكاتب (${authorSnippets.length})</span>
        </button>
      </div>

      ${
        discoverState.authorTab === "books"
          ? authorBooks.length === 0
            ? `
          <div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="book-open"></i></div>
            <h3 class="empty-state-title">لا توجد إصدارات منشورة بعد</h3>
            <p class="empty-state-desc">ستظهر أعمال الكاتب هنا فور توفرها في المكتبة.</p>
          </div>
        `
            : `
          <div class="books-grid">
            ${authorBooks.map((b) => renderDiscoveryBookCard(b, ctx, { mode: "grid", showProgress: true })).join("")}
          </div>
        `
          : authorSnippets.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="quote"></i></div>
          <h3 class="empty-state-title">لا توجد مقتطفات حالياً</h3>
          <p class="empty-state-desc">تابع الكاتب لتظهر مقتطفاته وتحديثاته القادمة هنا أولاً بأول.</p>
        </div>
      `
          : `
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${authorSnippets
            .map(
              (s) => `
            <article class="glass-card" style="padding:16px;display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <span class="stat-pill">${ctx.escapeHtml(s.bookTitle || "تحديث من الكاتب")}</span>
                <small style="color:var(--text-muted);">${ctx.escapeHtml(formatArabicDate(s.createdMs))}</small>
              </div>
              <p class="dir-auto" style="white-space:pre-line;line-height:1.9;font-size:0.95rem;">
                ${ctx.escapeHtml(s.content || s.text || "")}
              </p>
              <div style="display:flex;justify-content:flex-end;">
                <button type="button" class="btn btn-sm btn-ghost" data-share-snippet="${ctx.escapeHtml(s.id)}">
                  <i data-lucide="share-2"></i>
                  <span>مشاركة المقتطف</span>
                </button>
              </div>
            </article>
          `
            )
            .join("")}
        </div>
      `
      }
    </div>
  `;

  ctx.refreshIcons(container);
  bindCardDelegates(container, authorBooks, ctx);

  container.querySelector("#btn-author-follow")?.addEventListener("click", handleToggleFollow);

  container.querySelector("#btn-author-verify-request")?.addEventListener("click", () => {
    const message = [
      "السلام عليكم دار صفقات كتابية،",
      "أنا الكاتب/ة [الاسم]، وأرغب في توثيق حسابي ككاتب لدى الدار.",
      "بريدي الإلكتروني: [البريد]",
      "أرجو إرشادي إلى الخطوات التالية، وشكراً لكم."
    ].join("\n");
    const slot = ctx.openSheet({
      title: "توثيق حساب الكاتب",
      icon: "badge-check",
      bodyHtml: `
        <p style="line-height:1.9;color:var(--text-secondary);font-size:0.9rem;">
          تواصل مع دار صفقات كتابية عبر قنوات التواصل الرسمية للدار، وأرسل لها
          الرسالة التالية بعد تعبئة اسمك وبريدك الإلكتروني مكان [الاسم] و[البريد].
          ستتحقق الدار من هويتك وأعمالك ثم ترد عليك بالخطوات التالية.
        </p>
        <div class="field-group" style="margin-top:14px;">
          <label class="field-label" for="verify-request-message">رسالة جاهزة للإرسال</label>
          <textarea id="verify-request-message" class="field-textarea" rows="5" readonly>${ctx.escapeHtml(message)}</textarea>
        </div>
        <button type="button" class="btn btn-primary btn-block" id="btn-verify-request-copy" style="margin-top:12px;">
          <i data-lucide="copy"></i>
          <span>نسخ الرسالة</span>
        </button>
      `
    });
    slot?.querySelector("#btn-verify-request-copy")?.addEventListener("click", async () => {
      const field = slot.querySelector("#verify-request-message");
      try {
        await navigator.clipboard.writeText(field?.value || message);
        ctx.showToast("تم نسخ الرسالة، عبّئ اسمك وبريدك ثم أرسلها إلى الدار.", "success");
      } catch (_) {
        field?.focus();
        field?.select();
        ctx.showToast("حدّدنا الرسالة لك، انسخها يدوياً ثم أرسلها إلى الدار.", "default", 3000);
      }
    });
  });

  container.querySelectorAll("[data-author-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      discoverState.authorTab = btn.getAttribute("data-author-tab");
      renderAuthorDetail(container, ctx, authorRef);
    });
  });

  container.querySelectorAll("[data-share-snippet]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = btn.getAttribute("data-share-snippet");
      const target = authorSnippets.find((x) => x.id === sid);
      if (!target) return;
      const res = await ShareBridge.shareLink({
        title: `مقتطف لـ ${author.name}`,
        text: `«${target.content || target.text || ""}»\n— ${author.name}`
      });
      if (res.method === "clipboard") ctx.showToast("تم نسخ المقتطف للمشاركة.", "success");
      else if (res.method === "none") ctx.showToast("تعذرت المشاركة على هذا الجهاز حالياً.", "danger");
    });
  });
}

export const DiscoveryEngine = {
  renderDiscover,
  renderBookDetail,
  renderAuthorDetail
};
