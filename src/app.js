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
  playerKey,
  rankOf,
  sortLabel,
  SORTS,
} from "./core/leaderboard.js";
import { isPasswordValid, PASSWORD_LIMITS } from "./core/password.js";
import { Profile } from "./core/profile.js";
import {
  DEFAULT_ITEM_BG,
  DEFAULT_ITEM_COLOR,
  SKIN_FX_DEFS,
  SKIN_PALETTE_KEYS,
  SKIN_PALETTE_LABELS,
  defaultSkinDraft,
  intToHex,
  normalizeChangelog,
  normalizeCustomSkin,
  normalizeCustomSkins,
} from "./core/content.js";
import {
  SKINS,
  applySkin,
  findSkin,
  getCustomSkins,
  isKnownSkin,
  setCustomSkins,
} from "./graphics/skins.js";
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
    // без списка id: кастомные скины приходят из облака позже, и их нельзя
    // выбрасывать из профиля при перезагрузке
    this.profile = new Profile();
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
    this.accountModal = null;
    this.accountHideTimer = 0;
    this.authUser = "";
    this.authUnlocked = false;
    this.authOffline = false;
    this.pendingPasswordChange = false;
    this.recordsData = [];
    this.recordsToken = 0;

    // статус разработчика приходит из accounts при входе в аккаунт
    this.devStatus = false;
    this.accountRowDev = false;

    // контент, редактируемый разработчиками
    this.changelog = normalizeChangelog(null);
    this.changelogDraft = null;
    this.changelogEditorOpen = false;
    this.changelogSaving = false;
    this.changelogToken = 0;
    this.changelogHideTimer = 0;
    this.changelogLoaded = false;
    this.skinDraft = null;
    this.skinEditingId = "";
    this.skinSaving = false;
    this.skinHideTimer = 0;
    this.pendingSkinDelete = "";
    this.pendingSkinDeleteTimer = 0;
    // кастомные скины ещё не сверены с облаком: неизвестный id не сбрасываем
    this.skinsResolved = false;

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
    this.scheduleAccountPrompt();
    this.renderChangelog();
    this.loadContent();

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
      accountModal: document.getElementById("account-modal"),
      accountKicker: document.getElementById("account-kicker"),
      accountTitle: document.getElementById("account-title"),
      accountText: document.getElementById("account-text"),
      accountOld: document.getElementById("account-old"),
      accountPass: document.getElementById("account-pass"),
      accountRepeat: document.getElementById("account-repeat"),
      accountPassLabel: document.getElementById("account-pass-label"),
      accountError: document.getElementById("account-error"),
      accountHint: document.getElementById("account-hint"),
      accountSubmit: document.getElementById("account-submit"),
      accountAlt: document.getElementById("account-alt"),
      accountCancel: document.getElementById("account-cancel"),
      accountFields: {
        old: document.querySelector('#account-modal [data-field="old"]'),
        pass: document.querySelector('#account-modal [data-field="pass"]'),
        repeat: document.querySelector('#account-modal [data-field="repeat"]'),
      },
      changelogVersion: document.getElementById("changelog-version"),
      changelogVersionLabel: document.getElementById("changelog-version-label"),
      changelogVersionValue: document.getElementById("changelog-version-value"),
      changelogKicker: document.getElementById("changelog-kicker"),
      changelogList: document.getElementById("changelog-list"),
      changelogEditBtn: document.getElementById("changelog-edit"),
      skinEditorBtn: document.getElementById("skin-editor-open"),
      changelogEditor: document.getElementById("changelog-editor"),
      ceVersionLabel: document.getElementById("ce-version-label"),
      ceVersionValue: document.getElementById("ce-version-value"),
      ceVersionBg: document.getElementById("ce-version-bg"),
      ceVersionColor: document.getElementById("ce-version-color"),
      ceItems: document.getElementById("ce-items"),
      ceError: document.getElementById("ce-error"),
      ceSave: document.getElementById("ce-save"),
      skinEditor: document.getElementById("skin-editor"),
      seList: document.getElementById("se-list"),
      seForm: document.getElementById("se-form"),
      seFormTitle: document.getElementById("se-form-title"),
      seError: document.getElementById("se-error"),
      seSave: document.getElementById("se-save"),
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
        if (this.nameModal || this.accountModal) return;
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

    // --- пароль аккаунта ---
    [this.dom.accountOld, this.dom.accountPass, this.dom.accountRepeat].forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          this.submitAccount();
        } else if (event.key === "Escape") {
          event.preventDefault();
          this.closeAccountModal();
        }
      });
      input.addEventListener("input", () => this.clearAccountError());
    });
    this.dom.accountModal.addEventListener("click", (event) => {
      if (event.target === this.dom.accountModal) this.closeAccountModal();
    });

    // --- редакторы разработчика: клик по фону и Esc закрывают окно ---
    [
      [this.dom.changelogEditor, () => this.closeChangelogEditor()],
      [this.dom.skinEditor, () => this.closeSkinEditor()],
    ].forEach(([modal, close]) => {
      modal.addEventListener("click", (event) => {
        if (event.target === modal) close();
      });
      modal.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          // иначе глобальный обработчик Esc уведёт с экрана магазина/лога
          event.stopPropagation();
          close();
        }
      });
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
      case "toggle-dev":
        if (button?.dataset.player) {
          this.toggleDev(button.dataset.player, button.dataset.dev !== "1");
        }
        break;
      case "edit-changelog":
        this.openChangelogEditor();
        break;
      case "ce-add":
        this.addChangelogItem();
        break;
      case "ce-remove":
        this.removeChangelogItem(Number(button?.dataset.index));
        break;
      case "ce-save":
        this.saveChangelogEditor();
        break;
      case "ce-cancel":
        this.closeChangelogEditor();
        break;
      case "edit-skins":
        this.openSkinEditor();
        break;
      case "se-new":
        this.newSkinDraft();
        break;
      case "se-edit":
        if (button?.dataset.skin) this.editSkinDraft(button.dataset.skin);
        break;
      case "se-delete":
        if (button?.dataset.skin) this.deleteSkin(button.dataset.skin);
        break;
      case "se-save":
        this.saveSkinEditor();
        break;
      case "se-close":
        this.closeSkinEditor();
        break;
      case "change-password":
        this.requestPasswordChange();
        break;
      case "account-submit":
        this.submitAccount();
        break;
      case "toggle-password":
        this.togglePasswordVisibility(button);
        break;
      case "account-alt":
        this.accountAlt();
        break;
      case "account-cancel":
        this.closeAccountModal();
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
    if (this.state !== "playing" || this.nameModal || this.accountModal) return;
    this.game.action(action);
  }

  handlePauseKey() {
    if (this.accountModal) return;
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
    if (this.nameModal || this.accountModal) return;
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
    const hasPerk = Boolean(
      skin && (Object.keys(skin.fx || {}).length || skin.code)
    );
    if (!hasPerk) return;
    window.setTimeout(() => {
      if (this.state === "playing") this.toast(`Скин «${skin.name}»: ${skin.perk}`);
    }, 2600);
  }

  startGame() {
    if (this.transitioning || this.accountModal) return;
    if (!getName()) {
      this.openNameModal(true, () => this.startGame());
      return;
    }
    // вход в аккаунт — условие игры: иначе пароль спрашивался бы только
    // при открытии меню и его легко было бы обойти кнопкой «Играть»
    if (this.leaderboard.enabled && !this.authUnlocked && !this.authOffline) {
      this.openAccountModal("auto");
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
      this.renderChangelog();
      this.refreshChangelog();
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  /* ================================================================ */
  /*  Контент из облака: обновления и кастомные скины                  */
  /* ================================================================ */

  /** Загружает оба объекта контента при старте. Ошибки не критичны. */
  async loadContent() {
    this.renderChangelog();
    if (!this.leaderboard.enabled) {
      this.changelogLoaded = true;
      return;
    }
    const token = ++this.changelogToken;
    const [changelogRes, skinsRes] = await Promise.all([
      this.leaderboard.content("changelog"),
      this.leaderboard.content("skins"),
    ]);
    if (
      token === this.changelogToken &&
      changelogRes.ok &&
      changelogRes.value &&
      !this.changelogEditorOpen &&
      !this.changelogSaving
    ) {
      this.changelog = normalizeChangelog(changelogRes.value);
    }
    this.changelogLoaded = true;
    this.renderChangelog();
    if (skinsRes.ok) this.applyCustomSkins(skinsRes.value);
  }

  async refreshChangelog() {
    if (!this.leaderboard.enabled || this.changelogEditorOpen || this.changelogSaving) {
      this.renderChangelog();
      return;
    }
    const token = ++this.changelogToken;
    const res = await this.leaderboard.content("changelog");
    if (
      token !== this.changelogToken ||
      !res.ok ||
      !res.value ||
      this.changelogEditorOpen ||
      this.changelogSaving
    ) {
      return;
    }
    this.changelog = normalizeChangelog(res.value);
    this.renderChangelog();
  }

  renderChangelog() {
    const data = this.changelog || normalizeChangelog(null);
    const version = this.dom.changelogVersion;
    if (version) {
      version.style.background = data.version.bg;
      version.style.color = data.version.color;
    }
    if (this.dom.changelogVersionLabel) {
      this.dom.changelogVersionLabel.textContent = data.version.label;
    }
    if (this.dom.changelogVersionValue) {
      this.dom.changelogVersionValue.textContent = data.version.value;
      this.dom.changelogVersionValue.style.color = data.version.color;
      this.dom.changelogVersionValue.style.textShadow = `0 0 14px ${data.version.color}66`;
    }
    if (this.dom.changelogKicker) {
      this.dom.changelogKicker.textContent = `SYSTEM LOG // VERSION ${data.version.value}`;
    }

    const list = this.dom.changelogList;
    if (list) {
      list.textContent = "";
      if (!data.items.length) {
        const empty = document.createElement("div");
        empty.className = "changelog-empty";
        empty.textContent = "Пока пусто — разработчик может добавить плитку.";
        list.append(empty);
      } else {
        const fragment = document.createDocumentFragment();
        data.items.forEach((item) => {
          const row = document.createElement("div");
          row.className = "changelog-item";
          row.style.background = item.bg;
          row.style.color = item.color;
          row.style.whiteSpace = "pre-line";
          if (item.title) {
            const title = document.createElement("b");
            title.textContent = item.title;
            row.append(title);
            if (item.text) row.append(document.createTextNode(` — ${item.text}`));
          } else if (item.text) {
            row.append(document.createTextNode(item.text));
          }
          fragment.append(row);
        });
        list.append(fragment);
      }
    }
    this.refreshDevTools();
  }

  /** Кнопки инструментов видны только аккаунтам с меткой разработчика. */
  refreshDevTools() {
    if (this.dom.changelogEditBtn) {
      this.dom.changelogEditBtn.hidden = !this.isDeveloper();
    }
    if (this.dom.skinEditorBtn) {
      this.dom.skinEditorBtn.hidden = !this.isDeveloper();
    }
  }

  /* ---------- общие элементы форм редактора ---------- */

  editorField(label, control) {
    const wrap = document.createElement("label");
    wrap.className = "editor-field";
    const caption = document.createElement("span");
    caption.textContent = label;
    wrap.append(caption, control);
    return wrap;
  }

  editorInput(attributes = {}) {
    const input = document.createElement("input");
    for (const [key, value] of Object.entries(attributes)) {
      if (key === "value") input.value = value;
      else input.setAttribute(key, String(value));
    }
    return input;
  }

  editorTextarea(attributes = {}, value = "") {
    const area = document.createElement("textarea");
    for (const [key, val] of Object.entries(attributes)) {
      if (key === "value") continue;
      area.setAttribute(key, String(val));
    }
    area.value = value;
    return area;
  }

  setEditorError(element, text) {
    if (!element) return;
    element.textContent = text;
    element.classList.toggle("show", Boolean(text));
  }

  /* ---------- редактор «Обновлений» ---------- */

  openChangelogEditor() {
    if (!this.isDeveloper()) {
      this.toast("Нужен статус разработчика");
      return;
    }
    if (this.changelogEditorOpen) return;
    this.changelogDraft = normalizeChangelog(this.changelog);
    this.changelogEditorOpen = true;

    this.dom.ceVersionLabel.value = this.changelogDraft.version.label;
    this.dom.ceVersionValue.value = this.changelogDraft.version.value;
    this.dom.ceVersionBg.value = this.changelogDraft.version.bg;
    this.dom.ceVersionColor.value = this.changelogDraft.version.color;
    this.renderChangelogEditorItems();
    this.setEditorError(this.dom.ceError, "");
    this.dom.ceSave.disabled = false;

    const modal = this.dom.changelogEditor;
    if (this.changelogHideTimer) {
      window.clearTimeout(this.changelogHideTimer);
      this.changelogHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
  }

  renderChangelogEditorItems() {
    const host = this.dom.ceItems;
    if (!host) return;
    host.textContent = "";
    const items = this.changelogDraft?.items || [];
    items.forEach((item, index) => {
      const box = document.createElement("div");
      box.className = "editor-item";
      box.dataset.index = String(index);

      const head = document.createElement("div");
      head.className = "editor-item-head";
      const number = document.createElement("span");
      number.textContent = `Плитка ${String(index + 1).padStart(2, "0")}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-ghost btn-xs";
      remove.dataset.action = "ce-remove";
      remove.dataset.index = String(index);
      remove.textContent = "Удалить";
      head.append(number, remove);

      const title = this.editorInput({
        type: "text",
        maxlength: "60",
        value: item.title,
        "data-ce": "title",
        placeholder: "Заголовок",
      });
      const text = this.editorTextarea(
        { rows: "2", maxlength: "400", "data-ce": "text", placeholder: "Текст" },
        item.text
      );
      const bg = this.editorInput({ type: "color", "data-ce": "bg", value: item.bg });
      const color = this.editorInput({
        type: "color",
        "data-ce": "color",
        value: item.color,
      });
      const colors = document.createElement("div");
      colors.className = "editor-colors";
      colors.append(
        this.editorField("Фон", bg),
        this.editorField("Текст", color)
      );

      box.append(
        head,
        this.editorField("Заголовок", title),
        this.editorField("Текст", text),
        colors
      );
      host.append(box);
    });
  }

  readChangelogEditor() {
    const draft = this.changelogDraft;
    if (!draft) return null;
    draft.version.label = this.dom.ceVersionLabel.value;
    draft.version.value = this.dom.ceVersionValue.value;
    draft.version.bg = this.dom.ceVersionBg.value;
    draft.version.color = this.dom.ceVersionColor.value;

    const rows = this.dom.ceItems.querySelectorAll(".editor-item");
    draft.items = Array.from(rows).map((row) => ({
      title: row.querySelector('[data-ce="title"]')?.value || "",
      text: row.querySelector('[data-ce="text"]')?.value || "",
      bg: row.querySelector('[data-ce="bg"]')?.value || DEFAULT_ITEM_BG,
      color: row.querySelector('[data-ce="color"]')?.value || DEFAULT_ITEM_COLOR,
    }));
    return draft;
  }

  addChangelogItem() {
    if (!this.changelogDraft) return;
    this.readChangelogEditor();
    if (this.changelogDraft.items.length >= 40) {
      this.toast("Максимум 40 плиток");
      return;
    }
    this.changelogDraft.items.push({
      title: "Новая плитка",
      text: "",
      bg: DEFAULT_ITEM_BG,
      color: DEFAULT_ITEM_COLOR,
    });
    this.renderChangelogEditorItems();
  }

  removeChangelogItem(index) {
    if (!this.changelogDraft || !Number.isInteger(index)) return;
    this.readChangelogEditor();
    if (index < 0 || index >= this.changelogDraft.items.length) return;
    this.changelogDraft.items.splice(index, 1);
    this.renderChangelogEditorItems();
  }

  async saveChangelogEditor() {
    if (!this.isDeveloper() || this.changelogSaving) return;
    if (!this.readChangelogEditor()) return;
    const data = normalizeChangelog(this.changelogDraft);
    // ответы старых запросов не должны затереть только что сохранённое
    this.changelogToken += 1;
    this.changelogSaving = true;
    this.dom.ceSave.disabled = true;
    this.setEditorError(this.dom.ceError, "");

    const res = await this.leaderboard.setContent("changelog", data);
    this.changelogSaving = false;
    this.dom.ceSave.disabled = false;
    if (!res.ok) {
      this.setEditorError(
        this.dom.ceError,
        res.reason === "off"
          ? "Облако не подключено — сохранить нельзя"
          : `Не удалось сохранить: ${res.detail || "нет связи с облаком"}`
      );
      return;
    }
    this.changelog = data;
    this.renderChangelog();
    this.closeChangelogEditor();
    this.toast("Лист обновлений сохранён");
  }

  closeChangelogEditor() {
    this.changelogEditorOpen = false;
    this.changelogDraft = null;
    const modal = this.dom.changelogEditor;
    if (!modal || modal.hidden) return;
    modal.classList.remove("in");
    this.changelogHideTimer = window.setTimeout(() => {
      modal.hidden = true;
      this.changelogHideTimer = 0;
    }, 260);
    this.setEditorError(this.dom.ceError, "");
  }

  /* ---------- кастомные скины из облака ---------- */

  /**
   * Применяет список кастомных скинов. Вызывается только после успешного
   * ответа облака — тогда можно точно сказать, что скин удалён.
   */
  applyCustomSkins(raw) {
    const list = normalizeCustomSkins(raw);
    setCustomSkins(list);
    this.skinsResolved = true;
    // профиль мог хранить удалённый кастомный скин — вернёмся к классике
    this.applySkins();
    if (this.state === "shop") this.renderShop();
  }

  async refreshCustomSkins() {
    if (!this.leaderboard.enabled) return;
    const res = await this.leaderboard.content("skins");
    if (!res.ok) return;
    this.applyCustomSkins(res.value);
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
      this.refreshCustomSkins();
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  /** Перекрашивает раннера в меню и в забеге в выбранный скин. */
  applySkins() {
    let id = this.profile.get("skin");
    if (!isKnownSkin(id)) {
      // пока облако не ответило, кастомный скин может быть ещё не загружен:
      // выбор не затираем, но рисуем классику
      if (this.skinsResolved) this.profile.select("classic");
      id = "classic";
    }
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
    if (!skin) return;
    // бесплатный кастомный скин (цена 0) выдаётся сразу
    if (!this.profile.owns(skin.id) && skin.price <= 0) {
      this.profile.buy(skin.id, 0);
    }
    if (!this.profile.owns(skin.id)) return;
    if (!this.profile.select(skin.id).ok) return;
    this.applySkins();
    this.toast(`Скин: ${skin.name}`);
    this.renderShop();
  }

  renderShop() {
    const grid = this.dom.shopGrid;
    if (!grid) return;
    grid.textContent = "";
    this.refreshDevTools();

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

  /* ================================================================ */
  /*  Редактор кастомных скинов                                        */
  /* ================================================================ */

  openSkinEditor() {
    if (!this.isDeveloper()) {
      this.toast("Нужен статус разработчика");
      return;
    }
    this.pendingSkinDelete = "";
    if (this.pendingSkinDeleteTimer) {
      window.clearTimeout(this.pendingSkinDeleteTimer);
      this.pendingSkinDeleteTimer = 0;
    }
    this.skinEditingId = "";
    this.skinDraft = defaultSkinDraft();
    this.renderSkinEditor();
    this.setEditorError(this.dom.seError, "");

    const modal = this.dom.skinEditor;
    if (this.skinHideTimer) {
      window.clearTimeout(this.skinHideTimer);
      this.skinHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
  }

  renderSkinEditor() {
    this.renderSkinEditorList();
    this.renderSkinEditorForm();
  }

  renderSkinEditorList() {
    const host = this.dom.seList;
    if (!host) return;
    host.textContent = "";
    const skins = getCustomSkins();
    if (!skins.length) {
      const empty = document.createElement("div");
      empty.className = "editor-skins-empty";
      empty.textContent = "Пока нет кастомных скинов.";
      host.append(empty);
      return;
    }

    skins.forEach((skin) => {
      const row = document.createElement("div");
      row.className = "editor-skin-row";

      const swatch = this.makeSkinSwatch(skin.swatch);
      const name = document.createElement("div");
      name.className = "editor-skin-name";
      name.textContent = skin.name;
      const meta = document.createElement("small");
      meta.textContent = `${skin.price > 0 ? `${formatNumber(skin.price)} монет` : "бесплатно"} · ${skin.id}`;
      name.append(meta);

      const actions = document.createElement("div");
      actions.className = "editor-skin-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "btn btn-ghost btn-xs";
      edit.dataset.action = "se-edit";
      edit.dataset.skin = skin.id;
      edit.textContent = "Изменить";

      const pending = this.pendingSkinDelete === skin.id;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = pending ? "btn btn-danger btn-xs" : "btn btn-ghost btn-xs";
      remove.dataset.action = "se-delete";
      remove.dataset.skin = skin.id;
      remove.textContent = pending ? "Точно?" : "Удалить";

      actions.append(edit, remove);
      row.append(swatch, name, actions);
      host.append(row);
    });
  }

  makeSkinSwatch(colors) {
    const swatch = document.createElement("div");
    swatch.className = "editor-swatch";
    (Array.isArray(colors) ? colors : []).slice(0, 3).forEach((color) => {
      const dot = document.createElement("i");
      dot.style.background = color;
      dot.style.boxShadow = `0 0 8px ${color}`;
      swatch.append(dot);
    });
    return swatch;
  }

  renderSkinEditorForm() {
    const form = this.dom.seForm;
    if (!form) return;
    form.textContent = "";
    const draft = this.skinDraft;
    const editing = Boolean(this.skinEditingId);
    if (this.dom.seFormTitle) {
      this.dom.seFormTitle.textContent = editing
        ? `Редактирование: ${draft?.name || ""}`
        : "Новый скин";
    }
    if (this.dom.seSave) this.dom.seSave.disabled = !draft;
    if (!draft) return;

    const identity = document.createElement("div");
    identity.className = "editor-grid";
    identity.append(
      this.editorField(
        "Название (2–20)",
        this.editorInput({
          type: "text",
          maxlength: "20",
          "data-se": "name",
          value: draft.name,
        })
      ),
      this.editorField(
        "Цена, монет",
        this.editorInput({
          type: "number",
          min: "0",
          max: "999999",
          step: "1",
          "data-se": "price",
          value: draft.price,
        })
      )
    );
    form.append(identity);
    form.append(
      this.editorField(
        "Описание",
        this.editorTextarea(
          { rows: "2", maxlength: "200", "data-se": "desc" },
          draft.desc
        )
      ),
      this.editorField(
        "Особенность (видна в магазине)",
        this.editorTextarea(
          { rows: "2", maxlength: "200", "data-se": "perk" },
          draft.perk
        )
      )
    );

    const preview = document.createElement("div");
    preview.className = "editor-preview";
    const previewLabel = document.createElement("span");
    previewLabel.textContent = "Превью";
    const previewSwatch = document.createElement("span");
    previewSwatch.className = "editor-preview-swatch";
    ["jacket", "magenta", "cyan"].forEach((key) => {
      const color = intToHex(draft.palette?.[key] ?? 0);
      const dot = document.createElement("i");
      dot.style.background = color;
      dot.style.boxShadow = `0 0 10px ${color}`;
      previewSwatch.append(dot);
    });
    preview.append(previewLabel, previewSwatch);
    form.append(preview);

    const paletteTitle = document.createElement("div");
    paletteTitle.className = "editor-section-title";
    paletteTitle.textContent = "Цвета";
    const paletteGrid = document.createElement("div");
    paletteGrid.className = "editor-grid";
    for (const key of SKIN_PALETTE_KEYS) {
      paletteGrid.append(
        this.editorField(
          SKIN_PALETTE_LABELS[key] || key,
          this.editorInput({
            type: "color",
            "data-se": `palette.${key}`,
            value: intToHex(draft.palette?.[key] ?? 0),
          })
        )
      );
    }
    form.append(paletteTitle, paletteGrid);

    const fxTitle = document.createElement("div");
    fxTitle.className = "editor-section-title";
    fxTitle.textContent = "Способности";
    const fxGrid = document.createElement("div");
    fxGrid.className = "editor-grid";
    for (const def of SKIN_FX_DEFS) {
      fxGrid.append(
        this.editorField(
          def.label,
          this.editorInput({
            type: "number",
            min: String(def.min),
            max: String(def.max),
            step: String(def.step),
            "data-se": `fx.${def.key}`,
            value: draft.fx?.[def.key] ?? def.def,
          })
        )
      );
    }
    form.append(fxTitle, fxGrid);

    const codeTitle = document.createElement("div");
    codeTitle.className = "editor-section-title";
    codeTitle.textContent = "Специальный код (необязательно)";
    const code = this.editorTextarea(
      {
        rows: "6",
        maxlength: "4000",
        "data-se": "code",
        class: "editor-code",
        spellcheck: "false",
        placeholder: "// api.speed, api.lane, api.game, api.toast(...)",
      },
      draft.code || ""
    );
    form.append(codeTitle, code);

    const note = document.createElement("p");
    note.className = "editor-note";
    note.append(document.createTextNode("Код выполняется каждый кадр забега. Доступен объект "));
    const apiName = document.createElement("code");
    apiName.textContent = "api";
    note.append(
      apiName,
      document.createTextNode(
        ": game, app, world, player, runner, skin, fx, dt, time, speed, score, distance, coins, lane, phase, sewer, toast. После трёх ошибок код отключается до конца забега."
      )
    );
    form.append(note);

    form.querySelectorAll('[data-se^="palette."]').forEach((input) => {
      input.addEventListener("input", () => this.updateSkinPreview());
    });
  }

  updateSkinPreview() {
    const form = this.dom.seForm;
    if (!form) return;
    const swatch = form.querySelector(".editor-preview-swatch");
    if (!swatch) return;
    ["jacket", "magenta", "cyan"].forEach((key, index) => {
      const input = form.querySelector(`[data-se="palette.${key}"]`);
      const dot = swatch.children[index];
      if (!input || !dot) return;
      dot.style.background = input.value;
      dot.style.boxShadow = `0 0 10px ${input.value}`;
    });
  }

  readSkinEditor() {
    const form = this.dom.seForm;
    const draft = this.skinDraft;
    if (!form || !draft) return null;
    const value = (key) => form.querySelector(`[data-se="${key}"]`)?.value ?? "";

    draft.name = value("name").trim();
    draft.price = Number(value("price")) || 0;
    draft.desc = value("desc");
    draft.perk = value("perk");
    draft.palette = {};
    for (const key of SKIN_PALETTE_KEYS) {
      draft.palette[key] = value(`palette.${key}`) || "#000000";
    }
    draft.fx = {};
    for (const def of SKIN_FX_DEFS) {
      const n = Number(value(`fx.${def.key}`));
      draft.fx[def.key] = Number.isFinite(n) ? n : def.def;
    }
    draft.code = value("code");
    return draft;
  }

  newSkinDraft() {
    this.skinEditingId = "";
    this.skinDraft = defaultSkinDraft();
    this.pendingSkinDelete = "";
    this.setEditorError(this.dom.seError, "");
    this.renderSkinEditor();
  }

  editSkinDraft(id) {
    const skin = getCustomSkins().find((row) => row.id === id);
    if (!skin) return;
    this.skinEditingId = id;
    this.skinDraft = JSON.parse(JSON.stringify(skin));
    this.pendingSkinDelete = "";
    this.setEditorError(this.dom.seError, "");
    this.renderSkinEditor();
  }

  async saveSkinEditor() {
    if (!this.isDeveloper() || this.skinSaving || !this.skinDraft) return;
    const draft = this.readSkinEditor();
    if (!draft) return;
    if (draft.name.length < 2) {
      this.setEditorError(this.dom.seError, "Название: 2–20 символов");
      return;
    }

    const list = getCustomSkins();
    const wasNew = !this.skinEditingId;
    if (wasNew && list.length >= 20) {
      this.setEditorError(this.dom.seError, "Максимум 20 кастомных скинов");
      return;
    }

    const ids = new Set(
      list.filter((skin) => skin.id !== this.skinEditingId).map((skin) => skin.id)
    );
    const normalized = normalizeCustomSkin(
      { ...draft, id: this.skinEditingId || draft.id },
      ids
    );
    if (!normalized) {
      this.setEditorError(this.dom.seError, "Название: 2–20 символов");
      return;
    }

    const next = wasNew
      ? [...list, normalized]
      : list.map((skin) => (skin.id === this.skinEditingId ? normalized : skin));

    this.skinSaving = true;
    this.dom.seSave.disabled = true;
    this.setEditorError(this.dom.seError, "");
    const res = await this.leaderboard.setContent("skins", next);
    this.skinSaving = false;
    this.dom.seSave.disabled = false;
    if (!res.ok) {
      this.setEditorError(
        this.dom.seError,
        res.reason === "off"
          ? "Облако не подключено — сохранить нельзя"
          : `Не удалось сохранить: ${res.detail || "нет связи с облаком"}`
      );
      return;
    }

    this.applyCustomSkins(next);
    this.skinEditingId = normalized.id;
    const saved = getCustomSkins().find((skin) => skin.id === normalized.id) || normalized;
    this.skinDraft = JSON.parse(JSON.stringify(saved));
    this.renderSkinEditor();
    this.toast(wasNew ? `Скин «${normalized.name}» создан` : "Скин сохранён");
  }

  async deleteSkin(id) {
    if (!this.isDeveloper()) return;
    const skins = getCustomSkins();
    const skin = skins.find((row) => row.id === id);
    if (!skin) return;

    // первый клик — предохранитель от случайного удаления
    if (this.pendingSkinDelete !== id) {
      if (this.skinDraft) this.readSkinEditor();
      this.pendingSkinDelete = id;
      this.renderSkinEditorList();
      if (this.pendingSkinDeleteTimer) window.clearTimeout(this.pendingSkinDeleteTimer);
      this.pendingSkinDeleteTimer = window.setTimeout(() => {
        this.pendingSkinDelete = "";
        this.pendingSkinDeleteTimer = 0;
        if (!this.dom.skinEditor?.hidden) this.renderSkinEditorList();
      }, 4000);
      return;
    }

    this.pendingSkinDelete = "";
    if (this.pendingSkinDeleteTimer) {
      window.clearTimeout(this.pendingSkinDeleteTimer);
      this.pendingSkinDeleteTimer = 0;
    }

    const next = skins.filter((row) => row.id !== id);
    const res = await this.leaderboard.setContent("skins", next);
    if (!res.ok) {
      this.setEditorError(
        this.dom.seError,
        res.reason === "off"
          ? "Облако не подключено — удалить нельзя"
          : `Не удалось удалить: ${res.detail || "нет связи с облаком"}`
      );
      return;
    }

    this.applyCustomSkins(next);
    if (this.skinEditingId === id) {
      this.skinEditingId = "";
      this.skinDraft = defaultSkinDraft();
    }
    this.renderSkinEditor();
    this.toast(`Скин «${skin.name}» удалён`);
  }

  closeSkinEditor() {
    this.pendingSkinDelete = "";
    if (this.pendingSkinDeleteTimer) {
      window.clearTimeout(this.pendingSkinDeleteTimer);
      this.pendingSkinDeleteTimer = 0;
    }
    this.setEditorError(this.dom.seError, "");
    const modal = this.dom.skinEditor;
    if (!modal || modal.hidden) return;
    modal.classList.remove("in");
    this.skinHideTimer = window.setTimeout(() => {
      modal.hidden = true;
      this.skinHideTimer = 0;
    }, 260);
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
    const [res, devMap] = await Promise.all([
      this.leaderboard.top(100, field),
      this.leaderboard.devFlags(),
    ]);
    if (token !== this.recordsToken || this.state !== "records") return;

    const all = res.scores || [];
    const scores = all.slice(0, 20);
    // метки разработчиков живут отдельно от очков — подмешиваем их к строкам
    scores.forEach((entry) => {
      entry.dev = Boolean(devMap.get(entry.player || playerKey(entry.name)) || entry.dev);
    });
    this.recordsData = scores;
    const name = getName() || "";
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
        "Лидерборды не подключены: не задан URL базы · локальные результаты",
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

    this.renderRecords();
  }

  renderRecords() {
    const list = this.dom.recordsList;
    if (!list) return;
    list.textContent = "";

    const scores = this.recordsData || [];
    if (!scores.length) return;
    const field = this.sortField;
    const me = (getName() || "").toLowerCase();
    const canMark = this.isBadgeAdmin();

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
      const nameRow = document.createElement("span");
      nameRow.className = "records-name-row";
      const playerName = document.createElement("b");
      playerName.textContent = entry.name;
      nameRow.append(playerName);

      if (entry.dev) {
        const badge = document.createElement("span");
        badge.className = "dev-badge";
        badge.textContent = "🛠️";
        badge.title = "Разработчик";
        badge.setAttribute("aria-label", "Разработчик");
        nameRow.append(badge);
      }

      if (canMark) {
        const toggle = document.createElement("button");
        const decorated = Boolean(entry.dev);
        toggle.type = "button";
        toggle.className = decorated ? "dev-toggle is-on" : "dev-toggle";
        toggle.dataset.action = "toggle-dev";
        toggle.dataset.player = entry.player || playerKey(entry.name);
        toggle.dataset.dev = decorated ? "1" : "0";
        toggle.textContent = "🛠️";
        toggle.title = decorated ? "Снять метку разработчика" : "Отметить как разработчика";
        toggle.setAttribute("aria-label", toggle.title);
        nameRow.append(toggle);
      }

      player.append(nameRow);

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

    list.append(fragment);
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

    const previous = getName();
    const changed = playerKey(previous) !== playerKey(name);
    setName(name);
    this.syncPlayerName();
    if (this.state === "records") this.loadRecords();

    const done = this.nameModal?.onDone;
    const wasRequired = this.nameModal?.required;
    this.nameModal = null;
    this.hideNameModal();
    this.dom.nameError.classList.remove("show");

    if (!wasRequired) this.toast("Позывной сохранён");
    // другой позывной — другой аккаунт: пароль спрашиваем заново
    if (changed) this.promptAccountAfterName();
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
  /*  Пароль аккаунта                                                  */
  /* ================================================================ */

  scheduleAccountPrompt() {
    if (!this.leaderboard.enabled || !getName()) return;
    window.setTimeout(() => {
      if (!this.nameModal && !this.accountModal) {
        this.openAccountModal("auto");
      }
    }, 500);
  }

  /** Другой позывной — другой аккаунт: сбрасываем вход и спрашиваем пароль. */
  promptAccountAfterName() {
    this.authUser = "";
    this.authUnlocked = false;
    this.authOffline = false;
    this.pendingPasswordChange = false;
    this.devStatus = false;
    this.accountRowDev = false;
    this.refreshDevTools();
    if (!this.leaderboard.enabled) return;
    window.setTimeout(() => {
      if (!this.nameModal && !this.accountModal) this.openAccountModal("auto");
    }, 320);
  }

  isAccountUnlocked() {
    const name = getName();
    return Boolean(name) && this.authUnlocked && this.authUser === playerKey(name);
  }

  /** Метку разработчика может ставить только olegus202. */
  isBadgeAdmin() {
    return this.isAccountUnlocked() && playerKey(getName()) === "olegus202";
  }

  /**
   * Инструменты контента доступны любому аккаунту с меткой разработчика:
   * olegus202 выдаёт её в лидербордах.
   */
  isDeveloper() {
    return this.isAccountUnlocked() && this.devStatus;
  }

  async openAccountModal(mode = "auto") {
    if (!this.leaderboard.enabled) {
      if (mode === "change") this.toast("Облако не подключено — пароль не сменить");
      return;
    }
    const name = getName();
    if (!name) {
      this.openNameModal(true);
      return;
    }
    if (this.accountModal) {
      this.focusAccountField();
      return;
    }

    // пока проверяем облако, играть нельзя: иначе можно обойти вход
    this.showAccountModal("loading", null, { busy: true });
    const res = await this.leaderboard.account(name);
    if (!this.accountModal) return;

    if (!res.ok) {
      if (mode === "change") {
        this.closeAccountModal(true);
        this.toast("Нет связи с облаком — пароль не сменить");
        return;
      }
      this.authOffline = true;
      this.showAccountModal("login", null, {
        offline: true,
        error: `Не удалось проверить аккаунт: ${res.detail || "нет связи с облаком"}`,
      });
      return;
    }

    const row = res.row;
    const hasPass = Boolean(row && row.passHash);
    let target = mode;

    if (mode === "auto" || mode === "login") {
      target = hasPass ? "login" : "set";
    } else if (mode === "change") {
      if (!hasPass) {
        target = "set";
      } else if (!this.isAccountUnlocked()) {
        this.pendingPasswordChange = true;
        target = "login";
      }
    }

    this.showAccountModal(target, row);
  }

  showAccountModal(mode, row, { offline = false, error = "", busy = false } = {}) {
    const name = getName();
    // статус разработчика запоминаем из только что прочитанной строки,
    // но применяем только после успешного входа
    if (row) this.accountRowDev = Boolean(row.dev);
    this.accountModal = {
      mode,
      row: row ?? this.accountModal?.row ?? null,
      offline,
      allowClose: offline || mode === "change",
      busy,
    };

    const isLogin = mode === "login";
    const isSet = mode === "set";
    const isChange = mode === "change";

    this.dom.accountFields.old.hidden = !isChange || busy;
    this.dom.accountFields.pass.hidden = busy;
    this.dom.accountFields.repeat.hidden = busy || isLogin;
    this.dom.accountSubmit.hidden = busy;
    this.dom.accountAlt.hidden = busy || isChange;
    this.dom.accountCancel.hidden = busy || !this.accountModal.allowClose;
    this.dom.accountCancel.textContent = offline ? "Продолжить без входа" : "Отмена";

    if (busy) {
      this.dom.accountKicker.textContent = "ACCOUNT // CLOUD SYNC";
      this.dom.accountTitle.textContent = "Проверка аккаунта";
      this.dom.accountText.textContent = "Сверяемся с облаком…";
      this.dom.accountHint.textContent = "Это займёт пару секунд.";
    } else {
      this.dom.accountKicker.textContent = isLogin
        ? "ACCOUNT // AUTHORIZATION"
        : isChange
          ? "ACCOUNT // SECURITY"
          : "ACCOUNT // CLOUD SYNC";
      this.dom.accountTitle.textContent = isLogin
        ? "Вход в аккаунт"
        : isChange
          ? "Сменить пароль"
          : "Пароль аккаунта";
      this.dom.accountText.textContent = isLogin
        ? `Аккаунт «${name}» защищён паролем. Введите его, чтобы войти.`
        : isChange
          ? "Введите текущий пароль и дважды новый. Пароль сохранится в облаке."
          : `Для аккаунта «${name}» нужно задать пароль — он сохранится в облаке.`;
      this.dom.accountPassLabel.textContent = isLogin ? "Пароль" : "Новый пароль";
      this.dom.accountPass.setAttribute(
        "autocomplete",
        isLogin ? "current-password" : "new-password"
      );
      this.dom.accountSubmit.textContent = isLogin
        ? "Войти"
        : isChange
          ? "Сменить пароль"
          : "Сохранить пароль";
      this.dom.accountHint.textContent = offline
        ? "Облако сейчас недоступно — можно играть без входа."
        : "Пароль хранится в облаке в виде хэша, сам пароль никуда не уходит.";
    }

    this.dom.accountOld.value = "";
    this.dom.accountPass.value = "";
    this.dom.accountRepeat.value = "";
    this.resetPasswordVisibility();
    this.clearAccountError();
    if (error) this.setAccountError(error);

    const modal = this.dom.accountModal;
    // если окно только что закрывали, отменяем отложенное скрытие
    if (this.accountHideTimer) {
      window.clearTimeout(this.accountHideTimer);
      this.accountHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    }
    if (!busy) window.setTimeout(() => this.focusAccountField(), 80);
    if (isSet && !busy) this.dom.accountRepeat.setAttribute("autocomplete", "new-password");
  }

  focusAccountField() {
    if (!this.accountModal || this.accountModal.busy) return;
    const target =
      this.accountModal.mode === "change" ? this.dom.accountOld : this.dom.accountPass;
    target?.focus();
  }

  closeAccountModal(force = false) {
    if (!this.accountModal) return;
    if (!force && !this.accountModal.allowClose) return;
    this.accountModal = null;
    this.pendingPasswordChange = false;
    const modal = this.dom.accountModal;
    modal.classList.remove("in");
    this.accountHideTimer = window.setTimeout(() => {
      modal.hidden = true;
      this.accountHideTimer = 0;
    }, 260);
    this.clearAccountError();
  }

  accountAlt() {
    // выйти из аккаунта можно только выбрав другое имя — иначе пароль
    // можно было бы обойти, просто закрыв окно
    this.closeAccountModal(true);
    this.authUser = "";
    this.authUnlocked = false;
    this.devStatus = false;
    this.accountRowDev = false;
    this.refreshDevTools();
    window.setTimeout(() => {
      this.openNameModal(false, () => {
        window.setTimeout(() => {
          if (!this.isAccountUnlocked()) this.openAccountModal("auto");
        }, 320);
      });
    }, 280);
  }

  setAccountError(text) {
    this.dom.accountError.textContent = text;
    this.dom.accountError.classList.add("show");
  }

  clearAccountError() {
    this.dom.accountError?.classList.remove("show");
  }

  /** Глазок в поле пароля: показать или снова скрыть введённое. */
  togglePasswordVisibility(button) {
    const input = button?.dataset?.target
      ? document.getElementById(button.dataset.target)
      : null;
    if (!input) return;

    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.classList.toggle("is-on", show);
    button.setAttribute("aria-pressed", String(show));
    const label = show ? "Скрыть пароль" : "Показать пароль";
    button.title = label;
    button.setAttribute("aria-label", label);

    input.focus();
    const end = input.value.length;
    if (input.setSelectionRange) input.setSelectionRange(end, end);
  }

  resetPasswordVisibility() {
    [this.dom.accountOld, this.dom.accountPass, this.dom.accountRepeat].forEach((input) => {
      if (input) input.type = "password";
    });
    document.querySelectorAll("#account-modal .account-eye").forEach((button) => {
      button.classList.remove("is-on");
      button.setAttribute("aria-pressed", "false");
      button.title = "Показать пароль";
      button.setAttribute("aria-label", "Показать пароль");
    });
  }

  async submitAccount() {
    if (!this.accountModal || this.accountModal.busy) return;
    const { mode, row } = this.accountModal;
    const name = getName();
    if (!name) return;

    const pass = this.dom.accountPass.value;
    const repeat = this.dom.accountRepeat.value;
    const old = this.dom.accountOld.value;

    if (mode === "login") {
      if (!pass) {
        this.setAccountError("Введите пароль");
        return;
      }
    } else if (mode === "set") {
      if (!isPasswordValid(pass)) {
        this.setAccountError(`Пароль: ${PASSWORD_LIMITS.min}–${PASSWORD_LIMITS.max} символов`);
        return;
      }
      if (pass !== repeat) {
        this.setAccountError("Пароли не совпадают");
        return;
      }
    } else if (mode === "change") {
      if (row?.passHash && !old) {
        this.setAccountError("Введите текущий пароль");
        return;
      }
      if (!isPasswordValid(pass)) {
        this.setAccountError(`Новый пароль: ${PASSWORD_LIMITS.min}–${PASSWORD_LIMITS.max} символов`);
        return;
      }
      if (pass !== repeat) {
        this.setAccountError("Новые пароли не совпадают");
        return;
      }
    } else {
      return;
    }

    this.dom.accountSubmit.disabled = true;
    try {
      if (mode === "login") {
        const res = await this.leaderboard.verifyPassword(name, pass);
        if (res.ok) {
          this.unlockAccount(name, true);
          this.closeAccountModal(true);
          this.toast("Вход выполнен");
          return;
        }
        if (res.reason === "missing") {
          this.showAccountModal("set", this.accountModal?.row || row);
          this.setAccountError("Пароль ещё не задан — задайте его");
          return;
        }
        this.setAccountError(this.accountErrorText(res, "Неверный пароль"));
        this.allowAccountEscape(res);
        return;
      }

      if (mode === "change" && row?.passHash) {
        const check = await this.leaderboard.verifyPassword(name, old);
        if (!check.ok) {
          if (check.reason === "wrong") {
            this.setAccountError("Текущий пароль неверен");
          } else {
            this.setAccountError(this.accountErrorText(check, "Не удалось проверить пароль"));
            this.allowAccountEscape(check);
          }
          return;
        }
      }

      const save = await this.leaderboard.savePassword(name, pass);
      if (!save.ok) {
        this.setAccountError(this.accountErrorText(save, "Не удалось сохранить пароль"));
        this.allowAccountEscape(save);
        return;
      }

      const wasChange = mode === "change";
      this.unlockAccount(name, wasChange);
      this.closeAccountModal(true);
      this.toast(wasChange ? "Пароль изменён" : "Пароль сохранён");
    } finally {
      this.dom.accountSubmit.disabled = false;
    }
  }

  accountErrorText(res, fallback) {
    if (res?.reason === "offline") return "Нет сети — проверьте подключение";
    if (res?.reason === "off") return "Облако не подключено";
    if (res?.detail) return `${fallback}: ${res.detail}`;
    return fallback;
  }

  allowAccountEscape(res) {
    if (!this.accountModal) return;
    if (res?.reason !== "offline" && res?.reason !== "error") return;
    this.authOffline = true;
    this.accountModal.offline = true;
    this.accountModal.allowClose = true;
    this.dom.accountCancel.hidden = false;
    this.dom.accountCancel.textContent = "Продолжить без входа";
    this.dom.accountHint.textContent = "Облако сейчас недоступно — можно играть без входа.";
  }

  unlockAccount(name, reopenChange = true) {
    const finishChange = reopenChange && this.pendingPasswordChange;
    this.authUser = playerKey(name);
    this.authUnlocked = true;
    this.authOffline = false;
    this.pendingPasswordChange = false;
    this.devStatus = Boolean(this.accountRowDev);
    this.refreshDevTools();
    if (this.state === "records") this.loadRecords();
    if (this.state === "changelog") this.renderChangelog();
    if (this.state === "shop") this.renderShop();
    if (finishChange) {
      window.setTimeout(() => this.openAccountModal("change"), 320);
    }
  }

  requestPasswordChange() {
    if (!this.leaderboard.enabled) {
      this.toast("Облако не подключено — пароль не сменить");
      return;
    }
    if (!getName()) {
      this.openNameModal(true, () => this.requestPasswordChange());
      return;
    }
    if (this.isAccountUnlocked()) {
      this.openAccountModal("change");
    } else {
      this.pendingPasswordChange = true;
      this.openAccountModal("auto");
    }
  }

  /** Метка разработчика: только для olegus202, видна всем игрокам. */
  async toggleDev(player, next) {
    if (!this.isBadgeAdmin()) {
      this.toast("Метку разработчика может ставить только olegus202");
      return;
    }
    if (!player) return;
    const res = await this.leaderboard.setDev(player, next);
    if (!res.ok) {
      this.toast(`Не удалось сохранить метку: ${res.detail || "нет связи с облаком"}`);
      return;
    }
    const entry = (this.recordsData || []).find(
      (row) => (row.player || playerKey(row.name)) === player
    );
    if (entry) entry.dev = next;

    // если olegus202 пометил сам себя, инструменты доступны сразу, без входа
    if (player === playerKey(getName())) {
      this.devStatus = Boolean(next);
      this.refreshDevTools();
      if (this.state === "changelog") this.renderChangelog();
      if (this.state === "shop") this.renderShop();
    }

    this.renderRecords();
    this.toast(next ? "Метка разработчика поставлена" : "Метка разработчика снята");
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
