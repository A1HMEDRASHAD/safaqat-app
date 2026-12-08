/* ============================================================================
 * منصة «ص» — محرك تشغيل البودكاست المتطور والفقاعة الدائرية المغناطيسية
 * تشغيل مستمر بالخلفية + MediaSession + مُحسّن الصوت وقص الصمت الذكي +
 * التحميل الاستباقي + مؤقت النوم بتلاشٍ ناعم + Up Next + حفظ اللحظة الصوتية
 * ========================================================================== */

import {
  Store,
  LocalVault,
  savePodcastEpisodeProgress,
  savePodcastQueue,
  addBookmarkOrHighlight,
  updatePreferences,
  recordActivityMinutes
} from "./core-sync.js";
import { haptic } from "./native-bridge.js";
import { AudioFocus } from "./reader-audio.js";

const BUBBLE_POS_STORAGE_KEY = "saad_pod_bubble_pos_v1";
const SPEED_OPTIONS = [0.8, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5];

/* ============================================================================
 * 1. أدوات تنسيق الوقت والمساعدة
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

async function probeAudioCorsSupport(url) {
  if (!url || url.startsWith("blob:") || url.startsWith("data:")) return true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: "HEAD",
      mode: "cors",
      signal: ctrl.signal
    });
    clearTimeout(timer);
    return res.ok || res.status === 206;
  } catch (_) {
    clearTimeout(timer);
    return false;
  }
}

/* ============================================================================
 * 2. محرك الصوت الموحد للبودكاست (PodcastPlayerEngine)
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
    this.currentObjectUrl = "";
    this.corsEnabledForCurrent = false;

    this.currentTime = 0;
    this.duration = 0;
    this.bufferedEnd = 0;
    this.lastGoodTime = 0;
    this.retryCount = 0;

    // معالج الصوت عبر Web Audio API (يُفعّل عند توفر CORS أو تشغيل أوفلاين)
    this.audioCtx = null;
    this.mediaSource = null;
    this.highPassNode = null;
    this.voiceEqNode = null;
    this.compressorNode = null;
    this.analyserNode = null;
    this.analyserData = null;
    this.webAudioAttached = false;

    // قص الصمت الذكي
    this.silenceCheckTimerId = null;
    this.silenceStartMs = 0;
    this.isTrimmingSilenceNow = false;
    this.silenceSavedSec = 0;

    // التحميل الاستباقي (3-4 دقائق للأمام + الحلقة التالية لـ VIP)
    this.lookaheadTimerId = null;
    this.lastPrefetchedByte = 0;
    this.vipNextWarmedId = "";

    // مؤقت النوم بتلاشٍ ناعم
    this.sleepMode = null; // null | "timed" | "end_of_episode"
    this.sleepRemainingSec = 0;
    this.sleepIntervalId = null;

    // حفظ التقدم وحساب دقائق الاستماع
    this.progressThrottleMs = 0;
    this.listeningSecondsAcc = 0;
    this.lastTimeTickMs = 0;

    // الفقاعة المغناطيسية
    this.bubbleEl = null;
    this.bubbleSide = "left";
    this.bubbleTop = Math.round(window.innerHeight * 0.68);
    this.loadBubblePosition();

    // المشتركون في تحديثات الحالة
    this.listeners = new Set();
    this.activeSheetUnsub = null;

    this.bindAudioElementEvents();
    this.registerAudioFocus();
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

  getState() {
    const dur = this.duration || Number(this.currentEpisode?.durationSec || 0);
    const pct = dur > 0 ? Math.min(100, Math.max(0, (this.currentTime / dur) * 100)) : 0;
    const bufPct = dur > 0 ? Math.min(100, Math.max(0, (this.bufferedEnd / dur) * 100)) : 0;

    return {
      episode: this.currentEpisode,
      isPlaying: this.isPlaying,
      isBuffering: this.isBuffering,
      isOfflinePlayback: this.isOfflinePlayback,
      currentTime: this.currentTime,
      duration: dur,
      percent: pct,
      bufferedPercent: bufPct,
      speed: Number(Store.prefs.podcastSpeed || 1),
      voiceBoost: Boolean(Store.prefs.podcastVoiceBoost),
      trimSilence: Boolean(Store.prefs.podcastTrimSilence),
      isTrimmingSilenceNow: this.isTrimmingSilenceNow,
      silenceSavedSec: Math.round(this.silenceSavedSec),
      sleepMode: this.sleepMode,
      sleepRemainingSec: this.sleepRemainingSec,
      queueCount: Store.podcastQueue.length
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
   * 3. ربط أحداث عنصر <audio> واستعادة البث وحفظ التقدم
   * ======================================================================== */

  bindAudioElementEvents() {
    const a = this.audio;

    a.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(a.duration) && a.duration > 0) {
        this.duration = a.duration;
      }
      this.applyPlaybackRate();
      this.updateMediaSessionPosition();
      this.emit("metadata");
    });

    a.addEventListener("play", () => {
      this.isPlaying = true;
      this.isBuffering = false;
      this.retryCount = 0;
      this.lastTimeTickMs = Date.now();
      AudioFocus.claim("podcast_player", "play");
      this.startSilenceMonitorIfNeeded();
      this.startLookaheadMonitor();
      this.updateMediaSessionState("playing");
      this.emit("play");
    });

    a.addEventListener("pause", () => {
      this.isPlaying = false;
      this.isTrimmingSilenceNow = false;
      this.stopSilenceMonitor();
      this.persistCurrentProgress(true);
      this.updateMediaSessionState("paused");
      this.emit("pause");
    });

    a.addEventListener("waiting", () => {
      this.isBuffering = true;
      this.emit("buffering");
    });

    a.addEventListener("playing", () => {
      this.isBuffering = false;
      this.isPlaying = true;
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

      // حساب دقائق الاستماع الفعلية بدقة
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

      // حفظ التقدم كل 5 ثوانٍ دون إرهاق Firestore
      if (now - this.progressThrottleMs >= 5000) {
        this.progressThrottleMs = now;
        this.persistCurrentProgress(false);
        this.updateMediaSessionPosition();
      }

      // التحميل الاستباقي للحلقة التالية لمشتركي VIP عند تجاوز 80%
      if (Store.isVip && this.duration > 60 && this.currentTime / this.duration >= 0.8) {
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
      this.isBuffering = false;
      if (this.currentEpisode && !this.isOfflinePlayback && this.retryCount < 2) {
        this.retryCount += 1;
        const resumeAt = this.lastGoodTime || this.currentTime || 0;
        setTimeout(() => {
          if (!this.currentEpisode) return;
          this.audio.load();
          this.audio.currentTime = resumeAt;
          this.audio.play().catch(() => {});
        }, 1200);
        return;
      }
      this.isPlaying = false;
      this.ctx?.showToast("تعذر بث هذه الحلقة حالياً، تحقق من الاتصال أو جرّب حفظها أوفلاين.", "danger");
      this.emit("error");
    });

    a.addEventListener("ended", () => {
      this.handleEpisodeEnded();
    });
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
    this.stopSilenceMonitor();

    if (finished) {
      await savePodcastEpisodeProgress(finished.id, {
        episodeId: finished.id,
        podcastId: finished.podcastId || "",
        episodeTitle: finished.title || "",
        podcastTitle: finished.podcastTitle || "",
        artwork: finished.artwork || "",
        audioUrl: finished.audioUrl || "",
        currentTime: this.duration || finished.durationSec || 0,
        duration: this.duration || finished.durationSec || 0,
        completed: true
      });

      if (Store.prefs.podcastAutoDeletePlayed) {
        const off = await LocalVault.getOfflineEpisode(finished.id).catch(() => null);
        if (off) {
          await LocalVault.deleteOfflineEpisode(finished.id).catch(() => {});
          this.ctx?.showToast("تم حذف النسخة المحفوظة تلقائياً بعد انتهاء الاستماع.", "default", 2400);
        }
      }
    }

    if (this.sleepMode === "end_of_episode") {
      this.cancelSleepTimer(false);
      this.ctx?.showToast("توقف التشغيل تلقائياً عند نهاية الحلقة (مؤقت النوم).", "default", 3200);
      this.emit("ended");
      return;
    }

    // التشغيل المتتابع من قائمة التشغيل التالي (Up Next)
    if (Store.podcastQueue.length > 0) {
      await this.playNextInQueue();
    } else {
      this.emit("ended");
    }
  }

  persistCurrentProgress(immediate = false) {
    if (!this.currentEpisode) return;
    if (!immediate && this.currentTime < 3) return;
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
   * 4. تشغيل حلقة (أوفلاين أولاً ثم بث مباشر) + استئناف تلقائي + MediaSession
   * ======================================================================== */

  async playEpisode(episode, { startTime = null, openSheetAfter = false, ctx = null } = {}) {
    if (ctx) this.ctx = ctx;
    if (!episode || !episode.id) return;

    const sameEp = this.currentEpisode?.id === episode.id;
    if (sameEp && startTime === null) {
      if (this.isPlaying) this.pause();
      else await this.resume();
      if (openSheetAfter) this.openPlayerSheet();
      return;
    }

    if (sameEp && startTime !== null) {
      this.seekTo(startTime);
      if (!this.isPlaying) await this.resume();
      if (openSheetAfter) this.openPlayerSheet();
      return;
    }

    // حفظ تقدم الحلقة السابقة قبل التبديل
    if (this.currentEpisode) {
      this.persistCurrentProgress(true);
    }

    this.cleanupObjectUrl();
    this.stopLookaheadMonitor();
    this.lastPrefetchedByte = 0;
    this.silenceSavedSec = 0;
    this.retryCount = 0;
    this.currentEpisode = { ...episode };
    this.duration = Number(episode.durationSec || 0);
    this.isBuffering = true;
    this.audio.volume = 1;

    // البحث عن نسخة محفوظة أوفلاين أولاً
    const offlineRecord = await LocalVault.getOfflineEpisode(episode.id).catch(() => null);
    let srcToPlay = "";

    if (offlineRecord?.blob) {
      this.currentObjectUrl = URL.createObjectURL(offlineRecord.blob);
      srcToPlay = this.currentObjectUrl;
      this.isOfflinePlayback = true;
      this.corsEnabledForCurrent = true;
    } else {
      srcToPlay = String(episode.audioUrl || "").trim();
      if (!srcToPlay) {
        this.isBuffering = false;
        this.ctx?.showToast("رابط الصوت غير متوفر لهذه الحلقة.", "danger");
        return;
      }
      this.isOfflinePlayback = false;
      this.corsEnabledForCurrent = false;
    }

    // تحديد نقطة البدء (محددة صراحة أو من آخر موضع محفوظ)
    const saved = Store.podcastProgress[episode.id];
    const resumeTime =
      startTime !== null
        ? Math.max(0, Number(startTime))
        : saved && !saved.completed && Number(saved.currentTime || 0) > 8
        ? Number(saved.currentTime)
        : 0;

    // تفعيل CORS فقط إذا كانت المؤثرات الصوتية مطلوبة والخادم يدعمه فعلاً
    const wantsAudioFx = Boolean(Store.prefs.podcastVoiceBoost || Store.prefs.podcastTrimSilence);
    if (this.isOfflinePlayback) {
      this.audio.crossOrigin = "anonymous";
    } else if (wantsAudioFx) {
      const okCors = await probeAudioCorsSupport(srcToPlay);
      this.corsEnabledForCurrent = okCors;
      if (okCors) this.audio.crossOrigin = "anonymous";
      else this.audio.removeAttribute("crossorigin");
    } else {
      this.audio.removeAttribute("crossorigin");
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

    if (wantsAudioFx && this.corsEnabledForCurrent) {
      this.ensureWebAudioGraph();
      this.applyVoiceBoostNodes();
    }

    this.mountBubble();
    this.setupMediaSession();
    this.emit("load");

    try {
      await this.audio.play();
    } catch (_) {
      this.isBuffering = false;
      this.isPlaying = false;
      this.emit("pause");
    }

    if (openSheetAfter) {
      this.openPlayerSheet();
    }
  }

  async resume() {
    if (!this.currentEpisode) return;
    if (this.audioCtx?.state === "suspended") {
      await this.audioCtx.resume().catch(() => {});
    }
    try {
      await this.audio.play();
    } catch (_) {
      this.ctx?.showToast("اضغط زر التشغيل مجدداً لاستئناف الصوت.", "default");
    }
  }

  pause() {
    this.audio.pause();
  }

  togglePlayPause() {
    if (!this.currentEpisode) return;
    haptic("light");
    if (this.isPlaying) this.pause();
    else this.resume();
  }

  seekTo(seconds) {
    if (!this.currentEpisode) return;
    const dur = this.duration || Number(this.currentEpisode.durationSec || 0);
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, Number(seconds)) : Number(seconds));
    this.audio.currentTime = clamped;
    this.currentTime = clamped;
    this.lastGoodTime = clamped;
    this.updateMediaSessionPosition();
    this.emit("seek");
  }

  skipBy(deltaSeconds) {
    if (!this.currentEpisode) return;
    haptic("light");
    this.seekTo(this.currentTime + Number(deltaSeconds || 0));
  }

  applyPlaybackRate() {
    const base = Number(Store.prefs.podcastSpeed || 1);
    const rate = this.isTrimmingSilenceNow ? Math.min(2.8, Number((base * 1.65).toFixed(2))) : base;
    this.audio.playbackRate = rate;
  }

  async setSpeed(nextSpeed) {
    const clamped = Math.max(0.8, Math.min(2.5, Number(nextSpeed || 1)));
    await updatePreferences({ podcastSpeed: clamped });
    this.applyPlaybackRate();
    this.updateMediaSessionPosition();
    this.emit("speed");
  }

  cycleSpeed() {
    const cur = Number(Store.prefs.podcastSpeed || 1);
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
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.cleanupObjectUrl();
    this.stopSilenceMonitor();
    this.stopLookaheadMonitor();
    this.cancelSleepTimer(false);
    this.currentEpisode = null;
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
   * 5. معالج الصوت عبر Web Audio API (مُحسّن الصوت البشري + قص الصمت الذكي)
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

      // مرشح تمرير عالٍ لإزالة همهمة الترددات المنخفضة
      this.highPassNode = this.audioCtx.createBiquadFilter();
      this.highPassNode.type = "highpass";
      this.highPassNode.frequency.value = 20;

      // مُحسّن وضوح الصوت البشري (2.8 kHz)
      this.voiceEqNode = this.audioCtx.createBiquadFilter();
      this.voiceEqNode.type = "peaking";
      this.voiceEqNode.frequency.value = 2800;
      this.voiceEqNode.Q.value = 1.1;
      this.voiceEqNode.gain.value = 0;

      // ضاغط ديناميكي لموازنة الصوت المنخفض والمرتفع
      this.compressorNode = this.audioCtx.createDynamicsCompressor();
      this.compressorNode.threshold.value = -24;
      this.compressorNode.knee.value = 28;
      this.compressorNode.ratio.value = 4;
      this.compressorNode.attack.value = 0.004;
      this.compressorNode.release.value = 0.22;

      // محلل مستوى الصوت لقص فترات الصمت الذكي
      this.analyserNode = this.audioCtx.createAnalyser();
      this.analyserNode.fftSize = 512;
      this.analyserData = new Float32Array(this.analyserNode.fftSize);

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
    this.voiceEqNode.gain.setTargetAtTime(on ? 5.5 : 0, now, 0.05);
    this.compressorNode.ratio.setTargetAtTime(on ? 5.5 : 1, now, 0.05);
    this.compressorNode.threshold.setTargetAtTime(on ? -26 : -6, now, 0.05);
  }

  async ensureCorsForAudioFx() {
    if (!this.currentEpisode) return true;
    if (this.isOfflinePlayback || this.corsEnabledForCurrent) {
      return this.ensureWebAudioGraph();
    }

    const ok = await probeAudioCorsSupport(this.currentEpisode.audioUrl);
    if (!ok) {
      this.ctx?.showToast(
        "خادم هذه الحلقة يمنع المعالجة الصوتية المباشرة — نزّل الحلقة أوفلاين لتفعيل تحسين الصوت وقص الصمت.",
        "warning",
        4200
      );
      return false;
    }

    // إعادة ربط المصدر مع تفعيل CORS على نفس الثانية دون فقدان التقدم
    const resumeAt = this.currentTime;
    const wasPlaying = this.isPlaying;
    this.corsEnabledForCurrent = true;
    this.audio.crossOrigin = "anonymous";
    this.audio.src = this.currentEpisode.audioUrl;
    this.audio.addEventListener(
      "loadedmetadata",
      () => {
        this.audio.currentTime = resumeAt;
        this.applyPlaybackRate();
      },
      { once: true }
    );
    if (wasPlaying) {
      await this.audio.play().catch(() => {});
    }
    return this.ensureWebAudioGraph();
  }

  async toggleVoiceBoost() {
    const next = !Store.prefs.podcastVoiceBoost;
    if (next && this.currentEpisode) {
      const ok = await this.ensureCorsForAudioFx();
      if (!ok) return false;
    }
    await updatePreferences({ podcastVoiceBoost: next });
    this.applyVoiceBoostNodes();
    haptic("light");
    this.ctx?.showToast(next ? "تم تفعيل مُحسّن الصوت البشري." : "تم إيقاف مُحسّن الصوت البشري.", "default", 1800);
    this.emit("fx");
    return next;
  }

  async toggleTrimSilence() {
    const next = !Store.prefs.podcastTrimSilence;
    if (next && this.currentEpisode) {
      const ok = await this.ensureCorsForAudioFx();
      if (!ok) return false;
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
    this.ctx?.showToast(next ? "تم تفعيل قص الصمت الذكي." : "تم إيقاف قص الصمت الذكي.", "default", 1800);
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

      if (rms < 0.013) {
        if (!this.silenceStartMs) this.silenceStartMs = now;
        if (now - this.silenceStartMs >= 320) {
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
   * 6. التحميل الاستباقي (3–4 دقائق للأمام + الحلقة التالية لـ VIP)
   * ======================================================================== */

  startLookaheadMonitor() {
    this.stopLookaheadMonitor();
    if (this.isOfflinePlayback || !this.currentEpisode?.audioUrl) return;

    this.lookaheadTimerId = setInterval(() => {
      if (!this.isPlaying || this.isOfflinePlayback || !navigator.onLine) return;
      const targetMinutes = Math.max(2, Math.min(5, Number(Store.prefs.podcastBufferMinutes || 4)));
      const bufferedAhead = Math.max(0, this.bufferedEnd - this.currentTime);
      if (bufferedAhead >= targetMinutes * 60) return;
      if (!this.corsEnabledForCurrent) return;

      // طلب تسخين نطاق (Range) خفيف لكاش المتصفح للأمام بمقدار ~512KB
      const approxBytesPerSec = 16000; // ~128kbps
      const estimatedOffset = Math.max(this.lastPrefetchedByte, Math.floor(this.bufferedEnd * approxBytesPerSec));
      const chunkEnd = estimatedOffset + 524287;
      this.lastPrefetchedByte = chunkEnd + 1;

      fetch(this.currentEpisode.audioUrl, {
        headers: { Range: `bytes=${estimatedOffset}-${chunkEnd}` },
        mode: "cors"
      }).catch(() => {});
    }, 15000);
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
    fetch(nextEp.audioUrl, {
      headers: { Range: "bytes=0-393215" },
      mode: "no-cors"
    }).catch(() => {});
  }

  /* ==========================================================================
   * 7. مؤقت النوم بتلاشٍ ناعم + قائمة التشغيل التالي (Up Next) + حفظ اللحظة الصوتية
   * ======================================================================== */

  setSleepTimer(minutesOrEnd) {
    this.cancelSleepTimer(false);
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

      // تلاشي ناعم للصوت في آخر 10 ثوانٍ قبل التوقف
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
    const filtered = Store.podcastQueue.filter((e) => e.id !== episode.id);
    await savePodcastQueue([episode, ...filtered]);
    haptic("light");
    this.ctx?.showToast("أُضيفت الحلقة لتعمل تالياً مباشرة.", "success", 2000);
    this.emit("queue");
  }

  async enqueueEnd(episode) {
    if (!episode?.id) return;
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

  async playNextInQueue() {
    if (Store.podcastQueue.length === 0) return false;
    const [nextEp, ...rest] = Store.podcastQueue;
    await savePodcastQueue(rest);
    await this.playEpisode(nextEp);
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
   * 8. ربط شاشة القفل وإشعارات النظام (MediaSession API)
   * ======================================================================== */

  setupMediaSession() {
    if (!("mediaSession" in navigator) || !this.currentEpisode) return;
    const ep = this.currentEpisode;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ep.title || "حلقة بودكاست",
        artist: ep.podcastTitle || ep.author || "منصة ص",
        album: "بودكاست منصة ص",
        artwork: ep.artwork
          ? [{ src: ep.artwork, sizes: "512x512", type: "image/jpeg" }]
          : []
      });

      navigator.mediaSession.setActionHandler("play", () => this.resume());
      navigator.mediaSession.setActionHandler("pause", () => this.pause());
      navigator.mediaSession.setActionHandler("seekbackward", (d) => this.skipBy(-(d?.seekOffset || 10)));
      navigator.mediaSession.setActionHandler("seekforward", (d) => this.skipBy(d?.seekOffset || 30));
      navigator.mediaSession.setActionHandler("seekto", (d) => {
        if (typeof d?.seekTime === "number") this.seekTo(d.seekTime);
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        if (Store.podcastQueue.length > 0) this.playNextInQueue();
        else this.skipBy(30);
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => this.skipBy(-15));
    } catch (_) {}
  }

  updateMediaSessionState(state) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch (_) {}
  }

  updateMediaSessionPosition() {
    if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
    if (!Number.isFinite(this.duration) || this.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: this.duration,
        playbackRate: this.audio.playbackRate || 1,
        position: Math.min(this.duration, Math.max(0, this.currentTime))
      });
    } catch (_) {}
  }

  /* ==========================================================================
   * 9. الفقاعة الدائرية المغناطيسية العائمة (تلتصق بحواف الشاشة)
   * ======================================================================== */

  loadBubblePosition() {
    try {
      const saved = JSON.parse(localStorage.getItem(BUBBLE_POS_STORAGE_KEY) || "null");
      if (saved) {
        this.bubbleSide = saved.side === "right" ? "right" : "left";
        if (Number.isFinite(saved.top)) this.bubbleTop = saved.top;
      }
    } catch (_) {}
  }

  saveBubblePosition() {
    try {
      localStorage.setItem(
        BUBBLE_POS_STORAGE_KEY,
        JSON.stringify({ side: this.bubbleSide, top: this.bubbleTop })
      );
    } catch (_) {}
  }

  computeBubbleSnappedCoords() {
    const pad = 12;
    const size = 64;
    const minTop = 78;
    const maxTop = Math.max(minTop, window.innerHeight - 154);
    const clampedTop = Math.max(minTop, Math.min(maxTop, this.bubbleTop));
    const left = this.bubbleSide === "right" ? window.innerWidth - size - pad : pad;
    return { left, top: clampedTop };
  }

  mountBubble() {
    const root = document.getElementById("podcast-bubble-root");
    if (!root || !this.currentEpisode) return;

    root.classList.remove("hidden");
    const ep = this.currentEpisode;
    const { left, top } = this.computeBubbleSnappedCoords();
    const radius = 32;
    const circ = 2 * Math.PI * radius;

    root.innerHTML = `
      <div
        id="pod-magnetic-bubble"
        class="pod-magnetic-bubble"
        style="left:${left}px;top:${top}px;"
        role="button"
        tabindex="0"
        aria-label="فتح مشغّل البودكاست"
      >
        <svg class="pod-bubble-ring-svg" viewBox="0 0 72 72" aria-hidden="true">
          <circle class="pod-bubble-ring-bg" cx="36" cy="36" r="${radius}"></circle>
          <circle
            id="pod-bubble-ring-fill"
            class="pod-bubble-ring-fill"
            cx="36"
            cy="36"
            r="${radius}"
            stroke-dasharray="${circ.toFixed(1)}"
            stroke-dashoffset="${circ.toFixed(1)}"
          ></circle>
        </svg>

        <div id="pod-bubble-art" class="pod-bubble-art">
          ${
            ep.artwork
              ? `<img src="${this.ctx?.escapeHtml(ep.artwork) || ep.artwork}" alt="" />`
              : `<i data-lucide="headphones"></i>`
          }
        </div>

        <span id="pod-bubble-state-dot" class="pod-bubble-state-dot">
          <i data-lucide="${this.isPlaying ? "pause" : "play"}"></i>
        </span>

        <button type="button" id="pod-bubble-close" class="pod-bubble-close-mini" aria-label="إغلاق المشغّل">
          <i data-lucide="x"></i>
        </button>
      </div>
    `;

    this.bubbleEl = root.querySelector("#pod-magnetic-bubble");
    this.ctx?.refreshIcons(root);
    this.bindBubbleDragAndTap();
    this.updateBubbleUI();
  }

  bindBubbleDragAndTap() {
    const el = this.bubbleEl;
    if (!el) return;

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    el.querySelector("#pod-bubble-close")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (this.ctx?.confirmAction) {
        const ok = await this.ctx.confirmAction({
          title: "إيقاف مشغّل البودكاست",
          message: "هل تريد إيقاف الحلقة الحالية وإغلاق الفقاعة العائمة؟\nسيُحفظ موضع توقفك تلقائياً.",
          confirmLabel: "إيقاف وإغلاق",
          cancelLabel: "إبقاء",
          danger: false,
          icon: "headphones"
        });
        if (!ok) return;
      }
      this.stopAndDismiss();
    });

    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest("#pod-bubble-close")) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = el.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;
      el.classList.add("is-dragging");
      el.setPointerCapture?.(e.pointerId);
    });

    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 8) moved = true;
      if (!moved) return;

      const nextLeft = Math.max(6, Math.min(window.innerWidth - 70, startLeft + dx));
      const nextTop = Math.max(64, Math.min(window.innerHeight - 130, startTop + dy));
      el.style.left = `${nextLeft}px`;
      el.style.top = `${nextTop}px`;
    });

    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("is-dragging");

      if (!moved) {
        haptic("light");
        this.openPlayerSheet();
        return;
      }

      const rect = el.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      this.bubbleSide = centerX >= window.innerWidth / 2 ? "right" : "left";
      this.bubbleTop = rect.top;
      this.saveBubblePosition();

      const snapped = this.computeBubbleSnappedCoords();
      el.style.left = `${snapped.left}px`;
      el.style.top = `${snapped.top}px`;
      haptic("light");
    };

    el.addEventListener("pointerup", finishDrag);
    el.addEventListener("pointercancel", finishDrag);
  }

  updateBubbleUI() {
    if (!this.bubbleEl || !this.currentEpisode) return;
    const st = this.getState();
    const ring = this.bubbleEl.querySelector("#pod-bubble-ring-fill");
    if (ring) {
      const circ = 2 * Math.PI * 32;
      ring.style.strokeDashoffset = (circ * (1 - st.percent / 100)).toFixed(1);
    }

    const art = this.bubbleEl.querySelector("#pod-bubble-art");
    art?.classList.toggle("spinning", st.isPlaying);

    const dot = this.bubbleEl.querySelector("#pod-bubble-state-dot");
    if (dot) {
      const iconName = st.isBuffering ? "loader-2" : st.isPlaying ? "pause" : "play";
      if (dot.getAttribute("data-icon-state") !== iconName) {
        dot.setAttribute("data-icon-state", iconName);
        dot.innerHTML = `<i data-lucide="${iconName}"></i>`;
        this.ctx?.refreshIcons(dot);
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
  }

  /* ==========================================================================
   * 10. لوحة التحكم الكاملة بالمشغّل (داخل شريحة زجاجية نظيفة)
   * ======================================================================== */

  openPlayerSheet() {
    if (!this.ctx || !this.currentEpisode) return;
    const ep = this.currentEpisode;
    const st = this.getState();

    this.activeSheetUnsub?.();

    const slot = this.ctx.openSheet({
      title: "مشغّل البودكاست",
      icon: "headphones",
      onClose: () => {
        this.activeSheetUnsub?.();
        this.activeSheetUnsub = null;
      },
      bodyHtml: `
        <div class="pod-player-sheet">
          <div class="pod-player-hero">
            <div class="pod-player-cover">
              ${
                ep.artwork
                  ? `<img src="${this.ctx.escapeHtml(ep.artwork)}" alt="${this.ctx.escapeHtml(ep.title)}" />`
                  : `<div class="podcast-art-fallback"><i data-lucide="headphones"></i></div>`
              }
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;max-width:100%;">
              <h3 class="dir-auto" style="font-size:1.08rem;line-height:1.45;">${this.ctx.escapeHtml(ep.title)}</h3>
              <button type="button" class="book-card-author" style="justify-content:center;" id="btn-sheet-open-show">
                <span>${this.ctx.escapeHtml(ep.podcastTitle || ep.author || "برنامج بودكاست")}</span>
              </button>
            </div>
            <div class="pod-status-strip">
              <span class="stat-pill ${st.isOfflinePlayback ? "" : "neutral"}">
                ${st.isOfflinePlayback ? "تشغيل أوفلاين من جهازك" : "بث متدفق ذكي"}
              </span>
              <span id="pod-sheet-sleep-badge" class="stat-pill ${st.sleepMode ? "" : "hidden"}"></span>
              <span id="pod-sheet-silence-badge" class="stat-pill neutral ${st.silenceSavedSec > 2 ? "" : "hidden"}"></span>
            </div>
          </div>

          <div class="pod-seek-wrap">
            <div class="pod-seek-bar-stage">
              <div class="pod-seek-buffer-track">
                <div id="pod-sheet-buffer-fill" class="pod-seek-buffer-fill" style="width:${st.bufferedPercent.toFixed(1)}%"></div>
              </div>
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
            <button type="button" class="pod-transport-btn" id="btn-pod-back-10" aria-label="رجوع 10 ثوانٍ">
              <i data-lucide="rotate-ccw" style="width:18px;height:18px;"></i>
              <span>10</span>
            </button>

            <button type="button" class="pod-transport-btn primary-play" id="btn-pod-main-toggle" aria-label="تشغيل أو إيقاف">
              <i data-lucide="${st.isPlaying ? "pause" : "play"}"></i>
            </button>

            <button type="button" class="pod-transport-btn" id="btn-pod-fwd-30" aria-label="تقديم 30 ثانية">
              <i data-lucide="rotate-cw" style="width:18px;height:18px;"></i>
              <span>30</span>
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
              <span>حفظ اللحظة الصوتية</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm" style="flex:1;" id="btn-pod-open-ep-page">
              <i data-lucide="list-video"></i>
              <span>تفاصيل الحلقة والفصول</span>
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
      `
    });

    if (!slot) return;

    const seekInput = slot.querySelector("#pod-sheet-seek");
    const curEl = slot.querySelector("#pod-sheet-cur");
    const remEl = slot.querySelector("#pod-sheet-rem");
    const bufFill = slot.querySelector("#pod-sheet-buffer-fill");
    const mainBtn = slot.querySelector("#btn-pod-main-toggle");
    const speedLbl = slot.querySelector("#lbl-pod-speed");
    const sleepBadge = slot.querySelector("#pod-sheet-sleep-badge");
    const silenceBadge = slot.querySelector("#pod-sheet-silence-badge");

    let seeking = false;
    seekInput?.addEventListener("pointerdown", () => {
      seeking = true;
    });
    seekInput?.addEventListener("input", () => {
      const val = Number(seekInput.value);
      curEl.textContent = formatAudioTime(val);
      remEl.textContent = `-${formatAudioTime(Math.max(0, this.duration - val))}`;
    });
    seekInput?.addEventListener("change", () => {
      seeking = false;
      this.seekTo(Number(seekInput.value));
    });

    slot.querySelector("#btn-pod-back-10")?.addEventListener("click", () => this.skipBy(-10));
    slot.querySelector("#btn-pod-fwd-30")?.addEventListener("click", () => this.skipBy(30));
    slot.querySelector("#btn-pod-main-toggle")?.addEventListener("click", () => this.togglePlayPause());
    slot.querySelector("#btn-pod-speed")?.addEventListener("click", () => {
      const next = this.cycleSpeed();
      if (speedLbl) speedLbl.textContent = `السرعة ${next}x`;
    });

    slot.querySelector("#btn-pod-voice-boost")?.addEventListener("click", async (e) => {
      const on = await this.toggleVoiceBoost();
      e.currentTarget.classList.toggle("active", on);
    });

    slot.querySelector("#btn-pod-trim-silence")?.addEventListener("click", async (e) => {
      const on = await this.toggleTrimSilence();
      e.currentTarget.classList.toggle("active", on);
    });

    slot.querySelector("#btn-pod-sleep")?.addEventListener("click", () => {
      this.openSleepTimerSubSheet();
    });

    slot.querySelector("#btn-pod-save-moment")?.addEventListener("click", () => {
      this.openSaveMomentSubSheet();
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
        curEl.textContent = formatAudioTime(nextState.currentTime);
        remEl.textContent = `-${formatAudioTime(Math.max(0, nextState.duration - nextState.currentTime))}`;
      }
      if (bufFill) bufFill.style.width = `${nextState.bufferedPercent.toFixed(1)}%`;

      if (mainBtn) {
        const iconName = nextState.isBuffering ? "loader-2" : nextState.isPlaying ? "pause" : "play";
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

    syncSheetUI(st);
    this.activeSheetUnsub = this.subscribe(syncSheetUI);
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
        this.openPlayerSheet();
      });
    });

    slot?.querySelector("#btn-sleep-cancel-now")?.addEventListener("click", () => {
      this.cancelSleepTimer(true);
      this.ctx.showToast("تم إلغاء مؤقت النوم.", "default");
      this.openPlayerSheet();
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
      this.openPlayerSheet();
    });
  }
}

export const PodcastPlayer = new PodcastPlayerEngine();
