import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BENCH, BENCH_TOP } from './workshop';
import type { ToolModel } from './tools';
import {
  heatTintTexture,
  charTexture,
  plankTexture,
  endGrainTexture,
  millScaleTexture,
  steelEndTexture,
  tubeEndTexture,
} from './textures';

export type MatKind = 'steel' | 'wood';

export function uvScale(kind: MatKind) {
  return kind === 'wood' ? { u: 1.0, v: 0.25 } : { u: 0.4, v: 0.4 };
}

/** UVs per box face group: long faces get grain along X, end faces show the cross-section (square of side S). */
function partUV(g: THREE.BufferGeometry, scaleU: number, scaleV: number, offU: number, offV: number, S: number) {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const idx = g.index;
  for (const grp of g.groups) {
    const face = grp.materialIndex ?? 0;
    for (let k = grp.start; k < grp.start + grp.count; k++) {
      const i = idx ? idx.getX(k) : k;
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      let u: number;
      let v: number;
      if (face <= 1) {
        u = (face === 0 ? -z : z) / S + 0.5;
        v = y / S + 0.5;
      } else if (face <= 3) {
        u = (x + offU) / scaleU;
        v = (z + offV) / scaleV + (face === 3 ? 0.5 : 0);
      } else {
        u = (x + offU) / scaleU;
        v = (y + offV) / scaleV + (face === 5 ? 0.5 : 0);
      }
      uv.setXY(i, u, v);
    }
  }
  uv.needsUpdate = true;
}

export interface BeadData {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  birth: number;
}

export interface DecalData {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  size: number;
  type: 'heat' | 'char';
}

export interface Kerf {
  x: number;
  depth: number;
  axis: 'y' | 'z';
  sign: number;
  width: number;
  mesh: THREE.Mesh;
}

export interface Part {
  id: number;
  kind: MatKind;
  size: THREE.Vector3;
  mesh: THREE.Mesh;
  uvOffset: number;
  vOffset: number;
  texIndex: number;
  beads: BeadData[];
  beadMesh: THREE.InstancedMesh | null;
  decals: DecalData[];
  decalMeshes: { heat: THREE.InstancedMesh | null; char: THREE.InstancedMesh | null };
  kerf: Kerf | null;
  body: Body;
}

export interface Body {
  id: number;
  root: THREE.Group;
  parts: Part[];
  tool: ToolModel | null;
  vel: THREE.Vector3;
  resting: boolean;
  heldBy: 'L' | 'R' | null;
  floorTime: number;
  home: { pos: THREE.Vector3; yaw: number } | null;
  settleQuat: THREE.Quaternion | null;
  box: THREE.Box3;
  highlighted: boolean;
}

export interface Joint {
  a: Part;
  b: Part;
  la: THREE.Vector3;
  lb: THREE.Vector3;
}

export interface Hit {
  part: Part;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
}

const tmpV = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const corners = Array.from({ length: 8 }, () => new THREE.Vector3());

function overlapXZ(a: THREE.Box3, b: THREE.Box3, m: number) {
  return a.max.x > b.min.x + m && a.min.x < b.max.x - m && a.max.z > b.min.z + m && a.min.z < b.max.z - m;
}

export class World {
  scene: THREE.Scene;
  bodies: Body[] = [];
  joints: Joint[] = [];
  staticBoxes: THREE.Box3[];
  timeUniform = { value: 0 };
  private nextId = 1;
  private tex: {
    plank: THREE.Texture[];
    plankEnd: THREE.Texture[];
    beamEnd: THREE.Texture[];
    mill: THREE.Texture[];
    steelEnd: THREE.Texture;
    tubeEnd: THREE.Texture;
  };
  private beadGeo: THREE.BufferGeometry;
  private beadMat: THREE.MeshStandardMaterial;
  private decalGeo: THREE.BufferGeometry;
  private heatMat: THREE.MeshStandardMaterial;
  private charMat: THREE.MeshStandardMaterial;
  private kerfMatWood: THREE.MeshStandardMaterial;
  private kerfMatSteel: THREE.MeshStandardMaterial;
  private raycaster = new THREE.Raycaster();

