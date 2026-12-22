/* ============================================================================
 * منصة «ص» (SAAD) — جسر النظام الأصلي الشامل (Native Bridge v2.1)
 * يربط واجهة التطبيق بإضافات أندرويد الأصلية (Capacitor + SaadNative + SaadMediaService)
 * مع تراجع تلقائي سلس لنسخة الويب عند المعاينة والتطوير
 * ========================================================================== */

const BIO_CRED_PREFIX = "saad_bio_cred_v2_";
const NOTIF_CHANNEL_ID = "saad_general_updates";

/* ============================================================================
 * 1. كشف البيئة والوصول الآمن لإضافات النظام الأصلية
 * ========================================================================== */

export function getNativeBridge() {
  if (typeof window === "undefined") return null;
  if (window.__SAAD_NATIVE__) return window.__SAAD_NATIVE__;
  if (window.Capacitor) {
    const plugins = window.Capacitor.Plugins || {};
    return {
      isNative:
        typeof window.Capacitor.isNativePlatform === "function"
          ? window.Capacitor.isNativePlatform()
          : false,
      platform:
        typeof window.Capacitor.getPlatform === "function"
          ? window.Capacitor.getPlatform()
          : "web",
      Capacitor: window.Capacitor,
      App: plugins.App || null,
      Haptics: plugins.Haptics || null,
      ImpactStyle: { Light: "LIGHT", Medium: "MEDIUM", Heavy: "HEAVY" },
      NotificationType: { Success: "SUCCESS", Warning: "WARNING", Error: "ERROR" },
      Share: plugins.Share || null,
      Filesystem: plugins.Filesystem || null,
      Directory: { Cache: "CACHE", Data: "DATA" },
      StatusBar: plugins.StatusBar || null,
      StatusBarStyle: { Dark: "DARK", Light: "LIGHT", Default: "DEFAULT" },
      SplashScreen: plugins.SplashScreen || null,
      LocalNotifications: plugins.LocalNotifications || null,
      PushNotifications: plugins.PushNotifications || null,
      KeepAwake: plugins.KeepAwake || null,
      FirebaseAuthentication: plugins.FirebaseAuthentication || null,
      SaadNative: plugins.SaadNative || null
    };
  }
  return null;
}

export function isNativeApp() {
  const nb = getNativeBridge();
  return Boolean(nb && nb.isNative);
}

export function getPlatform() {
  const nb = getNativeBridge();
  return nb?.platform || "web";
}

/* ============================================================================
 * 2. الاهتزاز اللمسي التفاعلي (Haptics)
 * ========================================================================== */

export function haptic(type = "light") {
  try { if (localStorage.getItem("saad_haptics_v1") === "off") return; } catch (_) {}
  const nb = getNativeBridge();
  if (nb?.isNative && nb.SaadNative?.triggerHaptic) {
    const style = type === "success" ? "success" : type === "warning" || type === "error" || type === "danger" ? "warning" : type === "selection" ? "selection" : "impact_light";
    nb.SaadNative.triggerHaptic({ style }).catch(() => {});
    return;
  }

  if (nb?.isNative && nb.Haptics) {
    try {
      if (type === "success") {
        nb.Haptics.notification({ type: nb.NotificationType?.Success || "SUCCESS" }).catch(() => {});
        return;
      }
      if (type === "warning") {
        nb.Haptics.notification({ type: nb.NotificationType?.Warning || "WARNING" }).catch(() => {});
        return;
      }
      if (type === "error" || type === "danger") {
        nb.Haptics.notification({ type: nb.NotificationType?.Error || "ERROR" }).catch(() => {});
        return;
      }
      const styleMap = {
        heavy: nb.ImpactStyle?.Heavy || "HEAVY",
        medium: nb.ImpactStyle?.Medium || "MEDIUM",
        light: nb.ImpactStyle?.Light || "LIGHT"
      };
      nb.Haptics.impact({ style: styleMap[type] || styleMap.light }).catch(() => {});
      return;
    } catch (_) {}
  }

  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      const patterns = {
        light: 12,
        medium: 22,
        heavy: 34,
        success: [14, 35, 18],
        warning: [24, 40, 24],
        error: [35, 35, 35]
      };
      navigator.vibrate(patterns[type] || 12);
    } catch (_) {}
  }
}

/* ============================================================================
 * 3. التحكم بالشاشة: حماية FLAG_SECURE الحصرية، إبقاء الشاشة مضاءة، البانر، وشاشة الإقلاع
 * ========================================================================== */

let webWakeLockSentinel = null;
let screenshotProtectionActive = false;

