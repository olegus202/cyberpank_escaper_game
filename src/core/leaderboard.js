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
    // reserved characters of the Firebase Realtime Database paths: a callsign
    // doubles as the record key, so they cannot appear in it
    .replace(/[.$#\[\]/]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_LIMITS.max);
}

/**
 * Ключ записи в таблице. Один игрок = одна строка: рекорды хранятся под
 * ключом из позывного (без учёта регистра), поэтому повторная отправка
 * обновляет собственную строку, а не плодит новые.
 */
export function playerKey(name) {
  return sanitizeName(name).toLowerCase();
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
  const score = clampInt(raw.score, 0, 999999999);
  const record = clampInt(raw.record ?? raw.score, 0, 9999999);
  if (!name || (score <= 0 && record <= 0)) return null;
  // старые строки хранили в `coins` чипы одного забега; для них чипы = coins
  const legacyRunChips = clampInt(raw.coins, 0, 999999);
  return {
    player: playerKey(name),
    name,
    score,
    record,
    distance: clampInt(raw.distance, 0, 999999),
    // монеты — накопленное в аккаунте, чипы — лучший результат за забег
    coins: clampInt(raw.coins ?? legacyRunChips, 0, 99999999),
    chips: clampInt(raw.chips ?? legacyRunChips, 0, 999999),
    ts: Number(raw.ts) || 0,
  };
}

/** Поля, по которым можно сортировать таблицу. */
export const SORTS = [
  { id: "score", label: "Очки", unit: "" },
  { id: "record", label: "Рекорд", unit: "" },
  { id: "distance", label: "Дистанция", unit: "м" },
  { id: "coins", label: "Монеты", unit: "" },
  { id: "chips", label: "Чипы", unit: "" },
];

export function sortLabel(field) {
  return (SORTS.find((s) => s.id === field) || SORTS[0]).label;
}

/** Сортировка уходит в URL запроса — допускаем только свои же id. */
function safeField(field) {
  return SORTS.some((s) => s.id === field) ? field : "score";
}

function compareBy(field) {
  return (a, b) => {
    if (b[field] !== a[field]) return b[field] - a[field];
    if (b.score !== a.score) return b.score - a.score;
    if (b.distance !== a.distance) return b.distance - a.distance;
    return b.ts - a.ts;
  };
}

const compareScores = compareBy("score");

/**
 * Строка игрока — это его итоги, а не один забег. Поэтому при встрече
 * двух строк одного позывного поля не выбираются «по mejores», а складываются
 * максимумы: так старые дубли (где `coins` был чипами забега) превращаются
 * в корректный профиль.
 */
function mergeEntries(a, b) {
  if (!a) return b;
  if (!b) return a;
  const newer = (a.ts || 0) >= (b.ts || 0) ? a : b;
  return {
    player: newer.player || playerKey(newer.name),
    name: newer.name,
    score: Math.max(a.score, b.score),
    record: Math.max(a.record, b.record),
    distance: Math.max(a.distance, b.distance),
    coins: Math.max(a.coins, b.coins),
    chips: Math.max(a.chips, b.chips),
    ts: Math.max(a.ts || 0, b.ts || 0),
  };
}

function sameNumbers(a, b) {
  return (
    !!a &&
    !!b &&
    a.score === b.score &&
    a.record === b.record &&
    a.distance === b.distance &&
    a.coins === b.coins &&
    a.chips === b.chips
  );
}

/**
 * Оставляет по одной строке на игрока, сливая дубли в максимумы.
 * Нужно и для новых записей, и для старых строк, добавленных до того,
 * как ключом стал позывной.
 */
function dedupeByPlayer(list, field = "score") {
  const best = new Map();
  for (const entry of list) {
    const key = playerKey(entry.name);
    if (!key) continue;
    best.set(key, mergeEntries(best.get(key), entry));
  }
  return [...best.values()].sort(compareBy(field));
}

/** Место игрока в уже отсортированном списке (1-based) или 0. */
export function rankOf(scores, name) {
  const key = playerKey(name);
  const index = scores.findIndex((e) => (e.player || playerKey(e.name)) === key);
  return index < 0 ? 0 : index + 1;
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

  /**
   * Узел с записью игрока: позывной служит ключом, поэтому у каждого
   * игрока ровно одна строка и она обновляется на месте.
   */
  scoreURL(name) {
    return `${this.url}/scores/${encodeURIComponent(playerKey(name))}.json`;
  }

  async best(name) {
    const data = await fetchJSON(this.scoreURL(name));
    return normalizeEntry(data);
  }

  async top(limit, field = "score") {
    const key = safeField(field);
    const order = encodeURIComponent(`"${key}"`);
    try {
      const data = await fetchJSON(`${this.url}/scores.json?orderBy=${order}&limitToLast=${limit}`);
      return objectToList(data).sort(compareBy(key)).slice(0, limit);
    } catch (error) {
      // Правило ".indexOn" может быть не настроено — тогда просто
      // забираем всё и сортируем на клиенте.
      if (error.status !== 400) throw error;
      const data = await fetchJSON(`${this.url}/scores.json`);
      return objectToList(data).sort(compareBy(key)).slice(0, limit);
    }
  }

  async submit(entry) {
    await fetchJSON(this.scoreURL(entry.name), {
      method: "PUT",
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

  async best(name) {
    const key = encodeURIComponent(playerKey(name));
    const query = `select=player,name,score,record,distance,coins,chips,created_at&player=eq.${key}&limit=1`;
    const data = await fetchJSON(`${this.url}/rest/v1/scores?${query}`, { headers: this.headers });
    if (!Array.isArray(data) || !data.length) return null;
    // PostgREST не отдаёт `ts` — для «кто новее» хватает created_at
    const row = { ...data[0], ts: data[0].created_at ? Date.parse(data[0].created_at) : 0 };
    return normalizeEntry(row);
  }

  async top(limit, field = "score") {
    const key = safeField(field);
    const select = "player,name,score,record,distance,coins,chips";
    const query = `select=${select}&order=${key}.desc.nullslast,score.desc.nullslast&limit=${limit}`;
    const data = await fetchJSON(`${this.url}/rest/v1/scores?${query}`, { headers: this.headers });
    return objectToList(data).sort(compareBy(key)).slice(0, limit);
  }

  async submit(entry) {
    await fetchJSON(`${this.url}/rest/v1/scores`, {
      method: "POST",
      headers: { ...this.headers, Prefer: "return=minimal,resolution=merge-duplicates" },
      body: JSON.stringify({
        player: playerKey(entry.name),
        name: entry.name,
        score: entry.score,
        record: entry.record,
        distance: entry.distance,
        coins: entry.coins,
        chips: entry.chips,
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

  readLocal(field = "score") {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return dedupeByPlayer(parsed.map(normalizeEntry).filter(Boolean), field);
    } catch {
      return [];
    }
  }

  addLocal(entry) {
    const list = this.readLocal();
    const key = playerKey(entry.name);
    const idx = list.findIndex((e) => playerKey(e.name) === key);
    // своя строка — это сумма: новый забег может улучшить любое из полей
    if (idx < 0) list.push(entry);
    else list[idx] = mergeEntries(list[idx], entry);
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
  async top(limit = 20, field = "score") {
    const key = safeField(field);
    const local = this.readLocal(key).slice(0, limit);
    if (!this.backend) return { ok: false, reason: "off", scores: local };

    try {
      // Берём с запасом: в старых базах у одного игрока могло быть
      // несколько строк — после склейки по позывному их станет меньше.
      const rows = await this.backend.top(Math.min(limit * 3, 200), key);
      const scores = dedupeByPlayer(rows, key).slice(0, limit);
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

  /**
   * Один игрок = одна строка. В сеть уходят итоги аккаунта (лучший счёт,
   * лучшая дистанция, накопленные монеты, рекорд по чипам), а не один
   * забег: локальные достижения «догоняются» при первой же удачной
   * отправке. Свою строку можно только улучшить по любому из полей.
   */
  async submit({ name, score, distance, coins, chips }) {
    const clean = normalizeEntry({ name, score, distance, coins, chips, ts: Date.now() });
    if (!clean) return { ok: false, reason: "invalid" };

    this.addLocal(clean);
    if (!this.backend) return { ok: false, reason: "off", row: clean };

    let current = null;
    try {
      current = await this.backend.best(clean.name);
    } catch {
      current = null; // не удалось прочитать свою строку — попробуем записать
    }

    const merged = mergeEntries(current, clean);
    if (current && sameNumbers(current, merged)) {
      return { ok: true, skipped: true, row: merged };
    }

    try {
      await this.backend.submit(merged);
      return { ok: true, row: merged };
    } catch (error) {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      return {
        ok: false,
        reason: offline ? "offline" : "error",
        detail: offline ? "браузер сообщает об отсутствии сети" : describeError(error),
        error,
        row: merged,
      };
    }
  }
}
