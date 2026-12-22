/* ============================================================================
 * منصة «ص» — مركز الإعدادات والحساب والملفات العائلية الكامل (#settings)
 * تعديل الحساب ورفع الصورة عبر الجسر + ملفات نتفليكس العائلية بـ PIN ووضع الأطفال
 * قفل البصمة الحقيقي + إدارة مساحة الجهاز + الدعم والتواصل + فحص التحديثات
 * ========================================================================== */

import {
  auth,
  db,
  collection,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
  APP_VERSION,
  PUBLIC_SITE_URL,
  PRIVACY_POLICY_URL,
  DELETE_ACCOUNT_URL,
  BridgeClient,
  logoutUser,
  deleteCurrentAccount,
  reauthenticateAccountOwner
} from "./firebase-config.js";
import {
  Store,
  LocalVault,
  formatBytes,
  getActiveProfile,
  isKidsModeActive,
  getMaxProfilesAllowed,
  getUserDisplayName,
  getUserAvatarUrl,
  resolveMediaAssetUrl,
  hashPin,
  verifyPin,
  safeHttpUrl,
  switchProfile,
  saveFamilyProfile,
  deleteFamilyProfile,
  updatePreferences,
  updateUserAccountProfile,
  checkUpdateAvailable,
  submitSupportTicket,
  loadInitialCoreData,
  isStrictlyVerifiedAuthor,
  verifiedBadgeHtml,
  subscriptionExpiresAtMs
} from "./core-sync.js";
import {
  MAX_ADDRESSES, normalizeAddress, validateAddress, sortAddresses,
  planDefaultChange, planDelete, canAddAddress,
  addressFullLine, addressTitle, safeMapsUrl, detectCurrentLocation
} from "./address-book.js";
import {
  haptic,
  Biometrics,
  ShareBridge,
  ScreenControl
} from "./native-bridge.js";
import {
  isBiometricLockEnabled,
  requireFatefulActionGate
} from "./fateful-gate.js";
import { isFeatureEnabled } from "./core/feature-flags.js";
import { PreferencesEngine } from "./modules/preferences-engine.js";

const BRIDGE_ORIGIN = String(
  BridgeClient?.baseUrl || "https://api.safaqatkitabiya.com"
).replace(/\/+$/, "");

const PIN_LOCK_STORAGE_KEY = "saad_pin_lock_v1";
const THEME_STORAGE_KEY = "saad_theme_v1";

function readPinLockState(profileId) {
  try {
    const all = JSON.parse(localStorage.getItem(PIN_LOCK_STORAGE_KEY) || "{}") || {};
    return all[profileId] || { attempts: 0, lockedUntilMs: 0 };
  } catch (_) {
    return { attempts: 0, lockedUntilMs: 0 };
  }
}

function writePinLockState(profileId, state) {
  try {
    const all = JSON.parse(localStorage.getItem(PIN_LOCK_STORAGE_KEY) || "{}") || {};
    all[profileId] = state;
    localStorage.setItem(PIN_LOCK_STORAGE_KEY, JSON.stringify(all));
  } catch (_) {}
}

function clearPinLockState(profileId) {
  try {
    const all = JSON.parse(localStorage.getItem(PIN_LOCK_STORAGE_KEY) || "{}") || {};
    delete all[profileId];
    localStorage.setItem(PIN_LOCK_STORAGE_KEY, JSON.stringify(all));
  } catch (_) {}
}

function getCurrentAppTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "auto" || saved === "light" || saved === "dark") return saved;
  } catch (_) {}
  return Store.prefs.appTheme === "light" ? "light" : "dark";
}

function applyAppThemeNow(theme) {
  const mode = theme === "auto" ? "auto" : theme === "light" ? "light" : "dark";
  const next = mode === "auto" ? (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light") : mode;
  document.documentElement.dataset.sfqSurface = "saad";
  document.documentElement.dataset.sfqTheme = next;
  try { localStorage.setItem(THEME_STORAGE_KEY, mode); } catch (_) {}
  const meta = document.querySelector('meta[name="theme-color"]');
  const color = next === "dark" ? "#140E10" : "#C4324B";
  if (meta) meta.setAttribute("content", color);
  ScreenControl.configureStatusBar({ color, darkIcons: false }).catch(() => {});
  window.dispatchEvent(new CustomEvent("saad:theme-changed", { detail: { theme: next, mode } }));
  return mode;
}

/* ============================================================================
 * 1. أدوات مساعدة: ضغط ورفع صورة الحساب عبر الجسر وتنسيق التواريخ
 * ========================================================================== */

function formatExpiryArabic(expiresAt) {
  if (!expiresAt) return "مفتوح";
  const ms =
    typeof expiresAt === "number"
      ? expiresAt
      : typeof expiresAt?.toMillis === "function"
      ? expiresAt.toMillis()
      : Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return "";
  try {
    return new Intl.DateTimeFormat((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG"), {
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(new Date(ms));
  } catch (_) {
    return "";
  }
}

async function compressAvatarFile(file, maxDim = 512) {
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const c = canvas.getContext("2d", { alpha: false });
        c.fillStyle = "#FFFFFF";
        c.fillRect(0, 0, w, h);
        c.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        canvas.toBlob(
          (blob) => {
            if (!blob) reject(new Error("تعذرت معالجة الصورة."));
            else resolve(new File([blob], `avatar_${Date.now()}.jpg`, { type: "image/jpeg" }));
          },
          "image/jpeg",
          0.86
        );
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("تعذرت قراءة ملف الصورة."));
    };
    img.src = url;
  });
}

async function uploadAvatarToBridge(file) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error("يرجى تسجيل الدخول أولاً.");

  const token = await currentUser.getIdToken(true);
  const preparedFile = await compressAvatarFile(file).catch(() => file);
  const formData = new FormData();
  formData.append("file", preparedFile);
  formData.append("folder", "public/avatars");

  const res = await fetch(`${BRIDGE_ORIGIN}/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false || !data.url) {
    throw new Error(data.message || "تعذر رفع الصورة الشخصية حالياً.");
  }
  return { url: data.url, key: data.key || "" };
}

/* ============================================================================
 * 2. شرائح إدارة الحساب والملفات العائلية ورمز PIN والدعم الفني
 * ========================================================================== */

function openEditAccountSheet(ctx, onUpdated) {
  if (!Store.user) {
    ctx.promptLogin("سجّل دخولك لتعديل بيانات حسابك وصورتك الشخصية.");
    return;
  }

  let uploadedUrl = getUserAvatarUrl();
  let uploadedKey = Store.userDoc?.avatarKey || "";

  const slot = ctx.openSheet({
    title: "تعديل بيانات الحساب",
    icon: "user-pen",
    bodyHtml: `
      <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
        <div class="author-avatar-overlap" id="acc-edit-avatar-box" style="margin-top:0;width:82px;height:82px;font-size:1.6rem;">
          ${uploadedUrl ? `<img src="${ctx.escapeHtml(uploadedUrl)}" alt="" />` : `<i data-lucide="user-round"></i>`}
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-sm btn-soft" id="btn-acc-pick-avatar">
            <i data-lucide="camera"></i>
            <span>تغيير الصورة</span>
          </button>
          ${
            uploadedUrl
              ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-acc-clear-avatar">إزالة</button>`
              : ""
          }
        </div>
        <input type="file" id="input-acc-avatar-file" accept="image/*" class="hidden" />
      </div>

      <form id="form-acc-edit" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group">
          <label class="field-label" for="input-acc-name">الاسم الظاهر</label>
          <input
            type="text"
            id="input-acc-name"
            class="field-input"
            value="${ctx.escapeHtml(Store.userDoc?.displayName || Store.user?.displayName || "")}"
            placeholder="اكتب اسمك"
            required
          />
        </div>
        <div class="field-group">
          <label class="field-label">البريد الإلكتروني</label>
          <input type="email" class="field-input" dir="ltr" value="${ctx.escapeHtml(Store.user.email || "")}" disabled />
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="btn-acc-save">
          <i data-lucide="check"></i>
          <span>حفظ التعديلات</span>
        </button>
      </form>
    `
  });

  if (!slot) return;

  const avatarBox = slot.querySelector("#acc-edit-avatar-box");
  const fileInput = slot.querySelector("#input-acc-avatar-file");
  const pickBtn = slot.querySelector("#btn-acc-pick-avatar");

  pickBtn?.addEventListener("click", () => fileInput?.click());

  fileInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    pickBtn.disabled = true;
    pickBtn.querySelector("span").textContent = "جاري الرفع...";
    try {
      const up = await uploadAvatarToBridge(file);
      uploadedUrl = up.url;
      uploadedKey = up.key;
      avatarBox.innerHTML = `<img src="${ctx.escapeHtml(uploadedUrl)}" alt="" />`;
      haptic("success");
      ctx.showToast("تم رفع الصورة بنجاح، اضغط حفظ لتأكيد التغييرات.", "success", 2200);
    } catch (err) {
      ctx.showToast(err?.message || "تعذر رفع الصورة حالياً.", "danger");
    } finally {
      pickBtn.disabled = false;
      pickBtn.querySelector("span").textContent = "تغيير الصورة";
    }
  });

  slot.querySelector("#btn-acc-clear-avatar")?.addEventListener("click", () => {
    uploadedUrl = "";
    uploadedKey = "";
    avatarBox.innerHTML = `<i data-lucide="user-round"></i>`;
    ctx.refreshIcons(avatarBox);
  });

  slot.querySelector("#form-acc-edit")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = slot.querySelector("#input-acc-name").value.trim();
    if (!name) return;
    const btn = slot.querySelector("#btn-acc-save");
    btn.disabled = true;

    try {
      await updateUserAccountProfile({
        displayName: name,
        avatarUrl: uploadedUrl,
        avatarKey: uploadedKey
      });
      haptic("success");
      ctx.closeSheet();
      ctx.showToast("تم تحديث بيانات حسابك بنجاح.", "success");
      onUpdated?.();
    } catch (err) {
      ctx.showToast(err?.message || "تعذر حفظ بيانات الحساب.", "danger");
      btn.disabled = false;
    }
  });
}


function pinPadHtml(id, { optional = false } = {}) {
  const keys = ["1","2","3","4","5","6","7","8","9","","0","back"];
  return `
    <div class="saad-pinpad" data-pinpad="${id}" dir="ltr">
      <div class="saad-pinpad-dots" role="status" aria-label="أرقام الرمز المدخلة">
        ${Array.from({length:4},(_,i)=>`<span data-pin-dot="${i}"></span>`).join("")}
      </div>
      <input type="hidden" id="${id}" value="" />
      <div class="saad-pinpad-grid">
        ${keys.map(k=>k===""?'<span></span>':k==="back"
          ? `<button type="button" class="saad-pinpad-key saad-pinpad-back" data-pin-back aria-label="حذف رقم"><i data-lucide="delete"></i></button>`
          : `<button type="button" class="saad-pinpad-key" data-pin-key="${k}" aria-label="${k}">${k}</button>`).join("")}
      </div>
      ${optional?`<button type="button" class="btn btn-ghost btn-sm" data-pin-clear>مسح الرمز المدخل</button>`:""}
    </div>`;
}
function bindPinPad(slot, id, onChange) {
  const pad = slot?.querySelector(`[data-pinpad="${id}"]`);
  const input = slot?.querySelector(`#${id}`);
  if (!pad || !input) return () => "";
  const render = () => {
    pad.querySelectorAll("[data-pin-dot]").forEach((d,i)=>d.classList.toggle("filled", i<input.value.length));
    onChange?.(input.value);
  };
  pad.querySelectorAll("[data-pin-key]").forEach(btn=>btn.addEventListener("click",()=>{
    if (input.value.length>=4) return;
    input.value += btn.dataset.pinKey; haptic("light"); render();
  }));
  pad.querySelector("[data-pin-back]")?.addEventListener("click",()=>{ input.value=input.value.slice(0,-1); haptic("light"); render(); });
  pad.querySelector("[data-pin-clear]")?.addEventListener("click",()=>{ input.value=""; render(); });
  pad.tabIndex = 0;
  pad.addEventListener("keydown",(e)=>{
    if (/^[0-9]$/.test(e.key) && input.value.length<4) { input.value+=e.key; render(); }
    else if (e.key==="Backspace") { input.value=input.value.slice(0,-1); render(); }
  });
  render();
  return () => input.value;
}
function openPinRecoverySheet(targetProfile, ctx, onVerified) {
  const providers = (Store.user?.providerData || []).map(p=>p?.providerId).filter(Boolean);
  const needsPassword = providers.includes("password");
  const canBiometric = Boolean(Biometrics?.hasCredential?.("app"));
  const slot = ctx.openSheet({
    title: `استعادة رمز ملف «${targetProfile.name}»`, icon: "shield-check",
    bodyHtml: `
      <p style="font-size:.9rem;color:var(--text-secondary);line-height:1.7">
        كما في المنصات العالمية، لا يُكشف الرمز القديم ولا يوجد تجاوز. يثبت مالك الحساب هويته أولاً، ثم يعيّن رمزاً جديداً.
      </p>
      ${!Store.user ? `<p class="saad-pin-recovery-note">هذا ملف ضيف بلا حساب مالك، فلا توجد استعادة آمنة. سجّل دخول مالك الحساب الذي أنشأ الملف ثم حاول مجدداً.</p>` : `
      <div id="pin-recovery-auth" style="display:flex;flex-direction:column;gap:12px;">
        ${canBiometric?`<button type="button" class="btn btn-soft btn-block" id="btn-pin-recovery-bio"><i data-lucide="fingerprint"></i><span>التأكيد ببصمة الجهاز</span></button>`:""}
        ${needsPassword?`<div class="field-group"><label class="field-label" for="input-pin-recovery-password">كلمة مرور مالك الحساب</label>
          <input type="password" id="input-pin-recovery-password" class="field-input" autocomplete="current-password" /></div>`:""}
        <button type="button" class="btn btn-primary btn-block" id="btn-pin-recovery-auth">
          <i data-lucide="shield-check"></i><span>${needsPassword?"تأكيد هوية مالك الحساب":"التأكيد عبر Google"}</span>
        </button>
      </div>
      <form id="form-pin-reset" class="hidden" style="display:flex;flex-direction:column;gap:12px;">
        <label class="field-label">الرمز الجديد (4 أرقام فقط)</label>
        ${pinPadHtml("input-pin-reset")}
        <button type="submit" class="btn btn-primary btn-block" id="btn-pin-reset-save" disabled>
          <i data-lucide="check"></i><span>حفظ الرمز الجديد والدخول</span>
        </button>
      </form>`}
    `
  });
  if (!slot || !Store.user) return;
  const showReset = () => {
    slot.querySelector("#pin-recovery-auth")?.classList.add("hidden");
    const form=slot.querySelector("#form-pin-reset"); form?.classList.remove("hidden");
    bindPinPad(slot,"input-pin-reset",(v)=>{ const b=slot.querySelector("#btn-pin-reset-save"); if(b)b.disabled=v.length!==4; });
    ctx.refreshIcons?.(slot);
  };
  slot.querySelector("#btn-pin-recovery-bio")?.addEventListener("click", async(e)=>{
    const btn = e.currentTarget;
    btn.disabled=true;
    try { await Biometrics.authenticate("app","تأكيد مالك الحساب لاستعادة رمز الملف"); showReset(); }
    catch(_) { ctx.showToast("لم يكتمل تأكيد البصمة، لم يتغير الرمز.","danger"); btn.disabled=false; }
  });
  slot.querySelector("#btn-pin-recovery-auth")?.addEventListener("click", async(e)=>{
    const btn = e.currentTarget;
    btn.disabled=true;
    try {
      await reauthenticateAccountOwner({password: slot.querySelector("#input-pin-recovery-password")?.value || ""});
      showReset();
    } catch(err) { ctx.showToast(err?.message || "تعذر تأكيد هوية مالك الحساب.","danger"); btn.disabled=false; }
  });
  slot.querySelector("#form-pin-reset")?.addEventListener("submit", async(e)=>{
    e.preventDefault();
    const pin=slot.querySelector("#input-pin-reset").value;
    if (pin.length!==4) return;
    const btn=slot.querySelector("#btn-pin-reset-save"); btn.disabled=true;
    try {
      await saveFamilyProfile({id:targetProfile.id,name:targetProfile.name,pin});
      clearPinLockState(targetProfile.id);
      haptic("success"); ctx.closeSheet();
      ctx.showToast("تم تعيين رمز جديد للملف.","success");
      onVerified?.();
    } catch(err) { ctx.showToast(err?.message||"تعذر حفظ الرمز الجديد.","danger"); btn.disabled=false; }
  });
}

