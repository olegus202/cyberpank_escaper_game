import * as THREE from "three";
import { World, LANES, PLAYER } from "./world.js";
import { Runner } from "../graphics/player.js";
import { Rain } from "../graphics/rain.js";
import { buildSky } from "../graphics/sky.js";
import { PoliceChase } from "../graphics/police.js";
import { NukeStrike } from "../graphics/nuke.js";
import { findSkin, applySkin } from "../graphics/skins.js";
import { clamp, damp, rand } from "../core/utils.js";

const START_SPEED = 15;
const MAX_SPEED = 42;
const BOOST_DURATION = 10;
const MAGNET_DURATION = 15;
const DOUBLE_DURATION = 15;
export const CHOICE_SCORE = 3000;
const POLICE_SCORE = 5000;
const TARGET_SCORE = 6000;
const ROBOCOP_SCORE = 7000;
const SEWER_ENTRY_SCORE = 10000;
// коллектор длинный: полиция возвращается через POLICE_RETURN_AFTER уже после
// подъёма, поэтому её порог сдвигается автоматически вместе с длиной
const SEWER_LENGTH = 4500;
const POLICE_RETURN_AFTER = 1000;
const SEWER_IN_DURATION = 1.8;
const SEWER_OUT_DURATION = 1.8;
const NUKE_AFTERMATH = 1.55;

