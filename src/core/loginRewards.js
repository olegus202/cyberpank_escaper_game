/**
 * Награды за ежедневный вход.
 *
 * Цикл из семи дней: каждый следующий день подряд даёт больше монет, а на
 * восьмой день цикл начинается заново. Пропуск дня сбрасывает серию.
 *
 * Состояние локальное, как и профиль: монеты всё равно живут на устройстве,
 * поэтому и серия входов хранится рядом. В облако ничего не пишем — иначе
 * открытый `content` позволял бы накручивать награду через консоль.
 */

import { dayKey } from "./quests.js";

/** Награда за 1–7-й день серии. Сумма недели — 5 000 монет. */
export const LOGIN_REWARDS = [150, 250, 400, 600, 850, 1150, 1600];

export const LOGIN_CYCLE = LOGIN_REWARDS.length;

export function emptyLoginState() {
  return { last: "", streak: 0, best: 0, total: 0 };
}

const int = (value, max = 99999999) =>
  Math.min(max, Math.max(0, Math.floor(Number(value) || 0)));

/** Приводит сохранённое состояние к безопасной форме. */
export function normalizeLoginState(raw) {
  const out = emptyLoginState();
  if (!raw || typeof raw !== "object") return out;
  const last = String(raw.last || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(last)) out.last = last;
  out.streak = int(raw.streak, 1000000);
  out.best = Math.max(out.streak, int(raw.best, 1000000));
  out.total = int(raw.total);
  return out;
}

function yesterdayKey(now) {
  return dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
}

/**
 * Что показывать игроку прямо сейчас.
 *
 * `available` — сегодня ещё не забирали и часы не откатили назад.
 * `day` — день цикла (1–7), который подсвечивается в полосе наград.
 * `claimedInCycle` — сколько первых плиток цикла уже закрыто.
 */
export function loginRewardInfo(state, now = new Date()) {
  const safe = normalizeLoginState(state);
  const today = dayKey(now);
  const yesterday = yesterdayKey(now);
  const claimedToday = safe.last === today;
  // если часы перевели назад, награду не выдаём до «возвращения» даты
  const clockRollback = safe.last > today;
  const showClaimed = claimedToday || clockRollback;
  const consecutive = safe.last === yesterday;
  const nextStreak = consecutive ? safe.streak + 1 : 1;
  const streak = showClaimed ? Math.max(1, safe.streak) : nextStreak;
  const day = ((streak - 1) % LOGIN_CYCLE) + 1;
  const reward = LOGIN_REWARDS[day - 1];
  const claimedInCycle = showClaimed ? day : consecutive ? day - 1 : 0;
  return {
    today,
    yesterday,
    last: safe.last,
    streak,
    best: Math.max(safe.best, streak),
    total: safe.total,
    day,
    reward,
    claimedInCycle,
    consecutive,
    available: !showClaimed,
  };
}

/**
 * Забирает сегодняшнюю награду. Возвращает `null`, если забирать нечего,
 * иначе — новое состояние и сумму к начислению.
 */
export function claimLoginReward(state, now = new Date()) {
  const info = loginRewardInfo(state, now);
  if (!info.available) return null;
  const next = {
    last: info.today,
    streak: info.streak,
    best: Math.max(info.best, info.streak),
    total: info.total + info.reward,
  };
  return { state: next, reward: info.reward, day: info.day, streak: info.streak };
}
