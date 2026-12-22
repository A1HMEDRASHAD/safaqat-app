/* ============================================================================
 * SAAD — Unified optional biometric toggle & fateful-action security gate
 * Shared by biometric-privacy.js, totp-ui.js, and settings-engine.js.
 * Keeps native Task 11 BiometricPrompt lock and appBiometricLock pref in sync.
 * ========================================================================== */

import { Biometrics, getNativeBridge } from "./native-bridge.js";

const API_BASE = "https://api.safaqatkitabiya.com";
const LOCAL_PREFS_KEY = "saad_local_prefs_v3";
const BIO_CRED_KEY = "saad_bio_cred_v2_app";
export const BIOMETRIC_SYNC_EVENT = "saad:biometric-pref-changed";

const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function readStoredPrefs() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_PREFS_KEY) || "{}") || {};
  } catch (_) {
    return {};
  }
}

function writeStoredBioPref(enabled) {
  try {
    const cur = readStoredPrefs();
    cur.appBiometricLock = Boolean(enabled);
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(cur));
  } catch (_) {}
}

export function syncBiometricCredentialMarker(enabled, { isNative = false, biometrics = Biometrics } = {}) {
  try {
    if (enabled) {
      if (isNative && !biometrics.hasCredential?.("app")) {
        localStorage.setItem(BIO_CRED_KEY, "native_biometric_enabled");
      }
    } else {
      biometrics.removeCredential?.("app");
    }
  } catch (_) {}
}

export function emitBiometricSyncEvent(enabled) {
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(BIOMETRIC_SYNC_EVENT, { detail: { enabled: Boolean(enabled) } }));
    }
    if (typeof window !== "undefined") {
      window.SaadBiometricPrivacy?.refreshStatus?.();
    }
  } catch (_) {}
}

function defaultNativePlugin() {
  const nb = getNativeBridge();
  return nb?.isNative && nb.SaadNative ? nb.SaadNative : null;
}

export async function isBiometricLockEnabled({
  nativePlugin = undefined,
  prefs = null,
  hasCredential = null
} = {}) {
  const plugin = nativePlugin === undefined ? defaultNativePlugin() : nativePlugin;
  if (plugin?.securityGetStatus) {
    try {
      const status = await plugin.securityGetStatus();
      if (status && typeof status.biometricLockEnabled === "boolean") {
        return status.biometricLockEnabled;
      }
    } catch (_) {}
  }
  const effectivePrefs = prefs || readStoredPrefs();
  const checkCred = typeof hasCredential === "function" ? hasCredential : (scope) => Biometrics.hasCredential(scope);
  return Boolean(effectivePrefs?.appBiometricLock && checkCred("app"));
}

export async function setUnifiedBiometricLock(want, {
  nativePlugin = undefined,
  biometrics = Biometrics,
  updatePrefs = null,
  userLabel = "قارئ ص"
} = {}) {
  const next = Boolean(want);
  const plugin = nativePlugin === undefined ? defaultNativePlugin() : nativePlugin;
  const applyPrefs = async (enabled) => {
    writeStoredBioPref(enabled);
    if (typeof updatePrefs === "function") {
      await updatePrefs({ appBiometricLock: enabled });
    }
  };

  if (plugin?.securitySetBiometricLock) {
    const res = await plugin.securitySetBiometricLock({ enabled: next }).catch(() => null);
    if (!res?.success) {
      const reason = res?.reason || "canceled";
      let message;
      if (reason === "not_enrolled" || reason === "no_hardware") {
        message = "فعّل قفل شاشة في جهازك أولاً";
      } else if (reason === "busy") {
        message = "تحقق البصمة مفتوح بالفعل، أكمله أولاً.";
      } else {
        message = next
          ? "أُلغي تفعيل قفل البصمة ولم يتغير شيء."
          : "أُلغي إيقاف قفل البصمة وبقي القفل مفعّلاً.";
      }
      return { ok: false, enabled: !next, reason, message };
    }
    syncBiometricCredentialMarker(next, { isNative: true, biometrics });
    await applyPrefs(next);
    emitBiometricSyncEvent(next);
    return {
      ok: true,
      enabled: next,
      method: "native",
      message: next ? "فُعّل قفل البصمة" : "أُوقف قفل البصمة"
    };
  }

  try {
    if (next) {
      if (!biometrics.hasCredential?.("app")) {
        await biometrics.register("app", userLabel);
      } else {
        await biometrics.authenticate("app", "تأكيد تفعيل السمات الحيوية");
      }
      await applyPrefs(true);
      emitBiometricSyncEvent(true);
      return { ok: true, enabled: true, method: "web", message: "فُعّل قفل البصمة" };
    }

    if (biometrics.hasCredential?.("app")) {
      await biometrics.authenticate("app", "تحقق ببصمتك أو وجهك لإيقاف قفل التطبيق");
    }
    syncBiometricCredentialMarker(false, { isNative: false, biometrics });
    await applyPrefs(false);
    emitBiometricSyncEvent(false);
    return { ok: true, enabled: false, method: "web", message: "أُوقف قفل البصمة" };
  } catch (_) {
    return {
      ok: false,
      enabled: !next,
      reason: "canceled",
      message: next
        ? "أُلغي تفعيل قفل البصمة ولم يتغير شيء."
        : "أُلغي إيقاف قفل البصمة وبقي القفل مفعّلاً."
    };
  }
}

