import * as THREE from "three";
import { rand } from "../core/utils.js";

/**
 * Lightweight rain built from line segments. Follows the camera volume.
 */
export class Rain {
  constructor(scene, count = 520) {
    this.count = count;
    this.scene = scene;
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(count * 6);
    this.drops = [];
    this.speed = 24;

    for (let i = 0; i < count; i++) {
      this.drops.push({
        x: rand(-22, 22),
        y: rand(0, 26),
        z: rand(-50, 12),
        len: rand(0.2, 0.55),
        v: rand(0.75, 1.35),
      });
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.LineBasicMaterial({
      color: 0x9fdcff,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new THREE.LineSegments(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.write();
  }

  setEnabled(value) {
    this.mesh.visible = value;
  }

  write() {
    const p = this.positions;
    for (let i = 0; i < this.count; i++) {
      const d = this.drops[i];
      const o = i * 6;
      p[o] = d.x;
      p[o + 1] = d.y;
      p[o + 2] = d.z;
      p[o + 3] = d.x - 0.03;
      p[o + 4] = d.y - d.len;
      p[o + 5] = d.z;
    }
    this.geometry.attributes.position.needsUpdate = true;
  }

  update(dt, speed, playerX, playerZ) {
    if (!this.mesh.visible) return;
    const dz = speed * dt;
    for (const d of this.drops) {
      d.y -= this.speed * d.v * dt;
      d.z += dz * 0.9;
      if (d.y < 0) {
        d.y += 26;
        d.x = playerX + rand(-22, 22);
      }
      if (d.z > playerZ + 14) {
        d.z -= 64;
        d.x = playerX + rand(-22, 22);
      }
      if (d.x < playerX - 24) d.x += 48;
      if (d.x > playerX + 24) d.x -= 48;
    }
    this.write();
  }
}
