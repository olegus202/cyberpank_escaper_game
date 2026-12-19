import * as THREE from "three";
import { World, LANES, PLAYER } from "./world.js";
import { Runner } from "../graphics/player.js";
import { Rain } from "../graphics/rain.js";
import { buildSky } from "../graphics/sky.js";
import { PoliceChase } from "../graphics/police.js";
import { NukeStrike } from "../graphics/nuke.js";
import { DiscoBall } from "../graphics/discoBall.js";
import { findSkin, applySkin } from "../graphics/skins.js";
import { glowSprite, buildingTexture } from "../graphics/textures.js";
import { clamp, damp, rand } from "../core/utils.js";

const START_SPEED = 15;
const MAX_SPEED = 42;
const BOOST_DURATION = 10;
const MAGNET_DURATION = 15;
const DOUBLE_DURATION = 15;
const NEON_BEAT_DURATION = 15;
const NEON_SHIELD_CHARGES = 3;
export const CHOICE_SCORE = 3000;
const POLICE_SCORE = 5000;
const TARGET_SCORE = 6000;
const ROBOCOP_SCORE = 7000;
// первое событие, после которого на краю экрана появляется портал
// (люк или дверь здания); дальше такие переходы идут каждые
// LOCATION_EVERY очков с учётом модификаторов скина
const SEWER_ENTRY_SCORE = 10000;
const LOCATION_EVERY = 10000;
// коллектор длинный: полиция возвращается через POLICE_RETURN_AFTER уже после
// подъёма, поэтому её порог сдвигается автоматически вместе с длиной
const SEWER_LENGTH = 4500;
const ROOF_LENGTH = 3800;
const POLICE_RETURN_AFTER = 1000;
const SEWER_IN_DURATION = 1.8;
const SEWER_OUT_DURATION = 1.8;
const ROOF_IN_DURATION = 1.5;
const ROOF_ON_DURATION = 1.1;
const ROOF_DOWN_DURATION = 1.4;
const STREET_IN_DURATION = 1.1;
const WRAP_DURATION = 1.7;
// портал едет вместе с миром от линии спавна до точки входа
const PORTAL_SPAWN_Z = -165;
const PORTAL_TRIGGER_Z = -6;
// выходы из мини-локаций появляются заранее: сарай на крыше подъезжает
// вместе с миром из тумана, люк в потолке подсвечивается за SEWER_EXIT_LEAD
// очков до конца — игрок видит, куда бежит, а не «дверь из ниоткуда»
const SEWER_EXIT_LEAD = 70;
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
    this.shieldUses = 0;
    this.shieldGrace = 0;
    this.sewerActive = false;
    this.sewerT = 0;
    this.policeReturnPending = false;
    this.policeReturnScore = 0;
    // доп. локация: sewer или roof. Портал появляется на краю и едет к
    // игроку, катсцена запускается только когда он дошёл
    this.portal = null;
    this.locationKind = null;
    this.locationActive = false;
    this.locationExiting = false;
    this.locationEndScore = 0;
    this.locationT = 0;
    this.transitionIndex = 0;
    this.wrapT = 0;
    this.bonusWasActive = false;
    this.adminNeonActive = false;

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
      onBonus: () => {
        this.activateBonus();
      },
    });

    this.runner = new Runner();
    this.scene.add(this.runner.group);

    this.rain = new Rain(this.scene, 460);
    this.police = new PoliceChase(this.scene);
    this.world.police = this.police;
    this.nuke = new NukeStrike(this.scene);
    this.discoBall = new DiscoBall(this.scene);
    this.buildManhole();
    this.buildCeilingHatch();
    this.buildRoofDoor();
    this.buildRoofShed();
    this.buildWrapCloth();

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
  setPixelBuildings(enabled) {
    return this.world.setPixelBuildings(enabled);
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
      color: 0x39465c,
      metalness: 0.66,
      roughness: 0.4,
      emissive: 0x0b2c3a,
      emissiveIntensity: 0.55,
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.09, 10, 32), metal);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.055;
    group.add(rim);

    // Чёрный диск — это сам колодец. Пока люк закрыт, он спрятан: иначе
    // на дистанции он просвечивает сквозь крышку и выглядит дырой в асфальте.
    const hole = new THREE.Mesh(
      new THREE.CircleGeometry(0.96, 32),
      new THREE.MeshBasicMaterial({ color: 0x02040a })
    );
    hole.rotation.x = -Math.PI / 2;
    hole.position.y = 0.02;
    hole.visible = false;
    group.add(hole);
    this.manholeHole = hole;

    const lid = new THREE.Mesh(new THREE.CircleGeometry(0.99, 40), metal);
    lid.rotation.x = -Math.PI / 2;
    lid.position.y = 0.075;
    group.add(lid);
    this.manholeLid = lid;

    // мягкое неоновое кольцо вокруг люка: портал видно издалека и он не
    // читается как чёрная дыра посреди дороги
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.36, 40),
      new THREE.MeshBasicMaterial({
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.03;
    group.add(halo);
    this.manholeHalo = halo;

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

    // подсветка проёма: выход видно заранее, а не «дырка в потолке»
    const glow = glowSprite(0x4df3ff, 2.6, 0.4);
    glow.position.set(0, 4.02, -6);
    this.ceilingHatchGlow = glow;
    this.scene.add(glow);
    glow.visible = false;
  }

  /* ---------------------------------------------------------------- */
  /**
   * Портал на крыши со стороны улицы: многоэтажный дом во всю ширину
   * дороги (как соседние здания) с подсвеченным входом внизу. Дом
   * приезжает из тумана и останавливается перед бегуном — вбежав в
   * дверь, игрок оказывается на крышах.
   */
  buildRoofDoor() {
    const group = new THREE.Group();
    group.visible = false;
    this.buildingDoor = group;
    this.scene.add(group);

    const W = 13.4; // от бордюра до бордюра: дорога и оба тротуара
    const H = 30; // многоэтажка, как дома по бокам улицы
    const D = 3.2;

    // фасад с окнами — та же процедурная текстура, что у боковых зданий
    const tex = buildingTexture(Math.floor(rand(0, 5)), W, H);
    const facadeMat = new THREE.MeshStandardMaterial({
      color: 0x0a0b16,
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.68,
      roughness: 0.58,
      metalness: 0.42,
    });
    const facade = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), facadeMat);
    facade.position.set(0, H / 2, -D / 2);
    facade.castShadow = false;
    facade.receiveShadow = false;
    group.add(facade);

    // тёмный проём: бегун вбегает в него, а не в плоскую стену
    const recess = new THREE.Mesh(
      new THREE.BoxGeometry(3.5, 4.1, 0.5),
      new THREE.MeshBasicMaterial({ color: 0x03040a })
    );
    recess.position.set(0, 2.05, 0.15);
    group.add(recess);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x021014,
      emissive: 0x4df3ff,
      emissiveIntensity: 2.2,
      toneMapped: false,
    });
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.3, 0.55), frameMat);
    lintel.position.set(0, 4.12, 0.2);
    group.add(lintel);
    [-1, 1].forEach((side) => {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.1, 0.2), frameMat);
      jamb.position.set(side * 1.85, 2.05, 0.35);
      group.add(jamb);
    });

    // светящийся проём + створки, которые расходятся при входе
    const light = new THREE.Mesh(
      new THREE.PlaneGeometry(3.1, 3.8),
      new THREE.MeshBasicMaterial({
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    light.position.set(0, 1.95, 0.38);
    group.add(light);
    this.doorLight = light;

    const panelMat = new THREE.MeshStandardMaterial({
      color: 0x101625,
      metalness: 0.85,
      roughness: 0.35,
    });
    this.doorPanels = [];
    [-1, 1].forEach((side) => {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.55, 3.8, 0.1), panelMat);
      panel.position.set(side * 0.79, 1.95, 0.42);
      group.add(panel);
      this.doorPanels.push({ mesh: panel, side, base: side * 0.79 });
    });

    const glow = glowSprite(0x4df3ff, 5.0, 0.5);
    glow.position.set(0, 2.0, 0.6);
    group.add(glow);
    this.doorGlow = glow;

    // неоновые рёбра по краям фасада и полоса над входом
    [-1, 1].forEach((side) => {
      const railMat = new THREE.MeshStandardMaterial({
        color: 0x021014,
        emissive: side > 0 ? 0x4df3ff : 0xff2e88,
        emissiveIntensity: 1.8,
        toneMapped: false,
      });
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, H * 0.6, 0.12), railMat);
      rail.position.set(side * (W / 2 - 0.35), H * 0.42, 0.06);
      group.add(rail);

      const base = new THREE.Mesh(new THREE.BoxGeometry(W / 2 - 0.2, 0.14, 0.1), railMat);
      base.position.set(side * (W / 4 + 0.1), 0.12, 0.06);
      group.add(base);
    });

    group.position.set(0, 0, -6);
  }

  /** 0 — створки закрыты, 1 — полностью расходятся в стороны. */
  setDoorOpen(k) {
    for (const p of this.doorPanels) {
      p.mesh.position.x = p.base + p.side * k * 0.9;
    }
    if (this.doorLight) this.doorLight.material.opacity = 0.3 + k * 0.5;
  }

  /* ---------------------------------------------------------------- */
  /**
   * Маленький «сарай» на крыше — лестничная клетка. Из него бегун
   * выбегает на площадки и в него же забегает, чтобы спуститься на
   * улицу. Поэтому дверь и рамка светятся тем же неоном, что и портал.
   */
  buildRoofShed() {
    const group = new THREE.Group();
    group.visible = false;
    this.roofShed = group;
    this.scene.add(group);

    const W = 4.4;
    const H = 2.9;
    const D = 2.8;

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x141826,
      roughness: 0.66,
      metalness: 0.32,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wallMat);
    body.position.set(0, H / 2, -D / 2);
    body.castShadow = false;
    body.receiveShadow = false;
    group.add(body);

    // плоская крыша с бортиком, труба и красный маячок
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x0c0e18,
      roughness: 0.8,
      metalness: 0.25,
    });
    const cap = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, 0.16, D + 0.3), capMat);
    cap.position.set(0, H + 0.08, -D / 2);
    group.add(cap);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.7, 8), wallMat);
    pipe.position.set(W / 2 - 0.9, H + 0.45, -D + 0.7);
    group.add(pipe);
    const lamp = glowSprite(0xff3040, 1.0, 0.6);
    lamp.position.set(W / 2 - 0.9, H + 0.85, -D + 0.7);
    group.add(lamp);

    // тёмный проём и подсвеченная рамка
    const recess = new THREE.Mesh(
      new THREE.BoxGeometry(2.3, 2.4, 0.35),
      new THREE.MeshBasicMaterial({ color: 0x03040a })
    );
    recess.position.set(0, 1.2, 0.08);
    group.add(recess);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x021014,
      emissive: 0x4df3ff,
      emissiveIntensity: 2.0,
      toneMapped: false,
    });
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.2, 0.3), frameMat);
    lintel.position.set(0, 2.42, 0.16);
    group.add(lintel);
    [-1, 1].forEach((side) => {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.4, 0.14), frameMat);
      jamb.position.set(side * 1.22, 1.2, 0.16);
      group.add(jamb);
    });

    const light = new THREE.Mesh(
      new THREE.PlaneGeometry(2.0, 2.2),
      new THREE.MeshBasicMaterial({
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      })
    );
    light.position.set(0, 1.12, 0.2);
    group.add(light);
    this.shedLight = light;

    const panelMat = new THREE.MeshStandardMaterial({
      color: 0x101625,
      metalness: 0.85,
      roughness: 0.35,
    });
    this.shedPanels = [];
    [-1, 1].forEach((side) => {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.02, 2.2, 0.08), panelMat);
      panel.position.set(side * 0.53, 1.12, 0.24);
      group.add(panel);
      this.shedPanels.push({ mesh: panel, side, base: side * 0.53 });
    });

    const glow = glowSprite(0x4df3ff, 2.8, 0.45);
    glow.position.set(0, 1.2, 0.35);
    group.add(glow);

    group.position.set(0, 0, -6);
  }

  /** Дверь сарая: 0 — закрыта, 1 — створки разошлись. */
  setShedOpen(k) {
    for (const p of this.shedPanels) {
      p.mesh.position.x = p.base + p.side * k * 0.85;
    }
    if (this.shedLight) this.shedLight.material.opacity = 0.3 + k * 0.5;
  }

  /* ---------------------------------------------------------------- */
  /** Ткань для концовки 3: бельё наматывается на бегуна кольцами. */
  buildWrapCloth() {
    const group = new THREE.Group();
    group.visible = false;
    const cols = [0xff2e88, 0x4df3ff, 0xffb02e];
    const rings = cols.map((color, i) => {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.85, 0.17, 6, 18),
        new THREE.MeshStandardMaterial({
          color: 0x160d18,
          emissive: color,
          emissiveIntensity: 1.1,
          roughness: 0.8,
          toneMapped: false,
        })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.25 + i * 0.55;
      group.add(ring);
      return ring;
    });
    group.userData.rings = rings;
    this.wrapCloth = group;
    this.scene.add(group);
  }

  /* ---------------------------------------------------------------- */
  reset() {
    this.world.reset();
    this.app.audio.stopBonusMusic(true);
    this.app.audio.stopDiscoMusic(true);
    this.discoBall.reset();
    this.bonusWasActive = false;
    this.adminNeonActive = false;
    this.world.clearBonusPickups();
    this.world.setBonusVisual(null);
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
    this.shieldUses = 0;
    this.shieldGrace = 0;
    this.world.magnetActive = false;
    this.world.doubleCoins = false;
    this.sewerActive = false;
    this.sewerT = 0;
    this.locationKind = null;
    this.locationActive = false;
    this.locationExiting = false;
    this.locationEndScore = 0;
    this.locationT = 0;
    // сарай-выход на крышах: стартует далеко и подъезжает вместе с миром
    this.roofExitZ = 0;
    this.portal = null;
    this.wrapT = 0;
    // каждый забег начинается заново: счётчик переходов тоже обнуляется
    this.transitionIndex = 0;
    this.policeReturnPending = false;
    this.policeReturnScore = 0;
    this.choiceShown = false;
    this.frozenStats = null;
    this.policeActive = false;
    this.targetsActive = false;
    this.robocopsActive = false;
    this.nukeT = 0;
    // счётчики квестов: обнуляются вместе с забегом
    this.jumpedCount = 0;
    this.slidCount = 0;
    this.nukeLaunched = 0;
    this.nukeQuestCounted = false;
    this.roofCompleted = false;
    this.sewerCompleted = false;
    this.applySkinFx();
    this.police.stop();
    this.manhole.visible = false;
    this.manholeLid.rotation.x = -Math.PI / 2;
    this.manholeHole.visible = false;
    this.ceilingHatch.visible = false;
    this.exitLadder.visible = false;
    this.ceilingHatchGlow.visible = false;
    // портал на крыши и ткань-«концовку» тоже прячем до следующего раза
    this.buildingDoor.visible = false;
    this.roofShed.visible = false;
    this.roofShed.rotation.y = 0;
    this.wrapCloth.visible = false;
    this.wrapCloth.userData.rings.forEach((ring, i) => {
      ring.scale.set(1, 1, 1);
      ring.position.y = 0.25 + i * 0.55;
    });
    // если забег закончился под землёй, дождь был выключен — на улице он нужен
    this.rain.setEnabled(this.app.settings.get("quality") === "high");
    this.nuke.reset();
    this.runner.setPowerups({});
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
    // доп. локации: первая точка входа, интервал, длины и шанс крыш.
    // sewerShift исторически менял длину коллектора — теперь он же меняет
    // длину обеих локаций.
    this.firstLocationAt = Math.max(3500, SEWER_ENTRY_SCORE + (fx.sewerStartShift || 0));
    this.locationEvery = Math.max(5000, LOCATION_EVERY + (fx.transitionGapShift || 0));
    this.sewerLength = SEWER_LENGTH + (fx.sewerShift || 0);
    this.roofLength = ROOF_LENGTH + (fx.sewerShift || 0);
    this.roofChance = Number.isFinite(fx.roofChance)
      ? clamp(fx.roofChance, 0, 1)
      : 0.5;
    this.nextTransitionAt = this.firstLocationAt;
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
      roof: Boolean(this.world.roofMode),
      location: this.locationKind,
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
      // итоги для квестов: счётчики живут до конца забега и уходят в
      // handleGameOver вместе с остальной статистикой
      jumped: this.jumpedCount || 0,
      slid: this.slidCount || 0,
      nukes: this.nukeLaunched || 0,
      roofDone: this.roofCompleted ? 1 : 0,
      sewerDone: this.sewerCompleted ? 1 : 0,
    };
  }

  /**
   * Админская ручка «текущие очки» (для проверки событий на 5000/6000/10000).
   * Счёт = пройденная дистанция + монеты×10, поэтому подгоняем дистанцию:
   * собранные монеты остаются честными, а порог события срабатывает сразу.
   */
  setAdminScore(value) {
    const target = Math.max(0, Math.floor(Number(value) || 0));
    const coins = this.world.coinsCollected || 0;
    this.world.distance = Math.max(0, target - coins * 10);
    this.app.resetHudCache();
    return this.getStats();
  }

  /* ---------------------------------------------------------------- */
  activateBoost() {
    this.boost = this.boostDuration || BOOST_DURATION;
    this.syncRunnerPowerups();
    this.app.audio.sfx("boost");
    this.app.onBoostStarted();
  }

  /**
   * Переносит активные таймеры усилений на модель бегуна: неоновые
   * ботинки/визор, магнит на спине и мешок с деньгами.
   */
  syncRunnerPowerups() {
    this.runner.setPowerups({
      boost: this.boost > 0,
      magnet: this.magnet > 0,
      doubleCoins: this.doubleCoins > 0,
    });
  }

  grantShieldCharges(charges = 1) {
    const count = Math.max(1, Math.floor(Number(charges) || 1));
    this.shieldUses = Math.max(this.shieldUses || 0, count);
    this.shield = this.shieldUses > 0;
    this.runner.setShield(this.shield);
    return this.shieldUses;
  }

  activateShield() {
    const uses = this.grantShieldCharges(1);
    this.app.audio.sfx("shield");
    this.app.onShieldStarted(uses);
  }

  activateMagnet() {
    this.magnet = this.magnetDuration || MAGNET_DURATION;
    this.syncRunnerPowerups();
    this.app.audio.sfx("magnet");
    this.app.onMagnetStarted();
  }

  activateDouble() {
    this.doubleCoins = this.doubleDuration || DOUBLE_DURATION;
    this.syncRunnerPowerups();
    this.app.audio.sfx("double");
    this.app.onDoubleStarted();
  }

  /* ---------------------------------------------------------------- */
  /*  НЕОН-БИТ: 15 секунд другой музыки и бит-визуала на поверхности   */
  /* ---------------------------------------------------------------- */

  /**
   * Бонус живёт только на улице и только если до следующего портала
   * достаточно места: иначе его эффект наложился бы на канализацию/крыши.
   */
  bonusWindowOpen() {
    return (
      this.phase === "running" &&
      !this.world.sewerMode &&
      !this.world.roofMode &&
      !this.world.roofTransition &&
      !this.portal &&
      !this.locationKind &&
      !this.locationActive &&
      !this.locationExiting &&
      this.nextTransitionAt - this.world.distance > 220 + 15 * this.speed
    );
  }

  /**
   * Награда за «Неон-бит»: мгновенно +100 монет и усиления на всё время
   * бонуса — прыжок ×2, магнит, монеты ×2 и щит на три столкновения.
   */
  grantNeonBeatRewards() {
    this.world.coinsCollected = (this.world.coinsCollected || 0) + 100;
    this.boost = Math.max(this.boost || 0, NEON_BEAT_DURATION);
    this.magnet = Math.max(this.magnet || 0, NEON_BEAT_DURATION);
    this.world.magnetActive = true;
    this.doubleCoins = Math.max(this.doubleCoins || 0, NEON_BEAT_DURATION);
    this.world.doubleCoins = true;
    this.grantShieldCharges(NEON_SHIELD_CHARGES);
    this.syncRunnerPowerups();
  }

  activateBonus() {
    if (!this.bonusWindowOpen()) return;
    this.adminNeonActive = false;
    this.bonusWasActive = true;
    this.app.audio.playBonusMusic();
    if (this.app.audio.bonusActive) this.grantNeonBeatRewards();
    this.app.onBonusStarted();
  }

  /**
   * Останавливает «Неон-бит». Обычный бонус сбрасывается при порталах и
   * смене локации (force=true), а админ-версия переживает переходы и
   * работает в коллекторе/на крышах до конца своих 15 секунд.
   */
  cancelBonus(force = true) {
    if (!force && this.adminNeonActive) return;
    const wasActive = this.app.audio.bonusActive;
    this.adminNeonActive = false;
    this.bonusWasActive = false;
    if (wasActive) this.app.audio.stopBonusMusic();
    this.discoBall.setEnabled(false);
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
    this.syncRunnerPowerups();
    this.app.audio.sfx("boost");
    this.app.toast(`АДМИН-БУСТ · прыжок ×2 на ${Math.round(seconds)} сек`);
  }

  adminShield() {
    const uses = this.grantShieldCharges(1);
    this.app.audio.sfx("shield");
    this.app.toast(`АДМИН-ЩИТ · зарядов: ${uses}`);
  }

  adminMagnet(seconds = 30) {
    this.magnet = Math.max(this.magnet, seconds);
    this.world.magnetActive = true;
    this.syncRunnerPowerups();
    this.app.audio.sfx("magnet");
    this.app.toast(`АДМИН-МАГНИТ · монеты притягиваются ${Math.round(seconds)} сек`);
  }

  adminDouble(seconds = 30) {
    this.doubleCoins = Math.max(this.doubleCoins, seconds);
    this.world.doubleCoins = true;
    this.syncRunnerPowerups();
    this.app.audio.sfx("double");
    this.app.toast(`АДМИН ×2 · монеты удвоены ${Math.round(seconds)} сек`);
  }

  adminShake(power = 1.8) {
    this.shake = Math.max(this.shake, power);
    this.app.toast("АДМИН-ТРЯСКА · держись");
  }

  /**
   * Админский «Неон-бит» вместо отдельного диско-шара: переключатель на
   * паузе. Запускает 15-секундный бонус с музыкой и диско-шаром в любой
   * локации; на паузе музыка ждёт возобновления и стартует с активного
   * момента внешнего трека (или сразу встроенной темой).
   */
  adminNeonBeat(force) {
    const active = Boolean(this.app.audio.bonusActive);
    const next = force === undefined ? !active : Boolean(force);
    if (!next) {
      this.cancelBonus();
      this.app.toast("АДМИН-НЕОН-БИТ ВЫКЛЮЧЕН");
      return false;
    }
    this.adminNeonActive = true;
    this.bonusWasActive = true;
    this.app.audio.playBonusMusic({ paused: true });
    if (!this.app.audio.bonusActive) {
      this.adminNeonActive = false;
      this.bonusWasActive = false;
      this.discoBall.setEnabled(false);
      return false;
    }
    this.grantNeonBeatRewards();
    this.discoBall.setEnabled(true, this.world.sewerMode);
    this.app.toast("АДМИН-НЕОН-БИТ ВКЛЮЧЁН · +100 МОНЕТ · 15 СЕКУНД");
    return true;
  }

  stopAdminNeon(silent = false) {
    const wasOn =
      this.adminNeonActive || this.discoBall.enabled || this.app.audio.bonusActive;
    if (this.adminNeonActive) {
      this.cancelBonus();
    } else if (!this.app.audio.bonusActive) {
      this.discoBall.setEnabled(false);
    }
    if (wasOn && !silent) this.app.toast("АДМИН-НЕОН-БИТ ВЫКЛЮЧЕН");
  }

  adminReset() {
    this.adminSpeedScale = 1;
    this.boost = 0;
    this.magnet = 0;
    this.doubleCoins = 0;
    this.shield = false;
    this.shieldUses = 0;
    this.runner.setPowerups({});
    this.runner.setShield(false);
    this.shake = 0;
    this.world.magnetActive = false;
    this.world.doubleCoins = false;
    this.cancelBonus();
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
    const left = Math.max(1, this.shieldUses || (this.shield ? 1 : 0));
    this.shieldUses = Math.max(0, left - 1);
    this.shield = this.shieldUses > 0;
    this.shieldGrace = 0.35;
    if (hit) this.world.destroyObstacle(hit);
    this.runner.setShield(this.shield);
    this.app.audio.sfx("shieldBreak");
    this.app.onShieldBreak(this.shieldUses);
    this.app.flashHit(true);
    this.shake = Math.max(this.shake, 0.55);
  }

  /* ---------------------------------------------------------------- */
  crash(type = null) {
    if (this.phase !== "running") return;
    this.cancelBonus();
    this.crashType = type;
    this.phase = "crashing";
    this.crashT = 0;
    this.shake = 1.5;
    this.shield = false;
    this.shieldUses = 0;
    this.runner.setPowerups({});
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
  /**
   * На пороге очков на дальнем краю появляется портал: люк или дверь
   * здания. Выбор случайный с учётом шанса скина; следующий порог
   * откладывается сразу, чтобы портал не спавнился повторно.
   */
  spawnLocationPortal() {
    if (this.portal || this.locationActive || this.phase !== "running") return;
    // портал не должен пересечься с обычным бонусным эффектом: гасим
    // музыку/визуал и убираем неоновые пикапы, которые ещё едут к игроку.
    // Админский «Неон-бит» переживает переход и продолжает тикать.
    this.cancelBonus(false);
    this.world.clearBonusPickups();
    const kind = Math.random() < (this.roofChance ?? 0.5) ? "roof" : "sewer";
    this.transitionIndex += 1;
    this.nextTransitionAt =
      this.firstLocationAt + this.transitionIndex * this.locationEvery;
    this.portal = { kind, z: PORTAL_SPAWN_Z };
    const obj = kind === "roof" ? this.buildingDoor : this.manhole;
    const other = kind === "roof" ? this.manhole : this.buildingDoor;
    other.visible = false;
    this.roofShed.visible = false;
    obj.visible = true;
    obj.position.set(0, 0, this.portal.z);
    if (kind === "sewer") {
      this.manholeLid.rotation.x = -Math.PI / 2;
      this.manholeHole.visible = false;
    } else {
      this.setDoorOpen(0);
    }
    this.app.onLocationIncoming(kind);
  }

  /* ---------------------------------------------------------------- */
  startSewerEntry() {
    if (this.locationKind || this.phase !== "running") return;
    this.cancelBonus(false);
    this.world.clearBonusPickups();
    this.locationKind = "sewer";
    this.locationActive = false;
    this.locationExiting = false;
    this.sewerActive = false;
    this.sewerT = 0;
    this.phase = "sewerIn";
    const stats = this.getStats();
    this.locationEndScore = stats.score + (this.sewerLength || SEWER_LENGTH);

    // the pursuit breaks off — the drones lose the runner in the tunnels
    this.policeActive = false;
    this.police.stop();
    this.world.targetsEnabled = false;
    this.world.robocopsEnabled = false;
    this.world.nextTargetZone = Infinity;
    this.world.nextRobocopZone = Infinity;
    // коридор перед люком расчищен: переход не должен стоить жизни
    this.world.clearAhead(-110, 14);

    this.manhole.visible = true;
    this.manhole.position.set(0, 0, PORTAL_TRIGGER_Z);
    this.manholeLid.rotation.x = -Math.PI / 2;
    this.manholeHole.visible = false;
    this.ceilingHatch.visible = false;
    this.exitLadder.visible = false;
    this.ceilingHatchGlow.visible = false;
    this.buildingDoor.visible = false;
    this.roofShed.visible = false;
    this.rain.setEnabled(false);
    // под землёй буста прыжка нет: он там ни на что не влияет, а его таймер
    // во время катсцены всё равно не тикает — снимаем сразу
    this.boost = 0;
    this.syncRunnerPowerups();
    this.app.onSewerStart();
  }

  /* ---------------------------------------------------------------- */
  startSewerExit() {
    if (this.phase !== "running") return;
    this.cancelBonus(false);
    this.world.clearBonusPickups();
    this.sewerT = 0;
    this.phase = "sewerOut";
    // канализацию прошли: выход начался до того, как игрок поднялся наверх
    this.sewerCompleted = true;
    this.world.clearAhead(-110, 14);
    this.manhole.visible = false;
    this.ceilingHatch.visible = true;
    this.ceilingHatchGlow.visible = true;
    this.exitLadder.visible = true;
    // the ceiling only gets its opening now: for the whole tunnel run before
    // this it would just look like a hole in the concrete
    this.world.setExitHole(true);
    this.app.onSewerEnd();
  }

  /* ---------------------------------------------------------------- */
  startRoofEntry() {
    if (this.locationKind || this.phase !== "running") return;
    this.cancelBonus(false);
    this.world.clearBonusPickups();
    this.locationKind = "roof";
    this.locationActive = false;
    this.locationExiting = false;
    this.locationT = 0;
    this.phase = "roofIn";
    const stats = this.getStats();
    this.locationEndScore = stats.score + (this.roofLength || ROOF_LENGTH);

    // в отличие от коллектора погоня продолжается: с крыш никуда не деться
    // уличные патрули/полигоны останавливаем сразу: пока бегун заходит в
    // дверь, робокопы не должны стрелять, а новые паттерны — появляться
    this.world.roofTransition = true;
    this.world.clearAhead(-110, 14);
    this.manhole.visible = false;
    this.ceilingHatch.visible = false;
    this.exitLadder.visible = false;
    this.buildingDoor.visible = true;
    this.buildingDoor.position.set(0, 0, PORTAL_TRIGGER_Z);
    this.roofShed.visible = false;
    this.setDoorOpen(0);
    this.app.onRoofStart();
  }

  /* ---------------------------------------------------------------- */
  startRoofExit() {
    if (this.phase !== "running") return;
    this.cancelBonus(false);
    this.world.clearBonusPickups();
    this.locationT = 0;
    this.phase = "roofDown";
    this.roofCompleted = true;
    // во время выхода стрельба и уличные скрипты молчат: бегун уже в сарае
    this.world.roofTransition = true;
    // препятствия впереди убираем, но площадку под ногами не трогаем
    this.world.clearAhead(-110, 14, true);
    // сарай уже подъехал к бегуну; створки открыты, без анимации
    this.roofShed.visible = true;
    this.roofShed.position.set(0, 0, PORTAL_TRIGGER_Z);
    this.setShedOpen(1);
    this.app.onRoofEnd();
  }

  /* ---------------------------------------------------------------- */
  /**
   * Концовка 3: бельевая верёвка ловит бегуна. Это не удар, а заматывание —
   * своя короткая анимация и отдельный финал на экране поражения.
   */
  startWrap(hit) {
    if (this.phase !== "running") return;
    this.cancelBonus();
    this.phase = "wrapped";
    this.crashType = "wrap";
    this.wrapT = 0;
    const idx = this.world.obstacles.indexOf(hit);
    if (idx >= 0) {
      this.world.group.remove(hit.group);
      this.world.obstacles.splice(idx, 1);
    }
    this.runner.setPowerups({});
    this.shield = false;
    this.shieldUses = 0;
    this.runner.setShield(false);
    this.wrapCloth.visible = true;
    const rings = this.wrapCloth.userData.rings;
    for (let i = 0; i < rings.length; i++) {
      rings[i].scale.set(2.6, 1, 2.6);
      rings[i].position.y = 0.25 + i * 0.55;
    }
    this.wrapCloth.position.set(this.player.x, 0, 0);
    this.shake = Math.max(this.shake, 0.8);
    this.app.audio.sfx("hit");
    this.app.audio.setDucked(true);
    this.app.flashHit(false);
  }

  /**
   * Ставит бегуна на землю для концовки с ракетой: если игрок нажал «Да»
   * в прыжке или подкате, катсцена не должна начинаться с висящего в
   * воздухе персонажа. Тень возвращаем на асфальт под ноги.
   */
  groundRunnerForCutscene() {
    const p = this.player;
    p.y = 0;
    p.vy = 0;
    p.grounded = true;
    p.sliding = 0;
    p.support = 0;
    const r = this.runner;
    r.slideLift = 0;
    r.setPowerups({});
    r.group.position.set(p.x, 0, 0);
    r.group.rotation.set(0, 0, 0);
    r.contactShadow.position.y = 0.012;
    r.contactShadow.material.opacity = 0.65;
  }

  /* ---------------------------------------------------------------- */
  startNuke() {
    if (this.phase !== "running") return;
    this.cancelBonus();
    // запуск ракеты засчитывается квесту: счёт фиксируется, но счётчики
    // забега должны пережить развилку и попасть на экран поражения
    this.groundRunnerForCutscene();
    this.nukeLaunched = 1;
    if (!this.nukeQuestCounted) {
      // квест засчитываем сразу на старте ракеты, не дожидаясь конца катсцены
      this.nukeQuestCounted = true;
      this.app.onRocketLaunched?.();
    }
    /*
     * Счёт ядерной концовки задаётся один раз, ровно на 3000, и дальше не
     * растёт. Дистанцию и чипы подгоняем под это число: иначе при пороге
     * «score >= 3000» на экране было бы «Счёт 3000 / Дистанция 3004 м», что
     * выглядит как сломанная формула.
     */
    const live = this.getStats();
    const distance = Math.min(live.distance, CHOICE_SCORE);
    const coins = Math.min(live.coins, Math.floor((CHOICE_SCORE - distance) / 10));
    this.frozenStats = {
      score: CHOICE_SCORE,
      distance,
      coins,
      speed: live.speed,
      jumped: live.jumped,
      slid: live.slid,
      nukes: live.nukes,
      roofDone: live.roofDone,
      sewerDone: live.sewerDone,
    };

    this.phase = "nuking";
    this.nukeT = 0;
    this.boost = 0;
    this.magnet = 0;
    this.doubleCoins = 0;
    this.shield = false;
    this.shieldUses = 0;
    this.world.magnetActive = false;
    this.world.doubleCoins = false;
    this.runner.setPowerups({});
    this.runner.setShield(false);
    this.nuke.launch();
    this.app.audio.sfx("whistle");
    this.app.audio.setDucked(true);
  }

  /* ---------------------------------------------------------------- */
  update(dt) {
    this.time += dt;
    this.runCustomSkinCode(dt);

    // Бонусная музыка тикает вместе с игрой: при паузе GameScene.update не
    // вызывается, поэтому таймер замирает, а pauseBonus() глушит шину.
    this.app.audio.updateBonus(dt);
    const bonusVisual = this.app.audio.bonusVisual();
    if (this.bonusWasActive && !bonusVisual.active) {
      this.bonusWasActive = false;
      this.adminNeonActive = false;
      this.app.onBonusEnded();
    } else if (bonusVisual.active) {
      this.bonusWasActive = true;
    }
    this.world.setBonusVisual(bonusVisual);

    // Диско-шар — часть «Неон-бита» (обычного и админского): появляется на
    // время бонуса и сам подстраивается под коллектор/крыши. Если бонус
    // поставили на паузу, update() не вызывается и шар просто замирает.
    if (bonusVisual.active) {
      if (!this.discoBall.enabled) {
        this.discoBall.setEnabled(true, this.world.sewerMode);
      }
      this.discoBall.update(dt, this.world.sewerMode, bonusVisual);
    } else if (this.discoBall.enabled) {
      this.discoBall.setEnabled(false);
    }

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
      // Пока идёт «Неон-бит», его усиления не заканчиваются раньше музыки
      // (даже если бонус переживает переход в админском режиме).
      if (bonusVisual.active) {
        const left = Math.max(0, Number(bonusVisual.remaining) || 0);
        this.boost = Math.max(this.boost, left);
        this.magnet = Math.max(this.magnet, left);
        this.doubleCoins = Math.max(this.doubleCoins, left);
      }
      this.world.magnetActive = this.magnet > 0;
      this.world.doubleCoins = this.doubleCoins > 0;
      this.syncRunnerPowerups();

      this.updatePlayer(dt);
      if (this.phase === "running") {
        this.world.bonusAllowed = this.bonusWindowOpen();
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
        // Портал доп. локации: люк или дверь здания появляются на дальнем
        // краю и едут вместе с дорогой — катсцена начинается только когда
        // портал дошёл до бегуна, а не в момент набора очков.
        if (this.portal) {
          this.portal.z += this.speed * dt;
          const portalObj =
            this.portal.kind === "roof" ? this.buildingDoor : this.manhole;
          portalObj.position.z = this.portal.z;
          if (this.portal.z >= PORTAL_TRIGGER_Z) {
            const kind = this.portal.kind;
            this.portal = null;
            if (kind === "sewer") this.startSewerEntry();
            else this.startRoofEntry();
          }
        }
        if (
          !this.portal &&
          !this.locationKind &&
          !this.locationActive &&
          stats.score >= this.nextTransitionAt
        ) {
          this.spawnLocationPortal();
        } else if (this.locationActive && !this.locationExiting && this.locationKind) {
          const remaining = this.locationEndScore - stats.score;
          if (this.locationKind === "roof") {
            // сарай-выход — часть мира: едет с той же скоростью, что и крыша,
            // поэтому не «скользит» по площадке и выезжает из тумана заранее
            this.roofExitZ += this.speed * dt;
            this.roofShed.visible = true;
            this.roofShed.rotation.y = 0;
            this.setShedOpen(1);
            this.roofShed.position.set(0, 0, this.roofExitZ);
            if (this.roofExitZ >= PORTAL_TRIGGER_Z) {
              this.locationExiting = true;
              this.startRoofExit();
            }
          } else {
            if (remaining <= SEWER_EXIT_LEAD) {
              // люк в потолке зажигается заранее, лестница — только на подъёме
              this.ceilingHatch.visible = true;
              this.ceilingHatchGlow.visible = true;
            }
            if (remaining <= Math.abs(PORTAL_TRIGGER_Z)) {
              this.locationExiting = true;
              this.startSewerExit();
            }
          }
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
      // мир тормозим быстро: люк закреплён на месте, и асфальт не должен
      // «уезжать» из-под него, пока бегун спускается
      this.speed = damp(this.speed, 0, 12, dt);
      this.world.update(dt, this.speed, this.player);

      const k = clamp(this.sewerT / SEWER_IN_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      const moveK = ease(clamp(k / 0.55, 0, 1));
      const dropK = ease(clamp((k - 0.55) / 0.45, 0, 1));

      this.runner.update(dt, dropK > 0 ? "jump" : "run", 0);
      this.manholeLid.rotation.x = -Math.PI / 2 - ease(clamp(k / 0.3, 0, 1)) * 1.15;
      // колодец «раскрывается» только когда створка реально поехала
      this.manholeHole.visible = k > 0.02;
      this.runner.group.position.set(0, -1.75 * dropK, -6 * moveK);
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.5 * (1 - dropK);

      if (this.sewerT >= SEWER_IN_DURATION) {
        this.world.setSewerMode(true);
        this.sewerActive = true;
        this.locationActive = true;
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
      this.speed = damp(this.speed, 0, 12, dt);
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
        // расчищаем коридор перед подъёмом, чтобы на улице не влететь в то,
        // что пришло вместе с люком
        this.world.clearAhead(-80, 14);
        this.world.setSewerMode(false);
        this.sewerActive = false;
        this.locationActive = false;
        this.locationKind = null;
        this.phase = "running";
        this.ceilingHatch.visible = false;
        this.exitLadder.visible = false;
        this.ceilingHatchGlow.visible = false;
        this.runner.group.position.set(0, 0, 0);
        this.runner.group.rotation.set(0, 0, 0);
        this.runner.contactShadow.material.opacity = 0.5;
        const stats = this.getStats();
        this.policeReturnPending = true;
        this.policeReturnScore = stats.score + POLICE_RETURN_AFTER;
        this.rain.setEnabled(this.app.settings.get("quality") === "high");
        this.app.audio.sfx("siren");
      }
    } else if (this.phase === "roofIn") {
      // катсцена входа: бегун влетает в подсвеченную дверь здания;
      // погоня не отваливается — на крышах полиция продолжает идти следом
      this.locationT += dt;
      this.speed = damp(this.speed, 0, 12, dt);
      this.world.update(dt, this.speed, this.player);
      this.police.update(dt, this.player, false);

      const k = clamp(this.locationT / ROOF_IN_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      const moveK = ease(clamp(k / 0.75, 0, 1));
      const openK = ease(clamp((k - 0.15) / 0.45, 0, 1));

      this.setDoorOpen(openK);
      this.runner.update(dt, "run", 14);
      this.runner.group.position.set(0, 0, PORTAL_TRIGGER_Z * moveK);
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.5 * (1 - moveK * 0.8);

      if (this.locationT >= ROOF_IN_DURATION) {
        this.world.setRoofMode(true);
        this.world.enterRoof();
        this.locationActive = true;
        this.phase = "roofOn";
        this.locationT = 0;
        const p = this.player;
        p.lane = 1;
        p.x = 0;
        p.y = 0;
        p.vy = 0;
        p.sliding = 0;
        p.grounded = true;
        p.support = 0;
        // на крыше игрок сразу выбегает из маленького сарая вперёд: сарай
        // стоит сбоку-сзади, дверью вперёд, створки уже открыты, и уезжает
        // вместе с миром за камеру — «исчезать» ему не приходится
        this.buildingDoor.visible = false;
        this.roofShed.visible = true;
        this.roofShed.rotation.y = Math.PI;
        this.roofShed.position.set(3.6, 0, 0.3);
        this.setShedOpen(1);
        // сарай-выход стартует далеко впереди и едет с миром к бегуну
        this.roofExitZ = -(this.roofLength || ROOF_LENGTH);
        this.runner.group.position.set(1.2, 0, 0);
        this.app.audio.sfx("siren");
      }
    } else if (this.phase === "roofOn") {
      // выбегание из сарая: бегун с первого кадра двигается вперёд, а сарай
      // уезжает назад вместе с крышей — никакой анимации дверей и «пятящегося»
      // выхода из проёма
      this.locationT += dt;
      this.speed = damp(this.speed, START_SPEED * 0.7, 4, dt);
      this.world.update(dt, this.speed, this.player);
      this.police.update(dt, this.player, false);

      const k = clamp(this.locationT / ROOF_ON_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      this.runner.update(dt, "run", this.speed);
      this.runner.group.position.set(1.2 * (1 - ease(k)), 0, 0);
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.5;
      // сарай — часть мира: едет назад с той же скоростью, что и крыша
      this.roofShed.position.z += this.speed * dt;
      this.setShedOpen(1);

      if (this.locationT >= ROOF_ON_DURATION) {
        this.phase = "running";
        this.roofShed.visible = false;
        this.runner.group.position.set(this.player.x, 0, 0);
        this.runner.contactShadow.material.opacity = 0.5;
      }
    } else if (this.phase === "roofDown") {
      // выход с крыш: та же дверь-лестничная клетка уводит вниз, на улицу
      this.locationT += dt;
      this.speed = damp(this.speed, 0, 12, dt);
      this.world.update(dt, this.speed, this.player);
      this.police.update(dt, this.player, false);

      const k = clamp(this.locationT / ROOF_DOWN_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      const moveK = ease(clamp(k / 0.75, 0, 1));

      // выход с крыш: бегун забегает в сарай на крыше, а на улице
      // выбегает уже из подъезда большого дома; створки открыты заранее
      this.roofShed.visible = true;
      this.roofShed.rotation.y = 0;
      this.roofShed.position.set(0, 0, PORTAL_TRIGGER_Z);
      this.setShedOpen(1);
      this.runner.update(dt, "run", 14);
      this.runner.group.position.set(0, 0, PORTAL_TRIGGER_Z * moveK);
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.5 * (1 - moveK * 0.8);

      if (this.locationT >= ROOF_DOWN_DURATION) {
        this.world.setRoofMode(false);
        this.world.clearAhead(-80, 14);
        this.locationActive = false;
        this.locationKind = null;
        this.phase = "streetIn";
        this.locationT = 0;
        const p = this.player;
        p.lane = 1;
        p.x = 0;
        p.y = 0;
        p.vy = 0;
        p.sliding = 0;
        p.grounded = true;
        p.support = 0;
        this.roofShed.visible = false;
        this.buildingDoor.visible = true;
        this.buildingDoor.position.set(0, 0, PORTAL_TRIGGER_Z);
        this.setDoorOpen(1);
        this.runner.group.position.set(0, 0, PORTAL_TRIGGER_Z);
        this.app.audio.sfx("siren");
      }
    } else if (this.phase === "streetIn") {
      // выбегание из подъезда на улицу; мир на секунду замирает, иначе
      // закреплённая дверь «скользит» по движущемуся асфальту
      this.locationT += dt;
      this.speed = damp(this.speed, 0, 12, dt);
      this.world.update(dt, this.speed, this.player);
      this.rain.update(dt, this.speed, this.player.x, 7);
      this.police.update(dt, this.player, false);

      const k = clamp(this.locationT / STREET_IN_DURATION, 0, 1);
      const ease = (v) => v * v * (3 - 2 * v);
      this.runner.update(dt, "run", 14);
      this.runner.group.position.set(0, 0, PORTAL_TRIGGER_Z * (1 - ease(k)));
      this.runner.group.rotation.set(0, 0, 0);
      this.runner.contactShadow.material.opacity = 0.2 + 0.3 * ease(k);
      this.setDoorOpen(1 - k);

      if (this.locationT >= STREET_IN_DURATION) {
        this.phase = "running";
        this.buildingDoor.visible = false;
        this.runner.group.position.set(this.player.x, 0, 0);
        this.runner.contactShadow.material.opacity = 0.5;
      }
    } else if (this.phase === "wrapped") {
      // концовка 3: бельё наматывается на бегуна спиралью
      this.wrapT += dt;
      this.speed = damp(this.speed, 0, 5, dt);
      this.world.update(dt, this.speed, this.player);
      this.rain.update(dt, this.speed, this.player.x, 7);
      this.police.update(dt, this.player, false);

      const k = clamp(this.wrapT / WRAP_DURATION, 0, 1);
      const ease = k * k * (3 - 2 * k);
      const p = this.player;
      p.sliding = 0;
      p.grounded = true;
      p.y = 0;
      p.vy = 0;
      this.runner.update(dt, "idle", 0);
      this.runner.group.position.set(p.x, 0, 0);
      this.runner.group.rotation.set(
        Math.sin(ease * Math.PI) * 0.22,
        ease * Math.PI * 3.4,
        Math.sin(ease * Math.PI * 2) * 0.14
      );
      this.runner.contactShadow.material.opacity = 0.5;

      const rings = this.wrapCloth.userData.rings;
      for (let i = 0; i < rings.length; i++) {
        const ring = rings[i];
        const tight = 2.6 - ease * 1.6;
        ring.scale.set(tight, 1, tight);
        ring.position.y = 0.25 + i * 0.55 + ease * (1.25 - i * 0.35);
        ring.rotation.z = ease * Math.PI * (3 + i * 1.7);
      }
      this.wrapCloth.position.set(p.x, 0, 0);

      if (this.wrapT >= WRAP_DURATION) {
        this.phase = "over";
        this.shake = 0.2;
        if (this.onGameOver) this.onGameOver(this.getStats(), "wrap");
      }
    } else if (this.phase === "nuking") {
      this.nukeT += dt;
      this.speed = damp(this.speed, 0, 3.2, dt);
      // всё время падения ракеты игрок стоит на земле, даже если выбор
      // пришёлся на прыжок или подкат
      this.groundRunnerForCutscene();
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
      if (this.crashType === "wrap") {
        // в концовке 3 бегун остаётся стоящим, полностью стянутый тканью
        this.runner.update(dt, "idle", 0);
      } else {
        this.runner.update(dt, "dead", 0);
        this.runner.group.rotation.z -= dt * 0.05;
      }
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
    if (q.cleared?.length) {
      // квесты «перепрыгнуть / проскользить»: считаем только те препятствия,
      // которые реально разминулись по высоте — над ними или под ними
      for (const kind of q.cleared) {
        if (kind === "jump") this.jumpedCount += 1;
        else if (kind === "slide") this.slidCount += 1;
      }
    }
    if (q.hit) {
      // A flooded trench is a fall, not an impact: neither the shield nor
      // its shockwave can save the runner here.
      if (q.hit.lethal || q.hit.type === "ditch") {
        this.crash("ditch");
        return;
      }
      // в крышу следующего здания вписаться — то же самое, что упасть
      if (q.hit.type === "roof") {
        this.crash("fall");
        return;
      }
      // бельевая верёвка: без щита это не удар, а заматывание (концовка 3)
      if (q.hit.wrap) {
        if (this.shieldGrace > 0) {
          this.world.destroyObstacle(q.hit);
        } else if (this.shield) {
          this.absorbHit(q.hit);
        } else {
          this.startWrap(q.hit);
          return;
        }
      } else if (this.shieldGrace > 0) {
        // the shockwave is still active — clear anything overlapping too
        this.world.destroyObstacle(q.hit);
      } else if (this.shield) {
        // vaporize the obstacle and keep running, spending one shield charge
        this.absorbHit(q.hit);
      } else {
        this.crash();
        return;
      }
    }

    if (this.shieldGrace > 0) {
      this.shieldGrace = Math.max(0, this.shieldGrace - dt);
    }

    if (p.y <= q.support + 0.001) {
      // если поверхность оказалась выше ног (бегун подлетает к дрону
      // снизу), встаём на неё сразу, не дожидаясь верхней точки прыжка
      const underSurface = q.support > p.y + 0.02;
      if (p.vy <= 0.001 || underSurface) {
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
      if (this.world.roofMode) {
        // под ногами пустота: крыш больше нет, забег окончен падением
        if (p.y < -2.2) {
          this.crash("fall");
          return;
        }
      } else {
        p.y = 0;
        p.vy = 0;
        p.grounded = true;
        p.support = 0;
      }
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

    const overVoid = !Number.isFinite(q.support);
    if (overVoid) {
      // игрок над пропастью: тень контакта не должна висеть в воздухе
      r.contactShadow.material.opacity = 0;
    } else {
      r.contactShadow.position.y = q.support - p.y + 0.012;
      const height = p.y - q.support;
      r.contactShadow.material.opacity = clamp(0.65 - height * 0.22, 0.12, 0.65);
    }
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

    if (
      this.phase === "roofIn" ||
      this.phase === "roofOn" ||
      this.phase === "roofDown" ||
      this.phase === "streetIn"
    ) {
      // дверные катсцены: камера стоит на месте и следит за входом/выходом
      const goingIn = this.phase === "roofIn" || this.phase === "roofDown";
      this.camera.position.x = damp(this.camera.position.x, 0, 4, dt);
      this.camera.position.y = damp(this.camera.position.y, goingIn ? 3.1 : 2.95, 4, dt);
      this.camera.position.z = damp(this.camera.position.z, goingIn ? 4.6 : 5.6, 4, dt);
      this.lookTarget.x = damp(this.lookTarget.x, 0, 5, dt);
      this.lookTarget.y = damp(this.lookTarget.y, 1.55, 5, dt);
      this.lookTarget.z = PORTAL_TRIGGER_Z;
      this.camera.lookAt(this.lookTarget);
      this.camera.fov = damp(this.camera.fov, 58, 2, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === "wrapped") {
      // концовка 3: лёгкий наезд на запутавшегося бегуна
      this.camera.position.x = damp(this.camera.position.x, this.player.x * 0.5, 5, dt);
      this.camera.position.y = damp(this.camera.position.y, 2.6, 5, dt);
      this.camera.position.z = damp(this.camera.position.z, 4.4, 4, dt);
      this.lookTarget.x = damp(this.lookTarget.x, this.player.x, 6, dt);
      this.lookTarget.y = damp(this.lookTarget.y, 1.35, 6, dt);
      this.lookTarget.z = -1.0;
      this.camera.lookAt(this.lookTarget);
      this.camera.fov = damp(this.camera.fov, 52, 2.5, dt);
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
    // НЕОН-БИТ: на каждом бите камера чуть наезжает и отъезжает обратно
    const bonusVisual = this.app.audio.bonusVisual();
    if (bonusVisual.active) {
      const pulse = clamp(bonusVisual.pulse, 0, 1);
      this.camera.position.z -= pulse * 0.7;
      this.camera.position.y += pulse * 0.06;
      this.camera.fov -= pulse * 4.5;
    }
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
