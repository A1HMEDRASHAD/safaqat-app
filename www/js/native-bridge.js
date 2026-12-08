/* ============================================================================
 * منصة «ص» (SAAD) — جسر النظام الأصلي الشامل (Native Bridge v2.0)
 * يربط واجهة التطبيق بإضافات أندرويد الأصلية (Capacitor + SaadNative)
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
  const nb = getNativeBridge();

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
    screenshotProtectionActive = next;
    const nb = getNativeBridge();

    if (nb?.isNative && nb.SaadNative?.setScreenshotProtection) {
      try {
        await nb.SaadNative.setScreenshotProtection({ enabled: next });
        return true;
      } catch (_) {
        return false;
      }
    }
    return false;
  },

  isScreenshotProtected() {
    return screenshotProtectionActive;
  },

  async setKeepAwake(enabled) {
    const on = Boolean(enabled);
    const nb = getNativeBridge();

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

  keepAwake() {
    return this.setKeepAwake(true);
  },

  allowSleep() {
    return this.setKeepAwake(false);
  },

  async configureStatusBar({ color = "#9B1C1C", darkIcons = false, overlays = false } = {}) {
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

    // على أندرويد الأصلي: نتحقق عبر BiometricPrompt مباشرة ونحفظ علامة التفعيل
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

    // على متصفح الويب: WebAuthn Platform Authenticator
    if (!window.PublicKeyCredential || !navigator.credentials?.create) {
      throw new Error("المتصفح لا يدعم البصمة الحيوية.");
    }

    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "منصة ص — SAAD" },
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

  async authenticate(scope = "app", reason = "تحقق ببصمة جهازك لفتح منصة ص") {
    const nb = getNativeBridge();

    if (nb?.isNative && nb.SaadNative?.authenticateBiometric) {
      const res = await nb.SaadNative.authenticateBiometric({
        title: "منصة ص محمية",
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
  async shareLink({ title = "منصة ص", text = "", url = "" } = {}) {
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

    // 1) المشاركة الأصلية على أندرويد: حفظ مؤقت في مجلد Cache ثم مشاركة URI عبر نظام أندرويد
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

    // 2) Web Share API للملفات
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

    // 3) تنزيل مباشر للملف بالبيانات المحدّثة كخطة بديلة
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

export const NotificationsBridge = {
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
      } catch (_) {}
      return granted;
    }

    if (typeof window !== "undefined" && "Notification" in window) {
      const perm = await Notification.requestPermission().catch(() => "denied");
      return perm === "granted";
    }
    return false;
  },

  async init({ topic = "new_books", onNavigateRoute } = {}) {
    if (notificationsInitialized) return;
    notificationsInitialized = true;

    const nb = getNativeBridge();
    if (!nb?.isNative) return;

    // 1) إنشاء قناة الإشعارات الرسمية في أندرويد 8+
    try {
      if (nb.LocalNotifications?.createChannel) {
        await nb.LocalNotifications.createChannel({
          id: NOTIF_CHANNEL_ID,
          name: "إشعارات منصة ص",
          description: "تنبيهات الإصدارات الجديدة وحلقات البودكاست",
          importance: 4,
          visibility: 1,
          vibration: true
        });
      }

      nb.LocalNotifications?.addListener("localNotificationActionPerformed", (ev) => {
        const route = ev?.notification?.extra?.route;
        if (route && typeof onNavigateRoute === "function") {
          onNavigateRoute(route);
        }
      });
    } catch (_) {}

    // 2) تهيئة إشعارات Firebase السحابية (FCM) والاشتراك بقناة الإصدارات الجديدة
    try {
      if (nb.PushNotifications) {
        let perm = await nb.PushNotifications.checkPermissions();
        if (perm?.receive === "prompt") {
          perm = await nb.PushNotifications.requestPermissions();
        }
        if (perm?.receive === "granted") {
          await nb.PushNotifications.register();
          if (topic && nb.SaadNative?.subscribeToTopic) {
            await nb.SaadNative.subscribeToTopic({ topic }).catch(() => {});
          }
        }

        nb.PushNotifications.addListener("pushNotificationActionPerformed", (ev) => {
          const data = ev?.notification?.data || {};
          const targetRoute =
            data.route ||
            (data.bookId ? `book/${encodeURIComponent(data.bookId)}` : "") ||
            (data.episodeId ? `episode/${encodeURIComponent(data.episodeId)}` : "") ||
            (data.podcastId ? `podcast/${encodeURIComponent(data.podcastId)}` : "") ||
            (data.url ? DeepLinksBridge.parseAppUrlToRoute(data.url) : "");
          if (targetRoute && typeof onNavigateRoute === "function") {
            onNavigateRoute(targetRoute);
          }
        });
      }
    } catch (_) {}
  },

  async showLocal({ title = "منصة ص", body = "", route = "podcast?tab=inbox", id } = {}) {
    const nb = getNativeBridge();

    if (nb?.isNative && nb.LocalNotifications) {
      try {
        const perm = await nb.LocalNotifications.checkPermissions();
        if (perm?.display !== "granted") return false;
        await nb.LocalNotifications.schedule({
          notifications: [
            {
              id: Number(id || Math.floor(Date.now() % 2147483000)),
              title,
              body,
              channelId: NOTIF_CHANNEL_ID,
              extra: { route }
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
        new Notification(title, { body });
        return true;
      } catch (_) {}
    }
    return false;
  }
};

/* ============================================================================
 * 8. الروابط العميقة الشاملة (Android App Links + saad://) وفتح ملفات PDF/EPUB/TXT
 * ========================================================================== */