export const ScreenControl = {
  /**
   * تفعيل أو تعطيل حماية لقطات الشاشة وتسجيلها (FLAG_SECURE) على مستوى نافذة أندرويد.
   * تُفعّل حصرياً عند فتح القارئ السحابي وتُرفع بعد إغلاقه وتفريغ محتواه.
   */
  async setScreenshotProtection(enabled) {
    const next = Boolean(enabled);
    const nb = getNativeBridge();

    if (nb?.isNative && nb.SaadNative?.setScreenshotProtection) {
      try {
        const res = await nb.SaadNative.setScreenshotProtection({ enabled: next });
        // لا نصدّق النجاح إلا بتأكيد صريح من الطبقة الأصلية أن العلم
        // مضبوط فعلاً على النافذة (secure) أو مرفوع فعلاً عند الإطفاء.
        const confirmed = next ? res?.secure === true : res?.secure === false;
        screenshotProtectionActive = next && confirmed;
        return confirmed;
      } catch (_) {
        // عند فشل التفعيل نبقي الحالة «غير محمية» حتى يفشل الفتح مغلقاً،
        // وعند فشل الرفع نبقيها «محمية» حتى لا نكشف محتوى ما زال آمناً.
        if (next) screenshotProtectionActive = false;
        return false;
      }
    }
    if (!next) screenshotProtectionActive = false;
    return false;
  },

  /**
   * فرض FLAG_SECURE قبل عرض أي كتاب جسر (أونلاين أو أوفلاين).
   * على أندرويد الأصلي: غياب الإضافة أو فشلها أو غياب التأكيد = خطأ
   * يمنع الفتح (فشل مغلق). على الويب لا توجد آلية مكافئة، فيُسمح
   * بالفتح مع إعلان صريح أن الحماية غير مفروضة عتادياً.
   */
  async enforceScreenshotProtection() {
    const nb = getNativeBridge();
    const isAndroidNative =
      Boolean(nb?.isNative) && String(nb?.platform || "").toLowerCase() === "android";
    if (!isAndroidNative) {
      return { enforced: false, reason: nb?.isNative ? "non-android-native" : "web" };
    }
    if (!nb.SaadNative?.setScreenshotProtection) {
      const err = new Error("حماية الشاشة غير متاحة في هذه النسخة، لذلك لن يُفتح الكتاب.");
      err.code = "flag_secure_unavailable";
      throw err;
    }
    const ok = await this.setScreenshotProtection(true);
    if (!ok || !screenshotProtectionActive) {
      const err = new Error("تعذر تفعيل حماية الشاشة، لذلك لن يُفتح الكتاب.");
      err.code = "flag_secure_failed";
      throw err;
    }
    return { enforced: true, reason: "android-flag-secure" };
  },

  isScreenshotProtected() {
    return screenshotProtectionActive;
  },

  async setKeepAwake(enabled) {
    const on = Boolean(enabled);
    const nb = getNativeBridge();

    if (nb?.isNative && nb.SaadNative?.setKeepScreenOn) {
      try { await nb.SaadNative.setKeepScreenOn({ enabled: on }); return true; } catch (_) {}
    }
    if (nb?.isNative && nb.KeepAwake) {
      try {
        if (on) await nb.KeepAwake.keepAwake();
        else await nb.KeepAwake.allowSleep();
        return true;
      } catch (_) {}
    }

    if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
      try {
        if (on) {
          if (!webWakeLockSentinel) {
            webWakeLockSentinel = await navigator.wakeLock.request("screen");
            webWakeLockSentinel.addEventListener("release", () => {
              webWakeLockSentinel = null;
            });
          }
        } else if (webWakeLockSentinel) {
          await webWakeLockSentinel.release().catch(() => {});
          webWakeLockSentinel = null;
        }
        return true;
      } catch (_) {}
    }
    return false;
  },

  keepAwake(on = true) {
    return this.setKeepAwake(on !== false);
  },

  async lockOrientation(mode = "unlock") {
    const nb = getNativeBridge();
    try {
      if (nb?.isNative && nb.SaadNative?.lockOrientation) {
        await nb.SaadNative.lockOrientation({ mode });
        return true;
      }
      const orientation = typeof screen !== "undefined" ? screen.orientation : null;
      if (!orientation) return false;
      if (mode === "unlock") { orientation.unlock?.(); return true; }
      if (typeof orientation.lock === "function") { await orientation.lock(mode); return true; }
    } catch (_) {}
    return false;
  },

  allowSleep() {
    return this.setKeepAwake(false);
  },

  async configureStatusBar({ color = "#140E10", darkIcons = false, overlays = false } = {}) {
    const nb = getNativeBridge();
    if (!nb?.isNative || !nb.StatusBar) return;
    try {
      await nb.StatusBar.setOverlaysWebView({ overlay: Boolean(overlays) }).catch(() => {});
      await nb.StatusBar.setBackgroundColor({ color }).catch(() => {});
      const style = darkIcons
        ? nb.StatusBarStyle?.Light || "LIGHT"
        : nb.StatusBarStyle?.Dark || "DARK";
      await nb.StatusBar.setStyle({ style }).catch(() => {});
    } catch (_) {}
  },

  async setImmersiveFullscreen(enabled) {
    const nb = getNativeBridge();
    if (nb?.isNative && nb.StatusBar) {
      try {
        if (enabled) await nb.StatusBar.hide();
        else await nb.StatusBar.show();
        return;
      } catch (_) {}
    }
  },

  async hideSplash() {
    const nb = getNativeBridge();
    if (!nb?.isNative || !nb.SplashScreen) return;
    try {
      await nb.SplashScreen.hide({ fadeOutDuration: 260 });
    } catch (_) {}
  }
};

/* ============================================================================
 * 4. البصمة الحيوية الحقيقية (Android BiometricPrompt + تراجع WebAuthn على الويب)
 * ========================================================================== */

function arrayBufferToBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToUint8Array(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const Biometrics = {
  async isSupported() {
    const nb = getNativeBridge();
    if (nb?.isNative && nb.SaadNative?.isBiometricAvailable) {
      try {
        const res = await nb.SaadNative.isBiometricAvailable();
        return Boolean(res?.available);
      } catch (_) {
        return false;
      }
    }

    if (
      typeof window !== "undefined" &&
      window.PublicKeyCredential &&
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function"
    ) {
      try {
        return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      } catch (_) {
        return false;
      }
    }
    return false;
  },

  hasCredential(scope = "app") {
    try {
      return Boolean(localStorage.getItem(`${BIO_CRED_PREFIX}${scope}`));
    } catch (_) {
      return false;
    }
  },

  removeCredential(scope = "app") {
    try {
      localStorage.removeItem(`${BIO_CRED_PREFIX}${scope}`);
    } catch (_) {}
  },

  async register(scope = "app", userLabel = "قارئ ص") {
    const nb = getNativeBridge();

    if (nb?.isNative && nb.SaadNative?.authenticateBiometric) {
      const res = await nb.SaadNative.authenticateBiometric({
        title: "تفعيل قفل البصمة لتطبيق SAAD",
        subtitle: "تحقق ببصمة الإصبع أو الوجه لحماية مكتبتك",
        negativeText: "إلغاء"
      });
      if (!res?.verified) {
        throw new Error("لم يكتمل التحقق بالبصمة.");
      }
      localStorage.setItem(`${BIO_CRED_PREFIX}${scope}`, "native_biometric_enabled");
      return true;
    }

    if (!window.PublicKeyCredential || !navigator.credentials?.create) {
      throw new Error("المتصفح لا يدعم البصمة الحيوية.");
    }

    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "SAAD" },
        user: {
          id: userId,
          name: String(userLabel || "saad_user"),
          displayName: String(userLabel || "قارئ ص")
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 }
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required"
        },
        timeout: 60000
      }
    });

    if (!cred?.rawId) throw new Error("تعذر تسجيل البصمة.");
    localStorage.setItem(`${BIO_CRED_PREFIX}${scope}`, arrayBufferToBase64Url(cred.rawId));
    return true;
  },

  async authenticate(scope = "app", reason = "تحقق ببصمة جهازك لفتح SAAD") {
    const nb = getNativeBridge();

    if (nb?.isNative && nb.SaadNative?.authenticateBiometric) {
      const res = await nb.SaadNative.authenticateBiometric({
        title: "SAAD محمي",
        subtitle: reason,
        negativeText: "إلغاء"
      });
      if (!res?.verified) throw new Error("فشل التحقق بالبصمة.");
      return true;
    }

    const savedId = localStorage.getItem(`${BIO_CRED_PREFIX}${scope}`);
    if (!savedId || savedId === "native_biometric_enabled") {
      throw new Error("لا توجد بصمة مسجلة على هذا المتصفح.");
    }

    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [
          {
            id: base64UrlToUint8Array(savedId),
            type: "public-key",
            transports: ["internal"]
          }
        ],
        userVerification: "required",
        timeout: 60000
      }
    });

    if (!assertion) throw new Error("لم يكتمل التحقق بالبصمة.");
    return true;
  }
};

/* ============================================================================
 * 5. المشاركة الأصلية للروابط والملفات المحلية المعدّلة (ShareBridge)
 * ========================================================================== */

function blobToBase64Raw(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const str = String(reader.result || "");
      const idx = str.indexOf(",");
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(reader.error || new Error("تعذرت قراءة الملف للمشاركة."));
    reader.readAsDataURL(blob);
  });
}

export const ShareBridge = {
  async shareLink({ title = "SAAD", text = "", url = "" } = {}) {
    const nb = getNativeBridge();

    if (nb?.isNative && nb.Share) {
      try {
        await nb.Share.share({
          title,
          text,
          url,
          dialogTitle: title
        });
        return { ok: true, method: "native" };
      } catch (_) {}
    }

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text, url });
        return { ok: true, method: "web" };
      } catch (err) {
        if (err?.name === "AbortError") return { ok: false, method: "cancelled" };
      }
    }

    const copyText = [text, url].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(copyText);
      return { ok: true, method: "clipboard" };
    } catch (_) {
      return { ok: false, method: "none" };
    }
  },

  async shareFile({ file, title = "مشاركة كتاب", text = "" } = {}) {
    if (!file) throw new Error("لا يوجد ملف للمشاركة.");
    const nb = getNativeBridge();

    if (nb?.isNative && nb.Filesystem && nb.Share) {
      try {
        const safeName = String(file.name || `saad_book_${Date.now()}.pdf`).replace(/[\\/:*?"<>|]+/g, "_");
        const base64Data = await blobToBase64Raw(file);
        const cacheDir = nb.Directory?.Cache || "CACHE";

        const written = await nb.Filesystem.writeFile({
          path: `share/${safeName}`,
          data: base64Data,
          directory: cacheDir,
          recursive: true
        });

        await nb.Share.share({
          title,
          text,
          files: [written.uri],
          dialogTitle: title
        });
        return { ok: true, method: "native" };
      } catch (_) {}
    }

    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({ files: [file], title, text });
        return { ok: true, method: "web" };
      } catch (err) {
        if (err?.name === "AbortError") return { ok: false, method: "cancelled" };
      }
    }

    const objUrl = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = file.name || "book.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 6000);
    return { ok: true, method: "download" };
  }
};

/* ============================================================================
 * 6. إدارة زر الرجوع الفيزيائي في أندرويد (BackButton Stack)
 * ========================================================================== */

const backStack = [];
let nativeBackBound = false;
let lastRootBackPressMs = 0;

