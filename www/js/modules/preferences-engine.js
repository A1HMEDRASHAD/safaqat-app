/* SAAD optional on-device preferences engine (Gemini-designed).
   100% local ranking for Discover, Quotes, and Podcast suggestions:
   - Never transmits taste signals to any server.
   - Optional: user can toggle off anytime in Settings (default on for non-kids).
   - Hard-disabled in Kids profiles (no profiling, no taste boosting).
   - Recency decay (21-day half-life) + diversity/exploration to avoid bubbles.
   - Explainable reasons (read / listened / explore / neutral).
   - Safe reset via resetAtMs + excluded baseline snapshot (never deletes library). */

import { isFeatureEnabled } from "../core/feature-flags.js";
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";

export const DEFAULT_HALF_LIFE_DAYS = 21;
const STORAGE_PREFIX = "saad_prefs_algo_v1_";
const DAY_MS = 86400000;

const FALLBACK_EN = {
  "prefs.section": "Personalized suggestions",
  "prefs.section_sub": "On-device only — turn off anytime",
  "prefs.toggle_label": "Rank discover, quotes, and podcasts from your activity",
  "prefs.privacy_note": "Signals stay on your device only (favorites, progress, categories, listening). Your taste data is never sent to any server.",
  "prefs.kids_note": "Personalization is automatically off in Kids profiles.",
  "prefs.reset_btn": "Reset preferences",
  "prefs.reset_hint": "Resets suggestion signals without deleting your favorites, library, or progress.",
  "prefs.reset_done": "Preferences reset on this device.",
  "prefs.enabled_toast": "On-device personalization turned on.",
  "prefs.disabled_toast": "Personalization turned off — showing neutral order.",
  "prefs.for_you": "Picked for you",
  "prefs.saad_picks": "SAAD picks",
  "prefs.because_read": "Because you read",
  "prefs.because_read_title": "Because you read “{title}”",
  "prefs.because_listened": "Because you listened",
  "prefs.because_listened_title": "Because you listened to “{title}”",
  "prefs.explore_pick": "Fresh pick",
  "prefs.podcast_suggested": "Suggested for you",
  "prefs.off_badge": "Neutral order (personalization off)",
  "prefs.status_on": "Active on device",
  "prefs.status_off": "Off"
};

export function tr(key, params) {
  try {
    if (typeof window !== "undefined" && typeof window.SaadI18n?.t === "function") {
      const val = window.SaadI18n.t(key, params);
      if (val && val !== key) return val;
    }
  } catch (_) {}
  let text = FALLBACK_EN[key] || key;
  if (params && typeof params === "object") {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

export function normText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[إأآا]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function recencyDecay(updatedAtMs, nowMs = Date.now(), halfLifeDays = DEFAULT_HALF_LIFE_DAYS) {
  const ts = Number(updatedAtMs || 0);
  if (!ts || !Number.isFinite(ts)) return 0.55;
  const ageDays = Math.max(0, (nowMs - ts) / DAY_MS);
  const hl = Math.max(1, Number(halfLifeDays) || DEFAULT_HALF_LIFE_DAYS);
  const val = Math.pow(0.5, ageDays / hl);
  return Math.max(0.15, Math.min(1, val));
}

export function isPersonalizationActive({ flagEnabled = true, userEnabled = true, isKids = false } = {}) {
  return Boolean(flagEnabled && userEnabled && !isKids);
}

function storageKey(profileId) {
  return STORAGE_PREFIX + String(profileId || "main").replace(/[^a-zA-Z0-9_-]/g, "_");
}

function defaultState() {
  return {
    enabled: true,
    resetAtMs: 0,
    excluded: {
      favorites: [],
      readLater: [],
      followedAuthors: [],
      podcastSubscriptions: []
    }
  };
}

export function loadPrefsState(profileId = "main") {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey(profileId));
    if (!raw) return defaultState();
    const p = JSON.parse(raw);
    if (!p || typeof p !== "object") return defaultState();
    const ex = p.excluded && typeof p.excluded === "object" ? p.excluded : {};
    return {
      enabled: p.enabled !== false,
      resetAtMs: Math.max(0, Number(p.resetAtMs || 0)),
      excluded: {
        favorites: Array.isArray(ex.favorites) ? ex.favorites.map(String) : [],
        readLater: Array.isArray(ex.readLater) ? ex.readLater.map(String) : [],
        followedAuthors: Array.isArray(ex.followedAuthors) ? ex.followedAuthors.map(String) : [],
        podcastSubscriptions: Array.isArray(ex.podcastSubscriptions) ? ex.podcastSubscriptions.map(String) : []
      }
    };
  } catch (_) {
    return defaultState();
  }
}

