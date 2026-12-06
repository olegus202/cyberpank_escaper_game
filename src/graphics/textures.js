import * as THREE from "three";
import { makeCanvas, canvasTexture, rand, pick, chance } from "../core/utils.js";

const cache = new Map();

/* ------------------------------------------------------------------ */
/*  Building windows                                                   */
/* ------------------------------------------------------------------ */
const WINDOW_PALETTES = [
  ["#7de9ff", "#b7f6ff", "#3fa8d8", "#ffe9b0"],
  ["#ff7ac0", "#ffb3dc", "#c25cff", "#7de9ff"],
  ["#ffd27a", "#ffe9b0", "#ff9c5a", "#8fd8ff"],
  ["#9a7bff", "#c9b6ff", "#4df3ff", "#ff7ac0"],
  ["#4df3ff", "#7de9ff", "#b7f6ff", "#ffd27a"],
];

export function windowTexture(variant = 0) {
  const key = `windows-${variant}`;
  if (cache.has(key)) return cache.get(key);
  const v = variant % WINDOW_PALETTES.length;
  const palette = WINDOW_PALETTES[v];
  const W = 256;
  const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = v % 2 === 0 ? "#05060d" : "#060512";
  ctx.fillRect(0, 0, W, H);

  // subtle facade panel lines
  ctx.strokeStyle = "rgba(80, 100, 150, 0.07)";
  ctx.lineWidth = 1;
  for (let y = 0; y < H; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }
  for (let x = 0; x < W; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }

  // windows
  const cols = 6;
  const rows = 16;
  const cw = W / cols;
  const ch = H / rows;
  const ww = cw * 0.58;
  const wh = ch * 0.46;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + (cw - ww) / 2;
      const y = r * ch + (ch - wh) / 2;
      const lit = chance(0.4);
      if (!lit) {
        ctx.fillStyle = `rgba(50, 70, 110, ${rand(0.04, 0.11)})`;
        ctx.fillRect(x, y, ww, wh);
        continue;
      }
      const color = pick(palette);
      const brightness = rand(0.45, 1);
      ctx.save();
      ctx.globalAlpha = brightness;
      ctx.shadowColor = color;
      ctx.shadowBlur = chance(0.25) ? 9 : 4;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, ww, wh);
      if (chance(0.3)) {
        ctx.globalAlpha = brightness * 0.55;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x + ww * 0.15, y + wh * 0.2, ww * 0.24, wh * 0.6);
      }
      ctx.restore();
    }
  }

  // a few large lit floors
  if (v === 1 || v === 3) {
    for (let i = 0; i < 2; i++) {
      const y = rand(20, H - 30);
      ctx.fillStyle = "rgba(120, 220, 255, 0.06)";
      ctx.fillRect(0, y, W, 3);
    }
  }

  const tex = canvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  cache.set(key, tex);
  return tex;
}

export function buildingTexture(variant, width, height) {
  const base = windowTexture(variant);
  const tex = base.clone();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(Math.max(1, Math.round(width / 5)), Math.max(1, Math.round(height / 6.5)));
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Neon signs                                                         */
/* ------------------------------------------------------------------ */
export function signTexture(text, color = "#4df3ff", vertical = true) {
  const key = `sign-${text}-${color}-${vertical}`;
  if (cache.has(key)) return cache.get(key);

  const W = vertical ? 256 : 512;
  const H = vertical ? 512 : 180;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // frame
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.55;
  ctx.shadowColor = color;
  ctx.shadowBlur = 18;
  ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.globalAlpha = 1;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = vertical
    ? `700 64px Orbitron, "Segoe UI", Arial, sans-serif`
    : `700 76px Orbitron, "Segoe UI", Arial, sans-serif`;

  const draw = (alpha, blur, fill) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.fillStyle = fill;
    if (vertical) {
      const chars = [...text];
      const step = Math.min(78, (H - 80) / Math.max(chars.length, 1));
      chars.forEach((ch, i) => {
        ctx.fillText(ch, W / 2, 50 + step * (i + 0.5) + (H - 80 - step * chars.length) / 2);
      });
    } else {
      ctx.fillText(text, W / 2, H / 2 + 4);
    }
    ctx.restore();
  };

  draw(1, 26, color);
  draw(0.95, 10, "#ffffff");
  draw(0.55, 4, color);

  // scanlines
  ctx.globalCompositeOperation = "destination-out";
  for (let y = 0; y < H; y += 4) {
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fillRect(0, y, W, 1.4);
  }
  ctx.globalCompositeOperation = "source-over";

  const tex = canvasTexture(canvas);
  cache.set(key, tex);
  return tex;
}

