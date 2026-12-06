import * as THREE from "three";
import { archSignTexture, glowSprite } from "./textures.js";
import { damp } from "../core/utils.js";

/**
 * Aerial cyber-police pursuit: two hover interceptors with strobes and
 * searchlights that trail the runner and dive in when he crashes.
 */

export class PoliceChase {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);

    this.active = false;
    this.time = 0;
    this.capture = 0;
    this.aspect = 1;
    this.units = [];
    this.shots = [];
    this.fireIndex = 0;
    this.shotGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 6, 1, true);

    this.buildUnit(-1.34, 3.5, 1.05, -1);
    this.buildUnit(1.34, 3.82, 1.6, 1);
  }

  /* ---------------------------------------------------------------- */
  buildUnit(x, y, z, side) {
    const unit = new THREE.Group();
    unit.position.set(x, y, z);
    unit.scale.setScalar(0.92);

    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x101320,
      metalness: 0.9,
      roughness: 0.28,
      emissive: 0x081422,
      emissiveIntensity: 0.7,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x05141a,
      metalness: 0.6,
      roughness: 0.3,
      emissive: 0x4df3ff,
      emissiveIntensity: 2.6,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x04070f,
      metalness: 0.6,
      roughness: 0.1,
      emissive: 0x1b6f8a,
      emissiveIntensity: 1.1,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.26, 1.7), shellMat);
    body.castShadow = true;
    unit.add(body);

    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.16, 0.5), shellMat);
    nose.position.set(0, 0.03, -0.95);
    unit.add(nose);

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.18, 0.78), glassMat);
    canopy.position.set(0, 0.2, -0.2);
    unit.add(canopy);

    [-1, 1].forEach((s) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 1.2), trimMat);
      strip.position.set(s * 0.57, 0.02, 0.05);
      unit.add(strip);
    });

    [-1, 1].forEach((s) => {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.15, 0.15, 0.16, 12, 1, true),
        trimMat
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(s * 0.34, 0, 0.9);
      unit.add(ring);

      const glow = glowSprite(0x4df3ff, 0.9, 0.85);
      glow.position.set(s * 0.34, 0, 1.02);
      unit.add(glow);
    });

    const redMat = new THREE.MeshStandardMaterial({
      color: 0x140206,
      emissive: 0xff2030,
      emissiveIntensity: 4,
    });
    const blueMat = new THREE.MeshStandardMaterial({
      color: 0x020614,
      emissive: 0x2f7bff,
      emissiveIntensity: 4,
    });
    const red = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.2), redMat);
    red.position.set(-0.26, 0.2, 0.55);
    unit.add(red);
    const blue = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.2), blueMat);
    blue.position.set(0.26, 0.2, 0.55);
    unit.add(blue);

    const redGlow = glowSprite(0xff2030, 1.6, 0);
    redGlow.position.set(-0.26, 0.24, 0.66);
    unit.add(redGlow);
    const blueGlow = glowSprite(0x2f7bff, 1.6, 0);
    blueGlow.position.set(0.26, 0.24, 0.66);
    unit.add(blueGlow);

    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.22),
      new THREE.MeshBasicMaterial({
        map: archSignTexture("POLICE", "#ff2e88"),
        transparent: true,
        toneMapped: false,
        side: THREE.DoubleSide,
      })
    );
    sign.position.set(0, 0.02, 0.86);
    unit.add(sign);

    // searchlight: a narrow beam from the nose down onto the road
    const lightRig = new THREE.Group();
    lightRig.position.set(0, -0.02, -0.85);
    lightRig.rotation.x = 0.75;
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xbfefff,
      transparent: true,
      opacity: 0.05,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32, 4.2, 14, 1, true), coneMat);
    cone.position.y = -2.1;
    lightRig.add(cone);
    unit.add(lightRig);

    // headlight + underglow keep the craft readable from behind
    const headlight = glowSprite(0xdfefff, 0.75, 0.9);
    headlight.position.set(0, 0.02, -1.16);
    unit.add(headlight);

    const underglow = glowSprite(0x4df3ff, 1.3, 0.32);
    underglow.position.set(0, -0.2, 0.1);
    unit.add(underglow);

    unit.userData = {
      base: new THREE.Vector3(x, y, z),
      side,
      red,
      blue,
      redGlow,
      blueGlow,
      coneMat,
    };

    this.units.push(unit);
    this.group.add(unit);
    return unit;
  }

  /* ---------------------------------------------------------------- */
  setAspect(aspect) {
    this.aspect = aspect > 0 ? aspect : 1;
    const scale = this.aspect < 1 ? 0.78 : 0.92;
    this.units.forEach((unit) => unit.scale.setScalar(scale));
  }

  /* ---------------------------------------------------------------- */
  /*  LASER FIRE AT TARGETS / THE RUNNER'S CURRENT HEIGHT             */
  /* ---------------------------------------------------------------- */
  fireAt(x, y, z) {
    if (!this.active) return;
    const unit = this.units[this.fireIndex++ % this.units.length];
    const start = new THREE.Vector3(
      unit.position.x,
      unit.position.y - 0.08,
      unit.position.z - 0.95
    );
    const end = new THREE.Vector3(x, y, z);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    if (len < 0.001) return;
    dir.normalize();

    const mat = new THREE.MeshBasicMaterial({
      color: 0xff3a5a,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(this.shotGeo, mat);
    beam.position.copy(start).addScaledVector(dir, len * 0.5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    beam.scale.y = len;
    this.group.add(beam);

    const muzzle = glowSprite(0xff7a8a, 1.0, 0.9);
    muzzle.position.copy(start);
    this.group.add(muzzle);

    const impact = glowSprite(0xffb02e, 1.4, 0.9);
    impact.position.copy(end);
    this.group.add(impact);

    this.shots.push({ beam, muzzle, impact, life: 0.18, maxLife: 0.18 });
  }

  updateShots(dt) {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.life -= dt;
      const k = 1 - Math.max(0, s.life) / s.maxLife;
      s.beam.material.opacity = Math.max(0, 0.95 * (1 - k));
      s.muzzle.material.opacity = Math.max(0, 0.9 * (1 - k * 1.8));
      s.impact.material.opacity = Math.max(0, 0.9 * (1 - k));
      s.impact.scale.setScalar(1.4 + k * 1.6);
      if (s.life <= 0) {
        this.group.remove(s.beam, s.muzzle, s.impact);
        s.beam.material.dispose();
        s.muzzle.material.dispose();
        s.impact.material.dispose();
        this.shots.splice(i, 1);
      }
    }
  }

  clearShots() {
    for (const s of this.shots) {
      this.group.remove(s.beam, s.muzzle, s.impact);
      s.beam.material.dispose();
      s.muzzle.material.dispose();
      s.impact.material.dispose();
    }
    this.shots.length = 0;
  }

  start() {
    this.active = true;
    this.time = 0;
    this.capture = 0;
    this.clearShots();
    this.group.visible = true;
    const spread = this.aspect < 1 ? 0.85 : 1.34;
    this.units.forEach((unit) => {
      const base = unit.userData.base;
      // swoop in from behind / above
      unit.position.set(unit.userData.side * spread * 1.6, base.y + 2.4, base.z + 3.4);
      unit.rotation.set(0, 0, 0);
    });
  }

  stop() {
    this.active = false;
    this.capture = 0;
    this.clearShots();
    this.group.visible = false;
  }

  /* ---------------------------------------------------------------- */
  update(dt, player, capturing = false) {
    this.updateShots(dt);
    if (!this.active) return;
    this.time += dt;
    if (capturing) this.capture = Math.min(1, this.capture + dt * 1.9);

    const blink = Math.sin(this.time * 21) > 0;
    const c = this.capture;
    const spread = this.aspect < 1 ? 0.85 : 1.34;

    this.units.forEach((unit, index) => {
      const data = unit.userData;
      const base = data.base;
      const phase = index * 2.1;

      const sway = Math.sin(this.time * 2.1 + phase) * 0.14;
      const bob = Math.sin(this.time * 4.6 + phase * 1.7) * 0.07;

      const targetX = data.side * spread + sway + player.x * 0.26;
      const targetY = base.y + bob - c * 2.05;
      const targetZ = base.z - c * 1.35;

      unit.position.x = damp(unit.position.x, targetX, 4, dt);
      unit.position.y = damp(unit.position.y, targetY, 4, dt);
      unit.position.z = damp(unit.position.z, targetZ, 4, dt);

      unit.rotation.z = damp(unit.rotation.z, -player.x * 0.06 + sway * 0.18, 4, dt);
      unit.rotation.x = damp(unit.rotation.x, c * 0.32, 4, dt);

      const redOn = blink;
      data.red.material.emissiveIntensity = redOn ? 7 : 0.35;
      data.blue.material.emissiveIntensity = redOn ? 0.35 : 7;
      data.redGlow.material.opacity = redOn ? 0.95 : 0.04;
      data.blueGlow.material.opacity = redOn ? 0.04 : 0.95;
      data.coneMat.opacity = 0.04 + c * 0.12 + Math.sin(this.time * 3.1 + phase) * 0.01;
    });
  }
}
