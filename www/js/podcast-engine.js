/* ============================================================================
 * منصة «ص» — محرك عالم البودكاست العربي والعالمي المتطور v2.0
 * التحميل المجزّأ التكيّفي القابل للاستئناف («الطبلية والكراتين») + كاش دائم (Cache-First)
 * شريط «أكمل الاستماع» + صندوق «جديد اشتراكاتك» والإشعارات + «وقت مشوارك»
 * بحث وفرز وتخطي المقدمة لكل برنامج + تفاعل حيّ لحظي لجميع الأزرار
 * ========================================================================== */

import { BridgeClient } from "./firebase-config.js";
import {
  Store,
  LocalVault,
  formatBytes,
  normalizeArabic,
  getMaxOfflineEpisodesAllowed,
  togglePodcastSubscription,
  savePodcastQueue,
  updatePreferences,
  getRecentPodcastHistory,
  removePodcastProgressEntry,
  getPodcastShowSettings,
  savePodcastShowSettings,
  markPodcastSeen,
  markAllPodcastsSeen,
  setPodcastInbox
} from "./core-sync.js";
import { haptic, ShareBridge, NotificationsBridge, isNativeApp } from "./native-bridge.js";
import { saadShareUrl } from "./deep-link-url.js";
import { openCastPicker, revealCastButton } from "./modules/auto-cast.js";
import { PreferencesEngine } from "./modules/preferences-engine.js";
import { distributionLinks } from "./modules/podcast-distribution.js";
import {
  showAnchorText,
  episodeAnchorText,
  renderCategoryRecsHtml,
  bindCategoryRecs
} from "./modules/category-recommendations.js";
import { parseOpmlXml, generateOpmlXml, planOpmlImport, isSafeFeedUrl } from "./modules/opml-manager.js";
import { searchGlobalViaBridge, trendingViaBridge } from "./modules/global-podcasts.js";
import { rankSearchItems } from "./search-engine.js";
import {
  PodcastPlayer,
  SPEED_OPTIONS,
  formatAudioTime,
  buildBridgeAudioUrl,
  renderWaveBarsHtml
} from "./podcast-player.js";

const BRIDGE_ORIGIN = String(
  BridgeClient?.baseUrl || "https://api.safaqatkitabiya.com"
).replace(/\/+$/, "");

const PODCAST_CATEGORIES = [
  { id: "featured", label: "رائج عربي", icon: "flame", term: "بودكاست", country: "SA" },
  { id: "literature", label: "أدب وكتب", icon: "book-open", term: "كتب وروايات وأدب", country: "SA" },
  { id: "audiobooks", label: "كتب صوتية", icon: "headphones", term: "كتاب صوتي", country: "SA" },
  { id: "history", label: "تاريخ وقصص", icon: "scroll-text", term: "تاريخ وقصص بودكاست", country: "SA" },
  { id: "culture", label: "ثقافة وحوار", icon: "message-square", term: "ثقافة وحوار عربي", country: "SA" },
  { id: "tech", label: "تقنية وأعمال", icon: "cpu", term: "تقنية وريادة أعمال", country: "SA" },
  { id: "self", label: "تطوير الذات", icon: "sparkles", term: "تطوير الذات وعلم النفس", country: "SA" },
  { id: "global", label: "عالمي", icon: "globe", term: "storytelling books culture", country: "US" }
];

/* ============================================================================
 * 1. الحالة والذاكرة المؤقتة السريعة
 * ========================================================================== */

const podState = {
  activeTab: "explore", // explore | inbox | subs | queue | offline
  activeCat: "featured",
  searchQuery: "",
  searchResults: [],
  searching: false,
  durationFilter: "all", // all | short | medium | long
  showSearchQuery: "",
  showSortOrder: "newest", // newest | oldest
  showHideCompleted: false,
  inboxRefreshing: false,
  lastInboxCheckMs: 0
};

const categoryCache = new Map(); // catId -> PodcastShow[]
const showCache = new Map(); // podcastId -> PodcastShow
const feedCache = new Map(); // feedUrl -> { show, episodes, fetchedAt }
const episodeCache = new Map(); // episodeId -> Episode

// حالة التحميل المجزّأ الحيّة («الطبلية والكراتين»)
const activeDownloadControllers = new Map(); // episodeId -> { paused, cancelled, abortControllers: Set, speedBps, pct, completedChunks, totalChunks, downloadedBytes, totalBytes }
const downloadErrors = new Map(); // episodeId -> errorMessage
const interruptedDownloads = new Map(); // episodeId -> { episode, ctx } انقطع نتّها في هذه الجلسة
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    for (const [epId, pending] of [...interruptedDownloads]) {
      interruptedDownloads.delete(epId);
      if (!activeDownloadControllers.has(epId)) {
        pending.ctx?.showToast("عاد الاتصال — جاري استكمال تنزيل الحلقة من حيث توقف.", "default", 2600);
        startOrResumeChunkedDownload(pending.episode, pending.ctx);
      }
    }
  });
}
const downloadUiListeners = new Set();

function notifyDownloadUi() {
  for (const fn of downloadUiListeners) {
    try {
      fn();
    } catch (_) {}
  }
}

// تحديث تقدّم التنزيل في مكانه فقط (نسبة/حلقة/نص حالة) دون إعادة رسم
// الصفحة كاملة؛ إعادة الرسم مع كل جزء كانت تُومض الصفحة وتعيد تحميل الصور.
// يعيد false عند انتقال حالة (بدء/انتهاء/إيقاف) فيلزم رسم واحد فقط.
function syncDownloadUiInPlace(container) {
  if (!container?.isConnected) return false;
  let needsRepaint = false;
  container.querySelectorAll("[data-ep-dl]").forEach((btn) => {
    const task = activeDownloadControllers.get(btn.getAttribute("data-ep-dl"));
    const pctEl = btn.querySelector(".dl-ring-pct");
    if (task && pctEl && btn.classList.contains("is-downloading")) {
      pctEl.textContent = `${task.pct}%`;
      const fill = btn.querySelector(".dl-ring-fill");
      if (fill) {
        const circ = 2 * Math.PI * 17;
        fill.setAttribute("stroke-dashoffset", (circ * (1 - task.pct / 100)).toFixed(1));
      }
    } else if (task || btn.classList.contains("is-downloading")) {
      needsRepaint = true;
    }
  });
  const offlineBtn = container.querySelector("#btn-ep-offline-main[data-ep-id]");
  if (offlineBtn) {
    const hasTask = activeDownloadControllers.has(offlineBtn.getAttribute("data-ep-id"));
    const hasLiveUi = Boolean(container.querySelector("[data-dl-fill],[data-dl-label]"));
    if (hasTask !== hasLiveUi) needsRepaint = true;
  }
  container.querySelectorAll("[data-dl-fill]").forEach((fill) => {
    const task = activeDownloadControllers.get(fill.getAttribute("data-dl-fill"));
    if (task) fill.style.width = `${task.pct}%`;
    else needsRepaint = true;
  });
  container.querySelectorAll("[data-dl-label]").forEach((el) => {
    const task = activeDownloadControllers.get(el.getAttribute("data-dl-label"));
    if (task) el.textContent = `جاري التنزيل ${task.pct}% (إيقاف مؤقت)`;
    else needsRepaint = true;
  });
  container.querySelectorAll("[data-dl-size]").forEach((el) => {
    const task = activeDownloadControllers.get(el.getAttribute("data-dl-size"));
    if (task) {
      el.textContent = task.totalBytes > 0
        ? `الحجم: ${formatBytes(task.downloadedBytes)} من ${formatBytes(task.totalBytes)}`
        : "";
    } else needsRepaint = true;
  });
  const statusEl = container.querySelector("[data-dl-status-text]");
  if (statusEl) {
    const task = activeDownloadControllers.get(statusEl.getAttribute("data-dl-status-text"));
    if (task) {
      statusEl.textContent = `جاري التنزيل: ${task.pct}% (${task.completedChunks}/${task.totalChunks || "?"} جزء)`;
    } else {
      needsRepaint = true;
    }
  }
  return !needsRepaint;
}

/* ============================================================================
 * 2. أدوات المعالجة (معرّفات ثابتة، تحليل المدة، تنظيف النصوص، الفصول الزمنية)
 * ========================================================================== */

function stableHashId(prefix, rawStr) {
  let hash = 2166136261;
  const s = String(rawStr || "");
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`;
}

function stripHtmlTags(raw) {
  if (!raw) return "";
  try {
    const doc = new DOMParser().parseFromString(String(raw), "text/html");
    return (doc.body?.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
  } catch (_) {
    return String(raw).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }
}

function parseItunesDuration(raw) {
  if (!raw) return 0;
  const str = String(raw).trim();
  if (/^\d+$/.test(str)) return Number(str);
  const parts = str.split(":").map((n) => parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function formatDurationHuman(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s <= 0) return "";
  const mins = Math.round(s / 60);
  if (mins < 1) return "أقل من دقيقة";
  if (mins < 60) return `${mins} د`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} س ${rem} د` : `${hrs} ساعة`;
}

function formatEpisodeDate(rawDate) {
  const ms = typeof rawDate === "number" ? rawDate : Date.parse(rawDate || "");
  if (!Number.isFinite(ms) || ms <= 0) return "";
  try {
    return new Intl.DateTimeFormat((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG"), { day: "numeric", month: "short", year: "numeric" }).format(new Date(ms));
  } catch (_) {
    return "";
  }
}

export function extractSmartTimestamps(rawText) {
  const text = stripHtmlTags(rawText);
  if (!text) return [];

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found = [];
  const seenSec = new Set();
  const timePattern = /[\(\[\s]?(\d{1,2}:\d{2}(?::\d{2})?)[\)\]\s]?/;

  for (const line of lines) {
    const match = timePattern.exec(line);
    if (!match) continue;

    const stampStr = match[1];
    const seconds = parseItunesDuration(stampStr);
    if (!Number.isFinite(seconds) || seenSec.has(seconds)) continue;

    let label = line
      .replace(match[0], " ")
      .replace(/^[\s\-–—:|•·]+|[\s\-–—:|•·]+$/g, "")
      .trim();

    if (!label) label = `الانتقال إلى ${stampStr}`;
    seenSec.add(seconds);
    found.push({
      seconds,
      timeLabel: stampStr,
      title: label.slice(0, 110)
    });
  }

  return found.sort((a, b) => a.seconds - b.seconds).slice(0, 35);
}

/* ============================================================================
 * 3. جلب البرامج من Apple Podcasts API وخلاصات RSS بكاش دائم (Cache-First)
 * ========================================================================== */

function normalizeItunesShow(item) {
  if (!item) return null;
  const id = String(item.collectionId || item.trackId || stableHashId("pod", item.feedUrl || item.collectionName));
  const show = {
    id,
    title: String(item.collectionName || item.trackName || "بودكاست").trim(),
    author: String(item.artistName || "").trim(),
    artwork: String(item.artworkUrl600 || item.artworkUrl100 || "").trim(),
    feedUrl: String(item.feedUrl || "").trim(),
    genre: String(item.primaryGenreName || (Array.isArray(item.genres) ? (item.genres[0]?.name || item.genres[0]) : "") || "بودكاست").trim(),
    trackCount: Number(item.trackCount || 0),
    releaseDateMs: Date.parse(item.releaseDate || "") || 0,
    country: String(item.country || "").trim()
  };
  showCache.set(show.id, show);
  return show;
}

async function fetchItunesEndpoint(endpoint, paramsObj) {
  const qs = new URLSearchParams(paramsObj);

  try {
    const bridgeUrl = `${BRIDGE_ORIGIN}/podcast/itunes?endpoint=${encodeURIComponent(endpoint)}&${qs.toString()}`;
    const res = await fetch(bridgeUrl);
    if (res.ok) return await res.json();
  } catch (_) {}

  const directRes = await fetch(`https://itunes.apple.com/${endpoint}?${qs.toString()}`);
  if (!directRes.ok) throw new Error("تعذر الاتصال بدليل البودكاست حالياً.");
  return await directRes.json();
}

async function searchPodcastsLive(term, { country = "SA", limit = 20 } = {}) {
  const clean = String(term || "").trim();
  if (!clean) return [];
  // Ext-02: Podcast Index via bridge first; 503/not-configured -> iTunes below.
  try {
    const lang = /[\u0600-\u06FF]/.test(clean) ? "ar" : "all";
    const global = await searchGlobalViaBridge(BRIDGE_ORIGIN, clean, { lang, max: limit });
    if (global.length) { global.forEach((g) => showCache.set(g.id, g)); return global; }
  } catch (_) {}
  const data = await fetchItunesEndpoint("search", {
    media: "podcast",
    entity: "podcast",
    country,
    limit: String(limit),
    term: clean
  });
  const shows = (Array.isArray(data?.results) ? data.results : [])
    .map(normalizeItunesShow)
    .filter((s) => s && s.feedUrl);
  const byFeed = new Map();
  for (const show of shows) {
    const key = show.feedUrl.replace(/\/+$/, "").toLowerCase();
    if (!byFeed.has(key)) byFeed.set(key, show);
  }
  return rankSearchItems(
    [...byFeed.values()].map((show) => ({
      ...show,
      subtitle: show.author,
      keywords: show.genre,
      popularity: Number(show.trackCount || 0)
    })),
    clean,
    { limit }
  ).map(({ item }) => item);
}


/* كتب صوتية كبودكاست (أحمد 2026-12-22): أبرز من ينشرون كتباً صوتية
   وروايات مسموعة كبودكاست، تُقترح بكثرة في اكتشف وتبويب البودكاست.
   بحث عالمي موجود أصلاً بمصطلحات الكتب الصوتية، ترتيب بالأبرز/الأشهر
   وملاءمة كلمات الكتاب الصوتي، وتُشغَّل كأي بودكاست. */
const AUDIOBOOK_TERMS = ["كتاب صوتي", "رواية صوتية", "كتب مسموعة", "audiobook"];
let audiobookShowsPromise = null;
async function fetchAudiobookShows() {
  if (!audiobookShowsPromise) {
    audiobookShowsPromise = (async () => {
      const lists = await Promise.all(AUDIOBOOK_TERMS.map((t) =>
        searchPodcastsLive(t, { country: /[\u0600-\u06FF]/.test(t) ? "SA" : "US", limit: 15 }).catch(() => [])));
      const byFeed = new Map();
      for (const show of lists.flat()) {
        const key = String(show.feedUrl || show.id).replace(/\/+$/, "").toLowerCase();
        if (!byFeed.has(key)) byFeed.set(key, show);
      }
      const kw = /كتاب صوتي|رواية صوتية|كتب مسموعة|مسموع|audiobook|audio book/i;
      return [...byFeed.values()]
        .map((show) => ({ show, score: (kw.test(`${show.title} ${show.genre} ${show.author}`) ? 50 : 0) + Math.min(40, Number(show.trackCount || 0) / 10) }))
        .sort((a, b) => b.score - a.score).map(({ show }) => show);
    })().catch(() => { audiobookShowsPromise = null; return []; });
  }
  return audiobookShowsPromise;
}

/* بحث عالمي عميق لصفحة بحث SAAD: برامج وحلقات من دليل Apple Podcasts كاملاً،
   لا اشتراكات المستخدم فقط. الحلقة تُخزّن في الكاش فيفتحها المشغّل مباشرة. */
function normalizeItunesEpisode(item) {
  if (!item?.trackId) return null;
  const ep = {
    id: `itunes-ep-${item.trackId}`,
    podcastId: String(item.collectionId || ""),
    podcastTitle: String(item.collectionName || "").trim(),
    title: String(item.trackName || "حلقة").trim(),
    author: String(item.artistName || "").trim(),
    description: String(item.description || item.shortDescription || "").trim(),
    artwork: String(item.artworkUrl600 || item.artworkUrl160 || item.artworkUrl100 || "").trim(),
    audioUrl: String(item.episodeUrl || item.previewUrl || "").trim(),
    feedUrl: String(item.feedUrl || "").trim(),
    genre: String(item.genres?.[0]?.name || item.primaryGenreName || "").trim(),
    durationSec: Math.round(Number(item.trackTimeMillis || 0) / 1000),
    pubDateMs: Date.parse(item.releaseDate || "") || 0
  };
  if (!ep.audioUrl) return null;
  episodeCache.set(ep.id, ep);
  if (ep.podcastId && ep.feedUrl && !showCache.has(ep.podcastId)) {
    showCache.set(ep.podcastId, { id: ep.podcastId, title: ep.podcastTitle, author: ep.author, artwork: ep.artwork, feedUrl: ep.feedUrl, genre: ep.genre || "بودكاست", trackCount: 0 });
  }
  return ep;
}

async function searchGlobalPodcasts(term, { limit = 18 } = {}) {
  const clean = String(term || "").trim();
  if (clean.length < 2) return { shows: [], episodes: [] };
  const arabic = /[\u0600-\u06FF]/.test(clean);
  const countries = arabic ? ["SA"] : ["US", "SA"];
  const [showLists, epLists] = await Promise.all([
    Promise.all(countries.map((country) => searchPodcastsLive(clean, { country, limit }).catch(() => []))),
    Promise.all(countries.map(async (country) => {
      const data = await fetchItunesEndpoint("search", { media: "podcast", entity: "podcastEpisode", country, limit: String(limit), term: clean }).catch(() => null);
      return (Array.isArray(data?.results) ? data.results : []).map(normalizeItunesEpisode).filter(Boolean);
    }))
  ]);
  const dedupe = (lists, key) => [...new Map(lists.flat().map((x) => [key(x), x])).values()];
  return {
    shows: dedupe(showLists, (x) => (x.feedUrl || x.id).toLowerCase()).slice(0, limit),
    episodes: dedupe(epLists, (x) => x.id).slice(0, limit)
  };
}

async function lookupPodcastById(podcastId) {
  if (showCache.has(podcastId)) return showCache.get(podcastId);

  const fromSub = Store.podcastSubscriptions.find((p) => String(p.id) === String(podcastId));
  if (fromSub) {
    const normalized = {
      id: String(fromSub.id),
      title: fromSub.title || "بودكاست",
      author: fromSub.author || "",
      artwork: fromSub.artwork || "",
      feedUrl: fromSub.feedUrl || "",
      genre: fromSub.genre || "بودكاست"
    };
    showCache.set(normalized.id, normalized);
    return normalized;
  }

  if (/^\d+$/.test(String(podcastId))) {
    const data = await fetchItunesEndpoint("lookup", { id: String(podcastId), entity: "podcast" }).catch(() => null);
    const first = Array.isArray(data?.results) ? data.results[0] : null;
    if (first) return normalizeItunesShow(first);
  }
  return null;
}

function getTagText(parent, selectors) {
  for (const sel of selectors) {
    const el = parent.querySelector(sel);
    if (el && el.textContent) return el.textContent.trim();
  }
  return "";
}

function getItunesImageHref(parent) {
  const all = parent.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    const tag = (all[i].tagName || "").toLowerCase();
    if (tag === "itunes:image" || tag.endsWith(":image")) {
      const href = all[i].getAttribute("href") || all[i].getAttribute("url");
      if (href) return href.trim();
    }
  }
  const stdImg = parent.querySelector("image > url");
  return stdImg?.textContent?.trim() || "";
}

function getEncodedContent(item) {
  const all = item.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    const tag = (all[i].tagName || "").toLowerCase();
    if (tag === "content:encoded" || tag === "itunes:summary") {
      if (all[i].textContent?.trim()) return all[i].textContent.trim();
    }
  }
  return getTagText(item, ["description", "summary"]);
}

function getItunesDurationRaw(item) {
  const all = item.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    const tag = (all[i].tagName || "").toLowerCase();
    if (tag === "itunes:duration" || tag === "duration") {
      if (all[i].textContent?.trim()) return all[i].textContent.trim();
    }
  }
  return "";
}

function parseRssFeedXml(xmlText, baseShow = {}) {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, "application/xml");
  if (xml.querySelector("parsererror")) {
    throw new Error("تعذر تحليل خلاصة RSS لهذا البودكاست.");
  }

  const channel = xml.querySelector("channel") || xml.documentElement;
  const showTitle = baseShow.title || getTagText(channel, ["title"]) || "بودكاست";
  const showAuthor = baseShow.author || getTagText(channel, ["author", "managingEditor"]) || "";
  const showDesc = stripHtmlTags(getTagText(channel, ["description", "subtitle"]));
  const showArt = baseShow.artwork || getItunesImageHref(channel) || "";
  const showId = String(baseShow.id || stableHashId("rss", baseShow.feedUrl || showTitle));

  const show = {
    ...baseShow,
    id: showId,
    title: showTitle,
    author: showAuthor,
    description: showDesc,
    artwork: showArt,
    feedUrl: baseShow.feedUrl || ""
  };
  showCache.set(show.id, show);

  const items = Array.from(xml.querySelectorAll("item"));
  const episodes = [];

  for (const item of items.slice(0, 140)) {
    const enc = item.querySelector("enclosure");
    const audioUrl = enc?.getAttribute("url")?.trim() || "";
    if (!audioUrl) continue;

    const guid = getTagText(item, ["guid", "link"]) || audioUrl;
    const epId = stableHashId("ep", `${show.id}::${guid}`);
    const title = getTagText(item, ["title"]) || "حلقة بدون عنوان";
    const rawDesc = getEncodedContent(item) || getTagText(item, ["description"]);
    const cleanDesc = stripHtmlTags(rawDesc);
    const pubDateStr = getTagText(item, ["pubDate", "published", "updated"]);
    const pubDateMs = Date.parse(pubDateStr || "") || 0;
    const durationSec = parseItunesDuration(getItunesDurationRaw(item));
    const sizeBytes = Number(enc?.getAttribute("length") || 0);
    const epArtwork = getItunesImageHref(item) || show.artwork;

    const ep = {
      id: epId,
      podcastId: show.id,
      podcastTitle: show.title,
      author: show.author,
      feedUrl: show.feedUrl,
      title,
      description: cleanDesc,
      audioUrl,
      artwork: epArtwork,
      pubDateMs,
      durationSec,
      sizeBytes,
      timestamps: extractSmartTimestamps(cleanDesc)
    };

    episodeCache.set(ep.id, ep);
    episodes.push(ep);
  }

  return { show, episodes };
}

