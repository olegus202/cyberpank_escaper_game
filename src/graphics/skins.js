/**
 * Скины раннера. Всё так же процедурно: скины не добавляют меши, а
 * перекрашивают материалы, из которых Runner уже собран. Поэтому любой
 * скин работает и в живой сцене меню, и в забеге.
 *
 * У каждого скина есть `fx` — игровая особенность, и `perk` — как она
 * описана покупателю в магазине. Числа из `fx` читаёт applySkinFx().
 */

const BASE = {
  jacket: 0x223054,
  jacketDark: 0x131a30,
  pants: 0x1b2140,
  skin: 0xdfae8a,
  hair: 0x302843,
  metal: 0x2b3554,
  magenta: 0xff2e88,
  cyan: 0x4df3ff,
  violet: 0x8b5cff,
  visor: 0x7af8ff,
  sole: 0x35ffd0,
};

/** Те же цвета в виде `#rrggbb` — для редактора кастомных скинов. */
export const SKIN_BASE_HEX = {
  jacket: "#223054",
  jacketDark: "#131a30",
  pants: "#1b2140",
  skin: "#dfae8a",
  hair: "#302843",
  metal: "#2b3554",
  magenta: "#ff2e88",
  cyan: "#4df3ff",
  violet: "#8b5cff",
  visor: "#7af8ff",
  sole: "#35ffd0",
};

/**
 * `palette` задаёт только то, что отличается от классики.
 * `swatch` — цвета для карточки магазина (без WebGL).
 *
 * Поля `fx`:
 *   powerScale     — множитель длительности «Магнита» и «Монет ×2»
 *   boostScale     — множитель длительности буста прыжка
 *   policeShift    — смещение порога кибер-полиции в очках
 *   shieldGapScale — множитель интервала между щитами (меньше = чаще)
 *   hazardShift    — смещение порогов огневых полигонов и патрулей робокопов
 *   sewerStartShift — смещение первой доп. локации в очках
 *   transitionGapShift — сдвиг интервала между переходами (база 10000)
 *   sewerShift     — смещение длительности канализации и крыш в очках
 *   roofChance     — вероятность крыш вместо канализации (0..1)
 */
const BASE_SKINS = [
  {
    id: "classic",
    name: "Классический",
    price: 0,
    desc: "Штатная куртка Neo-City. Ничего лишнего.",
    perk: "Без особенностей: честный забег на базовых правилах.",
    fx: {},
    palette: {},
    swatch: ["#223054", "#ff2e88", "#4df3ff"],
  },
  {
    id: "toxic",
    name: "Токсик",
    price: 1500,
    desc: "Кислотный неон для тех, кто бегает по канализации.",
    perk: "«Магнит» и «Монеты ×2» длятся на 25% дольше.",
    fx: { powerScale: 1.25 },
    palette: {
      jacket: 0x1c2a18,
      jacketDark: 0x0f1a0e,
      pants: 0x16230f,
      hair: 0x2b3320,
      metal: 0x27351f,
      magenta: 0x9dff3a,
      cyan: 0x5cffb0,
      violet: 0xb6ff2e,
      visor: 0xa9ff4d,
      sole: 0x7dff2e,
    },
    swatch: ["#1c2a18", "#9dff3a", "#5cffb0"],
  },
  {
    id: "crimson",
    name: "Багровый",
    price: 3000,
    desc: "Цвет тревоги: полиция замечает тебя раньше.",
    perk: "Полиция выдвигается на 1000 очков раньше, зато щиты попадаются примерно на треть чаще.",
    fx: { policeShift: -1000, shieldGapScale: 0.7 },
    palette: {
      jacket: 0x3a1220,
      jacketDark: 0x220a12,
      pants: 0x2a0d16,
      hair: 0x1a0a10,
      metal: 0x3a1a1a,
      magenta: 0xff2b2b,
      cyan: 0xff6a3d,
      violet: 0xff2e6a,
      visor: 0xff8a5c,
      sole: 0xff3344,
    },
    swatch: ["#3a1220", "#ff2b2b", "#ff6a3d"],
  },
  {
    id: "frost",
    name: "Иней",
    price: 5000,
    desc: "Светлая броня и ледяные подсветки.",
    perk: "Буст прыжка держится на 30% дольше — легче перелетать поезда и патрули.",
    fx: { boostScale: 1.3 },
    palette: {
      jacket: 0x8fa8c8,
      jacketDark: 0x5f7898,
      pants: 0x39466a,
      hair: 0xdceaf6,
      metal: 0x9fb4cc,
      skin: 0xe6c9ab,
      magenta: 0x7adfff,
      cyan: 0xe8faff,
      violet: 0x9fc8ff,
      visor: 0xd8f6ff,
      sole: 0x8ef0ff,
    },
    swatch: ["#8fa8c8", "#7adfff", "#e8faff"],
  },
  {
    id: "solar",
    name: "Соларис",
    price: 8000,
    desc: "Янтарные цепи и медные вставки.",
    perk: "Огневые полигоны и патрули робокопов начинаются на 1000 очков позже.",
    fx: { hazardShift: 1000 },
    palette: {
      jacket: 0x3a2a10,
      jacketDark: 0x241808,
      pants: 0x2e200c,
      hair: 0x241a08,
      metal: 0x8a5a22,
      magenta: 0xffb02e,
      cyan: 0xffe066,
      violet: 0xff7a1a,
      visor: 0xffd27a,
      sole: 0xffa64d,
    },
    swatch: ["#3a2a10", "#ffb02e", "#ff7a1a"],
  },
  {
    id: "void",
    name: "Пустота",
    price: 11000,
    desc: "Чёрный костюм с фиолетовой сердцевиной.",
    perk: "Доп. локации короче на 500 очков: коллектор и крыши заканчиваются быстрее.",
    fx: { sewerShift: -500 },
    palette: {
      jacket: 0x0a0a12,
      jacketDark: 0x05050a,
      pants: 0x08080f,
      hair: 0x05050a,
      metal: 0x141424,
      skin: 0xb9a08c,
      magenta: 0x6a2bd8,
      cyan: 0x2a1a5e,
      violet: 0x8b5cff,
      visor: 0x5a2bd8,
      sole: 0x3a1a7e,
    },
    swatch: ["#0a0a12", "#6a2bd8", "#8b5cff"],
  },
  {
    id: "ghost",
    name: "Призрак",
    price: 15000,
    desc: "Белёсый силуэт, который сложно поймать в прицеле.",
    perk: "Полиция выдвигается на 500 очков позже, мишени появляются вдвое реже, а 25% выстрелов проходят сквозь вас.",
    fx: { policeShift: 500, targetGapScale: 2, targetDodge: 0.25 },
    palette: {
      jacket: 0xb8c8d8,
      jacketDark: 0x7a8aa8,
      pants: 0x8fa0bb,
      hair: 0xeaf4ff,
      metal: 0xd6e4f2,
      skin: 0xf0e6dd,
      magenta: 0xd8f0ff,
      cyan: 0xffffff,
      violet: 0xcfe4ff,
      visor: 0xffffff,
      sole: 0xdff6ff,
    },
    swatch: ["#b8c8d8", "#e6f2ff", "#ffffff"],
  },
];

