/**
 * Скины раннера. Всё так же процедурно: скины не добавляют меши, а
 * перекрашивают материалы, из которых Runner уже собран. Поэтому любой
 * скин работает и в меню (живая сцена), и в забеге.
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

/**
 * Поле `palette` задаёт только то, что отличается от классики.
 * `swatch` — цвета для карточки магазина (без WebGL).
 */
export const SKINS = [
  {
    id: "classic",
    name: "Классический",
    price: 0,
    desc: "Штатная куртка Neo-City. Ничего лишнего.",
    palette: {},
    swatch: ["#223054", "#ff2e88", "#4df3ff"],
  },
  {
    id: "toxic",
    name: "Токсик",
    price: 150,
    desc: "Кислотный неон для тех, кто бегает по канализации.",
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
    price: 350,
    desc: "Цвет тревоги. Полиция заметит тебя чуть раньше.",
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
    price: 600,
    desc: "Светлая броня и ледяные подсветки.",
    palette: {
      jacket: 0x8fa8c8,
      jacketDark: 0x5f7898,
      pants: 0x39496a,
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
    price: 900,
    desc: "Янтарные цепи и медные вставки.",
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
    price: 1400,
    desc: "Чёрный костюм, фиолетовая сердцевина.",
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
    price: 2000,
    desc: "Белёсый силуэт, который сложно поймать в прицеле.",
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

export const SKIN_IDS = SKINS.map((s) => s.id);

export function findSkin(id) {
  return SKINS.find((s) => s.id === id) || SKINS[0];
}

/**
 * Перекрашивает раннера в указанный скин. Материалы создаются один раз в
 * конструкторе Runner, поэтому сюда можно сколько угодно возвращаться —
 * переключения стоят две операции над цветом.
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

  runner.skin = skin.id;
}