async function fetchShowFeed(show, { forceRefresh = false } = {}) {
  const feedUrl = String(show?.feedUrl || "").trim();
  if (!feedUrl) throw new Error("لا يتوفر رابط RSS لهذا البرنامج.");

  const memCached = feedCache.get(feedUrl);
  if (!forceRefresh && memCached && Date.now() - memCached.fetchedAt < 10 * 60 * 1000) {
    return memCached;
  }

  if (!forceRefresh) {
    const idbCached = await LocalVault.getFeedCache(feedUrl).catch(() => null);
    if (idbCached && Array.isArray(idbCached.episodes) && idbCached.episodes.length > 0) {
      idbCached.episodes.forEach((ep) => episodeCache.set(ep.id, ep));
      if (idbCached.show) showCache.set(idbCached.show.id, idbCached.show);
      const record = {
        show: idbCached.show || show,
        episodes: idbCached.episodes,
        fetchedAt: idbCached.fetchedAtMs || Date.now(),
        fromPersistentCache: true
      };
      feedCache.set(feedUrl, record);

      // إذا كان الكاش أقدم من 15 دقيقة، نحدّثه بهدوء في الخلفية
      if (navigator.onLine && Date.now() - record.fetchedAt > 15 * 60 * 1000) {
        fetchShowFeed(show, { forceRefresh: true }).catch(() => {});
      }
      return record;
    }
  }

  let xmlText = "";
  try {
    const proxyUrl = `${BRIDGE_ORIGIN}/podcast/rss?url=${encodeURIComponent(feedUrl)}`;
    const res = await fetch(proxyUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    xmlText = await res.text();
  } catch (_) {
    const directRes = await fetch(feedUrl);
    if (!directRes.ok) throw new Error("تعذر جلب حلقات هذا البودكاست حالياً.");
    xmlText = await directRes.text();
  }

  const parsed = parseRssFeedXml(xmlText, show);
  const record = { ...parsed, fetchedAt: Date.now() };
  feedCache.set(feedUrl, record);
  LocalVault.saveFeedCache(feedUrl, {
    show: parsed.show,
    episodes: parsed.episodes,
    fetchedAtMs: record.fetchedAt
  }).catch(() => {});

  return record;
}

/* ============================================================================
 * 4. محرك التحميل المجزّأ التكيّفي القابل للاستئناف («الطبلية والكراتين»)
 *    يحفظ كل كرتون فوراً في IndexedDB، يتكيّف مع سرعة الإنترنت (1–3 مسارات متوازية)،
 *    ويدعم الإيقاف المؤقت والاستئناف حتى بعد إغلاق التطبيق أو انقطاع الشبكة
 * ========================================================================== */

function formatSpeedHuman(bps) {
  const v = Number(bps || 0);
  if (v <= 0) return "";
  if (v < 1024 * 1024) return `${Math.round(v / 1024)} ك.ب/ث`;
  return `${(v / (1024 * 1024)).toFixed(1)} م.ب/ث`;
}

async function probeAudioForChunkedDownload(bridgeUrl, fallbackSize = 0) {
  try {
    const res = await fetch(bridgeUrl, { method: "HEAD", mode: "cors" });
    if (res.ok) {
      const len = Number(res.headers.get("Content-Length") || fallbackSize || 0);
      const acceptRanges = String(res.headers.get("Accept-Ranges") || "").toLowerCase();
      const contentType = res.headers.get("Content-Type") || "audio/mpeg";
      if (len > 0 && acceptRanges === "bytes") {
        return { totalBytes: len, supportsRange: true, contentType };
      }
      if (len > 0 && acceptRanges === "none") {
        return { totalBytes: len, supportsRange: false, contentType };
      }
      // غياب Accept-Ranges لا يعني الدعم: نتحقق بطلب بايت فعلي أدناه
    }
  } catch (_) {}

  // محاولة فحص بايت واحد للتأكد من دعم Range والحجم الحقيقي
  try {
    const r = await fetch(bridgeUrl, {
      method: "GET",
      headers: { Range: "bytes=0-1" },
      mode: "cors"
    });
    if (r.status === 206) {
      const cr = r.headers.get("Content-Range") || "";
      const match = /\/(\d+)$/.exec(cr);
      const totalBytes = match ? Number(match[1]) : Number(fallbackSize || 0);
      const contentType = r.headers.get("Content-Type") || "audio/mpeg";
      return { totalBytes, supportsRange: totalBytes > 0, contentType };
    }
  } catch (_) {}

  return { totalBytes: Number(fallbackSize || 0), supportsRange: false, contentType: "audio/mpeg" };
}

function chooseAdaptiveChunkSize(totalBytes) {
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const eff = String(conn?.effectiveType || "").toLowerCase();
  if (eff === "slow-2g" || eff === "2g") return 256 * 1024;
  if (eff === "3g") return 384 * 1024;
  if (totalBytes > 40 * 1024 * 1024) return 768 * 1024;
  return 512 * 1024;
}

export function pauseEpisodeDownload(episodeId) {
  const task = activeDownloadControllers.get(episodeId);
  if (!task) return;
  task.paused = true;
  for (const ctrl of task.abortControllers) {
    try {
      ctrl.abort();
    } catch (_) {}
  }
  task.abortControllers.clear();
  LocalVault.getDownloadMeta(episodeId)
    .then((meta) => {
      if (meta) {
        LocalVault.saveDownloadMeta({ ...meta, status: "paused" }).catch(() => {});
      }
    })
    .catch(() => {});
  notifyDownloadUi();
}

export async function cancelEpisodeDownload(episodeId, ctx) {
  const task = activeDownloadControllers.get(episodeId);
  if (task) {
    task.cancelled = true;
    task.paused = true;
    for (const ctrl of task.abortControllers) {
      try {
        ctrl.abort();
      } catch (_) {}
    }
    task.abortControllers.clear();
    activeDownloadControllers.delete(episodeId);
  }
  await LocalVault.deleteDownloadTask(episodeId).catch(() => {});
  ctx?.showToast("تم إلغاء التحميل وحذف الأجزاء المؤقتة.", "default", 2200);
  notifyDownloadUi();
}

export async function startOrResumeChunkedDownload(episode, ctx) {
  if (!episode?.id) return;
  const epId = episode.id;

  if (activeDownloadControllers.has(epId)) {
    const existingTask = activeDownloadControllers.get(epId);
    if (!existingTask.paused) {
      pauseEpisodeDownload(epId);
      ctx?.showToast("تم إيقاف التحميل مؤقتاً — أجزاء الحلقة محفوظة في جهازك للاستكمال بأي وقت.", "default", 2800);
      return;
    }
  }

  const bridgeUrl = buildBridgeAudioUrl(episode.audioUrl);
  let meta = await LocalVault.getDownloadMeta(epId).catch(() => null);
  // مهمة قديمة لرابط مختلف أو بأحجام غير منطقية لا تُستأنف على ملف جديد
  if (meta && episode.audioUrl && meta.audioUrl && meta.audioUrl !== episode.audioUrl) {
    await LocalVault.deleteDownloadTask(epId).catch(() => {});
    meta = null;
  }
  let existingChunks = meta ? await LocalVault.listDownloadChunkMetas(epId).catch(() => []) : [];
  if (meta) {
    const validChunks = existingChunks.filter((c) => {
      const idx = Number(c.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= Number(meta.totalChunks || 0)) return false;
      const start = idx * Number(meta.chunkSize || 0);
      const expected = Math.min(Number(meta.chunkSize || 0), Number(meta.totalBytes || 0) - start);
      return expected > 0 && Number(c.sizeBytes || 0) === expected;
    });
    if (validChunks.length !== existingChunks.length) {
      // أجزاء تالفة/من ملف آخر: نبدأ المهمة نظيفة بدل تجميع ملف فاسد
      await LocalVault.deleteDownloadTask(epId).catch(() => {});
      meta = null;
      existingChunks = [];
    } else {
      existingChunks = validChunks;
    }
  }

  const taskState = {
    paused: false,
    cancelled: false,
    abortControllers: new Set(),
    speedBps: 0,
    pct: meta && meta.totalBytes > 0 ? Math.round((meta.downloadedBytes / meta.totalBytes) * 100) : 1,
    completedChunks: existingChunks.length,
    totalChunks: meta?.totalChunks || 0,
    downloadedBytes: existingChunks.reduce((s, c) => s + Number(c.sizeBytes || 0), 0),
    totalBytes: meta?.totalBytes || Number(episode.sizeBytes || 0),
    workersCount: 1
  };
  activeDownloadControllers.set(epId, taskState);
  notifyDownloadUi();

  try {
    if (!meta) {
      const probe = await probeAudioForChunkedDownload(bridgeUrl, episode.sizeBytes);
      if (taskState.paused || taskState.cancelled) {
        activeDownloadControllers.delete(epId);
        notifyDownloadUi();
        return;
      }

      if (!probe.supportsRange || probe.totalBytes <= 0) {
        // خادم نادر لا يدعم Range — تراجع سلس للتحميل المباشر عبر الجسر
        await runFallbackStreamingDownload(episode, bridgeUrl, probe.contentType, taskState, ctx);
        return;
      }

      const chunkSize = chooseAdaptiveChunkSize(probe.totalBytes);
      const totalChunks = Math.ceil(probe.totalBytes / chunkSize);
      meta = await LocalVault.saveDownloadMeta({
        episodeId: epId,
        podcastId: episode.podcastId || "",
        title: episode.title || "حلقة بودكاست",
        podcastTitle: episode.podcastTitle || "",
        artwork: episode.artwork || "",
        audioUrl: episode.audioUrl || "",
        durationSec: Number(episode.durationSec || 0),
        contentType: probe.contentType || "audio/mpeg",
        totalBytes: probe.totalBytes,
        chunkSize,
        totalChunks,
        downloadedBytes: 0,
        completedChunks: 0,
        status: "downloading"
      });
      taskState.totalBytes = meta.totalBytes;
      taskState.totalChunks = meta.totalChunks;
      notifyDownloadUi();
    } else {
      await LocalVault.saveDownloadMeta({ ...meta, status: "downloading" });
    }

    const doneIndices = new Set(existingChunks.map((c) => Number(c.index)));
    const pendingIndices = [];
    for (let i = 0; i < meta.totalChunks; i++) {
      if (!doneIndices.has(i)) pendingIndices.push(i);
    }

    let cursor = 0;
    let consecutiveFailures = 0;
    let measuredSpeedBps = 180000; // تقدير مبدئي محافظ
    let lastUiEmitMs = 0;

    const getAdaptiveConcurrency = () => {
      if (consecutiveFailures > 0) return 1;
      if (measuredSpeedBps >= 900 * 1024) return 3;
      if (measuredSpeedBps >= 320 * 1024) return 2;
      return 1;
    };

    const fetchSingleChunk = async (chunkIdx) => {
      const startByte = chunkIdx * meta.chunkSize;
      const endByte = Math.min(meta.totalBytes - 1, startByte + meta.chunkSize - 1);

      for (let attempt = 0; attempt < 3; attempt++) {
        if (taskState.paused || taskState.cancelled) return false;
        const ctrl = new AbortController();
        taskState.abortControllers.add(ctrl);
        const timer = setTimeout(() => ctrl.abort(), 22000);
        const t0 = performance.now();

        try {
          const res = await fetch(bridgeUrl, {
            method: "GET",
            headers: { Range: `bytes=${startByte}-${endByte}` },
            mode: "cors",
            signal: ctrl.signal
          });
          clearTimeout(timer);
          taskState.abortControllers.delete(ctrl);

          // رد 200 يعني أن الخادم تجاهل Range وأرسل الملف كاملاً؛
          // حفظه كجزء يفسد التجميع، فنرفضه ونعيد المحاولة/نفشل بأمان.
          if (res.status !== 206) {
            throw new Error(`HTTP ${res.status} (range ignored)`);
          }
          const contentRange = res.headers.get("Content-Range") || "";
          const crMatch = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(contentRange.trim());
          if (crMatch && (Number(crMatch[1]) !== startByte || Number(crMatch[3]) !== meta.totalBytes)) {
            throw new Error("Content-Range mismatch");
          }

          const blob = await res.blob();
          if (blob.size !== endByte - startByte + 1) {
            throw new Error(`Chunk size mismatch: ${blob.size}`);
          }
          if (taskState.cancelled) return false;

          const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
          const instantBps = blob.size / elapsedSec;
          measuredSpeedBps = measuredSpeedBps * 0.55 + instantBps * 0.45;
          consecutiveFailures = 0;

          // حفظ الكرتون فوراً في IndexedDB قبل الانتقال للتالي
          await LocalVault.saveDownloadChunk({
            episodeId: epId,
            index: chunkIdx,
            startByte,
            endByte,
            blob
          });

          doneIndices.add(chunkIdx);
          taskState.completedChunks = doneIndices.size;
          taskState.downloadedBytes += blob.size;
          taskState.speedBps = measuredSpeedBps;
          taskState.pct = Math.min(
            99,
            Math.max(1, Math.round((taskState.downloadedBytes / Math.max(1, meta.totalBytes)) * 100))
          );

          const now = Date.now();
          if (now - lastUiEmitMs >= 160 || doneIndices.size === meta.totalChunks) {
            lastUiEmitMs = now;
            await LocalVault.saveDownloadMeta({
              ...meta,
              downloadedBytes: taskState.downloadedBytes,
              completedChunks: taskState.completedChunks,
              status: "downloading"
            }).catch(() => {});
            notifyDownloadUi();
          }

          return true;
        } catch (_) {
          clearTimeout(timer);
          taskState.abortControllers.delete(ctrl);
          if (taskState.paused || taskState.cancelled) return false;
          consecutiveFailures += 1;
          await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        }
      }
      return false;
    };

    // جدولة ديناميكية تتكيف مع سرعة الإنترنت (1 إلى 3 مسارات متوازية)
    const activePromises = new Set();
    let failedAny = false;

    while ((cursor < pendingIndices.length || activePromises.size > 0) && !taskState.paused && !taskState.cancelled) {
      const targetWorkers = getAdaptiveConcurrency();
      taskState.workersCount = targetWorkers;

      while (cursor < pendingIndices.length && activePromises.size < targetWorkers && !taskState.paused && !taskState.cancelled) {
        const nextIdx = pendingIndices[cursor++];
        const p = fetchSingleChunk(nextIdx).then((ok) => {
          activePromises.delete(p);
          if (!ok && !taskState.paused && !taskState.cancelled) {
            failedAny = true;
          }
        });
        activePromises.add(p);
      }

      if (activePromises.size > 0) {
        await Promise.race(activePromises);
      }

      if (failedAny) break;
    }

    await Promise.allSettled(Array.from(activePromises));

    if (taskState.cancelled) {
      activeDownloadControllers.delete(epId);
      notifyDownloadUi();
      return;
    }

    if (taskState.paused || failedAny || doneIndices.size < meta.totalChunks) {
      await LocalVault.saveDownloadMeta({
        ...meta,
        downloadedBytes: taskState.downloadedBytes,
        completedChunks: doneIndices.size,
        status: "paused"
      }).catch(() => {});
      activeDownloadControllers.delete(epId);
      notifyDownloadUi();

      if (failedAny && !taskState.paused) {
        interruptedDownloads.set(epId, { episode, ctx });
        const msg = `توقف الاتصال عند ${taskState.pct}% — تم حفظ ${doneIndices.size} من ${meta.totalChunks} أجزاء ويمكنك الاستكمال لاحقاً.`;
        downloadErrors.set(epId, msg);
        ctx?.showToast(msg, "warning", 4200);
        notifyDownloadUi();
      }
      return;
    }

    // اكتملت جميع الكراتين — دمجها في ملف واحد وحفظها في المحفوظات أوفلاين
    interruptedDownloads.delete(epId);
    const saved = await LocalVault.assembleDownloadToOffline(epId);
    downloadErrors.delete(epId);
    activeDownloadControllers.delete(epId);
    haptic("success");
    ctx?.showToast(`اكتمل تحميل الحلقة أوفلاين (${formatBytes(saved.sizeBytes)}).`, "success");
    notifyDownloadUi();
  } catch (err) {
    activeDownloadControllers.delete(epId);
    const errMsg = err?.message || "تعذر إكمال التحميل حالياً.";
    downloadErrors.set(epId, errMsg);
    notifyDownloadUi();
    ctx?.showToast(errMsg, "danger");
  }
}

async function runFallbackStreamingDownload(episode, bridgeUrl, contentType, taskState, ctx) {
  const ctrl = new AbortController();
  taskState.abortControllers.add(ctrl);
  try {
    const res = await fetch(bridgeUrl, { mode: "cors", signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get("Content-Length") || episode.sizeBytes || 0);
    const reader = res.body?.getReader?.();
    let blob;

    if (reader) {
      const chunks = [];
      let loaded = 0;
      let lastEmit = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (taskState.paused || taskState.cancelled) {
          reader.cancel().catch(() => {});
          activeDownloadControllers.delete(episode.id);
          notifyDownloadUi();
          return;
        }
        chunks.push(value);
        loaded += value.byteLength;
        taskState.downloadedBytes = loaded;
        taskState.totalBytes = total;
        taskState.pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 50;
        if (Date.now() - lastEmit > 180) {
          lastEmit = Date.now();
          notifyDownloadUi();
        }
      }
      blob = new Blob(chunks, { type: contentType || "audio/mpeg" });
    } else {
      blob = await res.blob();
    }

    await LocalVault.saveOfflineEpisode({
      episodeId: episode.id,
      podcastId: episode.podcastId || "",
      title: episode.title,
      podcastTitle: episode.podcastTitle || "",
      artwork: episode.artwork || "",
      durationSec: episode.durationSec || 0,
      blob
    });
    activeDownloadControllers.delete(episode.id);
    downloadErrors.delete(episode.id);
    haptic("success");
    ctx?.showToast(`تم حفظ الحلقة أوفلاين (${formatBytes(blob.size)}).`, "success");
    notifyDownloadUi();
  } catch (_) {
    activeDownloadControllers.delete(episode.id);
    if (!taskState.paused && !taskState.cancelled) {
      downloadErrors.set(episode.id, "تعذر تحميل الحلقة حالياً، حاول مرة أخرى عند تحسّن الاتصال.");
      ctx?.showToast("تعذر تحميل الحلقة حالياً، حاول مرة أخرى عند تحسّن الاتصال.", "danger");
    }
    notifyDownloadUi();
  }
}

const offlineToggleInFlight = new Set();
async function handleToggleEpisodeOffline(episode, ctx) {
  if (!episode?.id || offlineToggleInFlight.has(episode.id)) return;
  offlineToggleInFlight.add(episode.id);
  try {
    await handleToggleEpisodeOfflineInner(episode, ctx);
  } finally {
    offlineToggleInFlight.delete(episode.id);
  }
}
async function handleToggleEpisodeOfflineInner(episode, ctx) {

  // 1) إذا كان قيد التحميل الآن -> إيقاف مؤقت فوري مع حفظ الكراتين
  if (activeDownloadControllers.has(episode.id)) {
    pauseEpisodeDownload(episode.id);
    ctx.showToast("تم إيقاف التحميل مؤقتاً وحفظ الأجزاء المنزّلة.", "default", 2400);
    return;
  }

  // 2) إذا كان محفوظاً أوفلاين بالكامل -> تأكيد الحذف
  const existing = await LocalVault.getOfflineEpisodeMeta(episode.id).catch(() => null);
  if (existing) {
    const okDel = await ctx.confirmAction({
      title: "حذف الحلقة المحفوظة",
      message: `هل أنت متأكد من حذف «${episode.title}» (${formatBytes(existing.sizeBytes)}) من محفوظات جهازك؟`,
      confirmLabel: "نعم، احذف الحلقة",
      cancelLabel: "إبقاء",
      danger: true,
      icon: "trash-2"
    });
    if (!okDel) return;
    await LocalVault.deleteOfflineEpisode(episode.id);
    haptic("light");
    ctx.showToast("تم حذف الحلقة من جهازك.", "default");
    notifyDownloadUi();
    return;
  }

  // 3) إذا كان متوقفاً مؤقتاً (توجد كراتين محفوظة مسبقاً) -> استكمال فوري بدون نافذة مزعجة
  downloadErrors.delete(episode.id);
  const partialMeta = await LocalVault.getDownloadMeta(episode.id).catch(() => null);
  if (partialMeta && partialMeta.completedChunks > 0) {
    ctx.showToast(
      `جاري استكمال التحميل من الجزء ${partialMeta.completedChunks + 1} من ${partialMeta.totalChunks}...`,
      "default",
      2200
    );
    startOrResumeChunkedDownload(episode, ctx);
    return;
  }

  // 4) التحقق من الحد المسموح ثم تأكيد بدء التحميل
  const currentList = await LocalVault.listOfflineEpisodes().catch(() => []);
  const maxAllowed = getMaxOfflineEpisodesAllowed();
  if (currentList.length >= maxAllowed) {
    ctx.showToast(
      `الحد الأقصى للتنزيل بدون إنترنت هو ${maxAllowed} حلقات. احذف حلقة سابقة لتنزيل هذه الحلقة.`,
      "warning",
      4200
    );
    return;
  }

  const estSizeTxt = episode.sizeBytes > 0 ? ` (الحجم التقريبي ${formatBytes(episode.sizeBytes)})` : "";
  const okDl = await ctx.confirmAction({
    title: "تنزيل الحلقة أوفلاين (قابل للاستئناف)",
    message: `هل تريد تنزيل «${episode.title}»${estSizeTxt}؟\nيُحفظ التحميل على أجزاء تلقائياً؛ إن انقطع الإنترنت يكمل من حيث توقف.`,
    confirmLabel: "نعم، ابدأ التنزيل",
    cancelLabel: "إلغاء",
    danger: false,
    icon: "download"
  });
  if (!okDl) return;

  startOrResumeChunkedDownload(episode, ctx);
}

/* ============================================================================
 * 5. صندوق «جديد اشتراكاتك» (Inbox) وإشعارات الحلقات الجديدة
 * ========================================================================== */

async function refreshSubscriptionsInbox({ force = false, notifyNew = false } = {}) {
  if (podState.inboxRefreshing) return Store.podcastInbox;
  const subs = Store.podcastSubscriptions || [];
  if (subs.length === 0) {
    setPodcastInbox([]);
    return [];
  }
  if (!force && Store.podcastInbox.length > 0 && Date.now() - podState.lastInboxCheckMs < 5 * 60 * 1000) {
    return Store.podcastInbox;
  }

  podState.inboxRefreshing = true;
  podState.lastInboxCheckMs = Date.now();

  try {
    const prevUnseen = Store.podcastUnseenCount;
    const collected = [];

    const results = await Promise.allSettled(
      subs.slice(0, 15).map((sub) => fetchShowFeed(sub, { forceRefresh: force }))
    );

    for (const r of results) {
      if (r.status !== "fulfilled" || !r.value?.episodes) continue;
      for (const ep of r.value.episodes.slice(0, 4)) {
        collected.push({ ...ep });
      }
    }

    collected.sort((a, b) => Number(b.pubDateMs || 0) - Number(a.pubDateMs || 0));
    const topItems = collected.slice(0, 40);
    setPodcastInbox(topItems);

    if (
      notifyNew &&
      Store.prefs.podcastNotificationsEnabled &&
      Store.podcastUnseenCount > prevUnseen
    ) {
      const newest = topItems.find((e) => e.isNew) || topItems[0];
      if (newest) {
        // في APK إشعار نظام أصلي، وفي الويب إشعار المتصفح إن مُنح إذنه
        NotificationsBridge.showLocal({
          title: `حلقة جديدة من ${newest.podcastTitle || "بودكاست"}`,
          body: newest.title,
          route: "podcast?tab=inbox"
        }).catch(() => {});
      }
    }

    return topItems;
  } finally {
    podState.inboxRefreshing = false;
  }
}

async function togglePodcastNotifications(ctx) {
  if (!isNativeApp() && !("Notification" in window)) {
    ctx.showToast("متصفحك الحالي لا يدعم إشعارات النظام، لكن ستظهر لك شارة «جديد اشتراكاتك» دائماً.", "warning", 3500);
    return;
  }

  if (Store.prefs.podcastNotificationsEnabled) {
    await updatePreferences({ podcastNotificationsEnabled: false });
    ctx.showToast("تم إيقاف إشعارات الحلقات الجديدة.", "default");
    return;
  }

  // إذن الإشعارات يطلب الآن فقط، لحظة تفعيل المستخدم للميزة
  const granted = await NotificationsBridge.requestPermissions().catch(() => false);
  if (granted) {
    await updatePreferences({ podcastNotificationsEnabled: true });
    haptic("success");
    ctx.showToast("تم تفعيل إشعارات الحلقات الجديدة لبرامجك المشترك بها.", "success");
  } else {
    ctx.showToast(isNativeApp()
      ? "لم يُمنح إذن الإشعارات. اسمح به من إعدادات الهاتف: التطبيقات، SAAD، الأذونات، الإشعارات."
      : "لم يُمنح إذن الإشعارات من المتصفح، يمكنك تفعيله من إعدادات المتصفح.", "warning", 5200);
  }
}

/* ============================================================================
 * 6. أداة «وقت مشوارك» (ابتكار SAAD) + سجل الاستماع + RSS/OPML
 * ========================================================================== */

function openCommutePickerSheet(ctx) {
  let targetMin = 30;

  const slot = ctx.openSheet({
    title: "اختر لي حسب وقت مشوارك",
    icon: "clock",
    bodyHtml: `
      <p style="font-size:0.86rem;color:var(--text-secondary);">
        حدّد الوقت المتاح لديك الآن وسنرشّح لك حلقات مناسبة لم تسمعها بعد لتستمتع بها في الطريق أو المشي.
      </p>
      <div class="chips-scroll is-centered-safe" style="padding:0;">
        <button type="button" class="filter-chip chip-compact" data-cm-min="15">مشوار سريع (≤ 15 د)</button>
        <button type="button" class="filter-chip chip-compact active" data-cm-min="30">نصف ساعة (15–35 د)</button>
        <button type="button" class="filter-chip chip-compact" data-cm-min="60">مشوار طويل (+35 د)</button>
      </div>
      <div id="commute-results-box" style="display:flex;flex-direction:column;gap:8px;">
        <div class="skeleton" style="height:64px;width:100%;"></div>
      </div>
    `
  });

  if (!slot) return;
  const box = slot.querySelector("#commute-results-box");

  const renderMatches = async () => {
    box.innerHTML = `<div class="skeleton" style="height:64px;width:100%;"></div>`;

    let pool = [...(Store.podcastInbox || []), ...Array.from(episodeCache.values())];
    const seenIds = new Set();
    pool = pool.filter((e) => {
      if (!e?.id || seenIds.has(e.id)) return false;
      seenIds.add(e.id);
      return !Store.podcastProgress[e.id]?.completed;
    });

    if (pool.length < 4 && Store.podcastSubscriptions.length > 0) {
      await refreshSubscriptionsInbox({ force: false });
      pool = [...(Store.podcastInbox || [])];
    }

    const matches = pool
      .filter((ep) => {
        const mins = Number(ep.durationSec || 0) / 60;
        if (mins <= 0) return false;
        if (targetMin === 15) return mins <= 18;
        if (targetMin === 30) return mins >= 15 && mins <= 38;
        return mins > 35;
      })
      .slice(0, 8);

    if (matches.length === 0) {
      box.innerHTML = `
        <p style="font-size:0.85rem;color:var(--text-muted);text-align:center;padding:14px 0;">
          افتح برنامجاً أو اشترك في برامجك المفضلة ليتمكن المحرك من ترشيح حلقات مناسبة لوقت مشوارك.
        </p>
      `;
      return;
    }

    box.innerHTML = matches
      .map(
        (ep, idx) => `
      <div class="commute-result-card" data-cm-play="${idx}">
        <div class="offline-item-thumb" style="width:52px;height:52px;">
          ${ep.artwork ? `<img src="${ctx.escapeHtml(ep.artwork)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="podcast"></i>`}
        </div>
        <div style="flex:1;min-width:0;">
          <strong class="dir-auto" style="font-size:0.88rem;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ${ctx.escapeHtml(ep.title)}
          </strong>
          <small style="color:var(--text-muted);font-size:0.76rem;">
            ${ctx.escapeHtml(ep.podcastTitle || "")} • ${formatDurationHuman(ep.durationSec)}
          </small>
        </div>
        <span class="episode-play-circle" style="width:38px;height:38px;"><i data-lucide="play"></i></span>
      </div>
    `
      )
      .join("");
    ctx.refreshIcons(box);

    box.querySelectorAll("[data-cm-play]").forEach((card) => {
      card.addEventListener("click", async () => {
        const ep = matches[Number(card.getAttribute("data-cm-play"))];
        if (!ep) return;
        PodcastPlayer.setPlaylistContext(matches);
        ctx.closeSheet();
        ctx.navigate(`episode/${encodeURIComponent(ep.id)}`);
        await PodcastPlayer.playEpisode(ep, { ctx });
      });
    });
  };

  slot.querySelectorAll("[data-cm-min]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      targetMin = Number(btn.getAttribute("data-cm-min"));
      slot.querySelectorAll("[data-cm-min]").forEach((b) => b.classList.toggle("active", b === btn));
      renderMatches();
    });
  });

  renderMatches();
}

function openListeningHistorySheet(ctx, onChanged) {
  const renderList = (slot) => {
    const history = getRecentPodcastHistory({ limitCount: 40, includeCompleted: true });
    if (history.length === 0) {
      slot.innerHTML = `
        <div class="empty-state-card" style="padding:18px 8px;">
          <div class="empty-state-icon"><i data-lucide="history"></i></div>
          <h3 class="empty-state-title">سجل الاستماع فارغ</h3>
          <p class="empty-state-desc">ستظهر هنا كل الحلقات التي استمعت إليها مؤخراً لتعود إليها بلمسة واحدة.</p>
        </div>
      `;
      ctx.refreshIcons(slot);
      return;
    }

    slot.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${history
          .map((item, idx) => {
            const pct = item.completed
              ? 100
              : item.duration > 0
              ? Math.min(99, Math.round((item.currentTime / item.duration) * 100))
              : 10;
            return `
              <div class="commute-result-card" data-hist-play="${idx}">
                <div class="offline-item-thumb" style="width:50px;height:50px;">
                  ${item.artwork ? `<img src="${ctx.escapeHtml(item.artwork)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="podcast"></i>`}
                </div>
                <div style="flex:1;min-width:0;">
                  <strong class="dir-auto" style="font-size:0.86rem;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                    ${ctx.escapeHtml(item.episodeTitle || "حلقة بودكاست")}
                  </strong>
                  <small style="color:var(--text-muted);font-size:0.75rem;">
                    ${ctx.escapeHtml(item.podcastTitle || "")} • ${item.completed ? "مكتملة" : `${pct}% (${formatAudioTime(item.currentTime)})`}
                  </small>
                </div>
                <button type="button" class="icon-btn" data-hist-remove="${ctx.escapeHtml(item.episodeId)}" aria-label="حذف من السجل">
                  <i data-lucide="x"></i>
                </button>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
    ctx.refreshIcons(slot);

    slot.querySelectorAll("[data-hist-play]").forEach((row) => {
      row.addEventListener("click", async (e) => {
        if (e.target.closest("[data-hist-remove]")) return;
        const item = history[Number(row.getAttribute("data-hist-play"))];
        if (!item) return;
        const ep = buildEpisodeFromProgress(item);
        ctx.closeSheet();
        ctx.navigate(`episode/${encodeURIComponent(ep.id)}`);
        await PodcastPlayer.playEpisode(ep, { ctx });
      });
    });

    slot.querySelectorAll("[data-hist-remove]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const ok = await ctx.confirmAction({
          title: "حذف من سجل الاستماع",
          message: "هل أنت متأكد من إزالة هذه الحلقة من سجل الاستماع؟",
          confirmLabel: "نعم، إزالة",
          cancelLabel: "تراجع",
          danger: true,
          icon: "trash-2"
        });
        if (!ok) return;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          await removePodcastProgressEntry(btn.getAttribute("data-hist-remove"));
          ctx.showToast("تمت إزالة الحلقة من سجل الاستماع.", "default", 2200);
          onChanged?.();
          renderList(slot);
        } catch (err) {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
          ctx.showToast(err?.message || "تعذرت الإزالة حالياً.", "danger");
        }
      });
    });
  };

  const slot = ctx.openSheet({
    title: "سجل الاستماع",
    icon: "history",
    bodyHtml: ""
  });
  if (slot) renderList(slot);
}