function openPinVerifySheet(targetProfile, ctx, onVerified) {
  const slot = ctx.openSheet({
    title: `فتح ملف «${targetProfile.name}»`,
    icon: "lock",
    bodyHtml: `
      <p style="font-size:0.88rem;color:var(--text-secondary);">
        هذا الملف محمي برمز سري خاص. أدخل رمز PIN للمتابعة.
      </p>
      <form id="form-verify-profile-pin" style="display:flex;flex-direction:column;gap:12px;">
        <label class="field-label">الرمز السري (PIN)</label>
        ${pinPadHtml("input-verify-pin")}
        <button type="submit" class="btn btn-primary btn-block" id="btn-verify-pin" disabled>
          <i data-lucide="unlock"></i>
          <span>تأكيد والدخول للملف</span>
        </button>
        <button type="button" class="btn btn-ghost btn-block" id="btn-forgot-pin">نسيت الرمز؟</button>
      </form>
    `
  });

  bindPinPad(slot, "input-verify-pin", (v)=>{ const b=slot?.querySelector("#btn-verify-pin"); if(b)b.disabled=v.length!==4; });
  slot?.querySelector("#btn-forgot-pin")?.addEventListener("click",()=>openPinRecoverySheet(targetProfile,ctx,onVerified));
  slot?.querySelector("#form-verify-profile-pin")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const lock = readPinLockState(targetProfile.id);
    if (lock.lockedUntilMs && Date.now() < lock.lockedUntilMs) {
      const waitSec = Math.max(1, Math.ceil((lock.lockedUntilMs - Date.now()) / 1000));
      haptic("warning");
      ctx.showToast(`محاولات خاطئة متكررة. حاول مجدداً بعد ${waitSec} ثانية.`, "danger", 3200);
      return;
    }

    const entered = slot.querySelector("#input-verify-pin").value.trim();
    let check;
    try {
      check = await verifyPin(entered, targetProfile.pinHash);
    } catch (_) {
      ctx.showToast("تعذر التحقق من الرمز حالياً، حاول مجدداً.", "danger");
      return;
    }
    if (!check.ok) {
      const attempts = (lock.attempts || 0) + 1;
      let lockedUntilMs = 0;
      if (attempts >= 15) lockedUntilMs = Date.now() + 5 * 60 * 1000;
      else if (attempts >= 10) lockedUntilMs = Date.now() + 2 * 60 * 1000;
      else if (attempts >= 5) lockedUntilMs = Date.now() + 30 * 1000;
      writePinLockState(targetProfile.id, { attempts, lockedUntilMs });
      haptic("warning");
      if (lockedUntilMs) {
        const waitSec = Math.ceil((lockedUntilMs - Date.now()) / 1000);
        ctx.showToast(`تم قفل إدخال الرمز مؤقتاً لمدة ${waitSec} ثانية لحماية الملف.`, "danger", 3800);
      } else {
        ctx.showToast(`الرمز السري غير صحيح (${attempts}/5). حاول مرة أخرى.`, "danger");
      }
      const pinInput=slot.querySelector("#input-verify-pin"); pinInput.value="";
      slot.querySelectorAll("[data-pin-dot]").forEach(d=>d.classList.remove("filled"));
      const vb=slot.querySelector("#btn-verify-pin"); if(vb)vb.disabled=true;
      return;
    }
    clearPinLockState(targetProfile.id);
    if (check.needsUpgrade) {
      saveFamilyProfile({ id: targetProfile.id, name: targetProfile.name, pin: entered }).catch(() => {});
    }
    haptic("success");
    ctx.closeSheet();
    onVerified?.();
  });
}

function openFamilyProfileEditorSheet(ctx, onChanged, existingProfile = null) {
  const isEdit = Boolean(existingProfile);
  const isMain = Boolean(existingProfile?.isDefault);
  const hasPin = Boolean(existingProfile?.pinHash);
  let kidsToggle = Boolean(existingProfile?.isKids);
  let profileAvatar = existingProfile?.avatar || "";

  const slot = ctx.openSheet({
    title: isEdit ? `إعدادات ملف «${existingProfile.name}»` : "إنشاء ملف عائلي جديد",
    icon: "users",
    bodyHtml: `
      <form id="form-family-profile" style="display:flex;flex-direction:column;gap:14px;">
        <div class="field-group">
          <label class="field-label" for="fp-name">اسم الملف</label>
          <input
            type="text"
            id="fp-name"
            class="field-input"
            placeholder="مثلاً: عبدالله، مكتبة الأطفال..."
            value="${ctx.escapeHtml(existingProfile?.name || "")}"
            required
          />
        </div>

        ${
          !isMain
            ? `
          <div class="reader-control-row" style="background:var(--bg-paper);">
            <div>
              <div class="reader-control-label">وضع الأطفال الآمن</div>
              <small style="font-size:0.75rem;color:var(--text-muted);">يعرض كتب الأطفال فقط ويُخفي البودكاست وتفاعل الكبار</small>
            </div>
            <button type="button" class="saad-switch ${kidsToggle ? "on" : ""}" id="sw-fp-kids" aria-label="وضع الأطفال"></button>
          </div>
        `
            : ""
        }

        <div class="field-group">
          <label class="field-label">صورة الملف</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-sm btn-soft" id="btn-fp-avatar"><i data-lucide="image"></i><span>${profileAvatar ? "تغيير الصورة" : "إضافة صورة"}</span></button>
            <input type="file" id="input-fp-avatar" accept="image/*" class="hidden" />
          </div>
          <small style="font-size:0.75rem;color:var(--text-muted);">لكل ملف صورته وذاكرته وذوقه.</small>
        </div>

        <div class="field-group">
          <label class="field-label" for="fp-pin">
            ${hasPin ? "تغيير رمز PIN (اتركه فارغاً للإبقاء على الحالي)" : "رمز حماية PIN (اختياري — 4 أرقام فقط)"}
          </label>
          ${pinPadHtml("fp-pin", { optional: true })}
          <small style="font-size:0.75rem;color:var(--text-muted);">${hasPin ? "اترك اللوحة فارغة للإبقاء على الرمز الحالي." : "اختر 4 أرقام فقط، أو اتركها فارغة بلا رمز."}</small>
        </div>

        ${
          hasPin
            ? `
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:0.84rem;color:var(--text-secondary);cursor:pointer;">
            <input type="checkbox" id="chk-fp-remove-pin" />
            <span>إزالة رمز الحماية (PIN) من هذا الملف</span>
          </label>
        `
            : ""
        }

        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="submit" class="btn btn-primary" style="flex:1;" id="btn-fp-save">
            <i data-lucide="check"></i>
            <span>${isEdit ? "حفظ التعديلات" : "إنشاء الملف"}</span>
          </button>
          ${
            isEdit && !isMain
              ? `
            <button type="button" class="btn btn-danger-soft" id="btn-fp-delete">
              <i data-lucide="trash-2"></i>
              <span>حذف الملف</span>
            </button>
          `
              : ""
          }
        </div>
      </form>
    `
  });

  if (!slot) return;

  bindPinPad(slot, "fp-pin");
  slot.querySelector("#sw-fp-kids")?.addEventListener("click", (e) => {
    kidsToggle = !kidsToggle;
    e.currentTarget.classList.toggle("on", kidsToggle);
    haptic("light");
  });

  slot.querySelector("#btn-fp-avatar")?.addEventListener("click", () => slot.querySelector("#input-fp-avatar")?.click());
  slot.querySelector("#input-fp-avatar")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const up = await uploadAvatarToBridge(file);
      profileAvatar = up.url;
      ctx.showToast("تم رفع صورة الملف، احفظ لتثبيتها.", "success");
    } catch (err) { ctx.showToast(err?.message || "تعذر رفع الصورة.", "danger"); }
  });

  slot.querySelector("#form-family-profile")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = slot.querySelector("#fp-name").value.trim();
    const rawPin = slot.querySelector("#fp-pin").value.trim();
    const removePin = Boolean(slot.querySelector("#chk-fp-remove-pin")?.checked);

    if (rawPin && rawPin.length < 4) {
      ctx.showToast("يرجى اختيار رمز PIN من 4 أرقام فقط.", "warning");
      return;
    }

    let pinParam = null;
    if (removePin) pinParam = "";
    else if (rawPin) pinParam = rawPin;

    const btn = slot.querySelector("#btn-fp-save");
    btn.disabled = true;

    try {
      const saved = await saveFamilyProfile({
        id: existingProfile?.id || "",
        name,
        avatar: profileAvatar,
        isKids: isMain ? false : kidsToggle,
        pin: pinParam
      });
      haptic("success");
      ctx.closeSheet();
      ctx.showToast(isEdit ? "تم تحديث إعدادات الملف." : `تم إنشاء ملف «${saved.name}» بنجاح.`, "success");
      onChanged?.();
    } catch (err) {
      ctx.showToast(err?.message || "تعذر حفظ الملف.", "danger");
      btn.disabled = false;
    }
  });

  slot.querySelector("#btn-fp-delete")?.addEventListener("click", async () => {
    const ok = await ctx.confirmAction({
      title: "حذف الملف الشخصي",
      message: `هل أنت متأكد من حذف ملف «${existingProfile.name}» نهائياً؟\nسيتم مسح الكتب المحلية والمحفوظات المعزولة الخاصة بهذا الملف من هذا الجهاز.`,
      confirmLabel: "نعم، احذف الملف",
      cancelLabel: "إلغاء",
      danger: true,
      icon: "trash-2"
    });
    if (!ok) return;

    try {
      await deleteFamilyProfile(existingProfile.id);
      ctx.closeSheet();
      ctx.showToast("تم حذف الملف الشخصي.", "default");
      onChanged?.();
    } catch (err) {
      ctx.showToast(err?.message || "تعذر حذف الملف.", "danger");
    }
  });
}