export function archSignTexture(text, color = "#4df3ff") {
  const key = `arch-${text}-${color}`;
  if (cache.has(key)) return cache.get(key);
  const W = 512;
  const H = 112;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  ctx.fillStyle = "rgba(4, 8, 18, 0.86)";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.strokeRect(4, 4, W - 8, H - 8);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 48px Orbitron, "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = color;
  ctx.shadowBlur = 22;
  ctx.fillText(text, W / 2, H / 2 + 2);
  ctx.fillStyle = "#ffffff";
  ctx.shadowBlur = 8;
  ctx.globalAlpha = 0.85;
  ctx.fillText(text, W / 2, H / 2 + 2);

  const tex = canvasTexture(canvas);
  cache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Glow sprite                                                        */
/* ------------------------------------------------------------------ */
export function glowTexture() {
  const key = "glow";
  if (cache.has(key)) return cache.get(key);
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(255,255,255,0.75)");
  grad.addColorStop(0.5, "rgba(255,255,255,0.18)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = canvasTexture(canvas);
  cache.set(key, tex);
  return tex;
}

export function glowSprite(color = 0x4df3ff, scale = 2, opacity = 0.8) {
  const material = new THREE.SpriteMaterial({
    map: glowTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

/* ------------------------------------------------------------------ */
/*  Vertical light beam (power-up marker)                              */
/* ------------------------------------------------------------------ */
export function beamTexture() {
  const key = "beam";
  if (cache.has(key)) return cache.get(key);
  const W = 32;
  const H = 256;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  // bright at the bottom (v=0), fading out toward the top
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "rgba(255,255,255,0)");
  grad.addColorStop(0.55, "rgba(255,255,255,0.10)");
  grad.addColorStop(0.85, "rgba(255,255,255,0.38)");
  grad.addColorStop(1, "rgba(255,255,255,0.95)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  const tex = canvasTexture(canvas);
  cache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Road / floor                                                       */
/* ------------------------------------------------------------------ */
export function asphaltTexture() {
  const key = "asphalt";
  if (cache.has(key)) return cache.get(key);
  const size = 512;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#07070f";
  ctx.fillRect(0, 0, size, size);

  // grain
  for (let i = 0; i < 9000; i++) {
    const a = Math.random() * 0.09;
    ctx.fillStyle = `rgba(${120 + Math.random() * 60}, ${130 + Math.random() * 60}, ${170 + Math.random() * 60}, ${a})`;
    ctx.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  // subtle wet streaks
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * size;
    const w = rand(1, 4);
    const y = Math.random() * size;
    const h = rand(40, 200);
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, "rgba(90, 140, 200, 0)");
    grad.addColorStop(0.5, "rgba(90, 140, 200, 0.06)");
    grad.addColorStop(1, "rgba(90, 140, 200, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }
  // faint panel seams
  ctx.strokeStyle = "rgba(70, 90, 140, 0.08)";
  for (let y = 0; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();
  }

  const tex = canvasTexture(canvas, { repeat: [2, 12] });
  cache.set(key, tex);
  return tex;
}

export function gridTexture() {
  const key = "grid";
  if (cache.has(key)) return cache.get(key);
  const size = 512;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = "rgba(77, 243, 255, 0.22)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= size; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(size, i + 0.5);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255, 46, 136, 0.14)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= size; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(size, i + 0.5);
    ctx.stroke();
  }

  const tex = canvasTexture(canvas, { repeat: [60, 60] });
  cache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Hazard stripes                                                     */
/* ------------------------------------------------------------------ */
export function hazardTexture(color = "#ffb02e", dark = "#0b0a12") {
  const key = `hazard-${color}`;
  if (cache.has(key)) return cache.get(key);
  const W = 256;
  const H = 128;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.lineWidth = 18;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  for (let x = -H; x < W + H; x += 46) {
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + H, 0);
    ctx.stroke();
  }
  ctx.restore();
  const tex = canvasTexture(canvas, { repeat: [1, 1] });
  cache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Train window strip                                                 */
/* ------------------------------------------------------------------ */
export function trainTexture() {
  const key = "train";
  if (cache.has(key)) return cache.get(key);
  const W = 1024;
  const H = 128;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#0a0d18";
  ctx.fillRect(0, 0, W, H);

  // lit window band
  for (let i = 0; i < 16; i++) {
    const x = 18 + i * 62;
    ctx.save();
    const isLit = chance(0.8);
    const color = isLit ? (chance(0.5) ? "#8ff4ff" : "#c9a6ff") : "#101526";
    ctx.fillStyle = color;
    ctx.globalAlpha = isLit ? rand(0.65, 1) : 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = isLit ? 10 : 0;
    ctx.fillRect(x, 34, 42, 38);
    ctx.restore();
  }

  // top + bottom neon lines
  ctx.shadowBlur = 14;
  ctx.shadowColor = "#4df3ff";
  ctx.fillStyle = "#4df3ff";
  ctx.fillRect(0, 5, W, 3);
  ctx.fillStyle = "#ff2e88";
  ctx.shadowColor = "#ff2e88";
  ctx.fillRect(0, H - 9, W, 3);

  const tex = canvasTexture(canvas, { repeat: [1, 1] });
  cache.set(key, tex);
  return tex;
}

export function waterTexture() {
  const key = "water";
  if (cache.has(key)) return cache.get(key);
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#071a22";
  ctx.fillRect(0, 0, size, size);

  // layered sine ripples
  for (let layer = 0; layer < 4; layer++) {
    ctx.save();
    ctx.globalAlpha = 0.16 + layer * 0.05;
    ctx.strokeStyle = layer % 2 ? "#3fd9d0" : "#61e3ff";
    ctx.lineWidth = 2 + layer;
    ctx.shadowColor = "#3fd9d0";
    ctx.shadowBlur = 6;
    for (let y = 0; y < size; y += 18 + layer * 6) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const yy = y + Math.sin((x / size) * Math.PI * (3 + layer) + layer) * (3 + layer * 1.5);
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // sparse glints
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    ctx.fillStyle = `rgba(180, 245, 255, ${Math.random() * 0.35 + 0.05})`;
    ctx.fillRect(x, y, rand(1, 3), rand(1, 2));
  }

  const tex = canvasTexture(canvas, { repeat: [1, 2] });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  cache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Energy fence                                                       */
/* ------------------------------------------------------------------ */
export function energyTexture(color = "#ff5a3c") {
  const key = `energy-${color}`;
  if (cache.has(key)) return cache.get(key);
  const W = 256;
  const H = 256;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  ctx.lineWidth = 1.4;
  for (let i = 0; i <= W; i += 24) {
    ctx.globalAlpha = 0.32;
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, H);
    ctx.stroke();
  }
  for (let i = 0; i <= H; i += 24) {
    ctx.globalAlpha = 0.32;
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(W, i + 0.5);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.55;
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = chance(0.5) ? color : "#ffffff";
    ctx.fillRect(rand(0, W), rand(0, H), rand(1, 3), rand(6, 26));
  }

  const tex = canvasTexture(canvas, { repeat: [2, 2] });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  cache.set(key, tex);
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Holo billboard                                                     */
/* ------------------------------------------------------------------ */
export function holoTexture() {
  const key = "holo";
  if (cache.has(key)) return cache.get(key);
  const W = 512;
  const H = 256;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // holo screen
  ctx.fillStyle = "rgba(30, 220, 255, 0.04)";
  ctx.fillRect(0, 0, W, H);

  // grid
  ctx.strokeStyle = "rgba(77, 243, 255, 0.24)";
  ctx.lineWidth = 1;
  for (let y = 0; y < H; y += 22) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }
  for (let x = 0; x < W; x += 30) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }

  // rising bar chart
  for (let i = 0; i < 14; i++) {
    const h = rand(20, 120);
    const x = 36 + i * 32;
    ctx.fillStyle = i % 3 === 0 ? "rgba(255, 46, 136, 0.4)" : "rgba(77, 243, 255, 0.3)";
    ctx.fillRect(x, H - 26 - h, 18, h);
  }

  ctx.fillStyle = "#ff2e88";
  ctx.font = "700 26px Orbitron, Arial, sans-serif";
  ctx.fillText("NEUROLINK // 87%", 30, 44);
  ctx.fillStyle = "#4df3ff";
  ctx.font = "600 16px Rajdhani, Arial, sans-serif";
  ctx.fillText("SIGNAL STABLE — TRACE ACTIVE", 30, 70);

  // scanlines
  ctx.globalCompositeOperation = "destination-out";
  for (let y = 0; y < H; y += 4) {
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(0, y, W, 1.4);
  }
  ctx.globalCompositeOperation = "source-over";

  const tex = canvasTexture(canvas);
  cache.set(key, tex);
  return tex;
}

export function spriteBurstTexture() {
  const key = "burst";
  if (cache.has(key)) return cache.get(key);
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(0.4, "rgba(255,255,255,0.25)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = canvasTexture(canvas);
  cache.set(key, tex);
  return tex;
}
