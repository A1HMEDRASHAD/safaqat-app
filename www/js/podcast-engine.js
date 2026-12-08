/* ============================================================================
 * منصة «ص» — محرك عالم البودكاست العربي والعالمي الحقيقي
 * Apple Podcasts API + RSS Proxy عبر الجسر السحابي + استيراد/تصدير OPML
 * الفصول الزمنية الذكية + التنزيل أوفلاين بحلقة تقدم + تأكيدات زجاجية
 * ========================================================================== */

import { BridgeClient } from "./firebase-config.js";
import {
  Store,
  LocalVault,
  formatBytes,
  getMaxOfflineEpisodesAllowed,
  togglePodcastSubscription,
  savePodcastQueue,
  updatePreferences
} from "./core-sync.js";
import { haptic, ShareBridge } from "./native-bridge.js";
import { PodcastPlayer, formatAudioTime } from "./podcast-player.js";

const BRIDGE_ORIGIN = String(
  BridgeClient?.baseUrl || "https://safaqat-bridge.a1hmedrashad.workers.dev"
).replace(/\/+$/, "");

const PODCAST_CATEGORIES = [
  { id: "featured", label: "رائج عربي", icon: "flame", term: "بودكاست", country: "SA" },
  { id: "literature", label: "أدب وكتب", icon: "book-open", term: "كتب وروايات وأدب", country: "SA" },
  { id: "history", label: "تاريخ وقصص", icon: "scroll-text", term: "تاريخ وقصص بودكاست", country: "SA" },
  { id: "culture", label: "ثقافة وحوار", icon: "message-square", term: "ثقافة وحوار عربي", country: "SA" },
  { id: "tech", label: "تقنية وأعمال", icon: "cpu", term: "تقنية وريادة أعمال", country: "SA" },
  { id: "self", label: "تطوير الذات", icon: "sparkles", term: "تطوير الذات وعلم النفس", country: "SA" },
  { id: "global", label: "عالمي", icon: "globe", term: "storytelling books culture", country: "US" }
];

/* ============================================================================
 * 1. الحالة والذاكرة المؤقتة السريعة للبودكاست والحلقات
 * ========================================================================== */

const podState = {
  activeTab: "explore", // explore | subs | queue | offline
  activeCat: "featured",
  searchQuery: "",
  searchResults: [],
  searching: false,
  durationFilter: "all" // all | short | medium | long
};

const categoryCache = new Map(); // catId -> PodcastShow[]
const showCache = new Map(); // podcastId -> PodcastShow
const feedCache = new Map(); // feedUrl -> { show, episodes, fetchedAt }
const episodeCache = new Map(); // episodeId -> Episode
const activeDownloads = new Map(); // episodeId -> { pct, loaded, total }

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
    return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "short", year: "numeric" }).format(new Date(ms));
  } catch (_) {
    return "";
  }
}

/**
 * استخراج الفصول الزمنية الذكية (Smart Timestamps) من وصف الحلقة تلقائياً
 * يدعم الصيغ: 00:00 ، 12:34 ، 1:05:20 مع أقواس أو بدونها قبل أو بعد العنوان
 */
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
 * 3. جلب البرامج من Apple Podcasts API وخلاصات RSS عبر الجسر السحابي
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
    genre: String(item.primaryGenreName || (Array.isArray(item.genres) ? item.genres[0] : "") || "بودكاست").trim(),
    trackCount: Number(item.trackCount || 0)
  };
  showCache.set(show.id, show);
  return show;
}

async function fetchItunesEndpoint(endpoint, paramsObj) {
  const qs = new URLSearchParams(paramsObj);

  // 1) المحاولة الأساسية عبر الجسر السحابي (مضمونة بلا CORS)
  try {
    const bridgeUrl = `${BRIDGE_ORIGIN}/podcast/itunes?endpoint=${encodeURIComponent(endpoint)}&${qs.toString()}`;
    const res = await fetch(bridgeUrl);
    if (res.ok) {
      return await res.json();
    }
  } catch (_) {}

  // 2) احتياطي مباشر إلى Apple Podcasts API
  const directRes = await fetch(`https://itunes.apple.com/${endpoint}?${qs.toString()}`);
  if (!directRes.ok) {
    throw new Error("تعذر الاتصال بدليل البودكاست حالياً.");
  }
  return await directRes.json();
}

