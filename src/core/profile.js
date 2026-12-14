/**
 * Аккаунт игрока на устройстве: монетный баланс, накопленные монеты,
 * лучшие показатели и купленные скины. Всё живёт в localStorage и именно
 * эти данные уходят в онлайн-таблицу — поэтому локальные достижения
 * видны в сети, как только связь появится.
 */

const PROFILE_KEY = "cyberpank-escaper.profile.v1";

export const DEFAULT_PROFILE = {
  points: 0, // накопленные очки — «опыт» за все забеги, колонка «Очки»
  record: 0, // лучший счёт за один забег — отдельный параметр таблицы
  coins: 0, // накоплено за всё время — колонка «Монеты»
  bank: 0, // остаток, из которого покупают скины; покупка не роняет место
  spent: 0,
  distance: 0, // лучшая дистанция
  chips: 0, // лучшее число чипов за один забег
  runs: 0,
  skin: "classic",
  skins: ["classic"],
};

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

const int = (value, min = 0, max = 99999999) =>
  Math.min(max, Math.max(min, Math.round(Number(value) || 0)));

export class Profile {
  constructor(skinIds = null) {
    const stored = readJSON(PROFILE_KEY, null) || {};
    this.data = { ...DEFAULT_PROFILE, ...stored };
    this.data.points = int(this.data.points, 0, 999999999);
    this.data.record = int(this.data.record, 0, 9999999);
    this.data.coins = int(this.data.coins);
    this.data.bank = int(this.data.bank);
    this.data.spent = int(this.data.spent);
    this.data.distance = int(this.data.distance, 0, 999999);
    this.data.chips = int(this.data.chips, 0, 999999);
    this.data.runs = int(this.data.runs, 0, 999999);
    if (!Array.isArray(this.data.skins)) this.data.skins = ["classic"];
    this.data.skins = [...new Set(this.data.skins.map((id) => String(id || "")))].filter(
      Boolean
    );
    // skinIds — старый способ отфильтровать неизвестные скины. Кастомные
    // скины загружаются из облака асинхронно, поэтому по умолчанию список
    // не трогаем: иначе купленный кастомный скин терялся бы при перезагрузке.
    if (Array.isArray(skinIds)) {
      this.data.skins = this.data.skins.filter((id) => skinIds.includes(id));
    }
    if (!this.data.skins.includes("classic")) this.data.skins.unshift("classic");
    if (!this.data.skins.length) this.data.skins = ["classic"];
    if (!this.data.skins.includes(this.data.skin)) this.data.skin = "classic";
    // баланс никогда не может превышать накопленное
    this.data.bank = Math.min(this.data.bank, this.data.coins);
    this.save();
  }

  get(key) {
    return this.data[key];
  }

  save() {
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(this.data));
    } catch {
      /* storage may be unavailable */
    }
  }

  /**
   * Итоги забега. Очки работают как опыт: они складываются. Рекорд,
   * дистанция и чипы — это лучшие значения за один забег.
   */
  addRun({ score = 0, coins = 0, distance = 0, chips = 0 }) {
    const gained = int(score, 0, 9999999);
    const earned = int(coins, 0, 999999);
    this.data.points = int(this.data.points + gained, 0, 999999999);
    this.data.record = Math.max(this.data.record, gained);
    this.data.coins = int(this.data.coins + earned);
    this.data.bank = int(this.data.bank + earned);
    this.data.distance = Math.max(this.data.distance, int(distance, 0, 999999));
    this.data.chips = Math.max(this.data.chips, int(chips, 0, 999999));
    this.data.runs += 1;
    this.save();
    return this.data;
  }

  /**
   * Награда за квест. Монеты зачисляются и в накопленное (колонка таблицы),
   * и в баланс магазина — это честно заработанная валюта.
   */
  addCoins(amount = 0) {
    const gained = int(amount, 0, 999999);
    if (!gained) return this.data;
    this.data.coins = int(this.data.coins + gained);
    this.data.bank = int(this.data.bank + gained);
    this.save();
    return this.data;
  }

  /** Прошлые заслуги: локальный рекорд из настроек становится частью профиля. */
  adoptLegacyRecord(best) {
    const value = int(best, 0, 9999999);
    if (value > this.data.record) {
      this.data.record = value;
      this.data.points = Math.max(this.data.points, value);
      this.save();
    }
  }

  owns(skinId) {
    return this.data.skins.includes(skinId);
  }

  canAfford(price) {
    return this.data.bank >= int(price);
  }

  buy(skinId, price) {
    if (this.owns(skinId)) return { ok: false, reason: "already" };
    const cost = int(price);
    if (this.data.bank < cost) return { ok: false, reason: "funds", missing: cost - this.data.bank };
    this.data.bank -= cost;
    this.data.spent = int(this.data.spent + cost);
    this.data.skins.push(skinId);
    this.data.skin = skinId;
    this.save();
    return { ok: true, skin: skinId };
  }

  select(skinId) {
    if (!this.owns(skinId)) return { ok: false, reason: "locked" };
    this.data.skin = skinId;
    this.save();
    return { ok: true, skin: skinId };
  }

  /** Снимок для онлайн-таблицы: один игрок — одна строка с его итогами. */
  snapshot() {
    return {
      score: this.data.points,
      record: this.data.record,
      distance: this.data.distance,
      coins: this.data.coins,
      chips: this.data.chips,
    };
  }

  resetProgress() {
    this.data = { ...DEFAULT_PROFILE, skin: "classic", skins: ["classic"] };
    this.save();
  }
}