function openAddRssAndOpmlSheet(ctx, onChanged) {
  const notifOn = Boolean(Store.prefs.podcastNotificationsEnabled);
  const slot = ctx.openSheet({
    title: "إعدادات RSS والإشعارات وOPML",
    icon: "rss",
    bodyHtml: `
      <div class="reader-control-row" style="background:var(--bg-paper);">
        <div>
          <div class="reader-control-label">إشعارات الحلقات الجديدة</div>
          <small style="font-size:0.75rem;color:var(--text-muted);">تنبيهك عند صدور حلقة جديدة في برامجك المشترك بها</small>
        </div>
        <button type="button" class="saad-switch ${notifOn ? "on" : ""}" id="sw-pod-notifs" aria-label="إشعارات الحلقات"></button>
      </div>

      <form id="form-add-rss" style="display:flex;flex-direction:column;gap:10px;">
        <div class="field-group">
          <label class="field-label" for="input-rss-url">إضافة رابط خلاصة بودكاست (RSS Feed URL)</label>
          <input type="url" id="input-rss-url" class="field-input" dir="ltr" placeholder="https://example.com/feed.xml" required />
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="btn-submit-rss">
          <i data-lucide="plus"></i>
          <span>جلب وإضافة البودكاست</span>
        </button>
      </form>

      <div style="height:1px;background:var(--border-hairline);margin:2px 0;"></div>

      <div style="display:flex;flex-direction:column;gap:10px;">
        <span class="field-label">نقل اشتراكاتك عبر ملف OPML</span>
        <div style="display:flex;gap:10px;">
          <button type="button" class="btn btn-ghost" style="flex:1;" id="btn-import-opml">
            <i data-lucide="upload"></i>
            <span>استيراد OPML</span>
          </button>
          <button type="button" class="btn btn-soft" style="flex:1;" id="btn-export-opml">
            <i data-lucide="download"></i>
            <span>تصدير اشتراكاتي</span>
          </button>
        </div>
        <input type="file" id="input-opml-file" accept=".opml,.xml,text/xml,application/xml" class="hidden" />
      </div>
    `
  });

  if (!slot) return;

  slot.querySelector("#sw-pod-notifs")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    await togglePodcastNotifications(ctx);
    btn.classList.toggle("on", Boolean(Store.prefs.podcastNotificationsEnabled));
  });

  slot.querySelector("#form-add-rss")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const urlVal = slot.querySelector("#input-rss-url").value.trim();
    const btn = slot.querySelector("#btn-submit-rss");
    btn.disabled = true;

    try {
      if (!isSafeFeedUrl(urlVal)) throw new Error("رابط غير آمن، أضف رابط بودكاست https صالحاً.");
      const feed = await fetchShowFeed({ id: stableHashId("rss", urlVal), feedUrl: urlVal }, { forceRefresh: true });
      if (!feed.episodes?.length) throw new Error("هذا الرابط ليس بودكاستاً صوتياً.");
      const already = Store.podcastSubscriptions.some((p) => String(p.id) === String(feed.show.id));
      if (!already) {
        await togglePodcastSubscription(feed.show);
      }
      ctx.closeSheet();
      ctx.showToast(`تمت إضافة «${feed.show.title}» بنجاح.`, "success");
      onChanged?.();
      ctx.navigate(`podcast/${encodeURIComponent(feed.show.id)}`);
    } catch (err) {
      ctx.showToast(err?.message || "تعذر قراءة رابط RSS، تأكد من صحته.", "danger");
      btn.disabled = false;
    }
  });

  const fileInput = slot.querySelector("#input-opml-file");
  slot.querySelector("#btn-import-opml")?.addEventListener("click", () => fileInput?.click());

  fileInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { ctx.showToast("ملف OPML أكبر من 5MB.", "danger"); return; }
    try {
      const parsed = parseOpmlXml(await file.text());
      if (!parsed.ok) { ctx.showToast("تعذر قراءة ملف OPML، تأكد من سلامة صيغته.", "danger"); return; }
      const plan = planOpmlImport(parsed, Store.podcastSubscriptions);
      const preview = ctx.openSheet({
        title: "استيراد OPML", icon: "upload",
        bodyHtml: `<p style="font-size:0.88rem;">وُجد ${plan.total} برنامجاً — منها ${plan.fresh.length} جديد و${plan.already.length} مشترك به مسبقاً${plan.rejected ? `، ورُفض ${plan.rejected} رابط غير صالح` : ""}.</p>
          <div style="display:flex;flex-direction:column;gap:8px;max-height:46vh;overflow:auto;">
          ${plan.fresh.map((f, i) => `<label class="reader-control-row" style="background:var(--bg-paper);cursor:pointer;"><span class="dir-auto" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${ctx.escapeHtml(f.title)}${f.folderCategory ? ` <small style="color:var(--text-muted);">${ctx.escapeHtml(f.folderCategory)}</small>` : ""}</span><input type="checkbox" data-opml-pick="${i}" checked /></label>`).join("") || `<p style="text-align:center;color:var(--text-muted);">جميع البرامج في الملف مضافة مسبقاً.</p>`}
          </div>
          ${plan.fresh.length ? `<button type="button" class="btn btn-primary btn-block" id="btn-opml-confirm">استيراد المحدد</button>` : ""}`
      });
      preview?.querySelector("#btn-opml-confirm")?.addEventListener("click", async (ev) => {
        const btn = ev.currentTarget; btn.disabled = true;
        const picks = [...preview.querySelectorAll("[data-opml-pick]:checked")].map((c) => plan.fresh[Number(c.getAttribute("data-opml-pick"))]);
        for (const f of picks) {
          await togglePodcastSubscription({ id: stableHashId("rss", f.feedUrl), title: f.title, author: "", artwork: "", feedUrl: f.feedUrl, genre: f.folderCategory || "مستورد", origin: "external" });
        }
        haptic("success"); ctx.closeSheet();
        ctx.showToast(`تم استيراد ${picks.length} برنامج بودكاست بنجاح.`, "success");
        onChanged?.();
      });
    } catch (_) {
      ctx.showToast("تعذر قراءة ملف OPML، تأكد من سلامة صيغته.", "danger");
    }
  });

  slot.querySelector("#btn-export-opml")?.addEventListener("click", async () => {
    if (!Store.podcastSubscriptions.some((p) => p.feedUrl)) {
      ctx.showToast("لا توجد اشتراكات بودكاست لتصديرها بعد.", "warning");
      return;
    }
    const opml = generateOpmlXml(Store.podcastSubscriptions);
    const name = `saad-podcasts-${new Date().toISOString().slice(0, 10)}.opml`;
    const file = new File([opml], name, { type: "text/x-opml+xml;charset=utf-8" });
    try {
      const { shareContent } = await import("./modules/file-gateways.js");
      const out = await shareContent({ type: "opml_export", origin: "external", title: name }, { file, title: name });
      if (out?.ok) { ctx.showToast("تم تصدير اشتراكاتك بصيغة OPML.", "success"); return; }
      throw new Error("share_unavailable");
    } catch (_) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      ctx.showToast("تم تصدير اشتراكاتك بصيغة OPML.", "success");
    }
  });
}