export function savePrefsState(profileId = "main", state) {
  const clean = state || defaultState();
  try {
    globalThis.localStorage?.setItem(storageKey(profileId), JSON.stringify(clean));
  } catch (_) {}
  return clean;
}

function bumpMap(map, key, weight) {
  const k = normText(key);
  if (!k || k.length < 2 || !Number.isFinite(weight) || weight <= 0) return;
  map.set(k, (map.get(k) || 0) + weight);
}

function tokenize(text) {
  return normText(text)
    .split(" ")
    .filter((w) => w.length >= 3);
}

function setFrom(arr) {
  return new Set(Array.isArray(arr) ? arr.map(String) : []);
}

export function buildTasteProfile(input = {}) {
  const {
    books = [],
    favorites = [],
    readLater = [],
    followedAuthors = [],
    authors = [],
    readingProgress = {},
    podcastProgress = {},
    podcastSubscriptions = [],
    likedQuoteIds = {},
    recentSearches = [],
    resetAtMs = 0,
    excluded = null,
    nowMs = Date.now(),
    halfLifeDays = DEFAULT_HALF_LIFE_DAYS,
    isKids = false,
    userEnabled = true,
    flagEnabled = true
  } = input;

  const catWeights = new Map();
  const tagWeights = new Map();
  const authorWeights = new Map();
  const readTerms = new Map();
  const listenTerms = new Map();
  const readCatSources = new Map(); // catNorm -> { title, weight }
  const readAuthorSources = new Map(); // authorNorm -> { title, weight }
  const listenTermSources = new Map(); // termNorm -> { title, weight }
  const likedSet = new Set(Array.isArray(likedQuoteIds) ? likedQuoteIds : Object.keys(likedQuoteIds || {}).filter((k) => likedQuoteIds[k]));

  const active = isPersonalizationActive({ flagEnabled, userEnabled, isKids });
  if (!active) {
    return {
      active: false,
      isKids: Boolean(isKids),
      userEnabled: Boolean(userEnabled),
      flagEnabled: Boolean(flagEnabled),
      hasSignals: false,
      catWeights,
      tagWeights,
      authorWeights,
      readTerms,
      listenTerms,
      readCatSources,
      readAuthorSources,
      listenTermSources,
      likedQuoteIds: new Set(),
      readAnchor: null,
      listenAnchor: null
    };
  }

  const exFav = setFrom(excluded?.favorites);
  const exLater = setFrom(excluded?.readLater);
  const exFollow = setFrom(excluded?.followedAuthors);
  const exSubs = setFrom(excluded?.podcastSubscriptions);
  const bookById = new Map((books || []).map((b) => [String(b?.id || ""), b]));

  let readAnchor = null;
  let listenAnchor = null;

  const recordSource = (map, key, title, weight) => {
    const k = normText(key);
    if (!k || !title) return;
    const prev = map.get(k);
    if (!prev || weight > prev.weight) map.set(k, { title, weight });
  };

  const applyBookSignal = (book, baseW, updatedAtMs = 0, trackAnchor = true) => {
    if (!book) return;
    const ts = Number(updatedAtMs || 0);
    if (resetAtMs > 0 && ts > 0 && ts < resetAtMs) return;
    const decay = recencyDecay(ts, nowMs, halfLifeDays);
    const w = baseW * decay;
    if (w <= 0) return;
    bumpMap(catWeights, book.category, w);
    bumpMap(authorWeights, book.authorName, w);
    recordSource(readCatSources, book.category, book.title, w);
    recordSource(readAuthorSources, book.authorName, book.title, w);
    (Array.isArray(book.tags) ? book.tags : []).forEach((t) => {
      bumpMap(tagWeights, t, w * 0.7);
      bumpMap(readTerms, t, w * 0.6);
    });
    tokenize([book.category, book.authorName, book.title].join(" ")).forEach((tok) => {
      bumpMap(readTerms, tok, w * 0.45);
    });
    if (trackAnchor && (!readAnchor || w > readAnchor.weight)) {
      readAnchor = { book, weight: w, title: book.title || "" };
    }
  };

  for (const [bookId, prog] of Object.entries(readingProgress || {})) {
    const book = bookById.get(String(bookId));
    if (!book) continue;
    const pct = Number(prog?.percent || 0);
    const finished = prog?.finished === true || pct >= 95;
    if (!finished && pct <= 0) continue;
    const baseW = finished ? 6 : pct >= 50 ? 4.8 : pct >= 15 ? 3.5 : 1.8;
    const ts = Number(prog?.updatedAtMs || prog?.lastReadAtMs || prog?.updatedAt || 0);
    applyBookSignal(book, baseW, ts, true);
  }

  for (const bookId of favorites || []) {
    if (exFav.has(String(bookId))) continue;
    const book = bookById.get(String(bookId));
    applyBookSignal(book, 5, 0, true);
  }

  for (const bookId of readLater || []) {
    if (exLater.has(String(bookId))) continue;
    const book = bookById.get(String(bookId));
    applyBookSignal(book, 2.5, 0, false);
  }

  for (const aid of followedAuthors || []) {
    if (exFollow.has(String(aid))) continue;
    const author = (authors || []).find((a) => String(a?.id) === String(aid));
    if (author?.name) bumpMap(authorWeights, author.name, 6);
  }

  // Listening signals: podcast progress + subscriptions
  for (const [epId, prog] of Object.entries(podcastProgress || {})) {
    if (!prog || typeof prog !== "object") continue;
    const ts = Number(prog.updatedAtMs || prog.updatedAt || 0);
    if (resetAtMs > 0 && ts > 0 && ts < resetAtMs) continue;
    const sec = Number(prog.currentTime || 0);
    if (!prog.completed && sec < 45) continue;
    const decay = recencyDecay(ts, nowMs, halfLifeDays);
    const w = (prog.completed ? 4.8 : 3.0) * decay;
    const title = String(prog.podcastTitle || prog.episodeTitle || "").trim();
    const toks = tokenize([prog.podcastTitle, prog.episodeTitle, prog.category].join(" "));
    toks.forEach((tok) => {
      bumpMap(listenTerms, tok, w);
      recordSource(listenTermSources, tok, title, w);
    });
    if (prog.category) bumpMap(catWeights, prog.category, w * 0.7);
    if (title && (!listenAnchor || w > listenAnchor.weight)) {
      listenAnchor = { episodeId: String(epId), podcastId: String(prog.podcastId || ""), title, weight: w };
    }
  }

  for (const sub of podcastSubscriptions || []) {
    const sid = String(sub?.id || sub || "");
    if (!sid || exSubs.has(sid)) continue;
    const title = String(sub?.title || "").trim();
    const w = 4.0 * 0.75;
    tokenize([sub?.title, sub?.author, sub?.genre, sub?.category].join(" ")).forEach((tok) => {
      bumpMap(listenTerms, tok, w);
      recordSource(listenTermSources, tok, title, w);
    });
    if (sub?.genre || sub?.category) bumpMap(catWeights, sub.genre || sub.category, w * 0.65);
    if (title && (!listenAnchor || w > listenAnchor.weight)) {
      listenAnchor = { podcastId: sid, title, weight: w };
    }
  }

  for (const s of (recentSearches || []).slice(0, 6)) {
    const q = typeof s === "string" ? s : s?.query;
    const ts = typeof s === "object" ? Number(s?.atMs || 0) : 0;
    if (resetAtMs > 0 && ts > 0 && ts < resetAtMs) continue;
    const decay = recencyDecay(ts, nowMs, halfLifeDays);
    tokenize(q).forEach((tok) => bumpMap(readTerms, tok, 0.9 * decay));
  }

  const hasSignals =
    catWeights.size > 0 ||
    authorWeights.size > 0 ||
    tagWeights.size > 0 ||
    readTerms.size > 0 ||
    listenTerms.size > 0 ||
    likedSet.size > 0;

  return {
    active: true,
    isKids: false,
    userEnabled: true,
    flagEnabled: true,
    hasSignals,
    catWeights,
    tagWeights,
    authorWeights,
    readTerms,
    listenTerms,
    readCatSources,
    readAuthorSources,
    listenTermSources,
    likedQuoteIds: likedSet,
    readAnchor,
    listenAnchor
  };
}

