import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  initializeFirestore,
  getFirestore,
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
  onSnapshot,
  increment,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  runTransaction,
  writeBatch
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyAI6_5EC1Z5dRZ0TKAhOv038KrvmjQyogI",
  authDomain: "safaqat-kitabiya.firebaseapp.com",
  projectId: "safaqat-kitabiya",
  storageBucket: "safaqat-kitabiya.appspot.com",
  messagingSenderId: "326175045522",
  appId: "1:326175045522:web:8e457f9fac5024d1a5734b"
};

export const BRIDGE_BASE_URL = "https://safaqat-bridge.a1hmedrashad.workers.dev";
export const PUBLIC_SITE_URL = "https://safaqatkitabiya.com";
export const APP_VERSION = "3.0.0";

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = "ar";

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
 * إدارة تسجيل الدخول وتجديد التوكن التلقائي قبل انتهاء الصلاحية
 * ========================================================================== */

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

let cachedTokenState = {
  uid: null,
  token: null,
  expiresAtMs: 0
};

function decodeJwtExpMs(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return 0;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
    const json = JSON.parse(atob(base64 + pad));
    return Number(json.exp || 0) * 1000;
  } catch (_) {
    return 0;
  }
}

export async function getFreshIdToken(forceRefresh = false) {
  const user = auth.currentUser;
  if (!user) {
    cachedTokenState = { uid: null, token: null, expiresAtMs: 0 };
    return null;
  }

  const now = Date.now();
  const safetyWindowMs = 5 * 60 * 1000;
  if (
    !forceRefresh &&
    cachedTokenState.uid === user.uid &&
    cachedTokenState.token &&
    cachedTokenState.expiresAtMs - now > safetyWindowMs
  ) {
    return cachedTokenState.token;
  }

  const token = await user.getIdToken(forceRefresh);
  cachedTokenState = {
    uid: user.uid,
    token,
    expiresAtMs: decodeJwtExpMs(token) || now + 45 * 60 * 1000
  };
  return token;
}

export async function loginWithGoogle() {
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
  try {
    return await getRedirectResult(auth);
  } catch (_) {
    return null;
  }
}

export async function loginWithEmail(email, password) {
  return await signInWithEmailAndPassword(auth, String(email).trim(), password);
}

export async function registerWithEmail(displayName, email, password) {
  const cred = await createUserWithEmailAndPassword(auth, String(email).trim(), password);
  if (displayName && cred.user) {
    await updateProfile(cred.user, { displayName: String(displayName).trim() });
  }
  return cred;
}

export async function resetPassword(email) {
  return await sendPasswordResetEmail(auth, String(email).trim());
}

export async function logoutUser() {
  cachedTokenState = { uid: null, token: null, expiresAtMs: 0 };
  return await signOut(auth);
}

/* ============================================================================
 * عميل الربط المباشر مع الجسر السحابي (بدون تعديل على الخادم وبدون تشفير المسار)
 * ========================================================================== */

function normalizePublicKey(rawPath) {
  const clean = String(rawPath || "").trim();
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean) || clean.startsWith("data:") || clean.startsWith("blob:")) {
    return clean;
  }
  const stripped = clean.replace(/^\/+/, "");
  const encodedSegments = stripped
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");

  if (stripped.startsWith("public/")) {
    return `${BRIDGE_BASE_URL}/${encodedSegments}`;
  }
  return `${BRIDGE_BASE_URL}/public/${encodedSegments}`;
}

export function extractBookStorageKey(book) {
  if (!book || typeof book !== "object") return "";
  const candidates = [
    book.ebookKey,
    book.filePath,
    book.pdfPath,
    book.fileKey,
    book.r2Key,
    book.fileUrl
  ];

  for (const raw of candidates) {
    const val = String(raw || "").trim();
    if (!val) continue;
    if (val.startsWith("books/")) return val;

    if (/^https?:\/\//i.test(val)) {
      try {
        const parsed = new URL(val);
        const qKey = parsed.searchParams.get("key");
        if (qKey && qKey.startsWith("books/")) return qKey;
        const p = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        if (p.startsWith("books/")) return p;
      } catch (_) {}
    }
  }
  return "";
}

async function compressImageToWebP(file, maxDimension = 512, quality = 0.82) {
  if (!file || !file.type?.startsWith("image/")) {
    throw new Error("يرجى اختيار ملف صورة صالح.");
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          const ratio = Math.min(maxDimension / width, maxDimension / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              resolve(file);
              return;
            }
            const compressed = new File([blob], `avatar_${Date.now()}.webp`, {
              type: "image/webp"
            });
            resolve(compressed);
          },
          "image/webp",
          quality
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("تعذرت قراءة الصورة المختارة."));
    };

    img.src = objectUrl;
  });
}