function openShowSettingsSheet(show, ctx) {
  const cfg = getPodcastShowSettings(show.id);
  const slot = ctx.openSheet({
    title: `إعدادات «${show.title}»`,
    icon: "sliders-horizontal",
    bodyHtml: `
      <p style="font-size:0.84rem;color:var(--text-secondary);">
        تُطبّق هذه الإعدادات تلقائياً على جميع حلقات هذا البرنامج فقط.
      </p>
      <div class="field-group">
        <label class="field-label" for="input-show-skip-intro">تخطي المقدمة الإعلانية تلقائياً (بالثواني)</label>
        <div class="chips-scroll" style="padding:0;">
          ${[0, 15, 30, 45, 60, 90]
            .map(
              (s) => `<button type="button" class="filter-chip chip-compact ${cfg.skipIntroSec === s ? "active" : ""}" data-skip-preset="${s}">${s === 0 ? "بلا تخطي" : `${s} ث`}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="field-group">
        <label class="field-label">سرعة تشغيل خاصة بهذا البرنامج</label>
        <div class="chips-scroll" style="padding:0;">
          <button type="button" class="filter-chip chip-compact ${!cfg.speed ? "active" : ""}" data-show-speed="">الافتراضية</button>
          ${[1, 1.25, 1.5, 1.75, 2]
            .map(
              (sp) => `<button type="button" class="filter-chip chip-compact ${cfg.speed === sp ? "active" : ""}" data-show-speed="${sp}">${sp}x</button>`
            )
            .join("")}
        </div>
      </div>
    `
  });

  if (!slot) return;

  slot.querySelectorAll("[data-skip-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      await savePodcastShowSettings(show.id, { skipIntroSec: Number(btn.getAttribute("data-skip-preset")) });
      ctx.showToast("تم حفظ إعداد تخطي المقدمة للبرنامج.", "success", 1800);
      openShowSettingsSheet(show, ctx);
    });
  });

  slot.querySelectorAll("[data-show-speed]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      const raw = btn.getAttribute("data-show-speed");
      await savePodcastShowSettings(show.id, { speed: raw ? Number(raw) : null });
      if (PodcastPlayer.currentEpisode?.podcastId === show.id) {
        PodcastPlayer.applyPlaybackRate();
      }
      ctx.showToast("تم حفظ سرعة التشغيل للبرنامج.", "success", 1800);
      openShowSettingsSheet(show, ctx);
    });
  });
}

/* ============================================================================
 * 7. المزامنة الحيّة اللحظية لأزرار التشغيل والموجات في أي صفحة مفتوحة
 * ========================================================================== */

let activeViewPlayerUnsub = null;

function bindLivePlayButtonsSync(container, ctx) {
  activeViewPlayerUnsub?.();

  const syncButtons = (st) => {
    if (!container?.isConnected) {
      activeViewPlayerUnsub?.();
      activeViewPlayerUnsub = null;
      return;
    }

    const activeId = st.episode?.id || "";

    container.querySelectorAll("[data-live-play-id]").forEach((btn) => {
      const id = btn.getAttribute("data-live-play-id");
      const isThis = Boolean(activeId && id === activeId);
      const isBuff = isThis && st.isBuffering;
      const isPlay = isThis && st.isPlaying && !st.isBuffering;

      btn.classList.toggle("active", isPlay);
      btn.classList.toggle("is-loading", isBuff);

      const nextMode = isBuff ? "buffering" : isPlay ? "playing" : "idle";
      if (btn.getAttribute("data-btn-visual") !== nextMode) {
        btn.setAttribute("data-btn-visual", nextMode);
        if (isBuff) {
          btn.innerHTML = `<i data-lucide="pause"></i>`;
        } else if (isPlay) {
          btn.innerHTML = renderWaveBarsHtml({ size: "sm" });
        } else {
          btn.innerHTML = `<i data-lucide="play"></i>`;
        }
        ctx.refreshIcons(btn);
      }
    });

    container.querySelectorAll("[data-live-card-id]").forEach((card) => {
      const id = card.getAttribute("data-live-card-id");
      const isThis = Boolean(activeId && id === activeId);
      card.classList.toggle("is-playing-now", isThis);
    });
  };

  syncButtons(PodcastPlayer.getState());
  activeViewPlayerUnsub = PodcastPlayer.subscribe(syncButtons);
}

function buildEpisodeFromProgress(prog) {
  const cached = episodeCache.get(prog.episodeId);
  if (cached) return cached;
  const ep = {
    id: prog.episodeId,
    podcastId: prog.podcastId || "",
    podcastTitle: prog.podcastTitle || "بودكاست",
    title: prog.episodeTitle || "حلقة بودكاست",
    artwork: prog.artwork || "",
    audioUrl: prog.audioUrl || "",
    feedUrl: prog.feedUrl || "",
    durationSec: Number(prog.duration || 0),
    timestamps: []
  };
  episodeCache.set(ep.id, ep);
  return ep;
}

/* ============================================================================
 * 8. مكوّنات رسم بطاقات البرامج والحلقات والشريط الأفقي «أكمل الاستماع»
 * ========================================================================== */

function renderRecentListeningRailHtml(ctx) {
  const recent = getRecentPodcastHistory({ limitCount: 10, includeCompleted: false });
  if (recent.length === 0) return "";

  const curId = PodcastPlayer.currentEpisode?.id || "";
  const isPlaying = PodcastPlayer.isPlaying;
  const isBuff = PodcastPlayer.isBuffering;

  return `
    <section>
      <div class="section-head" style="margin-bottom:8px;">
        <div class="section-title-group">
          <i data-lucide="history" class="section-title-icon"></i>
          <h2 class="section-title">أكمل الاستماع</h2>
        </div>
        <button type="button" class="section-action-btn" id="btn-pod-open-history">
          <span>السجل الكامل</span>
          <i data-lucide="arrow-left"></i>
        </button>
      </div>

      <div class="pod-recent-rail">
        ${recent
          .map((item, idx) => {
            const dur = Number(item.duration || 0);
            const cur = Number(item.currentTime || 0);
            const pct = dur > 0 ? Math.min(99, Math.max(2, Math.round((cur / dur) * 100))) : 15;
            const remSec = dur > cur ? dur - cur : 0;
            const isThis = curId === item.episodeId;

            return `
              <article
                class="pod-recent-card ${isThis ? "is-playing-now" : ""}"
                data-live-card-id="${ctx.escapeHtml(item.episodeId)}"
                data-recent-open="${ctx.escapeHtml(item.episodeId)}"
              >
                <div class="pod-recent-top">
                  <div class="pod-recent-art">
                    ${
                      item.artwork
                        ? `<img src="${ctx.escapeHtml(item.artwork)}" alt="" loading="lazy" />`
                        : `<div class="podcast-art-fallback"><i data-lucide="podcast"></i></div>`
                    }
                    ${
                      isThis && isPlaying
                        ? `<div class="pod-recent-wave-overlay">${renderWaveBarsHtml({ size: "sm" })}</div>`
                        : ""
                    }
                  </div>
                  <div class="pod-recent-info">
                    <strong class="pod-recent-title dir-auto">${ctx.escapeHtml(item.episodeTitle || "حلقة بودكاست")}</strong>
                    <span class="pod-recent-show dir-auto">${ctx.escapeHtml(item.podcastTitle || "بودكاست")}</span>
                  </div>
                </div>

                <div class="pod-recent-bottom">
                  <div class="pod-recent-progress-wrap">
                    <span class="pod-recent-rem">
                      ${remSec > 0 ? `متبقي ${formatDurationHuman(remSec)}` : `عند ${formatAudioTime(cur)}`}
                    </span>
                    <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
                  </div>
                  <button
                    type="button"
                    class="episode-play-circle ${isThis && isPlaying && !isBuff ? "active" : ""} ${isThis && isBuff ? "is-loading" : ""}"
                    style="width:40px;height:40px;"
                    data-live-play-id="${ctx.escapeHtml(item.episodeId)}"
                    data-recent-play="${idx}"
                    aria-label="استكمال الاستماع"
                  >
                    ${
                      isThis && isBuff
                        ? `<i data-lucide="pause"></i>`
                        : isThis && isPlaying
                        ? renderWaveBarsHtml({ size: "sm" })
                        : `<i data-lucide="play"></i>`
                    }
                  </button>
                </div>
              </article>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderPodcastCardHtml(show, ctx) {
  const isSub = Store.podcastSubscriptions.some((p) => String(p.id) === String(show.id));
  return `
    <article class="podcast-card" data-open-show="${ctx.escapeHtml(show.id)}">
      <div class="podcast-art-stage">
        ${
          show.artwork
            ? `<img src="${ctx.escapeHtml(show.artwork)}" alt="${ctx.escapeHtml(show.title)}" loading="lazy" decoding="async" />`
            : `<div class="podcast-art-fallback"><i data-lucide="podcast"></i></div>`
        }
        <button
          type="button"
          class="podcast-sub-badge ${isSub ? "is-sub" : ""}"
          data-quick-sub="${ctx.escapeHtml(show.id)}"
          aria-label="${isSub ? "إلغاء الاشتراك" : "اشتراك"}"
        >
          <i data-lucide="${isSub ? "check" : "plus"}"></i>
        </button>
      </div>
      <div class="podcast-card-body">
        <h3 class="podcast-card-title dir-auto">${ctx.escapeHtml(show.title)}</h3>
        <span class="podcast-card-author dir-auto">${ctx.escapeHtml(show.author || "برنامج صوتي")}</span>
        ${show.genre ? `<span class="podcast-card-genre">${ctx.escapeHtml(show.genre)}</span>` : ""}
      </div>
    </article>
  `;
}

function renderDownloadRingHtml(epId, isOffline, partialMeta = null) {
  const activeTask = activeDownloadControllers.get(epId);
  if (activeTask) {
    const r = 17;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - activeTask.pct / 100);
    return `
      <button type="button" class="dl-ring-btn is-downloading" data-ep-dl="${epId}" aria-label="إيقاف مؤقت للتحميل" title="اضغط للإيقاف المؤقت">
        <svg class="dl-ring-svg" viewBox="0 0 40 40">
          <circle class="dl-ring-track" cx="20" cy="20" r="${r}"></circle>
          <circle class="dl-ring-fill" cx="20" cy="20" r="${r}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
        </svg>
        <span class="dl-ring-pct">${activeTask.pct}%</span>
      </button>
    `;
  }

  if (partialMeta && partialMeta.completedChunks > 0 && !isOffline) {
    const pct =
      partialMeta.totalBytes > 0
        ? Math.min(99, Math.round((partialMeta.downloadedBytes / partialMeta.totalBytes) * 100))
        : 0;
    return `
      <button type="button" class="dl-ring-btn is-paused-dl" data-ep-dl="${epId}" aria-label="استكمال التحميل" title="متوقف عند ${pct}% — اضغط للاستكمال">
        <span class="dl-ring-pct">${pct}%</span>
      </button>
    `;
  }

  return `
    <button
      type="button"
      class="dl-ring-btn ${isOffline ? "is-offline" : ""}"
      data-ep-dl="${epId}"
      aria-label="${isOffline ? "محفوظ أوفلاين (اضغط للحذف)" : "تنزيل أوفلاين"}"
      title="${isOffline ? "محفوظ بدون إنترنت" : "تنزيل بدون إنترنت"}"
    >
      <i data-lucide="${isOffline ? "check-circle-2" : "download"}" style="width:17px;height:17px;"></i>
    </button>
  `;
}

function renderEpisodeRowHtml(
  ep,
  ctx,
  { offlineIds = new Set(), partialMap = new Map(), showPodcastTitle = false, isNewBadge = false } = {}
) {
  const isCurrent = PodcastPlayer.currentEpisode?.id === ep.id;
  const isBuff = isCurrent && PodcastPlayer.isBuffering;
  const isPlay = isCurrent && PodcastPlayer.isPlaying && !isBuff;
  const prog = Store.podcastProgress[ep.id];
  const dur = Number(ep.durationSec || prog?.duration || 0);
  const pct =
    prog?.completed
      ? 100
      : dur > 0 && prog?.currentTime > 0
      ? Math.min(99, Math.round((prog.currentTime / dur) * 100))
      : 0;
  const inQueue = Store.podcastQueue.some((q) => q.id === ep.id);
  const isOff = offlineIds.has(ep.id);
  const partialMeta = partialMap.get(ep.id) || null;

  return `
    <article
      class="episode-row-card ${isCurrent ? "is-playing-now" : ""} ${isNewBadge ? "is-new-inbox" : ""}"
      data-live-card-id="${ctx.escapeHtml(ep.id)}"
      data-open-ep="${ctx.escapeHtml(ep.id)}"
    >
      <button
        type="button"
        class="episode-play-circle ${isPlay ? "active" : ""} ${isBuff ? "is-loading" : ""}"
        data-live-play-id="${ctx.escapeHtml(ep.id)}"
        data-play-ep="${ctx.escapeHtml(ep.id)}"
        aria-label="${isPlay ? "إيقاف مؤقت" : "تشغيل الحلقة"}"
      >
        ${
          isBuff
            ? `<i data-lucide="pause"></i>`
            : isPlay
            ? renderWaveBarsHtml({ size: "sm" })
            : `<i data-lucide="play"></i>`
        }
      </button>

      <div class="episode-row-body">
        <h3 class="episode-row-title dir-auto">${ctx.escapeHtml(ep.title)}</h3>
        <div class="episode-row-meta">
          ${isNewBadge ? `<span class="pod-new-pill">جديد</span>` : ""}
          ${showPodcastTitle && ep.podcastTitle ? `<strong>${ctx.escapeHtml(ep.podcastTitle)}</strong>` : ""}
          ${ep.pubDateMs ? `<span>${ctx.escapeHtml(formatEpisodeDate(ep.pubDateMs))}</span>` : ""}
          ${dur > 0 ? `<span>${ctx.escapeHtml(formatDurationHuman(dur))}</span>` : ""}
          ${prog?.completed ? `<span class="stat-pill" style="padding:2px 8px;font-size:0.7rem;">مكتملة</span>` : ""}
          ${ep.timestamps?.length > 0 ? `<span class="stat-pill neutral" style="padding:2px 8px;font-size:0.7rem;">${ep.timestamps.length} فصل زمني</span>` : ""}
        </div>
        ${ep.description ? `<p class="episode-row-snippet dir-auto">${ctx.escapeHtml(ep.description)}</p>` : ""}
        ${
          pct > 0 && pct < 100
            ? `<div style="margin-top:2px;"><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`
            : ""
        }
        <div class="episode-row-actions">
          <button
            type="button"
            class="btn btn-sm pod-interactive-btn ${inQueue ? "btn-soft" : "btn-ghost"}"
            data-queue-ep="${ctx.escapeHtml(ep.id)}"
          >
            <i data-lucide="${inQueue ? "list-checks" : "list-plus"}"></i>
            <span>${inQueue ? "في القائمة" : "تشغيل تالياً"}</span>
          </button>
          ${renderDownloadRingHtml(ctx.escapeHtml(ep.id), isOff, partialMeta)}
        </div>
      </div>
    </article>
  `;
}

function bindShowCardDelegates(container, showsPool, ctx, onSubChanged) {
  const byId = new Map(showsPool.map((s) => [String(s.id), s]));

  container.querySelectorAll("[data-open-show]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-quick-sub]")) return;
      haptic("light");
      const id = card.getAttribute("data-open-show");
      const found = byId.get(id);
      if (found) showCache.set(found.id, found);
      ctx.navigate(`podcast/${encodeURIComponent(id)}`);
    });
  });

  container.querySelectorAll("[data-quick-sub]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-quick-sub");
      const show = byId.get(id) || showCache.get(id);
      if (!show) return;

      const isSub = Store.podcastSubscriptions.some((p) => String(p.id) === String(show.id));
      if (isSub) {
        const ok = await ctx.confirmAction({
          title: "إلغاء الاشتراك",
          message: `هل تريد إلغاء اشتراكك في بودكاست «${show.title}»؟`,
          confirmLabel: "إلغاء الاشتراك",
          cancelLabel: "إبقاء",
          danger: true,
          icon: "bell-off"
        });
        if (!ok) return;
      }

      haptic("light");
      const added = await togglePodcastSubscription(show);
      ctx.showToast(added ? `تم الاشتراك في «${show.title}».` : `تم إلغاء الاشتراك في «${show.title}».`, "success", 2000);
      if (added) {
        refreshSubscriptionsInbox({ force: true }).catch(() => {});
      }
      onSubChanged?.();
    });
  });
}

/* ============================================================================
 * 9. الشاشة الرئيسية لعالم البودكاست (#podcast)
 * ========================================================================== */

let activeHomeDownloadUnsub = null;

export async function renderPodcastHome(container, ctx, params) {
  PodcastPlayer.bindContext(ctx);

  if (params?.get("tab")) {
    podState.activeTab = params.get("tab");
  }

  // تحديث هادئ لصندوق «جديد اشتراكاتك» في الخلفية
  if (Store.podcastSubscriptions.length > 0 && navigator.onLine) {
    refreshSubscriptionsInbox({ force: false, notifyNew: true })
      .then(() => {
        const badge = container.querySelector("#pod-bell-badge");
        if (badge) {
          badge.textContent = String(Store.podcastUnseenCount);
          badge.classList.toggle("hidden", Store.podcastUnseenCount <= 0);
        }
      })
      .catch(() => {});
  }

  const [offlineEps, partialMetas] = await Promise.all([
    LocalVault.listOfflineEpisodes().catch(() => []),
    LocalVault.listDownloadMetas().catch(() => [])
  ]);
  const offlineIds = new Set(offlineEps.map((e) => e.episodeId));
  const partialMap = new Map(partialMetas.map((m) => [m.episodeId, m]));
  const maxOffline = getMaxOfflineEpisodesAllowed();
  const recentItems = getRecentPodcastHistory({ limitCount: 10, includeCompleted: false });
  const unseenCount = Store.podcastUnseenCount;

  container.innerHTML = `
    <div class="page-stack">
      <section class="greeting-strip">
        <div class="greeting-top">
          <h1 class="greeting-title">عالم البودكاست</h1>
        <div class="greeting-actions pod-header-actions">
          <button type="button" class="icon-btn pod-interactive-btn" id="btn-pod-commute" aria-label="اختر لي حسب وقت مشوارك" title="وقت مشوارك">
            <i data-lucide="clock"></i>
          </button>
          <button type="button" class="icon-btn pod-interactive-btn pod-bell-btn" id="btn-pod-inbox-bell" aria-label="جديد اشتراكاتك" title="جديد اشتراكاتك">
            <i data-lucide="bell"></i>
            <span id="pod-bell-badge" class="pod-bell-dot ${unseenCount > 0 ? "" : "hidden"}">${unseenCount}</span>
          </button>
          <button type="button" class="icon-btn pod-interactive-btn" id="btn-pod-add-rss" aria-label="إضافة RSS أو OPML" title="RSS والإشعارات">
            <i data-lucide="rss"></i>
          </button>
        </div>
        </div>
        <p class="greeting-subtitle" data-quote-host>بث سريع، تحميل مجزّأ قابل للاستئناف، وأدوات استماع ذكية</p>
      </section>

      <!-- الشريط الأفقي «أكمل الاستماع / آخر ما استمعت إليه» -->
      ${renderRecentListeningRailHtml(ctx)}

      <!-- كبسولات البودكاست مثل الرئيسية ومكتبتي (أحمد 2026-12-22):
           صف واحد أفقي ثابت مكانه بلا sticky، التبويبات ثم الفئات بنفس
           الصف، وزر تصفية صغير بجانبه للفلاتر الثانوية في ورقة سفلية. -->
      <div class="discover-chips-bar">
        <button type="button" class="icon-btn discover-filter-btn ${podState.durationFilter !== "all" || podState.showHideCompleted || podState.showSortOrder !== "newest" ? "active" : ""}" id="btn-pod-filters" aria-label="تصفية" title="تصفية">
          <i data-lucide="sliders-horizontal"></i>
          ${podState.durationFilter !== "all" || podState.showHideCompleted || podState.showSortOrder !== "newest" ? `<span class="discover-filter-dot" aria-hidden="true"></span>` : ""}
        </button>
        <div class="chips-scroll discover-chips-row" role="tablist">
        <button type="button" class="filter-chip ${podState.activeTab === "explore" ? "active" : ""}" data-pod-tab="explore">
          <i data-lucide="compass"></i>
          <span>استكشف</span>
        </button>
        <button type="button" class="filter-chip ${podState.activeTab === "inbox" ? "active" : ""}" data-pod-tab="inbox">
          <i data-lucide="inbox"></i>
          <span>الجديد${unseenCount > 0 ? ` (${unseenCount})` : ""}</span>
        </button>
        <button type="button" class="filter-chip ${podState.activeTab === "subs" ? "active" : ""}" data-pod-tab="subs">
          <i data-lucide="heart"></i>
          <span>اشتراكاتي (${Store.podcastSubscriptions.length})</span>
        </button>
        <button type="button" class="filter-chip ${podState.activeTab === "queue" ? "active" : ""}" data-pod-tab="queue">
          <i data-lucide="list-music"></i>
          <span>التالي (${Store.podcastQueue.length})</span>
        </button>
        <button type="button" class="filter-chip ${podState.activeTab === "offline" ? "active" : ""}" data-pod-tab="offline">
          <i data-lucide="download-cloud"></i>
          <span>المحفوظات (${offlineEps.length}${Number.isFinite(maxOffline) ? `/${maxOffline}` : ""})</span>
        </button>
        ${PODCAST_CATEGORIES.map((cat) => `
        <button type="button" class="filter-chip ${podState.activeTab === "explore" && podState.activeCat === cat.id ? "active" : ""}" data-pod-cat="${cat.id}">
          <i data-lucide="${cat.icon}"></i>
          <span>${cat.label}</span>
        </button>`).join("")}
        </div>
      </div>

      <div id="podcast-tab-body"></div>
    </div>
  `;

  ctx.refreshIcons(container);

  // ربط أحداث الشريط الأفقي «أكمل الاستماع»
  container.querySelector("#btn-pod-open-history")?.addEventListener("click", () => {
    openListeningHistorySheet(ctx, () => renderPodcastHome(container, ctx));
  });

  container.querySelectorAll("[data-recent-open]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-recent-play]")) return;
      ctx.navigate(`episode/${encodeURIComponent(card.getAttribute("data-recent-open"))}`);
    });
  });

  container.querySelectorAll("[data-recent-play]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const item = recentItems[Number(btn.getAttribute("data-recent-play"))];
      if (!item) return;
      const ep = buildEpisodeFromProgress(item);
      PodcastPlayer.setPlaylistContext(recentItems.map(buildEpisodeFromProgress));
      ctx.navigate(`episode/${encodeURIComponent(ep.id)}`);
      await PodcastPlayer.playEpisode(ep, { ctx });
    });
  });

  container.querySelector("#btn-pod-commute")?.addEventListener("click", () => openCommutePickerSheet(ctx));
  container.querySelector("#btn-pod-inbox-bell")?.addEventListener("click", () => {
    haptic("light");
    podState.activeTab = "inbox";
    renderPodcastHome(container, ctx);
  });
  container.querySelector("#btn-pod-add-rss")?.addEventListener("click", () => {
    openAddRssAndOpmlSheet(ctx, () => renderPodcastHome(container, ctx));
  });

  container.querySelectorAll("[data-pod-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      podState.activeTab = btn.getAttribute("data-pod-tab");
      renderPodcastHome(container, ctx);
    });
  });

  container.querySelectorAll("[data-pod-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      podState.activeCat = btn.getAttribute("data-pod-cat");
      podState.activeTab = "explore";
      podState.searchQuery = "";
      renderPodcastHome(container, ctx);
    });
  });

  container.querySelector("#btn-pod-filters")?.addEventListener("click", () => {
    haptic("light");
    const dur = [["all", "الكل"], ["short", "أقل من 15 د"], ["medium", "15 – 45 د"], ["long", "مطوّلة (+45 د)"]];
    const slot = ctx.openSheet({
      title: "تصفية",
      icon: "sliders-horizontal",
      bodyHtml: `
        <div class="discover-filter-sheet-chips">
          ${dur.map(([id, label]) => `
            <button type="button" class="filter-chip ${podState.durationFilter === id ? "active" : ""}" data-sheet-dur="${id}">
              <span>${label}</span>
            </button>`).join("")}
          <button type="button" class="filter-chip ${podState.showHideCompleted ? "active" : ""}" data-sheet-hide-done>
            <i data-lucide="eye-off"></i><span>إخفاء المكتمل</span>
          </button>
          <button type="button" class="filter-chip ${podState.showSortOrder === "oldest" ? "active" : ""}" data-sheet-sort>
            <i data-lucide="arrow-down-wide-narrow"></i><span>${podState.showSortOrder === "newest" ? "الأحدث أولاً" : "الأقدم أولاً"}</span>
          </button>
        </div>`
    });
    if (!slot) return;
    ctx.refreshIcons(slot);
    const rerender = () => { ctx.closeSheet(); renderPodcastHome(container, ctx); };
    slot.querySelectorAll("[data-sheet-dur]").forEach((btn) => btn.addEventListener("click", () => {
      haptic("light"); podState.durationFilter = btn.getAttribute("data-sheet-dur"); rerender();
    }));
    slot.querySelector("[data-sheet-hide-done]")?.addEventListener("click", () => {
      haptic("light"); podState.showHideCompleted = !podState.showHideCompleted; rerender();
    });
    slot.querySelector("[data-sheet-sort]")?.addEventListener("click", () => {
      haptic("light"); podState.showSortOrder = podState.showSortOrder === "newest" ? "oldest" : "newest"; rerender();
    });
  });


  await renderPodcastTabBody(
    container.querySelector("#podcast-tab-body"),
    ctx,
    offlineEps,
    offlineIds,
    partialMetas,
    partialMap
  );

  bindLivePlayButtonsSync(container, ctx);

  // تحديث تلقائي لتبويب المحفوظات أو الحلقات عند تغيّر تقدم الكراتين
  if (activeHomeDownloadUnsub) downloadUiListeners.delete(activeHomeDownloadUnsub);
  activeHomeDownloadUnsub = () => {
    if (!container.isConnected) {
      downloadUiListeners.delete(activeHomeDownloadUnsub);
      return;
    }
    if (currentHashRoute() !== "podcast") return;
    if (podState.activeTab === "offline" || podState.activeTab === "inbox") {
      if (!syncDownloadUiInPlace(container)) renderPodcastHome(container, ctx);
    }
  };
  downloadUiListeners.add(activeHomeDownloadUnsub);
}

async function renderPodcastTabBody(bodySlot, ctx, offlineEps, offlineIds, partialMetas, partialMap) {
  if (!bodySlot) return;
  const appView = document.getElementById("app-view");

  // 1) تبويب صندوق «جديد اشتراكاتك» (Inbox)
  if (podState.activeTab === "inbox") {
    if (Store.podcastSubscriptions.length === 0) {
      bodySlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="inbox"></i></div>
          <h3 class="empty-state-title">صندوق الحلقات الجديدة فارغ</h3>
          <p class="empty-state-desc">اشترك في برامجك المفضلة لتصلك أحدث حلقاتها هنا تلقائياً أولاً بأول.</p>
          <button type="button" class="btn btn-primary" id="btn-inbox-go-explore">استكشف البودكاست</button>
        </div>
      `;
      ctx.refreshIcons(bodySlot);
      bodySlot.querySelector("#btn-inbox-go-explore")?.addEventListener("click", () => {
        podState.activeTab = "explore";
        renderPodcastHome(appView, ctx);
      });
      return;
    }

    if (Store.podcastInbox.length === 0) {
      bodySlot.innerHTML = `<div class="skeleton" style="height:88px;width:100%;"></div><div class="skeleton" style="height:88px;width:100%;margin-top:10px;"></div>`;
      await refreshSubscriptionsInbox({ force: false });
      if (!bodySlot.isConnected) return;
    }

    const inboxEps = Store.podcastInbox || [];
    bodySlot.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:0.9rem;">أحدث حلقات اشتراكاتك (${inboxEps.length})</strong>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm btn-ghost pod-interactive-btn" id="btn-inbox-refresh">
              <i data-lucide="refresh-cw"></i>
              <span>تحديث</span>
            </button>
            ${
              Store.podcastUnseenCount > 0
                ? `<button type="button" class="btn btn-sm btn-soft pod-interactive-btn" id="btn-inbox-mark-all">تحديد الكل كمقروء</button>`
                : ""
            }
          </div>
        </div>

        ${
          inboxEps.length === 0
            ? `<p style="font-size:0.86rem;color:var(--text-muted);text-align:center;padding:18px 0;">لا توجد حلقات جديدة حالياً.</p>`
            : `
          <div class="episodes-list">
            ${inboxEps
              .map((ep) =>
                renderEpisodeRowHtml(ep, ctx, {
                  offlineIds,
                  partialMap,
                  showPodcastTitle: true,
                  isNewBadge: Boolean(ep.isNew)
                })
              )
              .join("")}
          </div>
        `
        }
      </div>
    `;
    ctx.refreshIcons(bodySlot);
    bindEpisodesListEvents(bodySlot, inboxEps, ctx, () => renderPodcastHome(appView, ctx));

    bodySlot.querySelector("#btn-inbox-refresh")?.addEventListener("click", async () => {
      ctx.showToast("جاري فحص الحلقات الجديدة...", "default", 1600);
      await refreshSubscriptionsInbox({ force: true, notifyNew: true });
      renderPodcastHome(appView, ctx);
    });

    bodySlot.querySelector("#btn-inbox-mark-all")?.addEventListener("click", async () => {
      await markAllPodcastsSeen();
      ctx.showToast("تم تعليم جميع الحلقات كمقروءة.", "success", 1800);
      renderPodcastHome(appView, ctx);
    });
    return;
  }

  // 2) تبويب اشتراكاتي
  if (podState.activeTab === "subs") {
    const subs = Store.podcastSubscriptions;
    if (subs.length === 0) {
      bodySlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="podcast"></i></div>
          <h3 class="empty-state-title">لا توجد اشتراكات بودكاست بعد</h3>
          <p class="empty-state-desc">تصفح البرامج العربية والعالمية أو أضف رابط RSS مخصصاً لتظهر هنا ومتزامنة عبر أجهزتك.</p>
          <button type="button" class="btn btn-primary" id="btn-pod-go-explore">
            <i data-lucide="compass"></i>
            <span>استكشف البودكاست</span>
          </button>
        </div>
      `;
      ctx.refreshIcons(bodySlot);
      bodySlot.querySelector("#btn-pod-go-explore")?.addEventListener("click", () => {
        podState.activeTab = "explore";
        renderPodcastHome(appView, ctx);
      });
      return;
    }

    bodySlot.innerHTML = `
      <div class="podcasts-grid">
        ${subs.map((s) => renderPodcastCardHtml(s, ctx)).join("")}
      </div>
    `;
    ctx.refreshIcons(bodySlot);
    bindShowCardDelegates(bodySlot, subs, ctx, () => renderPodcastHome(appView, ctx));
    return;
  }

  // 3) تبويب قائمة التشغيل التالي (Up Next) مع إعادة الترتيب
  if (podState.activeTab === "queue") {
    const q = Store.podcastQueue;
    if (q.length === 0) {
      bodySlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="list-music"></i></div>
          <h3 class="empty-state-title">قائمة التشغيل التالي فارغة</h3>
          <p class="empty-state-desc">أضف أي حلقات إلى «تشغيل تالياً» لتعمل بشكل متتابع دون تدخل منك.</p>
        </div>
      `;
      ctx.refreshIcons(bodySlot);
      return;
    }

    bodySlot.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <strong style="font-size:0.92rem;">${q.length} حلقة في الانتظار</strong>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm btn-primary pod-interactive-btn" id="btn-play-queue-all">
              <i data-lucide="play"></i>
              <span>تشغيل الكل</span>
            </button>
            <button type="button" class="btn btn-sm btn-danger-soft pod-interactive-btn" id="btn-clear-pod-queue">
              <i data-lucide="trash-2"></i>
              <span>تفريغ</span>
            </button>
          </div>
        </div>
        <div class="episodes-list">
          ${q
            .map(
              (ep, idx) => `
            <article class="episode-row-card" data-queue-open="${ctx.escapeHtml(ep.id)}">
              <button type="button" class="episode-play-circle" data-queue-play="${idx}" aria-label="تشغيل الآن">
                <i data-lucide="play"></i>
              </button>
              <div class="episode-row-body">
                <h3 class="episode-row-title dir-auto">${ctx.escapeHtml(ep.title)}</h3>
                <div class="episode-row-meta">
                  <span>${ctx.escapeHtml(ep.podcastTitle || "")}</span>
                  ${ep.durationSec ? `<span>${ctx.escapeHtml(formatDurationHuman(ep.durationSec))}</span>` : ""}
                </div>
              </div>
              <div class="queue-reorder-group">
                <button type="button" class="queue-move-btn" data-q-up="${idx}" ${idx === 0 ? "disabled" : ""} aria-label="تقديم للأعلى">
                  <i data-lucide="chevron-up"></i>
                </button>
                <button type="button" class="queue-move-btn" data-q-down="${idx}" ${idx === q.length - 1 ? "disabled" : ""} aria-label="تأخير للأسفل">
                  <i data-lucide="chevron-down"></i>
                </button>
              </div>
              <button type="button" class="icon-btn" data-queue-remove="${ctx.escapeHtml(ep.id)}" aria-label="إزالة من القائمة">
                <i data-lucide="x"></i>
              </button>
            </article>
          `
            )
            .join("")}
        </div>
      </div>
    `;
    ctx.refreshIcons(bodySlot);

    bodySlot.querySelector("#btn-play-queue-all")?.addEventListener("click", async () => {
      await PodcastPlayer.playNextInQueue();
      renderPodcastHome(appView, ctx);
    });

    bodySlot.querySelector("#btn-clear-pod-queue")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const ok = await ctx.confirmAction({
        title: "تفريغ قائمة التشغيل",
        message: "هل أنت متأكد من إزالة جميع الحلقات من قائمة التشغيل التالي؟",
        confirmLabel: "تفريغ القائمة",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        await savePodcastQueue([]);
        ctx.showToast("تم تفريغ قائمة التشغيل.", "default", 2200);
        renderPodcastHome(appView, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        ctx.showToast(err?.message || "تعذر تفريغ القائمة حالياً.", "danger");
      }
    });

    bodySlot.querySelectorAll("[data-q-up]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await PodcastPlayer.moveQueueItem(Number(btn.getAttribute("data-q-up")), -1);
        renderPodcastHome(appView, ctx);
      });
    });

    bodySlot.querySelectorAll("[data-q-down]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await PodcastPlayer.moveQueueItem(Number(btn.getAttribute("data-q-down")), 1);
        renderPodcastHome(appView, ctx);
      });
    });

    bodySlot.querySelectorAll("[data-queue-play]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const target = q[Number(btn.getAttribute("data-queue-play"))];
        if (!target) return;
        await PodcastPlayer.removeFromQueue(target.id);
        await PodcastPlayer.playEpisode(target, { ctx });
        renderPodcastHome(appView, ctx);
      });
    });

    bodySlot.querySelectorAll("[data-queue-remove]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          await PodcastPlayer.removeFromQueue(btn.getAttribute("data-queue-remove"));
          ctx.showToast("تمت إزالة الحلقة من قائمة التشغيل.", "default", 2000);
          renderPodcastHome(appView, ctx);
        } catch (err) {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
          ctx.showToast(err?.message || "تعذرت الإزالة حالياً.", "danger");
        }
      });
    });

    bodySlot.querySelectorAll("[data-queue-open]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        const id = row.getAttribute("data-queue-open");
        const ep = q.find((x) => x.id === id);
        if (ep) episodeCache.set(ep.id, ep);
        ctx.navigate(`episode/${encodeURIComponent(id)}`);
      });
    });
    return;
  }

  // 4) تبويب المحفوظات أوفلاين + إدارة «الطبلية والكراتين» (التحميلات الجارية والمتوقفة)
  if (podState.activeTab === "offline") {
    const totalBytes = offlineEps.reduce((sum, e) => sum + Number(e.sizeBytes || 0), 0);

    bodySlot.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="glass-card" style="padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <div>
            <strong style="font-size:0.9rem;">الحذف التلقائي بعد الاستماع</strong>
            <small style="display:block;font-size:0.76rem;color:var(--text-muted);">يحذف الحلقة المحفوظة فور انتهائها لتوفير مساحة جهازك</small>
          </div>
          <button type="button" class="saad-switch ${Store.prefs.podcastAutoDeletePlayed ? "on" : ""}" id="sw-pod-auto-delete" aria-label="حذف تلقائي"></button>
        </div>

        ${
          partialMetas.length > 0
            ? `
          <section style="display:flex;flex-direction:column;gap:10px;">
            <div class="section-head" style="margin-bottom:0;">
              <div class="section-title-group">
                <i data-lucide="package" class="section-title-icon"></i>
                <h2 class="section-title">تحميلات مجزّأة قابلة للاستئناف (${partialMetas.length})</h2>
              </div>
            </div>
            ${partialMetas
              .map((meta) => {
                const live = activeDownloadControllers.get(meta.episodeId);
                const isRunning = Boolean(live && !live.paused);
                const doneBytes = live ? live.downloadedBytes : Number(meta.downloadedBytes || 0);
                const total = Math.max(1, Number(meta.totalBytes || 1));
                const pct = live ? live.pct : Math.min(99, Math.round((doneBytes / total) * 100));
                const doneChunks = live ? live.completedChunks : Number(meta.completedChunks || 0);
                const speedTxt = live && live.speedBps > 0 ? ` • ${formatSpeedHuman(live.speedBps)}` : "";
                return `
                  <article class="chunk-task-card">
                    <div class="chunk-task-head">
                      <div style="min-width:0;flex:1;">
                        <strong class="dir-auto" style="font-size:0.88rem;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                          ${ctx.escapeHtml(meta.title)}
                        </strong>
                        <small style="color:var(--text-muted);font-size:0.75rem;">${ctx.escapeHtml(meta.podcastTitle || "")}</small>
                      </div>
                      <span class="stat-pill ${isRunning ? "" : "neutral"}">${isRunning ? `${pct}%` : `متوقف ${pct}%`}</span>
                    </div>
                    <div class="chunk-bars-strip">
                      <div class="chunk-bars-fill" style="width:${pct}%"></div>
                    </div>
                    <div class="chunk-task-stats">
                      <span>${doneChunks} / ${meta.totalChunks || "?"} جزء • ${formatBytes(doneBytes)} من ${formatBytes(meta.totalBytes)}${speedTxt}</span>
                      <div style="display:inline-flex;gap:6px;">
                        <button type="button" class="btn btn-sm ${isRunning ? "btn-soft" : "btn-primary"} pod-interactive-btn" data-chunk-toggle="${ctx.escapeHtml(meta.episodeId)}">
                          <i data-lucide="${isRunning ? "pause" : "play"}"></i>
                          <span>${isRunning ? "إيقاف مؤقت" : "استكمال"}</span>
                        </button>
                        <button type="button" class="icon-btn" data-chunk-cancel="${ctx.escapeHtml(meta.episodeId)}" aria-label="إلغاء التحميل">
                          <i data-lucide="x"></i>
                        </button>
                      </div>
                    </div>
                  </article>
                `;
              })
              .join("")}
          </section>
        `
            : ""
        }

        ${
          offlineEps.length === 0 && partialMetas.length === 0
            ? `
          <div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="download-cloud"></i></div>
            <h3 class="empty-state-title">لا توجد حلقات محفوظة أوفلاين</h3>
            <p class="empty-state-desc">نزّل حلقاتك المفضلة بنظام الأجزاء القابل للاستئناف لتستمع في البر أو السفر بدون إنترنت.</p>
          </div>
        `
            : offlineEps.length > 0
            ? `
          <div style="font-size:0.82rem;color:var(--text-muted);">
            المساحة المكتملة أوفلاين: <strong>${formatBytes(totalBytes)}</strong>
          </div>
          <div class="episodes-list">
            ${offlineEps
              .map((oe) => {
                const epObj = {
                  id: oe.episodeId,
                  podcastId: oe.podcastId,
                  title: oe.title,
                  podcastTitle: oe.podcastTitle,
                  artwork: oe.artwork,
                  durationSec: oe.durationSec,
                  sizeBytes: oe.sizeBytes
                };
                episodeCache.set(epObj.id, { ...(episodeCache.get(epObj.id) || {}), ...epObj });
                const isThis = PodcastPlayer.currentEpisode?.id === oe.episodeId;
                const isPlay = isThis && PodcastPlayer.isPlaying && !PodcastPlayer.isBuffering;

                return `
                  <article class="episode-row-card ${isThis ? "is-playing-now" : ""}" data-live-card-id="${ctx.escapeHtml(oe.episodeId)}" data-off-ep="${ctx.escapeHtml(oe.episodeId)}">
                    <button
                      type="button"
                      class="episode-play-circle ${isPlay ? "active" : ""}"
                      data-live-play-id="${ctx.escapeHtml(oe.episodeId)}"
                      data-off-play="${ctx.escapeHtml(oe.episodeId)}"
                      aria-label="تشغيل أوفلاين"
                    >
                      ${isPlay ? renderWaveBarsHtml({ size: "sm" }) : `<i data-lucide="play"></i>`}
                    </button>
                    <div class="episode-row-body">
                      <h3 class="episode-row-title dir-auto">${ctx.escapeHtml(oe.title)}</h3>
                      <div class="episode-row-meta">
                        <span>${ctx.escapeHtml(oe.podcastTitle || "بودكاست")}</span>
                        <span>${formatBytes(oe.sizeBytes)}</span>
                        ${oe.durationSec ? `<span>${formatDurationHuman(oe.durationSec)}</span>` : ""}
                      </div>
                    </div>
                    <button type="button" class="icon-btn" data-off-del="${ctx.escapeHtml(oe.episodeId)}" aria-label="حذف">
                      <i data-lucide="trash-2"></i>
                    </button>
                  </article>
                `;
              })
              .join("")}
          </div>
        `
            : ""
        }
      </div>
    `;
    ctx.refreshIcons(bodySlot);

    bodySlot.querySelector("#sw-pod-auto-delete")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const next = !Store.prefs.podcastAutoDeletePlayed;
      await updatePreferences({ podcastAutoDeletePlayed: next });
      btn.classList.toggle("on", next);
      haptic("light");
    });

    bodySlot.querySelectorAll("[data-chunk-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const epId = btn.getAttribute("data-chunk-toggle");
        const meta = partialMap.get(epId);
        if (!meta) return;
        startOrResumeChunkedDownload(
          {
            id: meta.episodeId,
            podcastId: meta.podcastId,
            title: meta.title,
            podcastTitle: meta.podcastTitle,
            artwork: meta.artwork,
            audioUrl: meta.audioUrl,
            durationSec: meta.durationSec,
            sizeBytes: meta.totalBytes
          },
          ctx
        );
      });
    });

    bodySlot.querySelectorAll("[data-chunk-cancel]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const epId = btn.getAttribute("data-chunk-cancel");
        const ok = await ctx.confirmAction({
          title: "إلغاء التحميل المجزّأ",
          message: "هل تريد إلغاء تحميل هذه الحلقة وحذف الأجزاء المحفوظة منها؟",
          confirmLabel: "نعم، ألغِ التحميل",
          cancelLabel: "إبقاء",
          danger: true,
          icon: "trash-2"
        });
        if (!ok) return;
        await cancelEpisodeDownload(epId, ctx);
        renderPodcastHome(appView, ctx);
      });
    });

    bodySlot.querySelectorAll("[data-off-play]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const ep = episodeCache.get(btn.getAttribute("data-off-play"));
        if (ep) await PodcastPlayer.playEpisode(ep, { ctx });
      });
    });

    bodySlot.querySelectorAll("[data-off-del]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute("data-off-del");
        const rec = offlineEps.find((x) => x.episodeId === id);
        if (!rec) return;
        const ok = await ctx.confirmAction({
          title: "حذف الحلقة المحفوظة",
          message: `هل أنت متأكد من حذف «${rec.title}» (${formatBytes(rec.sizeBytes)}) من جهازك؟`,
          confirmLabel: "نعم، احذف",
          cancelLabel: "إلغاء",
          danger: true,
          icon: "trash-2"
        });
        if (!ok) return;
        await LocalVault.deleteOfflineEpisode(id);
        ctx.showToast("تم حذف الحلقة من جهازك.", "default");
        renderPodcastHome(appView, ctx);
      });
    });

    bodySlot.querySelectorAll("[data-off-ep]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        ctx.navigate(`episode/${encodeURIComponent(row.getAttribute("data-off-ep"))}`);
      });
    });
    return;
  }

  // 5) تبويب استكشف (نتائج البحث أو التصنيفات العربية والعالمية الحية)
  if (podState.searching) {
    bodySlot.innerHTML = ctx.renderSkeletonGrid(4);
    return;
  }

  if (podState.searchQuery) {
    if (podState.searchResults.length === 0) {
      bodySlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="search-x"></i></div>
          <h3 class="empty-state-title">لم نعثر على برامج مطابقة</h3>
          <p class="empty-state-desc">جرّب اسماً آخر أو أضف رابط RSS للبرنامج مباشرة عبر الأيقونة في الأعلى.</p>
        </div>
      `;
      ctx.refreshIcons(bodySlot);
      return;
    }

    bodySlot.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="search" class="section-title-icon"></i>
            <h2 class="section-title">نتائج البحث (${podState.searchResults.length})</h2>
          </div>
        </div>
        <div class="podcasts-grid">
          ${podState.searchResults.map((s) => renderPodcastCardHtml(s, ctx)).join("")}
        </div>
      </div>
    `;
    ctx.refreshIcons(bodySlot);
    bindShowCardDelegates(bodySlot, podState.searchResults, ctx, () => renderPodcastHome(appView, ctx));
    return;
  }

  bodySlot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div id="pod-trending"></div>
      <div id="pod-audiobooks"></div>
      <div id="pod-cat-results">${ctx.renderSkeletonGrid(4)}</div>
    </div>
  `;
  ctx.refreshIcons(bodySlot);

  /* رف كتب صوتية بارزة (أحمد 2026-12-22) في تبويب البودكاست */
  if (podState.activeCat !== "audiobooks") {
    fetchAudiobookShows().then((shows) => {
      const slot = bodySlot.querySelector("#pod-audiobooks");
      const items = shows.slice(0, 6);
      if (!slot?.isConnected || items.length < 4) return;
      slot.innerHTML = `<div class="section-head" style="margin-bottom:8px;"><div class="section-title-group"><i data-lucide="headphones" class="section-title-icon"></i><h2 class="section-title">كتب صوتية بارزة</h2></div></div><div class="podcasts-grid">${items.map((g) => renderPodcastCardHtml(g, ctx)).join("")}</div>`;
      ctx.refreshIcons(slot);
      bindShowCardDelegates(slot, items, ctx, () => renderPodcastHome(appView, ctx));
    }).catch(() => {});
  }

  // Ext-02 trending via bridge (hidden quietly until keys configured)
  trendingViaBridge(BRIDGE_ORIGIN, { lang: (window.SaadI18n?.lang?.() || "ar"), max: 12 }).then((shows) => {
    const slot = bodySlot.querySelector("#pod-trending");
    if (!slot?.isConnected || !shows.length) return;
    shows.forEach((g) => showCache.set(g.id, g));
    slot.innerHTML = `<div class="section-head" style="margin-bottom:8px;"><div class="section-title-group"><i data-lucide="flame" class="section-title-icon"></i><h2 class="section-title">الرائج الآن</h2></div></div><div class="podcasts-grid">${shows.map((g) => renderPodcastCardHtml(g, ctx)).join("")}</div>`;
    ctx.refreshIcons(slot);
    bindShowCardDelegates(slot, shows, ctx, () => renderPodcastHome(appView, ctx));
  }).catch(() => {});
  const catObj = PODCAST_CATEGORIES.find((c) => c.id === podState.activeCat) || PODCAST_CATEGORIES[0];
  const gridSlot = bodySlot.querySelector("#pod-cat-results");

  try {
    let shows = categoryCache.get(catObj.id);
    if (!shows) {
      shows = catObj.id === "audiobooks"
        ? (await fetchAudiobookShows()).slice(0, 24)
        : await searchPodcastsLive(catObj.term, { country: catObj.country, limit: 20 });
      categoryCache.set(catObj.id, shows);
    }

    if (!gridSlot.isConnected) return;

    if (shows.length === 0) {
      gridSlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="podcast"></i></div>
          <h3 class="empty-state-title">لا تتوفر نتائج لهذا التصنيف حالياً</h3>
          <p class="empty-state-desc">جرّب البحث المباشر عن اسم البرنامج الذي تتابعه.</p>
        </div>
      `;
      ctx.refreshIcons(gridSlot);
      return;
    }

    const taste = PreferencesEngine.getActiveTasteProfile(Store.books || []);
    const allCachedShows = Array.from(
      new Map([...shows, ...Array.from(categoryCache.values()).flat()].map((s) => [String(s.id), s])).values()
    );
    const rankedShows = taste.active && taste.hasSignals && !podState.searchQuery
      ? PreferencesEngine.rankPodcastShows(allCachedShows, taste, {
          subscriptions: Store.podcastSubscriptions || [],
          limit: 6,
          exploreEvery: 4
        })
      : [];
    const suggestedHtml = rankedShows.length > 0
      ? `
        <section style="display:flex;flex-direction:column;gap:10px;margin-bottom:6px;">
          <div class="section-head" style="margin-bottom:0;">
            <div class="section-title-group">
              <i data-lucide="sparkles" class="section-title-icon"></i>
              <h2 class="section-title">${ctx.escapeHtml(PreferencesEngine.tr("prefs.podcast_suggested"))}</h2>
            </div>
          </div>
          <div class="podcasts-grid">
            ${rankedShows.map((item) => {
              const label = item.reason?.label || "";
              const card = renderPodcastCardHtml(item.show, ctx);
              if (!label) return card;
              return `<div style="display:flex;flex-direction:column;gap:4px;">${card}<span class="stat-pill neutral" style="width:fit-content;font-size:0.68rem;padding:2px 8px;">${ctx.escapeHtml(label)}</span></div>`;
            }).join("")}
          </div>
        </section>
      `
      : "";

    gridSlot.innerHTML = `
      ${suggestedHtml}
      <div class="podcasts-grid">
        ${shows.map((s) => renderPodcastCardHtml(s, ctx)).join("")}
      </div>
    `;
    ctx.refreshIcons(gridSlot);
    bindShowCardDelegates(gridSlot, allCachedShows, ctx, () => renderPodcastHome(appView, ctx));
  } catch (_) {
    if (!gridSlot.isConnected) return;
    gridSlot.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="wifi-off"></i></div>
        <h3 class="empty-state-title">تعذر تحميل دليل البودكاست</h3>
        <p class="empty-state-desc">تحقق من اتصالك بالإنترنت أو افتح تبويب «المحفوظات» للاستماع أوفلاين.</p>
      </div>
    `;
    ctx.refreshIcons(gridSlot);
  }
}

