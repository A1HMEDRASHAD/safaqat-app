/* ============================================================================
 * منصة «ص» — محرك تشغيل البودكاست المتطور v2.0 والفقاعة الدائرية المغناطيسية
 * بث سريع عبر الجسر السحابي (/podcast/audio) + تحسين الصوت وقص الصمت على البث الحي
 * حارس تعافي البث + التحميل الاستباقي + الموجة الصوتية الحية + منطقة الإغلاق المغناطيسية + وضع المشي والقيادة
 * ========================================================================== */

import { AppEventBus, APP_EVENTS } from "./core/event-bus.js";
import { normalizeContentItem } from "./core/content-model.js";
import { BridgeClient } from "./firebase-config.js";
import {
  Store,
  LocalVault,
  savePodcastEpisodeProgress,
  savePodcastQueue,
  addBookmarkOrHighlight,
  updatePreferences,
  recordActivityMinutes,
  getPodcastShowSettings,
  savePodcastShowSettings
} from "./core-sync.js";
import { haptic, MediaSessionBridge } from "./native-bridge.js";
import { AudioFocus } from "./reader-audio.js";
import { connectionProfile } from "./net-perf.js";
import { NativePodcastEngine, isNativePodcast } from "./modules/native-podcast-engine.js";

const BRIDGE_ORIGIN = String(
  BridgeClient?.baseUrl || "https://api.safaqatkitabiya.com"
).replace(/\/+$/, "");

const BUBBLE_POS_STORAGE_KEY = "saad_pod_bubble_pos_v2";
export const SPEED_OPTIONS = [0.8, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5];
const SKIP_BACK_OPTIONS = [10, 15, 30];
const SKIP_FWD_OPTIONS = [15, 30, 45];

/* ============================================================================
 * 1. أدوات مساعدة: تنسيق الوقت، بناء رابط الممرّ الصوتي، والموجة المصغّرة
 * ========================================================================== */

export function formatAudioTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds || 0)));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function buildBridgeAudioUrl(rawAudioUrl) {
  const clean = String(rawAudioUrl || "").trim();
  if (!clean || clean.startsWith("blob:") || clean.startsWith("data:")) return clean;
  if (clean.startsWith(`${BRIDGE_ORIGIN}/podcast/audio`)) return clean;
  return `${BRIDGE_ORIGIN}/podcast/audio?url=${encodeURIComponent(clean)}`;
}

export function renderWaveBarsHtml({ paused = false, size = "" } = {}) {
  const cls = ["pod-wave-bars", paused ? "is-paused" : "", size ? `size-${size}` : ""]
    .filter(Boolean)
    .join(" ");
  return `<span class="${cls}" aria-hidden="true"><span></span><span></span><span></span><span></span></span>`;
}

/* ============================================================================
 * 2. محرك الصوت الموحّد للبودكاست (PodcastPlayerEngine v2.0)
 * ========================================================================== */

class PodcastPlayerEngine {
  constructor() {
    this.ctx = null;
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.audio.playsInline = true;

    this.currentEpisode = null;
    this.isPlaying = false;
    this.isBuffering = false;
    this.isOfflinePlayback = false;
    this.usingBridgeAudio = false;
    this.activeAudioSrc = "";
    this.currentObjectUrl = "";
    this.corsEnabledForCurrent = false;

    this.currentTime = 0;
    this.duration = 0;
    this.bufferedEnd = 0;
    this.lastGoodTime = 0;
    this.retryCount = 0;
    this.driveModeActive = false;
    this.lastError = "";
    this.pendingSeekTime = null;
    this.playbackHistory = [];
    this.playlistContext = [];
    this.activeRoutePage = "";
    this.activeRouteId = "";
    this.lifecycleBound = false;

    // معالج الصوت عبر Web Audio API (مُحسّن الصوت + قص الصمت + الموجة الحية)
    this.audioCtx = null;
    this.mediaSource = null;
    this.highPassNode = null;
    this.voiceEqNode = null;
    this.compressorNode = null;
    this.analyserNode = null;
    this.analyserData = null;
    this.freqData = null;
    this.webAudioAttached = false;

    // قص الصمت الذكي
    this.silenceCheckTimerId = null;
    this.silenceStartMs = 0;
    this.isTrimmingSilenceNow = false;
    this.silenceSavedSec = 0;

    // التحميل الاستباقي (5 دقائق للأمام + الحلقة التالية لـ VIP)
    this.lookaheadTimerId = null;
    this.lastPrefetchedByte = 0;
    this.vipNextWarmedId = "";

    // حارس تعافي البث (Stall Watchdog) للشبكات الضعيفة والمتذبذبة
    this.watchdogTimerId = null;
    this.watchdogLastTime = -1;
    this.watchdogStuckTicks = 0;
    this.loadWatchdogTimerId = null;
    this.loadFallbackTried = false;

    // مؤقت النوم بتلاشٍ ناعم
    this.sleepMode = null; // null | "timed" | "end_of_episode"
    this.sleepRemainingSec = 0;
    this.sleepIntervalId = null;

    // حفظ التقدم وحساب دقائق الاستماع
    this.progressThrottleMs = 0;
    this.listeningSecondsAcc = 0;
    this.lastTimeTickMs = 0;

    // الفقاعة المغناطيسية ومنطقة الإغلاق السفلية
    this.bubbleEl = null;
    this.dismissZoneEl = null;
    this.bubbleSide = "left";
    this.bubbleCollapsed = false;
    this.bubbleSuppressClickUntil = 0;
    this.bubbleTop = Math.round((typeof window !== "undefined" ? window.innerHeight : 700) * 0.66);
    this.loadBubblePosition();

    // المشتركون في تحديثات الحالة والموجة الحية
    this.listeners = new Set();
    this.activeSheetUnsub = null;
    this.waveRafId = null;

    this.nativeEngine = NativePodcastEngine.attach(this);
    if (!this.nativeEngine) this.bindAudioElementEvents();
    this.bindLifecyclePersistence();
    this.registerAudioFocus();
  }

