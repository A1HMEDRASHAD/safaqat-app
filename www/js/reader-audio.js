/* ============================================================================
 * منصة «ص» — المسرح الصوتي اللانهائي ومؤقت جلسة القراءة الهادئ
 * توليد صوتي مستمر بلا نقطة تكرار عبر Web Audio API + ربط الفصول + Audio Focus
 * ========================================================================== */

import { haptic } from "./native-bridge.js";

const CHAPTER_AUDIO_STORAGE_KEY = "saad_reader_chapter_audio_v1";

/* ============================================================================
 * 1. منسّق تضارب الصوتيات (Audio Focus) بين القارئ والبودكاست
 * ========================================================================== */

const focusSubscribers = new Map();

export const AudioFocus = {
  register(ownerId, onYield) {
    if (ownerId && typeof onYield === "function") {
      focusSubscribers.set(ownerId, onYield);
    }
  },

  unregister(ownerId) {
    focusSubscribers.delete(ownerId);
  },

  claim(ownerId, reason = "play") {
    for (const [id, callback] of focusSubscribers.entries()) {
      if (id !== ownerId) {
        try {
          callback({ claimedBy: ownerId, reason });
        } catch (_) {}
      }
    }
  }
};

/* ============================================================================
 * 2. قائمة الأجواء الصوتية المدعومة (صفر إيموجي — أيقونات Lucide)
 * ========================================================================== */

export const AMBIENT_PRESETS = [
  { id: "rain", label: "مطر هادئ", icon: "cloud-rain" },
  { id: "night", label: "سكون الليل", icon: "moon-star" },
  { id: "fireplace", label: "مدفأة حطب", icon: "flame" },
  { id: "desert_wind", label: "رياح الصحراء", icon: "wind" },
  { id: "ocean_waves", label: "أمواج البحر", icon: "waves" },
  { id: "custom", label: "مقطع من جهازي", icon: "music" }
];

/* ============================================================================
 * 3. محرك المسرح الصوتي اللانهائي (Web Audio API بلا نقطة تكرار)
 * ========================================================================== */

class AmbientSoundscapeEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.activeSoundId = null;
    this.volume = 0.45;
    this.isPlaying = false;
    this.activeNodes = [];
    this.activeTimers = [];

    // للمقطع المستورد من جهاز المستخدم
    this.customFileUrl = "";
    this.customFileName = "";
    this.customAudioEl = null;
    this.customSourceNode = null;

    this.listeners = new Set();

    AudioFocus.register("reader_ambient", () => {
      if (this.isPlaying) {
        this.fadeAndStop(0.6);
      }
    });
  }

  subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const state = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(state);
      } catch (_) {}
    }
  }

  getState() {
    return {
      isPlaying: this.isPlaying,
      activeSoundId: this.activeSoundId,
      volume: this.volume,
      customFileName: this.customFileName,
      hasCustomTrack: Boolean(this.customFileUrl)
    };
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("المتصفح الحالي لا يدعم معالجة الصوت.");
      }
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.0001;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  createNoiseBuffer(type = "pink", seconds = 6) {
    const ctx = this.ensureContext();
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      if (type === "white") {
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
      } else if (type === "brown") {
        let lastOut = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.02 * white) / 1.02;
          data[i] = lastOut * 3.2;
        }
      } else {
        // Pink noise (Paul Kellet filter)
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
          b6 = white * 0.115926;
        }
      }

      // تداخل ناعم عند حافة البداية والنهاية لإلغاء أي أثر للتكرار نهائياً
      const fadeSamples = Math.min(Math.floor(ctx.sampleRate * 0.25), Math.floor(length / 4));
      for (let i = 0; i < fadeSamples; i++) {
        const t = i / fadeSamples;
        const tailIdx = length - fadeSamples + i;
        const blended = data[i] * t + data[tailIdx] * (1 - t);
        data[i] = blended;
      }
    }

    return buffer;
  }

  trackNode(node) {
    this.activeNodes.push(node);
    return node;
  }

  trackTimer(id) {
    this.activeTimers.push(id);
    return id;
  }

  clearActiveGraph() {
    for (const id of this.activeTimers) {
      clearInterval(id);
      clearTimeout(id);
    }
    this.activeTimers = [];

    for (const node of this.activeNodes) {
      try {
        if (typeof node.stop === "function") node.stop();
      } catch (_) {}
      try {
        node.disconnect();
      } catch (_) {}
    }
    this.activeNodes = [];

    if (this.customAudioEl) {
      try {
        this.customAudioEl.pause();
      } catch (_) {}
    }
  }

  buildRainGraph(ctx) {
    const pinkSource = this.trackNode(ctx.createBufferSource());
    pinkSource.buffer = this.createNoiseBuffer("pink", 7);
    pinkSource.loop = true;

    const rainBody = this.trackNode(ctx.createBiquadFilter());
    rainBody.type = "bandpass";
    rainBody.frequency.value = 1150;
    rainBody.Q.value = 0.55;

    const rainAir = this.trackNode(ctx.createBiquadFilter());
    rainAir.type = "lowpass";
    rainAir.frequency.value = 4200;

    const rainGain = this.trackNode(ctx.createGain());
    rainGain.gain.value = 0.72;

    // همهمة خفيفة لوقع المطر على السطح
    const brownSource = this.trackNode(ctx.createBufferSource());
    brownSource.buffer = this.createNoiseBuffer("brown", 8);
    brownSource.loop = true;

    const rumbleFilter = this.trackNode(ctx.createBiquadFilter());
    rumbleFilter.type = "lowpass";
    rumbleFilter.frequency.value = 340;

    const rumbleGain = this.trackNode(ctx.createGain());
    rumbleGain.gain.value = 0.34;

    // تعديل بطيء جداً لشدة المطر يعطي إحساساً حياً لا يتكرر
    const lfo = this.trackNode(ctx.createOscillator());
    lfo.type = "sine";
    lfo.frequency.value = 0.07;
    const lfoDepth = this.trackNode(ctx.createGain());
    lfoDepth.gain.value = 0.14;
    lfo.connect(lfoDepth);
    lfoDepth.connect(rainGain.gain);

    pinkSource.connect(rainBody);
    rainBody.connect(rainAir);
    rainAir.connect(rainGain);
    rainGain.connect(this.masterGain);

    brownSource.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(this.masterGain);

    pinkSource.start();
    brownSource.start();
    lfo.start();
  }

  buildNightGraph(ctx) {
    // نسيم ليلي عميق
    const breeze = this.trackNode(ctx.createBufferSource());
    breeze.buffer = this.createNoiseBuffer("brown", 8);
    breeze.loop = true;

    const lp = this.trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 260;

    const breezeGain = this.trackNode(ctx.createGain());
    breezeGain.gain.value = 0.42;

    breeze.connect(lp);
    lp.connect(breezeGain);
    breezeGain.connect(this.masterGain);
    breeze.start();

    // نبضات ليلية بعيدة وناعمة (إحساس صمت الليل الريفي/الصحراوي)
    const scheduleCricketChirp = () => {
      if (!this.isPlaying || this.activeSoundId !== "night") return;
      const now = ctx.currentTime;
      const baseFreq = 3950 + Math.random() * 350;

      for (let pulse = 0; pulse < 3; pulse++) {
        const start = now + pulse * 0.085;
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(baseFreq, start);
        env.gain.setValueAtTime(0.0001, start);
        env.gain.exponentialRampToValueAtTime(0.018, start + 0.018);
        env.gain.exponentialRampToValueAtTime(0.0001, start + 0.065);

        osc.connect(env);
        env.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + 0.075);
      }

      const nextDelay = 1600 + Math.random() * 3200;
      this.trackTimer(setTimeout(scheduleCricketChirp, nextDelay));
    };

    this.trackTimer(setTimeout(scheduleCricketChirp, 600));
  }

  buildFireplaceGraph(ctx) {
    // دفء اللهب المستمر
    const hearth = this.trackNode(ctx.createBufferSource());
    hearth.buffer = this.createNoiseBuffer("brown", 7);
    hearth.loop = true;

    const lp = this.trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 290;

    const hearthGain = this.trackNode(ctx.createGain());
    hearthGain.gain.value = 0.65;

    const flameLfo = this.trackNode(ctx.createOscillator());
    flameLfo.type = "sine";
    flameLfo.frequency.value = 0.24;
    const flameDepth = this.trackNode(ctx.createGain());
    flameDepth.gain.value = 0.12;
    flameLfo.connect(flameDepth);
    flameDepth.connect(hearthGain.gain);

    hearth.connect(lp);
    lp.connect(hearthGain);
    hearthGain.connect(this.masterGain);
    hearth.start();
    flameLfo.start();

    // طقطقة الحطب العشوائية الخفيفة
    const crackleBuffer = this.createNoiseBuffer("white", 0.04);
    const scheduleCrackle = () => {
      if (!this.isPlaying || this.activeSoundId !== "fireplace") return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = crackleBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1800 + Math.random() * 2800;
      bp.Q.value = 2.4;

      const env = ctx.createGain();
      const peak = 0.05 + Math.random() * 0.14;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(peak, now + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

      src.connect(bp);
      bp.connect(env);
      env.connect(this.masterGain);
      src.start(now);

      const nextMs = 140 + Math.random() * 980;
      this.trackTimer(setTimeout(scheduleCrackle, nextMs));
    };

    this.trackTimer(setTimeout(scheduleCrackle, 220));
  }

  buildDesertWindGraph(ctx) {
    const pink = this.trackNode(ctx.createBufferSource());
    pink.buffer = this.createNoiseBuffer("pink", 8);
    pink.loop = true;

    const bp = this.trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass";
    bp.frequency.value = 520;
    bp.Q.value = 2.1;

    const windGain = this.trackNode(ctx.createGain());
    windGain.gain.value = 0.56;

    // تموّج بطيء لتردد الريح كنسيم الصحراء المفتوح
    const freqLfo = this.trackNode(ctx.createOscillator());
    freqLfo.type = "sine";
    freqLfo.frequency.value = 0.085;
    const freqRange = this.trackNode(ctx.createGain());
    freqRange.gain.value = 240;
    freqLfo.connect(freqRange);
    freqRange.connect(bp.frequency);

    const ampLfo = this.trackNode(ctx.createOscillator());
    ampLfo.type = "sine";
    ampLfo.frequency.value = 0.055;
    const ampRange = this.trackNode(ctx.createGain());
    ampRange.gain.value = 0.22;
    ampLfo.connect(ampRange);
    ampRange.connect(windGain.gain);

    pink.connect(bp);
    bp.connect(windGain);
    windGain.connect(this.masterGain);

    pink.start();
    freqLfo.start();
    ampLfo.start();
  }

  buildOceanWavesGraph(ctx) {
    const brown = this.trackNode(ctx.createBufferSource());
    brown.buffer = this.createNoiseBuffer("brown", 9);
    brown.loop = true;

    const pink = this.trackNode(ctx.createBufferSource());
    pink.buffer = this.createNoiseBuffer("pink", 7);
    pink.loop = true;

    const swellFilter = this.trackNode(ctx.createBiquadFilter());
    swellFilter.type = "lowpass";
    swellFilter.frequency.value = 480;

    const foamFilter = this.trackNode(ctx.createBiquadFilter());
    foamFilter.type = "bandpass";
    foamFilter.frequency.value = 1400;
    foamFilter.Q.value = 0.8;

    const swellGain = this.trackNode(ctx.createGain());
    swellGain.gain.value = 0.45;

    const foamGain = this.trackNode(ctx.createGain());
    foamGain.gain.value = 0.18;

    // إيقاع مدّ وجزر هادئ كل ~9 ثوانٍ
    const waveLfo = this.trackNode(ctx.createOscillator());
    waveLfo.type = "sine";
    waveLfo.frequency.value = 0.11;

    const swellDepth = this.trackNode(ctx.createGain());
    swellDepth.gain.value = 0.28;
    waveLfo.connect(swellDepth);
    swellDepth.connect(swellGain.gain);

    const foamDepth = this.trackNode(ctx.createGain());
    foamDepth.gain.value = 0.14;
    waveLfo.connect(foamDepth);
    foamDepth.connect(foamGain.gain);

    brown.connect(swellFilter);
    swellFilter.connect(swellGain);
    swellGain.connect(this.masterGain);

    pink.connect(foamFilter);
    foamFilter.connect(foamGain);
    foamGain.connect(this.masterGain);

    brown.start();
    pink.start();
    waveLfo.start();
  }

  playCustomTrack(ctx) {
    if (!this.customFileUrl) {
      throw new Error("اختر مقطعاً صوتياً من جهازك أولاً.");
    }

    if (!this.customAudioEl) {
      this.customAudioEl = new Audio();
      this.customAudioEl.loop = true;
      this.customAudioEl.preload = "auto";
      this.customSourceNode = ctx.createMediaElementSource(this.customAudioEl);
      this.customSourceNode.connect(this.masterGain);
    }

    if (this.customAudioEl.src !== this.customFileUrl) {
      this.customAudioEl.src = this.customFileUrl;
    }
    this.customAudioEl.play().catch(() => {});
  }

  setCustomFile(file) {
    if (!file) return;
    if (this.customFileUrl) {
      URL.revokeObjectURL(this.customFileUrl);
    }
    this.customFileUrl = URL.createObjectURL(file);
    this.customFileName = file.name || "مقطع مخصص";
    this.emit();
    return this.play("custom");
  }

  play(soundId) {
    if (!soundId) return;
    const ctx = this.ensureContext();

    // إشعار البودكاست بإيقاف التشغيل تلقائياً منعاً لتداخل الأصوات
    AudioFocus.claim("reader_ambient", "ambient_play");

    this.clearActiveGraph();
    this.activeSoundId = soundId;
    this.isPlaying = true;

    if (soundId === "rain") this.buildRainGraph(ctx);
    else if (soundId === "night") this.buildNightGraph(ctx);
    else if (soundId === "fireplace") this.buildFireplaceGraph(ctx);
    else if (soundId === "desert_wind") this.buildDesertWindGraph(ctx);
    else if (soundId === "ocean_waves") this.buildOceanWavesGraph(ctx);
    else if (soundId === "custom") this.playCustomTrack(ctx);

    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
    this.masterGain.gain.linearRampToValueAtTime(this.volume, now + 0.9);

    this.emit();
  }

  toggle(soundId) {
    if (this.isPlaying && this.activeSoundId === soundId) {
      this.fadeAndStop(0.55);
      return false;
    }
    this.play(soundId);
    return true;
  }

  setVolume(nextVol) {
    const clamped = Math.min(1, Math.max(0.02, Number(nextVol)));
    this.volume = Number(clamped.toFixed(2));
    if (this.ctx && this.masterGain && this.isPlaying) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume, now, 0.08);
    }
    this.emit();
    return this.volume;
  }

  fadeOutGradually(seconds = 6) {
    if (!this.ctx || !this.masterGain || !this.isPlaying) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(0.001, this.masterGain.gain.value), now);
    this.masterGain.gain.linearRampToValueAtTime(0.0001, now + seconds);
  }

  fadeAndStop(seconds = 0.5) {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    const prevSound = this.activeSoundId;
    this.activeSoundId = null;

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(0.001, this.masterGain.gain.value), now);
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + seconds);

      setTimeout(() => {
        if (!this.isPlaying && this.activeSoundId === null && prevSound) {
          this.clearActiveGraph();
        }
      }, Math.round(seconds * 1000) + 60);
    } else {
      this.clearActiveGraph();
    }
    this.emit();
  }

  playSoftBellChime() {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const notes = [528, 660, 792];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = now + idx * 0.14;
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.09, start + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 1.5);
      });
    } catch (_) {}
  }

  /* ربط جو صوتي تلقائي بالفصل */
  loadChapterBindings() {
    try {
      return JSON.parse(localStorage.getItem(CHAPTER_AUDIO_STORAGE_KEY) || "{}") || {};
    } catch (_) {
      return {};
    }
  }

  bindChapterSound(bookId, chapterKey, soundId) {
    if (!bookId || chapterKey === undefined || chapterKey === null) return;
    const all = this.loadChapterBindings();
    all[bookId] = all[bookId] || {};
    if (!soundId) {
      delete all[bookId][String(chapterKey)];
    } else {
      all[bookId][String(chapterKey)] = soundId;
    }
    try {
      localStorage.setItem(CHAPTER_AUDIO_STORAGE_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  getChapterSound(bookId, chapterKey) {
    const all = this.loadChapterBindings();
    return all?.[bookId]?.[String(chapterKey)] || "";
  }

  applyChapterSoundIfBound(bookId, chapterKey) {
    const bound = this.getChapterSound(bookId, chapterKey);
    if (!bound) return false;
    if (bound === "custom" && !this.customFileUrl) return false;
    if (this.isPlaying && this.activeSoundId === bound) return true;
    this.play(bound);
    return true;
  }

  stopAll() {
    this.fadeAndStop(0.25);
  }
}

export const ReaderAudio = new AmbientSoundscapeEngine();

/* ============================================================================
 * 4. مؤقت جلسة القراءة الهادئ (بومودورو قرائي متكامل مع المسرح الصوتي)
 * ========================================================================== */

class ReadingPomodoroTimer {
  constructor() {
    this.totalSec = 0;
    this.remainingSec = 0;
    this.running = false;
    this.paused = false;
    this.timerId = null;
    this.fadeStarted = false;
    this.listeners = new Set();
  }

  subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event = "tick") {
    const state = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(state, event);
      } catch (_) {}
    }
  }

  getState() {
    const mins = Math.floor(this.remainingSec / 60);
    const secs = this.remainingSec % 60;
    return {
      running: this.running,
      paused: this.paused,
      totalSec: this.totalSec,
      remainingSec: this.remainingSec,
      formatted: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    };
  }

  start(minutes = 25) {
    this.stop(false);
    const dur = Math.max(1, Math.round(Number(minutes || 25))) * 60;
    this.totalSec = dur;
    this.remainingSec = dur;
    this.running = true;
    this.paused = false;
    this.fadeStarted = false;

    this.timerId = setInterval(() => this.tick(), 1000);
    haptic("light");
    this.emit("start");
  }

  tick() {
    if (!this.running || this.paused) return;
    this.remainingSec = Math.max(0, this.remainingSec - 1);

    // خفض صوت الأجواء تدريجياً في آخر 8 ثوانٍ لنهاية جلسة هادئة
    if (this.remainingSec === 8 && !this.fadeStarted && ReaderAudio.isPlaying) {
      this.fadeStarted = true;
      ReaderAudio.fadeOutGradually(7.5);
    }

    if (this.remainingSec <= 0) {
      this.complete();
      return;
    }

    this.emit("tick");
  }

  togglePause() {
    if (!this.running) return;
    this.paused = !this.paused;
    haptic("light");
    this.emit(this.paused ? "pause" : "resume");
  }

  complete() {
    clearInterval(this.timerId);
    this.timerId = null;
    this.running = false;
    this.paused = false;
    this.remainingSec = 0;

    if (ReaderAudio.isPlaying) {
      ReaderAudio.fadeAndStop(0.4);
    }
    ReaderAudio.playSoftBellChime();
    haptic("success");
    this.emit("complete");
  }

  stop(notify = true) {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.running = false;
    this.paused = false;
    this.remainingSec = 0;
    this.fadeStarted = false;
    if (notify) this.emit("stop");
  }
}

export const ReadingPomodoro = new ReadingPomodoroTimer();
