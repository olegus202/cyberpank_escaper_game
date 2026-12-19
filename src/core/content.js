/**
 * Контент, который разработчики правят прямо из игры: лист обновлений,
 * кастомные скины и заявки в команду. Объекты хранятся в облаке (узел
 * `content` в Firebase или таблица `content` в Supabase), поэтому правки
 * видны всем игрокам.
 *
 * Здесь же живёт вся защита от «мусора»: ограничения длины, проверка цветов
 * и чисел. Игра доверяет только нормализованным данным. Текст заявок —
 * исключение: длину не режем, чистим только управляющие символы.
 */

import { SKIN_BASE_HEX } from "../graphics/skins.js";
import { ROLE_ADMIN, ROLE_DEVELOPER } from "./roles.js";

/* ------------------------------------------------------------------ */
/*  Цвета                                                              */
/* ------------------------------------------------------------------ */

const HEX_RE = /^#[0-9a-f]{6}$/i;

/** Приводит цвет к `#rrggbb`. Число — это 0xRRGGBB из палитры скина. */
export function normalizeHex(value, fallback = "") {
  if (typeof value === "number" && Number.isFinite(value)) {
    return intToHex(value);
  }
  const raw = String(value ?? "").trim();
  if (HEX_RE.test(raw)) return raw.toLowerCase();
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
  return fallback;
}

/** `#rrggbb` → число для THREE.Color. */
export function hexToInt(value, fallback = 0) {
  const hex = normalizeHex(value, "");
  if (!hex) return fallback;
  return parseInt(hex.slice(1), 16);
}

/** Число (или `#rrggbb`) → `#rrggbb` для палитры магазина. */
export function intToHex(value) {
  if (typeof value === "string") {
    const hex = normalizeHex(value, "");
    if (hex) return hex;
  }
  const n = Math.min(0xffffff, Math.max(0, Math.round(Number(value) || 0)));
  return `#${n.toString(16).padStart(6, "0")}`;
}

/* ------------------------------------------------------------------ */
/*  Лист обновлений                                                    */
/* ------------------------------------------------------------------ */

export const DEFAULT_ITEM_BG = "#04050e";
export const DEFAULT_ITEM_COLOR = "#eaf7ff";
export const DEFAULT_VERSION_BG = "#04100e";
export const DEFAULT_VERSION_COLOR = "#35ffb0";

const MAX_ITEMS = 40;
const MAX_TITLE = 60;
const MAX_TEXT = 400;
const MAX_VERSION_LABEL = 24;
const MAX_VERSION_VALUE = 32;