  constructor(scene: THREE.Scene, staticBoxes: THREE.Box3[]) {
    this.scene = scene;
    this.staticBoxes = staticBoxes;
    const woodBases: [number, number, number][] = [
      [226, 176, 114],
      [214, 162, 100],
      [234, 190, 130],
    ];
    this.tex = {
      plank: woodBases.map((b, i) => plankTexture(101 + i * 97, b)),
      plankEnd: woodBases.map((b, i) => endGrainTexture(11 + i, b, [0.5 + (i - 1) * 0.18, -1.0 - i * 0.35], 10)),
      beamEnd: woodBases.map((b, i) => endGrainTexture(31 + i, b, [0.42 + i * 0.07, 0.4 + i * 0.08], 14, true)),
      mill: [millScaleTexture(5), millScaleTexture(17)],
      steelEnd: steelEndTexture(3),
      tubeEnd: tubeEndTexture(7),
    };
    this.beadGeo = new THREE.SphereGeometry(1, 10, 7);
    this.beadMat = new THREE.MeshStandardMaterial({ color: 0x9fa3a8, metalness: 0.78, roughness: 0.32 });
    const tu = this.timeUniform;
    this.beadMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = tu;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aBirth;\nvarying float vBirth;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBirth = aBirth;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vBirth;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float age = max(0.0, uTime - vBirth);
          float heat = clamp(1.0 - age / 5.5, 0.0, 1.0);
          float h2 = heat * heat;
          vec3 glow = mix(vec3(0.45, 0.03, 0.0), mix(vec3(3.2, 0.75, 0.08), vec3(7.0, 4.2, 1.4), smoothstep(0.82, 1.0, heat)), smoothstep(0.0, 0.55, heat));
          totalEmissiveRadiance += glow * h2 * 1.7;
          float tint = clamp((age - 5.0) / 10.0, 0.0, 1.0);
          diffuseColor.rgb *= mix(1.0, 0.3, h2);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.92, 0.86, 0.78), tint);`,
        );
    };
    this.beadMat.customProgramCacheKey = () => 'weld-bead-heat';
    this.decalGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const decalBase = {
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    };
    this.heatMat = new THREE.MeshStandardMaterial({ ...decalBase, map: heatTintTexture(), metalness: 0.65, roughness: 0.4 });
    this.charMat = new THREE.MeshStandardMaterial({ ...decalBase, map: charTexture(), roughness: 1 });
    this.kerfMatWood = new THREE.MeshStandardMaterial({ color: 0x2a1a0e, roughness: 1 });
    this.kerfMatSteel = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6, metalness: 0.5 });
  }

  // ---------------------------------------------------------------- creation
  private makePartMesh(kind: MatKind, size: THREE.Vector3, uvOffset: number, vOffset: number, texIndex: number) {
    const minDim = Math.min(size.y, size.z);
    const radius = kind === 'wood' ? Math.min(0.0025, minDim * 0.16) : Math.min(0.0011, minDim * 0.14);
    const g = new RoundedBoxGeometry(size.x, size.y, size.z, 2, radius);
    const sc = uvScale(kind);
    partUV(g, sc.u, sc.v, uvOffset, vOffset, Math.max(size.y, size.z));
    let side: THREE.MeshStandardMaterial;
    let end: THREE.MeshStandardMaterial;
    if (kind === 'steel') {
      const tube = minDim >= 0.015;
      const mill = this.tex.mill[texIndex % this.tex.mill.length];
      side = new THREE.MeshStandardMaterial({ map: mill, bumpMap: mill, bumpScale: 0.25, metalness: 0.62, roughness: 0.5 });
      const et = tube ? this.tex.tubeEnd : this.tex.steelEnd;
      end = new THREE.MeshStandardMaterial({ map: et, bumpMap: et, bumpScale: 0.15, metalness: 0.85, roughness: 0.32 });
    } else {
      const beam = minDim / Math.max(size.y, size.z) > 0.6;
      const pt = this.tex.plank[texIndex % this.tex.plank.length];
      side = new THREE.MeshStandardMaterial({ map: pt, bumpMap: pt, bumpScale: 0.5, roughness: 0.74 });
      const et = beam ? this.tex.beamEnd[texIndex % 3] : this.tex.plankEnd[texIndex % 3];
      end = new THREE.MeshStandardMaterial({ map: et, bumpMap: et, bumpScale: 0.8, roughness: 0.9 });
    }
    // BoxGeometry groups: 0 = +X, 1 = −X (end faces, grain runs along X), 2..5 = long faces
    const m = new THREE.Mesh(g, [end, end, side, side, side, side]);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  private newPart(kind: MatKind, size: THREE.Vector3, uvOffset: number, vOffset: number, texIndex: number, body: Body): Part {
    const mesh = this.makePartMesh(kind, size, uvOffset, vOffset, texIndex);
    const part: Part = {
      id: this.nextId++,
      kind,
      size: size.clone(),
      mesh,
      uvOffset,
      vOffset,
      texIndex,
      beads: [],
      beadMesh: null,
      decals: [],
      decalMeshes: { heat: null, char: null },
      kerf: null,
      body,
    };
    mesh.userData.part = part;
    return part;
  }

  private newBody(): Body {
    const root = new THREE.Group();
    const b: Body = {
      id: this.nextId++,
      root,
      parts: [],
      tool: null,
      vel: new THREE.Vector3(),
      resting: false,
      heldBy: null,
      floorTime: 0,
      home: null,
      settleQuat: null,
      box: new THREE.Box3(),
      highlighted: false,
    };
    root.userData.body = b;
    this.scene.add(root);
    this.bodies.push(b);
    return b;
  }

  createMaterialBody(kind: MatKind, size: THREE.Vector3, pos: THREE.Vector3, yaw: number) {
    const b = this.newBody();
    const tex = Math.floor(Math.random() * 3);
    // keep the whole part inside one texture tile → no visible seams (cut pieces inherit sub-ranges)
    const sc = uvScale(kind);
    const across = Math.max(size.y, size.z);
    const uo = size.x / 2 + Math.random() * Math.max(0, sc.u - size.x);
    const vo = across / 2 + Math.random() * Math.max(0, sc.v - across);
    const part = this.newPart(kind, size, uo, vo, tex, b);
    b.root.add(part.mesh);
    b.parts.push(part);
    b.root.position.copy(pos);
    b.root.rotation.y = yaw;
    b.root.updateMatrixWorld(true);
    this.updateBox(b);
    return b;
  }

  createToolBody(model: ToolModel, pos: THREE.Vector3, yaw: number) {
    const b = this.newBody();
    b.tool = model;
    b.root.add(model.group);
    b.root.position.copy(pos);
    b.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(model.restQuat);
    b.home = { pos: pos.clone(), yaw };
    b.root.updateMatrixWorld(true);
    this.updateBox(b);
    return b;
  }

  displayName(b: Body) {
    if (b.tool) return b.tool.name;
    if (b.parts.length > 1) return `Зварна конструкція (${b.parts.length} дет.)`;
    const p = b.parts[0];
    if (!p) return 'Деталь';
    if (p.kind === 'steel') return p.size.y < 0.012 && p.size.z > 0.04 ? 'Сталева пластина' : 'Сталевий профіль';
    return p.size.y > 0.04 ? 'Дерев’яний брус' : 'Дошка';
  }

  private disposePart(p: Part) {
    p.mesh.geometry.dispose();
    const mats = Array.isArray(p.mesh.material) ? p.mesh.material : [p.mesh.material];
    new Set(mats).forEach((m) => m.dispose());
    if (p.beadMesh) {
      p.beadMesh.geometry.dispose();
      p.beadMesh.dispose();
    }
    for (const m of [p.decalMeshes.heat, p.decalMeshes.char]) m?.dispose();
    p.kerf?.mesh.geometry.dispose();
    p.mesh.removeFromParent();
  }

  removeBody(b: Body, dispose = true) {
    if (dispose) b.parts.forEach((p) => this.disposePart(p));
    this.joints = this.joints.filter((j) => j.a.body !== b && j.b.body !== b);
    b.root.removeFromParent();
    this.bodies = this.bodies.filter((x) => x !== b);
  }

  // ---------------------------------------------------------------- geometry queries
  updateBox(b: Body) {
    b.root.updateMatrixWorld(true);
    const box = b.box.makeEmpty();
    if (b.tool) {
      const lb = b.tool.box;
      let i = 0;
      for (const x of [lb.min.x, lb.max.x])
        for (const y of [lb.min.y, lb.max.y])
          for (const z of [lb.min.z, lb.max.z]) corners[i++].set(x, y, z).applyMatrix4(b.root.matrixWorld);
      for (const c of corners) box.expandByPoint(c);
      return box;
    }
    for (const p of b.parts) {
      const s = p.size;
      let i = 0;
      for (const x of [-s.x / 2, s.x / 2])
        for (const y of [-s.y / 2, s.y / 2])
          for (const z of [-s.z / 2, s.z / 2]) corners[i++].set(x, y, z).applyMatrix4(p.mesh.matrixWorld);
      for (const c of corners) box.expandByPoint(c);
    }
    return box;
  }

  partMeshes(exclude?: Body | null) {
    const out: THREE.Mesh[] = [];
    for (const b of this.bodies) {
      if (b === exclude || b.tool) continue;
      for (const p of b.parts) out.push(p.mesh);
    }
    return out;
  }

  raycastParts(origin: THREE.Vector3, dir: THREE.Vector3, far: number, exclude?: Body | null): Hit | null {
    this.raycaster.set(origin, dir);
    this.raycaster.far = far;
    const hits = this.raycaster.intersectObjects(this.partMeshes(exclude), false);
    for (const h of hits) {
      const part = h.object.userData.part as Part | undefined;
      if (!part || !h.face) continue;
      const normal = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      return { part, point: h.point.clone(), normal, distance: h.distance };
    }
    return null;
  }

  /** Picks any body (tools included) along a ray. */
  pickBody(origin: THREE.Vector3, dir: THREE.Vector3, exclude?: Body | null): { body: Body; point: THREE.Vector3 } | null {
    this.raycaster.set(origin, dir);
    this.raycaster.far = 10;
    const roots = this.bodies.filter((b) => b !== exclude).map((b) => b.root);
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.body) o = o.parent;
      if (o) return { body: o.userData.body as Body, point: h.point.clone() };
    }
    return null;
  }

  /** Height of the highest support surface under the box. */
  supportHeight(b: Body | null, box: THREE.Box3, tol: number) {
    let s = 0;
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    if (cx > BENCH.x0 - 0.01 && cx < BENCH.x1 + 0.01 && cz > BENCH.z0 - 0.01 && cz < BENCH.z1 + 0.01) s = BENCH_TOP;
    for (const sb of this.staticBoxes) {
      if (overlapXZ(box, sb, 0.004) && sb.max.y <= box.min.y + tol) s = Math.max(s, sb.max.y);
    }
    for (const o of this.bodies) {
      if (o === b || o.heldBy) continue;
      if (overlapXZ(box, o.box, 0.004) && o.box.max.y <= box.min.y + tol) s = Math.max(s, o.box.max.y);
    }
    return s;
  }

  /** Height of surface directly below a point (bench, static boxes, resting bodies). */
  surfaceBelow(x: number, z: number, maxY: number, exclude?: Body | null) {
    let s = 0;
    if (x > BENCH.x0 && x < BENCH.x1 && z > BENCH.z0 && z < BENCH.z1) s = BENCH_TOP;
    for (const sb of this.staticBoxes) {
      if (x > sb.min.x && x < sb.max.x && z > sb.min.z && z < sb.max.z && sb.max.y <= maxY) s = Math.max(s, sb.max.y);
    }
    for (const o of this.bodies) {
      if (o === exclude || o.heldBy) continue;
      const bx = o.box;
      if (x > bx.min.x && x < bx.max.x && z > bx.min.z && z < bx.max.z && bx.max.y <= maxY) s = Math.max(s, bx.max.y);
    }
    return s;
  }

  // ---------------------------------------------------------------- physics
  step(dt: number, onLand: (b: Body, impact: number) => void) {
    for (const b of this.bodies) this.updateBox(b);
    for (const b of this.bodies) {
      if (b.heldBy) continue;
      if (b.resting) {
        const sup = this.supportHeight(b, b.box, 0.008);
        if (b.box.min.y > sup + 0.003) b.resting = false;
        else continue;
      }
      const prevMin = b.box.min.y;
      b.vel.y -= 9.81 * dt;
      b.root.position.addScaledVector(b.vel, dt);
      if (b.settleQuat) b.root.quaternion.slerp(b.settleQuat, 1 - Math.exp(-14 * dt));
      this.updateBox(b);
      const tol = Math.max(0.006, prevMin - b.box.min.y + 0.006);
      const sup = this.supportHeight(b, b.box, tol);
      if (b.box.min.y < sup) {
        b.root.position.y += sup - b.box.min.y;
        const impact = -b.vel.y;
        if (impact > 0.9) {
          b.vel.y = impact * 0.2;
          b.vel.x *= 0.55;
          b.vel.z *= 0.55;
          onLand(b, impact);
        } else {
          if (impact > 0.25) onLand(b, impact);
          b.vel.y = 0;
          const k = Math.exp(-16 * dt);
          b.vel.x *= k;
          b.vel.z *= k;
          if (Math.hypot(b.vel.x, b.vel.z) < 0.04) {
            b.vel.set(0, 0, 0);
            if (b.settleQuat) {
              b.root.quaternion.copy(b.settleQuat);
              b.settleQuat = null;
              this.updateBox(b);
              const s2 = this.supportHeight(b, b.box, 0.03);
              b.root.position.y += s2 - b.box.min.y;
            }
            b.resting = true;
          }
        }
        this.updateBox(b);
      }
      // room limits
      const p = b.root.position;
      if (b.box.max.y > BENCH_TOP && b.box.min.z < BENCH.z0 - 0.015) {
        p.z += BENCH.z0 - 0.015 - b.box.min.z;
        b.vel.z = Math.abs(b.vel.z) * 0.3;
      }
      if (b.box.min.x < -1.08) {
        p.x += -1.08 - b.box.min.x;
        b.vel.x = Math.abs(b.vel.x) * 0.3;
      }
      p.x = Math.min(p.x, 3.0);
      p.z = Math.min(p.z, 2.5);
      if (p.y < -2) p.y = 0.5;
    }
  }

  // ---------------------------------------------------------------- beads & decals
  private ensureBeadMesh(p: Part, need: number) {
    const cur = p.beadMesh;
    const cap = cur ? (cur.geometry.getAttribute('aBirth') as THREE.InstancedBufferAttribute).count : 0;
    if (cur && cap >= need) return cur;
    let newCap = 64;
    while (newCap < need * 1.3) newCap *= 2;
    if (cur) {
      cur.geometry.dispose();
      cur.dispose();
      cur.removeFromParent();
    }
    const geo = this.beadGeo.clone();
    geo.setAttribute('aBirth', new THREE.InstancedBufferAttribute(new Float32Array(newCap), 1));
    const im = new THREE.InstancedMesh(geo, this.beadMat, newCap);
    im.count = 0;
    im.frustumCulled = false;
    im.castShadow = true;
    im.receiveShadow = true;
    im.userData.noHighlight = true;
    p.mesh.add(im);
    p.beadMesh = im;
    // refill
    const birth = geo.getAttribute('aBirth') as THREE.InstancedBufferAttribute;
    p.beads.forEach((bd, i) => {
      tmpM.compose(bd.pos, bd.quat, bd.scale);
      im.setMatrixAt(i, tmpM);
      birth.setX(i, bd.birth);
    });
    im.count = p.beads.length;
    im.instanceMatrix.needsUpdate = true;
    birth.needsUpdate = true;
    return im;
  }

  /** world-space bead → stored in part local space */
  addBead(p: Part, worldPos: THREE.Vector3, worldQuat: THREE.Quaternion, scale: THREE.Vector3, birth: number) {
    p.mesh.updateWorldMatrix(true, false);
    const local = p.mesh.worldToLocal(worldPos.clone());
    const pq = p.mesh.getWorldQuaternion(new THREE.Quaternion());
    const lq = pq.invert().multiply(worldQuat);
    const bd: BeadData = { pos: local, quat: lq, scale: scale.clone(), birth };
    p.beads.push(bd);
    const im = this.ensureBeadMesh(p, p.beads.length);
    const i = p.beads.length - 1;
    tmpM.compose(bd.pos, bd.quat, bd.scale);
    im.setMatrixAt(i, tmpM);
    const ab = im.geometry.getAttribute('aBirth') as THREE.InstancedBufferAttribute;
    ab.setX(i, birth);
    im.count = p.beads.length;
    im.instanceMatrix.needsUpdate = true;
    ab.needsUpdate = true;
    return bd;
  }

  updateBead(p: Part, bd: BeadData, birth: number) {
    const i = p.beads.indexOf(bd);
    if (i < 0 || !p.beadMesh) return;
    tmpM.compose(bd.pos, bd.quat, bd.scale);
    p.beadMesh.setMatrixAt(i, tmpM);
    bd.birth = birth;
    const ab = p.beadMesh.geometry.getAttribute('aBirth') as THREE.InstancedBufferAttribute;
    ab.setX(i, birth);
    p.beadMesh.instanceMatrix.needsUpdate = true;
    ab.needsUpdate = true;
  }

  private rebuildDecals(p: Part, type: 'heat' | 'char') {
    const list = p.decals.filter((d) => d.type === type);
    let im = p.decalMeshes[type];
    const cap = im ? im.instanceMatrix.count : 0;
    if (!im || cap < list.length) {
      let newCap = 64;
      while (newCap < list.length * 1.3) newCap *= 2;
      if (im) {
        im.dispose();
        im.removeFromParent();
      }
      im = new THREE.InstancedMesh(this.decalGeo, type === 'heat' ? this.heatMat : this.charMat, newCap);
      im.frustumCulled = false;
      im.receiveShadow = true;
      im.renderOrder = 1;
      im.userData.noHighlight = true;
      p.mesh.add(im);
      p.decalMeshes[type] = im;
    }
    list.forEach((d, i) => {
      tmpM.compose(d.pos, d.quat, tmpV.set(d.size, 1, d.size));
      im!.setMatrixAt(i, tmpM);
    });
    im.count = list.length;
    im.instanceMatrix.needsUpdate = true;
  }

  addDecal(p: Part, type: 'heat' | 'char', worldPos: THREE.Vector3, worldNormal: THREE.Vector3, size: number) {
    if (p.decals.length > 1500) return;
    p.mesh.updateWorldMatrix(true, false);
    const local = p.mesh.worldToLocal(worldPos.clone().addScaledVector(worldNormal, 0.0004));
    const pq = p.mesh.getWorldQuaternion(new THREE.Quaternion());
    const ln = worldNormal.clone().applyQuaternion(pq.clone().invert());
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), ln);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI * 2));
    const d: DecalData = { pos: local, quat: q, size, type };
    p.decals.push(d);
    const im = p.decalMeshes[type];
    const n = p.decals.reduce((acc, x) => acc + (x.type === type ? 1 : 0), 0);
    if (im && im.instanceMatrix.count >= n) {
      tmpM.compose(d.pos, d.quat, tmpV.set(d.size, 1, d.size));
      im.setMatrixAt(n - 1, tmpM);
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
    } else {
      this.rebuildDecals(p, type);
    }
  }

  // ---------------------------------------------------------------- kerf / cutting
  setKerf(p: Part, x: number, depth: number, axis: 'y' | 'z', sign: number, width: number) {
    if (!p.kerf) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), p.kind === 'wood' ? this.kerfMatWood : this.kerfMatSteel);
      mesh.userData.noHighlight = true;
      p.mesh.add(mesh);
      p.kerf = { x, depth, axis, sign, width, mesh };
    }
    const k = p.kerf;
    k.x = x;
    k.depth = depth;
    k.axis = axis;
    k.sign = sign;
    k.width = width;
    const thick = axis === 'y' ? p.size.y : p.size.z;
    const across = axis === 'y' ? p.size.z : p.size.y;
    const d = Math.min(depth, thick);
    const c = sign * (thick / 2 - d / 2 + 0.0004);
    k.mesh.visible = d > 0.0003;
    if (axis === 'y') {
      k.mesh.position.set(x, c, 0);
      k.mesh.scale.set(width, d + 0.0008, across + 0.0012);
    } else {
      k.mesh.position.set(x, 0, c);
      k.mesh.scale.set(width, across + 0.0012, d + 0.0008);
    }
  }

  clearKerf(p: Part) {
    if (!p.kerf) return;
    p.kerf.mesh.geometry.dispose();
    p.kerf.mesh.removeFromParent();
    p.kerf = null;
  }

  /**
   * Splits a part at local x. Returns resulting bodies (the original body first).
   * `keepNear` decides which connected component stays in the original body.
   */
  splitPart(part: Part, cutX: number, kerfW: number, keepNear?: THREE.Vector3): Body[] {
    const body = part.body;
    body.root.updateMatrixWorld(true);
    const axisW = new THREE.Vector3(1, 0, 0).applyQuaternion(part.mesh.getWorldQuaternion(new THREE.Quaternion()));
    const L = part.size.x;
    const x0 = -L / 2;
    const x1 = L / 2;
    const leftLen = cutX - kerfW / 2 - x0;
    const rightLen = x1 - (cutX + kerfW / 2);
    const pieces: { part: Part; center: number; lo: number; hi: number }[] = [];
    const mk = (len: number, center: number, lo: number, hi: number) => {
      const size = part.size.clone();
      size.x = len;
      const np = this.newPart(part.kind, size, part.uvOffset + center, part.vOffset, part.texIndex, body);
      np.mesh.position.copy(part.mesh.position).add(new THREE.Vector3(center, 0, 0).applyQuaternion(part.mesh.quaternion));
      np.mesh.quaternion.copy(part.mesh.quaternion);
      body.root.add(np.mesh);
      pieces.push({ part: np, center, lo, hi });
    };
    if (leftLen > 0.006) mk(leftLen, x0 + leftLen / 2, x0 - 1, cutX);
    if (rightLen > 0.006) mk(rightLen, x1 - rightLen / 2, cutX, x1 + 1);

    const pieceFor = (x: number) => pieces.find((pc) => x >= pc.lo && x < pc.hi) ?? null;

    // beads & decals
    for (const bd of part.beads) {
      if (Math.abs(bd.pos.x - cutX) < kerfW / 2) continue;
      const pc = pieceFor(bd.pos.x);
      if (!pc) continue;
      pc.part.beads.push({ ...bd, pos: bd.pos.clone().setX(bd.pos.x - pc.center) });
    }
    for (const d of part.decals) {
      const pc = pieceFor(d.pos.x);
      if (!pc) continue;
      pc.part.decals.push({ ...d, pos: d.pos.clone().setX(d.pos.x - pc.center) });
    }
    for (const pc of pieces) {
      if (pc.part.beads.length) this.ensureBeadMesh(pc.part, pc.part.beads.length);
      if (pc.part.decals.some((d) => d.type === 'heat')) this.rebuildDecals(pc.part, 'heat');
      if (pc.part.decals.some((d) => d.type === 'char')) this.rebuildDecals(pc.part, 'char');
    }
    // joints
    const keptJoints: Joint[] = [];
    for (const j of this.joints) {
      if (j.a !== part && j.b !== part) {
        keptJoints.push(j);
        continue;
      }
      if (j.a === part) {
        const pc = pieceFor(j.la.x);
        if (!pc) continue;
        j.a = pc.part;
        j.la = j.la.clone().setX(j.la.x - pc.center);
      }
      if (j.b === part) {
        const pc = pieceFor(j.lb.x);
        if (!pc) continue;
        j.b = pc.part;
        j.lb = j.lb.clone().setX(j.lb.x - pc.center);
      }
      keptJoints.push(j);
    }
    this.joints = keptJoints;
    body.parts = body.parts.filter((p) => p !== part).concat(pieces.map((pc) => pc.part));
    this.disposePart(part);

    // connectivity
    const comps: Part[][] = [];
    const seen = new Set<Part>();
    for (const p of body.parts) {
      if (seen.has(p)) continue;
      const comp: Part[] = [];
      const stack = [p];
      seen.add(p);
      while (stack.length) {
        const cur = stack.pop()!;
        comp.push(cur);
        for (const j of this.joints) {
          const other = j.a === cur ? j.b : j.b === cur ? j.a : null;
          if (other && other.body === body && !seen.has(other)) {
            seen.add(other);
            stack.push(other);
          }
        }
      }
      comps.push(comp);
    }
    if (comps.length === 0) {
      this.removeBody(body);
      return [];
    }
    body.root.updateMatrixWorld(true);
    if (keepNear && comps.length > 1) {
      let best = 0;
      let bestD = Infinity;
      comps.forEach((comp, ci) => {
        for (const p of comp) {
          const d = p.mesh.getWorldPosition(tmpV).distanceTo(keepNear);
          if (d < bestD) {
            bestD = d;
            best = ci;
          }
        }
      });
      const [c] = comps.splice(best, 1);
      comps.unshift(c);
    }
    const out: Body[] = [body];
    body.parts = comps[0];
    for (let ci = 1; ci < comps.length; ci++) {
      const nb = this.newBody();
      nb.root.position.copy(body.root.position);
      nb.root.quaternion.copy(body.root.quaternion);
      nb.root.updateMatrixWorld(true);
      for (const p of comps[ci]) {
        nb.root.attach(p.mesh);
        p.body = nb;
        nb.parts.push(p);
      }
      out.push(nb);
    }
    // nudge pieces apart
    if (out.length > 1) {
      out.forEach((b) => {
        this.updateBox(b);
        const c = b.box.getCenter(new THREE.Vector3());
        const side = Math.sign(c.clone().sub(out[0] === b ? out[1].box.getCenter(new THREE.Vector3()) : out[0].box.getCenter(new THREE.Vector3())).dot(axisW)) || 1;
        if (!b.heldBy) {
          b.root.position.addScaledVector(axisW, side * 0.0045);
          b.resting = false;
        }
        this.updateBox(b);
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- welding joints
  addJoint(a: Part, b: Part, worldPoint: THREE.Vector3) {
    a.mesh.updateWorldMatrix(true, false);
    b.mesh.updateWorldMatrix(true, false);
    for (const j of this.joints) {
      if ((j.a === a && j.b === b) || (j.a === b && j.b === a)) {
        const wp = (j.a === a ? j.la : j.lb).clone().applyMatrix4(a.mesh.matrixWorld);
        if (wp.distanceTo(worldPoint) < 0.02) return;
      }
    }
    this.joints.push({
      a,
      b,
      la: a.mesh.worldToLocal(worldPoint.clone()),
      lb: b.mesh.worldToLocal(worldPoint.clone()),
    });
  }

  /** merges bodies of parts a and b. Returns kept + removed body. */
  join(a: Part, b: Part, worldPoint: THREE.Vector3): { keep: Body; gone: Body | null } {
    const A = a.body;
    const B = b.body;
    if (A === B) {
      this.addJoint(a, b, worldPoint);
      return { keep: A, gone: null };
    }
    let keep = A;
    let gone = B;
    if (B.heldBy && !A.heldBy) {
      keep = B;
      gone = A;
    }
    keep.root.updateMatrixWorld(true);
    gone.root.updateMatrixWorld(true);
    for (const p of gone.parts) {
      keep.root.attach(p.mesh);
      p.body = keep;
      keep.parts.push(p);
    }
    gone.parts = [];
    gone.root.removeFromParent();
    this.bodies = this.bodies.filter((x) => x !== gone);
    this.addJoint(a, b, worldPoint);
    keep.resting = false;
    this.updateBox(keep);
    return { keep, gone };
  }

  clearAll() {
    for (const b of [...this.bodies]) {
      if (b.tool) continue;
      this.removeBody(b);
    }
    this.joints = [];
  }
}
