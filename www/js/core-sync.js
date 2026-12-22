import {
  auth,
  db,
  APP_VERSION,
  STORE_BUILD,
  BridgeClient,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  increment,
  serverTimestamp,
  runTransaction,
  updateProfile,
  onSnapshot
} from "./firebase-config.js";
import {
  generateDeviceKey,
  isUsableDeviceKey,
  encryptBlobForVault,
  decryptBlobFromVault,
  hasVaultCipher,
  hasPlaintextBlob,
  VAULT_KEY_ID
} from "./vault-crypto.js";
import {
  mergeProgressMap,
  shouldApplyRemoteField,
  computeOfflineVerifyByMs,
  decideOfflineAccess
} from "./sync-merge.js";
import { addRecentSearch, normalizeRecentSearches, normalizeSearchText } from "./search-engine.js";
import { withRetry } from "./net-perf.js";
import { shieldFetchJson } from "./modules/cloudflare-read-shield.js";

const CACHE_STORAGE_KEY = "saad_core_cache_v3";
const LOCAL_PREFS_KEY = "saad_local_prefs_v3";
const DEVICE_ID_KEY = "saad_device_id_v3";
const ACTIVE_PROFILE_KEY = "saad_active_profile_v3";
const GUEST_STATE_KEY = "saad_guest_state_v3";
const ACCOUNT_CACHE_KEY = "saad_account_cache_v1";
const EXPLICIT_LOGOUT_KEY = "saad_explicit_logout_v1";

const PRIMARY_DEV_EMAIL = "rawialshamal@gmail.com";
const PRIMARY_ADMIN_EMAIL = "safaqatkitabiya@gmail.com";

/* ============================================================================
 * 1. الحالة المركزية التفاعلية للتطبيق (Store)
 * ========================================================================== */

const DEFAULT_PREFS = {
  readerTheme: "warm",
  readerMode: "vertical",
  readerFont: "IBM Plex Sans Arabic",
  readerFontSize: 19,
  readerLineHeight: 1.9,
  readerMargins: 22,
  readerDualPage: false,
  readerSlimFooter: true,
  readerAutoHideBars: true,
  readerKeepAwake: true,
  readerFullBleed: false,
  readerCropMargins: false,
  readerShowZoomControls: false,
  readerZoomScale: 1,
  podcastSpeed: 1,
  podcastVoiceBoost: false,
  podcastTrimSilence: false,
  podcastAutoDeletePlayed: false,
  podcastBufferMinutes: 5,
  podcastSkipBackSec: 15,
  podcastSkipFwdSec: 30,
  podcastNotificationsEnabled: false,
  appBiometricLock: false,
  appTheme: "dark",
  booksViewMode: "grid",
  tourCompleted: false
};

const DEFAULT_PROFILE = {
  id: "main",
  name: "القارئ الرئيسي",
  avatar: "",
  isKids: false,
  pinHash: "",
  isDefault: true,
  createdAt: 0
};

export const Store = {
  hydrated: false,
  coreLoaded: false,
  online: typeof navigator !== "undefined" ? navigator.onLine : true,

  // بيانات المنصة من Firestore
  settings: {},
  branding: {},
  labels: {
    siteName: "دار صفقات كتابية للنشر والتوزيع",
    appName: "SAAD"
  },
  runtime: {
    maintenanceMode: false,
    maintenanceMessage: ""
  },
  tagsIndex: [],
  categories: [],
  books: [],
  authors: [],
  snippets: [],
  pagesCache: {},
  latestRelease: null,

  // بيانات الجلسة والمستخدم
  user: null,
  userDoc: null,
  roles: {
    isDeveloper: false,
    isAdmin: false,
    isStaff: false,
    isAuthor: false,
    authorProfile: null
  },
  subscription: null,
  packageLimits: null,
  isVip: false,
  // حالة هذا الجهاز ضمن حد أجهزة الاشتراك (يفرضها الجسر؛ null = لم تُحسم بعد)
  deviceAccess: { allowed: null, code: "", limit: null, deviceCount: null, devices: [] },

  // الملفات الشخصية (أسلوب نتفليكس) والمعزولة تماماً
  profiles: [{ ...DEFAULT_PROFILE }],
  activeProfileId: "main",

  // بيانات القارئ والمستمع المتزامنة سحابياً (بدون أي ملفات محلية ثقيلة)
  favorites: [],
  readLater: [],
  followedAuthors: [],
  shelves: [],
  readingProgress: {},
  bookmarksAndHighlights: [],
  podcastSubscriptions: [],
  podcastProgress: {},
  podcastQueue: [],
  recentSearches: [], // [{ query, atMs }] — متزامنة لحظياً لكل ملف شخصي
  podcastShowSettings: {}, // podcastId -> { skipIntroSec, speed }
  podcastLastSeen: {}, // podcastId -> latestSeenPubDateMs
  podcastInbox: [], // أحدث حلقات البرامج المشترك بها (في الذاكرة)
  podcastUnseenCount: 0,
  stats: {
    readingMinutes: 0,
    listeningMinutes: 0,
    booksCompleted: 0,
    streakDays: 0,
    lastActiveDate: ""
  },
  prefs: { ...DEFAULT_PREFS }
};

const listeners = new Set();

export function subscribeStore(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitStore(reason = "update") {
  if (["profile_switched", "profiles_changed", "realtime_profile", "profile_data_loaded"].includes(reason)) {
    try { window.dispatchEvent(new CustomEvent("saad:profile-changed", { detail: { reason, profileId: Store.activeProfileId } })); } catch (_) {}
  }
  for (const fn of listeners) {
    try {
      fn(Store, reason);
    } catch (_) {}
  }
}

/* ============================================================================
 * المزامنة اللحظية (Firestore onSnapshot) — تقدم/مفضلة/إعدادات/بحث أخير
 * كل حقل/عنصر له طابع زمني والأحدث يفوز، وصدى كتابتنا نفسها يُتجاهل
 * لأن طابعه لا يتجاوز طابعنا المحلي.
 * ========================================================================== */

const PROFILE_SYNC_FIELDS = [
  "favorites",
  "readLater",
  "followedAuthors",
  "shelves",
  "podcastQueue",
  "podcastShowSettings",
  "podcastLastSeen",
  "stats",
  "recentSearches"
];
const localFieldStamps = {};
let localPrefsStampMs = 0;
let realtimeUnsubs = [];
let realtimeKey = "";

function stopRealtimeSync() {
  for (const unsub of realtimeUnsubs) {
    try { unsub(); } catch (_) {}
  }
  realtimeUnsubs = [];
  realtimeKey = "";
}

function applyRemoteProfileDoc(data) {
  if (!data || typeof data !== "object") return;
  let changed = false;
  for (const field of PROFILE_SYNC_FIELDS) {
    if (!(field in data)) continue;
    const remoteStamp = Number(data[`${field}UpdatedAtMs`] || 0);
    if (!shouldApplyRemoteField(localFieldStamps[field], remoteStamp)) continue;
    localFieldStamps[field] = remoteStamp;
    Store[field] =
      field === "recentSearches"
        ? normalizeRecentSearches(data[field])
        : Array.isArray(data[field]) || (data[field] && typeof data[field] === "object")
          ? data[field]
          : Store[field];
    changed = true;
  }
  const entry = Store.profiles.find((pr) => pr.id === Store.activeProfileId);
  if (entry) {
    for (const k of ["name", "avatar", "isKids"]) {
      if (k in data && entry[k] !== data[k]) { entry[k] = data[k]; changed = true; }
    }
  }
  if (changed) emitStore("realtime_profile");
}

function applyRemoteProgressCollection(snap, storeField, idField, reason) {
  if (!snap) return;
  const remoteMap = {};
  snap.docs.forEach((d) => {
    const data = d.data();
    if (!belongsToActiveProfile(d.id, data)) return;
    const itemId = data[idField] || (d.id.includes("__") ? d.id.split("__").slice(1).join("__") : d.id);
    const prev = remoteMap[itemId];
    if (!prev || Number(data.updatedAtMs || 0) >= Number(prev.updatedAtMs || 0)) {
      remoteMap[itemId] = { ...data, [idField]: itemId };
    }
  });
  const { next, changed } = mergeProgressMap(Store[storeField], remoteMap);
  if (changed) {
    Store[storeField] = next;
    emitStore(reason);
  }
}

function startRealtimeSync() {
  if (!Store.user) { stopRealtimeSync(); return; }
  const uid = Store.user.uid;
  const pid = Store.activeProfileId || "main";
  const email = Store.user.email || "";
  const key = `${uid}::${pid}`;
  if (realtimeKey === key && realtimeUnsubs.length) return;
  stopRealtimeSync();
  realtimeKey = key;
  const guard = (fn) => (snap) => { if (realtimeKey === key) fn(snap); };
  const onErr = () => {};
  try {
    realtimeUnsubs.push(
      onSnapshot(doc(db, "users", uid), guard((snap) => {
        if (!snap.exists()) return;
        const data = snap.data() || {};
        Store.userDoc = { ...(Store.userDoc || {}), ...data };
        const remoteStamp = Number(data.prefsUpdatedAtMs || 0);
        if (data.prefs && typeof data.prefs === "object" &&
            shouldApplyRemoteField(localPrefsStampMs, remoteStamp)) {
          localPrefsStampMs = remoteStamp;
          Store.prefs = { ...DEFAULT_PREFS, ...data.prefs };
          try { localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(Store.prefs)); } catch (_) {}
          emitStore("realtime_prefs");
        }
      }), onErr),
      onSnapshot(doc(db, "users", uid, "profiles", pid), guard((snap) => {
        if (snap.exists()) applyRemoteProfileDoc(snap.data());
      }), onErr),
      onSnapshot(query(collection(db, "users", uid, "reading_progress"), limit(200)), guard((snap) =>
        applyRemoteProgressCollection(snap, "readingProgress", "bookId", "realtime_reading_progress")), onErr),
      onSnapshot(query(collection(db, "users", uid, "podcast_progress"), limit(200)), guard((snap) =>
        applyRemoteProgressCollection(snap, "podcastProgress", "episodeId", "realtime_podcast_progress")), onErr)
    );
    if (email) {
      realtimeUnsubs.push(
        onSnapshot(doc(db, "subscriptions", email), guard((snap) => {
          const wasVip = Store.isVip;
          Store.subscription = snap.exists() ? { id: snap.id, ...snap.data() } : null;
          const privileged = Store.roles.isDeveloper || Store.roles.isAdmin || Store.roles.isStaff;
          const blockedByDeviceLimit = !privileged && Store.deviceAccess?.allowed === false;
          Store.isVip =
            !blockedByDeviceLimit &&
            (isSubscriptionActive(Store.subscription) || privileged);
          if (wasVip !== Store.isVip) {
            emitStore("entitlement_changed");
            if (!Store.isVip) revalidateAllOfflineEntitlements().catch(() => {});
          }
        }), onErr)
      );
    }
  } catch (_) {
    stopRealtimeSync();
  }
}

/* ============================================================================
 * 2. أدوات المعالجة العربية الذكية وتوحيد روابط الوسائط والكتب
 * ========================================================================== */

export function normalizeArabic(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\u0600-\u06FFa-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function getDeviceId() {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export function safeHttpUrl(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str) return "";
  try {
    const parsed = new URL(str, typeof location !== "undefined" ? location.href : "https://safaqatkitabiya.com");
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return "";
  } catch (_) {
    return "";
  }
}

const PIN_PBKDF2_ITERATIONS = 100000;

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const clean = String(hex || "").trim();
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

async function legacyHashPin(pin) {
  const clean = String(pin || "").trim();
  if (!clean) return "";
  const data = new TextEncoder().encode(`saad_pin_salt::${clean}`);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hashBuffer));
}