/* ============================================================================
 * 10. صفحة البرنامج المستقلة (#podcast/:id)
 *     بحث داخلي في الحلقات + عكس الترتيب + إخفاء المكتمل + إعدادات تخطي المقدمة والسرعة
 * ========================================================================== */

let activeShowDownloadUnsub = null;

export async function renderShowDetail(container, ctx, podcastId) {
  PodcastPlayer.bindContext(ctx);
  podState.showSearchQuery = "";

  ctx.setContextualDock([
    { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("podcast") }
  ]);

  // الهيكل العظمي عند أول فتح فقط؛ إعادة الرسم لنفس البرنامج تبقي المحتوى
  // ظاهراً حتى يجهز الجديد فلا تومض الصفحة بين هيكل ومحتوى.
  if (container.dataset.paintedShowId !== String(podcastId)) {
  container.innerHTML = `
    <div class="page-stack">
      <div class="glass-card" style="padding:20px;display:flex;flex-direction:column;gap:12px;">
        <div class="skeleton" style="height:140px;width:140px;border-radius:20px;margin:0 auto;"></div>
        <div class="skeleton" style="height:22px;width:65%;margin:0 auto;"></div>
        <div class="skeleton" style="height:15px;width:45%;margin:0 auto;"></div>
      </div>
      <div class="skeleton" style="height:90px;width:100%;"></div>
      <div class="skeleton" style="height:90px;width:100%;"></div>
    </div>
  `;
  }

  const baseShow = await lookupPodcastById(podcastId);
  if (!baseShow) {
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="podcast"></i></div>
        <h2 class="empty-state-title">البرنامج غير متوفر</h2>
        <p class="empty-state-desc">تعذر العثور على بيانات هذا البودكاست حالياً.</p>
        <button type="button" class="btn btn-primary" id="btn-show-back">العودة للبودكاست</button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-show-back")?.addEventListener("click", () => ctx.navigate("podcast"));
    return;
  }

  let show = baseShow;
  let episodes = [];
  let feedError = "";

  try {
    const feed = await fetchShowFeed(baseShow);
    show = feed.show;
    episodes = feed.episodes;
    if (episodes[0]?.pubDateMs) {
      markPodcastSeen(show.id, episodes[0].pubDateMs).catch(() => {});
    }
  } catch (err) {
    feedError = err?.message || "تعذر جلب الحلقات من خلاصة البرنامج.";
  }

  const paintShow = async () => {
    if (!container.isConnected) return;
    const isSub = Store.podcastSubscriptions.some((p) => String(p.id) === String(show.id));
    const [offlineEps, partialMetas] = await Promise.all([
      LocalVault.listOfflineEpisodes().catch(() => []),
      LocalVault.listDownloadMetas().catch(() => [])
    ]);
    const offlineIds = new Set(offlineEps.map((e) => e.episodeId));
    const partialMap = new Map(partialMetas.map((m) => [m.episodeId, m]));
    const showCfg = getPodcastShowSettings(show.id);

    const qNorm = normalizeArabic(podState.showSearchQuery);
    const searchRankedIds = qNorm
      ? new Map(
          rankSearchItems(
            episodes.map((ep) => ({
              id: ep.id,
              title: ep.title,
              subtitle: ep.podcastTitle || "",
              keywords: ep.description || "",
              popularity: Number(ep.pubDateMs || 0) / 1e12
            })),
            podState.showSearchQuery,
            { limit: episodes.length }
          ).map(({ item, score }) => [item.id, score])
        )
      : null;
    let filteredEpisodes = episodes.filter((ep) => {
      if (podState.showHideCompleted && Store.podcastProgress[ep.id]?.completed) return false;
      if (searchRankedIds && !searchRankedIds.has(ep.id)) return false;

      const m = Number(ep.durationSec || 0) / 60;
      if (podState.durationFilter === "short") return m > 0 && m <= 15;
      if (podState.durationFilter === "medium") return m > 15 && m <= 45;
      if (podState.durationFilter === "long") return m > 45;
      return true;
    });

    if (searchRankedIds) {
      filteredEpisodes = [...filteredEpisodes].sort(
        (a, b) => (searchRankedIds.get(b.id) || 0) - (searchRankedIds.get(a.id) || 0)
      );
    } else if (podState.showSortOrder === "oldest") {
      filteredEpisodes = [...filteredEpisodes].reverse();
    }

    const toggleSubHandler = async () => {
      if (isSub) {
        const ok = await ctx.confirmAction({
          title: "إلغاء الاشتراك",
          message: `هل تريد إلغاء اشتراكك في بودكاست «${show.title}»؟`,
          confirmLabel: "إلغاء الاشتراك",
          cancelLabel: "إبقاء",
          danger: true,
          icon: "bell-off"
        });
        if (!ok) return;
      }
      haptic("light");
      const added = await togglePodcastSubscription(show);
      ctx.showToast(added ? `تم الاشتراك في «${show.title}».` : `تم إلغاء الاشتراك في «${show.title}».`, "success", 2000);
      paintShow();
    };

    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", onClick: () => ctx.goBack("podcast") },
      {
        id: "play_latest",
        icon: "play",
        label: "أحدث حلقة",
        showLabel: true,
        tone: "primary",
        onClick: () => {
          if (episodes[0]) PodcastPlayer.playEpisode(episodes[0], { ctx });
          else ctx.showToast("لا توجد حلقات متاحة للتشغيل.", "warning");
        }
      },
      {
        id: "sub",
        icon: isSub ? "check" : "plus",
        label: isSub ? "مشترك" : "اشتراك",
        tone: isSub ? "dark" : "",
        onClick: toggleSubHandler
      },
      {
        id: "share",
        icon: "share-2",
        label: "مشاركة",
        onClick: async () => {
          const res = await ShareBridge.shareLink({
            title: show.title,
            text: `استمع إلى بودكاست «${show.title}» عبر تطبيق SAAD`,
            url: saadShareUrl(`podcast/${encodeURIComponent(show.id)}`)
          });
          if (res.method === "clipboard") ctx.showToast("تم نسخ رابط البودكاست.", "success");
          else if (res.method === "none") ctx.showToast("تعذرت المشاركة على هذا الجهاز حالياً.", "danger");
        }
      }
    ]);

    container.innerHTML = `
      <div class="page-stack">
        <section class="podcast-show-hero">
          <div class="podcast-show-backdrop">
            <div class="podcast-show-head-row">
              <div class="podcast-show-art-lg">
                ${
                  show.artwork
                    ? `<img src="${ctx.escapeHtml(show.artwork)}" alt="${ctx.escapeHtml(show.title)}" decoding="async" />`
                    : `<div class="podcast-art-fallback"><i data-lucide="podcast"></i></div>`
                }
              </div>
              <div class="podcast-show-meta">
                ${show.genre ? `<span class="stat-pill" style="align-self:center;">${ctx.escapeHtml(show.genre)}</span>` : ""}
                <h1 class="dir-auto" style="font-size:1.35rem;">${ctx.escapeHtml(show.title)}</h1>
                ${show.author ? `<span style="font-size:0.88rem;color:var(--text-secondary);">${ctx.escapeHtml(show.author)}</span>` : ""}
                <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:4px;">
                  <button type="button" class="btn ${isSub ? "btn-soft" : "btn-primary"} btn-sm pod-interactive-btn" id="btn-show-sub">
                    <i data-lucide="${isSub ? "check" : "plus"}"></i>
                    <span>${isSub ? "مشترك بالبرنامج" : "اشتراك بالبرنامج"}</span>
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm pod-interactive-btn" id="btn-show-settings">
                    <i data-lucide="sliders-horizontal"></i>
                    <span>${showCfg.skipIntroSec > 0 || showCfg.speed ? "مخصّص" : "تخصيص"}</span>
                  </button>
                  <span class="stat-pill neutral">${episodes.length} حلقة</span>
                  ${distributionLinks(show).map(l=>`<button type="button" class="btn btn-ghost btn-sm pod-interactive-btn" data-dist="${l.id}"><i data-lucide="external-link"></i><span>${l.label}</span></button>`).join("")}
                </div>
              </div>
            </div>

            ${show.description ? `<p class="podcast-show-desc dir-auto">${ctx.escapeHtml(show.description)}</p>` : ""}
          </div>
        </section>

        <!-- شريط البحث الداخلي وأدوات الفرز داخل البرنامج -->
        <div class="show-tools-row">
          <div class="podcast-search-bar" style="flex:1;min-width:190px;padding:6px 12px;">
            <i data-lucide="search" style="width:16px;height:16px;color:var(--text-muted);"></i>
            <input
              type="search"
              id="input-show-ep-search"
              placeholder="ابحث داخل حلقات البرنامج..."
              value="${ctx.escapeHtml(podState.showSearchQuery)}"
              dir="auto"
            />
          </div>
          <button type="button" class="icon-btn pod-interactive-btn" id="btn-show-sort" aria-label="عكس الترتيب" title="${podState.showSortOrder === "newest" ? "الأحدث أولاً" : "الأقدم أولاً"}">
            <i data-lucide="${podState.showSortOrder === "newest" ? "arrow-down-wide-narrow" : "arrow-up-narrow-wide"}"></i>
          </button>
          <button type="button" class="icon-btn pod-interactive-btn ${podState.showHideCompleted ? "active" : ""}" id="btn-show-hide-done" aria-label="إخفاء المكتمل" title="إخفاء الحلقات المكتملة">
            <i data-lucide="eye-off"></i>
          </button>
        </div>

        <!-- فلاتر مدة الحلقات -->
        <div class="chips-scroll" style="padding:0;">
          <button type="button" class="filter-chip chip-compact ${podState.durationFilter === "all" ? "active" : ""}" data-dur-filter="all">الكل (${filteredEpisodes.length})</button>
          <button type="button" class="filter-chip chip-compact ${podState.durationFilter === "short" ? "active" : ""}" data-dur-filter="short">أقل من 15 د</button>
          <button type="button" class="filter-chip chip-compact ${podState.durationFilter === "medium" ? "active" : ""}" data-dur-filter="medium">15 – 45 د</button>
          <button type="button" class="filter-chip chip-compact ${podState.durationFilter === "long" ? "active" : ""}" data-dur-filter="long">مطوّلة (+45 د)</button>
        </div>

        ${
          feedError
            ? `
          <div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="alert-circle"></i></div>
            <h3 class="empty-state-title">تعذر جلب الحلقات</h3>
            <p class="empty-state-desc">${ctx.escapeHtml(feedError)}</p>
          </div>
        `
            : filteredEpisodes.length === 0
            ? `
          <div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="filter-x"></i></div>
            <h3 class="empty-state-title">لا توجد حلقات مطابقة</h3>
            <p class="empty-state-desc">جرّب مسح البحث أو اختيار «الكل» لعرض جميع حلقات البرنامج.</p>
          </div>
        `
            : `
          <div class="episodes-list" id="show-episodes-list">
            ${filteredEpisodes.map((ep) => renderEpisodeRowHtml(ep, ctx, { offlineIds, partialMap })).join("")}
          </div>
        `
        }

        ${renderCategoryRecsHtml({
          anchorText: showAnchorText(show),
          anchorLabel: show.genre || "",
          booksTitle: "كتب الدار من نفس الفئة",
          podsTitle: "برامج مشابهة",
          excludeShowIds: [show.id],
          includeEpisodes: false,
          podsFirst: true,
          bookLimit: 6,
          podLimit: 6,
          ctx
        })}
      </div>
    `;

    ctx.refreshIcons(container);
    bindCategoryRecs(container, ctx);

    container.querySelector("#btn-show-sub")?.addEventListener("click", toggleSubHandler);
    container.querySelectorAll("[data-dist]").forEach(b=>b.addEventListener("click",()=>{const l=distributionLinks(show).find(x=>x.id===b.dataset.dist);if(l)window.open(l.url,"_blank","noopener")}));
    container.querySelector("#btn-show-settings")?.addEventListener("click", () => openShowSettingsSheet(show, ctx));

    const epSearchInput = container.querySelector("#input-show-ep-search");
    epSearchInput?.addEventListener("input", () => {
      podState.showSearchQuery = epSearchInput.value;
      const caret = epSearchInput.selectionStart;
      clearTimeout(epSearchInput._paintTimer);
      epSearchInput._paintTimer = setTimeout(async () => {
        await paintShow();
        const nextInput = container.querySelector("#input-show-ep-search");
        if (nextInput && currentHashRoute() === "podcast") {
          nextInput.focus();
          try { nextInput.setSelectionRange(caret, caret); } catch (_) {}
        }
      }, 250);
    });

    container.querySelector("#btn-show-sort")?.addEventListener("click", () => {
      haptic("light");
      podState.showSortOrder = podState.showSortOrder === "newest" ? "oldest" : "newest";
      paintShow();
    });

    container.querySelector("#btn-show-hide-done")?.addEventListener("click", () => {
      haptic("light");
      podState.showHideCompleted = !podState.showHideCompleted;
      paintShow();
    });

    container.querySelectorAll("[data-dur-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("light");
        podState.durationFilter = btn.getAttribute("data-dur-filter");
        paintShow();
      });
    });

    container.dataset.paintedShowId = String(show.id);
    bindEpisodesListEvents(container, filteredEpisodes, ctx, paintShow);
    bindLivePlayButtonsSync(container, ctx);
  };

  if (activeShowDownloadUnsub) downloadUiListeners.delete(activeShowDownloadUnsub);
  activeShowDownloadUnsub = () => {
    if (!container.isConnected || currentHashRoute() !== "podcast") {
      downloadUiListeners.delete(activeShowDownloadUnsub);
      return;
    }
    if (!syncDownloadUiInPlace(container)) paintShow();
  };
  downloadUiListeners.add(activeShowDownloadUnsub);

  await paintShow();
}