export const DEFAULT_CHANGELOG = {
  version: {
    label: "Версия",
    value: "1.0.0",
    bg: DEFAULT_VERSION_BG,
    color: DEFAULT_VERSION_COLOR,
  },
  items: [
    {
      title: "Пиксельные дома",
      text: "в панели разработчика появился переключатель «Пиксели» (только до старта забега): вместо обычных домов по бокам улицы встают модели PixelBuilding из models/obj/base с обычной текстурой из textures/base и неоновой подсветкой из textures/lighting, а низкие жёлто-чёрные барьеры меняются на PixelSmallSurfaceBarrier с такими же двумя текстурами.",
    },
    {
      title: "Звук без пропаданий",
      text: "аудиодвижок теперь сам следит за живучестью AudioContext и планировщика музыки: после прерывания, сворачивания вкладки или зависания звукового тракта контекст пересоздаётся, а музыка и активные эффекты возвращаются. Одноразовые узлы освобождаются после окончания, поэтому длинный забег больше не копит нагрузку и не теряет звук. Если внешний трек «Неон-бита» не загрузился или оборвался, автоматически включается встроенная тема.",
    },
    {
      title: "Визуал усилений",
      text: "буст прыжка надевает неоновые ботинки и меняет цвет визора; на спине появляется магнит с волнами притяжения и золотыми искрами; при монетах ×2 через правое плечо висит мешок с деньгами. В главном меню у всех кнопок теперь есть по эмодзи.",
    },
    {
      title: "Доверенное устройство",
      text: "при входе можно включить «Доверять этому устройству» — пароль больше не спрашивается на этом устройстве. В облаке хранится только хэш случайного токена, а не пароль; смена пароля сбрасывает доверие.",
    },
    {
      title: "Неон-бит",
      text: "на поверхности иногда появляется золотой бонус: 15 секунд музыки из public/music/bonus (следующий трек подгружается заранее, поэтому бонус стартует сразу; тихие участки пропускаются), вспышки экрана, наезд камеры, перекраска неона в такт и зеркальный диско-шар на длинной нитке с цветными лучами. Обычная музыка на это время полностью выключается. При подборе — мгновенно +100 монет, прыжок ×2, магнит, монеты ×2 и щит на 3 столкновения; монеты, сбор усилений, прыжки и скольжение не перебивают трек. В канализации и на крышах обычный бонус сбрасывается, чтобы эффект не накладывался на локации. В комплекте уже есть шесть треков CC0; свои кладутся в public/music/bonus.",
    },
    {
      title: "Админ: Неон-бит",
      text: "на паузе в админ-панели — кнопка «✨ Неон-бит» вместо отдельного диско-шара: запускает 15-секундный неон-бит с музыкой из public/music/bonus, шаром, +100 монетами и усилениями в любой локации, включая коллектор и крыши (в коллекторе шар уменьшается под потолок). Обычная музыка на это время полностью выключается. Следующий трек подгружается заранее и стартует сразу с активного момента (startAt или startFraction в tracks.json, по умолчанию 30%); при паузе музыка и таймер ждут возобновления; переходы через портал админ-бонус не сбрасывают.",
    },
    {
      title: "Кибер-полиция",
      text: "после 5000 очков за игроком вылетают перехватчики.",
    },
    {
      title: "Огневые полигоны",
      text: "после 6000 очков на дороге появляются мишени, по которым стреляет полиция.",
    },
    {
      title: "Робокопы",
      text: "после 7000 очков иногда появляются патрули с лазерами.",
    },
    {
      title: "Доп. локации",
      text: "каждые 10000 очков на краю появляется портал: люк в канализацию или подъезд многоэтажного дома во всю ширину дороги. На крышах бегун сразу выбегает из сарая-лестничной клетки вперёд, города по бокам нет, а между площадками — разрывы, бельевые верёвки (концовка 3) и прыжки по гражданским дронам. Препятствия на крышах подсвечены со стороны бегуна: бирюза — прыжок, маджента — подкат. Турелей и стрельбы на крышах нет: патрули с лазерами остаются только на улице. Выход из локации виден заранее: сарай подъезжает вместе с миром, люк в потолке подсвечивается.",
    },
    {
      title: "Отзывы игроков",
      text: "в меню — «Отзывы & заявки»: можно прочитать чужие отзывы и написать свой (хранятся в content/reviews), а также отправить заявку в команду.",
    },
    {
      title: "Модерация",
      text: "отдельная панель «🛡️ Модерация» для olegus202: список игроков, переименование (аккаунт и рекорды переезжают на новое имя, повторный перенос не застревает), предупреждения и баны со своим текстом — игрок увидит их при входе.",
    },
    {
      title: "Квесты",
      text: "ежедневные (3 случайных) и недельные (пн–вс, 3 задания покрупнее) квесты за монеты: ракета, крыша, канализация, очки, прыжки и подкаты. Запуск ракеты засчитывается сразу при старте катсцены, даже если «Да» нажали в прыжке или подкате. Кнопка «🎯 Квесты» в меню, на паузе и после поражения; выполненный квест забирают кнопкой «Собрать!» — после нажатия она становится «Собрано». Набор общий и меняется, когда первый игрок входит в новый день или неделю.",
    },
    {
      title: "Награды за вход",
      text: "серия входов: 60–450 монет за 1–7-й день подряд (всего 1490 за неделю), на восьмой день цикл начинается заново, а пропуск дня сбрасывает серию. Окно открывается после входа в аккаунт, полоса наград всегда видна в «Квестах».",
    },
    {
      title: "Отзыв после поражения",
      text: "на экране конца игры можно сразу оставить отзыв и поделиться ссылкой: на телефоне — Telegram, WhatsApp, ВКонтакте и системное «Поделиться», на компьютере — отзыв и копирование ссылки.",
    },
    {
      title: "Доступ к скинам",
      text: "в редакторе скинов появился параметр «Доступ»: «Все», «Админы» или «Разработчики». Закрытый скин нельзя купить или надеть, пока роль не позволяет; стандартные скины по умолчанию доступны всем.",
    },
    {
      title: "Админ: текущие очки",
      text: "на паузе в админ-панели можно выставить текущий счёт, чтобы сразу проверить события на 5000/6000/7000/10000 очков. У разработчика зачёт определяет галочка «Текущий и следующие забеги идут в зачёт»; у админа с включённой панелью такой забег не идёт в лидерборды и квесты.",
    },
    {
      title: "Буст-прыжок, щит, магнит и «Монеты ×2»",
      text: "временные усиления на трассе.",
    },
    {
      title: "Магазин скинов",
      text: "палитры раннера за монеты, у каждой своя особенность на забег.",
    },
    {
      title: "Лидерборды",
      text: "таблица лидеров с позывным: одна строка на игрока, накопленные очки, отдельный рекорд за забег и сортировка по очкам, дистанции, монетам и чипам.",
    },
    {
      title: "Пароль аккаунта",
      text: "хранится в облаке в виде хэша, спрашивается при входе; сменить можно в настройках.",
    },
    {
      title: "Процедурный город",
      text: "неоновые здания, поезда и погода без внешних ассетов.",
    },
  ].map((item) => ({
    ...item,
    bg: DEFAULT_ITEM_BG,
    color: DEFAULT_ITEM_COLOR,
  })),
};