/**
 * Живой реестр: базовые скины плюс кастомные, которые приходят из облака.
 * Массивы намеренно мутируются на месте — их импортируют другие модули.
 */
export const SKINS = BASE_SKINS.slice();
export const SKIN_IDS = SKINS.map((s) => s.id);

let customSkins = [];

/** Подменяет список кастомных скинов (после загрузки/сохранения в облаке). */
export function setCustomSkins(list) {
  customSkins = Array.isArray(list) ? list.slice() : [];
  SKINS.length = 0;
  SKINS.push(...BASE_SKINS, ...customSkins);
  SKIN_IDS.length = 0;
  SKIN_IDS.push(...SKINS.map((s) => s.id));
}

export function getCustomSkins() {
  return customSkins.slice();
}

export function isBaseSkin(id) {
  return BASE_SKINS.some((s) => s.id === id);
}

export function isKnownSkin(id) {
  return SKINS.some((s) => s.id === id);
}

export function findSkin(id) {
  return SKINS.find((s) => s.id === id) || SKINS[0];
}

/**
 * Перекрашивает раннера в указанный скин. Материалы создаются один раз в
 * конструкторе Runner, поэтому сюда можно возвращаться сколько угодно раз:
 * переключение стоит несколько операций над цветом.
 */
export function applySkin(runner, id) {
  if (!runner || !runner.materials) return;
  const skin = findSkin(id);
  const palette = { ...BASE, ...skin.palette };
  const m = runner.materials;

  m.jacket.color.setHex(palette.jacket);
  m.jacketDark.color.setHex(palette.jacketDark);
  m.pants.color.setHex(palette.pants);
  m.skin.color.setHex(palette.skin);
  m.hair.color.setHex(palette.hair);
  m.metal.color.setHex(palette.metal);

  m.magenta.emissive.setHex(palette.magenta);
  m.cyan.emissive.setHex(palette.cyan);
  m.violet.emissive.setHex(palette.violet);
  m.visor.emissive.setHex(palette.visor);
  m.sole.emissive.setHex(palette.sole);

  // Буст временно перекрашивает визор и подошву. Запоминаем цвет скина,
  // чтобы после окончания эффекта вернуть именно его.
  runner.visorBaseColor = palette.visor;
  runner.soleBaseColor = palette.sole;

  runner.skin = skin.id;
}
