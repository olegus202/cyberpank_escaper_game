import * as THREE from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { rand, randInt, pick, chance } from "../core/utils.js";
import {
  buildingTexture,
  signTexture,
  archSignTexture,
  holoTexture,
  glowTexture,
  glowSprite,
} from "./textures.js";

const SIGN_TEXTS = ["NEON", "RAMEN", "CYBER", "NIGHT", "DATA", "HOTEL", "2 0 8 7", "ESCAPE", "SYNTH", "VOID"];
const SIGN_COLORS = ["#4df3ff", "#ff2e88", "#8b5cff", "#ffcf4d", "#35ffb0"];
const ARCH_TEXTS = ["SECTOR 07", "NEURODISTRICT", "ESCAPE ROUTE", "NO EXIT", "DISTRICT 12", "SIGNAL LOST"];

const BOX = new THREE.BoxGeometry(1, 1, 1);
const PLANE = new THREE.PlaneGeometry(1, 1);
// objects wrap back once they are safely behind the camera
const RECYCLE_BACK = 55;
const BUILDING_ROWS = [
  { xNear: 11.5, xFar: 17, step: 18, count: 12, height: [12, 46], width: [7, 13] },
  { xNear: 22, xFar: 30, step: 24, count: 9, height: [18, 62], width: [9, 16] },
  { xNear: 37, xFar: 52, step: 35, count: 6, height: [26, 80], width: [12, 22] },
];

const PIXEL_MODEL_URL = "models/obj/base/PixelBuilding.obj";
const PIXEL_BASE_TEXTURE_URL = "textures/base/PixelBuildingTexture.png";
const PIXEL_LIGHTING_TEXTURE_URL = "textures/lighting/PixelBuildingLightingTexture.png";

function assetUrl(path) {
  return new URL(path, document.baseURI).href;
}

let pixelAssetsPromise = null;

/**
 * Модель PixelBuilding из Blockbench (5×10×5, низ на y=0) + две текстуры:
 * textures/base — обычная, textures/lighting — неоновая (emissiveMap).
 * Геометрия нормализуется по bounding box, чтобы модель можно было править
 * в Blockbench, не подгоняя вручную начало координат и масштаб.
 */
function loadPixelAssets() {
  if (pixelAssetsPromise) return pixelAssetsPromise;
  const loader = new THREE.TextureLoader();
  pixelAssetsPromise = Promise.all([
    fetch(assetUrl(PIXEL_MODEL_URL)).then((res) => {
      if (!res.ok) throw new Error(`PixelBuilding.obj: HTTP ${res.status}`);
      return res.text();
    }),
    loader.loadAsync(assetUrl(PIXEL_BASE_TEXTURE_URL)),
    loader.loadAsync(assetUrl(PIXEL_LIGHTING_TEXTURE_URL)),
  ])
    .then(([objText, baseMap, lightingMap]) => {
      const root = new OBJLoader().parse(objText);
      let geometry = null;
      root.traverse((obj) => {
        if (!geometry && obj.isMesh && obj.geometry?.attributes?.position) {
          geometry = obj.geometry;
        }
      });
      if (!geometry) throw new Error("PixelBuilding.obj: не найдена геометрия");

      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      const size = box.getSize(new THREE.Vector3());
      if (!(size.x > 0 && size.y > 0 && size.z > 0)) {
        throw new Error("PixelBuilding.obj: пустая геометрия");
      }
      const center = box.getCenter(new THREE.Vector3());
      geometry.translate(-center.x, -box.min.y, -center.z);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();

      for (const tex of [baseMap, lightingMap]) {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestMipmapLinearFilter;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
      }

      // Обе текстуры лежат в атласе 128×128: UV из OBJ уже указывают на
      // нужные ячейки. Обычная — albedo, неоновая — карта свечения.
      const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: baseMap,
        emissive: 0xffffff,
        emissiveMap: lightingMap,
        emissiveIntensity: 1.35,
        roughness: 0.58,
        metalness: 0.28,
      });
      material.name = "PixelBuildingMaterial";
      return { geometry, size, material };
    })
    .catch((error) => {
      // при следующем запросе (например, после восстановления сети) пробуем снова
      pixelAssetsPromise = null;
      throw error;
    });
  return pixelAssetsPromise;
}

function makeRoofMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0x07080f,
    roughness: 0.8,
    metalness: 0.3,
    emissive: 0x0a1430,
    emissiveIntensity: 0.18,
  });
}

