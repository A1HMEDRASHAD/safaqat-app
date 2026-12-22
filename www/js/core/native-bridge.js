/* SAAD core — NativeAndroidBridge (Task 1/12). The ONLY layer allowed to talk
   to Capacitor.Plugins.SaadNative for core purposes. Safe web fallback. */

import { AppEventBus, APP_EVENTS } from "./event-bus.js";
import { activeFlags, isFeatureEnabled } from "./feature-flags.js";

const state = {
  started: false,
  isNative: false,
  bridgeAlive: false,
  environment: null,
  online: typeof navigator !== "undefined" ? navigator.onLine !== false : true,
  insets: null,
  systemDark: null,
  hapticsEnabled: true
};

export function applyWindowInsets(data) {
  if (!data || typeof document === "undefined") return null;
  const num = (v) => Math.max(0, Number(v) || 0);
  const insets = { top: num(data.top), bottom: num(data.bottom), left: num(data.left), right: num(data.right), ime: num(data.ime) };
  state.insets = insets;
  const root = document.documentElement.style;
  root.setProperty("--saad-inset-top", insets.top + "px");
  root.setProperty("--saad-inset-bottom", insets.bottom + "px");
  root.setProperty("--saad-inset-left", insets.left + "px");
  root.setProperty("--saad-inset-right", insets.right + "px");
  root.setProperty("--saad-ime-height", insets.ime + "px");
  return insets;
}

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
          const d = data || {};
          AppEventBus.emit(APP_EVENTS.NATIVE_EVENT_RECEIVED, d);
          if (d.type === "windowInsetsChanged") { applyWindowInsets(d); AppEventBus.emit(APP_EVENTS.WINDOW_INSETS_CHANGED, state.insets); }
          if (d.type === "systemThemeChanged") { state.systemDark = Boolean(d.isDarkModeSystem); AppEventBus.emit(APP_EVENTS.SYSTEM_THEME_CHANGED, { isDark: state.systemDark }); }
          if (d.type === "backPressed") AppEventBus.emit(APP_EVENTS.BACK_PRESSED, d);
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
  async triggerHaptic(style = "selection") {
    try { state.hapticsEnabled = localStorage.getItem("saad_haptics_v1") !== "off"; } catch (_) {}
    if (!state.hapticsEnabled) return false;
    const native = plugin();
    if (!state.isNative || !native?.triggerHaptic) return false;
    try { await native.triggerHaptic({ style }); return true; } catch (_) { return false; }
  },
  async setSystemBarsAppearance(isDarkTheme) {
    const native = plugin();
    if (!state.isNative || !native?.setSystemBarsAppearance) return false;
    try { await native.setSystemBarsAppearance({ isDarkTheme: Boolean(isDarkTheme) }); return true; } catch (_) { return false; }
  },
  async notifyAppReady() {
    const native = plugin();
    if (!state.isNative || !native?.notifyAppReady) return false;
    try { await native.notifyAppReady(); return true; } catch (_) { return false; }
  },
  async exitApp() {
    const native = plugin();
    if (!state.isNative || !native?.exitApp) return false;
    try { await native.exitApp(); return true; } catch (_) { return false; }
  },
  async enableContentShield(bookId="") { const n=plugin(); return n?.enableContentShield ? n.enableContentShield({bookId}) : null; },
  async disableContentShield() { const n=plugin(); return n?.disableContentShield ? n.disableContentShield() : null; },
  async getContentShieldStatus() { const n=plugin(); return n?.getContentShieldStatus ? n.getContentShieldStatus() : {isCloudShieldActive:false,flagSecureApplied:false}; },
  isNative() { return state.isNative; },
  async setKeepScreenOn(enabled) { const n=plugin(); return n?.setKeepScreenOn ? n.setKeepScreenOn({enabled:Boolean(enabled)}) : null; },
  async setVolumeKeyNavigation(enabled) { const n=plugin(); return n?.setVolumeKeyNavigation ? n.setVolumeKeyNavigation({enabled:Boolean(enabled)}) : null; },
  async setReaderBrightness(mode, value) { const n=plugin(); return n?.setReaderBrightness ? n.setReaderBrightness({mode, value}) : null; },
  async getReaderBrightness() { const n=plugin(); return n?.getReaderBrightness ? n.getReaderBrightness() : {mode:"system", value:1}; },
  async setImmersiveMode(enabled) { const n=plugin(); return n?.setImmersiveMode ? n.setImmersiveMode({enabled:Boolean(enabled)}) : null; },
  async getDisplayMetrics() { const n=plugin(); return n?.getDisplayMetrics ? n.getDisplayMetrics() : null; },
  async getReaderErgonomicsStatus() { const n=plugin(); return n?.getReaderErgonomicsStatus ? n.getReaderErgonomicsStatus() : null; },
  async consumePendingIncomingFile() { const n=plugin(); const m=n?.consumePendingIncomingFile||n?.consumePendingFile; return m ? m.call(n) : {hasFile:false}; },
  async deleteLocalImportedFile(sha256OrFileName) { const n=plugin(); return n?.deleteLocalImportedFile ? n.deleteLocalImportedFile({sha256OrFileName}) : null; },
  async shareNative(opts={}) { const n=plugin(); return n?.shareNative ? n.shareNative(opts) : null; },
  async consumePendingDeepLink() { const n=plugin(); return n?.consumePendingDeepLink ? n.consumePendingDeepLink() : {hasLink:false}; },
  async setDynamicShortcuts(shortcuts=[]) { const n=plugin(); return n?.setDynamicShortcuts ? n.setDynamicShortcuts({shortcuts}) : null; },
  async clearDynamicShortcuts() { const n=plugin(); return n?.clearDynamicShortcuts ? n.clearDynamicShortcuts() : null; },
  async getShortcutsDiagnostics() { const n=plugin(); return n?.getShortcutsDiagnostics ? n.getShortcutsDiagnostics() : null; },
  async podcastLoadAndPlay(opts={}) { const n=plugin(); return n?.podcastLoadAndPlay ? n.podcastLoadAndPlay(opts) : null; },
  async podcastPlay() { const n=plugin(); return n?.podcastPlay ? n.podcastPlay() : null; },
  async podcastPause() { const n=plugin(); return n?.podcastPause ? n.podcastPause() : null; },
  async podcastTogglePlay() { const n=plugin(); return n?.podcastTogglePlay ? n.podcastTogglePlay() : null; },
  async podcastStop() { const n=plugin(); return n?.podcastStop ? n.podcastStop() : null; },
  async podcastSeekTo(positionMs) { const n=plugin(); return n?.podcastSeekTo ? n.podcastSeekTo({positionMs}) : null; },
  async podcastSkipBy(deltaMs) { const n=plugin(); return n?.podcastSkipBy ? n.podcastSkipBy({deltaMs}) : null; },
  async podcastSetSpeed(speed) { const n=plugin(); return n?.podcastSetSpeed ? n.podcastSetSpeed({speed}) : null; },
  async podcastSetSleepTimer(minutes, endOfEpisode) { const n=plugin(); return n?.podcastSetSleepTimer ? n.podcastSetSleepTimer({minutes, endOfEpisode:Boolean(endOfEpisode)}) : null; },
  async podcastGetState() { const n=plugin(); return n?.podcastGetState ? n.podcastGetState() : null; },
  async podcastWriteOfflineChunk(opts={}) { const n=plugin(); return n?.podcastWriteOfflineChunk ? n.podcastWriteOfflineChunk(opts) : null; },
  async podcastSyncAutoCatalog(items=[]) { const n=plugin(); return n?.podcastSyncAutoCatalog ? n.podcastSyncAutoCatalog({items}) : null; },
  async podcastCastStatus() { const n=plugin(); return n?.podcastCastStatus ? n.podcastCastStatus() : {available:false,connected:false,deviceName:""}; },
  async podcastCastRoutes() { const n=plugin(); return n?.podcastCastRoutes ? n.podcastCastRoutes() : {available:false,routes:[]}; },
  async podcastCastSelectRoute(routeId) { const n=plugin(); return n?.podcastCastSelectRoute ? n.podcastCastSelectRoute({routeId}) : null; },
  async podcastCastDisconnect() { const n=plugin(); return n?.podcastCastDisconnect ? n.podcastCastDisconnect() : null; },
  async getFileGatewaysStatus() { const n=plugin(); return n?.getFileGatewaysStatus ? n.getFileGatewaysStatus() : {fileGatewaysReady:false,fileProviderConfigured:false,localBooksCount:0}; },
  async downloadStart(opts={}) { const n=plugin(); return n?.downloadStart ? n.downloadStart(opts) : null; },
  async downloadPause(id) { const n=plugin(); return n?.downloadPause ? n.downloadPause({id}) : null; },
  async downloadResume(id) { const n=plugin(); return n?.downloadResume ? n.downloadResume({id}) : null; },
  async downloadCancel(id) { const n=plugin(); return n?.downloadCancel ? n.downloadCancel({id}) : null; },
  async downloadDeleteOffline(id, type) { const n=plugin(); return n?.downloadDeleteOffline ? n.downloadDeleteOffline({id, type}) : null; },
  async downloadGetQueue() { const n=plugin(); return n?.downloadGetQueue ? n.downloadGetQueue() : {items:[]}; },
  async reminderSetConfig(cfg={}) { const n=plugin(); return n?.reminderSetConfig ? n.reminderSetConfig(cfg) : null; },
  async reminderGetConfig() { const n=plugin(); return n?.reminderGetConfig ? n.reminderGetConfig() : null; },
  async reminderMarkReadToday(lastBookTitle="", bookId="") { const n=plugin(); return n?.reminderMarkReadToday ? n.reminderMarkReadToday({lastBookTitle, bookId: String(bookId || "")}) : null; },
  async bookRemindersSetConfig(list=[]) { const n=plugin(); return n?.bookRemindersSetConfig ? n.bookRemindersSetConfig({remindersJson: JSON.stringify(Array.isArray(list) ? list : [])}) : null; },
  async bookRemindersGetConfig() { const n=plugin(); return n?.bookRemindersGetConfig ? n.bookRemindersGetConfig() : null; },
  async notificationsGetPermissionState() { const n=plugin(); return n?.notificationsGetPermissionState ? n.notificationsGetPermissionState() : {granted:false,state:"prompt"}; },
  async notificationsRequestPermission() { const n=plugin(); return n?.notificationsRequestPermission ? n.notificationsRequestPermission() : null; },
  async openSystemNotificationSettings() { const n=plugin(); return n?.openSystemNotificationSettings ? n.openSystemNotificationSettings() : null; },
  async storageGetBreakdown() { const n=plugin(); return n?.storageGetBreakdown ? n.storageGetBreakdown() : null; },
  async storageClearCategory(category) { const n=plugin(); return n?.storageClearCategory ? n.storageClearCategory({category}) : null; },
  async widgetsSyncSnapshot(snapshot={}) { const n=plugin(); return n?.widgetsSyncSnapshot ? n.widgetsSyncSnapshot(snapshot) : null; },
  async statsGetNativeSummary() { const n=plugin(); return n?.statsGetNativeSummary ? n.statsGetNativeSummary() : null; },
  async statsGetNativeDelta() { const n=plugin(); return n?.statsGetNativeDelta ? n.statsGetNativeDelta() : null; },
  async widgetsCanPin() { const n=plugin(); return n?.widgetsCanPin ? n.widgetsCanPin() : {supported:false}; },
  async widgetsRequestPin(widgetType) { const n=plugin(); return n?.widgetsRequestPin ? n.widgetsRequestPin({widgetType}) : null; },
  async widgetsGetDiagnostics() { const n=plugin(); return n?.widgetsGetDiagnostics ? n.widgetsGetDiagnostics() : null; },
  async securityGetStatus() { const n=plugin(); return n?.securityGetStatus ? n.securityGetStatus() : null; },
  async securitySetBiometricLock(enabled) { const n=plugin(); return n?.securitySetBiometricLock ? n.securitySetBiometricLock({enabled:Boolean(enabled)}) : null; },
  async securitySetRecentsPrivacy(enabled) { const n=plugin(); return n?.securitySetRecentsPrivacy ? n.securitySetRecentsPrivacy({enabled:Boolean(enabled)}) : null; },
  async securitySetRelockTimeout(seconds) { const n=plugin(); return n?.securitySetRelockTimeout ? n.securitySetRelockTimeout({seconds:Number(seconds)}) : null; },
  async securityLockNow() { const n=plugin(); return n?.securityLockNow ? n.securityLockNow() : null; },
  async securityOpenDeviceEnrollmentSettings() { const n=plugin(); return n?.securityOpenDeviceEnrollmentSettings ? n.securityOpenDeviceEnrollmentSettings() : null; },
  async quickTileGetStatus() { const n=plugin(); return n?.quickTileGetStatus ? n.quickTileGetStatus() : {supported:false,canRequestOneTapAdd:false,mode:"smart"}; },
  async quickTileSetMode(mode) { const n=plugin(); return n?.quickTileSetMode ? n.quickTileSetMode({mode}) : null; },
  async quickTileRequestAdd() { const n=plugin(); return n?.quickTileRequestAdd ? n.quickTileRequestAdd() : {result:"unsupported_sdk"}; },
  async quickTileRefresh() { const n=plugin(); return n?.quickTileRefresh ? n.quickTileRefresh() : null; },
  async processTextGetEnabled() { const n=plugin(); return n?.processTextGetEnabled ? n.processTextGetEnabled() : {enabled:true}; },
  async processTextSetEnabled(enabled) { const n=plugin(); return n?.processTextSetEnabled ? n.processTextSetEnabled({enabled:Boolean(enabled)}) : null; },
  async consumePendingProcessText() { const n=plugin(); return n?.consumePendingProcessText ? n.consumePendingProcessText() : {hasText:false}; },
  async pickBooksFromDriveOrDevice(allowMultiple=true) { const n=plugin(); return n?.pickBooksFromDriveOrDevice ? n.pickBooksFromDriveOrDevice({allowMultiple:Boolean(allowMultiple)}) : null; },
  async driveGetAvailability() { const n=plugin(); return n?.driveGetAvailability ? n.driveGetAvailability() : {gmsAvailable:false,connected:false,accountHint:"",lastBackupAt:null,lastBackupSizeBytes:null}; },
  async driveRequestAuthorization(interactive=true) { const n=plugin(); return n?.driveRequestAuthorization ? n.driveRequestAuthorization({interactive:Boolean(interactive)}) : {authorized:false,code:"no_gms"}; },
  async driveDisconnect() { const n=plugin(); return n?.driveDisconnect ? n.driveDisconnect() : null; },
  async shareTextFile(fileName, content, mimeType="application/json") { const n=plugin(); return n?.shareTextFile ? n.shareTextFile({fileName, content, mimeType}) : null; },
  health() {
    return {
      bridgeAlive: state.bridgeAlive,
      isNative: state.isNative,
      online: state.online,
      androidSdk: state.environment?.sdkInt ?? null,
      deviceModel: state.environment?.model ?? null,
      environment: state.environment,
      coreEnabled: isFeatureEnabled("task01CoreBridge"),
      nativeFeelEnabled: isFeatureEnabled("FEATURE_NATIVE_FEEL"),
      edgeToEdge: Boolean(state.insets),
      windowInsets: state.insets,
      systemDark: state.systemDark,
      themeMode: (() => { try { return localStorage.getItem("saad_theme_v1") || "dark"; } catch (_) { return "dark"; } })(),
      hapticsEnabled: (() => { try { return localStorage.getItem("saad_haptics_v1") !== "off"; } catch (_) { return true; } })(),
      readerErgonomics: (typeof window !== "undefined" && window.__SAAD_READER_ERGO__) || null,
      fileGateways: (typeof window !== "undefined" && window.__SAAD_FILE_GATEWAYS__) || null,
      appLinksShortcuts: (typeof window !== "undefined" && window.__SAAD_SHORTCUTS__) || null,
      autoCast: (typeof window !== "undefined" && window.__SAAD_AUTO_CAST__) || null,
      downloads: (typeof window !== "undefined" && window.__SAAD_DOWNLOADS__) || null,
      stats: (typeof window !== "undefined" && window.__SAAD_STATS__) || null,
      security: (typeof window !== "undefined" && window.__SAAD_SECURITY__) || null,
      systemTouches: (typeof window !== "undefined" && window.__SAAD_SYSTEM_TOUCHES__) || null,
      readShield: (typeof window !== "undefined" && window.__SAAD_READ_SHIELD__) || null,
      globalPodcasts: (typeof window !== "undefined" && window.__SAAD_GLOBAL_PODCASTS__) || { podcastIndexBridgeReady: null, opmlEngineReady: true },
      drive: (typeof window !== "undefined" && window.__SAAD_DRIVE__) || { driveGmsAvailable: null, driveConnected: false, driveScopeUsed: "drive.file", lastBackupAt: null },
      driveGmsAvailable: (typeof window !== "undefined" && window.__SAAD_DRIVE__?.driveGmsAvailable) ?? null,
      driveConnected: Boolean(typeof window !== "undefined" && window.__SAAD_DRIVE__?.driveConnected),
      driveScopeUsed: "drive.file",
      lastBackupAt: (typeof window !== "undefined" && window.__SAAD_DRIVE__?.lastBackupAt) || null,
      completedNativeTasks: "12/12",
      podcast: (typeof window !== "undefined" && window.__SAAD_PODCAST_ENGINE__) || { podcastEngine: state.isNative ? "media3_native" : "web_audio", state: null },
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
