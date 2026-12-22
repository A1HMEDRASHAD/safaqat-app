/* Task 11: biometric lock + recents privacy (web layer).
   Existing WebAuthn app lock stays as-is; on Android the native veil +
   BiometricPrompt guard the whole UI before WebView shows. Podcast,
   Android Auto and widgets keep running while locked. Deep links that
   arrive while locked are queued and opened right after unlock. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";
import { Store, updatePreferences } from "../core-sync.js";
import {
  BIOMETRIC_SYNC_EVENT,
  isBiometricLockEnabled,
  setUnifiedBiometricLock,
  syncBiometricCredentialMarker,
  emitBiometricSyncEvent,
  requireFatefulActionGate
} from "../fateful-gate.js";

export const SEC_MSG = {
  section: "الأمان والخصوصية",
  lock: "القفل بالبصمة أو الوجه",
  lockSub: "رمز قفل الجهاز بديل آمن دائماً",
  relock: "إعادة القفل تلقائياً",
  relockNow: "فوراً",
  relock1m: "بعد دقيقة",
  relock5m: "بعد 5 دقائق",
  relock15m: "بعد 15 دقيقة",
  recents: "إخفاء معاينة التطبيق في التطبيقات المفتوحة",
  recentsSub: "لا يؤثر على لقطات الكتب المحلية",
  setupDevice: "إعداد قفل الجهاز في أندرويد",
  notEnrolled: "فعّل قفل شاشة في جهازك أولاً",
  lockOn: "فُعّل قفل البصمة",
  lockOff: "أُوقف قفل البصمة",
  lockCancelled: "أُلغي التحقق ولم يتغير قفل البصمة",
  autoDisabled: "أُوقف قفل البصمة لأن قفل الجهاز أُزيل",
  webOnly: "قفل البصمة الأصلي يعمل في تطبيق أندرويد"
};

let ctx = null;
let started = false;
let status = null;
let locked = false;
const pendingAfterUnlock = [];

function enabled() {
  try { return isFeatureEnabled("FEATURE_BIOMETRIC_PRIVACY"); } catch (_) { return false; }
}
function isNative() {
  try { return window.Capacitor?.isNativePlatform?.() === true; } catch (_) { return false; }
}
function publish() {
  if (typeof window !== "undefined") {
    window.__SAAD_SECURITY__ = {
      engine: isNative() ? "biometric_native" : "web_fallback",
      locked, status
    };
  }
}
export function isLocked() { return locked; }
/* Queue work (deep link / file open) until unlock; runs at once if open. */
export function gateAfterUnlock(fn) {
  if (!locked) { fn(); return false; }
  pendingAfterUnlock.push(fn);
  return true;
}
function flushPending() {
  const queue = pendingAfterUnlock.splice(0);
  for (const fn of queue) { try { fn(); } catch (_) {} }
}

async function refreshStatus() {
  status = await NativeAndroidBridge.securityGetStatus().catch(() => null);
  if (status) locked = Boolean(status.isCurrentlyLocked);
  publish();
  return status;
}

function sectionHtml() {
  const s = status || {};
  const relock = Number(s.relockTimeoutSec ?? 60);
  const opt = (sec, label) =>
    `<button type="button" data-relock="${sec}" aria-pressed="${relock === sec}"
      style="min-height:44px;padding:8px 14px;border-radius:999px;border:1px solid ${relock === sec ? "rgba(255,255,255,.35)" : "var(--glass-border,rgba(128,128,128,.35))"};${relock === sec ? "background:linear-gradient(150deg,rgba(196,50,75,.92),rgba(143,29,49,.92));color:#FFF8F4" : "background:transparent;color:inherit"}">${label}</button>`;
  return `
  <section id="saad-security-settings" class="glass-card" style="margin:16px 0;padding:16px;border-radius:22px">
    <h3 style="margin:0 0 12px">${SEC_MSG.section}</h3>
    ${isNative() ? "" : `<p>${SEC_MSG.webOnly}</p>`}
    <label style="display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:48px">
      <span>${SEC_MSG.lock}<br><small>${SEC_MSG.lockSub}</small></span>
      <input type="checkbox" id="saad-sec-lock" ${s.biometricLockEnabled ? "checked" : ""} ${isNative() ? "" : "disabled"} style="width:22px;height:22px;accent-color:#C4324B">
    </label>
    ${s.hardwareStatus === "not_enrolled" || s.hardwareStatus === "no_hardware"
      ? `<p>${SEC_MSG.notEnrolled}</p>
         <button type="button" id="saad-sec-setup" class="btn btn-soft btn-block" style="min-height:48px">${SEC_MSG.setupDevice}</button>` : ""}
    <div id="saad-sec-relock" style="display:${s.biometricLockEnabled ? "block" : "none"}">
      <p style="margin:12px 0 8px">${SEC_MSG.relock}</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${opt(0, SEC_MSG.relockNow)}${opt(60, SEC_MSG.relock1m)}${opt(300, SEC_MSG.relock5m)}${opt(900, SEC_MSG.relock15m)}
      </div>
    </div>
    <label style="display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:48px">
      <span>${SEC_MSG.recents}<br><small>${SEC_MSG.recentsSub}</small></span>
      <input type="checkbox" id="saad-sec-recents" ${s.recentsPrivacyEnabled ? "checked" : ""} ${isNative() ? "" : "disabled"} style="width:22px;height:22px;accent-color:#C4324B">
    </label>
  </section>`;
}