export async function hashPin(pin, profileSalt = "") {
  const clean = String(pin || "").trim();
  if (!clean) return "";
  const saltBytes = profileSalt
    ? hexToBytes(profileSalt)
    : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(clean),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: PIN_PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return `pbkdf2$${PIN_PBKDF2_ITERATIONS}$${bytesToHex(saltBytes)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPin(pin, storedHash) {
  const clean = String(pin || "").trim();
  const stored = String(storedHash || "").trim();
  if (!clean || !stored) return { ok: false, needsUpgrade: false };
  if (stored.startsWith("pbkdf2$")) {
    const parts = stored.split("$");
    if (parts.length !== 4) return { ok: false, needsUpgrade: false };
    const iterations = Math.max(10000, parseInt(parts[1], 10) || PIN_PBKDF2_ITERATIONS);
    const saltBytes = hexToBytes(parts[2]);
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(clean),
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
      keyMaterial,
      256
    );
    const candidate = bytesToHex(new Uint8Array(bits));
    const ok = candidate === parts[3];
    return { ok, needsUpgrade: ok && iterations < PIN_PBKDF2_ITERATIONS };
  }
  const legacy = await legacyHashPin(clean);
  const ok = legacy === stored;
  return { ok, needsUpgrade: ok };
}

export function getActiveProfile() {
  return (
    Store.profiles.find((p) => p.id === Store.activeProfileId) ||
    Store.profiles[0] || { ...DEFAULT_PROFILE }
  );
}

export function isKidsModeActive() {
  return Boolean(getActiveProfile()?.isKids);
}

export function getMaxProfilesAllowed() {
  if (Store.roles.isDeveloper || Store.roles.isAdmin) return 10;
  const n = Number(Store.packageLimits?.maxProfiles);
  if (Store.isVip && Number.isInteger(n) && n >= 1 && n <= 10) return n;
  return Store.isVip ? 5 : 2;
}
export async function refreshPackageLimits() {
  const packageId = Store.subscription?.packageId || "";
  if (!packageId || packageId === "custom") { Store.packageLimits = null; return null; }
  try {
    const snap = await getDoc(doc(db, "packages", packageId));
    Store.packageLimits = snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (_) { /* يبقى آخر حد معروف */ }
  return Store.packageLimits;
}

export function getMaxOfflineEpisodesAllowed() {
  return Store.isVip || Store.roles.isDeveloper || Store.roles.isAdmin ? Infinity : 5;
}

export function isSubscriptionActive(sub = Store.subscription) {
  if (!sub || sub.status !== "active") return false;
  if (!sub.expiresAt) return true;
  const expMs =
    typeof sub.expiresAt === "number"
      ? sub.expiresAt
      : typeof sub.expiresAt?.toMillis === "function"
      ? sub.expiresAt.toMillis()
      : Date.parse(sub.expiresAt);
  return Number.isFinite(expMs) ? expMs > Date.now() : true;
}

export function isPaperOnlyBook(book) {
  if (!book) return false;
  const availability = String(book.availability || "").trim();
  if (availability === "paper_only") return true;
  if (availability === "both" || availability === "ebook_only") return false;
  if (book.hasEbook === true) return false;
  return book.hasEbook !== true; // مفتاح الملف في books_private، لا يصل التطبيق
}

export const READING_FILE_MISSING_LABEL =
  "غير متاح للقراءة حالياً — متاح للاستعراض والمناقشة";

/** كتاب إلكتروني/مزدوج بلا ملف قراءة مرفوع بعد: بياناته ومناقشته فقط. */
export function isReadingFileMissing(book) {
  return Boolean(book) && !isPaperOnlyBook(book) && book.hasEbook !== true;
}

export function isOwnAuthorBook(book) {
  const profileId = Store.roles?.authorProfile?.id || "";
  return Boolean(profileId && book?.authorId && String(book.authorId) === String(profileId));
}

/**
 * شارة التوثيق الصارمة الوحيدة في SAAD، مطابقة لشارة الموقع الحمراء:
 * موثّق من الكنترول (isVerified===true) وبريده مضاف معاً. بريد المؤلف
 * لا يصل التطبيق من الجسر؛ hasLinkedEmail علم منطقي يثبت وجوده دون قيمته.
 * أي شرط ناقص = لا شارة أبداً في بطاقة أو صفحة أو تعليق أو بحث.
 */
export function isStrictlyVerifiedAuthor(author) {
  if (!author || typeof author !== "object") return false;
  const hasLinkedEmail =
    String(author.linkedEmail || "").trim() !== "" ||
    author.hasLinkedEmail === true;
  return author.isVerified === true && hasLinkedEmail;
}

/** شارة كتاب: سجل مؤلفه الصارم، أو علما الجسر معاً على الكتاب نفسه. */
export function isBookAuthorVerified(book) {
  if (!book) return false;
  const author = book.authorId
    ? Store.authors.find((a) => a.id === book.authorId)
    : null;
  if (isStrictlyVerifiedAuthor(author)) return true;
  return book.authorVerified === true && book.authorHasLinkedEmail === true;
}

/** تعليق/تقييم: الشارة فقط إن طابق verifiedAuthorId مؤلفاً صارماً حالياً. */
export function isStrictVerifiedInteraction(item) {
  if (!item?.verifiedAuthorId) return false;
  const author = Store.authors.find((a) => a.id === item.verifiedAuthorId);
  return isStrictlyVerifiedAuthor(author);
}

/** نفس شكل شارة الموقع verified-crimson حرفياً. */
export function verifiedBadgeHtml() {
  return `<span class="verified-crimson" title="مؤلف موثّق لدى الدار"><i data-lucide="badge-check"></i></span>`;
}

export function canReadBookFull(book) {
  if (!book || isPaperOnlyBook(book) || isReadingFileMissing(book)) return false;
  if (book.isFree === true) return true;
  if (Store.isVip || Store.roles.isDeveloper || Store.roles.isAdmin || Store.roles.isStaff) {
    return true;
  }
  if (isOwnAuthorBook(book)) return true;
  return false;
}

/** حالة الكتاب لبطاقة الغلاف: أيقونة معبرة + نص يظهر عند الضغط (لا كبسولة فوق الغلاف). */
export function bookStatusMeta(book) {
  if (isPaperOnlyBook(book))
    return { icon: "book-x", tone: "browse", label: "نسخة ورقية — للاستعراض والمناقشة فقط" };
  if (isReadingFileMissing(book))
    return { icon: "message-circle", tone: "browse", label: "للاستعراض والمناقشة فقط — غير متاح للقراءة حالياً" };
  if (book?.isFree)
    return { icon: "book-open-check", tone: "available", label: "مجاني — متاح لك للقراءة" };
  if (canReadBookFull(book))
    return { icon: "book-open-check", tone: "available", label: "متاح لك للقراءة" };
  return { icon: "lock", tone: "locked", label: "للمشتركين — غير متاح لك للقراءة حالياً" };
}

export function bookStatusButtonHtml(book) {
  const s = bookStatusMeta(book);
  return `<button type="button" class="book-status-floating is-${s.tone}" data-book-status="${s.label}" aria-label="${s.label}" title="${s.label}"><i data-lucide="${s.icon}"></i></button>`;
}

/* ============================================================================
 * استحقاق النسخ الأوفلاين: ختم عند التنزيل + إعادة فحص حي عند الاتصال
 * + قفل بعد موعد إعادة الفحص دون اتصال. الإلغاء المؤكد يحذف النسخة،
 * أما فشل الشبكة العابر فلا يحذف شيئاً.
 * ========================================================================== */

export function subscriptionExpiresAtMs(sub = Store.subscription) {
  if (!sub?.expiresAt) return 0;
  const expMs =
    typeof sub.expiresAt === "number"
      ? sub.expiresAt
      : typeof sub.expiresAt?.toMillis === "function"
        ? sub.expiresAt.toMillis()
        : Date.parse(sub.expiresAt);
  return Number.isFinite(expMs) ? expMs : 0;
}

export function currentEntitlementBasis(book) {
  if (!book || isPaperOnlyBook(book) || isReadingFileMissing(book)) return null;
  if (book.isFree === true) return { basis: "freeOrAuthor", subscriptionExpiresAtMs: 0 };
  if (isOwnAuthorBook(book)) {
    return { basis: "freeOrAuthor", subscriptionExpiresAtMs: 0 };
  }
  if (Store.roles.isDeveloper || Store.roles.isAdmin || Store.roles.isStaff) {
    return { basis: "staff", subscriptionExpiresAtMs: 0 };
  }
  if (isSubscriptionActive(Store.subscription)) {
    return { basis: "subscription", subscriptionExpiresAtMs: subscriptionExpiresAtMs() };
  }
  return null;
}

export function buildOfflineEntitlement(book, nowMs = Date.now()) {
  const ent = currentEntitlementBasis(book);
  if (!ent) return null;
  return {
    ownerUid: Store.user?.uid || "",
    basis: ent.basis,
    accessMode: "full",
    verifiedAtMs: nowMs,
    subscriptionExpiresAtMs: ent.subscriptionExpiresAtMs,
    verifyByMs: computeOfflineVerifyByMs({
      basis: ent.basis,
      verifiedAtMs: nowMs,
      subscriptionExpiresAtMs: ent.subscriptionExpiresAtMs
    })
  };
}

/** تحديث الاشتراك والأدوار من السحابة. يرمي عند فشل الشبكة حتى لا يُلغى شيء خطأً. */
export async function refreshEntitlementState() {
  if (!Store.user) return false;
  const email = Store.user.email || "";
  const [subSnap, roles] = await Promise.all([
    email ? getDoc(doc(db, "subscriptions", email)) : Promise.resolve(null),
    resolveCloudRoles(email)
  ]);
  Store.roles = { ...Store.roles, ...roles };
  matchAuthorRoleForCurrentUser();
  Store.subscription = subSnap?.exists() ? { id: subSnap.id, ...subSnap.data() } : null;
  await refreshPackageLimits();
  const privileged = Store.roles.isDeveloper || Store.roles.isAdmin || Store.roles.isStaff;
  const blockedByDeviceLimit = !privileged && Store.deviceAccess?.allowed === false;
  Store.isVip =
    !blockedByDeviceLimit &&
    (isSubscriptionActive(Store.subscription) || privileged);
  emitStore("entitlement_changed");
  return true;
}

async function fetchFreshBookDefinitive(bookId) {
  const snap = await getDoc(doc(db, "books", bookId)); // يرمي عند فشل الشبكة
  if (!snap.exists()) return null;
  return normalizeBookRecord(bookId, snap.data());
}

/**
 * إعادة فحص نسخة أوفلاين واحدة.
 * online: فحص حي كامل (اشتراك + كتاب)؛ إلغاء مؤكد => حذف النسخة.
 * offline: قرار محلي بموعد إعادة الفحص ومالك الحساب فقط.
 */
export async function revalidateOfflineBookEntitlement(
  bookId,
  profileId = Store.activeProfileId,
  { skipRefreshEntitlement = false } = {}
) {
  const meta = await LocalVault.getOfflineCloudBookMeta(bookId, profileId).catch(() => null);
  if (!meta) return { status: "missing" };
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!online) {
    const decision = decideOfflineAccess(meta, { online: false, currentUid: Store.user?.uid || "" });
    return { status: decision.action === "allow-offline" ? "allowed" : "locked", decision, record: meta };
  }
  try {
    if (Store.user && !skipRefreshEntitlement) await refreshEntitlementState();
    const freshBook = await fetchFreshBookDefinitive(bookId);
    const idx = Store.books.findIndex((b) => b.id === bookId);
    if (freshBook && !isPaperOnlyBook(freshBook)) {
      if (idx !== -1) Store.books[idx] = freshBook; else Store.books.unshift(freshBook);
      persistCoreCache();
    } else if (idx !== -1) {
      Store.books.splice(idx, 1);
      persistCoreCache();
    }
    const entitlement = freshBook ? buildOfflineEntitlement(freshBook) : null;
    const bookGone = !freshBook || freshBook.published === false || freshBook.hidden === true;
    if (bookGone || !entitlement) {
      await LocalVault.deleteOfflineCloudBook(bookId, profileId).catch(() => {});
      emitStore("offline_entitlement_revoked");
      return { status: "revoked", book: freshBook };
    }
    const record = await LocalVault.updateOfflineCloudBookMeta(bookId, { entitlement }, profileId);
    return { status: "allowed", book: freshBook, record };
  } catch (err) {
    // فشل شبكة عابر: لا حذف، ونرجع لقرار الموعد المحلي.
    const decision = decideOfflineAccess(meta, { online: false, currentUid: Store.user?.uid || "" });
    return {
      status: decision.action === "allow-offline" ? "allowed" : "locked",
      decision,
      record: meta,
      transientError: err
    };
  }
}

let offlineSweepPromise = null;
export async function revalidateAllOfflineEntitlements() {
  if (typeof navigator !== "undefined" && !navigator.onLine) return { checked: 0, revoked: 0 };
  if (offlineSweepPromise) return offlineSweepPromise;
  offlineSweepPromise = (async () => {
    const metas = await LocalVault.listAllOfflineCloudBookMetas().catch(() => []);
    if (!metas.length) return { checked: 0, revoked: 0 };
    if (Store.user) await refreshEntitlementState().catch(() => {});
    let revoked = 0;
    for (const meta of metas) {
      const res = await revalidateOfflineBookEntitlement(meta.bookId, meta.profileId, {
        skipRefreshEntitlement: true
      }).catch(() => null);
      if (res?.status === "revoked") revoked += 1;
    }
    return { checked: metas.length, revoked };
  })();
  try {
    return await offlineSweepPromise;
  } finally {
    offlineSweepPromise = null;
  }
}

export function resolveMediaAssetUrl(rawUrl, fallbackKey = "") {
  const primary = String(rawUrl || "").trim();
  const key = String(fallbackKey || "").trim();

  if (key && !key.startsWith("books/") && !key.startsWith("protected/books/")) {
    if (!primary || primary.includes("workers.dev")) {
      return BridgeClient.resolvePublicUrl(key);
    }
  }

  if (primary) {
    return BridgeClient.resolvePublicUrl(primary);
  }
  if (key) {
    return BridgeClient.resolvePublicUrl(key);
  }
  return "";
}

export function getBookCoverUrl(book) {
  if (!book) return "";
  return resolveMediaAssetUrl(book.coverUrl || book.cover || book.image || "", book.coverKey || "");
}

export function getBookBackCoverUrl(book) {
  if (!book) return "";
  return resolveMediaAssetUrl(book.backCoverUrl || book.backCover || "", book.backCoverKey || "");
}

export const DEFAULT_AUTHOR_AVATAR = "assets/author-default-avatar.svg";
export const DEFAULT_AUTHOR_BANNER = "assets/author-default-banner.svg";

export function getAuthorAvatarUrl(author) {
  if (!author) return DEFAULT_AUTHOR_AVATAR;
  return resolveMediaAssetUrl(
    author.avatarUrl || author.avatar || author.photoURL || "",
    author.avatarKey || ""
  ) || DEFAULT_AUTHOR_AVATAR;
}

export function getAuthorBannerUrl(author) {
  if (!author) return DEFAULT_AUTHOR_BANNER;
  return resolveMediaAssetUrl(author.bannerUrl || author.banner || "", author.bannerKey || "") || DEFAULT_AUTHOR_BANNER;
}

export function getBrandLogoUrl() {
  const b = Store.branding || {};
  const s = Store.settings || {};
  const nestedBrand = s.branding || {};

  const candidates = [
    [b.logoUrl, b.logoKey],
    [b.whiteLogoUrl, b.whiteLogoKey],
    [b.lightLogoUrl, b.lightLogoKey],
    [b.headerLogoUrl, b.headerLogoKey],
    [b.logo, b.logoKey],
    [s.logoUrl, s.logoKey],
    [s.logo, s.logoKey],
    [nestedBrand.logoUrl, nestedBrand.logoKey]
  ];

  for (const [urlCandidate, keyCandidate] of candidates) {
    const resolved = resolveMediaAssetUrl(urlCandidate, keyCandidate);
    if (resolved) return resolved;
  }
  return "https://api.safaqatkitabiya.com/public/brand/1797766143408_ad3f2a06_251.png"; // شعار الكنترول الرسمي، لا أيقونة التطبيق
}

export function getUserDisplayName() {
  const profile = getActiveProfile();
  if (profile && !profile.isDefault && profile.name) return profile.name;
  return (
    Store.userDoc?.displayName ||
    Store.user?.displayName ||
    Store.user?.email?.split("@")[0] ||
    "ضيفنا الكريم"
  );
}


export function getUserAvatarUrl() {
  const profile = getActiveProfile();
  if (profile && !profile.isDefault && profile.avatar) {
    return resolveMediaAssetUrl(profile.avatar);
  }
  return resolveMediaAssetUrl(
    Store.userDoc?.avatarUrl || Store.userDoc?.photoURL || Store.user?.photoURL || "",
    Store.userDoc?.avatarKey || ""
  );
}

export function getVisibleBooks() {
  const kidsOnly = isKidsModeActive();
  return Store.books.filter((b) => {
    if (isPaperOnlyBook(b)) return false; // الورقي فقط للموقع، لا يظهر في التطبيق إطلاقاً
    if (b.published === false || b.hidden === true) return false;
    if (kidsOnly && b.isKids !== true && b.isKidsFriendly !== true) return false;
    return true;
  });
}

export function normalizeBookRecord(id, data) {
  // ebookKey/authorEmail/ebookUrl في books_private: تُحذف هنا حتى لو جاءت
  // من كاش قديم أو وثيقة قبل الترحيل، فلا تعيش في حالة التطبيق ولا كاشه.
  const { ebookKey: _legacyKey, ebookUrl: _legacyUrl, authorEmail: _legacyEmail, ...d } = data || {};
  const ratingCount = Number(d.ratingCount ?? d.ratingsCount ?? 0);
  const ratingAvg = Number(
    d.ratingAvg ??
      d.avgRating ??
      (ratingCount > 0 && d.ratingSum ? Number(d.ratingSum) / ratingCount : 0)
  );
  const hasEbook = d.hasEbook === true || Boolean(_legacyKey || _legacyUrl);
  const createdMs =
    typeof d.createdAt?.toMillis === "function"
      ? d.createdAt.toMillis()
      : typeof d.createdAt === "number"
      ? d.createdAt
      : Date.parse(d.createdAt || 0) || 0;
  const kidsFlag = d.isKids === true || d.isKidsFriendly === true || String(d.category || "").trim() === "أدب الأطفال";

  return {
    id,
    ...d,
    title: String(d.title || "كتاب بدون عنوان").trim(),
    authorName: String(d.authorName || d.author || "مؤلف لدى الدار").trim(),
    authorId: String(d.authorId || "").trim(),
    category: String(d.category || "عام").trim(),
    branchName: String(d.branchName || d.branch || "").trim(),
    branch: String(d.branch || d.branchName || "").trim(),
    description: String(d.description || "").trim(),
    coverUrl: d.coverUrl || d.cover || "",
    coverKey: d.coverKey || "",
    backCoverUrl: d.backCoverUrl || d.backCover || "",
    backCoverKey: d.backCoverKey || "",
    hasEbook,
    availability: String(d.availability || "").trim(),
    format: String(d.format || "pdf").toLowerCase(),
    isFree: d.isFree === true,
    isKids: kidsFlag,
    isKidsFriendly: kidsFlag,
    pagesCount: Number(d.pagesCount || d.pages || 0),
    publishYear: String(d.publishYear || d.year || "").trim(),
    previewPercent: Number(d.previewPercent ?? 10),
    ratingAvg: Number.isFinite(ratingAvg) ? Number(ratingAvg.toFixed(1)) : 0,
    ratingCount,
    ratingSum: Number(d.ratingSum || 0),
    viewsCount: Number(d.viewsCount || 0),
    readsCount: Number(d.readsCount || 0),
    favoritesCount: Number(d.favoritesCount || 0),
    tags: Array.isArray(d.tags) ? d.tags : [],
    authorHasLinkedEmail: d.authorHasLinkedEmail === true,
    authorVerified:
      d.authorVerified === true && d.authorHasLinkedEmail === true,
    createdMs: createdMs || Number(d.createdMs || 0)
  };
}

function normalizeAuthorRecord(id, data) {
  const d = data || {};
  const linkedEmail = String(d.linkedEmail || d.email || "").toLowerCase().trim();
  const hasLinkedEmail = linkedEmail !== "" || d.hasLinkedEmail === true;
  const isVerified = d.isVerified === true && hasLinkedEmail;
  return {
    id,
    ...d,
    name: String(d.name || d.penName || "مؤلف").trim(),
    linkedEmail,
    hasLinkedEmail,
    isVerified,
    bio: String(d.bio || "").trim(),
    avatarUrl: d.avatarUrl || d.avatar || "",
    avatarKey: d.avatarKey || "",
    bannerUrl: d.bannerUrl || d.banner || "",
    bannerKey: d.bannerKey || "",
    followersCount: Number(d.followersCount || 0),
    // لا افتراض توثيق أبداً: verified نتيجة الشرطين معاً فقط
    verified: isVerified,
    socialLinks: d.socialLinks && typeof d.socialLinks === "object" ? d.socialLinks : {}
  };
}

/* ============================================================================
 * 3. الإقلاع الفوري من الكاش المحلي (Cache-First) وتحديث الكتالوج السحابي
 * ========================================================================== */

export function hydrateFromCache() {
  try {
    const savedPrefs = JSON.parse(localStorage.getItem(LOCAL_PREFS_KEY) || "null");
    if (savedPrefs && typeof savedPrefs === "object") {
      Store.prefs = { ...DEFAULT_PREFS, ...savedPrefs };
    }

    const savedProfileId = localStorage.getItem(ACTIVE_PROFILE_KEY);
    if (savedProfileId) Store.activeProfileId = savedProfileId;

    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.settings) Store.settings = parsed.settings;
      if (parsed.branding) Store.branding = parsed.branding;
      if (parsed.labels) Store.labels = { ...Store.labels, ...parsed.labels };
      if (parsed.runtime) Store.runtime = { ...Store.runtime, ...parsed.runtime };
      if (Array.isArray(parsed.tagsIndex)) Store.tagsIndex = parsed.tagsIndex;
      if (Array.isArray(parsed.categories)) Store.categories = parsed.categories;
      if (Array.isArray(parsed.books)) Store.books = parsed.books.filter((b) => !isPaperOnlyBook(b)).map((b) => normalizeBookRecord(b.id, b));
      if (Array.isArray(parsed.authors)) Store.authors = parsed.authors.map((a) => normalizeAuthorRecord(a.id, a));
      if (Array.isArray(parsed.snippets)) Store.snippets = parsed.snippets;
    }

    if (!loadCachedAccountIntoStore()) loadGuestStateIntoStore();
  } catch (_) {}

  Store.hydrated = true;
  emitStore("hydrated");
}

function persistCoreCache() {
  try {
    const snapshot = {
      settings: Store.settings,
      branding: Store.branding,
      labels: Store.labels,
      runtime: Store.runtime,
      tagsIndex: Store.tagsIndex,
      categories: Store.categories,
      books: Store.books,
      authors: Store.authors,
      snippets: Store.snippets,
      savedAt: Date.now()
    };
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(snapshot));
  } catch (_) {}
}

function getGuestStateBlob() {
  try {
    return JSON.parse(localStorage.getItem(GUEST_STATE_KEY) || "{}") || {};
  } catch (_) {
    return {};
  }
}

function saveGuestStateForActiveProfile() {
  if (Store.user) return;
  try {
    const all = getGuestStateBlob();
    all.profiles = Store.profiles;
    all.byProfile = all.byProfile || {};
    all.byProfile[Store.activeProfileId] = {
      favorites: Store.favorites,
      readLater: Store.readLater,
      followedAuthors: Store.followedAuthors,
      shelves: Store.shelves,
      readingProgress: Store.readingProgress,
      bookmarksAndHighlights: Store.bookmarksAndHighlights,
      podcastSubscriptions: Store.podcastSubscriptions,
      podcastProgress: Store.podcastProgress,
      podcastQueue: Store.podcastQueue,
      recentSearches: Store.recentSearches,
      podcastShowSettings: Store.podcastShowSettings,
      podcastLastSeen: Store.podcastLastSeen,
      stats: Store.stats
    };
    localStorage.setItem(GUEST_STATE_KEY, JSON.stringify(all));
  } catch (_) {}
}

function loadGuestStateIntoStore() {
  const all = getGuestStateBlob();
  if (Array.isArray(all.profiles) && all.profiles.length > 0) {
    Store.profiles = all.profiles;
  } else {
    Store.profiles = [{ ...DEFAULT_PROFILE }];
  }
  if (!Store.profiles.some((p) => p.id === Store.activeProfileId)) {
    Store.activeProfileId = Store.profiles[0].id;
  }

  const bucket = all.byProfile?.[Store.activeProfileId] || {};
  Store.favorites = Array.isArray(bucket.favorites) ? bucket.favorites : [];
  Store.readLater = Array.isArray(bucket.readLater) ? bucket.readLater : [];
  Store.followedAuthors = Array.isArray(bucket.followedAuthors) ? bucket.followedAuthors : [];
  Store.shelves = Array.isArray(bucket.shelves) ? bucket.shelves : [];
  Store.readingProgress =
    bucket.readingProgress && typeof bucket.readingProgress === "object" ? bucket.readingProgress : {};
  Store.bookmarksAndHighlights = Array.isArray(bucket.bookmarksAndHighlights)
    ? bucket.bookmarksAndHighlights
    : [];
  Store.podcastSubscriptions = Array.isArray(bucket.podcastSubscriptions) ? bucket.podcastSubscriptions : [];
  Store.podcastProgress =
    bucket.podcastProgress && typeof bucket.podcastProgress === "object" ? bucket.podcastProgress : {};
  Store.podcastQueue = Array.isArray(bucket.podcastQueue) ? bucket.podcastQueue : [];
  Store.recentSearches = normalizeRecentSearches(bucket.recentSearches);
  Store.podcastShowSettings =
    bucket.podcastShowSettings && typeof bucket.podcastShowSettings === "object" ? bucket.podcastShowSettings : {};
  Store.podcastLastSeen =
    bucket.podcastLastSeen && typeof bucket.podcastLastSeen === "object" ? bucket.podcastLastSeen : {};
  Store.stats = {
    readingMinutes: 0,
    listeningMinutes: 0,
    booksCompleted: 0,
    streakDays: 0,
    lastActiveDate: "",
    ...(bucket.stats || {})
  };
}

let coreLoadPromise = null;
let lastCoreLoadMs = 0;
const CORE_LOAD_TTL_MS = 5 * 60 * 1000;

export async function loadInitialCoreData({ force = false } = {}) {
  if (coreLoadPromise) return coreLoadPromise;
  if (!force && Store.coreLoaded && Date.now() - lastCoreLoadMs < CORE_LOAD_TTL_MS) {
    return;
  }
  coreLoadPromise = (async () => {
    /* v1.1.2 — حل حصة Firestore الدائم: الكتالوج والمؤلفون والاقتباسات
     * والإصدار من الجسر/R2 (طلبات HTTP مخزنة حافياً) لا من Firestore.
     * كان كل تشغيل يقرأ books+authors+categories كاملة (~300 قراءة/مستخدم).
     * Firestore يبقى للحساب والمزامنة الشخصية والإعدادات الصغيرة فقط. */
    const bridgeJson = (path) =>
      withRetry(async () => (await shieldFetchJson(`${BridgeClient.baseUrl}${path}`, path)).data, { retries: 2 }).catch(() => null);
    const [snapshot, catalog, quotes, update] = await Promise.all([
      bridgeJson("/catalog/public.json"),
      bridgeJson("/catalog/books.json"),
      bridgeJson("/catalog/quotes.json"),
      bridgeJson("/app/update")
    ]);
    const snapSettings = snapshot?.settings || {};
    if (snapSettings.public) Store.settings = snapSettings.public;
    if (snapSettings.branding) Store.branding = snapSettings.branding;
    if (snapSettings.labels) Store.labels = { ...Store.labels, ...snapSettings.labels };
    if (snapSettings.runtime) Store.runtime = { ...Store.runtime, ...snapSettings.runtime };
    if (Array.isArray(snapshot?.categories) && snapshot.categories.length) Store.categories = snapshot.categories;
    if (Array.isArray(snapshot?.packages)) Store.packages = snapshot.packages;
    if (Array.isArray(snapshot?.bundles)) Store.bundles = snapshot.bundles;
    {
      const td = snapSettings.tags_index || {};
      if (Array.isArray(td.tags)) Store.tagsIndex = td.tags;
      else if (Array.isArray(td.items)) Store.tagsIndex = td.items;
      else if (td.counts && typeof td.counts === "object") Store.tagsIndex = Object.keys(td.counts);
    }

    const catalogBooks = Array.isArray(catalog?.books) ? catalog.books : [];
    if (catalogBooks.length) {
      Store.books = catalogBooks
        .map((b) => normalizeBookRecord(b.id, {
          ...b,
          coverUrl: b.cover || b.coverUrl || "",
          pagesCount: b.pages || b.pagesCount || 0,
          createdAt: b.updatedAt || ""
        }))
        .filter((b) => !isPaperOnlyBook(b))
        .sort((a, b) => b.createdMs - a.createdMs);

      // التصنيفات تُشتق من الكتالوج نفسه: لا قراءة مجموعة categories
      const catMap = new Map();
      for (const b of catalogBooks) {
        const name = String(b.category || "").trim();
        if (!name || catMap.has(name)) continue;
        catMap.set(name, {
          id: b.categoryId || name, name, order: catMap.size,
          branches: [...new Set(catalogBooks.filter((x) => x.category === name)
            .map((x) => String(x.branch || "").trim()).filter(Boolean))]
        });
      }
      if (catMap.size) Store.categories = [...catMap.values()];
      if (!Store.tagsIndex?.length) {
        Store.tagsIndex = [...new Set(catalogBooks.flatMap((b) => b.tags || []))].slice(0, 60);
      }
    }

    const catalogAuthors = Array.isArray(catalog?.authors) ? catalog.authors : [];
    if (catalogAuthors.length) {
      Store.authors = catalogAuthors
        .map((a) => normalizeAuthorRecord(a.id, a))
        .sort((a, b) => b.followersCount - a.followersCount);
    }

    const quoteItems = Array.isArray(quotes?.quotes) ? quotes.quotes : [];
    if (quoteItems.length) {
      Store.snippets = quoteItems.map((q, i) => ({
        id: `quote-${i}`, text: q.text || "", authorName: q.author || "",
        verified: q.verified === true, kind: q.kind || "", createdMs: 0
      })).filter((q) => q.text);
    }

    if (update?.latest) {
      Store.latestRelease = {
        id: update.latest.id || "latest",
        versionName: update.latest.versionName || update.latest.version || update.latest.tag || "",
        versionCode: Number(update.latest.versionCode || 0),
        apkUrl: safeHttpUrl(update.latest.apkUrl || update.latest.downloadUrl || ""),
        changelog: update.latest.changelog || update.latest.notes || "",
        mandatory: update.latest.mandatory === true,
        createdMs: Date.parse(update.latest.createdAt || 0) || 0
      };
    }

    if (Store.user) {
      matchAuthorRoleForCurrentUser();
    }

    Store.coreLoaded = true;
    lastCoreLoadMs = Date.now();
    persistCoreCache();
    emitStore("core_loaded");
  })();
  try {
    return await coreLoadPromise;
  } finally {
    coreLoadPromise = null;
  }
}

export async function refreshBookFromCloud(bookId) {
  const id = String(bookId || "").trim();
  if (!id) return null;
  try {
    const cachedBook = Store.books.find((b) => b.id === id);
    if (cachedBook) return cachedBook;
    const snap = await getDoc(doc(db, "books", id));
    if (!snap.exists()) return Store.books.find((b) => b.id === id) || null;
    const fresh = normalizeBookRecord(id, snap.data());
    const idx = Store.books.findIndex((b) => b.id === id);
    if (isPaperOnlyBook(fresh)) {
      if (idx !== -1) Store.books.splice(idx, 1);
      persistCoreCache();
      return null;
    }
    if (idx !== -1) Store.books[idx] = fresh;
    else Store.books.unshift(fresh);
    persistCoreCache();
    return fresh;
  } catch (_) {
    return Store.books.find((b) => b.id === id) || null;
  }
}

export async function fetchOfficialPage(pageId) {
  const key = String(pageId || "").trim();
  if (!key) return null;
  if (Store.pagesCache[key]) return Store.pagesCache[key];

  const snap = await getDoc(doc(db, "pages", key)).catch(() => null);
  const data = snap?.exists() ? { id: key, ...snap.data() } : null;
  if (data) Store.pagesCache[key] = data;
  return data;
}

export function checkUpdateAvailable() {
  // نسخة المتاجر: التحديث عبر المتجر فقط، لا تحديث ذاتي (سياسة Play)
  if (STORE_BUILD) return { hasUpdate: false, currentVersion: APP_VERSION, latest: null };
  if (!Store.latestRelease) return { hasUpdate: false, currentVersion: APP_VERSION, latest: null };
  const latestVer = String(
    Store.latestRelease.versionName || Store.latestRelease.version || Store.latestRelease.tag || ""
  ).trim();
  if (!latestVer) return { hasUpdate: false, currentVersion: APP_VERSION, latest: Store.latestRelease };

  const curParts = APP_VERSION.split(".").map((n) => parseInt(n, 10) || 0);
  const latParts = latestVer.split(".").map((n) => parseInt(n, 10) || 0);
  let hasUpdate = false;
  for (let i = 0; i < Math.max(curParts.length, latParts.length); i++) {
    const a = curParts[i] || 0;
    const b = latParts[i] || 0;
    if (b > a) {
      hasUpdate = true;
      break;
    }
    if (b < a) break;
  }
  if (!hasUpdate && Number(Store.latestRelease.versionCode || 0) > Number(typeof window !== "undefined" ? window.SAAD_VERSION_CODE || 0 : 0)) {
    const curCode = Number(typeof window !== "undefined" ? window.SAAD_VERSION_CODE || 0 : 0);
    if (curCode > 0) hasUpdate = true;
  }
  return { hasUpdate, currentVersion: APP_VERSION, latest: Store.latestRelease };
}

/* ============================================================================
 * 4. مزامنة جلسة المستخدم، الأدوار، الاشتراك (subscriptions/{email})، والملفات العائلية
 * ========================================================================== */

function matchAuthorRoleForCurrentUser() {
  const email = Store.user?.email?.toLowerCase().trim() || "";
  if (!email) {
    Store.roles.isAuthor = false;
    Store.roles.authorProfile = null;
    return;
  }
  const matched = Store.authors.find((a) => a.linkedEmail && a.linkedEmail === email) || null;
  Store.roles.authorProfile = matched;
  Store.roles.isAuthor = Boolean(matched || Store.userDoc?.isAuthor === true);
  // بعد ترحيل linkedEmail إلى authors_private لا يصل البريد التطبيق؛
  // الجسر يطابق بريد التوكن ويعيد مؤلف الحساب نفسه فقط.
  if (!matched && Store.user) {
    BridgeClient.getMyAuthor().then((mine) => {
      if (!mine || Store.user?.email?.toLowerCase().trim() !== email) return;
      const profile = Store.authors.find((a) => a.id === mine.id) ||
        normalizeAuthorRecord(mine.id, { ...mine, hasLinkedEmail: true });
      Store.roles.authorProfile = profile;
      Store.roles.isAuthor = true;
      emitStore("author_role_matched");
    }).catch(() => {});
  }
}

async function resolveCloudRoles(email) {
  const cleanEmail = String(email || "").toLowerCase().trim();
  if (!cleanEmail) {
    return { isDeveloper: false, isAdmin: false, isStaff: false };
  }
  if (cleanEmail === PRIMARY_DEV_EMAIL) {
    return { isDeveloper: true, isAdmin: true, isStaff: true };
  }
  if (cleanEmail === PRIMARY_ADMIN_EMAIL) {
    return { isDeveloper: false, isAdmin: true, isStaff: true };
  }

  const [devSnap, adminSnap, staffSnap] = await Promise.all([
    getDoc(doc(db, "dev_accounts", cleanEmail)).catch(() => null),
    getDoc(doc(db, "admin_accounts", cleanEmail)).catch(() => null),
    getDoc(doc(db, "staff_accounts", cleanEmail)).catch(() => null)
  ]);

  const isDeveloper = Boolean(devSnap?.exists() && devSnap.data()?.active === true);
  const isAdmin = isDeveloper || Boolean(adminSnap?.exists() && adminSnap.data()?.active === true);
  const isStaff = isAdmin || Boolean(staffSnap?.exists() && staffSnap.data()?.active === true);
  return { isDeveloper, isAdmin, isStaff };
}

/* Offline account persistence: a local snapshot of the signed-in account
   (identity, profiles, subscription, library state) so opening the app
   without internet keeps the account instead of falling back to guest.
   Explicit logout clears it (logoutUser); a null auth state while OFFLINE
   restores it, a null auth state while ONLINE is a real sign-out. */
export function saveAccountCache() {
  if (!Store.user?.uid) return;
  try {
    localStorage.setItem(ACCOUNT_CACHE_KEY, JSON.stringify({
      savedAt: Date.now(),
      user: Store.user, userDoc: Store.userDoc, roles: Store.roles,
      subscription: Store.subscription, isVip: Store.isVip,
      profiles: Store.profiles, activeProfileId: Store.activeProfileId,
      favorites: Store.favorites, readLater: Store.readLater,
      followedAuthors: Store.followedAuthors, shelves: Store.shelves,
      readingProgress: Store.readingProgress,
      bookmarksAndHighlights: Store.bookmarksAndHighlights,
      podcastSubscriptions: Store.podcastSubscriptions,
      podcastProgress: Store.podcastProgress, podcastQueue: Store.podcastQueue,
      recentSearches: Store.recentSearches,
      podcastShowSettings: Store.podcastShowSettings,
      podcastLastSeen: Store.podcastLastSeen, stats: Store.stats, prefs: Store.prefs
    }));
    localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
  } catch (_) {}
}
export function loadCachedAccountIntoStore() {
  try {
    if (localStorage.getItem(EXPLICIT_LOGOUT_KEY)) return false;
    const c = JSON.parse(localStorage.getItem(ACCOUNT_CACHE_KEY) || "null");
    if (!c?.user?.uid) return false;
    Store.user = c.user; Store.userDoc = c.userDoc || null;
    Store.roles = c.roles || Store.roles;
    Store.subscription = c.subscription || null;
    Store.isVip = Boolean(c.isVip);
    if (Array.isArray(c.profiles) && c.profiles.length) Store.profiles = c.profiles;
    if (c.activeProfileId) Store.activeProfileId = c.activeProfileId;
    for (const k of ["favorites","readLater","followedAuthors","shelves","bookmarksAndHighlights","podcastSubscriptions","podcastQueue","recentSearches"])
      if (Array.isArray(c[k])) Store[k] = c[k];
    for (const k of ["readingProgress","podcastProgress","podcastShowSettings","podcastLastSeen","stats","prefs"])
      if (c[k] && typeof c[k] === "object") Store[k] = k === "prefs" ? { ...DEFAULT_PREFS, ...c[k] } : c[k];
    Store.offlineAccount = true;
    return true;
  } catch (_) { return false; }
}
let syncSessionGen=0;
export async function syncUserSession(firebaseUser) {
  const gen=++syncSessionGen;
  if (!firebaseUser) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (offline && loadCachedAccountIntoStore()) {
      emitStore("auth_offline_cached");
      return;
    }
    try { localStorage.removeItem(ACCOUNT_CACHE_KEY); } catch (_) {}
    Store.offlineAccount = false;
    stopRealtimeSync();
    Store.user = null;
    Store.userDoc = null;
    Store.subscription = null;
    Store.isVip = false;
    Store.deviceAccess = { allowed: null, code: "", limit: null, deviceCount: null, devices: [] };
    Store.roles = {
      isDeveloper: false,
      isAdmin: false,
      isStaff: false,
      isAuthor: false,
      authorProfile: null
    };
    loadGuestStateIntoStore();
    emitStore("auth_signed_out");
    return;
  }

  const uid = firebaseUser.uid;
  const email = String(firebaseUser.email || "").toLowerCase().trim();
  Store.user = {
    uid,
    email,
    displayName: firebaseUser.displayName || "",
    photoURL: firebaseUser.photoURL || "",
    emailVerified: firebaseUser.emailVerified === true,
    providerData: (firebaseUser.providerData||[]).map(p=>({providerId:p?.providerId||""}))
  };

  const [userSnap, subSnap, roles, profilesSnap] = await Promise.all([
    getDoc(doc(db, "users", uid)).catch(() => null),
    email ? getDoc(doc(db, "subscriptions", email)).catch(() => null) : Promise.resolve(null),
    resolveCloudRoles(email),
    getDocs(collection(db, "users", uid, "profiles")).catch(() => null)
  ]);
  if (gen!==syncSessionGen) return; // logout/switch during sync: stale session must not resurrect

  if (!userSnap || !userSnap.exists()) {
    const initialUserDoc = {
      displayName: firebaseUser.displayName || email.split("@")[0] || "قارئ ص",
      photoURL: firebaseUser.photoURL || "",
      avatarUrl: firebaseUser.photoURL || "",
      prefs: Store.prefs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    await setDoc(doc(db, "users", uid), initialUserDoc, { merge: true }).catch(() => {});
    Store.userDoc = initialUserDoc;
  } else {
    Store.userDoc = userSnap.data() || {};
    if (email && (Store.userDoc.email !== email || Store.userDoc.uid !== uid)) {
      // ربط الحساب ببريده حتى يجد الكنترول أجهزة المشترك من بريده
      setDoc(doc(db, "users", uid), { uid, email, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
      Store.userDoc = { ...Store.userDoc, uid, email };
    }
    if (Store.userDoc.prefs && typeof Store.userDoc.prefs === "object") {
      localPrefsStampMs = Number(Store.userDoc.prefsUpdatedAtMs || 0);
      Store.prefs = { ...DEFAULT_PREFS, ...Store.prefs, ...Store.userDoc.prefs };
      localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(Store.prefs));
    }
  }

  Store.roles = {
    ...roles,
    isAuthor: false,
    authorProfile: null
  };
  matchAuthorRoleForCurrentUser();

  Store.subscription = subSnap?.exists() ? { id: subSnap.id, ...subSnap.data() } : null;
  await refreshPackageLimits();
  const privileged = Store.roles.isDeveloper || Store.roles.isAdmin || Store.roles.isStaff;
  Store.isVip = isSubscriptionActive(Store.subscription) || privileged;

  // تسجيل هذا الجهاز في سجل الجسر ضمن حد الاشتراك (مشترك ← باقة ← عام).
  // فوق الحد: تُطفأ VIP على هذا الجهاز وحده وتبقى المعاينة والمجاني.
  // فشل شبكة/جسر لا يحجب: الحسم النهائي عند /read في الجسر نفسه.
  Store.deviceAccess = { allowed: null, code: "", limit: null, deviceCount: null, devices: [] };
  if (Store.isVip) {
    try {
      const reg = await BridgeClient.registerDevice();
      if (gen!==syncSessionGen) return;
      Store.deviceAccess = {
        allowed: true, code: "",
        limit: reg.maxDevices ?? null,
        deviceCount: reg.deviceCount ?? null,
        devices: Array.isArray(reg.devices) ? reg.devices : []
      };
    } catch (err) {
      if (err?.code === "DEVICE_LIMIT_REACHED") {
        Store.deviceAccess = {
          allowed: false, code: err.code,
          limit: err.maxDevices ?? null,
          deviceCount: err.deviceCount ?? null,
          devices: Array.isArray(err.devices) ? err.devices : []
        };
        if (!privileged) Store.isVip = false;
      }
    }
  }

  if (profilesSnap && !profilesSnap.empty) {
    Store.profiles = profilesSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));
  } else {
    const mainProfile = {
      ...DEFAULT_PROFILE,
      name: Store.userDoc?.displayName || firebaseUser.displayName || "القارئ الرئيسي",
      avatar: Store.userDoc?.avatarUrl || firebaseUser.photoURL || "",
      createdAt: Date.now()
    };
    Store.profiles = [mainProfile];
    await setDoc(doc(db, "users", uid, "profiles", "main"), mainProfile, { merge: true }).catch(() => {});
  }

  if (!Store.profiles.some((p) => p.id === Store.activeProfileId)) {
    Store.activeProfileId = Store.profiles[0].id;
    localStorage.setItem(ACTIVE_PROFILE_KEY, Store.activeProfileId);
  }

  await hydrateActiveProfileCloudData();
  Store.offlineAccount = false;
  saveAccountCache();
  startRealtimeSync();
  emitStore("auth_synced");
  // إعادة فحص استحقاق النسخ الأوفلاين عند كل دخول (تُحذف الملغاة)
  revalidateAllOfflineEntitlements().catch(() => {});
}

function profileScopedKey(itemId) {
  const pid = Store.activeProfileId || "main";
  return `${pid}__${String(itemId || "").replace(/\//g, "_")}`;
}

function belongsToActiveProfile(docId, data) {
  const pid = Store.activeProfileId || "main";
  if (data?.profileId) return data.profileId === pid;
  if (docId.includes("__")) return docId.startsWith(`${pid}__`);
  return pid === "main";
}

export async function hydrateActiveProfileCloudData() {
  const profile = getActiveProfile();
  if (!Store.user) {
    loadGuestStateIntoStore();
    emitStore("profile_switched");
    return;
  }

  const uid = Store.user.uid;
  const pid = profile.id;

  const [profileDocSnap, progressSnap, notesSnap, podSubsSnap, podProgSnap] = await Promise.all([
    getDoc(doc(db, "users", uid, "profiles", pid)).catch(() => null),
    getDocs(collection(db, "users", uid, "reading_progress")).catch(() => null),
    getDocs(collection(db, "users", uid, "notes")).catch(() => null),
    getDocs(collection(db, "users", uid, "podcast_subscriptions")).catch(() => null),
    getDocs(collection(db, "users", uid, "podcast_progress")).catch(() => null)
  ]);

  const pData = profileDocSnap?.exists() ? profileDocSnap.data() : {};
  Store.favorites = Array.isArray(pData.favorites) ? pData.favorites : [];
  Store.readLater = Array.isArray(pData.readLater) ? pData.readLater : [];
  Store.followedAuthors = Array.isArray(pData.followedAuthors) ? pData.followedAuthors : [];
  Store.shelves = Array.isArray(pData.shelves) ? pData.shelves : [];
  Store.podcastQueue = Array.isArray(pData.podcastQueue) ? pData.podcastQueue : [];
  Store.recentSearches = normalizeRecentSearches(pData.recentSearches);
  for (const field of PROFILE_SYNC_FIELDS) {
    localFieldStamps[field] = Number(pData[`${field}UpdatedAtMs`] || 0);
  }
  Store.podcastShowSettings =
    pData.podcastShowSettings && typeof pData.podcastShowSettings === "object"
      ? pData.podcastShowSettings
      : {};
  Store.podcastLastSeen =
    pData.podcastLastSeen && typeof pData.podcastLastSeen === "object"
      ? pData.podcastLastSeen
      : {};
  Store.stats = {
    readingMinutes: 0,
    listeningMinutes: 0,
    booksCompleted: 0,
    streakDays: 0,
    lastActiveDate: "",
    ...(pData.stats || {})
  };

  const nextReadingProgress = {};
  if (progressSnap) {
    progressSnap.docs.forEach((d) => {
      const data = d.data();
      if (!belongsToActiveProfile(d.id, data)) return;
      const bookId = data.bookId || (d.id.includes("__") ? d.id.split("__").slice(1).join("__") : d.id);
      const prev = nextReadingProgress[bookId];
      if (!prev || Number(data.updatedAtMs || 0) >= Number(prev.updatedAtMs || 0)) {
        nextReadingProgress[bookId] = { ...data, bookId };
      }
    });
  }
  Store.readingProgress = nextReadingProgress;

  const nextNotes = [];
  if (notesSnap) {
    notesSnap.docs.forEach((d) => {
      const data = d.data();
      if (!belongsToActiveProfile(d.id, data)) return;
      nextNotes.push({ id: d.id, ...data });
    });
  }
  nextNotes.sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
  Store.bookmarksAndHighlights = nextNotes;

  const nextPodSubs = [];
  if (podSubsSnap) {
    podSubsSnap.docs.forEach((d) => {
      const data = d.data();
      if (!belongsToActiveProfile(d.id, data)) return;
      nextPodSubs.push({ id: data.podcastId || d.id, docId: d.id, ...data });
    });
  }
  Store.podcastSubscriptions = nextPodSubs;

  const nextPodProg = {};
  if (podProgSnap) {
    podProgSnap.docs.forEach((d) => {
      const data = d.data();
      if (!belongsToActiveProfile(d.id, data)) return;
      const epId = data.episodeId || (d.id.includes("__") ? d.id.split("__").slice(1).join("__") : d.id);
      nextPodProg[epId] = { ...data, episodeId: epId };
    });
  }
  Store.podcastProgress = nextPodProg;

  emitStore("profile_data_loaded");
}

async function persistActiveProfileMeta(patch) {
  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return;
  }
  const uid = Store.user.uid;
  const pid = Store.activeProfileId || "main";
  const stamped = { ...patch };
  const nowMs = Date.now();
  for (const field of Object.keys(patch)) {
    if (PROFILE_SYNC_FIELDS.includes(field)) {
      localFieldStamps[field] = nowMs;
      stamped[`${field}UpdatedAtMs`] = nowMs;
    }
  }
  await setDoc(
    doc(db, "users", uid, "profiles", pid),
    {
      ...stamped,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  ).catch(() => {});
}

export async function recordRecentSearch(rawQuery) {
  const next = addRecentSearch(Store.recentSearches, rawQuery);
  if (JSON.stringify(next) === JSON.stringify(Store.recentSearches)) return Store.recentSearches;
  Store.recentSearches = next;
  emitStore("recent_searches_changed");
  await persistActiveProfileMeta({ recentSearches: Store.recentSearches });
  return Store.recentSearches;
}

export async function clearRecentSearches() {
  if (!Store.recentSearches.length) return;
  Store.recentSearches = [];
  emitStore("recent_searches_changed");
  await persistActiveProfileMeta({ recentSearches: [] });
}

export async function removeRecentSearch(rawQuery) {
  const key = normalizeSearchText(rawQuery);
  const next = Store.recentSearches.filter(
    (entry) => normalizeSearchText(entry?.query ?? entry) !== key
  );
  if (next.length === Store.recentSearches.length) return Store.recentSearches;
  Store.recentSearches = next;
  emitStore("recent_searches_changed");
  await persistActiveProfileMeta({ recentSearches: Store.recentSearches });
  return Store.recentSearches;
}

/* ============================================================================
 * 5. عمليات المستخدم المتزامنة سحابياً (تفضيلات، تقدم، إشارات، رفوف، بودكاست)
 * ========================================================================== */

export async function updatePreferences(partial) {
  Store.prefs = { ...Store.prefs, ...partial };
  localPrefsStampMs = Date.now();
  localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(Store.prefs));
  emitStore("prefs_updated");

  if (Store.user) {
    await setDoc(
      doc(db, "users", Store.user.uid),
      {
        prefs: Store.prefs,
        prefsUpdatedAtMs: localPrefsStampMs,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    ).catch(() => {});
  }
}

export async function updateUserAccountProfile({ displayName, avatarUrl, avatarKey } = {}) {
  if (!Store.user) throw new Error("يرجى تسجيل الدخول أولاً.");

  const updates = { updatedAt: serverTimestamp() };
  if (typeof displayName === "string" && displayName.trim()) {
    updates.displayName = displayName.trim();
    Store.user.displayName = updates.displayName;
  }
  if (typeof avatarUrl === "string") {
    updates.avatarUrl = avatarUrl;
    updates.photoURL = avatarUrl;
    Store.user.photoURL = avatarUrl;
  }
  if (typeof avatarKey === "string") {
    updates.avatarKey = avatarKey;
  }

  Store.userDoc = { ...(Store.userDoc || {}), ...updates };
  await setDoc(doc(db, "users", Store.user.uid), updates, { merge: true });

  if (auth.currentUser) {
    await updateProfile(auth.currentUser, {
      displayName: updates.displayName || auth.currentUser.displayName,
      photoURL: typeof avatarUrl === "string" ? avatarUrl : auth.currentUser.photoURL
    }).catch(() => {});
  }

  const mainProfile = Store.profiles.find((p) => p.id === "main");
  if (mainProfile) {
    if (updates.displayName) mainProfile.name = updates.displayName;
    if (typeof avatarUrl === "string") mainProfile.avatar = avatarUrl;
    await setDoc(doc(db, "users", Store.user.uid, "profiles", "main"), mainProfile, { merge: true }).catch(() => {});
  }

  emitStore("user_profile_updated");
}

export async function switchProfile(profileId) {
  const exists = Store.profiles.find((p) => p.id === profileId);
  if (!exists) return false;
  Store.activeProfileId = profileId;
  localStorage.setItem(ACTIVE_PROFILE_KEY, profileId);
  await hydrateActiveProfileCloudData();
  startRealtimeSync();
  emitStore("profile_switched");
  return true;
}

export async function saveFamilyProfile({ id = "", name, avatar = "", isKids = false, pin = null } = {}) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("يرجى كتابة اسم الملف الشخصي.");

  const existing = id ? Store.profiles.find((p) => p.id === id) : null;
  if (!existing && Store.profiles.length >= getMaxProfilesAllowed()) {
    throw new Error(`الحد المسموح لحسابك هو ${getMaxProfilesAllowed()} ملفات شخصية.`);
  }

  const profileId = existing ? existing.id : `p_${Date.now().toString(36)}`;
  let pinHash = existing?.pinHash || "";
  if (pin !== null) {
    pinHash = pin ? await hashPin(pin) : "";
  }

  const record = {
    ...(existing || {}),
    id: profileId,
    name: cleanName,
    avatar: avatar || existing?.avatar || "",
    isKids: Boolean(isKids),
    pinHash,
    isDefault: Boolean(existing?.isDefault),
    createdAt: existing?.createdAt || Date.now(),
    updatedAtMs: Date.now()
  };

  if (existing) {
    const idx = Store.profiles.findIndex((p) => p.id === profileId);
    Store.profiles[idx] = record;
  } else {
    Store.profiles.push(record);
  }

  if (Store.user) {
    await setDoc(doc(db, "users", Store.user.uid, "profiles", profileId), record, { merge: true });
  } else {
    saveGuestStateForActiveProfile();
  }

  emitStore("profiles_changed");
  return record;
}

export async function deleteFamilyProfile(profileId) {
  const target = Store.profiles.find((p) => p.id === profileId);
  if (!target || target.isDefault) {
    throw new Error("لا يمكن حذف الملف الرئيسي.");
  }

  Store.profiles = Store.profiles.filter((p) => p.id !== profileId);
  if (Store.activeProfileId === profileId) {
    Store.activeProfileId = Store.profiles[0].id;
    localStorage.setItem(ACTIVE_PROFILE_KEY, Store.activeProfileId);
  }

  await LocalVault.clearProfileData(profileId).catch(() => {});

  if (Store.user) {
    const uid = Store.user.uid;
    // تنظيف كل السجلات السحابية المرتبطة بالملف العائلي حتى لا تبقى بيانات يتيمة
    for (const sub of ["reading_progress", "notes", "podcast_subscriptions", "podcast_progress"]) {
      try {
        const snap = await getDocs(query(collection(db, "users", uid, sub), where("profileId", "==", profileId)));
        await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
      } catch (_) {}
    }
    await deleteDoc(doc(db, "users", uid, "profiles", profileId)).catch(() => {});
  } else {
    saveGuestStateForActiveProfile();
  }

  await hydrateActiveProfileCloudData();
  startRealtimeSync();
  emitStore("profiles_changed");
}

export async function toggleFavoriteBook(bookId) {
  const id = String(bookId || "").trim();
  if (!id) return false;

  const exists = Store.favorites.includes(id);
  Store.favorites = exists ? Store.favorites.filter((x) => x !== id) : [id, ...Store.favorites];
  emitStore("favorites_changed");

  persistActiveProfileMeta({ favorites: Store.favorites }).catch(()=>{});

  if (Store.user && Store.books.some((b) => b.id === id)) {
    updateDoc(doc(db, "books", id), {
      favoritesCount: increment(exists ? -1 : 1)
    }).catch(() => {});
  }
  return !exists;
}

export async function toggleReadLaterBook(bookId) {
  const id = String(bookId || "").trim();
  if (!id) return false;
  const exists = Store.readLater.includes(id);
  Store.readLater = exists ? Store.readLater.filter((x) => x !== id) : [id, ...Store.readLater];
  emitStore("read_later_changed");
  persistActiveProfileMeta({ readLater: Store.readLater }).catch(()=>{});
  return !exists;
}

export async function toggleFollowAuthor(authorId) {
  const id = String(authorId || "").trim();
  if (!id) return false;
  const exists = Store.followedAuthors.includes(id);
  Store.followedAuthors = exists
    ? Store.followedAuthors.filter((x) => x !== id)
    : [id, ...Store.followedAuthors];

  const authorObj = Store.authors.find((a) => a.id === id);
  if (authorObj) {
    authorObj.followersCount = Math.max(0, Number(authorObj.followersCount || 0) + (exists ? -1 : 1));
  }
  emitStore("followed_authors_changed");

  persistActiveProfileMeta({ followedAuthors: Store.followedAuthors }).catch(()=>{});

  if (Store.user) {
    updateDoc(doc(db, "authors", id), {
      followersCount: increment(exists ? -1 : 1)
    }).catch(() => {});
  }
  return !exists;
}

export async function saveShelf({ id = "", name, bookIds = [] } = {}) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("يرجى كتابة اسم الرف.");
  const shelfId = id || `shelf_${Date.now().toString(36)}`;
  const existingIdx = Store.shelves.findIndex((s) => s.id === shelfId);
  const record = {
    id: shelfId,
    name: cleanName,
    bookIds: Array.from(new Set(bookIds)),
    updatedAtMs: Date.now()
  };

  if (existingIdx !== -1) Store.shelves[existingIdx] = record;
  else Store.shelves.unshift(record);

  emitStore("shelves_changed");
  await persistActiveProfileMeta({ shelves: Store.shelves });
  return record;
}