export function resolveFatefulGateMode({
  biometricEnabled = false,
  totpStatus = null,
  totpStatusError = false,
  hasPassword = false,
  hasGoogle = false
} = {}) {
  if (biometricEnabled === true) return "biometric";
  if (totpStatusError || !totpStatus || typeof totpStatus !== "object") return "error";
  if (totpStatus.totpEnabled === true || totpStatus.enabled === true) return "totp";
  if (hasPassword || hasGoogle) return "reauth";
  return "blocked";
}

function formatReauthError(err) {
  const code = err?.code || "";
  if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
    return "كلمة المرور غير صحيحة، أُلغي الإجراء.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "تم إلغاء تأكيد الهوية، أُلغي الإجراء.";
  }
  if (code === "saad/password-required") {
    return "أدخل كلمة المرور الحالية لتأكيد الهوية.";
  }
  return err?.message && /[\u0600-\u06FF]/.test(err.message)
    ? err.message
    : "تعذر تأكيد الهوية، أُلغي الإجراء.";
}

const OVERLAY_CSS = "position:fixed;inset:0;z-index:99999;color:var(--sfq-ink,#211417);overflow-y:auto;-webkit-overflow-scrolling:touch;background:radial-gradient(120% 70% at 50% -10%,rgba(196,50,75,.20),transparent 60%),radial-gradient(90% 55% at 85% 110%,rgba(163,36,58,.14),transparent 65%),var(--sfq-bg,#FBF7F2)";
const CARD_CSS = "max-width:560px;width:100%;margin:0 auto;box-sizing:border-box;padding:calc(24px + var(--safe-top,0px)) 18px calc(32px + var(--safe-bottom,0px));font-family:var(--sfq-font-ui,inherit)";
const GLASS_CSS = "background:var(--glass-bg,rgba(255,255,255,.55));backdrop-filter:blur(22px) saturate(1.5);-webkit-backdrop-filter:blur(22px) saturate(1.5);border:1px solid var(--glass-border,rgba(163,36,58,.22));border-radius:30px;padding:24px 20px;box-shadow:0 22px 50px rgba(33,20,23,.14),inset 0 1px 0 rgba(255,255,255,.5)";
const HERO_CSS = "text-align:center;margin:6px 0 22px";
const MEDALLION_CSS = "width:88px;height:88px;margin:0 auto 16px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 32% 26%,#EC6B7E,#A3243A 58%,#7E1428);box-shadow:0 18px 40px rgba(163,36,58,.42),0 0 0 10px rgba(196,50,75,.10),inset 0 2px 6px rgba(255,255,255,.45)";
const SHIELD_SVG = '<svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#FFF8F4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 2.6v5.2c0 4.6-3 8-7 9.7-4-1.7-7-5.1-7-9.7V5.6L12 3z"/><path d="m9 11.6 2.1 2.1L15.4 9.4"/></svg>';
function gateHero(title, sub) {
  return `<div style="${HERO_CSS}"><div style="${MEDALLION_CSS}">${SHIELD_SVG}</div><h2 style="margin:0 0 8px;font-size:29px;line-height:1.35;color:var(--sfq-ink,#211417);font-family:var(--sfq-font-heading,inherit)">${escHtml(title)}</h2>${sub ? `<p style="margin:0 auto;max-width:420px;color:var(--sfq-text-secondary,#5E4A4F);line-height:1.85;font-size:15.5px">${escHtml(sub)}</p>` : ""}</div>`;
}
const BTN_CSS = "display:block;background:linear-gradient(135deg,#D94F67,#A3243A 55%,#7E1428);color:#FFF8F4;border:0;border-radius:999px;padding:16px 22px;font:inherit;font-weight:800;font-size:16.5px;cursor:pointer;width:100%;box-sizing:border-box;margin-top:14px;text-align:center;box-shadow:0 12px 28px rgba(163,36,58,.35),inset 0 1px 0 rgba(255,255,255,.35)";
const GHOST_CSS = `${BTN_CSS};background:var(--glass-bg,rgba(255,255,255,.55));backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);color:var(--sfq-ink,#211417);border:1px solid var(--glass-border,rgba(163,36,58,.25));box-shadow:0 6px 18px rgba(33,20,23,.08);font-weight:700`;
const INP_CSS = "width:100%;box-sizing:border-box;padding:18px 14px;border-radius:20px;border:1.5px solid var(--glass-border,rgba(163,36,58,.30));background:var(--glass-bg,rgba(255,255,255,.65));backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);color:var(--sfq-ink,#211417);text-align:center;font:inherit;font-size:26px;font-weight:800;letter-spacing:10px;margin:16px 0;box-shadow:inset 0 2px 10px rgba(33,20,23,.06);outline:none";

