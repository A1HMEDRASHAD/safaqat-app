/* SAAD core — I18nEngine (languages step 2: foundation + ar + en + tr).
   Offline-first: dictionaries are bundled (www/locales/*.json are the
   source of truth; www/js/locales-en.js is the generated runtime copy).
   Mode "system" follows the device: Android per-app locale via
   NativeAndroidBridge.getAppLocale(), navigator.language on the web.
   Routing: ar*->ar, tr*->tr, es*->es, fr*->fr, zh*->zh-CN, else en.
   Only completed languages are selectable (step 2: ar, en, tr); a system
   language that is not completed yet falls back to English until its
   step is approved. Live cloud/user content is never machine-translated. */

import { AppEventBus, APP_EVENTS } from "./event-bus.js";
import { NativeAndroidBridge } from "./native-bridge.js";

export const SUPPORTED_LOCALES = Object.freeze(["ar", "en", "tr", "es", "fr", "zh-CN"]);
export const COMPLETED_LOCALES = Object.freeze(["ar", "en", "tr"]);
export const LOCALE_META = Object.freeze({
  ar: { label: "العربية", sub: "Arabic", dir: "rtl", intl: "ar-EG" },
  en: { label: "English", sub: "الإنجليزية", dir: "ltr", intl: "en-US" },
  tr: { label: "Türkçe", sub: "التركية", dir: "ltr", intl: "tr-TR" },
  es: { label: "Español", sub: "الإسبانية", dir: "ltr", intl: "es-ES" },
  fr: { label: "Français", sub: "الفرنسية", dir: "ltr", intl: "fr-FR" },
  "zh-CN": { label: "简体中文", sub: "الصينية المبسطة", dir: "ltr", intl: "zh-CN" }
});

const MODE_KEY = "saad-lang-mode";
const LEGACY_KEY = "saad-lang";

export function routeSystemLocale(tag) {
  const t = String(tag || "").toLowerCase();
  if (t.startsWith("ar")) return "ar";
  if (t.startsWith("tr")) return "tr";
  if (t.startsWith("es")) return "es";
  if (t.startsWith("fr")) return "fr";
  if (t.startsWith("zh")) return "zh-CN";
  return "en";
}

function readMode() {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (m === "system" || COMPLETED_LOCALES.includes(m)) return m;
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (COMPLETED_LOCALES.includes(legacy)) return legacy;
  } catch (_) {}
  return "system";
}

const state = {
  mode: typeof localStorage !== "undefined" ? readMode() : "system",
  systemLocale: null,
  activeLocale: "ar",
  native: null
};

function resolveActive() {
  if (state.mode !== "system") return state.mode;
  const routed = routeSystemLocale(state.systemLocale ||
    (typeof navigator !== "undefined" ? navigator.language : "ar"));
  return COMPLETED_LOCALES.includes(routed) ? routed : "en";
}

function applyDocumentLocale() {
  if (typeof document === "undefined") return;
  const meta = LOCALE_META[state.activeLocale] || LOCALE_META.ar;
  const root = document.documentElement;
  root.lang = state.activeLocale;
  root.dir = meta.dir;
  root.classList.toggle("is-rtl", meta.dir === "rtl");
  root.classList.toggle("is-ltr", meta.dir === "ltr");
}

function persist() {
  try {
    localStorage.setItem(MODE_KEY, state.mode);
    localStorage.setItem(LEGACY_KEY, state.activeLocale);
  } catch (_) {}
}

function emitChanged() {
  const detail = {
    mode: state.mode,
    activeLocale: state.activeLocale,
    systemLocale: state.systemLocale,
    isRtl: state.activeLocale === "ar"
  };
  AppEventBus.emit(APP_EVENTS.LOCALE_CHANGED, detail);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("saad:langchange", { detail }));
  }
}

export const I18nEngine = {
  get mode() { return state.mode; },
  get activeLocale() { return state.activeLocale; },
  get systemLocale() { return state.systemLocale; },
  get isRtl() { return state.activeLocale === "ar"; },
  completedLocales: COMPLETED_LOCALES,
  supportedLocales: SUPPORTED_LOCALES,
  meta: LOCALE_META,

  async init() {
    state.systemLocale = typeof navigator !== "undefined" ? navigator.language : null;
    try {
      const native = await NativeAndroidBridge.getAppLocale();
      if (native) {
        state.native = native;
        if (native.systemLocale) state.systemLocale = native.systemLocale;
        if (native.mode && native.mode !== "system" && COMPLETED_LOCALES.includes(native.activeLocale)) {
          state.mode = native.activeLocale;
        } else if (native.mode === "system" && readMode() === "system") {
          state.mode = "system";
        }
      }
    } catch (_) {}
    state.activeLocale = resolveActive();
    applyDocumentLocale();
    persist();
    return this.health();
  },

  /* t('settings.language') or t('stats.minutes_read', {count: 5}).
     Named keys live in www/locales/*.json under "named"; the classic
     runtime (www/js/i18n.js) owns DOM phrase translation. */
  t(key, params) {
    const named = (typeof window !== "undefined" && window.SAAD_LOCALE_NAMED) || {};
    const table = named[state.activeLocale] || named.ar || {};
    let text = table[key] || (named.ar && named.ar[key]) || key;
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.replaceAll(`{${name}}`, String(value));
      }
    }
    return text;
  },

  translateString(src) {
    if (typeof window !== "undefined" && window.SaadI18n?.translateString) {
      return window.SaadI18n.translateString(src);
    }
    return src;
  },

  async setLocale(mode) {
    if (mode !== "system" && !COMPLETED_LOCALES.includes(mode)) return false;
    state.mode = mode;
    state.activeLocale = resolveActive();
    applyDocumentLocale();
    persist();
    try { await NativeAndroidBridge.setAppLocale(mode); } catch (_) {}
    if (typeof window !== "undefined" && window.SaadI18n?.apply) window.SaadI18n.apply();
    emitChanged();
    return true;
  },

  async openSystemSettings() {
    try { return await NativeAndroidBridge.openSystemAppLanguageSettings(); }
    catch (_) { return false; }
  },

  /* Re-sync after returning from Android system language settings. */
  async syncFromNative() {
    try {
      const native = await NativeAndroidBridge.getAppLocale();
      if (!native) return false;
      state.native = native;
      if (native.systemLocale) state.systemLocale = native.systemLocale;
      const next = native.mode === "system" || !COMPLETED_LOCALES.includes(native.activeLocale)
        ? resolveActive() : native.activeLocale;
      if (next !== state.activeLocale) {
        state.activeLocale = next;
        if (native.mode !== "system") state.mode = next;
        applyDocumentLocale();
        persist();
        if (typeof window !== "undefined" && window.SaadI18n?.apply) window.SaadI18n.apply();
        emitChanged();
        return true;
      }
    } catch (_) {}
    return false;
  },

  health() {
    const leak = typeof window !== "undefined" && window.SaadI18n?.leakScan
      ? window.SaadI18n.leakScan() : null;
    return {
      mode: state.mode,
      activeLocale: state.activeLocale,
      systemLocale: state.systemLocale,
      isRtl: state.isRtl,
      completedLocales: [...COMPLETED_LOCALES],
      native: state.native,
      arabicLeak: leak
    };
  }
};

if (typeof window !== "undefined") {
  window.SaadI18nEngine = I18nEngine;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) I18nEngine.syncFromNative();
  });
}
