/* Task 6: App Links + saad:// routing + dynamic icon shortcuts.
   Deep links already worked (DeepLinksBridge + assetlinks.json live);
   this module only adds: read/search/continue/import routes, a pending
   deep-link queue consumer, and dynamic shortcuts that follow the last
   book/episode and the app language. File intents (Task 5) never pass
   through here; cloud books opened here go through ctx.openReader, so
   the Task 3 shield and Task 4 ergonomics engage as usual. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";
import { normalizeContentItem } from "../core/content-model.js";
import { Store, LocalVault, canReadBookFull } from "../core-sync.js";
import { haptic } from "../native-bridge.js";

export const MSG = {
  continueReading: "أكمل القراءة",
  continueListening: "أكمل الاستماع",
  myLibrary: "مكتبتي",
  openLocal: "افتح كتاباً من الجهاز",
  invalidLink: "هذا الرابط غير صالح أو غير متاح حالياً",
  bookUnavailable: "هذا الكتاب غير متاح حالياً، انتقلنا بك إلى مكتبتك"
};
const LABELS = {
  ar: MSG,
  en: { continueReading: "Continue reading", continueListening: "Continue listening",
        myLibrary: "My library", openLocal: "Open a book from device" },
  tr: { continueReading: "Okumaya devam et", continueListening: "Dinlemeye devam et",
        myLibrary: "Kütüphanem", openLocal: "Cihazdan kitap aç" }
};
const HOSTS = new Set(["safaqatkitabiya.com", "www.safaqatkitabiya.com", "app.safaqatkitabiya.com"]);
const STATE_KEY = "saad_shortcuts_state_v1";
let ctxRef = null, started = false, syncTimer = null;
let lastBook = null, lastEpisode = null, lastDeepLink = null;
const recentUrls = new Map();

function locale() {
  try {
    const l = (typeof window !== "undefined" && window.SaadI18n?.lang?.())
      || document.documentElement.lang
      || localStorage.getItem("saad-lang")
      || "ar";
    return LABELS[l] ? l : "ar";
  } catch (_) { return "ar"; }
}
function cleanId(v) {
  const id = String(v || "").trim();
  return id && !id.includes("..") && !/[\s<>"'`\\]/.test(id) ? id.slice(0, 200) : "";
}
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STATE_KEY) || "{}");
    lastBook = s.lastBook || null; lastEpisode = s.lastEpisode || null;
  } catch (_) {}
}
function saveState() {
  try { localStorage.setItem(STATE_KEY, JSON.stringify({ lastBook, lastEpisode })); } catch (_) {}
}

/* Parse a deep link into an internal route, or "" if not ours/invalid.
   Existing book/author/podcast/episode/bundle/package routes keep their
   exact current shape; only the new destinations are added. */
export function parseDeepLink(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str) return "";
  let u;
  try { u = new URL(str); } catch (_) { return ""; }
  const isSaad = u.protocol === "saad:";
  if (!isSaad && !(u.protocol === "https:" && HOSTS.has(u.hostname.toLowerCase()))) return "";
  const path = isSaad
    ? `${u.hostname}${u.pathname}`.replace(/^\/+|\/+$/g, "")
    : u.pathname.replace(/^\/+|\/+$/g, "");
  const segs = path.split("/").filter(Boolean);
  const first = (segs[0] || "").toLowerCase();
  let second = "";
  try { second = segs[1] ? decodeURIComponent(segs[1]) : ""; } catch (_) { return ""; }
  const qId = cleanId(u.searchParams.get("id") || second);
  switch (first) {
    case "book": case "author": case "podcast":
      return qId ? `${first}/${encodeURIComponent(qId)}` : first;
    case "episode": {
      if (!qId) return "podcast";
      const pod = cleanId(u.searchParams.get("podcast"));
      return `episode/${encodeURIComponent(qId)}${pod ? `?podcast=${encodeURIComponent(pod)}` : ""}`;
    }
    case "read":
      return qId ? `read/${encodeURIComponent(qId)}?origin=${cleanId(u.searchParams.get("origin")) || "safaqat_cloud"}` : "";
    case "continue-reading": {
      const id = qId || cleanId(lastBook?.id);
      const origin = cleanId(u.searchParams.get("origin")) || lastBook?.origin || "safaqat_cloud";
      return id ? `read/${encodeURIComponent(id)}?origin=${origin}` : "library";
    }
    case "continue-podcast": {
      const id = qId || cleanId(lastEpisode?.id);
      return id ? `episode/${encodeURIComponent(id)}` : "podcast";
    }
    case "library": return "library";
    case "system-shortcuts": return "system-shortcuts";
    case "stats": return "stats";
    case "podcast-home": return "podcast";
    case "import-local": return "import-local";
    case "search": {
      const q = String(u.searchParams.get("q") || "").slice(0, 120);
      return q ? `search?q=${encodeURIComponent(q)}` : "search";
    }
    default: return "";
  }
}