function baseQualityScore(book, nowMs = Date.now()) {
  let score = Number(book?.ratingAvg || 0) * 2.2;
  score += Math.min(8, Math.log10(1 + Number(book?.readsCount || 0) + Number(book?.favoritesCount || 0) * 2) * 3);
  const daysSince = book?.createdMs ? Math.max(0, (nowMs - book.createdMs) / DAY_MS) : 365;
  if (daysSince <= 30) score += 4;
  else if (daysSince <= 90) score += 2;
  return score;
}

export function scoreBook(book, taste, { readingProgress = {}, nowMs = Date.now() } = {}) {
  const quality = baseQualityScore(book, nowMs);
  if (!taste || !taste.active || !taste.hasSignals) {
    return { score: quality, affinity: 0, reason: { type: "popular", label: "" } };
  }

  const catKey = normText(book?.category);
  const authKey = normText(book?.authorName);
  const catAff = (taste.catWeights.get(catKey) || 0) * 3.2;
  const authAff = (taste.authorWeights.get(authKey) || 0) * 3.8;
  let tagAff = 0;
  for (const t of Array.isArray(book?.tags) ? book.tags : []) {
    tagAff += (taste.tagWeights.get(normText(t)) || 0) * 2.1;
  }
  let listenAff = 0;
  let bestListenSource = null;
  for (const tok of tokenize([book?.category, book?.title, (book?.tags || []).join(" ")].join(" "))) {
    const lw = taste.listenTerms.get(tok) || 0;
    if (lw > 0) {
      listenAff += lw * 1.1;
      const src = taste.listenTermSources.get(tok);
      if (src && (!bestListenSource || src.weight > bestListenSource.weight)) bestListenSource = src;
    }
  }

  const readAff = catAff + authAff + tagAff;
  const affinity = readAff + listenAff;
  let score = affinity + quality;
  const pct = Number(readingProgress?.[book?.id]?.percent || 0);
  if (pct >= 95 || readingProgress?.[book?.id]?.finished === true) score -= 12;

  let reason = { type: "popular", label: "" };
  if (readAff > 0 && readAff >= listenAff) {
    const src =
      (authAff >= catAff && taste.readAuthorSources.get(authKey)) ||
      taste.readCatSources.get(catKey) ||
      taste.readAnchor;
    const anchorTitle = src?.title && normText(src.title) !== normText(book?.title) ? src.title : "";
    reason = {
      type: "read",
      anchorTitle,
      label: anchorTitle ? tr("prefs.because_read_title", { title: anchorTitle }) : tr("prefs.because_read")
    };
  } else if (listenAff > 0) {
    const anchorTitle = bestListenSource?.title || taste.listenAnchor?.title || "";
    reason = {
      type: "listened",
      anchorTitle,
      label: anchorTitle ? tr("prefs.because_listened_title", { title: anchorTitle }) : tr("prefs.because_listened")
    };
  }

  return { score, affinity, reason };
}

