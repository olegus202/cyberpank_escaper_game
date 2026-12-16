import { LEADERBOARD_CONFIG } from "../config.js";
import { createSalt, hashPassword } from "./password.js";
import { normalizeRole, ROLE_DEVELOPER } from "./roles.js";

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
  // нет рекорда за забег — это 0, а не накопленные очки
  const record = clampInt(raw.record ?? 0, 0, 9999999);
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
    // метка разработчика живёт в отдельном узле, но старые строки могли
    // сохранить её и рядом — читаем оба варианта
    dev: Boolean(raw.dev || raw.isDev),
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
    dev: Boolean(a.dev || b.dev),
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

/**
 * Правки лидерборда от разработчиков. Они лежат в `content/leaderboard`
 * (а не в самих очках), поэтому обычные правила `scores` не ослабляются:
 * клиент накладывает правку поверх загруженных строк.
 *
 * Формат: { [playerKey]: { deleted: true, ts } | { score, record, ... } }.
 * Если у `deleted` указан `ts`, скрывается только та самая строка: новую
 * запись под освободившимся именем это уже не затронет.
 */
function applyLeaderboardOverrides(scores, overrides) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    return scores;
  }
  const byPlayer = new Map();
  for (const entry of scores) {
    byPlayer.set(entry.player || playerKey(entry.name), entry);
  }

  for (const [rawKey, patch] of Object.entries(overrides)) {
    const key = playerKey(rawKey);
    if (!key || !patch || typeof patch !== "object") continue;
    if (patch.deleted) {
      const current = byPlayer.get(key);
      if (!current) continue;
      // без ts — скрываем имя целиком (старый формат, редактор), с ts —
      // только ту самую строку: новая запись под этим ником останется видна
      if (patch.ts === undefined || Number(current.ts || 0) === Number(patch.ts)) {
        byPlayer.delete(key);
      }
      continue;
    }
    const current = byPlayer.get(key);
    if (!current) continue;

    const merged = { ...current };
    for (const field of ["score", "record", "distance", "coins", "chips"]) {
      if (patch[field] !== undefined) merged[field] = patch[field];
    }
    if (typeof patch.name === "string" && sanitizeName(patch.name)) {
      merged.name = sanitizeName(patch.name);
    }
    const normalized = normalizeEntry(merged);
    if (normalized) byPlayer.set(key, normalized);
    else byPlayer.delete(key);
  }

  return [...byPlayer.values()];
}

function sameAccountIdentity(a, b) {
  return Boolean(a && b && a.passHash && a.passHash === b.passHash && a.passSalt === b.passSalt);
}

/** Одна и та же строка рекордов (перенос уже делали и её не меняли). */
function sameScoreValues(a, b) {
  if (!a || !b) return false;
  return (
    Number(a.score) === Number(b.score) &&
    Number(a.record) === Number(b.record) &&
    Number(a.distance) === Number(b.distance) &&
    Number(a.coins) === Number(b.coins) &&
    Number(a.chips) === Number(b.chips)
  );
}