function cleanText(value, fallback, max) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
  return (text || fallback).slice(0, max);
}

/** Проверка и подстановка значений листа обновлений. */
export function normalizeChangelog(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const version = src.version && typeof src.version === "object" ? src.version : {};

  // Firebase может вернуть массив как объект с числовыми ключами,
  // поэтому плитки читаем через Object.values и из массива, и из объекта.
  const rawItems =
    Array.isArray(src.items) || (src.items && typeof src.items === "object")
      ? Object.values(src.items)
      : src.empty === true
        ? []
        : null;

  const items = rawItems
    ? rawItems.slice(0, MAX_ITEMS).map((item) => {
        const row = item && typeof item === "object" ? item : {};
        return {
          title: cleanText(row.title, "", MAX_TITLE),
          // длинный текст обрезаем, но не теряем переносы строк
          text: String(row.text ?? "")
            .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
            .trim()
            .slice(0, MAX_TEXT),
          bg: normalizeHex(row.bg, DEFAULT_ITEM_BG),
          color: normalizeHex(row.color, DEFAULT_ITEM_COLOR),
        };
      })
    : DEFAULT_CHANGELOG.items.map((item) => ({ ...item }));

  const data = {
    version: {
      label: cleanText(
        version.label,
        DEFAULT_CHANGELOG.version.label,
        MAX_VERSION_LABEL
      ),
      value: cleanText(
        version.value,
        DEFAULT_CHANGELOG.version.value,
        MAX_VERSION_VALUE
      ),
      bg: normalizeHex(version.bg, DEFAULT_CHANGELOG.version.bg),
      color: normalizeHex(version.color, DEFAULT_CHANGELOG.version.color),
    },
    items,
  };
  // Firebase не хранит пустые массивы: флаг не даёт списку откатиться
  // к встроенным плиткам после удаления всех строк.
  if (!items.length) data.empty = true;
  return data;
}

/* ------------------------------------------------------------------ */
/*  Кастомные скины                                                    */
/* ------------------------------------------------------------------ */

const MAX_CUSTOM_SKINS = 20;
const MAX_SKIN_NAME = 20;
const MAX_SKIN_TEXT = 200;
const MAX_SKIN_CODE = 4000;

