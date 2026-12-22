/* Ext-03 pure backup core: schema, sanitising, smart merge.
   No imports, no DOM — the exact same code is verified in Node by
   scripts/verify-drive-backup.js. A backup is light JSON metadata only:
   never raw book files, never cloud file links, never tokens, and never
   the biometric-lock state (restoring must not lock a new device). */

export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_APP_ID = "com.safaqatkitabiya.saad";
export const BACKUP_MAX_BYTES = 5 * 1024 * 1024;
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const BACKUP_FILE_NAME = "saad-app-backup-v1.json";
export const BACKUP_FOLDER_NAME = "SAAD Backups";

const FORBIDDEN_KEY = /(token|password|secret|credential|biometric|ebookkey|filekey|privatekey|apikey|accesskey)/i;
const FORBIDDEN_VALUE = /(\.r2\.dev|r2\.cloudflarestorage\.com|cloudflarestorage\.com|firebasestorage\.googleapis\.com|saad_cloud_offline)/i;

export function isForbiddenBackupString(value) {
  return typeof value === "string" && FORBIDDEN_VALUE.test(value);
}

/* Deep-scrub: drop forbidden keys and any string carrying a raw cloud
   file link. Numbers/booleans/null pass; arrays/objects recurse with a
   depth cap so a hostile file cannot blow the stack. */
export function scrubBackupValue(value, depth = 0) {
  if (depth > 8) return null;
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return isForbiddenBackupString(value) ? "" : value.slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 2000).map((v) => scrubBackupValue(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 500)) {
      if (FORBIDDEN_KEY.test(k)) continue;
      out[k] = scrubBackupValue(v, depth + 1);
    }
    return out;
  }
  return null;
}

function pick(obj, keys) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  for (const k of keys) if (obj[k] !== undefined) out[k] = scrubBackupValue(obj[k]);
  return out;
}

const PROGRESS_KEYS = ["bookId", "id", "title", "authorName", "format", "sha256", "origin",
  "page", "currentPage", "current", "total", "totalPages", "percent", "progressPercent",
  "finished", "updatedAt", "updatedAtMs", "lastReadAtMs", "timestamp"];
const PODCAST_PROGRESS_KEYS = ["episodeId", "id", "podcastId", "title", "positionMs", "positionSec",
  "durationMs", "durationSec", "completed", "updatedAt", "updatedAtMs", "timestamp"];
const SUB_KEYS = ["id", "title", "feedUrl", "xmlUrl", "siteUrl", "htmlUrl", "imageUrl", "origin", "folderCategory"];
const MARK_KEYS = ["id", "kind", "bookId", "sha256", "title", "text", "quote", "note", "page",
  "createdAt", "createdAtMs", "updatedAt", "updatedAtMs", "sourcePackage"];
/* Safe-to-move preferences only. Biometric lock is deliberately absent. */
export const SAFE_PREF_KEYS = ["readerTheme", "readerMode", "readerFont", "readerFontSize",
  "readerLineHeight", "readerMargins", "readerDualPage", "readerSlimFooter", "readerAutoHideBars",
  "readerKeepAwake", "readerFullBleed", "readerCropMargins", "readerShowZoomControls",
  "readerZoomScale", "podcastSpeed", "podcastVoiceBoost", "podcastTrimSilence",
  "podcastAutoDeletePlayed", "podcastBufferMinutes", "podcastSkipBackSec", "podcastSkipFwdSec",
  "podcastNotificationsEnabled", "appTheme", "booksViewMode", "language", "theme"];

function mapOf(value, keys, limit = 2000) {
  const out = {};
  if (!value || typeof value !== "object") return out;
  for (const [k, v] of Object.entries(value).slice(0, limit)) {
    if (FORBIDDEN_KEY.test(k)) continue;
    out[String(k).slice(0, 300)] = pick(v, keys);
  }
  return out;
}
function listOf(value, keys, limit = 2000) {
  return (Array.isArray(value) ? value : []).slice(0, limit).map((v) => pick(v, keys));
}