/** Собирает неоновые материалы города для бонусной перекраски в такт. */
function collectNeonMaterials(root) {
  const seen = new Set();
  const entries = [];
  root.traverse((obj) => {
    const materials = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    for (const material of materials) {
      if (!material || seen.has(material)) continue;
      const emissiveSum = material.emissive
        ? material.emissive.r + material.emissive.g + material.emissive.b
        : 0;
      if (
        material.emissive &&
        (Number(material.emissiveIntensity) || 0) >= 0.6 &&
        emissiveSum > 0.05
      ) {
        seen.add(material);
        entries.push({
          material,
          kind: "emissive",
          base: material.emissive.clone(),
          intensity: Number(material.emissiveIntensity) || 1,
        });
      } else if (
        material.isMeshBasicMaterial &&
        !material.isSpriteMaterial &&
        material.color &&
        material.color.r + material.color.g + material.color.b > 0.9
      ) {
        seen.add(material);
        entries.push({
          material,
          kind: "color",
          base: material.color.clone(),
          intensity: 1,
        });
      }
    }
  });
  return entries;
}

export class City {
  constructor(parent, { density = 1, menu = false, onNeonMaterialsChanged = null } = {}) {
    this.group = new THREE.Group();
    parent.add(this.group);
    this.recyclers = [];
    this.menu = menu;
    this.density = density;
    this.time = 0;
    this.glowPulse = [];
    this.buildings = [];
    this.onNeonMaterialsChanged = onNeonMaterialsChanged;
    this.roofMaterial = makeRoofMaterial();

    // Два взаимозаменяемых слоя домов: обычные и «Пиксели». Они живут в одних
    // и тех же слотах и едут по одной ленте, поэтому переключение не двигает
    // препятствия и не оставляет пустых участков.
    this.standardBuildingLayer = new THREE.Group();
    this.standardBuildingLayer.name = "city-standard-buildings";
    this.group.add(this.standardBuildingLayer);
    this.pixelBuildingLayer = new THREE.Group();
    this.pixelBuildingLayer.name = "city-pixel-buildings";
    this.pixelBuildingLayer.visible = false;
    this.group.add(this.pixelBuildingLayer);
    this.pixelMode = false;
    this.pixelBuilt = false;
    this.buildingSlots = [];

    this.buildStreetLights();
    this.buildBuildings();
    this.buildArches();
    this.buildSkyline();
    this.buildDrones();
    this.neonMaterials = collectNeonMaterials(this.group);

    this.pixelAssetsPromise = loadPixelAssets()
      .then((assets) => {
        this.pixelAssets = assets;
        this.buildPixelBuildings(assets);
        this.pixelBuilt = true;
        this.applyPixelVisibility();
        this.refreshNeonMaterials();
        return true;
      })
      .catch((error) => {
        console.warn("PixelBuilding не загружен:", error);
        this.applyPixelVisibility();
        return false;
      });
  }

  /** Включает/выключает пиксельные дома. Промис резолвится в true, когда модель готова. */
  setPixelMode(enabled) {
    this.pixelMode = Boolean(enabled);
    this.applyPixelVisibility();
    return this.pixelAssetsPromise.then((ok) => {
      this.applyPixelVisibility();
      return ok || !this.pixelMode;
    });
  }

  applyPixelVisibility() {
    const showPixel = Boolean(this.pixelMode && this.pixelBuilt);
    this.pixelBuildingLayer.visible = showPixel;
    this.standardBuildingLayer.visible = !showPixel;
  }

  refreshNeonMaterials() {
    this.neonMaterials = collectNeonMaterials(this.group);
    this.onNeonMaterialsChanged?.();
  }

  /* ------------------------------------------------------------ */
  buildBuildings() {
    [-1, 1].forEach((side) => {
      BUILDING_ROWS.forEach((row, rowIndex) => {
        const span = row.step * row.count;

        for (let i = 0; i < row.count; i++) {
          const w = rand(row.width[0], row.width[1]);
          const d = rand(w * 0.7, w * 1.35);
          const h = rand(row.height[0], row.height[1]);
          const x = side * rand(row.xNear, row.xFar);
          const z = 38 - i * row.step + rand(-4, 4);

          const tex = buildingTexture(randInt(0, 4), w, h);
          const sideMat = new THREE.MeshStandardMaterial({
            color: 0x0a0b16,
            map: tex,
            emissive: 0xffffff,
            emissiveMap: tex,
            emissiveIntensity: 0.68,
            roughness: 0.58,
            metalness: 0.42,
          });

          const mesh = new THREE.Mesh(BOX, [
            sideMat,
            sideMat,
            this.roofMaterial,
            this.roofMaterial,
            sideMat,
            sideMat,
          ]);
          mesh.scale.set(w, h, d);
          mesh.position.y = h / 2;
          mesh.castShadow = false;
          mesh.receiveShadow = false;

          const slot = { w, d, h, x, z, side, rowIndex, span };
          const b = this.addBuilding({
            target: this.standardBuildingLayer,
            mesh,
            w,
            d,
            h,
            x,
            z,
            side,
            rowIndex,
            span,
          });
          slot.standard = b;
          this.buildingSlots.push(slot);
        }
      });
    });
  }

