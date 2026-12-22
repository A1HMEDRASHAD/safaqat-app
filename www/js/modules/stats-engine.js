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
  totalListening: "إجمالي الاستماع",
  flameStreak: "شعلة الاستمرارية", totalDays: "يوم نشاط إجمالاً",
  points: "نقطة", freezes: "تجميد متاح", frozenUsed: "حمت التجميدة سلسلتك",
  todayDone: "أنجزت قراءة اليوم، الشعلة مشتعلة", todayStarted: "بدأت القراءة، أكمل حدّ اليوم ليثبت اشتعالها", todayPending: "افتح كتاباً وابدأ القراءة اليوم لتشعل الشعلة",
  flexibleGoal: "حدّ اليوم المرن", buyFreeze: "تجميدة بـ100 نقطة",
  freezeHint: "التجميدة تحمي سلسلتك إن فاتك يوم، وتُكتسب كل 7 أيام متتالية",
  pageTitle: "إحصائياتي والشعلة والأهداف", myStats: "إحصائياتي",
  streakDays: "أيام الاستمرارية", booksDone: "كتب أتممت قراءتها",
  readingTime: "وقت القراءة", listeningTime: "وقت البودكاست", back: "رجوع"
};
const LABELS = {
  ar: STATS_MSG,
  en: { today: "My stats today", goal: "Daily goal", minutes: "min",
    readingToday: "Reading today", podcastToday: "Podcast today",
    pagesToday: "Pages today", streak: "day streak", bestStreak: "Best streak",
    last7: "Last 7 days", addWidget: "Add widget to home screen",
    widgetReading: "Continue reading", widgetPodcast: "Podcast player",
    widgetStats: "My SAAD stats", totalReading: "Total reading",
    totalListening: "Total listening",
    flameStreak: "Streak flame", totalDays: "total active days",
    points: "points", freezes: "freezes ready", frozenUsed: "A freeze saved your streak",
    todayDone: "Today's reading done, flame is lit", todayStarted: "Reading started — reach today's minimum to keep it lit", todayPending: "Open a book and start reading today to light the flame",
    flexibleGoal: "Flexible daily minimum", buyFreeze: "Freeze for 100 points",
    freezeHint: "A freeze protects your streak if you miss a day; earn one every 7-day streak",
    pageTitle: "My stats, flame & goals", myStats: "My stats",
    streakDays: "Streak days", booksDone: "Books finished",
    readingTime: "Reading time", listeningTime: "Podcast time", back: "Back" },
  tr: { today: "Bugünkü istatistiklerim", goal: "Günlük hedef", minutes: "dk",
    readingToday: "Bugün okuma", podcastToday: "Bugün podcast",
    pagesToday: "Bugün sayfa", streak: "gün üst üste", bestStreak: "En iyi seri",
    last7: "Son 7 gün", addWidget: "Ana ekrana widget ekle",
    widgetReading: "Okumaya devam et", widgetPodcast: "Podcast oynatıcı",
    widgetStats: "SAAD istatistiklerim", totalReading: "Toplam okuma",
    totalListening: "Toplam dinleme",
    flameStreak: "Seri alevi", totalDays: "toplam aktif gün",
    points: "puan", freezes: "dondurma hazır", frozenUsed: "Dondurma serini korudu",
    todayDone: "Bugünkü okuma tamam, alev yanıyor", todayStarted: "Okuma başladı — yanık kalması için günlük alt sınıra ulaş", todayPending: "Alevi yakmak için bugün bir kitap açıp okumaya başla",
    flexibleGoal: "Esnek günlük alt sınır", buyFreeze: "100 puana dondurma",
    freezeHint: "Dondurma bir gün kaçırırsan serini korur; her 7 günlük seride kazanılır",
    pageTitle: "İstatistiklerim, alev ve hedefler", myStats: "İstatistiklerim",
    streakDays: "Seri günleri", booksDone: "Bitirdiğim kitaplar",
    readingTime: "Okuma süresi", listeningTime: "Podcast süresi", back: "Geri" }
};
const KEY = "saad_stats_engine_v1";
const GOALS = [10, 15, 20, 30, 45, 60];
let ctxRef = null, started = false, state = null;
let readerOpen = false, lastActivityMs = 0, lastTickMs = 0;
let podcastPlaying = false, lastPodcast = null, syncTimer = null;
let lastFlameState = null, lastPublishDate = "";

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
    streakThresholdMin: [3, 5, 10, 20].includes(Number(s.streakThresholdMin)) ? Number(s.streakThresholdMin) : 3,
    freezesAvailable: s.freezesAvailable == null ? 1 : Math.min(3, num(s.freezesAvailable)),
    frozenDays: Array.isArray(s.frozenDays) ? s.frozenDays.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-60) : [],
    freezeMilestones: Array.isArray(s.freezeMilestones) ? s.freezeMilestones.map(num) : [],
    pointsSpent: num(s.pointsSpent),
    lastNativeSeq: num(s.lastNativeSeq),
    migratedAt: s.migratedAt || Date.now()
  };
}
function dayOf(s, key) {
  if (!s.days[key]) s.days[key] = { readingSec: 0, podcastSec: 0, pages: 0 };
  return s.days[key];
}
export function computeSummary(s, today = dayKey(), opts = {}) {
  const t = s.days[today] || { readingSec: 0, podcastSec: 0, pages: 0 };
  const readingToday = Math.floor(num(t.readingSec) / 60);
  const podcastToday = Math.floor(num(t.podcastSec) / 60);
  const totalToday = readingToday + podcastToday;
  const goal = Number(s.dailyGoalMinutes) || 20;
  const thresholdSec = ([3, 5, 10, 20].includes(Number(s.streakThresholdMin)) ? Number(s.streakThresholdMin) : 3) * 60;
  const active = (key) => {
    const d = s.days[key];
    return d && ((num(d.readingSec) + num(d.podcastSec)) >= thresholdSec || num(d.pages) >= 5);
  };
  const frozen = new Set(Array.isArray(s.frozenDays) ? s.frozenDays : []);
  /* Ahmed 2026-12-22: the flame must be REAL. It ignites only when a
     book is actually being read today (live reader, or today's reading
     reaching the flexible minimum / 5 pages). Yesterday's streak alone
     never lights it: before today's reading it is grey/frozen, and if
     he stops before the minimum it freezes as a dim ember. Podcast
     listening still counts toward streak/stats, but does not ignite
     the reading flame. */
  const readingSecToday = num(t.readingSec);
  const readingStartedToday = readingSecToday > 0 || num(t.pages) > 0;
  const flameThresholdMetToday = readingSecToday >= thresholdSec || num(t.pages) >= 5;
  const flameState = (flameThresholdMetToday || opts.readerActive === true)
    ? "lit" : readingStartedToday ? "ember" : "grey";
  let current = 0;
  let cursor = (active(today) || frozen.has(today)) ? today : shiftDay(today, -1);
  while (active(cursor) || frozen.has(cursor)) { current += 1; cursor = shiftDay(cursor, -1); }
  /* Ahmed 2026-12-22 fairness fix: legacy streakDays is history only
     (best streak); it must never resurrect a dead current streak when
     yesterday was merely token activity below the threshold. */
  let best = Math.max(num(s.bestStreakDays), current, num(s.legacy.streakDays));
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const date = shiftDay(today, i - 6);
    const d = s.days[date] || { readingSec: 0, podcastSec: 0, pages: 0 };
    const r = Math.floor(num(d.readingSec) / 60), p = Math.floor(num(d.podcastSec) / 60);
    return { date, readingMinutes: r, podcastMinutes: p, pages: num(d.pages),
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
    episodesCompleted: num(s.episodesCompleted),
    streakThresholdMin: thresholdSec / 60,
    todayActive: Boolean(active(today)),
    readingStartedToday, flameThresholdMetToday,
    flameState: (flameState === "grey" && current > 0 && frozen.has(shiftDay(today, -1))) ? "frozen" : flameState,
    flameLit: flameState === "lit",
    /* درجات حمراء حسب طول السلسلة: 1-6 فاتح، 7-29، 30-99، 100+ عميق */
    flameTier: current >= 100 ? 4 : current >= 30 ? 3 : current >= 7 ? 2 : current >= 1 ? 1 : 0,
    streakReset: current === 0,
    totalActiveDays: Object.keys(s.days).filter((k) => active(k)).length,
    freezesAvailable: Math.min(3, num(s.freezesAvailable)),
    frozenDays: [...frozen],
    points: Math.max(0, Object.entries(s.days).reduce((sum, [key, d]) => {
      const mins = Math.floor((num(d.readingSec) + num(d.podcastSec)) / 60);
      return sum + (active(key) ? 10 : 0) + Math.min(mins, 60) + Math.min(num(d.pages) * 2, 40) + (mins >= goal ? 20 : 0);
    }, 0) - num(s.pointsSpent)),
    pointsToday: (active(today) ? 10 : 0) + Math.min(totalToday, 60)
      + Math.min(num(t.pages) * 2, 40) + (totalToday >= goal ? 20 : 0)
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
/* Duolingo-style freeze: a missed yesterday is auto-frozen (once) when a
   freeze is available and a live streak would otherwise break; a new
   freeze is earned at each 7-day milestone (max 3 held). */
export function reconcileStreak(s, today = dayKey()) {
  if (!s || typeof s !== "object") return s;
  s.frozenDays = Array.isArray(s.frozenDays) ? s.frozenDays : [];
  s.freezeMilestones = Array.isArray(s.freezeMilestones) ? s.freezeMilestones : [];
  if (s.freezesAvailable == null) s.freezesAvailable = 1;
  const thresholdSec = ([3, 5, 10, 20].includes(Number(s.streakThresholdMin)) ? Number(s.streakThresholdMin) : 3) * 60;
  const active = (key) => { const d = s.days?.[key]; return d && ((num(d.readingSec) + num(d.podcastSec)) >= thresholdSec || num(d.pages) >= 5); };
  /* Fairness fix: settle EVERY missed day since the last active/frozen
     day, consuming one freeze per missed day while available — a
     two-day absence with two freezes keeps the streak even though
     settlement never ran while away. No freeze is spent before the
     first ever active day, and none for today (still in progress). */
  const frozenSet = new Set(s.frozenDays);
  let lastAlive = "";
  for (const key of Object.keys(s.days || {})) {
    if (key < today && active(key) && key > lastAlive) lastAlive = key;
  }
  for (const key of frozenSet) {
    if (key < today && key > lastAlive) lastAlive = key;
  }
  let streakBroken = false;
  if (lastAlive) {
    let cursor = shiftDay(lastAlive, 1);
    while (cursor < today) {
      if (!active(cursor) && !frozenSet.has(cursor)) {
        if (num(s.freezesAvailable) > 0) {
          s.frozenDays.push(cursor);
          frozenSet.add(cursor);
          s.freezesAvailable = num(s.freezesAvailable) - 1;
        } else { streakBroken = true; break; } /* later days need no freeze */
      }
      cursor = shiftDay(cursor, 1);
    }
  }
  const summary = computeSummary(s, today);
  /* Fairness fix: when the streak has actually broken, milestones
     reset so reaching 7/14/… again earns a freeze again. */
  if ((streakBroken || summary.currentStreakDays === 0) && s.freezeMilestones.length) {
    s.freezeMilestones = [];
  }
  const milestone = Math.floor(summary.currentStreakDays / 7) * 7;
  if (milestone >= 7 && !s.freezeMilestones.includes(milestone)) {
    s.freezeMilestones.push(milestone);
    s.freezesAvailable = Math.min(3, num(s.freezesAvailable) + 1);
  }
  return s;
}
function readerIsActive() {
  return readerOpen
    && (typeof document === "undefined" || document.visibilityState === "visible")
    && Date.now() - lastActivityMs < 90_000;
}
function currentSummary() {
  return computeSummary(state, dayKey(), { readerActive: readerIsActive() });
}
function publish() {
  reconcileStreak(state);
  const summary = currentSummary();
  lastFlameState = summary.flameState;
  lastPublishDate = summary.date;
  state.bestStreakDays = summary.bestStreakDays;
  // Keep the legacy Store.stats in step (totals only grow, never reset).
  if (Store.stats) {
    Store.stats.readingMinutes = Math.max(num(Store.stats.readingMinutes), summary.totalReadingMinutes);
    Store.stats.listeningMinutes = Math.max(num(Store.stats.listeningMinutes), summary.totalListeningMinutes);
    Store.stats.streakDays = summary.currentStreakDays; // تصفير فعلي عند فوات يوم بلا تجميدة، والأفضل محفوظ وحده
    Store.stats.bestStreakDays = summary.bestStreakDays;
    if (summary.totalMinutesToday > 0) Store.stats.lastActiveDate = summary.date;
  }
  save();
  if (typeof window !== "undefined") window.__SAAD_STATS__ = summary;
  AppEventBus.emit(APP_EVENTS.STATS_UPDATED, summary);
  scheduleWidgetSync(summary);
  renderStatsPageBody(summary);
  renderHomeFlame(summary);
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
  } else if (dayKey() !== lastPublishDate
      || currentSummary().flameState !== lastFlameState) {
    /* Stopped reading (idle past the anti-AFK window) or a new day:
       re-render so the flame visibly freezes/greys instead of
       staying lit from earlier. */
    publish();
  }
}
function renderStatsPageBody(summary) {
  const host = document.querySelector(".saad-stats-page .stats-widget");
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
  ensureFlameStyle();
  box.innerHTML = `
    ${flameSectionHtml(summary, m)}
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
  bindFlameControls(box);
  box.querySelectorAll("[data-pin-widget]").forEach((b) =>
    b.addEventListener("click", () =>
      NativeAndroidBridge.widgetsRequestPin(b.dataset.pinWidget).catch(() => {})));
}

const FLAME_SVG = `<svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true"><defs><linearGradient id="saadFlameG" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#7E1428"/><stop offset=".55" stop-color="#C4324B"/><stop offset="1" stop-color="#EC6B7E"/></linearGradient></defs><path fill="url(#saadFlameG)" d="M12 2.5c.6 3.2-.7 4.9-2 6.6C8.7 10.8 7.5 12.3 7.5 14.6a4.6 4.6 0 0 0 9.2 0c0-1.5-.7-2.7-1.5-3.9-.3 1-.9 1.7-1.8 2.1.4-2.9-.2-6.8-1.4-10.3zM12 21.5a6.9 6.9 0 0 1-6.9-6.9c0-2.9 1.6-5 3-6.9C9.7 5.6 11 3.9 11 1.6c2.9 1.9 4.4 4.4 4.7 7 .8-.5 1.4-1.2 1.9-2.2 1.2 1.9 1.9 4 1.9 6.2A7.5 7.5 0 0 1 12 21.5z" opacity=".96"/></svg>`;
function ensureFlameStyle() {
  if (document.getElementById("saad-flame-style")) return;
  const st = document.createElement("style");
  st.id = "saad-flame-style";
  /* Ahmed 2026-12-22: the flame is ALWAYS red with a living glow.
     Lit today = vivid Garnet flame, clear flicker, strong glow.
     Not read yet / ember / frozen = faint red ember, slow calm glow,
     never pale grey or blue. */
  st.textContent = `@keyframes saadFlameFlicker{0%,100%{transform:scale(1,1) rotate(-1.6deg)}30%{transform:scale(1.04,1.09) rotate(1.2deg)}55%{transform:scale(.98,1.03) rotate(-.6deg)}78%{transform:scale(1.05,1.11) rotate(1.8deg)}}
  @keyframes saadFlameGlow{0%,100%{filter:drop-shadow(0 0 5px rgba(236,107,126,.75)) drop-shadow(0 5px 12px rgba(196,50,75,.55))}50%{filter:drop-shadow(0 0 10px rgba(236,107,126,.95)) drop-shadow(0 7px 18px rgba(158,27,50,.7))}}
  @keyframes saadEmberGlow{0%,100%{transform:scale(1,1);filter:drop-shadow(0 0 5px rgba(236,107,126,.8)) drop-shadow(0 4px 10px rgba(196,50,75,.55))}50%{transform:scale(1.03,1.06);filter:drop-shadow(0 0 9px rgba(236,107,126,.95)) drop-shadow(0 6px 14px rgba(158,27,50,.65))}}
  .saad-flame-lit svg{animation:saadFlameFlicker 1.45s ease-in-out infinite,saadFlameGlow 1.45s ease-in-out infinite;transform-origin:50% 88%;will-change:transform,filter}
  .saad-flame-ember svg{animation:saadEmberGlow 3.2s ease-in-out infinite;transform-origin:50% 88%;opacity:.96}
  .saad-flame-frozen svg{animation:saadEmberGlow 4s ease-in-out infinite;transform-origin:50% 88%;opacity:.92}
  .saad-flame-dim svg{animation:saadEmberGlow 3.6s ease-in-out infinite;transform-origin:50% 88%;opacity:.94}
  @media (prefers-reduced-motion:reduce){.saad-flame-lit svg,.saad-flame-ember svg,.saad-flame-frozen svg,.saad-flame-dim svg{animation:none}}`;
  document.head.appendChild(st);
}
/* Ahmed 2026-12-22: flame+stats+goals live on their OWN page (#stats),
   never in settings/account. The banner shows only the animated flame
   with its number and goal line, no capsule; tapping opens that page. */
const FLAME_TIER_RED = ["#C4556B", "#EC6B7E", "#C4324B", "#9E1B32", "#7E1428"];
function flameClass(summary) {
  return summary.flameState === "lit" ? "saad-flame-lit"
    : summary.flameState === "frozen" ? "saad-flame-frozen"
    : summary.flameState === "ember" ? "saad-flame-ember" : "saad-flame-dim";
}
function flameNumberColor(summary) {
  /* Always red: ember/frozen/not-yet-read are muted Garnet, lit is
     the vivid tier red. */
  if (summary.flameState === "frozen") return "#A94A5E";
  if (summary.flameState === "ember") return "#B23A52";
  if (summary.flameState === "grey") return "#B4556B";
  return FLAME_TIER_RED[summary.flameTier || 1];
}
function flameSectionHtml(summary, m) {
  const week = summary.last7Days.map((d) => {
    const frozenDay = summary.frozenDays.includes(d.date);
    const isToday = d.date === summary.date;
    const on = d.readingMinutes >= summary.streakThresholdMin || num(d.pages) >= 5
      || frozenDay || (isToday && summary.flameState !== "grey");
    return `<span title="${d.date}" style="width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-size:13px;font-weight:800;color:${on ? "#FFF8F4" : "var(--sfq-text-muted,#7A6268)"};background:${frozenDay ? "linear-gradient(150deg,#38BDF8,#0369A1)" : on ? "linear-gradient(150deg,#EC6B7E,#9E1B32)" : "rgba(196,50,75,.12)"}">${frozenDay ? '<svg width=15 height=15 viewBox="0 0 24 24" fill=none stroke=#FFF8F4 stroke-width=2.2 stroke-linecap=round aria-hidden=true><path d="M12 2v20M4 6l16 12M20 6L4 18"/></svg>' : on ? FLAME_SVG.replace('width="44" height="44"', 'width="17" height="17"') : "·"}</span>`;
  }).join("");
  const chips = [3, 5, 10, 20].map((g) =>
    `<button type="button" data-flame-threshold="${g}" style="min-height:40px;padding:5px 13px;border-radius:999px;cursor:pointer;font:inherit;font-weight:700;border:1px solid ${g === summary.streakThresholdMin ? "transparent" : "var(--glass-border,rgba(196,50,75,.35))"};background:${g === summary.streakThresholdMin ? "linear-gradient(150deg,#EC6B7E,#9E1B32)" : "var(--glass-bg,transparent)"};color:${g === summary.streakThresholdMin ? "#FFF8F4" : "inherit"}">${g} ${m.minutes}</button>`).join(" ");
  return `<div class="saad-flame-in-stats" style="margin-top:12px">
    <div style="display:flex;align-items:center;gap:14px">
      <div class="${flameClass(summary)}" style="flex:0 0 auto;text-align:center">${FLAME_SVG}
        <div style="font-size:24px;font-weight:900;line-height:1;color:${flameNumberColor(summary)}">${summary.currentStreakDays}</div></div>
      <div style="flex:1;min-width:0">
        <strong style="font-size:17px;font-family:var(--sfq-font-heading,inherit)">${m.flameStreak}</strong>
        <div style="color:var(--sfq-text-secondary,#5E4A4F);line-height:1.7">${summary.flameThresholdMetToday ? m.todayDone : summary.flameState === "grey" ? m.todayPending : m.todayStarted}</div>
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">${week}</div>
      </div>
    </div>
    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:12px;font-weight:700">
      <span>${summary.totalActiveDays} ${m.totalDays}</span>
      <span>${summary.points} ${m.points}</span>
      <span>${summary.freezesAvailable} ${m.freezes}</span>
      <span>${m.bestStreak}: ${summary.bestStreakDays}</span>
    </div>
    <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <span style="font-weight:700">${m.flexibleGoal}:</span>${chips}
      <button type="button" data-flame-buy-freeze ${summary.points >= 100 && summary.freezesAvailable < 3 ? "" : "disabled"} style="min-height:40px;padding:5px 14px;border-radius:999px;cursor:pointer;font:inherit;font-weight:700;border:1px solid rgba(56,189,248,.5);background:rgba(56,189,248,.14);color:inherit;opacity:${summary.points >= 100 && summary.freezesAvailable < 3 ? 1 : .45}">${m.buyFreeze}</button>
    </div>
    <div style="margin-top:8px;color:var(--sfq-text-muted,#7A6268);font-size:13px;line-height:1.7">${m.freezeHint}</div>
  </div>`;
}
function bindFlameControls(root) {
  root.querySelectorAll("[data-flame-threshold]").forEach((b) =>
    b.addEventListener("click", () => { state.streakThresholdMin = Number(b.dataset.flameThreshold); publish(); }));
  root.querySelector("[data-flame-buy-freeze]")?.addEventListener("click", () => {
    const cur = computeSummary(state);
    if (cur.points < 100 || num(state.freezesAvailable) >= 3) return;
    state.pointsSpent = num(state.pointsSpent) + 100;
    state.freezesAvailable = Math.min(3, num(state.freezesAvailable) + 1);
    publish();
  });
}

