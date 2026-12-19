/**
 * Tiny procedural synthwave engine — no audio assets required.
 * Drums, bass, arpeggio and pads are synthesized with the Web Audio API.
 */
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

const BARS = [
  { root: 45, triad: [0, 3, 7] }, // Am
  { root: 41, triad: [0, 4, 7] }, // F
  { root: 48, triad: [0, 4, 7] }, // C
  { root: 43, triad: [0, 4, 7] }, // G
];

const ARP_SEQ = [0, 1, 2, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 1, 0, 2];
const BASS_SEQ = [0, 0, 0, 0, 12, 0, 7, 0];

// Бонусная тема: другой лад и темп, чтобы даже синтезированный запасной
// трек не путался с обычным саундтреком.
const BONUS_BARS = [
  { root: 50, triad: [0, 3, 7] }, // Dm
  { root: 46, triad: [0, 4, 7] }, // Bb
  { root: 53, triad: [0, 4, 7] }, // F
  { root: 48, triad: [0, 4, 7] }, // C
];
const BONUS_DURATION = 15;
const BONUS_TEMPO = 128;
const BONUS_MANIFEST = "music/bonus/tracks.json";
// На время «Неон-бита» звучит только его музыка: монеты, сбор усилений,
// прыжки и скольжение не должны перебивать трек.
const BONUS_MUTED_SFX = new Set([
  "coin",
  "bonus",
  "boost",
  "shield",
  "magnet",
  "double",
  "jump",
  "boostJump",
  "slide",
  "land",
]);

