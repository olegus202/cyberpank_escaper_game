import { LEADERBOARD_CONFIG } from "../config.js";

/**
 * Онлайн-таблица рекордов для статической игры (GitHub Pages).
 * Работает через обычный fetch: Firebase Realtime Database REST API
 * или Supabase (PostgREST). Плюс локальный запасной список.
 */

const NAME_KEY = "cyberpank-escaper.name.v1";
const LOCAL_KEY = "cyberpank-escaper.local-scores.v1";
const MAX_LOCAL = 10;
const REQUEST_TIMEOUT = 9000;

export const NAME_LIMITS = { min: 2, max: 16 };

/* ------------------------------------------------------------------ */
/*  Имя игрока                                                         */
/* ------------------------------------------------------------------ */

export function sanitizeName(raw) {
  return String(raw ?? "")
    .replace(/[<>"'`\\]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_LIMITS.max);
}

export function isValidName(raw) {
  return sanitizeName(raw).length >= NAME_LIMITS.min;
}

export function getName() {
  try {
    return sanitizeName(localStorage.getItem(NAME_KEY) || "");
  } catch {
    return "";
  }
}

export function setName(raw) {
  const name = sanitizeName(raw);
  try {
    if (name) localStorage.setItem(NAME_KEY, name);
    else localStorage.removeItem(NAME_KEY);
  } catch {
    /* storage may be unavailable */
  }
  return name;
}

/* ------------------------------------------------------------------ */
/*  Утилиты                                                            */
/* ------------------------------------------------------------------ */

function clampInt(value, min, max) {
  const n = Math.round(Number(value) || 0);
  return Math.min(max, Math.max(min, n));
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = sanitizeName(raw.name);
  const score = clampInt(raw.score, 0, 9999999);
  if (!name || score <= 0) return null;
  return {
    name,
    score,
    distance: clampInt(raw.distance, 0, 999999),
    coins: clampInt(raw.coins, 0, 999999),
    ts: Number(raw.ts) || 0,
  };
}

function compareScores(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (b.distance !== a.distance) return b.distance - a.distance;
  return b.ts - a.ts;
}

class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status} ${url}`);
    this.status = status;
    this.url = url;
  }
}

function hostOf(url) {
  const match = /^https?:\/\/([^/]+)/i.exec(String(url || ""));
  return match ? match[1] : "";
}

/**
 * Короткое человекочитаемое объяснение сбоя — чтобы на экране было видно,
 * что именно не так: правила, неправильный URL или недоступный сервис.
 */
function describeError(error) {
  if (error instanceof HttpError) {
    if (error.status === 401 || error.status === 403) {
      return `HTTP ${error.status} · доступ запрещён, проверьте правила Firebase`;
    }
    if (error.status === 404) {
      return `HTTP ${error.status} · база не найдена, нужен URL Realtime Database`;
    }
    if (error.status >= 500) {
      return `HTTP ${error.status} · сервис недоступен`;
    }
    return `HTTP ${error.status}`;
  }
  if (error && error.name === "AbortError") return "сервис не ответил вовремя";
  return "нет связи с сервисом (проверьте URL базы)";
}

async function fetchJSON(url, options = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new HttpError(response.status, url);
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } finally {
    window.clearTimeout(timer);
  }
}

function objectToList(data) {
  if (!data) return [];
  const values = Array.isArray(data) ? data : Object.values(data);
  return values.map(normalizeEntry).filter(Boolean);
}

/* ------------------------------------------------------------------ */
/*  Бэкенды                                                            */
/* ------------------------------------------------------------------ */

class FirebaseBackend {
  constructor(databaseURL) {
    this.url = databaseURL;
  }

  async top(limit) {
    const order = encodeURIComponent('"score"');
    try {
      const data = await fetchJSON(`${this.url}/scores.json?orderBy=${order}&limitToLast=${limit}`);
      return objectToList(data).sort(compareScores).slice(0, limit);
    } catch (error) {
      // Правило ".indexOn" может быть не настроено — тогда просто
      // забираем всё и сортируем на клиенте.
      if (error.status !== 400) throw error;
      const data = await fetchJSON(`${this.url}/scores.json`);
      return objectToList(data).sort(compareScores).slice(0, limit);
    }
  }

  async submit(entry) {
    await fetchJSON(`${this.url}/scores.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
  }
}

