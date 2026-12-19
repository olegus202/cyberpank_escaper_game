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
import { isPasswordValid, PASSWORD_LIMITS, hashPassword, createSalt } from "./core/password.js";
import { Profile } from "./core/profile.js";
import {
  LOGIN_CYCLE,
  LOGIN_REWARDS,
  claimLoginReward,
  emptyLoginState,
  loginRewardInfo,
  normalizeLoginState,
} from "./core/loginRewards.js";
import {
  ROLE_ADMIN,
  ROLE_DEVELOPER,
  ROLE_NONE,
  normalizeRole,
  roleBadge,
  roleLabel,
} from "./core/roles.js";
import {
  DEFAULT_ITEM_BG,
  DEFAULT_ITEM_COLOR,
  SKIN_ACCESS_LABELS,
  SKIN_FX_DEFS,
  SKIN_FX_GROUPS,
  SKIN_PALETTE_KEYS,
  SKIN_PALETTE_LABELS,
  defaultSkinDraft,
  formatFxValue,
  generateApplicationId,
  generateReviewId,
  hexToInt,
  intToHex,
  isNeutralFx,
  normalizeApplications,
  normalizeChangelog,
  normalizeCustomSkin,
  normalizeCustomSkins,
  normalizeModeration,
  normalizeReviews,
  normalizeSkinAccess,
  normalizeSkinAccessMap,
} from "./core/content.js";
import {
  applyRunToProgress,
  dayKey,
  emptyQuestProgress,
  generateDaily,
  generateWeekly,
  normalizeQuestProgress,
  normalizeQuests,
  periodLabel,
  periodTimeLeft,
  questIcon,
  questReward,
  questTitle,
  recordQuestMetric,
  weekKey,
} from "./core/quests.js";
import {
  SKIN_BASE_HEX,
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

/**
 * Локальный запуск через start.bat выставляет VITE_DEV_ADMIN=1: в этом
 * режиме панель разработчика доступна без облачного статуса и пароля.
 * В собранной игре (GitHub Actions) переменной нет, поэтому панель
 * по-прежнему открывается только по роли из облака.
 */
const DEV_ADMIN = String(import.meta.env?.VITE_DEV_ADMIN || "") === "1";

/** Локальный прогресс квестов: набор общий, а выполнение — у каждого своё. */
const QUEST_PROGRESS_KEY = "cyberpank-escaper.quests.v1";

/** Серия ежедневных входов и её награды — тоже локальные. */
const LOGIN_STATE_KEY = "cyberpank-escaper.login.v1";

/** Доверенное устройство: локальный токен, в облаке — только его хэш. */
const DEVICE_TRUST_KEY = "cyberpank-escaper.trust.v1";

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

    // ранг приходит из accounts при входе в аккаунт: админ или разработчик
    this.roleStatus = ROLE_NONE;
    this.accountRowRole = ROLE_NONE;
    this.accountRowGrantedBy = "";
    this.roleMap = new Map();
    // админ-панель: у разработчика включена всегда, админ включает вручную
    this.adminPanelOpen = false;
    this.adminPanelOn = false;
    this.adminSkinId = "";
    this.devRunCounts = true;
    this.runNonScoring = false;
    // «Пиксели»: пиксельные здания и низкие барьеры (переключаются до забега)
    this.pixelBuildings = false;
    this.pixelToggleToken = 0;
    // редактор лидерборда (глобальные правки поверх content/leaderboard)
    this.leaderboardEditorOpen = false;
    this.leaderboardSaving = false;
    this.leaderboardOverrides = {};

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
    // заявки в команду: их читает и обрабатывает только olegus202
    this.applications = [];
    this.applicationsSaving = false;
    this.requestsOpen = false;
    this.requestsHideTimer = 0;
    this.roleHelpOpen = false;
    // отзывы игроков (content/reviews)
    this.reviews = [];
    this.reviewsOpen = false;
    this.reviewsSaving = false;
    this.reviewsHideTimer = 0;
    this.reviewsLoaded = false;
    // результат последнего забега — для текста «поделиться»
    this.lastRunStats = null;
    // модерация: предупреждение/бан текущего игрока и карта правок
    this.moderation = null;
    this.moderationMap = null;
    this.moderationList = [];
    this.moderationForce = null;
    this.moderationLoading = false;
    this.moderationChecked = false;
    this.noticeData = null;
    this.noticeOpen = false;
    this.noticeHideTimer = 0;
    this.feedbackHideTimer = 0;
    // доступ к скинам: карта `{ skinId: "admin" | "developer" }`
    this.skinAccess = {};
    // квесты: общий набор из облака + локальный прогресс
    this.quests = null;
    this.questProgress = this.readQuestProgress();
    this.questsOpen = false;
    this.questsHideTimer = 0;
    this.questsLoading = false;
    this.questsLoaded = false;
    this.questsStatus = "";
    // награды за ежедневный вход: серия, лучшая серия, всего получено
    this.loginState = this.readLoginState();
    this.loginOpen = false;
    this.loginHideTimer = 0;
    this.loginPromptTimer = 0;
    // «Позже» больше не напоминает в этот же день
    this.loginPromptDismissedDay = "";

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
    // «Неон-бит» должен стартовать сразу с трека из bonus/: пока игрок в
    // меню, заранее скачиваем и декодируем следующий трек плейлиста.
    this.audio.prepareBonusTrack().catch(() => {});
    this.scheduleNamePrompt();
    this.scheduleAccountPrompt();
    // переименование/бан могли выдать, пока игра была закрыта: подтягиваем
    // сразу, чтобы окно входа уже спрашивало новый позывной
    if (this.leaderboard.enabled && getName()) this.refreshModeration();
    this.renderChangelog();
    this.refreshQuestBadge();
    this.loadContent();

    this.game.onGameOver = (stats, type) => this.handleGameOver(stats, type);

    window.addEventListener("resize", () => this.onResize());
    // шрифты подгружаются позже и меняют высоту текста в меню
    if (document.fonts?.ready?.then) {
      document.fonts.ready.then(() => this.syncScreenScroll()).catch(() => {});
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "playing") this.pause();
      if (!document.hidden) {
        this.refreshAccountRole();
        // за ночь мог наступить новый день — напоминаем о награде
        this.scheduleLoginRewardPrompt(400);
      }
    });
    // статус может снять olegus202, пока игрок в меню: панель должна
    // погаснуть без перезагрузки страницы
    window.setInterval(() => {
      if (!this.accountModal && this.isAccountUnlocked()) this.refreshAccountRole();
    }, 60000);

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  /* ================================================================ */
  cacheDom() {
    this.dom = {
      screens: Array.from(document.querySelectorAll(".screen")),
      menuScreen: document.getElementById("screen-menu"),
      menuActions: document.querySelector("#screen-menu .menu-actions"),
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
      hudBonus: document.getElementById("hud-bonus"),
      doubleBar: document.getElementById("double-bar"),
      bonusBar: document.getElementById("bonus-bar"),
      hudShield: document.getElementById("hud-shield"),
      hudShieldLabel: document.getElementById("hud-shield-label"),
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
      overSocial: document.getElementById("over-social"),
      overSocialNetworks: document.getElementById("over-social-networks"),
      shareNative: document.getElementById("share-native"),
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
      accountTrustRow: document.getElementById("account-trust-row"),
      accountTrust: document.getElementById("account-trust"),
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
      seAccess: document.getElementById("se-access"),
      questsModal: document.getElementById("quests-modal"),
      questsDaily: document.getElementById("quests-daily"),
      questsWeekly: document.getElementById("quests-weekly"),
      questsDailyPeriod: document.getElementById("quests-daily-period"),
      questsWeeklyPeriod: document.getElementById("quests-weekly-period"),
      questsDailyTimer: document.getElementById("quests-daily-timer"),
      questsWeeklyTimer: document.getElementById("quests-weekly-timer"),
      questsStatus: document.getElementById("quests-status"),
      questBadges: Array.from(document.querySelectorAll("[data-quests-badge]")),
      loginModal: document.getElementById("login-modal"),
      loginDays: document.getElementById("login-days"),
      loginDaysModal: document.getElementById("login-days-modal"),
      loginStreakLabel: document.getElementById("login-streak-label"),
      loginTimer: document.getElementById("login-streak-timer"),
      loginStatus: document.getElementById("login-status"),
      loginStatusModal: document.getElementById("login-status-modal"),
      loginClaim: document.getElementById("login-claim"),
      loginClaimModal: document.getElementById("login-claim-modal"),
      adminButtons: Array.from(document.querySelectorAll('[data-action="open-admin"]')),
      adminPanel: document.getElementById("admin-panel"),
      adminKicker: document.getElementById("admin-kicker"),
      adminRoleLine: document.getElementById("admin-role-line"),
      adminRoleMark: document.getElementById("admin-role-mark"),
      adminEnabled: document.getElementById("admin-enabled"),
      adminEnableLabel: document.getElementById("admin-enable-label"),
      adminModeNote: document.getElementById("admin-mode-note"),
      adminPauseNote: document.getElementById("admin-pause-note"),
      adminPauseSection: document.getElementById("admin-pause-section"),
      adminNeonBtn: document.getElementById("admin-neon-btn"),
      adminDevSection: document.getElementById("admin-dev-section"),
      adminSpeed: document.getElementById("admin-speed"),
      adminSpeedOut: document.getElementById("admin-speed-out"),
      adminRunCounts: document.getElementById("admin-run-counts"),
      adminPixels: document.getElementById("admin-pixels"),
      adminPixelsNote: document.getElementById("admin-pixels-note"),
      leaderboardEditor: document.getElementById("leaderboard-editor"),
      leList: document.getElementById("le-list"),
      leStatus: document.getElementById("le-status"),
      leSearch: document.getElementById("le-search"),
      ceSearch: document.getElementById("ce-search"),
      seSearch: document.getElementById("se-search"),
      recordsLegendToggle: document.getElementById("records-legend-toggle"),
      recordsLegendBody: document.getElementById("records-legend-body"),
      applyOpen: document.getElementById("apply-open"),
      applyModal: document.getElementById("apply-modal"),
      applyRole: document.getElementById("apply-role"),
      applyText: document.getElementById("apply-text"),
      applyError: document.getElementById("apply-error"),
      applySend: document.getElementById("apply-send"),
      requestsOpen: document.getElementById("requests-open"),
      requestsCount: document.getElementById("requests-count"),
      requestsModal: document.getElementById("requests-modal"),
      rqList: document.getElementById("rq-list"),
      rqStatus: document.getElementById("rq-status"),
      adminRequestsBtn: document.getElementById("admin-requests-btn"),
      adminScore: document.getElementById("admin-score"),
      adminModBtn: document.getElementById("admin-mod-open"),
      moderationOpen: document.getElementById("moderation-open"),
      moderationModal: document.getElementById("moderation-modal"),
      modPlayer: document.getElementById("mod-player"),
      modNames: document.getElementById("mod-names"),
      modList: document.getElementById("mod-list"),
      modStatus: document.getElementById("mod-status"),
      modRename: document.getElementById("mod-rename"),
      modForce: document.getElementById("mod-force"),
      modForceNote: document.getElementById("mod-force-note"),
      modWarnText: document.getElementById("mod-warn-text"),
      modBanText: document.getElementById("mod-ban-text"),
      feedbackModal: document.getElementById("feedback-modal"),
      reviewsModal: document.getElementById("reviews-modal"),
      reviewsList: document.getElementById("reviews-list"),
      reviewsStatus: document.getElementById("reviews-status"),
      reviewText: document.getElementById("review-text"),
      reviewSend: document.getElementById("review-send"),
      noticeModal: document.getElementById("notice-modal"),
      noticeKicker: document.getElementById("notice-kicker"),
      noticeTitle: document.getElementById("notice-title"),
      noticeMark: document.getElementById("notice-mark"),
      noticeText: document.getElementById("notice-text"),
    };

    // hit flash element
    const flash = document.createElement("div");
    flash.id = "hit-flash";
    document.body.appendChild(flash);
    this.dom.hitFlash = flash;

    // бонусный оверлей: выше 3D и скан-линий, но ниже HUD (#ui z-index: 10)
    const bonusFx = document.createElement("div");
    bonusFx.id = "fx-bonus";
    bonusFx.setAttribute("aria-hidden", "true");
    document.body.appendChild(bonusFx);
    this.dom.bonusFx = bonusFx;
    this.bonusFxShown = false;
    this.toastTimer = null;
  }

  /* ================================================================ */
  setupInput() {
    this.input = new Input(this.canvas, {
      left: () => this.handleAction("left"),
      right: () => this.handleAction("right"),
      jump: () => {
        if (this.nameModal || this.accountModal || this.questsOpen || this.loginOpen) return;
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
      this.audio.prepareBonusTrack().catch(() => {});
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
    // снятая галочка — это отзыв доверия, даже если окно потом закрыли
    this.dom.accountTrust.addEventListener("change", () => {
      if (this.dom.accountTrust.checked) return;
      const name = getName();
      if (name) this.revokeDeviceTrust(name);
    });
    this.dom.accountModal.addEventListener("click", (event) => {
      if (event.target === this.dom.accountModal) this.closeAccountModal();
    });

    // --- роли: select стоит прямо в строке лидерборда ---
    document.getElementById("ui").addEventListener("change", (event) => {
      const select = event.target.closest("select[data-role-player]");
      if (select) {
        this.changeRole(select.dataset.rolePlayer, select.value, select);
        return;
      }
      const accessSelect = event.target.closest("select[data-skin-access]");
      if (accessSelect) {
        this.setSkinAccess(accessSelect.dataset.skinAccess, accessSelect.value);
        return;
      }
      if (event.target === this.dom.adminEnabled) {
        this.setAdminPanelOn(this.dom.adminEnabled.checked);
      } else if (event.target === this.dom.adminRunCounts) {
        this.setDevRunCounts(this.dom.adminRunCounts.checked);
      } else if (event.target === this.dom.adminPixels) {
        this.setPixelBuildings(this.dom.adminPixels.checked);
      }
    });

    this.dom.adminSpeed?.addEventListener("input", () => {
      const value = Number(this.dom.adminSpeed.value) || 1;
      if (this.dom.adminSpeedOut) {
        this.dom.adminSpeedOut.textContent = `×${value.toFixed(1)}`;
      }
      if (!this.isAdminMode() || this.state !== "paused") return;
      this.markAdminCheat();
      this.game.setAdminSpeedScale(value);
    });

    // --- поиск по вкладкам редакторов ---
    this.dom.ceSearch?.addEventListener("input", () => this.filterChangelogEditor());
    this.dom.seSearch?.addEventListener("input", () => this.renderSkinEditorList());
    this.dom.leSearch?.addEventListener("input", () => this.filterLeaderboardEditor());
    this.dom.modPlayer?.addEventListener("input", () => this.clearModerationForce());
    this.dom.modRename?.addEventListener("input", () => this.clearModerationForce());

    // --- редакторы/панели: клик по фону и Esc закрывают окно ---
    [
      [this.dom.changelogEditor, () => this.closeChangelogEditor()],
      [this.dom.skinEditor, () => this.closeSkinEditor()],
      [this.dom.adminPanel, () => this.closeAdminPanel()],
      [this.dom.leaderboardEditor, () => this.closeLeaderboardEditor()],
      [this.dom.applyModal, () => this.closeApplyModal()],
      [this.dom.requestsModal, () => this.closeRequestsModal()],
      [this.dom.feedbackModal, () => this.closeFeedbackModal()],
      [this.dom.reviewsModal, () => this.closeReviewsModal()],
      [this.dom.moderationModal, () => this.closeModerationModal()],
      [this.dom.questsModal, () => this.closeQuestsModal()],
      [this.dom.loginModal, () => this.closeLoginModal()],
      [this.dom.noticeModal, () => this.closeNotice()],
    ].forEach(([modal, close]) => {
      if (!modal) return;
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
      case "open-admin":
        this.openAdminPanel();
        break;
      case "close-admin":
        this.closeAdminPanel();
        break;
      case "admin-open-shop":
        this.closeAdminPanel();
        this.openShop();
        break;
      case "admin-boost":
        this.useAdminPower("boost");
        break;
      case "admin-shield":
        this.useAdminPower("shield");
        break;
      case "admin-magnet":
        this.useAdminPower("magnet");
        break;
      case "admin-double":
        this.useAdminPower("double");
        break;
      case "admin-neon":
        this.useAdminPower("neon");
        break;
      case "admin-shake":
        this.useAdminPower("shake");
        break;
      case "admin-reset":
        this.useAdminPower("reset");
        break;
      case "admin-skin":
        if (button?.dataset.skin) this.useAdminSkin(button.dataset.skin);
        break;
      case "admin-skin-clear":
        this.clearAdminSkin();
        break;
      case "admin-score-apply":
        this.applyAdminScore();
        break;
      case "open-moderation":
        this.openModerationModal();
        break;
      case "close-moderation":
        this.closeModerationModal();
        break;
      case "mod-refresh":
        this.loadModerationPanel(true);
        break;
      case "mod-check":
        this.checkModerationTarget();
        break;
      case "mod-select":
        if (button?.dataset.player) this.selectModerationPlayer(button.dataset.player);
        break;
      case "mod-rename":
        this.moderateRename(false);
        break;
      case "mod-rename-force":
        this.moderateRename(true);
        break;
      case "mod-warn":
        this.moderateWarning(true);
        break;
      case "mod-warn-clear":
        this.moderateWarning(false);
        break;
      case "mod-ban":
        this.moderateBan(true);
        break;
      case "mod-unban":
        this.moderateBan(false);
        break;
      case "open-leaderboard-editor":
        this.openLeaderboardEditor();
        break;
      case "le-refresh":
        this.loadLeaderboardEditor();
        break;
      case "le-apply":
        this.applyLeaderboardRow(button);
        break;
      case "le-hide":
        this.hideLeaderboardRow(button);
        break;
      case "le-restore":
        this.restoreLeaderboardRow(button);
        break;
      case "le-close":
        this.closeLeaderboardEditor();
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
      case "se-reset-fx":
        this.resetSkinFx();
        break;
      case "se-reset-palette":
        this.resetSkinPalette();
        break;
      case "toggle-role-help":
        this.toggleRoleHelp();
        break;
      case "open-feedback":
        this.openFeedbackModal();
        break;
      case "close-feedback":
        this.closeFeedbackModal();
        break;
      case "open-apply":
        this.closeFeedbackModal(true);
        this.openApplyModal();
        break;
      case "open-reviews":
        this.closeFeedbackModal(true);
        this.openReviewsModal();
        break;
      case "reviews-refresh":
        this.loadReviews(true);
        break;
      case "review-send":
        this.sendReview();
        break;
      case "close-reviews":
        this.closeReviewsModal();
        break;
      case "over-review":
        this.openReviewsModal();
        break;
      case "share-telegram":
        this.shareRunTo("telegram");
        break;
      case "share-whatsapp":
        this.shareRunTo("whatsapp");
        break;
      case "share-vk":
        this.shareRunTo("vk");
        break;
      case "share-native":
        this.shareRunNative();
        break;
      case "share-copy":
        this.copyRunLink();
        break;
      case "close-notice":
        this.closeNotice();
        break;
      case "apply-send":
        this.submitApplication();
        break;
      case "apply-cancel":
        this.closeApplyModal();
        break;
      case "open-requests":
        this.openRequestsModal();
        break;
      case "rq-refresh":
        this.loadApplications();
        break;
      case "rq-accept":
        if (button?.dataset.id) this.acceptApplication(button.dataset.id);
        break;
      case "rq-decline":
        if (button?.dataset.id) this.declineApplication(button.dataset.id);
        break;
      case "rq-close":
        this.closeRequestsModal();
        break;
      case "change-password":
        this.requestPasswordChange();
        break;
      case "forget-device":
        this.forgetDeviceTrust();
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
      case "open-quests":
        this.openQuestsModal();
        break;
      case "close-quests":
        this.closeQuestsModal();
        break;
      case "quests-refresh":
        this.refreshQuests(true);
        break;
      case "quest-claim":
        this.claimQuest(button?.dataset.section, button?.dataset.quest);
        break;
      case "login-claim":
        this.claimLogin();
        break;
      case "close-login":
        this.closeLoginModal();
        break;
      case "login-open-quests":
        this.closeLoginModal(true);
        this.openQuestsModal();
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
    if (this.loginOpen) {
      this.closeLoginModal();
      return;
    }
    if (this.questsOpen) {
      this.closeQuestsModal();
      return;
    }
    if (this.adminPanelOpen) {
      this.closeAdminPanel();
      return;
    }
    if (this.leaderboardEditorOpen) {
      this.closeLeaderboardEditor();
      return;
    }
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
    if (this.questsOpen || this.loginOpen) return;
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
    const skin = findSkin(this.currentSkinId());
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
    if (this.isBanned()) {
      this.showBanNotice();
      return;
    }
    // позывной могли изменить, пока игра была закрыта
    if (this.leaderboard.enabled) this.adoptRenameIfAny();
    // новый день/неделя: набор квестов обновляется при входе первого игрока
    this.refreshQuests();
    this.audio.resume();
    if (!this.audio.musicOn) this.audio.startMusic();
    this.audio.prepareBonusTrack().catch(() => {});
    this.transition(() => {
      this.prepareRunScoring();
      this.active = this.game;
      this.game.reset();
      this.state = "playing";
      this.showScreens(["hud"]);
      this.resetHudCache();
      this.showHint();
      this.showSkinPerk();
      if (this.runNonScoring) {
        this.toast("АДМИН-ЗАБЕГ · результат не попадёт в лидерборды");
      }
      this.audio.setDucked(false);
      this.audio.sfx("start");
    });
  }

  restart() {
    if (this.state === "playing" || this.state === "paused" || this.state === "gameover") {
      if (this.isBanned()) {
        this.showBanNotice();
        return;
      }
      if (this.leaderboard.enabled) this.adoptRenameIfAny();
      this.refreshQuests();
      this.audio.prepareBonusTrack().catch(() => {});
      this.transition(() => {
        this.prepareRunScoring();
        this.active = this.game;
        this.game.reset();
        this.state = "playing";
        this.showScreens(["hud"]);
        this.resetHudCache();
        this.showHint();
        this.showSkinPerk();
        if (this.runNonScoring) {
          this.toast("АДМИН-ЗАБЕГ · результат не попадёт в лидерборды");
        }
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
    this.audio.pauseBonus();
    this.audio.sfx("click");
    // если статус сняли в облаке, панель должна погаснуть при паузе
    this.refreshAccountRole();
    this.refreshAdminPanel();
  }

  resume() {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.showScreens(["hud"]);
    this.audio.setDucked(false);
    this.audio.resumeBonus();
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
    if (this.game?.adminNeonActive) {
      // Админский «Неон-бит» не теряем на развилке: ждём выбора и
      // продолжаем с оставшимися секундами при возврате в игру.
      this.audio.pauseBonus();
    } else {
      this.audio.stopBonusMusic();
      this.game?.stopAdminNeon(true);
    }
    if (this.dom.hudBonus) this.dom.hudBonus.hidden = true;
    this.audio.sfx("alarm");
  }

  chooseContinue() {
    if (this.state !== "choice") return;
    this.state = "playing";
    this.showScreens(["hud"]);
    this.audio.setDucked(false);
    this.audio.resumeBonus();
    this.audio.sfx("click");
    this.toast("Протокол отменён · на 5000 выедет полиция");
  }

  chooseNuke() {
    if (this.state !== "choice") return;
    this.state = "ending";
    this.showScreens(["hud"]);
    this.audio.setDucked(true);
    this.audio.stopBonusMusic();
    this.game.stopAdminNeon(true);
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

  onLocationIncoming(kind) {
    if (kind === "roof") {
      this.toast("ВПЕРЕДИ ВХОД В ЗДАНИЕ · ВЫХОД НА КРЫШИ");
    } else {
      this.toast("ВПЕРЕДИ ЛЮК · СПУСК В КАНАЛИЗАЦИЮ");
    }
  }

  onRoofStart() {
    // в отличие от коллектора погоня продолжается
    this.toast("ЗАБЕГ ПО КРЫШАМ · БИРЮЗА — ПРЫЖОК, МАДЖЕНТА — ПОДКАТ");
  }

  onRoofEnd() {
    this.toast("ТЫ ВЕРНУЛСЯ С КРЫШ НА УЛИЦУ");
  }

  toMenu() {
    this.transition(() => {
      this.active = this.menu;
      this.state = "menu";
      this.audio.stopBonusMusic();
      this.game.stopAdminNeon(true);
      this.showScreens(["menu"]);
      this.dom.hudPolice.hidden = true;
      this.updateBestUI();
      this.syncProfileUI();
      this.audio.setDucked(false);
      if (this.isOlegus202()) this.refreshApplications();
      if (this.leaderboard.enabled && this.isAccountUnlocked()) this.refreshModeration();
      this.refreshQuests();
    });
  }

  handleGameOver(stats, type = "crash") {
    if (this.state !== "playing" && this.state !== "ending") return;
    this.audio.stopBonusMusic();
    this.game?.stopAdminNeon(true);
    const scoring = !this.runNonScoring;
    const isRecord = scoring ? this.settings.submitScore(stats.score) : false;
    this.state = "gameover";
    this.showScreens(["hud", "gameover"]);
    this.dom.hudBoost.hidden = true;
    this.dom.hudMagnet.hidden = true;
    this.dom.hudDouble.hidden = true;
    this.dom.hudBonus.hidden = true;
    this.dom.hudShield.hidden = true;
    this.dom.hudPolice.hidden = true;
    this.dom.hudScreen.classList.remove("police");

    const panel = this.dom.overPanel;
    panel.classList.toggle("nuke", type === "nuke");
    panel.classList.toggle("police", type === "police");
    panel.classList.toggle("wrap", type === "wrap");

    if (type === "nuke") {
      this.dom.overKicker.textContent = "PROTOCOL-7 // ENDING 02 OF 03";
      this.dom.overTitle.textContent = "ЯДЕРНЫЙ УДАР";
      this.dom.overNote.textContent = "Ты нажал кнопку. Сектор стёрт с карты — и ты вместе с ним.";
    } else if (type === "police") {
      this.dom.overKicker.textContent = "CYBER POLICE // ENDING 01 OF 03";
      this.dom.overTitle.textContent = "ПОЛИЦИЯ СХВАТИЛА";
      this.dom.overNote.textContent = "Патруль настиг тебя после 5000 очков. Погоня окончена.";
    } else if (type === "ditch") {
      this.dom.overKicker.textContent = "SEWER FAILURE // RUN TERMINATED";
      this.dom.overTitle.textContent = "УПАЛ В КАНАЛИЗАЦИЮ";
      this.dom.overNote.textContent = "Ров с водой оказался глубже, чем казалось. Щит от падения не спасает.";
    } else if (type === "fall") {
      this.dom.overKicker.textContent = "ROOFTOP FAILURE // RUN TERMINATED";
      this.dom.overTitle.textContent = "СОРВАЛСЯ С КРЫШИ";
      this.dom.overNote.textContent = "Между зданиями не было ни площадки, ни дрона. Внизу тебя уже ждал патруль.";
    } else if (type === "wrap") {
      this.dom.overKicker.textContent = "LAUNDRY TRAP // ENDING 03 OF 03";
      this.dom.overTitle.textContent = "ЗАМОТАН В БЕЛЬЁ";
      this.dom.overNote.textContent = "Ты не успел проскользнуть под верёвкой. Простыни решили, что ты их сохнет уже достаточно.";
    } else {
      this.dom.overKicker.textContent = "CONNECTION LOST // ENDING 01 OF 03";
      this.dom.overTitle.textContent = "ТЕБЯ ПОЙМАЛИ";
      this.dom.overNote.textContent = "Ты врезался на скорости. Система забрала тебя.";
    }

    this.dom.overScore.textContent = formatNumber(stats.score);
    this.dom.overDist.textContent = formatNumber(stats.distance);
    this.dom.overCoins.textContent = formatNumber(stats.coins);
    this.dom.overBest.textContent = formatNumber(this.settings.getBest());
    this.dom.newRecord.classList.toggle("show", isRecord && stats.score > 0);
    this.updateBestUI();
    this.prepareGameOverSocial(stats);

    if (isRecord && stats.score > 0) {
      this.audio.sfx("record");
    }

    this.dom.overOnline.hidden = true;
    this.dom.overOnline.className = "over-online";

    // монеты забега падают в аккаунт: они копятся, тратятся в магазине
    // и именно они уходят в колонку «Монеты» онлайн-таблицы. Админ-забег
    // не должен незаметно улучшать аккаунт, иначе следующий честный
    // результат отправил бы начитерские монеты в сеть.
    if (scoring) {
      this.profile.addRun({
        score: stats.score,
        coins: stats.coins,
        distance: stats.distance,
        chips: stats.coins,
      });
      this.recordQuestRun(stats);
    }
    this.syncProfileUI();
    this.submitRun(stats);
    this.syncScreenScroll();
  }

  /* ================================================================ */
  /*  Отзыв и шеринг после поражения                                   */
  /* ================================================================ */

  /**
   * Показывает блок «Расскажи о игре». Ссылки на соцсети — только на
   * телефонах (там они открывают приложение), на ПК остаются отзыв и
   * копирование ссылки.
   */
  prepareGameOverSocial(stats) {
    this.lastRunStats = stats || null;
    const box = this.dom.overSocial;
    if (!box) return;
    box.hidden = false;
    const phone = this.isPhone();
    if (this.dom.overSocialNetworks) this.dom.overSocialNetworks.hidden = !phone;
    if (this.dom.shareNative) this.dom.shareNative.hidden = !phone || !this.canNativeShare();
  }

  isPhone() {
    try {
      if (window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches) return true;
    } catch {
      /* старые браузеры без matchMedia */
    }
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  }

  canNativeShare() {
    return typeof navigator !== "undefined" && typeof navigator.share === "function";
  }

  shareUrl() {
    try {
      const url = new URL(location.href);
      url.hash = "";
      url.search = "";
      return url.href;
    } catch {
      return location.href;
    }
  }

  runSharePayload() {
    const stats = this.lastRunStats || {};
    const score = Math.max(0, Math.floor(Number(stats.score) || 0));
    const url = this.shareUrl();
    const text =
      score > 0
        ? `Я набрал ${formatNumber(score)} очков в Cyberpank Escaper. Сможешь больше?`
        : "Попробуй Cyberpank Escaper — неоновый раннер по крышам и канализациям.";
    return { title: "Cyberpank Escaper", text, url };
  }

  shareRunTo(network) {
    const { url, text } = this.runSharePayload();
    const encodedUrl = encodeURIComponent(url);
    const encodedText = encodeURIComponent(text);
    let link = "";
    if (network === "telegram") {
      link = `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`;
    } else if (network === "whatsapp") {
      link = `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
    } else if (network === "vk") {
      link = `https://vk.com/share.php?url=${encodedUrl}&title=${encodedText}`;
    }
    if (!link) return;
    const anchor = document.createElement("a");
    anchor.href = link;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }

  async shareRunNative() {
    const payload = this.runSharePayload();
    if (!this.canNativeShare()) {
      this.copyRunLink();
      return;
    }
    try {
      await navigator.share(payload);
    } catch {
      /* игрок закрыл системное окно — это нормально */
    }
  }

  async copyRunLink() {
    const { url } = this.runSharePayload();
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      const field = document.createElement("textarea");
      field.value = url;
      field.setAttribute("readonly", "");
      field.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.append(field);
      field.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      field.remove();
    }
    this.toast(copied ? "Ссылка скопирована" : url);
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

    if (this.runNonScoring) {
      if (this.leaderboard.enabled) {
        box.hidden = false;
        box.className = "over-online warn";
        text.textContent = "АДМИН-ЗАБЕГ · не отправлен в лидерборды";
      } else {
        box.hidden = true;
      }
      this.syncScreenScroll();
      return;
    }

    if (this.isBanned()) {
      box.hidden = false;
      box.className = "over-online warn";
      text.textContent = "АККАУНТ ЗАБЛОКИРОВАН · результат не отправлен";
      this.syncScreenScroll();
      return;
    }

    const enabled = this.leaderboard.enabled;
    if (enabled) {
      // игрока могли переименовать, пока он бежал: подхватываем имя до
      // отправки, иначе результат ушёл бы под старым ником
      await this.adoptRenameIfAny();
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
      this.refreshQuests();
      return;
    }
    const token = ++this.changelogToken;
    const [changelogRes, skinsRes, accessRes] = await Promise.all([
      this.leaderboard.content("changelog"),
      this.leaderboard.content("skins"),
      this.leaderboard.content("skin-access"),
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
    if (accessRes.ok) this.applySkinAccess(accessRes.value);
    this.refreshQuests();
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

  /** Контент-редакторы — только разработчикам, панель — админам тоже. */
  refreshDevTools() {
    const dev = this.isDeveloper();
    if (this.dom.changelogEditBtn) {
      this.dom.changelogEditBtn.hidden = !dev;
    }
    if (this.dom.skinEditorBtn) {
      this.dom.skinEditorBtn.hidden = !dev;
    }
    const panelAllowed = dev || this.isAdmin();
    this.dom.adminButtons?.forEach((button) => {
      button.hidden = !panelAllowed;
    });
    if (!panelAllowed && this.adminPanelOpen) this.closeAdminPanel();
    this.refreshApplicationButtons();
    this.refreshAdminPanel();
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
    if (this.dom.ceSearch) this.dom.ceSearch.value = "";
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
      box.dataset.search = `${item.title} ${item.text}`.toLowerCase();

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
    this.filterChangelogEditor();
  }

  /** Поиск по вкладке «Плитки новостей»: прячем несовпадения, не теряя их. */
  filterChangelogEditor() {
    const host = this.dom.ceItems;
    if (!host) return;
    const query = (this.dom.ceSearch?.value || "").trim().toLowerCase();
    host.querySelectorAll(".editor-item").forEach((box) => {
      box.hidden = Boolean(query) && !String(box.dataset.search || "").includes(query);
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
    // удалённый кастомный скин не должен оставаться ни в профиле, ни в админ-обходе
    if (this.adminSkinId && !isKnownSkin(this.adminSkinId)) this.adminSkinId = "";
    this.applySkins();
    if (this.state === "shop") this.renderShop();
  }

  async refreshCustomSkins() {
    if (!this.leaderboard.enabled) return;
    const [skinsRes, accessRes] = await Promise.all([
      this.leaderboard.content("skins"),
      this.leaderboard.content("skin-access"),
    ]);
    if (skinsRes.ok) this.applyCustomSkins(skinsRes.value);
    // ограничения доступа могли поменять с другого устройства
    if (accessRes.ok) this.applySkinAccess(accessRes.value);
  }

  /* ---------- доступ к скинам (content/skin-access) ---------- */

  applySkinAccess(raw) {
    this.skinAccess = normalizeSkinAccessMap(raw);
    this.applySkins();
    if (this.dom.skinEditor && !this.dom.skinEditor.hidden) this.renderSkinAccess();
    if (this.state === "shop") this.renderShop();
  }

  skinAccessOf(id) {
    return normalizeSkinAccess(this.skinAccess?.[id]);
  }

  /**
   * «Все» — доступен каждому; «Админы» — админам и разработчикам (старшая
   * роль видит всё); «Разработчики» — только разработчикам и владельцу.
   */
  skinAllowed(id) {
    const access = this.skinAccessOf(id);
    if (access === "admin") return this.isAdmin() || this.isDeveloper();
    if (access === "developer") return this.isDeveloper();
    return true;
  }

  async setSkinAccess(id, rawAccess) {
    if (!this.isDeveloper()) {
      this.toast("Менять доступ к скинам может только разработчик");
      this.renderSkinAccess();
      return;
    }
    if (!isKnownSkin(id)) return;
    const skin = findSkin(id);
    const access = normalizeSkinAccess(rawAccess);
    if (access === "all") delete this.skinAccess[skin.id];
    else this.skinAccess[skin.id] = access;

    const res = await this.leaderboard.setContent("skin-access", this.skinAccess);
    this.toast(
      res.ok
        ? `«${skin.name}»: доступ — ${SKIN_ACCESS_LABELS[access]}`
        : "Доступ изменён локально · облако не ответило"
    );
    this.renderSkinAccess();
    this.applySkins();
    if (this.state === "shop") this.renderShop();
  }

  /** Таблица «Доступ» в редакторе скинов: базовые и кастомные в одном списке. */
  renderSkinAccess() {
    const host = this.dom.seAccess;
    if (!host) return;
    host.textContent = "";
    for (const skin of SKINS) {
      const row = document.createElement("div");
      row.className = "skin-access-row";

      const name = document.createElement("span");
      name.className = "skin-access-name";
      name.textContent = skin.name;
      if (skin.custom) {
        const tag = document.createElement("small");
        tag.textContent = " · кастомный";
        name.append(tag);
      }

      const select = document.createElement("select");
      select.dataset.skinAccess = skin.id;
      select.setAttribute("aria-label", `Доступ к скину ${skin.name}`);
      for (const value of ["all", "admin", "developer"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = SKIN_ACCESS_LABELS[value];
        select.append(option);
      }
      select.value = this.skinAccessOf(skin.id);
      row.append(name, select);
      host.append(row);
    }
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
      this.refreshAccountRole();
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  /**
   * Скин текущего забега. Админ может надеть недоступный скин из магазина:
   * это локальный обход, покупка в профиль не записывается.
   */
  currentSkinId() {
    if (this.adminSkinId && this.isAdminMode() && isKnownSkin(this.adminSkinId)) {
      return this.adminSkinId;
    }
    const id = this.profile.get("skin") || "classic";
    // скин могли закрыть после покупки: пока роль не позволяет — рисуем
    // классику, но выбор в профиле не затираем
    return this.skinAllowed(id) ? id : "classic";
  }

  /** Перекрашивает раннера в меню и в забеге в выбранный скин. */
  applySkins() {
    let id = this.currentSkinId();
    if (!isKnownSkin(id)) {
      // пока облако не ответило, кастомный скин может быть ещё не загружен:
      // выбор не затираем, но рисуем классику
      if (this.skinsResolved) {
        this.profile.select("classic");
        this.adminSkinId = "";
      }
      id = "classic";
    }
    if (this.menu?.runner) applySkin(this.menu.runner, id);
    if (this.game?.runner) applySkin(this.game.runner, id);
  }

  useAdminSkin(id) {
    if (!this.isAdminMode()) {
      this.toast("Сначала включите админ-панель");
      return;
    }
    const skin = findSkin(id);
    if (!skin) return;
    if (!this.skinAllowed(skin.id)) {
      this.toast("Этот скин доступен только разработчикам");
      return;
    }
    this.adminSkinId = skin.id;
    this.markAdminCheat();
    this.applySkins();
    this.audio.sfx("record");
    this.toast(`АДМИН-СКИН «${skin.name}» · результат не в зачёт`);
    this.renderShop();
  }

  clearAdminSkin() {
    if (!this.adminSkinId) return;
    this.adminSkinId = "";
    this.applySkins();
    this.toast("Админ-скин снят · снова выбран скин профиля");
    this.renderShop();
  }

  buySkin(id) {
    const skin = findSkin(id);
    if (!skin || this.profile.owns(skin.id)) return;
    if (!this.skinAllowed(skin.id)) {
      this.toast(`Скин доступен только: ${SKIN_ACCESS_LABELS[this.skinAccessOf(skin.id)]}`);
      return;
    }
    const result = this.profile.buy(skin.id, skin.price);
    if (!result.ok) {
      if (result.reason === "funds") {
        this.toast(`Не хватает ${formatNumber(result.missing)} монет`);
      }
      return;
    }
    this.adminSkinId = "";
    this.applySkins();
    this.audio.sfx("record");
    this.toast(`Скин «${skin.name}» куплен и надет`);
    this.renderShop();
    this.syncProfileUI();
  }

  selectSkin(id) {
    const skin = findSkin(id);
    if (!skin) return;
    if (!this.skinAllowed(skin.id)) {
      this.toast(`Скин доступен только: ${SKIN_ACCESS_LABELS[this.skinAccessOf(skin.id)]}`);
      return;
    }
    // бесплатный кастомный скин (цена 0) выдаётся сразу
    if (!this.profile.owns(skin.id) && skin.price <= 0) {
      this.profile.buy(skin.id, 0);
    }
    if (!this.profile.owns(skin.id)) return;
    if (!this.profile.select(skin.id).ok) return;
    this.adminSkinId = "";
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

    const adminMode = this.isAdminMode();
    for (const skin of SKINS) {
      const owned = this.profile.owns(skin.id);
      const adminActive = adminMode && this.adminSkinId === skin.id;
      const active = this.currentSkinId() === skin.id;
      const access = this.skinAccessOf(skin.id);
      const allowed = this.skinAllowed(skin.id);

      const card = document.createElement("article");
      card.className = "skin-card";
      if (active) card.classList.add("active");
      if (owned) card.classList.add("owned");
      if (adminActive) card.classList.add("admin-active");
      if (access !== "all") card.classList.add("restricted");
      if (!allowed) card.classList.add("locked");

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
      if (access !== "all") {
        const accessTag = document.createElement("span");
        accessTag.className = "skin-access-tag";
        accessTag.textContent = `🔒 Доступ: ${SKIN_ACCESS_LABELS[access]}`;
        body.append(accessTag);
      }

      const action = document.createElement("button");
      action.type = "button";
      action.className = "btn btn-sm";

      if (!allowed) {
        action.classList.add("btn-ghost");
        action.textContent =
          access === "developer" ? "Только для разработчиков" : "Только для админов";
        action.disabled = true;
      } else if (adminActive) {
        action.classList.add("btn-ghost");
        action.dataset.action = "admin-skin-clear";
        action.textContent = "Снять АДМИН";
      } else if (active) {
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
      price.textContent = adminActive
        ? "АДМИН · не в зачёт"
        : !allowed
          ? `доступ: ${SKIN_ACCESS_LABELS[access].toLowerCase()}`
          : owned
            ? "куплено"
            : skin.price > 0
              ? `${formatNumber(skin.price)} монет`
              : "бесплатно";

      const actions = document.createElement("div");
      actions.className = "skin-actions";
      actions.append(action);

      // недоступный платный скин можно надеть админской кнопкой
      if (adminMode && allowed && !owned && skin.price > 0 && !adminActive) {
        const adminButton = document.createElement("button");
        adminButton.type = "button";
        adminButton.className = "btn btn-ghost btn-sm admin-skin-btn";
        adminButton.dataset.action = "admin-skin";
        adminButton.dataset.skin = skin.id;
        adminButton.textContent = "🕹️ АДМИН";
        adminButton.title = "Надеть без покупки — только для админ-панели, не в зачёт";
        actions.append(adminButton);
      }

      const foot = document.createElement("div");
      foot.className = "skin-foot";
      foot.append(price, actions);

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
    if (this.dom.seSearch) this.dom.seSearch.value = "";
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
    this.renderSkinAccess();
  }

  renderSkinEditorList() {
    const host = this.dom.seList;
    if (!host) return;
    host.textContent = "";
    const query = (this.dom.seSearch?.value || "").trim().toLowerCase();
    const skins = getCustomSkins().filter(
      (skin) =>
        !query ||
        skin.name.toLowerCase().includes(query) ||
        skin.id.toLowerCase().includes(query)
    );
    if (!skins.length) {
      const empty = document.createElement("div");
      empty.className = "editor-skins-empty";
      empty.textContent = query
        ? "Ничего не найдено — измените запрос."
        : "Пока нет кастомных скинов.";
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
    const paletteNote = document.createElement("p");
    paletteNote.className = "editor-note";
    paletteNote.textContent =
      "Куртка и её тень — корпус; кожа и волосы — голова и руки; металл — вставки; " +
      "неон 1–3 — акцентные полосы; визор — очки; подошва — ступни.";
    const paletteReset = document.createElement("div");
    paletteReset.className = "editor-inline-actions";
    const paletteResetBtn = document.createElement("button");
    paletteResetBtn.type = "button";
    paletteResetBtn.className = "btn btn-ghost btn-xs";
    paletteResetBtn.dataset.action = "se-reset-palette";
    paletteResetBtn.textContent = "Вернуть классические цвета";
    paletteReset.append(paletteResetBtn);
    form.append(paletteTitle, paletteGrid, paletteNote, paletteReset);

    const fxTitle = document.createElement("div");
    fxTitle.className = "editor-section-title";
    fxTitle.textContent = "Способности и правила забега";
    const fxNote = document.createElement("p");
    fxNote.className = "editor-note";
    fxNote.textContent =
      "Нейтральное значение (×1, 0 очк., 0%) повторяет классический скин. " +
      "Ползунок показывает, что именно изменится в забеге.";
    form.append(fxTitle, fxNote);

    const fxGroupsWrap = document.createElement("div");
    fxGroupsWrap.className = "editor-fx-groups";
    for (const group of SKIN_FX_GROUPS) {
      const defs = SKIN_FX_DEFS.filter((def) => def.group === group.id);
      if (!defs.length) continue;
      const groupBox = document.createElement("div");
      groupBox.className = "editor-fx-group";
      const groupTitle = document.createElement("div");
      groupTitle.className = "editor-fx-group-title";
      groupTitle.textContent = group.label;
      groupBox.append(groupTitle);

      for (const def of defs) {
        const current = Number(draft.fx?.[def.key] ?? def.def);
        const row = document.createElement("label");
        row.className = "editor-fx-row";

        const head = document.createElement("span");
        head.className = "editor-fx-head";
        const name = document.createElement("b");
        name.textContent = def.label;
        const output = document.createElement("output");
        output.dataset.fxOutput = def.key;
        output.textContent = formatFxValue(def, current);
        output.classList.toggle("neutral", isNeutralFx(def, current));
        head.append(name, output);

        const slider = this.editorInput({
          type: "range",
          min: String(def.min),
          max: String(def.max),
          step: String(def.step),
          "data-se": `fx.${def.key}`,
          value: current,
        });
        slider.addEventListener("input", () => {
          const value = Number(slider.value);
          output.textContent = formatFxValue(def, value);
          output.classList.toggle("neutral", isNeutralFx(def, value));
        });

        const hint = document.createElement("small");
        hint.className = "editor-fx-hint";
        hint.textContent = def.hint;

        row.append(head, slider, hint);
        groupBox.append(row);
      }
      fxGroupsWrap.append(groupBox);
    }
    const fxReset = document.createElement("div");
    fxReset.className = "editor-inline-actions";
    const fxResetBtn = document.createElement("button");
    fxResetBtn.type = "button";
    fxResetBtn.className = "btn btn-ghost btn-xs";
    fxResetBtn.dataset.action = "se-reset-fx";
    fxResetBtn.textContent = "Сбросить способности к классике";
    fxReset.append(fxResetBtn);
    form.append(fxGroupsWrap, fxReset);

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
        ": game, app, world, player, runner, skin, fx, dt, time, speed, score, distance, coins, lane, phase, sewer, roof, location, toast. После трёх ошибок код отключается до конца забега."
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

  /** Вернуть все способности к нейтральным значениям классики. */
  resetSkinFx() {
    if (!this.skinDraft) return;
    this.readSkinEditor();
    this.skinDraft.fx = Object.fromEntries(
      SKIN_FX_DEFS.map((def) => [def.key, def.def])
    );
    this.renderSkinEditorForm();
    this.setEditorError(this.dom.seError, "");
  }

  /** Вернуть палитру к базовым цветам, не трогая название и цену. */
  resetSkinPalette() {
    if (!this.skinDraft) return;
    this.readSkinEditor();
    this.skinDraft.palette = Object.fromEntries(
      SKIN_PALETTE_KEYS.map((key) => [key, hexToInt(SKIN_BASE_HEX[key])])
    );
    this.renderSkinEditorForm();
    this.setEditorError(this.dom.seError, "");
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
    const [res, roleMap] = await Promise.all([
      this.leaderboard.top(100, field),
      this.leaderboard.roleFlags(),
    ]);
    if (token !== this.recordsToken || this.state !== "records") return;

    this.roleMap = roleMap;
    this.syncSelfRole(roleMap);
    const all = res.scores || [];
    const scores = all.slice(0, 20);
    // ранги живут отдельно от очков — подмешиваем их к строкам
    scores.forEach((entry) => {
      const key = entry.player || playerKey(entry.name);
      const info = roleMap.get(key);
      entry.role = info?.role || (entry.dev ? ROLE_DEVELOPER : ROLE_NONE);
      entry.grantedBy = info?.grantedBy || "";
      entry.dev = entry.role === ROLE_DEVELOPER;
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
    const canManage = this.canManageRoles();

    const cell = (value, key, unit = "") => {
      const span = document.createElement("span");
      span.className = "records-cell";
      span.dataset.column = key;
      if (key === field) span.classList.add("active");
      const text = unit ? `${formatNumber(value)} ${unit}` : formatNumber(value);
      span.textContent = text;
      // длинное число не обрезаем многоточием — колонка чуть «съедает» кегль
      if (text.length >= 10) span.classList.add("len-l");
      else if (text.length >= 8) span.classList.add("len-m");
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

      const playerId = entry.player || playerKey(entry.name);
      const displayRole =
        playerId === "olegus202" ? ROLE_DEVELOPER : entry.role || ROLE_NONE;

      if (displayRole) {
        const badge = document.createElement("span");
        badge.className = `dev-badge role-${displayRole}`;
        badge.textContent = roleBadge(displayRole);
        badge.title = roleLabel(displayRole);
        badge.setAttribute("aria-label", roleLabel(displayRole));
        nameRow.append(badge);
      }

      if (canManage) {
        const select = document.createElement("select");
        select.className = "role-select";
        select.dataset.rolePlayer = playerId;
        select.dataset.roleCurrent = displayRole;
        select.title = "Статус игрока";
        select.setAttribute("aria-label", `Статус игрока ${entry.name}`);
        [
          [ROLE_NONE, "—"],
          [ROLE_ADMIN, "🕹️"],
          [ROLE_DEVELOPER, "🛠️"],
        ].forEach(([value, label]) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = label;
          if (value === ROLE_DEVELOPER && !this.isOlegus202()) option.disabled = true;
          select.append(option);
        });
        select.value = displayRole;
        const protectedRole =
          playerId === "olegus202" ||
          (entry.grantedBy === "olegus202" && !this.isOlegus202()) ||
          (displayRole === ROLE_DEVELOPER && !this.isOlegus202());
        select.disabled = protectedRole;
        if (protectedRole) {
          select.title =
            playerId === "olegus202"
              ? "Статус olegus202 изменить нельзя"
              : "Этот статус может изменить только olegus202";
        }
        nameRow.append(select);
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
    this.resetRoleState();
    if (!this.leaderboard.enabled) return;
    window.setTimeout(() => {
      if (!this.nameModal && !this.accountModal) this.openAccountModal("auto");
    }, 320);
  }

  isAccountUnlocked() {
    const name = getName();
    return Boolean(name) && this.authUnlocked && this.authUser === playerKey(name);
  }

  /** olegus202 — владелец проекта, его статус защищён от снятия. */
  isOlegus202() {
    return this.isAccountUnlocked() && playerKey(getName()) === "olegus202";
  }

  /** Старое имя оставлено для совместимости: роли меняет только olegus202. */
  isBadgeAdmin() {
    return this.isOlegus202();
  }

  isDeveloper() {
    if (DEV_ADMIN) return true;
    return (
      this.isAccountUnlocked() &&
      (this.roleStatus === ROLE_DEVELOPER || this.isOlegus202())
    );
  }

  isAdmin() {
    return this.isAccountUnlocked() && this.roleStatus === ROLE_ADMIN;
  }

  /**
   * Админ-режим: у разработчика всегда включён, админ включает его сам.
   * Если статус сняли, оба метода возвращают false — панель гаснет.
   */
  isAdminMode() {
    return this.isDeveloper() || (this.isAdmin() && this.adminPanelOn);
  }

  canManageRoles() {
    return this.isDeveloper();
  }

  resetRoleState() {
    this.roleStatus = ROLE_NONE;
    this.accountRowRole = ROLE_NONE;
    this.accountRowGrantedBy = "";
    this.roleMap = new Map();
    this.adminPanelOpen = false;
    this.adminPanelOn = false;
    this.adminSkinId = "";
    this.runNonScoring = false;
    this.resetPixelBuildings();
    this.game?.stopAdminNeon(true);
    this.applications = [];
    if (this.requestsOpen) this.closeRequestsModal();
    this.applySkins();
    this.refreshDevTools();
  }

  /** Если статус сняли/выдали в облаке, панель реагирует без перезахода. */
  syncSelfRole(roleMap) {
    if (!this.isAccountUnlocked() || this.isOlegus202()) return;
    const self = playerKey(getName());
    const info = roleMap.get(self);
    const next = info?.role || ROLE_NONE;
    if (next === this.roleStatus) return;
    this.roleStatus = next;
    this.accountRowRole = next;
    this.accountRowGrantedBy = info?.grantedBy || "";
    this.adminPanelOn = false;
    this.adminSkinId = "";
    this.resetPixelBuildings();
    this.game?.stopAdminNeon(true);
    this.applySkins();
    this.refreshDevTools();
    if (this.adminPanelOpen) {
      this.closeAdminPanel();
      this.toast("Статус изменился — админ-панель выключена");
    }
    if (this.state === "shop") this.renderShop();
    if (this.state === "changelog") this.renderChangelog();
  }

  async refreshAccountRole() {
    if (!this.leaderboard.enabled || !this.isAccountUnlocked()) return;
    if (this.isOlegus202()) {
      this.roleStatus = ROLE_DEVELOPER;
      this.refreshDevTools();
      this.refreshApplications();
      return;
    }
    const res = await this.leaderboard.account(getName());
    if (!res.ok) return;
    const next = res.row?.role || ROLE_NONE;
    if (next === this.roleStatus) return;
    this.roleStatus = next;
    this.accountRowRole = next;
    this.accountRowGrantedBy = res.row?.grantedBy || "";
    this.adminPanelOn = false;
    this.adminSkinId = "";
    this.resetPixelBuildings();
    this.game?.stopAdminNeon(true);
    this.applySkins();
    this.refreshDevTools();
    if (this.adminPanelOpen) {
      this.closeAdminPanel();
      this.toast(
        next ? "Статус обновлён — панель снова доступна" : "Статус снят — админ-панель выключена"
      );
    }
    if (this.state === "shop") this.renderShop();
    if (this.state === "changelog") this.renderChangelog();
    if (this.state === "records") this.loadRecords();
  }

  prepareRunScoring() {
    if (this.isDeveloper()) {
      this.runNonScoring = !this.devRunCounts;
    } else if (this.isAdmin()) {
      this.runNonScoring = this.adminPanelOn;
    } else {
      this.runNonScoring = false;
    }
  }

  markAdminCheat() {
    // У админа включённая панель всегда выключает зачёт. У разработчика
    // зачёт определяется галочкой «Текущий и следующие забеги идут в зачёт»:
    // при включённой галочке тестовые ручки не должны молча лишать забег
    // квестов, очков и лидербордов.
    if (this.isDeveloper()) {
      this.runNonScoring = !this.devRunCounts;
    } else if (this.isAdminMode()) {
      this.runNonScoring = true;
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Доверенное устройство                                            */
  /* ---------------------------------------------------------------- */

  readDeviceTrust() {
    try {
      const raw = localStorage.getItem(DEVICE_TRUST_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data?.player || !data?.token) return null;
      return { player: playerKey(data.player), token: String(data.token) };
    } catch {
      return null;
    }
  }

  writeDeviceTrust(name, token) {
    try {
      localStorage.setItem(
        DEVICE_TRUST_KEY,
        JSON.stringify({ player: playerKey(name), token, ts: Date.now() })
      );
    } catch {
      /* приватный режим — просто не запоминаем устройство */
    }
  }

  clearLocalDeviceTrust() {
    try {
      localStorage.removeItem(DEVICE_TRUST_KEY);
    } catch {
      /* ignore */
    }
  }

  async rememberDeviceTrust(name) {
    const token = `${createSalt()}${createSalt()}`;
    const salt = createSalt();
    const res = await this.leaderboard.saveDeviceTrust(name, hashPassword(token, salt), salt);
    if (res.ok) this.writeDeviceTrust(name, token);
    else this.clearLocalDeviceTrust();
    return res;
  }

  async revokeDeviceTrust(name) {
    this.clearLocalDeviceTrust();
    if (name) await this.leaderboard.clearDeviceTrust(name);
  }

  async forgetDeviceTrust() {
    const name = getName();
    if (!name) return;
    const had = Boolean(this.readDeviceTrust());
    await this.revokeDeviceTrust(name);
    this.toast(had ? "Устройство больше не доверенное" : "Доверенных устройств нет");
  }

  async applyTrustChoice(name) {
    if (this.dom.accountTrust?.checked) return this.rememberDeviceTrust(name);
    return this.revokeDeviceTrust(name);
  }

  async tryTrustedLogin(name) {
    const local = this.readDeviceTrust();
    if (!local || local.player !== playerKey(name)) return false;
    const cloud = await this.leaderboard.deviceTrust(name);
    if (!cloud.ok) return false;
    if (!cloud.row) {
      this.clearLocalDeviceTrust();
      return false;
    }
    if (hashPassword(local.token, cloud.row.salt) !== cloud.row.hash) {
      this.clearLocalDeviceTrust();
      return false;
    }
    return true;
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

    let row = res.row;
    // аккаунт мог переехать на новое имя после переименования: подхватываем
    // его до вопроса о пароле, иначе игроку предложили бы «задать пароль»
    if (!row) {
      const next = await this.adoptRenameIfAny();
      if (!this.accountModal) return;
      if (next) {
        const retry = await this.leaderboard.account(next);
        if (!this.accountModal) return;
        row = retry.row || null;
      }
    }
    const hasPass = Boolean(row && row.passHash);
    const trustedName = getName();
    let target = mode;

    // Доверенное устройство: пароль уже вводили, поэтому облако отдаёт
    // только хэш токена — сверяем его с локальным токеном и входим без окна.
    if (
      hasPass &&
      !this.isAccountUnlocked() &&
      (mode === "auto" || mode === "login") &&
      (await this.tryTrustedLogin(trustedName))
    ) {
      if (!this.accountModal) return;
      this.accountRowRole = row.role || normalizeRole(row);
      this.accountRowGrantedBy = row.grantedBy || "";
      this.unlockAccount(trustedName, false);
      this.closeAccountModal(true);
      this.toast("Вход по доверенному устройству");
      return;
    }
    if (!this.accountModal) return;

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
    // роль запоминаем из только что прочитанной строки, но применяем
    // только после успешного входа
    if (row) {
      this.accountRowRole = row.role || normalizeRole(row);
      this.accountRowGrantedBy = row.grantedBy || "";
    }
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
    this.dom.accountTrustRow.hidden = busy || !(isLogin || isSet || isChange);
    this.dom.accountTrust.checked = true;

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
    this.resetRoleState();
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
          await this.applyTrustChoice(name);
          this.unlockAccount(name, true);
          this.closeAccountModal(true);
          this.toast("Вход выполнен");
          return;
        }
        if (res.reason === "missing") {
          // игрока могли переименовать модератором: аккаунт уже переехал на
          // новый ключ, и вход нужно повторить под новым позывным
          const renamed = await this.adoptRenameIfAny();
          if (renamed) {
            const retry = await this.leaderboard.verifyPassword(renamed, pass);
            if (retry.ok) {
              await this.applyTrustChoice(renamed);
              this.unlockAccount(renamed, true);
              this.closeAccountModal(true);
              this.toast(`Вход выполнен · новый позывной: ${renamed}`);
              return;
            }
          }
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
      // Смена пароля всегда сбрасывает старый доверенный токен, иначе
      // устройство продолжило бы входить со старым паролем.
      await this.revokeDeviceTrust(name);
      await this.applyTrustChoice(name);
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
    this.roleStatus =
      playerKey(name) === "olegus202"
        ? ROLE_DEVELOPER
        : this.accountRowRole || ROLE_NONE;
    this.adminPanelOn = false;
    this.adminSkinId = "";
    this.game?.stopAdminNeon(true);
    this.applySkins();
    this.refreshDevTools();
    if (this.isOlegus202()) this.refreshApplications();
    if (this.leaderboard.enabled) this.refreshModeration();
    if (this.state === "records") this.loadRecords();
    if (this.state === "changelog") this.renderChangelog();
    if (this.state === "shop") this.renderShop();
    this.renderLoginRewards();
    if (!finishChange) this.scheduleLoginRewardPrompt();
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

  /* ================================================================ */
  /*  Роли: разработчик назначает админов, olegus202 — всех             */
  /* ================================================================ */

  async changeRole(player, next, select = null) {
    const resetSelect = () => {
      if (select) select.value = select.dataset.roleCurrent || ROLE_NONE;
    };
    if (!this.canManageRoles()) {
      this.toast("Роли меняют только разработчики");
      resetSelect();
      return;
    }
    if (!player) return;
    const target = playerKey(player);
    const clean = [ROLE_NONE, ROLE_ADMIN, ROLE_DEVELOPER].includes(next)
      ? next
      : ROLE_NONE;
    if (target === "olegus202") {
      this.toast("Статус olegus202 изменить нельзя");
      resetSelect();
      return;
    }

    const info = this.roleMap.get(target) || { role: ROLE_NONE, grantedBy: "" };
    if (clean === info.role) return;

    if (!this.isOlegus202()) {
      if (info.role === ROLE_DEVELOPER || clean === ROLE_DEVELOPER) {
        this.toast("Назначать и снимать разработчиков может только olegus202");
        resetSelect();
        return;
      }
      if (info.grantedBy === "olegus202") {
        this.toast("Этот статус назначен olegus202 — изменить может только он");
        resetSelect();
        return;
      }
    }

    if (select) select.disabled = true;
    const actor = playerKey(getName());
    const res = await this.leaderboard.setRole(target, clean, actor);
    if (select) select.disabled = false;
    if (!res.ok) {
      this.toast(`Не удалось сохранить роль: ${res.detail || "нет связи с облаком"}`);
      resetSelect();
      return;
    }

    if (clean === ROLE_NONE) {
      this.roleMap.delete(target);
    } else {
      this.roleMap.set(target, { role: clean, grantedBy: actor });
    }

    if (target === actor) {
      this.roleStatus = clean;
      this.accountRowRole = this.roleStatus;
      this.accountRowGrantedBy = actor;
      this.adminPanelOn = false;
      this.adminSkinId = "";
      this.applySkins();
      this.refreshDevTools();
    }

    this.renderRecords();
    if (this.state === "changelog") this.renderChangelog();
    if (this.state === "shop") this.renderShop();
    this.refreshAdminPanel();
    this.toast(
      clean === ROLE_DEVELOPER
        ? "Назначен разработчик"
        : clean === ROLE_ADMIN
          ? "Назначен админ"
          : "Статус снят"
    );
  }

  /* ================================================================ */
  /*  Админ-панель                                                     */
  /* ================================================================ */

  async openAdminPanel() {
    if (!this.isAccountUnlocked() && !DEV_ADMIN) {
      this.toast("Войдите в аккаунт, чтобы открыть админ-панель");
      return;
    }
    await this.refreshAccountRole();
    if (!this.isDeveloper() && !this.isAdmin()) {
      this.toast("Нужен статус админа или разработчика");
      return;
    }
    if (this.isOlegus202()) this.refreshApplications();
    this.adminPanelOpen = true;
    const modal = this.dom.adminPanel;
    if (!modal) return;
    this.refreshAdminPanel();
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
  }

  closeAdminPanel() {
    this.adminPanelOpen = false;
    const modal = this.dom.adminPanel;
    if (!modal) return;
    modal.classList.remove("in");
    window.setTimeout(() => {
      if (!this.adminPanelOpen) modal.hidden = true;
    }, 220);
  }

  setAdminPanelOn(next) {
    if (!this.isAdmin()) {
      if (this.dom.adminEnabled) this.dom.adminEnabled.checked = this.isDeveloper();
      return;
    }
    this.adminPanelOn = Boolean(next);
    if (this.adminPanelOn) {
      this.markAdminCheat();
      if (this.state === "playing" || this.state === "paused") {
        this.toast("Админ-панель включена · этот забег не в зачёт");
      }
    } else {
      this.adminSkinId = "";
      this.game?.stopAdminNeon(true);
      this.applySkins();
      this.toast("Админ-панель выключена · обычные забеги");
      if (this.state === "shop") this.renderShop();
    }
    this.refreshAdminPanel();
  }

  setDevRunCounts(next) {
    this.devRunCounts = Boolean(next);
    if (this.isDeveloper() && (this.state === "playing" || this.state === "paused")) {
      this.runNonScoring = !this.devRunCounts;
      this.toast(
        this.runNonScoring
          ? "Этот забег больше не попадёт в лидерборды"
          : "Этот забег снова идёт в зачёт"
      );
    }
    this.refreshAdminPanel();
  }

  /** «Пиксели» доступны только до старта забега. */
  canTogglePixelBuildings() {
    return (
      !this.transitioning &&
      this.state !== "playing" &&
      this.state !== "paused" &&
      this.state !== "choice" &&
      this.state !== "ending"
    );
  }

  /** Сбрасывает «Пиксели» (например, если у игрока забрали ранг разработчика). */
  resetPixelBuildings() {
    if (!this.pixelBuildings) return;
    this.pixelBuildings = false;
    this.pixelToggleToken += 1;
    this.menu?.setPixelBuildings?.(false);
    this.game?.setPixelBuildings?.(false);
  }

  setPixelBuildings(next) {
    if (!this.isDeveloper()) {
      if (this.dom.adminPixels) this.dom.adminPixels.checked = this.pixelBuildings;
      return;
    }
    if (!this.canTogglePixelBuildings()) {
      if (this.dom.adminPixels) this.dom.adminPixels.checked = this.pixelBuildings;
      this.toast("Пиксели можно переключить только до забега");
      this.refreshAdminPanel();
      return;
    }
    const enabled = Boolean(next);
    this.pixelBuildings = enabled;
    const token = ++this.pixelToggleToken;
    const pending = [
      this.menu?.setPixelBuildings?.(enabled),
      this.game?.setPixelBuildings?.(enabled),
    ].filter(Boolean);
    this.refreshAdminPanel();

    const cancel = () => {
      if (token !== this.pixelToggleToken || !enabled) return;
      this.pixelBuildings = false;
      this.menu?.setPixelBuildings?.(false);
      this.game?.setPixelBuildings?.(false);
      this.toast("Не удалось загрузить пиксельные модели");
      this.refreshAdminPanel();
    };
    Promise.all(pending)
      .then((results) => {
        if (results.some((ok) => ok === false)) cancel();
      })
      .catch(cancel);
  }

  refreshAdminPanel() {
    const modal = this.dom.adminPanel;
    if (!modal) return;
    const dev = this.isDeveloper();
    const admin = this.isAdmin();
    const role = dev ? ROLE_DEVELOPER : admin ? ROLE_ADMIN : ROLE_NONE;
    if (!role) {
      if (this.adminPanelOpen) this.closeAdminPanel();
      return;
    }

    if (this.dom.adminKicker) {
      this.dom.adminKicker.textContent = `ADMIN CONSOLE // ${roleLabel(role).toUpperCase()}`;
    }
    if (this.dom.adminRoleMark) this.dom.adminRoleMark.textContent = roleBadge(role);
    if (this.dom.adminRoleLine) {
      this.dom.adminRoleLine.textContent = dev
        ? "🛠️ Разработчик · панель включена всегда · забег в зачёт по галочке"
        : this.adminPanelOn
          ? "🕹️ Админ · панель включена · забеги не отправляются в сеть"
          : "🕹️ Админ · панель выключена · обычная игра";
    }

    if (this.dom.adminEnabled) {
      this.dom.adminEnabled.checked = dev || this.adminPanelOn;
      this.dom.adminEnabled.disabled = dev;
    }
    if (this.dom.adminEnableLabel) {
      this.dom.adminEnableLabel.textContent = dev
        ? "Админ-панель всегда включена (разработчик)"
        : "Включить админ-панель";
    }
    if (this.dom.adminModeNote) {
      this.dom.adminModeNote.textContent = dev
        ? "Разработчик может менять лидерборды и контент. Галочка ниже решает, идёт ли текущий забег в зачёт; по умолчанию забег считается."
        : "Пока панель включена, админские эффекты и админ-скины не меняют лидерборды: забег не отправляется и монеты не начисляются.";
    }

    const active = this.isAdminMode();
    const paused = this.state === "paused";
    if (this.dom.adminPauseNote) {
      this.dom.adminPauseNote.textContent = !active
        ? "Включите админ-панель, чтобы использовать ручки."
        : paused
          ? "Игра на паузе — можно крутить скорость и выдавать бусты."
          : "Ручки доступны на экране паузы. Поставьте игру на паузу.";
    }
    this.dom.adminPauseSection
      ?.querySelectorAll("[data-admin-power]")
      .forEach((button) => {
        button.disabled = !active || !paused;
      });
    if (this.dom.adminNeonBtn) {
      const on = Boolean(this.game?.adminNeonActive || this.audio.bonusActive);
      this.dom.adminNeonBtn.classList.toggle("on", on);
      this.dom.adminNeonBtn.setAttribute("aria-pressed", on ? "true" : "false");
      this.dom.adminNeonBtn.textContent = on
        ? "✨ Неон-бит: ВКЛ"
        : "✨ Неон-бит";
    }
    if (this.dom.adminSpeed) {
      this.dom.adminSpeed.disabled = !active || !paused;
      const value = this.game?.adminSpeedScale || 1;
      this.dom.adminSpeed.value = String(value);
      if (this.dom.adminSpeedOut) this.dom.adminSpeedOut.textContent = `×${value.toFixed(1)}`;
    }
    if (this.dom.adminScore) {
      const enabled = active && paused;
      this.dom.adminScore.disabled = !enabled;
      // не перетираем число, пока его вводят вручную
      if (paused && document.activeElement !== this.dom.adminScore) {
        this.dom.adminScore.value = String(this.game?.getStats().score ?? 0);
      }
    }
    if (this.dom.adminDevSection) this.dom.adminDevSection.hidden = !dev;
    const owner = this.isOlegus202();
    if (this.dom.adminRequestsBtn) {
      this.dom.adminRequestsBtn.hidden = !owner;
    }
    if (this.dom.adminModBtn) {
      this.dom.adminModBtn.hidden = !owner;
    }
    if (this.dom.adminRunCounts) this.dom.adminRunCounts.checked = this.devRunCounts;
    if (this.dom.adminPixels) {
      const canPixels = this.canTogglePixelBuildings();
      this.dom.adminPixels.checked = this.pixelBuildings;
      this.dom.adminPixels.disabled = !dev || !canPixels;
      if (this.dom.adminPixelsNote) {
        this.dom.adminPixelsNote.textContent = canPixels
          ? "Включите до старта забега: по бокам улицы появятся пиксельные дома из PixelBuilding, а низкие барьеры — из PixelSmallSurfaceBarrier с обычной и неоновой текстурами."
          : "Пиксели недоступны во время забега — переключите их до старта.";
      }
    }
  }

  useAdminPower(kind) {
    if (!this.isAdminMode()) {
      this.toast("Админ-панель выключена");
      return;
    }
    if (this.state !== "paused") {
      this.toast("Ручки доступны только на паузе");
      return;
    }
    this.markAdminCheat();
    switch (kind) {
      case "boost":
        this.game.adminBoost(30);
        break;
      case "shield":
        this.game.adminShield();
        break;
      case "magnet":
        this.game.adminMagnet(30);
        break;
      case "double":
        this.game.adminDouble(30);
        break;
      case "neon":
        this.game.adminNeonBeat();
        break;
      case "shake":
        this.game.adminShake(1.8);
        break;
      case "reset":
        this.game.adminReset();
        break;
      default:
        break;
    }
    this.refreshAdminPanel();
  }

  /* ================================================================ */
  /*  Админ: текущие очки                                              */
  /* ================================================================ */

  applyAdminScore() {
    if (!this.isAdminMode()) {
      this.toast("Админ-панель выключена");
      return;
    }
    if (this.state !== "paused") {
      this.toast("Очки можно менять на паузе");
      return;
    }
    const raw = Number(String(this.dom.adminScore?.value ?? "").replace(",", "."));
    if (!Number.isFinite(raw) || raw < 0) {
      this.toast("Введите неотрицательное число очков");
      return;
    }
    this.markAdminCheat();
    const stats = this.game.setAdminScore(raw);
    this.toast(`Текущие очки: ${formatNumber(stats.score)}`);
    this.refreshAdminPanel();
  }

  /* ================================================================ */
  /*  Модерация: отдельная панель (только olegus202)                   */
  /* ================================================================ */

  openModerationModal() {
    if (!this.isOlegus202()) {
      this.toast("Панель модерации доступна только olegus202");
      return;
    }
    const modal = this.dom.moderationModal;
    if (!modal) return;
    this.moderationForce = null;
    if (this.dom.modForce) this.dom.modForce.hidden = true;
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
    this.loadModerationPanel(false);
    window.setTimeout(() => this.dom.modPlayer?.focus(), 80);
  }

  closeModerationModal() {
    const modal = this.dom.moderationModal;
    if (!modal) return;
    modal.classList.remove("in");
    this.moderationForce = null;
    window.setTimeout(() => {
      if (!modal.classList.contains("in")) modal.hidden = true;
    }, 220);
  }

  moderationTargetName() {
    const name = sanitizeName(this.dom.modPlayer?.value || "");
    if (!isValidName(name)) {
      this.toast("Выберите игрока из списка или введите позывной (2–16 символов)");
      return "";
    }
    return name;
  }

  moderationEntry(name) {
    return this.moderationMap?.players?.[playerKey(name)] || null;
  }

  showModerationStatus(text) {
    if (this.dom.modStatus) this.dom.modStatus.textContent = text;
  }

  clearModerationForce() {
    if (!this.moderationForce) return;
    this.moderationForce = null;
    if (this.dom.modForce) this.dom.modForce.hidden = true;
  }

  async selectModerationPlayer(name) {
    if (this.dom.modPlayer) this.dom.modPlayer.value = name;
    this.moderationForce = null;
    if (this.dom.modForce) this.dom.modForce.hidden = true;
    const entry = this.moderationEntry(name);
    if (this.dom.modWarnText) this.dom.modWarnText.value = entry?.warning?.text || "";
    if (this.dom.modBanText) this.dom.modBanText.value = entry?.ban?.text || "";
    this.renderModerationList();
    this.renderModerationDetails();
  }

  checkModerationTarget() {
    this.renderModerationList();
    this.renderModerationDetails();
  }

  /** Список игроков: строки таблицы + те, у кого уже есть предупреждение/бан. */
  async loadModerationPanel(showToast = false) {
    if (!this.isOlegus202() || this.moderationLoading) return;
    this.moderationLoading = true;
    const [modRes, topRes, overridesRes] = await Promise.all([
      this.leaderboard.content("moderation"),
      this.leaderboard.top(120, "score", { raw: true }),
      this.leaderboard.content("leaderboard"),
    ]);
    this.moderationLoading = false;
    if (!this.isOlegus202()) return;
    this.moderationMap = normalizeModeration(modRes.ok ? modRes.value : null);

    // строки, скрытые после переименования, в списке не показываем
    const overrides = overridesRes.ok ? overridesRes.value : null;
    const hidden = new Map();
    if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
      for (const [rawKey, patch] of Object.entries(overrides)) {
        if (patch && typeof patch === "object" && patch.deleted) {
          hidden.set(playerKey(rawKey), patch.ts);
        }
      }
    }
    const players = new Map();
    for (const row of topRes.scores || []) {
      const name = sanitizeName(row?.name || "");
      if (!isValidName(name)) continue;
      const key = playerKey(name);
      if (hidden.has(key)) {
        const ts = hidden.get(key);
        if (ts === undefined || Number(row?.ts || 0) === Number(ts)) continue;
      }
      players.set(key, { key, name, score: Number(row?.score) || 0 });
    }
    for (const key of Object.keys(this.moderationMap.players)) {
      if (!players.has(key)) players.set(key, { key, name: key, score: 0 });
    }
    this.moderationList = [...players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    this.renderModerationList();

    if (this.dom.modNames) {
      this.dom.modNames.textContent = "";
      for (const row of this.moderationList) {
        const option = document.createElement("option");
        option.value = row.name;
        this.dom.modNames.append(option);
      }
    }
    if (showToast) this.toast("Список игроков обновлён");
    this.renderModerationDetails();
  }

  modFlag(kind) {
    const el = document.createElement("span");
    el.className = `mod-flag ${kind}`;
    el.textContent = kind === "ban" ? "⛔" : "⚠";
    el.title = kind === "ban" ? "Забанен" : "Есть предупреждение";
    return el;
  }

  renderModerationList() {
    const host = this.dom.modList;
    if (!host) return;
    host.textContent = "";
    if (!this.moderationList.length) {
      const empty = document.createElement("div");
      empty.className = "mod-empty";
      empty.textContent = "Пока нет игроков с результатами.";
      host.append(empty);
      return;
    }
    const selected = playerKey(this.dom.modPlayer?.value || "");
    for (const row of this.moderationList) {
      const entry = this.moderationEntry(row.name);
      const item = document.createElement("button");
      item.type = "button";
      item.className = "mod-row";
      item.dataset.action = "mod-select";
      item.dataset.player = row.name;
      if (row.key === selected) item.classList.add("is-active");

      const name = document.createElement("span");
      name.className = "mod-row-name";
      name.textContent = row.name;

      const score = document.createElement("span");
      score.className = "mod-row-score";
      score.textContent = formatNumber(row.score || 0);

      const flags = document.createElement("span");
      flags.className = "mod-row-flags";
      if (entry?.warning) flags.append(this.modFlag("warning"));
      if (entry?.ban) flags.append(this.modFlag("ban"));

      item.append(name, score, flags);
      host.append(item);
    }
  }

  renderModerationDetails() {
    const status = this.dom.modStatus;
    if (!status) return;
    const name = sanitizeName(this.dom.modPlayer?.value || "");
    if (!isValidName(name)) {
      status.textContent = "Выберите игрока из списка ниже или введите позывной.";
      return;
    }
    const entry = this.moderationEntry(name);
    const row = this.moderationList.find((item) => item.key === playerKey(name));
    const parts = [`Игрок: ${name}.`];
    if (row) parts.push(`Рекорд: ${formatNumber(row.score || 0)}.`);
    parts.push(entry?.warning ? `Предупреждение: ${entry.warning.text}` : "Предупреждения нет.");
    parts.push(entry?.ban ? `БАН: ${entry.ban.text}` : "Бан не выдан.");
    status.textContent = parts.join(" ");
  }

  updateModerationForceBox() {
    const box = this.dom.modForce;
    if (!box) return;
    if (!this.moderationForce) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    if (this.dom.modForceNote) {
      const { from, to, accountBusy, scoreBusy } = this.moderationForce;
      const what = accountBusy && scoreBusy ? "аккаунт и рекорд" : accountBusy ? "аккаунт" : "рекорд";
      this.dom.modForceNote.textContent =
        `Имя «${to}» принадлежит другому игроку (${what}). Забрать имя можно только вместе с данными: ${from} займёт его.`;
    }
  }

  async saveModerationMap(map) {
    const clean = normalizeModeration(map);
    const res = await this.leaderboard.setContent("moderation", clean);
    if (!res.ok) {
      this.toast(`Не удалось сохранить модерацию: ${res.detail || "нет связи"}`);
      return false;
    }
    this.moderationMap = clean;
    this.renderModerationDetails();
    this.renderModerationList();
    return true;
  }

  async moderateWarning(active) {
    if (!this.isOlegus202()) return;
    const name = this.moderationTargetName();
    if (!name) return;
    const key = playerKey(name);
    const map = normalizeModeration(this.moderationMap);
    if (active) {
      const text = String(this.dom.modWarnText?.value || "").trim();
      if (!text) {
        this.toast("Введите текст предупреждения");
        return;
      }
      const entry = map.players[key] || {};
      entry.warning = {
        id: `w-${Date.now().toString(36)}`,
        text,
        ts: Date.now(),
      };
      map.players[key] = entry;
    } else if (map.players[key]?.warning) {
      delete map.players[key].warning;
      if (!Object.keys(map.players[key]).length) delete map.players[key];
    } else {
      this.toast(`${name}: активного предупреждения нет`);
      return;
    }
    if (await this.saveModerationMap(map)) {
      if (!active && this.dom.modWarnText) this.dom.modWarnText.value = "";
      this.toast(active ? `Предупреждение выдано: ${name}` : `Предупреждение снято: ${name}`);
    }
  }

  async moderateBan(active) {
    if (!this.isOlegus202()) return;
    const name = this.moderationTargetName();
    if (!name) return;
    if (active && playerKey(name) === "olegus202") {
      this.toast("Нельзя забанить владельца проекта");
      return;
    }
    const key = playerKey(name);
    const map = normalizeModeration(this.moderationMap);
    if (active) {
      const text = String(this.dom.modBanText?.value || "").trim();
      if (!text) {
        this.toast("Введите текст бана — игрок его увидит");
        return;
      }
      const entry = map.players[key] || {};
      entry.ban = { text, ts: Date.now(), by: "olegus202" };
      map.players[key] = entry;
    } else if (map.players[key]?.ban) {
      delete map.players[key].ban;
      if (!Object.keys(map.players[key]).length) delete map.players[key];
    } else {
      this.toast(`${name}: бана нет`);
      return;
    }
    if (await this.saveModerationMap(map)) {
      if (!active && this.dom.modBanText) this.dom.modBanText.value = "";
      this.toast(active ? `Забанен: ${name}` : `Разбанен: ${name}`);
    }
  }

  async moderateRename(force = false) {
    if (!this.isOlegus202()) return;
    const from = this.moderationTargetName();
    if (!from) return;
    if (playerKey(from) === "olegus202") {
      this.toast("Аккаунт olegus202 защищён от переименования");
      return;
    }
    const to = sanitizeName(this.dom.modRename?.value || "");
    if (!isValidName(to)) {
      this.toast("Введите новый позывной (2–16 символов)");
      return;
    }
    if (playerKey(from) === playerKey(to)) {
      this.toast("Это тот же позывной");
      this.showModerationStatus("Новый позывной совпадает со старым.");
      return;
    }
    if (!force) this.moderationForce = null;
    if (this.dom.modForce) this.updateModerationForceBox();

    const res = await this.leaderboard.renamePlayer(from, to, { force });
    if (!res.ok) {
      if (res.reason === "taken") {
        this.moderationForce = {
          from,
          to,
          accountBusy: Boolean(res.accountBusy),
          scoreBusy: Boolean(res.scoreBusy),
        };
        this.updateModerationForceBox();
        this.showModerationStatus(
          `Имя «${to}» уже занято. Если прошлый перенос оборвался — нажмите «Переименовать» ещё раз. ` +
            "Забрать имя у другого игрока можно кнопкой ниже."
        );
        return;
      }
      const detail =
        res.reason === "occupied"
          ? "облако не разрешает перезаписать чужой рекорд"
          : res.reason === "missing"
            ? "игрок не найден в облаке"
            : res.reason === "off"
              ? "облако не подключено"
              : res.reason === "invalid"
                ? "некорректный позывной"
                : res.detail || "нет связи";
      this.showModerationStatus(`Не удалось переименовать: ${detail}`);
      this.toast(`Не удалось переименовать: ${detail}`);
      return;
    }

    // переносим и запись модерации, чтобы бан/предупреждение не потерялись
    const map = normalizeModeration(this.moderationMap);
    const oldKey = playerKey(from);
    const newKey = playerKey(to);
    if (map.players[oldKey]) {
      map.players[newKey] = map.players[oldKey];
      delete map.players[oldKey];
    }
    map.renames[oldKey] = { name: to, ts: Date.now() };
    await this.saveModerationMap(map);
    this.moderationForce = null;
    if (this.dom.modForce) this.dom.modForce.hidden = true;
    if (this.dom.modPlayer) this.dom.modPlayer.value = to;
    if (this.dom.modRename) this.dom.modRename.value = "";
    this.showModerationStatus(
      res.mapSaved === false
        ? `Данные перенесены: ${from} → ${to}. Карта переименований не сохранилась — нажмите «Переименовать» ещё раз, чтобы игрок подхватил имя.`
        : `Готово: ${from} → ${to}. Игрок получит новое имя при следующем входе.`
    );
    this.toast(res.resumed ? `Переименование завершено: ${from} → ${to}` : `Переименован: ${from} → ${to}`);
    await this.loadModerationPanel(false);
    if (this.state === "records") this.loadRecords();
  }

  /* ================================================================ */
  /*  Модерация: что видит сам игрок                                    */
  /* ================================================================ */

  isBanned() {
    return Boolean(this.moderation?.ban);
  }

  /** Читает карту переименований: content/moderation + старый content/renames. */
  async loadRenameMap() {
    if (!this.leaderboard.enabled) return null;
    const [modRes, renameRes] = await Promise.all([
      this.leaderboard.content("moderation"),
      this.leaderboard.content("renames"),
    ]);
    if (!modRes.ok && !renameRes.ok) return null;
    const mod = normalizeModeration(modRes.ok ? modRes.value : null);
    // карта переименований может лежать и отдельным ключом content/renames
    if (renameRes.ok && renameRes.value && typeof renameRes.value === "object") {
      for (const [key, row] of Object.entries(renameRes.value)) {
        if (!row || typeof row !== "object") continue;
        const name = sanitizeName(row.name || "");
        if (isValidName(name) && !mod.renames[key]) {
          mod.renames[key] = { name, ts: Number(row.ts) || 0 };
        }
      }
    }
    return mod;
  }

  /** Разворачивает цепочку A→B→C, если игрока переименовывали несколько раз. */
  resolveRename(map, startKey) {
    if (!map || typeof map !== "object") return "";
    let key = startKey;
    let name = "";
    const seen = new Set();
    for (let i = 0; i < 6; i += 1) {
      if (!key || seen.has(key)) break;
      seen.add(key);
      const row = map[key];
      if (!row || typeof row !== "object") break;
      const next = sanitizeName(row.name || "");
      if (!isValidName(next)) break;
      const nextKey = playerKey(next);
      if (nextKey === key) break;
      name = next;
      key = nextKey;
    }
    return name;
  }

  /** Подхватывает переименование. Возвращает новое имя или "". */
  async adoptRenameIfAny() {
    if (!this.leaderboard.enabled) return "";
    const oldKey = playerKey(getName());
    if (!oldKey) return "";
    const mod = await this.loadRenameMap();
    if (!mod) return "";
    const next = this.resolveRename(mod.renames, oldKey);
    if (!next || playerKey(next) === oldKey) return "";
    setName(next);
    if (this.authUnlocked) this.authUser = playerKey(next);
    this.syncPlayerName();
    this.toast(`Модератор изменил твой позывной: ${next}`);
    return next;
  }

  async refreshModeration() {
    if (!this.leaderboard.enabled || !getName()) return;
    const mod = await this.loadRenameMap();
    if (!mod) return;

    const myKey = playerKey(getName());
    const next = this.resolveRename(mod.renames, myKey);
    if (next && playerKey(next) !== myKey) {
      setName(next);
      this.authUser = playerKey(next);
      this.syncPlayerName();
      this.toast(`Модератор изменил твой позывной: ${next}`);
      if (this.state === "records") this.loadRecords();
      if (this.state === "shop") this.renderShop();
    }

    const key = playerKey(getName());
    const entry = mod.players[key] || null;
    this.moderation = entry;
    this.moderationChecked = true;

    const seen = (() => {
      try {
        return localStorage.getItem("cyberpank-escaper.moderation.seen.v1") || "";
      } catch {
        return "";
      }
    })();
    if (entry?.warning && entry.warning.id !== seen) {
      this.showNotice({
        kicker: "MODERATION // WARNING",
        title: "Предупреждение",
        mark: "⚠",
        text: entry.warning.text,
        kind: "warning",
        warningId: entry.warning.id,
      });
    }
    if (entry?.ban) this.showBanNotice();
  }

  showBanNotice() {
    const ban = this.moderation?.ban;
    this.showNotice({
      kicker: "MODERATION // ACCESS DENIED",
      title: "Аккаунт заблокирован",
      mark: "⛔",
      text: ban?.text || "Доступ к забегам закрыт модератором.",
      kind: "ban",
    });
  }

  showNotice({ kicker, title, mark, text, kind = "", warningId = "" }) {
    this.noticeData = { kind, warningId };
    if (this.dom.noticeKicker) this.dom.noticeKicker.textContent = kicker || "SYSTEM // NOTICE";
    if (this.dom.noticeTitle) this.dom.noticeTitle.textContent = title || "Сообщение";
    if (this.dom.noticeMark) this.dom.noticeMark.textContent = mark || "⚠";
    if (this.dom.noticeText) this.dom.noticeText.textContent = text || "";
    const modal = this.dom.noticeModal;
    if (!modal) return;
    this.noticeOpen = true;
    if (this.noticeHideTimer) {
      window.clearTimeout(this.noticeHideTimer);
      this.noticeHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
  }

  closeNotice() {
    const modal = this.dom.noticeModal;
    if (!modal) return;
    if (this.noticeData?.kind === "warning" && this.noticeData.warningId) {
      try {
        localStorage.setItem(
          "cyberpank-escaper.moderation.seen.v1",
          this.noticeData.warningId
        );
      } catch {
        /* ignore */
      }
    }
    this.noticeData = null;
    this.noticeOpen = false;
    modal.classList.remove("in");
    this.noticeHideTimer = window.setTimeout(() => {
      if (!this.noticeOpen) modal.hidden = true;
    }, 220);
  }

  /* ================================================================ */
  /*  Редактор лидербордов: content/leaderboard поверх scores           */
  /* ================================================================ */

  async openLeaderboardEditor() {
    if (!this.isDeveloper()) {
      this.toast("Нужен статус разработчика");
      return;
    }
    this.leaderboardEditorOpen = true;
    if (this.dom.leSearch) this.dom.leSearch.value = "";
    const modal = this.dom.leaderboardEditor;
    if (modal) {
      if (modal.hidden) {
        modal.hidden = false;
        requestAnimationFrame(() => modal.classList.add("in"));
      } else {
        modal.classList.add("in");
      }
    }
    await this.loadLeaderboardEditor();
  }

  closeLeaderboardEditor() {
    this.leaderboardEditorOpen = false;
    const modal = this.dom.leaderboardEditor;
    if (!modal) return;
    modal.classList.remove("in");
    window.setTimeout(() => {
      if (!this.leaderboardEditorOpen) modal.hidden = true;
    }, 220);
  }

  async loadLeaderboardEditor() {
    if (!this.leaderboardEditorOpen || !this.dom.leList) return;
    this.dom.leList.textContent = "";
    if (this.dom.leStatus) this.dom.leStatus.textContent = "Загрузка…";

    const [topRes, overridesRes] = await Promise.all([
      this.leaderboard.top(100, "score", { raw: true }),
      this.leaderboard.content("leaderboard"),
    ]);
    if (!this.leaderboardEditorOpen) return;

    this.leaderboardOverrides =
      overridesRes.ok &&
      overridesRes.value &&
      typeof overridesRes.value === "object" &&
      !Array.isArray(overridesRes.value)
        ? { ...overridesRes.value }
        : {};

    const scores = topRes.scores || [];
    const seen = new Set();
    const fragment = document.createDocumentFragment();

    scores.forEach((entry) => {
      const key = entry.player || playerKey(entry.name);
      seen.add(key);
      const patch = this.leaderboardOverrides[key];
      const shown =
        patch && !patch.deleted ? { ...entry, ...patch } : entry;
      fragment.append(this.buildLeaderboardEditorRow(key, shown, patch));
    });

    // скрытые/правленые строки, которых нет в топ-100, тоже надо вернуть
    for (const [key, patch] of Object.entries(this.leaderboardOverrides)) {
      if (seen.has(key) || !patch || typeof patch !== "object") continue;
      const name = patch.name || key;
      const row = document.createElement("div");
      row.className = "le-row le-row-hidden";
      row.dataset.player = key;
      row.dataset.name = name;
      row.dataset.search = `${name} ${key}`.toLowerCase();
      const label = document.createElement("b");
      label.textContent = name;
      const note = document.createElement("span");
      note.textContent = patch.deleted
        ? "скрыт из таблицы"
        : "правка вне топ-100";
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "btn btn-ghost btn-xs";
      restore.dataset.action = "le-restore";
      restore.dataset.player = key;
      restore.textContent = "Вернуть";
      row.append(label, note, restore);
      fragment.append(row);
    }

    this.dom.leList.append(fragment);
    this.filterLeaderboardEditor();
    if (this.dom.leStatus) {
      this.dom.leStatus.textContent = topRes.ok
        ? `Строк: ${scores.length} · правок: ${Object.keys(this.leaderboardOverrides).length}`
        : "Не удалось загрузить сеть — правки всё равно можно сохранить";
    }
  }

  /** Поиск по вкладке редактора: несовпавшие строки прячем, не удаляя. */
  filterLeaderboardEditor() {
    const host = this.dom.leList;
    if (!host) return;
    const query = (this.dom.leSearch?.value || "").trim().toLowerCase();
    host.querySelectorAll(".le-row").forEach((row) => {
      row.hidden = Boolean(query) && !String(row.dataset.search || "").includes(query);
    });
  }

  buildLeaderboardEditorRow(key, entry, patch) {
    const row = document.createElement("div");
    row.className = "le-row";
    row.dataset.player = key;
    row.dataset.name = entry.name;
    row.dataset.search = `${entry.name || ""} ${key}`.toLowerCase();

    const head = document.createElement("div");
    head.className = "le-head";
    const name = document.createElement("b");
    name.textContent = entry.name;
    const state = document.createElement("span");
    state.textContent = patch?.deleted
      ? "скрыт"
      : patch
        ? "изменён"
        : "без правок";
    head.append(name, state);

    const fields = document.createElement("div");
    fields.className = "le-fields";
    [
      ["score", "Очки"],
      ["record", "Рекорд"],
      ["distance", "Дист"],
      ["coins", "Монеты"],
      ["chips", "Чипы"],
    ].forEach(([field, label]) => {
      const wrap = document.createElement("label");
      wrap.className = "le-field";
      const caption = document.createElement("span");
      caption.textContent = label;
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.step = "1";
      input.dataset.leField = field;
      input.value = String(Math.max(0, Math.round(Number(entry[field]) || 0)));
      wrap.append(caption, input);
      fields.append(wrap);
    });

    const actions = document.createElement("div");
    actions.className = "le-actions";
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "btn btn-primary btn-xs";
    apply.dataset.action = "le-apply";
    apply.dataset.player = key;
    apply.textContent = "Применить";
    const hide = document.createElement("button");
    hide.type = "button";
    hide.className = "btn btn-ghost btn-xs";
    hide.dataset.action = "le-hide";
    hide.dataset.player = key;
    hide.textContent = "Скрыть";
    actions.append(apply, hide);
    if (patch) {
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "btn btn-ghost btn-xs";
      restore.dataset.action = "le-restore";
      restore.dataset.player = key;
      restore.textContent = "Сбросить правку";
      actions.append(restore);
    }

    row.append(head, fields, actions);
    return row;
  }

  readLeaderboardRow(buttonOrRow) {
    const row = buttonOrRow?.closest?.(".le-row") || buttonOrRow;
    if (!row) return null;
    const values = {};
    row.querySelectorAll("[data-le-field]").forEach((input) => {
      values[input.dataset.leField] = Math.max(
        0,
        Math.floor(Number(input.value) || 0)
      );
    });
    return {
      player: row.dataset.player,
      name: row.dataset.name,
      values,
    };
  }

  async saveLeaderboardPatch(player, patch) {
    if (!this.isDeveloper() || !player) return;
    if (this.leaderboardSaving) return;
    this.leaderboardSaving = true;
    const res = await this.leaderboard.content("leaderboard");
    const map =
      res.ok &&
      res.value &&
      typeof res.value === "object" &&
      !Array.isArray(res.value)
        ? { ...res.value }
        : {};
    if (patch === null) delete map[player];
    else map[player] = { ...patch, by: playerKey(getName()), ts: Date.now() };
    const save = await this.leaderboard.setContent("leaderboard", map);
    this.leaderboardSaving = false;
    if (!save.ok) {
      this.toast(`Не удалось сохранить правку: ${save.detail || "нет связи"}`);
      return;
    }
    this.leaderboardOverrides = map;
    this.toast("Лидерборд обновлён глобально");
    await this.loadLeaderboardEditor();
    if (this.state === "records") this.loadRecords();
  }

  applyLeaderboardRow(button) {
    const data = this.readLeaderboardRow(button);
    if (!data) return;
    this.saveLeaderboardPatch(data.player, {
      name: data.name,
      ...data.values,
    });
  }

  hideLeaderboardRow(button) {
    const data = this.readLeaderboardRow(button);
    if (!data) return;
    this.saveLeaderboardPatch(data.player, {
      deleted: true,
      name: data.name,
    });
  }

  restoreLeaderboardRow(button) {
    const player = button?.dataset?.player;
    if (!player) return;
    this.saveLeaderboardPatch(player, null);
  }

  /** Раскрывает/сворачивает закреплённую подсказку о значках ролей. */
  toggleRoleHelp() {
    const body = this.dom.recordsLegendBody;
    const toggle = this.dom.recordsLegendToggle;
    if (!body || !toggle) return;
    const open = body.hidden;
    body.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    this.syncScreenScroll();
  }

  /* ================================================================ */
  /*  Отзывы и заявки: выбор из меню                                   */
  /* ================================================================ */

  openFeedbackModal() {
    const modal = this.dom.feedbackModal;
    if (!modal) return;
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
  }

  closeFeedbackModal(immediate = false) {
    const modal = this.dom.feedbackModal;
    if (!modal) return;
    modal.classList.remove("in");
    if (immediate) {
      if (this.feedbackHideTimer) window.clearTimeout(this.feedbackHideTimer);
      modal.hidden = true;
      return;
    }
    this.feedbackHideTimer = window.setTimeout(() => {
      if (!modal.classList.contains("in")) modal.hidden = true;
    }, 220);
  }

  /* ================================================================ */
  /*  Отзывы (content/reviews)                                         */
  /* ================================================================ */

  async openReviewsModal() {
    const modal = this.dom.reviewsModal;
    if (!modal) return;
    this.reviewsOpen = true;
    if (this.reviewsHideTimer) {
      window.clearTimeout(this.reviewsHideTimer);
      this.reviewsHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
    await this.loadReviews(true);
    window.setTimeout(() => this.dom.reviewText?.focus(), 80);
  }

  closeReviewsModal() {
    this.reviewsOpen = false;
    const modal = this.dom.reviewsModal;
    if (!modal) return;
    modal.classList.remove("in");
    this.reviewsHideTimer = window.setTimeout(() => {
      if (!this.reviewsOpen) modal.hidden = true;
    }, 220);
  }

  async loadReviews(showEmptyStatus = false) {
    if (!this.reviewsOpen) return;
    if (this.dom.reviewsStatus) this.dom.reviewsStatus.textContent = "Загрузка…";
    const res = await this.leaderboard.content("reviews");
    if (!this.reviewsOpen) return;
    if (!res.ok) {
      this.reviews = [];
      this.renderReviews();
      if (this.dom.reviewsStatus) {
        this.dom.reviewsStatus.textContent = this.leaderboard.enabled
          ? `Не удалось загрузить отзывы: ${res.detail || "нет связи"}`
          : "Облако не подключено — отзывы недоступны";
      }
      return;
    }
    this.reviews = normalizeReviews(res.value);
    this.reviewsLoaded = true;
    this.renderReviews();
    if (this.dom.reviewsStatus) {
      this.dom.reviewsStatus.textContent =
        this.reviews.length > 0 ? `Всего отзывов: ${this.reviews.length}` : showEmptyStatus ? "Отзывов пока нет." : "";
    }
  }

  renderReviews() {
    const host = this.dom.reviewsList;
    if (!host) return;
    host.textContent = "";
    if (!this.reviews.length) {
      const empty = document.createElement("div");
      empty.className = "review-empty";
      empty.textContent = "Отзывов пока нет — стань первым.";
      host.append(empty);
      return;
    }
    for (const review of this.reviews) {
      const card = document.createElement("article");
      card.className = "review-card";
      const head = document.createElement("header");
      head.className = "review-head";
      const nick = document.createElement("b");
      nick.className = "review-nick";
      nick.textContent = review.name;
      const time = document.createElement("span");
      time.className = "review-time";
      time.textContent = review.ts ? new Date(review.ts).toLocaleString("ru-RU") : "";
      head.append(nick, time);
      const text = document.createElement("p");
      text.className = "review-text";
      text.textContent = review.text;
      card.append(head, text);
      host.append(card);
    }
  }

  async sendReview() {
    if (this.reviewsSaving) return;
    if (!this.leaderboard.enabled) {
      this.toast("Облако не подключено — отзыв не отправить");
      return;
    }
    if (!this.isAccountUnlocked()) {
      this.toast("Войдите в аккаунт, чтобы оставить отзыв");
      return;
    }
    if (this.isBanned()) {
      this.showBanNotice();
      return;
    }
    const name = getName();
    const text = String(this.dom.reviewText?.value || "").trim();
    if (!text) {
      this.toast("Напишите пару слов перед отправкой");
      return;
    }
    this.reviewsSaving = true;
    if (this.dom.reviewSend) this.dom.reviewSend.disabled = true;

    // читаем свежий список, чтобы не потерять отзывы, пришедшие параллельно
    const current = await this.leaderboard.content("reviews");
    if (!current.ok) {
      // без чтения запись затрёт чужие отзывы — лучше отказаться
      this.reviewsSaving = false;
      if (this.dom.reviewSend) this.dom.reviewSend.disabled = false;
      this.toast(`Не удалось прочитать отзывы: ${current.detail || "нет связи"}`);
      return;
    }
    const list = normalizeReviews(current.value);
    list.unshift({
      id: generateReviewId(),
      player: playerKey(name),
      name,
      text,
      ts: Date.now(),
    });
    const res = await this.leaderboard.setContent("reviews", normalizeReviews(list));

    this.reviewsSaving = false;
    if (this.dom.reviewSend) this.dom.reviewSend.disabled = false;
    if (!res.ok) {
      this.toast(`Не удалось отправить отзыв: ${res.detail || "нет связи"}`);
      return;
    }
    this.reviews = normalizeReviews(list);
    if (this.dom.reviewText) this.dom.reviewText.value = "";
    if (this.dom.reviewsStatus) this.dom.reviewsStatus.textContent = `Всего отзывов: ${this.reviews.length}`;
    this.renderReviews();
    this.toast("Спасибо! Отзыв опубликован");
  }

  /* ================================================================ */
  /*  Ежедневные и еженедельные квесты                                 */
  /* ================================================================ */

  readQuestProgress() {
    try {
      const raw = localStorage.getItem(QUEST_PROGRESS_KEY);
      if (!raw) return emptyQuestProgress();
      return normalizeQuestProgress(JSON.parse(raw));
    } catch {
      return emptyQuestProgress();
    }
  }

  saveQuestProgress() {
    try {
      localStorage.setItem(QUEST_PROGRESS_KEY, JSON.stringify(this.questProgress));
    } catch {
      /* хранилище может быть недоступно */
    }
  }

  /**
   * Читает общий набор из облака. Если день/неделя сменились, генерирует
   * новый набор детерминированно (по ключу периода) и записывает его, чтобы
   * остальные игроки увидели те же задания. Без сети набор тоже собирается —
   * просто остаётся локальным.
   */
  async refreshQuests(showToast = false) {
    const now = new Date();
    const today = dayKey(now);
    const thisWeek = weekKey(now);
    let data = null;

    if (this.leaderboard.enabled) {
      this.questsLoading = true;
      const res = await this.leaderboard.content("quests");
      this.questsLoading = false;
      if (res.ok) data = normalizeQuests(res.value);
    }

    const next = { daily: data?.daily || null, weekly: data?.weekly || null };
    let changed = false;
    if (!next.daily || next.daily.period !== today) {
      next.daily = generateDaily(now);
      changed = true;
    }
    if (!next.weekly || next.weekly.period !== thisWeek) {
      next.weekly = generateWeekly(now);
      changed = true;
    }

    this.quests = next;
    this.questsLoaded = true;
    this.syncQuestProgressPeriods();
    if (changed && this.leaderboard.enabled) {
      // генерация детерминированная: даже параллельная запись не создаст
      // другого набора, поэтому гонка безопасна
      this.leaderboard.setContent("quests", next).catch(() => null);
    }
    this.renderQuests();
    this.refreshQuestBadge();
    if (showToast) this.toast(changed ? "Квесты обновлены" : "Квесты актуальны");
  }

  /**
   * Смена периода обнуляет прогресс только этого раздела: недельный прогресс
   * не должен сгорать в полночь.
   */
  syncQuestProgressPeriods() {
    for (const section of ["daily", "weekly"]) {
      const quest = this.quests?.[section];
      if (!quest) continue;
      if (this.questProgress[section].period !== quest.period) {
        this.questProgress[section] = { period: quest.period, progress: {}, claimed: {} };
      }
    }
    this.saveQuestProgress();
  }

  /**
   * Запуск ракеты засчитывается квестам сразу в момент старта: так прогресс
   * не зависит от того, дошла ли катсцена до экрана поражения. В админском
   * забеге (когда он не идёт в зачёт) квесты не трогаем.
   */
  onRocketLaunched() {
    if (this.runNonScoring) return;
    this.ensureQuestsReady();
    const before = this.claimableQuests();
    const changed = recordQuestMetric(this.questProgress, this.quests, "nukes", 1);
    if (changed) this.saveQuestProgress();
    this.refreshQuestBadge();
    if (this.questsOpen) this.renderQuests();
    if (changed && this.claimableQuests() > before) {
      this.toast("Квест выполнен! Награда ждёт в разделе «Квесты»");
    }
  }

  ensureQuestsReady() {
    if (this.quests) return;
    // сеть могла ещё не ответить: набор всё равно детерминирован, поэтому
    // прогресс не теряется и совпадёт с облачным
    const now = new Date();
    this.quests = { daily: generateDaily(now), weekly: generateWeekly(now) };
    this.syncQuestProgressPeriods();
  }

  /** Итоги забега → прогресс квестов. Вызывается только для честных забегов. */
  recordQuestRun(stats) {
    this.ensureQuestsReady();
    const metrics = {
      score: Math.max(0, Math.floor(Number(stats?.score) || 0)),
      jumped: Math.max(0, Math.floor(Number(stats?.jumped) || 0)),
      slid: Math.max(0, Math.floor(Number(stats?.slid) || 0)),
      // ракета уже засчитана в onRocketLaunched(), здесь не задваиваем
      nukes: 0,
      roof: stats?.roofDone ? 1 : 0,
      sewer: stats?.sewerDone ? 1 : 0,
    };
    const before = this.claimableQuests();
    const changed = applyRunToProgress(this.questProgress, this.quests, metrics);
    if (changed) this.saveQuestProgress();
    this.refreshQuestBadge();
    if (this.questsOpen) this.renderQuests();
    if (changed && this.claimableQuests() > before && this.state === "gameover") {
      this.toast("Квест выполнен! Награда ждёт в разделе «Квесты»");
    }
  }

  /** Сколько квестов выполнено, но ещё не забрано. */
  claimableQuests() {
    let count = 0;
    for (const section of ["daily", "weekly"]) {
      const quest = this.quests?.[section];
      const state = this.questProgress?.[section];
      if (!quest || !state || state.period !== quest.period) continue;
      for (const item of quest.items) {
        if (state.claimed[item.id]) continue;
        if ((Number(state.progress[item.id]) || 0) >= item.target) count += 1;
      }
    }
    return count;
  }

  refreshQuestBadge() {
    const count = this.claimableQuests();
    this.dom.questBadges?.forEach((badge) => {
      badge.textContent = String(count);
      badge.hidden = count <= 0;
    });
  }

  async openQuestsModal() {
    const modal = this.dom.questsModal;
    if (!modal) return;
    this.questsOpen = true;
    if (this.questsHideTimer) {
      window.clearTimeout(this.questsHideTimer);
      this.questsHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
    this.renderQuests();
    await this.refreshQuests();
  }

  closeQuestsModal() {
    this.questsOpen = false;
    const modal = this.dom.questsModal;
    if (!modal) return;
    modal.classList.remove("in");
    this.questsHideTimer = window.setTimeout(() => {
      if (!this.questsOpen) modal.hidden = true;
    }, 220);
  }

  /** «Осталось 5 ч 12 мин» — без секунд, чтобы строка не дёргалась. */
  questTimeText(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days} д ${hours} ч`;
    if (hours > 0) return `${hours} ч ${minutes} мин`;
    return `${Math.max(1, minutes)} мин`;
  }

  renderQuests() {
    const sections = [
      ["daily", this.dom.questsDaily, this.dom.questsDailyPeriod, this.dom.questsDailyTimer],
      ["weekly", this.dom.questsWeekly, this.dom.questsWeeklyPeriod, this.dom.questsWeeklyTimer],
    ];
    const now = new Date();
    for (const [section, host, periodEl, timerEl] of sections) {
      if (!host) continue;
      host.textContent = "";
      const quest = this.quests?.[section];
      if (periodEl) periodEl.textContent = quest ? periodLabel(section, quest.period) : "—";
      if (timerEl) {
        timerEl.textContent = quest
          ? `осталось ${this.questTimeText(periodTimeLeft(section, now))}`
          : "";
      }
      if (!quest) {
        const empty = document.createElement("div");
        empty.className = "quest-empty";
        empty.textContent = "Квесты загружаются…";
        host.append(empty);
        continue;
      }
      const state = this.questProgress[section];
      for (const item of quest.items) {
        host.append(this.buildQuestCard(section, item, state));
      }
    }
    if (this.dom.questsStatus) {
      this.dom.questsStatus.textContent = this.leaderboard.enabled
        ? "Набор общий для всех: он обновляется, когда первый игрок входит в игру в новый день или неделю."
        : "Облако не подключено — задания и прогресс хранятся на этом устройстве.";
    }
    this.renderLoginRewards();
  }

  buildQuestCard(section, item, state) {
    const progress = Math.min(item.target, Number(state?.progress[item.id]) || 0);
    const done = progress >= item.target;
    const claimed = Boolean(state?.claimed[item.id]);

    const card = document.createElement("article");
    card.className = "quest-card";
    card.classList.toggle("done", done && !claimed);
    card.classList.toggle("claimed", claimed);

    const icon = document.createElement("span");
    icon.className = "quest-icon";
    icon.textContent = questIcon(item.id);

    const main = document.createElement("div");
    main.className = "quest-main";
    const title = document.createElement("b");
    title.textContent = questTitle(item.id, item.target);
    const bar = document.createElement("div");
    bar.className = "quest-bar";
    const fill = document.createElement("i");
    fill.style.width = `${Math.round((progress / item.target) * 100)}%`;
    bar.append(fill);
    const meta = document.createElement("span");
    meta.className = "quest-meta";
    meta.textContent = `${formatNumber(progress)} / ${formatNumber(item.target)} · награда ${formatNumber(questReward(item.id))} монет`;
    main.append(title, bar, meta);

    const action = document.createElement("button");
    action.type = "button";
    action.className = "btn btn-sm quest-claim";
    if (claimed) {
      action.classList.add("btn-ghost");
      action.textContent = "Собрано";
      action.disabled = true;
    } else if (done) {
      action.classList.add("btn-primary");
      action.dataset.action = "quest-claim";
      action.dataset.section = section;
      action.dataset.quest = item.id;
      action.textContent = "Собрать!";
    } else {
      action.classList.add("btn-ghost");
      action.textContent = "Собрать!";
      action.disabled = true;
    }
    card.append(icon, main, action);
    return card;
  }

  claimQuest(section, id) {
    const quest = this.quests?.[section];
    const state = this.questProgress?.[section];
    if (!quest || !state || state.period !== quest.period) return;
    const item = quest.items.find((row) => row.id === id);
    if (!item || state.claimed[id]) return;
    if ((Number(state.progress[id]) || 0) < item.target) {
      this.toast("Квест ещё не выполнен");
      return;
    }
    const reward = questReward(id);
    state.claimed[id] = true;
    this.profile.addCoins(reward);
    this.saveQuestProgress();
    this.audio.sfx("record");
    this.toast(`Квест собран · +${formatNumber(reward)} монет`);
    this.renderQuests();
    this.refreshQuestBadge();
    this.syncProfileUI();
  }

  /* ================================================================ */
  /*  Награды за ежедневный вход                                       */
  /* ================================================================ */

  readLoginState() {
    try {
      const raw = localStorage.getItem(LOGIN_STATE_KEY);
      if (!raw) return emptyLoginState();
      return normalizeLoginState(JSON.parse(raw));
    } catch {
      return emptyLoginState();
    }
  }

  saveLoginState() {
    try {
      localStorage.setItem(LOGIN_STATE_KEY, JSON.stringify(this.loginState));
    } catch {
      /* хранилище может быть недоступно */
    }
  }

  loginInfo() {
    // читаем заново: вторая вкладка могла уже забрать сегодняшнюю награду
    this.loginState = this.readLoginState();
    return loginRewardInfo(this.loginState);
  }

  /** Есть ли открытое модальное окно: награда не должна перекрывать его. */
  hasOpenModal() {
    return Array.from(document.querySelectorAll(".modal")).some((modal) => !modal.hidden);
  }

  /**
   * Окно награды открывается после входа в аккаунт. Задержка нужна, чтобы
   * сначала закрылось окно пароля; повторный вызов перезапускает таймер.
   */
  scheduleLoginRewardPrompt(delay = 650) {
    if (!this.leaderboard.enabled || !this.isAccountUnlocked() || this.isBanned()) return;
    const info = this.loginInfo();
    if (!info.available || this.loginPromptDismissedDay === info.today) return;
    if (this.loginPromptTimer) window.clearTimeout(this.loginPromptTimer);
    this.loginPromptTimer = window.setTimeout(() => {
      this.loginPromptTimer = 0;
      if (!this.leaderboard.enabled || !this.isAccountUnlocked() || this.isBanned()) return;
      const info = this.loginInfo();
      if (!info.available || this.loginPromptDismissedDay === info.today) return;
      if (this.state !== "menu" || this.loginOpen || this.hasOpenModal()) return;
      this.openLoginModal();
    }, Math.max(0, delay));
  }

  openLoginModal() {
    const modal = this.dom.loginModal;
    if (!modal) return;
    this.loginOpen = true;
    if (this.loginHideTimer) {
      window.clearTimeout(this.loginHideTimer);
      this.loginHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
    this.renderLoginRewards();
  }

  closeLoginModal(immediate = false) {
    this.loginOpen = false;
    const info = this.loginInfo();
    if (info.available) this.loginPromptDismissedDay = info.today;
    const modal = this.dom.loginModal;
    if (!modal) return;
    modal.classList.remove("in");
    if (immediate) {
      if (this.loginHideTimer) window.clearTimeout(this.loginHideTimer);
      this.loginHideTimer = 0;
      modal.hidden = true;
      return;
    }
    this.loginHideTimer = window.setTimeout(() => {
      if (!this.loginOpen) modal.hidden = true;
    }, 220);
  }

  claimLogin() {
    this.loginState = this.readLoginState();
    const result = claimLoginReward(this.loginState);
    if (!result) {
      this.toast("Награда за сегодня уже получена — возвращайся завтра");
      this.renderLoginRewards();
      return;
    }
    this.loginState = result.state;
    this.saveLoginState();
    this.profile.addCoins(result.reward);
    this.audio.sfx("record");
    this.toast(`День ${result.day} · +${formatNumber(result.reward)} монет`);
    this.renderLoginRewards();
    this.syncProfileUI();
  }

  /** Полоса из семи дней: закрытые, сегодняшний и будущие. */
  renderLoginDays(host, info) {
    if (!host) return;
    host.textContent = "";
    for (let day = 1; day <= LOGIN_CYCLE; day++) {
      const tile = document.createElement("div");
      tile.className = "login-day";
      const claimed = day <= info.claimedInCycle;
      const current = info.available && day === info.day;
      tile.classList.toggle("claimed", claimed);
      tile.classList.toggle("current", current);
      tile.classList.toggle("locked", !claimed && !current);

      const label = document.createElement("span");
      label.className = "login-day-label";
      label.textContent = `День ${day}`;

      const coins = document.createElement("b");
      coins.className = "login-day-coins";
      coins.textContent = `+${formatNumber(LOGIN_REWARDS[day - 1])}`;

      const mark = document.createElement("span");
      mark.className = "login-day-mark";
      mark.textContent = claimed ? "✓" : current ? "★" : "·";
      mark.setAttribute("aria-hidden", "true");

      tile.append(label, coins, mark);
      host.append(tile);
    }
  }

  daysWord(count) {
    const n = Math.abs(Math.floor(Number(count) || 0)) % 100;
    const last = n % 10;
    if (n > 10 && n < 20) return "дней";
    if (last === 1) return "день";
    if (last >= 2 && last <= 4) return "дня";
    return "дней";
  }

  renderLoginRewards() {
    const info = this.loginInfo();
    const timeLeft = periodTimeLeft("daily");
    const timerText = info.available
      ? `до сброса ${this.questTimeText(timeLeft)}`
      : `новая награда через ${this.questTimeText(timeLeft)}`;

    if (this.dom.loginStreakLabel) {
      this.dom.loginStreakLabel.textContent =
        info.streak > 0
          ? `Серия: ${info.streak} ${this.daysWord(info.streak)} · лучшая: ${info.best}`
          : "Серия начнётся с первого входа";
    }
    if (this.dom.loginTimer) this.dom.loginTimer.textContent = timerText;

    this.renderLoginDays(this.dom.loginDays, info);
    this.renderLoginDays(this.dom.loginDaysModal, info);

    const label = info.available
      ? `Забрать ${formatNumber(info.reward)} монет`
      : `Сегодня получено · +${formatNumber(info.reward)}`;
    for (const button of [this.dom.loginClaim, this.dom.loginClaimModal]) {
      if (!button) continue;
      button.textContent = label;
      button.disabled = !info.available;
      button.classList.toggle("btn-primary", info.available);
      button.classList.toggle("btn-ghost", !info.available);
    }

    const status = info.available
      ? `День ${info.day} из ${LOGIN_CYCLE}: ${formatNumber(info.reward)} монет. Заходи ${LOGIN_CYCLE} дней подряд — награда растёт, а на восьмой день цикл начинается заново.`
      : "Сегодняшняя награда уже в профиле. Пропуск дня сбрасывает серию — заходи завтра, чтобы продолжить.";
    if (this.dom.loginStatus) this.dom.loginStatus.textContent = status;
    if (this.dom.loginStatusModal) this.dom.loginStatusModal.textContent = status;
  }

  /* ================================================================ */
  /*  Заявки в команду                                                 */
  /* ================================================================ */

  canSendApplication() {
    return (
      this.leaderboard.enabled &&
      this.isAccountUnlocked() &&
      !this.isDeveloper() &&
      !this.isAdmin()
    );
  }

  /** Кнопки «Отзывы & заявки» и «Входящие» зависят от роли и наличия заявок. */
  refreshApplicationButtons() {
    // «Отзывы & заявки» видна всегда: внутри выбор «Отзывы» / «Написать заявку»,
    // а заявку может отправить не каждый — это проверяет уже сама форма
    if (this.dom.applyOpen) this.dom.applyOpen.hidden = false;
    const owner = this.isOlegus202();
    if (this.dom.requestsOpen) this.dom.requestsOpen.hidden = !owner;
    if (this.dom.moderationOpen) this.dom.moderationOpen.hidden = !owner;
    if (this.dom.requestsCount) {
      this.dom.requestsCount.textContent = String(this.applications.length);
    }
    if (this.dom.adminRequestsBtn) this.dom.adminRequestsBtn.hidden = !owner;
    if (this.dom.adminModBtn) this.dom.adminModBtn.hidden = !owner;
    this.syncMenuIndexes();
  }

  /**
   * Номера кнопок меню считаются по фактически видимым кнопкам: у обычного
   * игрока это «🎯 Квесты» (06) и «Отзывы & заявки» (07), у olegus202 к ним
   * добавляются админ-панель и «Заявки» — нумерация идёт без дыр.
   */
  syncMenuIndexes() {
    const menu = this.dom.menuActions;
    if (!menu) return;
    let index = 0;
    menu.querySelectorAll(".btn[data-action]").forEach((button) => {
      if (button.hidden) return;
      index += 1;
      const label = button.querySelector(".btn-index");
      if (label) label.textContent = String(index).padStart(2, "0");
    });
  }

  /** Тихо обновляет счётчик входящих; панель заявок не трогает. */
  async refreshApplications() {
    if (!this.isOlegus202()) {
      this.applications = [];
      this.refreshApplicationButtons();
      return;
    }
    const res = await this.leaderboard.content("requests");
    if (!this.isOlegus202()) return;
    if (res.ok) this.applications = normalizeApplications(res.value);
    this.refreshApplicationButtons();
    if (this.requestsOpen) this.renderApplications();
  }

  openApplyModal() {
    if (!this.canSendApplication()) {
      if (!this.leaderboard.enabled) {
        this.toast("Облако не подключено — заявку не отправить");
      } else if (!this.isAccountUnlocked()) {
        this.toast("Войдите в аккаунт, чтобы отправить заявку");
      } else {
        this.toast("У вас уже есть статус");
      }
      return;
    }
    if (this.dom.applyRole) this.dom.applyRole.value = ROLE_ADMIN;
    if (this.dom.applyText) this.dom.applyText.value = "";
    this.setEditorError(this.dom.applyError, "");
    if (this.dom.applySend) this.dom.applySend.disabled = false;
    const modal = this.dom.applyModal;
    if (!modal) return;
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
    window.setTimeout(() => this.dom.applyText?.focus(), 80);
  }

  closeApplyModal() {
    const modal = this.dom.applyModal;
    if (!modal) return;
    modal.classList.remove("in");
    window.setTimeout(() => {
      if (!modal.classList.contains("in")) modal.hidden = true;
    }, 220);
  }

  async submitApplication() {
    if (this.applicationsSaving) return;
    if (!this.canSendApplication()) {
      this.toast("Отправить заявку сейчас нельзя");
      return;
    }
    const name = getName();
    const player = playerKey(name);
    // длину текста намеренно не ограничиваем
    const text = String(this.dom.applyText?.value || "").trim();
    if (!text) {
      this.setEditorError(
        this.dom.applyError,
        "Напишите пару слов о себе — пустую заявку не отправить."
      );
      return;
    }
    const role =
      this.dom.applyRole?.value === ROLE_DEVELOPER ? ROLE_DEVELOPER : ROLE_ADMIN;

    this.applicationsSaving = true;
    if (this.dom.applySend) this.dom.applySend.disabled = true;
    this.setEditorError(this.dom.applyError, "");

    // одна активная заявка на игрока: повторная отправка заменяет старую
    const current = await this.leaderboard.content("requests");
    const list = normalizeApplications(current.ok ? current.value : null).filter(
      (app) => app.player !== player
    );
    list.push({
      id: generateApplicationId(),
      player,
      name,
      role,
      text,
      ts: Date.now(),
    });
    const res = await this.leaderboard.setContent(
      "requests",
      normalizeApplications(list)
    );

    this.applicationsSaving = false;
    if (this.dom.applySend) this.dom.applySend.disabled = false;
    if (!res.ok) {
      this.setEditorError(
        this.dom.applyError,
        `Не удалось отправить: ${res.detail || "нет связи с облаком"}`
      );
      return;
    }
    this.closeApplyModal();
    this.toast(`Заявка отправлена olegus202 · ${roleLabel(role)}`);
  }

  async openRequestsModal() {
    if (!this.isOlegus202()) {
      this.toast("Входящие заявки видит только olegus202");
      return;
    }
    const modal = this.dom.requestsModal;
    if (!modal) return;
    this.requestsOpen = true;
    if (this.requestsHideTimer) {
      window.clearTimeout(this.requestsHideTimer);
      this.requestsHideTimer = 0;
    }
    if (modal.hidden) {
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("in"));
    } else {
      modal.classList.add("in");
    }
    await this.loadApplications();
  }

  closeRequestsModal() {
    this.requestsOpen = false;
    const modal = this.dom.requestsModal;
    if (!modal) return;
    modal.classList.remove("in");
    this.requestsHideTimer = window.setTimeout(() => {
      if (!this.requestsOpen) modal.hidden = true;
    }, 220);
  }

  async loadApplications() {
    if (!this.isOlegus202() || !this.dom.rqList) return;
    this.dom.rqList.textContent = "";
    if (this.dom.rqStatus) this.dom.rqStatus.textContent = "Загрузка…";
    const res = await this.leaderboard.content("requests");
    if (!this.requestsOpen) return;
    if (!res.ok) {
      this.applications = [];
      this.refreshApplicationButtons();
      this.renderApplications();
      if (this.dom.rqStatus) {
        this.dom.rqStatus.textContent = `Не удалось загрузить заявки: ${res.detail || "нет связи"}`;
      }
      return;
    }
    this.applications = normalizeApplications(res.value);
    this.refreshApplicationButtons();
    this.renderApplications();
  }

  renderApplications() {
    const host = this.dom.rqList;
    if (!host) return;
    host.textContent = "";
    if (!this.applications.length) {
      const empty = document.createElement("div");
      empty.className = "rq-empty";
      empty.textContent = "Заявок пока нет.";
      host.append(empty);
    }

    for (const app of this.applications) {
      const card = document.createElement("article");
      card.className = "rq-card";
      card.dataset.id = app.id;

      const head = document.createElement("header");
      head.className = "rq-head";
      const badge = document.createElement("span");
      badge.className = "rq-badge";
      badge.textContent = roleBadge(app.role);
      const nick = document.createElement("b");
      nick.className = "rq-nick";
      nick.textContent = app.name;
      const roleTag = document.createElement("span");
      roleTag.className = "rq-role";
      roleTag.textContent = roleLabel(app.role);
      const time = document.createElement("span");
      time.className = "rq-time";
      time.textContent = app.ts ? new Date(app.ts).toLocaleString("ru-RU") : "";
      head.append(badge, nick, roleTag, time);

      const text = document.createElement("p");
      text.className = "rq-text";
      text.textContent = app.text || "(без текста)";

      const actions = document.createElement("div");
      actions.className = "rq-actions";
      const accept = document.createElement("button");
      accept.type = "button";
      accept.className = "btn btn-primary btn-xs";
      accept.dataset.action = "rq-accept";
      accept.dataset.id = app.id;
      accept.textContent = "Принять";
      const decline = document.createElement("button");
      decline.type = "button";
      decline.className = "btn btn-ghost btn-xs";
      decline.dataset.action = "rq-decline";
      decline.dataset.id = app.id;
      decline.textContent = "Отклонить";
      actions.append(accept, decline);

      card.append(head, text, actions);
      host.append(card);
    }
    if (this.dom.rqStatus) {
      this.dom.rqStatus.textContent = `Заявок: ${this.applications.length}`;
    }
  }

  async acceptApplication(id) {
    if (!this.isOlegus202() || !id) return;
    const app = this.applications.find((item) => item.id === id);
    if (!app) return;
    if (app.player === "olegus202") {
      this.toast("Свой статус менять не нужно");
      return;
    }
    const res = await this.leaderboard.setRole(app.player, app.role, "olegus202");
    if (!res.ok) {
      this.toast(`Не удалось назначить статус: ${res.detail || "нет связи"}`);
      return;
    }
    this.roleMap.set(app.player, { role: app.role, grantedBy: "olegus202" });
    await this.removeApplication(id);
    this.toast(`Принято: ${app.name} — ${roleLabel(app.role)}`);
    if (this.state === "records") this.loadRecords();
  }

  async declineApplication(id) {
    if (!this.isOlegus202() || !id) return;
    const app = this.applications.find((item) => item.id === id);
    await this.removeApplication(id);
    if (app) this.toast(`Заявка ${app.name} отклонена`);
  }

  async removeApplication(id) {
    // перечитываем облако, чтобы не потерять заявки, пришедшие параллельно
    const current = await this.leaderboard.content("requests");
    const list = normalizeApplications(current.ok ? current.value : null).filter(
      (app) => app.id !== id
    );
    const res = await this.leaderboard.setContent("requests", list);
    if (!res.ok) {
      this.toast(`Не удалось обновить заявки: ${res.detail || "нет связи"}`);
      return false;
    }
    this.applications = list;
    this.refreshApplicationButtons();
    this.renderApplications();
    return true;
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
    this.dom.hudBonus.hidden = true;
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

    const bonus = this.audio.bonusVisual();
    if (bonus.active && bonus.remaining > 0) {
      this.dom.hudBonus.hidden = false;
      this.dom.bonusBar.style.width = `${clamp((bonus.remaining / 15) * 100, 0, 100)}%`;
    } else if (!this.dom.hudBonus.hidden) {
      this.dom.hudBonus.hidden = true;
    }

    const shieldUses = Math.max(0, Math.floor(Number(this.game.shieldUses) || 0));
    if (this.dom.hudShieldLabel) {
      const label = shieldUses > 1 ? `ЩИТ ×${shieldUses}` : "ЩИТ";
      if (this.dom.hudShieldLabel.textContent !== label) {
        this.dom.hudShieldLabel.textContent = label;
      }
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

  onShieldStarted(uses = 1) {
    const count = Math.max(1, Math.floor(Number(uses) || 1));
    this.toast(
      count > 1
        ? `Щит активен — зарядов: ${count}`
        : "Щит активен — поглотит одно столкновение"
    );
  }

  onMagnetStarted() {
    this.toast(`МАГНИТ — монеты притягиваются ${this.durationText(this.game.magnetDuration)} секунд`);
  }

  onDoubleStarted() {
    this.toast(`МОНЕТЫ ×2 — удвоенный сбор ${this.durationText(this.game.doubleDuration)} секунд`);
  }

  onBonusStarted() {
    this.toast("НЕОН-БИТ · +100 МОНЕТ · БУСТ, МАГНИТ, ×2, ЩИТ ×3");
    this.audio.sfx("bonus");
  }

  onBonusEnded() {
    if (this.state === "playing") this.toast("НЕОН-БИТ ЗАВЕРШЁН");
  }

  onShieldBreak(remaining = 0) {
    const left = Math.max(0, Math.floor(Number(remaining) || 0));
    this.toast(left > 0 ? `ЩИТ ПОГЛОТИЛ УДАР · ОСТАЛОСЬ ${left}` : "ЩИТ ПОГЛОТИЛ УДАР");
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

  /**
   * Бонусный оверлей: цвет вспышки меняется на каждом бите, а яркость и
   * затемнение пульсируют по громкости низких частот из анализатора.
   */
  updateBonusFx() {
    const el = this.dom.bonusFx;
    if (!el) return;
    const visual = this.audio.bonusVisual();
    if (!visual.active) {
      if (this.bonusFxShown) {
        el.classList.remove("on");
        this.bonusFxShown = false;
      }
      return;
    }
    if (!this.bonusFxShown) {
      el.classList.add("on");
      this.bonusFxShown = true;
    }
    const pulse = clamp(Number(visual.pulse) || 0, 0, 1);
    const hue = (visual.beat * 53 + visual.elapsed * 16) % 360;
    el.style.setProperty("--bonus-hue", hue.toFixed(1));
    el.style.setProperty("--bonus-hue2", ((hue + 40) % 360).toFixed(1));
    el.style.setProperty("--bonus-flash", (0.12 + pulse * 0.3).toFixed(3));
    el.style.setProperty("--bonus-tint", (0.035 + pulse * 0.09).toFixed(3));
    el.style.setProperty("--bonus-dark", (0.08 + pulse * 0.34).toFixed(3));
    el.style.setProperty("--bonus-zoom", (1 + pulse * 0.016).toFixed(4));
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
    this.updateBonusFx();
    if (this.fxPass) this.fxPass.uniforms.uTime.value = this.time;
    this.composer.render(dt);

    this.frames += 1;
    if (this.frames === 3) {
      this.dom.loading.classList.add("done");
    }
  }
}