export function sanitizeStats(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const days = {};
  if (s.days && typeof s.days === "object") {
    for (const [day, d] of Object.entries(s.days).slice(0, 1500)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      days[day] = pick(d, ["readingSec", "podcastSec", "pages", "readingMinutes", "listeningMinutes"]);
    }
  }
  return {
    days,
    dailyGoalMinutes: Number(s.dailyGoalMinutes || s.goalMinutes || 20) || 20,
    streakThresholdMin: Number(s.streakThresholdMin || 3) || 3,
    bestStreakDays: Number(s.bestStreakDays || 0) || 0,
    freezesAvailable: Math.min(3, Math.max(0, Number(s.freezesAvailable ?? 1) || 0)),
    frozenDays: (Array.isArray(s.frozenDays) ? s.frozenDays : []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 400),
    totalPages: Number(s.totalPages || 0) || 0,
    episodesCompleted: Number(s.episodesCompleted || 0) || 0,
    pointsSpent: Number(s.pointsSpent || 0) || 0,
    legacy: pick(s.legacy, ["readingMinutes", "listeningMinutes", "booksCompleted", "streakDays", "lastActiveDate"])
  };
}

/* Build the v1 package from plain section data (the sync module gathers
   it from Store/localStorage; tests feed it directly). */
export function buildBackupPackage(sections = {}, meta = {}) {
  const pkg = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appId: BACKUP_APP_ID,
    exportedAt: meta.exportedAt || new Date().toISOString(),
    deviceName: String(meta.deviceName || "").slice(0, 80),
    readingProgress: mapOf(sections.readingProgress, PROGRESS_KEYS),
    bookmarksAndQuotes: listOf(sections.bookmarksAndQuotes, MARK_KEYS),
    quickNotes: listOf(sections.quickNotes, MARK_KEYS, 500),
    podcasts: {
      subscriptions: listOf(sections.podcastSubscriptions, SUB_KEYS, 500),
      progress: mapOf(sections.podcastProgress, PODCAST_PROGRESS_KEYS)
    },
    stats: sanitizeStats(sections.stats),
    preferences: pick(sections.preferences, SAFE_PREF_KEYS)
  };
  return pkg;
}

export function backupByteSize(pkg) {
  return new TextEncoder().encode(JSON.stringify(pkg)).length;
}

/* Structural validation. Rejects anything that is not a v1 SAAD package,
   is oversized, or still carries forbidden material after scrubbing. */
export function validateBackupPackage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, code: "invalid_backup" };
  if (raw.schemaVersion !== BACKUP_SCHEMA_VERSION) return { ok: false, code: "unsupported_schema" };
  if (raw.appId !== BACKUP_APP_ID) return { ok: false, code: "wrong_app" };
  let size = 0;
  try { size = backupByteSize(raw); } catch (_) { return { ok: false, code: "invalid_backup" }; }
  if (size > BACKUP_MAX_BYTES) return { ok: false, code: "too_large" };
  const text = JSON.stringify(raw);
  if (FORBIDDEN_VALUE.test(text)) return { ok: false, code: "forbidden_content" };
  if (/"[^"]*(biometricLockEnabled|appBiometricLock)"\s*:/.test(text)) return { ok: false, code: "forbidden_content" };
  return { ok: true, code: "ok", sizeBytes: size };
}

/* Re-sanitise a parsed package through the same allow-lists used to
   build one, so restore never trusts remote shapes. */
export function normalizeBackupPackage(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  return buildBackupPackage({
    readingProgress: p.readingProgress,
    bookmarksAndQuotes: p.bookmarksAndQuotes,
    quickNotes: p.quickNotes,
    podcastSubscriptions: p.podcasts?.subscriptions,
    podcastProgress: p.podcasts?.progress,
    stats: p.stats,
    preferences: p.preferences
  }, { exportedAt: p.exportedAt, deviceName: p.deviceName });
}

function updatedMs(v) {
  if (!v || typeof v !== "object") return 0;
  const direct = Number(v.updatedAtMs || v.lastReadAtMs || v.timestamp || 0);
  if (direct > 0) return direct;
  if (typeof v.updatedAt === "number") return v.updatedAt;
  const parsed = Date.parse(v.updatedAt || "");
  return Number.isFinite(parsed) ? parsed : 0;
}
function mergeNewerMap(local, remote) {
  const out = { ...(local || {}) };
  for (const [k, v] of Object.entries(remote || {})) {
    if (!out[k] || updatedMs(v) > updatedMs(out[k])) out[k] = v;
  }
  return out;
}
function unionList(local, remote, keyOf) {
  const seen = new Map();
  for (const item of [...(local || []), ...(remote || [])]) {
    const key = keyOf(item);
    if (!key) continue;
    const prev = seen.get(key);
    if (!prev || updatedMs(item) > updatedMs(prev)) seen.set(key, item);
  }
  return [...seen.values()];
}
const markKey = (m) => String(m?.id || (m?.text || m?.quote ? `${m.bookId || m.sha256 || ""}|${m.text || m.quote}` : "")).slice(0, 500);
const subKey = (s) => String(s?.feedUrl || s?.xmlUrl || s?.id || "").trim().toLowerCase().replace(/\/+$/, "");