export function rankBooksWithDiversity(books, taste, opts = {}) {
  const {
    readingProgress = {},
    nowMs = Date.now(),
    limit = 10,
    exploreEvery = 5
  } = opts;
  if (!Array.isArray(books) || books.length === 0) return [];

  const scored = books.map((book) => ({
    book,
    ...scoreBook(book, taste, { readingProgress, nowMs })
  }));

  if (!taste || !taste.active || !taste.hasSignals) {
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => ({ ...x, reason: { type: "popular", label: "" } }));
  }

  const remaining = [...scored];
  const chosen = [];
  const catCounts = new Map();
  const authorCounts = new Map();

  while (remaining.length > 0 && chosen.length < limit) {
    const isExploreSlot = exploreEvery > 0 && (chosen.length + 1) % exploreEvery === 0;
    let bestIdx = 0;

    if (isExploreSlot) {
      let bestExplore = -Infinity;
      let foundExplore = -1;
      for (let i = 0; i < remaining.length; i++) {
        const item = remaining[i];
        const cKey = normText(item.book?.category);
        const aKey = normText(item.book?.authorName);
        if ((catCounts.get(cKey) || 0) === 0 && (authorCounts.get(aKey) || 0) === 0 && item.affinity < 3) {
          const q = baseQualityScore(item.book, nowMs);
          if (q > bestExplore) { bestExplore = q; foundExplore = i; }
        }
      }
      if (foundExplore >= 0) {
        const picked = remaining.splice(foundExplore, 1)[0];
        const cKey = normText(picked.book?.category);
        const aKey = normText(picked.book?.authorName);
        if (cKey) catCounts.set(cKey, (catCounts.get(cKey) || 0) + 1);
        if (aKey) authorCounts.set(aKey, (authorCounts.get(aKey) || 0) + 1);
        chosen.push({
          ...picked,
          reason: { type: "explore", label: tr("prefs.explore_pick") }
        });
        continue;
      }
    }

    let bestEff = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const cKey = normText(item.book?.category);
      const aKey = normText(item.book?.authorName);
      const divPenalty = (catCounts.get(cKey) || 0) * 4.5 + (authorCounts.get(aKey) || 0) * 7.5;
      const eff = item.score - divPenalty;
      if (eff > bestEff) {
        bestEff = eff;
        bestIdx = i;
      }
    }
    const picked = remaining.splice(bestIdx, 1)[0];
    const cKey = normText(picked.book?.category);
    const aKey = normText(picked.book?.authorName);
    if (cKey) catCounts.set(cKey, (catCounts.get(cKey) || 0) + 1);
    if (aKey) authorCounts.set(aKey, (authorCounts.get(aKey) || 0) + 1);
    chosen.push(picked);
  }
  return chosen;
}