function openSupportSheet(ctx) {
  if (!Store.user) {
    ctx.promptLogin("سجّل دخولك لتتمكن من إرسال رسالتك ومتابعة رد إدارة دار صفقات كتابية.");
    return;
  }

  const slot = ctx.openSheet({
    title: "التواصل مع إدارة دار صفقات كتابية",
    icon: "message-square-heart",
    bodyHtml: `
      <form id="form-saad-support" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group">
          <label class="field-label" for="sup-cat">موضوع الرسالة</label>
          <select id="sup-cat" class="field-select">
            <option value="general">استفسار عام</option>
            <option value="subscription">استفسار حول الاشتراك</option>
            <option value="bug">الإبلاغ عن مشكلة تقنية</option>
            <option value="suggestion">اقتراح ميزة جديدة</option>
            <option value="author_request">انضمام كاتب أو ربط حساب مؤلف</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="sup-subject">عنوان مختصر</label>
          <input type="text" id="sup-subject" class="field-input" placeholder="اكتب عنوان رسالتك..." required />
        </div>
        <div class="field-group">
          <label class="field-label" for="sup-message">التفاصيل</label>
          <textarea id="sup-message" class="field-textarea" style="min-height:110px;" placeholder="اشرح طلبك أو ملاحظتك بوضوح..." required></textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="btn-sup-send">
          <i data-lucide="send"></i>
          <span>إرسال إلى الإدارة</span>
        </button>
      </form>
    `
  });

  slot?.querySelector("#form-saad-support")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = slot.querySelector("#btn-sup-send");
    btn.disabled = true;
    try {
      await submitSupportTicket({
        category: slot.querySelector("#sup-cat").value,
        subject: slot.querySelector("#sup-subject").value.trim(),
        message: slot.querySelector("#sup-message").value.trim()
      });
      haptic("success");
      ctx.closeSheet();
      ctx.showToast("وصلت رسالتك إلى فريق دار صفقات كتابية، شكراً لتواصلك.", "success");
    } catch (err) {
      ctx.showToast(err?.message || "تعذر إرسال الرسالة حالياً.", "danger");
      btn.disabled = false;
    }
  });
}

/* ============================================================================
 * حذف الحساب نهائياً من داخل التطبيق + رابط صفحة الحذف على الويب
 * ========================================================================== */
