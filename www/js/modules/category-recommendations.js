/* توصيات «من نفس الفئة» المشتركة: محرك واحد لاكتشف وصفحة الكتاب
   وصفحة برنامج البودكاست وصفحة الحلقة — مطابقة مرادفات عربي/إنجليزي
   بين فئات كتب الدار (عربية غالباً) وأنواع البودكاست (إنجليزية غالباً).
   لا شراء هنا أبداً؛ شارة الكتاب تقول إتاحته كما في مكتبتي. */

import {
  Store,
  normalizeArabic,
  canReadBookFull,
  getBookCoverUrl,
  getVisibleBooks,
  isKidsModeActive
} from "../core-sync.js";

const CROSS_CATEGORY_GROUPS = [
  ["تاريخ", "history", "historical"],
  ["روايات", "رواية", "fiction", "أدب", "literature", "قصص", "القصص القصيرة"],
  ["دين", "إسلام", "religion", "spirituality", "قرآن", "فقه"],
  ["أعمال", "business", "اقتصاد", "economy", "مال", "entrepreneurship"],
  ["تعليم", "education", "تربية", "courses"],
  ["مجتمع", "ثقافة", "society", "culture", "اجتماع"],
  ["علوم", "science", "طبيعة", "nature"],
  ["تقنية", "technology", "تكنولوجيا", "tech"],
  ["فن", "arts", "فنون", "تصميم", "design"],
  ["أطفال", "kids", "family", "عائلة"],
  ["صحة", "health", "fitness", "لياقة", "طب"],
  ["كوميديا", "comedy", "ضحك"],
  ["أخبار", "news", "سياسة", "politics"],
  ["رياضة", "sports", "sport"],
  ["جريمة", "true crime", "crime", "غموض"],
  ["تطوير الذات", "self-improvement", "تنمية", "motivation", "تحفيز"],
  ["فلسفة", "philosophy", "فكر"],
  ["سيرة", "biography", "تراجم", "مذكرات"],
  ["شعر", "poetry", "قصائد"],
  ["لغة", "language", "لغات"]
];

export function categoryTokens(text) {
  const norm = normalizeArabic(String(text || "").toLowerCase());
  const tokens = new Set(norm.split(/[^a-z0-9\u0600-\u06FF]+/).filter((t) => t.length >= 3));
  for (const group of CROSS_CATEGORY_GROUPS) {
    if (group.some((g) => norm.includes(normalizeArabic(g.toLowerCase())))) {
      group.forEach((g) => tokens.add(normalizeArabic(g.toLowerCase())));
    }
  }
  return tokens;
}

export function categoryScore(anchorTokens, text) {
  if (!anchorTokens.size) return 0;
  const tokens = categoryTokens(text);
  let score = 0;
  tokens.forEach((t) => { if (anchorTokens.has(t)) score++; });
  return score;
}