export const BackButton = {
  push(id, handler) {
    this.remove(id);
    backStack.push({ id, handler });
  },

  remove(id) {
    const idx = backStack.findIndex((x) => x.id === id);
    if (idx !== -1) backStack.splice(idx, 1);
  },

  dispatchTop() {
    while (backStack.length > 0) {
      const top = backStack[backStack.length - 1];
      if (!top || typeof top.handler !== "function") {
        backStack.pop();
        continue;
      }
      const handled = top.handler();
      if (handled !== false) return true;
      backStack.pop();
    }
    return false;
  },

  initNativeListener(fallbackBackFn, { onExitPrompt } = {}) {
    if (nativeBackBound) return;
    nativeBackBound = true;

    const nb = getNativeBridge();
    if (!nb?.isNative || !nb.App) return;

    nb.App.addListener("backButton", ({ canGoBack }) => {
      if (this.dispatchTop()) return;

      const hash = (window.location.hash || "#discover").replace(/^#\/?/, "");
      const isRootTab = hash === "" || hash === "discover" || hash === "home";

      if (!isRootTab) {
        if (typeof fallbackBackFn === "function") fallbackBackFn();
        else if (canGoBack) window.history.back();
        return;
      }

      const now = Date.now();
      if (now - lastRootBackPressMs < 2200) {
        nb.App.exitApp().catch(() => {});
      } else {
        lastRootBackPressMs = now;
        onExitPrompt?.("اضغط زر الرجوع مرة أخرى للخروج من SAAD");
      }
    }).catch(() => {});
  }
};

/* ============================================================================
 * 7. إشعارات النظام المحلية وإشعارات الإصدارات الجديدة السحابية (FCM + Local)
 * ========================================================================== */

let notificationsInitialized = false;
let notificationTopics = ["saad_all", "new_books", "app_updates"];
let pushRegistered = false;
let richNotifCounter = 0;

export function generateGeneralNotifId() {
  richNotifCounter = (richNotifCounter + 1) & 0x3f;
  return 20000 + ((Date.now() & 0x3fffffff) % 500000) * 100 + richNotifCounter;
}

export function safeExternalHttpsUrl(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str || /[\u0000-\u001F\u007F]/.test(str)) return "";
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== "https:" || !parsed.hostname) return "";
    return parsed.toString();
  } catch (_) {
    return "";
  }
}

export function extractNotificationImageUrl(notif = {}) {
  const data = notif?.data && typeof notif.data === "object" ? notif.data : (notif || {});
  const candidates = [
    data.imageUrl,
    data.coverUrl,
    data.image,
    notif?.imageUrl,
    notif?.image,
    notif?.bigPicture
  ];
  for (const c of candidates) {
    const safe = safeExternalHttpsUrl(c);
    if (safe) return safe;
  }
  return "";
}

const APP_DEEP_LINK_PATHS = new Set([
  "book", "author", "podcast", "episode", "bundle", "package",
  "packages", "subscriptions", "offers", "discover", "library",
  "settings", "my-works", "read", "continue-reading",
  "continue-podcast", "import-local", "search"
]);