export const BridgeClient = {
  resolvePublicUrl: normalizePublicKey,

  buildReadUrl({ bookId = "", key = "", preview = false } = {}) {
    const url = new URL(`${BRIDGE_BASE_URL}/read`);
    if (bookId) url.searchParams.set("bookId", String(bookId).trim());
    if (key) url.searchParams.set("key", String(key).trim());
    if (preview) url.searchParams.set("preview", "1");
    return url.toString();
  },

  async checkAlive() {
    try {
      const res = await fetch(`${BRIDGE_BASE_URL}/health`, { cache: "no-store" });
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      return Boolean(data?.ok);
    } catch (_) {
      return false;
    }
  },

  async fetchProtectedBook({
    bookId = "",
    key = "",
    preview = false,
    range = null,
    signal = null,
    retryOnUnauthorized = true
  } = {}) {
    const token = await getFreshIdToken(false);
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (range) headers.Range = range;

    const targetUrl = this.buildReadUrl({ bookId, key, preview });
    const response = await fetch(targetUrl, {
      method: "GET",
      headers,
      mode: "cors",
      credentials: "omit",
      signal
    });

    if (response.status === 401 && retryOnUnauthorized && auth.currentUser) {
      await getFreshIdToken(true);
      return this.fetchProtectedBook({
        bookId,
        key,
        preview,
        range,
        signal,
        retryOnUnauthorized: false
      });
    }

    if (!response.ok && response.status !== 206) {
      const payload = await response.json().catch(() => ({}));
      const err = new Error(
        payload.message ||
          (response.status === 403
            ? "يتطلب هذا الكتاب اشتراكاً نشطاً للقراءة الكاملة."
            : response.status === 404
            ? "ملف الكتاب غير متوفر حالياً."
            : "تعذر فتح الكتاب حالياً، يرجى المحاولة لاحقاً.")
      );
      err.status = response.status;
      err.code = payload.code || (response.status === 403 ? "SUBSCRIPTION_REQUIRED" : "READ_ERROR");
      err.previewPercent = Number(payload.previewPercent ?? 0);
      throw err;
    }

    return {
      response,
      url: targetUrl,
      status: response.status,
      accessMode: response.headers.get("X-Access-Mode") || (preview ? "preview" : "full"),
      previewPercent: Number(response.headers.get("X-Preview-Percent") || (preview ? 10 : 100)),
      contentLength: Number(response.headers.get("Content-Length") || 0),
      contentRange: response.headers.get("Content-Range") || "",
      contentType: response.headers.get("Content-Type") || "application/pdf"
    };
  },

  async fetchProtectedBookBytes({
    bookId = "",
    key = "",
    preview = false,
    onProgress = null,
    signal = null
  } = {}) {
    const result = await this.fetchProtectedBook({ bookId, key, preview, signal });
    const total = result.contentLength;

    if (!result.response.body || !onProgress) {
      const buffer = await result.response.arrayBuffer();
      if (onProgress) onProgress(100, buffer.byteLength, buffer.byteLength);
      return {
        buffer,
        bytes: new Uint8Array(buffer),
        accessMode: result.accessMode,
        previewPercent: result.previewPercent,
        contentType: result.contentType
      };
    }

    const reader = result.response.body.getReader();
    const chunks = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
      onProgress(pct, received, total);
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    onProgress(100, received, received);

    return {
      buffer: merged.buffer,
      bytes: merged,
      accessMode: result.accessMode,
      previewPercent: result.previewPercent,
      contentType: result.contentType
    };
  },

  async uploadAvatarImage(file) {
    const token = await getFreshIdToken(false);
    if (!token) {
      throw new Error("يرجى تسجيل الدخول أولاً لتحديث صورة الحساب.");
    }

    const optimizedFile = await compressImageToWebP(file, 512, 0.82);
    const formData = new FormData();
    formData.append("file", optimizedFile);
    formData.append("folder", "public/avatars");

    const res = await fetch(`${BRIDGE_BASE_URL}/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`
      },
      body: formData
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.ok) {
      throw new Error(payload.message || "تعذر رفع الصورة حالياً.");
    }

    return {
      url: payload.url || normalizePublicKey(payload.key),
      key: payload.key
    };
  }
};

export {
  onAuthStateChanged,
  updateProfile,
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
  onSnapshot,
  increment,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  runTransaction,
  writeBatch
};