async function openReadRoute(id, origin) {
  if (origin === "local_device") {
    const books = await LocalVault.listLocalBooks().catch(() => []);
    const local = books.find((b) => b.id === id);
    if (!local) { ctxRef?.showToast?.(MSG.bookUnavailable, "warning"); ctxRef?.navigate?.("library?tab=local"); return false; }
    normalizeContentItem({ ...local, type: "book" }, "local_device");
    ctxRef?.navigate?.(`local-book/${encodeURIComponent(local.id)}`);
    await ctxRef?.openReader?.({ source: "local", isLocal: true, localBook: local,
      localBookId: local.id, bookId: local.id, title: local.title,
      authorName: local.authorName, format: local.format });
    return true;
  }
  const book = (Store.books || []).find((b) => b.id === id);
  if (!book) { ctxRef?.showToast?.(MSG.bookUnavailable, "warning"); ctxRef?.navigate?.("library"); return false; }
  normalizeContentItem({ ...book, type: "book" }, "safaqat_cloud");
  ctxRef?.navigate?.(`book/${encodeURIComponent(book.id)}`);
  await ctxRef?.openReader?.({ source: "cloud", book, previewOnly: !canReadBookFull(book) });
  return true;
}

/* Route one internal route; returns true when handled here. */
export async function handleRoute(route) {
  const clean = String(route || "").replace(/^#?\//, "");
  if (!clean) return false;
  if (clean === "stats") {
    ctxRef?.navigate?.("settings");
    setTimeout(() => document.querySelector(".stats-widget")
      ?.scrollIntoView({ behavior: "smooth", block: "start" }), 500);
    haptic("light"); return true;
  }
  if (clean === "system-shortcuts") {
    ctxRef?.navigate?.("settings");
    setTimeout(() => document.getElementById("saad-system-settings")
      ?.scrollIntoView({ behavior: "smooth", block: "start" }), 500);
    haptic("light"); return true;
  }
  if (clean === "import-local") {
    ctxRef?.navigate?.("library?tab=local");
    setTimeout(() => document.querySelector("#input-lib-local-files")?.click(), 600);
    haptic("light"); return true;
  }
  if (clean.startsWith("read/")) {
    const [pathPart, qs] = clean.split("?");
    const id = cleanId(decodeURIComponent(pathPart.slice(5)));
    const origin = new URLSearchParams(qs || "").get("origin") || "safaqat_cloud";
    if (!id) { ctxRef?.showToast?.(MSG.invalidLink, "warning"); return true; }
    haptic("light");
    return openReadRoute(id, origin);
  }
  return false;
}

export async function routeDeepLink(rawUrl, source = "") {
  const url = String(rawUrl || "");
  // Task 11: while the biometric veil is up, keep the request and open
  // it immediately after unlock instead of losing it behind the lock.
  if (typeof window !== "undefined" && window.SaadBiometricPrivacy?.isLocked?.()) {
    window.SaadBiometricPrivacy.gateAfterUnlock(() => routeDeepLink(url, source));
    return true;
  }
  const now = Date.now();
  if (recentUrls.get(url) > now - 3000) return false; // Capacitor + native both fire
  recentUrls.set(url, now);
  const route = parseDeepLink(url);
  lastDeepLink = { url, source, route, at: now };
  if (!route) { if (url) ctxRef?.showToast?.(MSG.invalidLink, "warning"); return false; }
  haptic("light");
  if (await handleRoute(route)) return true;
  ctxRef?.navigate?.(route);
  return true;
}

function truncate(s, n = 25) {
  const t = String(s || "").trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
}
export function buildDynamicShortcuts() {
  const labels = LABELS[locale()];
  const list = [];
  if (lastBook?.id) list.push({
    id: "dynamic_continue_reading", rank: 0,
    shortLabel: labels.continueReading,
    longLabel: truncate(lastBook.title) || labels.continueReading,
    icon: "ic_shortcut_continue_book",
    uri: `saad://continue-reading?id=${encodeURIComponent(lastBook.id)}&origin=${lastBook.origin || "safaqat_cloud"}`
  });
  if (lastEpisode?.id) list.push({
    id: "dynamic_continue_podcast", rank: 1,
    shortLabel: labels.continueListening,
    longLabel: truncate(lastEpisode.title) || labels.continueListening,
    icon: "ic_shortcut_continue_podcast",
    uri: `saad://continue-podcast?id=${encodeURIComponent(lastEpisode.id)}`
  });
  return list.slice(0, 2);
}
function syncShortcuts() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    saveState();
    NativeAndroidBridge.setDynamicShortcuts(buildDynamicShortcuts()).catch(() => {});
    if (typeof window !== "undefined") {
      window.__SAAD_SHORTCUTS__ = {
        lastDeepLink, activeDynamicShortcutsCount: buildDynamicShortcuts().length
      };
    }
  }, 500);
}