function openDeleteAccountSheet(ctx) {
  if (!Store.user) {
    ctx.promptLogin("سجّل دخولك أولاً لحذف حسابك.");
    return;
  }
  const providerIds = (auth.currentUser?.providerData || [])
    .map((p) => p?.providerId)
    .filter(Boolean);
  const needsPassword = providerIds.includes("password");
  // إجراء حساس: تحقق قوي أنه صاحب الحساب حتى لو الهاتف مفتوح بيد غيره.
  const bioEnabled = Boolean(Store.prefs?.appBiometricLock && Biometrics.hasCredential("app"));

  const slot = ctx.openSheet({
    title: "حذف الحساب نهائياً",
    icon: "user-x",
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:12px;line-height:1.85;font-size:0.92rem;color:var(--text-secondary);">
        <p>
          سيُحذف حسابك في «SAAD | صفقات كتابية» نهائياً ولا يمكن التراجع:
          ملفاتك العائلية، تقدم القراءة، ملاحظاتك، اشتراكات البودكاست وتقدمها،
          تقييماتك وتعليقاتك، واشتراك عضويتك المرتبط بهذا الحساب.
        </p>
        <p>
          قد يلزم الاحتفاظ بسجلات الطلبات والفواتير في نظام المتجر للمدة التي
          يفرضها القانون، كما هو موضّح في
          <a href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener">سياسة الخصوصية</a>.
          ويمكنك أيضاً طلب الحذف من
          <a href="${DELETE_ACCOUNT_URL}" target="_blank" rel="noopener">صفحة حذف الحساب على موقعنا</a>
          دون تثبيت التطبيق.
        </p>
        <form id="form-delete-account" style="display:flex;flex-direction:column;gap:12px;">
          <p id="delete-gate-hint">${
            bioEnabled
              ? `لحمايتك سنطلب بصمتك أو وجهك أولاً، ثم تأكيد هويتك ${needsPassword ? "بكلمة المرور" : "عبر Google"}، قبل الحذف.`
              : `لحمايتك سنطلب تأكيد هويتك ${needsPassword ? "بكلمة المرور" : "عبر Google"} أو رمز التحقق بخطوتين قبل الحذف.`
          }</p>
          ${
            needsPassword
              ? `
          <div class="field-group">
            <label class="field-label" for="input-delete-password">كلمة المرور الحالية للتأكيد</label>
            <input type="password" id="input-delete-password" class="field-input" dir="ltr"
              autocomplete="current-password" required />
          </div>`
              : ""
          }
          <div class="field-group">
            <label class="field-label" for="input-delete-confirm">اكتب «حذف» للتأكيد</label>
            <input type="text" id="input-delete-confirm" class="field-input" autocomplete="off" required />
          </div>
          <button type="submit" class="btn btn-primary btn-block" id="btn-delete-account-confirm" disabled>
            <i data-lucide="trash-2"></i>
            <span>حذف حسابي وبياناتي نهائياً</span>
          </button>
          <button type="button" class="btn btn-ghost btn-block" id="btn-delete-account-cancel">
            <span>إلغاء والاحتفاظ بحسابي</span>
          </button>
        </form>
      </div>
    `
  });
  if (!slot) return;
  ctx.refreshIcons?.(slot);

  isBiometricLockEnabled({ prefs: Store.prefs, hasCredential: (sc) => Biometrics.hasCredential(sc) })
    .then((enabled) => {
      const hint = slot.querySelector("#delete-gate-hint");
      if (!hint || !hint.isConnected) return;
      hint.textContent = enabled
        ? `لحمايتك سنطلب بصمتك أو وجهك أولاً، ثم تأكيد هويتك ${needsPassword ? "بكلمة المرور" : "عبر Google"}، قبل الحذف.`
        : `لحمايتك سنطلب تأكيد هويتك ${needsPassword ? "بكلمة المرور" : "عبر Google"} أو رمز التحقق بخطوتين قبل الحذف.`;
    })
    .catch(() => {});

  const confirmInput = slot.querySelector("#input-delete-confirm");
  const submitBtn = slot.querySelector("#btn-delete-account-confirm");
  confirmInput?.addEventListener("input", () => {
    submitBtn.disabled = confirmInput.value.trim() !== "حذف";
  });
  slot.querySelector("#btn-delete-account-cancel")?.addEventListener("click", () => ctx.closeSheet());

  slot.querySelector("#form-delete-account")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (confirmInput.value.trim() !== "حذف") return;
    submitBtn.disabled = true;
    try {
      const enteredPassword = slot.querySelector("#input-delete-password")?.value || "";
      const gateRes = await requireFatefulActionGate({
        action: "delete_account",
        title: "تأكيد الهوية لحذف الحساب",
        reason: "تحقق من هويتك قبل حذف حسابك نهائياً.",
        biometricReason: "تحقق ببصمتك أو وجهك لتأكيد حذف حسابك نهائياً",
        authenticateBiometric: () => Biometrics.authenticate("app", "تحقق ببصمتك أو وجهك لتأكيد حذف حسابك نهائياً"),
        user: auth.currentUser,
        reauthenticate: (opts) => reauthenticateAccountOwner(opts),
        presetPassword: enteredPassword
      });
      if (!gateRes?.ok) {
        ctx.showToast(gateRes?.message || "أُلغي تأكيد الهوية، لم يُحذف الحساب.", "danger", 4400);
        submitBtn.disabled = confirmInput.value.trim() !== "حذف";
        return;
      }
      await deleteCurrentAccount({
        password: enteredPassword,
        alreadyReauthenticated: gateRes.method === "reauth" && gateRes.reauthenticated === true
      });
      // تنظيف آثار الحساب المحلية وخزنة الكتب/الحلقات السحابية (لا يمس ملفات المستخدم المحلية).
      await LocalVault.clearCloudVaultData().catch(() => {});
      try {
        [
          "saad_active_profile_v3",
          "saad_guest_state_v3",
          "saad_core_cache_v3",
          "saad_local_prefs_v3",
          "saad_theme_v1",
          "saad_pin_lock_v1",
          "safaqat_assistant_consent_v1",
          "safaqat_assistant_persona_v1",
          "safaqat_assistant_prefs_v1"
        ].forEach((k) => localStorage.removeItem(k));
        Object.keys(localStorage)
          .filter((k) => k.startsWith("saad_bio_cred_v2_") || k.startsWith("saad_profile_brain_") || k.startsWith("safaqat_assistant_"))
          .forEach((k) => localStorage.removeItem(k));
      } catch (_) {}
      haptic("success");
      ctx.closeSheet();
      ctx.showToast("تم حذف حسابك وبياناتك نهائياً. شكراً لوقتك معنا.", "success", 4200);
      ctx.navigate("discover", { replace: true });
    } catch (err) {
      const code = err?.code || "";
      const msg =
        code === "auth/wrong-password" || code === "auth/invalid-credential"
          ? "كلمة المرور غير صحيحة، لم يُحذف الحساب."
          : code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request"
          ? "تم إلغاء تأكيد الهوية، لم يُحذف الحساب."
          : code === "auth/requires-recent-login" || code === "REAUTH_REQUIRED"
          ? "يلزم تأكيد هويتك من جديد ثم إعادة محاولة الحذف."
          : err?.message || "تعذر حذف الحساب حالياً، حاول مجدداً.";
      ctx.showToast(msg, "danger", 4600);
      submitBtn.disabled = confirmInput.value.trim() !== "حذف";
    }
  });
}

/* ============================================================================
 * 3. الشاشة الرئيسية لمركز الإعدادات والحساب (#settings)
 * ========================================================================== */


/* فئات الإعدادات: كل متعلق ببعضه في مكان واحد، صف فئة يفتح لوحته */
function isMainProfile(prof) { return Boolean(prof && (prof.isDefault === true || Store.profiles[0]?.id === prof.id)); }
function organizeSettingsCategories(container, activeProfile) {
  const owner = isMainProfile(activeProfile);
  const kids = Boolean(activeProfile?.isKids);
  container.dataset.profileRole = kids ? "kids" : "owner"; // الحساب المسجل مالك إعداداته كلها؛ الأطفال فقط مقيدون
  try { localStorage.setItem("saad_profile_role", container.dataset.profileRole); } catch {}
  const stack = container.querySelector(".page-stack");
  if (!stack || stack.dataset.categorized) return;
  stack.dataset.categorized = "1";
  const byTitle = (t) => [...stack.querySelectorAll(":scope > section")].find((el) => el.querySelector(".section-title")?.textContent.includes(t));
  const account = stack.querySelector(":scope > section.glass-card");
  // الإحصائيات والشعلة والأهداف في صفحتها الخاصة (#stats) لا في الحساب — قرار أحمد
  const list = stack.querySelector(":scope > .settings-list");
  const rows = list ? [...list.querySelectorAll(":scope > .settings-row")] : [];
  const rowById = (id) => rows.find((r) => r.id === id);
  const rowByPage = (pg) => rows.find((r) => r.dataset.setPage === pg);
  const slot = (id) => { const d = document.createElement("div"); d.id = id; return d; };
  const cats = [
    ["profiles", "users", "الملفات العائلية", "ملفات معزولة لكل فرد وأطفال", [byTitle("الملفات الشخصية")]],
    ["security", "shield-check", "تسجيل الدخول والأمان", "الأجهزة، السمات الحيوية، التحقق بخطوتين وكلمة السر", [container.querySelector("#set-devices-section"), byTitle("تجربة القراءة"), slot("set-security-slot")]],
    ["appearance", "palette", "المظهر واللغة", "الثيم ولغة الواجهة", [byTitle("المظهر"), slot("set-lang-slot")]],
    ...(isFeatureEnabled("FEATURE_OPTIONAL_PREFS")
      ? [["recommendations", "sparkles", PreferencesEngine.tr("prefs.section"), PreferencesEngine.tr("prefs.section_sub"), [slot("set-prefs-slot")]]]
      : []),
    ["addresses", "map-pin", "عناوين الشحن", "عناوينك المحفوظة وموقعك", [container.querySelector("#set-addresses-section")]],
    ["storage", "hard-drive", "مساحة الجهاز والتنزيلات", "الكتب والحلقات المحفوظة دون إنترنت", [byTitle("مساحة جهازك")]],
    ["support", "message-square-heart", "الدعم والتحديثات والمشاركة", "تواصل، تحديثات، مشاركة التطبيق", [rowById("btn-set-support"), rowById("btn-set-check-update"), rowById("btn-set-share-app")]],
    ["about", "info", "عن الدار والسياسات", "عن صفقات، الخصوصية، الشروط", [rowByPage("about"), rowByPage("privacy"), rowByPage("terms"), ...rows.filter((r) => r.tagName === "A")]],
  ];
  const catList = document.createElement("section");
  catList.className = "settings-list set-cat-list";
  catList.setAttribute("aria-label", "فئات الإعدادات");
  const panels = [];
  const allowed = kids ? new Set(["profiles", "appearance", "about"]) : null; // كل الفئات ظاهرة: الأمان/2FA، العناوين، المساحة، الدعم، عن الدار والسياسات
  for (const [id, icon, title, sub, nodes] of cats) {
    if (allowed && !allowed.has(id)) { nodes.forEach((n) => n?.remove?.()); continue; }
    const items = nodes.filter(Boolean);
    if (!items.length) continue;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "settings-row set-cat-row";
    btn.dataset.cat = id; btn.setAttribute("aria-expanded", "true");
    btn.innerHTML = `<div class="settings-row-main"><span class="settings-row-icon"><i data-lucide="${icon}"></i></span><div class="settings-row-text"><strong>${title}</strong><small>${sub}</small></div></div><i data-lucide="chevron-left" class="set-cat-chevron"></i>`;
    const panel = document.createElement("div");
    panel.className = "set-cat-panel"; panel.id = `set-cat-${id}`; panel.hidden = false; // مفتوحة افتراضياً حتى لا تختفي أي صفحة إعدادات
    items.forEach((n) => panel.appendChild(n));
    if (id === "security") {
      const sec = document.createElement("button");
      sec.type = "button"; sec.className = "settings-row"; sec.id = "btn-set-security-panel";
      sec.innerHTML = `<div class="settings-row-main"><span class="settings-row-icon"><i data-lucide="key-round"></i></span><div class="settings-row-text"><strong>الإعدادات والأمان</strong><small>السمات الحيوية، تطبيق المصادقة، كلمة السر والبريد</small></div></div><i data-lucide="chevron-left" style="color:var(--text-muted);"></i>`;
      sec.addEventListener("click", () => { if (window.SaadSecurityPanel) window.SaadSecurityPanel(); else location.hash = "security"; });
      panel.querySelector("#set-security-slot")?.appendChild(sec);
    }
    btn.addEventListener("click", () => {
      const open = panel.hidden;
      panels.forEach((x) => { x.hidden = true; });
      catList.querySelectorAll(".set-cat-row").forEach((x) => x.setAttribute("aria-expanded", "false"));
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      if (open) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    catList.append(btn, panel); panels.push(panel);
  }
  if (kids) {
    ["#btn-set-edit-account", "#btn-set-author-portal", "#btn-set-delete-account", "#btn-set-logout", "#btn-add-family-profile"].forEach((q) => container.querySelector(q)?.remove());
    container.querySelectorAll("[data-edit-profile]").forEach((el) => el.remove());
    const note = document.createElement("p");
    note.className = "set-profile-note";
    note.textContent = "أنت في ملف أطفال: تتحكم بإعدادات ملفك فقط، وإعدادات الحساب والأمان للمالك الرئيسي.";
    catList.before(note);
  }
  account?.after(catList);
  if (list && !list.children.length) list.remove();
}

export async function renderSettings(container, ctx, params, opts = {}) {
  const isMe = opts?.me === true;
  const user = Store.user;
  const activeProfile = getActiveProfile();
  const maxProfiles = getMaxProfilesAllowed();
  const avatar = getUserAvatarUrl();
  const updateInfo = checkUpdateAvailable();
  const storage = await LocalVault.getStorageUsage().catch(() => ({
    localCount: 0,
    cloudCount: 0,
    episodeCount: 0,
    localBytes: 0,
    cloudBytes: 0,
    episodeBytes: 0,
    totalBytes: 0
  }));

  const bioSupported = Biometrics?.isSupported ? await Biometrics.isSupported().catch(() => false) : false;
  const bioEnabled = Boolean(Store.prefs.appBiometricLock && Biometrics.hasCredential("app"));
  const canAuthorPortal = Boolean(Store.roles.isAuthor || Store.roles.isAdmin || Store.roles.isDeveloper);

  const totalBar = Math.max(1, storage.totalBytes);
  const pctLocal = Math.round((storage.localBytes / totalBar) * 100);
  const pctCloud = Math.round((storage.cloudBytes / totalBar) * 100);
  const pctPod = Math.max(0, 100 - pctLocal - pctCloud);

  const subExpiryTxt = Store.subscription?.expiresAt ? formatExpiryArabic(Store.subscription.expiresAt) : "";
  const subExpMs = subscriptionExpiresAtMs();
  const subDaysLeft = subExpMs ? Math.max(0, Math.ceil((subExpMs - Date.now()) / 86400000)) : null;
  const subExpiringSoon = subDaysLeft !== null && subDaysLeft <= 7;
  const subDoc = Store.subscription || null;
  const pkgDoc = Store.packageLimits || null;
  const privilegedAccess = Boolean(Store.roles.isDeveloper || Store.roles.isAdmin || Store.roles.isStaff);
  const packageDisplayName = pkgDoc?.name || subDoc?.packageName || (privilegedAccess ? "وصول كامل — إدارة الدار" : "عضوية مجانية");
  const packageStartedTxt = subDoc ? formatExpiryArabic(subDoc.createdAt || subDoc.activatedAt || subDoc.purchasedAt || "") : "";

  const refreshSettings = () => renderSettings(container, ctx, params, opts);

  container.innerHTML = `
    <div class="page-stack">
      <div class="section-head" style="margin-bottom:0;">
        <div class="section-title-group">
          <i data-lucide="${isMe ? "user-round" : "settings-2"}" class="section-title-icon"></i>
          <h1 class="section-title">${isMe ? "أنا" : "الحساب والإعدادات"}</h1>
        </div>
        ${isMe ? "" : `<button type="button" class="icon-btn" id="btn-set-back" aria-label="رجوع">
          <i data-lucide="arrow-right"></i>
        </button>`}
      </div>

      ${
        updateInfo.hasUpdate && updateInfo.latest
          ? (() => {
              const latestVer = updateInfo.latest.versionName || updateInfo.latest.version || updateInfo.latest.tag || "";
              const latestNotes = updateInfo.latest.changelog || updateInfo.latest.notes || "تحسينات جديدة في الأداء واستقرار القارئ والبودكاست.";
              const safeApk = safeHttpUrl(updateInfo.latest.apkUrl || updateInfo.latest.downloadUrl || "");
              return `
        <section class="update-alert-card">
          <div style="min-width:0;flex:1;">
            <strong style="font-size:0.94rem;color:var(--sfq-brand,var(--crimson-deep));display:flex;align-items:center;gap:6px;">
              <i data-lucide="sparkles" style="width:16px;height:16px;"></i>
              <span>يتوفر إصدار جديد (<span class="sfq-num">${ctx.escapeHtml(latestVer)}</span>)</span>
            </strong>
            <small style="display:block;color:var(--text-secondary);font-size:0.8rem;margin-top:2px;">
              ${ctx.escapeHtml(latestNotes)}
            </small>
          </div>
          ${
            safeApk
              ? `
            <a
              href="${ctx.escapeHtml(safeApk)}"
              target="_blank"
              rel="noopener"
              class="btn btn-primary btn-sm"
            >
              <i data-lucide="download"></i>
              <span>تحديث الآن</span>
            </a>
          `
              : ""
          }
        </section>
      `;
            })()
          : ""
      }

      <!-- بطاقة الحساب والعضوية -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;align-items:center;gap:14px;">
          <div class="author-avatar-overlap" style="margin-top:0;width:66px;height:66px;font-size:1.35rem;">
            ${avatar ? `<img src="${ctx.escapeHtml(avatar)}" alt="" />` : `<i data-lucide="user-round"></i>`}
          </div>
          <div style="flex:1;min-width:0;">
            <h2 style="font-size:1.1rem;display:flex;align-items:center;gap:6px;" class="dir-auto"><span>${ctx.escapeHtml(getUserDisplayName())}</span>${isStrictlyVerifiedAuthor(Store.roles.authorProfile) ? verifiedBadgeHtml() : ""}</h2>
            <p style="font-size:0.82rem;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;">
              ${user ? ctx.escapeHtml(user.email) : "تتصفح حالياً كضيف (البيانات محلية على هذا الجهاز)"}
            </p>
            <div class="acct-pills">
              ${
                Store.isVip
                  ? `<button type="button" class="stat-pill" id="btn-acct-subscription"><i data-lucide="crown" style="width:14px;height:14px;"></i><span>اشتراك مميز نشط${subDaysLeft !== null ? ` • باقي لك ${subDaysLeft} يوم` : ""}${subExpiryTxt ? ` • حتى ${subExpiryTxt}` : ""}${subExpiringSoon ? " • اشتراكك يقترب من الانتهاء" : ""}</span></button>`
                  : `<span class="stat-pill neutral">عضوية مجانية</span>`
              }
              ${
                isStrictlyVerifiedAuthor(Store.roles.authorProfile)
                  ? `<button type="button" class="stat-pill" data-verified-info><i data-lucide="feather" style="width:14px;height:14px;"></i><span>مؤلف موثّق</span></button>`
                  : ""
              }
              ${
                isKidsModeActive()
                  ? `<span class="stat-pill neutral"><i data-lucide="shield-check" style="width:14px;height:14px;"></i><span>وضع الأطفال</span></span>`
                  : ""
              }
            </div>
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            user
              ? `
            <button type="button" class="btn btn-soft btn-sm" style="flex:1;" id="btn-set-edit-account">
              <i data-lucide="user-pen"></i>
              <span>تعديل الاسم والصورة</span>
            </button>
            ${
              canAuthorPortal
                ? `
              <button type="button" class="btn btn-primary btn-sm" style="flex:1;" id="btn-set-author-portal">
                <i data-lucide="feather"></i>
                <span>بوابة «أعمالي»</span>
              </button>
            `
                : ""
            }
          `
              : `
            <button type="button" class="btn btn-primary btn-block" id="btn-set-login">
              <i data-lucide="log-in"></i>
              <span>تسجيل الدخول ومزامنة مكتبتك</span>
            </button>
          `
          }
        </div>
      </section>

      <!-- بطاقة باقتي البارزة: الاسم من الكنترول وعدّاد الأيام -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:10px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="crown" class="section-title-icon"></i>
            <h2 class="section-title">باقتي</h2>
          </div>
        </div>
        <button type="button" id="btn-me-package" style="display:flex;align-items:center;gap:16px;width:100%;text-align:start;background:linear-gradient(150deg,rgba(196,50,75,.14),rgba(196,50,75,.04));border:1px solid rgba(196,50,75,.35);border-radius:18px;padding:16px;cursor:pointer;font:inherit;color:inherit;">
          <span style="flex:1;min-width:0;">
            <strong style="display:block;font-size:1.08rem;">${ctx.escapeHtml(packageDisplayName)}</strong>
            <small style="display:block;color:var(--text-secondary);margin-top:4px;line-height:1.7;">${subExpiryTxt ? `ينتهي في ${ctx.escapeHtml(subExpiryTxt)}` : privilegedAccess && !subDoc ? "بلا تاريخ انتهاء" : "اضغط لعرض كل بيانات الباقة"}${subExpiringSoon ? ` • <span style="color:var(--danger,#B3261E);font-weight:700;">اشتراكك يقترب من الانتهاء</span>` : ""}</small>
          </span>
          ${subDaysLeft !== null ? `<span style="text-align:center;flex:0 0 auto;"><strong style="display:block;font-size:1.9rem;line-height:1;color:${subExpiringSoon ? "var(--danger,#B3261E)" : "var(--sfq-brand,#C4324B)"};">${subDaysLeft}</strong><small style="color:var(--text-secondary);">يوم متبقٍ</small></span>` : ""}
          <i data-lucide="chevron-left" style="color:var(--text-muted);flex:0 0 auto;"></i>
        </button>
      </section>

      ${
        user
          ? `
      <!-- أجهزة الاشتراك: الحد يفرضه الجسر، والإلغاء هنا يحرر مقعداً -->
      <section class="glass-card" id="set-devices-section" style="padding:18px;display:flex;flex-direction:column;gap:10px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="smartphone" class="section-title-icon"></i>
            <h2 class="section-title">أجهزة اشتراكي</h2>
          </div>
        </div>
        <p style="font-size:0.82rem;color:var(--text-secondary);">جارٍ تحميل أجهزتك المسجلة…</p>
      </section>`
          : ""
      }

      <!-- عناوين الشحن المحفوظة سحابياً في الحساب (نفس مجموعة المتجر) -->
      <section class="glass-card" id="set-addresses-section" style="padding:18px;display:flex;flex-direction:column;gap:10px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="map-pin" class="section-title-icon"></i>
            <h2 class="section-title">عناوين الشحن المحفوظة</h2>
          </div>
        </div>
        <p style="font-size:0.82rem;color:var(--text-secondary);">جارٍ تحميل عناوينك المحفوظة…</p>
      </section>

      <!-- قسم الملفات العائلية المعزولة (أسلوب نتفليكس) -->
      <section class="glass-card profiles-section">
        <div class="section-head profiles-head">
          <div class="section-title-group profiles-title-group">
            <span class="profiles-title-icon"><i data-lucide="users"></i></span>
            <h2 class="section-title profiles-title">الملفات الشخصية المعزولة</h2>
          </div>
          <span class="profiles-count" dir="ltr">${Store.profiles.length} / ${maxProfiles}</span>
        </div>

        <p class="profiles-desc">
          لكل ملف مكتبته المستقلة، رفوفه، إشاراته، وتقدم قراءته دون تداخل مع بقية أفراد العائلة.
        </p>

        <div class="profiles-netflix-grid">
          ${Store.profiles
            .map((prof) => {
              const isActive = prof.id === activeProfile.id;
              const pAvatar = prof.avatar ? resolveMediaAssetUrl(prof.avatar) : "";
              return `
                <div class="profile-tile-card ${isActive ? "is-active" : ""}" data-switch-profile="${ctx.escapeHtml(prof.id)}">
                  <button
                    type="button"
                    class="profile-tile-edit-btn"
                    data-edit-profile="${ctx.escapeHtml(prof.id)}"
                    aria-label="تعديل الملف"
                  >
                    <i data-lucide="pencil"></i>
                  </button>

                  <div class="profile-tile-avatar ${prof.isKids ? "kids-tone" : ""}">
                    ${
                      pAvatar
                        ? `<img src="${ctx.escapeHtml(pAvatar)}" alt="" />`
                        : prof.isKids
                        ? `<i data-lucide="smile"></i>`
                        : `<span>${ctx.escapeHtml((prof.name || "ق").charAt(0))}</span>`
                    }
                  </div>

                  <strong class="dir-auto profile-tile-name">${ctx.escapeHtml(prof.name)}</strong>

                  <div class="profile-tile-badges">
                    ${isActive ? `<span class="profile-badge is-active-badge">نشط الآن</span>` : ""}
                    ${prof.isKids ? `<span class="profile-badge">أطفال</span>` : ""}
                    ${prof.pinHash ? `<span class="profile-badge profile-badge-lock" aria-label="محمي برمز"><i data-lucide="lock"></i></span>` : ""}
                  </div>
                </div>
              `;
            })
            .join("")}

          ${
            Store.profiles.length < maxProfiles
              ? `
            <button type="button" class="profile-tile-card profile-add-tile" id="btn-add-family-profile">
              <div class="profile-tile-avatar profile-add-avatar">
                <i data-lucide="plus"></i>
              </div>
              <strong class="profile-tile-name">إضافة ملف</strong>
              <div class="profile-tile-badges"><small class="profile-add-hint">عائلي أو للأطفال</small></div>
            </button>
          `
              : ""
          }
        </div>
      </section>

      <!-- المظهر والأمان وتجربة الاستخدام -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="palette" class="section-title-icon"></i>
            <h2 class="section-title">المظهر</h2>
          </div>
        </div>
        <div class="sfq-theme-switcher" role="radiogroup" aria-label="مظهر التطبيق">
          <button type="button" class="sfq-theme-option ${getCurrentAppTheme() === "auto" ? "active" : ""}" data-app-theme="auto" role="radio" aria-checked="${getCurrentAppTheme() === "auto"}">
            <i data-lucide="contrast"></i>
            <span>تلقائي (حسب النظام)</span>
          </button>
          <button type="button" class="sfq-theme-option ${getCurrentAppTheme() === "dark" ? "active" : ""}" data-app-theme="dark" role="radio" aria-checked="${getCurrentAppTheme() === "dark"}">
            <i data-lucide="moon"></i>
            <span>ليلي دافئ</span>
          </button>
          <button type="button" class="sfq-theme-option ${getCurrentAppTheme() === "light" ? "active" : ""}" data-app-theme="light" role="radio" aria-checked="${getCurrentAppTheme() === "light"}">
            <i data-lucide="sun"></i>
            <span>نهاري دافئ</span>
          </button>
        </div>
        <small style="font-size:0.76rem;color:var(--text-muted);">الوضع الداكن الدافئ هو الافتراضي لراحة العين، ويمكنك التبديل للورق الفاتح في أي وقت.</small>
        <div class="reader-control-row" style="background:var(--bg-paper);">
          <div><div class="reader-control-label">الاهتزاز اللمسي</div></div>
          <button type="button" class="saad-switch ${(() => { try { return localStorage.getItem("saad_haptics_v1") !== "off"; } catch (_) { return true; } })() ? "on" : ""}" id="sw-set-haptics" role="switch" aria-checked="${(() => { try { return localStorage.getItem("saad_haptics_v1") !== "off"; } catch (_) { return true; } })()}"></button>
        </div>
      </section>

      <!-- الأمان وتجربة الاستخدام -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="shield-check" class="section-title-icon"></i>
            <h2 class="section-title">تجربة القراءة</h2>
          </div>
        </div>


        <div class="reader-control-row" style="background:var(--bg-paper);">
          <div>
            <div class="reader-control-label">إبقاء الشاشة مضاءة أثناء القراءة</div>
            <small style="font-size:0.76rem;color:var(--text-muted);">يمنع انطفاء الشاشة تلقائياً وأنت تقرأ</small>
          </div>
          <button
            type="button"
            class="saad-switch ${Store.prefs.readerKeepAwake !== false ? "on" : ""}"
            id="sw-set-awake"
            aria-label="إبقاء الشاشة مضاءة"
          ></button>
        </div>

        <div class="reader-control-row" style="background:var(--bg-paper);">
          <div>
            <div class="reader-control-label">حذف حلقات البودكاست تلقائياً بعد سماعها</div>
            <small style="font-size:0.76rem;color:var(--text-muted);">يحافظ على مساحة جهازك تلقائياً</small>
          </div>
          <button
            type="button"
            class="saad-switch ${Store.prefs.podcastAutoDeletePlayed ? "on" : ""}"
            id="sw-set-auto-del-pod"
            aria-label="حذف الحلقات تلقائياً"
          ></button>
        </div>
      </section>

      <!-- إدارة مساحة الجهاز والمحفوظات أوفلاين -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
        <div class="section-head" style="margin-bottom:0;">
          <div class="section-title-group">
            <i data-lucide="hard-drive" class="section-title-icon"></i>
            <h2 class="section-title">مساحة جهازك (${formatBytes(storage.totalBytes)})</h2>
          </div>
        </div>

        ${
          storage.totalBytes > 0
            ? `
          <div class="storage-bar-track" aria-hidden="true">
            <div class="storage-seg-local" style="width:${pctLocal}%"></div>
            <div class="storage-seg-cloud" style="width:${pctCloud}%"></div>
            <div class="storage-seg-podcast" style="width:${pctPod}%"></div>
          </div>
        `
            : ""
        }

        <div class="storage-legend">
          <span class="storage-legend-item">
            <span class="storage-dot storage-seg-local"></span>
            <span>كتب محلية (${storage.localCount}): ${formatBytes(storage.localBytes)}</span>
          </span>
          <span class="storage-legend-item">
            <span class="storage-dot storage-seg-cloud"></span>
            <span>كتب أوفلاين (${storage.cloudCount}): ${formatBytes(storage.cloudBytes)}</span>
          </span>
          <span class="storage-legend-item">
            <span class="storage-dot storage-seg-podcast"></span>
            <span>حلقات بودكاست (${storage.episodeCount}): ${formatBytes(storage.episodeBytes)}</span>
          </span>
        </div>

        ${
          storage.cloudCount > 0 || storage.episodeCount > 0
            ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
            ${
              storage.cloudCount > 0
                ? `
              <button type="button" class="btn btn-sm btn-ghost" id="btn-clear-offline-books">
                <i data-lucide="trash-2"></i>
                <span>تفريغ كتب الأوفلاين</span>
              </button>
            `
                : ""
            }
            ${
              storage.episodeCount > 0
                ? `
              <button type="button" class="btn btn-sm btn-ghost" id="btn-clear-offline-pods">
                <i data-lucide="trash-2"></i>
                <span>تفريغ حلقات البودكاست</span>
              </button>
            `
                : ""
            }
          </div>
        `
            : ""
        }
      </section>

      <!-- الدعم والتواصل والصفحات الرسمية وتسجيل الخروج -->
      <section class="settings-list">
        ${isMe ? `<button type="button" class="settings-row" id="btn-me-stats">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="flame"></i></span>
            <div class="settings-row-text">
              <strong>إحصائياتي وشعلتي</strong>
              <small>تقدمك وهدفك اليومي وسلسلة قراءتك</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>` : ""}
        <button type="button" class="settings-row" id="btn-set-support">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="message-square-heart"></i></span>
            <div class="settings-row-text">
              <strong>تواصل مع إدارة الدار والدعم</strong>
              <small>أرسل استفسارك، اقتراحك، أو طلب ربط حساب مؤلف</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" id="btn-set-check-update">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="refresh-cw"></i></span>
            <div class="settings-row-text">
              <strong>التحقق من التحديثات ومزامنة المكتبة</strong>
              <small>الإصدار الحالي ${ctx.escapeHtml(APP_VERSION)}</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" id="btn-set-share-app">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="share-2"></i></span>
            <div class="settings-row-text">
              <strong>مشاركة SAAD مع أصدقائك</strong>
              <small>ادعُ محبي القراءة والبودكاست لاكتشاف الدار</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" data-set-page="about">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="info"></i></span>
            <div class="settings-row-text">
              <strong>عن دار صفقات كتابية</strong>
              <small>رسالة الدار ومنصة القراءة الرقمية</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" data-set-page="privacy">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="shield"></i></span>
            <div class="settings-row-text">
              <strong>سياسة الخصوصية</strong>
              <small>كيف نحمي بياناتك ومكتبتك الخاصة</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <button type="button" class="settings-row" data-set-page="terms">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="file-check-2"></i></span>
            <div class="settings-row-text">
              <strong>شروط الاستخدام وحقوق الملكية</strong>
              <small>القواعد الرسمية لحماية الكتّاب والقرّاء</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </button>

        <a class="settings-row" href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="external-link"></i></span>
            <div class="settings-row-text">
              <strong>سياسة الخصوصية على موقعنا</strong>
              <small dir="ltr">safaqatkitabiya.com/privacy.html</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </a>

        <a class="settings-row" href="${DELETE_ACCOUNT_URL}" target="_blank" rel="noopener">
          <div class="settings-row-main">
            <span class="settings-row-icon"><i data-lucide="user-x"></i></span>
            <div class="settings-row-text">
              <strong>صفحة حذف الحساب على موقعنا</strong>
              <small>طلب حذف الحساب والبيانات دون التطبيق</small>
            </div>
          </div>
          <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
        </a>

        ${
          user
            ? `
          <button type="button" class="settings-row" id="btn-set-delete-account">
            <div class="settings-row-main">
              <span class="settings-row-icon" style="background:var(--danger-soft);color:var(--danger);">
                <i data-lucide="trash-2"></i>
              </span>
              <div class="settings-row-text">
                <strong style="color:var(--danger);">حذف الحساب نهائياً</strong>
                <small>حذف حسابك وبياناتك من داخل التطبيق، بلا تراجع</small>
              </div>
            </div>
            <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
          </button>
        `
            : ""
        }

        ${
          user
            ? `
          <button type="button" class="settings-row" id="btn-set-logout">
            <div class="settings-row-main">
              <span class="settings-row-icon" style="background:var(--danger-soft);color:var(--danger);">
                <i data-lucide="log-out"></i>
              </span>
              <div class="settings-row-text">
                <strong style="color:var(--danger);">تسجيل الخروج</strong>
                <small>الخروج من حسابك على هذا الجهاز</small>
              </div>
            </div>
            <i data-lucide="chevron-left" style="color:var(--text-muted);"></i>
          </button>
        `
            : ""
        }
      </section>
    </div>
  `;

  container.dataset.me = isMe ? "1" : "";
  organizeSettingsCategories(container, activeProfile);
  container.querySelector("#btn-me-stats")?.addEventListener("click", () => ctx.navigate("stats"));
  PreferencesEngine.mountSettingsCard(container, ctx);
  ctx.refreshIcons(container);
  loadSubscriptionDevices(container, ctx);
  loadSavedAddresses(container, ctx);

  container.querySelector("#btn-set-back")?.addEventListener("click", () => ctx.goBack("discover"));
  container.querySelectorAll("[data-app-theme]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextTheme = applyAppThemeNow(btn.getAttribute("data-app-theme"));
      container.querySelectorAll("[data-app-theme]").forEach((el) => {
        const active = el.getAttribute("data-app-theme") === nextTheme;
        el.classList.toggle("active", active);
        el.setAttribute("aria-checked", String(active));
      });
      await updatePreferences({ appTheme: nextTheme }).catch(() => {});
      haptic("light");
    });
  });
  container.querySelector("#sw-set-haptics")?.addEventListener("click", (e) => {
    const on = e.currentTarget.classList.toggle("on");
    e.currentTarget.setAttribute("aria-checked", String(on));
    try { localStorage.setItem("saad_haptics_v1", on ? "on" : "off"); } catch (_) {}
    if (on) haptic("selection");
  });
  container.querySelector("#btn-set-login")?.addEventListener("click", () => ctx.promptLogin());
  container.querySelector("#btn-set-edit-account")?.addEventListener("click", () => {
    openEditAccountSheet(ctx, refreshSettings);
  });
  container.querySelector("#btn-set-author-portal")?.addEventListener("click", () => ctx.navigate("my-works"));
  container.querySelectorAll("#btn-acct-subscription, #btn-me-package").forEach((b) => b.addEventListener("click", () => {
    const sub = Store.subscription || {};
    const expMs = subscriptionExpiresAtMs();
    const daysLeft = expMs ? Math.max(0, Math.ceil((expMs - Date.now()) / 86400000)) : null;
    ctx.openSheet({
      title: "اشتراكي المميز",
      icon: "crown",
      bodyHtml: `
        <div style="display:flex;flex-direction:column;gap:10px;font-size:0.9rem;line-height:1.8;">
          <p style="margin:0;"><strong>الباقة:</strong> ${ctx.escapeHtml(packageDisplayName)}</p>
          ${packageStartedTxt ? `<p style="margin:0;"><strong>اشتركت في:</strong> ${ctx.escapeHtml(packageStartedTxt)}</p>` : ""}
          ${pkgDoc?.durationDays ? `<p style="margin:0;"><strong>مدة الباقة:</strong> ${ctx.escapeHtml(String(pkgDoc.durationDays))} يوم</p>` : ""}
          ${pkgDoc?.price ? `<p style="margin:0;"><strong>السعر:</strong> ${ctx.escapeHtml(String(pkgDoc.price))}${pkgDoc.currency ? ` ${ctx.escapeHtml(String(pkgDoc.currency))}` : ""}</p>` : ""}
          ${(sub.maxDevicesOverride || sub.maxDevices || pkgDoc?.maxDevices) ? `<p style="margin:0;"><strong>الأجهزة:</strong> ${ctx.escapeHtml(String(sub.maxDevicesOverride || sub.maxDevices || pkgDoc.maxDevices))}</p>` : ""}
          ${privilegedAccess && !subDoc ? `<p style="margin:0;">وصول كامل بحكم إدارة الدار، بلا باقة ولا تاريخ انتهاء.</p>` : ""}
          ${subExpiryTxt ? `<p style="margin:0;"><strong>ينتهي في:</strong> ${ctx.escapeHtml(subExpiryTxt)}${daysLeft !== null ? ` — باقي لك <strong>${daysLeft}</strong> يوم` : ""}</p>` : ""}
          ${daysLeft !== null && daysLeft <= 7 ? `<p style="margin:0;color:var(--danger,#B3261E);font-weight:700;">اشتراكك يقترب من الانتهاء — جدّده حتى لا ينقطع وصولك.</p>` : ""}
          <p style="margin:0;"><strong>مزايا اشتراكك:</strong></p>
          <ul style="margin:0;padding-inline-start:20px;">
            <li>قراءة كاملة لكل الكتب الإلكترونية المشمولة في الاشتراك.</li>
            <li>تنزيل الكتب وقراءتها دون اتصال بلا حد لعدد النسخ.</li>
            <li>حلقات البودكاست كاملة دون حد للتنزيل دون اتصال.</li>
            <li>مزامنة مكتبتك وتقدم قراءتك على أجهزتك المسجلة.</li>
          </ul>
        </div>`
    });
  }));

  // التبديل بين الملفات العائلية مع التحقق من PIN
  container.querySelectorAll("[data-switch-profile]").forEach((tile) => {
    tile.addEventListener("click", async (e) => {
      if (e.target.closest("[data-edit-profile]")) return;
      const targetId = tile.getAttribute("data-switch-profile");
      if (targetId === activeProfile.id) return;
      const target = Store.profiles.find((p) => p.id === targetId);
      if (!target) return;

      const doSwitch = async () => {
        haptic("success");
        await switchProfile(target.id);
        ctx.showToast(`أصبحت تتصفح الآن بملف «${target.name}».`, "success");
        refreshSettings();
      };

      const mainProfile = Store.profiles.find((p) => isMainProfile(p));
      if (activeProfile?.isKids && !target.isKids && !isMainProfile(target)) {
        // خروج من ملف الأطفال لملف بالغ: حماية المالك أولاً
        if (mainProfile?.pinHash) openPinVerifySheet(mainProfile, ctx, doSwitch);
        else if (Biometrics?.hasCredential?.("app")) {
          try { await Biometrics.authenticate("app", "تأكيد مالك الحساب"); await doSwitch(); }
          catch { ctx.showToast("يلزم تأكيد مالك الحساب للخروج من ملف الأطفال.", "error"); }
        } else { await doSwitch(); ctx.showToast("عيّن رمز PIN أو بصمة لحماية الخروج من ملف الأطفال.", "default"); }
      } else if (target.pinHash) {
        openPinVerifySheet(target, ctx, doSwitch);
      } else if (isMainProfile(target) && !isMainProfile(activeProfile)) {
        // العودة للمالك الرئيسي بلا رمز: بصمة الجهاز أو لا تبديل
        if (Biometrics?.hasCredential?.("app")) {
          try { await Biometrics.authenticate("app", "تأكيد مالك الحساب"); await doSwitch(); }
          catch { ctx.showToast("يلزم تأكيد مالك الحساب للتبديل إلى الملف الرئيسي.", "error"); }
        } else { await doSwitch(); ctx.showToast("عيّن رمز PIN أو بصمة لحماية الملف الرئيسي.", "default"); }
      } else {
        await doSwitch();
      }
    });
  });

  // تعديل ملف عائلي
  container.querySelectorAll("[data-edit-profile]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!isMainProfile(activeProfile)) return; // إدارة الملفات للمالك فقط
      const targetId = btn.getAttribute("data-edit-profile");
      const target = Store.profiles.find((p) => p.id === targetId);
      if (!target) return;

      const openEditor = () => openFamilyProfileEditorSheet(ctx, refreshSettings, target);
      if (target.pinHash && target.id !== activeProfile.id) {
        openPinVerifySheet(target, ctx, openEditor);
      } else {
        openEditor();
      }
    });
  });

  container.querySelector("#btn-add-family-profile")?.addEventListener("click", () => {
    if (!isMainProfile(activeProfile)) return;
    openFamilyProfileEditorSheet(ctx, refreshSettings, null);
  });

  container.querySelector("#sw-set-awake")?.addEventListener("click", async (e) => {
    const sw = e.currentTarget;
    if (sw.disabled) return;
    const next = Store.prefs.readerKeepAwake === false;
    sw.disabled = true;
    sw.setAttribute("aria-busy", "true");
    try {
      await updatePreferences({ readerKeepAwake: next });
      sw.classList.toggle("on", next);
      haptic("light");
      ctx.showToast(next ? "تم تفعيل إبقاء الشاشة مضاءة أثناء القراءة." : "تم إيقاف إبقاء الشاشة مضاءة.", "default", 2000);
    } finally {
      sw.disabled = false;
      sw.removeAttribute("aria-busy");
    }
  });

  container.querySelector("#sw-set-auto-del-pod")?.addEventListener("click", async (e) => {
    const sw = e.currentTarget;
    if (sw.disabled) return;
    const next = !Store.prefs.podcastAutoDeletePlayed;
    sw.disabled = true;
    sw.setAttribute("aria-busy", "true");
    try {
      await updatePreferences({ podcastAutoDeletePlayed: next });
      sw.classList.toggle("on", next);
      haptic("light");
      ctx.showToast(next ? "سيُحذف البودكاست تلقائياً بعد الاستماع." : "تم إيقاف الحذف التلقائي لحلقات البودكاست.", "default", 2200);
    } finally {
      sw.disabled = false;
      sw.removeAttribute("aria-busy");
    }
  });

  // تفريغ محفوظات الأوفلاين بتأكيد زجاجي (مع بقاء الكتب المحلية الخاصة محفوظة)
  container.querySelector("#btn-clear-offline-books")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await ctx.confirmAction({
      title: "تفريغ كتب الأوفلاين",
      message: `هل أنت متأكد من حذف جميع كتب الدار المحفوظة بدون إنترنت (${storage.cloudCount} كتاب • ${formatBytes(storage.cloudBytes)})؟\nلن تتأثر ملفاتك المحلية أو تقدمك في القراءة.`,
      confirmLabel: "نعم، فرّغ المساحة",
      cancelLabel: "إلغاء",
      danger: true,
      icon: "trash-2"
    });
    if (!ok) return;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    const orig = btn.innerHTML;
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>جارٍ التفريغ...</span>`;
    try {
      const list = await LocalVault.listOfflineCloudBooks().catch(() => []);
      for (const item of list) {
        await LocalVault.deleteOfflineCloudBook(item.bookId).catch(() => {});
      }
      ctx.showToast("تم تفريغ مساحة كتب الأوفلاين بنجاح.", "success");
      refreshSettings();
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        btn.innerHTML = orig;
      }
    }
  });

  container.querySelector("#btn-clear-offline-pods")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await ctx.confirmAction({
      title: "تفريغ حلقات البودكاست",
      message: `هل أنت متأكد من حذف جميع حلقات البودكاست المحفوظة أوفلاين (${storage.episodeCount} حلقة • ${formatBytes(storage.episodeBytes)})؟`,
      confirmLabel: "نعم، فرّغ المساحة",
      cancelLabel: "إلغاء",
      danger: true,
      icon: "trash-2"
    });
    if (!ok) return;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    const orig = btn.innerHTML;
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>جارٍ التفريغ...</span>`;
    try {
      const list = await LocalVault.listOfflineEpisodes().catch(() => []);
      for (const ep of list) {
        await LocalVault.deleteOfflineEpisode(ep.episodeId).catch(() => {});
      }
      ctx.showToast("تم تفريغ مساحة حلقات البودكاست.", "success");
      refreshSettings();
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        btn.innerHTML = orig;
      }
    }
  });

  container.querySelector("#btn-set-support")?.addEventListener("click", () => openSupportSheet(ctx));

  container.querySelector("#btn-set-check-update")?.addEventListener("click", async () => {
    ctx.showToast("جاري المزامنة وفحص التحديثات...", "default", 1800);
    await loadInitialCoreData({ force: true }).catch(() => {});
    const info = checkUpdateAvailable();
    if (info.hasUpdate) {
      const nextVer = info.latest?.versionName || info.latest?.version || info.latest?.tag || "";
      ctx.showToast(`يتوفر إصدار جديد (${nextVer})!`, "success", 3400);
    } else {
      ctx.showToast(`أنت على أحدث إصدار من SAAD (${APP_VERSION}).`, "success");
    }
    refreshSettings();
  });

  container.querySelector("#btn-set-share-app")?.addEventListener("click", async () => {
    const res = await ShareBridge.shareLink({
      title: "SAAD — دار صفقات كتابية",
      text: "اكتشف تطبيق SAAD للقراءة الرقمية والبودكاست العربي من دار صفقات كتابية:",
      url: PUBLIC_SITE_URL
    });
    if (res.method === "clipboard") ctx.showToast("تم نسخ رابط المنصة للمشاركة.", "success");
  });

  container.querySelectorAll("[data-set-page]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.openOfficialPage(btn.getAttribute("data-set-page")));
  });

  container.querySelector("#btn-set-logout")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await ctx.confirmAction({
      title: "تسجيل الخروج",
      message: "سيُحذف من هذا الجهاز كل ما يخص حسابك: قفل السمات الحيوية، الكتب المنزلة والمستوردة، الحلقات، التقدم والتفضيلات، ويرجع التطبيق جديدًا. بياناتك في حسابك سحابيًا تبقى كما هي.",
      confirmLabel: "تسجيل الخروج",
      cancelLabel: "تراجع",
      danger: true,
      icon: "log-out"
    });
    if (!ok) return;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    try {
      await logoutUser();
      /* Reload so no in-memory trace of the account survives. */
      location.hash = "#login";
      location.reload();
    } catch (err) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      ctx.showToast(err?.message || "تعذر تسجيل الخروج حالياً.", "danger");
    }
  });

  container.querySelector("#btn-set-delete-account")?.addEventListener("click", () => {
    openDeleteAccountSheet(ctx);
  });
}


