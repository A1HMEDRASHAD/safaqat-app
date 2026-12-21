/* ============================================================================
 * تطبيق SAAD — إعدادات Firebase والمصادقة الأصلية والجسر السحابي
 * يدعم مصادقة Google الأصلية عبر @capacitor-firebase/authentication في أندرويد
 * ويعيد كائن الاستجابة الكامل المتوافق مع محرك القارئ (Range + Preview + Bytes)
 * ========================================================================== */

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  onAuthStateChanged,
  updateProfile,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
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
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  runTransaction,
  onSnapshot,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { getNativeBridge, isNativeApp } from "./native-bridge.js";
import { connectionProfile, bookChunkSize, bookChunkConcurrency, withRetry } from "./net-perf.js";

/* قطع تحميل كتاب لم تكتمل في هذه الجلسة: إعادة النقر تستأنف الناقص فقط
 * (في الذاكرة فقط، لا تُحفظ نسخة محمية غير مشفرة على الجهاز). */
const partialBookDownloads = new Map();

export const APP_VERSION = typeof SAAD_BUILD_VERSION !== "undefined" ? SAAD_BUILD_VERSION : "1.1.1";
export const STORE_BUILD = typeof SAAD_STORE_BUILD !== "undefined" ? SAAD_STORE_BUILD : false;
export const PUBLIC_SITE_URL = "https://safaqatkitabiya.com";
export const PRIVACY_POLICY_URL = "https://safaqatkitabiya.com/privacy.html";
export const DELETE_ACCOUNT_URL = "https://safaqatkitabiya.com/delete-account.html";
export const BRIDGE_BASE_URL = "https://api.safaqatkitabiya.com";

export const firebaseConfig = {
  apiKey: "AIzaSyAI6_5EC1Z5dRZ0TKAhOv038KrvmjQyogI",
  authDomain: "safaqat-kitabiya.firebaseapp.com",
  projectId: "safaqat-kitabiya",
  storageBucket: "safaqat-kitabiya.firebasestorage.app",
  messagingSenderId: "326175045522",
  appId: "1:326175045522:web:8e457f9fac5024d1a5734b",
  measurementId: "G-MHJP7BNF37"
};

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

let firestoreInstance;
try {
  firestoreInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager()
    })
  });
} catch (_) {
  firestoreInstance = getFirestore(app);
}
export const db = firestoreInstance;

/* ============================================================================
 * 1. المصادقة الاحترافية الموحدة (أندرويد أصلي + ويب)
 * ========================================================================== */

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export async function loginWithGoogle() {
  const nb = getNativeBridge();

  // على تطبيق أندرويد: استخدام نافذة اختيار حساب Google الأصلية في النظام
  if (isNativeApp() && nb?.FirebaseAuthentication?.signInWithGoogle) {
    const nativeRes = await nb.FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: false
    });

    const idToken = nativeRes?.credential?.idToken || "";
    const accessToken = nativeRes?.credential?.accessToken || "";

    if (!idToken && !accessToken) {
      const cancelErr = new Error("تم إلغاء تسجيل الدخول عبر Google.");
      cancelErr.code = "auth/popup-closed-by-user";
      throw cancelErr;
    }

    const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
    return await signInWithCredential(auth, credential);
  }

  // على متصفح الويب: نافذة منبثقة مع تراجع تلقائي لإعادة التوجيه إن حُجبت النافذة
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const code = err?.code || "";
    if (
      code === "auth/popup-blocked" ||
      code === "auth/operation-not-supported-in-this-environment"
    ) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function consumePendingRedirectAuth() {
  if (isNativeApp()) return null;
  try {
    return await getRedirectResult(auth);
  } catch (_) {
    return null;
  }
}

export async function loginWithEmail(email, password) {
  return await signInWithEmailAndPassword(auth, String(email || "").trim(), String(password || ""));
}