export class GameScene {
  constructor(app) {
    this.app = app;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04030b);
    this.scene.fog = new THREE.Fog(0x070311, 30, 180);
    this.scene.environment = app.environment;

    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 700);
    this.camera.position.set(0, 2.9, 6.0);
    this.lookTarget = new THREE.Vector3(0, 1.28, -8.5);

    this.onGameOver = null;
    this.phase = "running";
    this.crashType = null;
    this.time = 0;
    this.boost = 0;
    this.boostDuration = BOOST_DURATION;
    this.magnet = 0;
    this.doubleCoins = 0;
    this.magnetDuration = MAGNET_DURATION;
    this.doubleDuration = DOUBLE_DURATION;
    this.speedScale = 1;
    this.jumpScale = 1;
    this.slideScale = 1;
    this.shield = false;
    this.shieldGrace = 0;
    this.sewerStarted = false;
    this.sewerFinished = false;
    this.sewerActive = false;
    this.sewerT = 0;
    this.sewerStartScore = 0;
    this.sewerEndScore = 0;
    this.policeReturnPending = false;
    this.policeReturnScore = 0;

    this.buildLights();
    buildSky(this.scene, { moon: true, stars: 900 });

    this.world = new World(this.scene, {
      onCoin: () => {
        this.app.audio.sfx("coin");
      },
      onBoost: () => {
        this.activateBoost();
      },
      onShield: () => {
        this.activateShield();
      },
      onTargetShot: () => {
        this.app.audio.sfx("laser");
      },
      onRobocopShot: () => {
        this.app.audio.sfx("roboLaser");
      },
      onPoliceSiren: () => {
        this.app.audio.sfx("siren");
      },
      onMagnet: () => {
        this.activateMagnet();
      },
      onDouble: () => {
        this.activateDouble();
      },
    });

    this.runner = new Runner();
    this.scene.add(this.runner.group);

    this.rain = new Rain(this.scene, 460);
    this.police = new PoliceChase(this.scene);
    this.world.police = this.police;
    this.nuke = new NukeStrike(this.scene);
    this.buildManhole();
    this.buildCeilingHatch();

    this.player = {
      lane: 1,
      x: 0,
      y: 0,
      vy: 0,
      sliding: 0,
      grounded: true,
      support: 0,
    };

    this.speed = START_SPEED;
    this.elapsed = 0;
    this.shake = 0;
    this.crashT = 0;
    this.reset();
  }

  /* ---------------------------------------------------------------- */
  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x5a50c8, 0x05030c, 0.42));

    const key = new THREE.DirectionalLight(0xb9d6ff, 1.9);
    key.position.set(11, 24, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -13;
    key.shadow.camera.right = 13;
    key.shadow.camera.top = 18;
    key.shadow.camera.bottom = -18;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 70;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.025;
    this.keyLight = key;
    this.keyTarget = new THREE.Object3D();
    this.keyTarget.position.set(0, 0, -8);
    this.scene.add(key, this.keyTarget);
    key.target = this.keyTarget;

    const magenta = new THREE.DirectionalLight(0xff2e88, 0.8);
    magenta.position.set(-14, 8, 0);
    this.scene.add(magenta);

    const cyan = new THREE.DirectionalLight(0x4df3ff, 0.72);
    cyan.position.set(10, 6, -16);
    this.scene.add(cyan);

    const rim = new THREE.DirectionalLight(0x8b5cff, 0.38);
    rim.position.set(0, 9, 12);
    this.scene.add(rim);
  }

  /* ---------------------------------------------------------------- */
  buildManhole() {
    const group = new THREE.Group();
    group.visible = false;
    this.manhole = group;
    this.scene.add(group);

    const metal = new THREE.MeshStandardMaterial({
      color: 0x1b222d,
      metalness: 0.82,
      roughness: 0.46,
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.09, 10, 32), metal);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.055;
    group.add(rim);

    const hole = new THREE.Mesh(
      new THREE.CircleGeometry(0.96, 32),
      new THREE.MeshBasicMaterial({ color: 0x02040a })
    );
    hole.rotation.x = -Math.PI / 2;
    hole.position.y = 0.02;
    group.add(hole);

    const lid = new THREE.Mesh(new THREE.CircleGeometry(0.92, 32), metal);
    lid.rotation.x = -Math.PI / 2;
    lid.position.y = 0.075;
    group.add(lid);
    this.manholeLid = lid;

    // small hazard bolts around the lid
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const bolt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 0.035, 6),
        new THREE.MeshStandardMaterial({ color: 0x2b3340, metalness: 0.9, roughness: 0.35 })
      );
      bolt.position.set(Math.cos(a) * 1.02, 0.07, Math.sin(a) * 1.02);
      group.add(bolt);
    }

    group.position.set(0, 0, -6);
  }

  /* ---------------------------------------------------------------- */
  buildCeilingHatch() {
    const metal = new THREE.MeshStandardMaterial({
      color: 0x1b222d,
      metalness: 0.82,
      roughness: 0.46,
    });

    const hatch = new THREE.Group();
    hatch.visible = false;
    hatch.position.set(0, 0, -6);
    this.ceilingHatch = hatch;
    this.scene.add(hatch);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.09, 10, 32), metal);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 4.08;
    hatch.add(rim);

    const lid = new THREE.Mesh(new THREE.CircleGeometry(0.92, 32), metal);
    lid.rotation.x = -Math.PI / 2 - 1.15;
    lid.position.y = 4.14;
    hatch.add(lid);
    this.ceilingHatchLid = lid;

    const ladder = new THREE.Group();
    [-0.45, 0.45].forEach((x) => {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 4.0, 6), metal);
      rail.position.set(x, 2.0, 0);
      ladder.add(rail);
    });
    for (let i = 0; i < 9; i++) {
      const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.9, 6), metal);
      rung.rotation.z = Math.PI / 2;
      rung.position.set(0, 0.3 + i * 0.45, 0);
      ladder.add(rung);
    }
    ladder.visible = false;
    ladder.position.set(0, 0, -6);
    this.exitLadder = ladder;
    this.scene.add(ladder);
  }

  /* ---------------------------------------------------------------- */
  reset() {
    this.world.reset();
    this.phase = "running";
    this.crashType = null;
    this.elapsed = 0;
    this.speed = START_SPEED;
    // админская ручка скорости: 1 = обычный забег
    this.adminSpeedScale = 1;
    this.shake = 0;
    this.crashT = 0;
    this.time = 0;
    this.boost = 0;
    this.magnet = 0;
    this.doubleCoins = 0;
    this.shield = false;
    this.shieldGrace = 0;
    this.world.magnetActive = false;
    this.world.doubleCoins = false;
    this.sewerStarted = false;
    this.sewerFinished = false;
    this.sewerActive = false;
    this.sewerT = 0;
    this.sewerStartScore = 0;
    this.sewerEndScore = 0;
    this.policeReturnPending = false;
    this.policeReturnScore = 0;
    this.choiceShown = false;
    this.frozenStats = null;
    this.policeActive = false;
    this.targetsActive = false;
    this.robocopsActive = false;
    this.nukeT = 0;
    this.applySkinFx();
    this.police.stop();
    this.manhole.visible = false;
    this.manholeLid.rotation.x = -Math.PI / 2;
    this.ceilingHatch.visible = false;
    this.exitLadder.visible = false;
    // если забег закончился под землёй, дождь был выключен — на улице он нужен
    this.rain.setEnabled(this.app.settings.get("quality") === "high");
    this.nuke.reset();
    this.runner.boost = false;
    this.runner.setShield(false);
    this.player = {
      lane: 1,
      x: 0,
      y: 0,
      vy: 0,
      sliding: 0,
      grounded: true,
      support: 0,
    };

    const r = this.runner;
    r.group.position.set(0, 0, 0);
    r.group.rotation.set(0, 0, 0);
    r.visual.rotation.set(0, 0, 0);
    r.contactShadow.position.y = 0.012;
    r.contactShadow.material.opacity = 0.7;

    this.camera.position.set(0, 2.9, 6.0);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.lookTarget.set(0, 1.28, -8.5);
    this.camera.lookAt(this.lookTarget);
    this.keyTarget.position.set(0, 0, -8);
    this.keyLight.position.set(11, 24, 10);
    this.app.audio.setDucked(false);
  }

  /* ---------------------------------------------------------------- */
  /**
   * Скин — не только цвета: у каждого есть игровой бонус. Считаем его раз
   * на забег, чтобы длительности в HUD и пороги фаз соответствовали тому,
   * что написано в магазине.
   */
  applySkinFx() {
    const id =
      (typeof this.app.currentSkinId === "function" && this.app.currentSkinId()) ||
      this.app.profile?.get("skin") ||
      "classic";
    const skin = findSkin(id);
    applySkin(this.runner, skin.id);
    this.skinId = skin.id;
    this.skinPerk = skin.perk;

    const fx = skin.fx || {};
    this.boostDuration = BOOST_DURATION * (fx.boostScale || 1);
    this.magnetDuration = MAGNET_DURATION * (fx.powerScale || 1);
    this.doubleDuration = DOUBLE_DURATION * (fx.powerScale || 1);
    this.policeAt = POLICE_SCORE + (fx.policeShift || 0);
    this.targetsAt = TARGET_SCORE + (fx.hazardShift || 0);
    this.robocopsAt = ROBOCOP_SCORE + (fx.hazardShift || 0);
    this.sewerAt = SEWER_ENTRY_SCORE + (fx.sewerStartShift || 0);
    this.sewerLength = SEWER_LENGTH + (fx.sewerShift || 0);
    this.world.shieldGapScale = fx.shieldGapScale || 1;
    // мишени ставятся реже, а часть выстрелов проходит сквозь призрак
    this.world.targetGapScale = fx.targetGapScale || 1;
    this.world.magnetRangeScale = fx.magnetRangeScale || 1;
    this.dodgeChance = fx.targetDodge || 0;
    // дополнительные настройки движения из редактора скинов
    this.speedScale = fx.speedScale || 1;
    this.jumpScale = fx.jumpScale || 1;
    this.slideScale = fx.slideScale || 1;

    // «специальный кусок кода» кастомного скина: компилируем один раз за
    // забег и вызываем каждый кадр. Код пишет только разработчик, поэтому
    // это осознанный eval-хук, а не пользовательский ввод.
    this.customSkin = skin;
    this.customCode = null;
    this.customCodeErrors = 0;
    if (typeof skin.code === "string" && skin.code.trim()) {
      try {
        this.customCode = new Function("api", `"use strict";\n${skin.code}`);
      } catch (error) {
        console.warn("[skin code] ошибка компиляции", error);
        this.app.toast?.(`Код скина: ${error.message || "синтаксическая ошибка"}`);
      }
    }
  }

  /**
   * Вызов кода кастомного скина. API намеренно простой: разработчику нужны
   * скорость, полоса, счёт и доступ к сцене, а не весь модуль игры.
   */
  runCustomSkinCode(dt) {
    if (!this.customCode || this.phase !== "running") return;
    const stats = this.getStats();
    const api = {
      game: this,
      app: this.app,
      world: this.world,
      player: this.player,
      runner: this.runner,
      skin: this.customSkin,
      fx: this.customSkin?.fx || {},
      dt,
      time: this.time,
      speed: this.speed,
      score: stats.score,
      distance: stats.distance,
      coins: stats.coins,
      lane: this.player.lane,
      phase: this.phase,
      sewer: Boolean(this.world.sewerMode),
      toast: (text) => this.app.toast(String(text ?? "").slice(0, 80)),
    };
    try {
      this.customCode(api);
    } catch (error) {
      this.customCodeErrors = (this.customCodeErrors || 0) + 1;
      console.warn("[skin code] ошибка выполнения", error);
      if (this.customCodeErrors === 1) this.app.toast("Код скина: ошибка выполнения");
      if (this.customCodeErrors >= 3) this.customCode = null;
    }
  }

  /* ---------------------------------------------------------------- */
  getStats() {
    // после нажатия «Да» счёт больше не набирается: он зафиксирован ровно
    // на 3000 очках развилки
    if (this.frozenStats) return this.frozenStats;
    const distance = Math.floor(this.world.distance);
    const coins = this.world.coinsCollected;
    return {
      score: distance + coins * 10,
      distance,
      coins,
      speed: this.speed,
    };
  }

  /* ---------------------------------------------------------------- */
  activateBoost() {
    this.boost = this.boostDuration || BOOST_DURATION;
    this.app.audio.sfx("boost");
    this.app.onBoostStarted();
  }

  activateShield() {
    this.shield = true;
    this.runner.setShield(true);
    this.app.audio.sfx("shield");
    this.app.onShieldStarted();
  }

  activateMagnet() {
    this.magnet = this.magnetDuration || MAGNET_DURATION;
    this.app.audio.sfx("magnet");
    this.app.onMagnetStarted();
  }

  activateDouble() {
    this.doubleCoins = this.doubleDuration || DOUBLE_DURATION;
    this.app.audio.sfx("double");
    this.app.onDoubleStarted();
  }

  /* ---------------------------------------------------------------- */
  /*  Админские ручки: работают только из паузы, не трогают облако     */
  /* ---------------------------------------------------------------- */

  setAdminSpeedScale(scale) {
    this.adminSpeedScale = clamp(Number(scale) || 1, 0.35, 2.5);
    return this.adminSpeedScale;
  }

  adminBoost(seconds = 30) {
    this.boost = Math.max(this.boost, seconds);
    this.runner.boost = true;
    this.app.audio.sfx("boost");
    this.app.toast(`АДМИН-БУСТ · прыжок ×2 на ${Math.round(seconds)} сек`);
  }

  adminShield() {
    this.shield = true;
    this.runner.setShield(true);
    this.app.audio.sfx("shield");
    this.app.toast("АДМИН-ЩИТ · одно столкновение будет поглощено");
  }

  adminMagnet(seconds = 30) {
    this.magnet = Math.max(this.magnet, seconds);
    this.world.magnetActive = true;
    this.app.audio.sfx("magnet");
    this.app.toast(`АДМИН-МАГНИТ · монеты притягиваются ${Math.round(seconds)} сек`);
  }

  adminDouble(seconds = 30) {
    this.doubleCoins = Math.max(this.doubleCoins, seconds);
    this.world.doubleCoins = true;
    this.app.audio.sfx("double");
    this.app.toast(`АДМИН ×2 · монеты удвоены ${Math.round(seconds)} сек`);
  }

  adminShake(power = 1.8) {
    this.shake = Math.max(this.shake, power);
    this.app.toast("АДМИН-ТРЯСКА · держись");
  }

  adminReset() {
    this.adminSpeedScale = 1;
    this.boost = 0;
    this.magnet = 0;
    this.doubleCoins = 0;
    this.shield = false;
    this.runner.setShield(false);
    this.shake = 0;
    this.world.magnetActive = false;
    this.world.doubleCoins = false;
    this.app.toast("АДМИН-ЭФФЕКТЫ СБРОШЕНЫ");
  }

  /* ---------------------------------------------------------------- */
  action(name) {
    if (this.phase !== "running") return;
    const p = this.player;

    if (name === "left" || name === "right") {
      const dir = name === "left" ? -1 : 1;
      const next = clamp(p.lane + dir, 0, 2);
      if (next !== p.lane) {
        p.lane = next;
        this.app.audio.sfx("lane");
      }
      return;
    }

    if (name === "jump") {
      if (p.grounded) {
        const power =
          (this.boost > 0 ? PLAYER.jumpVelocity * 2 : PLAYER.jumpVelocity) *
          (this.jumpScale || 1);
        p.vy = power;
        p.grounded = false;
        p.sliding = 0;
        this.app.audio.sfx(this.boost > 0 ? "boostJump" : "jump");
      }
      return;
    }

    if (name === "slide") {
      if (p.grounded) {
        p.sliding = PLAYER.slideTime * (this.slideScale || 1);
        this.app.audio.sfx("slide");
      } else {
        // fast dive
        p.vy = Math.min(p.vy, -15);
        p.sliding = Math.max(p.sliding, 0.35);
      }
    }
  }

  /* ---------------------------------------------------------------- */
  absorbHit(hit = null) {
    this.shield = false;
    this.shieldGrace = 0.35;
    if (hit) this.world.destroyObstacle(hit);
    this.runner.setShield(false);
    this.app.audio.sfx("shieldBreak");
    this.app.onShieldBreak();
    this.app.flashHit(true);
    this.shake = Math.max(this.shake, 0.55);
  }

  /* ---------------------------------------------------------------- */
  crash(type = null) {
    if (this.phase !== "running") return;
    this.crashType = type;
    this.phase = "crashing";
    this.crashT = 0;
    this.shake = 1.5;
    this.runner.boost = false;
    this.runner.setShield(false);
    this.app.audio.sfx("hit");
    this.app.audio.setDucked(true);
    this.app.flashHit(false);
  }

  /* ---------------------------------------------------------------- */
  startPolice() {
    if (this.policeActive) return;
    this.policeActive = true;
    this.police.setAspect(this.camera.aspect);
    this.police.start();
    this.app.onPoliceStart();
    this.shake = Math.max(this.shake, 0.85);
  }

  /* ---------------------------------------------------------------- */
  startSewerEntry() {
    if (this.sewerStarted || this.phase !== "running") return;
    this.sewerStarted = true;
    this.sewerActive = false;
    this.sewerT = 0;
    this.phase = "sewerIn";
    const stats = this.getStats();
    this.sewerStartScore = stats.score;
    this.sewerEndScore = stats.score + (this.sewerLength || SEWER_LENGTH);

    // the pursuit breaks off — the drones lose the runner in the tunnels
    this.policeActive = false;
    this.police.stop();
    this.world.targetsEnabled = false;
    this.world.robocopsEnabled = false;
    this.world.nextTargetZone = Infinity;
    this.world.nextRobocopZone = Infinity;

    this.manhole.visible = true;
    this.manholeLid.rotation.x = -Math.PI / 2;
    this.ceilingHatch.visible = false;
    this.exitLadder.visible = false;
    this.rain.setEnabled(false);
    // под землёй буста прыжка нет: он там ни на что не влияет, а его таймер
    // во время катсцены всё равно не тикает — снимаем сразу
    this.boost = 0;
    this.runner.boost = false;
    this.app.onSewerStart();
  }

  /* ---------------------------------------------------------------- */
  startSewerExit() {
    if (this.sewerFinished || this.phase !== "running") return;
    this.sewerFinished = true;
    this.sewerT = 0;
    this.phase = "sewerOut";
    this.manhole.visible = false;
    this.ceilingHatch.visible = true;
    this.exitLadder.visible = true;
    // the ceiling only gets its opening now: for the whole tunnel run before
    // this it would just look like a hole in the concrete
    this.world.setExitHole(true);
    this.app.onSewerEnd();
  }

  /* ---------------------------------------------------------------- */
  startNuke() {
    if (this.phase !== "running") return;
    /*
     * Счёт ядерной концовки задаётся один раз, ровно на 3000, и дальше не
     * растёт. Дистанцию и чипы подгоняем под это число: иначе при пороге
     * «score >= 3000» на экране было бы «Счёт 3000 / Дистанция 3004 м», что
     * выглядит как сломанная формула.
     */
    const live = this.getStats();
    const distance = Math.min(live.distance, CHOICE_SCORE);
    const coins = Math.min(live.coins, Math.floor((CHOICE_SCORE - distance) / 10));
    this.frozenStats = { score: CHOICE_SCORE, distance, coins, speed: live.speed };

    this.phase = "nuking";
    this.nukeT = 0;
    this.boost = 0;
    this.shield = false;
    this.runner.boost = false;
    this.runner.setShield(false);
    this.nuke.launch();
    this.app.audio.sfx("whistle");
    this.app.audio.setDucked(true);
  }

  /* ---------------------------------------------------------------- */
  update(dt) {
    this.time += dt;
    this.runCustomSkinCode(dt);

    if (this.phase === "running") {
      this.elapsed += dt;
      const baseSpeed =
        Math.min(MAX_SPEED, START_SPEED + this.elapsed * 0.58) *
        (this.speedScale || 1);
      this.speed = Math.min(
        MAX_SPEED * 2,
        baseSpeed * (this.adminSpeedScale || 1)
      );
      this.boost = Math.max(0, this.boost - dt);
      this.magnet = Math.max(0, this.magnet - dt);
      this.doubleCoins = Math.max(0, this.doubleCoins - dt);
      this.world.magnetActive = this.magnet > 0;
      this.world.doubleCoins = this.doubleCoins > 0;

      this.updatePlayer(dt);
      if (this.phase === "running") {
        this.world.update(dt, this.speed, this.player);
        if (this.world.policeShotHit) {
          this.world.policeShotHit = false;
          if (this.shield) {
            this.absorbHit(null);
          } else if (this.dodgeChance > 0 && Math.random() < this.dodgeChance) {
            // «Призрак»: выстрел уходит сквозь силуэт, щит остаётся целым
            this.shake = Math.max(this.shake, 0.8);
            this.app.audio.sfx("ghostDodge");
            this.app.onGhostDodge();
          } else if (this.shieldGrace <= 0) {
            this.crash();
            return;
          }
        }
        this.world.collectCoins(this.player, this.magnet > 0, this.doubleCoins > 0);
        this.world.collectPickups(this.player);
        this.rain.update(dt, this.speed, this.player.x, 7);

        const stats = this.getStats();
        if (!this.choiceShown && stats.score >= CHOICE_SCORE) {
          this.choiceShown = true;
          this.app.showEndingChoice(stats);
        } else if (
          !this.policeActive &&
          !this.policeReturnPending &&
          !this.sewerActive &&
          stats.score >= (this.policeAt || POLICE_SCORE)
        ) {
          this.startPolice();
        }
        if (!this.targetsActive && stats.score >= (this.targetsAt || TARGET_SCORE)) {
          this.targetsActive = true;
          this.world.enableTargets();
          this.app.onTargetsStart();
        }
        if (!this.robocopsActive && stats.score >= (this.robocopsAt || ROBOCOP_SCORE)) {
          this.robocopsActive = true;
          this.world.enableRobocops();
          this.app.onRobocopsStart();
        }
        if (!this.sewerStarted && stats.score >= (this.sewerAt || SEWER_ENTRY_SCORE)) {
          this.startSewerEntry();
        } else if (
          this.sewerActive &&
          !this.sewerFinished &&
          stats.score >= this.sewerEndScore
        ) {
          this.startSewerExit();
        } else if (
          this.policeReturnPending &&
          !this.policeActive &&
          stats.score >= this.policeReturnScore
        ) {
          this.startPolice();
          this.targetsActive = true;
          this.world.enableTargets();
          this.robocopsActive = true;
          this.world.enableRobocops();
        }
      }
      this.police.update(dt, this.player, false);
    } else if (this.phase === "sewerIn") {
      this.sewerT += dt;
      this.speed = damp(this.speed, 0, 4, dt);
      this.world.update(dt, this.speed, this.player);

      const k = clamp(this.sewerT / SEWER_IN_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      const moveK = ease(clamp(k / 0.55, 0, 1));
      const dropK = ease(clamp((k - 0.55) / 0.45, 0, 1));

      this.runner.update(dt, dropK > 0 ? "jump" : "run", 0);
      this.manholeLid.rotation.x = -Math.PI / 2 - ease(clamp(k / 0.3, 0, 1)) * 1.15;
      this.runner.group.position.set(0, -1.75 * dropK, -6 * moveK);
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.5 * (1 - dropK);

      if (this.sewerT >= SEWER_IN_DURATION) {
        this.world.setSewerMode(true);
        this.sewerActive = true;
        this.phase = "running";
        this.manhole.visible = false;
        // the exit hatch stays hidden until the climb begins: hanging above
        // the runner for the whole tunnel it reads as a frozen dark shape
        this.ceilingHatch.visible = false;
        this.exitLadder.visible = false;
        this.runner.group.position.set(0, 0, 0);
        this.runner.group.rotation.set(0, 0, 0);
        this.runner.contactShadow.material.opacity = 0.5;
        this.app.audio.sfx("siren");
      }
    } else if (this.phase === "sewerOut") {
      this.sewerT += dt;
      this.speed = damp(this.speed, 0, 4, dt);
      this.world.update(dt, this.speed, this.player);

      const k = clamp(this.sewerT / SEWER_OUT_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      const moveK = ease(clamp(k / 0.35, 0, 1));
      const riseK = ease(clamp((k - 0.35) / 0.65, 0, 1));

      this.ceilingHatch.visible = true;
      this.exitLadder.visible = true;
      this.runner.update(dt, riseK > 0 ? "jump" : "run", 0);
      this.runner.group.position.set(0, 4.0 * riseK, -6 * moveK);
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.5 * (1 - riseK);

      if (this.sewerT >= SEWER_OUT_DURATION) {
        this.world.setSewerMode(false);
        this.sewerActive = false;
        this.phase = "running";
        this.ceilingHatch.visible = false;
        this.exitLadder.visible = false;
        this.runner.group.position.set(0, 0, 0);
        this.runner.group.rotation.set(0, 0, 0);
        this.runner.contactShadow.material.opacity = 0.5;
        const stats = this.getStats();
        this.policeReturnPending = true;
        this.policeReturnScore = stats.score + POLICE_RETURN_AFTER;
        this.rain.setEnabled(this.app.settings.get("quality") === "high");
        this.app.audio.sfx("siren");
      }
    } else if (this.phase === "nuking") {
      this.nukeT += dt;
      this.speed = damp(this.speed, 0, 3.2, dt);
      this.world.update(dt, this.speed, this.player);
      this.rain.update(dt, this.speed, this.player.x, 7);
      this.runner.update(dt, "idle", 0);

      const event = this.nuke.update(dt);
      if (event === "impact") {
        this.shake = 3.4;
        this.app.onNukeImpact();
      }

      // the ground rumble grows while the warhead is falling
      const progress = clamp(this.nukeT / this.nuke.fallTime, 0, 1);
      this.shake = Math.max(this.shake, progress * 0.55);

      if (this.nukeT >= this.nuke.fallTime + NUKE_AFTERMATH) {
        this.phase = "over";
        if (this.onGameOver) this.onGameOver(this.getStats(), "nuke");
      }
    } else if (this.phase === "crashing") {
      this.crashT += dt;
      this.speed = damp(this.speed, 0, 4, dt);
      this.world.update(dt, this.speed, this.player);
      this.rain.update(dt, this.speed, this.player.x, 7);
      this.police.update(dt, this.player, true);

      const k = clamp(this.crashT / 1.0, 0, 1);
      this.runner.update(dt, "dead", 0);
      const p = this.player;
      this.runner.group.position.set(p.x - k * 0.3, p.y + Math.sin(k * Math.PI) * 0.55, k * 1.1);
      this.runner.group.rotation.set(-k * 0.85, k * 0.55, -k * 1.5);
      this.runner.contactShadow.position.y = -p.y + 0.012;
      this.runner.contactShadow.material.opacity = 0.5 * (1 - k);

      if (this.crashT > 1.15) {
        this.phase = "over";
        this.shake = 0.25;
        if (this.onGameOver) {
          this.onGameOver(
            this.getStats(),
            this.crashType || (this.policeActive ? "police" : "crash")
          );
        }
      }
    } else {
      // game over: keep the scene alive but frozen
      this.world.update(dt, 0, this.player);
      this.runner.update(dt, "dead", 0);
      this.runner.group.rotation.z -= dt * 0.05;
      this.police.update(dt, this.player, this.policeActive);
    }

    this.updateCamera(dt);
    this.updateLight();
  }

  /* ---------------------------------------------------------------- */
  updatePlayer(dt) {
    const p = this.player;

    if (p.sliding > 0) {
      p.sliding = Math.max(0, p.sliding - dt);
    }

    p.x = damp(p.x, LANES[p.lane], PLAYER.laneSpeed, dt);

    if (!p.grounded) {
      p.vy -= PLAYER.gravity * dt;
      p.y += p.vy * dt;
    }

    // vertical distance covered this frame — lets fast dives land on platforms
    const fall = !p.grounded && p.vy < 0 ? -p.vy * dt : 0;

    const sweep = this.speed * dt * 0.9;
    const q = this.world.queryPlayer(p, sweep, fall, dt);
    if (q.hit) {
      // A flooded trench is a fall, not an impact: neither the shield nor
      // its shockwave can save the runner here.
      if (q.hit.lethal || q.hit.type === "ditch") {
        this.crash("ditch");
        return;
      }
      if (this.shield) {
        // one-time save: vaporize the obstacle and keep running
        this.absorbHit(q.hit);
      } else if (this.shieldGrace > 0) {
        // the shockwave is still active — clear anything overlapping too
        this.world.destroyObstacle(q.hit);
      } else {
        this.crash();
        return;
      }
    }

    if (this.shieldGrace > 0) {
      this.shieldGrace = Math.max(0, this.shieldGrace - dt);
    }

    if (p.y <= q.support + 0.001) {
      if (p.vy <= 0.001) {
        if (!p.grounded && p.vy < -4.5) this.app.audio.sfx("land");
        p.y = q.support;
        p.vy = 0;
        p.grounded = true;
        p.support = q.support;
      }
    } else if (p.grounded) {
      if (q.support < p.y - 0.03) {
        p.grounded = false;
        p.vy = 0;
      }
    }

    if (p.y < 0) {
      p.y = 0;
      p.vy = 0;
      p.grounded = true;
      p.support = 0;
    }

    // ---- pose + transform ----
    const targetZ = clamp((LANES[p.lane] - p.x) * 0.5, -0.26, 0.26);
    const r = this.runner;
    r.group.position.set(p.x, p.y, 0);
    r.group.rotation.z = damp(r.group.rotation.z, -targetZ, 12, dt);
    r.group.rotation.y = damp(r.group.rotation.y, -targetZ * 0.6, 12, dt);
    r.group.rotation.x = damp(r.group.rotation.x, 0, 10, dt);

    const pose = !p.grounded ? "jump" : p.sliding > 0 ? "slide" : "run";
    // keep the slide pose on top of platforms instead of clipping into them
    r.slideLift = pose === "slide" && p.support > 0.4 ? 0.34 : 0;
    r.boost = this.boost > 0;
    r.update(dt, pose, this.speed);

    r.contactShadow.position.y = p.support - p.y + 0.012;
    const height = p.y - p.support;
    r.contactShadow.material.opacity = clamp(0.65 - height * 0.22, 0.12, 0.65);
  }

  /* ---------------------------------------------------------------- */
  updateCamera(dt) {
    if (this.phase === "sewerIn") {
      const k = clamp(this.sewerT / SEWER_IN_DURATION, 0, 1);
      // Stay at street level while the runner walks to the open manhole and
      // drops through it. The camera must not follow him under the floor.
      this.camera.position.x = damp(this.camera.position.x, 0, 4, dt);
      this.camera.position.y = damp(this.camera.position.y, 3.05, 4, dt);
      this.camera.position.z = damp(this.camera.position.z, 4.8, 4, dt);
      this.lookTarget.x = damp(this.lookTarget.x, 0, 5, dt);
      this.lookTarget.y = damp(this.lookTarget.y, 1.4 - k * 0.6, 5, dt);
      this.lookTarget.z = -6.0;
      this.camera.lookAt(this.lookTarget);
      this.camera.fov = damp(this.camera.fov, 58, 2, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === "sewerOut") {
      const k = clamp(this.sewerT / SEWER_OUT_DURATION, 0, 1);
      // Watch the runner climb the ladder and leave through the ceiling hatch.
      this.camera.position.x = damp(this.camera.position.x, 0, 4, dt);
      this.camera.position.y = damp(this.camera.position.y, 2.9, 4, dt);
      this.camera.position.z = damp(this.camera.position.z, 4.8, 4, dt);
      this.lookTarget.x = damp(this.lookTarget.x, 0, 5, dt);
      this.lookTarget.y = damp(this.lookTarget.y, 1.2 + k * 1.6, 5, dt);
      this.lookTarget.z = -6.0;
      this.camera.lookAt(this.lookTarget);
      this.camera.fov = damp(this.camera.fov, 58, 2, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    const p = this.player;
    const t = this.time;
    const shakeEnabled = this.app.settings.get("shake");

    this.shake = Math.max(0, this.shake - dt * 1.9);
    let sx = 0;
    let sy = 0;
    if (shakeEnabled) {
      const amt = this.shake * 0.3 + (this.speed > 30 ? 0.008 : 0);
      sx = (Math.random() - 0.5) * amt;
      sy = (Math.random() - 0.5) * amt;
    }

    const bob = Math.sin(t * 11) * 0.008 * (this.speed / MAX_SPEED);
    const chase = this.policeActive ? 1 : 0;
    const nuking = this.phase === "nuking";
    const targetX = p.x * 0.42;
    const targetY = 2.93 + p.y * 0.34 + bob + chase * 0.16;
    const targetZ = 6.0 + (this.speed - START_SPEED) * 0.016 + chase * 0.85;

    this.camera.position.x = damp(this.camera.position.x, targetX + sx, 7, dt);
    this.camera.position.y = damp(this.camera.position.y, targetY + sy, 7, dt);
    this.camera.position.z = damp(this.camera.position.z, targetZ, 5, dt);

    const sewerCutscene = this.phase === "sewerIn" || this.phase === "sewerOut";
    this.lookTarget.x = damp(this.lookTarget.x, p.x * 0.55, 8, dt);
    const lookY =
      (nuking ? 4.2 : this.phase === "sewerOut" ? 2.4 : sewerCutscene ? 1.25 : 1.28) +
      p.y * 0.3;
    this.lookTarget.y = damp(this.lookTarget.y, lookY, 8, dt);
    this.lookTarget.z = sewerCutscene ? -6 : -8.5;
    this.camera.lookAt(this.lookTarget);

    const targetFov = 58 + clamp((this.speed - START_SPEED) * 0.3, 0, 8);
    this.camera.fov = damp(this.camera.fov, targetFov, 2.5, dt);
    this.camera.updateProjectionMatrix();
  }

  /* ---------------------------------------------------------------- */
  updateLight() {
    const p = this.player;
    this.keyLight.position.set(p.x + 11, 24, 10);
    this.keyTarget.position.set(p.x, 0, -8);
  }

  /* ---------------------------------------------------------------- */
  setQuality(quality) {
    this.rain.setEnabled(quality === "high");
  }

  setShadows(enabled, size = 2048) {
    this.keyLight.castShadow = enabled;
    if (this.keyLight.shadow.mapSize.x !== size) {
      this.keyLight.shadow.mapSize.set(size, size);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }
  }

  onResize(width, height) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.police) this.police.setAspect(this.camera.aspect);
  }
}