export function rankQuotesWithDiversity(quotes, taste, opts = {}) {
  const { lang = "ar", seenIds = {}, lastId = "" } = opts;
  if (!Array.isArray(quotes) || quotes.length === 0) return [];

  let pool = quotes.slice();
  if (taste?.isKids) {
    const kids = pool.filter((q) =>
      /اطفال|أطفال|kids|children|çocuk/i.test([q?.category].concat(q?.tags || []).join(" "))
    );
    if (kids.length) pool = kids;
  }

  let unseen = pool.filter((q) => q && !seenIds[q.id]);
  if (!unseen.length) unseen = pool;

  const isActive = Boolean(taste && taste.active);
  const scored = unseen.map((q) => {
    let score = 1;
    if (isActive) {
      const hay = normText([q.category, q.mood, (q.tags || []).join(" "), q.author].join(" "));
      for (const [tok, w] of taste.readTerms || []) {
        if (tok && hay.includes(tok)) score += w * 0.9;
      }
      for (const [tok, w] of taste.listenTerms || []) {
        if (tok && hay.includes(tok)) score += w * 0.65;
      }
      for (const [cat, w] of taste.catWeights || []) {
        if (cat && hay.includes(cat)) score += w * 0.9;
      }
      for (const [auth, w] of taste.authorWeights || []) {
        if (auth && hay.includes(auth)) score += w * 1.1;
      }
      if (taste.likedQuoteIds?.has(q.id)) score += 5;
    }
    if (lang === "en" && q.textEn) score += 2;
    if (lang === "tr" && q.textTr) score += 2;
    return { q, score };
  });

  if (!isActive) {
    if (scored.length > 1 && scored[0].q.id === lastId) scored.push(scored.shift());
    return scored.map((x) => x.q);
  }

  // Deterministic diversity sort so consecutive quotes vary author & category
  const remaining = scored.sort((a, b) => b.score - a.score);
  const out = [];
  let prevCat = "";
  let prevAuth = "";
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestEff = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const cat = normText(item.q.category);
      const auth = normText(item.q.author);
      let eff = item.score;
      if (cat && cat === prevCat) eff -= 4;
      if (auth && auth === prevAuth) eff -= 6;
      if (out.length === 0 && item.q.id === lastId && remaining.length > 1) eff -= 100;
      if (eff > bestEff) {
        bestEff = eff;
        bestIdx = i;
      }
    }
    const picked = remaining.splice(bestIdx, 1)[0];
    prevCat = normText(picked.q.category);
    prevAuth = normText(picked.q.author);
    out.push(picked.q);
  }
  return out;
}