/* Dedicated stats/flame/goals page (#stats) — totals tiles moved here
   from settings intact, flame system + goals + widget pin below them. */
function renderStatsPage(container) {
  if (!container) return;
  if (!state) load();
  const summary = currentSummary();
  const m = LABELS[locale()];
  const statStreak = summary.currentStreakDays;
  const statReading = Math.max(0, Number(Store.stats?.readingMinutes || 0), summary.totalReadingMinutes);
  const statListening = Math.max(0, Number(Store.stats?.listeningMinutes || 0), summary.totalListeningMinutes);
  const statBooks = Math.max(
    Number(Store.stats?.booksCompleted || 0),
    Object.values(Store.readingProgress || {}).filter((x) => x && (x.finished === true || Number(x.percent || 0) >= 100)).length
  );
  const statTimeMax = Math.max(statReading, statListening);
  const statReadingPct = statTimeMax ? Math.round((statReading / statTimeMax) * 100) : 0;
  const statListeningPct = statTimeMax ? Math.round((statListening / statTimeMax) * 100) : 0;
  const statStreakDots = Array.from({ length: 7 }, (_, i) =>
    `<span class="stats-dot${i < Math.min(statStreak, 7) ? " is-on" : ""}"></span>`).join("");
  ensureFlameStyle();
  container.innerHTML = `
    <div class="page-stack saad-stats-page">
      <div class="section-head" style="margin-bottom:0;">
        <div class="section-title-group">
          <span class="${flameClass(summary)}" style="display:inline-grid;place-items:center">${FLAME_SVG.replace('width="44" height="44"', 'width="30" height="30"')}</span>
          <h1 class="section-title">${m.pageTitle}</h1>
          <strong style="font-size:20px;font-weight:900;color:${flameNumberColor(summary)}">${summary.currentStreakDays}</strong>
        </div>
        <button type="button" class="icon-btn" data-stats-back aria-label="${m.back}">
          <i data-lucide="arrow-right"></i>
        </button>
      </div>
      <section class="reading-streak-banner stats-widget" aria-label="${m.myStats}">
        <header class="stats-widget-head">
          <span class="stats-widget-title"><i data-lucide="bar-chart-3"></i><span>${m.myStats}</span></span>
          <span class="stats-streak-dots" aria-hidden="true">${statStreakDots}</span>
        </header>
        <div class="stats-widget-grid">
          <div class="streak-metric stats-tile is-streak">
            <span class="stats-tile-icon"><i data-lucide="flame"></i></span>
            <strong>${statStreak}</strong><small>${m.streakDays}</small>
          </div>
          <div class="streak-metric stats-tile is-books">
            <span class="stats-tile-icon"><i data-lucide="book-open-check"></i></span>
            <strong>${statBooks}</strong><small>${m.booksDone}</small>
          </div>
          <div class="streak-metric stats-tile is-reading">
            <span class="stats-tile-icon"><i data-lucide="book-open"></i></span>
            <strong>${statReading} ${m.minutes}</strong><small>${m.readingTime}</small>
            <span class="stats-bar" aria-hidden="true"><span style="width:${statReadingPct}%"></span></span>
          </div>
          <div class="streak-metric stats-tile is-listening">
            <span class="stats-tile-icon"><i data-lucide="podcast"></i></span>
            <strong>${statListening} ${m.minutes}</strong><small>${m.listeningTime}</small>
            <span class="stats-bar" aria-hidden="true"><span style="width:${statListeningPct}%"></span></span>
          </div>
        </div>
      </section>
    </div>`;
  container.querySelector("[data-stats-back]")?.addEventListener("click", () => {
    if (window.history.length > 1) window.history.back();
    else window.SaadNavigate?.("discover");
  });
  renderStatsPageBody(summary);
  try { window.lucide?.createIcons?.(); } catch (_) {}
}
function renderHomeFlame(summary) {
  document.querySelector(".saad-flame-card")?.remove();
  /* Ahmed 2026-12-22: the flame lives INSIDE the top banner, in its
     middle — no capsule at all: just the animated flame, its number
     under it, and the thin goal line. Tapping opens #stats. */
  const inner = document.querySelector(".saad-header .header-inner");
  if (!inner) return;
  ensureFlameStyle();
  const m = LABELS[locale()];
  let chip = document.querySelector(".saad-flame-chip");
  if (!chip) {
    chip = document.createElement("button");
    chip.type = "button";
    chip.className = "saad-flame-chip";
    chip.addEventListener("click", () => window.SaadNavigate?.("stats"));
  }
  if (chip.parentElement !== inner) {
    const actions = inner.querySelector(".header-actions");
    if (actions) inner.insertBefore(chip, actions);
    else inner.appendChild(chip);
  }
  const flameText = summary.flameThresholdMetToday ? m.todayDone
    : summary.flameState === "grey" ? m.todayPending : m.todayStarted;
  chip.dataset.flameState = summary.flameState;
  chip.setAttribute("aria-label", `${m.flameStreak}: ${summary.currentStreakDays} · ${flameText}`);
  chip.title = flameText;
  chip.setAttribute("style", "display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:44px;min-height:56px;padding:2px 0;border:0;border-radius:0;background:transparent;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;cursor:pointer;font:inherit;color:inherit;flex:0 0 auto;-webkit-tap-highlight-color:transparent");
  chip.innerHTML = `<span class="${flameClass(summary)}" style="display:inline-grid;place-items:center;line-height:0">${FLAME_SVG.replace('width="44" height="44"', 'width="28" height="28"')}</span>
    <strong style="font-size:13px;font-weight:900;line-height:1;color:${flameNumberColor(summary)}">${summary.currentStreakDays}</strong>
    <span aria-hidden="true" style="width:30px;height:4px;border-radius:99px;background:rgba(196,50,75,.22);overflow:hidden;display:block"><span style="display:block;height:100%;width:${summary.goalPercent}%;background:${summary.flameState === "lit" ? "linear-gradient(90deg,#EC6B7E,#C4324B,#7E1428)" : "linear-gradient(90deg,#C4556B,#9E1B32)"};transition:width .5s ease"></span></span>`;
}

