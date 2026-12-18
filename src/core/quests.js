/**
 * Ежедневные и еженедельные квесты за монеты.
 *
 * Набор заданий на период рождается из ключа периода (дата дня / понедельник
 * недели), поэтому генерация детерминированная: даже если два игрока войдут
 * одновременно и оба решат «обновить» квесты, у них получится один и тот же
 * набор и облако не будет перезаписываться разными случайностями.
 *
 * Прогресс хранится локально (как и монеты профиля), а вот сам набор — общий
 * для всех: его читают из `content/quests`, чтобы игроки видели одни задания.
 */

export const DAILY_QUEST_COUNT = 3;
export const WEEKLY_QUEST_COUNT = 3;

/** Сколько всего валюты можно получить за один квест — защита от подделки. */
const MAX_REWARD = 999999;

/**
 * Дневные задания. `metric` — поле из итогов забега, `mode`:
 *   `run` — лучшее значение за один забег;
 *   `sum` — сумма за весь период (день или неделя).
 *
 * `targets` (для недельных) — варианты объёма: генератор выбирает один.
 */
const DAILY_POOL = [
  {
    id: "rocket",
    metric: "nukes",
    mode: "sum",
    target: 1,
    reward: 250,
    icon: "☢",
    title: () => "Запустить ядерную ракету",
  },
  {
    id: "roof",
    metric: "roof",
    mode: "sum",
    target: 1,
    reward: 280,
    icon: "🏙",
    title: () => "Пройти крышу",
  },
  {
    id: "sewer",
    metric: "sewer",
    mode: "sum",
    target: 1,
    reward: 280,
    icon: "🕳",
    title: () => "Пройти канализацию",
  },
  {
    id: "scoreRun",
    metric: "score",
    mode: "run",
    target: 5000,
    reward: 350,
    icon: "🏁",
    title: (target) => `Набрать ${format(target)} очков за один забег`,
  },
  {
    id: "scoreDay",
    metric: "score",
    mode: "sum",
    target: 12000,
    reward: 380,
    icon: "📈",
    title: (target) => `Набрать ${format(target)} очков за день`,
  },
  {
    id: "jumpRun25",
    metric: "jumped",
    mode: "run",
    target: 15,
    reward: 220,
    icon: "🦘",
    title: (target) => `Перепрыгнуть ${target} препятствий за забег`,
  },
  {
    id: "slideRun25",
    metric: "slid",
    mode: "run",
    target: 15,
    reward: 220,
    icon: "🛝",
    title: (target) => `Проскользить под ${target} препятствиями за забег`,
  },
  {
    id: "jumpRun100",
    metric: "jumped",
    mode: "run",
    target: 40,
    reward: 350,
    icon: "🦘",
    title: (target) => `Перепрыгнуть ${target} препятствий за забег`,
  },
  {
    id: "slideDay100",
    metric: "slid",
    mode: "sum",
    target: 60,
    reward: 300,
    icon: "🛝",
    title: (target) => `Проскользить под ${target} препятствиями за день`,
  },
];

/** Недельные задания — те же умения, но без «за один забег». */
const WEEKLY_POOL = [
  {
    id: "rocketWeek",
    metric: "nukes",
    mode: "sum",
    targets: [2, 3],
    reward: 1300,
    icon: "☢",
    title: (target) => `Запустить ядерные ракеты — ${target} раза`,
  },
  {
    id: "roofWeek",
    metric: "roof",
    mode: "sum",
    targets: [2, 3],
    reward: 1500,
    icon: "🏙",
    title: (target) => `Пройти крышу — ${target} раза`,
  },
  {
    id: "sewerWeek",
    metric: "sewer",
    mode: "sum",
    targets: [2, 3],
    reward: 1500,
    icon: "🕳",
    title: (target) => `Пройти канализацию — ${target} раза`,
  },
  {
    id: "scoreWeek",
    metric: "score",
    mode: "sum",
    targets: [15000, 22000],
    reward: 1700,
    icon: "📈",
    title: (target) => `Набрать ${format(target)} очков за неделю`,
  },
  {
    id: "jumpWeek",
    metric: "jumped",
    mode: "sum",
    targets: [60, 90],
    reward: 1300,
    icon: "🦘",
    title: (target) => `Перепрыгнуть ${target} препятствий за неделю`,
  },
  {
    id: "slideWeek",
    metric: "slid",
    mode: "sum",
    targets: [60, 90],
    reward: 1300,
    icon: "🛝",
    title: (target) => `Проскользить под ${target} препятствиями за неделю`,
  },
];