function bindEpisodesListEvents(container, episodes, ctx, onRefresh) {
  const byId = new Map(episodes.map((e) => [e.id, e]));

  container.querySelectorAll("[data-open-ep]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      haptic("light");
      PodcastPlayer.setPlaylistContext(episodes);
      ctx.navigate(`episode/${encodeURIComponent(row.getAttribute("data-open-ep"))}`);
    });
  });

  container.querySelectorAll("[data-play-ep]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const ep = byId.get(btn.getAttribute("data-play-ep"));
      if (!ep) return;
      PodcastPlayer.setPlaylistContext(episodes);
      await PodcastPlayer.playEpisode(ep, { ctx });
    });
  });

  container.querySelectorAll("[data-queue-ep]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const ep = byId.get(btn.getAttribute("data-queue-ep"));
      if (!ep) return;
      const inQueue = Store.podcastQueue.some((q) => q.id === ep.id);
      if (inQueue) {
        await PodcastPlayer.removeFromQueue(ep.id);
        ctx.showToast("أُزيلت الحلقة من قائمة التشغيل.", "default", 1800);
      } else {
        await PodcastPlayer.enqueueEnd(ep);
      }
      onRefresh?.();
    });
  });

  container.querySelectorAll("[data-ep-dl]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const ep = byId.get(btn.getAttribute("data-ep-dl"));
      if (!ep) return;
      handleToggleEpisodeOffline(ep, ctx);
    });
  });
}