function createGateOverlay(innerHtml) {
  document.querySelectorAll("[data-fateful-gate-overlay]").forEach((x) => x.remove());
  const wrap = document.createElement("div");
  wrap.setAttribute("data-fateful-gate-overlay", "1");
  wrap.setAttribute("style", OVERLAY_CSS);
  wrap.innerHTML = `<div style="${CARD_CSS}" role="dialog" aria-modal="true">${innerHtml}</div>`;
  document.body.appendChild(wrap);
  return wrap;
}

function defaultPromptTotp({ title, reason, verifyTotpCode, sendEmailCode }) {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve({ ok: false, reason: "no_ui", message: "تعذر فتح نافذة التحقق حالياً." });
      return;
    }
    const o = createGateOverlay(`
      ${gateHero(title || "تأكيد رمز التحقق", reason || "أدخل رمزاً جديداً من تطبيق المصادقة أو كوداً احتياطياً للمتابعة.")}
      <section class="glass-card" style="${GLASS_CSS}">
      <input id="fg-code" inputmode="numeric" autocomplete="one-time-code" style="${INP_CSS}" placeholder="••••••" />
      <p id="fg-err" style="color:#B42318;min-height:1.2em;margin:4px 0 0;text-align:center"></p>
      <button type="button" id="fg-ok" style="${BTN_CSS}">تحقق ومتابعة</button>
      ${sendEmailCode ? `<button type="button" id="fg-mail" style="${GHOST_CSS}">أرسل رمزاً إلى بريدي</button>` : ""}
      <button type="button" id="fg-cancel" style="${GHOST_CSS}">إلغاء</button>
      </section>
    `);
    let settled = false;
    const onKey = (e) => { if (e.key === "Escape") finish({ ok: false, reason: "canceled", message: "أُلغي التحقق، لم يُنفَّذ الإجراء." }); };
    const finish = (res) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      o.remove();
      resolve(res);
    };
    document.addEventListener("keydown", onKey);
    const errEl = o.querySelector("#fg-err");
    const codeInp = o.querySelector("#fg-code");
    const okBtn = o.querySelector("#fg-ok");
    const mailBtn = o.querySelector("#fg-mail");
    o.querySelector("#fg-cancel")?.addEventListener("click", () => finish({ ok: false, reason: "canceled", message: "أُلغي التحقق، لم يُنفَّذ الإجراء." }));
    okBtn?.addEventListener("click", async () => {
      const code = String(codeInp?.value || "").trim();
      if (!code) {
        if (errEl) errEl.textContent = "أدخل رمز التحقق أولاً.";
        return;
      }
      if (okBtn) { okBtn.disabled = true; okBtn.style.opacity = ".6"; }
      try {
        await verifyTotpCode(code);
        finish({ ok: true, code });
      } catch (err) {
        if (errEl) { errEl.style.color = "#B42318"; errEl.textContent = err?.message || "الرمز غير صحيح."; }
        if (okBtn) { okBtn.disabled = false; okBtn.style.opacity = ""; }
      }
    });
    mailBtn?.addEventListener("click", async () => {
      if (mailBtn) { mailBtn.disabled = true; mailBtn.style.opacity = ".6"; }
      try {
        const d = await sendEmailCode();
        if (errEl) { errEl.style.color = "#166534"; errEl.textContent = d?.message || "أُرسل الرمز إلى بريدك."; }
      } catch (err) {
        if (errEl) { errEl.style.color = "#B42318"; errEl.textContent = err?.message || "تعذر إرسال الرمز."; }
      } finally {
        if (mailBtn) { mailBtn.disabled = false; mailBtn.style.opacity = ""; }
      }
    });
  });
}

