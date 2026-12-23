import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// Hand models: WebXR Input Profiles "generic-hand" (immersive-web/webxr-input-profiles, MIT)
import { LEFT_HAND_GLB as leftHandUrl, RIGHT_HAND_GLB as rightHandUrl } from '../assets/hands/handModels';

export interface HandRenderer {
  update(p: THREE.Vector3[]): void;
  setVisible(v: boolean): void;
  setGrabTint(t: number): void;
}

const SKIN = new THREE.Color(0xd9997a);
const SKIN_GRIP = new THREE.Color(0xd4876d);

function skinMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: SKIN.clone(),
    roughness: 0.6,
    metalness: 0,
    sheen: 0.35,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xf2a890),
  });
}

// ---------------------------------------------------------------------------
// Fallback: simple procedural hand (used until the skinned model is loaded)
// ---------------------------------------------------------------------------
const BONES: [number, number, number][] = [
  [0, 1, 0.016], [1, 2, 0.0125], [2, 3, 0.011], [3, 4, 0.0095],
  [5, 6, 0.0095], [6, 7, 0.0085], [7, 8, 0.0075],
  [9, 10, 0.0098], [10, 11, 0.0087], [11, 12, 0.0077],
  [13, 14, 0.0093], [14, 15, 0.0082], [15, 16, 0.0073],
  [17, 18, 0.0082], [18, 19, 0.0072], [19, 20, 0.0066],
  [0, 5, 0.015], [0, 9, 0.017], [0, 13, 0.017], [0, 17, 0.015], [5, 9, 0.012], [9, 13, 0.012], [13, 17, 0.011], [1, 5, 0.014],
];