  bindLifecyclePersistence() {
    if (this.lifecycleBound || typeof window === "undefined") return;
    this.lifecycleBound = true;
    const flushProgress = () => {
      if (this.currentEpisode && this.currentTime >= 1) {
        this.persistCurrentProgress(true);
      }
    };
    window.addEventListener("saad:logout-stop-playback", () => this.stopAndDismiss());
    window.addEventListener("pagehide", flushProgress);
    window.addEventListener("beforeunload", flushProgress);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flushProgress();
    });
  }

  syncRouteVisibility(page, id) {
    this.activeRoutePage = String(page || "");
    this.activeRouteId = String(id || "");
    this.updateBubbleVisibility();
  }

  setPlaylistContext(episodes) {
    if (Array.isArray(episodes) && episodes.length > 0) {
      this.playlistContext = episodes.filter((e) => e && e.id);
    }
  }

  getPlaylistNeighbor(delta) {
    if (!this.currentEpisode?.id || !this.playlistContext.length) return null;
    const idx = this.playlistContext.findIndex((e) => e.id === this.currentEpisode.id);
    if (idx === -1) return null;
    const target = idx + delta;
    if (target < 0 || target >= this.playlistContext.length) return null;
    return this.playlistContext[target];
  }

  canGoPrevious() {
    return Boolean(this.currentTime > 5 || this.playbackHistory.length > 0 || this.getPlaylistNeighbor(-1));
  }

  canGoNext() {
    return Boolean(Store.podcastQueue.length > 0 || this.getPlaylistNeighbor(1));
  }

  bindContext(appCtx) {
    if (appCtx) this.ctx = appCtx;
  }

  subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event = "state") {
    const st = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(st, event);
      } catch (_) {}
    }
    this.updateBubbleUI();
  }

  getEffectiveSpeed() {
    if (this.currentEpisode?.podcastId) {
      const showCfg = getPodcastShowSettings(this.currentEpisode.podcastId);
      if (showCfg.speed) return Number(showCfg.speed);
    }
    return Number(Store.prefs.podcastSpeed || 1);
  }

  getState() {
    const dur = this.duration || Number(this.currentEpisode?.durationSec || 0);
    const pct = dur > 0 ? Math.min(100, Math.max(0, (this.currentTime / dur) * 100)) : 0;
    const bufPct = dur > 0 ? Math.min(100, Math.max(0, (this.bufferedEnd / dur) * 100)) : 0;

    return {
      episode: this.currentEpisode,
      isPlaying: this.isPlaying,
      isBuffering: this.isBuffering,
      isOfflinePlayback: this.isOfflinePlayback,
      usingBridgeAudio: this.usingBridgeAudio,
      currentTime: this.currentTime,
      duration: dur,
      percent: pct,
      bufferedPercent: bufPct,
      bufferedAheadSec: Math.max(0, Math.round(this.bufferedEnd - this.currentTime)),
      speed: this.getEffectiveSpeed(),
      skipBackSec: Number(Store.prefs.podcastSkipBackSec || 15),
      skipFwdSec: Number(Store.prefs.podcastSkipFwdSec || 30),
      voiceBoost: Boolean(Store.prefs.podcastVoiceBoost),
      trimSilence: Boolean(Store.prefs.podcastTrimSilence),
      isTrimmingSilenceNow: this.isTrimmingSilenceNow,
      silenceSavedSec: Math.round(this.silenceSavedSec),
      sleepMode: this.sleepMode,
      sleepRemainingSec: this.sleepRemainingSec,
      queueCount: Store.podcastQueue.length,
      driveModeActive: this.driveModeActive,
      lastError: this.lastError,
      canGoPrevious: this.canGoPrevious(),
      canGoNext: this.canGoNext()
    };
  }

  registerAudioFocus() {
    AudioFocus.register("podcast_player", () => {
      if (this.isPlaying) {
        this.pause();
      }
    });
  }

  /* ==========================================================================
   * 3. ربط أحداث عنصر <audio> وحارس تعافي البث وحفظ التقدم
   * ======================================================================== */

  resetAudioElementForNonCorsFallback() {
    if (!this.webAudioAttached) return;
    try {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    } catch (_) {}
    try { this.mediaSource?.disconnect?.(); } catch (_) {}
    try { this.highPassNode?.disconnect?.(); } catch (_) {}
    try { this.voiceEqNode?.disconnect?.(); } catch (_) {}
    try { this.compressorNode?.disconnect?.(); } catch (_) {}
    try { this.analyserNode?.disconnect?.(); } catch (_) {}
    try { this.audioCtx?.close?.(); } catch (_) {}
    this.audioCtx = null;
    this.mediaSource = null;
    this.highPassNode = null;
    this.voiceEqNode = null;
    this.compressorNode = null;
    this.analyserNode = null;
    this.webAudioAttached = false;
    const fresh = new Audio();
    fresh.preload = "auto";
    fresh.playsInline = true;
    this.audio = fresh;
    this.bindAudioElementEvents();
  }

  bindAudioElementEvents() {
    const a = this.audio;

    a.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(a.duration) && a.duration > 0) {
        this.duration = a.duration;
      }
      this.lastError = "";
      this.applyPlaybackRate();
      this.setupMediaSession();
      this.updateMediaSessionPosition(true);
      this.emit("metadata");
    });

    a.addEventListener("canplay", () => {
      this.stopLoadWatchdog();
      this.isBuffering = false;
      this.lastError = "";
      this.emit("canplay");
    });

    a.addEventListener("play", () => {
      this.isPlaying = true;
      this.lastError = "";
      this.retryCount = 0;
      this.lastTimeTickMs = Date.now();
      AudioFocus.claim("podcast_player", "play");
      this.startSilenceMonitorIfNeeded();
      this.startLookaheadMonitor();
      this.startStallWatchdog();
      this.updateMediaSessionState("playing");
      try {
        AppEventBus.emit(APP_EVENTS.PODCAST_STATE_CHANGED, {
          state: "playing",
          item: normalizeContentItem({ ...(this.currentEpisode || {}), type: "podcast_episode" }, "safaqat_cloud")
        });
      } catch (_) {}
      this.emit("play");
    });

    a.addEventListener("pause", () => {
      this.isPlaying = false;
      this.isBuffering = false;
      this.isTrimmingSilenceNow = false;
      this.stopSilenceMonitor();
      this.stopStallWatchdog();
      this.persistCurrentProgress(true);
      this.updateMediaSessionState("paused");
      try {
        AppEventBus.emit(APP_EVENTS.PODCAST_STATE_CHANGED, {
          state: "paused",
          item: normalizeContentItem({ ...(this.currentEpisode || {}), type: "podcast_episode" }, "safaqat_cloud")
        });
      } catch (_) {}
      this.emit("pause");
    });

    a.addEventListener("waiting", () => {
      if (!this.currentEpisode || a.paused) return;
      this.isBuffering = true;
      this.emit("buffering");
    });

    a.addEventListener("playing", () => {
      this.stopLoadWatchdog();
      this.isBuffering = false;
      this.isPlaying = true;
      this.lastError = "";
      this.watchdogStuckTicks = 0;
      this.updateMediaSessionState("playing");
      this.emit("playing");
    });

    a.addEventListener("timeupdate", () => {
      this.currentTime = Number(a.currentTime || 0);
      if (this.currentTime > 0.5) {
        this.lastGoodTime = this.currentTime;
      }
      if (Number.isFinite(a.duration) && a.duration > 0) {
        this.duration = a.duration;
      }
      this.refreshBufferedRange();

      const now = Date.now();
      if (this.isPlaying && this.lastTimeTickMs > 0) {
        const dtSec = Math.min(5, (now - this.lastTimeTickMs) / 1000);
        this.listeningSecondsAcc += dtSec;
        if (this.listeningSecondsAcc >= 60) {
          const mins = Math.floor(this.listeningSecondsAcc / 60);
          this.listeningSecondsAcc -= mins * 60;
          recordActivityMinutes({ listeningMinutes: mins }).catch(() => {});
        }
      }
      this.lastTimeTickMs = now;

      if (now - this.progressThrottleMs >= 5000) {
        this.progressThrottleMs = now;
        this.persistCurrentProgress(false);
        this.updateMediaSessionPosition(false);
      }

      if (Store.isVip && this.duration > 60 && this.currentTime / this.duration >= 0.78) {
        this.warmNextQueuedEpisodeForVip();
      }

      this.emit("time");
    });

    a.addEventListener("progress", () => {
      this.refreshBufferedRange();
      this.emit("buffer");
    });

    a.addEventListener("stalled", () => {
      if (!this.isPlaying || this.isOfflinePlayback) return;
      this.isBuffering = true;
      this.emit("buffering");
    });

    a.addEventListener("error", () => {
      if (!this.currentEpisode) return;
      this.isBuffering = false;

      // إن فشل البث عبر الممرّ الصوتي للجسر، ننتقل تلقائياً وبسلاسة للرابط المباشر
      // مع إعادة تهيئة عنصر <audio> إن كان Web Audio مرتبطاً لمنع الصمت الكامل لغير CORS
      if (!this.isOfflinePlayback && this.usingBridgeAudio && this.currentEpisode.audioUrl) {
        this.usingBridgeAudio = false;
        this.corsEnabledForCurrent = false;
        const resumeAt = this.lastGoodTime || this.currentTime || 0;
        this.resetAudioElementForNonCorsFallback();
        this.audio.removeAttribute("crossorigin");
        this.activeAudioSrc = this.currentEpisode.audioUrl;
        this.audio.src = this.activeAudioSrc;
        this.audio.addEventListener(
          "loadedmetadata",
          () => {
            if (resumeAt > 0) this.audio.currentTime = resumeAt;
            this.applyPlaybackRate();
          },
          { once: true }
        );
        this.audio.play().catch(() => {});
        return;
      }

      if (!this.isOfflinePlayback && this.retryCount < 2) {
        this.retryCount += 1;
        this.recoverStalledStream();
        return;
      }

      this.isPlaying = false;
      this.lastError = "تعذر بث هذه الحلقة حالياً. تحقق من الاتصال بالإنترنت أو نزّل الحلقة للاستماع أوفلاين.";
      this.stopStallWatchdog();
      this.updateMediaSessionState("paused");
      this.ctx?.showToast(this.lastError, "danger");
      this.emit("error");
    });

    a.addEventListener("ended", () => {
      this.handleEpisodeEnded();
    });
  }

  startStallWatchdog() {
    this.stopStallWatchdog();
    if (this.isOfflinePlayback) return;

    this.watchdogLastTime = this.currentTime;
    this.watchdogStuckTicks = 0;

    this.watchdogTimerId = setInterval(() => {
      if (!this.isPlaying || this.isOfflinePlayback || !navigator.onLine) {
        this.watchdogStuckTicks = 0;
        return;
      }

      if (Math.abs(this.audio.currentTime - this.watchdogLastTime) < 0.08) {
        this.watchdogStuckTicks += 1;
        if (this.watchdogStuckTicks >= 4) {
          // تجمّد البث لأكثر من 8 ثوانٍ — إعادة وصل سلسة من آخر ثانية
          this.watchdogStuckTicks = 0;
          this.recoverStalledStream();
        }
      } else {
        this.watchdogLastTime = this.audio.currentTime;
        this.watchdogStuckTicks = 0;
      }
    }, 2000);
  }

  stopStallWatchdog() {
    if (this.watchdogTimerId) {
      clearInterval(this.watchdogTimerId);
      this.watchdogTimerId = null;
    }
    this.watchdogStuckTicks = 0;
  }

  // مهلة تحميل صارمة: لا «جاري التحميل» أبدياً. إن لم يصل canplay خلال
  // 12 ثانية نتراجع من ممر الجسر إلى الرابط المباشر مرة، ثم نعلن الخطأ
  // ونمسح حالة التحميل ليقدر المستخدم الإيقاف/إعادة المحاولة فوراً.
  startLoadWatchdog() {
    this.stopLoadWatchdog();
    if (this.isOfflinePlayback) return;
    this.loadWatchdogTimerId = setTimeout(() => {
      this.loadWatchdogTimerId = null;
      if (!this.currentEpisode || !this.isBuffering || this.audio.paused) return;
      if (this.usingBridgeAudio && !this.loadFallbackTried && this.currentEpisode.audioUrl) {
        this.loadFallbackTried = true;
        this.usingBridgeAudio = false;
        this.corsEnabledForCurrent = false;
        const resumeAt = this.lastGoodTime || this.currentTime || 0;
        this.resetAudioElementForNonCorsFallback();
        this.audio.removeAttribute("crossorigin");
        this.activeAudioSrc = this.currentEpisode.audioUrl;
        this.audio.src = this.activeAudioSrc;
        this.audio.addEventListener("loadedmetadata", () => {
          if (resumeAt > 0) this.audio.currentTime = resumeAt;
          this.applyPlaybackRate();
        }, { once: true });
        this.startLoadWatchdog();
        this.audio.play().catch(() => {});
        return;
      }
      this.isBuffering = false;
      this.isPlaying = false;
      this.lastError = "تعذر بث هذه الحلقة حالياً. تحقق من الاتصال بالإنترنت أو نزّل الحلقة للاستماع أوفلاين.";
      this.updateMediaSessionState("paused");
      this.ctx?.showToast(this.lastError, "danger");
      this.emit("error");
    }, 12000);
  }

  stopLoadWatchdog() {
    if (this.loadWatchdogTimerId) {
      clearTimeout(this.loadWatchdogTimerId);
      this.loadWatchdogTimerId = null;
    }
  }

  recoverStalledStream() {
    if (!this.currentEpisode || this.isOfflinePlayback) return;
    const resumeAt = Math.max(0, this.lastGoodTime || this.currentTime || 0);
    this.isBuffering = true;
    this.emit("buffering");

    const src = this.activeAudioSrc || this.currentEpisode.audioUrl;
    if (!src) return;

    this.audio.src = src;
    this.audio.load();
    this.audio.addEventListener(
      "loadedmetadata",
      () => {
        if (resumeAt > 0 && (!Number.isFinite(this.audio.duration) || resumeAt < this.audio.duration - 2)) {
          this.audio.currentTime = resumeAt;
        }
        this.applyPlaybackRate();
      },
      { once: true }
    );
    this.audio.play().catch(() => {});
  }

  refreshBufferedRange() {
    const a = this.audio;
    try {
      if (a.buffered && a.buffered.length > 0) {
        for (let i = 0; i < a.buffered.length; i++) {
          const start = a.buffered.start(i);
          const end = a.buffered.end(i);
          if (this.currentTime >= start - 1 && this.currentTime <= end + 1) {
            this.bufferedEnd = end;
            return;
          }
        }
        this.bufferedEnd = a.buffered.end(a.buffered.length - 1);
      }
    } catch (_) {}
  }

  async handleEpisodeEnded() {
    const finished = this.currentEpisode;
    this.isPlaying = false;
    this.isBuffering = false;
    this.stopSilenceMonitor();
    this.stopStallWatchdog();

    if (finished) {
      await savePodcastEpisodeProgress(finished.id, {
        episodeId: finished.id,
        podcastId: finished.podcastId || "",
        episodeTitle: finished.title || "",
        podcastTitle: finished.podcastTitle || "",
        artwork: finished.artwork || "",
        audioUrl: finished.audioUrl || "",
        feedUrl: finished.feedUrl || "",
        currentTime: this.duration || finished.durationSec || 0,
        duration: this.duration || finished.durationSec || 0,
        completed: true
      });

      if (Store.prefs.podcastAutoDeletePlayed) {
        const off = await LocalVault.getOfflineEpisodeMeta(finished.id).catch(() => null);
        if (off) {
          await LocalVault.deleteOfflineEpisode(finished.id).catch(() => {});
          this.ctx?.showToast("تم حذف النسخة المحفوظة تلقائياً بعد انتهاء الاستماع.", "default", 2400);
        }
      }
    }

    if (this.sleepMode === "end_of_episode") {
      this.cancelSleepTimer(false);
      this.updateMediaSessionState("paused");
      this.ctx?.showToast("توقف التشغيل تلقائياً عند نهاية الحلقة (مؤقت النوم).", "default", 3200);
      this.emit("ended");
      return;
    }

    if (Store.podcastQueue.length > 0 || this.getPlaylistNeighbor(1)) {
      await this.playNext();
    } else {
      this.updateMediaSessionState("paused");
      this.emit("ended");
    }
  }

  persistCurrentProgress(immediate = false) {
    if (!this.currentEpisode) return;
    if (!immediate && this.currentTime < 3) return;
    if (immediate && this.currentTime < 1 && !Store.podcastProgress[this.currentEpisode.id]) return;
    const ep = this.currentEpisode;
    const dur = this.duration || Number(ep.durationSec || 0);
    const completed = dur > 60 && this.currentTime >= dur - 12;

    savePodcastEpisodeProgress(ep.id, {
      episodeId: ep.id,
      podcastId: ep.podcastId || "",
      episodeTitle: ep.title || "",
      podcastTitle: ep.podcastTitle || "",
      artwork: ep.artwork || "",
      audioUrl: ep.audioUrl || "",
      feedUrl: ep.feedUrl || "",
      currentTime: Math.floor(this.currentTime),
      duration: Math.floor(dur),
      completed
    }).catch(() => {});
  }

  /* ==========================================================================
   * 4. تشغيل فوري للحلقة (أوفلاين أولاً ثم ممرّ الجسر السريع /podcast/audio)
   *    بلا تأخير فحص مسبق، مع تخطي المقدمة وسرعة البرنامج التلقائية
   * ======================================================================== */

  async playEpisode(episode, { startTime = null, openSheetAfter = false, openFullPage = false, pushHistory = true, ctx = null } = {}) {
    const playGen=(this._playGen=(this._playGen||0)+1);
    if (ctx) this.ctx = ctx;
    if (!episode || !episode.id) return;

    const sameEp = this.currentEpisode?.id === episode.id;
    if (sameEp && startTime === null) {
      if (this.lastError) {
        await this.retryCurrentEpisode();
      } else if (this.isPlaying || this.isBuffering) {
        this.pause();
      } else {
        await this.resume();
      }
      if (openSheetAfter || openFullPage) this.openFullPlayerPage(episode);
      return;
    }

    if (sameEp && startTime !== null) {
      this.seekTo(startTime);
      if (!this.isPlaying) await this.resume();
      if (openSheetAfter || openFullPage) this.openFullPlayerPage(episode);
      return;
    }

    if (this.currentEpisode) {
      this.persistCurrentProgress(true);
      if (pushHistory && this.currentEpisode.id !== episode.id) {
        this.playbackHistory = [
          this.currentEpisode,
          ...this.playbackHistory.filter((h) => h.id !== this.currentEpisode.id)
        ].slice(0, 25);
      }
    }

    haptic("light");
    this.cleanupObjectUrl();
    this.stopLookaheadMonitor();
    this.stopStallWatchdog();
    this.lastPrefetchedByte = 0;
    this.silenceSavedSec = 0;
    this.retryCount = 0;
    this.loadFallbackTried = false;
    this.lastError = "";
    this.currentEpisode = { ...episode };
    this.duration = Number(episode.durationSec || 0);
    this.isBuffering = true;
    this.isPlaying = false;
    this.audio.volume = 1;

    // بث فوري لحالة «جاري التحميل» ليتحول زر التشغيل لحظياً لزر حيّ دوّار
    this.mountBubble();
    this.emit("load");

    const offlineRecord = await LocalVault.getOfflineEpisode(episode.id).catch(() => null);
    if (playGen!==this._playGen) return; // superseded/stopped while loading
    let srcToPlay = "";

    if (offlineRecord?.blob) {
      this.currentObjectUrl = URL.createObjectURL(offlineRecord.blob);
      srcToPlay = this.currentObjectUrl;
      this.isOfflinePlayback = true;
      this.usingBridgeAudio = false;
      this.corsEnabledForCurrent = true;
      this.audio.crossOrigin = "anonymous";
    } else {
      const rawUrl = String(episode.audioUrl || "").trim();
      if (!rawUrl) {
        this.isBuffering = false;
        this.lastError = "رابط الصوت غير متوفر لهذه الحلقة.";
        this.ctx?.showToast(this.lastError, "danger");
        this.emit("error");
        return;
      }
      // أصلياً لا حاجة CORS: الرابط المباشر أسرع من ممرّ الجسر، والجسر احتياط عند الخطأ
      srcToPlay = this.nativeEngine ? rawUrl : buildBridgeAudioUrl(rawUrl);
      this.isOfflinePlayback = false;
      this.usingBridgeAudio = !this.nativeEngine;
      this.corsEnabledForCurrent = true;
      this.audio.crossOrigin = "anonymous";
    }

    // تحديد نقطة البدء (محددة صراحة، أو موضع سُحب قبل التشغيل، أو آخر موضع محفوظ، أو تخطي المقدمة)
    const saved = Store.podcastProgress[episode.id];
    const showCfg = getPodcastShowSettings(episode.podcastId);
    let resumeTime = 0;

    if (startTime !== null) {
      resumeTime = Math.max(0, Number(startTime));
    } else if (this.pendingSeekTime && this.pendingSeekTime.episodeId === episode.id) {
      resumeTime = Math.max(0, Number(this.pendingSeekTime.seconds));
    } else if (saved && !saved.completed && Number(saved.currentTime || 0) > 2) {
      resumeTime = Number(saved.currentTime);
    } else if (showCfg.skipIntroSec > 0) {
      resumeTime = showCfg.skipIntroSec;
    }
    this.pendingSeekTime = null;

    this.activeAudioSrc = srcToPlay;
    if (this.nativeEngine) {
      this.currentTime = resumeTime;
      this.lastGoodTime = resumeTime;
      try {
        const nativeState = await NativePodcastEngine.loadAndPlay(this, episode, srcToPlay, resumeTime, offlineRecord?.blob || null);
        if (!offlineRecord?.blob && (nativeState?.error || this.lastError) && !this.usingBridgeAudio && episode.audioUrl) {
          this.usingBridgeAudio = true; this.lastError = ""; this.isBuffering = true; this.emit("buffering");
          await NativePodcastEngine.loadAndPlay(this, episode, buildBridgeAudioUrl(episode.audioUrl), resumeTime, null);
        }
        if (playGen!==this._playGen) { NativePodcastEngine.pause().catch(()=>{}); return; }
      } catch (_) {
        this.isBuffering = false; this.isPlaying = false;
        this.lastError = "تعذر تشغيل الصوت حالياً، تحقق من الاتصال وحاول مجدداً";
        this.ctx?.showToast(this.lastError, "danger");
        this.emit("error");
      }
      if (openSheetAfter || openFullPage) this.openFullPlayerPage(episode);
      return;
    }
    this.audio.src = srcToPlay;
    this.currentTime = resumeTime;
    this.lastGoodTime = resumeTime;

    const seekOnReady = () => {
      if (resumeTime > 0 && Number.isFinite(this.audio.duration)) {
        this.audio.currentTime = Math.min(resumeTime, Math.max(0, this.audio.duration - 2));
      } else if (resumeTime > 0) {
        this.audio.currentTime = resumeTime;
      }
      this.applyPlaybackRate();
    };
    this.audio.addEventListener("loadedmetadata", seekOnReady, { once: true });

    // نربط Web Audio API فقط عند تفعيل تحسين الصوت أو قص الصمت (لتجنب صمت غير CORS عند التراجع!)
    if (this.corsEnabledForCurrent && (Store.prefs.podcastVoiceBoost || Store.prefs.podcastTrimSilence)) {
      this.ensureWebAudioGraph();
      this.applyVoiceBoostNodes();
    }

    this.setupMediaSession();

    this.startLoadWatchdog();
    try {
      await this.audio.play();
    } catch (_) {
      this.stopLoadWatchdog();
      this.isBuffering = false;
      this.isPlaying = false;
      this.updateMediaSessionState("paused");
      this.emit("pause");
    }

    if (openSheetAfter || openFullPage) {
      this.openFullPlayerPage(episode);
    }
  }

  async retryCurrentEpisode() {
    if (!this.currentEpisode) return;
    const ep = this.currentEpisode;
    const resumeAt = Math.max(0, this.lastGoodTime || this.currentTime || 0);
    this.lastError = "";
    this.retryCount = 0;
    this.currentEpisode = null;
    await this.playEpisode(ep, { startTime: resumeAt, pushHistory: false, ctx: this.ctx });
  }

  async resume() {
    if (!this.currentEpisode) return;
    if (this.nativeEngine) { this.isBuffering = true; this.emit("buffering"); await NativePodcastEngine.play().catch(() => {}); return; }
    if (this.audioCtx?.state === "suspended") {
      await this.audioCtx.resume().catch(() => {});
    }
    this.isBuffering = this.audio.readyState < 3;
    this.emit("buffering");
    if (this.isBuffering) this.startLoadWatchdog();
    try {
      await this.audio.play();
    } catch (err) {
      this.stopLoadWatchdog();
      this.isBuffering = false;
      this.isPlaying = false;
      this.updateMediaSessionState("paused");
      if (err?.name !== "AbortError") {
        this.ctx?.showToast("اضغط زر التشغيل مجدداً لاستئناف الصوت.", "default");
      }
      this.emit("pause");
    }
  }

  pause() {
    if (this.isBuffering) this._playGen=(this._playGen||0)+1;
    // إيقاف فوري حقيقي: نمسح حالة التحميل/التشغيل الآن ولا ننتظر حدث
    // المتصفح، فلا يبقى «جاري التحميل» عالقاً بعد الإيقاف.
    this.stopLoadWatchdog();
    this.isPlaying = false;
    this.isBuffering = false;
    if (this.nativeEngine) NativePodcastEngine.pause().catch(() => {});
    else this.audio.pause();
    this.persistCurrentProgress(true);
    AppEventBus.emit(APP_EVENTS.PODCAST_STATE_CHANGED, { playing: false, isPlaying: false, episode: this.currentEpisode, episodeId: this.currentEpisode?.id || "" });
    this.emit("pause");
  }

  togglePlayPause() {
    if (!this.currentEpisode) return;
    haptic("light");
    if (this.isPlaying || this.isBuffering) this.pause();
    else this.resume();
  }

  setPendingSeek(episodeId, seconds) {
    this.pendingSeekTime = { episodeId: String(episodeId), seconds: Math.max(0, Number(seconds || 0)) };
  }

  seekTo(seconds) {
    if (!this.currentEpisode) return;
    const dur = this.duration || Number(this.currentEpisode.durationSec || 0);
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, Number(seconds)) : Number(seconds));
    if (this.nativeEngine) NativePodcastEngine.seekTo(clamped).catch(() => {});
    else try { this.audio.currentTime = clamped; } catch (_) {}
    this.currentTime = clamped;
    this.lastGoodTime = clamped;
    this.persistCurrentProgress(true);
    this.updateMediaSessionPosition(true);
    this.emit("seek");
  }

  skipBy(deltaSeconds) {
    if (!this.currentEpisode) return;
    haptic("light");
    this.seekTo(this.currentTime + Number(deltaSeconds || 0));
  }

  applyPlaybackRate() {
    const base = this.getEffectiveSpeed();
    const rate = this.isTrimmingSilenceNow ? Math.min(2.8, Number((base * 1.65).toFixed(2))) : base;
    if (this.nativeEngine) NativePodcastEngine.setSpeed(base).catch(() => {});
    else this.audio.playbackRate = rate;
  }

  async setSpeed(nextSpeed) {
    const clamped = Math.max(0.8, Math.min(2.5, Number(nextSpeed || 1)));
    // تطبيق فوري على عنصر الصوت حتى دون اتصال/حساب
    Store.prefs.podcastSpeed = clamped;
    if (this.currentEpisode?.podcastId) {
      const showCfg = getPodcastShowSettings(this.currentEpisode.podcastId);
      if (showCfg.speed) {
        await savePodcastShowSettings(this.currentEpisode.podcastId, { speed: clamped }).catch(() => {});
      }
    }
    this.applyPlaybackRate();
    this.updateMediaSessionPosition(true);
    this.emit("speed");
    await updatePreferences({ podcastSpeed: clamped }).catch(() => {});
  }

  cycleSpeed() {
    const cur = this.getEffectiveSpeed();
    const idx = SPEED_OPTIONS.findIndex((s) => Math.abs(s - cur) < 0.05);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    haptic("light");
    this.setSpeed(next);
    return next;
  }

  stopAndDismiss() {
    if (this.currentEpisode) {
      this.persistCurrentProgress(true);
    }
    if (this.nativeEngine) NativePodcastEngine.stop().catch(() => {});
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.cleanupObjectUrl();
    this.stopSilenceMonitor();
    this.stopLookaheadMonitor();
    this.stopStallWatchdog();
    this.stopLoadWatchdog();
    this.cancelSleepTimer(false);
    this.stopLiveWaveLoop();
    this.currentEpisode = null;
    this.activeAudioSrc = "";
    this.isPlaying = false;
    this.isBuffering = false;
    this.currentTime = 0;
    this.duration = 0;
    this.unmountBubble();
    this.updateMediaSessionState("none");
    this.emit("dismiss");
  }

  cleanupObjectUrl() {
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = "";
    }
  }

  /* ==========================================================================
   * 5. معالج الصوت عبر Web Audio API (مُحسّن الصوت البشري + قص الصمت + الموجة الحية)
   * ======================================================================== */

  ensureWebAudioGraph() {
    if (this.webAudioAttached) {
      if (this.audioCtx?.state === "suspended") this.audioCtx.resume().catch(() => {});
      return true;
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;

      this.audioCtx = new AudioCtx();
      this.mediaSource = this.audioCtx.createMediaElementSource(this.audio);

      this.highPassNode = this.audioCtx.createBiquadFilter();
      this.highPassNode.type = "highpass";
      this.highPassNode.frequency.value = 20;

      this.voiceEqNode = this.audioCtx.createBiquadFilter();
      this.voiceEqNode.type = "peaking";
      this.voiceEqNode.frequency.value = 2800;
      this.voiceEqNode.Q.value = 1.1;
      this.voiceEqNode.gain.value = 0;

      this.compressorNode = this.audioCtx.createDynamicsCompressor();
      this.compressorNode.threshold.value = -24;
      this.compressorNode.knee.value = 28;
      this.compressorNode.ratio.value = 1;
      this.compressorNode.attack.value = 0.004;
      this.compressorNode.release.value = 0.22;

      this.analyserNode = this.audioCtx.createAnalyser();
      this.analyserNode.fftSize = 256;
      this.analyserNode.smoothingTimeConstant = 0.78;
      this.analyserData = new Float32Array(this.analyserNode.fftSize);
      this.freqData = new Uint8Array(this.analyserNode.frequencyBinCount);

      this.mediaSource.connect(this.highPassNode);
      this.highPassNode.connect(this.voiceEqNode);
      this.voiceEqNode.connect(this.compressorNode);
      this.compressorNode.connect(this.analyserNode);
      this.analyserNode.connect(this.audioCtx.destination);

      this.webAudioAttached = true;
      return true;
    } catch (_) {
      return false;
    }
  }

  applyVoiceBoostNodes() {
    if (!this.webAudioAttached || !this.audioCtx) return;
    const on = Boolean(Store.prefs.podcastVoiceBoost);
    const now = this.audioCtx.currentTime;
    this.highPassNode.frequency.setTargetAtTime(on ? 115 : 20, now, 0.05);
    this.voiceEqNode.gain.setTargetAtTime(on ? 6.0 : 0, now, 0.05);
    this.compressorNode.ratio.setTargetAtTime(on ? 5.5 : 1, now, 0.05);
    this.compressorNode.threshold.setTargetAtTime(on ? -26 : -6, now, 0.05);
  }

  async toggleVoiceBoost() {
    const next = !Store.prefs.podcastVoiceBoost;
    if (next && this.corsEnabledForCurrent) {
      this.ensureWebAudioGraph();
    }
    await updatePreferences({ podcastVoiceBoost: next });
    this.applyVoiceBoostNodes();
    haptic("light");
    this.ctx?.showToast(
      next ? "تم تفعيل مُحسّن الصوت البشري مباشرة." : "تم إيقاف مُحسّن الصوت البشري.",
      "default",
      1800
    );
    this.emit("fx");
    return next;
  }

  async toggleTrimSilence() {
    const next = !Store.prefs.podcastTrimSilence;
    if (next && this.corsEnabledForCurrent) {
      this.ensureWebAudioGraph();
    }
    await updatePreferences({ podcastTrimSilence: next });
    if (next && this.isPlaying) {
      this.startSilenceMonitorIfNeeded();
    } else {
      this.stopSilenceMonitor();
      this.isTrimmingSilenceNow = false;
      this.applyPlaybackRate();
    }
    haptic("light");
    this.ctx?.showToast(
      next ? "تم تفعيل قص الصمت الذكي مباشرة." : "تم إيقاف قص الصمت الذكي.",
      "default",
      1800
    );
    this.emit("fx");
    return next;
  }

  startSilenceMonitorIfNeeded() {
    this.stopSilenceMonitor();
    if (!Store.prefs.podcastTrimSilence || !this.webAudioAttached || !this.analyserNode) return;

    this.silenceStartMs = 0;
    this.silenceCheckTimerId = setInterval(() => {
      if (!this.isPlaying || !this.analyserNode || !this.analyserData) return;
      this.analyserNode.getFloatTimeDomainData(this.analyserData);

      let sumSq = 0;
      for (let i = 0; i < this.analyserData.length; i++) {
        const v = this.analyserData[i];
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / this.analyserData.length);
      const now = Date.now();

      if (rms < 0.014) {
        if (!this.silenceStartMs) this.silenceStartMs = now;
        if (now - this.silenceStartMs >= 300) {
          if (!this.isTrimmingSilenceNow) {
            this.isTrimmingSilenceNow = true;
            this.applyPlaybackRate();
          }
          this.silenceSavedSec += 0.06;
        }
      } else {
        this.silenceStartMs = 0;
        if (this.isTrimmingSilenceNow) {
          this.isTrimmingSilenceNow = false;
          this.applyPlaybackRate();
        }
      }
    }, 120);
  }

  stopSilenceMonitor() {
    if (this.silenceCheckTimerId) {
      clearInterval(this.silenceCheckTimerId);
      this.silenceCheckTimerId = null;
    }
    this.silenceStartMs = 0;
  }

  /* ==========================================================================
   * 6. التحميل الاستباقي الحقيقي عبر الجسر (5 دقائق للأمام + الحلقة التالية لـ VIP)
   * ======================================================================== */

  startLookaheadMonitor() {
    this.stopLookaheadMonitor();
    if (this.isOfflinePlayback || !this.activeAudioSrc) return;

    this.lookaheadTimerId = setInterval(() => {
      // أولوية التشغيل الحالي: لا تحميل استباقي أثناء التخزين المؤقت أو توفير البيانات
      if (!this.isPlaying || this.isBuffering || this.isOfflinePlayback || !navigator.onLine) return;
      const profile = connectionProfile();
      if (profile.saveData) return;
      const targetMinutes = Math.max(3, Math.min(10, Number(Store.prefs.podcastBufferMinutes || 4)));
      const bufferedAhead = Math.max(0, this.bufferedEnd - this.currentTime);
      if (bufferedAhead >= targetMinutes * 60) return;

      const approxBytesPerSec = 16000;
      const estimatedOffset = Math.max(
        this.lastPrefetchedByte,
        Math.floor(Math.max(this.bufferedEnd, this.currentTime) * approxBytesPerSec)
      );
      const lookaheadBytes = profile.tier === "slow" ? 524288 : profile.tier === "medium" ? 2097152 : 4194304; // دفعات قوية حتى 4 دقائق للأمام
      const chunkEnd = estimatedOffset + lookaheadBytes - 1;
      this.lastPrefetchedByte = chunkEnd + 1;

      fetch(this.activeAudioSrc, {
        headers: { Range: `bytes=${estimatedOffset}-${chunkEnd}` },
        mode: "cors",
        priority: "low" // لا ينافس بث التشغيل الحالي على الرابط الضعيف
      }).catch(() => {});
    }, 4000);
  }

  stopLookaheadMonitor() {
    if (this.lookaheadTimerId) {
      clearInterval(this.lookaheadTimerId);
      this.lookaheadTimerId = null;
    }
  }

  warmNextQueuedEpisodeForVip() {
    const nextEp = Store.podcastQueue[0];
    if (!nextEp?.audioUrl || this.vipNextWarmedId === nextEp.id) return;
    this.vipNextWarmedId = nextEp.id;
    fetch(buildBridgeAudioUrl(nextEp.audioUrl), {
      headers: { Range: "bytes=0-524287" },
      mode: "cors"
    }).catch(() => {});
  }

  /* ==========================================================================
   * 7. مؤقت النوم بتلاشٍ ناعم + قائمة التشغيل التالي (Up Next) + حفظ اللحظة الصوتية
   * ======================================================================== */

  setSleepTimer(minutesOrEnd) {
    this.cancelSleepTimer(false);
    if (this.nativeEngine) {
      if (!minutesOrEnd) { NativePodcastEngine.setSleepTimer(0, false); this.emit("sleep"); return; }
      if (minutesOrEnd === "end_of_episode") {
        this.sleepMode = "end_of_episode"; this.sleepRemainingSec = 0;
        NativePodcastEngine.setSleepTimer(0, true);
        this.ctx?.showToast("سيتوقف البودكاست تلقائياً عند نهاية هذه الحلقة.", "success");
        this.emit("sleep"); return;
      }
      const mins = Math.max(1, Math.round(Number(minutesOrEnd)));
      this.sleepMode = "timed"; this.sleepRemainingSec = mins * 60;
      NativePodcastEngine.setSleepTimer(mins, false);
      haptic("light");
      this.ctx?.showToast(`تم ضبط مؤقت النوم على ${mins} دقيقة بتلاشٍ هادئ للصوت.`, "success");
      this.emit("sleep"); return;
    }
    if (!minutesOrEnd) {
      this.emit("sleep");
      return;
    }

    if (minutesOrEnd === "end_of_episode") {
      this.sleepMode = "end_of_episode";
      this.sleepRemainingSec = 0;
      this.ctx?.showToast("سيتوقف البودكاست تلقائياً عند نهاية هذه الحلقة.", "success");
      this.emit("sleep");
      return;
    }

    const mins = Math.max(1, Math.round(Number(minutesOrEnd)));
    this.sleepMode = "timed";
    this.sleepRemainingSec = mins * 60;

    this.sleepIntervalId = setInterval(() => {
      if (!this.isPlaying) return;
      this.sleepRemainingSec = Math.max(0, this.sleepRemainingSec - 1);

      if (this.sleepRemainingSec <= 10 && this.sleepRemainingSec > 0) {
        this.audio.volume = Math.max(0.05, this.sleepRemainingSec / 10);
      }

      if (this.sleepRemainingSec <= 0) {
        this.pause();
        this.audio.volume = 1;
        this.cancelSleepTimer(false);
        this.ctx?.showToast("انتهى مؤقت النوم — تصبح على خير.", "default", 3500);
        return;
      }

      this.emit("sleep");
    }, 1000);

    haptic("light");
    this.ctx?.showToast(`تم ضبط مؤقت النوم على ${mins} دقيقة بتلاشٍ هادئ للصوت.`, "success");
    this.emit("sleep");
  }

  cancelSleepTimer(notify = true) {
    if (this.nativeEngine && notify) NativePodcastEngine.setSleepTimer(0, false);
    if (this.sleepIntervalId) {
      clearInterval(this.sleepIntervalId);
      this.sleepIntervalId = null;
    }
    this.sleepMode = null;
    this.sleepRemainingSec = 0;
    this.audio.volume = 1;
    if (notify) this.emit("sleep");
  }

  async enqueueNext(episode) {
    if (!episode?.id) return;
    if (this.currentEpisode?.id === episode.id) {
      this.ctx?.showToast("هذه الحلقة تعمل الآن بالفعل.", "default", 2000);
      return;
    }
    const filtered = Store.podcastQueue.filter((e) => e.id !== episode.id);
    await savePodcastQueue([episode, ...filtered]);
    haptic("light");
    this.ctx?.showToast("أُضيفت الحلقة لتعمل تالياً مباشرة.", "success", 2000);
    this.emit("queue");
  }

  async enqueueEnd(episode) {
    if (!episode?.id) return;
    if (this.currentEpisode?.id === episode.id) {
      this.ctx?.showToast("هذه الحلقة تعمل الآن بالفعل.", "default", 2000);
      return;
    }
    const filtered = Store.podcastQueue.filter((e) => e.id !== episode.id);
    await savePodcastQueue([...filtered, episode]);
    haptic("light");
    this.ctx?.showToast("أُضيفت الحلقة إلى قائمة التشغيل التالي.", "success", 2000);
    this.emit("queue");
  }

  async removeFromQueue(episodeId) {
    const next = Store.podcastQueue.filter((e) => e.id !== episodeId);
    await savePodcastQueue(next);
    this.emit("queue");
  }

  async moveQueueItem(index, delta) {
    const next = [...Store.podcastQueue];
    const target = index + delta;
    if (index < 0 || target < 0 || index >= next.length || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    haptic("light");
    await savePodcastQueue(next);
    this.emit("queue");
  }

  async playNext() {
    if (Store.podcastQueue.length > 0) {
      return await this.playNextInQueue();
    }
    const nextEp = this.getPlaylistNeighbor(1);
    if (nextEp) {
      await this.playEpisode(nextEp, { ctx: this.ctx });
      return true;
    }
    return false;
  }

  async playPrevious() {
    if (this.currentTime > 5) {
      this.seekTo(0);
      return true;
    }
    if (this.playbackHistory.length > 0) {
      const prevEp = this.playbackHistory.shift();
      if (prevEp) {
        await this.playEpisode(prevEp, { pushHistory: false, ctx: this.ctx });
        return true;
      }
    }
    const prevNeighbor = this.getPlaylistNeighbor(-1);
    if (prevNeighbor) {
      await this.playEpisode(prevNeighbor, { pushHistory: false, ctx: this.ctx });
      return true;
    }
    this.seekTo(0);
    return false;
  }

  async playNextInQueue() {
    let queue = [...Store.podcastQueue];
    while (queue.length && queue[0]?.id === this.currentEpisode?.id) queue = queue.slice(1);
    if (queue.length === 0) {
      if (Store.podcastQueue.length) await savePodcastQueue([]);
      return false;
    }
    const [nextEp, ...rest] = queue;
    await savePodcastQueue(rest);
    await this.playEpisode(nextEp, { ctx: this.ctx });
    return true;
  }

  async saveCurrentAudioMoment(note = "") {
    if (!this.currentEpisode) return null;
    const sec = Math.floor(this.currentTime);
    const ep = this.currentEpisode;
    const saved = await addBookmarkOrHighlight({
      kind: "audio_moment",
      podcastId: ep.podcastId || "",
      episodeId: ep.id,
      episodeTitle: ep.title || "حلقة بودكاست",
      bookTitle: ep.podcastTitle || "بودكاست",
      bookAuthor: ep.author || "",
      timestampSec: sec,
      text: `${ep.title} — الدقيقة ${formatAudioTime(sec)}`,
      note: String(note || "").trim()
    });
    haptic("success");
    this.ctx?.showToast(`تم حفظ اللحظة الصوتية عند ${formatAudioTime(sec)} في إشاراتك.`, "success");
    return saved;
  }

  /* ==========================================================================
   * 8. ربط شاشة القفل وإشعارات النظام (Android MediaSession الأصلي + Web MediaSession)
   * ======================================================================== */

  setupMediaSession() {
    if (this.nativeEngine) return; // Media3 session owns lock screen on Android
    if (!this.currentEpisode) return;
    const ep = this.currentEpisode;
    const backSec = Number(Store.prefs.podcastSkipBackSec || 15);
    const fwdSec = Number(Store.prefs.podcastSkipFwdSec || 30);
    const dur = this.duration || Number(ep.durationSec || 0);

    MediaSessionBridge.setHandlers({
      onPlay: () => this.resume(),
      onPause: () => this.pause(),
      onToggle: () => this.togglePlayPause(),
      onSeekBackward: (offset) => this.skipBy(-(offset || backSec)),
      onSeekForward: (offset) => this.skipBy(offset || fwdSec),
      onSeekTo: (timeSec) => this.seekTo(timeSec),
      onStop: () => this.stopAndDismiss()
    });

    MediaSessionBridge.updateMetadata({
      title: ep.title || "حلقة بودكاست",
      artist: ep.podcastTitle || ep.author || "SAAD",
      album: "بودكاست SAAD",
      artworkUrl: ep.artwork || "",
      durationSec: dur,
      positionSec: this.currentTime || 0,
      isPlaying: this.isPlaying,
      playbackRate: this.audio.playbackRate || this.getEffectiveSpeed()
    }).catch(() => {});

    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.setActionHandler("nexttrack", () => {
          if (this.canGoNext()) this.playNext();
          else this.skipBy(fwdSec);
        });
        navigator.mediaSession.setActionHandler("previoustrack", () => {
          if (this.canGoPrevious()) this.playPrevious();
          else this.skipBy(-backSec);
        });
      } catch (_) {}
    }
  }

  updateMediaSessionState(state) {
    if (this.nativeEngine) return;
    if (state === "none") {
      MediaSessionBridge.stop().catch(() => {});
      return;
    }

    const dur = this.duration || Number(this.currentEpisode?.durationSec || 0);
    MediaSessionBridge.updatePlaybackState({
      isPlaying: state === "playing",
      positionSec: this.currentTime || 0,
      durationSec: dur,
      playbackRate: this.audio.playbackRate || this.getEffectiveSpeed(),
      force: true
    }).catch(() => {});
  }

  updateMediaSessionPosition(force = false) {
    if (this.nativeEngine) return;
    if (!this.currentEpisode) return;
    const dur = this.duration || Number(this.currentEpisode?.durationSec || 0);
    MediaSessionBridge.updatePlaybackState({
      isPlaying: this.isPlaying,
      positionSec: this.currentTime || 0,
      durationSec: dur,
      playbackRate: this.audio.playbackRate || this.getEffectiveSpeed(),
      force
    }).catch(() => {});
  }

  /* ==========================================================================
   * 9. المشغّل العائم (كبسولة القرص الدوّار CD — طلب أحمد 2026-12-20)
   *    قرص دائري يدور كـCD أثناء التشغيل فقط (يتوقف عند الإيقاف المؤقت وreduced-motion)
   *    زر تشغيل/إيقاف بجانبه يعمل فعلياً + زر إيقاف كامل يخفي الكبسولة العائمة
   *    الضغط على القرص/العنوان يعيد فوراً لصفحة التشغيل الكاملة (#episode/:id)
   * ======================================================================== */

  loadBubblePosition() {
    try {
      const saved = JSON.parse(localStorage.getItem(BUBBLE_POS_STORAGE_KEY) || "null");
      if (saved) {
        this.bubbleSide = saved.side === "right" ? "right" : "left";
        if (Number.isFinite(saved.top)) this.bubbleTop = saved.top;
        this.bubbleCollapsed = saved.collapsed === true;
      }
    } catch (_) {}
  }

  saveBubblePosition() {
    try {
      localStorage.setItem(
        BUBBLE_POS_STORAGE_KEY,
        JSON.stringify({ side: this.bubbleSide, top: this.bubbleTop, collapsed: this.bubbleCollapsed })
      );
    } catch (_) {}
  }

  shouldShowFloatingCapsule() {
    if (!this.currentEpisode) return false;
    if (this.activeRoutePage === "episode" && this.activeRouteId === String(this.currentEpisode.id)) {
      return false;
    }
    return true;
  }

  updateBubbleVisibility() {
    const root = document.getElementById("podcast-bubble-root");
    if (!root) return;
    const show = this.shouldShowFloatingCapsule();
    root.classList.toggle("hidden", !show);
  }

  mountBubble() {
    const root = document.getElementById("podcast-bubble-root");
    if (!root || !this.currentEpisode) return;

    const ep = this.currentEpisode;
    const radius = 24;
    const circ = 2 * Math.PI * radius;
    const safeTitle = this.ctx?.escapeHtml ? this.ctx.escapeHtml(ep.title || "حلقة بودكاست") : String(ep.title || "حلقة بودكاست");
    const safeArt = ep.artwork
      ? (this.ctx?.escapeHtml ? this.ctx.escapeHtml(ep.artwork) : ep.artwork)
      : "";

    root.innerHTML = `
      <div id="pod-floating-capsule" class="pod-floating-capsule" role="region" aria-label="مشغل البودكاست العائم">
        <button
          type="button"
          id="pod-float-disc"
          class="pod-float-disc-btn"
          aria-label="العودة إلى صفحة تشغيل الحلقة"
        >
          <span class="pod-float-disc-wrap">
            <svg class="pod-float-ring-svg" viewBox="0 0 54 54" aria-hidden="true">
              <circle class="bg" cx="27" cy="27" r="${radius}"></circle>
              <circle
                id="pod-bubble-ring-fill"
                class="fill"
                cx="27"
                cy="27"
                r="${radius}"
                stroke-dasharray="${circ.toFixed(1)}"
                stroke-dashoffset="${circ.toFixed(1)}"
              ></circle>
            </svg>
            <span class="pod-cd-surface pod-float-disc">
              <span id="pod-bubble-art" class="pod-cd-rotator">
                ${
                  safeArt
                    ? `<img src="${safeArt}" alt="" decoding="async" />`
                    : `<i data-lucide="disc-3"></i>`
                }
              </span>
              <span class="pod-cd-hole" aria-hidden="true"></span>
            </span>
          </span>
          <span class="pod-float-meta">
            <span id="pod-float-title" class="pod-float-title dir-auto">${safeTitle}</span>
            <span id="pod-float-sub" class="pod-float-sub">${formatAudioTime(this.currentTime)}</span>
          </span>
        </button>

        <button
          type="button"
          id="pod-float-toggle"
          class="pod-float-action-btn"
          aria-label="${this.isPlaying ? "إيقاف مؤقت" : "تشغيل"}"
          title="${this.isPlaying ? "إيقاف مؤقت" : "تشغيل"}"
        >
          <i data-lucide="${(this.isBuffering || this.isPlaying) ? "pause" : "play"}"></i>
        </button>

        <button
          type="button"
          id="pod-float-minimize"
          class="pod-float-stop-btn"
          aria-label="تصغير المشغّل إلى فقاعة"
          title="تصغير إلى فقاعة"
        >
          <i data-lucide="minimize-2"></i>
        </button>

        <button
          type="button"
          id="pod-float-close"
          class="pod-float-close-btn"
          aria-label="إيقاف البودكاست وإغلاق المشغّل"
          title="إغلاق"
        >
          <i data-lucide="x"></i>
        </button>
      </div>
      <div id="pod-bubble-trash" class="pod-bubble-trash" aria-hidden="true">
        <i data-lucide="trash-2"></i>
        <span>اسحب هنا للإغلاق</span>
      </div>
    `;

    this.bubbleEl = root.querySelector("#pod-floating-capsule");
    this.dismissZoneEl = root.querySelector("#pod-bubble-trash");
    this.ctx?.refreshIcons?.(root);

    root.querySelector("#pod-float-disc")?.addEventListener("click", () => {
      if (Date.now() < this.bubbleSuppressClickUntil) return;
      haptic("light");
      if (this.bubbleCollapsed) {
        this.setBubbleCollapsed(false);
        return;
      }
      this.openFullPlayerPage(this.currentEpisode);
    });
    root.querySelector("#pod-float-toggle")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.togglePlayPause();
    });
    root.querySelector("#pod-float-minimize")?.addEventListener("click", (e) => {
      e.stopPropagation();
      haptic("light");
      this.setBubbleCollapsed(true);
    });
    root.querySelector("#pod-float-close")?.addEventListener("click", (e) => {
      e.stopPropagation();
      haptic("light");
      this.stopAndDismiss();
      this.ctx?.showToast?.("تم إيقاف البودكاست وحفظ موضع توقفك.", "default", 2200);
    });
    this.bindBubbleDrag();
    this.applyBubbleCollapsed();

    this.updateBubbleVisibility();
    this.updateBubbleUI();
  }

  setBubbleCollapsed(collapsed) {
    this.bubbleCollapsed = Boolean(collapsed);
    this.saveBubblePosition();
    this.applyBubbleCollapsed();
  }

  applyBubbleCollapsed() {
    if (!this.bubbleEl) return;
    this.bubbleEl.classList.toggle("is-collapsed", this.bubbleCollapsed);
    if (this.bubbleCollapsed) {
      this.bubbleTop = Math.min(Math.max(this.bubbleTop, 72), Math.max(72, window.innerHeight - 150));
      this.bubbleEl.style.top = `${this.bubbleTop}px`;
      this.bubbleEl.style.left = this.bubbleSide === "left" ? "12px" : "auto";
      this.bubbleEl.style.right = this.bubbleSide === "right" ? "12px" : "auto";
    } else {
      this.bubbleEl.style.top = "";
      this.bubbleEl.style.left = "";
      this.bubbleEl.style.right = "";
    }
  }

  // فقاعة CD مصغرة: تُسحب لأعلى/أسفل وتثبت على جانب، وسحبها لمنطقة
  // الحذف السفلية يغلق المشغّل. نقرة بلا سحب توسّعها كبسولة من جديد.
  bindBubbleDrag() {
    const el = this.bubbleEl;
    if (!el) return;
    let drag = null;
    el.addEventListener("pointerdown", (e) => {
      if (!this.bubbleCollapsed) return;
      drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, top: this.bubbleTop, moved: false, armed: false };
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 7) drag.moved = true;
      if (!drag.moved) return;
      e.preventDefault();
      this.bubbleTop = Math.min(Math.max(drag.top + dy, 72), Math.max(72, window.innerHeight - 96));
      this.bubbleSide = e.clientX < window.innerWidth / 2 ? "left" : "right";
      el.style.top = `${this.bubbleTop}px`;
      el.style.left = this.bubbleSide === "left" ? "12px" : "auto";
      el.style.right = this.bubbleSide === "right" ? "12px" : "auto";
      drag.armed = e.clientY > window.innerHeight - 150 && Math.abs(e.clientX - window.innerWidth / 2) < 96;
      this.dismissZoneEl?.classList.add("is-visible");
      this.dismissZoneEl?.classList.toggle("is-armed", drag.armed);
      el.classList.toggle("is-over-trash", drag.armed);
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { moved, armed } = drag;
      drag = null;
      this.dismissZoneEl?.classList.remove("is-visible", "is-armed");
      el.classList.remove("is-over-trash");
      if (!moved) return; // نقرة: معالج النقر يوسّع الفقاعة
      this.bubbleSuppressClickUntil = Date.now() + 350;
      if (armed) {
        haptic("medium");
        this.stopAndDismiss();
        this.ctx?.showToast?.("تم إيقاف البودكاست وحفظ موضع توقفك.", "default", 2200);
        return;
      }
      this.saveBubblePosition();
    };
    el.addEventListener("pointerup", endDrag);
    el.addEventListener("pointercancel", endDrag);
  }

  updateBubbleUI() {
    if (!this.bubbleEl || !this.currentEpisode) return;
    const st = this.getState();
    this.updateBubbleVisibility();

    this.bubbleEl.classList.toggle("is-playing", st.isPlaying && !st.isBuffering);

    const ring = this.bubbleEl.querySelector("#pod-bubble-ring-fill");
    if (ring) {
      const circ = 2 * Math.PI * 24;
      ring.style.strokeDashoffset = (circ * (1 - st.percent / 100)).toFixed(1);
    }

    const disc = this.bubbleEl.querySelector("#pod-bubble-art");
    disc?.classList.toggle("is-spinning", st.isPlaying && !st.isBuffering);

    const titleEl = this.bubbleEl.querySelector("#pod-float-title");
    if (titleEl && titleEl.textContent !== (this.currentEpisode.title || "حلقة بودكاست")) {
      titleEl.textContent = this.currentEpisode.title || "حلقة بودكاست";
    }

    const subEl = this.bubbleEl.querySelector("#pod-float-sub");
    if (subEl) {
      const timeTxt = st.isBuffering
        ? (st.duration > 0 ? `${formatAudioTime(st.currentTime)} / ${formatAudioTime(st.duration)}` : formatAudioTime(st.currentTime))
        : st.lastError
        ? "تعذر البث — اضغط لإعادة المحاولة"
        : st.duration > 0
        ? `${formatAudioTime(st.currentTime)} / ${formatAudioTime(st.duration)}`
        : formatAudioTime(st.currentTime);
      if (subEl.textContent !== timeTxt) subEl.textContent = timeTxt;
    }

    const toggleBtn = this.bubbleEl.querySelector("#pod-float-toggle");
    if (toggleBtn) {
      const iconName = (st.isBuffering || st.isPlaying) ? "pause" : "play";
      if (toggleBtn.getAttribute("data-icon-state") !== iconName) {
        toggleBtn.setAttribute("data-icon-state", iconName);
        toggleBtn.setAttribute("aria-label", st.isPlaying ? "إيقاف مؤقت" : "تشغيل");
        toggleBtn.setAttribute("title", st.isPlaying ? "إيقاف مؤقت" : "تشغيل");
        toggleBtn.innerHTML = `<i data-lucide="${iconName}"></i>`;
        this.ctx?.refreshIcons?.(toggleBtn);
      }
    }
  }

  unmountBubble() {
    const root = document.getElementById("podcast-bubble-root");
    if (root) {
      root.classList.add("hidden");
      root.innerHTML = "";
    }
    this.bubbleEl = null;
    this.dismissZoneEl = null;
  }

  openFullPlayerPage(episode = this.currentEpisode) {
    if (!episode?.id || !this.ctx?.navigate) return;
    this.ctx.closeSheet?.();
    this.ctx.navigate(`episode/${encodeURIComponent(episode.id)}`);
  }

  /* ==========================================================================
   * 10. الموجة الصوتية الحية (Live Waveform Canvas) داخل المشغّل
   * ======================================================================== */

  startLiveWaveLoop(canvasEl) {
    this.stopLiveWaveLoop();
    if (!canvasEl) return;

    const ctx2d = canvasEl.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const barCount = 34;
    let phase = 0;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const draw = () => {
      this.waveRafId = null;
      if (!canvasEl.isConnected) {
        this.stopLiveWaveLoop();
        return;
      }

      const w = canvasEl.clientWidth || 300;
      const h = canvasEl.clientHeight || 36;
      if (canvasEl.width !== Math.floor(w * dpr) || canvasEl.height !== Math.floor(h * dpr)) {
        canvasEl.width = Math.floor(w * dpr);
        canvasEl.height = Math.floor(h * dpr);
      }

      ctx2d.save();
      ctx2d.scale(dpr, dpr);
      ctx2d.clearRect(0, 0, w, h);

      let hasRealData = false;
      if (this.isPlaying && !this.isBuffering && this.webAudioAttached && this.analyserNode && this.freqData) {
        this.analyserNode.getByteFrequencyData(this.freqData);
        hasRealData = this.freqData.some((v) => v > 3);
      }

      if (this.isPlaying || this.isBuffering) phase += 0.1;
      const gap = 3;
      const barW = Math.max(2.5, (w - gap * (barCount - 1)) / barCount);
      const midY = h / 2;

      for (let i = 0; i < barCount; i++) {
        let norm = 0.14;
        if (this.isBuffering) {
          norm = 0.2 + 0.45 * Math.abs(Math.sin(phase * 1.4 + i * 0.35));
        } else if (hasRealData) {
          const binIdx = Math.min(this.freqData.length - 1, Math.floor((i / barCount) * 44) + 1);
          norm = Math.max(0.14, this.freqData[binIdx] / 255);
        } else if (this.isPlaying) {
          norm = 0.22 + 0.52 * Math.abs(Math.sin(phase + i * 0.42) * Math.cos(phase * 0.6 + i * 0.2));
        }

        const barH = Math.max(4, norm * (h - 6));
        const x = i * (barW + gap);
        const y = midY - barH / 2;

        ctx2d.fillStyle = this.isPlaying || this.isBuffering ? "#C8374F" : "rgba(200, 55, 79, 0.34)";
        ctx2d.beginPath();
        if (typeof ctx2d.roundRect === "function") {
          ctx2d.roundRect(x, y, barW, barH, 3);
        } else {
          ctx2d.rect(x, y, barW, barH);
        }
        ctx2d.fill();
      }

      ctx2d.restore();
      if (!reducedMotion && !document.hidden && (this.isPlaying || this.isBuffering)) {
        this.waveRafId = requestAnimationFrame(draw);
      }
    };

    this.waveRafId = requestAnimationFrame(draw);
  }

  stopLiveWaveLoop() {
    if (this.waveRafId) {
      cancelAnimationFrame(this.waveRafId);
      this.waveRafId = null;
    }
  }

  /* ==========================================================================
   * 11. لوحة التحكم الكاملة بالمشغّل + وضع المشي والقيادة + تخصيص القفز
   * ======================================================================== */

  openPlayerSheet() {
    if (!this.ctx || !this.currentEpisode) return;
    // قرار أحمد 2026-12-20: فتح صفحة تشغيل كاملة بمساحة واسعة بدلاً من منبثق من تحت
    this.openFullPlayerPage(this.currentEpisode);
  }

  buildDriveModeHtml(ep, st) {
    return `
      <div class="pod-drive-mode">
        <div style="text-align:center;max-width:100%;">
          <h3 class="dir-auto" style="font-size:1.12rem;line-height:1.45;">${this.ctx.escapeHtml(ep.title)}</h3>
          <small style="color:var(--text-muted);">${this.ctx.escapeHtml(ep.podcastTitle || "")}</small>
        </div>

        <div class="pod-live-wave-box">
          <canvas id="pod-live-wave-canvas" class="pod-live-wave-canvas"></canvas>
        </div>

        <div class="pod-seek-times" style="width:100%;font-size:0.88rem;">
          <span id="pod-sheet-cur">${formatAudioTime(st.currentTime)}</span>
          <span id="pod-sheet-rem">-${formatAudioTime(Math.max(0, st.duration - st.currentTime))}</span>
        </div>

        <div class="pod-drive-transport">
          <button type="button" class="pod-drive-skip-btn" id="btn-pod-back-10" aria-label="ترجيع">
            <i data-lucide="rotate-ccw" style="width:24px;height:24px;"></i>
            <span>${st.skipBackSec} ث</span>
          </button>

          <button type="button" class="pod-drive-play-btn" id="btn-pod-main-toggle" aria-label="تشغيل أو إيقاف">
            <i data-lucide="${(st.isBuffering || st.isPlaying) ? "pause" : "play"}"></i>
          </button>

          <button type="button" class="pod-drive-skip-btn" id="btn-pod-fwd-30" aria-label="تقديم">
            <i data-lucide="rotate-cw" style="width:24px;height:24px;"></i>
            <span>${st.skipFwdSec} ث</span>
          </button>
        </div>

        <div style="display:flex;gap:10px;width:100%;">
          <button type="button" class="btn btn-soft btn-lg" style="flex:1;" id="btn-pod-save-moment">
            <i data-lucide="bookmark-plus"></i>
            <span>حفظ هذه اللحظة</span>
          </button>
          <button type="button" class="btn btn-ghost btn-lg" id="btn-toggle-drive-mode">
            <i data-lucide="minimize-2"></i>
            <span>الوضع العادي</span>
          </button>
        </div>
      </div>
    `;
  }

  buildStandardPlayerHtml(ep, st) {
    return `
      <div class="pod-player-sheet">
        <div class="pod-player-hero">
          <div class="pod-player-cover">
            ${
              ep.artwork
                ? `<img src="${this.ctx.escapeHtml(ep.artwork)}" alt="${this.ctx.escapeHtml(ep.title)}" />`
                : `<div class="podcast-art-fallback"><i data-lucide="podcast"></i></div>`
            }
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;max-width:100%;">
            <h3 class="dir-auto" style="font-size:1.06rem;line-height:1.45;">${this.ctx.escapeHtml(ep.title)}</h3>
            <button type="button" class="book-card-author" style="justify-content:center;" id="btn-sheet-open-show">
              <span>${this.ctx.escapeHtml(ep.podcastTitle || ep.author || "برنامج بودكاست")}</span>
            </button>
          </div>
          <div class="pod-status-strip">
            <span id="pod-sheet-mode-badge" class="stat-pill ${st.isOfflinePlayback ? "" : "neutral"}">
              ${
                st.isOfflinePlayback
                  ? "تشغيل أوفلاين من جهازك"
                  : st.isBuffering
                  ? "جاري تجهيز البث السريع..."
                  : `بث سريع • مخزون +${formatAudioTime(st.bufferedAheadSec)}`
              }
            </span>
            <span id="pod-sheet-sleep-badge" class="stat-pill ${st.sleepMode ? "" : "hidden"}"></span>
            <span id="pod-sheet-silence-badge" class="stat-pill neutral ${st.silenceSavedSec > 2 ? "" : "hidden"}"></span>
          </div>
        </div>

        <!-- الموجة الصوتية الحية -->
        <div class="pod-live-wave-box">
          <canvas id="pod-live-wave-canvas" class="pod-live-wave-canvas"></canvas>
        </div>

        <div class="pod-seek-wrap">
          <div class="pod-seek-bar-stage">
            <div class="pod-seek-buffer-track">
              <div id="pod-sheet-buffer-fill" class="pod-seek-buffer-fill" style="width:${st.bufferedPercent.toFixed(1)}%"></div>
            </div>
            <div id="pod-sheet-prog-fill" class="pod-seek-progress-fill" style="width:${st.percent.toFixed(1)}%"></div>
            <input
              type="range"
              id="pod-sheet-seek"
              class="pod-seek-range"
              min="0"
              max="${Math.max(1, Math.floor(st.duration))}"
              value="${Math.floor(st.currentTime)}"
            />
          </div>
          <div class="pod-seek-times">
            <span id="pod-sheet-cur">${formatAudioTime(st.currentTime)}</span>
            <span id="pod-sheet-rem">-${formatAudioTime(Math.max(0, st.duration - st.currentTime))}</span>
          </div>
        </div>

        <div class="pod-transport-row">
          <button type="button" class="pod-transport-btn" id="btn-pod-back-10" aria-label="رجوع ${st.skipBackSec} ثانية">
            <i data-lucide="rotate-ccw" style="width:18px;height:18px;"></i>
            <span>${st.skipBackSec}</span>
          </button>

          <button
            type="button"
            class="pod-transport-btn primary-play ${st.isBuffering ? "is-buffering" : ""}"
            id="btn-pod-main-toggle"
            aria-label="تشغيل أو إيقاف"
          >
            <i data-lucide="${(st.isBuffering || st.isPlaying) ? "pause" : "play"}"></i>
          </button>

          <button type="button" class="pod-transport-btn" id="btn-pod-fwd-30" aria-label="تقديم ${st.skipFwdSec} ثانية">
            <i data-lucide="rotate-cw" style="width:18px;height:18px;"></i>
            <span>${st.skipFwdSec}</span>
          </button>
        </div>

        <div class="pod-tools-grid">
          <button type="button" class="pod-tool-pill" id="btn-pod-speed">
            <i data-lucide="gauge"></i>
            <span id="lbl-pod-speed">السرعة ${st.speed}x</span>
          </button>

          <button type="button" class="pod-tool-pill ${st.sleepMode ? "active" : ""}" id="btn-pod-sleep">
            <i data-lucide="moon"></i>
            <span>مؤقت النوم</span>
          </button>

          <button type="button" class="pod-tool-pill ${st.voiceBoost ? "active" : ""}" id="btn-pod-voice-boost">
            <i data-lucide="mic"></i>
            <span>تحسين الصوت</span>
          </button>

          <button type="button" class="pod-tool-pill ${st.trimSilence ? "active" : ""}" id="btn-pod-trim-silence">
            <i data-lucide="scissors"></i>
            <span>قص الصمت</span>
          </button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-soft btn-sm" style="flex:1;" id="btn-pod-save-moment">
            <i data-lucide="bookmark-plus"></i>
            <span>حفظ اللحظة</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-drive-mode" title="وضع المشي والقيادة">
            <i data-lucide="footprints"></i>
            <span>وضع المشي</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-pod-open-ep-page">
            <i data-lucide="list-video"></i>
            <span>التفاصيل</span>
          </button>
          <button type="button" class="icon-btn" id="btn-pod-audio-prefs" aria-label="إعدادات القفز والتخزين" title="إعدادات القفز والتخزين">
            <i data-lucide="sliders-horizontal"></i>
          </button>
        </div>

        ${
          Store.podcastQueue.length > 0
            ? `
          <div style="padding:10px 12px;border-radius:var(--radius-sm);background:var(--bg-paper);border:1px solid var(--border-hairline);display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div style="min-width:0;">
              <small style="display:block;font-size:0.74rem;color:var(--text-muted);">التالي في القائمة (${Store.podcastQueue.length})</small>
              <strong class="dir-auto" style="font-size:0.84rem;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                ${this.ctx.escapeHtml(Store.podcastQueue[0].title)}
              </strong>
            </div>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-pod-play-next-now">
              <i data-lucide="skip-forward"></i>
              <span>التالي</span>
            </button>
          </div>
        `
            : ""
        }
      </div>
    `;
  }

  bindPlayerSheetEvents(slot, ep, initialState) {
    const seekInput = slot.querySelector("#pod-sheet-seek");
    const curEl = slot.querySelector("#pod-sheet-cur");
    const remEl = slot.querySelector("#pod-sheet-rem");
    const bufFill = slot.querySelector("#pod-sheet-buffer-fill");
    const progFill = slot.querySelector("#pod-sheet-prog-fill");
    const mainBtn = slot.querySelector("#btn-pod-main-toggle");
    const speedLbl = slot.querySelector("#lbl-pod-speed");
    const modeBadge = slot.querySelector("#pod-sheet-mode-badge");
    const sleepBadge = slot.querySelector("#pod-sheet-sleep-badge");
    const silenceBadge = slot.querySelector("#pod-sheet-silence-badge");
    const waveCanvas = slot.querySelector("#pod-live-wave-canvas");

    if (waveCanvas) {
      this.startLiveWaveLoop(waveCanvas);
    }

    let seeking = false;
    seekInput?.addEventListener("pointerdown", () => {
      seeking = true;
    });
    seekInput?.addEventListener("input", () => {
      const val = Number(seekInput.value);
      const dur = Math.max(1, this.duration || Number(ep.durationSec || 1));
      if (curEl) curEl.textContent = formatAudioTime(val);
      if (remEl) remEl.textContent = `-${formatAudioTime(Math.max(0, dur - val))}`;
      if (progFill) progFill.style.width = `${Math.min(100, (val / dur) * 100).toFixed(1)}%`;
    });
    seekInput?.addEventListener("change", () => {
      seeking = false;
      this.seekTo(Number(seekInput.value));
    });

    slot.querySelector("#btn-pod-back-10")?.addEventListener("click", () => {
      this.skipBy(-Number(Store.prefs.podcastSkipBackSec || 15));
    });
    slot.querySelector("#btn-pod-fwd-30")?.addEventListener("click", () => {
      this.skipBy(Number(Store.prefs.podcastSkipFwdSec || 30));
    });
    slot.querySelector("#btn-pod-main-toggle")?.addEventListener("click", () => this.togglePlayPause());

    slot.querySelector("#btn-pod-speed")?.addEventListener("click", () => {
      const next = this.cycleSpeed();
      if (speedLbl) speedLbl.textContent = `السرعة ${next}x`;
    });

    slot.querySelector("#btn-pod-voice-boost")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const on = await this.toggleVoiceBoost();
      btn.classList.toggle("active", on);
    });

    slot.querySelector("#btn-pod-trim-silence")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const on = await this.toggleTrimSilence();
      btn.classList.toggle("active", on);
    });

    slot.querySelector("#btn-pod-sleep")?.addEventListener("click", () => this.openSleepTimerSubSheet());
    slot.querySelector("#btn-pod-save-moment")?.addEventListener("click", () => this.openSaveMomentSubSheet());
    slot.querySelector("#btn-pod-audio-prefs")?.addEventListener("click", () => this.openAudioPrefsSubSheet());

    slot.querySelector("#btn-toggle-drive-mode")?.addEventListener("click", () => {
      haptic("light");
      this.driveModeActive = !this.driveModeActive;
      this.openPlayerSheet();
    });

    slot.querySelector("#btn-pod-open-ep-page")?.addEventListener("click", () => {
      this.ctx.closeSheet();
      this.ctx.navigate(`episode/${encodeURIComponent(ep.id)}`);
    });

    slot.querySelector("#btn-sheet-open-show")?.addEventListener("click", () => {
      if (!ep.podcastId) return;
      this.ctx.closeSheet();
      this.ctx.navigate(`podcast/${encodeURIComponent(ep.podcastId)}`);
    });

    slot.querySelector("#btn-pod-play-next-now")?.addEventListener("click", async () => {
      await this.playNextInQueue();
      this.openPlayerSheet();
    });

    const syncSheetUI = (nextState) => {
      if (!slot.isConnected) return;
      if (!seeking && seekInput) {
        seekInput.max = String(Math.max(1, Math.floor(nextState.duration)));
        seekInput.value = String(Math.floor(nextState.currentTime));
      }
      if (!seeking) {
        if (curEl) curEl.textContent = formatAudioTime(nextState.currentTime);
        if (remEl) remEl.textContent = `-${formatAudioTime(Math.max(0, nextState.duration - nextState.currentTime))}`;
        if (progFill) progFill.style.width = `${nextState.percent.toFixed(1)}%`;
      }
      if (bufFill) bufFill.style.width = `${nextState.bufferedPercent.toFixed(1)}%`;

      if (modeBadge) {
        modeBadge.textContent = nextState.isOfflinePlayback
          ? "تشغيل أوفلاين من جهازك"
          : nextState.isBuffering
          ? "جاري تجهيز البث السريع..."
          : `بث سريع • مخزون +${formatAudioTime(nextState.bufferedAheadSec)}`;
      }

      if (mainBtn) {
        mainBtn.classList.toggle("is-buffering", nextState.isBuffering);
        const iconName = (nextState.isBuffering || nextState.isPlaying) ? "pause" : "play";
        if (mainBtn.getAttribute("data-icon") !== iconName) {
          mainBtn.setAttribute("data-icon", iconName);
          mainBtn.innerHTML = `<i data-lucide="${iconName}"></i>`;
          this.ctx.refreshIcons(mainBtn);
        }
      }

      if (sleepBadge) {
        if (nextState.sleepMode === "end_of_episode") {
          sleepBadge.textContent = "النوم: عند نهاية الحلقة";
          sleepBadge.classList.remove("hidden");
        } else if (nextState.sleepMode === "timed") {
          sleepBadge.textContent = `النوم خلال ${formatAudioTime(nextState.sleepRemainingSec)}`;
          sleepBadge.classList.remove("hidden");
        } else {
          sleepBadge.classList.add("hidden");
        }
      }

      if (silenceBadge) {
        if (nextState.silenceSavedSec > 2) {
          silenceBadge.textContent = `وفّرت ${nextState.silenceSavedSec} ث صمت`;
          silenceBadge.classList.remove("hidden");
        } else {
          silenceBadge.classList.add("hidden");
        }
      }
    };

    syncSheetUI(initialState);
    this.activeSheetUnsub = this.subscribe(syncSheetUI);
  }

  openAudioPrefsSubSheet() {
    if (!this.ctx) return;
    const backSec = Number(Store.prefs.podcastSkipBackSec || 15);
    const fwdSec = Number(Store.prefs.podcastSkipFwdSec || 30);
    const bufMin = Number(Store.prefs.podcastBufferMinutes || 4);

    const slot = this.ctx.openSheet({
      title: "تخصيص المشغّل والتحميل الاستباقي",
      icon: "sliders-horizontal",
      bodyHtml: `
        <div class="field-group">
          <span class="field-label">مدة الترجيع للخلف</span>
          <div class="chips-scroll" style="padding:0;">
            ${SKIP_BACK_OPTIONS.map(
              (s) => `<button type="button" class="filter-chip chip-compact ${backSec === s ? "active" : ""}" data-set-back="${s}">${s} ثانية</button>`
            ).join("")}
          </div>
        </div>

        <div class="field-group">
          <span class="field-label">مدة التقديم للأمام</span>
          <div class="chips-scroll" style="padding:0;">
            ${SKIP_FWD_OPTIONS.map(
              (s) => `<button type="button" class="filter-chip chip-compact ${fwdSec === s ? "active" : ""}" data-set-fwd="${s}">${s} ثانية</button>`
            ).join("")}
          </div>
        </div>

        <div class="field-group">
          <span class="field-label">التحميل الاستباقي للأمام (لضمان عدم التقطيع)</span>
          <div class="chips-scroll" style="padding:0;">
            ${[3, 5, 8, 10]
              .map(
                (m) => `<button type="button" class="filter-chip chip-compact ${bufMin === m ? "active" : ""}" data-set-buf="${m}">${m} دقائق</button>`
              )
              .join("")}
          </div>
        </div>

        <button type="button" class="btn btn-primary btn-block" id="btn-prefs-back-player">
          <i data-lucide="check"></i>
          <span>العودة للمشغّل</span>
        </button>
      `
    });

    if (!slot) return;
    slot.querySelectorAll("[data-set-back]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        haptic("light");
        await updatePreferences({ podcastSkipBackSec: Number(btn.getAttribute("data-set-back")) });
        this.setupMediaSession();
        this.openAudioPrefsSubSheet();
      });
    });
    slot.querySelectorAll("[data-set-fwd]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        haptic("light");
        await updatePreferences({ podcastSkipFwdSec: Number(btn.getAttribute("data-set-fwd")) });
        this.setupMediaSession();
        this.openAudioPrefsSubSheet();
      });
    });
    slot.querySelectorAll("[data-set-buf]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        haptic("light");
        await updatePreferences({ podcastBufferMinutes: Number(btn.getAttribute("data-set-buf")) });
        this.openAudioPrefsSubSheet();
      });
    });
    slot.querySelector("#btn-prefs-back-player")?.addEventListener("click", () => this.ctx.closeSheet?.());
  }

  openSleepTimerSubSheet() {
    if (!this.ctx) return;
    const slot = this.ctx.openSheet({
      title: "مؤقت النوم الذكي",
      icon: "moon",
      bodyHtml: `
        <p style="font-size:0.86rem;color:var(--text-secondary);">
          يتلاشى الصوت تدريجياً بهدوء في آخر 10 ثوانٍ قبل الإيقاف التلقائي.
        </p>
        <div class="pod-tools-grid">
          <button type="button" class="btn btn-ghost" data-sleep-val="10">10 دقائق</button>
          <button type="button" class="btn btn-ghost" data-sleep-val="15">15 دقيقة</button>
          <button type="button" class="btn btn-ghost" data-sleep-val="30">30 دقيقة</button>
          <button type="button" class="btn btn-ghost" data-sleep-val="45">45 دقيقة</button>
          <button type="button" class="btn btn-ghost" data-sleep-val="60">ساعة كاملة</button>
          <button type="button" class="btn btn-soft" data-sleep-val="end_of_episode">عند نهاية الحلقة</button>
        </div>
        ${
          this.sleepMode
            ? `
          <button type="button" class="btn btn-danger-soft btn-block" id="btn-sleep-cancel-now">
            <i data-lucide="x"></i>
            <span>إلغاء مؤقت النوم الحالي</span>
          </button>
        `
            : ""
        }
      `
    });

    slot?.querySelectorAll("[data-sleep-val]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-sleep-val");
        this.setSleepTimer(val === "end_of_episode" ? val : Number(val));
        this.ctx.closeSheet?.();
      });
    });

    slot?.querySelector("#btn-sleep-cancel-now")?.addEventListener("click", () => {
      this.cancelSleepTimer(true);
      this.ctx.showToast("تم إلغاء مؤقت النوم.", "default");
      this.ctx.closeSheet?.();
    });
  }

  openSaveMomentSubSheet() {
    if (!this.ctx || !this.currentEpisode) return;
    const stamp = formatAudioTime(this.currentTime);
    const slot = this.ctx.openSheet({
      title: "حفظ اللحظة الصوتية",
      icon: "bookmark-plus",
      bodyHtml: `
        <div class="audio-moment-pill" style="align-self:flex-start;">
          <i data-lucide="clock"></i>
          <span>عند الدقيقة ${stamp}</span>
        </div>
        <p class="dir-auto" style="font-size:0.86rem;color:var(--text-secondary);">
          ${this.ctx.escapeHtml(this.currentEpisode.title)}
        </p>
        <input type="text" id="input-audio-moment-note" class="field-input" placeholder="اكتب فكرة أو عنواناً مختصراً لهذه اللحظة (اختياري)..." />
        <button type="button" class="btn btn-primary btn-block" id="btn-confirm-audio-moment">
          <i data-lucide="check"></i>
          <span>حفظ اللحظة في إشاراتي</span>
        </button>
      `
    });

    slot?.querySelector("#btn-confirm-audio-moment")?.addEventListener("click", async () => {
      const note = slot.querySelector("#input-audio-moment-note").value.trim();
      await this.saveCurrentAudioMoment(note);
      this.ctx.closeSheet?.();
    });
  }
}

export const PodcastPlayer = new PodcastPlayerEngine();
