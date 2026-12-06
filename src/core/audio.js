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
  }

  ensure() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;

    const ctx = new AC();
    this.ctx = ctx;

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
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.nextTime = this.ctx.currentTime + 0.12;
        this.schedule();
      }
    };
    window.addEventListener("pageshow", this._pageHandler);
    window.addEventListener("focus", this._pageHandler);

    return true;
  }

  resume() {
    if (!this.ensure()) return;
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
  }

  applyVolumes() {
    if (!this.ctx) return;
    const { music, sfx } = this.settings.data;
    const t = this.ctx.currentTime;
    const musicTarget = music * 0.62 * (this.ducked ? 0.25 : 1);
    this.musicBus.gain.setTargetAtTime(musicTarget, t, 0.08);
    this.sfxBus.gain.setTargetAtTime(sfx * 0.9, t, 0.05);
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
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  schedule() {
    if (!this.musicOn || !this.ctx) return;
    this._lastTick = performance.now();
    // A suspended context freezes currentTime. Keep trying to wake it up so a
    // browser/OS audio interruption can never leave the soundtrack silent.
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});

    const stepDur = 60 / this.tempo / 4;
    // A long lookahead keeps the track alive even if the main thread or a
    // background tab briefly stalls the scheduling timer.
    const lookahead = 1.2;
    if (this.nextTime < this.ctx.currentTime - 1.5) {
      this.nextTime = this.ctx.currentTime + 0.06;
    }
    while (this.nextTime < this.ctx.currentTime + lookahead) {
      this.playStep(this.step, this.nextTime, stepDur);
      this.nextTime += stepDur;
      this.step = (this.step + 1) % 64;
    }
    this.timer = setTimeout(() => this.schedule(), 150);
  }

  /**
   * Called from the render loop. Even if the browser throttles setTimeout,
   * the animation frame keeps the music scheduler topped up.
   */
  keepAlive() {
    if (!this.ctx || !this.musicOn) return;
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    if (!this.timer || performance.now() - this._lastTick > 700) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.nextTime = Math.max(this.nextTime, this.ctx.currentTime + 0.06);
      if (this.nextTime > this.ctx.currentTime + 2.0) {
        this.nextTime = this.ctx.currentTime + 0.06;
      }
      this.schedule();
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

  kick(time, gain = 1) {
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
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + 0.4);

    // click transient
    this.noiseHit(time, 0.04, 0.1 * gain, "lowpass", 1200);
  }

  snare(time, gain = 1) {
    this.noiseHit(time, 0.16, 0.24 * gain, "bandpass", 1900, 0.9);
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
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  hat(time, gain = 1, decay = 0.035, open = false) {
    this.noiseHit(time, open ? 0.22 : decay, (open ? 0.09 : 0.055) * gain, "highpass", 7800);
  }

  crash(time) {
    this.noiseHit(time, 1.4, 0.075, "highpass", 5200, 0.4);
  }

  noiseHit(time, dur, gain, filterType, freq, q = 0.7) {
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
    g.connect(this.musicBus);
    src.start(time);
    src.stop(time + dur + 0.02);
  }

  bass(freq, time, dur, gain) {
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
    g.connect(this.musicBus);
    osc.start(time);
    osc2.start(time);
    osc.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  }

  arp(freq, time, dur, gain) {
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
    g.connect(this.musicBus);
    g.connect(this.delaySend);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  pad(freqs, time, dur) {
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
    g.connect(this.musicBus);
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f;
      osc.detune.value = (i - 1) * 7;
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    });
  }

  /* ------------------------------------------------------------------ */
  /*  SFX                                                                */
  /* ------------------------------------------------------------------ */

  sfx(name) {
    if (!this.ensure()) return;
    if (this.settings.data.sfx <= 0.001) return;
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    const t = this.ctx.currentTime;
    switch (name) {
      case "coin":
        this.blip(t, 1180, 0.09, 0.14, "sine");
        this.blip(t + 0.055, 1760, 0.12, 0.11, "sine");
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
  }
}
