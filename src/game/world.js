import * as THREE from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { City } from "../graphics/city.js";
import {
  asphaltTexture,
  hazardTexture,
  trainTexture,
  energyTexture,
  glowTexture,
  archSignTexture,
  glowSprite,
  beamTexture,
  waterTexture,
} from "../graphics/textures.js";
import { rand, randInt, pick, chance, clamp } from "../core/utils.js";

export const LANES = [-2.7, 0, 2.7];
export const PLAYER = {
  halfWidth: 0.32,
  halfDepth: 0.32,
  standHeight: 1.7,
  slideHeight: 0.95,
  jumpVelocity: 8.2,
  gravity: 22,
  laneSpeed: 15,
  slideTime: 0.72,
};

const SPAWN_Z = -155;
const DESPAWN_Z = 22;
const PLAYER_LANE_SPEED_START = 15;
const BOOST_BEAM_HEIGHT = 38;

/* ------------------------------------------------------------------ */
/*  Крыши                                                             */
/* ------------------------------------------------------------------ */
/* Генерация крыш собирает трассу из готовых блоков. У каждого блока    */
/* один смысл: «прыгай», «подкатывайся», «перепрыгни провал» и т.д.    */
/* Разрыв идёт только ПОСЛЕ площадки, поэтому впереди всегда видно,    */
/* что будет дальше. Содержимое ставится только внутри площадки —      */
/* препятствие не может оказаться над пустотой.                        */
const ROOF_ROW_STEP = 10; // минимальный шаг между рядами препятствий, м
const ROOF_BLOCKS = [
  // id        вес  площадка, м     разрыв, м     ряды препятствий
  { id: "vent", weight: 24, deck: [24, 32], gap: [0, 0], rows: [1, 2] },
  { id: "laundry", weight: 20, deck: [22, 28], gap: [0, 0], rows: [1, 2] },
  { id: "police", weight: 16, deck: [24, 30], gap: [0, 0], rows: [1, 2] },
  { id: "chasm", weight: 18, deck: [18, 22], gap: [11, 15], rows: [0, 0] },
  { id: "skyway", weight: 14, deck: [18, 22], gap: [0, 0], rows: [0, 0] },
];

const box = (material, sx, sy, sz, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(box.geo, material);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};
box.geo = new THREE.BoxGeometry(1, 1, 1);

const PIXEL_BARRIER_MODEL_URL = "models/obj/base/PixelSmallSurfaceBarrier.obj";
const PIXEL_BARRIER_BASE_TEXTURE_URL = "textures/base/PixelSmallSurfaceBarrierTexture.png";
const PIXEL_BARRIER_LIGHTING_TEXTURE_URL = "textures/lighting/PixelSmallSurfaceBarrierLightingTexture.png";
// 16 px основания модели из Blockbench = 2.0 игровых единицы; крышка 18 px
// даёт 2.25 — по ширине хитбокса (2×1.12). Масштабируем модель ОДНИМ
// коэффициентом по всем осям, чтобы не растягивать геометрию и пиксельные
// текстуры. Положительный Z модели — перед (к камере), поэтому не поворачиваем.
const PIXEL_BARRIER_TARGET_WIDTH = 2.25;

let pixelBarrierAssetsPromise = null;

function loadPixelBarrierAssets() {
  if (pixelBarrierAssetsPromise) return pixelBarrierAssetsPromise;
  const loader = new THREE.TextureLoader();
  pixelBarrierAssetsPromise = Promise.all([
    fetch(new URL(PIXEL_BARRIER_MODEL_URL, document.baseURI).href).then((res) => {
      if (!res.ok) throw new Error(`PixelSmallSurfaceBarrier.obj: HTTP ${res.status}`);
      return res.text();
    }),
    loader.loadAsync(new URL(PIXEL_BARRIER_BASE_TEXTURE_URL, document.baseURI).href),
    loader.loadAsync(new URL(PIXEL_BARRIER_LIGHTING_TEXTURE_URL, document.baseURI).href),
  ])
    .then(([objText, baseMap, lightingMap]) => {
      const root = new OBJLoader().parse(objText);
      const meshes = [];
      root.traverse((obj) => {
        if (obj.isMesh && obj.geometry?.attributes?.position) meshes.push(obj);
      });
      if (!meshes.length) throw new Error("PixelSmallSurfaceBarrier.obj: не найдена геометрия");

      const bounds = new THREE.Box3();
      for (const mesh of meshes) {
        mesh.geometry.computeBoundingBox();
        bounds.union(mesh.geometry.boundingBox);
      }
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      if (!(size.x > 0 && size.y > 0 && size.z > 0)) {
        throw new Error("PixelSmallSurfaceBarrier.obj: пустая геометрия");
      }

      for (const tex of [baseMap, lightingMap]) {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestMipmapLinearFilter;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
      }

      const materialNames = [];
      for (const mesh of meshes) {
        const name = mesh.material?.name || "";
        if (!materialNames.includes(name)) materialNames.push(name);
      }
      const lightMaterialNames = new Set(materialNames.slice(1));

      const baseMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: baseMap,
        roughness: 0.55,
        metalness: 0.28,
      });
      baseMaterial.name = "PixelBarrierBaseMaterial";

      const lightMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: lightingMap,
        emissive: 0xffffff,
        emissiveMap: lightingMap,
        emissiveIntensity: 2.2,
        roughness: 0.35,
        metalness: 0.15,
        toneMapped: false,
      });
      lightMaterial.name = "PixelBarrierLightMaterial";

      const scale = PIXEL_BARRIER_TARGET_WIDTH / size.x;
      const template = new THREE.Group();
      template.name = "PixelSmallSurfaceBarrier";
      for (const mesh of meshes) {
        const geometry = mesh.geometry;
        geometry.translate(-center.x, -bounds.min.y, -center.z);
        // Единый масштаб для X/Y/Z: модель и UV-текстуры не искажаются.
        geometry.scale(scale, scale, scale);
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        const useLight = lightMaterialNames.has(mesh.material?.name || "");
        const part = new THREE.Mesh(geometry, useLight ? lightMaterial : baseMaterial);
        part.castShadow = true;
        part.receiveShadow = true;
        template.add(part);
      }
      return { template, baseMaterial, lightMaterial };
    })
    .catch((error) => {
      pixelBarrierAssetsPromise = null;
      throw error;
    });
  return pixelBarrierAssetsPromise;
}

const emissive = (color, intensity = 2.2, base = 0x03040a) =>
  new THREE.MeshStandardMaterial({
    color: base,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.4,
    metalness: 0.25,
    toneMapped: false,
  });

const metal = (color = 0x141a2a, roughness = 0.38) =>
  new THREE.MeshStandardMaterial({ color, metalness: 0.88, roughness });

export class World {
  constructor(
    scene,
    {
      onCoin = null,
      onBoost = null,
      onShield = null,
      onTargetShot = null,
      onRobocopShot = null,
      onPoliceSiren = null,
      onMagnet = null,
      onDouble = null,
      onBonus = null,
    } = {}
  ) {
    this.scene = scene;
    this.onCoin = onCoin;
    this.onBoost = onBoost;
    this.onShield = onShield;
    this.onTargetShot = onTargetShot;
    this.onRobocopShot = onRobocopShot;
    this.onPoliceSiren = onPoliceSiren;
    this.onMagnet = onMagnet;
    this.onDouble = onDouble;
    this.onBonus = onBonus;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.obstacles = [];
    this.coins = [];
    this.pickups = [];
    this.lasers = [];
    this.bursts = [];
    this.dashData = [];
    this.coinsCollected = 0;
    this.distance = 0;
    this.elapsed = 0;
    this.nextSpawn = 34;
    this.nextBoost = rand(330, 510);
    this.nextShield = rand(200, 300);
    this.nextMagnet = rand(260, 420);
    this.nextDouble = rand(320, 500);
    this.nextBonus = rand(1200, 2200);
    // бонус «НЕОН-БИТ» спавнится только когда игра разрешает: на улице и
    // с запасом до следующего портала, чтобы эффект не наложился на локацию
    this.bonusAllowed = false;
    this.bonusNeon = [];
    this.bonusNeonDirty = false;
    this._bonusColor = new THREE.Color();
    this.time = 0;
    this.police = null;
    this.policeShotHit = false;
    this.magnetActive = false;
    this.doubleCoins = false;
    this.targetsEnabled = false;
    this.nextTargetZone = Infinity;
    this.robocopsEnabled = false;
    this.nextRobocopZone = Infinity;
    this.sewerMode = false;
    this.roofMode = false;
    // вход на крыши: пока идёт катсцена, уличные патрули и паттерны не
    // спавнятся и не стреляют, чтобы их хитбоксы не «доживали» до крыши
    this.roofTransition = false;
    // world-z of the far edge of the last generated roof piece; the pipeline
    // extends roofs from here so the pieces link up instead of leaving a fatal
    // hole between the seed runway and the first pattern
    this.roofLastFarZ = 18;
    // id последнего блока крыши — чтобы один и тот же блок не шёл дважды подряд
    this.roofLastBlock = null;
    this.shieldGapScale = 1;
    this.targetGapScale = 1;
    this.magnetRangeScale = 1;
    // the hatch opening in the ceiling is cut by the shader, so it needs a
    // flag: a permanent hole looks like damage even while nobody is leaving
    this.exitHoleOpen = false;
    this.sewerCeilingUniforms = null;
    this.barrierHistory = [[], [], []];
    this.pixelBarrierRequested = false;
    this.pixelBarrierAssets = null;
    this.pixelBarrierPromise = null;

    this.initMaterials();
    this.buildRoad();
    this.city = new City(this.group, {
      onNeonMaterialsChanged: () => this.collectBonusNeon(),
    });
    this.buildSewer();
    this.buildDashes();
    this.preloadPixelBarrierAssets();
    this.collectBonusNeon();
    this.reset();
  }

