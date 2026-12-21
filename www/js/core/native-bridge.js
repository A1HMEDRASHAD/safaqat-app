/* SAAD core — NativeAndroidBridge (Task 1/12). The ONLY layer allowed to talk
   to Capacitor.Plugins.SaadNative for core purposes. Safe web fallback. */

import { AppEventBus, APP_EVENTS } from "./event-bus.js";
import { activeFlags, isFeatureEnabled } from "./feature-flags.js";

const state = {
  started: false,
  isNative: false,
  bridgeAlive: false,
  environment: null,
  online: typeof navigator !== "undefined" ? navigator.onLine !== false : true
};

function plugin() {
  try {
    return globalThis.Capacitor?.Plugins?.SaadNative || null;
  } catch (_) {
    return null;
  }
}
function isNativePlatform() {
  try {
    return typeof globalThis.Capacitor?.isNativePlatform === "function"
      ? globalThis.Capacitor.isNativePlatform()
      : false;
  } catch (_) {
    return false;
  }
}

export const NativeAndroidBridge = {
  async init() {
    if (state.started) return this.health();
    state.started = true;
    state.isNative = isNativePlatform();

    if (typeof window !== "undefined") {
      const onConnectivity = () => {
        state.online = navigator.onLine !== false;
        AppEventBus.emit(APP_EVENTS.CONNECTIVITY_CHANGED, { online: state.online });
      };
      window.addEventListener("online", onConnectivity);
      window.addEventListener("offline", onConnectivity);
    }

    const native = state.isNative ? plugin() : null;
    if (native) {
      try {
        await native.addListener?.("nativeEvent", (data) => {
          AppEventBus.emit(APP_EVENTS.NATIVE_EVENT_RECEIVED, data || {});
        });
      } catch (_) {}
      try {
        const pong = await native.ping();
        state.bridgeAlive = Boolean(pong?.alive);
      } catch (_) {
        state.bridgeAlive = false;
      }
      try {
        state.environment = (await native.getEnvironmentInfo()) || null;
      } catch (_) {
        state.environment = null;
      }
    }
    AppEventBus.emit(APP_EVENTS.NATIVE_BRIDGE_READY, {
      isNative: state.isNative,
      bridgeAlive: state.bridgeAlive,
      environment: state.environment
    });
    return this.health();
  },
  /* Android per-app language (languages step 1). Web fallback: null/false,
     the engine then uses navigator.language + localStorage. */
  async getAppLocale() {
    const native = plugin();
    if (!state.isNative || !native?.getAppLocale) return null;
    try { return (await native.getAppLocale()) || null; } catch (_) { return null; }
  },
  async setAppLocale(locale) {
    const native = plugin();
    if (!state.isNative || !native?.setAppLocale) return false;
    try { await native.setAppLocale({ locale }); return true; } catch (_) { return false; }
  },
  async openSystemAppLanguageSettings() {
    const native = plugin();
    if (!state.isNative || !native?.openSystemAppLanguageSettings) return false;
    try {
      const ret = await native.openSystemAppLanguageSettings();
      return Boolean(ret?.opened);
    } catch (_) { return false; }
  },
  health() {
    return {
      bridgeAlive: state.bridgeAlive,
      isNative: state.isNative,
      online: state.online,
      androidSdk: state.environment?.sdkInt ?? null,
      deviceModel: state.environment?.model ?? null,
      environment: state.environment,
      coreEnabled: isFeatureEnabled("task01CoreBridge"),
      activeFlags: activeFlags(),
      registeredEventListenersCount: AppEventBus.listenerCount(),
      recentEvents: AppEventBus.recentEvents(),
      i18n: typeof window !== "undefined" && window.SaadI18nEngine ? window.SaadI18nEngine.health() : null
    };
  }
};

if (typeof window !== "undefined") {
  window.__SAAD_CORE_HEALTH__ = () => NativeAndroidBridge.health();
}
