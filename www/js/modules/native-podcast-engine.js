/* Task 7: native podcast engine (Media3 ExoPlayer on Android).
   The existing player UI, speed, sleep timer, bubble and progress saving
   already worked on the WebView <audio> element + old MediaSessionCompat
   service; this module only moves the sound itself to the native
   MediaSessionService on Android so playback survives screen-off, calls,
   Bluetooth and lock-screen controls. One engine only: on native the
   <audio> element is paused, source-less and never played; on web preview
   the existing <audio> fallback keeps working unchanged. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";
import { syncAutoCatalog, refreshCastState, castHealth } from "./auto-cast.js";

export const MSG = {
  channel: "تشغيل البودكاست",
  rewind15: "ترجيع 15 ثانية",
  forward15: "تقديم 15 ثانية",
  sleepTimer: "مؤقت النوم",
  audioError: "تعذر تشغيل الصوت حالياً، تحقق من الاتصال وحاول مجدداً",
  retry: "إعادة المحاولة"
};

let playerRef = null;
let started = false;
let lastState = null;
let lastPersistMs = 0;
let endedForId = "";
let pendingSeek = null; // {targetSec, until} — stale native ticks must not bounce a seek/resume back to 0

export function isNativePodcast() {
  try {
    return isFeatureEnabled("FEATURE_NATIVE_PODCAST")
      && typeof window !== "undefined"
      && window.Capacitor?.isNativePlatform?.() === true;
  } catch (_) { return false; }
}

function disableWebAudio(player) {
  try {
    player.audio.pause();
    player.audio.removeAttribute("src");
    player.audio.load();
  } catch (_) {}
}

function applyState(state, { progressOnly = false } = {}) {
  if (!state || !playerRef) return;
  lastState = state;
  const p = playerRef;
  if (state.episodeId && p.currentEpisode && String(state.episodeId) !== String(p.currentEpisode.id)) return;
  const wasPlaying = p.isPlaying;
  const prevPos = Number(p.currentTime || 0);
  const newPos = Number(state.positionMs) >= 0 ? Number(state.positionMs) / 1000 : prevPos;
  const advancing = newPos > prevPos + 0.25;
  p.isPlaying = Boolean(state.isPlaying) || advancing;
  // لا دوّار عالق: إن كان الموضع يتقدم فالصوت يعمل فعلاً
  p.isBuffering = state.playbackState === "buffering" && !advancing && !state.isPlaying;
  if (Number(state.positionMs) >= 0) {
    const reported = Number(state.positionMs) / 1000;
    if (pendingSeek && Date.now() < pendingSeek.until
        && Math.abs(reported - pendingSeek.targetSec) > 2.5
        && state.playbackState !== "ended") {
      // Seek/resume still landing in ExoPlayer: keep the target on screen and
      // never persist the stale (often 0) position over the saved progress.
      p.currentTime = pendingSeek.targetSec;
    } else {
      if (pendingSeek && Math.abs(reported - pendingSeek.targetSec) <= 2.5) pendingSeek = null;
      p.currentTime = reported;
    }
    if (p.currentTime > 0.5) p.lastGoodTime = p.currentTime;
  }
  if (Number(state.durationMs) > 0) p.duration = Number(state.durationMs) / 1000;
  if (Number(state.bufferedPositionMs) > 0) p.bufferedEnd = Number(state.bufferedPositionMs) / 1000;
  if (state.sleepTimerRemainingMs != null && p.sleepMode === "timed") {
    p.sleepRemainingSec = Math.ceil(Number(state.sleepTimerRemainingMs) / 1000);
  }
  if (state.error) {
    p.lastError = MSG.audioError;
    p.isPlaying = false; p.isBuffering = false;
    if (p._lastNativeErrorAt && Date.now()-p._lastNativeErrorAt<15000) {} else { p._lastNativeErrorAt=Date.now(); p.ctx?.showToast?.(MSG.audioError, "danger"); }
  }
  const ep = p.currentEpisode;
  AppEventBus.emit(APP_EVENTS.PODCAST_STATE_CHANGED, {
    playing: p.isPlaying, isPlaying: p.isPlaying, episode: ep,
    episodeId: ep?.id || state.episodeId || "", title: ep?.title || state.title || "",
    podcastTitle: ep?.podcastTitle || state.showTitle || "",
    artwork: ep?.artwork || "", engine: "media3_native"
  });
  AppEventBus.emit(APP_EVENTS.PODCAST_PROGRESS_UPDATED, {
    episodeId: ep?.id || state.episodeId || "",
    positionMs: Math.round(p.currentTime * 1000),
    durationMs: Math.round((p.duration || 0) * 1000)
  });
  const now = Date.now();
  if (ep && (now - lastPersistMs > 5000 || wasPlaying !== p.isPlaying || state.playbackState === "ended")) {
    lastPersistMs = now;
    p.persistCurrentProgress?.(state.playbackState === "ended" || !p.isPlaying);
  }
  if (state.playbackState === "ended" && !progressOnly && endedForId !== String(ep?.id || state.episodeId)) {
    endedForId = String(ep?.id || state.episodeId);
    p.handleEpisodeEnded?.();
  }
  if (state.playbackState !== "ended") endedForId = "";
  p.emit?.(progressOnly ? "time" : (p.isPlaying ? "playing" : "pause"));
  if (typeof window !== "undefined") {
    window.__SAAD_PODCAST_ENGINE__ = NativePodcastEngine.health();
  }
}

async function uploadOfflineBlob(episodeId, blob) {
  try{const cached=JSON.parse(localStorage.getItem("saad_native_offline_cache")||"{}");const hit=cached[String(episodeId)];if(hit&&hit.size===blob.size&&hit.path)return hit.path;}catch{}
  // IndexedDB blobs are invisible to ExoPlayer; stream the saved episode
  // once into app-private native storage (chunked, never whole-file RAM).
  const chunk = 384 * 1024;
  let offset = 0, first = true, localPath = "";
  while (offset < blob.size || first) {
    const slice = blob.slice(offset, offset + chunk);
    const buf = new Uint8Array(await slice.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i, i + 8192));
    const ret = await NativeAndroidBridge.podcastWriteOfflineChunk({
      episodeId: String(episodeId), base64: btoa(bin), append: !first, done: offset + chunk >= blob.size
    });
    localPath = ret?.localPath || localPath;
    first = false; offset += chunk;
    if (blob.size === 0) break;
  }
  try{const cached=JSON.parse(localStorage.getItem("saad_native_offline_cache")||"{}");cached[String(episodeId)]={size:blob.size,path:localPath};localStorage.setItem("saad_native_offline_cache",JSON.stringify(cached));}catch{}
  return localPath;
}

export const NativePodcastEngine = {
  attach(player) {
    playerRef = player;
    if (started || !isNativePodcast()) return isNativePodcast();
    started = true;
    disableWebAudio(player);
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (!d) return;
      if (d.type === "podcastStateChanged") applyState(d.state || d);
      else if (d.type === "podcastProgressTick") applyState(d.state || d, { progressOnly: true });
      else if (d.type === "castStateChanged") refreshCastState().catch(() => {});
    });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) NativeAndroidBridge.podcastGetState().then((s) => applyState(s)).catch(() => {});
      });
    }
    if (typeof window !== "undefined") window.__SAAD_PODCAST_ENGINE__ = this.health();
    return true;
  },
  async loadAndPlay(player, episode, srcToPlay, resumeTime, offlineBlob) {
    disableWebAudio(player);
    let audioUrl = srcToPlay;
    if (offlineBlob) {
      const localPath = await uploadOfflineBlob(episode.id, offlineBlob);
      if (localPath) audioUrl = localPath.startsWith("file:") ? localPath : `file://${localPath}`;
    }
    if (resumeTime > 0) pendingSeek = { targetSec: resumeTime, until: Date.now() + 8000 };
    const state = await Promise.race([NativeAndroidBridge.podcastLoadAndPlay({
      id: String(episode.id), title: episode.title || "",
      showTitle: episode.podcastTitle || "", author: episode.author || "",
      audioUrl, coverUrl: episode.artwork || "",
      startPositionMs: Math.round(Math.max(0, resumeTime || 0) * 1000),
      autoPlay: true, playbackSpeed: player.getEffectiveSpeed?.() || 1
    }), new Promise((_,rej)=>setTimeout(()=>rej(new Error("native_timeout")),20000))]);
    applyState(state);
    syncAutoCatalog([episode]).catch(() => {});
    return state;
  },
  async play() { const s = await NativeAndroidBridge.podcastPlay().catch(() => null); if (s) applyState(s); },
  async pause() { const s = await NativeAndroidBridge.podcastPause().catch(() => null); if (s) applyState(s); },
  async toggle() { const s = await NativeAndroidBridge.podcastTogglePlay().catch(() => null); if (s) applyState(s); },
  async stop() { lastState = null; pendingSeek = null; await NativeAndroidBridge.podcastStop().catch(() => {}); },
  async seekTo(seconds) {
    const target = Math.max(0, Number(seconds) || 0);
    pendingSeek = { targetSec: target, until: Date.now() + 8000 };
    const s = await NativeAndroidBridge.podcastSeekTo(Math.round(target * 1000)).catch(() => null);
    if (s) applyState(s);
  },
  async skipBy(deltaSeconds) {
    const base = playerRef ? Number(playerRef.currentTime || 0) : 0;
    pendingSeek = { targetSec: Math.max(0, base + Number(deltaSeconds || 0)), until: Date.now() + 8000 };
    const s = await NativeAndroidBridge.podcastSkipBy(Math.round(deltaSeconds * 1000)).catch(() => null);
    if (s) applyState(s);
  },
  async setSpeed(speed) { await NativeAndroidBridge.podcastSetSpeed(speed).catch(() => {}); },
  async setSleepTimer(minutes, endOfEpisode) {
    await NativeAndroidBridge.podcastSetSleepTimer(minutes, endOfEpisode).catch(() => {});
  },
  health() {
    return {
      podcastEngine: isNativePodcast() ? "media3_native" : "web_audio",
      autoCast: castHealth(),
      state: lastState
    };
  }
};