export async function registerWithEmail(displayName, email, password) {
  // منع البريد الوهمي قبل إنشاء الحساب: نطاق مؤقت = رفض واضح، والتصفح كضيف متاح
  const check = await fetch(`${BRIDGE_BASE_URL}/auth/email-check`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: String(email || "").trim() })
  }).catch(() => null);
  if (check && !check.ok) {
    const d = await check.json().catch(() => ({}));
    const err = new Error(d.message || "استخدم بريداً حقيقياً تملكه.");
    err.code = d.code || "saad/disposable-email";
    throw err;
  }
  const cred = await createUserWithEmailAndPassword(
    auth,
    String(email || "").trim(),
    String(password || "")
  );
  const cleanName = String(displayName || "").trim();
  if (cleanName && cred?.user) {
    await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
  }
  // توثيق البريد شرط الشراء والاشتراك والتعليق؛ إشارة مخاطر للمكرر/الجهاز
  if (cred?.user && cred.user.emailVerified !== true) {
    await sendEmailVerification(cred.user).catch(() => {});
  }
  try {
    const token = await cred.user.getIdToken();
    await fetch(`${BRIDGE_BASE_URL}/auth/risk-signal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: getSaadDeviceId() })
    });
  } catch (_) {}
  return cred;
}

export async function resendVerificationEmail() {
  if (!auth.currentUser) throw new Error("سجّل دخولك أولاً.");
  if (auth.currentUser.emailVerified) return true;
  await sendEmailVerification(auth.currentUser);
  return true;
}

export async function resetPassword(email) {
  return await sendPasswordResetEmail(auth, String(email || "").trim());
}

export async function logoutUser() {
  const nb = getNativeBridge();
  if (isNativeApp() && nb?.FirebaseAuthentication?.signOut) {
    await nb.FirebaseAuthentication.signOut().catch(() => {});
  }
  await signOut(auth);
}

/* ============================================================================
 * حذف الحساب نهائياً من داخل التطبيق (متطلب Google Play)
 * 1) إعادة مصادقة حديثة قبل أي حذف (كلمة مرور أو Google).
 * 2) حذف بيانات المستخدم في Firestore: مستند users/{uid} ومجموعاته الفرعية
 *    (الملفات، الأجهزة، تقدم القراءة، الملاحظات، اشتراكات/تقدم البودكاست)،
 *    وتقييماته (مع تصحيح مجاميع تقييم الكتب) وتعليقاته وتذاكر دعمه
 *    ومقتطفاته كمؤلف، وإزالة معرّفه من likedBy لدى الآخرين،
 *    ومستند اشتراكه subscriptions/{email}.
 * 3) حذف مستخدم Firebase Auth نفسه أخيراً.
 * إن رفضت قواعد Firestore أي حذف يُوقف التنفيذ قبل حذف حساب الدخول،
 * حتى لا يُدّعى حذف بيانات ما تزال موجودة؛ عندها تُستخدم صفحة الويب
 * DELETE_ACCOUNT_URL لطلب الحذف يدوياً.
 * ملاحظة: سجلات الطلبات/الفواتير في نظام المتجر (خارج هذا التطبيق) قد
 * يلزم الاحتفاظ بها قانونياً؛ يُفصح عن ذلك في سياسة الخصوصية وصفحة الحذف.
 * ========================================================================== */

async function reauthenticateCurrentUser(user, password, purpose = "delete") {
  const providerIds = (user.providerData || []).map((p) => p?.providerId).filter(Boolean);

  if (providerIds.includes("password")) {
    if (!password) {
      const err = new Error(purpose === "pin-reset" ? "أدخل كلمة مرور مالك الحساب لتأكيد إعادة تعيين الرمز." : "أدخل كلمة المرور الحالية لتأكيد حذف الحساب.");
      err.code = "saad/password-required";
      throw err;
    }
    const credential = EmailAuthProvider.credential(user.email || "", String(password));
    await reauthenticateWithCredential(user, credential);
    return;
  }

  if (providerIds.includes("google.com")) {
    const nb = getNativeBridge();
    if (isNativeApp() && nb?.FirebaseAuthentication?.signInWithGoogle) {
      const nativeRes = await nb.FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: false
      });
      const idToken = nativeRes?.credential?.idToken || "";
      const accessToken = nativeRes?.credential?.accessToken || "";
      if (!idToken && !accessToken) {
        const err = new Error(purpose === "pin-reset" ? "تم إلغاء تأكيد هوية مالك الحساب، لم يتغير الرمز." : "تم إلغاء تأكيد الهوية عبر Google، لم يُحذف الحساب.");
        err.code = "auth/popup-closed-by-user";
        throw err;
      }
      const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
      await reauthenticateWithCredential(user, credential);
      return;
    }
    await reauthenticateWithPopup(user, googleProvider);
  }
  // مزوّد آخر/مجهول: نترك deleteUser يفرض شرط تسجيل الدخول الحديث إن لزم.
}

export async function reauthenticateAccountOwner({ password = "" } = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("سجّل دخول مالك الحساب أولاً لاستعادة رمز الملف.");
  const providers = (user.providerData || []).map((p) => p?.providerId).filter(Boolean);
  if (!providers.includes("password") && !providers.includes("google.com")) {
    throw new Error("لا توجد طريقة إعادة مصادقة آمنة لهذا الحساب.");
  }
  await reauthenticateCurrentUser(user, password, "pin-reset");
  return true;
}

async function deleteDocsInBatches(refs) {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  return refs.length;
}

async function deleteQueryDocs(collectionName, field, value) {
  const snap = await getDocs(query(collection(db, collectionName), where(field, "==", value)));
  return deleteDocsInBatches(snap.docs.map((d) => d.ref));
}

export async function deleteCurrentAccount({ password = "" } = {}) {
  const user = auth.currentUser;
  if (!user) {
    const err = new Error("لا يوجد حساب مسجّل الدخول لحذفه.");
    err.code = "saad/no-current-user";
    throw err;
  }
  const uid = user.uid;
  const email = String(user.email || "").toLowerCase().trim();
  const summary = { uid, deleted: {} };

  // إعادة المصادقة أولاً: لا حذف لأي بيانات قبل التأكد من الهوية حديثاً.
  await reauthenticateCurrentUser(user, password);

  // تقييمات المستخدم مع تصحيح مجاميع الكتب (نفس منطق submitBookReview عكسياً).
  const reviewsSnap = await getDocs(
    query(collection(db, "reviews"), where("userId", "==", uid))
  );
  let reviewsDeleted = 0;
  for (const reviewDoc of reviewsSnap.docs) {
    const data = reviewDoc.data() || {};
    const bookId = String(data.bookId || "");
    if (bookId) {
      await runTransaction(db, async (tx) => {
        const [revSnap, bookSnap] = await Promise.all([
          tx.get(reviewDoc.ref),
          tx.get(doc(db, "books", bookId))
        ]);
        if (!revSnap.exists()) return;
        if (bookSnap.exists()) {
          const bookData = bookSnap.data() || {};
          const stars = Number(revSnap.data()?.rating || 0);
          const ratingSum = Math.max(0, Number(bookData.ratingSum || 0) - stars);
          const ratingCount = Math.max(
            0,
            Number(bookData.ratingCount || bookData.ratingsCount || 0) - 1
          );
          const ratingAvg = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : 0;
          tx.update(doc(db, "books", bookId), { ratingSum, ratingCount, ratingAvg });
        }
        tx.delete(reviewDoc.ref);
      });
    } else {
      await deleteDoc(reviewDoc.ref);
    }
    reviewsDeleted += 1;
  }
  summary.deleted.reviews = reviewsDeleted;

  // إزالة معرّف المستخدم من إعجابات الآخرين (likedBy) مع إنقاص العدّاد.
  for (const collectionName of ["comments", "reviews"]) {
    const likedSnap = await getDocs(
      query(collection(db, collectionName), where("likedBy", "array-contains", uid))
    );
    const own = likedSnap.docs.filter((d) => d.data()?.userId !== uid);
    for (let i = 0; i < own.length; i += 400) {
      const batch = writeBatch(db);
      own.slice(i, i + 400).forEach((d) =>
        batch.update(d.ref, { likedBy: arrayRemove(uid), likesCount: increment(-1) })
      );
      await batch.commit();
    }
    summary.deleted[`likedBy_${collectionName}`] = own.length;
  }

  summary.deleted.comments = await deleteQueryDocs("comments", "userId", uid);
  summary.deleted.support_tickets = await deleteQueryDocs("support_tickets", "userId", uid);
  summary.deleted.author_snippets = await deleteQueryDocs("author_snippets", "userId", uid);

  // مستند اشتراك العضوية المرتبط بالبريد.
  if (email) {
    await deleteDoc(doc(db, "subscriptions", email));
    summary.deleted.subscriptions = 1;
  }

  // مجموعات المستخدم الفرعية ثم مستنده الرئيسي.
  const subcollections = [
    "profiles",
    "devices",
    "reading_progress",
    "notes",
    "podcast_subscriptions",
    "podcast_progress"
  ];
  for (const sub of subcollections) {
    const snap = await getDocs(collection(db, "users", uid, sub));
    summary.deleted[`users/${sub}`] = await deleteDocsInBatches(snap.docs.map((d) => d.ref));
  }
  await deleteDoc(doc(db, "users", uid));
  summary.deleted["users"] = 1;

  // أخيراً: حذف حساب الدخول نفسه وتسجيل الخروج من الجسر الأصلي.
  await deleteUser(user);
  const nb = getNativeBridge();
  if (isNativeApp() && nb?.FirebaseAuthentication?.signOut) {
    await nb.FirebaseAuthentication.signOut().catch(() => {});
  }
  return summary;
}

/* ============================================================================
 * 2. عميل الجسر السحابي الموحّد (BridgeClient) ومعالجة مفاتيح خزنة R2
 * ========================================================================== */

const PUBLIC_SUBFOLDERS = [
  "covers",
  "avatars",
  "accessories",
  "bundles",
  "events",
  "brand",
  "apk",
  "receipts",
  "misc"
];

export function extractBookStorageKey(bookObj) {
  if (!bookObj || typeof bookObj !== "object") return "";
  const candidates = [
    bookObj.filePath,
    bookObj.pdfPath,
    bookObj.fileKey,
    bookObj.r2Key,
    bookObj.fileUrl
  ];

  for (const raw of candidates) {
    const val = String(raw || "").trim();
    if (!val) continue;

    if (val.startsWith("books/") || val.startsWith("protected/books/")) {
      return val;
    }
    if (/^https?:\/\//i.test(val)) {
      try {
        const parsed = new URL(val);
        const qKey = decodeURIComponent(parsed.searchParams.get("key") || "").replace(/^\/+/, "");
        if (qKey.startsWith("books/") || qKey.startsWith("protected/books/")) return qKey;
        const p = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
        if (p.startsWith("books/") || p.startsWith("protected/books/")) return p;
      } catch (_) {}
    }
  }
  return "";
}

function parseTotalFromContentRange(contentRange) {
  const match = /\/(\d+)\s*$/i.exec(String(contentRange || ""));
  return match ? Number(match[1]) : 0;
}

/* معرّف جهاز SAAD الثابت لهذا التثبيت — نفس مفتاح core-sync، ويُرسل
 * للجسر مع كل قراءة كاملة ليفرض حد أجهزة الاشتراك خادمياً. */
export function getSaadDeviceId() {
  try {
    let id = localStorage.getItem("saad_device_id_v3");
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem("saad_device_id_v3", id);
    }
    return id;
  } catch (_) {
    return "";
  }
}

export const BridgeClient = {
  baseUrl: BRIDGE_BASE_URL,

  resolvePublicUrl(rawOrKey) {
    const val = String(rawOrKey || "").trim();
    if (!val) return "";
    if (val.startsWith("data:") || val.startsWith("blob:")) return val;

    if (/^https?:\/\//i.test(val)) {
      return val;
    }

    const clean = val.replace(/^\/+/, "");
    if (clean.startsWith("books/") || clean.startsWith("protected/books/")) {
      return "";
    }
    if (clean.startsWith("public/")) {
      return `${BRIDGE_BASE_URL}/${clean}`;
    }
    if (PUBLIC_SUBFOLDERS.some((sf) => clean.startsWith(`${sf}/`))) {
      return `${BRIDGE_BASE_URL}/public/${clean}`;
    }
    return `${BRIDGE_BASE_URL}/${clean}`;
  },

  async getIdToken(forceRefresh = false) {
    if (!auth.currentUser) return "";
    try {
      return await auth.currentUser.getIdToken(forceRefresh);
    } catch (_) {
      return "";
    }
  },

  buildReadUrl({ bookId = "", key = "", preview = false, token = "" } = {}) {
    const url = new URL(`${BRIDGE_BASE_URL}/read`);
    if (bookId) url.searchParams.set("bookId", String(bookId));
    if (key) url.searchParams.set("key", String(key));
    if (preview) url.searchParams.set("preview", "1");
    if (token) url.searchParams.set("token", String(token));
    return url.toString();
  },

  /**
   * يجلب ملف الكتاب المحمي من الجسر السحابي مع دعم Range ووضع المعاينة
   * ويعيد الكائن المنظّم الذي ينتظره محرك القارئ ({ response, accessMode, previewPercent, status, contentRange, contentLength })
   */
  async fetchProtectedBook({ bookId = "", key = "", preview = false, range = "", signal } = {}) {
    const url = this.buildReadUrl({ bookId, key, preview });

    const doRequest = async (forceTokenRefresh = false) => {
      const token = await this.getIdToken(forceTokenRefresh);
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const deviceId = getSaadDeviceId();
      if (deviceId) headers["X-Device-Id"] = deviceId;
      if (typeof navigator !== "undefined" && navigator.platform) {
        headers["X-Device-Platform"] = String(navigator.platform).slice(0, 40);
      }
      if (range) headers.Range = String(range);
      return await fetch(url, { method: "GET", headers, mode: "cors", signal });
    };

    let res = await doRequest(false);

    // تجديد تلقائي للتوكن مرة واحدة إن انتهت صلاحيته أثناء الجلسة
    if (res.status === 401 && auth.currentUser) {
      res = await doRequest(true);
    }

    if (!res.ok) {
      let errMsg = "تعذر تحميل ملف الكتاب من الخزنة السحابية.";
      let errCode = "";
      try {
        const ct = String(res.headers.get("Content-Type") || "");
        if (ct.includes("application/json")) {
          const data = await res.json();
          errMsg = data?.message || data?.error || errMsg;
          errCode = data?.code || "";
        } else {
          const txt = (await res.text()).trim();
          if (txt && txt.length < 240) errMsg = txt;
        }
      } catch (_) {}

      if (res.status === 401) {
        errMsg = "يرجى تسجيل الدخول للوصول إلى هذا الكتاب.";
      } else if (res.status === 403) {
        errMsg = errMsg || "هذا الكتاب متاح للمشتركين.";
      } else if (res.status === 404) {
        errMsg = "ملف الكتاب غير متوفر حالياً في الخزنة السحابية.";
      }

      const err = new Error(errMsg);
      err.status = res.status;
      err.code = errCode;
      err.accessMode = res.headers.get("X-Access-Mode") || "";
      throw err;
    }

    const accessMode = (
      res.headers.get("X-Access-Mode") || (preview ? "preview" : "full")
    ).toLowerCase();
    const previewPercent = Number(res.headers.get("X-Preview-Percent") || 0) || 0;
    const contentRange = res.headers.get("Content-Range") || "";
    const contentLength =
      Number(res.headers.get("Content-Length") || 0) || parseTotalFromContentRange(contentRange);
    const contentType = res.headers.get("Content-Type") || "application/pdf";

    return {
      ok: true,
      response: res,
      status: res.status,
      accessMode,
      previewPercent,
      contentRange,
      contentLength,
      contentType,
      arrayBuffer: () => res.arrayBuffer(),
      blob: () => res.blob()
    };
  },

  /**
   * يجلب بايتات الكتاب كاملة بتحميل مجزّأ تكيّفي قابل للاستئناف:
   * قطع Range بحجم وتوازٍ حسب سرعة الاتصال، إعادة محاولة لكل قطعة
   * بتراجع أسي، والقطع المنجزة تبقى في ذاكرة الجلسة فلا تضيع عند انقطاع.
   */
  async fetchProtectedBookBytes({
    bookId = "",
    key = "",
    preview = false,
    range = "",
    signal,
    onProgress = null,
    partialStore = null
  } = {}) {
    const profile = connectionProfile();
    const chunkSize = bookChunkSize(profile.tier);
    // فحص أول قطعة: يعرفنا الحجم الكلي ووضع الوصول قبل الالتزام بالتحميل
    const probe = await withRetry(
      () => this.fetchProtectedBook({ bookId, key, preview, range: range || `bytes=0-${chunkSize - 1}`, signal }),
      { retries: 3, signal }
    );
    const { contentType, accessMode, previewPercent, status, contentRange } = probe;
    const firstBuf = new Uint8Array(await probe.response.arrayBuffer());
    const totalMatch = /\/(\d+)$/.exec(contentRange || "");
    const total = totalMatch ? Number(totalMatch[1]) : (status === 200 ? firstBuf.byteLength : probe.contentLength || 0);

    const finish = (buffer) => ({
      buffer,
      bytes: new Uint8Array(buffer),
      blob: new Blob([buffer], { type: contentType }),
      accessMode,
      previewPercent,
      status,
      contentRange,
      contentLength: total || buffer.byteLength,
      contentType
    });

    // ملف صغير أو Range صريح من المستدعي: القطعة الأولى هي كل شيء
    if (range || !total || firstBuf.byteLength >= total) {
      onProgress?.(100, firstBuf.byteLength, total || firstBuf.byteLength);
      return finish(firstBuf.buffer.slice(firstBuf.byteOffset, firstBuf.byteOffset + firstBuf.byteLength));
    }

    const partialKey = `${bookId || key}|${preview ? "p" : "f"}|${total}`;
    let partial = partialBookDownloads.get(partialKey);
    if (!partial || partial.chunkSize !== chunkSize) {
      partial = { chunkSize, chunks: new Map() };
      partialBookDownloads.set(partialKey, partial);
    }
    partial.chunks.set(0, firstBuf);
    if (partialStore) {
      try {
        const saved = await partialStore.load();
        if (saved && saved.total === total && saved.chunkSize === chunkSize) {
          for (const c of saved.chunks || []) if (c.index > 0) partial.chunks.set(c.index, c.bytes);
        }
        await partialStore.saveMeta({ total, chunkSize, downloadedBytes: [...partial.chunks.values()].reduce((a,c)=>a+c.byteLength,0) });
        await partialStore.saveChunk(0, firstBuf);
      } catch (_) {}
    }

    const totalChunks = Math.ceil(total / chunkSize);
    let loaded = 0;
    for (const c of partial.chunks.values()) loaded += c.byteLength;
    const report = () => onProgress?.(Math.min(100, Math.round((loaded / total) * 100)), loaded, total);
    report();

    const missing = [];
    for (let i = 1; i < totalChunks; i++) if (!partial.chunks.has(i)) missing.push(i);

    let cursor = 0;
    const worker = async () => {
      while (cursor < missing.length) {
        const idx = missing[cursor++];
        const begin = idx * chunkSize;
        const end = Math.min(total - 1, begin + chunkSize - 1);
        const res = await withRetry(
          () => this.fetchProtectedBook({ bookId, key, preview, range: `bytes=${begin}-${end}`, signal }),
          { retries: 4, signal }
        );
        const buf = new Uint8Array(await res.response.arrayBuffer());
        if (buf.byteLength !== end - begin + 1) {
          throw new Error("وصلت قطعة ناقصة من الكتاب، أعد المحاولة لاستكمال التحميل.");
        }
        partial.chunks.set(idx, buf);
        loaded += buf.byteLength;
        if (partialStore) { try { await partialStore.saveChunk(idx, buf); await partialStore.saveMeta({ total, chunkSize, downloadedBytes: loaded }); } catch (_) {} }
        report();
      }
    };
    const workers = Math.min(bookChunkConcurrency(profile.tier), Math.max(1, missing.length));
    await Promise.all(Array.from({ length: workers }, worker));

    const merged = new Uint8Array(total);
    for (let i = 0; i < totalChunks; i++) merged.set(partial.chunks.get(i), i * chunkSize);
    partialBookDownloads.delete(partialKey);
    if (partialStore) { try { await partialStore.clear(); } catch (_) {} }
    onProgress?.(100, total, total);
    return finish(merged.buffer);
  },

  async uploadFile(file, folder = "public/avatars", extraFields = {}) {
    const token = await this.getIdToken(true);
    if (!token) throw new Error("يرجى تسجيل الدخول أولاً.");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", folder);
    for (const [k, v] of Object.entries(extraFields || {})) {
      if (v !== undefined && v !== null) formData.append(k, String(v));
    }

    const res = await fetch(`${BRIDGE_BASE_URL}/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.message || "تعذر رفع الملف عبر الجسر السحابي.");
    }
    return data;
  },

  /* أجهزة الاشتراك عند الجسر: تسجيل هذا الجهاز ضمن الحد، قائمة، إلغاء.
   * الردود تحمل maxDevices/limitSource/devices؛ الخطأ يحمل code من الجسر. */
  async deviceRequest(path, { method = "GET", body = null } = {}) {
    const token = await this.getIdToken(false);
    if (!token) {
      const err = new Error("يرجى تسجيل الدخول أولاً.");
      err.code = "ACCOUNT_REQUIRED";
      throw err;
    }
    const res = await fetch(`${BRIDGE_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const err = new Error(data.message || "تعذر الوصول إلى سجل الأجهزة.");
      err.status = res.status;
      err.code = data.code || "";
      err.maxDevices = data.maxDevices ?? null;
      err.deviceCount = data.deviceCount ?? null;
      err.devices = Array.isArray(data.devices) ? data.devices : [];
      throw err;
    }
    return data;
  },

  /** مؤلف الحساب المرتبط ببريده من authors_private عند الجسر. */
  async getMyAuthor() {
    const token = await this.getIdToken(false);
    if (!token) return null;
    const res = await fetch(`${BRIDGE_BASE_URL}/authors/me`, {
      headers: { Authorization: `Bearer ${token}` }, mode: "cors"
    }).catch(() => null);
    if (!res?.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.author || null;
  },

  async registerDevice() {
    return this.deviceRequest("/devices/register", {
      method: "POST",
      body: {
        deviceId: getSaadDeviceId(),
        platform: typeof navigator !== "undefined" ? String(navigator.platform || "").slice(0, 40) : "",
        appVersion: APP_VERSION
      }
    });
  },

  async listDevices() {
    const deviceId = getSaadDeviceId();
    return this.deviceRequest(`/devices${deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : ""}`);
  },

  async revokeDevice(deviceId) {
    return this.deviceRequest("/devices/revoke", {
      method: "POST",
      body: { deviceId: String(deviceId || "") }
    });
  },

  async healthCheck() {
    try {
      const res = await fetch(`${BRIDGE_BASE_URL}/health`);
      if (!res.ok) return { ok: false };
      return await res.json();
    } catch (_) {
      return { ok: false };
    }
  }
};

export {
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
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  runTransaction,
  onSnapshot,
  writeBatch,
  onAuthStateChanged,
  updateProfile,
  signOut,
  GoogleAuthProvider,
  signInWithCredential
};