function safeNotifId(raw) {
  const s = String(raw || "").trim();
  if (!s || s.includes("..") || /[\u0000-\u001F\u007F\s<>"'`\\]/.test(s) || /^[a-z][a-z0-9+.-]*:/i.test(s)) {
    return "";
  }
  return s.slice(0, 200);
}

function resolveSingleUrlCandidate(rawCandidate) {
  const str = String(rawCandidate || "").trim();
  if (!str || /[\u0000-\u001F\u007F]/.test(str) || str.startsWith("//")) {
    return { kind: "none" };
  }

  // Internal relative path (/book/.. or book/..)
  if (!/^[a-z][a-z0-9+.-]*:/i.test(str)) {
    const internal = sanitizeInternalRoute(str);
    return internal ? { kind: "internal", route: internal } : { kind: "none" };
  }

  let parsed;
  try {
    parsed = new URL(str);
  } catch (_) {
    return { kind: "none" };
  }

  const proto = parsed.protocol.toLowerCase();
  if (proto === "saad:") {
    const route = sanitizeInternalRoute(DeepLinksBridge.parseAppUrlToRoute(str));
    return route ? { kind: "internal", route } : { kind: "none" };
  }

  // Reject non-https schemes (http:, javascript:, file:, intent:, content:, data:, vbscript:, ...)
  if (proto !== "https:") return { kind: "none" };

  const host = parsed.hostname.toLowerCase();
  const isApiHost = host === "api.safaqatkitabiya.com";
  const isSafaqatHost =
    host === "safaqatkitabiya.com" ||
    host === "www.safaqatkitabiya.com" ||
    host === "app.safaqatkitabiya.com" ||
    host.endsWith(".safaqatkitabiya.com");

  if (isSafaqatHost) {
    const pathLower = parsed.pathname.toLowerCase();
    const firstSeg = pathLower.replace(/^\/+/, "").split("/")[0] || "";
    const looksLikeBinaryDownload =
      pathLower.startsWith("/public/apk/") ||
      pathLower.endsWith(".apk") ||
      pathLower.endsWith(".aab");
    if (!looksLikeBinaryDownload && (!isApiHost || APP_DEEP_LINK_PATHS.has(firstSeg))) {
      const route = sanitizeInternalRoute(DeepLinksBridge.parseAppUrlToRoute(str));
      if (route) return { kind: "internal", route };
    }
  }

  const safeExt = safeExternalHttpsUrl(parsed.toString());
  return safeExt ? { kind: "external", url: safeExt } : { kind: "none" };
}

export function resolveNotificationTarget(rawData) {
  if (!rawData || typeof rawData !== "object") return { kind: "none" };

  const directRoute = sanitizeInternalRoute(rawData.route);
  if (directRoute) return { kind: "internal", route: directRoute };

  const bookId = safeNotifId(rawData.bookId);
  if (bookId) return { kind: "internal", route: `book/${encodeURIComponent(bookId)}` };

  const episodeId = safeNotifId(rawData.episodeId);
  if (episodeId) return { kind: "internal", route: `episode/${encodeURIComponent(episodeId)}` };

  const podcastId = safeNotifId(rawData.podcastId);
  if (podcastId) return { kind: "internal", route: `podcast/${encodeURIComponent(podcastId)}` };

  for (const candidate of [rawData.url, rawData.link]) {
    const resolved = resolveSingleUrlCandidate(candidate);
    if (resolved.kind !== "none") return resolved;
  }

  return { kind: "none" };
}

async function registerPushIfGranted(nb) {
  if (!nb?.isNative || !nb.PushNotifications || pushRegistered) return false;
  const perm = await nb.PushNotifications.checkPermissions().catch(() => null);
  if (perm?.receive !== "granted") return false;
  await nb.PushNotifications.register();
  pushRegistered = true;
  for (const t of notificationTopics) {
    await nb.SaadNative?.subscribeToTopic?.({ topic: t }).catch(() => {});
  }
  return true;
}

export const NotificationsBridge = {
  async openExternalUrl(rawUrl, { onToast } = {}) {
    const safeUrl = safeExternalHttpsUrl(rawUrl);
    if (!safeUrl) {
      onToast?.("الرابط غير صالح أو غير آمن للفتح.", "warning");
      return false;
    }
    const nb = getNativeBridge();
    if (nb?.isNative && nb.SaadNative?.openExternalUrl) {
      try {
        const res = await nb.SaadNative.openExternalUrl({ url: safeUrl });
        if (res?.opened === true) return true;
      } catch (_) {}
      onToast?.("تعذر فتح الرابط الخارجي على هذا الجهاز.", "warning");
      return false;
    }
    try {
      const win = typeof window !== "undefined" ? window.open(safeUrl, "_blank", "noopener,noreferrer") : null;
      if (win) return true;
    } catch (_) {}
    onToast?.("تعذر فتح الرابط الخارجي حالياً.", "warning");
    return false;
  },

  /* توكن FCM لهذا الجهاز وحده (لموافقة الجهاز الموثوق على دخول جديد) */
  async getPushToken() {
    const nb = getNativeBridge();
    if (!nb?.isNative || !nb.PushNotifications) return "";
    try {
      const cached = localStorage.getItem("saad_fcm_token") || "";
      const perm = await nb.PushNotifications.checkPermissions().catch(() => null);
      if (perm?.receive !== "granted") return cached;
      const token = await new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v || cached); } };
        nb.PushNotifications.addListener("registration", (t) => {
          const v = t?.value || "";
          if (v) { try { localStorage.setItem("saad_fcm_token", v); } catch (_) {} }
          finish(v);
        }).catch(() => finish(cached));
        nb.PushNotifications.register().catch(() => finish(cached));
        setTimeout(() => finish(cached), 8000);
      });
      return token || cached;
    } catch (_) { return ""; }
  },

  async requestPermissions() {
    const nb = getNativeBridge();
    if (nb?.isNative) {
      let granted = false;
      try {
        if (nb.LocalNotifications) {
          const res = await nb.LocalNotifications.requestPermissions();
          granted = res?.display === "granted";
        }
        if (nb.PushNotifications) {
          const pushRes = await nb.PushNotifications.requestPermissions();
          if (pushRes?.receive === "granted") granted = true;
        }
        if (granted) await registerPushIfGranted(nb).catch(() => {});
      } catch (_) {}
      return granted;
    }

    if (typeof window !== "undefined" && "Notification" in window) {
      const perm = await Notification.requestPermission().catch(() => "denied");
      return perm === "granted";
    }
    return false;
  },

  async init({ topic = "saad_all", topics = null, onNavigateRoute, onToast } = {}) {
    notificationTopics = [...new Set([topic, ...(topics || []), "saad_all", "new_books", "app_updates"].filter(Boolean))];
    if (notificationsInitialized) return;
    notificationsInitialized = true;

    const nb = getNativeBridge();
    if (!nb?.isNative) return;

    const dispatchTarget = (rawData) => {
      const target = resolveNotificationTarget(rawData);
      if (target.kind === "none") return;
      const run = () => {
        if (target.kind === "internal") {
          if (typeof onNavigateRoute === "function") onNavigateRoute(target.route);
        } else if (target.kind === "external") {
          NotificationsBridge.openExternalUrl(target.url, { onToast }).catch(() => {});
        }
      };
      if (typeof window !== "undefined" && typeof window.SaadBiometricPrivacy?.gateAfterUnlock === "function") {
        window.SaadBiometricPrivacy.gateAfterUnlock(run);
      } else {
        run();
      }
    };

    try {
      if (nb.LocalNotifications?.createChannel) {
        await nb.LocalNotifications.createChannel({
          id: NOTIF_CHANNEL_ID,
          name: "إشعارات SAAD",
          description: "تنبيهات الإصدارات الجديدة وحلقات البودكاست",
          importance: 4,
          visibility: 1,
          vibration: true
        });
      }

      nb.LocalNotifications?.addListener("localNotificationActionPerformed", (ev) => {
        dispatchTarget(ev?.notification?.extra || {});
      });
    } catch (_) {}

    try {
      if (nb.SaadNative?.addListener) {
        nb.SaadNative.addListener("nativeEvent", (d) => {
          if (d?.type === "notificationTapped") {
            dispatchTarget({ route: d.route, link: d.link, url: d.url });
          }
        });
      }
      if (nb.SaadNative?.consumePendingNotificationTarget) {
        const pending = await nb.SaadNative.consumePendingNotificationTarget().catch(() => null);
        if (pending?.hasTarget) {
          dispatchTarget({ route: pending.route, link: pending.link, url: pending.url });
        }
      }
    } catch (_) {}

    try {
      if (nb.PushNotifications) {
        // لا طلب إذن عند الإقلاع: نسجّل فقط إن كان ممنوحاً أصلاً،
        // والطلب يكون عند تفعيل المستخدم للإشعارات من داخل التطبيق.
        await registerPushIfGranted(nb).catch(() => {});

        nb.PushNotifications.addListener("pushNotificationReceived", (ev) => {
          // FCM لا يعرض الإشعار والتطبيق في المقدمة؛ نعرضه محلياً مع الصورة والرابط
          const n = ev?.notification || ev || {};
          const data = n.data && typeof n.data === "object" ? n.data : {};
          if (data.type === "login_approve") {
            window.dispatchEvent(new CustomEvent("saad:login-approve", { detail: { requestId: data.requestId || "" } }));
            return;
          }
          const target = resolveNotificationTarget(data);
          const fallbackRoute = data.type === "app_update" ? "settings" : "podcast?tab=inbox";
          const route = target.kind === "internal" ? target.route : (target.kind === "external" ? "" : fallbackRoute);
          const link = target.kind === "external" ? target.url : "";
          const imageUrl = extractNotificationImageUrl(n);
          NotificationsBridge.showLocal({
            title: n.title || "SAAD",
            body: n.body || "",
            route,
            link,
            imageUrl
          }).catch(() => {});
        });
        nb.PushNotifications.addListener("pushNotificationActionPerformed", (ev) => {
          const data = ev?.notification?.data || {};
          if (data.type === "login_approve") {
            window.dispatchEvent(new CustomEvent("saad:login-approve", { detail: { requestId: data.requestId || "" } }));
            return;
          }
          dispatchTarget(data);
        });
      }
    } catch (_) {}
  },

  async showLocal({ title = "SAAD", body = "", route = "podcast?tab=inbox", link = "", imageUrl = "", id } = {}) {
    const nb = getNativeBridge();
    const safeRoute = sanitizeInternalRoute(route);
    const safeLink = safeExternalHttpsUrl(link);
    const linkAsInternal = !safeRoute && !safeLink ? resolveSingleUrlCandidate(link) : { kind: "none" };
    const finalRoute = safeRoute || (linkAsInternal.kind === "internal" ? linkAsInternal.route : "");
    const finalLink = safeLink || (linkAsInternal.kind === "external" ? linkAsInternal.url : "");
    const safeImage = safeExternalHttpsUrl(imageUrl);
    const numericId = Number(id);
    const notifId = Number.isFinite(numericId) && numericId >= 20000
      ? Math.floor(numericId)
      : generateGeneralNotifId();

    if (nb?.isNative && nb.SaadNative?.showRichNotification) {
      try {
        const res = await nb.SaadNative.showRichNotification({
          title,
          body,
          imageUrl: safeImage,
          route: finalRoute,
          link: finalLink,
          id: notifId
        });
        if (res?.shown === true) return true;
      } catch (_) {}
    }

    if (nb?.isNative && nb.LocalNotifications) {
      try {
        const perm = await nb.LocalNotifications.checkPermissions();
        if (perm?.display !== "granted") return false;
        const extra = {};
        if (finalRoute) extra.route = finalRoute;
        if (finalLink) extra.link = finalLink;
        await nb.LocalNotifications.schedule({
          notifications: [
            {
              id: notifId,
              title,
              body,
              channelId: NOTIF_CHANNEL_ID,
              extra
            }
          ]
        });
        return true;
      } catch (_) {
        return false;
      }
    }

    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(title, { body, ...(safeImage ? { icon: safeImage } : {}) });
        return true;
      } catch (_) {}
    }
    return false;
  }
};