function defaultPromptReauth({ title, reason, hasPassword, hasGoogle, reauthenticate }) {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve({ ok: false, reason: "no_ui", message: "تعذر فتح نافذة تأكيد الهوية حالياً." });
      return;
    }
    const o = createGateOverlay(`
      ${gateHero(title || "تأكيد الهوية", reason || (hasPassword ? "أدخل كلمة المرور الحالية لتأكيد هويتك قبل تنفيذ هذا الإجراء." : "أكّد هويتك عبر Google قبل تنفيذ هذا الإجراء."))}
      <section class="glass-card" style="${GLASS_CSS}">
      ${hasPassword ? `<input id="fg-pass" type="password" autocomplete="current-password" dir="ltr" style="${INP_CSS};letter-spacing:0;font-size:16px;text-align:start" placeholder="كلمة المرور الحالية" />` : ""}
      <p id="fg-err" style="color:#B42318;min-height:1.2em;margin:4px 0 0;text-align:center"></p>
      <button type="button" id="fg-ok" style="${BTN_CSS}">${hasPassword ? "تأكيد ومتابعة" : "التأكيد عبر Google"}</button>
      <button type="button" id="fg-cancel" style="${GHOST_CSS}">إلغاء</button>
      </section>
    `);
    let settled = false;
    const onKey = (e) => { if (e.key === "Escape") finish({ ok: false, reason: "canceled", message: "أُلغي تأكيد الهوية، لم يُنفَّذ الإجراء." }); };
    const finish = (res) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      o.remove();
      resolve(res);
    };
    document.addEventListener("keydown", onKey);
    const errEl = o.querySelector("#fg-err");
    const passInp = o.querySelector("#fg-pass");
    const okBtn = o.querySelector("#fg-ok");
    o.querySelector("#fg-cancel")?.addEventListener("click", () => finish({ ok: false, reason: "canceled", message: "أُلغي تأكيد الهوية، لم يُنفَّذ الإجراء." }));
    okBtn?.addEventListener("click", async () => {
      const password = String(passInp?.value || "");
      if (hasPassword && !password) {
        if (errEl) errEl.textContent = "أدخل كلمة المرور الحالية أولاً.";
        return;
      }
      if (okBtn) { okBtn.disabled = true; okBtn.style.opacity = ".6"; }
      try {
        await reauthenticate({ password });
        finish({ ok: true, reauthenticated: true });
      } catch (err) {
        if (errEl) errEl.textContent = formatReauthError(err);
        if (okBtn) { okBtn.disabled = false; okBtn.style.opacity = ""; }
      }
    });
  });
}

async function defaultFetchJson(getIdToken, path, body) {
  const token = await getIdToken();
  if (!token) throw new Error("سجّل الدخول أولاً");
  const res = await fetch(API_BASE + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.message || "تعذر التحقق من الرمز");
  }
  return data;
}

