import * as THREE from "three";
import { World, LANES, PLAYER } from "./world.js";
import { Runner } from "../graphics/player.js";
import { Rain } from "../graphics/rain.js";
import { buildSky } from "../graphics/sky.js";
import { clamp, damp, rand } from "../core/utils.js";

const START_SPEED = 15;
const MAX_SPEED = 42;
const BOOST_DURATION = 10;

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
    this.time = 0;
    this.boost = 0;
    this.boostDuration = BOOST_DURATION;
    this.shield = false;
    this.shieldGrace = 0;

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
    });

    this.runner = new Runner();
    this.scene.add(this.runner.group);

    this.rain = new Rain(this.scene, 460);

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
  reset() {
    this.world.reset();
    this.phase = "running";
    this.elapsed = 0;
    this.speed = START_SPEED;
    this.shake = 0;
    this.crashT = 0;
    this.time = 0;
    this.boost = 0;
    this.shield = false;
    this.shieldGrace = 0;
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
  getStats() {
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
    this.boost = BOOST_DURATION;
    this.app.audio.sfx("boost");
    this.app.onBoostStarted();
  }

  activateShield() {
    this.shield = true;
    this.runner.setShield(true);
    this.app.audio.sfx("shield");
    this.app.onShieldStarted();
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
        const power = this.boost > 0 ? PLAYER.jumpVelocity * 2 : PLAYER.jumpVelocity;
        p.vy = power;
        p.grounded = false;
        p.sliding = 0;
        this.app.audio.sfx(this.boost > 0 ? "boostJump" : "jump");
      }
      return;
    }

    if (name === "slide") {
      if (p.grounded) {
        p.sliding = PLAYER.slideTime;
        this.app.audio.sfx("slide");
      } else {
        // fast dive
        p.vy = Math.min(p.vy, -15);
        p.sliding = Math.max(p.sliding, 0.35);
      }
    }
  }

  /* ---------------------------------------------------------------- */
  crash() {
    if (this.phase !== "running") return;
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
  update(dt) {
    this.time += dt;

    if (this.phase === "running") {
      this.elapsed += dt;
      this.speed = Math.min(MAX_SPEED, START_SPEED + this.elapsed * 0.58);
      this.boost = Math.max(0, this.boost - dt);

      this.updatePlayer(dt);
      if (this.phase === "running") {
        this.world.update(dt, this.speed);
        this.world.collectCoins(this.player);
        this.world.collectPickups(this.player);
        this.rain.update(dt, this.speed, this.player.x, 7);
      }
    } else if (this.phase === "crashing") {
      this.crashT += dt;
      this.speed = damp(this.speed, 0, 4, dt);
      this.world.update(dt, this.speed);
      this.rain.update(dt, this.speed, this.player.x, 7);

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
        if (this.onGameOver) this.onGameOver(this.getStats());
      }
    } else {
      // game over: keep the scene alive but frozen
      this.world.update(dt, 0);
      this.runner.update(dt, "dead", 0);
      this.runner.group.rotation.z -= dt * 0.05;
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
    const q = this.world.queryPlayer(p, sweep, fall);
    if (q.hit) {
      if (this.shield) {
        // one-time save: vaporize the obstacle and keep running
        this.shield = false;
        this.shieldGrace = 0.35;
        this.world.destroyObstacle(q.hit);
        this.runner.setShield(false);
        this.app.audio.sfx("shieldBreak");
        this.app.onShieldBreak();
        this.app.flashHit(true);
        this.shake = Math.max(this.shake, 0.55);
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
    const targetX = p.x * 0.42;
    const targetY = 2.93 + p.y * 0.34 + bob;
    const targetZ = 6.0 + (this.speed - START_SPEED) * 0.016;

    this.camera.position.x = damp(this.camera.position.x, targetX + sx, 7, dt);
    this.camera.position.y = damp(this.camera.position.y, targetY + sy, 7, dt);
    this.camera.position.z = damp(this.camera.position.z, targetZ, 5, dt);

    this.lookTarget.x = damp(this.lookTarget.x, p.x * 0.55, 8, dt);
    this.lookTarget.y = damp(this.lookTarget.y, 1.28 + p.y * 0.3, 8, dt);
    this.lookTarget.z = -8.5;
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
  }
}
