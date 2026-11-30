import * as THREE from "three";
import { clamp, damp } from "../core/utils.js";

const std = (opts) => new THREE.MeshStandardMaterial(opts);

function capsule(radius, length, material, radial = 10) {
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 4, radial), material);
  mesh.castShadow = true;
  return mesh;
}

/**
 * Cyber-runner assembled from primitives, animated procedurally.
 * Front of the character faces -Z.
 */
export class Runner {
  constructor() {
    this.group = new THREE.Group();
    this.visual = new THREE.Group();
    this.group.add(this.visual);

    this.time = 0;
    this.runPhase = 0;
    this.slideBlend = 0;
    this.slideLift = 0;
    this.boost = false;

    const materials = {
      jacket: std({ color: 0x223054, roughness: 0.52, metalness: 0.4 }),
      jacketDark: std({ color: 0x131a30, roughness: 0.62, metalness: 0.32 }),
      pants: std({ color: 0x1b2140, roughness: 0.82, metalness: 0.15 }),
      skin: std({ color: 0xdfae8a, roughness: 0.66, metalness: 0.04 }),
      hair: std({ color: 0x302843, roughness: 0.85, metalness: 0.1 }),
      metal: std({ color: 0x2b3554, roughness: 0.28, metalness: 0.95 }),
      black: std({ color: 0x07080f, roughness: 0.6, metalness: 0.5 }),
      magenta: std({ color: 0x140510, emissive: 0xff2e88, emissiveIntensity: 2.2, roughness: 0.4, metalness: 0.2 }),
      cyan: std({ color: 0x021015, emissive: 0x4df3ff, emissiveIntensity: 2.4, roughness: 0.35, metalness: 0.2 }),
      violet: std({ color: 0x0a0618, emissive: 0x8b5cff, emissiveIntensity: 1.9, roughness: 0.4, metalness: 0.2 }),
      visor: std({ color: 0x0d3c46, emissive: 0x7af8ff, emissiveIntensity: 1.35, roughness: 0.18, metalness: 0.75 }),
      sole: std({ color: 0x031417, emissive: 0x35ffd0, emissiveIntensity: 1.8, roughness: 0.5 }),
    };
    this.materials = materials;

    const add = (mesh, parent = this.visual) => {
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    /* ---------------- hips + legs ---------------- */
    this.hips = new THREE.Group();
    this.hips.position.y = 0.86;
    this.visual.add(this.hips);

    const pelvis = capsule(0.16, 0.1, materials.pants);
    pelvis.scale.set(1.12, 1, 0.78);
    pelvis.position.y = 0.02;
    add(pelvis, this.hips);

    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.022, 6, 18), materials.magenta);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.1;
    belt.scale.z = 0.8;
    add(belt, this.hips);