export function rankPodcastShows(shows, taste, opts = {}) {
  const { subscriptions = [], limit = 8, exploreEvery = 4 } = opts;
  if (!Array.isArray(shows) || shows.length === 0) return [];
  const subIds = new Set((subscriptions || []).map((s) => String(s?.id || s)));
  const active = Boolean(taste && taste.active && taste.hasSignals);

  if (!active) {
    return shows.slice(0, limit).map((show) => ({
      show,
      score: Number(show?.popularity || 0),
      reason: { type: "popular", label: "" }
    }));
  }

  const scored = shows.map((show) => {
    const toks = tokenize([show?.title, show?.author, show?.genre, show?.category, show?.description].join(" "));
    let listenScore = 0;
    let readScore = 0;
    let bestListen = null;
    let bestRead = null;
    for (const tok of toks) {
      const lw = taste.listenTerms.get(tok) || 0;
      if (lw > 0) {
        listenScore += lw * 1.4;
        const s = taste.listenTermSources.get(tok);
        if (s && (!bestListen || s.weight > bestListen.weight)) bestListen = s;
      }
      const rw = taste.readTerms.get(tok) || 0;
      if (rw > 0) {
        readScore += rw * 0.9;
        if (!bestRead && taste.readAnchor) bestRead = taste.readAnchor;
      }
    }
    if (subIds.has(String(show?.id))) listenScore += 5;
    const pop = Math.min(4, Math.log10(1 + Number(show?.popularity || 0)) * 1.4);
    let reason = { type: "explore", label: tr("prefs.explore_pick") };
    if (listenScore > 0 && listenScore >= readScore) {
      const title = bestListen?.title || taste.listenAnchor?.title || "";
      reason = {
        type: "listened",
        anchorTitle: title,
        label: title && normText(title) !== normText(show?.title)
          ? tr("prefs.because_listened_title", { title })
          : tr("prefs.because_listened")
      };
    } else if (readScore > 0) {
      const title = bestRead?.title || "";
      reason = {
        type: "read",
        anchorTitle: title,
        label: title ? tr("prefs.because_read_title", { title }) : tr("prefs.because_read")
      };
    }
    return { show, score: listenScore + readScore + pop, affinity: listenScore + readScore, reason };
  });

  const remaining = [...scored];
  const chosen = [];
  const authCounts = new Map();
  while (remaining.length > 0 && chosen.length < limit) {
    const wantExplore = exploreEvery > 0 && (chosen.length + 1) % exploreEvery === 0;
    let pickIdx = 0;
    if (wantExplore) {
      const exIdx = remaining.findIndex((x) => x.affinity < 1.5);
      if (exIdx >= 0) {
        const picked = remaining.splice(exIdx, 1)[0];
        chosen.push({ ...picked, reason: { type: "explore", label: tr("prefs.explore_pick") } });
        continue;
      }
    }
    let bestEff = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const ak = normText(item.show?.author || item.show?.title);
      const eff = item.score - (authCounts.get(ak) || 0) * 5;
      if (eff > bestEff) { bestEff = eff; pickIdx = i; }
    }
    const picked = remaining.splice(pickIdx, 1)[0];
    const ak = normText(picked.show?.author || picked.show?.title);
    if (ak) authCounts.set(ak, (authCounts.get(ak) || 0) + 1);
    chosen.push(picked);
  }
  return chosen;
}