  /* ================================================================ */
  /*  ASSETS                                                          */
  /* ================================================================ */
  initMaterials() {
    const hazard = hazardTexture("#ffb02e");
    const hazardPink = hazardTexture("#ff2e88");
    const trainTex = trainTexture();
    trainTex.repeat.set(3, 1);

    this.mats = {
      dark: metal(0x0b0e18, 0.45),
      metal: metal(0x1a2236, 0.32),
      black: new THREE.MeshStandardMaterial({ color: 0x05060c, roughness: 0.55, metalness: 0.6 }),
      hazard: new THREE.MeshStandardMaterial({
        color: 0x3a2a12,
        map: hazard,
        emissive: 0xffffff,
        emissiveMap: hazard,
        emissiveIntensity: 0.85,
        roughness: 0.5,
        metalness: 0.35,
      }),
      hazardPink: new THREE.MeshStandardMaterial({
        color: 0x2a0a18,
        map: hazardPink,
        emissive: 0xffffff,
        emissiveMap: hazardPink,
        emissiveIntensity: 0.8,
        roughness: 0.5,
        metalness: 0.35,
      }),
      amber: emissive(0xffb02e, 1.7),
      magenta: emissive(0xff2e88, 1.7),
      cyan: emissive(0x4df3ff, 1.7),
      white: emissive(0xffffff, 2.0),
      orange: emissive(0xff6a2e, 1.7),
      red: emissive(0xff2438, 2.0),
      gateBeam: emissive(0x4df3ff, 1.1, 0x081820),
      screen: new THREE.MeshBasicMaterial({
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      trainSide: new THREE.MeshStandardMaterial({
        color: 0x0a0c16,
        map: trainTex,
        emissive: 0xffffff,
        emissiveMap: trainTex,
        emissiveIntensity: 0.8,
        roughness: 0.42,
        metalness: 0.55,
      }),
      trainBody: new THREE.MeshStandardMaterial({ color: 0x111626, metalness: 0.8, roughness: 0.35 }),
      trainTop: new THREE.MeshStandardMaterial({ color: 0x090c14, metalness: 0.7, roughness: 0.5 }),
      underglow: new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
      energy: new THREE.MeshBasicMaterial({
        map: energyTexture("#ff5a3c"),
        color: 0xff7a4d,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
      coin: new THREE.MeshStandardMaterial({
        color: 0x3a2605,
        emissive: 0xffc94d,
        emissiveIntensity: 1.9,
        metalness: 0.72,
        roughness: 0.24,
        toneMapped: false,
      }),
      coinRing: emissive(0x2ee6ff, 1.5, 0x041014),
      coinGlow: new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffcf6a,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      boostCore: emissive(0x8b5cff, 1.9, 0x120a24),
      boostRing: emissive(0x4df3ff, 1.6, 0x031014),
      boostBeam: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xbfa8ff,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      boostBeamSoft: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0x6b46d6,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      boostGlow: new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0x9d7bff,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      shieldCore: emissive(0x35ffb0, 1.9, 0x03150e),
      shieldRing: emissive(0x2ef5c0, 1.5, 0x031014),
      shieldBeam: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0x8fffd9,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      shieldBeamSoft: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0x17c98a,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      shieldGlow: new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0x62ffc4,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      magnetCore: emissive(0xff2438, 1.9, 0x1a0306),
      magnetRing: emissive(0xff7a88, 1.5, 0x1a0306),
      magnetBeam: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xff9aa6,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      magnetBeamSoft: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xc4122a,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      magnetGlow: new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xff4b5c,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      doubleCore: emissive(0xff8a2e, 1.9, 0x1a0803),
      doubleRing: emissive(0xffb02e, 1.5, 0x1a0803),
      doubleBeam: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xffc46a,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      doubleBeamSoft: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xc45612,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      doubleGlow: new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffa64d,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      bonusCore: emissive(0xffd166, 2.6, 0x1a1203),
      bonusRing: emissive(0xff58d0, 2.2, 0x1a0314),
      bonusBeam: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xffe39a,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      bonusBeamSoft: new THREE.MeshBasicMaterial({
        map: beamTexture(),
        color: 0xff58d0,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
      bonusGlow: new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffd166,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      targetBase: new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: 0x8a0a18,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
      targetRing: emissive(0xff1028, 1.8, 0x1a0306),
      targetHot: emissive(0xff2438, 1.9, 0x1a0306),
      targetSign: new THREE.MeshBasicMaterial({
        map: archSignTexture("FIRE ZONE", "#ff2438"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
      wideSign: new THREE.MeshBasicMaterial({
        map: archSignTexture("SECURITY SCAN", "#ffcf4d"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
      roboShell: metal(0x141a2b, 0.3),
      roboDark: metal(0x070a12, 0.48),
      roboRed: emissive(0xff2438, 2.5, 0x1a0306),
      roboAmber: emissive(0xff8a2e, 2.4, 0x1a0803),
      roboCyan: emissive(0x4df3ff, 2.2, 0x031014),
      roboLaserHigh: emissive(0x4df3ff, 3.2, 0x031014),
      sewerWall: metal(0x151a22, 0.82),
      sewerCeiling: metal(0x10141b, 0.88),
      sewerPipe: metal(0x1f2732, 0.62),
      sewerCrate: metal(0x20262e, 0.72),
      // substitutes used when street props travel into the tunnel: the geometry
      // and every hitbox stay untouched, only the look changes
      sewerNeon: emissive(0x2f6d66, 0.5, 0x081416),
      sewerVent: new THREE.MeshBasicMaterial({
        color: 0x0e2c31,
        transparent: true,
        opacity: 0.55,
        toneMapped: false,
      }),
      sewerStripe: new THREE.MeshStandardMaterial({
        color: 0x3a2a12,
        map: hazard,
        emissive: 0xffffff,
        emissiveMap: hazard,
        emissiveIntensity: 0.28,
        roughness: 0.6,
        metalness: 0.3,
      }),
      ditchEdge: metal(0x1a2028, 0.78),
      water: new THREE.MeshBasicMaterial({
        map: waterTexture(),
        color: 0x4ac4d0,
        transparent: true,
        opacity: 0.92,
        toneMapped: false,
      }),
      // --- roof location ---
      roofDeck: new THREE.MeshStandardMaterial({
        color: 0x0a0d16,
        roughness: 0.78,
        metalness: 0.34,
        emissive: 0x081020,
        emissiveIntensity: 0.28,
      }),
      roofEdge: emissive(0x4df3ff, 1.5, 0x031014),
      roofEdgePink: emissive(0xff2e88, 1.35, 0x160410),
      roofParapet: metal(0x151b28, 0.62),
      roofVent: new THREE.MeshStandardMaterial({
        color: 0x33415c,
        roughness: 0.6,
        metalness: 0.35,
        emissive: 0x0c2030,
        emissiveIntensity: 0.45,
      }),
      roofVentGlow: emissive(0x4df3ff, 1.8, 0x031014),
      clothA: new THREE.MeshStandardMaterial({
        color: 0x3a1630,
        emissive: 0xff2e88,
        emissiveIntensity: 0.7,
        roughness: 0.82,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
      clothB: new THREE.MeshStandardMaterial({
        color: 0x123038,
        emissive: 0x4df3ff,
        emissiveIntensity: 0.6,
        roughness: 0.82,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
      clothC: new THREE.MeshStandardMaterial({
        color: 0x241a3a,
        emissive: 0x8b5cff,
        emissiveIntensity: 0.6,
        roughness: 0.82,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
      civDrone: metal(0x1a2233, 0.36),
      civDroneGlow: emissive(0x4df3ff, 2.0, 0x031014),
      policeShell: metal(0x101522, 0.32),
      policeRed: emissive(0xff2438, 2.6, 0x1a0306),
      policeBlue: emissive(0x3d7bff, 2.4, 0x030b1a),
      policeLamp: emissive(0xfff2c4, 2.0, 0x1a1405),
    };

    this.geo = {
      coin: new THREE.OctahedronGeometry(0.27, 0),
      coinRing: new THREE.TorusGeometry(0.41, 0.028, 6, 24),
      lamp: new THREE.SphereGeometry(0.07, 8, 8),
      plane: new THREE.PlaneGeometry(1, 1),
      boostBeam: new THREE.CylinderGeometry(0.12, 0.12, BOOST_BEAM_HEIGHT, 10, 1, true),
      boostBeamSoft: new THREE.CylinderGeometry(0.17, 0.42, BOOST_BEAM_HEIGHT, 10, 1, true),
      targetDisc: new THREE.CircleGeometry(0.98, 28),
      targetRing: new THREE.TorusGeometry(0.68, 0.045, 6, 30),
      targetRingInner: new THREE.TorusGeometry(0.34, 0.035, 6, 24),
      targetDot: new THREE.CircleGeometry(0.1, 14),
    };
  }

  /* ================================================================ */
  /*  ROAD                                                            */
  /* ================================================================ */
  buildRoad() {
    const roadTex = asphaltTexture().clone();
    roadTex.wrapS = roadTex.wrapT = THREE.RepeatWrapping;
    roadTex.repeat.set(2.2, 42);
    roadTex.needsUpdate = true;
    this.roadTex = roadTex;
    // один тайл асфальта по длине дороги: прокрутка текстуры должна идти
    // ровно с той же скоростью, что и объекты, иначе порталы «скользят»
    // по покрытию (380 / 42 ≈ 9.05 м)
    this.roadTileLength = 380 / 42;

    // Everything that belongs to the open street lives in one group so the
    // whole surface can be swapped for the sewer floor without leftovers.
    const street = new THREE.Group();
    this.streetFloor = street;
    this.group.add(street);

    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      color: 0x8a95b4,
      roughness: 0.42,
      metalness: 0.5,
      envMapIntensity: 0.8,
    });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 380), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -160);
    road.receiveShadow = true;
    street.add(road);

    // dark under-floor
    const under = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 460),
      new THREE.MeshStandardMaterial({ color: 0x04050b, roughness: 0.7, metalness: 0.25 })
    );
    under.rotation.x = -Math.PI / 2;
    under.position.set(0, -0.05, -180);
    under.receiveShadow = true;
    street.add(under);

    // sidewalks
    const walkMat = new THREE.MeshStandardMaterial({ color: 0x0a0c16, roughness: 0.62, metalness: 0.35 });
    [-1, 1].forEach((side) => {
      const walk = box(walkMat, 2.1, 0.2, 380, side * 5.85, 0.1, -160);
      walk.castShadow = false;
      street.add(walk);

      const edge = box(side > 0 ? this.mats.cyan : this.mats.magenta, 0.06, 0.05, 380, side * 4.78, 0.06, -160);
      edge.castShadow = false;
      street.add(edge);

      // inner curb
      const curb = box(this.mats.dark, 0.16, 0.24, 380, side * 4.86, 0.12, -160);
      curb.castShadow = false;
      street.add(curb);
    });

    // wide neon rails on the far edges of the walkway
    [-1, 1].forEach((side) => {
      const rail = box(side > 0 ? this.mats.magenta : this.mats.cyan, 0.05, 0.06, 380, side * 6.85, 0.24, -160);
      rail.castShadow = false;
      street.add(rail);
    });
  }

  /* ================================================================ */
  /*  SEWER TUNNEL                                                    */
  /* ================================================================ */
  buildSewer() {
    const g = new THREE.Group();
    g.visible = false;
    this.sewerGroup = g;
    this.group.add(g);

    // --- sewer floor with real cut-outs for the water ditches ---
    const floorTex = asphaltTexture().clone();
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(4, 46);
    floorTex.needsUpdate = true;
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      color: 0x6b7178,
      roughness: 0.92,
      metalness: 0.12,
    });
    floorMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDitchCount = { value: 0 };
      shader.uniforms.uDitches = { value: Array.from({ length: 8 }, () => new THREE.Vector4()) };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSewerWorld;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvSewerWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;"
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vSewerWorld;\nuniform int uDitchCount;\nuniform vec4 uDitches[8];"
        )
        .replace(
          "void main() {",
          `void main() {
      for (int i = 0; i < 8; i++) {
        if (i >= uDitchCount) break;
        vec4 d = uDitches[i];
        if (abs(vSewerWorld.x - d.x) < d.z && abs(vSewerWorld.z - d.y) < d.w) discard;
      }`
        );
      this.sewerFloorUniforms = shader.uniforms;
      this.refreshSewerCutouts();
    };
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(17.4, 240), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0.012, -90);
    floor.receiveShadow = true;
    g.add(floor);
    this.sewerFloor = floor;

    // --- ceiling with a circular hatch hole above the exit manhole ---
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: 0x10141b,
      roughness: 0.88,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });
    ceilingMat.onBeforeCompile = (shader) => {
      shader.uniforms.uHoleOpen = { value: this.exitHoleOpen ? 1 : 0 };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vCeilWorld;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvCeilWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;"
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vCeilWorld;\nuniform float uHoleOpen;"
        )
        .replace(
          "void main() {",
          `void main() {
      if (uHoleOpen > 0.5 && distance(vCeilWorld.xz, vec2(0.0, -6.0)) < 1.24) discard;`
        );
      this.sewerCeilingUniforms = shader.uniforms;
    };
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(17.4, 240), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 4.15, -90);
    ceiling.receiveShadow = true;
    g.add(ceiling);
    this.sewerCeiling = ceiling;

    [-1, 1].forEach((side) => {
      const wall = box(this.mats.sewerWall, 0.7, 4.2, 240, side * 8.7, 2.1, -90);
      wall.castShadow = false;
      wall.receiveShadow = true;
      g.add(wall);

      // long pipes hugging the walls
      const pipeGeo = new THREE.CylinderGeometry(0.17, 0.17, 240, 8, 1, true);
      const pipe = new THREE.Mesh(pipeGeo, this.mats.sewerPipe);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(side * 8.0, 2.65, -90);
      g.add(pipe);

      const thinGeo = new THREE.CylinderGeometry(0.09, 0.09, 240, 6, 1, true);
      const thin = new THREE.Mesh(thinGeo, this.mats.sewerPipe);
      thin.rotation.x = Math.PI / 2;
      thin.position.set(side * 8.35, 1.7, -90);
      g.add(thin);
    });

    // concrete ribs along the tunnel. They travel with the road on purpose:
    // a static rib hangs in front of the runner like a motionless shadow.
    this.sewerRibs = [];
    this.sewerRibSpan = 12 * 22;
    for (let i = 0; i < 12; i++) {
      const rib = new THREE.Group();
      rib.position.z = 18 - i * 22;
      g.add(rib);

      const slab = box(this.mats.sewerWall, 17.0, 0.28, 0.5, 0, 4.0, 0);
      slab.castShadow = false;
      rib.add(slab);

      [-1, 1].forEach((side) => {
        const strut = box(this.mats.sewerPipe, 0.16, 3.8, 0.2, side * 8.4, 2.0, 0);
        strut.castShadow = false;
        rib.add(strut);
      });

      // sparse, warm maintenance lamps — no neon in the sewer
      if (i % 3 === 0) {
        const lamp = glowSprite(0xffd9a0, 1.4, 0.32);
        lamp.position.set(rand(-3, 3), 3.85, 0);
        rib.add(lamp);
      }
      this.sewerRibs.push(rib);
    }
  }

  /* ================================================================ */
  /*  ROOFTOPS                                                        */
  /* ================================================================ */
  /**
   * Кусок крыши. Создаётся препятствием-платформой: движение, коллизии и
   * despawn работают как у остальных объектов. `nearZ` — ближний край,
   * длина уходит вперёд (в −z). Курсор `roofLastFarZ` всегда равен дальнему
   * краю последней площадки, поэтому куски соединяются в непрерывную цепь.
   */
  addRoofFloor(nearZ, length) {
    const len = Math.max(7, length);
    const centerZ = nearZ - len / 2;
    const o = this.addObstacle("roof", 1, centerZ, { len });
    this.roofLastFarZ = centerZ - len / 2;
    return o;
  }

  /** Сбрасывает крыши и начинает цепь площадок прямо под игроком. */
  enterRoof() {
    this.roofTransition = false;
    this.dropAllObstacles();
    this.roofLastBlock = null;
    this.roofLastFarZ = 18;
    this.addRoofFloor(18, 132);
    // стартовый разгон размечен монетами — бежать нужно по центру
    this.addCoinLine(1, -12, 11, 8, 2.15);
    this.extendRoofs();
  }

  /** Достраивает блоки вперёд, пока цепь не ушла за линию спавна. */
  extendRoofs() {
    let guard = 0;
    while (this.roofLastFarZ > SPAWN_Z && guard++ < 8) {
      this.buildRoofSegment(this.roofLastFarZ);
    }
  }

  /**
   * Следующий блок крыши. Один и тот же блок не выпадает дважды подряд:
   * чередование площадок и провалов и есть весь рисунок забега.
   */
  pickRoofBlock() {
    const pool = ROOF_BLOCKS.filter((block) => {
      if (block.id === this.roofLastBlock) return false;
      // после провала нужна площадка на приземление, а не второй провал
      if (block.id === "skyway" && this.roofLastBlock === "chasm") return false;
      return true;
    });
    let total = 0;
    for (const block of pool) total += block.weight;

    let roll = Math.random() * total;
    let chosen = pool[pool.length - 1];
    for (const block of pool) {
      roll -= block.weight;
      if (roll <= 0) {
        chosen = block;
        break;
      }
    }
    this.roofLastBlock = chosen.id;
    return chosen;
  }

  /**
   * Один блок = площадка + необязательный разрыв после неё. Содержимое
   * ставится только внутри площадки, поэтому препятствие не может оказаться
   * над пустотой. Разрыв идёт всегда ПОСЛЕ ровного участка: впереди игрок
   * видит площадку, а не слепой прыжок в темноту.
   */
  buildRoofSegment(nearZ) {
    const block = this.pickRoofBlock();
    const deck = rand(block.deck[0], block.deck[1]);
    const gap = block.gap[1] > 0 ? rand(block.gap[0], block.gap[1]) : 0;

    this.addRoofFloor(nearZ, deck);
    const zone = { near: nearZ, far: nearZ - deck };

    if (block.id === "skyway") {
      // провал без крыши: дальше ведут только дроны-баржи
      this.roofSkyway(zone);
      return;
    }

    const freeLane = randInt(0, 2);
    if (block.id !== "chasm") {
      this.roofRows(zone, block.id, freeLane, block.rows);
      this.roofGuideCoins(zone, freeLane);
    }
    // у «chasm» разбег перед провалом остаётся пустым: прыжок через разрыв
    // не должен превращаться в двойной прыжок «через короб и сразу в провал»

    this.roofLastFarZ = zone.far - gap;
    if (gap > 0) this.roofGapCoins(zone.far, gap, freeLane);
  }

  /** Один объект блока. Полицейский дрон сам выбирает высоту: низкий
   *  перепрыгивают, под высоким проскальзывают. */
  roofObstacle(kind, lane, z) {
    if (kind === "police") {
      this.addObstacle("policeDrone", lane, z, { mode: chance(0.5) ? "low" : "high" });
      return;
    }
    this.addObstacle(kind, lane, z);
  }

  /**
   * Ряды препятствий внутри площадки: равномерно, один ряд на 10–14 м.
   * В ряду занято 1–2 полосы, поэтому одна полоса всегда свободна.
   */
  roofRows(zone, kind, freeLane, rows) {
    const count = randInt(rows[0], rows[1]);
    if (count <= 0) return;

    const span = zone.near - zone.far;
    const blocked = [0, 1, 2].filter((lane) => lane !== freeLane);
    const step = count > 1 ? Math.max(ROOF_ROW_STEP, (span - 14) / (count - 1)) : ROOF_ROW_STEP;

    for (let i = 0; i < count; i++) {
      const z = zone.near - 7 - i * step;
      // полоса меняется от ряда к ряду — рисунок не повторяется
      this.roofObstacle(kind, blocked[i % blocked.length], z);
      // иногда ряд занимает и вторую полосу: свободной остаётся ровно одна
      if (chance(0.4)) {
        this.roofObstacle(kind, blocked[(i + 1) % blocked.length], z - 1.6);
      }
    }
  }

  /** Линия монет по свободной полосе — она проходима без прыжков и подкатов. */
  roofGuideCoins(zone, lane) {
    const count = Math.floor((zone.near - zone.far - 14) / 7) + 1;
    this.addCoinLine(lane, zone.near - 6, Math.max(2, count), 7, 2.15);
  }

  /**
   * Блок без крыши: короткий разгон и провал, через который ведут
   * гражданские дроны-баржи. Промахнулся мимо баржи — падаешь.
   */
  roofSkyway(zone) {
    const count = randInt(4, 5);
    const step = 9;
    let lane = randInt(0, 2);
    let far = zone.far;

    // чипы на разгоне ведут в полосу первой баржи
    this.addCoinLine(lane, zone.near - 6, 2, 6, 2.15);

    for (let i = 0; i < count; i++) {
      const z = zone.far - 7 - i * step;
      this.addObstacle("civdrone", lane, z);
      this.addCoin(lane, z, 1.4);
      far = z;
      // часть прыжков остаётся в той же полосе: смена линий на узких
      // баржах иначе превращает секцию в лотерею
      if (chance(0.45)) lane = pick([0, 1, 2].filter((l) => l !== lane));
    }
    // следующая площадка начинается через 10 м после последней баржи
    this.roofLastFarZ = far - 10;
  }

  /** Дуга монет над разрывом: подсказывает разбег и дальность прыжка. */
  roofGapCoins(edgeZ, gap, lane) {
    const span = gap + 9;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      this.addCoin(lane, edgeZ + 2 - span * t, 1.1 + Math.sin(t * Math.PI) * 1.2);
    }
  }

  /** Убирает все объекты улицы перед входом на крыши. */
  dropAllObstacles() {
    for (const o of this.obstacles) this.group.remove(o.group);
    this.obstacles.length = 0;
    for (const l of this.lasers) {
      this.group.remove(l.group);
      if (l.glow) l.glow.material.dispose();
    }
    this.lasers.length = 0;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      this.group.remove(this.pickups[i].group);
    }
    this.pickups.length = 0;
    // уличные монеты тоже не должны оставаться висеть над крышами
    for (const c of this.coins) this.group.remove(c.group);
    this.coins.length = 0;
    for (const b of this.bursts) this.group.remove(b.sprite);
    this.bursts.length = 0;
    this.policeShotHit = false;
  }

  /** Сносит только «крышные» объекты — вызывается при выходе на улицу. */
  dropRoofEntities() {
    const roofTypes = new Set(["roof", "vent", "laundry", "policeDrone", "civdrone"]);
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      if (!roofTypes.has(this.obstacles[i].type)) continue;
      this.group.remove(this.obstacles[i].group);
      this.obstacles.splice(i, 1);
    }
    for (const l of this.lasers) {
      this.group.remove(l.group);
      if (l.glow) l.glow.material.dispose();
    }
    this.lasers.length = 0;
    this.policeShotHit = false;
  }