/** Ключи палитры, которые можно менять в редакторе. */
export const SKIN_PALETTE_KEYS = [
  "jacket",
  "jacketDark",
  "pants",
  "skin",
  "hair",
  "metal",
  "magenta",
  "cyan",
  "violet",
  "visor",
  "sole",
];

export const SKIN_PALETTE_LABELS = {
  jacket: "Куртка",
  jacketDark: "Тень куртки",
  pants: "Штаны",
  skin: "Кожа",
  hair: "Волосы",
  metal: "Металл",
  magenta: "Неон 1",
  cyan: "Неон 2",
  violet: "Неон 3",
  visor: "Визор",
  sole: "Подошва",
};

/**
 * Способности скина — те же числа, что читает applySkinFx() в забеге.
 * Нейтральные значения не меняют базовые правила игры.
 *
 * `group` собирает настройки в понятные блоки редактора, `hint` объясняет
 * покупателю и разработчику, что именно меняет ползунок, а `format`
 * подсказывает, как показать значение (множитель, проценты или очки).
 */
export const SKIN_FX_GROUPS = [
  { id: "power", label: "Усиления" },
  { id: "danger", label: "Полиция и ловушки" },
  { id: "sewer", label: "Доп. локации (канализация и крыши)" },
  { id: "move", label: "Движение" },
];

export const SKIN_FX_DEFS = [
  {
    key: "powerScale",
    label: "Магнит и «Монеты ×2»: длительность",
    min: 0.25,
    max: 5,
    step: 0.05,
    def: 1,
    group: "power",
    format: "scale",
    hint: "×1 — как в классике; больше — усиление держится дольше.",
  },
  {
    key: "boostScale",
    label: "Буст-прыжок: длительность",
    min: 0.25,
    max: 5,
    step: 0.05,
    def: 1,
    group: "power",
    format: "scale",
    hint: "Множитель времени, в течение которого буст даёт двойной прыжок.",
  },
  {
    key: "magnetRangeScale",
    label: "Магнит: радиус сбора",
    min: 0.5,
    max: 3,
    step: 0.05,
    def: 1,
    group: "power",
    format: "scale",
    hint: "Насколько далеко магнит притягивает монеты по линиям и вперёд.",
  },
  {
    key: "shieldGapScale",
    label: "Щиты: интервал появления",
    min: 0.25,
    max: 5,
    step: 0.05,
    def: 1,
    group: "power",
    format: "scale",
    hint: "Меньше единицы — щиты попадаются чаще, больше — реже.",
  },
  {
    key: "policeShift",
    label: "Полиция: сдвиг порога",
    min: -5000,
    max: 5000,
    step: 100,
    def: 0,
    group: "danger",
    format: "points",
    hint: "Минус — полиция появляется раньше, плюс — позже (в очках).",
  },
  {
    key: "hazardShift",
    label: "Полигоны и робокопы: сдвиг",
    min: -5000,
    max: 5000,
    step: 100,
    def: 0,
    group: "danger",
    format: "points",
    hint: "Сдвигает появление огневых полигонов и патрулей робокопов.",
  },
  {
    key: "targetGapScale",
    label: "Мишени: интервал",
    min: 0.25,
    max: 10,
    step: 0.05,
    def: 1,
    group: "danger",
    format: "scale",
    hint: "Больше единицы — огневые полигоны реже, меньше — чаще.",
  },
  {
    key: "targetDodge",
    label: "Шанс промаха выстрелов",
    min: 0,
    max: 1,
    step: 0.05,
    def: 0,
    group: "danger",
    format: "percent",
    hint: "Доля выстрелов мишеней, которые проходят сквозь игрока.",
  },
  {
    key: "sewerStartShift",
    label: "Первая локация: сдвиг",
    min: -4000,
    max: 4000,
    step: 100,
    def: 0,
    group: "sewer",
    format: "points",
    hint: "Минус — портал (люк или дверь) появится раньше, плюс — позже (в очках).",
  },
  {
    key: "transitionGapShift",
    label: "Локации: интервал",
    min: -4000,
    max: 10000,
    step: 250,
    def: 0,
    group: "sewer",
    format: "points",
    hint: "Базовые 10000 очков между переходами. Минус — локации чаще, плюс — реже.",
  },
  {
    key: "sewerShift",
    label: "Локации: длительность",
    min: -4000,
    max: 4000,
    step: 100,
    def: 0,
    group: "sewer",
    format: "points",
    hint: "Минус — канализация и крыши короче, плюс — длиннее.",
  },
  {
    key: "roofChance",
    label: "Шанс крыш",
    min: 0,
    max: 1,
    step: 0.05,
    def: 0.5,
    group: "sewer",
    format: "percent",
    hint: "Вероятность, что портал уведёт на крыши; остальное — канализация.",
  },
  {
    key: "speedScale",
    label: "Скорость бега",
    min: 0.5,
    max: 2,
    step: 0.05,
    def: 1,
    group: "move",
    format: "scale",
    hint: "Множитель скорости трассы: быстрее — опаснее, но и динамичнее.",
  },
  {
    key: "jumpScale",
    label: "Сила прыжка",
    min: 0.6,
    max: 2,
    step: 0.05,
    def: 1,
    group: "move",
    format: "scale",
    hint: "Высота обычного прыжка; на буст-прыжок влияет так же.",
  },
  {
    key: "slideScale",
    label: "Длительность скольжения",
    min: 0.5,
    max: 2,
    step: 0.05,
    def: 1,
    group: "move",
    format: "scale",
    hint: "Как долго игрок остаётся в подкате под висячими препятствиями.",
  },
];

