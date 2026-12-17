import * as THREE from "three";
import { glowSprite } from "./textures.js";
import { clamp, damp } from "../core/utils.js";

/**
 * Диско-шар бонуса «Неон-бит» (а также его админ-версии): висит над трассой
 * на длинной нитке, вращается, пускает цветные лучи и мигает в такт музыке.
 * Работает в любой локации забега: на улице, в канализации (уменьшается под
 * потолок) и на крышах.
 */

const STREET_Y = 5.25;
const SEWER_Y = 3.45;
const SEWER_SCALE = 0.65;
const POSITION_Z = -10.5;
const BALL_RADIUS = 0.95;
const ROD_LENGTH = 16.0;
const BEAM_COUNT = 6;
const BEAM_HUES = [0.92, 0.52, 0.13, 0.76, 0.38, 0.03];
const TILE_COLORS = [0xffffff, 0xff8adf, 0x7df9ff, 0xffe08a, 0xb69cff, 0x8dffd8];

export class DiscoBall {
  constructor(scene) {
    this.enabled = false;
    this.time = 0;

    this.root = new THREE.Group();
    this.root.position.set(0, STREET_Y, POSITION_Z);
    this.root.visible = false;
    scene.add(this.root);

    this.buildRod();
    this.buildBall();
    this.buildBeams();
    this.buildLights(scene);
  }