function bindSection(view) {
  view.querySelector("#saad-sec-lock")?.addEventListener("change", async (e) => {
    const input = e.currentTarget;
    const want = input.checked;
    input.disabled = true;
    try {
      const res = await setUnifiedBiometricLock(want, {
        updatePrefs: updatePreferences,
        userLabel: Store.user?.email || "قارئ ص"
      });
      await refreshStatus();
      if (res?.ok) {
        NativeAndroidBridge.triggerHaptic("success").catch(() => {});
        ctx?.showToast?.(res.message || (want ? SEC_MSG.lockOn : SEC_MSG.lockOff), "success");
      } else if (res?.reason === "not_enrolled" || res?.reason === "no_hardware") {
        ctx?.showToast?.(res.message || SEC_MSG.notEnrolled, "warning");
      } else {
        ctx?.showToast?.(res?.message || SEC_MSG.lockCancelled, "warning");
      }
    } finally {
      input.disabled = false;
      rerender(view);
    }
  });
  view.querySelector("#saad-sec-recents")?.addEventListener("change", async (e) => {
    await NativeAndroidBridge.securitySetRecentsPrivacy(e.target.checked).catch(() => null);
    NativeAndroidBridge.triggerHaptic("selection").catch(() => {});
    refreshStatus();
  });
  view.querySelectorAll("[data-relock]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      await NativeAndroidBridge.securitySetRelockTimeout(Number(btn.dataset.relock)).catch(() => null);
      NativeAndroidBridge.triggerHaptic("selection").catch(() => {});
      await refreshStatus();
      rerender(view);
    }));
  view.querySelector("#saad-sec-setup")?.addEventListener("click", () =>
    NativeAndroidBridge.securityOpenDeviceEnrollmentSettings().catch(() => null));
}
function rerender(view) {
  const old = view.querySelector("#saad-security-settings");
  if (!old) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  old.replaceWith(wrap.firstElementChild);
  bindSection(view);
}
function maybeInject() {
  if (!enabled()) return;
  const view = document.getElementById("app-view");
  if (!view || document.getElementById("saad-security-settings")) return;
  if (!String(location.hash || "").includes("settings")) return;
  if (!view.children.length) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  view.appendChild(wrap.firstElementChild);
  bindSection(view);
  refreshStatus().then(() => rerender(view));
}

export const BiometricPrivacy = {
  init(appCtx) {
    if (started || !enabled()) return;
    started = true;
    ctx = appCtx || null;
    publish();
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (!d) return;
      if (d.type === "appLocked") {
        locked = true; publish();
        AppEventBus.emit("security:locked", d);
      } else if (d.type === "appUnlocked") {
        locked = false; publish();
        AppEventBus.emit("security:unlocked", d);
        flushPending();
      } else if (d.type === "biometricAutoDisabled") {
        locked = false; publish();
        syncBiometricCredentialMarker(false, { isNative: isNative() });
        updatePreferences({ appBiometricLock: false }).catch(() => {});
        emitBiometricSyncEvent(false);
        ctx?.showToast?.(SEC_MSG.autoDisabled, "warning");
        refreshStatus();
      }
    });
    if (typeof window !== "undefined") {
      window.addEventListener(BIOMETRIC_SYNC_EVENT, () => {
        refreshStatus().then(() => {
          const view = document.getElementById("app-view");
          if (view) rerender(view);
        });
      });
    }
    refreshStatus().then(() => maybeInject());
    const view = document.getElementById("app-view");
    if (view && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => maybeInject()).observe(view, { childList: true });
    }
    window.addEventListener("hashchange", () => setTimeout(maybeInject, 350));
    if (typeof window !== "undefined") {
      window.SaadBiometricPrivacy = { isLocked, gateAfterUnlock, refreshStatus, isBiometricLockEnabled, setUnifiedBiometricLock, requireFatefulActionGate };
    }
  },
  isLocked, gateAfterUnlock, refreshStatus,
  isBiometricLockEnabled, setUnifiedBiometricLock, requireFatefulActionGate,
  health() {
    return { engine: isNative() ? "biometric_native" : "web_fallback", locked, status };
  }
};