/* ============================================================================
 * 8. الروابط العميقة الشاملة (Android App Links + saad://) وفتح ملفات PDF/EPUB/TXT
 * ========================================================================== */

const ALLOWED_INTERNAL_ROUTES = new Set([
  "discover", "home", "book", "author", "bundle", "package", "subscriptions",
  "library", "local-book", "podcast", "episode", "my-works", "settings",
  "search", "read", "import-local"
]);

export function sanitizeInternalRoute(rawRoute) {
  const raw = String(rawRoute || "").trim();
  if (!raw || raw.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.includes("..") || /[\u0000-\u001F\u007F]/.test(raw)) {
    return "";
  }
  const clean = raw.replace(/^#?\/+/, "");
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("//") || clean.includes("..")) {
    return "";
  }
  const base = clean.split(/[/?#]/)[0].toLowerCase();
  if (!ALLOWED_INTERNAL_ROUTES.has(base)) return "";
  return clean;
}

const MAX_INCOMING_BASE64_CHARS = 48 * 1024 * 1024; // ~36MB binary guard against WebView OOM

function base64ToBlob(base64, mimeType) {
  const clean = String(base64 || "").replace(/^data:[^;]+;base64,/, "");
  if (clean.length > MAX_INCOMING_BASE64_CHARS) {
    throw new Error("الملف كبير جداً للاستيراد المباشر، افتحه من زر الاستيراد داخل مكتبتي.");
  }
  const bin = atob(clean);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || "application/octet-stream" });
}

