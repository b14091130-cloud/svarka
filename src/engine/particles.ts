import * as THREE from 'three';
import { BENCH, BENCH_TOP } from './workshop';

const vert = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
uniform float uScale;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, aSize * uScale / max(0.05, -mv.z));
}
`;

const frag = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
uniform float uSoft;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float a = pow(smoothstep(0.5, 0.0, d), uSoft);
  gl_FragColor = vec4(vColor, vAlpha * a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const particleScale = { value: 800 };

function makePointsMaterial(additive: boolean, soft: number) {
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: { uScale: particleScale, uSoft: { value: soft } },
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

export function surfaceY(x: number, z: number) {
  if (x > BENCH.x0 && x < BENCH.x1 && z > BENCH.z0 && z < BENCH.z1) return BENCH_TOP;
  return 0;
}

export class Sparks {
  private max: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private next = 0;
  private pGeo: THREE.BufferGeometry;
  private lGeo: THREE.BufferGeometry;
  private pPos: Float32Array;
  private pCol: Float32Array;
  private pSize: Float32Array;
  private pAlpha: Float32Array;
  private lPos: Float32Array;
  private lCol: Float32Array;
  active = 0;

  constructor(scene: THREE.Scene, max = 900) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.pPos = new Float32Array(max * 3);
    this.pCol = new Float32Array(max * 3);
    this.pSize = new Float32Array(max);
    this.pAlpha = new Float32Array(max);
    this.lPos = new Float32Array(max * 6);
    this.lCol = new Float32Array(max * 6);
    this.pGeo = new THREE.BufferGeometry();
    this.pGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    const pts = new THREE.Points(this.pGeo, makePointsMaterial(true, 1.5));
    pts.frustumCulled = false;
    scene.add(pts);
    this.lGeo = new THREE.BufferGeometry();
    this.lGeo.setAttribute('position', new THREE.BufferAttribute(this.lPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.lGeo.setAttribute('color', new THREE.BufferAttribute(this.lCol, 3).setUsage(THREE.DynamicDrawUsage));
    const lines = new THREE.LineSegments(
      this.lGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    lines.frustumCulled = false;
    scene.add(lines);
  }

  emit(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    o: { speed?: [number, number]; spread?: number; life?: [number, number] } = {},
  ) {
    const [s0, s1] = o.speed ?? [0.6, 2.2];
    const spread = o.spread ?? 0.8;
    const [l0, l1] = o.life ?? [0.35, 1.1];
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      const sp = s0 + Math.random() * (s1 - s0);
      let dx = dir.x + (Math.random() - 0.5) * 2 * spread;
      let dy = dir.y + (Math.random() - 0.5) * 2 * spread;
      let dz = dir.z + (Math.random() - 0.5) * 2 * spread;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len;
      dy /= len;
      dz /= len;
      this.pos[i * 3] = origin.x;
      this.pos[i * 3 + 1] = origin.y;
      this.pos[i * 3 + 2] = origin.z;
      this.vel[i * 3] = dx * sp;
      this.vel[i * 3 + 1] = dy * sp;
      this.vel[i * 3 + 2] = dz * sp;
      const life = l0 + Math.random() * (l1 - l0);
      this.life[i] = life;
      this.maxLife[i] = life;
    }
  }

  update(dt: number) {
    let active = 0;
    for (let i = 0; i < this.max; i++) {
      const i3 = i * 3;
      const i6 = i * 6;
      if (this.life[i] <= 0) {
        this.pAlpha[i] = 0;
        this.lCol[i6] = this.lCol[i6 + 1] = this.lCol[i6 + 2] = 0;
        this.lCol[i6 + 3] = this.lCol[i6 + 4] = this.lCol[i6 + 5] = 0;
        continue;
      }
      active++;
      this.life[i] -= dt;
      const drag = 1 - 0.9 * dt;
      this.vel[i3] *= drag;
      this.vel[i3 + 1] = this.vel[i3 + 1] * drag - 9.0 * dt;
      this.vel[i3 + 2] *= drag;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const sy = surfaceY(this.pos[i3], this.pos[i3 + 2]);
      if (this.pos[i3 + 1] < sy && this.vel[i3 + 1] < 0) {
        this.pos[i3 + 1] = sy + 0.001;
        this.vel[i3 + 1] *= -0.32;
        this.vel[i3] *= 0.55;
        this.vel[i3 + 2] *= 0.55;
        this.life[i] *= 0.8;
      }
      const f = Math.max(0, this.life[i] / this.maxLife[i]);
      let r: number;
      let g: number;
      let b: number;
      if (f > 0.7) {
        r = 7;
        g = 5.5;
        b = 3.2;
      } else if (f > 0.35) {
        const k = (f - 0.35) / 0.35;
        r = 5 + 2 * k;
        g = 1.6 + 3.9 * k;
        b = 0.3 + 2.9 * k;
      } else {
        const k = f / 0.35;
        r = 1.2 + 3.8 * k;
        g = 0.15 + 1.45 * k;
        b = 0.02 + 0.28 * k;
      }
      const a = Math.min(1, f * 3);
      this.pPos[i3] = this.pos[i3];
      this.pPos[i3 + 1] = this.pos[i3 + 1];
      this.pPos[i3 + 2] = this.pos[i3 + 2];
      this.pCol[i3] = r;
      this.pCol[i3 + 1] = g;
      this.pCol[i3 + 2] = b;
      this.pSize[i] = 0.0035 + 0.003 * f;
      this.pAlpha[i] = a;
      const tl = 0.022;
      this.lPos[i6] = this.pos[i3];
      this.lPos[i6 + 1] = this.pos[i3 + 1];
      this.lPos[i6 + 2] = this.pos[i3 + 2];
      this.lPos[i6 + 3] = this.pos[i3] - this.vel[i3] * tl;
      this.lPos[i6 + 4] = this.pos[i3 + 1] - this.vel[i3 + 1] * tl;
      this.lPos[i6 + 5] = this.pos[i3 + 2] - this.vel[i3 + 2] * tl;
      this.lCol[i6] = r * a;
      this.lCol[i6 + 1] = g * a;
      this.lCol[i6 + 2] = b * a;
      this.lCol[i6 + 3] = r * a * 0.1;
      this.lCol[i6 + 4] = g * a * 0.1;
      this.lCol[i6 + 5] = b * a * 0.1;
    }
    this.active = active;
    for (const k of ['position', 'aColor', 'aSize', 'aAlpha']) this.pGeo.attributes[k].needsUpdate = true;
    this.lGeo.attributes.position.needsUpdate = true;
    this.lGeo.attributes.color.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
  }
}

/** Soft particles: smoke (rising, growing) and sawdust (falling, landing). */
export class Puffs {
  private max: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private size0: Float32Array;
  private grow: Float32Array;
  private alpha0: Float32Array;
  private grav: Float32Array;
  private col: Float32Array;
  private pSize: Float32Array;
  private pAlpha: Float32Array;
  private geo: THREE.BufferGeometry;
  private next = 0;

  constructor(scene: THREE.Scene, max: number, additive = false, soft = 1.2) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.size0 = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.col = new Float32Array(max * 3);
    this.pSize = new Float32Array(max);
    this.pAlpha = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    const pts = new THREE.Points(this.geo, makePointsMaterial(additive, soft));
    pts.frustumCulled = false;
    pts.renderOrder = 2;
    scene.add(pts);
  }

  emit(
    p: THREE.Vector3,
    v: THREE.Vector3,
    o: { color: [number, number, number]; size: number; life: number; grow?: number; alpha?: number; gravity?: number; jitter?: number },
  ) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const j = o.jitter ?? 0;
    this.pos[i * 3] = p.x + (Math.random() - 0.5) * j;
    this.pos[i * 3 + 1] = p.y + (Math.random() - 0.5) * j;
    this.pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * j;
    this.vel[i * 3] = v.x;
    this.vel[i * 3 + 1] = v.y;
    this.vel[i * 3 + 2] = v.z;
    this.life[i] = o.life * (0.7 + Math.random() * 0.6);
    this.maxLife[i] = this.life[i];
    this.size0[i] = o.size;
    this.grow[i] = o.grow ?? 0;
    this.alpha0[i] = o.alpha ?? 0.5;
    this.grav[i] = o.gravity ?? 0;
    this.col[i * 3] = o.color[0];
    this.col[i * 3 + 1] = o.color[1];
    this.col[i * 3 + 2] = o.color[2];
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.pAlpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const i3 = i * 3;
      this.vel[i3 + 1] -= this.grav[i] * dt;
      const drag = 1 - 1.6 * dt;
      this.vel[i3] *= drag;
      this.vel[i3 + 2] *= drag;
      if (this.grav[i] <= 0) this.vel[i3 + 1] *= drag;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.grav[i] > 0) {
        const sy = surfaceY(this.pos[i3], this.pos[i3 + 2]) + 0.001;
        if (this.pos[i3 + 1] < sy) {
          this.pos[i3 + 1] = sy;
          this.vel[i3] = this.vel[i3 + 1] = this.vel[i3 + 2] = 0;
        }
      }
      const f = Math.max(0, this.life[i] / this.maxLife[i]);
      const age = 1 - f;
      this.pSize[i] = this.size0[i] * (1 + this.grow[i] * age);
      this.pAlpha[i] = this.alpha0[i] * Math.min(1, f * 2.5) * Math.min(1, age * 8 + 0.2);
    }
    for (const k of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.attributes[k].needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
  }
}