export const DeepLinksShortcuts = {
  init(ctx) {
    ctxRef = ctx || ctxRef;
    if (started || !isFeatureEnabled("task06")) return;
    started = true;
    loadState();
    AppEventBus.on(APP_EVENTS.READER_OPENED, (item) => {
      if (!item?.id) return;
      lastBook = { id: String(item.id), title: item.title || "",
        origin: item.origin === "local_device" ? "local_device" : "safaqat_cloud" };
      syncShortcuts();
    });
    AppEventBus.on(APP_EVENTS.READING_PROGRESS_UPDATED, (d) => {
      const bid = d?.bookId || d?.id;
      if (bid && lastBook?.id !== String(bid)) {
        lastBook = { id: String(bid), title: d.title || lastBook?.title || "",
          origin: d.origin || lastBook?.origin || "safaqat_cloud" };
      }
      if (bid) syncShortcuts();
    });
    AppEventBus.on(APP_EVENTS.PODCAST_STATE_CHANGED, (d) => {
      const ep = d?.item || d?.episode;
      if (ep?.id) { lastEpisode = { id: String(ep.id), title: ep.title || "" }; syncShortcuts(); }
    });
    AppEventBus.on(APP_EVENTS.LOCALE_CHANGED, () => syncShortcuts());
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (d?.type === "deepLinkReceived" && d.url) routeDeepLink(d.url, d.source || "native");
    });
    if (typeof window !== "undefined") {
      window.addEventListener("saad:langchange", () => syncShortcuts());
      window.__SAAD_SHORTCUTS__ = { lastDeepLink: null, activeDynamicShortcutsCount: buildDynamicShortcuts().length };
    }
    AppEventBus.on(APP_EVENTS.APP_READY, async () => {
      const pending = await NativeAndroidBridge.consumePendingDeepLink().catch(() => null);
      if (pending?.hasLink && pending.url) routeDeepLink(pending.url, pending.source || "pending");
      syncShortcuts();
    });
  },
  /* Sign-out privacy: drop the cloud-book shortcut, keep local ones. */
  clearCloudShortcut() {
    if (lastBook?.origin === "safaqat_cloud") lastBook = null;
    syncShortcuts();
  },
  parseDeepLink, routeDeepLink, handleRoute, buildDynamicShortcuts
};