export async function requireFatefulActionGate({
  action = "fateful_action",
  title = "تأكيد الهوية",
  reason = "تحقق من هويتك قبل تنفيذ هذا الإجراء الحساس",
  biometricReason = "",
  biometricEnabled = undefined,
  nativePlugin = undefined,
  authenticateBiometric = null,
  user = null,
  getIdToken = null,
  fetchTotpStatus = null,
  verifyTotpCode = null,
  sendEmailCode = null,
  reauthenticate = null,
  presetPassword = "",
  hasPassword = undefined,
  hasGoogle = undefined,
  promptTotpCode = defaultPromptTotp,
  promptReauth = defaultPromptReauth
} = {}) {
  const bioOn = biometricEnabled !== undefined
    ? Boolean(biometricEnabled)
    : await isBiometricLockEnabled({ nativePlugin });

  if (bioOn) {
    const authBio = typeof authenticateBiometric === "function"
      ? authenticateBiometric
      : () => Biometrics.authenticate("app", biometricReason || reason);
    try {
      await authBio();
      return { ok: true, method: "biometric", action };
    } catch (_) {
      return {
        ok: false,
        method: "biometric",
        action,
        reason: "canceled",
        message: "لم يكتمل التحقق بالبصمة، أُلغي الإجراء."
      };
    }
  }

  const tokenFn = typeof getIdToken === "function"
    ? getIdToken
    : () => (user?.getIdToken ? user.getIdToken() : Promise.resolve(null));

  // Always check fresh /totp/status without reusing X-Totp-Session for fateful actions.
  let totpStatus = null;
  let totpStatusError = false;
  try {
    totpStatus = typeof fetchTotpStatus === "function"
      ? await fetchTotpStatus()
      : await defaultFetchJson(tokenFn, "/totp/status");
  } catch (_) {
    totpStatusError = true;
  }

  const providers = (user?.providerData || []).map((p) => p?.providerId).filter(Boolean);
  const effectiveHasPassword = hasPassword !== undefined ? Boolean(hasPassword) : providers.includes("password");
  const effectiveHasGoogle = hasGoogle !== undefined ? Boolean(hasGoogle) : providers.includes("google.com");

  const mode = resolveFatefulGateMode({
    biometricEnabled: false,
    totpStatus,
    totpStatusError,
    hasPassword: effectiveHasPassword,
    hasGoogle: effectiveHasGoogle
  });

  if (mode === "error") {
    return {
      ok: false,
      method: "none",
      action,
      reason: "status_unavailable",
      message: "تعذر التحقق من حالة الأمان، تحقق من اتصالك وحاول مجدداً."
    };
  }

  if (mode === "blocked") {
    return {
      ok: false,
      method: "none",
      action,
      reason: "no_verification_method",
      message: "لا توجد طريقة تحقق آمنة متاحة لهذا الحساب، تعذر تنفيذ الإجراء."
    };
  }

  if (mode === "totp") {
    const verifyFn = typeof verifyTotpCode === "function"
      ? verifyTotpCode
      : (code) => defaultFetchJson(tokenFn, "/totp/verify", { code, remember: false });
    const emailFn = typeof sendEmailCode === "function"
      ? sendEmailCode
      : () => defaultFetchJson(tokenFn, "/totp/email/send", {});
    const res = await promptTotpCode({
      title,
      reason: "أدخل رمزاً جديداً من تطبيق المصادقة أو كوداً احتياطياً للمتابعة.",
      totpStatus,
      verifyTotpCode: verifyFn,
      sendEmailCode: emailFn
    });
    if (!res?.ok) {
      return {
        ok: false,
        method: "totp",
        action,
        reason: res?.reason || "canceled",
        message: res?.message || "أُلغي التحقق، لم يُنفَّذ الإجراء."
      };
    }
    return { ok: true, method: "totp", action, code: res.code || "" };
  }

  // mode === "reauth"
  if (typeof reauthenticate !== "function") {
    return {
      ok: false,
      method: "reauth",
      action,
      reason: "no_reauth_handler",
      message: "لا توجد طريقة تأكيد هوية متاحة لهذا الحساب، تعذر تنفيذ الإجراء."
    };
  }

  if (effectiveHasPassword && presetPassword) {
    try {
      await reauthenticate({ password: presetPassword });
      return { ok: true, method: "reauth", action, reauthenticated: true };
    } catch (err) {
      return {
        ok: false,
        method: "reauth",
        action,
        reason: err?.code || "reauth_failed",
        message: formatReauthError(err)
      };
    }
  }

  const res = await promptReauth({
    title,
    reason,
    hasPassword: effectiveHasPassword,
    hasGoogle: effectiveHasGoogle,
    reauthenticate
  });
  if (!res?.ok) {
    return {
      ok: false,
      method: "reauth",
      action,
      reason: res?.reason || "canceled",
      message: res?.message || "أُلغي تأكيد الهوية، لم يُنفَّذ الإجراء."
    };
  }
  return { ok: true, method: "reauth", action, reauthenticated: true };
}