// Плейлист бонуса «Неон-бит» (его же использует диско-шар в админ-режиме):
// стартуем не с нуля, а с активной части трека (по умолчанию 30% длины),
// чтобы сразу играл бит, а не вступление. В tracks.json можно задать
// startAt (секунды) или startFraction (0..0.9) для конкретного трека.
const PLAYLIST_START_FRACTION = 0.3;
const DISCO_TEMPO = 124;
const DISCO_FALLBACK_BAR = 2;

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.delaySend = null;
    this.noiseBuffer = null;
    this.started = false;
    this.musicOn = false;
    this.timer = null;
    this.step = 0;
    this.nextTime = 0;
    this.tempo = 118;
    this.ducked = false;
    this._visHandler = null;
    this._stateHandler = null;
    this._pageHandler = null;
    this._lastTick = 0;
    // Защита от «древнего» пропадания звука: следим за живучестью
    // AudioContext и не даём планировщику потерять единственный таймер.
    this._scheduleToken = 0;
    this._scheduleErrors = 0;
    this._lastAudioErrorAt = 0;
    this._healthAt = 0;
    this._lastCtxTime = 0;
    this._lastCtxAdvanceAt = 0;
    this._stallKicks = 0;
    this._recovering = false;

    // --- бонусная музыка ---
    this.bonusBus = null;
    this.bonusAnalyser = null;
    this.bonusData = null;
    this.bonusActive = false;
    this.bonusPaused = false;
    this.bonusFade = 0;
    this.bonusRemaining = 0;
    this.bonusElapsed = 0;
    this.bonusPulse = 0;
    this.bonusBeat = 0;
    this.bonusLastBeatAt = -10;
    this.bonusEnergyAvg = 0;
    this.bonusSource = null;
    this.bonusBuffer = null;
    this.bonusMeta = null;
    this.bonusOffset = 0;
    this.bonusSourceStartedAt = 0;
    this.bonusTracks = null;
    this.bonusTrackCache = new Map();
    this.bonusLastFile = "";
    this.bonusToken = 0;
    this.bonusPreload = null;
    this.bonusPrepared = null;
    this.bonusPreloadToken = 0;
    this.bonusFallback = false;
    this.bonusFallbackGain = null;
    this.bonusFallbackNext = 0;
    this.bonusFallbackStep = 0;

    // --- музыка диско-шара (админ-эффект) ---
    this.discoBus = null;
    this.discoAnalyser = null;
    this.discoData = null;
    this.discoActive = false;
    this.discoPaused = false;
    this.discoFade = 0;
    this.discoPulse = 0;
    this.discoBeat = 0;
    this.discoLastBeatAt = -10;
    this.discoEnergyAvg = 0;
    this.discoElapsed = 0;
    this.discoSource = null;
    this.discoBuffer = null;
    this.discoMeta = null;
    this.discoOffset = 0;
    this.discoSourceStartedAt = 0;
    this.discoLastFile = "";
    this.discoToken = 0;
    this.discoFallback = false;
    this.discoFallbackGain = null;
    this.discoFallbackNext = 0;
  }

  ensure() {
    let restore = null;
    if (this.ctx) {
      if (this.ctx.state !== "closed") return true;
      // Контекст окончательно закрыт браузером/ОС: старые узлы уже не
      // звучат. Пересобираем граф и возвращаем музыку и эффекты.
      restore = {
        started: this.started,
        musicOn: this.musicOn,
        bonus: this.bonusActive && !this.bonusPaused,
        disco: this.discoActive && !this.discoPaused,
      };
      this.teardownGraph();
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;

    let ctx;
    try {
      ctx = new AC();
    } catch (error) {
      console.warn("[audio] не удалось создать AudioContext", error);
      return false;
    }
    this.ctx = ctx;
    this._scheduleErrors = 0;
    this._lastAudioErrorAt = 0;
    this._stallKicks = 0;
    this._lastCtxTime = ctx.currentTime;
    this._lastCtxAdvanceAt = performance.now();

    const master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.24;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    this.musicBus = ctx.createGain();
    this.musicBus.connect(master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(master);

    // Бонусная тема идёт отдельной шиной: обычный саундтрек на время бонуса
    // полностью выключается, а анализатор даёт бит для вспышек экрана и неона.
    this.bonusBus = ctx.createGain();
    this.bonusBus.gain.value = 0.0001;
    this.bonusAnalyser = ctx.createAnalyser();
    this.bonusAnalyser.fftSize = 512;
    this.bonusAnalyser.smoothingTimeConstant = 0.72;
    this.bonusData = new Uint8Array(this.bonusAnalyser.frequencyBinCount);
    this.bonusBus.connect(this.bonusAnalyser);
    this.bonusAnalyser.connect(master);

    // Диско-шар идёт на своей шине: свой анализатор для пульса лучей и
    // отдельная громкость, чтобы можно было глушить независимо от бонуса.
    this.discoBus = ctx.createGain();
    this.discoBus.gain.value = 0.0001;
    this.discoAnalyser = ctx.createAnalyser();
    this.discoAnalyser.fftSize = 256;
    this.discoAnalyser.smoothingTimeConstant = 0.7;
    this.discoData = new Uint8Array(this.discoAnalyser.frequencyBinCount);
    this.discoBus.connect(this.discoAnalyser);
    this.discoAnalyser.connect(master);

    // shared feedback delay for arps
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.29;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const wet = ctx.createGain();
    wet.gain.value = 0.26;
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(this.musicBus);
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 1;
    this.delaySend.connect(delay);

    // shared noise buffer
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.25 + white * 0.75;
      data[i] = last;
    }
    this.noiseBuffer = buffer;

    this.applyVolumes();

    this._stateHandler = () => {
      if (!this.ctx) return;
      if (this.ctx.state === "suspended" || this.ctx.state === "interrupted") {
        this.ctx.resume().catch(() => {});
      }
    };
    if (typeof ctx.addEventListener === "function") {
      ctx.addEventListener("statechange", this._stateHandler);
    } else {
      ctx.onstatechange = this._stateHandler;
    }

    this._visHandler = () => {
      // Do not stop the soundtrack when the tab is hidden: stopping and
      // restarting is exactly what creates the audible gap. Keep the
      // scheduler alive and let the browser resume the context when it can.
      if (!document.hidden) {
        if (this.ctx && this.ctx.state !== "running") {
          this.ctx.resume().catch(() => {});
        }
        if (this.started && !this.musicOn) this.startMusic(false);
      }
    };
    document.addEventListener("visibilitychange", this._visHandler);

    // Mobile browsers may freeze the page (or lose the audio session) without
    // a visibilitychange event. Recover both the context and the scheduler.
    this._pageHandler = () => {
      if (this.ctx && this.ctx.state !== "running") {
        this.ctx.resume().catch(() => {});
      }
      if (!this.started) return;
      if (!this.musicOn) {
        this.startMusic(false);
      } else if (!this.timer || performance.now() - this._lastTick > 1000) {
        // The page may have been frozen with a timer id that will never fire.
        this.restartScheduler();
      }
    };
    window.addEventListener("pageshow", this._pageHandler);
    window.addEventListener("focus", this._pageHandler);

    if (restore) this.restoreAfterRebuild(restore);
    return true;
  }

  teardownGraph() {
    const oldCtx = this.ctx;
    this.musicOn = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this._scheduleToken += 1;
    this.bonusToken += 1;
    this.discoToken += 1;

    this.stopBonusSource();
    this.stopBonusFallback();
    this.stopDiscoSource();
    this.stopDiscoFallback();

    if (this._visHandler) {
      document.removeEventListener("visibilitychange", this._visHandler);
      this._visHandler = null;
    }
    if (this._pageHandler) {
      window.removeEventListener("pageshow", this._pageHandler);
      window.removeEventListener("focus", this._pageHandler);
      this._pageHandler = null;
    }
    if (oldCtx && this._stateHandler) {
      try {
        if (typeof oldCtx.removeEventListener === "function") {
          oldCtx.removeEventListener("statechange", this._stateHandler);
        } else if (oldCtx.onstatechange === this._stateHandler) {
          oldCtx.onstatechange = null;
        }
      } catch {
        /* ignore */
      }
    }
    this._stateHandler = null;
    if (oldCtx && oldCtx.state !== "closed") {
      try {
        const closing = oldCtx.close();
        if (closing && typeof closing.catch === "function") closing.catch(() => {});
      } catch {
        /* ignore */
      }
    }

    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.delaySend = null;
    this.noiseBuffer = null;

    this.bonusBus = null;
    this.bonusAnalyser = null;
    this.bonusData = null;
    this.bonusActive = false;
    this.bonusPaused = false;
    this.bonusFade = 0;
    this.bonusRemaining = 0;
    this.bonusElapsed = 0;
    this.bonusPulse = 0;
    this.bonusBeat = 0;
    this.bonusEnergyAvg = 0;
    this.bonusSource = null;
    this.bonusBuffer = null;
    this.bonusMeta = null;
    this.bonusOffset = 0;
    this.bonusSourceStartedAt = 0;
    this.bonusTrackCache = new Map();
    this.bonusFallback = false;
    this.bonusFallbackGain = null;
    this.bonusFallbackNext = 0;
    this.bonusFallbackStep = 0;
    this.bonusLastBeatAt = -10;
    this.bonusPreloadToken += 1;
    this.bonusPreload = null;
    this.bonusPrepared = null;

    this.discoBus = null;
    this.discoAnalyser = null;
    this.discoData = null;
    this.discoActive = false;
    this.discoPaused = false;
    this.discoFade = 0;
    this.discoPulse = 0;
    this.discoBeat = 0;
    this.discoLastBeatAt = -10;
    this.discoEnergyAvg = 0;
    this.discoElapsed = 0;
    this.discoSource = null;
    this.discoBuffer = null;
    this.discoMeta = null;
    this.discoOffset = 0;
    this.discoSourceStartedAt = 0;
    this.discoFallback = false;
    this.discoFallbackGain = null;
    this.discoFallbackNext = 0;
  }

  restoreAfterRebuild(restore) {
    if (!restore) return;
    this.started = Boolean(restore.started);
    if (restore.musicOn) this.startMusic(false);
    if (restore.bonus) {
      const played = this.playBonusMusic();
      if (played && typeof played.catch === "function") played.catch(() => {});
    }
    if (restore.disco) {
      const played = this.playDiscoMusic();
      if (played && typeof played.catch === "function") played.catch(() => {});
    }
  }

  recoverAudio() {
    if (this._recovering) return false;
    this._recovering = true;
    try {
      const restore = {
        started: this.started,
        musicOn: this.musicOn,
        bonus: this.bonusActive && !this.bonusPaused,
        disco: this.discoActive && !this.discoPaused,
      };
      this.teardownGraph();
      if (!this.ensure()) return false;
      this.restoreAfterRebuild(restore);
      return true;
    } catch (error) {
      console.warn("[audio] не удалось пересоздать аудиоконтекст", error);
      return false;
    } finally {
      this._recovering = false;
    }
  }

  resume() {
    if (!this.ensure()) return;
    if (this.ctx && this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    if (this.started && !this.musicOn) this.startMusic(false);
  }

  extraMusicAudible() {
    return Boolean(
      (this.bonusActive &&
        !this.bonusPaused &&
        (this.bonusSource || this.bonusFallbackGain)) ||
        (this.discoActive &&
          !this.discoPaused &&
          (this.discoSource || this.discoFallbackGain))
    );
  }

  healthCheck() {
    if (!this.ctx) return;
    const now = performance.now();
    if (now - this._healthAt < 250) return;
    this._healthAt = now;
    const ctx = this.ctx;
    if (ctx.state === "closed") {
      this.recoverAudio();
      return;
    }
    if (ctx.state !== "running") {
      // Пока контекст спит, его часы стоят — не считаем это зависанием
      // звукового тракта и заново даём ему время разогнаться после resume().
      this._lastCtxAdvanceAt = now;
      this._lastCtxTime = ctx.currentTime;
      ctx.resume().catch(() => {});
      return;
    }

    const time = ctx.currentTime;
    if (!Number.isFinite(time)) {
      this.recoverAudio();
      return;
    }
    if (time > this._lastCtxTime + 0.001) {
      this._lastCtxTime = time;
      this._lastCtxAdvanceAt = now;
      this._stallKicks = 0;
    } else if (now - this._lastCtxAdvanceAt > 2500) {
      this._lastCtxAdvanceAt = now;
      this._stallKicks += 1;
      if (this._stallKicks <= 1) {
        // Контекст числится running, но часы стоят — пробуем разбудить
        // звуковой тракт через suspend/resume.
        try {
          ctx
            .suspend()
            .then(() => {
              if (this.ctx === ctx) ctx.resume().catch(() => {});
            })
            .catch(() => {});
        } catch {
          /* ignore */
        }
      } else {
        this.recoverAudio();
        return;
      }
    }

    if (this.musicOn && (!this.timer || now - this._lastTick > 1200)) {
      this.restartScheduler();
    }
    if (
      this.discoActive &&
      !this.discoPaused &&
      !this.discoSource &&
      !this.discoFallbackGain
    ) {
      this.startDiscoFallback();
    }
    if (
      this.bonusActive &&
      !this.bonusPaused &&
      !this.bonusSource &&
      !this.bonusFallbackGain
    ) {
      // Если внешний трек не загрузился/оборвался, бонус не должен
      // оставаться в тишине: перезапускаем встроенную тему.
      this.startBonusFallback();
    } else if (this.bonusFallback) {
      // Дозаписываем следующие такты запасной темы небольшими блоками:
      // не держим в аудиографе сразу все 15 секунд нот.
      this.scheduleBonusFallback();
    }
  }

  applyVolumes() {
    if (!this.ctx) return;
    const { music, sfx } = this.settings.data;
    const t = this.ctx.currentTime;
    const duck = this.ducked ? 0.25 : 1;
    // Пока звучит «Неон-бит» (или диско-тема), обычный саундтрек полностью
    // выключен: бонусная музыка из public/music/bonus не смешивается с ним.
    const extraThemeActive = Boolean(this.bonusActive || this.discoActive);
    const musicTarget = extraThemeActive ? 0 : music * 0.62 * duck;
    const target = (param, value, smoothing, floor = 0) => {
      const safe = Number.isFinite(value) ? value : 0;
      const level = Math.max(floor, safe);
      try {
        param.cancelScheduledValues(t);
      } catch {
        /* ignore */
      }
      param.setTargetAtTime(level, t, smoothing);
    };
    target(this.musicBus.gain, musicTarget, 0.08);
    target(this.sfxBus.gain, sfx * 0.9, 0.05);
    if (this.bonusBus) {
      const bonusTarget =
        this.bonusActive && !this.bonusPaused
          ? music * 0.92 * duck * this.bonusFade
          : 0.0001;
      target(this.bonusBus.gain, bonusTarget, 0.12, 0.0001);
    }
    if (this.discoBus) {
      const discoTarget =
        this.discoActive && !this.discoPaused
          ? music * 0.88 * duck * this.discoFade
          : 0.0001;
      target(this.discoBus.gain, discoTarget, 0.12, 0.0001);
    }
  }

  setDucked(ducked) {
    this.ducked = ducked;
    this.applyVolumes();
  }

  /* ------------------------------------------------------------------ */
  /*  MUSIC                                                              */
  /* ------------------------------------------------------------------ */

  startMusic(reset = true) {
    if (!this.ensure()) return;
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    this.started = true;
    if (this.musicOn) return;
    this.musicOn = true;
    if (reset) this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.12;
    this.applyVolumes();
    this.schedule();
  }

  stopMusic(keepFlag = false) {
    this.musicOn = false;
    if (!keepFlag) this.started = false;
    this._scheduleToken += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /* ------------------------------------------------------------------ */
  /*  BONUS MUSIC: 15 секунд другой темы, бит для визуала                */
  /* ------------------------------------------------------------------ */

  /**
   * Запускает случайный трек из public/music/bonus/tracks.json.
   * Если файлов ещё нет (или они битые), включается синтезированная
   * запасная тема — фича работает сразу, без ожидания ассетов.
   */
  async playBonusMusic(options = null) {
    if (!this.ensure()) return { ok: false, reason: "audio" };
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    if (this.bonusActive) this.stopBonusMusic(true);

    const startPaused = Boolean(options && options.paused);
    this.bonusToken += 1;
    const token = this.bonusToken;
    this.bonusActive = true;
    this.bonusPaused = startPaused;
    this.bonusFade = 1;
    this.bonusRemaining = BONUS_DURATION;
    this.bonusElapsed = 0;
    this.bonusPulse = 1;
    this.bonusBeat = 0;
    this.bonusLastBeatAt = -10;
    this.bonusEnergyAvg = 0;
    this.bonusOffset = 0;
    this.bonusBuffer = null;
    this.bonusMeta = null;
    this.bonusFallback = false;
    this.applyVolumes();

    // Готовый трек из bonus/ запускаем синхронно, в тот же кадр: обычная
    // музыка уже выключена, звучит только музыка «Неон-бита».
    if (this.usePreparedBonus(startPaused)) {
      return { ok: true, track: this.bonusMeta };
    }

    // Пока внешний трек ещё грузится (например, самый первый запуск),
    // не оставляем бонус без звука — временно играет встроенная тема.
    // При запуске из паузы (админ-кнопка) тему не планируем заранее:
    // resumeBonus() запустит её или уже загруженный внешний трек.
    if (!startPaused) this.startBonusFallback();

    // Если трек уже скачивается в фоне, дожидаемся именно его, а не
    // начинаем второй параллельный запрос.
    if (this.bonusPreload) {
      await this.bonusPreload;
      if (token !== this.bonusToken || !this.bonusActive) return { ok: false, reason: "cancelled" };
      if (this.usePreparedBonus(startPaused)) {
        return { ok: true, track: this.bonusMeta };
      }
    }

    const meta = await this.pickBonusTrack();
    if (token !== this.bonusToken || !this.bonusActive) return { ok: false, reason: "cancelled" };

    if (meta) {
      try {
        await this.startBonusBuffer(meta, token);
        this.prepareBonusTrack();
        return { ok: true, track: meta };
      } catch (error) {
        console.warn("[bonus music] не удалось загрузить трек", meta.file, error);
      }
    }
    if (token !== this.bonusToken || !this.bonusActive) return { ok: false, reason: "cancelled" };
    this.prepareBonusTrack();
    return { ok: true, fallback: true, track: this.bonusMeta };
  }

  async loadBonusTracks() {
    if (this.bonusTracks) return this.bonusTracks;
    try {
      const url = new URL(BONUS_MANIFEST, document.baseURI).href;
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const raw = Array.isArray(data) ? data : Array.isArray(data?.tracks) ? data.tracks : [];
      this.bonusTracks = raw
        .map((item) =>
          typeof item === "string"
            ? { file: item }
            : item && typeof item === "object"
              ? { ...item, file: item.file }
              : null
        )
        .filter((item) => item && typeof item.file === "string" && item.file.trim())
        .map((item) => ({
          ...item,
          file: String(item.file).trim().replace(/^\/+/, ""),
        }));
    } catch {
      this.bonusTracks = [];
    }
    return this.bonusTracks;
  }

  bonusTrackURL(file) {
    const safe = String(file || "")
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    return new URL(`music/bonus/${safe}`, document.baseURI).href;
  }

  async pickBonusTrack() {
    const list = await this.loadBonusTracks();
    if (!list.length) return null;
    const pool = list.filter((track) => track.file !== this.bonusLastFile);
    const chosen = (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length || list.length))];
    this.bonusLastFile = chosen.file;
    return chosen;
  }

  /**
   * Заранее подгружает и декодирует следующий трек из bonus/. Благодаря
   * этому «Неон-бит» стартует сразу с музыки плейлиста, а не с запасной
   * синтезированной темы, пока идёт сетевой запрос.
   */
  prepareBonusTrack() {
    if (this.bonusPrepared) return Promise.resolve(this.bonusPrepared);
    if (this.bonusPreload) return this.bonusPreload;
    if (!this.ensure()) return Promise.resolve(null);
    const token = this.bonusPreloadToken;
    const task = (async () => {
      try {
        const list = await this.loadBonusTracks();
        if (token !== this.bonusPreloadToken) return null;
        if (!list.length) return null;
        const pool = list.filter((track) => track.file !== this.bonusLastFile);
        const meta = (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length || list.length))];
        const buffer = await this.loadBonusBuffer(meta);
        if (token !== this.bonusPreloadToken) return null;
        const requested = this.playlistStartOffset(buffer.duration || 0, meta);
        const offset = this.findAudibleBonusOffset(buffer, requested);
        const prepared = { meta, buffer, offset };
        this.bonusPrepared = prepared;
        return prepared;
      } catch (error) {
        console.warn("[bonus music] не удалось заранее загрузить трек", error);
        return null;
      } finally {
        if (token === this.bonusPreloadToken) this.bonusPreload = null;
      }
    })();
    this.bonusPreload = task;
    return task;
  }

  usePreparedBonus(startPaused = false) {
    const prepared = this.bonusPrepared;
    if (!prepared) return false;
    this.bonusPrepared = null;
    this.bonusBuffer = prepared.buffer;
    this.bonusMeta = prepared.meta;
    this.bonusFallback = false;
    this.bonusLastFile = prepared.meta.file;
    this.bonusOffset = Number.isFinite(prepared.offset)
      ? prepared.offset
      : this.playlistStartOffset(prepared.buffer.duration || 0, prepared.meta);
    if (!startPaused) this.startBonusSource(this.bonusOffset);
    this.prepareBonusTrack();
    return true;
  }

  async loadBonusBuffer(meta) {
    const url = this.bonusTrackURL(meta.file);
    if (this.bonusTrackCache.has(url)) return this.bonusTrackCache.get(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.arrayBuffer();
    const buffer = await this.ctx.decodeAudioData(raw.slice(0));
    this.bonusTrackCache.set(url, buffer);
    return buffer;
  }

  async startBonusBuffer(meta, token) {
    const buffer = await this.loadBonusBuffer(meta);
    if (token !== this.bonusToken || !this.bonusActive) return;
    this.bonusBuffer = buffer;
    this.bonusMeta = meta;
    this.bonusFallback = false;
    const requested = this.playlistStartOffset(buffer.duration || 0, meta);
    this.bonusOffset = this.findAudibleBonusOffset(buffer, requested);
    // Трек мог догрузиться, пока игра на паузе: запоминаем его и запустим
    // с активного момента в resumeBonus(), не теряя внешнюю музыку.
    if (this.bonusPaused) return;
    this.startBonusSource(this.bonusOffset);
  }

  /**
   * Некоторые треки в точке startFraction/startAt попадают в длинный
   * тихий бридж. Ищем ближайший участок с реальным звуком, чтобы бонус не
   * начинался с десяти секунд тишины, пока играет уже загруженный файл.
   */
  findAudibleBonusOffset(buffer, requested = 0) {
    const duration = buffer?.duration || 0;
    if (!(duration > 0.2)) return 0;
    const start = Math.max(0, (Number(requested) || 0) % duration);
    const sr = buffer.sampleRate || 44100;
    const channels = Math.min(2, buffer.numberOfChannels || 0);
    if (!channels) return start;
    let fallback = start;
    try {
      const data = [];
      for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));
      const win = Math.max(1, Math.floor(sr * 0.16));
      const stride = Math.max(1, Math.floor(sr / 11025));
      const scan = Math.min(30, Math.max(0.5, duration - 0.2));
      const step = 0.2;
      const rmsAt = (pos) => {
        let best = 0;
        const from = Math.floor(pos * sr);
        for (const channel of data) {
          let sum = 0;
          let count = 0;
          for (let i = 0; i < win; i += stride) {
            const idx = (from + i) % channel.length;
            const v = channel[idx] || 0;
            sum += v * v;
            count += 1;
          }
          const rms = Math.sqrt(sum / Math.max(1, count));
          if (rms > best) best = rms;
        }
        return best;
      };
      const levels = [];
      let peak = 0;
      for (let d = 0; d < scan; d += step) {
        const rms = rmsAt((start + d) % duration);
        levels.push({ d, rms });
        if (rms > peak) peak = rms;
      }
      if (peak < 0.0008) return fallback;
      const threshold = Math.max(0.002, peak * 0.1);
      for (const item of levels) {
        if (item.rms >= threshold) {
          fallback = (start + item.d) % duration;
          break;
        }
      }
    } catch {
      /* буфер недоступен — стартуем с запрошенной точки */
    }
    return fallback;
  }

  startBonusSource(offset = 0) {
    this.stopBonusSource();
    this.stopBonusFallback();
    if (!this.bonusBuffer || !this.ctx) {
      this.applyVolumes();
      return;
    }
    const duration = this.bonusBuffer.duration || 0;
    if (!duration) {
      this.applyVolumes();
      return;
    }
    const startAt = duration > 0.05 ? Math.max(0, offset % duration) : 0;
    const src = this.ctx.createBufferSource();
    src.buffer = this.bonusBuffer;
    // Бонус длится 15 секунд, а стартует с активной части трека: короткий
    // остаток или короткий файл обязан залупиться, чтобы не было тишины.
    src.loop = duration - startAt < BONUS_DURATION + 0.6;
    src.connect(this.bonusBus);
    src.onended = () => {
      if (this.bonusSource === src) this.bonusSource = null;
      try {
        src.disconnect();
      } catch {
        /* ignore */
      }
    };
    src.start(0, startAt);
    this.bonusSource = src;
    this.bonusOffset = startAt;
    this.bonusSourceStartedAt = this.ctx.currentTime;
    this.applyVolumes();
  }

  stopBonusSource() {
    if (!this.bonusSource) return;
    const src = this.bonusSource;
    this.bonusSource = null;
    try {
      src.onended = null;
      src.stop();
    } catch {
      /* already stopped */
    }
    try {
      src.disconnect();
    } catch {
      /* ignore */
    }
  }

  stopBonusFallback() {
    this.bonusFallback = false;
    this.bonusFallbackNext = 0;
    if (!this.bonusFallbackGain) return;
    try {
      this.bonusFallbackGain.disconnect();
    } catch {
      /* already disconnected */
    }
    this.bonusFallbackGain = null;
  }

  /**
   * Запасная тема: 8 тактов в Dm–Bb–F–C на 128 BPM. Звучит иначе, чем
   * обычный саундтрек, и даёт чёткие удары для визуального бита.
   * Планируем её тактами с небольшим опережением, а не все 15 секунд
   * сразу: иначе на телефоне старт бонуса подвисал и терялся звук.
   */
  startBonusFallback() {
    if (!this.ctx || !this.bonusBus) return;
    this.stopBonusSource();
    this.stopBonusFallback();
    this.bonusBuffer = null;
    const bus = this.ctx.createGain();
    bus.gain.value = 1;
    bus.connect(this.bonusBus);
    this.bonusFallbackGain = bus;
    this.bonusFallback = true;
    this.bonusFallbackStep = 0;
    this.bonusFallbackNext = this.ctx.currentTime + 0.04;
    this.bonusMeta = {
      file: "",
      title: "Neon Pulse (встроенная тема)",
      artist: "Cyberpank Escaper",
      license: "сгенерировано игрой",
    };
    this.scheduleBonusFallback();
    this.applyVolumes();
  }

  scheduleBonusFallback() {
    if (!this.ctx || !this.bonusFallback || !this.bonusFallbackGain) return;
    const bus = this.bonusFallbackGain;
    const now = this.ctx.currentTime;
    const stepDur = 60 / BONUS_TEMPO / 4;
    const barSteps = 16;
    const barDur = stepDur * barSteps;
    if (!Number.isFinite(this.bonusFallbackNext) || this.bonusFallbackNext < now - 0.08) {
      this.bonusFallbackNext = now + 0.04;
    }
    let guard = 0;
    while (this.bonusFallbackNext < now + 1.15 && guard < 3) {
      const t0 = this.bonusFallbackNext;
      const baseStep = this.bonusFallbackStep;
      try {
        for (let i = 0; i < barSteps; i++) {
          const step = (baseStep + i) % (8 * 16);
          const t = t0 + i * stepDur;
          const bar = BONUS_BARS[Math.floor(step / 16) % BONUS_BARS.length];
          const s = step % 16;
          if (s === 0 || s === 8) this.kick(t, s === 0 ? 0.95 : 0.7, bus);
          if (s === 4 || s === 12) this.snare(t, s === 12 ? 0.8 : 1, bus);
          if (s % 2 === 0) this.hat(t, s % 4 === 0 ? 0.65 : 0.32, 0.03, false, bus);
          if (s % 2 === 0) {
            const offset = BASS_SEQ[s / 2] ?? 0;
            this.bass(midi(bar.root + offset - 12), t, stepDur * 1.8, 0.12, bus);
          }
          const idx = ARP_SEQ[s] % 4;
          const note = idx === 3 ? bar.root + 36 : bar.root + 24 + (bar.triad[idx] ?? 0);
          this.arp(midi(note), t, stepDur * 0.9, 0.036, bus);
          if (s === 0) {
            this.pad(
              bar.triad.map((n) => midi(bar.root + 12 + n)),
              t,
              stepDur * 15.5,
              bus
            );
          }
        }
      } catch (error) {
        // Даже если браузер не дал создать часть узлов, бонус не должен
        // оставить шину без звука или уронить запуск музыки.
        console.warn("[bonus music] не удалось запланировать встроенную тему", error);
        break;
      }
      this.bonusFallbackStep = (baseStep + barSteps) % (8 * 16);
      this.bonusFallbackNext = t0 + barDur;
      guard += 1;
    }
  }

  pauseBonus() {
    if (!this.bonusActive || this.bonusPaused) return;
    this.bonusPaused = true;
    this.bonusOffset = this.currentBonusOffset();
    this.stopBonusSource();
    this.stopBonusFallback();
    this.applyVolumes();
  }

  resumeBonus() {
    if (!this.bonusActive || !this.bonusPaused) return;
    this.bonusPaused = false;
    this.applyVolumes();
    if (this.bonusBuffer) this.startBonusSource(this.bonusOffset);
    else this.startBonusFallback();
  }

  currentBonusOffset() {
    if (!this.bonusBuffer || !this.bonusSource) return this.bonusOffset || 0;
    const duration = this.bonusBuffer.duration || 1;
    const played = this.ctx.currentTime - this.bonusSourceStartedAt + (this.bonusOffset || 0);
    return duration > 0 ? played % duration : 0;
  }

  stopBonusMusic(immediate = false) {
    this.bonusToken += 1;
    this.bonusActive = false;
    this.bonusPaused = false;
    this.bonusFade = 0;
    this.bonusRemaining = 0;
    this.bonusPulse = 0;
    this.stopBonusSource();
    this.stopBonusFallback();
    this.bonusBuffer = null;
    this.bonusMeta = null;
    this.bonusFallback = false;
    if (this.bonusBus && this.ctx) {
      const t = this.ctx.currentTime;
      this.bonusBus.gain.cancelScheduledValues(t);
      this.bonusBus.gain.setTargetAtTime(0.0001, t, immediate ? 0.03 : 0.12);
    }
    this.applyVolumes();
  }

  updateBonus(dt) {
    if (!this.bonusActive) return;
    if (this.bonusPaused) return;
    if (this.bonusFallback) this.scheduleBonusFallback();
    this.bonusElapsed += dt;
    this.bonusRemaining = Math.max(0, this.bonusRemaining - dt);
    if (this.bonusRemaining <= 0) {
      this.stopBonusMusic();
      return;
    }
    if (!this.bonusSource && !this.bonusFallbackGain) {
      // Загруженный внешний трек мог не стартовать (ошибка/пауза/обрыв):
      // возвращаем слышимую запасную тему вместо тишины.
      this.startBonusFallback();
    }

    if (!this.bonusAnalyser || !this.bonusData) return;
    this.bonusAnalyser.getByteFrequencyData(this.bonusData);
    let sum = 0;
    const bins = Math.min(12, this.bonusData.length);
    for (let i = 1; i < bins; i++) sum += this.bonusData[i];
    const energy = sum / Math.max(1, (bins - 1) * 255);
    const avg = this.bonusEnergyAvg * 0.9 + energy * 0.1;
    const now = this.bonusElapsed;
    if (energy > avg * 1.28 + 0.045 && now - this.bonusLastBeatAt > 0.2) {
      this.bonusBeat += 1;
      this.bonusLastBeatAt = now;
      this.bonusPulse = 1;
    } else {
      this.bonusPulse = Math.max(0, this.bonusPulse - dt * 3.4);
    }
    this.bonusEnergyAvg = avg;

    // Тихий трек/пауза в музыке не должны оставлять экран без пульса.
    if (now - this.bonusLastBeatAt > 1.15) {
      const phase = (now * 2) % 1;
      this.bonusPulse = Math.pow(1 - phase, 2);
    }
  }

  bonusVisual() {
    return {
      active: this.bonusActive && !this.bonusPaused,
      pulse: this.bonusPulse,
      beat: this.bonusBeat,
      elapsed: this.bonusElapsed,
      remaining: this.bonusRemaining,
      track: this.bonusMeta,
      fallback: this.bonusFallback,
    };
  }

  /* ------------------------------------------------------------------ */
  /*  DISCO MUSIC: бесконечный луп для админского диско-шара             */
  /* ------------------------------------------------------------------ */

  async playDiscoMusic() {
    if (!this.ensure()) return { ok: false, reason: "audio" };
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    if (this.discoActive) this.stopDiscoMusic(true);

    this.discoToken += 1;
    const token = this.discoToken;
    this.discoActive = true;
    this.discoPaused = false;
    this.discoFade = 1;
    this.discoPulse = 1;
    this.discoBeat = 0;
    this.discoLastBeatAt = -10;
    this.discoEnergyAvg = 0;
    this.discoElapsed = 0;
    this.discoOffset = 0;
    this.discoBuffer = null;
    this.discoMeta = null;
    this.discoFallback = false;
    this.applyVolumes();

    // Сразу запускаем встроенный луп, чтобы не было тишины, пока грузится
    // внешний трек. Он тоже стартует с активной части, а не с начала.
    this.startDiscoFallback();

    const meta = await this.pickDiscoTrack();
    if (token !== this.discoToken || !this.discoActive) return { ok: false, reason: "cancelled" };
    if (meta) {
      try {
        await this.startDiscoBuffer(meta, token);
        return { ok: true, track: meta };
      } catch (error) {
        console.warn("[disco music] не удалось загрузить трек", meta.file, error);
      }
    }
    if (token !== this.discoToken || !this.discoActive) return { ok: false, reason: "cancelled" };
    return { ok: true, fallback: true, track: this.discoMeta };
  }

  async pickDiscoTrack() {
    const list = await this.loadBonusTracks();
    if (!list.length) return null;
    const pool = list.filter((track) => track.file !== this.discoLastFile);
    const chosen = (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length || list.length))];
    this.discoLastFile = chosen.file;
    return chosen;
  }

  /**
   * Смещение старта «с активного момента»: по умолчанию 30% длительности,
   * либо startAt (сек) / startFraction (0..0.9) из tracks.json.
   */
  playlistStartOffset(duration, meta = null) {
    if (!(duration > 0)) return 0;
    const startAt = Number(meta?.startAt);
    if (Number.isFinite(startAt) && startAt >= 0) {
      return Math.min(startAt, Math.max(0, duration - 2));
    }
    const startFraction = Number(meta?.startFraction);
    const fraction = Number.isFinite(startFraction)
      ? Math.min(0.9, Math.max(0, startFraction))
      : PLAYLIST_START_FRACTION;
    return duration * fraction;
  }

  async startDiscoBuffer(meta, token) {
    const buffer = await this.loadBonusBuffer(meta);
    if (token !== this.discoToken || !this.discoActive) return;
    this.discoBuffer = buffer;
    this.discoMeta = meta;
    this.discoFallback = false;
    this.discoOffset = this.playlistStartOffset(buffer.duration || 0, meta);
    this.stopDiscoFallback();
    if (this.discoPaused) return;
    this.startDiscoSource(this.discoOffset);
  }

  startDiscoSource(offset = 0) {
    this.stopDiscoSource();
    if (!this.discoBuffer || !this.ctx) return;
    const duration = this.discoBuffer.duration || 0;
    if (!duration) return;
    const startAt = Math.max(0, (Number(offset) || 0) % duration);
    const src = this.ctx.createBufferSource();
    src.buffer = this.discoBuffer;
    src.loop = true;
    src.connect(this.discoBus);
    src.onended = () => {
      if (this.discoSource === src) this.discoSource = null;
      try {
        src.disconnect();
      } catch {
        /* ignore */
      }
    };
    src.start(0, startAt);
    this.discoSource = src;
    this.discoOffset = startAt;
    this.discoSourceStartedAt = this.ctx.currentTime;
    this.applyVolumes();
  }

  stopDiscoSource() {
    if (!this.discoSource) return;
    const src = this.discoSource;
    this.discoSource = null;
    try {
      src.onended = null;
      src.stop();
    } catch {
      /* already stopped */
    }
    try {
      src.disconnect();
    } catch {
      /* ignore */
    }
  }

  startDiscoFallback() {
    if (!this.ctx || !this.discoBus) return;
    this.stopDiscoSource();
    this.stopDiscoFallback();
    this.discoBuffer = null;
    this.discoMeta = {
      file: "",
      title: "Disco Circuit (встроенная тема)",
      artist: "Cyberpank Escaper",
      license: "сгенерировано игрой",
    };
    const bus = this.ctx.createGain();
    bus.gain.value = 1;
    bus.connect(this.discoBus);
    this.discoFallbackGain = bus;
    this.discoFallback = true;
    this.discoFallbackNext = this.ctx.currentTime + 0.06;
    this.scheduleDiscoFallback();
    this.applyVolumes();
  }

  scheduleDiscoFallback() {
    if (!this.ctx || !this.discoFallback || !this.discoFallbackGain) return;
    const bus = this.discoFallbackGain;
    const stepDur = 60 / DISCO_TEMPO / 4;
    const steps = 8 * 16;
    const blockDur = steps * stepDur;
    if (this.discoFallbackNext < this.ctx.currentTime - 0.1) {
      this.discoFallbackNext = this.ctx.currentTime + 0.06;
    }
    let guard = 0;
    while (this.discoFallbackNext < this.ctx.currentTime + 1.4 && guard < 2) {
      const t0 = this.discoFallbackNext;
      for (let i = 0; i < steps; i++) {
        const t = t0 + i * stepDur;
        const bar =
          BONUS_BARS[(Math.floor(i / 16) + DISCO_FALLBACK_BAR) % BONUS_BARS.length];
        const s = i % 16;
        if (s === 0 || s === 8) this.kick(t, s === 0 ? 0.95 : 0.7, bus);
        if (s === 4 || s === 12) this.snare(t, s === 12 ? 0.8 : 1, bus);
        if (s % 2 === 0) this.hat(t, s % 4 === 0 ? 0.65 : 0.32, 0.03, false, bus);
        if (s % 2 === 0) {
          const offset = BASS_SEQ[s / 2] ?? 0;
          this.bass(midi(bar.root + offset - 12), t, stepDur * 1.7, 0.12, bus);
        }
        const idx = ARP_SEQ[s] % 4;
        const note = idx === 3 ? bar.root + 36 : bar.root + 24 + (bar.triad[idx] ?? 0);
        this.arp(midi(note), t, stepDur * 0.9, 0.036, bus);
        if (s === 0) {
          this.pad(
            bar.triad.map((n) => midi(bar.root + 12 + n)),
            t,
            stepDur * 15.5,
            bus
          );
        }
      }
      this.discoFallbackNext += blockDur;
      guard += 1;
    }
  }

  stopDiscoFallback() {
    this.discoFallback = false;
    if (!this.discoFallbackGain) return;
    try {
      this.discoFallbackGain.disconnect();
    } catch {
      /* already disconnected */
    }
    this.discoFallbackGain = null;
  }

  pauseDisco() {
    if (!this.discoActive || this.discoPaused) return;
    this.discoPaused = true;
    if (this.discoBuffer) this.discoOffset = this.currentDiscoOffset();
    this.stopDiscoSource();
    this.stopDiscoFallback();
    this.applyVolumes();
  }

  resumeDisco() {
    if (!this.discoActive || !this.discoPaused) return;
    this.discoPaused = false;
    this.applyVolumes();
    if (this.discoBuffer) this.startDiscoSource(this.discoOffset);
    else this.startDiscoFallback();
  }

  currentDiscoOffset() {
    if (!this.discoBuffer || !this.discoSource) return this.discoOffset || 0;
    const duration = this.discoBuffer.duration || 1;
    const played = this.ctx.currentTime - this.discoSourceStartedAt + (this.discoOffset || 0);
    return duration > 0 ? played % duration : 0;
  }

  stopDiscoMusic(immediate = false) {
    this.discoToken += 1;
    this.discoActive = false;
    this.discoPaused = false;
    this.discoFade = 0;
    this.discoPulse = 0;
    this.discoBeat = 0;
    this.discoElapsed = 0;
    this.stopDiscoSource();
    this.stopDiscoFallback();
    this.discoBuffer = null;
    this.discoMeta = null;
    this.discoFallback = false;
    if (this.discoBus && this.ctx) {
      const t = this.ctx.currentTime;
      this.discoBus.gain.cancelScheduledValues(t);
      this.discoBus.gain.setTargetAtTime(0.0001, t, immediate ? 0.03 : 0.12);
    }
    this.applyVolumes();
  }

  updateDisco(dt) {
    if (!this.discoActive || this.discoPaused) return;
    if (this.discoFallback) this.scheduleDiscoFallback();
    this.discoElapsed += dt;
    if (!this.discoAnalyser || !this.discoData) return;

    this.discoAnalyser.getByteFrequencyData(this.discoData);
    let sum = 0;
    const bins = Math.min(12, this.discoData.length);
    for (let i = 1; i < bins; i++) sum += this.discoData[i];
    const energy = sum / Math.max(1, (bins - 1) * 255);
    const avg = this.discoEnergyAvg * 0.9 + energy * 0.1;
    const now = this.discoElapsed;
    if (energy > avg * 1.28 + 0.045 && now - this.discoLastBeatAt > 0.2) {
      this.discoBeat += 1;
      this.discoLastBeatAt = now;
      this.discoPulse = 1;
    } else {
      this.discoPulse = Math.max(0, this.discoPulse - dt * 3.4);
    }
    this.discoEnergyAvg = avg;
    if (now - this.discoLastBeatAt > 1.15) {
      const phase = (now * 2) % 1;
      this.discoPulse = Math.pow(1 - phase, 2);
    }
  }

  discoVisual() {
    return {
      active: this.discoActive && !this.discoPaused,
      pulse: this.discoPulse,
      beat: this.discoBeat,
      elapsed: this.discoElapsed,
      track: this.discoMeta,
      fallback: this.discoFallback,
    };
  }

  armScheduler() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const token = ++this._scheduleToken;
    this.timer = setTimeout(() => {
      if (token !== this._scheduleToken) return;
      this.timer = null;
      this.schedule();
    }, 150);
  }

  restartScheduler() {
    if (!this.ctx || !this.musicOn) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this._scheduleToken += 1;
    const now = this.ctx.currentTime;
    if (
      !Number.isFinite(this.nextTime) ||
      this.nextTime < now - 0.1 ||
      this.nextTime > now + 2.5
    ) {
      this.nextTime = now + 0.06;
    }
    this.schedule();
  }

  schedule() {
    if (!this.musicOn || !this.ctx) return;
    const ctx = this.ctx;
    if (ctx.state === "closed") {
      this.recoverAudio();
      return;
    }
    this._lastTick = performance.now();
    // A suspended context freezes currentTime. Keep trying to wake it up so a
    // browser/OS audio interruption can never leave the soundtrack silent.
    if (ctx.state !== "running") ctx.resume().catch(() => {});

    const stepDur = 60 / this.tempo / 4;
    // A long lookahead keeps the track alive even if the main thread or a
    // background tab briefly stalls the scheduling timer.
    const lookahead = 1.2;
    let ok = false;
    try {
      if (!Number.isFinite(this.nextTime) || this.nextTime < ctx.currentTime - 1.5) {
        this.nextTime = ctx.currentTime + 0.06;
      }
      let guard = 0;
      while (this.nextTime < ctx.currentTime + lookahead && guard < 512) {
        this.playStep(this.step, this.nextTime, stepDur);
        this.nextTime += stepDur;
        this.step = (this.step + 1) % 64;
        guard += 1;
      }
      ok = true;
    } catch (error) {
      this._scheduleErrors += 1;
      const now = performance.now();
      if (now - this._lastAudioErrorAt > 1500) {
        this._lastAudioErrorAt = now;
        console.warn("[audio] сбой планировщика музыки", error);
      }
      if (ctx.state === "closed" || this._scheduleErrors >= 4) {
        this._scheduleErrors = 0;
        this.recoverAudio();
        return;
      }
    }
    if (ok) this._scheduleErrors = 0;
    if (!this.musicOn || !this.ctx) return;
    // Всегда оставляем ровно один таймер: старый не сможет «проснуться»
    // после перезапуска и наплодить параллельные цепочки планировщика.
    this.armScheduler();
  }

  /**
   * Called from the render loop. Even if the browser throttles setTimeout,
   * the animation frame keeps the music scheduler topped up.
   */
  keepAlive() {
    this.healthCheck();
    if (!this.ctx || !this.musicOn) return;
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    if (!this.timer || performance.now() - this._lastTick > 700) {
      this.restartScheduler();
    }
  }

  playStep(step, time, stepDur) {
    const barIndex = Math.floor(step / 16) % 4;
    const bar = BARS[barIndex];
    const s = step % 16;
    const barStart = s === 0;

    // ---- drums ----
    if (s === 0 || s === 8 || ((barIndex === 1 || barIndex === 3) && (s === 6 || s === 14))) {
      this.kick(time, s === 0 ? 1 : 0.75);
    }
    if (s === 4 || s === 12) this.snare(time, s === 12 ? 0.75 : 1);
    if (s % 2 === 0) this.hat(time, s % 4 === 0 ? 0.7 : 0.35);
    if (s === 14 && barIndex === 3) this.hat(time, 0.9, 0.12, true);
    if (step === 0) this.crash(time);

    // ---- bass ----
    if (s % 2 === 0) {
      const idx = s / 2;
      const offset = BASS_SEQ[idx] ?? 0;
      this.bass(midi(bar.root + offset - 12), time, stepDur * 1.7, 0.13);
    }

    // ---- arpeggio ----
    {
      const idx = ARP_SEQ[s] % 4;
      const note =
        idx === 3 ? bar.root + 36 : bar.root + 24 + (bar.triad[idx] ?? 0);
      this.arp(midi(note), time, stepDur * 0.9, 0.042);
    }

    // ---- pad ----
    if (barStart) {
      const chord = bar.triad.map((t) => midi(bar.root + 12 + t));
      this.pad(chord, time, stepDur * 15.5);
    }
  }

  /**
   * Отключает одноразовые узлы после окончания источника, чтобы длинный
   * забег не копил тысячи узлов в аудиографе (иначе звук начинает
   * захлёбываться и пропадает).
   */
  releaseAfterAll(sources, ...nodes) {
    const list = (sources || []).filter(Boolean);
    if (!list.length) return;
    let remaining = list.length;
    const cleanup = () => {
      remaining -= 1;
      if (remaining > 0) return;
      for (const node of nodes) {
        if (!node) continue;
        try {
          node.disconnect();
        } catch {
          /* уже отключён */
        }
      }
    };
    for (const source of list) {
      try {
        if (typeof source.addEventListener === "function") {
          source.addEventListener("ended", cleanup, { once: true });
        } else {
          source.onended = cleanup;
        }
      } catch {
        /* ignore */
      }
    }
  }

  releaseOnEnd(source, ...nodes) {
    this.releaseAfterAll([source], ...nodes);
  }

  kick(time, gain = 1, bus = this.musicBus) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(155, time);
    osc.frequency.exponentialRampToValueAtTime(46, time + 0.12);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.62 * gain, time + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.34);
    osc.connect(g);
    g.connect(bus);
    osc.start(time);
    osc.stop(time + 0.4);
    this.releaseOnEnd(osc, osc, g);

    // click transient
    this.noiseHit(time, 0.04, 0.1 * gain, "lowpass", 1200, 0.7, bus);
  }

  snare(time, gain = 1, bus = this.musicBus) {
    this.noiseHit(time, 0.16, 0.24 * gain, "bandpass", 1900, 0.9, bus);
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(190, time);
    osc.frequency.exponentialRampToValueAtTime(120, time + 0.08);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.13 * gain, time + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);
    osc.connect(g);
    g.connect(bus);
    osc.start(time);
    osc.stop(time + 0.16);
    this.releaseOnEnd(osc, osc, g);
  }

  hat(time, gain = 1, decay = 0.035, open = false, bus = this.musicBus) {
    this.noiseHit(time, open ? 0.22 : decay, (open ? 0.09 : 0.055) * gain, "highpass", 7800, 0.7, bus);
  }

  crash(time) {
    this.noiseHit(time, 1.4, 0.075, "highpass", 5200, 0.4);
  }

  noiseHit(time, dur, gain, filterType, freq, q = 0.7, bus = this.musicBus) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(bus);
    src.start(time);
    src.stop(time + dur + 0.02);
    this.releaseOnEnd(src, src, filter, g);
  }

  bass(freq, time, dur, gain, bus = this.musicBus) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = "sawtooth";
    osc2.type = "square";
    osc.frequency.value = freq;
    osc2.frequency.value = freq * 0.5;

    filter.type = "lowpass";
    filter.Q.value = 3.5;
    filter.frequency.setValueAtTime(680, time);
    filter.frequency.exponentialRampToValueAtTime(220, time + dur);

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gain, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(g);
    g.connect(bus);
    osc.start(time);
    osc2.start(time);
    osc.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
    this.releaseAfterAll([osc, osc2], osc, osc2, filter, g);
  }

  arp(freq, time, dur, gain, bus = this.musicBus) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(4200, time);
    filter.frequency.exponentialRampToValueAtTime(1400, time + dur);
    filter.Q.value = 2;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gain, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(bus);
    if (bus === this.musicBus && this.delaySend) g.connect(this.delaySend);
    osc.start(time);
    osc.stop(time + dur + 0.02);
    this.releaseOnEnd(osc, osc, filter, g);
  }

  pad(freqs, time, dur, bus = this.musicBus) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1100;
    filter.Q.value = 0.8;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.032, time + 0.4);
    g.gain.setValueAtTime(0.032, time + dur - 0.5);
    g.gain.linearRampToValueAtTime(0.0001, time + dur);
    filter.connect(g);
    g.connect(bus);
    const oscillators = [];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f;
      osc.detune.value = (i - 1) * 7;
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.05);
      oscillators.push(osc);
    });
    this.releaseAfterAll(oscillators, ...oscillators, filter, g);
  }

  /* ------------------------------------------------------------------ */
  /*  SFX                                                                */
  /* ------------------------------------------------------------------ */

  sfx(name) {
    if (!this.ensure()) return;
    if (this.settings.data.sfx <= 0.001) return;
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    // Во время «Неон-бита» не перебиваем музыку монетами, сбором
    // усилений, прыжками и скольжением. Кнопки паузы/меню остаются.
    if (this.bonusActive && BONUS_MUTED_SFX.has(name)) return;
    const t = this.ctx.currentTime;
    switch (name) {
      case "coin":
        this.blip(t, 1180, 0.09, 0.14, "sine");
        this.blip(t + 0.055, 1760, 0.12, 0.11, "sine");
        break;
      case "bonus":
        [523, 659, 784, 1047].forEach((f, i) =>
          this.blip(t + i * 0.07, f, 0.22, 0.12, "triangle")
        );
        this.sweepNoise(t + 0.06, 0.4, 0.06, 600, 5200, "highpass");
        break;
      case "jump": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(300, t);
        osc.frequency.exponentialRampToValueAtTime(760, t + 0.14);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.15, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.22);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      case "slide":
        this.sweepNoise(t, 0.3, 0.16, 1400, 260, "bandpass");
        break;
      case "lane":
        this.sweepNoise(t, 0.13, 0.055, 1500, 600, "bandpass");
        break;
      case "land":
        this.blip(t, 120, 0.09, 0.18, "sine", 55);
        break;
      case "hit": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(180, t);
        osc.frequency.exponentialRampToValueAtTime(38, t + 0.42);
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(1400, t);
        filter.frequency.exponentialRampToValueAtTime(180, t + 0.4);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.4, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
        osc.connect(filter);
        filter.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.65);
        this.releaseOnEnd(osc, osc, filter, g);
        this.sweepNoise(t, 0.3, 0.28, 2400, 200, "lowpass");
        break;
      }
      case "click":
        this.blip(t, 880, 0.035, 0.06, "square");
        break;
      case "start":
        this.blip(t, 440, 0.09, 0.08, "triangle");
        this.blip(t + 0.08, 660, 0.09, 0.08, "triangle");
        this.blip(t + 0.16, 880, 0.18, 0.08, "triangle");
        break;
      case "record":
        [523, 659, 784, 1046].forEach((f, i) => this.blip(t + i * 0.09, f, 0.18, 0.08, "triangle"));
        break;
      case "boost": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(180, t);
        osc.frequency.exponentialRampToValueAtTime(1150, t + 0.34);
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(900, t);
        filter.frequency.exponentialRampToValueAtTime(3200, t + 0.3);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        osc.connect(filter);
        filter.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.5);
        this.releaseOnEnd(osc, osc, filter, g);
        [660, 880, 1320].forEach((f, i) => this.blip(t + 0.08 + i * 0.07, f, 0.16, 0.09, "triangle"));
        break;
      }
      case "boostJump": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(340, t);
        osc.frequency.exponentialRampToValueAtTime(1280, t + 0.22);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.16, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.32);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      case "shield":
        [392, 523, 784].forEach((f, i) => this.blip(t + i * 0.08, f, 0.2, 0.1, "triangle"));
        this.sweepNoise(t + 0.05, 0.35, 0.08, 400, 2400, "highpass");
        break;
      case "shieldBreak": {
        const ctx = this.ctx;
        this.noiseHit(t, 0.35, 0.4, "lowpass", 900);
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.exponentialRampToValueAtTime(220, t + 0.3);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.18, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.42);
        this.releaseOnEnd(osc, osc, g);
        [1046, 1318, 1568].forEach((f, i) => this.blip(t + 0.12 + i * 0.05, f, 0.14, 0.07, "triangle"));
        break;
      }
      case "magnet": {
        [880, 660, 440, 330].forEach((f, i) => this.blip(t + i * 0.055, f, 0.12, 0.1, "sawtooth"));
        this.sweepNoise(t, 0.3, 0.05, 300, 1800, "bandpass");
        break;
      }
      case "double": {
        [523, 659, 784, 1046].forEach((f, i) => this.blip(t + i * 0.055, f, 0.14, 0.09, "triangle"));
        break;
      }
      case "alarm": {
        for (let i = 0; i < 3; i++) {
          this.blip(t + i * 0.24, 760, 0.11, 0.13, "square");
          this.blip(t + i * 0.24 + 0.12, 540, 0.11, 0.13, "square");
        }
        break;
      }
      case "siren": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(520, t);
        osc.frequency.linearRampToValueAtTime(980, t + 0.42);
        osc.frequency.linearRampToValueAtTime(520, t + 0.84);
        osc.frequency.linearRampToValueAtTime(980, t + 1.26);
        osc.frequency.linearRampToValueAtTime(520, t + 1.68);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.11, t + 0.05);
        g.gain.setValueAtTime(0.11, t + 1.5);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.75);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 1.8);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      case "laser": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(2400, t);
        osc.frequency.exponentialRampToValueAtTime(280, t + 0.12);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.075, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.19);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      case "roboLaser": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(760, t);
        osc.frequency.exponentialRampToValueAtTime(120, t + 0.22);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.055, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.26);
        this.releaseOnEnd(osc, osc, g);
        this.sweepNoise(t, 0.12, 0.045, 1800, 500, "bandpass");
        break;
      }
      case "ghostDodge": {
        // the shot passes through the runner: a hollow whoosh with a detune
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.exponentialRampToValueAtTime(180, t + 0.26);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.24, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 0.32);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      case "whistle": {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(1500, t);
        osc.frequency.exponentialRampToValueAtTime(180, t + 2.05);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.07, t + 0.15);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 2.15);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      case "nuke": {
        this.sweepNoise(t, 1.9, 0.6, 2400, 70, "lowpass");
        this.sweepNoise(t, 0.4, 0.35, 6000, 300, "highpass");
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(120, t);
        osc.frequency.exponentialRampToValueAtTime(22, t + 1.7);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.55, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(t);
        osc.stop(t + 1.95);
        this.releaseOnEnd(osc, osc, g);
        break;
      }
      default:
        break;
    }
  }

  blip(time, freq, dur, gain, type = "sine", freqEnd = null) {
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, time + dur);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gain, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(time);
    osc.stop(time + dur + 0.02);
    this.releaseOnEnd(osc, osc, g);
  }

  sweepNoise(time, dur, gain, f0, f1, type = "bandpass") {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(f0, time);
    filter.frequency.exponentialRampToValueAtTime(f1, time + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gain, time + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxBus);
    src.start(time);
    src.stop(time + dur + 0.02);
    this.releaseOnEnd(src, src, filter, g);
  }
}