/* أجهزة الاشتراك من الجسر: عرض الحد والمسجل، وإلغاء جهاز يحرر مقعداً.
 * إن كان هذا الجهاز فوق الحد وأُلغي غيره، يُعاد تسجيله فوراً. */
async function loadSubscriptionDevices(container, ctx) {
  const section = container.querySelector("#set-devices-section");
  if (!section) return;
  const head = (extra = "") => `
    <div class="section-head" style="margin-bottom:0;">
      <div class="section-title-group">
        <i data-lucide="smartphone" class="section-title-icon"></i>
        <h2 class="section-title">أجهزة اشتراكي</h2>
      </div>
      ${extra}
    </div>`;
  let data;
  try {
    data = await BridgeClient.listDevices();
  } catch (err) {
    if (!section.isConnected) return;
    section.innerHTML = `${head()}
      <p style="font-size:0.82rem;color:var(--text-secondary);">تعذر تحميل الأجهزة: ${ctx.escapeHtml(err?.message || "")}</p>`;
    ctx.refreshIcons?.(section);
    return;
  }
  if (!section.isConnected) return;
  const devices = Array.isArray(data.devices) ? data.devices : [];
  const limit = data.maxDevices ?? "—";
  const overLimit = Store.deviceAccess?.allowed === false;
  section.innerHTML = `${head(`<span class="stat-pill neutral">${devices.length} / ${ctx.escapeHtml(String(limit))}</span>`)}
    <p style="font-size:0.82rem;color:var(--text-secondary);line-height:1.6;">
      ${data.subscriptionActive
        ? `اشتراكك يعمل على حتى ${ctx.escapeHtml(String(limit))} أجهزة. إلغاء جهاز يحرر مقعده فوراً لجهاز جديد.`
        : "لا اشتراك نشطاً حالياً؛ تُسجَّل الأجهزة عند تفعيل الاشتراك وقراءة كتاب كامل."}
      ${overLimit ? " هذا الجهاز فوق الحد حالياً: ألغِ جهازاً قديماً لتفعيل القراءة الكاملة هنا." : ""}
    </p>
    ${devices.length === 0
      ? `<p style="font-size:0.82rem;color:var(--text-secondary);">لا أجهزة مسجلة بعد.</p>`
      : devices.map((d) => `
        <div class="value-action-row">
          <i data-lucide="smartphone" style="width:18px;height:18px;flex-shrink:0;"></i>
          <div class="value-action-body">
            <div style="font-size:0.9rem;">${ctx.escapeHtml(d.name || d.platform || "جهاز")}${d.current ? " • هذا الجهاز" : ""}</div>
            <small style="color:var(--text-secondary);">سُجّل ${ctx.escapeHtml(formatExpiryArabic(d.registeredAt) || "—")} • آخر نشاط ${ctx.escapeHtml(formatExpiryArabic(d.lastSeenAt) || "—")}</small>
          </div>
          <button type="button" class="btn btn-soft btn-sm" data-revoke-device="${ctx.escapeHtml(d.deviceId)}">إلغاء</button>
        </div>`).join("")}`;
  ctx.refreshIcons?.(section);

  section.querySelectorAll("[data-revoke-device]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const deviceId = btn.getAttribute("data-revoke-device");
      const ok = await ctx.confirmAction({
        title: "إلغاء جهاز",
        message: "سيُحذف هذا الجهاز من اشتراكك ويتحرر مقعده فوراً. متابعة؟",
        confirmLabel: "إلغاء الجهاز",
        cancelLabel: "تراجع",
        danger: true,
        icon: "smartphone"
      });
      if (!ok) return;
      btn.disabled = true;
      try {
        const gateRes = await requireFatefulActionGate({
          action: "revoke_device",
          title: "تأكيد الهوية لإلغاء الجهاز",
          reason: "تحقق من هويتك قبل إلغاء الجهاز من اشتراكك.",
          user: auth.currentUser,
          reauthenticate: (opts) => reauthenticateAccountOwner(opts)
        });
        if (!gateRes?.ok) {
          btn.disabled = false;
          ctx.showToast(gateRes?.message || "أُلغي تأكيد الهوية، لم يُلغَ الجهاز.", "danger", 4200);
          return;
        }
        await BridgeClient.revokeDevice(deviceId);
        ctx.showToast("تم إلغاء الجهاز وتحرير مقعده.", "success");
        if (Store.deviceAccess?.allowed === false) {
          // مقعد تحرر: سجّل هذا الجهاز الآن وفعّل VIP دون إعادة دخول
          try {
            const reg = await BridgeClient.registerDevice();
            Store.deviceAccess = { allowed: true, code: "", limit: reg.maxDevices ?? null,
              deviceCount: reg.deviceCount ?? null, devices: reg.devices || [] };
            Store.isVip = true;
            ctx.showToast("فُعّلت القراءة الكاملة على هذا الجهاز.", "success");
          } catch (_) { /* يبقى فوق الحد؛ القائمة المحدثة توضح */ }
        }
        await loadSubscriptionDevices(container, ctx);
      } catch (err) {
        btn.disabled = false;
        ctx.showToast(err?.message || "تعذر إلغاء الجهاز.", "danger");
      }
    });
  });
}


