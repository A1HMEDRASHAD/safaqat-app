/* ============================================================================
 * منصة «ص» (SAAD) — إعدادات Firebase والمصادقة الأصلية والجسر السحابي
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
  signOut,
  onAuthStateChanged,
  updateProfile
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

export const APP_VERSION = "1.0.0";
export const PUBLIC_SITE_URL = "https://safaqatkitabiya.com";
export const BRIDGE_BASE_URL = "https://safaqat-bridge.a1hmedrashad.workers.dev";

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
  const cred = await createUserWithEmailAndPassword(
    auth,
    String(email || "").trim(),
    String(password || "")
  );
  const cleanName = String(displayName || "").trim();
  if (cleanName && cred?.user) {
    await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
  }
  return cred;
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
    bookObj.ebookKey,
    bookObj.filePath,
    bookObj.pdfPath,
    bookObj.fileKey,
    bookObj.r2Key,
    bookObj.ebookUrl,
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
        errMsg = errMsg || "هذا الكتاب متاح للمشتركين أو بعد الشراء.";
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
   * يجلب مصفوفة البايتات الكاملة للكتاب (مع متابعة نسبة التقدم إن توفّر onProgress)
   */
  async fetchProtectedBookBytes({
    bookId = "",
    key = "",
    preview = false,
    range = "",
    signal,
    onProgress = null
  } = {}) {
    const result = await this.fetchProtectedBook({ bookId, key, preview, range, signal });
    const { response, contentLength, contentType, accessMode, previewPercent, status, contentRange } = result;

    let buffer;
    if (typeof onProgress === "function" && response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let loaded = 0;
      const total = contentLength || 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
          try {
            onProgress(pct, loaded, total);
          } catch (_) {}
        }
      }

      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      buffer = merged.buffer;
    } else {
      buffer = await response.arrayBuffer();
      if (typeof onProgress === "function") {
        try {
          onProgress(100, buffer.byteLength, buffer.byteLength);
        } catch (_) {}
      }
    }

    return {
      buffer,
      bytes: new Uint8Array(buffer),
      blob: new Blob([buffer], { type: contentType }),
      accessMode,
      previewPercent,
      status,
      contentRange,
      contentLength: contentLength || buffer.byteLength,
      contentType
    };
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
