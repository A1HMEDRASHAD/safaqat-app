/* Task 4: Native Reader Ergonomics. Isolated module: keep-screen-on
   (improves existing readerKeepAwake), volume-key page turn with podcast
   guard, independent window brightness (existing veil stays web fallback),
   true immersive synced with reader bars, split-screen resilience.
   Never touches FLAG_SECURE (Task 3) or Edge-to-Edge appearance (Task 2). */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";

const KEY = "saad_reader_ergonomics_v1";
const defaults = { volumeNav: true, volumeReverse: false, immersive: true,
  brightnessMode: "system", brightnessValue: 0.7 };
let prefs = { ...defaults };
try { prefs = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch (_) {}
const state = { readerOpen: false, podcastPlaying: false, multiWindow: false,
  barsVisible: true, volumeNavActive: false, immersiveActive: false, keepScreenOn: false };
let hooks = { turnPage: null, getKeepAwake: () => true, setKeepAwake: null, haptic: null };
let resizeTimer = null, observer = null;

function save() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (_) {} publish(); }
function publish() {
  if (typeof window !== "undefined") window.__SAAD_READER_ERGO__ = ReaderErgonomics.status();
}
async function applyVolume() {
  const on = state.readerOpen && prefs.volumeNav && !state.podcastPlaying;
  state.volumeNavActive = Boolean(on);
  await NativeAndroidBridge.setVolumeKeyNavigation(on).catch(() => {});
  publish();
}
async function applyImmersive() {
  const on = state.readerOpen && prefs.immersive && !state.barsVisible && !state.multiWindow;
  state.immersiveActive = Boolean(on);
  await NativeAndroidBridge.setImmersiveMode(on).catch(() => {});
  publish();
}
async function applyBrightness() {
  const mode = state.readerOpen ? prefs.brightnessMode : "system";
  await NativeAndroidBridge.setReaderBrightness(mode, prefs.brightnessValue).catch(() => {});
  // Web fallback: existing dim veil (never replaces it on native success path harmfully;
  // native window brightness is authoritative in APK, veil mirrors on web only).
  const veil = document.getElementById("reader-brightness-veil");
  if (veil && !NativeAndroidBridge.isNative()) {
    veil.style.opacity = mode === "custom"
      ? String(Math.max(0, Math.min(0.72, (1 - prefs.brightnessValue) * 0.72)).toFixed(2)) : "0";
  }
  publish();
}
async function applyKeep() {
  state.keepScreenOn = Boolean(state.readerOpen && hooks.getKeepAwake());
  await NativeAndroidBridge.setKeepScreenOn(state.keepScreenOn).catch(() => {});
  publish();
}
async function applyAll() { await Promise.allSettled([applyKeep(), applyVolume(), applyBrightness(), applyImmersive()]); }
async function releaseAll() {
  state.volumeNavActive = state.immersiveActive = state.keepScreenOn = false;
  await Promise.allSettled([
    NativeAndroidBridge.setKeepScreenOn(false), NativeAndroidBridge.setVolumeKeyNavigation(false),
    NativeAndroidBridge.setReaderBrightness("system", prefs.brightnessValue),
    NativeAndroidBridge.setImmersiveMode(false)]);
  const veil = document.getElementById("reader-brightness-veil");
  if (veil && !NativeAndroidBridge.isNative()) veil.style.opacity = "0";
  publish();
}
function onResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    // Position is kept by reader session; only notify layout listeners.
    window.dispatchEvent(new Event("resize"));
  }, 120);
}