/* ============================================================================
 * عناوين الشحن المحفوظة سحابياً: users/{uid}/addresses (خاصة بالحساب،
 * نفس مجموعة المتجر — عنوان يُحفظ هنا يظهر هناك والعكس). SAAD بلا طلب
 * شراء ورقي، فالإدارة كاملة هنا والاختيار عند الطلب في المتجر.
 * الافتراضي واحد دائماً بدفعة ذرية، وحذفه يرقّي أقدم الباقي.
 * ========================================================================== */

let savedAddressesCache = [];
let savedAddressesUid = null;

function addressesCol() {
  return collection(db, "users", auth.currentUser.uid, "addresses");
}

async function loadSavedAddressesData(force = false) {
  if (!auth.currentUser?.uid) {
    savedAddressesCache = [];
    savedAddressesUid = null;
    return [];
  }
  if (!force && savedAddressesUid === auth.currentUser.uid) return savedAddressesCache;
  const snap = await getDocs(addressesCol());
  savedAddressesCache = sortAddresses(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  savedAddressesUid = auth.currentUser.uid;
  return savedAddressesCache;
}

async function saveSavedAddress(input, existingId = null) {
  const list = await loadSavedAddressesData(true);
  const data = normalizeAddress(input);
  if (!existingId && !canAddAddress(list)) {
    throw new Error(`وصلت الحد الأقصى (${MAX_ADDRESSES} عنواناً). احذف عنواناً قبل إضافة جديد.`);
  }
  if (!existingId && list.length === 0) data.isDefault = true;
  const batch = writeBatch(db);
  let id = existingId;
  if (existingId) {
    batch.update(doc(addressesCol(), existingId), { ...data, updatedAt: serverTimestamp() });
    if (!data.isDefault && list.find((a) => a.id === existingId)?.isDefault === true) {
      const rest = sortAddresses(list.filter((a) => a.id !== existingId));
      if (rest[0]) batch.update(doc(addressesCol(), rest[0].id), { isDefault: true, updatedAt: serverTimestamp() });
      else batch.update(doc(addressesCol(), existingId), { isDefault: true, updatedAt: serverTimestamp() });
    }
  } else {
    const ref = doc(addressesCol());
    id = ref.id;
    batch.set(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  }
  if (data.isDefault) {
    for (const otherId of planDefaultChange(list, id)) {
      batch.update(doc(addressesCol(), otherId), { isDefault: false, updatedAt: serverTimestamp() });
    }
  }
  await batch.commit();
  await loadSavedAddressesData(true);
  return id;
}

async function setDefaultSavedAddress(id) {
  const list = await loadSavedAddressesData(true);
  const batch = writeBatch(db);
  batch.update(doc(addressesCol(), id), { isDefault: true, updatedAt: serverTimestamp() });
  for (const otherId of planDefaultChange(list, id)) {
    batch.update(doc(addressesCol(), otherId), { isDefault: false, updatedAt: serverTimestamp() });
  }
  await batch.commit();
  await loadSavedAddressesData(true);
}

async function deleteSavedAddress(id) {
  const list = await loadSavedAddressesData(true);
  const { promoteId } = planDelete(list, id);
  const batch = writeBatch(db);
  batch.delete(doc(addressesCol(), id));
  if (promoteId) batch.update(doc(addressesCol(), promoteId), { isDefault: true, updatedAt: serverTimestamp() });
  await batch.commit();
  await loadSavedAddressesData(true);
}

async function loadSavedAddresses(container, ctx) {
  const section = container.querySelector("#set-addresses-section");
  if (!section) return;
  const head = (extra = "") => `
    <div class="section-head" style="margin-bottom:0;">
      <div class="section-title-group">
        <i data-lucide="map-pin" class="section-title-icon"></i>
        <h2 class="section-title">عناوين الشحن المحفوظة</h2>
      </div>
      ${extra}
    </div>`;
  if (!auth.currentUser) {
    section.innerHTML = `${head()}
      <p style="font-size:0.85rem;color:var(--text-secondary);line-height:1.7;">
        سجّل دخولك لحفظ عناوين شحنك في حسابك؛ تظهر لك هنا وفي متجر الدار عند الطلب.
      </p>
      <button type="button" class="btn btn-primary btn-sm" id="btn-set-addr-login" style="width:fit-content;">
        <i data-lucide="log-in"></i><span>تسجيل الدخول</span>
      </button>`;
    ctx.refreshIcons?.(section);
    section.querySelector("#btn-set-addr-login")?.addEventListener("click", () =>
      ctx.promptLogin("سجّل دخولك لحفظ عناوين شحنك في حسابك."));
    return;
  }
  let list;
  try {
    list = await loadSavedAddressesData(true);
  } catch (err) {
    if (!section.isConnected) return;
    section.innerHTML = `${head()}
      <p style="font-size:0.85rem;color:var(--text-secondary);">تعذر تحميل عناوينك المحفوظة: ${ctx.escapeHtml(err?.message || "")}</p>
      <button type="button" class="btn btn-soft btn-sm" id="btn-set-addr-retry" style="width:fit-content;">
        <i data-lucide="refresh-cw"></i><span>إعادة المحاولة</span>
      </button>`;
    ctx.refreshIcons?.(section);
    section.querySelector("#btn-set-addr-retry")?.addEventListener("click", (e) => {
      e.currentTarget.disabled = true;
      loadSavedAddresses(container, ctx);
    });
    return;
  }
  if (!section.isConnected) return;
  const atMax = !canAddAddress(list);
  section.innerHTML = `${head(`<span class="stat-pill neutral" dir="ltr">${list.length} / ${MAX_ADDRESSES}</span>`)}
    <p style="font-size:0.85rem;color:var(--text-secondary);line-height:1.7;">
      محفوظة سحابياً في حسابك وحده، وتُختار بضغطة عند الطلب من المتجر. الافتراضي يُعبَّأ تلقائياً.
    </p>
    ${list.length === 0
      ? `<p style="font-size:0.85rem;color:var(--text-secondary);">لا عناوين محفوظة بعد. أضف عنوان منزلك أو عملك مرة واحدة.</p>`
      : list.map((a) => {
          const maps = safeMapsUrl(a.mapsUrl);
          return `
        <article style="border:1px solid var(--border-hairline,rgba(0,0,0,0.12));border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:5px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <i data-lucide="map-pin" style="width:16px;height:16px;color:var(--sfq-brand,var(--crimson-deep));flex-shrink:0;"></i>
            <strong>${ctx.escapeHtml(addressTitle(a))}</strong>
            ${a.isDefault === true ? `<span class="stat-pill"><i data-lucide="star" style="width:13px;height:13px;"></i><span>الافتراضي</span></span>` : ""}
          </div>
          <div style="font-size:0.88rem;line-height:1.75;">
            <div>${ctx.escapeHtml(a.recipientName || "—")} • <span dir="ltr">${ctx.escapeHtml(a.phone || "—")}</span></div>
            <div>${ctx.escapeHtml(addressFullLine(a) || "—")}</div>
            ${a.notes ? `<div style="color:var(--text-secondary);">${ctx.escapeHtml(a.notes)}</div>` : ""}
            ${maps ? `<a href="${ctx.escapeHtml(maps)}" target="_blank" rel="noopener" style="font-weight:700;color:var(--sfq-brand,var(--crimson-deep));">فتح الموقع على الخريطة</a>` : ""}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:3px;">
            ${a.isDefault === true ? "" : `<button type="button" class="btn btn-soft btn-sm" data-addr-default="${ctx.escapeHtml(a.id)}"><i data-lucide="star"></i><span>تعيين افتراضي</span></button>`}
            <button type="button" class="btn btn-soft btn-sm" data-addr-edit="${ctx.escapeHtml(a.id)}"><i data-lucide="pencil"></i><span>تعديل</span></button>
            <button type="button" class="btn btn-soft btn-sm" data-addr-delete="${ctx.escapeHtml(a.id)}"><i data-lucide="trash-2"></i><span>حذف</span></button>
          </div>
        </article>`;
        }).join("")}
    <button type="button" class="btn btn-primary btn-sm" id="btn-set-addr-add" ${atMax ? "disabled" : ""} style="width:fit-content;">
      <i data-lucide="plus"></i><span>إضافة عنوان</span>
    </button>
    ${atMax ? `<p style="font-size:0.82rem;color:var(--text-secondary);">وصلت الحد الأقصى؛ احذف عنواناً قبل إضافة جديد.</p>` : ""}`;
  ctx.refreshIcons?.(section);

  const busy = (btn, text) => {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    const span = btn.querySelector("span");
    if (span && text) span.textContent = text;
  };
  section.querySelector("#btn-set-addr-add")?.addEventListener("click", () => {
    openSavedAddressSheet(container, ctx, null, () => loadSavedAddresses(container, ctx));
  });
  section.querySelectorAll("[data-addr-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const addr = savedAddressesCache.find((a) => a.id === btn.getAttribute("data-addr-edit"));
      if (!addr) return ctx.showToast("تعذر العثور على هذا العنوان، حدّث الصفحة.", "warning");
      openSavedAddressSheet(container, ctx, addr, () => loadSavedAddresses(container, ctx));
    });
  });
  section.querySelectorAll("[data-addr-default]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      busy(btn, "جارٍ التعيين...");
      try {
        await setDefaultSavedAddress(btn.getAttribute("data-addr-default"));
        haptic("success");
        ctx.showToast("أصبح هذا عنوانك الافتراضي للطلبات.", "success");
        await loadSavedAddresses(container, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        const span = btn.querySelector("span"); if (span) span.textContent = "تعيين افتراضي";
        ctx.showToast(err?.message || "تعذر تعيين العنوان الافتراضي.", "danger");
      }
    });
  });
  section.querySelectorAll("[data-addr-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-addr-delete");
      const addr = savedAddressesCache.find((a) => a.id === id);
      const ok = await ctx.confirmAction({
        title: "حذف العنوان",
        message: `هل أنت متأكد من حذف عنوان «${addressTitle(addr || {})}» نهائياً من حسابك؟${addr?.isDefault ? " وهو الافتراضي حالياً، وسيصبح أقدم عنوان باقٍ هو الافتراضي." : ""}`,
        confirmLabel: "نعم، احذف",
        cancelLabel: "تراجع",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      busy(btn, "جارٍ الحذف...");
      try {
        await deleteSavedAddress(id);
        haptic("success");
        ctx.showToast("حُذف العنوان من حسابك.", "success");
        await loadSavedAddresses(container, ctx);
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        const span = btn.querySelector("span"); if (span) span.textContent = "حذف";
        ctx.showToast(err?.message || "تعذر حذف العنوان.", "danger");
      }
    });
  });
}