export async function deleteShelf(shelfId) {
  Store.shelves = Store.shelves.filter((s) => s.id !== shelfId);
  emitStore("shelves_changed");
  await persistActiveProfileMeta({ shelves: Store.shelves });
}

export async function toggleBookInShelf(shelfId, bookId) {
  const shelf = Store.shelves.find((s) => s.id === shelfId);
  if (!shelf) return false;
  const has = shelf.bookIds.includes(bookId);
  shelf.bookIds = has ? shelf.bookIds.filter((x) => x !== bookId) : [bookId, ...shelf.bookIds];
  shelf.updatedAtMs = Date.now();
  emitStore("shelves_changed");
  await persistActiveProfileMeta({ shelves: Store.shelves });
  return !has;
}

export async function saveCloudReadingProgress(bookId, progressData) {
  const id = String(bookId || "").trim();
  if (!id) return;

  const prev = Store.readingProgress[id] || {};
  const nowMs = Date.now();
  const next = {
    ...prev,
    ...progressData,
    bookId: id,
    profileId: Store.activeProfileId,
    updatedAtMs: nowMs
  };
  Store.readingProgress[id] = next;

  touchDailyStreak();
  emitStore("reading_progress_updated");

  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return;
  }

  if (id.startsWith("local_")) return;

  await setDoc(
    doc(db, "users", Store.user.uid, "reading_progress", profileScopedKey(id)),
    {
      ...next,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  ).catch(() => {});
}