export const ReaderErgonomics = {
  init(h = {}) {
    hooks = { ...hooks, ...h };
    if (this._started) return; this._started = true;
    if (!isFeatureEnabled("task04")) return;
    AppEventBus.on(APP_EVENTS.READER_OPENED, () => {
      state.readerOpen = true; state.barsVisible = true;
      const root = document.getElementById("reader-root");
      if (root && typeof ResizeObserver !== "undefined") {
        observer?.disconnect(); observer = new ResizeObserver(onResize); observer.observe(root);
      }
      NativeAndroidBridge.getDisplayMetrics().then((m) => {
        if (m) { state.multiWindow = Boolean(m.isInMultiWindow); }
        applyAll();
      }).catch(() => applyAll());
    });
    AppEventBus.on(APP_EVENTS.READER_CLOSED, () => {
      state.readerOpen = false; observer?.disconnect(); observer = null; releaseAll();
    });
    AppEventBus.on(APP_EVENTS.PODCAST_STATE_CHANGED, (d) => {
      state.podcastPlaying = d?.state === "playing" || Boolean(d?.isPlaying ?? d?.playing);
      if (state.readerOpen) applyVolume();
    });
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (d?.type === "readerVolumeKey" && state.readerOpen && state.volumeNavActive) {
        const down = d.direction === "down";
        const next = prefs.volumeReverse ? !down : down;
        hooks.turnPage?.(next ? 1 : -1);
        hooks.haptic?.("selection");
      }
      if (d?.type === "multiWindowChanged") {
        state.multiWindow = Boolean(d.isInMultiWindow);
        if (state.readerOpen) { applyImmersive(); onResize(); }
        publish();
      }
    });
    publish();
  },
  prefs: () => ({ ...prefs }),
  status: () => ({ keepScreenOn: state.keepScreenOn, volumeNavActive: state.volumeNavActive,
    brightnessMode: prefs.brightnessMode, brightnessValue: prefs.brightnessValue,
    immersiveActive: state.immersiveActive, isInMultiWindow: state.multiWindow,
    podcastPlaying: state.podcastPlaying, readerOpen: state.readerOpen }),
  setBarsVisible(v) { state.barsVisible = Boolean(v); if (state.readerOpen) applyImmersive(); },
  async setPref(key, value) {
    if (!(key in defaults)) return;
    prefs[key] = value; save();
    if (!state.readerOpen) return;
    if (key === "volumeNav" || key === "volumeReverse") applyVolume();
    if (key === "immersive") applyImmersive();
    if (key.startsWith("brightness")) applyBrightness();
  },
  refreshKeep() { if (state.readerOpen) applyKeep(); },
  sectionHtml(keepOn) {
    const sw = (id, on, label) =>
      `<div class="reader-control-row"><span class="reader-control-label">${label}</span>` +
      `<button type="button" class="saad-switch ${on ? "on" : ""}" id="${id}" aria-label="${label}"></button></div>`;
    return `<div class="reader-control-row"><span class="reader-control-label" style="font-weight:700;">تجربة القراءة</span></div>` +
      `<div class="reader-control-row"><span class="reader-control-label">سطوع القارئ</span>` +
      `<input type="range" id="range-reader-brightness" min="2" max="100" value="${Math.round(prefs.brightnessValue * 100)}" style="width:150px;" /></div>` +
      sw("sw-brightness-system", prefs.brightnessMode === "system", "تلقائي (سطوع النظام)") +
      sw("sw-keep-awake", keepOn, "إبقاء الشاشة مضاءة أثناء القراءة") +
      sw("sw-volume-nav", prefs.volumeNav, "تقليب الصفحات بأزرار الصوت") +
      sw("sw-volume-reverse", prefs.volumeReverse, "عكس اتجاه الأزرار") +
      sw("sw-immersive", prefs.immersive, "ملء الشاشة أثناء القراءة");
  },
  bindSection(body, onKeepToggle) {
    const toggle = (id, fn) => body.querySelector(id)?.addEventListener("click", (e) => {
      const btn = e.currentTarget; const on = !btn.classList.contains("on");
      btn.classList.toggle("on", on); fn(on);
    });
    toggle("#sw-brightness-system", (on) => this.setPref("brightnessMode", on ? "system" : "custom"));
    toggle("#sw-volume-nav", (on) => this.setPref("volumeNav", on));
    toggle("#sw-volume-reverse", (on) => this.setPref("volumeReverse", on));
    toggle("#sw-immersive", (on) => this.setPref("immersive", on));
    body.querySelector("#range-reader-brightness")?.addEventListener("input", (e) => {
      prefs.brightnessValue = Math.max(0.02, Math.min(1, Number(e.target.value) / 100));
      prefs.brightnessMode = "custom"; save(); applyBrightness();
      body.querySelector("#sw-brightness-system")?.classList.remove("on");
    });
    body.querySelector("#sw-keep-awake")?.addEventListener("click", (e) => onKeepToggle?.(e));
  }
};