  buildRod() {
    const metal = new THREE.MeshStandardMaterial({
      color: 0x1a2032,
      metalness: 0.9,
      roughness: 0.32,
      emissive: 0x0a1020,
      emissiveIntensity: 0.55,
    });
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, ROD_LENGTH, 8),
      metal
    );
    rod.position.y = BALL_RADIUS + ROD_LENGTH / 2;
    this.root.add(rod);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.25, 0.2, 12), metal);
    cap.position.y = BALL_RADIUS + 0.04;
    this.root.add(cap);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(BALL_RADIUS * 0.72, 0.03, 8, 28), metal);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = BALL_RADIUS * 0.72;
    this.root.add(collar);
  }

  buildBall() {
    this.ballSpin = new THREE.Group();
    this.root.add(this.ballSpin);

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x0b0e1c,
      metalness: 0.8,
      roughness: 0.42,
      emissive: 0x18214a,
      emissiveIntensity: 0.35,
    });
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS * 0.93, 24, 16),
      coreMat
    );
    this.ballSpin.add(core);

    // Зеркальные плитки по сфере: каждая смотрит по своей нормали, поэтому
    // блики окружения и цветных прожекторов бегают по шару при вращении.
    const rows = 11;
    const latSpan = THREE.MathUtils.degToRad(144);
    const tileHeight = ((BALL_RADIUS * latSpan) / (rows - 1)) * 0.76;
    const tilesData = [];
    for (let r = 0; r < rows; r++) {
      const lat = -latSpan / 2 + (r / (rows - 1)) * latSpan;
      const ringR = BALL_RADIUS * Math.cos(lat);
      const around = Math.max(4, Math.round((Math.PI * 2 * ringR) / 0.21));
      const tileWidth = ((Math.PI * 2 * ringR) / around) * 0.78;
      for (let c = 0; c < around; c++) {
        const phi = (c / around) * Math.PI * 2 + (r % 2) * (Math.PI / around);
        tilesData.push({ lat, phi, width: tileWidth });
      }
    }

    const tileMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.96,
      roughness: 0.08,
      envMapIntensity: 2.6,
      emissive: 0x4657a8,
      emissiveIntensity: 0.2,
    });
    const tiles = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      tileMat,
      tilesData.length
    );
    tiles.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const normal = new THREE.Vector3();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const color = new THREE.Color();
    tilesData.forEach((tile, i) => {
      normal
        .set(
          Math.cos(tile.lat) * Math.cos(tile.phi),
          Math.sin(tile.lat),
          Math.cos(tile.lat) * Math.sin(tile.phi)
        )
        .normalize();
      dummy.position.copy(normal).multiplyScalar(BALL_RADIUS * 1.005);
      dummy.quaternion.setFromUnitVectors(zAxis, normal);
      dummy.scale.set(tile.width, tileHeight, 0.055);
      dummy.updateMatrix();
      tiles.setMatrixAt(i, dummy.matrix);
      color.setHex(TILE_COLORS[i % TILE_COLORS.length]);
      tiles.setColorAt(i, color);
    });
    tiles.instanceMatrix.needsUpdate = true;
    if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
    this.tiles = tiles;
    this.ballSpin.add(tiles);

    this.glow = glowSprite(0xff5adf, 3.4, 0.55);
    this.ballSpin.add(this.glow);
  }

  buildBeams() {
    this.beamRig = new THREE.Group();
    this.root.add(this.beamRig);
    this.beams = [];

    const tilt = 0.44;
    const height = (STREET_Y + 0.02) / Math.cos(tilt);
    const geo = new THREE.ConeGeometry(0.95, height, 16, 1, true);

    for (let i = 0; i < BEAM_COUNT; i++) {
      const hue = BEAM_HUES[i % BEAM_HUES.length];
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(hue, 1, 0.58),
        transparent: true,
        opacity: 0.09,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      });
      const pivot = new THREE.Group();
      pivot.rotation.y = (i / BEAM_COUNT) * Math.PI * 2;

      const beam = new THREE.Mesh(geo, mat);
      beam.rotation.z = tilt;
      beam.position.set(
        Math.sin(tilt) * height * 0.5,
        -Math.cos(tilt) * height * 0.5,
        0
      );
      beam.renderOrder = 2;
      pivot.add(beam);
      this.beamRig.add(pivot);
      this.beams.push({ mesh: beam, mat, hue });
    }
  }

  buildLights(scene) {
    // Свет всегда в сцене (с нулевой яркостью), чтобы включение шара не
    // вызывало пересборку шейдеров всех материалов посреди забега.
    this.lightMain = new THREE.PointLight(0xff4fd8, 0, 26, 2);
    this.lightMain.position.set(0, STREET_Y, POSITION_Z);
    scene.add(this.lightMain);

    this.lightLow = new THREE.PointLight(0x4df3ff, 0, 18, 2);
    this.lightLow.position.set(0, 1.8, POSITION_Z + 2.0);
    scene.add(this.lightLow);
  }

  setEnabled(next, sewer = false) {
    const on = Boolean(next);
    this.enabled = on;
    this.root.visible = on;
    if (!on) {
      this.lightMain.intensity = 0;
      this.lightLow.intensity = 0;
      return false;
    }

    this.time = 0;
    this.root.scale.setScalar(sewer ? SEWER_SCALE : 1);
    this.root.position.set(0, sewer ? SEWER_Y : STREET_Y, POSITION_Z);
    this.ballSpin.rotation.set(0, 0, 0);
    this.beamRig.rotation.set(0, 0, 0);
    this.lightMain.intensity = 22;
    this.lightLow.intensity = 11;
    this.syncLights();
    return true;
  }

  reset() {
    this.enabled = false;
    this.root.visible = false;
    this.root.scale.setScalar(1);
    this.root.position.set(0, STREET_Y, POSITION_Z);
    this.ballSpin.rotation.set(0, 0, 0);
    this.beamRig.rotation.set(0, 0, 0);
    this.lightMain.intensity = 0;
    this.lightLow.intensity = 0;
  }

  syncLights() {
    const y = this.root.position.y;
    this.lightMain.position.set(0, y, POSITION_Z);
    this.lightLow.position.set(0, Math.max(1.1, y * 0.36), POSITION_Z + 2.0);
  }

  update(dt, sewer = false, visual = null) {
    if (!this.enabled) return;
    this.time += dt;

    if (Number.isFinite(dt) && dt > 0) {
      const targetScale = sewer ? SEWER_SCALE : 1;
      const targetY = sewer ? SEWER_Y : STREET_Y;
      const scale = damp(this.root.scale.x, targetScale, 6, dt);
      this.root.scale.setScalar(scale);
      this.root.position.y = damp(this.root.position.y, targetY, 6, dt);
    }

    const pulse = clamp(Number(visual?.pulse) || 0, 0, 1);
    this.ballSpin.rotation.y += dt * (1.2 + pulse * 1.4);
    this.ballSpin.rotation.z = Math.sin(this.time * 0.8) * 0.16;
    this.beamRig.rotation.y -= dt * (0.7 + pulse * 0.35);

    for (const beam of this.beams) {
      const wave = 0.5 + 0.5 * Math.sin(this.time * 4.6 + beam.hue * 12);
      beam.mat.opacity = 0.06 + wave * 0.04 + pulse * 0.075;
      beam.mat.color.setHSL(
        (beam.hue + this.time * 0.025) % 1,
        1,
        0.54 + pulse * 0.14
      );
    }

    this.glow.material.opacity =
      0.4 + pulse * 0.32 + 0.1 * Math.sin(this.time * 5.1);
    this.glow.material.color.setHSL(
      (this.time * 0.16 + pulse * 0.1) % 1,
      1,
      0.62
    );

    this.lightMain.intensity = 20 + pulse * 14 + Math.sin(this.time * 4.4) * 2;
    this.lightMain.color.setHSL((this.time * 0.16) % 1, 1, 0.56);
    this.lightLow.intensity = 9 + pulse * 6;
    this.lightLow.color.setHSL((this.time * 0.16 + 0.5) % 1, 1, 0.6);
    this.syncLights();
  }
}
