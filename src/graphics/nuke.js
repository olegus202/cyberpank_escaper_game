import * as THREE from "three";
import { glowSprite } from "./textures.js";
import { clamp, rand } from "../core/utils.js";

/**
 * Cinematic nuclear strike used by the "ending 02" branch.
 * A missile drops onto the road ahead, detonates and floods the screen
 * with a fireball. The app owns the white screen flash + the boom sound.
 */

const FALL_TIME = 2.15;
const BOOM_TIME = 2.0;
const START_Y = 30;
const DEBRIS_COUNT = 18;

export class NukeStrike {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);

    this.target = new THREE.Vector3(0, 0.35, -42);
    this.fallTime = FALL_TIME;
    this.time = 0;
    this.phase = "idle";

    this.buildMissile();
    this.buildTarget();
    this.buildExplosion();
  }

  /* ---------------------------------------------------------------- */
  buildMissile() {
    const missile = new THREE.Group();
    missile.scale.setScalar(1.7);
    this.missile = missile;

    const metal = new THREE.MeshStandardMaterial({
      color: 0x2b3140,
      metalness: 0.9,
      roughness: 0.32,
      emissive: 0x0a1220,
      emissiveIntensity: 0.5,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x0a0c14,
      metalness: 0.7,
      roughness: 0.5,
    });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 2.2, 12), metal);
    body.castShadow = true;
    missile.add(body);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.95, 12), metal);
    nose.rotation.x = Math.PI;
    nose.position.y = -1.55;
    missile.add(nose);

    const finGeo = new THREE.BoxGeometry(0.06, 0.5, 0.55);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const fin = new THREE.Mesh(finGeo, dark);
      fin.position.set(Math.cos(a) * 0.28, 0.95, Math.sin(a) * 0.28);
      fin.rotation.y = -a;
      missile.add(fin);
    }

    this.flame = glowSprite(0xffc46b, 3.2, 0.95);
    this.flame.position.y = 1.5;
    missile.add(this.flame);

    this.flameCore = glowSprite(0xffffff, 1.4, 0.9);
    this.flameCore.position.y = 1.35;
    missile.add(this.flameCore);

    // exhaust plume, widening upwards
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xff9a4d,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const trail = new THREE.Mesh(new THREE.ConeGeometry(0.55, 7, 10, 1, true), trailMat);
    trail.rotation.x = Math.PI;
    trail.position.y = 4.9;
    missile.add(trail);

    missile.visible = false;
    this.group.add(missile);
  }

  /* ---------------------------------------------------------------- */
  buildTarget() {
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff3344,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.35, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(this.target);
    ring.position.y = 0.04;
    this.targetRing = ring;
    this.group.add(ring);

    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xff2e3c,
      transparent: true,
      opacity: 0.1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(2.1, 2.4, 26, 24, 1, true),
      beamMat
    );
    beam.position.set(this.target.x, 13, this.target.z);
    this.targetBeam = beam;
    this.group.add(beam);
  }

  /* ---------------------------------------------------------------- */
  buildExplosion() {
    const boom = new THREE.Group();
    boom.position.copy(this.target);
    boom.position.y = 1.2;
    boom.visible = false;
    this.boomGroup = boom;

    const sphere = new THREE.SphereGeometry(1, 20, 14);
    const makeShell = (color, opacity) =>
      new THREE.Mesh(
        sphere,
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        })
      );

    this.core = makeShell(0xffffff, 0);
    this.fire = makeShell(0xffa040, 0);
    this.rim = makeShell(0xff3b6b, 0);
    boom.add(this.core, this.fire, this.rim);

    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xffc27a,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.shock = new THREE.Mesh(new THREE.RingGeometry(1, 1.18, 56), shockMat);
    this.shock.rotation.x = -Math.PI / 2;
    this.shock.position.y = -1.15;
    boom.add(this.shock);

    this.light = new THREE.PointLight(0xffa040, 0, 160, 2);
    this.light.position.copy(this.target);
    this.light.position.y = 6;
    // keep the light in the scene from the start: adding it later would
    // force every material in the city to recompile mid-run
    this.scene.add(this.light);

    this.debris = [];
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const sprite = glowSprite(i % 3 === 0 ? 0xfff0c0 : 0xffa050, rand(0.5, 1.3), 0.95);
      sprite.position.set(0, 0, 0);
      boom.add(sprite);
      this.debris.push({
        sprite,
        vel: new THREE.Vector3(rand(-1, 1), rand(0.4, 1.6), rand(-1, 1))
          .normalize()
          .multiplyScalar(rand(7, 22)),
      });
    }

    this.group.add(boom);
  }

  /* ---------------------------------------------------------------- */
  launch() {
    this.group.visible = true;
    this.phase = "fall";
    this.time = 0;
    this.missile.visible = true;
    this.missile.position.set(0, START_Y, this.target.z);
    this.missile.rotation.set(-0.06, 0, 0.06);
    this.boomGroup.visible = false;
    this.light.intensity = 0;
    this.targetRing.visible = true;
    this.targetBeam.visible = true;
    this.core.material.opacity = 0;
    this.fire.material.opacity = 0;
    this.rim.material.opacity = 0;
    this.shock.material.opacity = 0;
    this.light.intensity = 0;
    this.debris.forEach((d) => {
      d.sprite.position.set(0, 0, 0);
      d.sprite.material.opacity = 0;
    });
  }

  /* ---------------------------------------------------------------- */
  reset() {
    this.phase = "idle";
    this.time = 0;
    this.group.visible = false;
    this.missile.visible = false;
    this.boomGroup.visible = false;
    this.light.intensity = 0;
  }

  /* ---------------------------------------------------------------- */
  /** Returns "impact" on the frame the warhead hits the ground. */
  update(dt) {
    this.time += dt;

    if (this.phase === "fall") {
      const t = clamp(this.time / FALL_TIME, 0, 1);
      const e = t * t;
      const m = this.missile;
      m.position.set(Math.sin(t * 3) * 0.6, START_Y - (START_Y - 0.5) * e, this.target.z);
      m.rotation.z = 0.06 + Math.sin(t * 12) * 0.02;
      m.rotation.x = -0.06;

      const flick = 0.85 + Math.sin(this.time * 40) * 0.15;
      this.flame.scale.setScalar(3.2 * flick);
      this.flameCore.scale.setScalar(1.4 * flick);
      this.targetRing.material.opacity = 0.3 + Math.sin(this.time * 16) * 0.18;
      this.targetBeam.material.opacity = 0.06 + Math.sin(this.time * 9) * 0.04;

      if (t >= 1) {
        this.explode();
        return "impact";
      }
      return null;
    }

    if (this.phase === "boom") {
      this.boomTime += dt;
      const t = clamp(this.boomTime / BOOM_TIME, 0, 1);
      const ease = 1 - Math.pow(1 - t, 2.2);

      this.core.scale.setScalar(2 + ease * 7);
      this.core.material.opacity = Math.max(0, 1 - t * 1.7);
      this.fire.scale.setScalar(3 + ease * 16);
      this.fire.material.opacity = Math.max(0, 0.9 - t * 1.05);
      this.rim.scale.setScalar(4 + ease * 26);
      this.rim.material.opacity = Math.max(0, 0.5 - t * 0.6);

      this.shock.scale.setScalar(1 + ease * 34);
      this.shock.material.opacity = Math.max(0, 0.8 - t * 0.9);

      this.light.intensity = Math.max(0, (1 - t) * 320);

      this.debris.forEach((d) => {
        d.sprite.position.addScaledVector(d.vel, dt);
        d.vel.y -= 9 * dt;
        d.sprite.material.opacity = Math.max(0, 1 - t * 1.2);
      });

      this.targetRing.visible = t < 0.4;
      this.targetBeam.visible = t < 0.25;
      return null;
    }

    return null;
  }

  /* ---------------------------------------------------------------- */
  explode() {
    this.phase = "boom";
    this.boomTime = 0;
    this.missile.visible = false;
    this.boomGroup.visible = true;
    this.core.scale.setScalar(2);
    this.fire.scale.setScalar(3);
    this.rim.scale.setScalar(4);
    this.shock.scale.setScalar(1);
    this.core.material.opacity = 1;
    this.fire.material.opacity = 0.9;
    this.rim.material.opacity = 0.5;
    this.shock.material.opacity = 0.8;
    this.light.intensity = 320;
    this.debris.forEach((d) => {
      d.sprite.position.set(0, 0, 0);
      d.sprite.material.opacity = 1;
      d.vel.set(rand(-1, 1), rand(0.4, 1.6), rand(-1, 1))
        .normalize()
        .multiplyScalar(rand(7, 22));
    });
  }
}