const DEFS = new Map();
for (const def of [...DAILY_POOL, ...WEEKLY_POOL]) {
  DEFS.set(def.id, def);
}

function format(value) {
  return Math.round(Number(value) || 0).toLocaleString("ru-RU");
}

function clampInt(value, min, max, fallback) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/* ------------------------------------------------------------------ */
/*  Периоды                                                            */
/* ------------------------------------------------------------------ */

const pad = (value) => String(value).padStart(2, "0");

/** Ключ дня в локальном времени: `2026-12-14`. */
export function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Ключ недели — дата понедельника. Неделя длится с понедельника по
 * воскресенье, поэтому в понедельник утром набор меняется.
 */
export function weekKey(date = new Date()) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const weekday = monday.getDay() || 7; // вс = 0 → 7
  monday.setDate(monday.getDate() - (weekday - 1));
  return dayKey(monday);
}

function parseKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** Подпись периода для шапки квестов. */
export function periodLabel(section, period) {
  const start = parseKey(period);
  if (!start) return period || "";
  if (section === "weekly") {
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    return `${start.toLocaleDateString("ru-RU", { day: "numeric", month: "short" })} — ${end.toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}`;
  }
  return start.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Сколько миллисекунд осталось до конца текущего дня/недели. */
export function periodTimeLeft(section, now = new Date()) {
  let end;
  if (section === "weekly") {
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekday = monday.getDay() || 7;
    monday.setDate(monday.getDate() - (weekday - 1));
    end = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  } else {
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  }
  return Math.max(0, end.getTime() - now.getTime());
}

/* ------------------------------------------------------------------ */
/*  Детерминированная генерация                                        */
/* ------------------------------------------------------------------ */

function hashString(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seeded(salt) {
  return mulberry32(hashString(`cyberpank-escaper:${salt}`));
}

function pickDistinct(pool, count, random) {
  const list = pool.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, count);
}

/** Дневной набор (3 задания) на указанную дату. */
export function generateDaily(date = new Date()) {
  const period = dayKey(date);
  const random = seeded(`daily:${period}`);
  return {
    period,
    items: pickDistinct(DAILY_POOL, DAILY_QUEST_COUNT, random).map((def) => ({
      id: def.id,
      target: def.target,
    })),
  };
}

/** Недельный набор (3 задания) на неделю указанной даты. */
export function generateWeekly(date = new Date()) {
  const period = weekKey(date);
  const random = seeded(`weekly:${period}`);
  return {
    period,
    items: pickDistinct(WEEKLY_POOL, WEEKLY_QUEST_COUNT, random).map((def) => {
      const targets = def.targets || [def.target];
      const target = targets[Math.floor(random() * targets.length)];
      return { id: def.id, target };
    }),
  };
}

/* ------------------------------------------------------------------ */
/*  Разбор данных из облака и локального прогресса                     */
/* ------------------------------------------------------------------ */

function normalizeSet(raw, section) {
  if (!raw || typeof raw !== "object") return null;
  const period = String(raw.period || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) return null;
  const pool = section === "daily" ? DAILY_POOL : WEEKLY_POOL;
  const known = new Map(pool.map((def) => [def.id, def]));
  // Firebase может вернуть массив как объект с числовыми ключами
  const source = Array.isArray(raw.items)
    ? raw.items
    : raw.items && typeof raw.items === "object"
      ? Object.values(raw.items)
      : [];
  const seen = new Set();
  const items = [];
  for (const row of source) {
    const id = String(row?.id || "").trim();
    const def = known.get(id);
    if (!def || seen.has(id)) continue;
    seen.add(id);
    // награда фиксирована в каталоге, поэтому и объём принимаем только из
    // допустимых вариантов: облако не может «удешевить» квест до 1 действия
    const allowed = def.targets || [def.target];
    const requested = Math.floor(Number(row?.target));
    const target = allowed.includes(requested) ? requested : allowed[0];
    items.push({ id, target });
    if (items.length >= 3) break;
  }
  if (items.length !== 3) return null;
  return { period, items };
}

/** `content/quests` из облака. Возвращает null, если данных нет. */
export function normalizeQuests(raw) {
  if (!raw || typeof raw !== "object") return null;
  const daily = normalizeSet(raw.daily, "daily");
  const weekly = normalizeSet(raw.weekly, "weekly");
  if (!daily && !weekly) return null;
  return { daily, weekly };
}

export function questDef(id) {
  return DEFS.get(String(id || "")) || null;
}

export function questTitle(id, target) {
  const def = questDef(id);
  return def ? def.title(clampInt(target, 1, 9999999, 1)) : "";
}

export function questReward(id) {
  const def = questDef(id);
  return def ? clampInt(def.reward, 0, MAX_REWARD, 0) : 0;
}

export function questIcon(id) {
  return questDef(id)?.icon || "🎯";
}

/* ------------------------------------------------------------------ */
/*  Локальный прогресс                                                 */
/* ------------------------------------------------------------------ */

export function emptyQuestProgress() {
  return {
    daily: { period: "", progress: {}, claimed: {} },
    weekly: { period: "", progress: {}, claimed: {} },
  };
}

/** Приводит сохранённый прогресс к безопасной форме. */
export function normalizeQuestProgress(raw) {
  const out = emptyQuestProgress();
  if (!raw || typeof raw !== "object") return out;
  for (const section of ["daily", "weekly"]) {
    const source = raw[section];
    if (!source || typeof source !== "object") continue;
    const period = String(source.period || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(period)) out[section].period = period;
    if (source.progress && typeof source.progress === "object") {
      for (const [id, value] of Object.entries(source.progress)) {
        const n = Math.floor(Number(value));
        if (Number.isFinite(n) && n > 0) {
          out[section].progress[String(id)] = Math.min(9999999, n);
        }
      }
    }
    if (source.claimed && typeof source.claimed === "object") {
      for (const [id, value] of Object.entries(source.claimed)) {
        if (value) out[section].claimed[String(id)] = true;
      }
    }
  }
  return out;
}

/**
 * Засчитывает разовое событие (например, запуск ракеты) в подходящие
 * квесты. Нужен для событий, которые происходят до экрана поражения:
 * прогресс виден сразу и не зависит от того, доживёт ли игрок до конца
 * катсцены.
 */
export function recordQuestMetric(progress, quests, metric, amount = 1) {
  let changed = false;
  if (!progress || !quests) return changed;
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (!add) return changed;
  for (const section of ["daily", "weekly"]) {
    const quest = quests[section];
    const state = progress[section];
    if (!quest || !state || state.period !== quest.period) continue;
    for (const item of quest.items) {
      const def = questDef(item.id);
      if (!def || def.metric !== metric) continue;
      const current = Number(state.progress[item.id]) || 0;
      const next = Math.min(item.target, current + add);
      if (next !== current) {
        state.progress[item.id] = next;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Обновляет прогресс по итогам забега. `metrics` — поля, которые отдаёт
 * игра: score, jumped, slid, roof, sewer. Запуск ракеты приходит отдельным
 * событием recordQuestMetric() в момент старта, чтобы не задваивать счёт.
 */
export function applyRunToProgress(progress, quests, metrics) {
  let changed = false;
  if (!progress || !quests || !metrics) return changed;
  for (const section of ["daily", "weekly"]) {
    const quest = quests[section];
    const state = progress[section];
    if (!quest || !state || state.period !== quest.period) continue;
    for (const item of quest.items) {
      const def = questDef(item.id);
      if (!def) continue;
      const value = Math.max(0, Math.floor(Number(metrics[def.metric]) || 0));
      const current = Number(state.progress[item.id]) || 0;
      const next =
        def.mode === "run"
          ? Math.max(current, value)
          : Math.min(item.target, current + value);
      if (next !== current) {
        state.progress[item.id] = next;
        changed = true;
      }
    }
  }
  return changed;
}
