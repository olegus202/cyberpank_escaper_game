import * as THREE from "three";

/**
 * Builds a small neon "studio" and bakes it into a PMREM environment map.
 * Gives metals and wet asphalt believable colored reflections without HDR assets.
 */
export function createNeonEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x020207);

  const panel = (color, intensity, position, rotation, w = 12, h = 12) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    envScene.add(mesh);
  };

  // ambient ceil glow
  panel(0x6a7dff, 0.5, [0, 12, 0], [Math.PI / 2, 0, 0], 24, 24);
  // cyan wall
  panel(0x4df3ff, 1.9, [-12, 4, 0], [0, Math.PI / 2, 0], 16, 10);
  // magenta wall
  panel(0xff2e88, 1.7, [12, 3, 2], [0, -Math.PI / 2, 0], 16, 9);
  // violet back light
  panel(0x8b5cff, 1.5, [0, 5, -12], [0, 0, 0], 18, 10);
  // warm strip accents
  panel(0xffcf7a, 3.0, [6, 8, -8], [0, -0.5, 0], 3, 1.2);
  panel(0xffffff, 1.6, [-7, 9, 5], [0.3, 0.6, 0], 2.4, 2.4);

  const target = pmrem.fromScene(envScene, 0.07);
  const texture = target.texture;

  envScene.traverse((child) => {
    if (child.isMesh) {
      child.geometry.dispose();
      child.material.dispose();
    }
  });
  pmrem.dispose();

  return texture;
}