export const StatsEngine = {
  init(ctx) {
    ctxRef = ctx || ctxRef;
    if (started || !isFeatureEnabled("task10")) return;
    started = true;
    if (typeof window !== "undefined") window.SaadStatsPage = renderStatsPage;
    load();
    publish();
    lastTickMs = Date.now();
    lastActivityMs = Date.now();
    setInterval(tick, 15_000);
    const activity = () => { lastActivityMs = Date.now(); };
    ["pointerdown", "keydown", "touchstart", "scroll"].forEach((e) =>
      document.addEventListener(e, activity, { passive: true }));
    AppEventBus.on(APP_EVENTS.READER_OPENED, () => {
      readerOpen = true; activity(); publish();
    });
    AppEventBus.on(APP_EVENTS.READER_CLOSED, () => {
      readerOpen = false; tick(); publish();
    });
    AppEventBus.on(APP_EVENTS.READING_PROGRESS_UPDATED, (d) => {
      activity();
      const page = num(d?.page || d?.currentPage);
      const id = String(d?.bookId || d?.id || "");
      if (id && page) {
        /* Fairness fix: counted pages persist in today's own state,
           not session memory — restarting the app and re-flipping the
           same pages cannot re-earn the daily minimum/points. */
        const day = dayOf(state, dayKey());
        if (!Array.isArray(day.seenPageKeys)) day.seenPageKeys = [];
        const key = `${id}:${page}`;
        if (!day.seenPageKeys.includes(key)) {
          day.seenPageKeys.push(key);
          if (day.seenPageKeys.length > 2000) day.seenPageKeys = day.seenPageKeys.slice(-2000);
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
      if (document.visibilityState === "visible") { lastTickMs = Date.now(); mergeNativeDelta(); publish(); }
      else { tick(); publish(); }
    });
    const viewHost = document.getElementById("app-view");
    if (viewHost && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => {
        if (viewHost.querySelector(".saad-stats-page .stats-widget") &&
            !viewHost.querySelector(".saad-stats-engine")) {
          renderStatsPageBody(currentSummary());
        }
        if (!document.querySelector(".saad-header .saad-flame-chip")) {
          renderHomeFlame(currentSummary());
        }
      }).observe(viewHost, { childList: true });
    }
  },
  summary: () => { if (!state) load(); return currentSummary(); }, renderStatsPage,
  migrateStats, computeSummary, buildContinueReadingList, reconcileStreak
};