export function mergeStats(localRaw, remoteRaw) {
  const local = sanitizeStats(localRaw);
  const remote = sanitizeStats(remoteRaw);
  const days = {};
  for (const day of new Set([...Object.keys(local.days), ...Object.keys(remote.days)])) {
    const a = local.days[day] || {}, b = remote.days[day] || {};
    days[day] = {
      readingSec: Math.max(Number(a.readingSec || 0), Number(b.readingSec || 0)),
      podcastSec: Math.max(Number(a.podcastSec || 0), Number(b.podcastSec || 0)),
      pages: Math.max(Number(a.pages || 0), Number(b.pages || 0))
    };
  }
  return {
    days,
    dailyGoalMinutes: local.dailyGoalMinutes || remote.dailyGoalMinutes,
    streakThresholdMin: local.streakThresholdMin || remote.streakThresholdMin,
    bestStreakDays: Math.max(local.bestStreakDays, remote.bestStreakDays),
    freezesAvailable: Math.min(3, Math.max(local.freezesAvailable, remote.freezesAvailable)),
    frozenDays: [...new Set([...local.frozenDays, ...remote.frozenDays])].sort(),
    totalPages: Math.max(local.totalPages, remote.totalPages),
    episodesCompleted: Math.max(local.episodesCompleted, remote.episodesCompleted),
    pointsSpent: Math.max(local.pointsSpent, remote.pointsSpent),
    legacy: {
      readingMinutes: Math.max(Number(local.legacy.readingMinutes || 0), Number(remote.legacy.readingMinutes || 0)),
      listeningMinutes: Math.max(Number(local.legacy.listeningMinutes || 0), Number(remote.legacy.listeningMinutes || 0)),
      booksCompleted: Math.max(Number(local.legacy.booksCompleted || 0), Number(remote.legacy.booksCompleted || 0)),
      streakDays: Math.max(Number(local.legacy.streakDays || 0), Number(remote.legacy.streakDays || 0)),
      lastActiveDate: [local.legacy.lastActiveDate, remote.legacy.lastActiveDate].filter(Boolean).sort().pop() || ""
    }
  };
}

/* Smart merge: newest progress wins, stats take the daily maximum,
   marks/notes/subscriptions union without duplicates, local preferences
   win (the device in hand keeps its look). Nothing is ever lost. */
export function smartMergePackages(localRaw, remoteRaw) {
  const local = normalizeBackupPackage(localRaw);
  const remote = normalizeBackupPackage(remoteRaw);
  return {
    readingProgress: mergeNewerMap(local.readingProgress, remote.readingProgress),
    bookmarksAndQuotes: unionList(local.bookmarksAndQuotes, remote.bookmarksAndQuotes, markKey),
    quickNotes: unionList(local.quickNotes, remote.quickNotes, markKey),
    podcasts: {
      subscriptions: unionList(local.podcasts.subscriptions, remote.podcasts.subscriptions, subKey),
      progress: mergeNewerMap(local.podcasts.progress, remote.podcasts.progress)
    },
    stats: mergeStats(local.stats, remote.stats),
    preferences: { ...remote.preferences, ...local.preferences }
  };
}

export function replaceFromPackage(remoteRaw) {
  const remote = normalizeBackupPackage(remoteRaw);
  return {
    readingProgress: remote.readingProgress,
    bookmarksAndQuotes: remote.bookmarksAndQuotes,
    quickNotes: remote.quickNotes,
    podcasts: remote.podcasts,
    stats: remote.stats,
    preferences: remote.preferences
  };
}

/* Canonical text for checksum/hash: stable key order, checksum excluded. */
export function canonicalBackupText(pkg) {
  const { checksumSha256, ...rest } = pkg || {};
  const sort = (v) => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort()) out[k] = sort(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(sort(rest));
}
