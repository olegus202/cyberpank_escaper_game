import * as THREE from "three";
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

const box = (material, sx, sy, sz, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(box.geo, material);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};
box.geo = new THREE.BoxGeometry(1, 1, 1);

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
  constructor(scene, { onCoin = null, onBoost = null, onShield = null } = {}) {
    this.scene = scene;
    this.onCoin = onCoin;
    this.onBoost = onBoost;
    this.onShield = onShield;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.obstacles = [];
    this.coins = [];
    this.pickups = [];
    this.bursts = [];
    this.dashData = [];
    this.coinsCollected = 0;
    this.distance = 0;
    this.elapsed = 0;
    this.nextSpawn = 34;
    this.nextBoost = rand(330, 510);
    this.nextShield = rand(200, 300);
    this.time = 0;

    this.initMaterials();
    this.buildRoad();
    this.city = new City(this.group);
    this.buildDashes();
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
      wideSign: new THREE.MeshBasicMaterial({
        map: archSignTexture("SECURITY SCAN", "#ffcf4d"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    };

    this.geo = {
      coin: new THREE.OctahedronGeometry(0.27, 0),
      coinRing: new THREE.TorusGeometry(0.41, 0.028, 6, 24),
      lamp: new THREE.SphereGeometry(0.07, 8, 8),
      plane: new THREE.PlaneGeometry(1, 1),
      boostBeam: new THREE.CylinderGeometry(0.12, 0.12, BOOST_BEAM_HEIGHT, 10, 1, true),
      boostBeamSoft: new THREE.CylinderGeometry(0.17, 0.42, BOOST_BEAM_HEIGHT, 10, 1, true),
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
    this.group.add(road);

    // dark under-floor
    const under = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 460),
      new THREE.MeshStandardMaterial({ color: 0x04050b, roughness: 0.7, metalness: 0.25 })
    );
    under.rotation.x = -Math.PI / 2;
    under.position.set(0, -0.05, -180);
    under.receiveShadow = true;
    this.group.add(under);

    // sidewalks
    const walkMat = new THREE.MeshStandardMaterial({ color: 0x0a0c16, roughness: 0.62, metalness: 0.35 });
    [-1, 1].forEach((side) => {
      const walk = box(walkMat, 2.1, 0.2, 380, side * 5.85, 0.1, -160);
      walk.castShadow = false;
      this.group.add(walk);

      const edge = box(side > 0 ? this.mats.cyan : this.mats.magenta, 0.06, 0.05, 380, side * 4.78, 0.06, -160);
      edge.castShadow = false;
      this.group.add(edge);

      // inner curb
      const curb = box(this.mats.dark, 0.16, 0.24, 380, side * 4.86, 0.12, -160);
      curb.castShadow = false;
      this.group.add(curb);
    });

    // wide neon rails on the far edges of the walkway
    [-1, 1].forEach((side) => {
      const rail = box(side > 0 ? this.mats.magenta : this.mats.cyan, 0.05, 0.06, 380, side * 6.85, 0.24, -160);
      rail.castShadow = false;
      this.group.add(rail);
    });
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

  /* ================================================================ */
  /*  LIFECYCLE                                                       */
  /* ================================================================ */
  reset() {
    for (const o of this.obstacles) this.group.remove(o.group);
    for (const c of this.coins) this.group.remove(c.group);
    for (const u of this.pickups) this.group.remove(u.group);
    for (const b of this.bursts) this.group.remove(b.sprite);
    this.obstacles.length = 0;
    this.coins.length = 0;
    this.pickups.length = 0;
    this.bursts.length = 0;
    this.coinsCollected = 0;
    this.distance = 0;
    this.elapsed = 0;
    this.time = 0;
    this.nextBoost = rand(330, 510);
    this.nextShield = rand(200, 300);

    // rebuild the pipeline of patterns
    const gap = this.gapFor(PLAYER_LANE_SPEED_START);
    this.nextSpawn = gap;
    for (let k = 4; k >= 0; k--) {
      this.spawnPatternAt(SPAWN_Z + gap * k);
    }
    this.updateDashes(0);
  }

  gapFor(speed) {
    return clamp(20 + speed * 0.75, 30, 54);
  }

  update(dt, speed) {
    this.time += dt;
    this.elapsed += dt;
    this.distance += speed * dt;
    const dz = speed * dt;

    this.city.update(dt, speed);
    this.updateDashes(dz);

    this.roadTex.offset.y -= dz / 9.2;

    while (this.distance >= this.nextSpawn) {
      const long = this.spawnPatternAt(SPAWN_Z);
      this.nextSpawn += this.gapFor(speed);
      if (long) this.nextSpawn += 14;
      // power-ups spawn together with a fresh pattern so their lane is checked
      // against the obstacles that just appeared at the same depth
      let spawnedHere = false;
      if (this.distance >= this.nextBoost) {
        spawnedHere = this.trySpawnPowerup("boost", SPAWN_Z) || spawnedHere;
      }
      if (this.distance >= this.nextShield) {
        if (spawnedHere) {
          // don't stack two beams at the same depth — come back later
          this.nextShield = this.distance + rand(40, 80);
        } else {
          this.trySpawnPowerup("shield", SPAWN_Z);
        }
      }
    }

    // --- obstacles ---
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      o.z += dz;
      o.group.position.z = o.z;
      if (o.animate) o.animate(this.time, dt);
      if (o.z - o.halfD > DESPAWN_Z + 6) {
        this.group.remove(o.group);
        this.obstacles.splice(i, 1);
      }
    }

    // --- coins ---
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += dz;
      c.group.position.z = c.z;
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

  spawnPatternAt(z) {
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
        this.addObstacle("barrier", lane, zz);
        if (chance(0.55)) this.addObstacle("barrier", laneB, zz);
        this.addCoinLine(laneC, zz - 3, 8, 2.3);
        break;
      }
      case "gate": {
        this.addObstacle("gate", lane, zz);
        if (chance(0.35)) this.addObstacle("barrier", laneB, zz - 6);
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
        this.addObstacle("barrier", lane, zz);
        this.addObstacle("gate", laneB, zz - 2);
        this.addCoinLine(laneC, zz - 4, 9, 2.3);
        break;
      }
      case "train": {
        this.addObstacle("train", lane, zz);
        this.addCoinsOnTrain(lane, zz);
        this.addObstacle("barrier", laneB, zz + 1);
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
        if (chance(0.5)) this.addObstacle("barrier", laneB, zz - 20);
        break;
      }
      case "jumpChain": {
        // forced jump lane: hop the barriers, other lanes are walled
        this.addObstacle("barrier", lane, zz);
        this.addObstacle("barrier", lane, zz - 7);
        this.addObstacle("barrier", lane, zz - 14);
        this.addCoinArc(lane, zz, 7, 2.0, 1.05);
        this.addCoinArc(lane, zz - 14, 7, 2.0, 1.05);
        this.addObstacle("block", laneB, zz - 7);
        this.addObstacle("block", laneC, zz - 7);
        break;
      }
      case "laser": {
        this.addObstacle("laser", lane, zz);
        if (chance(0.65)) this.addObstacle("barrier", laneB, zz - 3);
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
        [0, 1, 2].forEach((l) => this.addObstacle("barrier", l, zz));
        this.addCoinArc(1, zz, 9, 2.0, 1.15);
        break;
      }
      default: {
        // coin breather: lines + an arc
        this.addCoinLine(lane, zz, 12, 2.2);
        this.addCoinArc(laneB, zz - 6, 9, 2.2, 1.2);
        if (chance(0.4)) this.addObstacle("barrier", laneC, zz - 16);
      }
    }

    return long;
  }

  /* ================================================================ */
  /*  OBSTACLE FACTORY                                                */
  /* ================================================================ */
  addObstacle(type, lane, z, opts) {
    const o = this.createObstacle(type, lane, z, opts);
    o.group.position.set(o.x, 0, o.z);
    this.group.add(o.group);
    this.obstacles.push(o);
    return o;
  }

  createObstacle(type, lane, z, opts = {}) {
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
    const isBoost = kind === "boost";
    const mats = isBoost
      ? {
          core: this.mats.boostCore,
          ring: this.mats.boostRing,
          beam: this.mats.boostBeam,
          beamSoft: this.mats.boostBeamSoft,
          halo: this.mats.boostGlow,
        }
      : {
          core: this.mats.shieldCore,
          ring: this.mats.shieldRing,
          beam: this.mats.shieldBeam,
          beamSoft: this.mats.shieldBeamSoft,
          halo: this.mats.shieldGlow,
        };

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
      if (Math.abs(o.x - lx) < o.halfW + 0.6 && Math.abs(o.z - z) < o.halfD + pad) {
        return true;
      }
    }
    return false;
  }

  trySpawnPowerup(kind, z) {
    const free = [0, 1, 2].filter((lane) => !this.laneIsBlocked(lane, z));
    if (free.length === 0) {
      // everything is busy around this depth — retry a bit later
      if (kind === "boost") this.nextBoost = this.distance + rand(35, 60);
      else this.nextShield = this.distance + rand(35, 60);
      return false;
    }
    const lane = pick(free);
    this.addPowerup(kind, lane, z + rand(-2, 2));
    if (kind === "boost") this.nextBoost = this.distance + rand(600, 900);
    else this.nextShield = this.distance + rand(450, 650);
    return true;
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
      const isBoost = u.kind === "boost";
      const burst = glowSprite(isBoost ? 0x9d7bff : 0x62ffc4, 2.1, 0.9);
      burst.position.set(u.x, 1.0, u.z);
      this.group.add(burst);
      this.bursts.push({ sprite: burst, life: 0.45, maxLife: 0.45 });

      if (isBoost) {
        if (this.onBoost) this.onBoost();
      } else if (this.onShield) {
        this.onShield();
      }
    }
  }

  /* ================================================================ */
  /*  SHIELD: vaporize an obstacle that would have killed the runner  */
  /* ================================================================ */
  destroyObstacle(o) {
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

  /* ================================================================ */
  /*  QUERIES                                                         */
  /* ================================================================ */
  queryPlayer(player, sweep = 0, fall = 0) {
    const halfW = PLAYER.halfWidth;
    const halfD = PLAYER.halfDepth;
    const pxMin = player.x - halfW;
    const pxMax = player.x + halfW;
    const pzMin = -halfD - sweep;
    const pzMax = halfD;
    const height = player.sliding > 0 ? PLAYER.slideHeight : PLAYER.standHeight;
    const pyMin = player.y;
    const pyMax = player.y + height;

    let support = 0;
    let hit = null;

    for (const o of this.obstacles) {
      if (pxMax <= o.x - o.halfW || pxMin >= o.x + o.halfW) continue;
      const ozMin = o.z - o.halfD;
      const ozMax = o.z + o.halfD;
      if (pzMax <= ozMin || pzMin >= ozMax) continue;

      if (o.platform) {
        // landing zone with tolerance; `fall` covers fast dives and frame skips
        const clear = o.top - 0.14;
        const canLand =
          player.y >= clear ||
          (fall > 0 && player.y + fall >= clear && player.y >= o.top - 0.5);
        if (canLand) {
          if (o.top > support) support = o.top;
        } else if (pyMax > o.bottom) {
          hit = o;
          break;
        }
      } else if (pyMin < o.top - 0.01 && pyMax > o.bottom + 0.01) {
        hit = o;
        break;
      }
    }

    return { support, hit };
  }

  collectCoins(player) {
    const height = player.sliding > 0 ? PLAYER.slideHeight : PLAYER.standHeight;
    const pyMin = player.y - 0.35;
    const pyMax = player.y + height + 0.3;
    for (const c of this.coins) {
      if (c.collected) continue;
      if (Math.abs(c.z) > 0.85) continue;
      if (Math.abs(c.x - player.x) > 0.75) continue;
      if (c.y < pyMin || c.y > pyMax) continue;

      c.collected = true;
      this.coinsCollected += 1;

      const burst = glowSprite(0x9dfaff, 0.9, 0.9);
      burst.position.set(c.x, c.y, c.z);
      this.group.add(burst);
      this.bursts.push({ sprite: burst, life: 0.38, maxLife: 0.38 });

      if (this.onCoin) this.onCoin(this.coinsCollected);
    }
  }
}