    const makeLeg = (side) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.125, 0.02, 0);
      this.hips.add(hip);

      const upperTotal = 0.4;
      const thigh = capsule(0.1, 0.2, materials.pants);
      thigh.position.y = -upperTotal / 2;
      add(thigh, hip);

      const knee = new THREE.Group();
      knee.position.y = -upperTotal;
      hip.add(knee);

      const lowerTotal = 0.37;
      const shin = capsule(0.083, 0.2, materials.pants);
      shin.position.y = -lowerTotal / 2;
      add(shin, knee);

      const ankle = new THREE.Group();
      ankle.position.y = -lowerTotal;
      knee.add(ankle);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.31), materials.black);
      shoe.position.set(0, -0.03, -0.06);
      shoe.castShadow = true;
      ankle.add(shoe);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.028, 0.32), materials.sole);
      sole.position.set(0, -0.09, -0.06);
      ankle.add(sole);

      // neon calf strips
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.18, 0.02), materials.cyan);
      strip.position.set(side * 0.078, -0.18, 0.02);
      ankle.add(strip);

      return { hip, knee, ankle };
    };

    this.legL = makeLeg(-1);
    this.legR = makeLeg(1);

    /* ---------------- torso ---------------- */
    this.torso = new THREE.Group();
    this.torso.position.y = 0.86;
    this.visual.add(this.torso);

    const chest = capsule(0.2, 0.28, materials.jacket);
    chest.scale.set(1, 1, 0.82);
    chest.position.y = 0.27;
    add(chest, this.torso);

    const abdomen = capsule(0.155, 0.12, materials.jacketDark);
    abdomen.scale.set(1, 1, 0.78);
    abdomen.position.y = 0.02;
    add(abdomen, this.torso);

    // zip / chest light
    const zip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.38, 0.02), materials.magenta);
    zip.position.set(0, 0.27, -0.168);
    this.torso.add(zip);

    // collar
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.028, 6, 16), materials.jacketDark);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.55;
    add(collar, this.torso);

    // shoulder pads
    [-1, 1].forEach((side) => {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.26), materials.jacketDark);
      pad.position.set(side * 0.255, 0.47, 0);
      pad.rotation.z = side * -0.2;
      add(pad, this.torso);

      const padLight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.016, 0.05), materials.magenta);
      padLight.position.set(side * 0.255, 0.515, -0.08);
      this.torso.add(padLight);
    });

    // back spine light
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.32, 0.02), materials.cyan);
    spine.position.set(0, 0.3, 0.17);
    this.torso.add(spine);

    /* ---------------- arms ---------------- */
    const makeArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.3, 0.45, 0);
      this.torso.add(shoulder);

      const upperTotal = 0.3;
      const upper = capsule(0.083, 0.14, materials.jacket, 8);
      upper.position.y = -upperTotal / 2;
      add(upper, shoulder);

      const elbow = new THREE.Group();
      elbow.position.y = -upperTotal;
      shoulder.add(elbow);

      const lowerTotal = 0.27;
      const lower = capsule(0.068, 0.14, materials.jacketDark, 8);
      lower.position.y = -lowerTotal / 2;
      add(lower, elbow);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 8), materials.black);
      hand.position.y = -lowerTotal - 0.02;
      hand.castShadow = true;
      elbow.add(hand);

      const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.08), materials.cyan);
      cuff.position.y = -lowerTotal + 0.06;
      elbow.add(cuff);

      return { shoulder, elbow };
    };

    this.armL = makeArm(-1);
    this.armR = makeArm(1);

    /* ---------------- head ---------------- */
    this.head = new THREE.Group();
    this.head.position.y = 0.7;
    this.torso.add(this.head);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.1, 8), materials.skin);
    neck.position.y = -0.04;
    this.head.add(neck);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.16, 18, 16), materials.skin);
    skull.scale.set(0.96, 1.05, 1.0);
    skull.position.y = 0.1;
    add(skull, this.head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.166, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), materials.hair);
    hair.position.set(0, 0.12, 0.008);
    hair.scale.set(1.0, 1.0, 1.02);
    add(hair, this.head);

    // visor
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.066, 0.045), materials.visor);
    visor.position.set(0, 0.105, -0.14);
    this.head.add(visor);

    const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.018, 0.036), materials.black);
    visorFrame.position.set(0, 0.148, -0.138);
    this.head.add(visorFrame);

    // brow shadow line above the visor for readability
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.012, 0.03), materials.hair);
    brow.position.set(0, 0.168, -0.14);
    this.head.add(brow);

    // ear piece / headphones
    [-1, 1].forEach((side) => {
      const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.035, 12), materials.metal);
      ear.rotation.z = Math.PI / 2;
      ear.position.set(side * 0.15, 0.09, 0);
      add(ear, this.head);
      const earLight = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.03, 0.03), materials.magenta);
      earLight.position.set(side * 0.168, 0.09, 0);
      this.head.add(earLight);
    });

    // breathing mask
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.075, 0.08), materials.jacketDark);
    mask.position.set(0, 0.015, -0.135);
    this.head.add(mask);
    const maskLight = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.01), materials.cyan);
    maskLight.position.set(0, 0.015, -0.176);
    this.head.add(maskLight);

    /* ---------------- backpack + blade ---------------- */
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.32, 0.15), materials.jacketDark);
    pack.position.set(0, 0.29, 0.24);
    add(pack, this.torso);

    const packBar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.02), materials.cyan);
    packBar.position.set(0, 0.36, 0.32);
    this.torso.add(packBar);

    const packDot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.02), materials.magenta);
    packDot.position.set(0.08, 0.22, 0.32);
    this.torso.add(packDot);

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.78, 0.055), materials.metal);
    blade.position.set(-0.16, 0.3, 0.35);
    blade.rotation.z = 0.34;
    add(blade, this.torso);

    const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.78, 0.015), materials.magenta);
    bladeEdge.position.set(-0.19, 0.3, 0.383);
    bladeEdge.rotation.z = 0.34;
    this.torso.add(bladeEdge);

    const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.06), materials.black);
    hilt.position.set(-0.3, -0.07, 0.35);
    hilt.rotation.z = 0.34;
    this.torso.add(hilt);

    /* ---------------- shield bubble ---------------- */
    this.shieldActive = false;
    const bubbleGeo = new THREE.SphereGeometry(0.8, 18, 14);
    this.shieldBubble = new THREE.Mesh(
      bubbleGeo,
      new THREE.MeshBasicMaterial({
        color: 0x35ffb0,
        transparent: true,
        opacity: 0.09,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    this.shieldBubble.position.y = 1.0;
    this.shieldBubble.visible = false;

    this.shieldCage = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.83, 1),
      new THREE.MeshBasicMaterial({
        color: 0x9fffe0,
        wireframe: true,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    this.shieldCage.position.y = 1.0;
    this.shieldCage.visible = false;

    this.group.add(this.shieldBubble, this.shieldCage);

    /* ---------------- soft contact shadow ---------------- */
    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = shadowCanvas.height = 64;
    const sctx = shadowCanvas.getContext("2d");
    const grad = sctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0, "rgba(0,0,0,0.55)");
    grad.addColorStop(0.6, "rgba(0,0,0,0.22)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 1.5),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.75 })
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.012;
    blob.renderOrder = 1;
    this.contactShadow = blob;
    this.group.add(blob);
  }

  /** pose: idle | run | jump | slide | dead */
  update(dt, pose = "idle", speed = 20) {
    this.time += dt;
    const t = this.time;
    const isSlide = pose === "slide";
    this.slideBlend = damp(this.slideBlend, isSlide ? 1 : 0, 16, dt);

    if (pose === "run") {
      this.runPhase += dt * (7.2 + speed * 0.19);
    } else if (pose === "idle") {
      this.runPhase += dt * 1.4;
    }

    const p = this.runPhase;
    const target = {};

    if (pose === "idle") {
      const breathe = Math.sin(t * 1.5);
      target.visualY = breathe * 0.008;
      target.visualRx = -0.015;
      target.legL = 0.03;
      target.legR = -0.02;
      target.kneeL = -0.06;
      target.kneeR = -0.03;
      target.armL = 0.05 + breathe * 0.02;
      target.armR = 0.02 - breathe * 0.02;
      target.elbowL = 0.18;
      target.elbowR = 0.12;
      target.torsoRx = -0.02 + breathe * 0.012;
      target.torsoRy = Math.sin(t * 0.4) * 0.06;
      target.headRy = Math.sin(t * 0.55) * 0.16;
      target.headRx = 0.03;
      target.hipsRy = 0;
      target.armLz = 0.06;
      target.armRz = -0.06;
    } else if (pose === "run") {
      const amp = clamp(0.62 + speed * 0.008, 0.7, 1.0);
      const swing = Math.sin(p);
      const swing2 = Math.sin(p + Math.PI);
      target.visualY = Math.abs(Math.sin(p)) * 0.05 - 0.012;
      target.visualRx = -0.18;
      target.legL = swing * amp;
      target.legR = swing2 * amp;
      target.kneeL = -0.12 - Math.max(0, -swing) * 1.15 * amp;
      target.kneeR = -0.12 - Math.max(0, -swing2) * 1.15 * amp;
      target.armL = -swing * 0.85;
      target.armR = -swing2 * 0.85;
      target.elbowL = 0.55 + Math.max(0, -swing) * 0.45;
      target.elbowR = 0.55 + Math.max(0, -swing2) * 0.45;
      target.torsoRx = -0.24;
      target.torsoRy = swing * 0.07;
      target.headRy = -swing * 0.04;
      target.headRx = 0.14;
      target.hipsRy = -swing * 0.05;
      target.armLz = 0.14;
      target.armRz = -0.14;
    } else if (pose === "jump") {
      target.visualY = 0;
      target.visualRx = -0.05;
      target.legL = 0.42;
      target.legR = -0.55;
      target.kneeL = -1.25;
      target.kneeR = -0.75;
      target.armL = -1.55;
      target.armR = -1.25;
      target.elbowL = 0.5;
      target.elbowR = 0.35;
      target.torsoRx = -0.1;
      target.torsoRy = 0;
      target.headRx = -0.05;
      target.headRy = 0;
      target.hipsRy = 0;
      target.armLz = 0.3;
      target.armRz = -0.3;
    } else if (pose === "slide") {
      target.visualY = -0.32 + this.slideLift;
      target.visualRx = 0;
      target.legL = 1.3;
      target.legR = 0.35;
      target.kneeL = -0.18;
      target.kneeR = -1.6;
      target.armL = -1.05;
      target.armR = -0.85;
      target.elbowL = 0.4;
      target.elbowR = 0.6;
      target.torsoRx = -0.85;
      target.torsoRy = 0;
      target.headRy = 0;
      target.headRx = 0.35;
      target.hipsRy = 0;
      target.armLz = 0.4;
      target.armRz = -0.4;
    } else {
      // dead
      target.visualY = 0;
      target.visualRx = -0.9;
      target.legL = -0.5;
      target.legR = 0.6;
      target.kneeL = -0.6;
      target.kneeR = -0.2;
      target.armL = -2.2;
      target.armR = 1.4;
      target.elbowL = 0.4;
      target.elbowR = 0.9;
      target.torsoRx = 0.2;
      target.torsoRy = 0;
      target.headRx = -0.2;
      target.headRy = 0.3;
      target.hipsRy = 0;
      target.armLz = 0.6;
      target.armRz = -0.5;
    }

    // smooth everything
    const k = pose === "run" ? 24 : 12;
    const vis = this.visual;
    vis.position.y = damp(vis.position.y, target.visualY, k, dt);
    vis.rotation.x = damp(vis.rotation.x, target.visualRx, k, dt);

    this.hips.rotation.y = damp(this.hips.rotation.y, target.hipsRy, k, dt);
    this.torso.rotation.x = damp(this.torso.rotation.x, target.torsoRx, k, dt);
    this.torso.rotation.y = damp(this.torso.rotation.y, target.torsoRy, k, dt);
    this.head.rotation.x = damp(this.head.rotation.x, target.headRx, 10, dt);
    this.head.rotation.y = damp(this.head.rotation.y, target.headRy, 8, dt);

    this.legL.hip.rotation.x = damp(this.legL.hip.rotation.x, target.legL, k, dt);
    this.legR.hip.rotation.x = damp(this.legR.hip.rotation.x, target.legR, k, dt);
    this.legL.knee.rotation.x = damp(this.legL.knee.rotation.x, target.kneeL, k, dt);
    this.legR.knee.rotation.x = damp(this.legR.knee.rotation.x, target.kneeR, k, dt);

    this.armL.shoulder.rotation.x = damp(this.armL.shoulder.rotation.x, target.armL, k, dt);
    this.armR.shoulder.rotation.x = damp(this.armR.shoulder.rotation.x, target.armR, k, dt);
    this.armL.shoulder.rotation.z = damp(this.armL.shoulder.rotation.z, target.armLz, k, dt);
    this.armR.shoulder.rotation.z = damp(this.armR.shoulder.rotation.z, target.armRz, k, dt);
    this.armL.elbow.rotation.x = damp(this.armL.elbow.rotation.x, target.elbowL, k, dt);
    this.armR.elbow.rotation.x = damp(this.armR.elbow.rotation.x, target.elbowR, k, dt);

    // subtle neon pulse
    const pulse = 1 + Math.sin(t * 2.4) * 0.08;
    this.materials.magenta.emissiveIntensity = 2.0 * pulse;
    this.materials.cyan.emissiveIntensity = 2.1 * pulse;

    // jump boost feedback: soles and visor burn bright while active
    if (this.boost) {
      const b = 1 + Math.sin(t * 9) * 0.3;
      this.materials.sole.emissiveIntensity = 3.6 * b;
      this.materials.visor.emissiveIntensity = 2.4 * b;
    } else {
      this.materials.sole.emissiveIntensity = 1.8;
      this.materials.visor.emissiveIntensity = 1.35;
    }

    // shield bubble breathes slowly while charged
    if (this.shieldActive) {
      const pulse = 1 + Math.sin(t * 5) * 0.14;
      this.shieldBubble.material.opacity = 0.085 * pulse;
      this.shieldCage.material.opacity = 0.2 * pulse;
      this.shieldCage.rotation.y += dt * 0.7;
      this.shieldCage.rotation.x = Math.sin(t * 0.6) * 0.15;
    }
  }

  setShield(active) {
    this.shieldActive = active;
    this.shieldBubble.visible = active;
    this.shieldCage.visible = active;
  }

  setOpacity(value) {
    this.group.traverse((child) => {
      if (child.material && child.material.transparent !== undefined) {
        child.material.transparent = value < 1;
        child.material.opacity = value;
      }
    });
  }
}