class SupabaseBackend {
  constructor(url, anonKey) {
    this.url = url;
    this.headers = {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      "Content-Type": "application/json",
    };
  }

  async top(limit) {
    const query = `select=name,score,distance,coins&order=score.desc,distance.desc&limit=${limit}`;
    const data = await fetchJSON(`${this.url}/rest/v1/scores?${query}`, { headers: this.headers });
    return objectToList(data).sort(compareScores).slice(0, limit);
  }

  async submit(entry) {
    await fetchJSON(`${this.url}/rest/v1/scores`, {
      method: "POST",
      headers: { ...this.headers, Prefer: "return=minimal" },
      body: JSON.stringify({
        name: entry.name,
        score: entry.score,
        distance: entry.distance,
        coins: entry.coins,
      }),
    });
  }
}

function normalizeFirebaseURL(raw) {
  let url = String(raw || "").trim();
  if (!url) return "";
  url = url.replace(/\/+$/, "").replace(/\/scores\.json$/i, "");
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url;
}

function createBackend(config) {
  if (!config || config.provider === "off") return null;

  if (config.provider === "firebase") {
    const url = normalizeFirebaseURL(config.firebase?.databaseURL);
    return url ? new FirebaseBackend(url) : null;
  }

  if (config.provider === "supabase") {
    const url = String(config.supabase?.url || "").trim().replace(/\/+$/, "");
    const anonKey = String(config.supabase?.anonKey || "").trim();
    return url && anonKey ? new SupabaseBackend(url, anonKey) : null;
  }

  return null;
}

/* ------------------------------------------------------------------ */
/*  Публичный интерфейс                                                */
/* ------------------------------------------------------------------ */

export class Leaderboard {
  constructor(config = LEADERBOARD_CONFIG) {
    this.backend = createBackend(config);
    this.provider = this.backend ? config.provider : "off";
  }

  get enabled() {
    return Boolean(this.backend);
  }

  /** Хост базы, к которому игра обращается — нужен для диагностики. */
  get endpoint() {
    return this.backend ? hostOf(this.backend.url) : "";
  }

  readLocal() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.map(normalizeEntry).filter(Boolean).sort(compareScores);
    } catch {
      return [];
    }
  }

  addLocal(entry) {
    const list = this.readLocal();
    list.push(entry);
    const trimmed = list.sort(compareScores).slice(0, MAX_LOCAL);
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(trimmed));
    } catch {
      /* ignore */
    }
    return trimmed;
  }

  /**
   * Возвращает { ok, reason, scores }.
   * При любой ошибке отдаёт локальный список, чтобы экран не пустовал.
   */
  async top(limit = 20) {
    const local = this.readLocal().slice(0, limit);
    if (!this.backend) return { ok: false, reason: "off", scores: local };

    try {
      const scores = await this.backend.top(limit);
      return { ok: true, scores };
    } catch (error) {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      return {
        ok: false,
        reason: offline ? "offline" : "error",
        detail: offline ? "браузер сообщает об отсутствии сети" : describeError(error),
        error,
        scores: local,
      };
    }
  }

  /** Всегда пишет результат в локальный список, онлайн — по возможности. */
  async submit({ name, score, distance, coins }) {
    const clean = normalizeEntry({ name, score, distance, coins, ts: Date.now() });
    if (!clean) return { ok: false, reason: "invalid" };

    this.addLocal(clean);
    if (!this.backend) return { ok: false, reason: "off" };

    try {
      await this.backend.submit(clean);
      return { ok: true };
    } catch (error) {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      return {
        ok: false,
        reason: offline ? "offline" : "error",
        detail: offline ? "браузер сообщает об отсутствии сети" : describeError(error),
        error,
      };
    }
  }
}
