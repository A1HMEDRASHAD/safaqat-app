/* Task 10: upgraded stats engine + home-widget snapshot sync.
   Existing stats (Store.stats: readingMinutes/listeningMinutes/
   booksCompleted/streakDays/lastActiveDate, synced per profile) are
   migrated, never reset: legacy totals only ever grow (max-merge). */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";
import { Store } from "../core-sync.js";

export const STATS_MSG = {
  today: "إحصائياتي اليوم", goal: "الهدف اليومي", minutes: "دقيقة",
  readingToday: "قراءة اليوم", podcastToday: "بودكاست اليوم",
  pagesToday: "صفحات اليوم", streak: "أيام متتالية", bestStreak: "أفضل سلسلة",
  last7: "آخر ٧ أيام", addWidget: "أضف الويدجت للشاشة الرئيسية",
  widgetReading: "أكمل القراءة", widgetPodcast: "مشغل البودكاست",
  widgetStats: "إحصائياتي في صفقات", totalReading: "إجمالي القراءة",
  totalListening: "إجمالي الاستماع"
};
const LABELS = {
  ar: STATS_MSG,
  en: { today: "My stats today", goal: "Daily goal", minutes: "min",
    readingToday: "Reading today", podcastToday: "Podcast today",
    pagesToday: "Pages today", streak: "day streak", bestStreak: "Best streak",
    last7: "Last 7 days", addWidget: "Add widget to home screen",
    widgetReading: "Continue reading", widgetPodcast: "Podcast player",
    widgetStats: "My SAAD stats", totalReading: "Total reading",
    totalListening: "Total listening" },
  tr: { today: "Bugünkü istatistiklerim", goal: "Günlük hedef", minutes: "dk",
    readingToday: "Bugün okuma", podcastToday: "Bugün podcast",
    pagesToday: "Bugün sayfa", streak: "gün üst üste", bestStreak: "En iyi seri",
    last7: "Son 7 gün", addWidget: "Ana ekrana widget ekle",
    widgetReading: "Okumaya devam et", widgetPodcast: "Podcast oynatıcı",
    widgetStats: "SAAD istatistiklerim", totalReading: "Toplam okuma",
    totalListening: "Toplam dinleme" }
};
const KEY = "saad_stats_engine_v1";
const GOALS = [10, 15, 20, 30, 45, 60];
let ctxRef = null, started = false, state = null;
let readerOpen = false, lastActivityMs = 0, lastTickMs = 0;
let podcastPlaying = false, lastPodcast = null, syncTimer = null;
const seenPages = new Set();

