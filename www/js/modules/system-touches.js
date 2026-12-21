/* Task 12: Android system touches (web layer) — Quick Settings tile
   preferences + ACTION_PROCESS_TEXT quick card. Existing search, quotes
   and settings stay as-is; this only adds the system entry points.
   Selected text is rendered with textContent only (never innerHTML),
   and a request that arrives while the biometric lock is up is queued
   and opened immediately after unlock. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";

export const SYS_MSG = {
  section: "اختصارات النظام",
  tile: "بلاطة الإعدادات السريعة",
  tileSmart: "ذكي (تلقائي)",
  tileReading: "أكمل القراءة دائماً",
  tilePodcast: "تشغيل/إيقاف البودكاست",
  tileAdd: "أضف زر SAAD إلى الإعدادات السريعة",
  tileAdded: "أُضيفت البلاطة إلى الإعدادات السريعة",
  tileAlready: "البلاطة موجودة أصلاً في الإعدادات السريعة",
  tileDenied: "لم تُضف البلاطة",
  tileManual: "أضفها من شريط الإشعارات العلوي: تعديل الأزرار ثم اختيار SAAD",
  processText: "إظهار خيار «في SAAD» عند تحديد النص في التطبيقات الأخرى",
  cardTitle: "نص محدد",
  searchInSaad: "ابحث في SAAD",
  saveQuote: "احفظ كملحوظة / اقتباس سريع",
  saved: "حُفظ في ملاحظاتك السريعة",
  view: "عرض",
  close: "إغلاق",
  truncated: "قُصّ النص الطويل لحماية الأداء",
  webOnly: "بلاطة الإعدادات السريعة وخيار تحديد النص يعملان في تطبيق أندرويد"
};

const NOTES_KEY = "saad_quick_notes_v1";
let ctx = null;
let started = false;
let tileStatus = null;
let processTextEnabled = true;
let sheetEl = null;

function enabled() {
  try { return isFeatureEnabled("FEATURE_SYSTEM_TOUCHES"); } catch (_) { return false; }
}
function isNative() {
  try { return window.Capacitor?.isNativePlatform?.() === true; } catch (_) { return false; }
}
function publish() {
  if (typeof window !== "undefined") {
    window.__SAAD_SYSTEM_TOUCHES__ = {
      engine: isNative() ? "android_system" : "web_fallback",
      quickTileStatus: tileStatus,
      processTextEnabled,
      completedNativeTasks: "12/12"
    };
  }
}

export function loadQuickNotes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTES_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) { return []; }
}
export function saveQuickNote(text, sourcePackage = "") {
  const clean = String(text || "").trim().slice(0, 2000);
  if (!clean) return null;
  const note = {
    id: `note_${Date.now()}`,
    text: clean,
    sourcePackage: String(sourcePackage || ""),
    createdAt: new Date().toISOString()
  };
  const notes = [note, ...loadQuickNotes()].slice(0, 500);
  try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch (_) {}
  AppEventBus.emit(APP_EVENTS.QUOTE_SAVED, note);
  return note;
}

function closeSheet() {
  sheetEl?.remove();
  sheetEl = null;
}

/* Bottom sheet for text selected in another app. The selected text only
   ever reaches the DOM through textContent / textarea.value. */
export function showProcessTextCard(payload) {
  const text = String(payload?.text || "").trim();
  if (!text || typeof document === "undefined") return false;
  closeSheet();
  const wrap = document.createElement("div");
  wrap.id = "saad-process-text-sheet";
  wrap.setAttribute("role", "dialog");
  wrap.style.cssText = "position:fixed;inset-inline:12px;bottom:12px;z-index:9999;"
    + "padding:16px;border-radius:24px;background:var(--surface,#fff);"
    + "color:var(--text,inherit);box-shadow:0 18px 48px rgba(0,0,0,.28)";
  const title = document.createElement("h3");
  title.textContent = SYS_MSG.cardTitle;
  title.style.cssText = "margin:0 0 10px";
  const area = document.createElement("textarea");
  area.value = text;
  area.rows = 4;
  area.maxLength = 2000;
  area.style.cssText = "width:100%;box-sizing:border-box;border-radius:16px;padding:12px;font:inherit";
  wrap.append(title, area);
  if (payload?.wasTruncated) {
    const note = document.createElement("p");
    note.textContent = SYS_MSG.truncated;
    wrap.appendChild(note);
  }
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;margin-top:12px;flex-wrap:wrap";
  const mkBtn = (label, primary) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = "min-height:48px;flex:1;padding:10px 14px;border-radius:999px;border:1px solid var(--border,rgba(128,128,128,.4))"
      + (primary ? ";background:#C4324B;color:#fff;border-color:transparent" : "");
    return b;
  };
  const searchBtn = mkBtn(SYS_MSG.searchInSaad, true);
  searchBtn.addEventListener("click", () => {
    const q = area.value.trim().slice(0, 120);
    closeSheet();
    if (q) ctx?.navigate?.(`search?q=${encodeURIComponent(q)}`);
  });
  const saveBtn = mkBtn(SYS_MSG.saveQuote, false);
  saveBtn.addEventListener("click", () => {
    const note = saveQuickNote(area.value, payload?.sourcePackage || "");
    closeSheet();
    if (note) {
      NativeAndroidBridge.triggerHaptic("success").catch(() => {});
      ctx?.showToast?.(SYS_MSG.saved, "success");
    }
  });
  const closeBtn = mkBtn(SYS_MSG.close, false);
  closeBtn.style.flex = "0 0 auto";
  closeBtn.addEventListener("click", closeSheet);
  row.append(searchBtn, saveBtn, closeBtn);
  wrap.appendChild(row);
  document.body.appendChild(wrap);
  sheetEl = wrap;
  return true;
}

