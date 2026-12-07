import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

import { Settings } from "./core/settings.js";
import { AudioEngine } from "./core/audio.js";
import { Input } from "./core/input.js";
import { clamp, formatNumber } from "./core/utils.js";
import {
  Leaderboard,
  getName,
  setName,
  sanitizeName,
  isValidName,
  rankOf,
  sortLabel,
  SORTS,
} from "./core/leaderboard.js";
import { Profile } from "./core/profile.js";
import { SKINS, SKIN_IDS, applySkin, findSkin } from "./graphics/skins.js";
import { createNeonEnvironment } from "./graphics/environment.js";
import { CyberFXShader } from "./graphics/fx.js";
import { MenuScene } from "./game/menuScene.js";
import { GameScene, CHOICE_SCORE } from "./game/gameScene.js";

const QUALITY_LABELS = { low: "низкое", medium: "среднее", high: "высокое" };

export class App {
  constructor() {
    this.settings = new Settings();
    this.audio = new AudioEngine(this.settings);
    this.leaderboard = new Leaderboard();
    this.profile = new Profile(SKIN_IDS);
    // прошлые заслуги: локальный рекорд становится частью профиля,
    // иначе первая же отправка «забыла» бы всё, что было сыграно раньше
    this.profile.adoptLegacyRecord(this.settings.getBest());
    this.sortField = SORTS.some((s) => s.id === this.settings.get("recordsSort"))
      ? this.settings.get("recordsSort")
      : "score";

    this.canvas = document.getElementById("scene");
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: "high-performance",
      stencil: false,
    });
    this.renderer.setClearColor(0x04030b, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.environment = createNeonEnvironment(this.renderer);

    this.menu = new MenuScene(this);
    this.game = new GameScene(this);
    this.active = this.menu;
    this.state = "menu";
    this.time = 0;
    this.frames = 0;
    this.transitioning = false;
    this.hintTimer = null;

    this.clock = new THREE.Clock();
    this.lastTime = performance.now();
    this.lastScore = -1;
    this.lastCoins = -1;
    this.lastDistance = -1;
    this.nameModal = null;
    this.recordsToken = 0;

    this.cacheDom();
    this.bindUI();
    this.applyQuality();
    this.applySkins();
    this.syncSettingsUI();
    this.updateBestUI();
    this.syncPlayerName();
    this.syncProfileUI();
    this.showScreens(["menu"]);
    this.onResize();
    this.setupInput();
    this.setupAudioUnlock();
    this.scheduleNamePrompt();

    this.game.onGameOver = (stats, type) => this.handleGameOver(stats, type);

    window.addEventListener("resize", () => this.onResize());
    // шрифты подгружаются позже и меняют высоту текста в меню
    if (document.fonts?.ready?.then) {
      document.fonts.ready.then(() => this.syncScreenScroll()).catch(() => {});
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "playing") this.pause();
    });

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  /* ================================================================ */
  cacheDom() {
    this.dom = {
      screens: Array.from(document.querySelectorAll(".screen")),
      menuScreen: document.getElementById("screen-menu"),
      hudScore: document.getElementById("hud-score"),
      hudDist: document.getElementById("hud-dist"),
      hudCoins: document.getElementById("hud-coins"),
      speedbar: document.getElementById("speedbar"),
      hudHint: document.getElementById("hud-hint"),
      hudBoost: document.getElementById("hud-boost"),
      boostBar: document.getElementById("boost-bar"),
      hudMagnet: document.getElementById("hud-magnet"),
      magnetBar: document.getElementById("magnet-bar"),
      hudDouble: document.getElementById("hud-double"),
      doubleBar: document.getElementById("double-bar"),
      hudShield: document.getElementById("hud-shield"),
      hudPolice: document.getElementById("hud-police"),
      hudScreen: document.getElementById("screen-hud"),
      fade: document.getElementById("fade"),
      nukeFlash: document.getElementById("nuke-flash"),
      loading: document.getElementById("loading"),
      music: document.getElementById("set-music"),
      outMusic: document.getElementById("out-music"),
      sfx: document.getElementById("set-sfx"),
      outSfx: document.getElementById("out-sfx"),
      shadows: document.getElementById("set-shadows"),
      shake: document.getElementById("set-shake"),
      qualityButtons: document.querySelectorAll("#seg-quality button"),
      toast: document.getElementById("toast-global"),
      overScore: document.getElementById("over-score"),
      overDist: document.getElementById("over-dist"),
      overCoins: document.getElementById("over-coins"),
      overBest: document.getElementById("over-best"),
      overKicker: document.getElementById("over-kicker"),
      overTitle: document.getElementById("over-title"),
      overNote: document.getElementById("over-note"),
      overPanel: document.querySelector(".over-panel"),
      choiceScore: document.getElementById("choice-score"),
      newRecord: document.getElementById("new-record"),
      overOnline: document.getElementById("over-online"),
      overOnlineText: document.getElementById("over-online-text"),
      recordsStatus: document.getElementById("records-status"),
      recordsList: document.getElementById("records-list"),
      recordsSortButtons: Array.from(
        document.querySelectorAll('[data-action="sort-records"]')
      ),
      mePoints: document.getElementById("me-points"),
      meDistance: document.getElementById("me-distance"),
      meCoins: document.getElementById("me-coins"),
      meChips: document.getElementById("me-chips"),
      meRank: document.getElementById("me-rank"),
      shopGrid: document.getElementById("shop-grid"),
      shopBank: document.getElementById("shop-bank"),
      shopTotal: document.getElementById("shop-total"),
      shopSpent: document.getElementById("shop-spent"),
      coinBadges: Array.from(document.querySelectorAll("[data-coins-bank]")),
      coinTotals: Array.from(document.querySelectorAll("[data-coins-total]")),
      pointsTotals: Array.from(document.querySelectorAll("[data-points-total]")),
      nameModal: document.getElementById("name-modal"),
      nameInput: document.getElementById("name-input"),
      nameCount: document.getElementById("name-count"),
      nameError: document.getElementById("name-error"),
      nameSave: document.getElementById("name-save"),
      nameCancel: document.getElementById("name-cancel"),
    };

    // hit flash element
    const flash = document.createElement("div");
    flash.id = "hit-flash";
    document.body.appendChild(flash);
    this.dom.hitFlash = flash;
    this.toastTimer = null;
  }

  /* ================================================================ */
  setupInput() {
    this.input = new Input(this.canvas, {
      left: () => this.handleAction("left"),
      right: () => this.handleAction("right"),
      jump: () => {
        if (this.nameModal) return;
        if (this.state === "menu") {
          this.startGame();
        } else {
          this.handleAction("jump");
        }
      },
      slide: () => this.handleAction("slide"),
      pause: () => this.handlePauseKey(),
      confirm: () => this.handleConfirm(),
      tap: () => {},
    });
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  setupAudioUnlock() {
    // Keep these listeners: if the OS/browser suspends the audio context
    // later (phone call, audio-focus change, long idle), the next tap or key
    // press wakes the soundtrack again.
    const unlock = () => {
      this.audio.resume();
      if (!this.audio.musicOn) this.audio.startMusic();
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
  }

  /* ================================================================ */
  bindUI() {
    document.getElementById("ui").addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.dataset.action;
      this.audio.sfx("click");
      this.handleUIAction(action, button);
    });

    this.dom.music.addEventListener("input", () => {
      const value = Number(this.dom.music.value) / 100;
      this.settings.set("music", value);
      this.dom.outMusic.textContent = this.dom.music.value;
      this.audio.applyVolumes();
    });

    this.dom.sfx.addEventListener("input", () => {
      const value = Number(this.dom.sfx.value) / 100;
      this.settings.set("sfx", value);
      this.dom.outSfx.textContent = this.dom.sfx.value;
      this.audio.applyVolumes();
      if (value > 0) this.audio.sfx("coin");
    });

    this.dom.shadows.addEventListener("change", () => {
      this.settings.set("shadows", this.dom.shadows.checked);
      this.applyQuality();
      this.toast(this.dom.shadows.checked ? "Динамические тени включены" : "Динамические тени отключены");
    });

    this.dom.shake.addEventListener("change", () => {
      this.settings.set("shake", this.dom.shake.checked);
      this.toast(this.dom.shake.checked ? "Тряска камеры включена" : "Тряска камеры отключена");
    });

    this.dom.qualityButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const quality = button.dataset.quality;
        this.settings.set("quality", quality);
        this.syncQualityButtons();
        this.applyQuality();
        this.audio.sfx("click");
        this.toast(`Качество графики: ${QUALITY_LABELS[quality]}`);
      });
    });

    // --- имя игрока ---
    this.dom.nameInput.addEventListener("input", () => this.updateNameForm());
    this.dom.nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.saveName();
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (!this.nameModal?.required) this.closeNameModal();
      }
    });
    this.dom.nameModal.addEventListener("click", (event) => {
      if (event.target === this.dom.nameModal && !this.nameModal?.required) {
        this.closeNameModal();
      }
    });
  }

  handleUIAction(action, button = null) {
    switch (action) {
      case "play":
        this.startGame();
        break;
      case "settings":
        this.state = "settings";
        this.showScreens(["settings"]);
        break;
      case "records":
        this.openRecords();
        break;
      case "shop":
        this.openShop();
        break;
      case "buy-skin":
        if (button?.dataset.skin) this.buySkin(button.dataset.skin);
        break;
      case "select-skin":
        if (button?.dataset.skin) this.selectSkin(button.dataset.skin);
        break;
      case "sort-records":
        if (button?.dataset.sort) this.setRecordsSort(button.dataset.sort);
        break;
      case "changelog":
        this.openChangelog();
        break;
      case "refresh-records":
        this.loadRecords();
        break;
      case "rename":
        this.openNameModal(false);
        break;
      case "save-name":
        this.saveName();
        break;
      case "close-name":
        if (!this.nameModal?.required) this.closeNameModal();
        break;
      case "back-menu":
        this.audio.setDucked(false);
        this.state = "menu";
        this.showScreens(["menu"]);
        this.updateBestUI();
        this.syncProfileUI();
        break;
      case "pause":
        this.pause();
        break;
      case "resume":
        this.resume();
        break;
      case "nuke":
        this.chooseNuke();
        break;
      case "decline-nuke":
        this.chooseContinue();
        break;
      case "restart":
        this.restart();
        break;
      case "to-menu":
        this.toMenu();
        break;
      case "reset-best":
        this.settings.resetBest();
        this.updateBestUI();
        this.toast("Личный рекорд сброшен");
        break;
      default:
        break;
    }
  }

  /* ================================================================ */
  handleAction(action) {
    if (this.state !== "playing" || this.nameModal) return;
    this.game.action(action);
  }

  handlePauseKey() {
    if (this.nameModal) {
      if (!this.nameModal.required) this.closeNameModal();
      return;
    }
    if (this.state === "choice") {
      this.chooseContinue();
      return;
    }
    if (this.state === "ending") return;
    if (this.state === "playing") this.pause();
    else if (this.state === "paused") this.resume();
    else if (this.isMenuScreen()) {
      this.state = "menu";
      this.showScreens(["menu"]);
    } else if (this.state === "gameover") {
      this.toMenu();
    }
  }

  /** Экраны, которые открываются из меню и возвращаются в него по Esc/Enter. */
  isMenuScreen() {
    return (
      this.state === "settings" ||
      this.state === "records" ||
      this.state === "changelog" ||
      this.state === "shop"
    );
  }

  handleConfirm() {
    if (this.nameModal) return;
    if (this.state === "choice" || this.state === "ending") return;
    if (this.state === "menu") this.startGame();
    else if (this.state === "paused") this.resume();
    else if (this.state === "gameover") this.restart();
    else if (this.isMenuScreen()) {
      this.state = "menu";
      this.showScreens(["menu"]);
    }
  }

  /* ================================================================ */
  transition(fn) {
    if (this.transitioning) return;
    this.transitioning = true;
    this.dom.fade.classList.add("on");
    window.setTimeout(() => {
      fn();
      window.setTimeout(() => {
        this.dom.fade.classList.remove("on");
        this.transitioning = false;
      }, 70);
    }, 300);
  }

  /**
   * Игрок должен понимать, почему полиция пришла раньше или буст держится
   * дольше: особенность скина объявляется в начале забега.
   */
  showSkinPerk() {
    const skin = findSkin(this.profile.get("skin"));
    if (!skin || !Object.keys(skin.fx || {}).length) return;
    window.setTimeout(() => {
      if (this.state === "playing") this.toast(`Скин «${skin.name}»: ${skin.perk}`);
    }, 2600);
  }

  startGame() {
    if (this.transitioning) return;
    if (!getName()) {
      this.openNameModal(true, () => this.startGame());
      return;
    }
    this.audio.resume();
    if (!this.audio.musicOn) this.audio.startMusic();
    this.transition(() => {
      this.active = this.game;
      this.game.reset();
      this.state = "playing";
      this.showScreens(["hud"]);
      this.resetHudCache();
      this.showHint();
      this.showSkinPerk();
      this.audio.setDucked(false);
      this.audio.sfx("start");
    });
  }

  restart() {
    if (this.state === "playing" || this.state === "paused" || this.state === "gameover") {
      this.transition(() => {
        this.active = this.game;
        this.game.reset();
        this.state = "playing";
        this.showScreens(["hud"]);
        this.resetHudCache();
        this.showHint();
        this.showSkinPerk();
        this.audio.setDucked(false);
        this.audio.sfx("start");
      });
    }
  }

  pause() {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.showScreens(["hud", "pause"]);
    this.audio.setDucked(true);
    this.audio.sfx("click");
  }

  resume() {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.showScreens(["hud"]);
    this.audio.setDucked(false);
    this.audio.sfx("click");
  }

  /* ---------------------------------------------------------------- */
  /*  Развилка на 3000 очков                                          */
  /* ---------------------------------------------------------------- */

  showEndingChoice(stats) {
    if (this.state !== "playing") return;
    this.state = "choice";
    // на панели всегда ровно 3000 — тот самый порог развилки, а не фактический
    // счёт кадра (он мог быть 3004 только что набранным очком)
    this.dom.choiceScore.textContent = formatNumber(CHOICE_SCORE);
    this.showScreens(["hud", "choice"]);
    this.audio.setDucked(true);
    this.audio.sfx("alarm");
  }

  chooseContinue() {
    if (this.state !== "choice") return;
    this.state = "playing";
    this.showScreens(["hud"]);
    this.audio.setDucked(false);
    this.audio.sfx("click");
    this.toast("Протокол отменён · на 5000 выедет полиция");
  }

  chooseNuke() {
    if (this.state !== "choice") return;
    this.state = "ending";
    this.showScreens(["hud"]);
    this.audio.setDucked(true);
    this.game.startNuke();
  }

  onNukeImpact() {
    const el = this.dom.nukeFlash;
    el.classList.remove("on");
    void el.offsetWidth;
    el.classList.add("on");
    this.audio.sfx("nuke");
  }

  onPoliceStart() {
    this.dom.hudPolice.hidden = false;
    this.dom.hudScreen.classList.add("police");
    this.toast("КИБЕР-ПОЛИЦИЯ ВЫЕХАЛА НА ОХОТУ");
    this.audio.sfx("siren");
  }

  onTargetsStart() {
    this.toast("ОГНЕВОЙ ПОЛИГОН · ПОЛИЦИЯ БЬЁТ НА ТВОЕЙ ВЫСОТЕ");
  }

  onRobocopsStart() {
    this.toast("РОБОКОПЫ · ПРОСКОЛЬЗНИ ПОД ЛАЗЕРОМ ИЛИ СМЕНИ ЛИНИЮ");
  }

  onSewerStart() {
    this.dom.hudPolice.hidden = true;
    this.dom.hudScreen.classList.remove("police");
    this.toast("СХОД В КАНАЛИЗАЦИЮ · ПОЛИЦИЯ ПОТЕРЯЛА ТЕБЯ");
  }

  onSewerEnd() {
    this.toast("ТЫ ВЫБРАЛСЯ ИЗ КАНАЛИЗАЦИИ · ПОЛИЦИЯ ВЕРНЁТСЯ");
  }

  toMenu() {
    this.transition(() => {
      this.active = this.menu;
      this.state = "menu";
      this.showScreens(["menu"]);
      this.dom.hudPolice.hidden = true;
      this.updateBestUI();
      this.syncProfileUI();
      this.audio.setDucked(false);
    });
  }

  handleGameOver(stats, type = "crash") {
    if (this.state !== "playing" && this.state !== "ending") return;
    const isRecord = this.settings.submitScore(stats.score);
    this.state = "gameover";
    this.showScreens(["hud", "gameover"]);
    this.dom.hudBoost.hidden = true;
    this.dom.hudMagnet.hidden = true;
    this.dom.hudDouble.hidden = true;
    this.dom.hudShield.hidden = true;
    this.dom.hudPolice.hidden = true;
    this.dom.hudScreen.classList.remove("police");

    const panel = this.dom.overPanel;
    panel.classList.toggle("nuke", type === "nuke");
    panel.classList.toggle("police", type === "police");

    if (type === "nuke") {
      this.dom.overKicker.textContent = "PROTOCOL-7 // ENDING 02 OF 02";
      this.dom.overTitle.textContent = "ЯДЕРНЫЙ УДАР";
      this.dom.overNote.textContent = "Ты нажал кнопку. Сектор стёрт с карты — и ты вместе с ним.";
    } else if (type === "police") {
      this.dom.overKicker.textContent = "CYBER POLICE // ENDING 01 OF 02";
      this.dom.overTitle.textContent = "ПОЛИЦИЯ СХВАТИЛА";
      this.dom.overNote.textContent = "Патруль настиг тебя после 5000 очков. Погоня окончена.";
    } else if (type === "ditch") {
      this.dom.overKicker.textContent = "SEWER FAILURE // RUN TERMINATED";
      this.dom.overTitle.textContent = "УПАЛ В КАНАЛИЗАЦИЮ";
      this.dom.overNote.textContent = "Ров с водой оказался глубже, чем казалось. Щит от падения не спасает.";
    } else {
      this.dom.overKicker.textContent = "CONNECTION LOST // ENDING 01 OF 02";
      this.dom.overTitle.textContent = "ТЕБЯ ПОЙМАЛИ";
      this.dom.overNote.textContent = "Ты врезался на скорости. Система забрала тебя.";
    }

    this.dom.overScore.textContent = formatNumber(stats.score);
    this.dom.overDist.textContent = formatNumber(stats.distance);
    this.dom.overCoins.textContent = formatNumber(stats.coins);
    this.dom.overBest.textContent = formatNumber(this.settings.getBest());
    this.dom.newRecord.classList.toggle("show", isRecord && stats.score > 0);
    this.updateBestUI();

    if (isRecord && stats.score > 0) {
      this.audio.sfx("record");
    }

    this.dom.overOnline.hidden = true;
    this.dom.overOnline.className = "over-online";

    // монеты забега падают в аккаунт: они копятся, тратятся в магазине
    // и именно они уходят в колонку «Монеты» онлайн-таблицы
    this.profile.addRun({
      score: stats.score,
      coins: stats.coins,
      distance: stats.distance,
      chips: stats.coins,
    });
    this.syncProfileUI();
    this.submitRun(stats);
    this.syncScreenScroll();
  }

  /* ================================================================ */
  /*  Онлайн-рекорды                                                   */
  /* ================================================================ */

  async submitRun(stats) {
    const box = this.dom.overOnline;
    const text = this.dom.overOnlineText;
    if (stats.score <= 0) {
      box.hidden = true;
      return;
    }

    const enabled = this.leaderboard.enabled;
    if (enabled) {
      box.hidden = false;
      box.className = "over-online";
      text.textContent = "Отправка результата…";
    }

    // в сеть уходят итоги аккаунта, а не один забег: локальные рекорды
    // и накопленные монеты «донесутся» при первой удачной отправке
    const name = getName() || "Игрок";
    const res = await this.leaderboard.submit({
      name,
      ...this.profile.snapshot(),
    });

    if (!enabled) {
      box.hidden = true;
      return;
    }

    if (this.state !== "gameover") return;
    this.syncProfileUI();

    if (!res.ok) {
      box.classList.add("err");
      const detail = res.detail || "неизвестная ошибка";
      const host = this.leaderboard.endpoint;
      text.textContent =
        res.reason === "offline"
          ? "Нет сети — результаты сохранены в аккаунте"
          : `Не удалось отправить (${detail}${host ? `, ${host}` : ""}) — сохранено локально`;
      this.syncScreenScroll();
      return;
    }

    box.classList.add("ok");
    const coins = formatNumber(res.row?.coins ?? this.profile.get("coins"));
    text.textContent = res.skipped
      ? `Итоги аккаунта уже в сети · монеты: ${coins}`
      : `Итоги аккаунта обновлены в сети · монеты: ${coins}`;

    const top = await this.leaderboard.top(100, "score");
    if (!top.ok || this.state !== "gameover") return;
    const rank = rankOf(top.scores, name);
    if (rank) {
      text.textContent = `Онлайн: #${rank} по очкам · монеты аккаунта: ${coins}`;
    }
    this.syncScreenScroll();
  }

  openChangelog() {
    const show = () => {
      this.active = this.menu;
      this.state = "changelog";
      this.showScreens(["changelog"]);
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  /* ================================================================ */
  /*  Магазин скинов                                                   */
  /* ================================================================ */

  openShop() {
    if (!getName()) {
      this.openNameModal(true, () => this.openShop());
      return;
    }
    const show = () => {
      this.active = this.menu;
      this.state = "shop";
      this.showScreens(["shop"]);
      this.applySkins();
      this.renderShop();
      this.syncProfileUI();
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  /** Перекрашивает раннера в меню и в забеге в выбранный скин. */
  applySkins() {
    const id = this.profile.get("skin");
    if (this.menu?.runner) applySkin(this.menu.runner, id);
    if (this.game?.runner) applySkin(this.game.runner, id);
  }

  buySkin(id) {
    const skin = findSkin(id);
    if (!skin || this.profile.owns(skin.id)) return;
    const result = this.profile.buy(skin.id, skin.price);
    if (!result.ok) {
      if (result.reason === "funds") {
        this.toast(`Не хватает ${formatNumber(result.missing)} монет`);
      }
      return;
    }
    this.applySkins();
    this.audio.sfx("record");
    this.toast(`Скин «${skin.name}» куплен и надет`);
    this.renderShop();
    this.syncProfileUI();
  }

  selectSkin(id) {
    const skin = findSkin(id);
    if (!skin || !this.profile.owns(skin.id)) return;
    if (!this.profile.select(skin.id).ok) return;
    this.applySkins();
    this.toast(`Скин: ${skin.name}`);
    this.renderShop();
  }

  renderShop() {
    const grid = this.dom.shopGrid;
    if (!grid) return;
    grid.textContent = "";

    const bank = this.profile.get("bank");
    const fragment = document.createDocumentFragment();

    for (const skin of SKINS) {
      const owned = this.profile.owns(skin.id);
      const active = this.profile.get("skin") === skin.id;

      const card = document.createElement("article");
      card.className = "skin-card";
      if (active) card.classList.add("active");
      if (owned) card.classList.add("owned");

      const swatch = document.createElement("div");
      swatch.className = "skin-swatch";
      swatch.style.setProperty("--skin-a", skin.swatch[0]);
      swatch.style.setProperty("--skin-b", skin.swatch[1]);
      swatch.style.setProperty("--skin-c", skin.swatch[2]);
      skin.swatch.forEach((color) => {
        const dot = document.createElement("i");
        dot.style.background = color;
        dot.style.boxShadow = `0 0 14px ${color}`;
        swatch.append(dot);
      });

      const body = document.createElement("div");
      body.className = "skin-body";
      const name = document.createElement("b");
      name.textContent = skin.name;
      const desc = document.createElement("span");
      desc.textContent = skin.desc;
      const perk = document.createElement("span");
      perk.className = "skin-perk";
      perk.textContent = skin.perk;
      body.append(name, desc, perk);

      const action = document.createElement("button");
      action.type = "button";
      action.className = "btn btn-sm";

      if (active) {
        action.classList.add("btn-ghost");
        action.textContent = "Надет";
        action.disabled = true;
      } else if (owned) {
        action.classList.add("btn-primary");
        action.dataset.action = "select-skin";
        action.dataset.skin = skin.id;
        action.textContent = "Надеть";
      } else if (skin.price <= 0) {
        action.classList.add("btn-primary");
        action.dataset.action = "select-skin";
        action.dataset.skin = skin.id;
        action.textContent = "Надеть";
      } else {
        const affordable = bank >= skin.price;
        action.classList.add(affordable ? "btn-primary" : "btn-ghost");
        action.dataset.action = "buy-skin";
        action.dataset.skin = skin.id;
        action.textContent = affordable
          ? `Купить · ${formatNumber(skin.price)}`
          : `Нужно ${formatNumber(skin.price)}`;
        action.disabled = !affordable;
      }

      const price = document.createElement("span");
      price.className = "skin-price";
      price.textContent = owned ? "куплено" : skin.price > 0 ? `${formatNumber(skin.price)} монет` : "бесплатно";

      const foot = document.createElement("div");
      foot.className = "skin-foot";
      foot.append(price, action);

      card.append(swatch, body, foot);
      fragment.append(card);
    }

    grid.append(fragment);
    this.syncScreenScroll();
  }

  /** Монеты аккаунта видны в меню, магазине и на экране рекордов. */
  syncProfileUI() {
    const bank = formatNumber(this.profile.get("bank"));
    const total = formatNumber(this.profile.get("coins"));
    const points = formatNumber(this.profile.get("points"));
    this.dom.coinBadges?.forEach((el) => (el.textContent = bank));
    this.dom.coinTotals?.forEach((el) => (el.textContent = total));
    this.dom.pointsTotals?.forEach((el) => (el.textContent = points));

    if (this.dom.shopBank) this.dom.shopBank.textContent = bank;
    if (this.dom.shopTotal) this.dom.shopTotal.textContent = total;
    if (this.dom.shopSpent) this.dom.shopSpent.textContent = formatNumber(this.profile.get("spent"));

    if (this.dom.mePoints) this.dom.mePoints.textContent = points;
    if (this.dom.meCoins) this.dom.meCoins.textContent = total;
    if (this.dom.meDistance) this.dom.meDistance.textContent = `${formatNumber(this.profile.get("distance"))} м`;
    if (this.dom.meChips) this.dom.meChips.textContent = formatNumber(this.profile.get("chips"));
  }

  /* ================================================================ */
  /*  Сортировка таблицы                                               */
  /* ================================================================ */

  setRecordsSort(field) {
    if (!SORTS.some((s) => s.id === field)) return;
    this.sortField = field;
    this.settings.set("recordsSort", field);
    this.syncRecordsSortUI();
    this.loadRecords();
  }

  syncRecordsSortUI() {
    this.dom.recordsSortButtons?.forEach((button) => {
      button.classList.toggle("active", button.dataset.sort === this.sortField);
    });
    document.querySelectorAll(".records-head [data-column]").forEach((el) => {
      el.classList.toggle("active", el.dataset.column === this.sortField);
    });
  }

  openRecords() {
    if (!getName()) {
      this.openNameModal(true, () => this.openRecords());
      return;
    }
    const show = () => {
      this.active = this.menu;
      this.state = "records";
      this.showScreens(["records"]);
      this.updateBestUI();
      this.syncPlayerName();
      this.syncProfileUI();
      this.syncRecordsSortUI();
      this.loadRecords();
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  async loadRecords() {
    const token = ++this.recordsToken;
    const field = this.sortField;
    this.setRecordsStatus("Синхронизация…", "loading");
    this.dom.recordsList.textContent = "";

    // 100 строк: их хватает и на показ топ-20, и на поиск места игрока
    const res = await this.leaderboard.top(100, field);
    if (token !== this.recordsToken || this.state !== "records") return;

    const scores = (res.scores || []).slice(0, 20);
    const all = res.scores || [];
    const name = getName() || "";
    const me = name.toLowerCase();
    const myRank = name ? rankOf(all, name) : 0;

    if (this.dom.meRank) {
      this.dom.meRank.textContent = myRank
        ? `#${myRank}`
        : res.ok
          ? "вне топ-100"
          : "—";
    }

    if (res.ok) {
      this.setRecordsStatus(
        scores.length
          ? `Сеть · сортировка: ${sortLabel(field)} · обновлено только что`
          : "Сеть · пока пусто — стань первым",
        "ok"
      );
    } else if (res.reason === "off") {
      this.setRecordsStatus(
        "Онлайн-рекорды не подключены: не задан URL базы · локальные результаты",
        "warn"
      );
    } else if (res.reason === "offline") {
      this.setRecordsStatus("Нет сети · локальные результаты", "warn");
    } else {
      const detail = res.detail || "неизвестная ошибка";
      const host = this.leaderboard.endpoint;
      this.setRecordsStatus(
        `Не удалось загрузить: ${detail}${host ? ` · ${host}` : ""} · локальные результаты`,
        "err"
      );
    }

    if (!scores.length) {
      const empty = document.createElement("div");
      empty.className = "records-empty";
      const title = document.createElement("b");
      title.textContent = this.leaderboard.enabled ? "ПОКА НИКОГО" : "ЛОКАЛЬНЫЙ СПИСОК ПУСТ";
      const note = document.createElement("span");
      note.textContent = this.leaderboard.enabled
        ? "Пробеги дистанцию и займи первое место."
        : "Сыграй первый забег — результат появится здесь.";
      empty.append(title, note);
      this.dom.recordsList.append(empty);
      this.syncScreenScroll();
      return;
    }

    const cell = (value, key, unit = "") => {
      const span = document.createElement("span");
      span.className = "records-cell";
      span.dataset.column = key;
      if (key === field) span.classList.add("active");
      span.textContent = unit ? `${formatNumber(value)} ${unit}` : formatNumber(value);
      return span;
    };

    const fragment = document.createDocumentFragment();
    scores.forEach((entry, index) => {
      const row = document.createElement("div");
      row.className = "records-row";
      if (index < 3) row.classList.add(`rank-${index + 1}`);
      if (entry.name.toLowerCase() === me) row.classList.add("you");

      const rank = document.createElement("span");
      rank.className = "records-rank";
      rank.textContent = String(index + 1).padStart(2, "0");

      const player = document.createElement("span");
      player.className = "records-player";
      const playerName = document.createElement("b");
      playerName.textContent = entry.name;
      player.append(playerName);

      row.append(
        rank,
        player,
        cell(entry.score, "score"),
        cell(entry.record, "record"),
        cell(entry.distance, "distance", "м"),
        cell(entry.coins, "coins"),
        cell(entry.chips, "chips")
      );
      fragment.append(row);
    });

    this.dom.recordsList.append(fragment);
    this.syncScreenScroll();
  }

  setRecordsStatus(text, kind) {
    const el = this.dom.recordsStatus;
    el.textContent = text;
    el.className = `records-status${kind ? ` ${kind}` : ""}`;
  }

  /* ================================================================ */
  /*  Позывной                                                         */
  /* ================================================================ */

  scheduleNamePrompt() {
    if (getName()) return;
    window.setTimeout(() => {
      if (this.state === "menu" && !this.nameModal) this.openNameModal(true);
    }, 1000);
  }

  syncPlayerName() {
    const name = getName() || "—";
    document.querySelectorAll("[data-player-name]").forEach((el) => {
      el.textContent = name;
    });
  }

  openNameModal(required = false, onDone = null) {
    if (this.nameModal) {
      if (required) {
        this.nameModal.required = true;
        this.dom.nameCancel.hidden = true;
      }
      if (onDone) this.nameModal.onDone = onDone;
      this.dom.nameInput.focus();
      return;
    }
    this.nameModal = { required, onDone };

    const modal = this.dom.nameModal;
    this.dom.nameInput.value = getName();
    this.dom.nameCancel.hidden = required;
    this.updateNameForm();
    modal.hidden = false;
    requestAnimationFrame(() => modal.classList.add("in"));

    window.setTimeout(() => {
      this.dom.nameInput.focus();
      this.dom.nameInput.select();
    }, 80);
  }

  closeNameModal() {
    if (!this.nameModal || this.nameModal.required) return;
    const done = this.nameModal.onDone;
    this.nameModal = null;
    this.hideNameModal();
    if (done) done();
  }

  hideNameModal() {
    const modal = this.dom.nameModal;
    modal.classList.remove("in");
    window.setTimeout(() => {
      modal.hidden = true;
    }, 260);
  }

  saveName() {
    const name = sanitizeName(this.dom.nameInput.value);
    if (!isValidName(name)) {
      this.dom.nameError.classList.add("show");
      this.dom.nameInput.focus();
      return;
    }

    setName(name);
    this.syncPlayerName();
    if (this.state === "records") this.loadRecords();

    const done = this.nameModal?.onDone;
    const wasRequired = this.nameModal?.required;
    this.nameModal = null;
    this.hideNameModal();
    this.dom.nameError.classList.remove("show");

    if (!wasRequired) this.toast("Позывной сохранён");
    if (done) done();
  }

  updateNameForm() {
    const raw = this.dom.nameInput.value;
    const clean = sanitizeName(raw);
    const ok = isValidName(clean);

    this.dom.nameCount.textContent = String(clean.length);
    this.dom.nameSave.disabled = !ok;
    this.dom.nameInput.classList.toggle("valid", ok);
    this.dom.nameError.classList.toggle("show", raw.length > 0 && !ok);
    if (ok) this.dom.nameError.classList.remove("show");
  }

  /* ================================================================ */
  /**
   * Любая панель, которая перестаёт помещаться по высоте, получает прокрутку:
   * класс is-scrollable включает overflow у всего экрана. Пока всё влезает,
   * класс не ставится и жесты по фону остаются у canvas (свайп вверх = старт).
   */
  syncScreenScroll() {
    this.dom.screens.forEach((screen) => {
      if (!screen || screen === this.dom.hudScreen) return;
      screen.classList.toggle("is-scrollable", screen.scrollHeight > screen.clientHeight + 1);
    });
  }

  showScreens(names) {
    const set = new Set(names);
    const opened = [];
    this.dom.screens.forEach((screen) => {
      const active = set.has(screen.id.replace("screen-", ""));
      const wasActive = screen.classList.contains("active");
      screen.classList.toggle("active", active);
      if (active && !wasActive) opened.push(screen);
    });
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    this.syncScreenScroll();
    // только что открытая панель показывается с начала, а не с прошлой прокрутки
    opened.forEach((screen) => {
      screen.scrollTop = 0;
    });
  }

  showHint() {
    this.dom.hudHint.classList.remove("hidden");
    if (this.hintTimer) clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => {
      this.dom.hudHint.classList.add("hidden");
    }, 7000);
  }

  resetHudCache() {
    this.lastScore = -1;
    this.lastCoins = -1;
    this.lastDistance = -1;
    this.dom.hudBoost.hidden = true;
    this.dom.hudMagnet.hidden = true;
    this.dom.hudDouble.hidden = true;
    this.dom.hudShield.hidden = true;
    this.dom.hudPolice.hidden = true;
    this.dom.hudScreen.classList.remove("police");
  }

  updateHud() {
    const stats = this.game.getStats();
    if (stats.score !== this.lastScore) {
      this.lastScore = stats.score;
      this.dom.hudScore.textContent = formatNumber(stats.score);
    }
    if (stats.distance !== this.lastDistance) {
      this.lastDistance = stats.distance;
      this.dom.hudDist.textContent = formatNumber(stats.distance);
    }
    if (stats.coins !== this.lastCoins) {
      this.lastCoins = stats.coins;
      this.dom.hudCoins.textContent = formatNumber(stats.coins);
    }
    const percent = clamp(((stats.speed - 15) / 27) * 100, 6, 100);
    this.dom.speedbar.style.width = `${percent}%`;

    const boost = this.game.boost;
    if (boost > 0) {
      this.dom.hudBoost.hidden = false;
      this.dom.boostBar.style.width = `${clamp((boost / this.game.boostDuration) * 100, 0, 100)}%`;
    } else if (!this.dom.hudBoost.hidden) {
      this.dom.hudBoost.hidden = true;
    }

    const magnet = this.game.magnet;
    if (magnet > 0) {
      this.dom.hudMagnet.hidden = false;
      this.dom.magnetBar.style.width = `${clamp((magnet / this.game.magnetDuration) * 100, 0, 100)}%`;
    } else if (!this.dom.hudMagnet.hidden) {
      this.dom.hudMagnet.hidden = true;
    }

    const double = this.game.doubleCoins;
    if (double > 0) {
      this.dom.hudDouble.hidden = false;
      this.dom.doubleBar.style.width = `${clamp((double / this.game.doubleDuration) * 100, 0, 100)}%`;
    } else if (!this.dom.hudDouble.hidden) {
      this.dom.hudDouble.hidden = true;
    }

    this.dom.hudShield.hidden = !this.game.shield;
  }

  /** Длительность усиления с учётом бонуса скина: 15 или, например, 18.8. */
  durationText(value) {
    const n = Number(value) || 0;
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  onBoostStarted() {
    this.toast(`Прыжок ×2 — ${this.durationText(this.game.boostDuration)} секунд`);
  }

  onShieldStarted() {
    this.toast("Щит активен — поглотит одно столкновение");
  }

  onMagnetStarted() {
    this.toast(`МАГНИТ — монеты притягиваются ${this.durationText(this.game.magnetDuration)} секунд`);
  }

  onDoubleStarted() {
    this.toast(`МОНЕТЫ ×2 — удвоенный сбор ${this.durationText(this.game.doubleDuration)} секунд`);
  }

  onShieldBreak() {
    this.toast("ЩИТ ПОГЛОТИЛ УДАР");
  }

  onGhostDodge() {
    this.toast("СИЛУЭТ ПРОШЁЛ СКВОЗЬ ПРИЦЕЛ");
  }

  updateBestUI() {
    const best = formatNumber(this.settings.getBest());
    document.querySelectorAll("[data-best]").forEach((el) => {
      el.textContent = best;
    });
    if (this.dom.overBest) this.dom.overBest.textContent = best;
  }

  toast(text) {
    const el = this.dom.toast;
    el.textContent = text;
    el.classList.add("show");
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove("show"), 2200);
  }

  flashHit(green = false) {
    const el = this.dom.hitFlash;
    el.classList.toggle("green", green);
    el.classList.remove("on");
    void el.offsetWidth;
    el.classList.add("on");
  }

  /* ================================================================ */
  syncSettingsUI() {
    const s = this.settings.data;
    this.dom.music.value = Math.round(s.music * 100);
    this.dom.outMusic.textContent = Math.round(s.music * 100);
    this.dom.sfx.value = Math.round(s.sfx * 100);
    this.dom.outSfx.textContent = Math.round(s.sfx * 100);
    this.dom.shadows.checked = s.shadows;
    this.dom.shake.checked = s.shake;
    this.syncQualityButtons();
  }

  syncQualityButtons() {
    const quality = this.settings.get("quality");
    this.dom.qualityButtons.forEach((button) => {
      button.classList.toggle("active", button.dataset.quality === quality);
    });
  }

  /* ================================================================ */
  applyQuality() {
    const quality = this.settings.get("quality");
    const dpr = Math.min(window.devicePixelRatio || 1, quality === "high" ? 2 : quality === "medium" ? 1.5 : 1);
    const shadows = this.settings.get("shadows") && quality !== "low";

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = shadows;

    this.menu.keyLight.castShadow = shadows;
    this.game.setShadows(shadows, quality === "high" ? 2048 : 1024);
    this.game.setQuality(quality);

    [this.menu.scene, this.game.scene].forEach((scene) => {
      scene.traverse((object) => {
        if (object.material) {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((m) => {
            m.needsUpdate = true;
          });
        }
      });
    });

    this.buildComposer();
    this.onResize();
  }

  buildComposer() {
    const quality = this.settings.get("quality");
    if (this.composer) {
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
    }

    const composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.active.scene, this.active.camera);
    composer.addPass(renderPass);
    this.bloomPass = null;

    if (quality !== "low") {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        quality === "high" ? 0.42 : 0.32,
        0.38,
        0.98
      );
      composer.addPass(bloom);
      this.bloomPass = bloom;
    }

    const fx = new ShaderPass(CyberFXShader);
    fx.uniforms.uResolution.value = new THREE.Vector2(window.innerWidth, window.innerHeight);
    fx.uniforms.uIntensity.value = 1;
    composer.addPass(fx);
    composer.addPass(new OutputPass());

    this.composer = composer;
    this.renderPass = renderPass;
    this.fxPass = fx;
    composer.setSize(window.innerWidth, window.innerHeight);
  }

  onResize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setSize(width, height);
    if (this.composer) this.composer.setSize(width, height);
    this.menu.onResize(width, height);
    this.game.onResize(width, height);
    if (this.fxPass) this.fxPass.uniforms.uResolution.value.set(width, height);
    this.syncScreenScroll();
  }

  /* ================================================================ */
  loop() {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 1 / 30);
    this.lastTime = now;
    this.time += dt;
    this.audio.keepAlive();

    switch (this.state) {
      case "menu":
      case "settings":
      case "records":
      case "shop":
      case "changelog":
        this.menu.update(dt);
        break;
      case "playing":
        this.game.update(dt);
        this.updateHud();
        break;
      case "choice":
        break;
      case "ending":
        this.game.update(dt);
        // счёт ядерки заморожен на 3000 — HUD должен показать именно его,
        // а не последние 3004, снятые до нажатия «Да»
        this.updateHud();
        break;
      case "paused":
        break;
      case "gameover":
        this.game.update(dt);
        break;
      default:
        break;
    }

    this.renderPass.scene = this.active.scene;
    this.renderPass.camera = this.active.camera;
    if (this.fxPass) this.fxPass.uniforms.uTime.value = this.time;
    this.composer.render(dt);

    this.frames += 1;
    if (this.frames === 3) {
      this.dom.loading.classList.add("done");
    }
  }
}
