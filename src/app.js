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
} from "./core/leaderboard.js";
import { createNeonEnvironment } from "./graphics/environment.js";
import { CyberFXShader } from "./graphics/fx.js";
import { MenuScene } from "./game/menuScene.js";
import { GameScene } from "./game/gameScene.js";

const QUALITY_LABELS = { low: "низкое", medium: "среднее", high: "высокое" };

export class App {
  constructor() {
    this.settings = new Settings();
    this.audio = new AudioEngine(this.settings);
    this.leaderboard = new Leaderboard();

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
    this.syncSettingsUI();
    this.updateBestUI();
    this.syncPlayerName();
    this.showScreens(["menu"]);
    this.onResize();
    this.setupInput();
    this.setupAudioUnlock();
    this.scheduleNamePrompt();

    this.game.onGameOver = (stats, type) => this.handleGameOver(stats, type);

    window.addEventListener("resize", () => this.onResize());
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
      this.handleUIAction(action);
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

  handleUIAction(action) {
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
    else if (this.state === "settings" || this.state === "records" || this.state === "changelog") {
      this.state = "menu";
      this.showScreens(["menu"]);
    } else if (this.state === "gameover") {
      this.toMenu();
    }
  }

  handleConfirm() {
    if (this.nameModal) return;
    if (this.state === "choice" || this.state === "ending") return;
    if (this.state === "menu") this.startGame();
    else if (this.state === "paused") this.resume();
    else if (this.state === "gameover") this.restart();
    else if (this.state === "settings" || this.state === "records" || this.state === "changelog") {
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
    this.dom.choiceScore.textContent = formatNumber(stats.score);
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
    this.submitRun(stats);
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

    const name = getName() || "Игрок";
    const res = await this.leaderboard.submit({
      name,
      score: stats.score,
      distance: stats.distance,
      coins: stats.coins,
    });

    if (!enabled) {
      box.hidden = true;
      return;
    }

    if (this.state !== "gameover") return;

    if (!res.ok) {
      box.classList.add("err");
      const detail = res.detail || "неизвестная ошибка";
      const host = this.leaderboard.endpoint;
      text.textContent =
        res.reason === "offline"
          ? "Нет сети — результат сохранён локально"
          : `Не удалось отправить (${detail}${host ? `, ${host}` : ""}) — сохранено локально`;
      return;
    }

    box.classList.add("ok");
    text.textContent = res.skipped
      ? "Лучший результат уже в сети — строка не изменилась"
      : "Результат отправлен в сеть";

    const top = await this.leaderboard.top(100);
    if (!top.ok || this.state !== "gameover") return;
    const rank = this.findRank(top.scores, name, stats.score);
    if (rank) {
      text.textContent = res.skipped
        ? `Лучший результат уже в сети · ваше место #${rank}`
        : `Онлайн-рекорд: #${rank} среди всех игроков`;
    }
  }

  findRank(scores, name, score) {
    const key = name.toLowerCase();
    const index = scores.findIndex(
      (entry) => entry.name.toLowerCase() === key && entry.score >= score
    );
    return index >= 0 ? index + 1 : 0;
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
      this.loadRecords();
    };
    if (this.state === "menu") show();
    else this.transition(show);
  }

  async loadRecords() {
    const token = ++this.recordsToken;
    this.setRecordsStatus("Синхронизация…", "loading");
    this.dom.recordsList.textContent = "";

    const res = await this.leaderboard.top(20);
    if (token !== this.recordsToken || this.state !== "records") return;

    const scores = (res.scores || []).slice(0, 20);
    const me = (getName() || "").toLowerCase();

    if (res.ok) {
      this.setRecordsStatus(
        scores.length ? "Сеть · обновлено только что" : "Сеть · пока пусто — стань первым",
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
      return;
    }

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
      const details = document.createElement("i");
      details.textContent = `${formatNumber(entry.distance)} м · ${formatNumber(entry.coins)} чипов`;
      player.append(playerName, details);

      const score = document.createElement("span");
      score.className = "records-score";
      score.textContent = formatNumber(entry.score);

      row.append(rank, player, score);
      fragment.append(row);
    });

    this.dom.recordsList.append(fragment);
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
  showScreens(names) {
    const set = new Set(names);
    this.dom.screens.forEach((screen) => {
      screen.classList.toggle("active", set.has(screen.id.replace("screen-", "")));
    });
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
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

  onBoostStarted() {
    this.toast("Прыжок ×2 — 10 секунд");
  }

  onShieldStarted() {
    this.toast("Щит активен — поглотит одно столкновение");
  }

  onMagnetStarted() {
    this.toast("МАГНИТ — монеты притягиваются 15 секунд");
  }

  onDoubleStarted() {
    this.toast("МОНЕТЫ ×2 — удвоенный сбор 15 секунд");
  }

  onShieldBreak() {
    this.toast("ЩИТ ПОГЛОТИЛ УДАР");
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