function locale() {
  try {
    const l = (typeof window !== "undefined" && window.SaadI18n?.lang?.())
      || document.documentElement.lang
      || localStorage.getItem("saad-lang")
      || "ar";
    return LABELS[l] ? l : "ar";
  } catch (_) { return "ar"; }
}
function safeWidgetCoverUrl(raw) {
  const s = String(raw || "").trim();
  if (!/^https:\/\//i.test(s)) return "";
  const lower = s.toLowerCase();
  if (lower.includes(".r2.dev") || lower.includes("r2.cloudflarestorage.com")
      || lower.includes("firebasestorage.googleapis.com")) return "";
  return s;
}
function cleanWidgetBookId(raw) {
  const id = String(raw || "").trim();
  if (!id || id.includes("..") || /[\s<>"'`\\]/.test(id)) return "";
  return id.slice(0, 200);
}
/* Allow-listed in-progress reading list for the large widget (max 4).
   Only display/progress fields + safe public HTTPS cover URL leave JS. */
export function buildContinueReadingList(readingProgress, books, lastBook = null, maxItems = 4) {
  const limit = Math.max(1, Math.min(4, Number(maxItems) || 4));
  const progMap = readingProgress && typeof readingProgress === "object" ? readingProgress : {};
  const bookById = new Map();
  for (const b of Array.isArray(books) ? books : []) {
    const bid = cleanWidgetBookId(b?.id);
    if (bid) bookById.set(bid, b);
  }
  const lastId = cleanWidgetBookId(lastBook?.id);
  const candidates = new Map();
  const addEntry = (rawId, prog, isLast = false) => {
    const id = cleanWidgetBookId(rawId || prog?.bookId);
    if (!id || candidates.has(id)) return;
    const p = prog && typeof prog === "object" ? prog : {};
    const book = bookById.get(id) || {};
    const pct = Math.min(100, Math.round(num(p.percent ?? p.progressPercent)));
    const finished = p.finished === true || pct >= 100;
    if (finished) return;
    const page = num(p.page || p.currentPage);
    const updatedMs = num(
      p.updatedAtMs || p.lastReadAtMs
      || (typeof p.updatedAt?.toMillis === "function" ? p.updatedAt.toMillis() : 0)
      || (typeof p.updatedAt === "number" ? p.updatedAt : 0)
      || p.timestamp
    );
    if (!isLast && pct <= 0 && page <= 0 && updatedMs <= 0) return;
    const title = String(p.title || book.title || (isLast ? lastBook?.title : "") || "").trim().slice(0, 140);
    if (!title) return;
    const author = String(p.authorName || p.author || book.authorName || book.author || "").trim().slice(0, 100);
    const origin = (id.startsWith("local_") || p.origin === "local_device" || p.isLocal === true
      || (isLast && lastBook?.origin === "local_device"))
      ? "local_device" : "safaqat_cloud";
    candidates.set(id, {
      item: {
        bookId: id,
        origin,
        title,
        author,
        progressPercent: pct,
        currentPage: page,
        totalPages: num(p.totalPages || book.pages || book.pageCount),
        coverUrl: safeWidgetCoverUrl(book.coverUrl || book.cover || p.coverUrl || "")
      },
      isLast,
      updatedMs,
      pct
    });
  };
  if (lastId) addEntry(lastId, progMap[lastId], true);
  for (const [key, prog] of Object.entries(progMap)) {
    addEntry(key, prog, cleanWidgetBookId(key) === lastId);
  }
  return Array.from(candidates.values())
    .sort((a, b) => (Number(b.isLast) - Number(a.isLast))
      || (b.updatedMs - a.updatedMs)
      || (b.pct - a.pct))
    .slice(0, limit)
    .map((entry) => entry.item);
}
export function dayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function shiftDay(key, delta) {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return dayKey(d);
}
const num = (v) => Math.max(0, Number(v) || 0);

/* Zero-loss migration: legacy totals are kept and only ever raised. */
export function migrateStats(existing, legacy = {}) {
  const s = existing && typeof existing === "object" ? existing : {};
  const old = s.legacy || {};
  return {
    version: 1,
    legacy: {
      readingMinutes: Math.max(num(old.readingMinutes), num(legacy.readingMinutes)),
      listeningMinutes: Math.max(num(old.listeningMinutes), num(legacy.listeningMinutes)),
      booksCompleted: Math.max(num(old.booksCompleted), num(legacy.booksCompleted)),
      streakDays: Math.max(num(old.streakDays), num(legacy.streakDays)),
      lastActiveDate: String(legacy.lastActiveDate || old.lastActiveDate || "")
    },
    dailyGoalMinutes: GOALS.includes(Number(s.dailyGoalMinutes)) ? Number(s.dailyGoalMinutes) : 20,
    days: s.days && typeof s.days === "object" ? s.days : {},
    totalPages: num(s.totalPages),
    episodesCompleted: num(s.episodesCompleted),
    bestStreakDays: Math.max(num(s.bestStreakDays), num(legacy.streakDays)),
    lastNativeSeq: num(s.lastNativeSeq),
    migratedAt: s.migratedAt || Date.now()
  };
}
function dayOf(s, key) {
  if (!s.days[key]) s.days[key] = { readingSec: 0, podcastSec: 0, pages: 0 };
  return s.days[key];
}
export function computeSummary(s, today = dayKey()) {
  const t = s.days[today] || { readingSec: 0, podcastSec: 0, pages: 0 };
  const readingToday = Math.floor(num(t.readingSec) / 60);
  const podcastToday = Math.floor(num(t.podcastSec) / 60);
  const totalToday = readingToday + podcastToday;
  const goal = Number(s.dailyGoalMinutes) || 20;
  const active = (key) => {
    const d = s.days[key];
    return d && (num(d.readingSec) + num(d.podcastSec)) >= 180;
  };
  let current = 0;
  let cursor = active(today) ? today : shiftDay(today, -1);
  while (active(cursor)) { current += 1; cursor = shiftDay(cursor, -1); }
  if (!current && s.legacy.lastActiveDate >= shiftDay(today, -1)) {
    current = num(s.legacy.streakDays);
  }
  let best = Math.max(num(s.bestStreakDays), current, num(s.legacy.streakDays));
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const date = shiftDay(today, i - 6);
    const d = s.days[date] || { readingSec: 0, podcastSec: 0, pages: 0 };
    const r = Math.floor(num(d.readingSec) / 60), p = Math.floor(num(d.podcastSec) / 60);
    return { date, readingMinutes: r, podcastMinutes: p,
      totalMinutes: r + p, goalMet: r + p >= goal };
  });
  const sumMin = (field) => Object.values(s.days)
    .reduce((a, d) => a + Math.floor(num(d[field]) / 60), 0);
  return {
    date: today,
    readingMinutesToday: readingToday,
    podcastMinutesToday: podcastToday,
    totalMinutesToday: totalToday,
    pagesReadToday: num(t.pages),
    dailyGoalMinutes: goal,
    goalPercent: Math.min(100, Math.round((totalToday / goal) * 100)),
    currentStreakDays: current,
    bestStreakDays: best,
    last7Days,
    totalReadingMinutes: num(s.legacy.readingMinutes) + sumMin("readingSec"),
    totalListeningMinutes: num(s.legacy.listeningMinutes) + sumMin("podcastSec"),
    totalPages: num(s.totalPages),
    booksCompleted: num(s.legacy.booksCompleted),
    episodesCompleted: num(s.episodesCompleted)
  };
}
function load() {
  let existing = null;
  try { existing = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) {}
  state = migrateStats(existing, Store.stats || {});
  save();
  return state;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {}
}
function publish() {
  const summary = computeSummary(state);
  state.bestStreakDays = summary.bestStreakDays;
  // Keep the legacy Store.stats in step (totals only grow, never reset).
  if (Store.stats) {
    Store.stats.readingMinutes = Math.max(num(Store.stats.readingMinutes), summary.totalReadingMinutes);
    Store.stats.listeningMinutes = Math.max(num(Store.stats.listeningMinutes), summary.totalListeningMinutes);
    Store.stats.streakDays = Math.max(num(Store.stats.streakDays), summary.currentStreakDays);
    if (summary.totalMinutesToday > 0) Store.stats.lastActiveDate = summary.date;
  }
  save();
  if (typeof window !== "undefined") window.__SAAD_STATS__ = summary;
  AppEventBus.emit(APP_EVENTS.STATS_UPDATED, summary);
  scheduleWidgetSync(summary);
  renderIntoSettings(summary);
  return summary;
}
function scheduleWidgetSync(summary) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncWidgets(summary), 600);
}
async function syncWidgets(summary = computeSummary(state)) {
  let continueReading = null;
  let continueReadingList = [];
  try {
    const sc = JSON.parse(localStorage.getItem("saad_shortcuts_state_v1") || "{}");
    const last = sc.lastBook;
    continueReadingList = buildContinueReadingList(
      Store.readingProgress, Store.books, last, 4
    );
    const lastId = cleanWidgetBookId(last?.id);
    if (lastId) {
      const prog = Store.readingProgress?.[lastId] || {};
      const book = (Store.books || []).find((b) => String(b?.id || "") === lastId) || {};
      continueReading = {
        bookId: lastId,
        origin: last.origin === "local_device" || lastId.startsWith("local_")
          ? "local_device" : "safaqat_cloud",
        title: String(prog.title || book.title || last.title || "").trim().slice(0, 140),
        author: String(prog.authorName || prog.author || book.authorName || book.author || "").trim().slice(0, 100),
        progressPercent: Math.min(100, Math.round(num(prog.percent ?? prog.progressPercent))),
        currentPage: num(prog.page || prog.currentPage),
        totalPages: num(prog.totalPages || book.pages || book.pageCount),
        coverUrl: safeWidgetCoverUrl(book.coverUrl || book.cover || prog.coverUrl || "")
        // Cloud books stay shielded: display/progress fields only.
      };
    } else if (continueReadingList.length > 0) {
      continueReading = continueReadingList[0];
    }
    if (sc.lastEpisode?.id && !lastPodcast) {
      const epId = String(sc.lastEpisode.id);
      const epProg = Store.podcastProgress?.[epId] || {};
      lastPodcast = {
        episodeId: epId,
        title: String(sc.lastEpisode.title || epProg.episodeTitle || ""),
        showTitle: String(sc.lastEpisode.podcastTitle || epProg.podcastTitle || ""),
        isPlaying: false,
        positionMs: num(epProg.currentTime) * 1000,
        durationMs: num(epProg.duration) * 1000,
        coverUrl: safeWidgetCoverUrl(sc.lastEpisode.artwork || epProg.artwork || ""),
        audioUrl: String(sc.lastEpisode.audioUrl || epProg.audioUrl || "").startsWith("https://") ? String(sc.lastEpisode.audioUrl || epProg.audioUrl) : ""
      };
    }
  } catch (_) {}
  const loc = locale();
  await NativeAndroidBridge.widgetsSyncSnapshot({
    locale: loc, isRtl: loc === "ar",
    continueReading, continueReadingList, podcast: lastPodcast, stats: summary
  }).catch(() => {});
}
async function mergeNativeDelta() {
  const delta = await NativeAndroidBridge.statsGetNativeDelta().catch(() => null);
  if (!delta?.days) return;
  let changed = false;
  for (const [date, sec] of Object.entries(delta.days)) {
    const known = num(state.days[date]?.nativePodcastSec);
    const add = Math.max(0, num(sec) - known);
    if (add > 0) {
      const d = dayOf(state, date);
      d.podcastSec = num(d.podcastSec) + add;
      d.nativePodcastSec = num(sec);
      changed = true;
    }
  }
  if (num(delta.seq) > state.lastNativeSeq) {
    state.lastNativeSeq = num(delta.seq); changed = true;
  }
  if (changed) publish();
}
function tick() {
  const now = Date.now();
  const elapsed = Math.min(30, Math.max(0, Math.round((now - lastTickMs) / 1000)));
  lastTickMs = now;
  if (!elapsed) return;
  let changed = false;
  // Anti-AFK: reading counts only in foreground with recent activity.
  if (readerOpen && document.visibilityState === "visible" &&
      now - lastActivityMs < 90_000) {
    dayOf(state, dayKey()).readingSec += elapsed;
    changed = true;
  }
  // Web preview counts listening here; on Android the native service
  // counts it (even locked / in the car) and mergeNativeDelta adds it.
  if (podcastPlaying && !NativeAndroidBridge.isNative()) {
    dayOf(state, dayKey()).podcastSec += elapsed;
    changed = true;
  }
  if (changed) {
    NativeAndroidBridge.reminderMarkReadToday("").catch(() => {});
    publish();
  }
}
function renderIntoSettings(summary) {
  const host = document.querySelector(".stats-widget");
  if (!host) return;
  const m = LABELS[locale()];
  let box = host.querySelector(".saad-stats-engine");
  if (!box) {
    box = document.createElement("div");
    box.className = "saad-stats-engine";
    host.appendChild(box);
  }
  const max7 = Math.max(1, ...summary.last7Days.map((d) => d.totalMinutes));
  const bars = summary.last7Days.map((d) =>
    `<span title="${d.date}" style="display:inline-block;width:10px;margin-inline:2px;vertical-align:bottom;height:${Math.max(3, Math.round((d.totalMinutes / max7) * 36))}px;border-radius:3px;background:${d.goalMet ? "#C4324B" : "rgba(196,50,75,.35)"}"></span>`).join("");
  const goalBtns = GOALS.map((g) =>
    `<button type="button" data-stats-goal="${g}" style="min-height:44px;min-width:44px;padding:6px 12px;border-radius:999px;border:1px solid ${g === summary.dailyGoalMinutes ? "rgba(255,255,255,.35)" : "var(--glass-border,rgba(196,50,75,.35))"};background:${g === summary.dailyGoalMinutes ? "linear-gradient(150deg,rgba(196,50,75,.92),rgba(143,29,49,.92))" : "var(--glass-bg,transparent)"};color:${g === summary.dailyGoalMinutes ? "#FFF8F4" : "inherit"};cursor:pointer">${g}</button>`).join(" ");
  const pin = NativeAndroidBridge.isNative()
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="btn btn-soft btn-sm" data-pin-widget="reading" style="min-height:44px">${m.widgetReading}</button>
        <button type="button" class="btn btn-soft btn-sm" data-pin-widget="podcast" style="min-height:44px">${m.widgetPodcast}</button>
        <button type="button" class="btn btn-soft btn-sm" data-pin-widget="stats" style="min-height:44px">${m.widgetStats}</button></div>`
    : "";
  box.innerHTML = `
    <div style="margin-top:10px">
      <strong>${m.today}: ${summary.totalMinutesToday} / ${summary.dailyGoalMinutes} ${m.minutes} (${summary.goalPercent}%)</strong>
      <div style="height:8px;border-radius:99px;background:rgba(196,50,75,.18);overflow:hidden;margin:6px 0">
        <div style="height:100%;width:${summary.goalPercent}%;background:#C4324B"></div></div>
      <div>${m.readingToday} ${summary.readingMinutesToday} · ${m.podcastToday} ${summary.podcastMinutesToday} · ${m.pagesToday} ${summary.pagesReadToday}</div>
      <div>${m.streak}: ${summary.currentStreakDays} · ${m.bestStreak}: ${summary.bestStreakDays}</div>
      <div aria-label="${m.last7}" style="margin:6px 0">${bars}</div>
      <div>${m.goal}: ${goalBtns}</div>
      ${pin ? `<div style="margin-top:8px">${m.addWidget}${pin}</div>` : ""}
    </div>`;
  box.querySelectorAll("[data-stats-goal]").forEach((b) =>
    b.addEventListener("click", () => {
      state.dailyGoalMinutes = Number(b.dataset.statsGoal);
      publish();
    }));
  box.querySelectorAll("[data-pin-widget]").forEach((b) =>
    b.addEventListener("click", () =>
      NativeAndroidBridge.widgetsRequestPin(b.dataset.pinWidget).catch(() => {})));
}

export const StatsEngine = {
  init(ctx) {
    ctxRef = ctx || ctxRef;
    if (started || !isFeatureEnabled("task10")) return;
    started = true;
    load();
    publish();
    lastTickMs = Date.now();
    lastActivityMs = Date.now();
    setInterval(tick, 15_000);
    const activity = () => { lastActivityMs = Date.now(); };
    ["pointerdown", "keydown", "touchstart", "scroll"].forEach((e) =>
      document.addEventListener(e, activity, { passive: true }));
    AppEventBus.on(APP_EVENTS.READER_OPENED, () => {
      readerOpen = true; activity(); scheduleWidgetSync();
    });
    AppEventBus.on(APP_EVENTS.READER_CLOSED, () => {
      readerOpen = false; tick(); publish();
    });
    AppEventBus.on(APP_EVENTS.READING_PROGRESS_UPDATED, (d) => {
      activity();
      const page = num(d?.page || d?.currentPage);
      const id = String(d?.bookId || d?.id || "");
      if (id && page) {
        const key = `${id}:${page}`;
        if (!seenPages.has(key)) {
          seenPages.add(key);
          const day = dayOf(state, dayKey());
          day.pages = num(day.pages) + 1;
          state.totalPages = num(state.totalPages) + 1;
        }
      }
      NativeAndroidBridge.reminderMarkReadToday(d?.title || "").catch(() => {});
      publish();
    });
    AppEventBus.on(APP_EVENTS.PODCAST_STATE_CHANGED, (d) => {
      podcastPlaying = d?.state === "playing" || Boolean(d?.isPlaying ?? d?.playing);
      const ep = d?.item || d?.episode;
      if (ep?.id) {
        const eid = String(ep.id);
        const keep = lastPodcast && lastPodcast.episodeId === eid ? lastPodcast : null;
        lastPodcast = { episodeId: eid, title: ep.title || keep?.title || "",
          showTitle: ep.showTitle || ep.podcastTitle || keep?.showTitle || "",
          isPlaying: podcastPlaying,
          positionMs: d?.positionMs != null ? num(d.positionMs) : num(keep?.positionMs),
          durationMs: d?.durationMs != null ? num(d.durationMs) : num(keep?.durationMs),
          coverUrl: safeWidgetCoverUrl(ep.coverUrl || ep.artwork || ep.image || d?.artwork || keep?.coverUrl),
          audioUrl: String(ep.audioUrl || ep.audio || d?.audioUrl || keep?.audioUrl || "").startsWith("https://") ? String(ep.audioUrl || ep.audio || d?.audioUrl || keep?.audioUrl) : "" };
      } else if (lastPodcast) lastPodcast.isPlaying = podcastPlaying;
      if (!podcastPlaying) { tick(); mergeNativeDelta(); }
      publish();
    });
    AppEventBus.on(APP_EVENTS.PODCAST_PROGRESS_UPDATED, (d) => {
      if (lastPodcast) {
        lastPodcast.positionMs = num(d?.positionMs || lastPodcast.positionMs);
        lastPodcast.durationMs = num(d?.durationMs || lastPodcast.durationMs);
      }
    });
    AppEventBus.on(APP_EVENTS.LOCALE_CHANGED, () => publish());
    AppEventBus.on(APP_EVENTS.APP_READY, () => { load(); mergeNativeDelta(); publish(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") { lastTickMs = Date.now(); mergeNativeDelta(); }
      else tick();
    });
    const viewHost = document.getElementById("app-view");
    if (viewHost && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => {
        if (viewHost.querySelector(".stats-widget") &&
            !viewHost.querySelector(".saad-stats-engine")) {
          renderIntoSettings(computeSummary(state));
        }
      }).observe(viewHost, { childList: true });
    }
  },
  summary: () => computeSummary(state || load()),
  migrateStats, computeSummary, buildContinueReadingList
};