async function searchPodcastsLive(term, { country = "SA", limit = 20 } = {}) {
  const clean = String(term || "").trim();
  if (!clean) return [];
  const data = await fetchItunesEndpoint("search", {
    media: "podcast",
    entity: "podcast",
    country,
    limit: String(limit),
    term: clean
  });
  return (Array.isArray(data?.results) ? data.results : [])
    .map(normalizeItunesShow)
    .filter((s) => s && s.feedUrl);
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

  for (const item of items.slice(0, 120)) {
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

  const cached = feedCache.get(feedUrl);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
    return cached;
  }

  let xmlText = "";
  try {
    const proxyUrl = `${BRIDGE_ORIGIN}/podcast/rss?url=${encodeURIComponent(feedUrl)}`;
    const res = await fetch(proxyUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    xmlText = await res.text();
  } catch (_) {
    // محاولة مباشرة كخطة بديلة إن كان الخادم يسمح بـ CORS
    const directRes = await fetch(feedUrl);
    if (!directRes.ok) {
      throw new Error("تعذر جلب حلقات هذا البودكاست حالياً.");
    }
    xmlText = await directRes.text();
  }

  const parsed = parseRssFeedXml(xmlText, show);
  const record = { ...parsed, fetchedAt: Date.now() };
  feedCache.set(feedUrl, record);
  return record;
}

/* ============================================================================
 * 4. التنزيل أوفلاين عبر ReadableStream بحلقة تقدم + تأكيدات زجاجية
 * ========================================================================== */

async function handleToggleEpisodeOffline(episode, ctx, onProgressRender) {
  if (!episode?.id) return;

  if (activeDownloads.has(episode.id)) {
    ctx.showToast("جاري تنزيل هذه الحلقة بالفعل...", "default", 1800);
    return;
  }

  const existing = await LocalVault.getOfflineEpisode(episode.id).catch(() => null);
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
    onProgressRender?.();
    return;
  }

  // التحقق من الحد المسموح قبل بدء التحميل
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
    title: "تنزيل الحلقة للاستماع أوفلاين",
    message: `هل تريد تنزيل «${episode.title}»${estSizeTxt} وحفظها داخل جهازك للاستماع بدون إنترنت؟`,
    confirmLabel: "نعم، ابدأ التنزيل",
    cancelLabel: "إلغاء",
    danger: false,
    icon: "download"
  });
  if (!okDl) return;

  activeDownloads.set(episode.id, { pct: 1, loaded: 0, total: episode.sizeBytes || 0 });
  onProgressRender?.();

  try {
    const res = await fetch(episode.audioUrl, { mode: "cors" });
    if (!res.ok) throw new Error(`تعذر تحميل الملف (${res.status}).`);

    const contentLength = Number(res.headers.get("Content-Length") || episode.sizeBytes || 0);
    const contentType = res.headers.get("Content-Type") || "audio/mpeg";
    let blob;

    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      let lastRenderTs = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        const pct = contentLength > 0 ? Math.min(99, Math.round((loaded / contentLength) * 100)) : 50;
        activeDownloads.set(episode.id, { pct, loaded, total: contentLength });

        const now = Date.now();
        if (now - lastRenderTs > 180) {
          lastRenderTs = now;
          onProgressRender?.();
        }
      }
      blob = new Blob(chunks, { type: contentType });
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

    activeDownloads.delete(episode.id);
    haptic("success");
    ctx.showToast(`تم حفظ الحلقة أوفلاين (${formatBytes(blob.size)}).`, "success");
    onProgressRender?.();
  } catch (err) {
    activeDownloads.delete(episode.id);
    const isCorsBlock = err?.name === "TypeError";
    ctx.showToast(
      isCorsBlock
        ? "خادم هذا البودكاست يمنع التنزيل المباشر داخل المتصفح، لكن يمكنك الاستماع للحلقة عبر البث المباشر."
        : err?.message || "تعذر تنزيل الحلقة حالياً.",
      "danger",
      4500
    );
    onProgressRender?.();
  }
}

/* ============================================================================
 * 5. إضافة رابط RSS مخصص + استيراد وتصدير OPML
 * ========================================================================== */