  /** Строит второй слой домов из PixelBuilding.obj в тех же слотах, что и обычные. */
  buildPixelBuildings(assets) {
    if (this.pixelBuilt) return;
    const { geometry, size, material } = assets;
    for (const slot of this.buildingSlots) {
      const { w, d, h, x, z, side, rowIndex, span } = slot;
      const mesh = new THREE.Mesh(geometry, material);
      // Случайный поворот на 90° вокруг вертикальной оси. Для повёрнутых
      // на бок секторов меняем местами ширину/глубину, чтобы пятно застройки
      // осталось ровно в исходном слоте w×d и не наезжало на дорогу.
      const turns = randInt(0, 3);
      const quarterTurn = turns % 2 === 1;
      mesh.rotation.y = turns * (Math.PI / 2);
      mesh.scale.set(
        (quarterTurn ? d : w) / size.x,
        h / size.y,
        (quarterTurn ? w : d) / size.z
      );
      // геометрия уже отцентрирована по X/Z и опущена на y=0
      mesh.position.y = 0;
      mesh.castShadow = false;
      mesh.receiveShadow = false;

      const b = this.addBuilding({
        target: this.pixelBuildingLayer,
        mesh,
        w,
        d,
        h,
        x,
        z,
        side,
        rowIndex,
        span,
      });
      // если модель догрузилась позже, встаём на ту же точку ленты, где уже едет обычный дом
      b.position.z = slot.standard?.position.z ?? z;
    }
  }