  /** После крыш уличные таймеры бонусов не должны выстрелить пачкой. */
  refreshPowerupTimers() {
    this.nextBoost = Math.max(this.nextBoost, this.distance + rand(120, 260));
    this.nextShield = Math.max(this.nextShield, this.distance + rand(100, 220));
    this.nextMagnet = Math.max(this.nextMagnet, this.distance + rand(120, 260));
    this.nextDouble = Math.max(this.nextDouble, this.distance + rand(120, 260));
    this.nextBonus = Math.max(this.nextBonus, this.distance + rand(1200, 2200));
  }

  setRoofMode(enabled) {
    const was = this.roofMode;
    this.roofMode = Boolean(enabled);
    this.roofTransition = false;
    if (enabled) {
      this.sewerMode = false;
    } else if (was) {
      this.dropRoofEntities();
      this.nextSpawn = this.distance + 60;
      this.refreshPowerupTimers();
    }
    const onStreet = !this.sewerMode && !this.roofMode;
    // на крышах и в канализации города по бокам нет: остаются только трасса
    // и небо — никаких домов, плывущих рядом с площадками
    this.city.group.visible = onStreet;
    this.city.group.position.y = 0;
    this.streetFloor.visible = onStreet;
    this.sewerGroup.visible = this.sewerMode;
    this.dashes.visible = onStreet;

    if (this.scene.fog) {
      this.scene.fog.color.set(this.roofMode ? 0x070713 : 0x070311);
      this.scene.fog.near = this.roofMode ? 24 : 30;
      this.scene.fog.far = this.roofMode ? 170 : 180;
    }
    if (this.scene.background) {
      this.scene.background.set(this.roofMode ? 0x05040e : 0x04030b);
    }
  }

