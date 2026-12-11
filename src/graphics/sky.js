import * as THREE from "three";
import { makeCanvas, canvasTexture, rand } from "../core/utils.js";
import { glowSprite } from "./textures.js";

/**
 * Distant gradient sky, stars, a ringed planet and horizon haze.
 * Elements ignore fog so they stay visible behind the fogged city.
 */
export function buildSky(scene, { moon = true, stars = 900 } = {}) {
  const group = new THREE.Group();
  group.name = "sky";
  scene.add(group);

  const canvas = makeCanvas(64, 512);
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#020207");
  grad.addColorStop(0.42, "#07040f");
  grad.addColorStop(0.66, "#0b0a18");
  // just above the horizon: keep it as dark as the rest of the night sky
  grad.addColorStop(0.76, "#090812");
  grad.addColorStop(0.795, "#0a0c16");
  grad.addColorStop(0.815, "#08060f");
  grad.addColorStop(0.9, "#08040e");
  grad.addColorStop(1, "#04030a");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 512);
  const gradientTex = canvasTexture(canvas);

  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(700, 360),
    new THREE.MeshBasicMaterial({ map: gradientTex, fog: false, depthWrite: false, toneMapped: false })
  );
  backdrop.position.set(0, 120, -330);
  group.add(backdrop);

  // horizon haze — a barely visible dark tint, no bright band over the road
  const haze = new THREE.Mesh(
    new THREE.PlaneGeometry(500, 34),
    new THREE.MeshBasicMaterial({
      color: 0x0d1c2a,
      transparent: true,
      opacity: 0.06,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  haze.position.set(0, 16, -300);
  group.add(haze);

  // stars
  const starGeo = new THREE.BufferGeometry();
  const positions = new Float32Array(stars * 3);
  for (let i = 0; i < stars; i++) {
    const angle = rand(0, Math.PI * 2);
    const radius = rand(200, 330);
    const y = rand(20, 260);
    positions[i * 3] = Math.cos(angle) * radius;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(angle) * radius - 60;
  }
  starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const starsMesh = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({
      color: 0xcfd9ff,
      size: 1.1,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
  );
  group.add(starsMesh);

  if (moon) {
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(14, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0x9b7bff, fog: false, toneMapped: false })
    );
    planet.position.set(-95, 95, -280);
    group.add(planet);

    const halo = glowSprite(0x8b5cff, 90, 0.55);
    halo.position.copy(planet.position);
    halo.position.z += 4;
    group.add(halo);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(23, 0.45, 4, 90),
      new THREE.MeshBasicMaterial({
        color: 0x4df3ff,
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      })
    );
    ring.position.copy(planet.position);
    ring.rotation.set(1.25, 0.35, 0.2);
    group.add(ring);
  }

  return group;
}