/* اختيار مطابقات فئة: يستبعد الحالي، بلا تكرار، حد معقول، مرتبة بالنقاط */
export function pickCategoryMatches(items, { anchorText = "", textOf, excludeIds = [], limit = 6 } = {}) {
  const tokens = categoryTokens(anchorText);
  if (!tokens.size || !Array.isArray(items)) return [];
  const excluded = new Set(excludeIds.map(String));
  const seen = new Set();
  return items
    .filter((item) => {
      const id = String(item?.id ?? "");
      if (!id || excluded.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((item) => ({ item, score: categoryScore(tokens, textOf(item)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
}

export function bookAnchorText(book) {
  return `${book?.category || ""} ${book?.branchName || ""} ${Array.isArray(book?.tags) ? book.tags.join(" ") : (book?.tags || "")}`;
}
export function bookMatchText(book) {
  return `${book?.category || ""} ${book?.branchName || ""} ${Array.isArray(book?.tags) ? book.tags.join(" ") : (book?.tags || "")} ${book?.title || ""}`;
}
export function showAnchorText(show) {
  return `${show?.genre || ""} ${show?.category || ""} ${show?.title || ""}`;
}
export function showMatchText(show) {
  return `${show?.genre || ""} ${show?.category || ""} ${show?.title || ""} ${show?.author || ""}`;
}
export function episodeAnchorText(ep, showGenre = "") {
  const own = `${ep?.genre || ""} ${ep?.category || ""} ${Array.isArray(ep?.categories) ? ep.categories.join(" ") : (ep?.categories || "")} ${Array.isArray(ep?.keywords) ? ep.keywords.join(" ") : (ep?.keywords || "")}`.trim();
  /* الحلقة أحياناً لها فئة خاصة بها؛ إن غابت ففئة برنامجها */
  return own || `${showGenre || ""} ${ep?.podcastTitle || ""}`;
}
export function episodeMatchText(ep) {
  return `${ep?.genre || ""} ${ep?.category || ""} ${ep?.podcastTitle || ""} ${ep?.title || ""}`;
}

/* شارة إتاحة الكتاب بصياغة مكتبتي نفسها */
export function bookAvailabilityLabel(book) {
  if (book.isFree) return "مجاني";
  if (canReadBookFull(book)) return "متاح لاشتراكك";
  if (book.hasEbook === false) return "غير متاح للقراءة";
  return "يحتاج اشتراكاً";
}

export function recBookCardHtml(book, ctx) {
  const cover = getBookCoverUrl(book);
  const full = canReadBookFull(book) || book.isFree;
  return `
    <article class="discover-pod-card" data-rec-book="${ctx.escapeHtml(book.id)}" role="button" tabindex="0">
      <div class="discover-pod-art">${cover ? `<img src="${ctx.escapeHtml(cover)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="book-open"></i>`}
        <span class="discover-pod-badge"><i data-lucide="${full ? "book-open-check" : "lock"}"></i>${bookAvailabilityLabel(book)}</span>
      </div>
      <strong class="discover-pod-title dir-auto">${ctx.escapeHtml(book.title || "")}</strong>
      <small class="discover-pod-sub dir-auto">${ctx.escapeHtml(book.authorName || book.category || "")}</small>
    </article>`;
}

export function recPodCardHtml(item, kind, ctx) {
  const isEp = kind === "episode";
  const attr = isEp ? `data-rec-ep="${ctx.escapeHtml(item.id)}"` : `data-rec-show="${ctx.escapeHtml(item.id)}"`;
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

function recSectionHtml(title, icon, anchorLabel, cardsHtml, ctx) {
  if (!cardsHtml.length) return "";
  return `
    <section class="category-rec-section">
      <div class="section-head">
        <div class="section-title-group">
          <i data-lucide="${icon}" class="section-title-icon"></i>
          <h2 class="section-title">${title}</h2>
          ${anchorLabel ? `<span class="stat-pill neutral" style="font-size:0.7rem;padding:2px 8px;">${ctx.escapeHtml(anchorLabel)}</span>` : ""}
        </div>
      </div>
      <div class="discover-mixed-grid">${cardsHtml.join("")}</div>
    </section>`;
}

/* قسما توصيات جاهزان لأي صفحة تفاصيل: كتب الدار + بودكاست/حلقات مختلطة.
   أي قسم بلا نتائج يختفي تماماً — لا قسم فارغ. */
export function renderCategoryRecsHtml({
  anchorText = "",
  anchorLabel = "",
  booksTitle = "كتب من نفس الفئة",
  podsTitle = "بودكاست من نفس الفئة",
  excludeBookIds = [],
  excludeShowIds = [],
  excludeEpisodeIds = [],
  bookPool = null,
  bookLimit = 6,
  podLimit = 6,
  includeEpisodes = true,
  podsFirst = false,
  ctx
} = {}) {
  if (isKidsModeActive() || !ctx) return "";
  const books = pickCategoryMatches(bookPool || getVisibleBooks(), {
    anchorText, textOf: bookMatchText, excludeIds: excludeBookIds, limit: bookLimit
  });
  const shows = pickCategoryMatches(Store.podcastSubscriptions || [], {
    anchorText, textOf: showMatchText, excludeIds: excludeShowIds, limit: podLimit
  });
  const episodes = !includeEpisodes ? [] : pickCategoryMatches(Store.podcastInbox || [], {
    anchorText, textOf: episodeMatchText, excludeIds: excludeEpisodeIds, limit: podLimit
  });
  const podCards = [];
  for (let i = 0; i < Math.max(shows.length, episodes.length) && podCards.length < podLimit; i++) {
    if (shows[i]) podCards.push(recPodCardHtml(shows[i], "show", ctx));
    if (episodes[i] && podCards.length < podLimit) podCards.push(recPodCardHtml(episodes[i], "episode", ctx));
  }
  const booksSection = recSectionHtml(booksTitle, "library-big", anchorLabel, books.map((b) => recBookCardHtml(b, ctx)), ctx);
  const podsSection = recSectionHtml(podsTitle, "podcast", anchorLabel, podCards, ctx);
  return podsFirst ? podsSection + booksSection : booksSection + podsSection;
}

export function bindCategoryRecs(container, ctx) {
  container.querySelectorAll("[data-rec-book]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`book/${encodeURIComponent(card.getAttribute("data-rec-book"))}`)));
  container.querySelectorAll("[data-rec-show]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`podcast/${encodeURIComponent(card.getAttribute("data-rec-show"))}`)));
  container.querySelectorAll("[data-rec-ep]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`episode/${encodeURIComponent(card.getAttribute("data-rec-ep"))}`)));
}