/** Скрыта ли именно эта строка правкой `content/leaderboard`. */
function isRowHidden(overrides, key, row) {
  const patch = overrides && overrides[key];
  if (!patch || typeof patch !== "object" || !patch.deleted) return false;
  if (patch.ts === undefined) return true;
  return Number(row?.ts || 0) === Number(patch.ts);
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

/** Единый формат ошибки для экранов: сеть, правила или недоступный сервис. */
function failure(error) {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return {
    ok: false,
    reason: offline ? "offline" : "error",
    detail: offline ? "браузер сообщает об отсутствии сети" : describeError(error),
    error,
  };
}

/** Ключ контента уходит в URL — пропускаем только безопасный алфавит. */
function contentKey(raw) {
  const key = String(raw ?? "").trim().toLowerCase();
  return /^[a-z0-9_-]{1,24}$/.test(key) ? key : "";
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
    // PATCH, а не PUT: у строки есть поля аккаунта (пароль, метка
    // разработчика), которые отправка результата не должна затирать
    await fetchJSON(this.scoreURL(entry.name), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
  }

  /* --- аккаунт: пароль и метка разработчика --- */

  accountURL(name) {
    return `${this.url}/accounts/${encodeURIComponent(playerKey(name))}.json`;
  }

  async account(name) {
    const data = await fetchJSON(this.accountURL(name));
    if (!data || typeof data !== "object") return null;
    const role = normalizeRole(data);
    return {
      passHash: String(data.passHash || ""),
      passSalt: String(data.passSalt || ""),
      dev: role === ROLE_DEVELOPER,
      role,
      grantedBy: String(data.grantedBy || ""),
    };
  }

  async savePassword(name, passHash, passSalt) {
    await fetchJSON(this.accountURL(name), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passHash, passSalt }),
    });
  }

  async setRole(name, role, grantedBy) {
    await fetchJSON(this.accountURL(name), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        role: role || "",
        dev: role === ROLE_DEVELOPER,
        grantedBy: grantedBy || "",
      }),
    });
  }

  /** Полная запись строки аккаунта — нужна для переименования. */
  async writeAccount(name, row = {}) {
    await fetchJSON(this.accountURL(name), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        passHash: String(row.passHash || ""),
        passSalt: String(row.passSalt || ""),
        role: row.role || "",
        dev: row.role === ROLE_DEVELOPER,
        grantedBy: String(row.grantedBy || ""),
      }),
    });
  }

  async deleteAccount(name) {
    await fetchJSON(this.accountURL(name), { method: "DELETE" });
  }

  async deleteScore(name) {
    await fetchJSON(this.scoreURL(name), { method: "DELETE" });
  }

  async roleFlags() {
    const data = await fetchJSON(`${this.url}/accounts.json`);
    const map = new Map();
    if (!data || typeof data !== "object") return map;
    for (const [key, row] of Object.entries(data)) {
      if (!row || typeof row !== "object") continue;
      const role = normalizeRole(row);
      if (!role) continue;
      map.set(key, { role, grantedBy: String(row.grantedBy || "") });
    }
    return map;
  }

  /* --- контент: обновления и кастомные скины --- */

  contentURL(key) {
    return `${this.url}/content/${encodeURIComponent(key)}.json`;
  }

  async content(key) {
    return fetchJSON(this.contentURL(key));
  }

  async setContent(key, value) {
    await fetchJSON(this.contentURL(key), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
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

  /* --- аккаунт: пароль и метка разработчика --- */

  async account(name) {
    const key = encodeURIComponent(playerKey(name));
    const base = `player=eq.${key}&limit=1`;
    let data;
    try {
      data = await fetchJSON(
        `${this.url}/rest/v1/accounts?select=pass_hash,pass_salt,dev,role,granted_by&${base}`,
        { headers: this.headers }
      );
    } catch (error) {
      // старые таблицы без колонок role/granted_by продолжают работать
      if (error.status !== 400) throw error;
      data = await fetchJSON(
        `${this.url}/rest/v1/accounts?select=pass_hash,pass_salt,dev&${base}`,
        { headers: this.headers }
      );
    }
    if (!Array.isArray(data) || !data.length) return null;
    const role = normalizeRole({ dev: data[0].dev, role: data[0].role });
    return {
      passHash: String(data[0].pass_hash || ""),
      passSalt: String(data[0].pass_salt || ""),
      dev: role === ROLE_DEVELOPER,
      role,
      grantedBy: String(data[0].granted_by || ""),
    };
  }

  /**
   * merge-duplicates обновляет только переданные колонки, поэтому смена
   * пароля не сбрасывает метку разработчика (и наоборот).
   */
  accountUpsert(body) {
    return fetchJSON(`${this.url}/rest/v1/accounts`, {
      method: "POST",
      headers: { ...this.headers, Prefer: "return=minimal,resolution=merge-duplicates" },
      body: JSON.stringify({ player: body.player, ...body }),
    });
  }

  async savePassword(name, passHash, passSalt) {
    await this.accountUpsert({
      player: playerKey(name),
      pass_hash: passHash,
      pass_salt: passSalt,
    });
  }

  async setRole(name, role, grantedBy) {
    await this.accountUpsert({
      player: playerKey(name),
      role: role || "",
      dev: role === ROLE_DEVELOPER,
      granted_by: grantedBy || "",
    });
  }

  /** Полная запись строки аккаунта — нужна для переименования. */
  async writeAccount(name, row = {}) {
    await this.accountUpsert({
      player: playerKey(name),
      pass_hash: String(row.passHash || ""),
      pass_salt: String(row.passSalt || ""),
      role: row.role || "",
      dev: row.role === ROLE_DEVELOPER,
      granted_by: String(row.grantedBy || ""),
    });
  }

  async deleteAccount(name) {
    const key = encodeURIComponent(playerKey(name));
    await fetchJSON(`${this.url}/rest/v1/accounts?player=eq.${key}`, {
      method: "DELETE",
      headers: this.headers,
    });
  }

  async deleteScore(name) {
    const key = encodeURIComponent(playerKey(name));
    await fetchJSON(`${this.url}/rest/v1/scores?player=eq.${key}`, {
      method: "DELETE",
      headers: this.headers,
    });
  }

  async roleFlags() {
    let data;
    try {
      data = await fetchJSON(
        `${this.url}/rest/v1/accounts?select=player,dev,role,granted_by&limit=1000`,
        { headers: this.headers }
      );
    } catch (error) {
      if (error.status !== 400) throw error;
      data = await fetchJSON(
        `${this.url}/rest/v1/accounts?select=player,dev&limit=1000`,
        { headers: this.headers }
      );
    }
    const map = new Map();
    if (!Array.isArray(data)) return map;
    for (const row of data) {
      if (!row || !row.player) continue;
      const role = normalizeRole({ dev: row.dev, role: row.role });
      if (!role) continue;
      map.set(String(row.player), {
        role,
        grantedBy: String(row.granted_by || ""),
      });
    }
    return map;
  }

  /* --- контент: обновления и кастомные скины --- */

  async content(key) {
    const query = `select=value&key=eq.${encodeURIComponent(key)}&limit=1`;
    const data = await fetchJSON(`${this.url}/rest/v1/content?${query}`, {
      headers: this.headers,
    });
    if (!Array.isArray(data) || !data.length) return null;
    return data[0].value ?? null;
  }

  async setContent(key, value) {
    await fetchJSON(`${this.url}/rest/v1/content`, {
      method: "POST",
      headers: { ...this.headers, Prefer: "return=minimal,resolution=merge-duplicates" },
      body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }),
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

  /* ------------------------------------------------------------------ */
  /*  Аккаунт: пароль и метка разработчика                              */
  /* ------------------------------------------------------------------ */

  /**
   * Строка аккаунта в облаке: { passHash, passSalt, dev } или null.
   * Пароль никуда не отправляется — только соль и хэш.
   */
  async account(name) {
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      return { ok: true, row: await this.backend.account(name) };
    } catch (error) {
      return failure(error);
    }
  }

  async verifyPassword(name, password) {
    const res = await this.account(name);
    if (!res.ok) return res;
    if (!res.row || !res.row.passHash) return { ok: false, reason: "missing" };
    const hash = hashPassword(password, res.row.passSalt || "");
    return hash === res.row.passHash ? { ok: true } : { ok: false, reason: "wrong" };
  }

  async savePassword(name, password) {
    if (!this.backend) return { ok: false, reason: "off" };
    const salt = createSalt();
    try {
      await this.backend.savePassword(name, hashPassword(password, salt), salt);
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Доверенное устройство                                              */
  /* ------------------------------------------------------------------ */

  /**
   * В облаке лежит только соль и хэш случайного токена устройства.
   * Сам токен остаётся в localStorage — украсть строку аккаунта недостаточно,
   * чтобы войти без пароля.
   */
  trustKey(name) {
    return `device-trust:${playerKey(name)}`;
  }

  async deviceTrust(name) {
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      const row = await this.backend.content(this.trustKey(name));
      if (!row || !row.hash || !row.salt) return { ok: true, row: null };
      return { ok: true, row: { hash: String(row.hash), salt: String(row.salt) } };
    } catch (error) {
      return failure(error);
    }
  }

  async saveDeviceTrust(name, tokenHash, salt) {
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      await this.backend.setContent(this.trustKey(name), {
        hash: String(tokenHash || ""),
        salt: String(salt || ""),
        ts: Date.now(),
      });
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  }

  async clearDeviceTrust(name) {
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      await this.backend.setContent(this.trustKey(name), { hash: "", salt: "", ts: Date.now() });
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  }

  async setRole(name, role, grantedBy = "") {
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      await this.backend.setRole(name, role, grantedBy);
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
  }

  /** Старый вызов: оставлен для совместимости, ставит/снимает разработчика. */
  async setDev(name, dev) {
    return this.setRole(name, dev ? ROLE_DEVELOPER : "", "");
  }

  /**
   * Переименование игрока модератором. Операция повторяемая: если прошлый
   * вызов оборвался на середине, новый докончит перенос, а не ответит
   * «ник занят». С `force` имя забирается у другого игрока (если облако
   * разрешает перезаписать его строку).
   */
  async renamePlayer(oldName, newName, { force = false } = {}) {
    if (!this.backend) return { ok: false, reason: "off" };
    const oldKey = playerKey(oldName);
    const newKey = playerKey(newName);
    if (!oldKey || !newKey) return { ok: false, reason: "invalid" };
    if (oldKey === newKey) return { ok: false, reason: "same" };
    try {
      const [account, oldScore, takenAccount, takenScore, renamesRaw, overridesRaw] =
        await Promise.all([
          this.backend.account(oldKey),
          this.backend.best(oldKey),
          this.backend.account(newKey),
          this.backend.best(newKey),
          this.backend.content("renames").catch(() => null),
          this.backend.content("leaderboard").catch(() => null),
        ]);
      if (!account && !oldScore) return { ok: false, reason: "missing" };

      const renames =
        renamesRaw && typeof renamesRaw === "object" && !Array.isArray(renamesRaw) ? renamesRaw : {};
      const overrides =
        overridesRaw && typeof overridesRaw === "object" && !Array.isArray(overridesRaw)
          ? overridesRaw
          : {};

      // «хвост» прошлого недопереноса: аккаунт/строка на новом ключе — наши же
      const resumed = playerKey(renames[oldKey]?.name || "") === newKey;
      const scoreOurs =
        Boolean(oldScore) && Boolean(takenScore) && sameScoreValues(oldScore, takenScore);
      // аккаунт уже перенесли и старый удалили — повтор не должен ругаться;
      // так же чиним «застрявшие» переименования старой версии: аккаунта на
      // старом имени уже нет, а строка рекордов осталась
      const accountOurs =
        Boolean(takenAccount) &&
        (sameAccountIdentity(account, takenAccount) ||
          (resumed && scoreOurs) ||
          (!account && Boolean(oldScore)));
      const accountBusy = Boolean(takenAccount) && !accountOurs;
      const scoreBusy = Boolean(takenScore) && !scoreOurs && !isRowHidden(overrides, newKey, takenScore);
      if ((accountBusy || scoreBusy) && !force) {
        return { ok: false, reason: "taken", accountBusy, scoreBusy };
      }

      // 1. аккаунт: пароль и ранг переезжают на новый ключ
      if (account && !accountOurs) await this.backend.writeAccount(newKey, account);
      // 2. рекорды: строка переезжает под новый ключ. Поле `player` обязано
      //    совпадать с ключом (правило Firebase), иначе запись отклоняется
      //    и переименование застревает на середине.
      if (oldScore && !scoreOurs) {
        try {
          await this.backend.submit({ ...oldScore, player: newKey, name: newName });
        } catch (error) {
          if (scoreBusy) {
            return {
              ok: false,
              reason: "occupied",
              detail: "облако не разрешает перезаписать чужой рекорд",
            };
          }
          throw error;
        }
      }
      // 3. старую строку прячем (Firebase не даёт её удалить): скрывается
      //    именно эта строка по ts, чтобы имя можно было занять заново
      let overridesChanged = false;
      if (oldScore) {
        overrides[oldKey] = { deleted: true, ts: Number(oldScore.ts) || 0, name: oldName };
        // под новым именем лежит та же самая строка (перенос обратно) —
        // её снова показываем
        if (scoreOurs && overrides[newKey]) delete overrides[newKey];
        overridesChanged = true;
      } else if (overrides[newKey]?.deleted && overrides[newKey].ts === undefined) {
        // имя было скрыто «навсегда» старым форматом — освобождаем его
        delete overrides[newKey];
        overridesChanged = true;
      }
      if (overridesChanged) {
        try {
          await this.backend.setContent("leaderboard", overrides);
        } catch {
          /* скрытие — не критично, если облако не дало записать */
        }
      }
      // 4. карта переименований — по ней клиент игрока меняет позывной;
      //    старую цепочку с этого имени убираем, иначе новый владелец
      //    подхватил бы чужое переименование
      delete renames[newKey];
      renames[oldKey] = { name: newName, ts: Date.now() };
      let mapSaved = true;
      try {
        await this.backend.setContent("renames", renames);
      } catch {
        mapSaved = false;
      }
      // 5. старые строки убираем, если правила облака это разрешают
      try {
        if (oldScore && !scoreOurs) await this.backend.deleteScore(oldKey);
      } catch {
        /* строка скрыта выше */
      }
      try {
        if (account && !accountOurs) await this.backend.deleteAccount(oldKey);
      } catch {
        /* аккаунт уже переехал */
      }
      return { ok: true, resumed, forced: Boolean(force), mapSaved };
    } catch (error) {
      return failure(error);
    }
  }

  /** Map<playerKey, { role, grantedBy }> для админов и разработчиков. */
  async roleFlags() {
    if (!this.backend) return new Map();
    try {
      return await this.backend.roleFlags();
    } catch {
      return new Map();
    }
  }

  /** Map<playerKey, true> — только разработчики (совместимость). */
  async devFlags() {
    const map = new Map();
    const roles = await this.roleFlags();
    for (const [key, info] of roles) {
      if (info?.role === ROLE_DEVELOPER) map.set(key, true);
    }
    return map;
  }

  /* ------------------------------------------------------------------ */
  /*  Контент: лист обновлений и кастомные скины                        */
  /* ------------------------------------------------------------------ */

  /** Читает объект контента (`changelog`, `skins`) из облака. */
  async content(key) {
    const clean = contentKey(key);
    if (!clean) return { ok: false, reason: "invalid" };
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      return { ok: true, value: await this.backend.content(clean) };
    } catch (error) {
      return failure(error);
    }
  }

  /**
   * Записывает объект контента. Права проверяются в интерфейсе (кнопки
   * видны только разработчикам); правила облака остаются открытыми, как и
   * у таблицы рекордов.
   */
  async setContent(key, value) {
    const clean = contentKey(key);
    if (!clean) return { ok: false, reason: "invalid" };
    if (!this.backend) return { ok: false, reason: "off" };
    try {
      await this.backend.setContent(clean, value);
      return { ok: true };
    } catch (error) {
      return failure(error);
    }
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
   * `raw` нужен редактору разработчика: он показывает исходные строки,
   * а не уже применённые правки.
   */
  async top(limit = 20, field = "score", { raw = false } = {}) {
    const key = safeField(field);
    const local = this.readLocal(key).slice(0, limit);
    if (!this.backend) return { ok: false, reason: "off", scores: local };

    try {
      // Берём с запасом: в старых базах у одного игрока могло быть
      // несколько строк — после склейки по позывному их станет меньше.
      const rows = await this.backend.top(Math.min(limit * 3, 200), key);
      let scores = dedupeByPlayer(rows, key);

      if (!raw) {
        const overrides = await this.content("leaderboard");
        if (overrides.ok && overrides.value) {
          scores = applyLeaderboardOverrides(scores, overrides.value);
          // правка могла изменить сортируемое поле — пересобираем порядок
          scores.sort(compareBy(key));
        }
      }

      return { ok: true, scores: scores.slice(0, limit) };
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
  async submit({ name, score, record, distance, coins, chips }) {
    const clean = normalizeEntry({
      name,
      score,
      record,
      distance,
      coins,
      chips,
      ts: Date.now(),
    });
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
    // до этой версии в колонку «Рекорд» уходили накопленные очки, поэтому
    // у старых строк record совпадает с score. При первой же отправке
    // заменяем его настоящим рекордом за забег из профиля.
    if (current && current.score > 0 && current.record === current.score) {
      merged.record = Math.min(clean.record, clean.score);
    }
    if (current && sameNumbers(current, merged)) {
      return { ok: true, skipped: true, row: merged };
    }

    try {
      // метка разработчика живёт в accounts: в таблицу очков её не пишем
      const payload = { ...merged };
      delete payload.dev;
      await this.backend.submit(payload);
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