function openSavedAddressSheet(container, ctx, existing = null, onClosed = null) {
  const isEdit = Boolean(existing?.id);
  const firstAddress = !isEdit && savedAddressesCache.length === 0;
  const field = (id, label, value, attrs = "") => `
    <div class="field-group">
      <label class="field-label" for="${id}">${label}</label>
      <input type="text" id="${id}" class="field-input" value="${ctx.escapeHtml(value || "")}" ${attrs} />
    </div>`;
  const slot = ctx.openSheet({
    title: isEdit ? "تعديل العنوان المحفوظ" : "إضافة عنوان شحن",
    icon: "map-pin",
    onClose: () => { if (typeof onClosed === "function") onClosed(); },
    bodyHtml: `
      <form id="form-saved-address" style="display:flex;flex-direction:column;gap:12px;">
        ${field("saddr-label", "اسم العنوان (المنزل، العمل...)", existing?.label, 'maxlength="40" placeholder="المنزل"')}
        ${field("saddr-name", "اسم المستلم *", existing?.recipientName || Store.user?.displayName || "")}
        <div class="field-group">
          <label class="field-label" for="saddr-phone">رقم الجوال / واتساب *</label>
          <input type="tel" id="saddr-phone" class="field-input" dir="ltr" placeholder="9665XXXXXXXX" value="${ctx.escapeHtml(existing?.phone || "")}" />
        </div>
        ${field("saddr-country", "البلد *", existing?.country, 'placeholder="مصر"')}
        ${field("saddr-region", "المحافظة / المنطقة", existing?.region)}
        ${field("saddr-city", "المدينة", existing?.city)}
        <div class="field-group">
          <label class="field-label" for="saddr-detail">العنوان التفصيلي (الحي، الشارع، أقرب معلم) *</label>
          <textarea id="saddr-detail" class="field-textarea" style="min-height:80px;" placeholder="الحي، الشارع، رقم المبنى، وأقرب معلم...">${ctx.escapeHtml(existing?.detail || "")}</textarea>
        </div>
        <div class="field-group">
          <label class="field-label" for="saddr-maps">موقع التوصيل على الخريطة (اختياري)</label>
          <input type="url" id="saddr-maps" class="field-input" dir="ltr" placeholder="الصق رابط الموقع أو اضغط تحديد موقعي..." value="${ctx.escapeHtml(existing?.mapsUrl || "")}" />
          <button type="button" class="btn btn-soft btn-sm" id="btn-saddr-gps" style="width:fit-content;margin-top:8px;"><i data-lucide="locate-fixed"></i><span>تحديد موقعي الحالي</span></button>
          <small id="saddr-gps-st" style="display:block;margin-top:6px;color:var(--text-secondary);">${existing?.lat != null && existing?.lng != null ? `الإحداثيات المحفوظة: <span dir="ltr">${existing.lat}, ${existing.lng}</span>` : "بضغطة واحدة نلتقط إحداثياتك الحالية ونضيف رابط الخريطة."}</small>
        </div>
        ${field("saddr-notes", "ملاحظات للمندوب (اختياري)", existing?.notes, 'maxlength="300"')}
        <label style="display:flex;gap:8px;align-items:center;cursor:pointer;font-size:0.9rem;">
          <input type="checkbox" id="saddr-default" ${existing?.isDefault || firstAddress ? "checked" : ""} />
          <span>اجعله عنواني الافتراضي عند الطلب${firstAddress ? " (أول عنوان يُحفظ افتراضياً تلقائياً)" : ""}</span>
        </label>
        <button type="submit" class="btn btn-primary btn-block" id="btn-saddr-save">
          <i data-lucide="check"></i>
          <span>${isEdit ? "حفظ التعديل" : "حفظ العنوان"}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-block" id="btn-saddr-cancel">
          <span>إلغاء</span>
        </button>
      </form>`
  });
  if (!slot) return;
  let addrCoords = { lat: existing?.lat ?? null, lng: existing?.lng ?? null };
  slot.querySelector("#btn-saddr-gps")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget, st = slot.querySelector("#saddr-gps-st");
    const span = btn.querySelector("span"); const orig = span?.textContent;
    btn.disabled = true; btn.setAttribute("aria-busy", "true");
    if (span) span.textContent = "جاري التحديد...";
    if (st) st.textContent = "جاري التقاط موقعك الحالي... اسمح بإذن الموقع إن طلبه الجهاز.";
    try {
      const loc = await detectCurrentLocation();
      addrCoords = { lat: loc.lat, lng: loc.lng };
      slot.querySelector("#saddr-maps").value = loc.mapsUrl;
      if (st) st.innerHTML = `تم تحديد موقعك: <span dir="ltr">${loc.lat}, ${loc.lng}</span>${loc.accuracy ? ` (دقة تقريبية ${loc.accuracy}م)` : ""}`;
      haptic("success");
      if (span) span.textContent = "تم التحديد";
    } catch (err) {
      if (st) st.textContent = err.message;
      if (span) span.textContent = orig;
    } finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
  });
  slot.querySelector("#btn-saddr-cancel")?.addEventListener("click", () => {
    ctx.closeSheet();
    loadSavedAddresses(container, ctx);
  });
  slot.querySelector("#form-saved-address")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = (id) => slot.querySelector(id)?.value || "";
    const input = {
      label: val("#saddr-label"),
      recipientName: val("#saddr-name"),
      phone: val("#saddr-phone"),
      country: val("#saddr-country"),
      region: val("#saddr-region"),
      city: val("#saddr-city"),
      zoneId: existing?.zoneId || "",
      detail: val("#saddr-detail"),
      mapsUrl: val("#saddr-maps"), lat: addrCoords.lat, lng: addrCoords.lng,
      notes: val("#saddr-notes"),
      isDefault: slot.querySelector("#saddr-default")?.checked === true
    };
    const errors = validateAddress(input);
    if (errors.length) return ctx.showToast(errors[0], "warning");
    const btn = slot.querySelector("#btn-saddr-save");
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    const span = btn.querySelector("span");
    if (span) span.textContent = "جارٍ الحفظ...";
    try {
      await saveSavedAddress(input, existing?.id || null);
      haptic("success");
      ctx.closeSheet();
      ctx.showToast(isEdit ? "حُفظ تعديل العنوان في حسابك." : "حُفظ العنوان في حسابك.", "success");
      await loadSavedAddresses(container, ctx);
    } catch (err) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      if (span) span.textContent = isEdit ? "حفظ التعديل" : "حفظ العنوان";
      ctx.showToast(err?.message || "تعذر حفظ العنوان حالياً.", "danger");
    }
  });
}

export const SettingsEngine = {
  renderSettings
};