class CapsuleHand implements HandRenderer {
  group = new THREE.Group();
  private joints: THREE.InstancedMesh;
  private bones: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private y = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, mat: THREE.Material) {
    this.joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 9), mat, 21);
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), mat, BONES.length);
    for (const im of [this.joints, this.bones]) {
      im.frustumCulled = false;
      im.castShadow = true;
      this.group.add(im);
    }
    this.group.visible = false;
    scene.add(this.group);
  }

  setVisible(v: boolean) {
    this.group.visible = v;
  }

  setGrabTint() {}

  update(p: THREE.Vector3[]) {
    for (let i = 0; i < 21; i++) {
      this.s.setScalar(i === 0 ? 0.02 : 0.0095);
      this.m.compose(p[i], this.q.identity(), this.s);
      this.joints.setMatrixAt(i, this.m);
    }
    BONES.forEach(([a, b, r], i) => {
      const d = this.v.subVectors(p[b], p[a]);
      const len = Math.max(d.length(), 1e-5);
      this.q.setFromUnitVectors(this.y, d.divideScalar(len));
      this.s.set(r, len, r);
      this.m.compose(this.v2.addVectors(p[a], p[b]).multiplyScalar(0.5), this.q, this.s);
      this.bones.setMatrixAt(i, this.m);
    });
    this.joints.instanceMatrix.needsUpdate = true;
    this.bones.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Realistic skinned hand driven by 21 MediaPipe-style landmarks
// ---------------------------------------------------------------------------
const XR_JOINTS = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];
const PARENT = [-1, 0, 1, 2, 3, 0, 5, 6, 7, 8, 0, 10, 11, 12, 13, 0, 15, 16, 17, 18, 0, 20, 21, 22, 23];
const FINGERS = [
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

function computeDirs(P: THREE.Vector3[], d: THREE.Vector3[]) {
  d[0].subVectors(P[11], P[0]).normalize();
  d[1].subVectors(P[2], P[1]).normalize();
  d[2].subVectors(P[3], P[2]).normalize();
  d[3].subVectors(P[4], P[3]).normalize();
  d[4].copy(d[3]);
  for (const base of [5, 10, 15, 20]) {
    for (let k = 0; k < 4; k++) d[base + k].subVectors(P[base + k + 1], P[base + k]).normalize();
    d[base + 4].copy(d[base + 3]);
  }
}

const _A = new THREE.Vector3();
const _B = new THREE.Vector3();
const _C = new THREE.Vector3();
const _M = new THREE.Matrix4();
function palmQuat(P: THREE.Vector3[], out: THREE.Quaternion) {
  _A.subVectors(P[11], P[0]).normalize();
  _B.subVectors(P[6], P[21]);
  _B.addScaledVector(_A, -_B.dot(_A)).normalize();
  _C.crossVectors(_A, _B);
  _M.makeBasis(_B, _C, _A);
  return out.setFromRotationMatrix(_M);
}

let loader: GLTFLoader | null = null;

export class RealHand implements HandRenderer {
  private root = new THREE.Group();
  private bones: THREE.Object3D[] = [];
  private q0: THREE.Quaternion[] = [];
  private D0: THREE.Vector3[] = [];
  private palm0Inv = new THREE.Quaternion();
  private ready = false;
  private visible = false;
  private fallback: CapsuleHand;
  private skin = skinMaterial();
  private P = Array.from({ length: 25 }, () => new THREE.Vector3());
  private d = Array.from({ length: 25 }, () => new THREE.Vector3());
  private delta = Array.from({ length: 25 }, () => new THREE.Quaternion());
  private tq = new THREE.Quaternion();
  private tq2 = new THREE.Quaternion();
  private tv = new THREE.Vector3();

  constructor(scene: THREE.Scene, side: 'L' | 'R') {
    this.fallback = new CapsuleHand(scene, this.skin);
    this.root.visible = false;
    scene.add(this.root);
    if (!loader) loader = new GLTFLoader();
    loader.load(
      side === 'L' ? leftHandUrl : rightHandUrl,
      (gltf) => {
        try {
          this.init(gltf.scene);
        } catch (e) {
          console.warn('hand model init failed', e);
        }
      },
      undefined,
      (err) => console.warn('hand model load failed', err),
    );
  }

  private init(model: THREE.Object3D) {
    let skinned: THREE.SkinnedMesh | null = null;
    model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = o as THREE.SkinnedMesh;
    });
    const sm = skinned as THREE.SkinnedMesh | null;
    if (!sm) return;
    const bones = XR_JOINTS.map((n) => model.getObjectByName(n));
    if (bones.some((b) => !b)) return;
    this.bones = bones as THREE.Object3D[];
    model.updateMatrixWorld(true);
    const P0 = this.bones.map((b) => b.position.clone());
    this.q0 = this.bones.map((b) => b.quaternion.clone());
    this.D0 = P0.map(() => new THREE.Vector3());
    computeDirs(P0, this.D0);
    this.palm0Inv = palmQuat(P0, new THREE.Quaternion()).invert();

    sm.material = this.skin;
    sm.frustumCulled = false;
    sm.castShadow = true;
    sm.receiveShadow = true;

    // ---- analyse the bind mesh around wrist and finger tips (in bone-local space) to place forearm & nails
    const geo = sm.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const si = geo.attributes.skinIndex as THREE.BufferAttribute;
    const sw = geo.attributes.skinWeight as THREE.BufferAttribute;
    const skelIndex = this.bones.map((b) => sm.skeleton.bones.indexOf(b as THREE.Bone));
    const v = new THREE.Vector3();
    const stats = new Map<number, { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; n: number }>();
    const track = [0, 3, 8, 13, 18, 23];
    for (const k of track) stats.set(k, { minX: 1, maxX: -1, minY: 1, maxY: -1, minZ: 1, maxZ: -1, n: 0 });
    for (let i = 0; i < pos.count; i++) {
      let best = 0;
      let bw = -1;
      for (let c = 0; c < 4; c++) {
        const w = sw.getComponent(i, c);
        if (w > bw) {
          bw = w;
          best = si.getComponent(i, c);
        }
      }
      for (const k of track) {
        const own = skelIndex[k];
        const tipIdx = k === 0 ? -2 : skelIndex[k + 1];
        if (best !== own && best !== tipIdx) continue;
        v.fromBufferAttribute(pos, i).applyMatrix4(sm.bindMatrix).applyMatrix4(sm.skeleton.boneInverses[own]);
        const s = stats.get(k)!;
        s.minX = Math.min(s.minX, v.x);
        s.maxX = Math.max(s.maxX, v.x);
        s.minY = Math.min(s.minY, v.y);
        s.maxY = Math.max(s.maxY, v.y);
        s.minZ = Math.min(s.minZ, v.z);
        s.maxZ = Math.max(s.maxZ, v.z);
        s.n++;
      }
    }

    // nails (children of the distal bones: XR frame → -Z distal, +Y dorsal)
    const nailMat = new THREE.MeshStandardMaterial({ color: 0xe2ad9e, roughness: 0.42, metalness: 0 });
    const nailGeo = new THREE.SphereGeometry(1, 16, 10);
    for (const k of [3, 8, 13, 18, 23]) {
      const s = stats.get(k)!;
      if (s.n < 4) continue;
      const width = (s.maxX - s.minX) * (k === 3 ? 0.62 : 0.6);
      const len = Math.min(Math.abs(s.minZ) * 0.52, k === 3 ? 0.014 : 0.012);
      const nail = new THREE.Mesh(nailGeo, nailMat);
      nail.scale.set(width / 2, 0.0011, len / 2);
      nail.position.set((s.maxX + s.minX) / 2, s.maxY - 0.0009, s.minZ + len / 2 + 0.0016);
      nail.rotation.x = 0.06;
      nail.castShadow = false;
      this.bones[k].add(nail);
    }

    // forearm (child of wrist bone, extends towards +Z = proximal)
    const w = stats.get(0)!;
    if (w.n > 10) {
      // slightly larger than the wrist edge and overlapping it, so the mesh boundary is hidden inside
      const rx = Math.max(0.018, (w.maxX - w.minX) / 2) * 1.05;
      const ry = Math.max(0.012, (w.maxY - w.minY) / 2) * 1.07;
      const len = 0.34;
      const g = new THREE.CylinderGeometry(1.32, 1.0, len, 32, 8, true);
      g.rotateX(Math.PI / 2); // +Y (top, wide) → +Z (towards elbow)
      // slight muscle bulge
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i) / len + 0.5; // 0 at wrist, 1 at elbow
        const bulge = 1 + Math.sin(Math.min(1, z * 1.4) * Math.PI) * 0.08;
        p.setX(i, p.getX(i) * bulge);
        p.setY(i, p.getY(i) * bulge);
      }
      g.computeVertexNormals();
      const arm = new THREE.Mesh(g, this.skin);
      arm.scale.set(rx, ry, 1);
      arm.position.set((w.maxX + w.minX) / 2, (w.maxY + w.minY) / 2, w.maxZ - 0.028 + len / 2);
      arm.castShadow = true;
      arm.receiveShadow = true;
      arm.frustumCulled = false;
      this.bones[0].add(arm);
    }

    this.root.add(model);
    this.ready = true;
    this.root.visible = this.visible;
    this.fallback.setVisible(false);
  }

  setVisible(v: boolean) {
    this.visible = v;
    if (this.ready) this.root.visible = v;
    else this.fallback.setVisible(v);
  }

  setGrabTint(t: number) {
    this.skin.color.copy(SKIN).lerp(SKIN_GRIP, t);
  }

  update(p: THREE.Vector3[]) {
    if (!this.ready) {
      this.fallback.update(p);
      return;
    }
    const P = this.P;
    for (let i = 0; i < 5; i++) P[i].copy(p[i]);
    FINGERS.forEach((f, fi) => {
      const base = 5 + fi * 5;
      P[base].lerpVectors(p[0], p[f[0]], 0.33);
      P[base + 1].copy(p[f[0]]);
      P[base + 2].copy(p[f[1]]);
      P[base + 3].copy(p[f[2]]);
      P[base + 4].copy(p[f[3]]);
    });
    computeDirs(P, this.d);
    const Rpalm = palmQuat(P, this.tq).multiply(this.palm0Inv);
    for (let k = 0; k < 25; k++) {
      const par = PARENT[k];
      const ref = k === 0 || par === 0 ? Rpalm : this.delta[par];
      const d0r = this.tv.copy(this.D0[k]).applyQuaternion(ref);
      this.tq2.setFromUnitVectors(d0r, this.d[k]);
      this.delta[k].copy(this.tq2).multiply(ref);
      const bone = this.bones[k];
      bone.position.copy(P[k]);
      bone.quaternion.copy(this.delta[k]).multiply(this.q0[k]);
    }
  }
}

