/* ============================================================================
 * منصة «ص» — المسرح الصوتي اللانهائي متعدد الطبقات ومؤقت جلسة القراءة الهادئ
 * تشغيل ومزج عدة أصوات في آنٍ واحد عبر Web Audio API + تحكم مستقل لكل صوت + Audio Focus
 * ========================================================================== */

import { haptic } from "./native-bridge.js";

const CHAPTER_AUDIO_STORAGE_KEY = "saad_reader_chapter_audio_v2";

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

const DEFAULT_TRACK_VOLUMES = {
  rain: 0.78,
  night: 0.68,
  fireplace: 0.76,
  desert_wind: 0.7,
  ocean_waves: 0.72,
  custom: 0.8
};

/* ============================================================================
 * 3. محرك المسرح الصوتي اللانهائي متعدد المسارات (Multi-Track Soundscape Mixer)
 * ========================================================================== */

class AmbientSoundscapeEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.volume = 0.55;

    // خريطة المسارات النشطة في نفس اللحظة: soundId -> { gainNode, nodes, timers, active }
    this.tracks = new Map();
    this.trackVolumes = { ...DEFAULT_TRACK_VOLUMES };

    // للمقطع المستورد من جهاز المستخدم
    this.customFileUrl = "";
    this.customFileName = "";
    this.customAudioEl = null;
    this.customSourceNode = null;
    this.customTrackGain = null;

    this.listeners = new Set();

    AudioFocus.register("reader_ambient", () => {
      if (this.isPlaying) {
        this.fadeAndStop(0.6);
      }
    });
  }

  get isPlaying() {
    return this.tracks.size > 0;
  }

  get activeSoundIds() {
    return Array.from(this.tracks.keys());
  }

  // توافق عكسي مع أي جزء يتحقق من أول صوت نشط
  get activeSoundId() {
    const first = this.tracks.keys().next();
    return first.done ? null : first.value;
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
      activeSounds: this.activeSoundIds,
      activeCount: this.tracks.size,
      volume: this.volume,
      trackVolumes: { ...this.trackVolumes },
      customFileName: this.customFileName,
      hasCustomTrack: Boolean(this.customFileUrl)
    };
  }

  isTrackActive(soundId) {
    return this.tracks.has(soundId);
  }

  getTrackVolume(soundId) {
    return this.trackVolumes[soundId] ?? 0.75;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("المتصفح الحالي لا يدعم معالجة الصوت.");
      }
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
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
        data[i] = data[i] * t + data[tailIdx] * (1 - t);
      }
    }

    return buffer;
  }

  buildRainGraph(ctx, track) {
    const addNode = (n) => {
      track.nodes.push(n);
      return n;
    };

    const pinkSource = addNode(ctx.createBufferSource());
    pinkSource.buffer = this.createNoiseBuffer("pink", 7);
    pinkSource.loop = true;

    const rainBody = addNode(ctx.createBiquadFilter());
    rainBody.type = "bandpass";
    rainBody.frequency.value = 1150;
    rainBody.Q.value = 0.55;

    const rainAir = addNode(ctx.createBiquadFilter());
    rainAir.type = "lowpass";
    rainAir.frequency.value = 4200;

    const rainGain = addNode(ctx.createGain());
    rainGain.gain.value = 0.72;

    const brownSource = addNode(ctx.createBufferSource());
    brownSource.buffer = this.createNoiseBuffer("brown", 8);
    brownSource.loop = true;

    const rumbleFilter = addNode(ctx.createBiquadFilter());
    rumbleFilter.type = "lowpass";
    rumbleFilter.frequency.value = 340;

    const rumbleGain = addNode(ctx.createGain());
    rumbleGain.gain.value = 0.34;

    const lfo = addNode(ctx.createOscillator());
    lfo.type = "sine";
    lfo.frequency.value = 0.07;
    const lfoDepth = addNode(ctx.createGain());
    lfoDepth.gain.value = 0.14;
    lfo.connect(lfoDepth);
    lfoDepth.connect(rainGain.gain);

    pinkSource.connect(rainBody);
    rainBody.connect(rainAir);
    rainAir.connect(rainGain);
    rainGain.connect(track.gainNode);

    brownSource.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(track.gainNode);

    pinkSource.start();
    brownSource.start();
    lfo.start();
  }

  buildNightGraph(ctx, track) {
    const addNode = (n) => {
      track.nodes.push(n);
      return n;
    };

    const breeze = addNode(ctx.createBufferSource());
    breeze.buffer = this.createNoiseBuffer("brown", 8);
    breeze.loop = true;

    const lp = addNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 260;

    const breezeGain = addNode(ctx.createGain());
    breezeGain.gain.value = 0.42;

    breeze.connect(lp);
    lp.connect(breezeGain);
    breezeGain.connect(track.gainNode);
    breeze.start();

    const scheduleCricketChirp = () => {
      if (!track.active) return;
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
        env.connect(track.gainNode);
        osc.start(start);
        osc.stop(start + 0.075);
      }

      const nextDelay = 1600 + Math.random() * 3200;
      track.timers.push(setTimeout(scheduleCricketChirp, nextDelay));
    };

    track.timers.push(setTimeout(scheduleCricketChirp, 550));
  }

  buildFireplaceGraph(ctx, track) {
    const addNode = (n) => {
      track.nodes.push(n);
      return n;
    };

    const hearth = addNode(ctx.createBufferSource());
    hearth.buffer = this.createNoiseBuffer("brown", 7);
    hearth.loop = true;

    const lp = addNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 290;

    const hearthGain = addNode(ctx.createGain());
    hearthGain.gain.value = 0.65;

    const flameLfo = addNode(ctx.createOscillator());
    flameLfo.type = "sine";
    flameLfo.frequency.value = 0.24;
    const flameDepth = addNode(ctx.createGain());
    flameDepth.gain.value = 0.12;
    flameLfo.connect(flameDepth);
    flameDepth.connect(hearthGain.gain);

    hearth.connect(lp);
    lp.connect(hearthGain);
    hearthGain.connect(track.gainNode);
    hearth.start();
    flameLfo.start();

    const crackleBuffer = this.createNoiseBuffer("white", 0.04);
    const scheduleCrackle = () => {
      if (!track.active) return;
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
      env.connect(track.gainNode);
      src.start(now);

      const nextMs = 140 + Math.random() * 980;
      track.timers.push(setTimeout(scheduleCrackle, nextMs));
    };

    track.timers.push(setTimeout(scheduleCrackle, 220));
  }

  buildDesertWindGraph(ctx, track) {
    const addNode = (n) => {
      track.nodes.push(n);
      return n;
    };

    const pink = addNode(ctx.createBufferSource());
    pink.buffer = this.createNoiseBuffer("pink", 8);
    pink.loop = true;

    const bp = addNode(ctx.createBiquadFilter());
    bp.type = "bandpass";
    bp.frequency.value = 520;
    bp.Q.value = 2.1;

    const windGain = addNode(ctx.createGain());
    windGain.gain.value = 0.56;

    const freqLfo = addNode(ctx.createOscillator());
    freqLfo.type = "sine";
    freqLfo.frequency.value = 0.085;
    const freqRange = addNode(ctx.createGain());
    freqRange.gain.value = 240;
    freqLfo.connect(freqRange);
    freqRange.connect(bp.frequency);

    const ampLfo = addNode(ctx.createOscillator());
    ampLfo.type = "sine";
    ampLfo.frequency.value = 0.055;
    const ampRange = addNode(ctx.createGain());
    ampRange.gain.value = 0.22;
    ampLfo.connect(ampRange);
    ampRange.connect(windGain.gain);

    pink.connect(bp);
    bp.connect(windGain);
    windGain.connect(track.gainNode);

    pink.start();
    freqLfo.start();
    ampLfo.start();
  }

  buildOceanWavesGraph(ctx, track) {
    const addNode = (n) => {
      track.nodes.push(n);
      return n;
    };

    const brown = addNode(ctx.createBufferSource());
    brown.buffer = this.createNoiseBuffer("brown", 9);
    brown.loop = true;

    const pink = addNode(ctx.createBufferSource());
    pink.buffer = this.createNoiseBuffer("pink", 7);
    pink.loop = true;

    const swellFilter = addNode(ctx.createBiquadFilter());
    swellFilter.type = "lowpass";
    swellFilter.frequency.value = 480;

    const foamFilter = addNode(ctx.createBiquadFilter());
    foamFilter.type = "bandpass";
    foamFilter.frequency.value = 1400;
    foamFilter.Q.value = 0.8;

    const swellGain = addNode(ctx.createGain());
    swellGain.gain.value = 0.45;

    const foamGain = addNode(ctx.createGain());
    foamGain.gain.value = 0.18;

    const waveLfo = addNode(ctx.createOscillator());
    waveLfo.type = "sine";
    waveLfo.frequency.value = 0.11;

    const swellDepth = addNode(ctx.createGain());
    swellDepth.gain.value = 0.28;
    waveLfo.connect(swellDepth);
    swellDepth.connect(swellGain.gain);

    const foamDepth = addNode(ctx.createGain());
    foamDepth.gain.value = 0.14;
    waveLfo.connect(foamDepth);
    foamDepth.connect(foamGain.gain);

    brown.connect(swellFilter);
    swellFilter.connect(swellGain);
    swellGain.connect(track.gainNode);

    pink.connect(foamFilter);
    foamFilter.connect(foamGain);
    foamGain.connect(track.gainNode);

    brown.start();
    pink.start();
    waveLfo.start();
  }

  startCustomTrack(ctx) {
    if (!this.customFileUrl) {
      throw new Error("اختر مقطعاً صوتياً من جهازك أولاً.");
    }

    if (!this.customAudioEl) {
      this.customAudioEl = new Audio();
      this.customAudioEl.loop = true;
      this.customAudioEl.preload = "auto";
      this.customSourceNode = ctx.createMediaElementSource(this.customAudioEl);
      this.customTrackGain = ctx.createGain();
      this.customTrackGain.gain.value = 0.0001;
      this.customSourceNode.connect(this.customTrackGain);
      this.customTrackGain.connect(this.masterGain);
    }

    if (this.customAudioEl.src !== this.customFileUrl) {
      this.customAudioEl.src = this.customFileUrl;
    }
    this.customAudioEl.play().catch(() => {});
    return this.customTrackGain;
  }

  setCustomFile(file) {
    if (!file) return;
    if (this.customFileUrl) {
      URL.revokeObjectURL(this.customFileUrl);
    }
    this.customFileUrl = URL.createObjectURL(file);
    this.customFileName = file.name || "مقطع مخصص";

    // تحديث المقطع فوراً دون إيقاف بقية الأجواء المشتغلة معه
    if (this.tracks.has("custom")) {
      this.stopTrack("custom", 0.15);
    }
    this.play("custom");
    this.emit();
  }

  /**
   * تشغيل طبقة صوتية وإضافتها للمزيج الحالي دون إيقاف بقية الأصوات
   */
  play(soundId) {
    if (!soundId) return;
    if (this.tracks.has(soundId)) return;

    const ctx = this.ensureContext();
    const wasSilent = this.tracks.size === 0;

    if (wasSilent) {
      AudioFocus.claim("reader_ambient", "ambient_play");
    }

    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(this.volume, now, 0.08);

    const targetVol = this.getTrackVolume(soundId);

    if (soundId === "custom") {
      const gainNode = this.startCustomTrack(ctx);
      const track = {
        id: "custom",
        gainNode,
        nodes: [],
        timers: [],
        active: true,
        isCustom: true
      };
      this.tracks.set("custom", track);

      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(Math.max(0.0001, gainNode.gain.value), now);
      gainNode.gain.linearRampToValueAtTime(targetVol, now + 0.75);
      this.emit();
      return;
    }

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.connect(this.masterGain);

    const track = {
      id: soundId,
      gainNode,
      nodes: [],
      timers: [],
      active: true,
      isCustom: false
    };

    if (soundId === "rain") this.buildRainGraph(ctx, track);
    else if (soundId === "night") this.buildNightGraph(ctx, track);
    else if (soundId === "fireplace") this.buildFireplaceGraph(ctx, track);
    else if (soundId === "desert_wind") this.buildDesertWindGraph(ctx, track);
    else if (soundId === "ocean_waves") this.buildOceanWavesGraph(ctx, track);
    else {
      gainNode.disconnect();
      return;
    }

    this.tracks.set(soundId, track);
    gainNode.gain.linearRampToValueAtTime(targetVol, now + 0.8);
    this.emit();
  }

  disposeTrackNow(track) {
    if (!track) return;
    track.active = false;

    for (const id of track.timers) {
      clearTimeout(id);
      clearInterval(id);
    }
    track.timers = [];

    if (track.isCustom) {
      try {
        this.customAudioEl?.pause();
      } catch (_) {}
      return;
    }

    for (const node of track.nodes) {
      try {
        if (typeof node.stop === "function") node.stop();
      } catch (_) {}
      try {
        node.disconnect();
      } catch (_) {}
    }
    track.nodes = [];

    try {
      track.gainNode?.disconnect();
    } catch (_) {}
  }

  stopTrack(soundId, fadeSeconds = 0.45) {
    const track = this.tracks.get(soundId);
    if (!track) return;

    track.active = false;
    this.tracks.delete(soundId);

    if (this.ctx && track.gainNode && fadeSeconds > 0.05) {
      const now = this.ctx.currentTime;
      track.gainNode.gain.cancelScheduledValues(now);
      track.gainNode.gain.setValueAtTime(Math.max(0.0001, track.gainNode.gain.value), now);
      track.gainNode.gain.linearRampToValueAtTime(0.0001, now + fadeSeconds);
      setTimeout(() => this.disposeTrackNow(track), Math.round(fadeSeconds * 1000) + 50);
    } else {
      this.disposeTrackNow(track);
    }

    this.emit();
  }

  toggle(soundId) {
    if (this.tracks.has(soundId)) {
      this.stopTrack(soundId, 0.45);
      return false;
    }
    this.play(soundId);
    return true;
  }

  setTrackVolume(soundId, nextVol) {
    const clamped = Math.min(1, Math.max(0.05, Number(nextVol)));
    const val = Number(clamped.toFixed(2));
    this.trackVolumes[soundId] = val;

    const track = this.tracks.get(soundId);
    if (this.ctx && track?.gainNode && track.active) {
      const now = this.ctx.currentTime;
      track.gainNode.gain.cancelScheduledValues(now);
      track.gainNode.gain.setTargetAtTime(val, now, 0.06);
    }
    this.emit();
    return val;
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
    const allTracks = Array.from(this.tracks.values());
    this.tracks.clear();

    for (const t of allTracks) {
      t.active = false;
    }

    if (this.ctx && this.masterGain && seconds > 0.05) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(0.001, this.masterGain.gain.value), now);
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + seconds);

      setTimeout(() => {
        for (const t of allTracks) this.disposeTrackNow(t);
      }, Math.round(seconds * 1000) + 60);
    } else {
      for (const t of allTracks) this.disposeTrackNow(t);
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

  /* ربط المزيج الصوتي الكامل (صوت واحد أو عدة أصوات بدرجاتها) بالفصل */
  loadChapterBindings() {
    try {
      return JSON.parse(localStorage.getItem(CHAPTER_AUDIO_STORAGE_KEY) || "{}") || {};
    } catch (_) {
      return {};
    }
  }

  bindChapterMix(bookId, chapterKey, mixEntries) {
    if (!bookId || chapterKey === undefined || chapterKey === null) return;
    const all = this.loadChapterBindings();
    all[bookId] = all[bookId] || {};

    if (!mixEntries || (Array.isArray(mixEntries) && mixEntries.length === 0)) {
      delete all[bookId][String(chapterKey)];
    } else {
      all[bookId][String(chapterKey)] = mixEntries;
    }

    try {
      localStorage.setItem(CHAPTER_AUDIO_STORAGE_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  bindChapterSound(bookId, chapterKey, soundOrMix) {
    if (!soundOrMix) {
      this.bindChapterMix(bookId, chapterKey, null);
      return;
    }
    if (Array.isArray(soundOrMix)) {
      this.bindChapterMix(bookId, chapterKey, soundOrMix);
      return;
    }
    this.bindChapterMix(bookId, chapterKey, [{ id: soundOrMix, volume: this.getTrackVolume(soundOrMix) }]);
  }

  getChapterMix(bookId, chapterKey) {
    const all = this.loadChapterBindings();
    const entry = all?.[bookId]?.[String(chapterKey)];
    if (!entry) return [];
    if (typeof entry === "string") return [{ id: entry, volume: this.getTrackVolume(entry) }];
    if (Array.isArray(entry)) {
      return entry
        .map((item) =>
          typeof item === "string"
            ? { id: item, volume: this.getTrackVolume(item) }
            : item?.id
            ? { id: item.id, volume: Number(item.volume || 0.75) }
            : null
        )
        .filter(Boolean);
    }
    return [];
  }

  getChapterSound(bookId, chapterKey) {
    const mix = this.getChapterMix(bookId, chapterKey);
    return mix.length > 0 ? mix.map((m) => m.id).join(",") : "";
  }

  applyChapterSoundIfBound(bookId, chapterKey) {
    const mix = this.getChapterMix(bookId, chapterKey).filter(
      (m) => m.id !== "custom" || Boolean(this.customFileUrl)
    );
    if (mix.length === 0) return false;

    const targetIds = new Set(mix.map((m) => m.id));
    const alreadyExact =
      this.tracks.size === targetIds.size && Array.from(targetIds).every((id) => this.tracks.has(id));
    if (alreadyExact) return true;

    for (const activeId of this.activeSoundIds) {
      if (!targetIds.has(activeId)) {
        this.stopTrack(activeId, 0.4);
      }
    }

    for (const item of mix) {
      this.trackVolumes[item.id] = item.volume;
      if (this.tracks.has(item.id)) {
        this.setTrackVolume(item.id, item.volume);
      } else {
        this.play(item.id);
      }
    }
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