export function isBookFinished(bookId) {
  const p = Store.readingProgress?.[String(bookId || "")];
  return Boolean(p && (p.finished === true || Number(p.percent || 0) >= 100));
}

export function finishedBooksCount() {
  return Object.values(Store.readingProgress || {}).filter(
    (p) => p && (p.finished === true || Number(p.percent || 0) >= 100)
  ).length;
}

/* «أتممت القراءة»: يُحفظ سحابياً في تقدم القراءة وإحصائيات الملف،
   للكتب السحابية والمحلية معاً، دون حذف الكتاب ودون عدّ مكرر. */
export async function markBookFinished({ bookId, title = "", authorName = "", isLocal = false } = {}) {
  const id = String(bookId || "").trim();
  if (!id) return false;
  if (isBookFinished(id)) return true;
  const nowMs = Date.now();
  const next = {
    ...(Store.readingProgress[id] || {}),
    bookId: id,
    profileId: Store.activeProfileId,
    percent: 100,
    finished: true,
    finishedAtMs: nowMs,
    title: String(title || Store.readingProgress[id]?.title || ""),
    authorName: String(authorName || Store.readingProgress[id]?.authorName || ""),
    isLocal: Boolean(isLocal || id.startsWith("local_")),
    updatedAtMs: nowMs
  };
  Store.readingProgress[id] = next;
  Store.stats.booksCompleted = finishedBooksCount();
  touchDailyStreak();
  emitStore("reading_progress_updated");
  emitStore("stats_updated");
  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return true;
  }
  await Promise.all([
    setDoc(
      doc(db, "users", Store.user.uid, "reading_progress", profileScopedKey(id)),
      { ...next, updatedAt: serverTimestamp() },
      { merge: true }
    ).catch(() => {}),
    persistActiveProfileMeta({ stats: Store.stats }).catch(() => {})
  ]);
  return true;
}