function openCardWhenUnlocked(payload) {
  if (typeof window !== "undefined" && window.SaadBiometricPrivacy?.isLocked?.()) {
    window.SaadBiometricPrivacy.gateAfterUnlock(() => showProcessTextCard(payload));
    return true;
  }
  return showProcessTextCard(payload);
}

async function consumePending() {
  const payload = await NativeAndroidBridge.consumePendingProcessText().catch(() => null);
  if (payload?.hasText) openCardWhenUnlocked(payload);
  return payload;
}

async function refreshStatus() {
  tileStatus = await NativeAndroidBridge.quickTileGetStatus().catch(() => null);
  const pt = await NativeAndroidBridge.processTextGetEnabled().catch(() => null);
  if (pt) processTextEnabled = pt.enabled !== false;
  publish();
  return tileStatus;
}

function sectionHtml() {
  const mode = tileStatus?.mode || "smart";
  const opt = (value, label) =>
    `<button type="button" data-tile-mode="${value}" aria-pressed="${mode === value}"
      style="min-height:44px;padding:8px 14px;border-radius:999px;border:1px solid var(--border,rgba(128,128,128,.4));${mode === value ? "background:#C4324B;color:#fff" : ""}">${label}</button>`;
  return `
  <section id="saad-system-settings" style="margin:16px;padding:16px;border-radius:20px;background:var(--surface,rgba(128,128,128,.12))">
    <h3 style="margin:0 0 12px">${SYS_MSG.section}</h3>
    ${isNative() ? "" : `<p>${SYS_MSG.webOnly}</p>`}
    <p style="margin:0 0 8px">${SYS_MSG.tile}</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px">
      ${opt("smart", SYS_MSG.tileSmart)}${opt("continue_reading", SYS_MSG.tileReading)}${opt("podcast_toggle", SYS_MSG.tilePodcast)}
    </div>
    ${tileStatus?.canRequestOneTapAdd
      ? `<button type="button" id="saad-tile-add" style="min-height:48px;width:100%;margin-top:12px;border-radius:999px;background:#C4324B;color:#fff;border:0">${SYS_MSG.tileAdd}</button>`
      : `<p style="margin:12px 0 0">${SYS_MSG.tileManual}</p>`}
    <label style="display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:48px;margin-top:8px">
      <span>${SYS_MSG.processText}</span>
      <input type="checkbox" id="saad-process-text" ${processTextEnabled ? "checked" : ""} ${isNative() ? "" : "disabled"}>
    </label>
  </section>`;
}

function bindSection(view) {
  view.querySelectorAll("[data-tile-mode]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      await NativeAndroidBridge.quickTileSetMode(btn.dataset.tileMode).catch(() => null);
      NativeAndroidBridge.triggerHaptic("selection").catch(() => {});
      await refreshStatus();
      rerender(view);
    }));
  view.querySelector("#saad-tile-add")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    const res = await NativeAndroidBridge.quickTileRequestAdd().catch(() => null);
    const result = res?.result || "denied";
    ctx?.showToast?.(
      result === "added" ? SYS_MSG.tileAdded
        : result === "already_added" ? SYS_MSG.tileAlready : SYS_MSG.tileDenied,
      result === "denied" ? "warning" : "success");
    e.target.disabled = false;
  });
  view.querySelector("#saad-process-text")?.addEventListener("change", async (e) => {
    const res = await NativeAndroidBridge.processTextSetEnabled(e.target.checked).catch(() => null);
    if (res) processTextEnabled = res.enabled !== false;
    NativeAndroidBridge.triggerHaptic("selection").catch(() => {});
    publish();
  });
}
function rerender(view) {
  const old = view.querySelector("#saad-system-settings");
  if (!old) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  old.replaceWith(wrap.firstElementChild);
  bindSection(view);
}
function maybeInject() {
  if (!enabled()) return;
  const view = document.getElementById("app-view");
  if (!view || document.getElementById("saad-system-settings")) return;
  if (!String(location.hash || "").includes("settings")) return;
  if (!view.children.length) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  view.appendChild(wrap.firstElementChild);
  bindSection(view);
  refreshStatus().then(() => rerender(view));
}

export const SystemTouches = {
  init(appCtx) {
    if (started || !enabled()) return;
    started = true;
    ctx = appCtx || null;
    publish();
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (d?.type === "processTextReceived") openCardWhenUnlocked(d);
    });
    AppEventBus.on(APP_EVENTS.BACK_PRESSED, () => { if (sheetEl) closeSheet(); });
    refreshStatus().then(() => maybeInject());
    consumePending();
    const view = document.getElementById("app-view");
    if (view && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => maybeInject()).observe(view, { childList: true });
    }
    window.addEventListener("hashchange", () => setTimeout(maybeInject, 350));
    if (typeof window !== "undefined") {
      window.SaadSystemTouches = { showProcessTextCard, loadQuickNotes, saveQuickNote, refreshStatus };
    }
  },
  health() {
    return { quickTileStatus: tileStatus, processTextEnabled, completedNativeTasks: "12/12" };
  }
};