// ---- Synthetic poses (MediaPipe world coords of a RIGHT hand, palm towards camera) ----
const OPEN: number[][] = [
  [0.0, 0.085, 0.0], [0.03, 0.065, -0.008], [0.052, 0.042, -0.016], [0.068, 0.02, -0.022], [0.08, 0.002, -0.026],
  [0.03, 0.0, 0.0], [0.034, -0.038, -0.004], [0.037, -0.06, -0.008], [0.039, -0.08, -0.012],
  [0.008, -0.004, 0.0], [0.009, -0.046, -0.004], [0.01, -0.071, -0.008], [0.01, -0.093, -0.012],
  [-0.013, 0.0, 0.0], [-0.016, -0.039, -0.004], [-0.018, -0.062, -0.007], [-0.019, -0.081, -0.01],
  [-0.032, 0.008, 0.0], [-0.038, -0.021, -0.003], [-0.042, -0.037, -0.005], [-0.045, -0.052, -0.007],
];
const GRIP: number[][] = [
  [0.0, 0.085, 0.0], [0.028, 0.064, -0.012], [0.046, 0.04, -0.028], [0.052, 0.018, -0.045], [0.05, -0.004, -0.056],
  [0.03, 0.0, 0.0], [0.036, -0.034, -0.016], [0.044, -0.036, -0.04], [0.048, -0.016, -0.054],
  [0.008, -0.004, 0.0], [0.01, -0.038, -0.018], [0.014, -0.034, -0.044], [0.016, -0.012, -0.052],
  [-0.013, 0.0, 0.0], [-0.015, -0.032, -0.018], [-0.012, -0.028, -0.042], [-0.01, -0.008, -0.048],
  [-0.032, 0.008, 0.0], [-0.036, -0.016, -0.014], [-0.032, -0.016, -0.034], [-0.028, -0.002, -0.04],
];

/** Fills `out` with a synthetic right-hand pose blended between open (t=0) and pinch-grip (t=1). */
export function syntheticPose(t: number, out: THREE.Vector3[]) {
  for (let i = 0; i < 21; i++) {
    const a = OPEN[i];
    const b = GRIP[i];
    out[i].set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
  }
}