/* ============================================================================
 * 11. صفحة تشغيل الحلقة الكاملة (#episode/:id) — استوديو تشغيل واسع (لا منبثق!)
 *     تشغيل/إيقاف/استئناف + تقديم/ترجيع + شريط تقدم قابل للسحب + سرعة حقيقية +
 *     تنزيل مع حالة + قائمة تشغيل/التالي/السابق + اشتراك + فصول زمنية + حالات خطأ
 * ========================================================================== */

async function resolveEpisodeById(episodeId) {
  if (episodeCache.has(episodeId)) return episodeCache.get(episodeId);
  if (PodcastPlayer.currentEpisode?.id === episodeId) return PodcastPlayer.currentEpisode;

  const fromInbox = (Store.podcastInbox || []).find((e) => e.id === episodeId);
  if (fromInbox) return fromInbox;

  const fromQ = Store.podcastQueue.find((e) => e.id === episodeId);
  if (fromQ) return fromQ;

  const fromProg = Store.podcastProgress[episodeId];
  const fromOff = await LocalVault.getOfflineEpisodeMeta(episodeId).catch(() => null);

  if (fromProg?.feedUrl || fromProg?.podcastId) {
    try {
      const show = fromProg.feedUrl
        ? {
            id: fromProg.podcastId || stableHashId("rss", fromProg.feedUrl),
            feedUrl: fromProg.feedUrl,
            title: fromProg.podcastTitle,
            artwork: fromProg.artwork
          }
        : await lookupPodcastById(fromProg.podcastId);
      if (show?.feedUrl) {
        const feed = await fetchShowFeed(show);
        const match = feed.episodes.find((e) => e.id === episodeId);
        if (match) return match;
      }
    } catch (_) {}
  }

  if (fromProg || fromOff) {
    return {
      id: episodeId,
      podcastId: fromProg?.podcastId || fromOff?.podcastId || "",
      podcastTitle: fromProg?.podcastTitle || fromOff?.podcastTitle || "بودكاست",
      title: fromProg?.episodeTitle || fromOff?.title || "حلقة بودكاست",
      artwork: fromProg?.artwork || fromOff?.artwork || "",
      audioUrl: fromProg?.audioUrl || "",
      feedUrl: fromProg?.feedUrl || "",
      durationSec: fromProg?.duration || fromOff?.durationSec || 0,
      sizeBytes: fromOff?.sizeBytes || 0,
      description: "",
      timestamps: []
    };
  }

  return null;
}

