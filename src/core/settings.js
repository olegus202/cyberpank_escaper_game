const SETTINGS_KEY = "cyberpank-escaper.settings.v1";
const BEST_KEY = "cyberpank-escaper.best.v1";

const DEFAULTS = {
  music: 0.7,
  sfx: 0.8,
  quality: "high",
  shadows: true,
  shake: true,
};

const isTouch = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(pointer: coarse)").matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent));

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export class Settings {
  constructor() {
    const stored = readJSON(SETTINGS_KEY, null);
    const autoQuality = isTouch() ? "medium" : "high";
    this.data = { ...DEFAULTS, quality: autoQuality, ...(stored || {}) };
    this.best = Number(localStorage.getItem(BEST_KEY) || 0) || 0;
    if (this.data.quality === "high" && isTouch()) this.data.quality = "medium";
    this.save();
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  save() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.data));
    } catch {
      /* storage may be unavailable */
    }
  }

  getBest() {
    return this.best;
  }

  submitScore(score) {
    const value = Math.round(score);
    const isRecord = value > this.best;
    if (isRecord) {
      this.best = value;
      try {
        localStorage.setItem(BEST_KEY, String(value));
      } catch {
        /* ignore */
      }
    }
    return isRecord;
  }

  resetBest() {
    this.best = 0;
    try {
      localStorage.removeItem(BEST_KEY);
    } catch {
      /* ignore */
    }
  }

  isTouch() {
    return isTouch();
  }
}
