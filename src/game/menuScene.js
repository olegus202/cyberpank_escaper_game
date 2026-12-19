import * as THREE from "three";
import { Runner } from "../graphics/player.js";
import { City } from "../graphics/city.js";
import { buildSky } from "../graphics/sky.js";
import { gridTexture, glowTexture, glowSprite } from "../graphics/textures.js";
import { rand, randInt, chance } from "../core/utils.js";

export class MenuScene {
  constructor(app) {
    this.app = app;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04030b);
    this.scene.fog = new THREE.Fog(0x090515, 18, 90);
    this.scene.environment = app.environment;

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 700);
    this.camera.position.set(1.1, 2.05, 4.4);

    this.time = 0;
    this.portrait = false;

    this.buildLights();
    this.buildStage();

    buildSky(this.scene, { moon: true, stars: 750 });

    this.city = new City(this.scene, { menu: true });

    this.runner = new Runner();
    this.runner.group.position.set(0, 0.3, 0);
    this.runner.group.rotation.y = Math.PI;
    this.scene.add(this.runner.group);

    this.buildHolograms();
    this.buildParticles();
  }

  /* ---------------------------------------------------------------- */
  buildLights() {
    const hemi = new THREE.HemisphereLight(0x5a4cbf, 0x06040c, 0.42);
    this.scene.add(hemi);

    const key = new THREE.SpotLight(0xc7edff, 78, 30, 0.52, 0.55, 1.3);
    key.position.set(3.4, 8, 5);
    key.target.position.set(0, 1, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    this.keyLight = key;
    this.scene.add(key, key.target);

    const magenta = new THREE.SpotLight(0xff2e88, 62, 26, 0.7, 0.7, 1.4);
    magenta.position.set(-4.5, 5.4, 3.4);
    magenta.target.position.set(0, 1.1, 0);
    this.scene.add(magenta, magenta.target);

    const rim = new THREE.SpotLight(0x8b5cff, 72, 24, 0.6, 0.8, 1.4);
    rim.position.set(-0.5, 4.4, -4.8);
    rim.target.position.set(0, 1.3, 0);
    this.scene.add(rim, rim.target);

    const cyanPoint = new THREE.PointLight(0x4df3ff, 7, 10, 2);
    cyanPoint.position.set(2.1, 1.5, 2.0);
    this.scene.add(cyanPoint);

    const warmPoint = new THREE.PointLight(0xffcf7a, 3.5, 8, 2);
    warmPoint.position.set(-1.8, 2.4, 1.5);
    this.scene.add(warmPoint);

    // soft front fill so the face and jacket read against the neon backdrop
    const faceFill = new THREE.PointLight(0xffd9b8, 6.5, 7, 2);
    faceFill.position.set(0.4, 2.45, 3.1);
    this.scene.add(faceFill);
  }

  /* ---------------------------------------------------------------- */
  buildStage() {
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x07070f,
      roughness: 0.3,
      metalness: 0.85,
      envMapIntensity: 1.15,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(130, 130),
      new THREE.MeshBasicMaterial({
        map: gridTexture(),
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = 0.012;
    this.scene.add(grid);

    const daisMat = new THREE.MeshStandardMaterial({
      color: 0x0c0e18,
      metalness: 0.9,
      roughness: 0.22,
      envMapIntensity: 1.4,
    });
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.72, 0.3, 56), daisMat);
    dais.position.y = 0.15;
    dais.castShadow = true;
    dais.receiveShadow = true;
    this.scene.add(dais);

    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.42, 0.03, 56),
      new THREE.MeshStandardMaterial({ color: 0x090b16, metalness: 0.7, roughness: 0.35 })
    );
    top.position.y = 0.305;
    top.receiveShadow = true;
    this.scene.add(top);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.46, 0.022, 6, 80),
      new THREE.MeshStandardMaterial({
        color: 0x12040c,
        emissive: 0xff2e88,
        emissiveIntensity: 3,
        toneMapped: false,
      })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.322;
    this.scene.add(ring);

    const floorRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.5, 0.015, 6, 90),
      new THREE.MeshBasicMaterial({
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    floorRing.rotation.x = Math.PI / 2;
    floorRing.position.y = 0.02;
    this.scene.add(floorRing);

    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 7),
      new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: 0x6b3dff,
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.016;
    this.scene.add(pool);
  }

  /* ---------------------------------------------------------------- */
  buildHolograms() {
    this.holo = new THREE.Group();
    this.holo.position.set(0, 1.45, -2.6);
    this.scene.add(this.holo);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x4df3ff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: 0xff2e88,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.holoRings = [
      new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.012, 6, 90), ringMat),
      new THREE.Mesh(new THREE.TorusGeometry(1.82, 0.008, 6, 90), ringMat2),
      new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.006, 6, 80), ringMat2),
    ];
    this.holoRings[1].rotation.x = 0.4;
    this.holoRings[1].rotation.y = 0.3;
    this.holoRings[2].rotation.x = -0.5;
    this.holoRings.forEach((r) => this.holo.add(r));

    // floating data shards
    this.shards = [];
    const shardGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 9; i++) {
      const color = chance(0.5) ? 0x4df3ff : chance(0.5) ? 0xff2e88 : 0x8b5cff;
      const mat = new THREE.MeshStandardMaterial({
        color: 0x090a14,
        emissive: color,
        emissiveIntensity: 3,
        roughness: 0.2,
        metalness: 0.6,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(shardGeo, mat);
      const size = rand(0.07, 0.18);
      mesh.scale.set(size, size * rand(1, 2.4), size);
      mesh.position.set(rand(-1, 1), rand(-0.9, 1.1), rand(-1, 1));
      this.holo.add(mesh);
      this.shards.push({
        mesh,
        angle: rand(0, Math.PI * 2),
        radius: rand(1.1, 2.3),
        y: rand(-0.8, 1.0),
        speed: rand(0.1, 0.35) * (chance(0.5) ? 1 : -1),
        spin: rand(0.6, 2),
      });
    }

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 1.5, 3.4, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x5f7dff,
        transparent: true,
        opacity: 0.045,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    beam.position.set(0, 2.4, -0.4);
    this.scene.add(beam);
  }

  /* ---------------------------------------------------------------- */
  buildParticles() {
    const count = 170;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const data = [];
    for (let i = 0; i < count; i++) {
      const angle = rand(0, Math.PI * 2);
      const radius = rand(0.9, 4.6);
      const y = rand(0.1, 4.2);
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * radius;
      data.push({ y, speed: rand(0.06, 0.25), phase: rand(0, 6) });
    }
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.particles = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: glowTexture(),
        color: 0x9fe9ff,
        size: 0.055,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
        toneMapped: false,
      })
    );
    this.particles.frustumCulled = false;
    this.particleData = data;
    this.scene.add(this.particles);
  }

  /* ---------------------------------------------------------------- */
  setPixelBuildings(enabled) {
    return this.city.setPixelMode(enabled);
  }

  /* ---------------------------------------------------------------- */
  update(dt) {
    this.time += dt;
    const t = this.time;

    this.runner.update(dt, "idle", 0);
    this.city.update(dt, 0);

    // camera orbit
    const portrait = this.portrait;
    const radius = portrait ? 5.6 : 4.55;
    const angle = 0.24 + Math.sin(t * 0.11) * 0.14;
    const targetY = portrait ? 1.35 : 2.05;
    this.camera.position.set(
      Math.sin(angle) * radius,
      targetY + Math.sin(t * 0.35) * 0.05,
      Math.cos(angle) * radius + 0.15
    );
    this.camera.lookAt(portrait ? 0 : -0.8, portrait ? 1.0 : 1.02, 0);

    // holograms
    this.holo.rotation.z = Math.sin(t * 0.15) * 0.1;
    this.holoRings[0].rotation.z += dt * 0.12;
    this.holoRings[1].rotation.z -= dt * 0.18;
    this.holoRings[2].rotation.z += dt * 0.24;
    for (const s of this.shards) {
      s.angle += dt * s.speed;
      s.mesh.position.set(
        Math.cos(s.angle) * s.radius,
        s.y + Math.sin(t * 0.6 + s.angle) * 0.18,
        Math.sin(s.angle) * s.radius
      );
      s.mesh.rotation.x += dt * s.spin;
      s.mesh.rotation.y += dt * s.spin * 0.7;
    }

    // rising motes
    const positions = this.particles.geometry.attributes.position.array;
    for (let i = 0; i < this.particleData.length; i++) {
      const d = this.particleData[i];
      d.y += d.speed * dt;
      if (d.y > 4.4) d.y = 0.1;
      positions[i * 3 + 1] = d.y + Math.sin(t * 0.8 + d.phase) * 0.06;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
  }

  onResize(width, height) {
    this.camera.aspect = width / height;
    this.portrait = width / height < 0.95;
    this.camera.fov = this.portrait ? 46 : 40;
    this.camera.updateProjectionMatrix();
  }
}