export const DeepLinksBridge = {
  parseAppUrlToRoute(rawUrl) {
    const str = String(rawUrl || "").trim();
    if (!str) return "";

    try {
      const parsed = new URL(str);
      const isCustomScheme = parsed.protocol === "saad:";
      const host = parsed.hostname.toLowerCase();
      const isSafaqatHost =
        host === "safaqatkitabiya.com" ||
        host === "www.safaqatkitabiya.com" ||
        host.endsWith(".safaqatkitabiya.com");

      if (!isCustomScheme && !isSafaqatHost) return "";

      const cleanHash = parsed.hash.replace(/^#\/?/, "").trim();
      if (cleanHash && /^(discover|book|author|bundle|package|packages|subscriptions|offers|podcast|episode|library|local-book|settings|my-works|search|read|import-local)(\/|$|\?)/i.test(cleanHash)) {
        return cleanHash;
      }

      const p = (parsed.searchParams.get("p") || parsed.searchParams.get("page") || "").toLowerCase();
      const qId = parsed.searchParams.get("id") || "";
      const qIds = parsed.searchParams.get("ids") || "";
      const tParam = parsed.searchParams.get("t") || "";
      const tabParam = parsed.searchParams.get("tab") || "";

      if (p) {
        const suffixQs = new URLSearchParams();
        if (tParam) suffixQs.set("t", tParam);
        if (tabParam) suffixQs.set("tab", tabParam);
        const qsStr = suffixQs.toString() ? `?${suffixQs.toString()}` : "";

        if ((p === "book" || p === "author" || p === "podcast" || p === "episode") && qId) {
          return `${p}/${encodeURIComponent(qId)}${qsStr}`;
        }
        // باكج كتب: تلقائي بمعرّفات مفصولة بفاصلة، أو مخزّن بمعرّف واحد
        if (p === "bundle") {
          if (qIds) return `bundle/${qIds.split(",").map((x) => encodeURIComponent(x.trim())).filter(Boolean).join(",")}`;
          if (qId) return `bundle/${encodeURIComponent(qId)}`;
          return "bundle";
        }
        // باقة اشتراك واحدة، أو صفحة الباقات كلها
        if (p === "package" && qId) return `package/${encodeURIComponent(qId)}`;
        if (p === "subscriptions" || p === "packages" || p === "package") return "subscriptions";
        if (p === "offers") return "bundle";
        if (["discover", "library", "podcast", "settings", "my-works"].includes(p)) {
          return `${p}${qsStr}`;
        }
      }

      const rawPath = isCustomScheme
        ? `${host}${parsed.pathname}`.replace(/^\/+|\/+$/g, "")
        : parsed.pathname.replace(/^\/+|\/+$/g, "");

      const segs = rawPath.split("/").filter(Boolean);
      const first = (segs[0] || "").toLowerCase();
      const second = segs[1] || "";
      const qs = parsed.search || "";

      if (["book", "author", "podcast", "episode"].includes(first)) {
        return second ? `${first}/${encodeURIComponent(decodeURIComponent(second))}${qs}` : `${first}${qs}`;
      }
      // باكج: bundle/auto/id1.id2.id3 (رابط الجسر) أو bundle/<id> أو bundle/id1,id2
      if (first === "bundle") {
        const rest = segs.slice(1).map((x) => { try { return decodeURIComponent(x); } catch (_) { return x; } });
        if ((rest[0] || "").toLowerCase() === "auto" && rest[1]) {
          return `bundle/${rest[1].split(/[.,]/).map((x) => encodeURIComponent(x.trim())).filter(Boolean).join(",")}`;
        }
        if (rest[0]) return `bundle/${rest[0].split(",").map((x) => encodeURIComponent(x.trim())).filter(Boolean).join(",")}`;
        return "bundle";
      }
      if (first === "package") {
        return second ? `package/${encodeURIComponent(decodeURIComponent(second))}` : "subscriptions";
      }
      if (first === "subscriptions" || first === "packages") return "subscriptions";
      if (first === "offers") return "bundle";
      if (["discover", "library", "settings", "my-works"].includes(first)) {
        return `${first}${qs}`;
      }
      /* Task 6: read/search/continue/import (existing routes above untouched) */
      if (first === "read" && second) {
        const origin = parsed.searchParams.get("origin") || "safaqat_cloud";
        return `read/${encodeURIComponent(decodeURIComponent(second))}?origin=${encodeURIComponent(origin)}`;
      }
      if (first === "continue-reading") {
        const id = parsed.searchParams.get("id") || second;
        const origin = parsed.searchParams.get("origin") || "safaqat_cloud";
        return id ? `read/${encodeURIComponent(id)}?origin=${encodeURIComponent(origin)}` : "library";
      }
      if (first === "continue-podcast") {
        const id = parsed.searchParams.get("id") || second;
        return id ? `episode/${encodeURIComponent(id)}` : "podcast";
      }
      if (first === "import-local") return "import-local";
      if (first === "search") return `search${qs}`;

      return "discover";
    } catch (_) {
      return "";
    }
  },

  async init({ onRoute, onIncomingFile } = {}) {
    const nb = getNativeBridge();
    if (!nb?.isNative) return;

    const handleUrl = (urlStr) => {
      const route = this.parseAppUrlToRoute(urlStr);
      if (route && typeof onRoute === "function") {
        onRoute(route);
      }
    };

    const handleFilePayload = (payload) => {
      if (payload && (payload.localPath || payload.errorCode)) {
        window.dispatchEvent(new CustomEvent("saad:incoming-file", { detail: payload }));
        return;
      }
      if (!payload || !payload.base64 || typeof onIncomingFile !== "function") return;
      try {
        const name = String(payload.name || `book_${Date.now()}.pdf`);
        const mime = String(payload.mimeType || "application/pdf");
        const blob = base64ToBlob(payload.base64, mime);
        const fileObj = new File([blob], name, { type: mime });
        onIncomingFile(fileObj);
      } catch (err) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("saad:incoming-file-error", { detail: err?.message || "" }));
        }
      }
    };

    try {
      const launch = await nb.App?.getLaunchUrl?.();
      if (launch?.url) handleUrl(launch.url);
    } catch (_) {}

    try {
      nb.App?.addListener?.("appUrlOpen", (event) => {
        if (event?.url) handleUrl(event.url);
      });
    } catch (_) {}

    try {
      if (nb.SaadNative?.consumePendingFile) {
        const consume = nb.SaadNative.consumePendingIncomingFile || nb.SaadNative.consumePendingFile;
        const pending = await consume.call(nb.SaadNative).catch(() => null);
        if (pending?.hasFile || pending?.errorCode) handleFilePayload(pending);
      }
      nb.SaadNative?.addListener?.("incomingFile", handleFilePayload);
    } catch (_) {}
  }
};

/* ============================================================================
 * 9. جسر مشغّل الوسائط الأصلي (Android MediaSession + إشعار التشغيل وشاشة القفل)
 * ========================================================================== */

let mediaHandlers = {};
let nativeMediaListenerBound = false;
let lastNativeMediaSyncMs = 0;
let lastNativePlayingState = null;