/** Признак нейтрального значения: такой скин играет как классический. */
export function isNeutralFx(def, value) {
  return Math.abs(Number(value) - def.def) < 1e-9;
}

/** Человекочитаемое значение ползунка для редактора скинов. */
export function formatFxValue(def, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (def.format === "percent") {
    return `${Math.round(n * 100)}%`;
  }
  if (def.format === "points") {
    const rounded = Math.round(n);
    if (rounded === 0) return "0 очк.";
    return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)} очк.`;
  }
  const fixed = Math.abs(n - Math.round(n)) < 1e-9 ? n.toFixed(1) : n.toFixed(2);
  return `×${fixed}`;
}

function num(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 1000) / 1000));
}

export function generateSkinId() {
  return `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Нейтральный скин для формы «Новый скин». */
export function defaultSkinDraft() {
  return {
    id: "",
    name: "Новый скин",
    price: 0,
    desc: "",
    perk: "",
    palette: Object.fromEntries(
      SKIN_PALETTE_KEYS.map((key) => [key, hexToInt(SKIN_BASE_HEX[key])])
    ),
    fx: Object.fromEntries(SKIN_FX_DEFS.map((def) => [def.key, def.def])),
    code: "",
  };
}

/**
 * Один кастомный скин. `existingIds` не даёт двум скинам получить один id.
 * Возвращает null, если название не проходит проверку.
 */
