/* ============================================================================
 * طبقة التوافق بين تطبيق الويب والتغليف الأصلي (Android APK)
 * البصمة الحقيقية، الاهتزاز الدقيق، اتجاه الشاشة، زر الرجوع، شاشة القفل، والمشاركة
 * ========================================================================== */

const BIOMETRIC_STORAGE_PREFIX = "saad_bio_cred_v1_";

function getCapacitor() {
  return typeof window !== "undefined" ? window.Capacitor || null : null;
}

export function isNativeApp() {
  const cap = getCapacitor();
  return Boolean(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
}

/* ============================================================================
 * 1. الاهتزاز اللمسي الدقيق (Micro-Haptics)
 * ========================================================================== */

export function haptic(style = "light") {
  try {
    const cap = getCapacitor();
    const hapticsPlugin = cap?.Plugins?.Haptics;
    if (hapticsPlugin) {
      if (style === "success" || style === "warning") {
        hapticsPlugin.notification({ type: style === "success" ? "SUCCESS" : "WARNING" }).catch(() => {});
      } else {
        hapticsPlugin.impact({ style: style === "medium" ? "MEDIUM" : "LIGHT" }).catch(() => {});
      }
      return;
    }

    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      if (style === "success") navigator.vibrate([12, 28, 14]);
      else if (style === "warning") navigator.vibrate([22, 36, 22]);
      else if (style === "medium") navigator.vibrate(18);
      else navigator.vibrate(10);
    }
  } catch (_) {}
}

/* ============================================================================
 * 2. البصمة الحقيقية للنظام (WebAuthn Platform Authenticator + Native APK)
 * ========================================================================== */

function bytesToBase64Url(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(str) {
  const base64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomBytes(length = 32) {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

export const Biometrics = {
  async isSupported() {
    try {
      const cap = getCapacitor();
      const nativeBio = cap?.Plugins?.NativeBiometric || cap?.Plugins?.BiometricAuth;
      if (nativeBio) {
        const res = await nativeBio.isAvailable?.();
        return Boolean(res?.isAvailable ?? true);
      }

      if (
        typeof window !== "undefined" &&
        window.isSecureContext &&
        window.PublicKeyCredential &&
        typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function"
      ) {
        return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      }
    } catch (_) {}
    return false;
  },

  hasCredential(slotKey = "app") {
    if (isNativeApp()) {
      return localStorage.getItem(`${BIOMETRIC_STORAGE_PREFIX}${slotKey}`) === "native_enabled";
    }
    return Boolean(localStorage.getItem(`${BIOMETRIC_STORAGE_PREFIX}${slotKey}`));
  },

  async register(slotKey = "app", userLabel = "مستخدم منصة ص") {
    const supported = await this.isSupported();
    if (!supported) {
      throw new Error("بصمة الجهاز غير مدعومة أو غير مفعّلة على هذا الجهاز.");
    }

    const cap = getCapacitor();
    const nativeBio = cap?.Plugins?.NativeBiometric || cap?.Plugins?.BiometricAuth;
    if (nativeBio) {
      await nativeBio.verifyIdentity({
        reason: "تفعيل قفل البصمة في منصة ص",
        title: "تأكيد الهوية",
        subtitle: userLabel
      });
      localStorage.setItem(`${BIOMETRIC_STORAGE_PREFIX}${slotKey}`, "native_enabled");
      haptic("success");
      return true;
    }

    const rpId = window.location.hostname;
    const userIdBytes = new TextEncoder().encode(`saad_${slotKey}_${Date.now()}`).slice(0, 32);

    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: randomBytes(32),
        rp: {
          name: "منصة ص — صفقات كتابية",
          id: rpId
        },
        user: {
          id: userIdBytes,
          name: userLabel,
          displayName: userLabel
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 }
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "preferred"
        },
        timeout: 60000,
        attestation: "none"
      }
    });

    if (!credential || !credential.rawId) {
      throw new Error("تعذر تسجيل البصمة على هذا الجهاز.");
    }

    const credId = bytesToBase64Url(new Uint8Array(credential.rawId));
    localStorage.setItem(`${BIOMETRIC_STORAGE_PREFIX}${slotKey}`, credId);
    haptic("success");
    return true;
  },

  async authenticate(slotKey = "app", reason = "تحقق ببصمة جهازك للمتابعة") {
    const cap = getCapacitor();
    const nativeBio = cap?.Plugins?.NativeBiometric || cap?.Plugins?.BiometricAuth;
    if (nativeBio) {
      await nativeBio.verifyIdentity({
        reason,
        title: "منصة ص",
        subtitle: "التحقق بالبصمة"
      });
      haptic("success");
      return true;
    }

    const storedId = localStorage.getItem(`${BIOMETRIC_STORAGE_PREFIX}${slotKey}`);
    if (!storedId || storedId === "native_enabled") {
      throw new Error("لم يتم تفعيل البصمة لهذا القسم بعد.");
    }

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [
          {
            id: base64UrlToBytes(storedId),
            type: "public-key",
            transports: ["internal"]
          }
        ],
        userVerification: "required",
        timeout: 60000
      }
    });

    if (!assertion) {
      throw new Error("لم يكتمل التحقق بالبصمة.");
    }
    haptic("success");
    return true;
  },

  clearCredential(slotKey = "app") {
    localStorage.removeItem(`${BIOMETRIC_STORAGE_PREFIX}${slotKey}`);
  }
};