  /** Общая обвязка дома: меш, крышные детали, вывеска и реклама. */
  addBuilding({ target, mesh, w, d, h, x, z, side, rowIndex, span }) {
    // building wrapper group holds mesh + rooftop details + signs
    const b = new THREE.Group();
    b.position.set(x, 0, z);
    b.add(mesh);

    // rooftop edge light
    if (chance(0.42)) {
      const neon = chance(0.5)
        ? new THREE.MeshStandardMaterial({ color: 0x021014, emissive: 0x4df3ff, emissiveIntensity: 2.2 })
        : new THREE.MeshStandardMaterial({ color: 0x12040c, emissive: 0xff2e88, emissiveIntensity: 2.2 });
      const strip = new THREE.Mesh(BOX, neon);
      const sw = w * 0.7;
      strip.scale.set(sw, 0.14, 0.3);
      strip.position.set(0, h + 0.05, -d / 2 + 0.2);
      b.add(strip);
    }

    // antenna mast
    if (h > 30 && chance(0.5)) {
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.09, rand(3, 9), 5),
        new THREE.MeshStandardMaterial({ color: 0x1a2030, metalness: 0.9, roughness: 0.4 })
      );
      const mh = mast.geometry.parameters.height;
      mast.position.set(rand(-w * 0.25, w * 0.25), h + mh / 2, rand(-d * 0.2, d * 0.2));
      b.add(mast);
      const lamp = glowSprite(chance(0.5) ? 0xff3040 : 0xffcf4d, 1.7, 0.75);
      lamp.position.set(mast.position.x, h + mh, mast.position.z);
      b.add(lamp);
      this.glowPulse.push({ sprite: lamp, speed: rand(1.2, 2.8), phase: rand(0, 6) });
    }

    // vertical neon sign facing the road
    if (rowIndex === 0 && chance(0.55)) {
      const text = pick(SIGN_TEXTS);
      const color = pick(SIGN_COLORS);
      const tex2 = signTexture(text, color, true);
      const signW = rand(1.8, 2.6);
      const signH = Math.min(h - 5, rand(5, 9));
      if (signH > 3.4) {
        const mat = new THREE.MeshBasicMaterial({
          map: tex2,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        });
        const sign = new THREE.Mesh(PLANE, mat);
        sign.scale.set(signW, signH, 1);
        sign.position.set(-side * (w / 2 + 0.08), rand(4, h - signH / 2 - 1), rand(-d * 0.2, d * 0.2));
        sign.rotation.y = -side * Math.PI / 2;
        b.add(sign);

        const mount = new THREE.Mesh(
          BOX,
          new THREE.MeshStandardMaterial({ color: 0x0a0c14, metalness: 0.8, roughness: 0.5 })
        );
        mount.scale.set(0.16, 0.16, signH * 0.9);
        mount.position.set(-side * (w / 2 + 0.02), sign.position.y, sign.position.z);
        b.add(mount);
      }
    }

    // horizontal holo billboard on mid row
    if (rowIndex === 1 && chance(0.3)) {
      const tex3 = holoTexture();
      const mat = new THREE.MeshBasicMaterial({
        map: tex3,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        opacity: 0.9,
      });
      const bill = new THREE.Mesh(PLANE, mat);
      const bw = rand(6, 10);
      const bh = bw * 0.5;
      bill.scale.set(bw, bh, 1);
      bill.position.set(-side * (w / 2 + 0.1), rand(8, Math.max(10, h * 0.7)), 0);
      bill.rotation.y = -side * Math.PI / 2;
      b.add(bill);
      this.glowPulse.push({ sprite: bill, material: mat, speed: rand(1.5, 3), phase: rand(0, 8), hologram: true });
    }

    target.add(b);
    this.buildings.push(b);
    // each building recycles on its own: jump one full span back once
    // it is behind the camera — the street never has empty stretches
    this.recyclers.push({ object: b, span, back: RECYCLE_BACK });
    return b;
  }

  /* ------------------------------------------------------------ */
  buildStreetLights() {
    const colors = [0x4df3ff, 0xff2e88];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x141a2a, metalness: 0.85, roughness: 0.4 });
    const lampMatCyan = new THREE.MeshStandardMaterial({
      color: 0x031418,
      emissive: 0x6ffbff,
      emissiveIntensity: 2.4,
      toneMapped: false,
    });
    const lampMatMagenta = new THREE.MeshStandardMaterial({
      color: 0x160410,
      emissive: 0xff5aa6,
      emissiveIntensity: 2.4,
      toneMapped: false,
    });
    const poolMat = (color) =>
      new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color,
        transparent: true,
        opacity: 0.17,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
    const poolCyan = poolMat(0x4df3ff);
    const poolMagenta = poolMat(0xff2e88);

    const step = 17;
    const count = 12;
    const span = step * count;

    [-1, 1].forEach((side, sideIndex) => {
      for (let i = 0; i < count; i++) {
        const g = new THREE.Group();
        g.position.set(side * 5.35, 0, 32 - i * step);
        const color = colors[(i + sideIndex) % 2];

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 4.6, 6), poleMat);
        pole.position.y = 2.3;
        g.add(pole);

        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.07, 0.1), poleMat);
        arm.position.set(-side * 0.52, 4.5, 0);
        g.add(arm);

        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.22), (i + sideIndex) % 2 === 0 ? lampMatCyan : lampMatMagenta);
        lamp.position.set(-side * 1.02, 4.44, 0);
        g.add(lamp);

        const glow = glowSprite(color, 1.9, 0.5);
        glow.position.set(-side * 1.02, 4.42, 0);
        g.add(glow);
        this.glowPulse.push({ sprite: glow, speed: rand(0.6, 1.4), phase: rand(0, 6) });

        const pool = new THREE.Mesh(PLANE, (i + sideIndex) % 2 === 0 ? poolCyan : poolMagenta);
        pool.rotation.x = -Math.PI / 2;
        pool.scale.set(7, 5, 1);
        pool.position.set(-side * 1.4, 0.02, 0);
        g.add(pool);

        this.group.add(g);
        this.recyclers.push({ object: g, span, back: RECYCLE_BACK });
      }
    });
  }

  /* ------------------------------------------------------------ */
  buildArches() {
    const step = 52;
    const count = 6;
    const span = step * count;

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x121726, metalness: 0.85, roughness: 0.35 });
    const stripMat = new THREE.MeshStandardMaterial({
      color: 0x021014,
      emissive: 0x4df3ff,
      emissiveIntensity: 1.6,
      toneMapped: false,
    });
    const stripMat2 = new THREE.MeshStandardMaterial({
      color: 0x12040c,
      emissive: 0xff2e88,
      emissiveIntensity: 1.4,
      toneMapped: false,
    });

    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      g.position.z = 26 - i * step;

      [-1, 1].forEach((side) => {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.34, 6.2, 0.34), frameMat);
        post.position.set(side * 5.15, 3.1, 0);
        g.add(post);

        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 5.7, 0.4), side > 0 ? stripMat : stripMat2);
        strip.position.set(side * 5.32, 3.1, 0);
        g.add(strip);
      });

      const beam = new THREE.Mesh(new THREE.BoxGeometry(10.7, 0.42, 0.5), frameMat);
      beam.position.y = 6.2;
      g.add(beam);

      const under = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.06, 0.12), stripMat);
      under.position.set(0, 5.96, 0);
      g.add(under);

      const tex = archSignTexture(ARCH_TEXTS[i % ARCH_TEXTS.length], i % 2 ? "#ff2e88" : "#4df3ff");
      const signMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const sign = new THREE.Mesh(PLANE, signMat);
      sign.scale.set(4.6, 1.0, 1);
      sign.position.set(0, 5.35, 0.28);
      g.add(sign);

      this.group.add(g);
      this.recyclers.push({ object: g, span, back: RECYCLE_BACK });
    }
  }

  /* ------------------------------------------------------------ */
  buildSkyline() {
    const tint = new THREE.MeshStandardMaterial({
      color: 0x05060e,
      roughness: 0.9,
      metalness: 0.1,
      emissive: 0x0a1024,
      emissiveIntensity: 0.25,
    });
    for (let i = 0; i < 26; i++) {
      const w = rand(8, 26);
      const h = rand(24, 100);
      const x = rand(-110, 110);
      if (Math.abs(x) < 18) continue;
      const mesh = new THREE.Mesh(BOX, tint);
      mesh.scale.set(w, h, rand(8, 20));
      mesh.position.set(x, h / 2, rand(-200, -150));
      this.group.add(mesh);
    }

    // distant glow at the horizon — kept dark so it melts into the night sky
    const bandMat = new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color: 0x0c1e30,
      transparent: true,
      opacity: 0.1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const band = new THREE.Mesh(PLANE, bandMat);
    band.scale.set(260, 60, 1);
    band.position.set(0, 18, -210);
    this.group.add(band);
  }

  /* ------------------------------------------------------------ */
  buildDrones() {
    this.drones = [];
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x161b2b, metalness: 0.9, roughness: 0.3 });
    const redMat = new THREE.MeshStandardMaterial({
      color: 0x150205,
      emissive: 0xff2040,
      emissiveIntensity: 2.4,
      toneMapped: false,
    });
    const cyanMat = new THREE.MeshStandardMaterial({
      color: 0x021014,
      emissive: 0x4df3ff,
      emissiveIntensity: 1.8,
      toneMapped: false,
    });

    for (let i = 0; i < 4; i++) {
      const drone = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.9), bodyMat);
      drone.add(body);
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), chance(0.5) ? redMat : cyanMat);
      light.position.y = 0.16;
      drone.add(light);
      const glow = glowSprite(chance(0.5) ? 0xff2040 : 0x4df3ff, 1.3, 0.7);
      glow.position.y = 0.16;
      drone.add(glow);

      drone.position.set(rand(-12, 12), rand(8, 18), rand(-70, 20));
      this.group.add(drone);
      this.drones.push({
        object: drone,
        baseX: drone.position.x,
        speed: rand(4, 9) * (chance(0.5) ? 1 : -1),
        bob: rand(0.6, 1.5),
        phase: rand(0, 6),
      });
    }
  }

  /* ------------------------------------------------------------ */
  update(dt, speed) {
    this.time += dt;
    const dz = speed * dt;
    // per-object recycling: each item jumps exactly one span (a multiple of
    // the row spacing) back once it is behind the camera, so the grid stays
    // seamless and the roadside is never empty
    for (const r of this.recyclers) {
      r.object.position.z += dz;
      if (r.object.position.z > r.back) {
        r.object.position.z -= r.span;
      }
    }

    for (const item of this.glowPulse) {
      if (item.material) {
        item.material.opacity = 0.55 + Math.sin(this.time * item.speed + item.phase) * 0.15;
      } else if (item.sprite) {
        const s = 0.42 + Math.sin(this.time * item.speed + item.phase) * 0.16;
        item.sprite.material.opacity = s;
      }
    }

    for (const d of this.drones) {
      d.object.position.x = d.baseX + Math.sin(this.time * 0.4 + d.phase) * 4;
      d.object.position.y += Math.sin(this.time * d.bob + d.phase) * dt * 0.6;
      d.object.position.z += dz * 0.75;
      d.object.rotation.y = Math.sin(this.time * 0.5 + d.phase) * 0.5;
      d.object.rotation.z = Math.cos(this.time * 0.7 + d.phase) * 0.08;
      if (d.object.position.z > 30) {
        d.object.position.z -= 110;
        d.baseX = rand(-12, 12);
      }
    }
  }
}