  /**
   * Убирает всё, что стоит на пути в момент перехода. Игрок не должен
   * умереть о препятствие, случайно оказавшееся у входа или выхода.
   * `keepFloor` — не трогать сами площадки крыш и дроны-платформы: под
   * ногами у бегуна пол исчезнуть не должен.
   */
  clearAhead(fromZ = -90, toZ = 24, keepFloor = false) {
    const floorTypes = new Set(["roof", "civdrone"]);
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      if (o.z < fromZ || o.z > toZ) continue;
      if (keepFloor && floorTypes.has(o.type)) continue;
      this.group.remove(o.group);
      this.obstacles.splice(i, 1);
    }
    for (const l of this.lasers) {
      this.group.remove(l.group);
      if (l.glow) l.glow.material.dispose();
    }
    this.lasers.length = 0;
    this.policeShotHit = false;
  }

  buildDashes() {
    const count = 74;
    const geo = new THREE.BoxGeometry(0.1, 0.02, 2.6);
    const mat = emissive(0x4df3ff, 1.5, 0x031014);
    this.dashes = new THREE.InstancedMesh(geo, mat, count);
    this.dashes.frustumCulled = false;
    this.dashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.dashes);

    const mock = new THREE.Object3D();
    const perLine = count / 2;
    for (let i = 0; i < perLine; i++) {
      this.dashData.push({ x: -1.35, z: 18 - i * 6.4, line: 0 });
      this.dashData.push({ x: 1.35, z: 18 - i * 6.4, line: 1 });
    }
    this.dashSpan = perLine * 6.4;
    this.dashMock = mock;
    this.updateDashes(0);
  }

  updateDashes(dz) {
    const mock = this.dashMock;
    for (let i = 0; i < this.dashData.length; i++) {
      const d = this.dashData[i];
      d.z += dz;
      if (d.z > 20) d.z -= this.dashSpan;
      mock.position.set(d.x, 0.012, d.z);
      mock.updateMatrix();
      this.dashes.setMatrixAt(i, mock.matrix);
    }
    this.dashes.instanceMatrix.needsUpdate = true;
  }

  /** Открывает/закрывает проём люка в потолке. */
  setExitHole(open) {
    this.exitHoleOpen = Boolean(open);
    if (this.sewerCeilingUniforms) {
      this.sewerCeilingUniforms.uHoleOpen.value = this.exitHoleOpen ? 1 : 0;
      return;
    }
    // the shader has not been compiled yet — the flag is read at compile time
    this.sewerCeiling.material.needsUpdate = true;
  }

  /** The tunnel structure has to move, or it reads as a floating shadow. */
  moveSewerProps(dz) {
    if (!this.sewerMode || !this.sewerRibs || !this.sewerRibs.length) return;
    for (const rib of this.sewerRibs) {
      rib.position.z += dz;
      if (rib.position.z > 24) rib.position.z -= this.sewerRibSpan;
    }
  }

  /**
   * Улица <-> коллектор: геометрия и хитбоксы препятствий не трогаются,
   * меняются только материалы. Поэтому переход вверх/вниз ничего не
   * «съедает» и не делает внезапно несправедливым.
   */
  buildLookMap() {
    const m = this.mats;
    const pairs = [
      [m.hazard, m.sewerStripe],
      [m.hazardPink, m.sewerStripe],
      [m.amber, m.sewerStripe],
      [m.cyan, m.sewerNeon],
      [m.magenta, m.sewerNeon],
      [m.red, m.sewerNeon],
      [m.orange, m.sewerNeon],
      // train lamps and the white edges of gates: street objects travel down
      // with us, so their lights have to dim too
      [m.white, m.sewerNeon],
      [m.gateBeam, m.sewerNeon],
      [m.energy, m.sewerVent],
      [m.underglow, m.sewerVent],
      [m.screen, m.sewerVent],
      [m.boostBeam, m.sewerVent],
      [m.boostBeamSoft, m.sewerVent],
      [m.shieldBeam, m.sewerVent],
      [m.shieldBeamSoft, m.sewerVent],
      [m.magnetBeam, m.sewerVent],
      [m.magnetBeamSoft, m.sewerVent],
      [m.doubleBeam, m.sewerVent],
      [m.doubleBeamSoft, m.sewerVent],
    ];
    // street signage has nothing to do underground: it is hidden, not tinted
    this.signMats = new Set([m.wideSign, m.targetSign]);
    if (this.pixelBarrierAssets) {
      pairs.push(
        [this.pixelBarrierAssets.baseMaterial, m.sewerStripe],
        [this.pixelBarrierAssets.lightMaterial, m.sewerNeon]
      );
    }
    this.lookMap = new Map(pairs);
  }

  applyModeLook(sewer) {
    if (!this.lookMap) this.buildLookMap();
    const groups = [];
    for (const o of this.obstacles) groups.push(o.group);
    for (const u of this.pickups) groups.push(u.group);

    for (const root of groups) {
      root.traverse((mesh) => {
        if (!mesh.isMesh) return;
        if (sewer) {
          if (this.signMats.has(mesh.material)) {
            mesh.visible = false;
            mesh.userData.hiddenInSewer = true;
            return;
          }
          const to = this.lookMap.get(mesh.material);
          if (to) {
            mesh.userData.streetMat = mesh.material;
            mesh.material = to;
          }
        } else {
          if (mesh.userData.hiddenInSewer) {
            mesh.visible = true;
            mesh.userData.hiddenInSewer = false;
          }
          if (mesh.userData.streetMat) {
            mesh.material = mesh.userData.streetMat;
            mesh.userData.streetMat = undefined;
          }
        }
      });
    }
  }

  /**
   * Сущности уличных фаз полиции под землёй невозможны: погоня уже
   * отстала, а их хитбоксы торчали бы в тоннеле как пустые тени.
   */
  dropPolicePhaseEntities() {
    const phase = new Set(["target", "targetArch", "robocop"]);
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      if (!phase.has(this.obstacles[i].type)) continue;
      this.group.remove(this.obstacles[i].group);
      this.obstacles.splice(i, 1);
    }
    for (const l of this.lasers) {
      this.group.remove(l.group);
      if (l.glow) l.glow.material.dispose();
    }
    this.lasers.length = 0;
    // бусты в коллекторе не спавнятся — луч, долетевший с улицей, тоже убираем
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      if (this.pickups[i].kind !== "boost") continue;
      this.group.remove(this.pickups[i].group);
      this.pickups.splice(i, 1);
    }
  }

  /**
   * Висячие трубы-«низкие» бывают только в коллекторе: после подъёма они
   * не должны висеть над улицей и ломать привычные препятствия. Убираем
   * их вместе с хитбоксами, как только тоннель закончился.
   */
  dropSewerHangingObstacles() {
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      if (this.obstacles[i].type !== "lowpipe") continue;
      this.group.remove(this.obstacles[i].group);
      this.obstacles.splice(i, 1);
    }
  }

  /**
   * Затопленную канаву нельзя показать на улице: там пол не прорезан
   * шейдером. Превращаем её в обычный барьер с тем же положением —
   * прыжок был нужен и раньше, так что ничего внезапного не появляется.
   */
  convertDitchesToStreet() {
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      if (o.type !== "ditch") continue;
      const fresh = this.createObstacle("barrier", o.lane, o.z);
      this.group.remove(o.group);
      fresh.group.position.set(o.x, 0, o.z);
      this.group.add(fresh.group);
      this.obstacles[i] = fresh;
    }
  }

  /* ================================================================ */
  /** Переключает пиксельные дома и низкие барьеры (обычно только до забега). */
  setPixelBuildings(enabled) {
    const on = Boolean(enabled);
    const cityPromise = this.city.setPixelMode(on);
    const barrierPromise = this.setPixelBarrierMode(on);
    return Promise.all([cityPromise, barrierPromise]).then(([cityOk, barrierOk]) => {
      if (!on) return true;
      return Boolean(cityOk) && Boolean(barrierOk);
    });
  }

  shouldUsePixelBarrier() {
    return Boolean(this.pixelBarrierRequested && this.pixelBarrierAssets);
  }

  preloadPixelBarrierAssets() {
    if (this.pixelBarrierAssets) return Promise.resolve(this.pixelBarrierAssets);
    if (!this.pixelBarrierPromise) {
      this.pixelBarrierPromise = loadPixelBarrierAssets()
        .then((assets) => {
          this.pixelBarrierAssets = assets;
          if (this.lookMap) this.addPixelBarrierLookMap();
          if (this.pixelBarrierRequested) {
            this.applyPixelBarrierVisuals(true);
            this.collectBonusNeon();
          }
          return assets;
        })
        .catch((error) => {
          this.pixelBarrierPromise = null;
          console.warn("PixelSmallSurfaceBarrier не загружен:", error);
          return null;
        });
    }
    return this.pixelBarrierPromise;
  }

  setPixelBarrierMode(enabled) {
    const on = Boolean(enabled);
    this.pixelBarrierRequested = on;
    if (!on) {
      this.applyPixelBarrierVisuals(false);
      this.collectBonusNeon();
      return Promise.resolve(true);
    }
    if (this.pixelBarrierAssets) {
      this.applyPixelBarrierVisuals(true);
      this.collectBonusNeon();
      return Promise.resolve(true);
    }
    return this.preloadPixelBarrierAssets().then((assets) => {
      if (!assets) {
        if (this.pixelBarrierRequested) this.pixelBarrierRequested = false;
        return false;
      }
      if (this.pixelBarrierRequested) {
        this.applyPixelBarrierVisuals(true);
        this.collectBonusNeon();
      }
      return true;
    });
  }

  addPixelBarrierLookMap() {
    if (!this.lookMap || !this.pixelBarrierAssets) return;
    this.lookMap.set(this.pixelBarrierAssets.baseMaterial, this.mats.sewerStripe);
    this.lookMap.set(this.pixelBarrierAssets.lightMaterial, this.mats.sewerNeon);
  }

  applyPixelBarrierVisuals(usePixel) {
    const pixel = Boolean(usePixel && this.pixelBarrierAssets);
    for (const o of this.obstacles) {
      if (o.type !== "barrier") continue;
      if (Boolean(o.pixelBarrierVisual) === pixel) continue;
      this.renderBarrier(o, pixel);
    }
  }

  renderBarrier(o, usePixel) {
    const group = o.group;
    for (const child of [...group.children]) group.remove(child);
    if (usePixel && this.pixelBarrierAssets) {
      // +Z модели уже смотрит вперёд, к камере: разворот не нужен.
      group.add(this.pixelBarrierAssets.template.clone(true));
      o.pixelBarrierVisual = true;
      return;
    }
    this.addStandardBarrier(group);
    o.pixelBarrierVisual = false;
  }

  addStandardBarrier(group) {
    const base = box(this.mats.dark, 2.2, 0.14, 0.55, 0, 0.07, 0);
    base.castShadow = true;
    const body = box(this.mats.hazard, 2.0, 0.55, 0.34, 0, 0.45, 0);
    const top = box(this.mats.amber, 2.24, 0.09, 0.46, 0, 0.88, 0);
    const legL = box(this.mats.metal, 0.12, 0.5, 0.5, -0.98, 0.25, 0);
    const legR = box(this.mats.metal, 0.12, 0.5, 0.5, 0.98, 0.25, 0);
    group.add(base, body, top, legL, legR);

    const lampL = new THREE.Mesh(this.geo.lamp, this.mats.red);
    lampL.position.set(-1.05, 0.98, 0);
    const lampR = lampL.clone();
    lampR.position.x = 1.05;
    group.add(lampL, lampR);
  }

  /* ================================================================ */
  /*  LIFECYCLE                                                       */
  /* ================================================================ */
  reset() {
    for (const o of this.obstacles) this.group.remove(o.group);
    for (const c of this.coins) this.group.remove(c.group);
    for (const u of this.pickups) this.group.remove(u.group);
    for (const l of this.lasers) {
      this.group.remove(l.group);
      l.glow.material.dispose();
    }
    for (const b of this.bursts) this.group.remove(b.sprite);
    this.obstacles.length = 0;
    this.coins.length = 0;
    this.pickups.length = 0;
    this.lasers.length = 0;
    this.bursts.length = 0;
    this.coinsCollected = 0;
    this.distance = 0;
    this.elapsed = 0;
    this.time = 0;
    this.nextBoost = rand(330, 510);
    this.nextShield = rand(200, 300);
    this.nextMagnet = rand(260, 420);
    this.nextDouble = rand(320, 500);
    this.nextBonus = rand(1200, 2200);
    this.bonusAllowed = false;
    this.policeShotHit = false;
    this.magnetActive = false;
    this.doubleCoins = false;
    this.targetsEnabled = false;
    this.nextTargetZone = Infinity;
    this.robocopsEnabled = false;
    this.nextRobocopZone = Infinity;
    this.roofTransition = false;
    // прошлый забег мог оборваться в коллекторе: без этого улица оставалась
    // скрытой, новый забег начинался прямо в тоннеле, и перехода на 10000
    // очков просто не было видно. Сбрасываем и видимость, и свет/туман.
    this.roofLastFarZ = 18;
    this.setRoofMode(false);
    this.setSewerMode(false);
    this.exitHoleOpen = false;
    this.targetGapScale = 1;
    this.magnetRangeScale = 1;
    this.barrierHistory = [[], [], []];
    // если прошлый забег оборвался на подъёме, проём остаётся открытым в
    // уже скомпилированном шейдере — закрываем его сразу
    if (this.sewerCeilingUniforms) this.sewerCeilingUniforms.uHoleOpen.value = 0;

    // rebuild the pipeline of patterns
    const gap = this.gapFor(PLAYER_LANE_SPEED_START);
    this.nextSpawn = gap;
    for (let k = 4; k >= 0; k--) {
      this.spawnPatternAt(SPAWN_Z + gap * k);
    }
    this.updateDashes(0);
  }

  gapFor(speed) {
    const base = clamp(20 + speed * 0.75, 30, 54);
    // the tunnel is a corridor: rows sit closer together than on the street
    return this.sewerMode ? base - 10 : base;
  }

  /* ---------------------------------------------------------------- */
  /*  POLICE FIRING RANGE (unlocks after 6000 score)                   */
  /* ---------------------------------------------------------------- */
  enableTargets() {
    if (this.targetsEnabled) return;
    this.targetsEnabled = true;
    // make the very next generated pattern a firing-range chunk
    this.nextTargetZone = this.distance;
  }

  enableRobocops() {
    if (this.robocopsEnabled) return;
    this.robocopsEnabled = true;
    // the first patrol appears almost immediately after crossing 7000
    this.nextRobocopZone = this.distance;
  }

  setSewerMode(enabled) {
    this.sewerMode = enabled;
    if (enabled && this.roofMode) {
      // на случай прямого перехода: крыши разбираем полностью
      this.roofMode = false;
      this.roofTransition = false;
      this.dropRoofEntities();
      this.nextSpawn = this.distance + 60;
    }
    const onStreet = !enabled && !this.roofMode;
    this.city.group.visible = onStreet;
    this.city.group.position.y = 0;
    this.streetFloor.visible = onStreet;
    this.sewerGroup.visible = enabled;
    this.dashes.visible = onStreet;

    // nothing is despawned on the way in or out: the props keep their place
    // and hitboxes, they only get relabelled visually
    if (enabled) {
      this.dropPolicePhaseEntities();
      // Compile the cut-out shaders fresh the first time the tunnel is shown,
      // so the ditch holes and ceiling hatch are present immediately.
      this.sewerFloorUniforms = null;
      this.sewerFloor.material.needsUpdate = true;
      this.sewerCeiling.material.needsUpdate = true;
      this.setExitHole(false);
    } else {
      // висячие «низкие» трубы — чисто тоннельная декорация: на улице
      // они превращаются в невидимые потолочные хитбоксы, поэтому убираем
      this.dropSewerHangingObstacles();
      this.convertDitchesToStreet();
      this.setExitHole(false);
    }
    this.applyModeLook(enabled);

    // the tunnel is much closer and darker than the open street
    if (this.scene.fog) {
      this.scene.fog.color.set(enabled ? 0x02050a : 0x070311);
      this.scene.fog.near = enabled ? 4 : 30;
      this.scene.fog.far = enabled ? 78 : 180;
    }
    if (this.scene.background) {
      this.scene.background.set(enabled ? 0x02050a : 0x04030b);
    }
  }

  refreshSewerCutouts() {
    if (!this.sewerMode || !this.sewerFloorUniforms) return;
    const arr = this.sewerFloorUniforms.uDitches.value;
    let count = 0;
    for (const o of this.obstacles) {
      if (o.type !== "ditch" || count >= arr.length) continue;
      arr[count].set(o.x, o.z, o.halfW + 0.04, o.halfD + 0.04);
      count++;
    }
    this.sewerFloorUniforms.uDitchCount.value = count;
  }

  update(dt, speed, player = null) {
    this.time += dt;
    this.elapsed += dt;
    this.distance += speed * dt;
    const dz = speed * dt;

    this.city.update(dt, speed);
    this.updateDashes(dz);
    this.moveSewerProps(dz);

    // крыши — своя конвейерная цепь: курсор едет вместе с миром, а новые
    // площадки достраиваются, как только цепь освобождает линию спавна
    if (this.roofMode) {
      this.roofLastFarZ += dz;
      this.extendRoofs();
    }

    this.roadTex.offset.y -= dz / (this.roadTileLength || 9.05);

    // на крышах узор рисует extendRoofs, уличный конвейер стоит
    while (!this.roofMode && !this.roofTransition && this.distance >= this.nextSpawn) {
      const long = this.spawnPatternAt(SPAWN_Z);
      this.nextSpawn += this.gapFor(speed);
      if (long) this.nextSpawn += 14;
      // power-ups spawn together with a fresh pattern so their lane is checked
      // against the obstacles that just appeared at the same depth
      let spawnedHere = false;
      if (!this.sewerMode && this.distance >= this.nextBoost) {
        spawnedHere = this.trySpawnPowerup("boost", SPAWN_Z) || spawnedHere;
      }
      if (this.distance >= this.nextShield) {
        if (spawnedHere) {
          // don't stack two beams at the same depth — come back later
          this.nextShield = this.distance + rand(40, 80);
        } else {
          spawnedHere = this.trySpawnPowerup("shield", SPAWN_Z) || spawnedHere;
        }
      }
      if (this.distance >= this.nextMagnet) {
        if (spawnedHere) {
          this.nextMagnet = this.distance + rand(45, 90);
        } else {
          spawnedHere = this.trySpawnPowerup("magnet", SPAWN_Z) || spawnedHere;
        }
      }
      if (this.distance >= this.nextDouble) {
        if (spawnedHere) {
          this.nextDouble = this.distance + rand(45, 90);
        } else {
          this.trySpawnPowerup("double", SPAWN_Z);
        }
      }
      // «НЕОН-БИТ» — только улица и только окно без портала/локации.
      // Проверка `bonusAllowed` приходит из gameScene и обновляется каждый кадр.
      if (
        !this.sewerMode &&
        !this.roofMode &&
        !this.roofTransition &&
        this.bonusAllowed &&
        this.distance >= this.nextBonus
      ) {
        if (spawnedHere) {
          this.nextBonus = this.distance + rand(90, 180);
        } else {
          this.trySpawnPowerup("bonus", SPAWN_Z);
        }
      }
    }

    // --- obstacles ---
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      o.z += dz;
      o.group.position.z = o.z;
      if (o.animate) o.animate(this.time, dt);
      // уличные скрипты стрельбы не работают в тоннеле, на крышах и во
      // время перехода — иначе лазеры летели бы в пустоту/по невидимым зонам
      const streetScripts =
        !this.roofMode && !this.sewerMode && !this.roofTransition;
      if (o.type === "robocop" && player && streetScripts) {
        if (!o.armed && o.z > -70) {
          o.armed = true;
          o.fireTimer = rand(0.15, 0.7);
        }
        if (o.armed) {
          o.fireTimer -= dt;
          if (o.fireTimer <= 0 && o.z > -70 && o.z < -30) {
            o.fireTimer = rand(1.05, 1.7);
            this.fireRobocopLaser(o, player);
          }
        }
      }
      // police opens fire only when the runner is level with the target
      if (
        o.type === "target" &&
        !o.shot &&
        streetScripts &&
        this.police &&
        this.police.active &&
        o.z > -0.7 &&
        o.z < 1.5
      ) {
        o.shot = true;
        // The shot tracks the runner's current height, so jumping or sliding
        // over the floor target does not dodge the police laser. Only a lane
        // change gets the runner out of its path.
        const shotY = player
          ? player.y + (player.sliding > 0 ? 0.48 : 0.9)
          : 0.9;
        this.police.fireAt(o.x, shotY, o.z);
        this.spawnTargetBlast(o.x, o.z);
        if (player && Math.abs(player.x - o.x) < 1.3) {
          this.policeShotHit = true;
        }
        if (this.onTargetShot) this.onTargetShot();
      }
      if (o.z - o.halfD > DESPAWN_Z + 6) {
        this.group.remove(o.group);
        this.obstacles.splice(i, 1);
      }
    }

    // --- sewer floor cut-outs follow the moving ditches ---
    this.refreshSewerCutouts();

    // --- robocop laser bolts ---
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const l = this.lasers[i];
      l.z += dz + l.speed * dt;
      l.group.position.z = l.z;
      const pulse = 0.55 + Math.sin(this.time * 24 + l.z * 0.4) * 0.25;
      l.glow.material.opacity = Math.max(0, pulse);
      l.glow.scale.setScalar(1.2 + pulse * 0.3);
      if (l.z > DESPAWN_Z) {
        this.group.remove(l.group);
        l.glow.material.dispose();
        this.lasers.splice(i, 1);
      }
    }

    // --- coins ---
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += dz;
      c.group.position.z = c.z;

      // magnet: pull nearby coins toward the runner across lanes
      if (
        this.magnetActive &&
        player &&
        c.z > -28 * (this.magnetRangeScale || 1) &&
        c.z < 2
      ) {
        const pull = Math.min(1, dt * 9);
        c.x += (player.x - c.x) * pull;
        c.group.position.x = c.x;
        const targetY = player.y + 0.9;
        c.y += (targetY - c.y) * pull;
        c.body.position.y = c.y;
        c.ring.position.y = c.y;
        c.halo.position.y = c.y;
      }

      c.group.rotation.y += dt * 3.4;
      c.group.position.y = Math.sin(this.time * 3 + c.phase) * 0.07;
      if (c.z > DESPAWN_Z || c.collected) {
        this.group.remove(c.group);
        this.coins.splice(i, 1);
      }
    }

    // --- power-up pickups (boost / shield) ---
    const beamPulse = 0.78 + Math.sin(this.time * 2.4) * 0.22;
    this.mats.boostBeam.opacity = 0.8 * beamPulse;
    this.mats.boostBeamSoft.opacity = 0.38 * beamPulse;
    this.mats.shieldBeam.opacity = 0.8 * beamPulse;
    this.mats.shieldBeamSoft.opacity = 0.38 * beamPulse;
    this.mats.bonusBeam.opacity = 0.9 * beamPulse;
    this.mats.bonusBeamSoft.opacity = 0.45 * beamPulse;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const u = this.pickups[i];
      u.z += dz;
      u.group.position.z = u.z;
      u.group.rotation.y += dt * 2.4;
      u.ring.rotation.z += dt * 3.2;
      u.group.position.y = Math.sin(this.time * 2.2 + u.phase) * 0.08;
      if (u.z > DESPAWN_Z || u.collected) {
        this.group.remove(u.group);
        this.pickups.splice(i, 1);
      }
    }

    // --- coin bursts ---
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life -= dt;
      const k = 1 - b.life / b.maxLife;
      b.sprite.scale.setScalar(0.6 + k * 1.6);
      b.sprite.material.opacity = Math.max(0, 0.85 * (1 - k));
      b.sprite.position.z += dz;
      if (b.life <= 0) {
        this.group.remove(b.sprite);
        b.sprite.material.dispose();
        this.bursts.splice(i, 1);
      }
    }
  }

  /* ================================================================ */
  /*  SPAWNING                                                        */
  /* ================================================================ */
  pickKind(t) {
    const table =
      t < 7
        ? [["barrier", 5], ["gate", 4]]
        : t < 18
          ? [
              ["barrier", 3], ["gate", 3], ["blockPair", 2.5], ["barrierGate", 2],
              ["slalom", 1.6], ["coins", 1.2],
            ]
          : t < 40
            ? [
                ["barrier", 1.4], ["gate", 1.4], ["blockPair", 2], ["barrierGate", 1.6],
                ["train", 2.4], ["laser", 1.5], ["slalom", 1.4], ["trainPair", 1.6],
                ["zigzag", 1.5], ["gateTunnel", 1.3], ["coins", 1],
              ]
            : [
                ["barrier", 1], ["gate", 1], ["blockPair", 1.5], ["barrierGate", 1.1],
                ["train", 2], ["laser", 1.3], ["slalom", 1.2], ["tripleGate", 1.2],
                ["tripleBarrier", 1], ["trainPair", 1.8], ["trainChain", 1.7],
                ["zigzag", 1.6], ["gateTunnel", 1.2], ["jumpChain", 1.5],
                ["laserGrid", 1.3], ["coins", 0.8],
              ];
    let total = 0;
    for (const entry of table) total += entry[1];
    let roll = Math.random() * total;
    for (const entry of table) {
      roll -= entry[1];
      if (roll <= 0) return entry[0];
    }
    return table[0][0];
  }

  /* ================================================================ */
  /*  SEWER PATTERNS                                                  */
  /* ================================================================ */
  spawnSewerPatternAt(z) {
    const zz = z + rand(-2, 2);
    const lane = randInt(0, 2);
    const others = [0, 1, 2].filter((l) => l !== lane);
    const laneB = pick(others);
    const laneC = others.find((l) => l !== laneB);
    const roll = Math.random();

    if (roll < 0.18) {
      // low maintenance pipe — jump it
      this.addSewerJump(lane, zz, "pipe");
      this.addCoinArc(lane, zz, 7, 2.0, 1.0);
      this.addCoinLine(laneB, zz - 3, 6, 2.3);
    } else if (roll < 0.36) {
      // hanging pipe — slide under it
      this.addObstacle("lowpipe", lane, zz);
      this.addCoinLine(lane, zz - 3, 8, 2.2, 0.62);
      if (chance(0.45)) this.addObstacle("crate", laneB, zz - 8);
    } else if (roll < 0.58) {
      // single flooded trench
      this.addObstacle("ditch", lane, zz);
      this.addCoinLine(laneC, zz - 3, 8, 2.3);
    } else if (roll < 0.74) {
      // two trenches, one safe lane
      this.addObstacle("ditch", laneB, zz);
      this.addObstacle("ditch", laneC, zz - rand(4, 8));
      this.addCoinLine(lane, zz - 3, 9, 2.3);
    } else if (roll < 0.86) {
      // staggered trench slalom
      const order = [0, 1, 2].sort(() => Math.random() - 0.5);
      this.addObstacle("ditch", order[0], zz);
      this.addObstacle("ditch", order[1], zz - 9);
      this.addObstacle("ditch", order[2], zz - 18);
      this.addCoinLine(order[2], zz - 3, 4, 2.2);
      this.addCoinLine(order[0], zz - 12, 4, 2.2);
    } else if (roll < 0.94) {
      // maintenance crates, one lane stays free
      const order = [0, 1, 2].sort(() => Math.random() - 0.5);
      this.addObstacle("crate", order[0], zz);
      this.addObstacle("crate", order[1], zz - 9);
      this.addCoinArc(order[2], zz - 3, 8, 2.2, 1.0);
    } else {
      // coin breather with an optional hanging pipe
      this.addCoinLine(lane, zz, 12, 2.2);
      this.addCoinArc(laneB, zz - 6, 9, 2.2, 1.2);
      if (chance(0.35)) this.addObstacle("lowpipe", laneC, zz - 16);
    }

    return false;
  }

  spawnPatternAt(z) {
    // на крышах генерацией занимается extendRoofs; во время входа на крышу
    // уличный конвейер уже остановлен
    if (this.roofMode || this.roofTransition) return false;
    if (this.sewerMode) {
      return this.spawnSewerPatternAt(z);
    }
    if (this.robocopsEnabled && this.distance >= this.nextRobocopZone) {
      this.spawnRobocopZone(z);
      this.nextRobocopZone = this.distance + rand(380, 560);
      if (this.targetsEnabled && this.nextTargetZone <= this.distance) {
        this.nextTargetZone = this.distance + rand(90, 150);
      }
      return true;
    }
    if (this.targetsEnabled && this.distance >= this.nextTargetZone) {
      this.spawnTargetZone(z);
      this.nextTargetZone = this.distance + rand(250, 380) * (this.targetGapScale || 1);
      if (this.robocopsEnabled && this.nextRobocopZone <= this.distance) {
        this.nextRobocopZone = this.distance + rand(90, 150);
      }
      return true;
    }

    const t = this.elapsed;
    const zz = z + rand(-2, 2);
    const lane = randInt(0, 2);
    const others = [0, 1, 2].filter((l) => l !== lane);
    const laneB = pick(others);
    const laneC = others.find((l) => l !== laneB);
    const kind = this.pickKind(t);
    let long = false;

    switch (kind) {
      case "barrier": {
        this.addBarrier(lane, zz);
        if (chance(0.55)) this.addBarrier(laneB, zz);
        this.addCoinLine(laneC, zz - 3, 8, 2.3);
        break;
      }
      case "gate": {
        this.addObstacle("gate", lane, zz);
        if (chance(0.35)) this.addBarrier(laneB, zz - 6);
        this.addCoinLine(laneC, zz - 4, 8, 2.3);
        break;
      }
      case "blockPair": {
        const free = lane;
        const blocked = [0, 1, 2].filter((l) => l !== free);
        blocked.forEach((l) => this.addObstacle("block", l, zz));
        this.addCoinLine(free, zz - 2, 10, 2.3);
        break;
      }
      case "barrierGate": {
        this.addBarrier(lane, zz);
        this.addObstacle("gate", laneB, zz - 2);
        this.addCoinLine(laneC, zz - 4, 9, 2.3);
        break;
      }
      case "train": {
        this.addObstacle("train", lane, zz);
        this.addCoinsOnTrain(lane, zz);
        this.addBarrier(laneB, zz + 1);
        this.addCoinLine(laneC, zz - 5, 7, 2.3);
        break;
      }
      case "trainPair": {
        // two adjacent lanes blocked by trains, one lane left free
        this.addObstacle("train", laneB, zz);
        this.addObstacle("train", laneC, zz - rand(3, 6));
        this.addCoinsOnTrain(laneB, zz);
        this.addCoinLine(lane, zz - 3, 9, 2.3);
        break;
      }
      case "trainChain": {
        // same-lane trains with a gap — parkour jump from roof to roof
        this.addObstacle("train", lane, zz);
        this.addObstacle("train", lane, zz - 24);
        this.addCoinsOnTrain(lane, zz);
        this.addCoinsOnTrain(lane, zz - 24);
        for (let i = 0; i < 5; i++) {
          this.addCoin(lane, zz - 10 - i * 2.2, 2.0 + Math.sin((i / 4) * Math.PI) * 0.7);
        }
        this.addCoinLine(pick(others), zz - 8, 6, 2.3);
        long = true;
        break;
      }
      case "laserGrid": {
        // full-height energy walls staggered across the lanes — weave!
        const order = [0, 1, 2].sort(() => Math.random() - 0.5);
        this.addObstacle("laser", order[0], zz);
        this.addObstacle("laser", order[1], zz - 9);
        this.addObstacle("laser", order[2], zz - 18);
        this.addCoinLine(order[2], zz - 3, 4, 2.2);
        this.addCoinLine(order[0], zz - 12, 4, 2.2);
        break;
      }
      case "zigzag": {
        // mixed slalom: dodge, slide, dodge
        const order = [0, 1, 2].sort(() => Math.random() - 0.5);
        this.addObstacle("block", order[0], zz);
        this.addObstacle("gate", order[1], zz - 9);
        this.addObstacle("block", order[2], zz - 18);
        this.addCoinLine(order[1], zz - 2, 4, 2.2);
        this.addCoinLine(order[2], zz - 11, 4, 2.2);
        break;
      }
      case "gateTunnel": {
        // three gates in a row — slide all the way through
        this.addObstacle("gate", lane, zz);
        this.addObstacle("gate", lane, zz - 7);
        this.addObstacle("gate", lane, zz - 14);
        for (let i = 0; i < 7; i++) {
          this.addCoin(lane, zz - i * 3.2, 0.62);
        }
        if (chance(0.5)) this.addBarrier(laneB, zz - 20);
        break;
      }
      case "jumpChain": {
        // forced jump lane: hop the barriers, other lanes are walled
        this.addBarrier(lane, zz);
        this.addBarrier(lane, zz - 7);
        this.addBarrier(lane, zz - 14);
        this.addCoinArc(lane, zz, 7, 2.0, 1.05);
        this.addCoinArc(lane, zz - 14, 7, 2.0, 1.05);
        this.addObstacle("block", laneB, zz - 7);
        this.addObstacle("block", laneC, zz - 7);
        break;
      }
      case "laser": {
        this.addObstacle("laser", lane, zz);
        if (chance(0.65)) this.addBarrier(laneB, zz - 3);
        this.addCoinLine(laneC, zz - 3, 8, 2.3);
        break;
      }
      case "slalom": {
        const order = [0, 1, 2].sort(() => Math.random() - 0.5);
        this.addObstacle("block", order[0], zz);
        this.addObstacle("block", order[1], zz - 9);
        this.addObstacle("block", order[2], zz - 18);
        this.addCoinLine(order[0], zz - 9, 3, 2.2);
        break;
      }
      case "tripleGate": {
        this.addObstacle("widegate", 1, zz);
        this.addCoinLine(pick([0, 1, 2]), zz - 8, 6, 2.3);
        break;
      }
      case "tripleBarrier": {
        [0, 1, 2].forEach((l) => this.addBarrier(l, zz));
        this.addCoinArc(1, zz, 9, 2.0, 1.15);
        break;
      }
      default: {
        // coin breather: lines + an arc
        this.addCoinLine(lane, zz, 12, 2.2);
        this.addCoinArc(laneB, zz - 6, 9, 2.2, 1.2);
        if (chance(0.4)) this.addBarrier(laneC, zz - 16);
      }
    }

    return long;
  }

  /* ---------------------------------------------------------------- */
  /*  SPECIAL CHUNK: POLICE FIRING RANGE                               */
  /* ---------------------------------------------------------------- */
  spawnTargetZone(z) {
    const zz = z + rand(-1, 1);
    const rows = 5;
    const step = 11.5;
    let free = randInt(0, 2);
    const freeStart = free;

    // a short police siren warns that a firing range is coming up
    if (this.onPoliceSiren) this.onPoliceSiren();

    // decorative arch above the road, marks the firing range
    this.addObstacle("targetArch", 1, zz + 4);

    for (let i = 0; i < rows; i++) {
      if (i > 0) {
        // the safe lane only shifts by one lane at a time, so the runner
        // always has enough time to change lanes
        const options = [free - 1, free, free + 1].filter((l) => l >= 0 && l <= 2);
        free = pick(options);
      }

      const rowZ = zz - i * step;
      const blocked = [0, 1, 2].filter((l) => l !== free);
      // first row is forgiving: two lanes stay open; later rows alternate
      const count = i === 0 ? 1 : i % 3 === 2 ? 1 : 2;
      for (let k = 0; k < count; k++) {
        this.addObstacle("target", blocked[k], rowZ);
      }

      // chips guide the runner into the safe lane
      this.addCoinLine(free, rowZ - 2, 3, 2.0, 0.95);
    }

    // lead-in coins before the arch
    this.addCoinLine(freeStart, zz + 11, 3, 2.2, 0.95);

    // keep the next pattern clear of the last target row
    this.nextSpawn += 20;
  }

  /* ---------------------------------------------------------------- */
  /*  SPECIAL CHUNK: ROBOCOP PATROL (unlocks after 7000 score)        */
  /* ---------------------------------------------------------------- */
  spawnRobocopZone(z) {
    const zz = z + rand(-1, 1);
    const order = [0, 1, 2].sort(() => Math.random() - 0.5);
    const count = chance(0.55) ? 1 : 2;
    const blocked = order.slice(0, count);
    // `free` is never blocked in this chunk, so there is always a passage
    const free = order[count];

    // a short police siren warns that a patrol volley is coming up
    if (this.onPoliceSiren) this.onPoliceSiren();

    for (const lane of blocked) this.addObstacle("robocop", lane, zz);

    // sometimes a second, staggered patrol deepens the section while keeping
    // the same free lane open
    if (chance(0.72)) {
      const secondLane = pick(order.filter((lane) => lane !== free));
      this.addObstacle("robocop", secondLane, zz - rand(12, 15));
    }

    // chips guide the runner through the free lane
    this.addCoinLine(free, zz + 13, 6, 2.2, 0.95);
    this.addCoinLine(free, zz - 3, 7, 2.2, 0.95);

    // keep the next pattern clear of the patrol row
    this.nextSpawn += 22;
  }

  /* ================================================================ */
  /*  OBSTACLE FACTORY                                                */
  /* ================================================================ */
  addBarrier(lane, z) {
    const history = this.barrierHistory[lane];
    // never allow four jump barriers in a row in the same lane
    const near = history.filter((h) => {
      const gap = this.distance - h.distance + (h.z - z);
      return gap > 0 && gap < 38;
    });
    if (near.length >= 3) return null;

    const o = this.addObstacle("barrier", lane, z);
    history.push({ z, distance: this.distance });
    if (history.length > 12) history.splice(0, history.length - 12);
    return o;
  }

  addSewerJump(lane, z, type = "pipe") {
    const history = this.barrierHistory[lane];
    const near = history.filter((h) => {
      const gap = this.distance - h.distance + (h.z - z);
      return gap > 0 && gap < 38;
    });
    if (near.length >= 3) return null;

    const o = this.addObstacle(type, lane, z);
    history.push({ z, distance: this.distance });
    if (history.length > 12) history.splice(0, history.length - 12);
    return o;
  }

  fireRobocopLaser(o, player) {
    const lane = clamp(o.lane ?? 1, 0, 2);
    const x = LANES[lane];
    const z = o.z + 0.75;
    // Never stack two bolts in the same lane: two arriving together would
    // leave no time to react to both.
    for (const l of this.lasers) {
      if (Math.abs(l.x - x) < 0.1 && Math.abs(l.z - z) < 10) return null;
    }

    const y = 1.55;
    const group = new THREE.Group();
    const mat = this.mats.roboLaserHigh;
    const bar = box(mat, 0.34, 0.18, 1.4, 0, 0, 0);
    bar.castShadow = false;
    bar.receiveShadow = false;
    const glow = glowSprite(0x4df3ff, 1.5, 0.78);
    group.add(bar, glow);
    group.position.set(x, y, z);
    this.group.add(group);

    const laser = {
      group,
      bar,
      glow,
      lane,
      x,
      y,
      z,
      speed: 9.5,
      halfW: 0.28,
      halfD: 0.7,
      halfH: 0.09,
      isLaser: true,
      type: "robocopLaser",
      high: true,
    };
    this.lasers.push(laser);

    // muzzle flash on the robocop's gun
    const flash = glowSprite(0x4df3ff, 1.2, 0.85);
    flash.position.set(o.x + 0.68, 1.5, o.z + 0.9);
    this.group.add(flash);
    this.bursts.push({ sprite: flash, life: 0.14, maxLife: 0.14 });

    if (this.onRobocopShot) this.onRobocopShot();
    return laser;
  }

  spawnTargetBlast(x, z) {
    for (let i = 0; i < 8; i++) {
      const color = i % 4 === 0 ? 0xffffff : i % 2 === 0 ? 0xffb02e : 0xff2438;
      const sprite = glowSprite(color, rand(1.5, 2.6), 0.9);
      sprite.position.set(x + rand(-0.9, 0.9), rand(0.15, 1.0), z + rand(-0.9, 0.9));
      this.group.add(sprite);
      this.bursts.push({ sprite, life: rand(0.35, 0.6), maxLife: 0.6 });
    }
  }

  addObstacle(type, lane, z, opts) {
    const o = this.createObstacle(type, lane, z, opts);
    o.group.position.set(o.x, 0, o.z);
    this.group.add(o.group);
    this.obstacles.push(o);
    return o;
  }

  createObstacle(type, lane, z, opts = {}) {
    // Все препятствия смотрят лицом к камере: положительный Z модели — перед,
    // поэтому группы препятствий не разворачиваем.
    const group = new THREE.Group();
    const o = {
      type,
      group,
      x: LANES[lane],
      z,
      lane,
      halfW: 1.08,
      halfD: 0.3,
      top: 1,
      bottom: 0,
      platform: false,
    };

    if (type === "barrier") {
      this.renderBarrier(o, this.shouldUsePixelBarrier());
      o.top = 0.94;
      o.halfW = 1.12;
      o.halfD = 0.3;
    } else if (type === "gate") {
      const postL = box(this.mats.metal, 0.2, 2.9, 0.22, -1.18, 1.45, 0);
      const postR = box(this.mats.metal, 0.2, 2.9, 0.22, 1.18, 1.45, 0);
      const beam = box(this.mats.gateBeam, 2.6, 0.42, 0.48, 0, 1.62, 0);
      const edge = box(this.mats.white, 2.44, 0.05, 0.54, 0, 1.4, 0);
      const braceL = box(this.mats.dark, 0.1, 0.62, 0.1, -0.82, 2.16, 0);
      const braceR = braceL.clone();
      braceR.position.x = 0.82;
      group.add(postL, postR, beam, edge, braceL, braceR);

      const lightL = new THREE.Mesh(this.geo.lamp, this.mats.magenta);
      lightL.position.set(-1.18, 2.55, -0.12);
      const lightR = lightL.clone();
      lightR.position.x = 1.18;
      group.add(lightL, lightR);

      o.top = 2.9;
      o.bottom = 1.39;
      o.halfW = 1.3;
      o.halfD = 0.3;
    } else if (type === "pipe") {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 2.5, 10), this.mats.sewerPipe);
      body.rotation.z = Math.PI / 2;
      body.position.y = 0.47;
      group.add(body);

      [-0.72, 0.72].forEach((x) => {
        group.add(box(this.mats.sewerStripe, 0.22, 0.86, 0.86, x, 0.47, 0));
      });
      group.add(
        box(this.mats.ditchEdge, 0.18, 0.32, 0.52, -1.04, 0.16, 0),
        box(this.mats.ditchEdge, 0.18, 0.32, 0.52, 1.04, 0.16, 0)
      );

      o.top = 0.9;
      o.halfW = 1.24;
      o.halfD = 0.34;
    } else if (type === "lowpipe") {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 2.7, 10), this.mats.sewerPipe);
      body.rotation.z = Math.PI / 2;
      body.position.y = 2.05;
      group.add(body);

      [-0.82, 0.82].forEach((x) => {
        group.add(box(this.mats.sewerStripe, 0.2, 0.9, 0.9, x, 2.05, 0));
      });
      [-1.3, 1.3].forEach((x) => {
        group.add(box(this.mats.ditchEdge, 0.16, 2.0, 0.2, x, 3.1, 0));
      });

      o.top = 4.1;
      o.bottom = 1.55;
      o.halfW = 1.32;
      o.halfD = 0.34;
    } else if (type === "crate") {
      const body = box(this.mats.sewerCrate, 2.1, 1.1, 1.1, 0, 0.55, 0);
      const top = box(this.mats.ditchEdge, 2.2, 0.08, 1.2, 0, 1.14, 0);
      const bandFront = box(this.mats.sewerStripe, 1.8, 0.2, 0.06, 0, 0.78, -0.58);
      const bandBack = box(this.mats.sewerStripe, 1.8, 0.2, 0.06, 0, 0.78, 0.58);
      group.add(body, top, bandFront, bandBack);

      o.top = 1.18;
      o.halfW = 1.08;
      o.halfD = 0.58;
    } else if (type === "ditch") {
      // A real open trench: the sewer floor shader cuts this rectangle out,
      // so the water is visibly below the walking surface.
      const water = new THREE.Mesh(this.geo.plane, this.mats.water);
      water.rotation.x = -Math.PI / 2;
      water.scale.set(2.7, 2.6, 1);
      water.position.y = -0.2;
      group.add(water);

      const pitMat = this.mats.ditchEdge;
      // No near-side wall: from the chase camera it would hide the water.
      const wallBack = box(pitMat, 2.7, 0.5, 0.12, 0, -0.25, -1.26);
      const wallLeft = box(pitMat, 0.12, 0.5, 2.6, -1.32, -0.25, 0);
      const wallRight = box(pitMat, 0.12, 0.5, 2.6, 1.32, -0.25, 0);
      const bottom = box(this.mats.black, 2.7, 0.08, 2.6, 0, -0.52, 0);
      group.add(wallBack, wallLeft, wallRight, bottom);

      // thin rim around the cut-out; the front/back strips use the
      // industrial hazard texture so the hole reads in the dark tunnel.
      const rimNS = box(this.mats.sewerStripe, 2.8, 0.07, 0.14, 0, 0.035, 1.3);
      const rimNZ = box(this.mats.sewerStripe, 2.8, 0.07, 0.14, 0, 0.035, -1.3);
      const rimEW = box(pitMat, 0.14, 0.07, 2.68, 1.37, 0.035, 0);
      const rimWW = box(pitMat, 0.14, 0.07, 2.68, -1.37, 0.035, 0);
      group.add(rimNS, rimNZ, rimEW, rimWW);

      const sheen = glowSprite(0x2a9aa8, 2.6, 0.4);
      sheen.position.y = -0.12;
      group.add(sheen);

      o.top = 0.16;
      o.bottom = -1.0;
      o.halfW = 1.3;
      o.halfD = 1.25;
      o.lethal = true;
      o.animate = (time) => {
        if (this.mats.water.map) this.mats.water.map.offset.y = time * 0.22;
      };
    } else if (type === "block") {
      const body = box(this.mats.dark, 2.12, 2.3, 1.14, 0, 1.15, 0);
      const top = box(this.mats.metal, 2.24, 0.09, 1.24, 0, 2.34, 0);
      group.add(body, top);
      const corners = [
        [-1.02, -0.53],
        [1.02, -0.53],
        [-1.02, 0.53],
        [1.02, 0.53],
      ];
      corners.forEach(([cx, cz]) => {
        const bar = box(this.mats.magenta, 0.07, 2.28, 0.07, cx, 1.15, cz);
        group.add(bar);
      });
      const bandFront = box(this.mats.magenta, 2.0, 0.06, 0.04, 0, 1.86, -0.59);
      const bandBack = box(this.mats.magenta, 2.0, 0.06, 0.04, 0, 1.86, 0.59);
      const plate = box(this.mats.hazardPink, 1.5, 0.42, 0.05, 0, 1.32, -0.59);
      group.add(bandFront, bandBack, plate);
      const plate2 = box(this.mats.hazard, 1.5, 0.3, 0.05, 0, 0.62, -0.59);
      group.add(plate2);

      o.top = 2.42;
      o.halfW = 1.12;
      o.halfD = 0.6;
    } else if (type === "train") {
      const bodyMats = [
        this.mats.trainSide, // +x
        this.mats.trainSide, // -x
        this.mats.trainTop, // +y
        this.mats.trainBody, // -y
        this.mats.trainBody, // +z
        this.mats.trainBody, // -z
      ];
      const body = new THREE.Mesh(box.geo, bodyMats);
      body.scale.set(2.15, 1.05, 12);
      body.position.y = 0.62;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      const roof = box(this.mats.trainTop, 2.2, 0.09, 12.06, 0, 1.13, 0);
      group.add(roof);

      [-1, 1].forEach((side) => {
        const edge = box(this.mats.cyan, 0.07, 0.05, 11.9, side * 1.05, 1.18, 0);
        group.add(edge);
        const lower = box(this.mats.magenta, 0.04, 0.05, 11.9, side * 1.09, 0.2, 0);
        group.add(lower);
      });

      // front headlights
      [-0.62, 0.62].forEach((x) => {
        const lamp = new THREE.Mesh(this.geo.lamp, this.mats.white);
        lamp.scale.setScalar(1.4);
        lamp.position.set(x, 0.76, -6.02);
        group.add(lamp);
        const glow = glowSprite(0x9dfaff, 1.25, 0.8);
        glow.position.set(x, 0.76, -6.12);
        group.add(glow);
      });

      const frontBar = box(this.mats.cyan, 2.0, 0.06, 0.06, 0, 0.4, -6.05);
      group.add(frontBar);

      // levitation underglow
      const glowPlane = new THREE.Mesh(this.geo.plane, this.mats.underglow);
      glowPlane.rotation.x = -Math.PI / 2;
      glowPlane.scale.set(2.5, 12.3, 1);
      glowPlane.position.y = 0.015;
      group.add(glowPlane);

      o.top = 1.18;
      o.halfW = 1.08;
      o.halfD = 6;
      o.platform = true;
      o.animate = (time) => {
        const pulse = 0.25 + Math.sin(time * 4) * 0.07;
        this.mats.underglow.opacity = 0.16 + pulse * 0.12;
      };
    } else if (type === "laser") {
      const postL = box(this.mats.metal, 0.18, 2.6, 0.24, -1.18, 1.3, 0);
      const postR = box(this.mats.metal, 0.18, 2.6, 0.24, 1.18, 1.3, 0);
      const cap = box(this.mats.dark, 2.6, 0.18, 0.32, 0, 2.62, 0);
      group.add(postL, postR, cap);

      const fence = new THREE.Mesh(this.geo.plane, this.mats.energy);
      fence.scale.set(2.26, 2.3, 1);
      fence.position.set(0, 1.3, 0);
      group.add(fence);

      [0.35, 0.95, 1.55, 2.15].forEach((y) => {
        const line = box(this.mats.orange, 2.2, 0.035, 0.035, 0, y, 0);
        group.add(line);
      });
      [-1.18, 1.18].forEach((x) => {
        const lamp = new THREE.Mesh(this.geo.lamp, this.mats.red);
        lamp.position.set(x, 2.5, -0.16);
        group.add(lamp);
      });

      o.top = 2.6;
      o.halfW = 1.22;
      o.halfD = 0.28;
      o.animate = (time) => {
        this.mats.energy.opacity = 0.4 + Math.sin(time * 9) * 0.14;
        if (this.mats.energy.map) this.mats.energy.map.offset.y = time * 0.6;
      };
    } else if (type === "widegate") {
      const postL = box(this.mats.metal, 0.4, 3.3, 0.5, -4.45, 1.65, 0);
      const postR = box(this.mats.metal, 0.4, 3.3, 0.5, 4.45, 1.65, 0);
      const beam = box(this.mats.hazard, 8.7, 0.55, 0.62, 0, 1.62, 0);
      const topBar = box(this.mats.magenta, 8.9, 0.07, 0.7, 0, 2.92, 0);
      const edge = box(this.mats.white, 8.4, 0.05, 0.7, 0, 1.36, 0);
      group.add(postL, postR, beam, topBar, edge);

      const sign = new THREE.Mesh(this.geo.plane, this.mats.wideSign);
      sign.scale.set(3.6, 0.78, 1);
      sign.position.set(0, 2.35, -0.34);
      group.add(sign);

      [-4.45, 4.45].forEach((x) => {
        const lamp = new THREE.Mesh(this.geo.lamp, this.mats.amber);
        lamp.position.set(x, 3.42, -0.2);
        group.add(lamp);
      });

      o.top = 3.3;
      o.bottom = 1.33;
      o.halfW = 4.45;
      o.halfD = 0.34;
    } else if (type === "robocop") {
      const legL = box(this.mats.roboDark, 0.3, 1.05, 0.38, -0.24, 0.525, 0);
      const legR = box(this.mats.roboDark, 0.3, 1.05, 0.38, 0.24, 0.525, 0);
      const kneeL = box(this.mats.roboShell, 0.38, 0.16, 0.44, -0.24, 0.92, 0.02);
      const kneeR = box(this.mats.roboShell, 0.38, 0.16, 0.44, 0.24, 0.92, 0.02);
      const hip = box(this.mats.roboShell, 0.82, 0.3, 0.46, 0, 1.1, 0);
      const torso = box(this.mats.roboShell, 0.94, 0.88, 0.54, 0, 1.66, 0);
      const chest = box(this.mats.roboRed, 0.36, 0.3, 0.08, 0, 1.68, 0.29);
      const shoulderL = box(this.mats.roboDark, 0.32, 0.3, 0.46, -0.65, 1.98, 0);
      const shoulderR = box(this.mats.roboDark, 0.32, 0.3, 0.46, 0.65, 1.98, 0);
      const armL = box(this.mats.roboDark, 0.24, 0.75, 0.3, -0.7, 1.52, 0.02);
      const armR = box(this.mats.roboDark, 0.24, 0.75, 0.3, 0.7, 1.52, 0.02);
      const gun = box(this.mats.roboDark, 0.26, 0.26, 0.82, 0.7, 1.5, 0.38);
      const barrel = box(this.mats.roboAmber, 0.12, 0.12, 0.16, 0.7, 1.5, 0.84);
      const head = box(this.mats.roboShell, 0.46, 0.42, 0.46, 0, 2.22, 0);
      const visor = box(this.mats.roboRed, 0.36, 0.09, 0.06, 0, 2.24, 0.24);
      const antenna = box(this.mats.roboCyan, 0.04, 0.32, 0.04, 0.13, 2.57, 0);
      group.add(
        legL, legR, kneeL, kneeR, hip, torso, chest,
        shoulderL, shoulderR, armL, armR, gun, barrel, head, visor, antenna
      );

      const eyeGlow = glowSprite(0xff2438, 0.9, 0.7);
      eyeGlow.position.set(0, 2.24, 0.32);
      const gunGlow = glowSprite(0xff8a2e, 0.8, 0.4);
      gunGlow.position.set(0.7, 1.5, 0.9);
      group.add(eyeGlow, gunGlow);

      o.top = 2.45;
      o.halfW = 0.8;
      o.halfD = 0.55;
      o.fireTimer = rand(0.2, 0.8);
      o.armed = false;
      o.animate = (time) => {
        const pulse = 0.5 + Math.sin(time * 7 + o.z * 0.2) * 0.5;
        eyeGlow.material.opacity = 0.35 + pulse * 0.35;
        gunGlow.material.opacity = 0.12 + pulse * 0.2;
      };
    } else if (type === "target") {
      const disc = new THREE.Mesh(this.geo.targetDisc, this.mats.targetBase);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.02;
      disc.receiveShadow = false;
      group.add(disc);

      const outer = new THREE.Mesh(this.geo.targetRing, this.mats.targetRing);
      outer.rotation.x = -Math.PI / 2;
      outer.position.y = 0.035;
      group.add(outer);

      const inner = new THREE.Mesh(this.geo.targetRingInner, this.mats.targetHot);
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = 0.04;
      group.add(inner);

      const dot = new THREE.Mesh(this.geo.targetDot, this.mats.targetHot);
      dot.rotation.x = -Math.PI / 2;
      dot.position.y = 0.045;
      group.add(dot);

      const cross = new THREE.Group();
      const barA = box(this.mats.targetRing, 1.55, 0.02, 0.06, 0, 0, 0);
      const barB = box(this.mats.targetRing, 0.06, 0.02, 1.55, 0, 0, 0);
      barA.castShadow = false;
      barA.receiveShadow = false;
      barB.castShadow = false;
      barB.receiveShadow = false;
      cross.add(barA, barB);
      cross.position.y = 0.05;
      group.add(cross);

      const glow = glowSprite(0xff2438, 1.6, 0.28);
      glow.position.y = 0.16;
      group.add(glow);

      o.top = 0.12;
      o.halfW = 0.98;
      o.halfD = 0.98;
      o.shot = false;
      o.glow = glow;
      o.animate = (time) => {
        const p = 0.5 + Math.sin(time * 4.2 + o.z * 0.13) * 0.5;
        o.glow.material.opacity = 0.16 + p * 0.2;
        o.glow.scale.setScalar(1.4 + p * 0.3);
        cross.rotation.y = time * 1.1;
        outer.scale.setScalar(1 + Math.sin(time * 3.4 + o.z * 0.2) * 0.035);
      };
    } else if (type === "targetArch") {
      const postL = box(this.mats.metal, 0.3, 5.2, 0.36, -4.5, 2.6, 0);
      const postR = box(this.mats.metal, 0.3, 5.2, 0.36, 4.5, 2.6, 0);
      group.add(postL, postR);

      [-4.5, 4.5].forEach((x) => {
        const strip = box(this.mats.targetRing, 0.06, 4.6, 0.08, x, 2.5, -0.2);
        strip.castShadow = false;
        group.add(strip);

        const lamp = new THREE.Mesh(this.geo.lamp, this.mats.red);
        lamp.scale.setScalar(1.7);
        lamp.position.set(x, 5.0, -0.2);
        group.add(lamp);

        const glow = glowSprite(0xff2438, 1.5, 0.7);
        glow.position.set(x, 5.0, -0.2);
        group.add(glow);
      });

      const beam = box(this.mats.dark, 9.4, 0.22, 0.4, 0, 5.25, 0);
      group.add(beam);

      const sign = new THREE.Mesh(this.geo.plane, this.mats.targetSign);
      sign.scale.set(4.2, 0.92, 1);
      sign.position.set(0, 4.62, -0.28);
      group.add(sign);

      const floorStrip = box(this.mats.targetRing, 8.8, 0.02, 0.16, 0, 0.02, 0);
      floorStrip.castShadow = false;
      floorStrip.receiveShadow = false;
      group.add(floorStrip);

      o.noCollide = true;
      o.top = 0;
      o.halfW = 0;
      o.halfD = 0.2;
    } else if (type === "roof") {
      // кусок крыши: платформа с настоящим фасадом вниз. В проигрыше между
      // площадками игрок падает, а врезание в стену здания — это тоже падение
      const len = Math.max(7, opts.len || 24);
      // верх плиты — ровно y=0, на нём и стоит бегун
      const slab = box(this.mats.roofDeck, 11.6, 4.8, len, 0, -2.4, 0);
      slab.castShadow = false;
      slab.receiveShadow = true;
      group.add(slab);

      [-1, 1].forEach((side) => {
        const rail = box(this.mats.roofParapet, 0.3, 0.55, len, side * 5.65, 0.32, 0);
        rail.castShadow = false;
        group.add(rail);
        // оба края светятся одним цветом (бирюза = «смотри, куда бежишь»),
        // маджента на крышах остаётся только подсказкой «проскользнуть»
        const neon = box(
          this.mats.roofEdge,
          0.09,
          0.07,
          len - 0.4,
          side * 5.48,
          0.06,
          0
        );
        neon.castShadow = false;
        group.add(neon);
      });

      [-1, 1].forEach((dir) => {
        const lip = box(this.mats.roofEdge, 11.0, 0.08, 0.14, 0, 0.05, dir * (len / 2 - 0.09));
        lip.castShadow = false;
        group.add(lip);
      });

      if (len >= 10) {
        // пара низких коробок у самого парапета — декорация вне полос бега
        [-1, 1].forEach((side) => {
          const ac = box(this.mats.roofVent, 1.1, 0.32, 1.0, side * 4.95, 0.16, -len / 2 + 3.2);
          ac.castShadow = false;
          group.add(ac);
        });
      }

      o.top = 0;
      o.bottom = -4.6;
      o.halfW = 6.05;
      o.halfD = len / 2;
      o.platform = true;
    } else if (type === "vent") {
      // крышная вентиляция — перепрыгнуть
      const body = box(this.mats.roofVent, 2.0, 0.62, 0.95, 0, 0.35, 0);
      const cap = box(this.mats.dark, 2.15, 0.1, 1.05, 0, 0.71, 0);
      // подсветка должна смотреть на бегуна (+z): раньше полоса была на
      // дальней стороне и пряталась за коробом, из-за чего вентиляция
      // казалась невидимым хитбоксом
      const stripe = box(this.mats.roofVentGlow, 1.86, 0.14, 0.06, 0, 0.46, 0.5);
      const topStripe = box(this.mats.roofVentGlow, 1.86, 0.05, 0.16, 0, 0.775, 0.38);
      const halo = glowSprite(0x4df3ff, 1.8, 0.4);
      halo.position.set(0, 0.66, 0.36);
      group.add(body, cap, stripe, topStripe, halo);
      const fan = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.28, 0.1, 8),
        this.mats.metal
      );
      fan.position.set(0.55, 0.78, 0);
      group.add(fan);
      const lamp = new THREE.Mesh(this.geo.lamp, this.mats.cyan);
      lamp.position.set(-0.85, 0.85, 0);
      group.add(lamp);

      o.top = 0.82;
      o.halfW = 1.12;
      o.halfD = 0.55;
      o.animate = (time) => {
        fan.rotation.y = time * 9;
        halo.material.opacity = 0.3 + Math.max(0, Math.sin(time * 5 + o.z * 0.2)) * 0.18;
      };
    } else if (type === "laundry") {
      // вывешенное бельё — проскользнуть; удар стоя = заматывание (концовка 3)
      [-1.35, 1.35].forEach((x) => {
        const pole = box(this.mats.roofParapet, 0.14, 2.7, 0.14, x, 1.35, 0);
        pole.castShadow = false;
        group.add(pole);
      });
      const line = box(this.mats.metal, 2.85, 0.05, 0.05, 0, 2.42, 0);
      line.castShadow = false;
      group.add(line);
      // маджентовая полоса перед бельём — тот же сигнал «подкат», что у
      // высокого полицейского дрона
      const cueBar = box(this.mats.roofEdgePink, 2.7, 0.12, 0.06, 0, 2.42, 0.26);
      cueBar.castShadow = false;
      group.add(cueBar);

      const cloths = [];
      const clothMats = [this.mats.clothA, this.mats.clothB, this.mats.clothC];
      [-1.05, -0.35, 0.35, 1.05].forEach((x, i) => {
        const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.95), clothMats[i % 3]);
        cloth.position.set(x, 1.82, 0);
        group.add(cloth);
        cloths.push({ mesh: cloth, phase: i * 1.3 });
      });
      const glow = glowSprite(0xff5aa6, 2.4, 0.32);
      glow.position.set(0, 1.9, 0.22);
      group.add(glow);

      o.top = 3.4;
      o.bottom = 1.48;
      o.halfW = 1.42;
      o.halfD = 0.24;
      o.wrap = true;
      o.animate = (time) => {
        for (const c of cloths) {
          c.mesh.rotation.z = Math.sin(time * 2.4 + c.phase) * 0.09;
        }
      };
    } else if (type === "policeDrone") {
      // дрон кибер-полиции впереди: low — перепрыгнуть, high — проскользнуть
      const high = opts.mode === "high";
      const bodyY = high ? 2.15 : 0.55;
      const body = box(this.mats.policeShell, 1.7, 0.32, 1.0, 0, bodyY, 0);
      body.castShadow = false;
      group.add(body);
      const eye = box(this.mats.policeRed, 0.9, 0.1, 0.08, 0, bodyY - 0.05, -0.53);
      group.add(eye);
      const light = new THREE.Mesh(this.geo.lamp, this.mats.policeLamp);
      light.position.set(0, bodyY - 0.24, -0.2);
      group.add(light);

      const rotors = [];
      [[-0.85, -0.55], [0.85, -0.55], [-0.85, 0.55], [0.85, 0.55]].forEach(([rx, rz]) => {
        const arm = box(this.mats.policeShell, 0.1, 0.08, 0.7, rx * 0.7, bodyY + 0.1, rz * 0.7);
        const rotor = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 0.4, 0.04, 8),
          this.mats.policeBlue
        );
        rotor.position.set(rx, bodyY + 0.18, rz);
        group.add(arm, rotor);
        rotors.push(rotor);
      });
      const redGlow = glowSprite(0xff2438, 1.5, 0.5);
      redGlow.position.set(-0.95, bodyY + 0.05, 0.62);
      const blueGlow = glowSprite(0x3d7bff, 1.5, 0.5);
      blueGlow.position.set(0.95, bodyY + 0.05, 0.62);
      group.add(redGlow, blueGlow);
      // подсказка действия на стороне игрока: бирюза — перепрыгнуть,
      // маджента — проскользнуть (тот же цветовой язык, что у вентиляции
      // и белья)
      const cue = box(
        high ? this.mats.roofEdgePink : this.mats.roofVentGlow,
        1.75,
        0.1,
        0.08,
        0,
        high ? bodyY - 0.42 : bodyY + 0.3,
        0.55
      );
      cue.castShadow = false;
      group.add(cue);

      o.top = high ? 3.3 : 0.95;
      o.bottom = high ? 1.5 : -6;
      o.halfW = 1.25;
      o.halfD = 0.62;
      o.animate = (time) => {
        const blink = Math.sin(time * 10 + o.z * 0.3);
        redGlow.material.opacity = 0.2 + Math.max(0, blink) * 0.5;
        blueGlow.material.opacity = 0.2 + Math.max(0, -blink) * 0.5;
        for (const r of rotors) r.rotation.y += 0.9;
      };
    } else if (type === "civdrone") {
      // гражданский дрон-баржа: по ним прыгают через провал без крыши
      const pad = box(this.mats.civDrone, 1.9, 0.2, 4.6, 0, 0.52, 0);
      pad.castShadow = false;
      group.add(pad);
      const rim = box(this.mats.civDroneGlow, 1.95, 0.05, 0.06, 0, 0.63, -2.25);
      const rimB = box(this.mats.civDroneGlow, 1.95, 0.05, 0.06, 0, 0.63, 2.25);
      group.add(rim, rimB);

      const rotors = [];
      [
        [-0.8, -1.5],
        [0.8, -1.5],
        [-0.8, 1.5],
        [0.8, 1.5],
      ].forEach(([rx, rz]) => {
        const arm = box(this.mats.civDrone, 0.08, 0.06, 0.5, rx * 0.75, 0.68, rz * 0.9);
        const rotor = new THREE.Mesh(
          new THREE.CylinderGeometry(0.34, 0.34, 0.035, 8),
          this.mats.civDroneGlow
        );
        rotor.position.set(rx, 0.72, rz);
        group.add(arm, rotor);
        rotors.push(rotor);
      });
      const halo = glowSprite(0x4df3ff, 3.4, 0.3);
      halo.position.set(0, 0.2, 0);
      group.add(halo);
      const phase = rand(0, 6);

      o.top = 0.62;
      o.bottom = -0.4;
      o.halfW = 1.0;
      o.halfD = 2.4;
      o.platform = true;
      o.animate = (time, dt) => {
        group.position.y = Math.sin(time * 2.6 + phase) * 0.05;
        for (const r of rotors) r.rotation.y += 0.7;
        halo.material.opacity = 0.18 + Math.abs(Math.sin(time * 3 + phase)) * 0.12;
      };
    }

    return o;
  }

  /* ================================================================ */
  /*  COINS                                                           */
  /* ================================================================ */
  addCoin(lane, z, y = 0.95) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.geo.coin, this.mats.coin);
    body.rotation.z = Math.PI / 4;
    const ring = new THREE.Mesh(this.geo.coinRing, this.mats.coinRing);
    ring.rotation.x = Math.PI / 2;
    const halo = new THREE.Sprite(this.mats.coinGlow);
    halo.scale.set(1.25, 1.25, 1);
    halo.position.y = y;
    body.castShadow = false;
    group.add(body, ring, halo);
    this.group.add(group);

    const coin = {
      group,
      body,
      ring,
      halo,
      x: LANES[lane],
      z,
      y,
      phase: rand(0, 6),
      collected: false,
    };
    group.position.set(coin.x, 0, z);
    body.position.y = y;
    ring.position.y = y;
    this.coins.push(coin);
    return coin;
  }

  addCoinLine(lane, z, count, spacing, y = 0.95) {
    for (let i = 0; i < count; i++) {
      this.addCoin(lane, z - i * spacing, y);
    }
  }

  addCoinArc(lane, z, count, spacing, height) {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const y = 0.95 + Math.sin(t * Math.PI) * height;
      this.addCoin(lane, z - i * spacing + 4, y);
    }
  }

  addCoinsOnTrain(lane, z) {
    for (let i = 0; i < 6; i++) {
      this.addCoin(lane, z - 4.5 + i * 1.8, 2.02);
    }
  }

  /* ================================================================ */
  /*  POWER-UPS (jump boost / shield)                                  */
  /* ================================================================ */
  addPowerup(kind, lane, z) {
    const palettes = {
      boost: {
        core: this.mats.boostCore,
        ring: this.mats.boostRing,
        beam: this.mats.boostBeam,
        beamSoft: this.mats.boostBeamSoft,
        halo: this.mats.boostGlow,
      },
      shield: {
        core: this.mats.shieldCore,
        ring: this.mats.shieldRing,
        beam: this.mats.shieldBeam,
        beamSoft: this.mats.shieldBeamSoft,
        halo: this.mats.shieldGlow,
      },
      magnet: {
        core: this.mats.magnetCore,
        ring: this.mats.magnetRing,
        beam: this.mats.magnetBeam,
        beamSoft: this.mats.magnetBeamSoft,
        halo: this.mats.magnetGlow,
      },
      double: {
        core: this.mats.doubleCore,
        ring: this.mats.doubleRing,
        beam: this.mats.doubleBeam,
        beamSoft: this.mats.doubleBeamSoft,
        halo: this.mats.doubleGlow,
      },
      bonus: {
        core: this.mats.bonusCore,
        ring: this.mats.bonusRing,
        beam: this.mats.bonusBeam,
        beamSoft: this.mats.bonusBeamSoft,
        halo: this.mats.bonusGlow,
      },
    };
    const mats = palettes[kind] || palettes.shield;

    const group = new THREE.Group();
    // coin-sized core
    const core = new THREE.Mesh(this.geo.coin, mats.core);
    core.rotation.z = Math.PI / 4;
    core.position.y = 0.95;
    core.castShadow = false;
    const ring = new THREE.Mesh(this.geo.coinRing, mats.ring);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.95;
    // marker beam rising into the sky so the pickup is visible from afar
    const beam = new THREE.Mesh(this.geo.boostBeam, mats.beam);
    beam.position.y = 0.95 + BOOST_BEAM_HEIGHT / 2;
    const beamSoft = new THREE.Mesh(this.geo.boostBeamSoft, mats.beamSoft);
    beamSoft.position.y = 0.95 + BOOST_BEAM_HEIGHT / 2;
    const halo = new THREE.Sprite(mats.halo);
    halo.scale.set(1.15, 1.15, 1);
    halo.position.y = 0.95;
    group.add(core, ring, beam, beamSoft, halo);
    this.group.add(group);

    const pickup = {
      group,
      ring,
      kind,
      x: LANES[lane],
      z,
      lane,
      phase: rand(0, 6),
      collected: false,
    };
    group.position.set(pickup.x, 0, z);
    this.pickups.push(pickup);
    return pickup;
  }

  laneIsBlocked(lane, z, pad = 7) {
    const lx = LANES[lane];
    for (const o of this.obstacles) {
      if (o.noCollide) continue;
      // крыши и дроны — не «стена» для бонусов: луч может стоять на площадке
      if (o.type === "roof" || o.type === "civdrone") continue;
      if (Math.abs(o.x - lx) < o.halfW + 0.6 && Math.abs(o.z - z) < o.halfD + pad) {
        return true;
      }
    }
    return false;
  }

  trySpawnPowerup(kind, z) {
    const nextKey =
      kind === "boost"
        ? "nextBoost"
        : kind === "shield"
          ? "nextShield"
          : kind === "magnet"
            ? "nextMagnet"
            : kind === "bonus"
              ? "nextBonus"
              : "nextDouble";
    const delay =
      kind === "boost"
        ? rand(600, 900)
        : kind === "shield"
          ? rand(450, 650) * (this.shieldGapScale || 1)
          : kind === "magnet"
            ? rand(520, 820)
            : kind === "bonus"
              ? rand(3600, 5600)
              : rand(560, 860);

    const free = [0, 1, 2].filter((lane) => !this.laneIsBlocked(lane, z));
    if (free.length === 0) {
      // everything is busy around this depth — retry a bit later
      this[nextKey] = this.distance + rand(35, 60);
      return false;
    }
    const lane = pick(free);
    this.addPowerup(kind, lane, z + rand(-2, 2));
    this[nextKey] = this.distance + delay;
    return true;
  }

  /** Убирает бонусные пикапы при входе в локацию/портал и откладывает спавн. */
  clearBonusPickups() {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      if (this.pickups[i].kind !== "bonus") continue;
      this.group.remove(this.pickups[i].group);
      this.pickups.splice(i, 1);
    }
    this.nextBonus = this.distance + rand(1200, 2200);
    this.bonusAllowed = false;
  }

  /* ---------------------------------------------------------------- */
  /*  NEON RECOLOR: все неоновые материалы меняют цвет в такт бонусу   */
  /* ---------------------------------------------------------------- */

  collectBonusNeon() {
    const list = [];
    const seen = new Set();
    const add = (material, kind = "emissive") => {
      if (!material || seen.has(material)) return;
      if (kind === "emissive") {
        if (!material.emissive) return;
        seen.add(material);
        list.push({
          material,
          kind,
          base: material.emissive.clone(),
          intensity: Number(material.emissiveIntensity) || 1,
        });
      } else {
        if (!material.color) return;
        seen.add(material);
        list.push({ material, kind, base: material.color.clone(), intensity: 1 });
      }
    };

    const emissiveKeys = [
      "amber",
      "magenta",
      "cyan",
      "white",
      "orange",
      "red",
      "gateBeam",
      "roofEdge",
      "roofEdgePink",
      "roofVentGlow",
      "sewerNeon",
      "targetRing",
      "targetHot",
      "roboRed",
      "roboAmber",
      "roboCyan",
      "civDroneGlow",
      "policeRed",
      "policeBlue",
      "policeLamp",
    ];
    for (const key of emissiveKeys) {
      const material = this.mats[key];
      if (material) add(material, "emissive");
    }
    for (const key of ["underglow", "screen"]) {
      const material = this.mats[key];
      if (material) add(material, "color");
    }

    // City собирает свои неоновые материалы при постройке: вывески, полосы,
    // фонари и голограммы. Они тоже участвуют в перекраске.
    for (const entry of this.city?.neonMaterials || []) {
      if (!entry || !entry.material || seen.has(entry.material)) continue;
      seen.add(entry.material);
      list.push(entry);
    }

    // Светящиеся огни пиксельного барьера тоже мигают в такт «Неон-биту».
    if (this.pixelBarrierAssets?.lightMaterial && this.pixelBarrierRequested) {
      add(this.pixelBarrierAssets.lightMaterial, "emissive");
    }

    this.bonusNeon = list;
    this.bonusNeonDirty = false;
  }

  setBonusVisual(visual) {
    if (!this.bonusNeon.length) return;
    const active = Boolean(visual?.active);
    if (!active) {
      if (!this.bonusNeonDirty) return;
      for (const entry of this.bonusNeon) {
        if (entry.kind === "emissive") {
          entry.material.emissive.copy(entry.base);
          entry.material.emissiveIntensity = entry.intensity;
        } else {
          entry.material.color.copy(entry.base);
        }
      }
      this.bonusNeonDirty = false;
      return;
    }

    const pulse = clamp(Number(visual.pulse) || 0, 0, 1);
    const hue = ((Number(visual.beat) || 0) * 53) % 360;
    const color = this._bonusColor.setHSL(hue / 360, 0.95, 0.52 + pulse * 0.16);
    for (const entry of this.bonusNeon) {
      if (entry.kind === "emissive") {
        entry.material.emissive.copy(color);
        entry.material.emissiveIntensity = entry.intensity * (0.85 + pulse * 1.0);
      } else {
        entry.material.color.copy(color);
      }
    }
    this.bonusNeonDirty = true;
  }

  collectPickups(player) {
    const height = player.sliding > 0 ? PLAYER.slideHeight : PLAYER.standHeight;
    for (const u of this.pickups) {
      if (u.collected) continue;
      if (Math.abs(u.z) > 0.9) continue;
      if (Math.abs(u.x - player.x) > 0.85) continue;
      // pickups hover at ~0.95 — don't grab them while flying way above
      if (player.y > 2.4 || player.y + height < 0.3) continue;

      u.collected = true;
      const burstColors = {
        boost: 0x9d7bff,
        shield: 0x62ffc4,
        magnet: 0xff4b5c,
        double: 0xffa64d,
        bonus: 0xffd166,
      };
      const burst = glowSprite(burstColors[u.kind] || 0x62ffc4, 2.1, 0.9);
      burst.position.set(u.x, 1.0, u.z);
      this.group.add(burst);
      this.bursts.push({ sprite: burst, life: 0.45, maxLife: 0.45 });

      if (u.kind === "boost") {
        if (this.onBoost) this.onBoost();
      } else if (u.kind === "shield") {
        if (this.onShield) this.onShield();
      } else if (u.kind === "magnet") {
        if (this.onMagnet) this.onMagnet();
      } else if (u.kind === "double") {
        if (this.onDouble) this.onDouble();
      } else if (u.kind === "bonus") {
        if (this.onBonus) this.onBonus();
      }
    }
  }

  /* ================================================================ */
  /*  SHIELD: vaporize an obstacle that would have killed the runner  */
  /* ================================================================ */
  destroyObstacle(o) {
    if (!o) return;
    if (o.isLaser) {
      this.destroyLaser(o);
      return;
    }
    const index = this.obstacles.indexOf(o);
    if (index < 0) return;
    this.obstacles.splice(index, 1);
    this.group.remove(o.group);

    // green shockwave bursts along the obstacle's body
    const count = o.halfD > 3 ? 10 : 7;
    const span = Math.min(o.halfD, 5);
    for (let i = 0; i < count; i++) {
      const sprite = glowSprite(i % 3 === 0 ? 0xffffff : 0x62ffc4, rand(1.7, 2.7), 0.9);
      sprite.position.set(o.x + rand(-0.9, 0.9), rand(0.4, 2.4), o.z + rand(-span, span));
      this.group.add(sprite);
      this.bursts.push({ sprite, life: rand(0.4, 0.6), maxLife: 0.6 });
    }
  }

  destroyLaser(l) {
    const index = this.lasers.indexOf(l);
    if (index < 0) return;
    this.lasers.splice(index, 1);
    this.group.remove(l.group);
    l.glow.material.dispose();

    for (let i = 0; i < 5; i++) {
      const sprite = glowSprite(i % 2 === 0 ? 0xffffff : 0x62ffc4, rand(1.3, 2.1), 0.9);
      sprite.position.set(l.x + rand(-0.8, 0.8), l.y + rand(-0.3, 0.3), l.z + rand(-0.3, 0.3));
      this.group.add(sprite);
      this.bursts.push({ sprite, life: rand(0.3, 0.5), maxLife: 0.5 });
    }
  }

  /* ================================================================ */
  /*  QUERIES                                                         */
  /* ================================================================ */
  queryPlayer(player, sweep = 0, fall = 0, dt = 0) {
    const halfW = PLAYER.halfWidth;
    const halfD = PLAYER.halfDepth;
    const pxMin = player.x - halfW;
    const pxMax = player.x + halfW;
    const pzMin = -halfD - sweep;
    const pzMax = halfD;
    const height = player.sliding > 0 ? PLAYER.slideHeight : PLAYER.standHeight;
    const pyMin = player.y;
    const pyMax = player.y + height;

    let support = this.roofMode ? -Infinity : 0;
    let hit = null;
    const cleared = [];

    for (const o of this.obstacles) {
      if (o.noCollide) continue;
      if (pxMax <= o.x - o.halfW || pxMin >= o.x + o.halfW) continue;
      const ozMin = o.z - o.halfD;
      const ozMax = o.z + o.halfD;
      if (pzMax <= ozMin || pzMin >= ozMax) continue;

      if (o.platform) {
        // Площадка принимает игрока, если ноги оказались рядом с её верхом.
        // Полоса 0.85 м закрывает два случая: быстрое «вниз» для приземления
        // (кадр проскакивает верх площадки) и подлёт к дрону снизу — касание
        // ногами больше не считается ударом о борт.
        const canLand =
          player.y >= o.top - 0.85 ||
          (fall > 0 && player.y + fall >= o.top - 0.2);
        if (canLand) {
          if (o.top > support) support = o.top;
        } else if (pyMax > o.bottom) {
          hit = o;
          break;
        }
      } else if (pyMin < o.top - 0.01 && pyMax > o.bottom + 0.01) {
        hit = o;
        break;
      } else if (!o.platform && !o.lethal && !o.questCounted && o.top > 0.05) {
        // Препятствие разминулось с игроком по высоте: это честно
        // перепрыгнутое (сверху) или пройденное подкатом (снизу) препятствие.
        // Платформы, ямы и снаряды в квесты не идут, а объект считается
        // только один раз — окно перекрытия длится несколько кадров.
        if (!player.grounded && o.top <= 1.3 && pyMin >= o.top - 0.02) {
          o.questCounted = "jump";
          cleared.push("jump");
        } else if (o.bottom >= 1.3 && player.sliding > 0 && pyMax <= o.bottom + 0.02) {
          o.questCounted = "slide";
          cleared.push("slide");
        }
      }
    }

    // Robocop bolts are separate fast-moving projectiles. Their extra forward
    // speed is included in the sweep so they cannot tunnel through the runner
    // at low frame rates.
    if (!hit) {
      for (const l of this.lasers) {
        const lzMin = l.z - l.halfD;
        const lzMax = l.z + l.halfD + l.speed * dt;
        if (pzMax <= lzMin || pzMin >= lzMax) continue;
        if (pxMax <= l.x - l.halfW || pxMin >= l.x + l.halfW) continue;
        if (pyMax <= l.y - l.halfH || pyMin >= l.y + l.halfH) continue;
        hit = l;
        break;
      }
    }

    return { support, hit, cleared };
  }

  collectCoins(player, magnet = false, double = false) {
    const height = player.sliding > 0 ? PLAYER.slideHeight : PLAYER.standHeight;
    const range = this.magnetRangeScale || 1;
    const pyMin = player.y - (magnet ? 1.2 : 0.35);
    const pyMax = player.y + height + (magnet ? 1.2 : 0.3);
    const zReach = magnet ? 1.8 * range : 0.85;
    const xReach = magnet ? 3.4 * range : 0.75;

    for (const c of this.coins) {
      if (c.collected) continue;
      if (Math.abs(c.z) > zReach) continue;
      if (Math.abs(c.x - player.x) > xReach) continue;
      if (c.y < pyMin || c.y > pyMax) continue;

      c.collected = true;
      this.coinsCollected += double ? 2 : 1;

      const burst = glowSprite(double ? 0xffa64d : 0x9dfaff, double ? 1.15 : 0.9, 0.9);
      burst.position.set(c.x, c.y, c.z);
      this.group.add(burst);
      this.bursts.push({ sprite: burst, life: 0.38, maxLife: 0.38 });

      if (this.onCoin) this.onCoin(this.coinsCollected);
    }
  }
}
