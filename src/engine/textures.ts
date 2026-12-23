import * as THREE from 'three';
import { rng } from './utils';

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return { c, ctx };
}

export function toTexture(c: HTMLCanvasElement, srgb = true, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number, seed: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const r = rng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * amount;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

/** Glued board texture (butcher block / lumber). Grain runs along X. */
export function woodTexture(opts: {
  base: [number, number, number];
  strips: number;
  seed: number;
  w?: number;
  h?: number;
  knots?: number;
  contrast?: number;
}) {
  const W = opts.w ?? 1024;
  const H = opts.h ?? 512;
  const { c, ctx } = makeCanvas(W, H);
  const r = rng(opts.seed);
  const stripH = H / opts.strips;
  const contrast = opts.contrast ?? 1;
  for (let s = 0; s < opts.strips; s++) {
    const v = (r() - 0.5) * 34 * contrast;
    const [br, bg, bb] = opts.base;
    ctx.fillStyle = `rgb(${br + v},${bg + v * 0.9},${bb + v * 0.7})`;
    const y0s = Math.floor(s * stripH);
    ctx.fillRect(0, y0s, W, Math.ceil(stripH) + 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0s, W, Math.ceil(stripH));
    ctx.clip();
    const lines = 22 + Math.floor(r() * 14);
    for (let i = 0; i < lines; i++) {
      const y0 = y0s + r() * stripH;
      const amp = 1 + r() * 5;
      const freq = 0.002 + r() * 0.008;
      const phase = r() * 10;
      const dark = r() < 0.25;
      ctx.strokeStyle = dark
        ? `rgba(${110 + r() * 30},${70 + r() * 20},${30 + r() * 15},${(0.12 + r() * 0.2) * contrast})`
        : `rgba(${150 + r() * 40},${105 + r() * 30},${60 + r() * 20},${(0.06 + r() * 0.14) * contrast})`;
      ctx.lineWidth = 0.6 + r() * (dark ? 2.2 : 1.4);
      ctx.beginPath();
      for (let x = -8; x <= W + 8; x += 8) {
        const y =
          y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.3 + phase * 2) * amp * 0.35;
        if (x === -8) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    const knots = opts.knots ?? 0;
    for (let k = 0; k < knots; k++) {
      if (r() > 0.35) continue;
      const kx = r() * W;
      const ky = y0s + stripH * (0.25 + r() * 0.5);
      const kr = 2.5 + r() * 4;
      for (let ring = 4; ring >= 0; ring--) {
        ctx.fillStyle = `rgba(${150 - ring * 8},${100 - ring * 5},${50},${0.08 + (4 - ring) * 0.05})`;
        ctx.beginPath();
        ctx.ellipse(kx, ky, kr * (1 + ring * 0.7) * 1.8, kr * (1 + ring * 0.5) * 0.7, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.fillStyle = `rgba(80,52,25,${0.4 * contrast})`;
    ctx.fillRect(0, y0s, W, 1.5);
  }
  noise(ctx, W, H, 10, opts.seed + 7);
  return toTexture(c);
}

export function pegboardTexture() {
  const W = 512;
  const { c, ctx } = makeCanvas(W, W);
  ctx.fillStyle = '#cfd0cc';
  ctx.fillRect(0, 0, W, W);
  noise(ctx, W, W, 8, 3);
  const n = 16;
  const step = W / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = i * step + step / 2;
      const y = j * step + step / 2;
      const g = ctx.createRadialGradient(x, y, 1, x, y, 6);
      g.addColorStop(0, '#1e1f22');
      g.addColorStop(0.65, '#2c2d30');
      g.addColorStop(1, 'rgba(120,120,120,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return toTexture(c);
}

export function concreteTexture() {
  const W = 512;
  const { c, ctx } = makeCanvas(W, W);
  ctx.fillStyle = '#a3a3a0';
  ctx.fillRect(0, 0, W, W);
  const r = rng(11);
  for (let i = 0; i < 60; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 20 + r() * 90;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.5 ? 0 : 255;
    g.addColorStop(0, `rgba(${v},${v},${v},${0.04 + r() * 0.05})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  noise(ctx, W, W, 22, 12);
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = `rgba(60,60,60,${r() * 0.3})`;
    ctx.fillRect(r() * W, r() * W, 1 + r() * 2, 1 + r() * 2);
  }
  // oil stains
  for (let i = 0; i < 5; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 12 + r() * 40;
    const sg = ctx.createRadialGradient(x, y, 0, x, y, rad);
    sg.addColorStop(0, 'rgba(40,36,30,0.22)');
    sg.addColorStop(0.7, 'rgba(40,36,30,0.12)');
    sg.addColorStop(1, 'rgba(40,36,30,0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.ellipse(x, y, rad, rad * (0.6 + r() * 0.4), r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // saw-cut expansion joints along the tile edges (every 1.8 m on the floor)
  ctx.fillStyle = 'rgba(45,45,45,0.7)';
  ctx.fillRect(0, 0, W, 3);
  ctx.fillRect(0, 0, 3, W);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(0, 3, W, 1);
  ctx.fillRect(3, 0, 1, W);
  return toTexture(c);
}

export function wallTexture(base = '#d8d3c7') {
  const W = 256;
  const { c, ctx } = makeCanvas(W, W);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, W);
  noise(ctx, W, W, 9, 21);
  return toTexture(c);
}

export function sidingTexture() {
  const W = 256;
  const H = 512;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#cfcbbf';
  ctx.fillRect(0, 0, W, H);
  const boards = 8;
  const bh = H / boards;
  for (let i = 0; i < boards; i++) {
    const y = i * bh;
    const g = ctx.createLinearGradient(0, y, 0, y + bh);
    g.addColorStop(0, '#b9b5aa');
    g.addColorStop(0.12, '#d6d2c6');
    g.addColorStop(1, '#c9c5b9');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, W, bh);
    ctx.fillStyle = 'rgba(70,65,55,0.55)';
    ctx.fillRect(0, y, W, 2);
  }
  noise(ctx, W, H, 8, 5);
  return toTexture(c);
}

export function doorTexture() {
  const W = 512;
  const H = 1024;
  const { c, ctx } = makeCanvas(W, H);
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#1d3f93');
  g.addColorStop(1, '#16337c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const r = rng(42);
  const colors = ['#ffcf2e', '#ff4d4d', '#ffffff', '#3ad16b', '#ff8a1f', '#d94cff', '#38c6ff', '#ffe9a8', '#111111'];
  const words = ['NASA', 'UA', 'ROCK', 'MOTO', 'RACE', 'GO!', '★', '⚡', 'DIY', 'TOOLS', 'GARAGE', 'MIG', 'FIX IT'];
  for (let i = 0; i < 95; i++) {
    const x = 40 + r() * (W - 80);
    const y = 120 + r() * (H - 420);
    const s = 18 + r() * 34;
    const col = colors[Math.floor(r() * colors.length)];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((r() - 0.5) * 0.8);
    ctx.fillStyle = '#ffffff';
    const shape = r();
    if (shape < 0.45) {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.55 + 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.55, 0, Math.PI * 2);
      ctx.fill();
    } else if (shape < 0.85) {
      ctx.fillRect(-s * 0.8 - 2, -s * 0.45 - 2, s * 1.6 + 4, s * 0.9 + 4);
      ctx.fillStyle = col;
      ctx.fillRect(-s * 0.8, -s * 0.45, s * 1.6, s * 0.9);
    } else {
      ctx.fillStyle = col;
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        const rr = k % 2 === 0 ? s * 0.6 : s * 0.28;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.fill();
    }
    if (r() < 0.7) {
      ctx.fillStyle = col === '#111111' || col === '#d94cff' || col === '#ff4d4d' ? '#fff' : '#14215a';
      ctx.font = `bold ${Math.floor(s * 0.38)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(words[Math.floor(r() * words.length)], 0, 0);
    }
    ctx.restore();
  }
  // NASA meatball
  ctx.save();
  ctx.translate(W * 0.55, 90);
  ctx.fillStyle = '#0b3d91';
  ctx.beginPath();
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fc3d21';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(-50, 18);
  ctx.quadraticCurveTo(0, -40, 52, -14);
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NASA', 0, 4);
  ctx.restore();
  noise(ctx, W, H, 6, 9);
  return toTexture(c);
}

export function frostedPanelTexture() {
  const W = 1024;
  const H = 512;
  const { c, ctx } = makeCanvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#c9ccd0');
  g.addColorStop(0.5, '#b7bbc0');
  g.addColorStop(1, '#a7abb1');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const r = rng(77);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255,255,255,${r() * 0.06})`;
    ctx.fillRect(r() * W, 0, 2 + r() * 30, H);
  }
  // light bulb logo
  const cx = W / 2;
  const cy = H / 2;
  ctx.strokeStyle = 'rgba(45,45,48,0.85)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(cx, cy, 118, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(45,45,48,0.75)';
  ctx.beginPath();
  ctx.arc(cx, cy, 104, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(230,226,210,0.9)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy - 18, 44, Math.PI * 0.8, Math.PI * 2.2);
  ctx.lineTo(cx + 18, cy + 40);
  ctx.lineTo(cx - 18, cy + 40);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 16, cy + 52);
  ctx.lineTo(cx + 16, cy + 52);
  ctx.moveTo(cx - 12, cy + 62);
  ctx.lineTo(cx + 12, cy + 62);
  ctx.moveTo(cx - 8, cy + 30);
  ctx.lineTo(cx - 4, cy - 12);
  ctx.lineTo(cx + 4, cy - 4);
  ctx.lineTo(cx + 8, cy - 22);
  ctx.stroke();
  for (let k = 0; k < 7; k++) {
    const a = Math.PI * (1.05 + k * 0.15);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 58, cy - 18 + Math.sin(a) * 58);
    ctx.lineTo(cx + Math.cos(a) * 74, cy - 18 + Math.sin(a) * 74);
    ctx.stroke();
  }
  noise(ctx, W, H, 6, 78);
  return toTexture(c);
}

export function steelTexture(seed = 5) {
  const W = 512;
  const { c, ctx } = makeCanvas(W, W);
  ctx.fillStyle = '#8b9096';
  ctx.fillRect(0, 0, W, W);
  const r = rng(seed);
  // mill scale blotches
  for (let i = 0; i < 70; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 15 + r() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() < 0.6;
    g.addColorStop(0, dark ? `rgba(40,48,60,${0.12 + r() * 0.2})` : `rgba(190,195,200,${0.08 + r() * 0.12})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // brushed streaks
  for (let i = 0; i < 700; i++) {
    const y = r() * W;
    const x = r() * W;
    const len = 30 + r() * 220;
    const v = r() < 0.5 ? 255 : 0;
    ctx.strokeStyle = `rgba(${v},${v},${v},${0.03 + r() * 0.06})`;
    ctx.lineWidth = 0.5 + r();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (r() - 0.5) * 2);
    ctx.stroke();
  }
  noise(ctx, W, W, 10, seed + 1);
  return toTexture(c);
}

export function glowTexture() {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Temper colors around a weld (heat affected zone). */
export function heatTintTexture() {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(70,62,58,0.9)');
  g.addColorStop(0.2, 'rgba(214,170,92,0.75)');
  g.addColorStop(0.38, 'rgba(176,104,52,0.62)');
  g.addColorStop(0.55, 'rgba(112,58,128,0.48)');
  g.addColorStop(0.72, 'rgba(48,86,170,0.32)');
  g.addColorStop(1, 'rgba(60,70,90,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function charTexture() {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(12,8,6,0.98)');
  g.addColorStop(0.35, 'rgba(30,18,10,0.85)');
  g.addColorStop(0.7, 'rgba(80,45,18,0.45)');
  g.addColorStop(1, 'rgba(110,70,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function shadowBlobTexture() {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.5, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}

export function ringTexture() {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2 - 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 8, 0, Math.PI * 2);
  ctx.fill();
  return new THREE.CanvasTexture(c);
}

export function labelTexture(text: string, opts: { bg: string; fg: string; w?: number; h?: number; font?: string }) {
  const W = opts.w ?? 256;
  const H = opts.h ?? 64;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = opts.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = opts.fg;
  ctx.font = opts.font ?? `bold ${Math.floor(H * 0.6)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, W / 2, H / 2 + 2);
  return toTexture(c);
}

/** Front panel of the MIG welder with a live digital display. */
export function createWelderPanel() {
  const W = 256;
  const H = 384;
  const { c, ctx } = makeCanvas(W, H);
  const tex = toTexture(c);
  const draw = (amps: number, active: boolean) => {
    ctx.fillStyle = '#1b1c1f';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f26a1b';
    ctx.fillRect(0, 0, W, 64);
    ctx.fillStyle = '#111';
    ctx.font = 'bold 36px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MIG-200', W / 2, 34);
    // display
    ctx.fillStyle = '#0a1208';
    ctx.fillRect(28, 88, W - 56, 86);
    ctx.fillStyle = active ? '#ff5a3c' : '#4dff7a';
    ctx.font = 'bold 60px monospace';
    ctx.fillText(`${Math.round(amps)}A`, W / 2, 133);
    ctx.fillStyle = '#9aa0a6';
    ctx.font = '18px sans-serif';
    ctx.fillText('СТРУМ        ДРІТ', W / 2, 200);
    // knob rings (knobs are 3D)
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 3;
    for (const x of [70, 186]) {
      ctx.beginPath();
      ctx.arc(x, 252, 34, 0, Math.PI * 2);
      ctx.stroke();
      for (let k = 0; k < 9; k++) {
        const a = Math.PI * 0.75 + (k / 8) * Math.PI * 1.5;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * 38, 252 + Math.sin(a) * 38);
        ctx.lineTo(x + Math.cos(a) * 44, 252 + Math.sin(a) * 44);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#777';
    ctx.font = '15px sans-serif';
    ctx.fillText('ЗВАРЮВАЛЬНИЙ НАПІВАВТОМАТ', W / 2, 330);
    ctx.fillStyle = active ? '#ffcc33' : '#333';
    ctx.beginPath();
    ctx.arc(W - 34, 360, 7, 0, Math.PI * 2);
    ctx.fill();
    tex.needsUpdate = true;
  };
  draw(120, false);
  return { texture: tex, draw };
}

// =====================================================================================
// Detailed material textures (v2)
// =====================================================================================

/** Flat-sawn plank face. 1 texture = 1.0 m (u, along grain) × 0.25 m (v). Cathedral arches, pores, knots. */
export function plankTexture(seed: number, base: [number, number, number]) {
  const W = 1024;
  const H = 256;
  const { c, ctx } = makeCanvas(W, H);
  const r = rng(seed);
  const g = ctx.createLinearGradient(0, 0, W, 0);
  for (let i = 0; i <= 6; i++) {
    const v = (r() - 0.5) * 20;
    g.addColorStop(i / 6, `rgb(${base[0] + v},${base[1] + v * 0.85},${base[2] + v * 0.6})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const g2 = ctx.createLinearGradient(0, 0, 0, H);
  g2.addColorStop(0, 'rgba(130,70,25,0.10)');
  g2.addColorStop(0.45, 'rgba(255,240,210,0.05)');
  g2.addColorStop(1, 'rgba(130,70,25,0.08)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);

  const stroke = (pts: number[], dark: boolean, w: number, a: number) => {
    ctx.strokeStyle = dark ? `rgba(${118 + r() * 20},${66 + r() * 14},${26 + r() * 10},${a})` : `rgba(255,236,200,${a * 0.6})`;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      if (i === 0) ctx.moveTo(pts[i], pts[i + 1]);
      else ctx.lineTo(pts[i], pts[i + 1]);
    }
    ctx.stroke();
  };
  const wave = (x: number, ph: number, amp: number) => Math.sin((x / W) * Math.PI * 2 * 2 + ph) * amp + Math.sin((x / W) * Math.PI * 2 * 5 + ph * 1.7) * amp * 0.3;

  // straight grain
  const nLines = 46;
  for (let i = 0; i < nLines; i++) {
    const y0 = (i / nLines) * H + r() * 4;
    const ph = r() * 6;
    const amp = 1 + r() * 3;
    const pts: number[] = [];
    for (let x = 0; x <= W; x += 8) pts.push(x, y0 + wave(x, ph, amp));
    const late = r() < 0.55;
    stroke(pts, true, late ? 1.2 + r() * 1.6 : 0.6, late ? 0.16 + r() * 0.16 : 0.07);
    if (r() < 0.3) stroke(pts.map((v, k) => (k % 2 ? v + 2 : v)), false, 1.4, 0.12);
  }
  // cathedral arches
  const arches = 2 + Math.floor(r() * 2);
  for (let a = 0; a < arches; a++) {
    const dir = r() < 0.5 ? 1 : -1;
    const ax = W * (0.25 + r() * 0.5);
    const cy = H * (0.25 + r() * 0.5);
    const K = 7 + Math.floor(r() * 5);
    const sp = 5 + r() * 4;
    const L = W * (0.12 + r() * 0.12);
    for (let k = 1; k <= K; k++) {
      const wk = k * sp;
      const tip = ax + dir * (K - k) * (8 + r() * 4);
      const ph = r() * 6;
      for (const side of [-1, 1]) {
        const pts: number[] = [];
        for (let s = 0; s <= 1.0001; s += 0.05) pts.push(tip - dir * L * s, cy + side * wk * Math.sqrt(s));
        const xEnd = tip - dir * L;
        const target = dir > 0 ? -10 : W + 10;
        for (let x = xEnd; dir > 0 ? x >= target : x <= target; x -= dir * 12) pts.push(x, cy + side * wk + wave(x, ph, 1.5) * Math.min(1, Math.abs(x - xEnd) / 200));
        stroke(pts, true, 1.1 + r() * 1.4, 0.2 + r() * 0.15);
      }
      // close the tip
      ctx.beginPath();
      ctx.arc(tip, cy, 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // pores
  for (let i = 0; i < 2200; i++) {
    ctx.fillStyle = `rgba(90,50,20,${0.06 + r() * 0.14})`;
    ctx.fillRect(r() * W, r() * H, 2 + r() * 5, 0.8);
  }
  // knots
  const knots = Math.floor(r() * 2.2);
  for (let k = 0; k < knots; k++) {
    const kx = W * (0.15 + r() * 0.7);
    const ky = H * (0.2 + r() * 0.6);
    const rx = 6 + r() * 7;
    const ry = rx * (0.6 + r() * 0.3);
    for (let ring = 6; ring >= 1; ring--) {
      ctx.strokeStyle = `rgba(110,60,22,${0.06 + (6 - ring) * 0.025})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(kx, ky, rx * (1 + ring * 0.9) * 1.7, ry * (1 + ring * 0.55), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    const kg = ctx.createRadialGradient(kx, ky, 0, kx, ky, rx * 1.4);
    kg.addColorStop(0, 'rgba(60,32,14,0.95)');
    kg.addColorStop(0.55, 'rgba(96,52,20,0.85)');
    kg.addColorStop(0.8, 'rgba(70,38,16,0.9)');
    kg.addColorStop(1, 'rgba(120,70,30,0)');
    ctx.fillStyle = kg;
    ctx.beginPath();
    ctx.ellipse(kx, ky, rx * 1.4, ry * 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // planer marks
  for (let x = 0; x < W; x += 9) {
    ctx.fillStyle = `rgba(255,255,255,${0.012 + r() * 0.02})`;
    ctx.fillRect(x, 0, 3, H);
  }
  noise(ctx, W, H, 9, seed + 3);
  return toTexture(c);
}

/** End grain with growth rings. pith = ring center in texture fractions (may lie outside 0..1). */
export function endGrainTexture(seed: number, base: [number, number, number], pith: [number, number], ringPx: number, checks = false) {
  const S = 256;
  const { c, ctx } = makeCanvas(S, S);
  const r = rng(seed);
  ctx.fillStyle = `rgb(${base[0] - 18},${base[1] - 24},${base[2] - 26})`;
  ctx.fillRect(0, 0, S, S);
  const px = pith[0] * S;
  const py = (1 - pith[1]) * S;
  const maxR = Math.hypot(Math.max(px, S - px), Math.max(py, S - py)) + 30;
  let rad = 2 + r() * 4;
  while (rad < maxR) {
    const late = ringPx * (0.25 + r() * 0.15);
    const wob = r() * 6;
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.05) {
      const rr = rad + Math.sin(a * 3 + wob) * rad * 0.015 + Math.sin(a * 7 + wob * 2) * 0.8;
      const x = px + Math.cos(a) * rr;
      const y = py + Math.sin(a) * rr;
      if (a === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(${96 + r() * 20},${54 + r() * 12},${24},${0.45 + r() * 0.2})`;
    ctx.lineWidth = late;
    ctx.stroke();
    rad += ringPx * (0.75 + r() * 0.5);
  }
  if (checks) {
    for (let k = 0; k < 3; k++) {
      const a = r() * Math.PI * 2;
      const len = S * (0.2 + r() * 0.25);
      ctx.strokeStyle = 'rgba(40,22,10,0.8)';
      ctx.lineWidth = 1.2 + r();
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(a) * 6, py + Math.sin(a) * 6);
      for (let t = 0.1; t <= 1; t += 0.1) ctx.lineTo(px + Math.cos(a + (r() - 0.5) * 0.06) * len * t, py + Math.sin(a + (r() - 0.5) * 0.06) * len * t);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(70,36,14,0.9)';
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // saw marks
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.rotate((r() - 0.5) * 0.5);
  for (let y = -S; y < S; y += 3 + r() * 3) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '255,240,215' : '70,40,20'},${0.03 + r() * 0.04})`;
    ctx.fillRect(-S, y, S * 2, 1.2);
  }
  ctx.restore();
  noise(ctx, S, S, 12, seed + 9);
  return toTexture(c);
}

/** Hot-rolled steel with mill scale, mottling and scratches. */
export function millScaleTexture(seed: number) {
  const W = 512;
  const { c, ctx } = makeCanvas(W, W);
  const r = rng(seed);
  ctx.fillStyle = '#5b6068';
  ctx.fillRect(0, 0, W, W);
  for (let i = 0; i < 90; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 20 + r() * 90;
    const gg = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const k = r();
    const col = k < 0.55 ? `rgba(38,44,56,${0.18 + r() * 0.22})` : k < 0.9 ? `rgba(160,166,172,${0.1 + r() * 0.14})` : `rgba(140,86,48,${0.08 + r() * 0.1})`;
    gg.addColorStop(0, col);
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // rolling streaks along u
  for (let i = 0; i < 260; i++) {
    const y = r() * W;
    ctx.fillStyle = `rgba(${r() < 0.5 ? '20,24,30' : '190,195,200'},${0.03 + r() * 0.05})`;
    ctx.fillRect(r() * W, y, 40 + r() * 260, 1 + r() * 2);
  }
  // scratches
  for (let i = 0; i < 140; i++) {
    const x = r() * W;
    const y = r() * W;
    const a = r() * Math.PI;
    const len = 8 + r() * 70;
    ctx.strokeStyle = `rgba(215,220,225,${0.12 + r() * 0.2})`;
    ctx.lineWidth = 0.6 + r() * 0.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  noise(ctx, W, W, 14, seed + 1);
  return toTexture(c);
}

function grindArcs(ctx: CanvasRenderingContext2D, S: number, r: () => number) {
  const cx = S * (1.3 + r() * 0.5);
  const cy = S * (-0.4 - r() * 0.4);
  for (let rad = 10; rad < S * 3; rad += 1.5 + r() * 2.5) {
    ctx.strokeStyle = `rgba(${r() < 0.5 ? '255,255,255' : '40,44,50'},${0.05 + r() * 0.08})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Freshly cut / ground steel face. */
export function steelEndTexture(seed: number) {
  const S = 256;
  const { c, ctx } = makeCanvas(S, S);
  const r = rng(seed);
  ctx.fillStyle = '#b9bec4';
  ctx.fillRect(0, 0, S, S);
  grindArcs(ctx, S, r);
  noise(ctx, S, S, 10, seed);
  return toTexture(c);
}

/** End of a square hollow section: ground wall ring + dark inside. Fills the whole texture square. */
export function tubeEndTexture(seed: number, wallFrac = 0.09) {
  const S = 256;
  const { c, ctx } = makeCanvas(S, S);
  const r = rng(seed);
  ctx.fillStyle = '#b5babf';
  ctx.fillRect(0, 0, S, S);
  grindArcs(ctx, S, r);
  const w = S * wallFrac;
  const inner = S - w * 2;
  const rr = w * 1.2;
  const gg = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, inner * 0.75);
  gg.addColorStop(0, '#060607');
  gg.addColorStop(0.7, '#141518');
  gg.addColorStop(1, '#2a2d31');
  ctx.fillStyle = gg;
  ctx.beginPath();
  ctx.moveTo(w + rr, w);
  ctx.arcTo(S - w, w, S - w, S - w, rr);
  ctx.arcTo(S - w, S - w, w, S - w, rr);
  ctx.arcTo(w, S - w, w, w, rr);
  ctx.arcTo(w, w, S - w, w, rr);
  ctx.closePath();
  ctx.fill();
  noise(ctx, S, S, 8, seed + 2);
  return toTexture(c);
}

/** Abrasive cutting disc label (used on a CircleGeometry: uv 0..1 covers the disc). */
export function discTexture() {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const cx = S / 2;
  const R = S / 2;
  // abrasive
  ctx.fillStyle = '#4f4740';
  ctx.beginPath();
  ctx.arc(cx, cx, R, 0, Math.PI * 2);
  ctx.fill();
  const r = rng(51);
  for (let i = 0; i < 9000; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * R;
    ctx.fillStyle = r() < 0.5 ? `rgba(20,18,16,${0.3 + r() * 0.4})` : `rgba(150,140,128,${0.2 + r() * 0.3})`;
    ctx.fillRect(cx + Math.cos(a) * d, cx + Math.sin(a) * d, 1.4, 1.4);
  }
  // fibre mesh pattern hint
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1;
  for (let k = -S; k < S; k += 14) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + S, S);
    ctx.moveTo(k + S, 0);
    ctx.lineTo(k, S);
    ctx.stroke();
  }
  // label
  const lr = R * 0.56;
  const lg = ctx.createRadialGradient(cx, cx, 0, cx, cx, lr);
  lg.addColorStop(0, '#2f6df0');
  lg.addColorStop(1, '#1a47b8');
  ctx.fillStyle = lg;
  ctx.beginPath();
  ctx.arc(cx, cx, lr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f2f4f8';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cx, lr - 6, 0, Math.PI * 2);
  ctx.stroke();
  // text along circle
  const text = ' INOX • 125 × 1.0 × 22.23 • 80 m/s • 12250 min⁻¹ • METAL •';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tr = lr - 26;
  const step = (Math.PI * 2) / text.length;
  for (let i = 0; i < text.length; i++) {
    const a = -Math.PI / 2 + i * step;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * tr, cx + Math.sin(a) * tr);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(text[i], 0, 0);
    ctx.restore();
  }
  // centre: brand + arrow
  ctx.fillStyle = '#ffd400';
  ctx.font = 'bold italic 40px sans-serif';
  ctx.fillText('KRONA', cx, cx - 52);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('A60 T-BF', cx, cx + 56);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cx, 70, -0.4, 0.9);
  ctx.stroke();
  // metal ring around hole
  const mg = ctx.createRadialGradient(cx, cx, 10, cx, cx, 42);
  mg.addColorStop(0, '#9da3aa');
  mg.addColorStop(0.6, '#e2e6ea');
  mg.addColorStop(1, '#8e949b');
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.arc(cx, cx, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#111';
  ctx.beginPath();
  ctx.arc(cx, cx, 22, 0, Math.PI * 2);
  ctx.fill();
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Saw blade: brushed steel, dark hardpoint teeth band and etched marking.
 *  u: 0..1 = shape x 0..0.45 m (handle → tip), v: 0..1 = shape y −0.06..0.056 m. */
export function sawBladeTexture() {
  const W = 1024;
  const H = 256;
  const { c, ctx } = makeCanvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#d9dde2');
  g.addColorStop(0.5, '#c4c9cf');
  g.addColorStop(1, '#b6bcc3');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const r = rng(77);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '60,66,74'},${0.03 + r() * 0.05})`;
    ctx.fillRect(r() * W, r() * H, 30 + r() * 300, 1);
  }
  // hardpoint (induction hardened) teeth band
  const teethY = H - H * (0.0075 / 0.116);
  const tg = ctx.createLinearGradient(0, teethY - 10, 0, H);
  tg.addColorStop(0, 'rgba(40,44,60,0)');
  tg.addColorStop(0.35, 'rgba(40,44,62,0.9)');
  tg.addColorStop(1, 'rgba(26,28,40,1)');
  ctx.fillStyle = tg;
  ctx.fillRect(0, teethY - 10, W, H - teethY + 10);
  // etching
  const yMid = H * (1 - (0.0 + 0.06) / 0.116);
  ctx.fillStyle = 'rgba(40,44,52,0.78)';
  ctx.font = 'bold italic 34px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('ТЕСЛЯР', 150, yMid - 14);
  ctx.font = '20px sans-serif';
  ctx.fillText('450 mm • 7 TPI • HARDPOINT • 3D-ЗУБ', 150, yMid + 18);
  // logo: circle with saw tooth
  ctx.strokeStyle = 'rgba(40,44,52,0.75)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(100, yMid, 26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  for (let k = 0; k < 6; k++) ctx.lineTo(82 + k * 7, yMid + (k % 2 ? -8 : 8));
  ctx.stroke();
  // red brand stripe
  ctx.fillStyle = 'rgba(220,60,30,0.85)';
  ctx.fillRect(150, yMid + 36, 300, 6);
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.repeat.set(1 / 0.45, 1 / 0.116);
  t.offset.set(0, 0.06 / 0.116);
  return t;
}

export function grinderLabelTexture() {
  const W = 512;
  const H = 160;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#121214';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f2c014';
  ctx.fillRect(0, 0, W, 10);
  ctx.fillRect(0, H - 10, W, 10);
  ctx.font = 'bold italic 64px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2c014';
  ctx.fillText('STAL', 26, 66);
  ctx.fillStyle = '#ffffff';
  ctx.fillText('PRO', 196, 66);
  ctx.font = 'bold 24px sans-serif';
  ctx.fillStyle = '#cfd2d6';
  ctx.fillText('AG 125 • 1100 W • 11 000 min⁻¹', 28, 122);
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Soft rubber grip with diamond pattern (map + bump). */
export function gripTexture(base = '#232427') {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  for (let k = -S; k <= S * 2; k += 16) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k - S, S);
    ctx.moveTo(k - S, 0);
    ctx.lineTo(k, S);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 1;
  for (let k = -S; k <= S * 2; k += 16) {
    ctx.beginPath();
    ctx.moveTo(k + 2, 0);
    ctx.lineTo(k + 2 - S, S);
    ctx.stroke();
  }
  noise(ctx, S, S, 10, 4);
  return toTexture(c);
}