/* ============================================================================
 * Integration layer bound to the live SAAD Store (on-device only)
 * ========================================================================== */

let storeRef = null;
let isKidsRef = () => false;

function currentProfileId() {
  return storeRef?.activeProfileId || "main";
}

function isFlagOn() {
  return isFeatureEnabled("FEATURE_OPTIONAL_PREFS");
}

function getLikedQuoteIds() {
  try {
    const raw = globalThis.localStorage?.getItem("saad_quotes_liked_v1");
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function isEnabledForActiveProfile() {
  const kids = Boolean(isKidsRef());
  if (kids || !isFlagOn()) return false;
  return loadPrefsState(currentProfileId()).enabled !== false;
}

export function setEnabledForActiveProfile(enabled) {
  const pid = currentProfileId();
  const state = loadPrefsState(pid);
  state.enabled = Boolean(enabled);
  savePrefsState(pid, state);
  AppEventBus.emit("prefs:algo-changed", { profileId: pid, enabled: state.enabled });
  try { globalThis.window?.dispatchEvent?.(new CustomEvent("saad:prefs-changed", { detail: { profileId: pid, enabled: state.enabled } })); } catch (_) {}
  return state;
}

export function resetForActiveProfile() {
  const pid = currentProfileId();
  const prev = loadPrefsState(pid);
  const next = {
    enabled: prev.enabled,
    resetAtMs: Date.now(),
    excluded: {
      favorites: Array.isArray(storeRef?.favorites) ? storeRef.favorites.map(String) : [],
      readLater: Array.isArray(storeRef?.readLater) ? storeRef.readLater.map(String) : [],
      followedAuthors: Array.isArray(storeRef?.followedAuthors) ? storeRef.followedAuthors.map(String) : [],
      podcastSubscriptions: Array.isArray(storeRef?.podcastSubscriptions)
        ? storeRef.podcastSubscriptions.map((s) => String(s?.id || s))
        : []
    }
  };
  savePrefsState(pid, next);
  try {
    globalThis.localStorage?.removeItem("saad_quotes_liked_v1");
    globalThis.localStorage?.removeItem("saad_quotes_seen_v1");
  } catch (_) {}
  AppEventBus.emit("prefs:algo-changed", { profileId: pid, reset: true, enabled: next.enabled });
  try { globalThis.window?.dispatchEvent?.(new CustomEvent("saad:prefs-changed", { detail: { profileId: pid, reset: true } })); } catch (_) {}
  return next;
}

export function getActiveTasteProfile(booksOverride = null) {
  const pid = currentProfileId();
  const local = loadPrefsState(pid);
  return buildTasteProfile({
    books: booksOverride || storeRef?.books || [],
    favorites: storeRef?.favorites || [],
    readLater: storeRef?.readLater || [],
    followedAuthors: storeRef?.followedAuthors || [],
    authors: storeRef?.authors || [],
    readingProgress: storeRef?.readingProgress || {},
    podcastProgress: storeRef?.podcastProgress || {},
    podcastSubscriptions: storeRef?.podcastSubscriptions || [],
    likedQuoteIds: getLikedQuoteIds(),
    recentSearches: storeRef?.recentSearches || [],
    resetAtMs: local.resetAtMs,
    excluded: local.excluded,
    isKids: Boolean(isKidsRef()),
    userEnabled: local.enabled,
    flagEnabled: isFlagOn()
  });
}

export function renderSettingsCardHtml() {
  const kids = Boolean(isKidsRef());
  const flagOn = isFlagOn();
  const state = loadPrefsState(currentProfileId());
  const active = isPersonalizationActive({ flagEnabled: flagOn, userEnabled: state.enabled, isKids: kids });
  if (!flagOn) return "";
  return `
    <section class="glass-card" id="saad-prefs-algo-settings" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
      <div class="section-head" style="margin-bottom:0;">
        <div class="section-title-group">
          <i data-lucide="sparkles" class="section-title-icon"></i>
          <h2 class="section-title">${tr("prefs.section")}</h2>
        </div>
        <span class="stat-pill ${active ? "" : "neutral"}" id="prefs-algo-status">
          ${active ? tr("prefs.status_on") : tr("prefs.status_off")}
        </span>
      </div>
      ${
        kids
          ? `<p style="font-size:0.84rem;color:var(--text-secondary);margin:0;">${tr("prefs.kids_note")}</p>`
          : `
        <div class="reader-control-row" style="background:var(--bg-paper);">
          <div>
            <div class="reader-control-label">${tr("prefs.toggle_label")}</div>
            <small style="font-size:0.76rem;color:var(--text-muted);">${tr("prefs.section_sub")}</small>
          </div>
          <button type="button" class="saad-switch ${state.enabled ? "on" : ""}" id="sw-prefs-algo"
            role="switch" aria-checked="${state.enabled ? "true" : "false"}"
            aria-label="${tr("prefs.toggle_label")}"></button>
        </div>
        <p style="font-size:0.78rem;color:var(--text-muted);margin:0;line-height:1.55;">${tr("prefs.privacy_note")}</p>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <small style="font-size:0.75rem;color:var(--text-muted);flex:1;min-width:160px;">${tr("prefs.reset_hint")}</small>
          <button type="button" class="btn btn-soft btn-sm" id="btn-prefs-reset" style="min-height:44px;">
            <i data-lucide="rotate-ccw"></i>
            <span>${tr("prefs.reset_btn")}</span>
          </button>
        </div>
      `
      }
    </section>
  `;
}

let lastMountContainer = null;
let lastMountCtx = null;

export function mountSettingsCard(container, ctx) {
  const slot = container?.querySelector("#set-prefs-slot");
  if (!slot) return;
  lastMountContainer = container;
  lastMountCtx = ctx;
  const rerender = () => {
    slot.innerHTML = renderSettingsCardHtml();
    ctx?.refreshIcons?.(slot);
    slot.querySelector("#sw-prefs-algo")?.addEventListener("click", () => {
      const next = !loadPrefsState(currentProfileId()).enabled;
      setEnabledForActiveProfile(next);
      ctx?.showToast?.(tr(next ? "prefs.enabled_toast" : "prefs.disabled_toast"), "success", 2200);
      rerender();
    });
    slot.querySelector("#btn-prefs-reset")?.addEventListener("click", () => {
      resetForActiveProfile();
      ctx?.showToast?.(tr("prefs.reset_done"), "success", 2400);
      rerender();
    });
  };
  rerender();
}

export const PreferencesEngine = {
  init(store, isKidsFn) {
    storeRef = store || storeRef;
    if (typeof isKidsFn === "function") isKidsRef = isKidsFn;
    if (typeof window !== "undefined") {
      window.SaadPrefsEngine = {
        isActive: () => isEnabledForActiveProfile(),
        getTasteProfile: () => getActiveTasteProfile(),
        rankQuotes: (quotes, opts) => rankQuotesWithDiversity(quotes, getActiveTasteProfile(), opts),
        reset: () => resetForActiveProfile(),
        setEnabled: (on) => setEnabledForActiveProfile(on),
        tr
      };
    }
    AppEventBus.on(APP_EVENTS.LOCALE_CHANGED, () => {
      if (lastMountContainer?.isConnected && lastMountContainer.querySelector("#set-prefs-slot")) {
        mountSettingsCard(lastMountContainer, lastMountCtx);
      }
    });
  },
  tr,
  normText,
  recencyDecay,
  isPersonalizationActive,
  loadPrefsState,
  savePrefsState,
  buildTasteProfile,
  scoreBook,
  rankBooksWithDiversity,
  rankQuotesWithDiversity,
  rankPodcastShows,
  isEnabledForActiveProfile,
  setEnabledForActiveProfile,
  resetForActiveProfile,
  getActiveTasteProfile,
  renderSettingsCardHtml,
  mountSettingsCard
};