function openAddRssAndOpmlSheet(ctx, onChanged) {
  const slot = ctx.openSheet({
    title: "إضافة رابط RSS أو ملف OPML",
    icon: "rss",
    bodyHtml: `
      <form id="form-add-rss" style="display:flex;flex-direction:column;gap:10px;">
        <div class="field-group">
          <label class="field-label" for="input-rss-url">رابط خلاصة البودكاست (RSS Feed URL)</label>
          <input type="url" id="input-rss-url" class="field-input" dir="ltr" placeholder="https://example.com/feed.xml" required />
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="btn-submit-rss">
          <i data-lucide="plus"></i>
          <span>جلب وإضافة البودكاست</span>
        </button>
      </form>

      <div style="height:1px;background:var(--border-hairline);margin:4px 0;"></div>

      <div style="display:flex;flex-direction:column;gap:10px;">
        <span class="field-label">نقل اشتراكاتك من وإلى تطبيقات البودكاست (OPML)</span>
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

  slot.querySelector("#form-add-rss")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const urlVal = slot.querySelector("#input-rss-url").value.trim();
    const btn = slot.querySelector("#btn-submit-rss");
    btn.disabled = true;

    try {
      const feed = await fetchShowFeed({ id: stableHashId("rss", urlVal), feedUrl: urlVal }, { forceRefresh: true });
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
    if (!file) return;
    try {
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, "application/xml");
      const outlines = Array.from(doc.querySelectorAll("outline[xmlUrl], outline[xmlurl]"));
      let addedCount = 0;

      for (const el of outlines) {
        const feedUrl = (el.getAttribute("xmlUrl") || el.getAttribute("xmlurl") || "").trim();
        if (!feedUrl) continue;
        const title = (el.getAttribute("text") || el.getAttribute("title") || "بودكاست مستورد").trim();
        const id = stableHashId("rss", feedUrl);
        if (!Store.podcastSubscriptions.some((p) => String(p.id) === id || p.feedUrl === feedUrl)) {
          await togglePodcastSubscription({ id, title, author: "", artwork: "", feedUrl, genre: "مستورد" });
          addedCount += 1;
        }
      }

      ctx.closeSheet();
      ctx.showToast(
        addedCount > 0 ? `تم استيراد ${addedCount} برنامج بودكاست بنجاح.` : "جميع البرامج في الملف مضافة مسبقاً.",
        "success"
      );
      onChanged?.();
    } catch (_) {
      ctx.showToast("تعذر قراءة ملف OPML، تأكد من سلامة صيغته.", "danger");
    }
  });

  slot.querySelector("#btn-export-opml")?.addEventListener("click", () => {
    if (Store.podcastSubscriptions.length === 0) {
      ctx.showToast("لا توجد اشتراكات بودكاست لتصديرها بعد.", "warning");
      return;
    }
    const escXml = (s) =>
      String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const outlines = Store.podcastSubscriptions
      .filter((p) => p.feedUrl)
      .map(
        (p) =>
          `    <outline type="rss" text="${escXml(p.title)}" title="${escXml(p.title)}" xmlUrl="${escXml(p.feedUrl)}" />`
      )
      .join("\n");

    const opml = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head>\n    <title>اشتراكات بودكاست منصة ص</title>\n  </head>\n  <body>\n${outlines}\n  </body>\n</opml>`;
    const blob = new Blob([opml], { type: "text/x-opml+xml;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `saad_podcasts_${new Date().toISOString().slice(0, 10)}.opml`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    ctx.showToast("تم تصدير اشتراكاتك بصيغة OPML.", "success");
  });
}

/* ============================================================================
 * 6. مكوّنات رسم بطاقات البرامج والحلقات
 * ========================================================================== */

function renderPodcastCardHtml(show, ctx) {
  const isSub = Store.podcastSubscriptions.some((p) => String(p.id) === String(show.id));
  return `
    <article class="podcast-card" data-open-show="${ctx.escapeHtml(show.id)}">
      <div class="podcast-art-stage">
        ${
          show.artwork
            ? `<img src="${ctx.escapeHtml(show.artwork)}" alt="${ctx.escapeHtml(show.title)}" loading="lazy" decoding="async" />`
            : `<div class="podcast-art-fallback"><i data-lucide="headphones"></i></div>`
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

function renderDownloadRingHtml(epId, isOffline) {
  const dl = activeDownloads.get(epId);
  if (dl) {
    const r = 17;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - dl.pct / 100);
    return `
      <button type="button" class="dl-ring-btn is-downloading" data-ep-dl="${epId}" aria-label="جاري التنزيل">
        <svg class="dl-ring-svg" viewBox="0 0 40 40">
          <circle class="dl-ring-track" cx="20" cy="20" r="${r}"></circle>
          <circle class="dl-ring-fill" cx="20" cy="20" r="${r}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
        </svg>
        <span class="dl-ring-pct">${dl.pct}%</span>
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

function renderEpisodeRowHtml(ep, ctx, { offlineIds = new Set(), showPodcastTitle = false } = {}) {
  const playingNow = PodcastPlayer.currentEpisode?.id === ep.id && PodcastPlayer.isPlaying;
  const isCurrent = PodcastPlayer.currentEpisode?.id === ep.id;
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

  return `
    <article class="episode-row-card ${isCurrent ? "is-playing-now" : ""}" data-open-ep="${ctx.escapeHtml(ep.id)}">
      <button
        type="button"
        class="episode-play-circle ${playingNow ? "active" : ""}"
        data-play-ep="${ctx.escapeHtml(ep.id)}"
        aria-label="${playingNow ? "إيقاف مؤقت" : "تشغيل الحلقة"}"
      >
        <i data-lucide="${playingNow ? "pause" : "play"}"></i>
      </button>

      <div class="episode-row-body">
        <h3 class="episode-row-title dir-auto">${ctx.escapeHtml(ep.title)}</h3>
        <div class="episode-row-meta">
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
            class="btn btn-sm ${inQueue ? "btn-soft" : "btn-ghost"}"
            data-queue-ep="${ctx.escapeHtml(ep.id)}"
          >
            <i data-lucide="${inQueue ? "list-checks" : "list-plus"}"></i>
            <span>${inQueue ? "في القائمة" : "تشغيل تالياً"}</span>
          </button>
          ${renderDownloadRingHtml(ctx.escapeHtml(ep.id), isOff)}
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
      onSubChanged?.();
    });
  });
}

/* ============================================================================
 * 7. الشاشة الرئيسية للبودكاست (#podcast)
 * ========================================================================== */

export async function renderPodcastHome(container, ctx, params) {
  PodcastPlayer.bindContext(ctx);

  if (params?.get("tab")) {
    podState.activeTab = params.get("tab");
  }

  const offlineEps = await LocalVault.listOfflineEpisodes().catch(() => []);
  const offlineIds = new Set(offlineEps.map((e) => e.episodeId));
  const maxOffline = getMaxOfflineEpisodesAllowed();

  container.innerHTML = `
    <div class="page-stack">
      <section class="greeting-strip">
        <div style="min-width:0;">
          <h1 class="greeting-title">عالم البودكاست</h1>
          <p class="greeting-subtitle">برامج عربية وعالمية حية، استماع متدفق ذكي، وحفظ أوفلاين</p>
        </div>
        <button type="button" class="icon-btn" id="btn-pod-add-rss" aria-label="إضافة RSS أو OPML" title="إضافة رابط RSS أو OPML">
          <i data-lucide="rss"></i>
        </button>
      </section>

      <!-- شريط البحث الحي في دليل البودكاست العربي والعالمي -->
      <form class="podcast-search-bar" id="form-pod-search">
        <i data-lucide="search" style="width:18px;height:18px;color:var(--text-muted);flex-shrink:0;"></i>
        <input
          type="search"
          id="input-pod-search"
          placeholder="ابحث عن أي بودكاست عربي أو عالمي (مثلاً: فنجان، ثمانية، أسمار)..."
          value="${ctx.escapeHtml(podState.searchQuery)}"
          dir="auto"
        />
        ${
          podState.searchQuery
            ? `<button type="button" class="search-icon-btn" id="btn-pod-search-clear" aria-label="مسح"><i data-lucide="x"></i></button>`
            : ""
        }
        <button type="submit" class="btn btn-primary btn-sm">بحث</button>
      </form>

      <!-- تبويبات عالم البودكاست -->
      <div class="chips-scroll" role="tablist">
        <button type="button" class="filter-chip ${podState.activeTab === "explore" ? "active" : ""}" data-pod-tab="explore">
          <i data-lucide="compass"></i>
          <span>استكشف</span>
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
      </div>

      <div id="podcast-tab-body"></div>
    </div>
  `;

  ctx.refreshIcons(container);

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

  container.querySelector("#btn-pod-search-clear")?.addEventListener("click", () => {
    podState.searchQuery = "";
    podState.searchResults = [];
    renderPodcastHome(container, ctx);
  });

  container.querySelector("#form-pod-search")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = container.querySelector("#input-pod-search").value.trim();
    podState.searchQuery = q;
    if (!q) {
      podState.searchResults = [];
      renderPodcastHome(container, ctx);
      return;
    }
    podState.activeTab = "explore";
    podState.searching = true;
    renderPodcastTabBody(container.querySelector("#podcast-tab-body"), ctx, offlineEps, offlineIds);

    try {
      const isArabic = /[\u0600-\u06FF]/.test(q);
      podState.searchResults = await searchPodcastsLive(q, {
        country: isArabic ? "SA" : "US",
        limit: 24
      });
    } catch (_) {
      ctx.showToast("تعذر إتمام البحث في دليل البودكاست حالياً.", "danger");
      podState.searchResults = [];
    } finally {
      podState.searching = false;
      renderPodcastHome(container, ctx);
    }
  });

  await renderPodcastTabBody(container.querySelector("#podcast-tab-body"), ctx, offlineEps, offlineIds);
}

async function renderPodcastTabBody(bodySlot, ctx, offlineEps, offlineIds) {
  if (!bodySlot) return;

  // 1) تبويب اشتراكاتي
  if (podState.activeTab === "subs") {
    const subs = Store.podcastSubscriptions;
    if (subs.length === 0) {
      bodySlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="headphones"></i></div>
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
        renderPodcastHome(bodySlot.closest("main") || bodySlot.parentElement, ctx);
      });
      return;
    }

    bodySlot.innerHTML = `
      <div class="podcasts-grid">
        ${subs.map((s) => renderPodcastCardHtml(s, ctx)).join("")}
      </div>
    `;
    ctx.refreshIcons(bodySlot);
    bindShowCardDelegates(bodySlot, subs, ctx, () => renderPodcastHome(document.getElementById("app-view"), ctx));
    return;
  }

  // 2) تبويب قائمة التشغيل التالي (Up Next)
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
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <strong style="font-size:0.92rem;">${q.length} حلقة في الانتظار</strong>
          <button type="button" class="btn btn-sm btn-danger-soft" id="btn-clear-pod-queue">
            <i data-lucide="trash-2"></i>
            <span>تفريغ القائمة</span>
          </button>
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

    bodySlot.querySelector("#btn-clear-pod-queue")?.addEventListener("click", async () => {
      const ok = await ctx.confirmAction({
        title: "تفريغ قائمة التشغيل",
        message: "هل تريد إزالة جميع الحلقات من قائمة التشغيل التالي؟",
        confirmLabel: "تفريغ القائمة",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      await savePodcastQueue([]);
      renderPodcastHome(document.getElementById("app-view"), ctx);
    });

    bodySlot.querySelectorAll("[data-queue-play]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute("data-queue-play"));
        const target = q[idx];
        if (!target) return;
        await PodcastPlayer.removeFromQueue(target.id);
        await PodcastPlayer.playEpisode(target, { ctx });
        renderPodcastHome(document.getElementById("app-view"), ctx);
      });
    });

    bodySlot.querySelectorAll("[data-queue-remove]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute("data-queue-remove");
        await PodcastPlayer.removeFromQueue(id);
        renderPodcastHome(document.getElementById("app-view"), ctx);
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

  // 3) تبويب المحفوظات أوفلاين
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
          offlineEps.length === 0
            ? `
          <div class="empty-state-card glass-surface">
            <div class="empty-state-icon"><i data-lucide="download-cloud"></i></div>
            <h3 class="empty-state-title">لا توجد حلقات محفوظة أوفلاين</h3>
            <p class="empty-state-desc">نزّل حلقاتك المفضلة من أي برنامج لتستمع إليها في الطريق أو في البر بدون إنترنت.</p>
          </div>
        `
            : `
          <div style="font-size:0.82rem;color:var(--text-muted);">
            المساحة المستخدمة: <strong>${formatBytes(totalBytes)}</strong>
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
                return `
                  <article class="episode-row-card" data-off-ep="${ctx.escapeHtml(oe.episodeId)}">
                    <button type="button" class="episode-play-circle" data-off-play="${ctx.escapeHtml(oe.episodeId)}" aria-label="تشغيل أوفلاين">
                      <i data-lucide="${PodcastPlayer.currentEpisode?.id === oe.episodeId && PodcastPlayer.isPlaying ? "pause" : "play"}"></i>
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
        }
      </div>
    `;
    ctx.refreshIcons(bodySlot);

    bodySlot.querySelector("#sw-pod-auto-delete")?.addEventListener("click", async (e) => {
      const next = !Store.prefs.podcastAutoDeletePlayed;
      await updatePreferences({ podcastAutoDeletePlayed: next });
      e.currentTarget.classList.toggle("on", next);
      haptic("light");
    });

    bodySlot.querySelectorAll("[data-off-play]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute("data-off-play");
        const ep = episodeCache.get(id);
        if (ep) await PodcastPlayer.playEpisode(ep, { ctx });
        renderPodcastHome(document.getElementById("app-view"), ctx);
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
        renderPodcastHome(document.getElementById("app-view"), ctx);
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

  // 4) تبويب استكشف (نتائج البحث أو التصنيفات العربية والعالمية الحية)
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
    bindShowCardDelegates(bodySlot, podState.searchResults, ctx, () =>
      renderPodcastHome(document.getElementById("app-view"), ctx)
    );
    return;
  }

  // عرض شريط التصنيفات العربية والعالمية الحية
  bodySlot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="chips-scroll" style="padding:0;">
        ${PODCAST_CATEGORIES.map(
          (cat) => `
          <button type="button" class="filter-chip chip-compact ${podState.activeCat === cat.id ? "active" : ""}" data-pod-cat="${cat.id}">
            <i data-lucide="${cat.icon}"></i>
            <span>${cat.label}</span>
          </button>
        `
        ).join("")}
      </div>
      <div id="pod-cat-results">${ctx.renderSkeletonGrid(4)}</div>
    </div>
  `;
  ctx.refreshIcons(bodySlot);

  bodySlot.querySelectorAll("[data-pod-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      podState.activeCat = btn.getAttribute("data-pod-cat");
      renderPodcastTabBody(bodySlot, ctx, offlineEps, offlineIds);
    });
  });

  const catObj = PODCAST_CATEGORIES.find((c) => c.id === podState.activeCat) || PODCAST_CATEGORIES[0];
  const gridSlot = bodySlot.querySelector("#pod-cat-results");

  try {
    let shows = categoryCache.get(catObj.id);
    if (!shows) {
      shows = await searchPodcastsLive(catObj.term, { country: catObj.country, limit: 20 });
      categoryCache.set(catObj.id, shows);
    }

    if (!gridSlot.isConnected) return;

    if (shows.length === 0) {
      gridSlot.innerHTML = `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="radio"></i></div>
          <h3 class="empty-state-title">لا تتوفر نتائج لهذا التصنيف حالياً</h3>
          <p class="empty-state-desc">جرّب البحث المباشر عن اسم البرنامج الذي تتابعه.</p>
        </div>
      `;
      ctx.refreshIcons(gridSlot);
      return;
    }

    gridSlot.innerHTML = `
      <div class="podcasts-grid">
        ${shows.map((s) => renderPodcastCardHtml(s, ctx)).join("")}
      </div>
    `;
    ctx.refreshIcons(gridSlot);
    bindShowCardDelegates(gridSlot, shows, ctx, () =>
      renderPodcastHome(document.getElementById("app-view"), ctx)
    );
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
 * 8. صفحة البرنامج المستقلة (#podcast/:id)
 * ========================================================================== */

export async function renderShowDetail(container, ctx, podcastId) {
  PodcastPlayer.bindContext(ctx);

  ctx.setContextualDock([
    { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("podcast") }
  ]);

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

  const baseShow = await lookupPodcastById(podcastId);
  if (!baseShow) {
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="radio"></i></div>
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
  } catch (err) {
    feedError = err?.message || "تعذر جلب الحلقات من خلاصة البرنامج.";
  }

  const paintShow = async () => {
    const isSub = Store.podcastSubscriptions.some((p) => String(p.id) === String(show.id));
    const offlineEps = await LocalVault.listOfflineEpisodes().catch(() => []);
    const offlineIds = new Set(offlineEps.map((e) => e.episodeId));

    const filteredEpisodes = episodes.filter((ep) => {
      const m = Number(ep.durationSec || 0) / 60;
      if (podState.durationFilter === "short") return m > 0 && m <= 15;
      if (podState.durationFilter === "medium") return m > 15 && m <= 45;
      if (podState.durationFilter === "long") return m > 45;
      return true;
    });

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
            text: `استمع إلى بودكاست «${show.title}» عبر منصة ص`,
            url: show.feedUrl || window.location.href
          });
          if (res.method === "clipboard") ctx.showToast("تم نسخ رابط البودكاست.", "success");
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
                    ? `<img src="${ctx.escapeHtml(show.artwork)}" alt="${ctx.escapeHtml(show.title)}" />`
                    : `<div class="podcast-art-fallback"><i data-lucide="headphones"></i></div>`
                }
              </div>
              <div class="podcast-show-meta">
                ${show.genre ? `<span class="stat-pill" style="align-self:center;">${ctx.escapeHtml(show.genre)}</span>` : ""}
                <h1 class="dir-auto" style="font-size:1.35rem;">${ctx.escapeHtml(show.title)}</h1>
                ${show.author ? `<span style="font-size:0.88rem;color:var(--text-secondary);">${ctx.escapeHtml(show.author)}</span>` : ""}
                <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:4px;">
                  <button type="button" class="btn ${isSub ? "btn-soft" : "btn-primary"} btn-sm" id="btn-show-sub">
                    <i data-lucide="${isSub ? "check" : "plus"}"></i>
                    <span>${isSub ? "مشترك بالبرنامج" : "اشتراك بالبرنامج"}</span>
                  </button>
                  <span class="stat-pill neutral">${episodes.length} حلقة</span>
                </div>
              </div>
            </div>

            ${show.description ? `<p class="podcast-show-desc dir-auto">${ctx.escapeHtml(show.description)}</p>` : ""}
          </div>
        </section>

        <!-- فلاتر مدة الحلقات -->
        <div class="chips-scroll" style="padding:0;">
          <button type="button" class="filter-chip chip-compact ${podState.durationFilter === "all" ? "active" : ""}" data-dur-filter="all">الكل (${episodes.length})</button>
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
            <h3 class="empty-state-title">لا توجد حلقات بهذه المدة</h3>
            <p class="empty-state-desc">اختر «الكل» لعرض جميع حلقات البرنامج.</p>
          </div>
        `
            : `
          <div class="episodes-list" id="show-episodes-list">
            ${filteredEpisodes.map((ep) => renderEpisodeRowHtml(ep, ctx, { offlineIds })).join("")}
          </div>
        `
        }
      </div>
    `;

    ctx.refreshIcons(container);

    container.querySelector("#btn-show-sub")?.addEventListener("click", toggleSubHandler);

    container.querySelectorAll("[data-dur-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("light");
        podState.durationFilter = btn.getAttribute("data-dur-filter");
        paintShow();
      });
    });

    bindEpisodesListEvents(container, filteredEpisodes, ctx, paintShow);
  };

  await paintShow();
}

function bindEpisodesListEvents(container, episodes, ctx, onRefresh) {
  const byId = new Map(episodes.map((e) => [e.id, e]));

  container.querySelectorAll("[data-open-ep]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      haptic("light");
      const id = row.getAttribute("data-open-ep");
      ctx.navigate(`episode/${encodeURIComponent(id)}`);
    });
  });

  container.querySelectorAll("[data-play-ep]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const ep = byId.get(btn.getAttribute("data-play-ep"));
      if (!ep) return;
      await PodcastPlayer.playEpisode(ep, { ctx });
      onRefresh?.();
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
      handleToggleEpisodeOffline(ep, ctx, onRefresh);
    });
  });
}

/* ============================================================================
 * 9. صفحة الحلقة المستقلة (#episode/:id) — الفصول الزمنية، التشغيل، الأوفلاين
 * ========================================================================== */

async function resolveEpisodeById(episodeId) {
  if (episodeCache.has(episodeId)) return episodeCache.get(episodeId);
  if (PodcastPlayer.currentEpisode?.id === episodeId) return PodcastPlayer.currentEpisode;

  const fromQ = Store.podcastQueue.find((e) => e.id === episodeId);
  if (fromQ) return fromQ;

  const fromProg = Store.podcastProgress[episodeId];
  const fromOff = await LocalVault.getOfflineEpisode(episodeId).catch(() => null);

  if (fromProg?.feedUrl || fromProg?.podcastId) {
    try {
      const show = fromProg.feedUrl
        ? { id: fromProg.podcastId || stableHashId("rss", fromProg.feedUrl), feedUrl: fromProg.feedUrl, title: fromProg.podcastTitle, artwork: fromProg.artwork }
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
      durationSec: fromProg?.duration || fromOff?.durationSec || 0,
      sizeBytes: fromOff?.sizeBytes || 0,
      description: "",
      timestamps: []
    };
  }

  return null;
}

export async function renderEpisodeDetail(container, ctx, episodeId, params) {
  PodcastPlayer.bindContext(ctx);

  const ep = await resolveEpisodeById(episodeId);
  if (!ep) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("podcast") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="disc-3"></i></div>
        <h2 class="empty-state-title">الحلقة غير متوفرة</h2>
        <p class="empty-state-desc">افتح البرنامج من دليل البودكاست لعرض أحدث الحلقات.</p>
        <button type="button" class="btn btn-primary" id="btn-ep-back-home">العودة للبودكاست</button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-ep-back-home")?.addEventListener("click", () => ctx.navigate("podcast"));
    return;
  }

  // إن كان هناك طابع زمني ممرر في الرابط (?t=125) نجهزه للقفز المباشر
  const jumpSecParam = params?.get("t") ? Number(params.get("t")) : null;
  if (Number.isFinite(jumpSecParam) && jumpSecParam > 0) {
    PodcastPlayer.playEpisode(ep, { startTime: jumpSecParam, ctx });
  }

  const paintEpisode = async () => {
    const isPlayingThis = PodcastPlayer.currentEpisode?.id === ep.id && PodcastPlayer.isPlaying;
    const offlineCopy = await LocalVault.getOfflineEpisode(ep.id).catch(() => null);
    const inQueue = Store.podcastQueue.some((q) => q.id === ep.id);
    const prog = Store.podcastProgress[ep.id];
    const savedMoments = Store.bookmarksAndHighlights.filter(
      (m) => m.kind === "audio_moment" && m.episodeId === ep.id
    );
    const dl = activeDownloads.get(ep.id);

    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", onClick: () => ctx.goBack(ep.podcastId ? `podcast/${ep.podcastId}` : "podcast") },
      {
        id: "play",
        icon: isPlayingThis ? "pause" : "play",
        label: isPlayingThis ? "إيقاف مؤقت" : prog?.currentTime > 10 ? "استكمال" : "تشغيل الحلقة",
        showLabel: true,
        tone: "primary",
        onClick: async () => {
          await PodcastPlayer.playEpisode(ep, { ctx });
          paintEpisode();
        }
      },
      {
        id: "player",
        icon: "sliders-horizontal",
        label: "المشغّل",
        onClick: async () => {
          if (PodcastPlayer.currentEpisode?.id !== ep.id) {
            await PodcastPlayer.playEpisode(ep, { openSheetAfter: true, ctx });
          } else {
            PodcastPlayer.openPlayerSheet();
          }
        }
      }
    ]);

    container.innerHTML = `
      <div class="page-stack">
        <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:16px;">
          <div style="display:flex;align-items:center;gap:14px;">
            <div class="episode-detail-art">
              ${
                ep.artwork
                  ? `<img src="${ctx.escapeHtml(ep.artwork)}" alt="${ctx.escapeHtml(ep.title)}" />`
                  : `<div class="podcast-art-fallback"><i data-lucide="headphones"></i></div>`
              }
            </div>
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;">
              ${
                ep.podcastId
                  ? `<button type="button" class="book-card-author" id="btn-ep-open-show" style="font-size:0.86rem;">
                      <i data-lucide="radio" style="width:14px;height:14px;color:var(--crimson-primary);"></i>
                      <span>${ctx.escapeHtml(ep.podcastTitle || "البرنامج")}</span>
                    </button>`
                  : `<span style="font-size:0.84rem;color:var(--text-muted);">${ctx.escapeHtml(ep.podcastTitle || "بودكاست")}</span>`
              }
              <h1 class="dir-auto" style="font-size:1.18rem;line-height:1.45;">${ctx.escapeHtml(ep.title)}</h1>
              <div class="episode-row-meta">
                ${ep.pubDateMs ? `<span>${ctx.escapeHtml(formatEpisodeDate(ep.pubDateMs))}</span>` : ""}
                ${ep.durationSec > 0 ? `<span>${ctx.escapeHtml(formatDurationHuman(ep.durationSec))}</span>` : ""}
                ${offlineCopy ? `<span class="stat-pill">محفوظة أوفلاين (${formatBytes(offlineCopy.sizeBytes)})</span>` : ""}
              </div>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;">
            <button type="button" class="btn btn-primary btn-lg btn-block" id="btn-ep-play-main">
              <i data-lucide="${isPlayingThis ? "pause" : "play"}"></i>
              <span>
                ${
                  isPlayingThis
                    ? "إيقاف التشغيل مؤقتاً"
                    : prog?.currentTime > 10 && !prog.completed
                    ? `استكمال من ${formatAudioTime(prog.currentTime)}`
                    : "استمع للحلقة الآن"
                }
              </span>
            </button>

            <div class="detail-secondary-actions">
              <button type="button" class="btn ${offlineCopy ? "btn-soft" : "btn-ghost"}" style="flex:1;" id="btn-ep-offline-main">
                <i data-lucide="${dl ? "loader-2" : offlineCopy ? "check-circle-2" : "download"}"></i>
                <span>
                  ${
                    dl
                      ? `جاري التنزيل ${dl.pct}%`
                      : offlineCopy
                      ? `محفوظة أوفلاين (${formatBytes(offlineCopy.sizeBytes)})`
                      : "تنزيل بدون إنترنت"
                  }
                </span>
              </button>

              <button type="button" class="icon-btn ${inQueue ? "active" : ""}" id="btn-ep-queue-main" aria-label="قائمة التشغيل التالي" title="تشغيل تالياً">
                <i data-lucide="${inQueue ? "list-checks" : "list-plus"}"></i>
              </button>

              <button type="button" class="icon-btn" id="btn-ep-moment-main" aria-label="حفظ اللحظة الصوتية" title="حفظ اللحظة الصوتية">
                <i data-lucide="bookmark-plus"></i>
              </button>

              <button type="button" class="icon-btn" id="btn-ep-share-main" aria-label="مشاركة الحلقة">
                <i data-lucide="share-2"></i>
              </button>
            </div>
          </div>
        </section>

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
      </div>
    `;

    ctx.refreshIcons(container);

    container.querySelector("#btn-ep-open-show")?.addEventListener("click", () => {
      ctx.navigate(`podcast/${encodeURIComponent(ep.podcastId)}`);
    });

    container.querySelector("#btn-ep-play-main")?.addEventListener("click", async () => {
      await PodcastPlayer.playEpisode(ep, { ctx });
      paintEpisode();
    });

    container.querySelector("#btn-ep-offline-main")?.addEventListener("click", () => {
      handleToggleEpisodeOffline(ep, ctx, paintEpisode);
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
        url: ep.audioUrl || window.location.href
      });
      if (res.method === "clipboard") ctx.showToast("تم نسخ رابط الحلقة.", "success");
    });

    container.querySelectorAll("[data-jump-ts]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sec = Number(btn.getAttribute("data-jump-ts") || 0);
        haptic("light");
        await PodcastPlayer.playEpisode(ep, { startTime: sec, ctx });
        ctx.showToast(`تم القفز إلى الدقيقة ${formatAudioTime(sec)}.`, "default", 1800);
        paintEpisode();
      });
    });
  };

  await paintEpisode();
}

export const PodcastEngine = {
  renderPodcastHome,
  renderShowDetail,
  renderEpisodeDetail,
  player: PodcastPlayer
};
