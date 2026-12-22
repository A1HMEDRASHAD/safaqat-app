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

/* مصطلحات بحث عالمي من فئة المرساة ومرادفاتها عربي/إنجليزي:
   كتاب «الروايات» يبحث روايات/رواية/fiction، وبرنامج History يبحث
   history/تاريخ — اقتراحات جديدة من العالمي لا من اشتراكات المستخدم. */
export function categorySearchTerms(anchorText = "", anchorLabel = "") {
  const norm = normalizeArabic(`${anchorLabel} ${anchorText}`.toLowerCase());
  const terms = [];
  const push = (t) => {
    const clean = String(t || "").trim();
    if (clean.length >= 3 && !terms.some((x) => normalizeArabic(x.toLowerCase()) === normalizeArabic(clean.toLowerCase()))) terms.push(clean);
  };
  push(anchorLabel);
  for (const group of CROSS_CATEGORY_GROUPS) {
    if (!group.some((g) => norm.includes(normalizeArabic(g.toLowerCase())))) continue;
    group.filter((g) => /[\u0600-\u06FF]/.test(g)).slice(0, 2).forEach(push);
    group.filter((g) => !/[\u0600-\u06FF]/.test(g)).slice(0, 1).forEach(push);
  }
  if (!terms.length) push(String(anchorText).split(/\s+/).find((w) => w.length >= 3));
  return terms.slice(0, 3);
}

/* كتب الدار تسويقياً داخل صفحتي البرنامج والحلقة: مطابقة الفئة أولاً،
   وإن قلّت أكملنا من الأقرب ذوقاً/الأبرز (قابل للقراءة، تقييم، مشاهدات)
   حتى يمتلئ القسم ولا يختفي أبداً. */