/* ============================================================================
 * 3. التحكم بالشاشة (الاتجاه، منع الخفوت أثناء القراءة، حماية اللقطات في APK)
 * ========================================================================== */

let wakeLockSentinel = null;

export const ScreenControl = {
  async lockOrientation(mode = "unlock") {
    try {
      const cap = getCapacitor();
      const nativeOrientation = cap?.Plugins?.ScreenOrientation;
      if (nativeOrientation) {
        if (mode === "unlock") await nativeOrientation.unlock();
        else await nativeOrientation.lock({ orientation: mode });
        return true;
      }

      if (screen.orientation) {
        if (mode === "unlock" && typeof screen.orientation.unlock === "function") {
          screen.orientation.unlock();
          return true;
        }
        if (typeof screen.orientation.lock === "function") {
          await screen.orientation.lock(mode);
          return true;
        }
      }
    } catch (_) {}
    return false;
  },

  async keepAwake(enable = true) {
    try {
      if (enable) {
        if ("wakeLock" in navigator && !wakeLockSentinel) {
          wakeLockSentinel = await navigator.wakeLock.request("screen");
          wakeLockSentinel.addEventListener("release", () => {
            wakeLockSentinel = null;
          });
        }
      } else if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch (_) {}
  },

  async setScreenshotProtection(enable = true) {
    try {
      const cap = getCapacitor();
      const privacy = cap?.Plugins?.PrivacyScreen;
      if (privacy) {
        if (enable) await privacy.enable();
        else await privacy.disable();
      }
    } catch (_) {}
  }
};

/* ============================================================================
 * 4. إدارة زر الرجوع في المتصفح والهاتف بترتيب الطبقات (LIFO)
 * ========================================================================== */

const backHandlers = [];
let nativeBackInitialized = false;

export const BackButton = {
  push(id, handler) {
    this.remove(id);
    backHandlers.push({ id, handler });
  },

  remove(id) {
    const idx = backHandlers.findIndex((item) => item.id === id);
    if (idx !== -1) backHandlers.splice(idx, 1);
  },

  dispatchTop() {
    if (backHandlers.length === 0) return false;
    const top = backHandlers[backHandlers.length - 1];
    try {
      const handled = top.handler();
      return handled !== false;
    } catch (_) {
      return false;
    }
  },

  initNativeListener(fallbackNavigateBack) {
    if (nativeBackInitialized) return;
    nativeBackInitialized = true;

    const cap = getCapacitor();
    const appPlugin = cap?.Plugins?.App;
    if (appPlugin && typeof appPlugin.addListener === "function") {
      appPlugin.addListener("backButton", ({ canGoBack }) => {
        if (this.dispatchTop()) return;
        if (canGoBack && typeof fallbackNavigateBack === "function") {
          fallbackNavigateBack();
        } else {
          appPlugin.minimizeApp?.();
        }
      });
    }
  }
};

/* ============================================================================
 * 5. تكامل شاشة القفل وإشعارات التشغيل (MediaSession)
 * ========================================================================== */

export const MediaControls = {
  setMetadata({ title = "", artist = "", album = "منصة ص", artwork = "" } = {}) {
    if (!("mediaSession" in navigator)) return;
    try {
      const artworkList = artwork
        ? [
            { src: artwork, sizes: "192x192", type: "image/jpeg" },
            { src: artwork, sizes: "512x512", type: "image/jpeg" }
          ]
        : [];
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist,
        album,
        artwork: artworkList
      });
    } catch (_) {}
  },

  setPlaybackState(state = "none") {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch (_) {}
  },

  setPositionState({ duration = 0, position = 0, playbackRate = 1 } = {}) {
    if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") {
      return;
    }
    try {
      if (duration > 0 && Number.isFinite(duration)) {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: playbackRate || 1,
          position: Math.min(duration, Math.max(0, position || 0))
        });
      }
    } catch (_) {}
  },

  bindHandlers(handlers = {}) {
    if (!("mediaSession" in navigator)) return;
    const supported = [
      "play",
      "pause",
      "seekbackward",
      "seekforward",
      "seekto",
      "previoustrack",
      "nexttrack",
      "stop"
    ];
    for (const action of supported) {
      try {
        navigator.mediaSession.setActionHandler(action, handlers[action] || null);
      } catch (_) {}
    }
  }
};

/* ============================================================================
 * 6. المشاركة الذكية (روابط، نصوص، وملفات محلية بالاسم المحدّث)
 * ========================================================================== */

export const ShareBridge = {
  async shareLink({ title = "", text = "", url = "" } = {}) {
    haptic("light");
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        return { method: "native" };
      }
    } catch (err) {
      if (err?.name === "AbortError") return { method: "cancelled" };
    }

    const fullText = [title, text, url].filter(Boolean).join("\n");
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(fullText);
      return { method: "clipboard" };
    }
    return { method: "unsupported" };
  },

  async shareFile({ file, title = "", text = "" } = {}) {
    haptic("light");
    if (!file) throw new Error("الملف غير جاهز للمشاركة.");

    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title, text });
        return { method: "native_file" };
      }
    } catch (err) {
      if (err?.name === "AbortError") return { method: "cancelled" };
    }

    const blobUrl = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = file.name || "book";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
    return { method: "download" };
  }
};