function dispatchMediaControlEvent(payload) {
  const action = String(payload?.action || "").toLowerCase();
  if (!action) return;

  if (action === "play") mediaHandlers.onPlay?.();
  else if (action === "pause") mediaHandlers.onPause?.();
  else if (action === "toggle") mediaHandlers.onToggle?.();
  else if (action === "rewind" || action === "seekbackward") {
    const offset = Number(payload?.seekOffsetSec) || 15;
    mediaHandlers.onSeekBackward?.(offset);
  } else if (action === "forward" || action === "seekforward") {
    const offset = Number(payload?.seekOffsetSec) || 30;
    mediaHandlers.onSeekForward?.(offset);
  } else if (action === "seekto") {
    const posMs = Number(payload?.positionMs);
    if (Number.isFinite(posMs) && posMs >= 0) {
      mediaHandlers.onSeekTo?.(posMs / 1000);
    }
  } else if (action === "stop" || action === "dismiss") {
    mediaHandlers.onStop?.();
  }
}

export const MediaSessionBridge = {
  setHandlers(handlers = {}) {
    mediaHandlers = { ...mediaHandlers, ...handlers };
    const nb = getNativeBridge();

    // 1) أندرويد الأصلي: استقبال أوامر أزرار شريط الإشعارات وشاشة القفل وسماعات البلوتوث
    if (nb?.isNative && nb.SaadNative?.addListener && !nativeMediaListenerBound) {
      nativeMediaListenerBound = true;
      try {
        nb.SaadNative.addListener("mediaControlAction", (payload) => {
          dispatchMediaControlEvent(payload);
        });
      } catch (_) {}
    }

    // 2) متصفح الويب: Web MediaSession API القياسي
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      const safeSet = (act, fn) => {
        try {
          navigator.mediaSession.setActionHandler(act, fn || null);
        } catch (_) {}
      };
      safeSet("play", () => mediaHandlers.onPlay?.());
      safeSet("pause", () => mediaHandlers.onPause?.());
      safeSet("seekbackward", (d) => mediaHandlers.onSeekBackward?.(d?.seekOffset || 15));
      safeSet("seekforward", (d) => mediaHandlers.onSeekForward?.(d?.seekOffset || 30));
      safeSet("seekto", (d) => {
        if (typeof d?.seekTime === "number") mediaHandlers.onSeekTo?.(d.seekTime);
      });
      safeSet("stop", () => mediaHandlers.onStop?.());
    }
  },

  async updateMetadata({
    title = "",
    artist = "",
    album = "بودكاست SAAD",
    artworkUrl = "",
    durationSec = 0,
    positionSec = 0,
    isPlaying = false,
    playbackRate = 1
  } = {}) {
    const safeTitle = String(title || "حلقة بودكاست");
    const safeArtist = String(artist || "SAAD");
    const safeAlbum = String(album || "بودكاست SAAD");
    const safeArtwork = String(artworkUrl || "");
    const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    const safePosition = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : 0;
    const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;

    if (typeof navigator !== "undefined" && "mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: safeTitle,
          artist: safeArtist,
          album: safeAlbum,
          artwork: safeArtwork
            ? [
                { src: safeArtwork, sizes: "256x256", type: "image/jpeg" },
                { src: safeArtwork, sizes: "512x512", type: "image/jpeg" }
              ]
            : []
        });
      } catch (_) {}
    }

    const nb = getNativeBridge();
    if (nb?.isNative && nb.SaadNative?.updateMediaNotification) {
      lastNativeMediaSyncMs = Date.now();
      lastNativePlayingState = Boolean(isPlaying);
      try {
        await nb.SaadNative.updateMediaNotification({
          title: safeTitle,
          artist: safeArtist,
          album: safeAlbum,
          artworkUrl: safeArtwork,
          durationMs: Math.round(safeDuration * 1000),
          positionMs: Math.round(safePosition * 1000),
          isPlaying: Boolean(isPlaying),
          playbackRate: safeRate
        });
      } catch (_) {}
    }
  },

  async updatePlaybackState({
    isPlaying = false,
    positionSec = 0,
    durationSec = 0,
    playbackRate = 1,
    force = false
  } = {}) {
    const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    const safePosition = Number.isFinite(positionSec) && positionSec >= 0
      ? (safeDuration > 0 ? Math.min(positionSec, safeDuration) : positionSec)
      : 0;
    const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;

    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
        if (typeof navigator.mediaSession.setPositionState === "function" && safeDuration > 0) {
          navigator.mediaSession.setPositionState({
            duration: safeDuration,
            playbackRate: safeRate,
            position: safePosition
          });
        }
      } catch (_) {}
    }

    const nb = getNativeBridge();
    if (nb?.isNative && nb.SaadNative?.updateMediaPlaybackState) {
      const now = Date.now();
      const stateChanged = lastNativePlayingState !== Boolean(isPlaying);
      if (!force && !stateChanged && now - lastNativeMediaSyncMs < 4000) {
        return;
      }
      lastNativeMediaSyncMs = now;
      lastNativePlayingState = Boolean(isPlaying);
      try {
        await nb.SaadNative.updateMediaPlaybackState({
          isPlaying: Boolean(isPlaying),
          positionMs: Math.round(safePosition * 1000),
          durationMs: Math.round(safeDuration * 1000),
          playbackRate: safeRate
        });
      } catch (_) {}
    }
  },

  async stop() {
    lastNativePlayingState = null;
    lastNativeMediaSyncMs = 0;

    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = "none";
        navigator.mediaSession.metadata = null;
      } catch (_) {}
    }

    const nb = getNativeBridge();
    if (nb?.isNative && nb.SaadNative?.stopMediaNotification) {
      try {
        await nb.SaadNative.stopMediaNotification();
      } catch (_) {}
    }
  }
};