export function pickHouseBooks({ anchorText = "", excludeIds = [], limit = 6, pool = null } = {}) {
  if (!limit) return [];
  const tokens = categoryTokens(anchorText);
  const excluded = new Set(excludeIds.map(String));
  const seen = new Set();
  return (pool || getVisibleBooks())
    .filter((b) => {
      const id = String(b?.id ?? "");
      if (!id || excluded.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((b) => ({
      b,
      score: categoryScore(tokens, bookMatchText(b)) * 100
        + (b.isFree || canReadBookFull(b) ? 20 : 0)
        + Number(b.ratingAvg || 0) * 8
        + Math.min(20, Number(b.viewsCount || 0) / 50)
        + Math.min(10, Number(b.readsCount || 0) / 20)
    }))
    .sort((x, y) => y.score - x.score)
    .slice(0, limit)
    .map(({ b }) => b);
}

/* قسما توصيات جاهزان لأي صفحة تفاصيل: كتب الدار + بودكاست/حلقات مختلطة.
   كتب الدار تمتلئ دائماً، والبودكاست يُستكمل من العالمي عند الربط. */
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
  const books = pickHouseBooks({ anchorText, excludeIds: excludeBookIds, limit: bookLimit, pool: bookPool });
  const booksSection = recSectionHtml(booksTitle, "library-big", anchorLabel, books.map((b) => recBookCardHtml(b, ctx)), ctx);
  /* البودكاست اقتراحات جديدة من العالمي بفئة المرساة، لا من اشتراكات
     المستخدم؛ القسم يظهر بهيكل تحميل ثم يمتلئ عند bindCategoryRecs. */
  const podsSection = !podLimit ? "" : `
    <section class="category-rec-section" data-rec-global="${ctx.escapeHtml(JSON.stringify({
      anchorText, anchorLabel, podLimit, includeEpisodes,
      excludeShowIds: excludeShowIds.map(String), excludeEpisodeIds: excludeEpisodeIds.map(String)
    }))}">
      <div class="section-head">
        <div class="section-title-group">
          <i data-lucide="podcast" class="section-title-icon"></i>
          <h2 class="section-title">${podsTitle}</h2>
          ${anchorLabel ? `<span class="stat-pill neutral" style="font-size:0.7rem;padding:2px 8px;">${ctx.escapeHtml(anchorLabel)}</span>` : ""}
        </div>
      </div>
      <div class="discover-mixed-grid" data-rec-global-grid>
        ${Array.from({ length: Math.min(podLimit, 6) }, () => `<div class="skeleton" style="aspect-ratio:0.72;border-radius:18px;"></div>`).join("")}
      </div>
    </section>`;
  return podsFirst ? podsSection + booksSection : booksSection + podsSection;
}

const globalRecCache = new Map();
async function fetchGlobalRecPods({ anchorText, anchorLabel, podLimit, includeEpisodes, excludeShowIds, excludeEpisodeIds }, ctx) {
  const cacheKey = `${anchorLabel}|${anchorText}|${includeEpisodes}`;
  if (!globalRecCache.has(cacheKey)) {
    globalRecCache.set(cacheKey, (async () => {
      const search = ctx?.Engines?.podcast?.searchGlobal;
      if (typeof search !== "function") return { shows: [], episodes: [] };
      const terms = categorySearchTerms(anchorText, anchorLabel);
      const results = await Promise.all(terms.map((t) => search(t, { limit: 15 }).catch(() => null)));
      const tokens = categoryTokens(anchorText);
      const rank = (list, textOf) => list
        .map((x) => ({ x, score: categoryScore(tokens, textOf(x)) * 10 + Math.min(20, Number(x.trackCount || 0) / 20) }))
        .sort((a, b) => b.score - a.score).map(({ x }) => x);
      const dedupe = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];
      return {
        shows: rank(dedupe(results.flatMap((r) => r?.shows || []), (x) => String(x.feedUrl || x.id).toLowerCase()), showMatchText),
        episodes: rank(dedupe(results.flatMap((r) => r?.episodes || []), (x) => String(x.id)), episodeMatchText)
      };
    })().catch(() => ({ shows: [], episodes: [] })));
  }
  const { shows, episodes } = await globalRecCache.get(cacheKey);
  /* جديد أولاً: استبعد اشتراكاته الحالية والحالي نفسه؛ وإن قلّ الجديد
     عن حد الرف أكملنا بمطابقات محلية حتى لا يبقى القسم شبه فارغ. */
  const subIds = new Set((Store.podcastSubscriptions || []).map((s) => String(s.id)));
  const subFeeds = new Set((Store.podcastSubscriptions || []).map((s) => String(s.feedUrl || "").toLowerCase()).filter(Boolean));
  const exShows = new Set(excludeShowIds.map(String));
  const exEps = new Set(excludeEpisodeIds.map(String));
  const freshShows = shows.filter((s) => !exShows.has(String(s.id)) && !subIds.has(String(s.id)) && !subFeeds.has(String(s.feedUrl || "").toLowerCase()));
  const freshEps = !includeEpisodes ? [] : episodes.filter((e) => !exEps.has(String(e.id)) && !exShows.has(String(e.podcastId)));
  const cards = [];
  const seen = new Set();
  const pushCard = (item, kind) => {
    const k = `${kind}:${item.feedUrl || item.id}`;
    if (seen.has(k) || cards.length >= podLimit) return;
    seen.add(k);
    cards.push(recPodCardHtml(item, kind, ctx));
  };
  for (let i = 0; i < Math.max(freshShows.length, freshEps.length) && cards.length < podLimit; i++) {
    if (freshShows[i]) pushCard(freshShows[i], "show");
    if (freshEps[i]) pushCard(freshEps[i], "episode");
  }
  if (cards.length < Math.min(4, podLimit)) {
    pickCategoryMatches(Store.podcastSubscriptions || [], {
      anchorText, textOf: showMatchText, excludeIds: excludeShowIds, limit: podLimit
    }).forEach((s) => pushCard(s, "show"));
    if (includeEpisodes) pickCategoryMatches(Store.podcastInbox || [], {
      anchorText, textOf: episodeMatchText, excludeIds: excludeEpisodeIds, limit: podLimit
    }).forEach((e) => pushCard(e, "episode"));
  }
  return cards;
}

function bindRecCards(container, ctx) {
  container.querySelectorAll("[data-rec-book]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`book/${encodeURIComponent(card.getAttribute("data-rec-book"))}`)));
  container.querySelectorAll("[data-rec-show]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`podcast/${encodeURIComponent(card.getAttribute("data-rec-show"))}`)));
  container.querySelectorAll("[data-rec-ep]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`episode/${encodeURIComponent(card.getAttribute("data-rec-ep"))}`)));
}

export function bindCategoryRecs(container, ctx) {
  bindRecCards(container, ctx);
  container.querySelectorAll("[data-rec-global]").forEach((section) => {
    if (section.dataset.recGlobalBound) return;
    section.dataset.recGlobalBound = "1";
    let opts;
    try { opts = JSON.parse(section.getAttribute("data-rec-global")); } catch (_) { return; }
    fetchGlobalRecPods(opts, ctx).then((cards) => {
      if (!section.isConnected) return;
      if (!cards.length) { section.remove(); return; }
      const grid = section.querySelector("[data-rec-global-grid]");
      if (!grid) return;
      const scroller = document.scrollingElement;
      const before = scroller?.scrollTop || 0;
      grid.innerHTML = cards.join("");
      ctx.refreshIcons?.(section);
      bindRecCards(section, ctx);
      if (scroller && Math.abs(scroller.scrollTop - before) > 2) scroller.scrollTop = before;
    }).catch(() => { if (section.isConnected) section.remove(); });
  });
}
