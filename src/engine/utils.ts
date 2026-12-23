import * as THREE from 'three';

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  lerp(a, b, 1 - Math.exp(-lambda * dt));
export const dampFactor = (lambda: number, dt: number) => 1 - Math.exp(-lambda * dt);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Deterministic pseudo random generator (Park–Miller). */
export function rng(seed: number) {
  let s = Math.floor(seed) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export const UP = new THREE.Vector3(0, 1, 0);

export function yawQuat(yaw: number, out = new THREE.Quaternion()) {
  return out.setFromAxisAngle(UP, yaw);
}

function alpha(cutoff: number, dt: number) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

/** One Euro filter – adaptive low pass filter for noisy tracking data. */
export class OneEuro {
  minCutoff: number;
  beta: number;
  dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev = 0;

  constructor(minCutoff = 1, beta = 0, dCutoff = 1) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
  }

  filter(x: number, t: number) {
    if (this.xPrev === null) {
      this.xPrev = x;
      this.tPrev = t;
      this.dxPrev = 0;
      return x;
    }
    const dt = Math.max(1e-3, t - this.tPrev);
    this.tPrev = t;
    const dx = (x - this.xPrev) / dt;
    const aD = alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    this.dxPrev = dxHat;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;
    return xHat;
  }
}

/** Distance from a point (in local space of a centered box) to the box. */
export function distToBox(p: THREE.Vector3, size: THREE.Vector3) {
  const dx = Math.max(Math.abs(p.x) - size.x / 2, 0);
  const dy = Math.max(Math.abs(p.y) - size.y / 2, 0);
  const dz = Math.max(Math.abs(p.z) - size.z / 2, 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function randRange(a: number, b: number) {
  return a + Math.random() * (b - a);
}