export function normalizeCustomSkin(raw, existingIds = new Set()) {
  if (!raw || typeof raw !== "object") return null;

  const name = cleanText(raw.name, "", MAX_SKIN_NAME).trim();
  if (name.length < 2) return null;

  let id = String(raw.id || "").trim().toLowerCase();
  if (!/^custom-[a-z0-9-]{3,24}$/.test(id) || existingIds.has(id)) {
    id = generateSkinId();
    while (existingIds.has(id)) id = generateSkinId();
  }

  const sourcePalette =
    raw.palette && typeof raw.palette === "object" ? raw.palette : {};
  const palette = {};
  for (const key of SKIN_PALETTE_KEYS) {
    palette[key] = hexToInt(
      normalizeHex(sourcePalette[key], SKIN_BASE_HEX[key]),
      hexToInt(SKIN_BASE_HEX[key])
    );
  }

  const sourceFx = raw.fx && typeof raw.fx === "object" ? raw.fx : {};
  const fx = {};
  for (const def of SKIN_FX_DEFS) {
    fx[def.key] = num(sourceFx[def.key], def.min, def.max, def.def);
  }

  return {
    id,
    name,
    price: Math.round(num(raw.price, 0, 999999, 0)),
    desc: cleanText(raw.desc, "Кастомный скин.", MAX_SKIN_TEXT),
    perk: cleanText(raw.perk, "Без особенностей.", MAX_SKIN_TEXT),
    palette,
    swatch: [
      intToHex(palette.jacket),
      intToHex(palette.magenta),
      intToHex(palette.cyan),
    ],
    fx,
    code: String(raw.code ?? "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .slice(0, MAX_SKIN_CODE),
    custom: true,
  };
}

/** Список кастомных скинов из облака. */
export function normalizeCustomSkins(raw) {
  // Firebase может вернуть массив как объект с числовыми ключами
  // ({"0": {...}, "1": {...}}), поэтому принимаем обе формы.
  let source = [];
  if (Array.isArray(raw)) {
    source = raw;
  } else if (raw && typeof raw === "object") {
    if (Array.isArray(raw.skins)) {
      source = raw.skins;
    } else {
      const values = Object.values(raw);
      if (values.every((item) => item && typeof item === "object" && "name" in item)) {
        source = values;
      }
    }
  }

  const seen = new Set();
  const list = [];
  for (const item of source) {
    const skin = normalizeCustomSkin(item, seen);
    if (!skin) continue;
    seen.add(skin.id);
    list.push(skin);
    if (list.length >= MAX_CUSTOM_SKINS) break;
  }
  return list;
}

/* ------------------------------------------------------------------ */
/*  Доступ к скинам                                                    */
/* ------------------------------------------------------------------ */

/** Допустимые значения доступа. `all` — скин видят все игроки. */
export const SKIN_ACCESS_VALUES = ["all", "admin", "developer"];

export const SKIN_ACCESS_LABELS = {
  all: "Все",
  admin: "Админы",
  developer: "Разработчики",
};

export function normalizeSkinAccess(value) {
  const clean = String(value ?? "")
    .trim()
    .toLowerCase();
  return SKIN_ACCESS_VALUES.includes(clean) ? clean : "all";
}

/**
 * `content/skin-access` — карта `{ skinId: "admin" | "developer" }` для
 * базовых и кастомных скинов. Значение «Все» не хранится, чтобы объект не
 * разрастался: отсутствие ключа и означает общий доступ.
 */
export function normalizeSkinAccessMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    const id = String(key || "")
      .trim()
      .toLowerCase()
      .slice(0, 48);
    if (!/^[a-z0-9-]{2,48}$/.test(id)) continue;
    const access = normalizeSkinAccess(value);
    if (access !== "all") out[id] = access;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/*  Заявки в команду                                                   */
/* ------------------------------------------------------------------ */

const MAX_APPLICATIONS = 200;
const MAX_APPLICATION_NAME = 40;

export function generateApplicationId() {
  return `rq-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function cleanNickname(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_APPLICATION_NAME);
}

/**
 * Заявки на ранг. Текст заявки намеренно не обрезается: игрок пишет
 * столько, сколько нужно. Ограничение — только на число строк (200),
 * чтобы облако не разрослось до бесконечности.
 *
 * Firebase может вернуть массив как объект с числовыми ключами, поэтому
 * принимаем и массив, и объект. Заявки без ранга или без ника отбрасываем.
 */
export function normalizeApplications(raw) {
  let source = [];
  if (Array.isArray(raw)) {
    source = raw;
  } else if (raw && typeof raw === "object") {
    source = Array.isArray(raw.items) ? raw.items : Object.values(raw);
  }

  const seen = new Set();
  const list = [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const role =
      item.role === ROLE_DEVELOPER
        ? ROLE_DEVELOPER
        : item.role === ROLE_ADMIN
          ? ROLE_ADMIN
          : "";
    if (!role) continue;
    const name = cleanNickname(item.name);
    if (!name) continue;
    const player = String(item.player || name)
      .toLowerCase()
      .replace(/[.$#[\]/]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!player) continue;

    let id = String(item.id || "")
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 40);
    if (!id || seen.has(id)) {
      id = generateApplicationId();
      while (seen.has(id)) id = generateApplicationId();
    }
    seen.add(id);

    list.push({
      id,
      player,
      name,
      role,
      // управляющие символы убираем, но переносы строк и длину сохраняем
      text: String(item.text ?? "")
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
        .trim(),
      ts: Math.max(0, Math.round(Number(item.ts) || 0)),
    });
  }

  // новые заявки сверху; лимит — на количество строк, а не на символы
  list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return list.slice(0, MAX_APPLICATIONS);
}

/* ------------------------------------------------------------------ */
/*  Отзывы                                                             */
/* ------------------------------------------------------------------ */

const MAX_REVIEWS = 300;
const MAX_REVIEW_TEXT = 4000;

export function generateReviewId() {
  return `rv-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Отзывы лежат в `content/reviews` списком (Firebase может вернуть объект
 * с числовыми ключами). Новые — сверху, пустые и без ника отбрасываем.
 */
export function normalizeReviews(raw) {
  let source = [];
  if (Array.isArray(raw)) {
    source = raw;
  } else if (raw && typeof raw === "object") {
    source = Array.isArray(raw.items) ? raw.items : Object.values(raw);
  }

  const seen = new Set();
  const list = [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const name = cleanNickname(item.name);
    if (!name) continue;
    const text = String(item.text ?? "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .trim()
      .slice(0, MAX_REVIEW_TEXT);
    if (!text) continue;
    const player = String(item.player || name)
      .toLowerCase()
      .replace(/[.$#[\]/]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    let id = String(item.id || "")
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 48);
    if (!id || seen.has(id)) {
      id = generateReviewId();
      while (seen.has(id)) id = generateReviewId();
    }
    seen.add(id);
    list.push({
      id,
      player,
      name,
      text,
      ts: Math.max(0, Math.round(Number(item.ts) || 0)),
    });
  }

  list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return list.slice(0, MAX_REVIEWS);
}

/* ------------------------------------------------------------------ */
/*  Модерация: переименования, предупреждения, баны                    */
/* ------------------------------------------------------------------ */

const MAX_MOD_TEXT = 4000;

function cleanPlayerKey(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/[<>"'`\\]/g, "")
    .replace(/[.$#[\]/]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

/**
 * `content/moderation` = { players: { key: { warning, ban } }, renames: { key: { name, ts } } }.
 * Карта читается клиентом игрока: предупреждение показывается один раз,
 * бан блокирует запуск, переименование подхватывается автоматически.
 */
export function normalizeModeration(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const players = {};
  const sourcePlayers = src.players && typeof src.players === "object" ? src.players : {};
  for (const [key, row] of Object.entries(sourcePlayers)) {
    const id = cleanPlayerKey(key);
    if (!id || !row || typeof row !== "object") continue;
    const entry = {};
    if (row.warning && typeof row.warning === "object") {
      const text = String(row.warning.text || "").trim().slice(0, MAX_MOD_TEXT);
      if (text) {
        entry.warning = {
          id: String(row.warning.id || `w-${row.warning.ts || Date.now()}`).slice(0, 48),
          text,
          ts: Math.max(0, Math.round(Number(row.warning.ts) || 0)),
        };
      }
    }
    if (row.ban && typeof row.ban === "object") {
      const text = String(row.ban.text || "").trim().slice(0, MAX_MOD_TEXT);
      if (text) {
        entry.ban = {
          text,
          ts: Math.max(0, Math.round(Number(row.ban.ts) || 0)),
          by: cleanPlayerKey(row.ban.by || ""),
        };
      }
    }
    if (row.note) entry.note = String(row.note).trim().slice(0, MAX_MOD_TEXT);
    if (Object.keys(entry).length) players[id] = entry;
  }

  const renames = {};
  const srcRenames = src.renames && typeof src.renames === "object" ? src.renames : {};
  for (const [key, row] of Object.entries(srcRenames)) {
    const id = cleanPlayerKey(key);
    if (!id || !row || typeof row !== "object") continue;
    const name = cleanNickname(row.name);
    if (!name) continue;
    renames[id] = { name, ts: Math.max(0, Math.round(Number(row.ts) || 0)) };
  }
  return { players, renames };
}