export async function recordActivityMinutes({ readingMinutes = 0, listeningMinutes = 0, completedBook = false } = {}) {
  Store.stats.readingMinutes = Number(Store.stats.readingMinutes || 0) + Number(readingMinutes || 0);
  Store.stats.listeningMinutes = Number(Store.stats.listeningMinutes || 0) + Number(listeningMinutes || 0);
  if (completedBook) {
    Store.stats.booksCompleted = Number(Store.stats.booksCompleted || 0) + 1;
  }
  touchDailyStreak();
  emitStore("stats_updated");
  await persistActiveProfileMeta({ stats: Store.stats });
}

function touchDailyStreak() {
  const today = new Date().toISOString().slice(0, 10);
  if (Store.stats.lastActiveDate === today) return;

  const yesterdayDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  if (Store.stats.lastActiveDate === yesterdayDate) {
    Store.stats.streakDays = Number(Store.stats.streakDays || 0) + 1;
  } else {
    Store.stats.streakDays = 1;
  }
  Store.stats.lastActiveDate = today;
}

export async function addBookmarkOrHighlight(entry) {
  const nowMs = Date.now();
  const id = entry.id || `mark_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const record = {
    id,
    profileId: Store.activeProfileId,
    kind: entry.kind || "highlight", // highlight | bookmark | audio_moment
    bookId: entry.bookId || "",
    bookTitle: entry.bookTitle || "",
    bookAuthor: entry.bookAuthor || "",
    isLocal: Boolean(entry.isLocal),
    page: Number(entry.page || 0),
    chapterTitle: entry.chapterTitle || "",
    color: entry.color || "amber",
    icon: entry.icon || "bookmark",
    text: String(entry.text || "").trim(),
    note: String(entry.note || "").trim(),
    podcastId: entry.podcastId || "",
    episodeId: entry.episodeId || "",
    episodeTitle: entry.episodeTitle || "",
    timestampSec: Number(entry.timestampSec || 0),
    createdAtMs: nowMs
  };

  Store.bookmarksAndHighlights.unshift(record);
  emitStore("marks_changed");

  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return record;
  }

  await setDoc(
    doc(db, "users", Store.user.uid, "notes", id),
    { ...record, createdAt: serverTimestamp() },
    { merge: true }
  ).catch(() => {});
  return record;
}

export async function deleteBookmarkOrHighlight(markId) {
  Store.bookmarksAndHighlights = Store.bookmarksAndHighlights.filter((m) => m.id !== markId);
  emitStore("marks_changed");

  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return;
  }
  await deleteDoc(doc(db, "users", Store.user.uid, "notes", markId)).catch(() => {});
}

export async function togglePodcastSubscription(podcast) {
  if (!podcast?.id) return false;
  const pid = String(podcast.id);
  const exists = Store.podcastSubscriptions.some((p) => String(p.id) === pid);

  if (exists) {
    Store.podcastSubscriptions = Store.podcastSubscriptions.filter((p) => String(p.id) !== pid);
  } else {
    Store.podcastSubscriptions.unshift({
      id: pid,
      podcastId: pid,
      profileId: Store.activeProfileId,
      title: podcast.title || "",
      author: podcast.author || "",
      artwork: podcast.artwork || "",
      feedUrl: podcast.feedUrl || "",
      genre: podcast.genre || "",
      subscribedAtMs: Date.now()
    });
  }
  emitStore("podcast_subs_changed");

  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return !exists;
  }

  const ref = doc(db, "users", Store.user.uid, "podcast_subscriptions", profileScopedKey(pid));
  if (exists) {
    await deleteDoc(ref).catch(() => {});
  } else {
    const item = Store.podcastSubscriptions.find((p) => String(p.id) === pid);
    await setDoc(ref, { ...item, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
  }
  return !exists;
}

export async function savePodcastEpisodeProgress(episodeId, progressData) {
  const id = String(episodeId || "").trim();
  if (!id) return;
  const next = {
    ...(Store.podcastProgress[id] || {}),
    ...progressData,
    episodeId: id,
    profileId: Store.activeProfileId,
    updatedAtMs: Date.now()
  };
  Store.podcastProgress[id] = next;
  emitStore("podcast_progress_updated");

  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return;
  }
  await setDoc(
    doc(db, "users", Store.user.uid, "podcast_progress", profileScopedKey(id)),
    { ...next, updatedAt: serverTimestamp() },
    { merge: true }
  ).catch(() => {});
}

export async function removePodcastProgressEntry(episodeId) {
  const id = String(episodeId || "").trim();
  if (!id) return;
  delete Store.podcastProgress[id];
  emitStore("podcast_progress_updated");

  if (!Store.user) {
    saveGuestStateForActiveProfile();
    return;
  }
  await deleteDoc(doc(db, "users", Store.user.uid, "podcast_progress", profileScopedKey(id))).catch(() => {});
}

export function getRecentPodcastHistory({ limitCount = 20, includeCompleted = true } = {}) {
  return Object.values(Store.podcastProgress || {})
    .filter((p) => {
      if (!p || !p.episodeId) return false;
      if (!includeCompleted && p.completed) return false;
      return Number(p.currentTime || 0) >= 3 || Boolean(p.completed);
    })
    .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0))
    .slice(0, limitCount);
}

export async function savePodcastQueue(queueItems) {
  Store.podcastQueue = Array.isArray(queueItems) ? queueItems : [];
  emitStore("podcast_queue_changed");
  await persistActiveProfileMeta({ podcastQueue: Store.podcastQueue });
}

export function getPodcastShowSettings(podcastId) {
  const id = String(podcastId || "").trim();
  const raw = (id && Store.podcastShowSettings?.[id]) || {};
  return {
    skipIntroSec: Math.max(0, Math.min(600, Number(raw.skipIntroSec || 0))),
    speed: raw.speed ? Math.max(0.8, Math.min(2.5, Number(raw.speed))) : null
  };
}

export async function savePodcastShowSettings(podcastId, patch) {
  const id = String(podcastId || "").trim();
  if (!id) return;
  Store.podcastShowSettings = {
    ...(Store.podcastShowSettings || {}),
    [id]: {
      ...(Store.podcastShowSettings?.[id] || {}),
      ...patch,
      updatedAtMs: Date.now()
    }
  };
  emitStore("podcast_show_settings_changed");
  await persistActiveProfileMeta({ podcastShowSettings: Store.podcastShowSettings });
}

export async function markPodcastSeen(podcastId, latestPubDateMs) {
  const id = String(podcastId || "").trim();
  if (!id) return;
  const ts = Math.max(Number(latestPubDateMs || 0), Date.now());
  Store.podcastLastSeen = {
    ...(Store.podcastLastSeen || {}),
    [id]: ts
  };
  recomputeInboxUnseenCount();
  emitStore("podcast_inbox_updated");
  await persistActiveProfileMeta({ podcastLastSeen: Store.podcastLastSeen });
}

export async function markAllPodcastsSeen() {
  const now = Date.now();
  const next = { ...(Store.podcastLastSeen || {}) };
  for (const sub of Store.podcastSubscriptions) {
    next[String(sub.id)] = now;
  }
  for (const ep of Store.podcastInbox || []) {
    if (ep.podcastId) {
      next[String(ep.podcastId)] = Math.max(Number(next[String(ep.podcastId)] || 0), Number(ep.pubDateMs || 0), now);
    }
  }
  Store.podcastLastSeen = next;
  recomputeInboxUnseenCount();
  emitStore("podcast_inbox_updated");
  await persistActiveProfileMeta({ podcastLastSeen: Store.podcastLastSeen });
}

function recomputeInboxUnseenCount() {
  let unseen = 0;
  for (const ep of Store.podcastInbox || []) {
    const seenAt = Number(Store.podcastLastSeen?.[String(ep.podcastId)] || 0);
    const isUnseen = ep.pubDateMs > seenAt;
    ep.isNew = isUnseen;
    if (isUnseen) unseen += 1;
  }
  Store.podcastUnseenCount = unseen;
}

export function setPodcastInbox(items) {
  Store.podcastInbox = Array.isArray(items) ? items : [];
  recomputeInboxUnseenCount();
  emitStore("podcast_inbox_updated");
}

export async function incrementBookCounter(bookId, fieldName) {
  if (!Store.user || !bookId) return;
  const allowed = new Set(["viewsCount", "readsCount"]);
  if (!allowed.has(fieldName)) return;
  await updateDoc(doc(db, "books", bookId), {
    [fieldName]: increment(1)
  }).catch(() => {});
}

/* ============================================================================
 * 6. التقييم الموحّد (تقييم واحد لكل حساب bookId_uid) والتعليقات والبلاغات
 * ========================================================================== */

export async function submitBookReview({ bookId, rating, comment = "" }) {
  if (!Store.user) throw new Error("يرجى تسجيل الدخول لإضافة تقييمك.");
  const stars = Math.min(5, Math.max(1, Math.round(Number(rating || 0))));
  const reviewId = `${bookId}_${Store.user.uid}`;
  const reviewRef = doc(db, "reviews", reviewId);
  const bookRef = doc(db, "books", bookId);

  await runTransaction(db, async (tx) => {
    const [existingRev, bookSnap] = await Promise.all([tx.get(reviewRef), tx.get(bookRef)]);
    const bookData = bookSnap.exists() ? bookSnap.data() : {};
    let ratingSum = Number(bookData.ratingSum || 0);
    let ratingCount = Number(bookData.ratingCount || bookData.ratingsCount || 0);

    if (existingRev.exists()) {
      const oldStars = Number(existingRev.data()?.rating || 0);
      ratingSum = Math.max(0, ratingSum - oldStars + stars);
    } else {
      ratingSum += stars;
      ratingCount += 1;
    }

    const ratingAvg = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : 0;

    tx.set(
      reviewRef,
      {
        bookId,
        userId: Store.user.uid,
        userName: getUserDisplayName(),
        userAvatar: getUserAvatarUrl(),
        isVerifiedAuthor: isStrictlyVerifiedAuthor(Store.roles.authorProfile),
        verifiedAuthorId: isStrictlyVerifiedAuthor(Store.roles.authorProfile) ? Store.roles.authorProfile.id : "",
        rating: stars,
        comment: String(comment || "").trim(),
        likesCount: existingRev.exists() ? Number(existingRev.data()?.likesCount || 0) : 0,
        likedBy: existingRev.exists() ? existingRev.data()?.likedBy || [] : [],
        updatedAt: serverTimestamp(),
        createdAt: existingRev.exists() ? existingRev.data()?.createdAt || serverTimestamp() : serverTimestamp()
      },
      { merge: true }
    );

    if (bookSnap.exists()) {
      tx.update(bookRef, { ratingSum, ratingCount, ratingAvg });
    }
  });

  const localBook = Store.books.find((b) => b.id === bookId);
  if (localBook) {
    const freshSnap = await getDoc(bookRef).catch(() => null);
    if (freshSnap?.exists()) {
      Object.assign(localBook, normalizeBookRecord(bookId, freshSnap.data()));
    }
  }
  emitStore("review_submitted");
}

export async function fetchBookReviewsAndComments(bookId) {
  const [revSnap, comSnap] = await Promise.all([
    getDocs(query(collection(db, "reviews"), where("bookId", "==", bookId))).catch(() => null),
    getDocs(query(collection(db, "comments"), where("bookId", "==", bookId))).catch(() => null)
  ]);

  const toMs = (t) => (typeof t?.toMillis === "function" ? t.toMillis() : Date.parse(t || 0) || 0);

  const reviews = revSnap
    ? revSnap.docs
        .map((d) => ({ id: d.id, ...d.data(), createdMs: toMs(d.data()?.createdAt) }))
        .sort((a, b) => b.createdMs - a.createdMs)
    : [];

  const comments = comSnap
    ? comSnap.docs
        .map((d) => ({ id: d.id, ...d.data(), createdMs: toMs(d.data()?.createdAt) }))
        .sort((a, b) => b.createdMs - a.createdMs)
    : [];

  return { reviews, comments };
}

export async function addBookComment({ bookId, text }) {
  if (!Store.user) throw new Error("يرجى تسجيل الدخول لإضافة تعليقك.");
  const cleanText = String(text || "").trim();
  if (!cleanText) throw new Error("يرجى كتابة نص التعليق أولاً.");

  const docRef = await addDoc(collection(db, "comments"), {
    bookId,
    userId: Store.user.uid,
    userName: getUserDisplayName(),
    userAvatar: getUserAvatarUrl(),
    isVerifiedAuthor: isStrictlyVerifiedAuthor(Store.roles.authorProfile),
    verifiedAuthorId: isStrictlyVerifiedAuthor(Store.roles.authorProfile) ? Store.roles.authorProfile.id : "",
    text: cleanText,
    likesCount: 0,
    likedBy: [],
    repliesCount: 0,
    createdAt: serverTimestamp()
  });

  return docRef.id;
}

export async function submitSupportTicket({ category = "general", subject, message, refId = "" }) {
  if (!Store.user) throw new Error("يرجى تسجيل الدخول لإرسال رسالتك إلى الإدارة.");
  const cleanMsg = String(message || "").trim();
  if (!cleanMsg) throw new Error("يرجى كتابة تفاصيل الرسالة أو البلاغ.");

  const ref = await addDoc(collection(db, "support_tickets"), {
    userId: Store.user.uid,
    userEmail: Store.user.email,
    userName: getUserDisplayName(),
    category,
    subject: String(subject || "رسالة من SAAD").trim(),
    message: cleanMsg,
    refId,
    status: "open",
    source: "saad_app",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return ref.id;
}

/* ============================================================================
 * 7. خزنة الجهاز المعزولة لكل ملف شخصي (IndexedDB v2 — LocalVault)
 *    تشمل: الكتب المحلية + الكتب أوفلاين + حلقات أوفلاين + مخزن الكراتين القابل للاستئناف + كاش RSS الدائم
 * ========================================================================== */

const VAULT_DB_NAME = "saad_vault_v3";
// v3: مخزن مفتاح الجهاز غير القابل للتصدير لتشفير التنزيلات AES-GCM
const VAULT_DB_VERSION = 4;

function openVaultDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains("local_books")) {
        const s = idb.createObjectStore("local_books", { keyPath: "id" });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      if (!idb.objectStoreNames.contains("offline_cloud_books")) {
        const s = idb.createObjectStore("offline_cloud_books", { keyPath: "key" });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      if (!idb.objectStoreNames.contains("offline_episodes")) {
        const s = idb.createObjectStore("offline_episodes", { keyPath: "key" });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      // مخزن بيانات التحميل المجزّأ («الطبلية»)
      if (!idb.objectStoreNames.contains("episode_downloads")) {
        const s = idb.createObjectStore("episode_downloads", { keyPath: "key" });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      // مخزن القطع المحفوظة فوراً («الكراتين»)
      if (!idb.objectStoreNames.contains("episode_chunks")) {
        const s = idb.createObjectStore("episode_chunks", { keyPath: "chunkKey" });
        s.createIndex("by_download", "downloadKey", { unique: false });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      // كاش دائم لخلاصات وحلقات البودكاست (Cache-First)
      if (!idb.objectStoreNames.contains("podcast_feed_cache")) {
        idb.createObjectStore("podcast_feed_cache", { keyPath: "feedUrl" });
      }
      if (!idb.objectStoreNames.contains("book_downloads")) {
        const s = idb.createObjectStore("book_downloads", { keyPath: "key" });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      if (!idb.objectStoreNames.contains("book_chunks")) {
        const s = idb.createObjectStore("book_chunks", { keyPath: "chunkKey" });
        s.createIndex("by_download", "downloadKey", { unique: false });
        s.createIndex("by_profile", "profileId", { unique: false });
      }
      if (!idb.objectStoreNames.contains("device_keys")) {
        idb.createObjectStore("device_keys", { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txComplete(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

/* --- تشفير التنزيلات: مفتاح جهاز واحد غير قابل للتصدير --- */
let deviceKeyPromise = null;
let vaultMigrationPromise = null;
function getDeviceKey() {
  if (!deviceKeyPromise) {
    deviceKeyPromise = (async () => {
      const idb = await openVaultDb();
      try {
        const readTx = idb.transaction("device_keys", "readonly");
        const existing = await txRequest(readTx.objectStore("device_keys").get(VAULT_KEY_ID));
        if (isUsableDeviceKey(existing?.key)) return existing.key;
        const generated = await generateDeviceKey();
        // get-or-create ذري داخل معاملة واحدة حتى لا تتسابق تبويبات/نسخ
        const writeTx = idb.transaction("device_keys", "readwrite");
        const store = writeTx.objectStore("device_keys");
        const raced = await txRequest(store.get(VAULT_KEY_ID));
        if (isUsableDeviceKey(raced?.key)) return raced.key;
        await txRequest(store.put({ id: VAULT_KEY_ID, key: generated, createdAtMs: Date.now() }));
        await txComplete(writeTx);
        return generated;
      } finally {
        idb.close();
      }
    })().catch((err) => {
      deviceKeyPromise = null;
      throw err;
    });
  }
  return deviceKeyPromise;
}

const vaultContext = {
  cloudBook: (profileId, bookId) => `offline_cloud_books:${profileId}:${bookId}`,
  episode: (profileId, episodeId) => `offline_episodes:${profileId}:${episodeId}`,
  chunk: (profileId, episodeId, index) => `episode_chunks:${profileId}:${episodeId}:${index}`,
  bookChunk: (profileId, bookId, index) => `book_chunks:${profileId}:${bookId}:${index}`
};

async function encryptForVault(blob, context) {
  const key = await getDeviceKey();
  return encryptBlobForVault(key, blob, context);
}

async function decryptFromVault(cipher, context) {
  const key = await getDeviceKey();
  return decryptBlobFromVault(key, cipher, context);
}

/** سجل بلا أي بايتات محتوى (للقوائم والفحص دون فك تشفير). */
function stripVaultPayload(record) {
  if (!record) return null;
  const { blob, cipher, ...meta } = record;
  return { ...meta, encrypted: hasVaultCipher(record) };
}

async function vaultGetRaw(storeName, key) {
  const idb = await openVaultDb();
  const tx = idb.transaction(storeName, "readonly");
  const item = await txRequest(tx.objectStore(storeName).get(key));
  idb.close();
  return item || null;
}

async function vaultPutRaw(storeName, record) {
  const idb = await openVaultDb();
  const tx = idb.transaction(storeName, "readwrite");
  await txRequest(tx.objectStore(storeName).put(record));
  await txComplete(tx);
  idb.close();
  return record;
}

async function vaultGetAllRaw(storeName) {
  const idb = await openVaultDb();
  const tx = idb.transaction(storeName, "readonly");
  const items = await txRequest(tx.objectStore(storeName).getAll());
  idb.close();
  return items || [];
}

/**
 * قراءة سجل تنزيل مع فك التشفير، وترحيل كسول لأي سجل قديم بنص صريح.
 * فشل فك التشفير (مفتاح مفقود/بيانات تالفة) يحذف السجل غير القابل
 * للاسترجاع ويرمي خطأً مصنّفاً ليتعامل المستدعي (فتح أونلاين/إعادة تنزيل).
 */
async function vaultReadDecrypted(storeName, key, contextFor, deleteFn) {
  const raw = await vaultGetRaw(storeName, key);
  if (!raw) return null;
  const context = contextFor(raw);
  if (hasVaultCipher(raw)) {
    try {
      const blob = await decryptFromVault(raw.cipher, context);
      return { ...stripVaultPayload(raw), blob };
    } catch (err) {
      if (err?.code === "vault_decrypt_failed" || err?.code === "vault_cipher_invalid") {
        await deleteFn(raw).catch(() => {});
      }
      throw err;
    }
  }
  if (hasPlaintextBlob(raw)) {
    const plainBlob = raw.blob;
    const cipher = await encryptForVault(plainBlob, context);
    const { blob: _dropped, ...rest } = raw;
    await vaultPutRaw(storeName, { ...rest, cipher, sizeBytes: plainBlob.size, encrypted: true });
    return { ...stripVaultPayload(raw), encrypted: true, blob: plainBlob };
  }
  return { ...stripVaultPayload(raw), blob: null };
}

export const LocalVault = {
  async saveLocalBook(bookRecord) {
    const idb = await openVaultDb();
    const record = {
      ...bookRecord,
      id: bookRecord.id || `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      profileId: bookRecord.profileId || Store.activeProfileId,
      addedAtMs: bookRecord.addedAtMs || Date.now(),
      updatedAtMs: Date.now()
    };
    const tx = idb.transaction("local_books", "readwrite");
    await txRequest(tx.objectStore("local_books").put(record));
    idb.close();
    emitStore("local_books_changed");
    return record;
  },

  async listLocalBooks(profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("local_books", "readonly");
    const items = await txRequest(tx.objectStore("local_books").index("by_profile").getAll(profileId));
    idb.close();
    return (items || []).sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0));
  },

  async getLocalBook(id) {
    const idb = await openVaultDb();
    const tx = idb.transaction("local_books", "readonly");
    const item = await txRequest(tx.objectStore("local_books").get(id));
    idb.close();
    return item || null;
  },

  async updateLocalBookMeta(id, patch) {
    const existing = await this.getLocalBook(id);
    if (!existing) throw new Error("الكتاب المحلي غير موجود.");
    return this.saveLocalBook({ ...existing, ...patch, id: existing.id });
  },

  async deleteLocalBook(id) {
    const idb = await openVaultDb();
    const tx = idb.transaction("local_books", "readwrite");
    await txRequest(tx.objectStore("local_books").delete(id));
    idb.close();
    emitStore("local_books_changed");
  },

  async saveOfflineCloudBook({ bookId, blob, format = "pdf", title = "", authorName = "", coverUrl = "", entitlement = null }) {
    const profileId = Store.activeProfileId;
    // فشل مغلق: إن تعذّر التشفير لا يُحفظ الكتاب بنص صريح أبداً.
    const cipher = await encryptForVault(blob, vaultContext.cloudBook(profileId, bookId));
    const record = {
      key: `${profileId}__${bookId}`,
      bookId,
      profileId,
      cipher,
      encrypted: true,
      sizeBytes: blob?.size || 0,
      format,
      title,
      authorName,
      coverUrl,
      entitlement: entitlement || null,
      savedAtMs: Date.now()
    };
    await vaultPutRaw("offline_cloud_books", record);
    emitStore("offline_books_changed");
    return { ...stripVaultPayload(record), blob };
  },

  async getOfflineCloudBook(bookId, profileId = Store.activeProfileId) {
    return vaultReadDecrypted(
      "offline_cloud_books",
      `${profileId}__${bookId}`,
      (raw) => vaultContext.cloudBook(raw.profileId, raw.bookId),
      () => this.deleteOfflineCloudBook(bookId, profileId)
    );
  },

  async getOfflineCloudBookMeta(bookId, profileId = Store.activeProfileId) {
    const raw = await vaultGetRaw("offline_cloud_books", `${profileId}__${bookId}`);
    return stripVaultPayload(raw);
  },

  async updateOfflineCloudBookMeta(bookId, patch, profileId = Store.activeProfileId) {
    const raw = await vaultGetRaw("offline_cloud_books", `${profileId}__${bookId}`);
    if (!raw) return null;
    const next = { ...raw, ...patch, key: raw.key, bookId: raw.bookId, profileId: raw.profileId };
    await vaultPutRaw("offline_cloud_books", next);
    return stripVaultPayload(next);
  },

  async listOfflineCloudBooks(profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("offline_cloud_books", "readonly");
    const items = await txRequest(tx.objectStore("offline_cloud_books").index("by_profile").getAll(profileId));
    idb.close();
    return (items || [])
      .map(stripVaultPayload)
      .sort((a, b) => Number(b.savedAtMs || 0) - Number(a.savedAtMs || 0));
  },

  async listAllOfflineCloudBookMetas() {
    const items = await vaultGetAllRaw("offline_cloud_books");
    return items.map(stripVaultPayload);
  },

  async deleteOfflineCloudBook(bookId, profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("offline_cloud_books", "readwrite");
    await txRequest(tx.objectStore("offline_cloud_books").delete(`${profileId}__${bookId}`));
    idb.close();
    emitStore("offline_books_changed");
  },


  /* تنزيل كتاب جزئي دائم مشفر: ينقطع النت أو يُغلق التطبيق فيبقى الجزء ويُستأنف */
  async saveBookDownloadMeta(meta) {
    const profileId = Store.activeProfileId;
    const record = { ...meta, key: `${profileId}__${meta.bookId}`, profileId, updatedAtMs: Date.now() };
    await vaultPutRaw("book_downloads", record);
    return record;
  },
  async getBookDownloadMeta(bookId) {
    return vaultGetRaw("book_downloads", `${Store.activeProfileId}__${bookId}`);
  },
  async saveBookChunk({ bookId, index, blob }) {
    const profileId = Store.activeProfileId;
    const downloadKey = `${profileId}__${bookId}`;
    const cipher = await encryptForVault(blob, vaultContext.bookChunk(profileId, bookId, Number(index)));
    await vaultPutRaw("book_chunks", { chunkKey: `${downloadKey}::${index}`, downloadKey, profileId, bookId, index: Number(index), sizeBytes: blob?.size || 0, cipher, encrypted: true });
  },
  async getBookChunks(bookId) {
    const profileId = Store.activeProfileId;
    const downloadKey = `${profileId}__${bookId}`;
    const idb = await openVaultDb();
    const tx = idb.transaction("book_chunks", "readonly");
    const rows = await txRequest(tx.objectStore("book_chunks").index("by_download").getAll(downloadKey));
    idb.close();
    const out = [];
    for (const raw of rows || []) {
      try {
        const full = await vaultReadDecrypted("book_chunks", raw.chunkKey,
          (r) => vaultContext.bookChunk(r.profileId, r.bookId, r.index), async () => {});
        if (full?.blob) out.push({ index: Number(raw.index), bytes: new Uint8Array(await full.blob.arrayBuffer()) });
      } catch (_) {}
    }
    return out;
  },
  async deleteBookDownload(bookId) {
    const profileId = Store.activeProfileId;
    const downloadKey = `${profileId}__${bookId}`;
    const idb = await openVaultDb();
    const tx = idb.transaction(["book_downloads", "book_chunks"], "readwrite");
    tx.objectStore("book_downloads").delete(downloadKey);
    const keys = await txRequest(tx.objectStore("book_chunks").index("by_download").getAllKeys(downloadKey));
    for (const k of keys || []) tx.objectStore("book_chunks").delete(k);
    await txComplete(tx);
    idb.close();
  },

  async saveOfflineEpisode({ episodeId, podcastId, title, podcastTitle, artwork, durationSec, blob }) {
    const profileId = Store.activeProfileId;
    const current = await this.listOfflineEpisodes(profileId);
    const maxAllowed = getMaxOfflineEpisodesAllowed();
    const alreadyExists = current.some((e) => e.episodeId === episodeId);
    if (!alreadyExists && current.length >= maxAllowed) {
      throw new Error(`الحد الأقصى للتنزيل بدون إنترنت هو ${maxAllowed} حلقات. يمكنك حذف حلقة سابقة لتنزيل هذه الحلقة.`);
    }

    const cipher = await encryptForVault(blob, vaultContext.episode(profileId, episodeId));
    const record = {
      key: `${profileId}__${episodeId}`,
      episodeId,
      podcastId,
      profileId,
      title,
      podcastTitle,
      artwork,
      durationSec: Number(durationSec || 0),
      cipher,
      encrypted: true,
      sizeBytes: blob?.size || 0,
      savedAtMs: Date.now()
    };
    await vaultPutRaw("offline_episodes", record);
    emitStore("offline_episodes_changed");
    return { ...stripVaultPayload(record), blob };
  },

  async getOfflineEpisode(episodeId, profileId = Store.activeProfileId) {
    return vaultReadDecrypted(
      "offline_episodes",
      `${profileId}__${episodeId}`,
      (raw) => vaultContext.episode(raw.profileId, raw.episodeId),
      () => this.deleteOfflineEpisode(episodeId, profileId)
    );
  },

  async getOfflineEpisodeMeta(episodeId, profileId = Store.activeProfileId) {
    const raw = await vaultGetRaw("offline_episodes", `${profileId}__${episodeId}`);
    return stripVaultPayload(raw);
  },

  async listOfflineEpisodes(profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("offline_episodes", "readonly");
    const items = await txRequest(tx.objectStore("offline_episodes").index("by_profile").getAll(profileId));
    idb.close();
    return (items || [])
      .map(stripVaultPayload)
      .sort((a, b) => Number(b.savedAtMs || 0) - Number(a.savedAtMs || 0));
  },

  async deleteOfflineEpisode(episodeId, profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("offline_episodes", "readwrite");
    await txRequest(tx.objectStore("offline_episodes").delete(`${profileId}__${episodeId}`));
    idb.close();
    emitStore("offline_episodes_changed");
  },

  /* ==========================================================================
   * مخزن التحميل المجزّأ القابل للاستئناف («الطبلية والكراتين»)
   * ======================================================================== */

  async saveDownloadMeta(meta) {
    const profileId = meta.profileId || Store.activeProfileId;
    const key = `${profileId}__${meta.episodeId}`;
    const record = {
      ...meta,
      key,
      profileId,
      updatedAtMs: Date.now()
    };
    const idb = await openVaultDb();
    const tx = idb.transaction("episode_downloads", "readwrite");
    await txRequest(tx.objectStore("episode_downloads").put(record));
    idb.close();
    return record;
  },

  async getDownloadMeta(episodeId, profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("episode_downloads", "readonly");
    const item = await txRequest(tx.objectStore("episode_downloads").get(`${profileId}__${episodeId}`));
    idb.close();
    return item || null;
  },

  async listDownloadMetas(profileId = Store.activeProfileId) {
    const idb = await openVaultDb();
    const tx = idb.transaction("episode_downloads", "readonly");
    const items = await txRequest(tx.objectStore("episode_downloads").index("by_profile").getAll(profileId));
    idb.close();
    return (items || []).sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0));
  },

  async saveDownloadChunk({ episodeId, index, startByte, endByte, blob, profileId = Store.activeProfileId }) {
    const downloadKey = `${profileId}__${episodeId}`;
    const chunkKey = `${downloadKey}::${index}`;
    const cipher = await encryptForVault(blob, vaultContext.chunk(profileId, episodeId, Number(index)));
    const record = {
      chunkKey,
      downloadKey,
      profileId,
      episodeId,
      index: Number(index),
      startByte: Number(startByte || 0),
      endByte: Number(endByte || 0),
      sizeBytes: blob?.size || 0,
      cipher,
      encrypted: true
    };
    await vaultPutRaw("episode_chunks", record);
    return { ...stripVaultPayload(record), blob };
  },

  /** بيانات الأجزاء دون فك تشفير (لفحص الاستئناف والتحقق من الأحجام). */
  async listDownloadChunkMetas(episodeId, profileId = Store.activeProfileId) {
    const downloadKey = `${profileId}__${episodeId}`;
    const idb = await openVaultDb();
    const tx = idb.transaction("episode_chunks", "readonly");
    const chunks = await txRequest(tx.objectStore("episode_chunks").index("by_download").getAll(downloadKey));
    idb.close();
    return (chunks || [])
      .map(stripVaultPayload)
      .sort((a, b) => Number(a.index) - Number(b.index));
  },

  async getDownloadChunks(episodeId, profileId = Store.activeProfileId) {
    const metas = await this.listDownloadChunkMetas(episodeId, profileId);
    const out = [];
    for (const meta of metas) {
      const full = await vaultReadDecrypted(
        "episode_chunks",
        meta.chunkKey,
        (raw) => vaultContext.chunk(raw.profileId, raw.episodeId, raw.index),
        async () => {}
      );
      if (full) out.push(full);
    }
    return out.sort((a, b) => Number(a.index) - Number(b.index));
  },

  async deleteDownloadTask(episodeId, profileId = Store.activeProfileId) {
    const downloadKey = `${profileId}__${episodeId}`;
    const idb = await openVaultDb();
    const tx = idb.transaction(["episode_downloads", "episode_chunks"], "readwrite");
    tx.objectStore("episode_downloads").delete(downloadKey);
    const chunkStore = tx.objectStore("episode_chunks");
    const chunkKeys = await txRequest(chunkStore.index("by_download").getAllKeys(downloadKey));
    for (const ck of chunkKeys || []) {
      chunkStore.delete(ck);
    }
    await txComplete(tx);
    idb.close();
    emitStore("episode_downloads_changed");
  },

  async assembleDownloadToOffline(episodeId, profileId = Store.activeProfileId) {
    const meta = await this.getDownloadMeta(episodeId, profileId);
    if (!meta) throw new Error("بيانات التحميل غير موجودة.");
    const chunks = await this.getDownloadChunks(episodeId, profileId);
    if (chunks.length === 0) throw new Error("لا توجد أجزاء محفوظة لتجميع الحلقة.");
    // تحقق من التسلسل والحجم الكلي قبل التجميع حتى لا تُحفظ حلقة تالفة
    // (مثلاً أجزاء من ملف تغيّر حجمه أو ردّ 200 كامل بدل Range).
    const expectedChunks = Number(meta.totalChunks || chunks.length);
    const contiguous = chunks.every((c, i) => Number(c.index) === i);
    const totalChunkBytes = chunks.reduce((sum, c) => sum + Number(c.blob?.size || c.sizeBytes || 0), 0);
    if (!contiguous || chunks.length !== expectedChunks ||
        (Number(meta.totalBytes || 0) > 0 && totalChunkBytes !== Number(meta.totalBytes))) {
      throw new Error("أجزاء التحميل غير مكتملة أو غير متطابقة، أكمل التحميل قبل التجميع.");
    }

    const mergedBlob = new Blob(
      chunks.map((c) => c.blob),
      { type: meta.contentType || "audio/mpeg" }
    );

    const saved = await this.saveOfflineEpisode({
      episodeId: meta.episodeId,
      podcastId: meta.podcastId || "",
      title: meta.title || "حلقة بودكاست",
      podcastTitle: meta.podcastTitle || "",
      artwork: meta.artwork || "",
      durationSec: meta.durationSec || 0,
      blob: mergedBlob
    });

    await this.deleteDownloadTask(episodeId, profileId).catch(() => {});
    return saved;
  },

  /* ==========================================================================
   * الكاش الدائم لخلاصات وحلقات البودكاست (Cache-First)
   * ======================================================================== */

  async saveFeedCache(feedUrl, { show, episodes, fetchedAtMs = Date.now() }) {
    if (!feedUrl) return;
    const idb = await openVaultDb();
    const tx = idb.transaction("podcast_feed_cache", "readwrite");
    await txRequest(
      tx.objectStore("podcast_feed_cache").put({
        feedUrl,
        podcastId: show?.id || "",
        show,
        episodes: Array.isArray(episodes) ? episodes : [],
        fetchedAtMs
      })
    );
    idb.close();
  },

  async getFeedCache(feedUrl) {
    if (!feedUrl) return null;
    const idb = await openVaultDb();
    const tx = idb.transaction("podcast_feed_cache", "readonly");
    const item = await txRequest(tx.objectStore("podcast_feed_cache").get(feedUrl));
    idb.close();
    return item || null;
  },

  /**
   * ترحيل شامل: تشفير أي تنزيل قديم محفوظ بنص صريح (كتب جسر/حلقات/أجزاء)
   * في مكانه. آمن للتكرار، وسجلّ فاشل لا يوقف بقية السجلات ولا يُحذف.
   */
  async migrateVaultEncryption() {
    if (vaultMigrationPromise) return vaultMigrationPromise;
    vaultMigrationPromise = (async () => {
      const plan = [
        ["offline_cloud_books", (r) => vaultContext.cloudBook(r.profileId, r.bookId)],
        ["offline_episodes", (r) => vaultContext.episode(r.profileId, r.episodeId)],
        ["episode_chunks", (r) => vaultContext.chunk(r.profileId, r.episodeId, r.index)]
      ];
      let migrated = 0;
      let failed = 0;
      for (const [storeName, contextFor] of plan) {
        const records = await vaultGetAllRaw(storeName).catch(() => []);
        for (const raw of records) {
          if (hasVaultCipher(raw) || !hasPlaintextBlob(raw)) continue;
          try {
            const plainBlob = raw.blob;
            const cipher = await encryptForVault(plainBlob, contextFor(raw));
            const { blob: _dropped, ...rest } = raw;
            await vaultPutRaw(storeName, {
              ...rest,
              cipher,
              encrypted: true,
              sizeBytes: plainBlob.size
            });
            migrated += 1;
          } catch (_) {
            failed += 1;
          }
        }
      }
      if (migrated > 0) emitStore("vault_encryption_migrated");
      return { migrated, failed };
    })();
    try {
      return await vaultMigrationPromise;
    } finally {
      vaultMigrationPromise = null;
    }
  },

  async getStorageUsage(profileId = Store.activeProfileId) {
    const [locals, clouds, eps, partialMetas] = await Promise.all([
      this.listLocalBooks(profileId),
      this.listOfflineCloudBooks(profileId),
      this.listOfflineEpisodes(profileId),
      this.listDownloadMetas(profileId)
    ]);
    const localBytes = locals.reduce((sum, x) => sum + Number(x.sizeBytes || x.fileBlob?.size || 0), 0);
    const cloudBytes = clouds.reduce((sum, x) => sum + Number(x.sizeBytes || 0), 0);
    const partialBytes = partialMetas.reduce((sum, x) => sum + Number(x.downloadedBytes || 0), 0);
    const episodeBytes = eps.reduce((sum, x) => sum + Number(x.sizeBytes || 0), 0) + partialBytes;
    return {
      localCount: locals.length,
      cloudCount: clouds.length,
      episodeCount: eps.length,
      partialDownloadsCount: partialMetas.length,
      localBytes,
      cloudBytes,
      episodeBytes,
      totalBytes: localBytes + cloudBytes + episodeBytes
    };
  },

  async clearProfileData(profileId) {
    const idb = await openVaultDb();
    const stores = [
      "local_books",
      "offline_cloud_books",
      "offline_episodes",
      "episode_downloads",
      "episode_chunks",
      "book_downloads",
      "book_chunks"
    ];
    const tx = idb.transaction(stores, "readwrite");

    for (const storeName of stores) {
      const store = tx.objectStore(storeName);
      const keys = await txRequest(store.index("by_profile").getAllKeys(profileId));
      for (const k of keys || []) {
        store.delete(k);
      }
    }
    await txComplete(tx);
    idb.close();
  },

  async clearCloudVaultData() {
    const idb = await openVaultDb();
    const stores = [
      "offline_cloud_books",
      "offline_episodes",
      "episode_downloads",
      "episode_chunks",
      "book_downloads",
      "book_chunks",
      "podcast_feed_cache",
      "device_keys"
    ];
    const tx = idb.transaction(stores, "readwrite");
    for (const storeName of stores) {
      if (idb.objectStoreNames.contains(storeName)) {
        tx.objectStore(storeName).clear();
      }
    }
    await txComplete(tx);
    idb.close();
    deviceKeyPromise = null;
  }
};

export function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} ب`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} ك.ب`;
  return `${(b / (1024 * 1024)).toFixed(1)} م.ب`;
}