function base64ToBlob(base64, mimeType) {
  const clean = String(base64 || "").replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || "application/octet-stream" });
}

export const DeepLinksBridge = {
  /**
   * يحوّل أي رابط من safaqatkitabiya.com أو saad:// إلى مسار داخلي نظيف داخل التطبيق
   * يدعم: الكتب، الكتّاب، برامج البودكاست، الحلقات مع الطابع الزمني (?t=)، المكتبة، الإعدادات
   */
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

      // 1) إن كان الرابط يحمل Hash داخلي جاهز مثل #book/123 أو #episode/abc?t=90
      const cleanHash = parsed.hash.replace(/^#\/?/, "").trim();
      if (cleanHash && /^(discover|book|author|podcast|episode|library|local-book|settings|my-works)(\/|$|\?)/i.test(cleanHash)) {
        return cleanHash;
      }

      // 2) صيغة استعلام الموقع العام: ?p=book&id=123 أو ?p=author&id=abc أو ?p=podcast&id=...
      const p = (parsed.searchParams.get("p") || parsed.searchParams.get("page") || "").toLowerCase();
      const qId = parsed.searchParams.get("id") || "";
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
        if (["discover", "library", "podcast", "settings", "my-works"].includes(p)) {
          return `${p}${qsStr}`;
        }
      }

      // 3) صيغة المسارات النظيفة: /book/123 أو saad://book/123 أو saad://episode/xyz?t=45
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
      if (["discover", "library", "settings", "my-works"].includes(first)) {
        return `${first}${qs}`;
      }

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
      if (!payload || !payload.base64 || typeof onIncomingFile !== "function") return;
      try {
        const name = String(payload.name || `book_${Date.now()}.pdf`);
        const mime = String(payload.mimeType || "application/pdf");
        const blob = base64ToBlob(payload.base64, mime);
        const fileObj = new File([blob], name, { type: mime });
        onIncomingFile(fileObj);
      } catch (_) {}
    };

    // 1) التحقق من رابط الفتح الأولي (Cold Start Deep Link)
    try {
      const launch = await nb.App?.getLaunchUrl?.();
      if (launch?.url) handleUrl(launch.url);
    } catch (_) {}

    // 2) الاستماع لأي رابط عميق يُفتح والتطبيق يعمل في الخلفية
    try {
      nb.App?.addListener?.("appUrlOpen", (event) => {
        if (event?.url) handleUrl(event.url);
      });
    } catch (_) {}

    // 3) استقبال ملفات PDF/EPUB/TXT المفتوحة عبر «فتح بواسطة SAAD» من الواتساب أو مدير الملفات
    try {
      if (nb.SaadNative?.consumePendingFile) {
        const pending = await nb.SaadNative.consumePendingFile().catch(() => null);
        if (pending?.hasFile) handleFilePayload(pending);
      }
      nb.SaadNative?.addListener?.("incomingFile", handleFilePayload);
    } catch (_) {}
  }
};