let activeEpDownloadUnsub = null;
function currentHashRoute() {
  return String(window.location.hash || "").replace(/^#\/?/, "").split(/[/?]/)[0];
}
let activeEpPlayerUnsub = null;

async function saveOfflineEpisodeToDevice(ep, ctx) {
  const off = await LocalVault.getOfflineEpisode(ep.id).catch(() => null);
  if (off?.blob) {
    const url = URL.createObjectURL(off.blob);
    const a = document.createElement("a");
    const safeName = String(ep.title || "episode").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
    a.href = url;
    a.download = `${safeName}.${String(off.blob.type || "").includes("mp4") || String(off.blob.type || "").includes("m4a") ? "m4a" : "mp3"}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    ctx.showToast("تم بدء حفظ الملف الصوتي على جهازك.", "success", 2200);
    return;
  }
  if (ep.audioUrl) {
    const a = document.createElement("a");
    a.href = buildBridgeAudioUrl(ep.audioUrl);
    a.download = "";
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    ctx.showToast("تم فتح رابط التنزيل المباشر للحلقة.", "default", 2200);
    return;
  }
  ctx.showToast("لا توجد نسخة محفوظة ولا رابط مباشر لهذه الحلقة.", "warning", 2400);
}

export async function renderEpisodeDetail(container, ctx, episodeId, params) {
  PodcastPlayer.bindContext(ctx);
  activeEpPlayerUnsub?.();
  activeEpPlayerUnsub = null;
  PodcastPlayer.stopLiveWaveLoop();

  const ep = await resolveEpisodeById(episodeId);
  if (!ep) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("podcast") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="podcast"></i></div>
        <h2 class="empty-state-title">الحلقة غير متوفرة</h2>
        <p class="empty-state-desc">افتح البرنامج من دليل البودكاست لعرض أحدث الحلقات.</p>
        <button type="button" class="btn btn-primary" id="btn-ep-back-home">العودة للبودكاست</button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-ep-back-home")?.addEventListener("click", () => ctx.navigate("podcast"));
    return;
  }

  const jumpSecParam = params?.get("t") ? Number(params.get("t")) : null;
  if (Number.isFinite(jumpSecParam) && jumpSecParam > 0) {
    PodcastPlayer.playEpisode(ep, { startTime: jumpSecParam, ctx });
  }

  // إن كان للبرنامج حلقات مخزّنة في الكاش ولم تُضبط قائمة التشغيل بعد، نمررها للتحكم بالسابق/التالي
  if (ep.feedUrl && feedCache.has(ep.feedUrl) && !PodcastPlayer.playlistContext.some((x) => x.id === ep.id)) {
    PodcastPlayer.setPlaylistContext(feedCache.get(ep.feedUrl).episodes || []);
  }

  const cdRadius = 100;
  const cdCirc = 2 * Math.PI * cdRadius;

  // شريط التحكم السفلي يتزامن مع حالة المشغّل لحظياً؛ كان يُرسم مرة
  // واحدة فيبقى «جاري التحميل» عالقاً رغم توقف الحلقة.
  let lastDockSig = "";
  const applyEpisodeDock = (buff, playing, cur) => {
    const sig = `${buff}|${playing}|${cur > 2}`;
    if (sig === lastDockSig) return;
    lastDockSig = sig;
    ctx.setContextualDock([
      {
        id: "back",
        icon: "arrow-right",
        label: "رجوع",
        onClick: () => ctx.goBack(ep.podcastId ? `podcast/${ep.podcastId}` : "podcast")
      },
      {
        id: "play",
        icon: (buff || playing) ? "pause" : "play",
        label: buff ? "جاري التحميل..." : playing ? "إيقاف مؤقت" : cur > 2 ? "استكمال" : "تشغيل",
        showLabel: true,
        tone: "primary",
        onClick: async () => {
          await PodcastPlayer.playEpisode(ep, { ctx });
        }
      },
      {
        id: "stop",
        icon: "square",
        label: "إيقاف",
        onClick: () => {
          if (PodcastPlayer.currentEpisode?.id === ep.id) {
            PodcastPlayer.stopAndDismiss();
            ctx.showToast("تم إيقاف التشغيل وحفظ موضعك.", "default", 2000);
            lastDockSig = "";
            applyEpisodeDock(false, false, PodcastPlayer.currentTime || cur);
          } else {
            ctx.goBack("podcast");
          }
        }
      }
    ]);
  };

  const paintEpisode = async () => {
    if (!container.isConnected) return;
    activeEpPlayerUnsub?.();
    activeEpPlayerUnsub = null;
    PodcastPlayer.stopLiveWaveLoop();

    const st = PodcastPlayer.getState();
    const isThis = st.episode?.id === ep.id;
    const isBuff = isThis && st.isBuffering;
    const isPlayingThis = isThis && st.isPlaying && !isBuff;
    const epErr = isThis ? st.lastError : "";
    const dlErr = downloadErrors.get(ep.id) || "";
    const prog = Store.podcastProgress[ep.id];
    const displayDur = isThis ? st.duration : Number(ep.durationSec || prog?.duration || 0);
    const displayCur = isThis
      ? st.currentTime
      : prog && !prog.completed
      ? Number(prog.currentTime || 0)
      : 0;
    const displayPct = displayDur > 0 ? Math.min(100, Math.max(0, (displayCur / displayDur) * 100)) : 0;
    const displayBufPct = isThis ? st.bufferedPercent : 0;
    const curSpeed = isThis ? st.speed : PodcastPlayer.getEffectiveSpeed();
    const backSec = Number(Store.prefs.podcastSkipBackSec || 15);
    const fwdSec = Number(Store.prefs.podcastSkipFwdSec || 30);

    const [offlineCopy, partialMeta] = await Promise.all([
      LocalVault.getOfflineEpisodeMeta(ep.id).catch(() => null),
      LocalVault.getDownloadMeta(ep.id).catch(() => null)
    ]);
    const liveDl = activeDownloadControllers.get(ep.id);
    const inQueue = Store.podcastQueue.some((q) => q.id === ep.id);
    const isSub = ep.podcastId
      ? Store.podcastSubscriptions.some((p) => String(p.id) === String(ep.podcastId))
      : false;
    const savedMoments = Store.bookmarksAndHighlights.filter(
      (m) => m.kind === "audio_moment" && m.episodeId === ep.id
    );

    const canPrev = isThis ? st.canGoPrevious : Boolean(PodcastPlayer.playbackHistory.length > 0);
    const canNext = isThis ? st.canGoNext : Boolean(Store.podcastQueue.length > 0);

    applyEpisodeDock(isBuff, isPlayingThis, displayCur);

    const dlPct = liveDl
      ? liveDl.pct
      : partialMeta && partialMeta.totalBytes > 0
      ? Math.min(99, Math.round((partialMeta.downloadedBytes / partialMeta.totalBytes) * 100))
      : offlineCopy
      ? 100
      : 0;

    const dlLabel = liveDl
      ? `جاري التنزيل ${dlPct}% (إيقاف مؤقت)`
      : offlineCopy
      ? "تم التحميل"
      : partialMeta && partialMeta.completedChunks > 0
      ? `استكمال التنزيل (${dlPct}%)`
      : dlErr
      ? "إعادة محاولة التنزيل"
      : "تنزيل أوفلاين";

    container.innerHTML = `
      <div class="page-stack">
        <section class="pod-studio-card" aria-label="استوديو تشغيل الحلقة">
          <div class="pod-studio-hero">
            <div class="pod-studio-cd-wrap">
              <svg class="pod-studio-cd-ring" viewBox="0 0 212 212" aria-hidden="true">
                <circle class="bg" cx="106" cy="106" r="${cdRadius}"></circle>
                <circle
                  id="ep-studio-cd-fill"
                  class="fill"
                  cx="106"
                  cy="106"
                  r="${cdRadius}"
                  stroke-dasharray="${cdCirc.toFixed(1)}"
                  stroke-dashoffset="${(cdCirc * (1 - displayPct / 100)).toFixed(1)}"
                ></circle>
              </svg>
              <div class="pod-cd-surface pod-studio-cd">
                <div id="ep-studio-cd-art" class="pod-cd-rotator ${isPlayingThis ? "is-spinning" : ""}">
                  ${
                    ep.artwork
                      ? `<img src="${ctx.escapeHtml(ep.artwork)}" alt="${ctx.escapeHtml(ep.title)}" decoding="async" />`
                      : `<div class="podcast-art-fallback" style="width:100%;height:100%;"><i data-lucide="podcast"></i></div>`
                  }
                </div>
                <span class="pod-cd-hole" aria-hidden="true"></span>
              </div>
            </div>

            <div class="pod-studio-meta">
              <div class="pod-studio-show-row">
                ${
                  ep.podcastId
                    ? `<button type="button" class="btn btn-sm btn-ghost pod-interactive-btn" id="btn-ep-open-show">
                        <i data-lucide="podcast"></i>
                        <span>${ctx.escapeHtml(ep.podcastTitle || "البرنامج")}</span>
                      </button>
                      <button type="button" class="btn btn-sm ${isSub ? "btn-soft" : "btn-primary"} pod-interactive-btn" id="btn-ep-sub-toggle">
                        <i data-lucide="${isSub ? "check" : "plus"}"></i>
                        <span>${isSub ? "متابَع" : "متابعة البودكاست"}</span>
                      </button>`
                    : `<span style="font-size:0.86rem;color:var(--text-muted);">${ctx.escapeHtml(ep.podcastTitle || "بودكاست")}</span>`
                }
              </div>

              <h1 class="dir-auto">${ctx.escapeHtml(ep.title)}</h1>

              <div class="episode-row-meta">
                ${ep.pubDateMs ? `<span>${ctx.escapeHtml(formatEpisodeDate(ep.pubDateMs))}</span>` : ""}
                ${displayDur > 0 ? `<span>${ctx.escapeHtml(formatDurationHuman(displayDur))}</span>` : ""}
                ${offlineCopy ? `<span class="stat-pill">محفوظة أوفلاين</span>` : ""}
              </div>

              <div class="pod-studio-status-row">
                <span id="ep-studio-mode-badge" class="stat-pill ${isThis && st.isOfflinePlayback ? "" : "neutral"}">
                  ${
                    isThis && st.isOfflinePlayback
                      ? "تشغيل أوفلاين من جهازك"
                      : isBuff
                      ? "جاري تجهيز البث..."
                      : isPlayingThis
                      ? `يتم التشغيل • مخزون +${formatAudioTime(st.bufferedAheadSec)}`
                      : displayCur > 2
                      ? `متوقف عند ${formatAudioTime(displayCur)}`
                      : "جاهز للتشغيل"
                  }
                </span>
                <span id="ep-studio-sleep-badge" class="stat-pill ${isThis && st.sleepMode ? "" : "hidden"}"></span>
              </div>
            </div>
          </div>

          <div id="ep-studio-error" class="pod-studio-error-banner ${epErr ? "" : "hidden"}" role="alert">
            <span id="ep-studio-error-text">${ctx.escapeHtml(epErr)}</span>
            <button type="button" class="btn btn-sm btn-primary" id="btn-ep-retry-play">
              <i data-lucide="refresh-cw"></i>
              <span>إعادة المحاولة</span>
            </button>
          </div>

          <!-- الموجة الصوتية الحية (تتوقف تماماً عند الإيقاف المؤقت وتقليل الحركة) -->
          <div class="pod-live-wave-box">
            <canvas id="ep-studio-wave-canvas" class="pod-live-wave-canvas"></canvas>
          </div>

          <!-- شريط التقدم القابل للسحب -->
          <div class="pod-seek-wrap">
            <div class="pod-seek-bar-stage">
              <div class="pod-seek-buffer-track">
                <div id="ep-studio-buf-fill" class="pod-seek-buffer-fill" style="width:${displayBufPct.toFixed(1)}%"></div>
              </div>
              <div id="ep-studio-prog-fill" class="pod-seek-progress-fill" style="width:${displayPct.toFixed(1)}%"></div>
              <input
                type="range"
                id="ep-studio-seek"
                class="pod-seek-range"
                aria-label="شريط تقدم الحلقة"
                min="0"
                max="${Math.max(1, Math.floor(displayDur))}"
                value="${Math.floor(displayCur)}"
              />
            </div>
            <div class="pod-seek-times">
              <span id="ep-studio-cur">${formatAudioTime(displayCur)}</span>
              <span id="ep-studio-rem">-${formatAudioTime(Math.max(0, displayDur - displayCur))}</span>
            </div>
          </div>

          <!-- أزرار التحكم الكاملة: السابق / ترجيع / تشغيل-إيقاف / تقديم / التالي -->
          <div class="pod-studio-transport">
            <button type="button" class="pod-studio-btn" id="btn-ep-prev" ${canPrev ? "" : "disabled"} aria-label="الحلقة السابقة" title="الحلقة السابقة">
              <i data-lucide="skip-back"></i>
            </button>

            <button type="button" class="pod-studio-btn" id="btn-ep-skip-back" aria-label="ترجيع ${backSec} ثانية" title="ترجيع ${backSec} ثانية">
              <i data-lucide="rotate-ccw"></i>
              <span>${backSec}</span>
            </button>

            <button
              type="button"
              class="pod-studio-play-btn"
              id="btn-ep-play-main"
              aria-label="${isPlayingThis ? "إيقاف مؤقت" : "تشغيل الحلقة"}"
              data-icon="${(isBuff || isPlayingThis) ? "pause" : "play"}"
            >
              <i data-lucide="${(isBuff || isPlayingThis) ? "pause" : "play"}"></i>
            </button>

            <button type="button" class="pod-studio-btn" id="btn-ep-skip-fwd" aria-label="تقديم ${fwdSec} ثانية" title="تقديم ${fwdSec} ثانية">
              <i data-lucide="rotate-cw"></i>
              <span>${fwdSec}</span>
            </button>

            <button type="button" class="pod-studio-btn" id="btn-ep-next" ${canNext ? "" : "disabled"} aria-label="الحلقة التالية" title="الحلقة التالية">
              <i data-lucide="skip-forward"></i>
            </button>
          </div>

          <!-- سرعة التشغيل الحقيقية -->
          <div style="display:flex;flex-direction:column;gap:6px;">
            <span class="pod-studio-speed-label">
              <i data-lucide="gauge" style="width:16px;height:16px;"></i>
              <span>سرعة التشغيل: <strong id="ep-studio-speed-val">${curSpeed}x</strong></span>
            </span>
            <div class="pod-studio-speed-strip" role="radiogroup" aria-label="سرعة التشغيل">
              ${SPEED_OPTIONS.map(
                (sp) => `<button type="button" class="filter-chip chip-compact ${Math.abs(sp - curSpeed) < 0.04 ? "active" : ""}" data-ep-speed="${sp}" role="radio" aria-checked="${Math.abs(sp - curSpeed) < 0.04}">${sp}x</button>`
              ).join("")}
            </div>
          </div>

          <!-- التحميل الحقيقي مع حالة + خطأ + إعادة المحاولة -->
          ${
            liveDl || (partialMeta && partialMeta.completedChunks > 0 && !offlineCopy) || dlErr
              ? `
            <div class="pod-studio-dl-progress">
              <div class="chunk-task-stats">
                <span ${liveDl ? `data-dl-status-text="${ctx.escapeHtml(ep.id)}"` : ""}>${dlErr ? ctx.escapeHtml(dlErr) : liveDl ? `جاري التنزيل: ${dlPct}% (${liveDl.completedChunks}/${liveDl.totalChunks || "?"} جزء)` : `تنزيل متوقف مؤقتاً: ${dlPct}%`}</span>
                ${liveDl || partialMeta ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-ep-dl-cancel">إلغاء وحذف الأجزاء</button>` : ""}
              </div>
              <div class="chunk-bars-strip">
                <div class="chunk-bars-fill" data-dl-fill="${ctx.escapeHtml(ep.id)}" style="width:${dlPct}%"></div>
              </div>
            </div>
          `
              : ""
          }

          <!-- أدوات الحلقة -->
          <div class="pod-studio-actions-row">
            <span style="flex:1 1 180px;display:flex;flex-direction:column;gap:4px;">
              <button type="button" class="btn pod-interactive-btn ${offlineCopy ? "btn-downloaded" : liveDl ? "btn-soft" : "btn-ghost"}" style="width:100%;" id="btn-ep-offline-main" data-ep-id="${ctx.escapeHtml(ep.id)}">
                <i data-lucide="${liveDl ? "pause" : offlineCopy ? "check-circle-2" : "download"}"></i>
                <span ${liveDl ? `data-dl-label="${ctx.escapeHtml(ep.id)}"` : ""}>${dlLabel}</span>
              </button>
              <small ${liveDl ? `data-dl-size="${ctx.escapeHtml(ep.id)}"` : ""} style="font-size:0.78rem;color:var(--text-muted);text-align:center;">${
                offlineCopy
                  ? `حجم النسخة المحفوظة على جهازك: ${formatBytes(offlineCopy.sizeBytes)}`
                  : liveDl && liveDl.totalBytes > 0
                  ? `الحجم: ${formatBytes(liveDl.downloadedBytes)} من ${formatBytes(liveDl.totalBytes)}`
                  : partialMeta && partialMeta.totalBytes > 0 && partialMeta.completedChunks > 0
                  ? `الحجم: ${formatBytes(partialMeta.downloadedBytes)} من ${formatBytes(partialMeta.totalBytes)}`
                  : ""
              }</small>
            </span>

            <button type="button" class="btn btn-ghost pod-interactive-btn" id="btn-ep-save-file" title="حفظ الملف الصوتي على الجهاز">
              <i data-lucide="hard-drive-download"></i>
              <span>حفظ ملف</span>
            </button>

            <button type="button" class="icon-btn pod-interactive-btn ${inQueue ? "active" : ""}" id="btn-ep-queue-main" aria-label="قائمة التشغيل التالي" title="تشغيل تالياً">
              <i data-lucide="${inQueue ? "list-checks" : "list-plus"}"></i>
            </button>

            <button type="button" class="icon-btn pod-interactive-btn" id="btn-ep-share-main" aria-label="مشاركة الحلقة">
              <i data-lucide="share-2"></i>
            </button>
          </div>

          <!-- مؤثرات الصوت ومؤقت النوم وحفظ اللحظة -->
          <div class="pod-studio-fx-row">
            <button type="button" class="pod-tool-pill ${Store.prefs.podcastVoiceBoost ? "active" : ""}" id="btn-ep-voice-boost">
              <i data-lucide="mic"></i>
              <span>تحسين الصوت</span>
            </button>
            <button type="button" class="pod-tool-pill ${Store.prefs.podcastTrimSilence ? "active" : ""}" id="btn-ep-trim-silence">
              <i data-lucide="scissors"></i>
              <span>قص الصمت</span>
            </button>
            <button type="button" class="pod-tool-pill ${st.sleepMode ? "active" : ""}" id="btn-ep-sleep">
              <i data-lucide="moon"></i>
              <span>مؤقت النوم</span>
            </button>
            <button type="button" class="pod-tool-pill" id="btn-ep-moment-main">
              <i data-lucide="bookmark-plus"></i>
              <span>حفظ اللحظة</span>
            </button>
            <button type="button" class="pod-tool-pill hidden" id="btn-ep-cast">
              <i data-lucide="cast"></i>
              <span>بث إلى جهاز</span>
            </button>
            <button type="button" class="pod-tool-pill" id="btn-ep-audio-prefs">
              <i data-lucide="sliders-horizontal"></i>
              <span>إعدادات القفز</span>
            </button>
          </div>
        </section>

        ${
          Store.podcastQueue.length > 0
            ? `
          <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:10px;">
            <div class="section-head" style="margin-bottom:0;">
              <div class="section-title-group">
                <i data-lucide="list-music" class="section-title-icon"></i>
                <h2 class="section-title">قائمة التشغيل التالي (${Store.podcastQueue.length})</h2>
              </div>
              <button type="button" class="btn btn-sm btn-ghost" id="btn-ep-play-next-q">
                <i data-lucide="skip-forward"></i>
                <span>تشغيل التالي</span>
              </button>
            </div>
            <div class="episodes-list">
              ${Store.podcastQueue
                .slice(0, 8)
                .map(
                  (qEp, idx) => `
                <article class="episode-row-card" style="padding:10px 12px;" data-ep-q-open="${ctx.escapeHtml(qEp.id)}">
                  <button type="button" class="episode-play-circle" style="width:40px;height:40px;" data-ep-q-play="${idx}" aria-label="تشغيل الآن">
                    <i data-lucide="play"></i>
                  </button>
                  <div class="episode-row-body">
                    <strong class="episode-row-title dir-auto" style="font-size:0.86rem;">${ctx.escapeHtml(qEp.title)}</strong>
                    <small style="color:var(--text-muted);font-size:0.75rem;">${ctx.escapeHtml(qEp.podcastTitle || "")}${qEp.durationSec ? ` • ${formatDurationHuman(qEp.durationSec)}` : ""}</small>
                  </div>
                  <div class="queue-reorder-group">
                    <button type="button" class="queue-move-btn" data-ep-q-up="${idx}" ${idx === 0 ? "disabled" : ""} aria-label="أعلى"><i data-lucide="chevron-up"></i></button>
                    <button type="button" class="queue-move-btn" data-ep-q-down="${idx}" ${idx === Store.podcastQueue.length - 1 ? "disabled" : ""} aria-label="أسفل"><i data-lucide="chevron-down"></i></button>
                  </div>
                  <button type="button" class="icon-btn" data-ep-q-rm="${ctx.escapeHtml(qEp.id)}" aria-label="إزالة"><i data-lucide="x"></i></button>
                </article>
              `
                )
                .join("")}
            </div>
          </section>
        `
            : ""
        }

        ${
          ep.timestamps && ep.timestamps.length > 0
            ? `
          <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
            <div class="section-head" style="margin-bottom:0;">
              <div class="section-title-group">
                <i data-lucide="list-video" class="section-title-icon"></i>
                <h2 class="section-title">الفصول الزمنية الذكية (${ep.timestamps.length})</h2>
              </div>
            </div>
            <div class="timestamps-list">
              ${ep.timestamps
                .map(
                  (ts) => `
                <button type="button" class="timestamp-chip-btn" data-jump-ts="${ts.seconds}">
                  <span class="dir-auto" style="font-size:0.88rem;font-weight:700;">${ctx.escapeHtml(ts.title)}</span>
                  <span class="timestamp-time-badge">${ctx.escapeHtml(ts.timeLabel)}</span>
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
          savedMoments.length > 0
            ? `
          <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:10px;">
            <div class="section-head" style="margin-bottom:0;">
              <div class="section-title-group">
                <i data-lucide="bookmark-check" class="section-title-icon"></i>
                <h2 class="section-title">لحظاتك الصوتية المحفوظة (${savedMoments.length})</h2>
              </div>
            </div>
            <div class="timestamps-list">
              ${savedMoments
                .map(
                  (m) => `
                <button type="button" class="timestamp-chip-btn" data-jump-ts="${Number(m.timestampSec || 0)}">
                  <span class="dir-auto" style="font-size:0.86rem;">${ctx.escapeHtml(m.note || m.text || "لحظة محفوظة")}</span>
                  <span class="timestamp-time-badge">${formatAudioTime(m.timestampSec || 0)}</span>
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
          ep.description
            ? `
          <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:10px;">
            <div class="section-head" style="margin-bottom:0;">
              <div class="section-title-group">
                <i data-lucide="align-right" class="section-title-icon"></i>
                <h2 class="section-title">ملخص وتفاصيل الحلقة</h2>
              </div>
            </div>
            <p class="episode-notes-html dir-auto">${ctx.escapeHtml(ep.description)}</p>
          </section>
        `
            : ""
        }

        ${renderCategoryRecsHtml({
          anchorText: episodeAnchorText(ep, (Store.podcastSubscriptions || []).find((p) => String(p.id) === String(ep.podcastId))?.genre || showCache.get(ep.podcastId)?.genre || ""),
          anchorLabel: ep.genre || ep.category || (Store.podcastSubscriptions || []).find((p) => String(p.id) === String(ep.podcastId))?.genre || "",
          booksTitle: "كتب من نفس الفئة",
          podsTitle: "حلقات وبرامج من نفس الفئة",
          excludeShowIds: ep.podcastId ? [ep.podcastId] : [],
          excludeEpisodeIds: [ep.id],
          podsFirst: true,
          bookLimit: 6,
          podLimit: 6,
          ctx
        })}
      </div>
    `;

    ctx.refreshIcons(container);
    bindCategoryRecs(container, ctx);

    const seekInput = container.querySelector("#ep-studio-seek");
    const curEl = container.querySelector("#ep-studio-cur");
    const remEl = container.querySelector("#ep-studio-rem");
    const progFill = container.querySelector("#ep-studio-prog-fill");
    const bufFill = container.querySelector("#ep-studio-buf-fill");
    const cdFill = container.querySelector("#ep-studio-cd-fill");
    const cdArt = container.querySelector("#ep-studio-cd-art");
    const mainBtn = container.querySelector("#btn-ep-play-main");
    const modeBadge = container.querySelector("#ep-studio-mode-badge");
    const sleepBadge = container.querySelector("#ep-studio-sleep-badge");
    const errBox = container.querySelector("#ep-studio-error");
    const errTxt = container.querySelector("#ep-studio-error-text");
    const prevBtn = container.querySelector("#btn-ep-prev");
    const nextBtn = container.querySelector("#btn-ep-next");
    const waveCanvas = container.querySelector("#ep-studio-wave-canvas");

    if (waveCanvas) {
      PodcastPlayer.startLiveWaveLoop(waveCanvas);
    }

    let seeking = false;
    seekInput?.addEventListener("pointerdown", () => { seeking = true; });
    seekInput?.addEventListener("pointerup", () => { seeking = false; });
    seekInput?.addEventListener("pointercancel", () => { seeking = false; });
    seekInput?.addEventListener("input", () => {
      const val = Number(seekInput.value);
      const dur = Math.max(1, PodcastPlayer.currentEpisode?.id === ep.id ? PodcastPlayer.duration || displayDur : displayDur);
      const pct = Math.min(100, (val / dur) * 100);
      if (curEl) curEl.textContent = formatAudioTime(val);
      if (remEl) remEl.textContent = `-${formatAudioTime(Math.max(0, dur - val))}`;
      if (progFill) progFill.style.width = `${pct.toFixed(1)}%`;
      if (cdFill) cdFill.style.strokeDashoffset = (cdCirc * (1 - pct / 100)).toFixed(1);
    });
    seekInput?.addEventListener("change", () => {
      seeking = false;
      const val = Number(seekInput.value);
      if (PodcastPlayer.currentEpisode?.id === ep.id) {
        PodcastPlayer.seekTo(val);
      } else {
        PodcastPlayer.setPendingSeek(ep.id, val);
      }
    });

    const syncStudioUI = (nextSt, evName) => {
      if (!container.isConnected) {
        activeEpPlayerUnsub?.();
        activeEpPlayerUnsub = null;
        PodcastPlayer.stopLiveWaveLoop();
        return;
      }
      // إن انتقل المشغل تلقائياً للحلقة التالية أو السابقة أثناء فتح الصفحة، نفتح صفحتها الكاملة
      if ((evName === "load") && nextSt.episode?.id && nextSt.episode.id !== ep.id && currentHashRoute() === "episode") {
        ctx.navigate(`episode/${encodeURIComponent(nextSt.episode.id)}`, { replace: true });
        return;
      }
      const thisActive = nextSt.episode?.id === ep.id;
      if (!thisActive) return;

      const buff = nextSt.isBuffering;
      const play = nextSt.isPlaying && !buff;
      applyEpisodeDock(buff, play, nextSt.currentTime);

      cdArt?.classList.toggle("is-spinning", play);
      if (waveCanvas && (evName === "play" || evName === "playing" || evName === "buffering")) {
        PodcastPlayer.startLiveWaveLoop(waveCanvas);
      }

      if (!seeking && seekInput) {
        seekInput.max = String(Math.max(1, Math.floor(nextSt.duration)));
        seekInput.value = String(Math.floor(nextSt.currentTime));
      }
      if (!seeking) {
        if (curEl) curEl.textContent = formatAudioTime(nextSt.currentTime);
        if (remEl) remEl.textContent = `-${formatAudioTime(Math.max(0, nextSt.duration - nextSt.currentTime))}`;
        if (progFill) progFill.style.width = `${nextSt.percent.toFixed(1)}%`;
        if (cdFill) cdFill.style.strokeDashoffset = (cdCirc * (1 - nextSt.percent / 100)).toFixed(1);
      }
      if (bufFill) bufFill.style.width = `${nextSt.bufferedPercent.toFixed(1)}%`;

      if (modeBadge) {
        modeBadge.textContent = nextSt.isOfflinePlayback
          ? "تشغيل أوفلاين من جهازك"
          : buff
          ? "جاري تجهيز البث..."
          : play
          ? `يتم التشغيل • مخزون +${formatAudioTime(nextSt.bufferedAheadSec)}`
          : `متوقف عند ${formatAudioTime(nextSt.currentTime)}`;
      }
      if (sleepBadge) {
        if (nextSt.sleepMode === "end_of_episode") {
          sleepBadge.textContent = "النوم: نهاية الحلقة";
          sleepBadge.classList.remove("hidden");
        } else if (nextSt.sleepMode === "timed") {
          sleepBadge.textContent = `النوم خلال ${formatAudioTime(nextSt.sleepRemainingSec)}`;
          sleepBadge.classList.remove("hidden");
        } else {
          sleepBadge.classList.add("hidden");
        }
      }
      if (errBox && errTxt) {
        if (nextSt.lastError) {
          errTxt.textContent = nextSt.lastError;
          errBox.classList.remove("hidden");
        } else {
          errBox.classList.add("hidden");
        }
      }
      if (mainBtn) {
        const iconName = (buff || play) ? "pause" : "play";
        if (mainBtn.getAttribute("data-icon") !== iconName) {
          mainBtn.setAttribute("data-icon", iconName);
          mainBtn.setAttribute("aria-label", play ? "إيقاف مؤقت" : "تشغيل الحلقة");
          mainBtn.innerHTML = `<i data-lucide="${iconName}"></i>`;
          ctx.refreshIcons(mainBtn);
        }
      }
      if (prevBtn) prevBtn.disabled = !nextSt.canGoPrevious;
      if (nextBtn) nextBtn.disabled = !nextSt.canGoNext;
    };

    activeEpPlayerUnsub = PodcastPlayer.subscribe(syncStudioUI);

    container.querySelector("#btn-ep-open-show")?.addEventListener("click", () => {
      ctx.navigate(`podcast/${encodeURIComponent(ep.podcastId)}`);
    });

    container.querySelector("#btn-ep-sub-toggle")?.addEventListener("click", async () => {
      if (!ep.podcastId) return;
      const currentlySub = Store.podcastSubscriptions.some((p) => String(p.id) === String(ep.podcastId));
      if (currentlySub) {
        const ok = await ctx.confirmAction({
          title: "إلغاء الاشتراك",
          message: `هل تريد إلغاء متابعة بودكاست «${ep.podcastTitle || "البرنامج"}»؟`,
          confirmLabel: "إلغاء المتابعة",
          cancelLabel: "إبقاء",
          danger: true,
          icon: "bell-off"
        });
        if (!ok) return;
      }
      const showObj = showCache.get(ep.podcastId) || {
        id: ep.podcastId,
        title: ep.podcastTitle || "بودكاست",
        author: ep.author || "",
        artwork: ep.artwork || "",
        feedUrl: ep.feedUrl || "",
        genre: "بودكاست"
      };
      const added = await togglePodcastSubscription(showObj);
      ctx.showToast(added ? `تمت متابعة «${showObj.title}».` : `تم إلغاء متابعة «${showObj.title}».`, "success", 2000);
      paintEpisode();
    });

    container.querySelector("#btn-ep-play-main")?.addEventListener("click", async () => {
      await PodcastPlayer.playEpisode(ep, { ctx });
      syncStudioUI(PodcastPlayer.getState(), "toggle");
    });

    container.querySelector("#btn-ep-retry-play")?.addEventListener("click", async () => {
      await PodcastPlayer.retryCurrentEpisode();
    });

    container.querySelector("#btn-ep-prev")?.addEventListener("click", async () => {
      if (PodcastPlayer.currentEpisode?.id !== ep.id) {
        await PodcastPlayer.playEpisode(ep, { ctx });
      }
      await PodcastPlayer.playPrevious();
    });

    container.querySelector("#btn-ep-next")?.addEventListener("click", async () => {
      const moved = await PodcastPlayer.playNext();
      if (!moved) ctx.showToast("لا توجد حلقة تالية في القائمة.", "default", 1800);
    });

    container.querySelector("#btn-ep-skip-back")?.addEventListener("click", async () => {
      const delta = -Number(Store.prefs.podcastSkipBackSec || 15);
      if (PodcastPlayer.currentEpisode?.id !== ep.id) {
        const nextPos = Math.max(0, Number(seekInput?.value || displayCur) + delta);
        PodcastPlayer.setPendingSeek(ep.id, nextPos);
        if (seekInput) { seekInput.value = String(Math.floor(nextPos)); seekInput.dispatchEvent(new Event("input")); }
      } else {
        PodcastPlayer.skipBy(delta);
      }
    });

    container.querySelector("#btn-ep-skip-fwd")?.addEventListener("click", async () => {
      const delta = Number(Store.prefs.podcastSkipFwdSec || 30);
      if (PodcastPlayer.currentEpisode?.id !== ep.id) {
        const nextPos = Math.min(Math.max(0, displayDur || 99999), Number(seekInput?.value || displayCur) + delta);
        PodcastPlayer.setPendingSeek(ep.id, nextPos);
        if (seekInput) { seekInput.value = String(Math.floor(nextPos)); seekInput.dispatchEvent(new Event("input")); }
      } else {
        PodcastPlayer.skipBy(delta);
      }
    });

    container.querySelectorAll("[data-ep-speed]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextSp = Number(btn.getAttribute("data-ep-speed") || 1);
        if (btn.disabled) return;
        haptic("light");
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          await PodcastPlayer.setSpeed(nextSp);
          const speedVal = container.querySelector("#ep-studio-speed-val");
          if (speedVal) speedVal.textContent = `${nextSp}x`;
          container.querySelectorAll("[data-ep-speed]").forEach((b) => {
            const on = b === btn;
            b.classList.toggle("active", on);
            b.setAttribute("aria-checked", String(on));
          });
          ctx.showToast(`سرعة التشغيل: ${nextSp}x`, "default", 1500);
        } finally {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        }
      });
    });

    container.querySelector("#btn-ep-offline-main")?.addEventListener("click", () => {
      handleToggleEpisodeOffline(ep, ctx);
    });

    container.querySelector("#btn-ep-dl-cancel")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const ok = await ctx.confirmAction({
        title: "إلغاء التحميل وحذف الأجزاء",
        message: "هل أنت متأكد من إلغاء تحميل الحلقة وحذف الأجزاء المحفوظة؟",
        confirmLabel: "نعم، إلغاء وحذف",
        cancelLabel: "تراجع",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      downloadErrors.delete(ep.id);
      try {
        await cancelEpisodeDownload(ep.id, ctx);
        paintEpisode();
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        ctx.showToast(err?.message || "تعذر إلغاء التحميل حالياً.", "danger");
      }
    });

    container.querySelector("#btn-ep-save-file")?.addEventListener("click", () => {
      saveOfflineEpisodeToDevice(ep, ctx);
    });

    container.querySelector("#btn-ep-queue-main")?.addEventListener("click", async () => {
      if (inQueue) {
        await PodcastPlayer.removeFromQueue(ep.id);
        ctx.showToast("أُزيلت الحلقة من قائمة التشغيل.", "default", 1800);
      } else {
        await PodcastPlayer.enqueueNext(ep);
      }
      paintEpisode();
    });

    container.querySelector("#btn-ep-voice-boost")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const on = await PodcastPlayer.toggleVoiceBoost();
      btn.classList.toggle("active", on);
    });

    container.querySelector("#btn-ep-trim-silence")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const on = await PodcastPlayer.toggleTrimSilence();
      btn.classList.toggle("active", on);
    });

    container.querySelector("#btn-ep-sleep")?.addEventListener("click", () => {
      PodcastPlayer.openSleepTimerSubSheet();
    });

    revealCastButton(container).catch(() => {});
    container.querySelector("#btn-ep-cast")?.addEventListener("click", () => {
      openCastPicker(ctx).catch(() => {});
    });

    container.querySelector("#btn-ep-audio-prefs")?.addEventListener("click", () => {
      PodcastPlayer.openAudioPrefsSubSheet();
    });

    container.querySelector("#btn-ep-moment-main")?.addEventListener("click", async () => {
      if (PodcastPlayer.currentEpisode?.id !== ep.id) {
        await PodcastPlayer.playEpisode(ep, { ctx });
      }
      PodcastPlayer.openSaveMomentSubSheet();
    });

    container.querySelector("#btn-ep-share-main")?.addEventListener("click", async () => {
      const res = await ShareBridge.shareLink({
        title: ep.title,
        text: `استمع إلى «${ep.title}» من بودكاست ${ep.podcastTitle || ""}`,
        url: saadShareUrl(`episode/${encodeURIComponent(ep.id)}?podcast=${encodeURIComponent(ep.podcastId || "")}`)
      });
      if (res.method === "clipboard") ctx.showToast("تم نسخ رابط الحلقة.", "success");
          else if (res.method === "none") ctx.showToast("تعذرت المشاركة على هذا الجهاز حالياً.", "danger");
    });

    container.querySelector("#btn-ep-play-next-q")?.addEventListener("click", async () => {
      await PodcastPlayer.playNextInQueue();
    });

    container.querySelectorAll("[data-ep-q-play]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const target = Store.podcastQueue[Number(btn.getAttribute("data-ep-q-play"))];
        if (!target) return;
        await PodcastPlayer.removeFromQueue(target.id);
        await PodcastPlayer.playEpisode(target, { ctx });
      });
    });

    container.querySelectorAll("[data-ep-q-up]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await PodcastPlayer.moveQueueItem(Number(btn.getAttribute("data-ep-q-up")), -1);
        paintEpisode();
      });
    });

    container.querySelectorAll("[data-ep-q-down]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await PodcastPlayer.moveQueueItem(Number(btn.getAttribute("data-ep-q-down")), 1);
        paintEpisode();
      });
    });

    container.querySelectorAll("[data-ep-q-rm]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await PodcastPlayer.removeFromQueue(btn.getAttribute("data-ep-q-rm"));
        paintEpisode();
      });
    });

    container.querySelectorAll("[data-ep-q-open]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        const id = row.getAttribute("data-ep-q-open");
        const qEp = Store.podcastQueue.find((x) => x.id === id);
        if (qEp) episodeCache.set(qEp.id, qEp);
        ctx.navigate(`episode/${encodeURIComponent(id)}`);
      });
    });

    container.querySelectorAll("[data-jump-ts]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sec = Number(btn.getAttribute("data-jump-ts") || 0);
        haptic("light");
        await PodcastPlayer.playEpisode(ep, { startTime: sec, ctx });
        ctx.showToast(`تم القفز إلى الدقيقة ${formatAudioTime(sec)}.`, "default", 1800);
        syncStudioUI(PodcastPlayer.getState(), "seek");
      });
    });
  };

  if (activeEpDownloadUnsub) downloadUiListeners.delete(activeEpDownloadUnsub);
  activeEpDownloadUnsub = () => {
    if (!container.isConnected || currentHashRoute() !== "episode") {
      downloadUiListeners.delete(activeEpDownloadUnsub);
      return;
    }
    if (!syncDownloadUiInPlace(container)) paintEpisode();
  };
  downloadUiListeners.add(activeEpDownloadUnsub);

  await paintEpisode();
}

export const PodcastEngine = {
  searchGlobal: searchGlobalPodcasts,
  toggleSubscription: togglePodcastSubscription,
  renderPodcastHome,
  renderShowDetail,
  renderEpisodeDetail,
  player: PodcastPlayer
};
