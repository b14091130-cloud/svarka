import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { discTexture, sawBladeTexture, grinderLabelTexture, gripTexture } from './textures';
import { mergeStatic } from './merge';

export type ToolKind = 'torch' | 'saw' | 'grinder' | 'hammer';

export interface ToolModel {
  kind: ToolKind;
  name: string;
  group: THREE.Group;
  /** grip point in local coordinates */
  grip: THREE.Vector3;
  /** working point in local coordinates */
  tip: THREE.Vector3;
  /** orientation of the model inside the "held frame" (x = side, y = up, -z = forward) */
  holdQuat: THREE.Quaternion;
  restQuat: THREE.Quaternion;
  box: THREE.Box3;
  cableAnchor?: THREE.Vector3;
  cableDir?: THREE.Vector3;
  spinner?: THREE.Object3D;
}

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const q = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));

// ---------------------------------------------------------------- shared textures (created once)
let TEX: { disc: THREE.Texture; blade: THREE.Texture; labelR: THREE.Texture; labelL: THREE.Texture; grip: THREE.Texture } | null = null;
const gripCache = new Map<string, THREE.Texture>();
function tex() {
  if (!TEX) {
    const label = grinderLabelTexture();
    const labelR = label.clone();
    labelR.center.set(0.5, 0.5);
    labelR.rotation = -Math.PI / 2;
    labelR.needsUpdate = true;
    const labelL = label.clone();
    labelL.center.set(0.5, 0.5);
    labelL.rotation = Math.PI / 2;
    labelL.needsUpdate = true;
    TEX = { disc: discTexture(), blade: sawBladeTexture(), labelR, labelL, grip: gripTexture() };
  }
  return TEX;
}
function gripTex(rx: number, ry: number) {
  const key = `${rx}x${ry}`;
  let t = gripCache.get(key);
  if (!t) {
    t = tex().grip.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    gripCache.set(key, t);
  }
  return t;
}

// ---------------------------------------------------------------- helpers
function finish(model: Omit<ToolModel, 'box'>): ToolModel {
  // fewer draw calls: bake static sub-meshes per material (the spinning disc stays separate)
  mergeStatic(model.group, model.spinner);
  model.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  model.group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model.group);
  return { ...model, box };
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function rbox(w: number, h: number, d: number, r: number, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  return mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)), mat, parent, x, y, z);
}

/** Lathe (profile = [radius, axial position]) turned around the given axis. */
function lathe(profile: [number, number][], seg: number, mat: THREE.Material, parent: THREE.Object3D, axis: 'x' | 'y' | 'z' | '-z' = 'y') {
  const g = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
  );
  if (axis === 'z') g.rotateX(Math.PI / 2);
  else if (axis === '-z') g.rotateX(-Math.PI / 2);
  else if (axis === 'x') g.rotateZ(-Math.PI / 2);
  return mesh(g, mat, parent);
}

function alignY(m: THREE.Object3D, dir: THREE.Vector3) {
  m.quaternion.setFromUnitVectors(V3(0, 1, 0), dir.clone().normalize());
}
function alignZ(m: THREE.Object3D, dir: THREE.Vector3) {
  m.quaternion.setFromUnitVectors(V3(0, 0, 1), dir.clone().normalize());
}

class Helix extends THREE.Curve<THREE.Vector3> {
  constructor(
    private r: number,
    private z0: number,
    private z1: number,
    private turns: number,
  ) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const a = t * this.turns * Math.PI * 2;
    return target.set(Math.cos(a) * this.r, Math.sin(a) * this.r, this.z0 + (this.z1 - this.z0) * t);
  }
}

const M = {
  steel: () => new THREE.MeshStandardMaterial({ color: 0xa4aab2, metalness: 0.92, roughness: 0.26 }),
  darkSteel: () => new THREE.MeshStandardMaterial({ color: 0x4a4f56, metalness: 0.85, roughness: 0.38 }),
  brass: () => new THREE.MeshStandardMaterial({ color: 0xcf9c48, metalness: 0.95, roughness: 0.24 }),
  copper: () => new THREE.MeshStandardMaterial({ color: 0xc66d38, metalness: 0.95, roughness: 0.28 }),
  black: () => new THREE.MeshStandardMaterial({ color: 0x161719, roughness: 0.55 }),
  plastic: (c: number, r = 0.42) => new THREE.MeshStandardMaterial({ color: c, roughness: r }),
  rubber: (rx: number, ry: number, c = 0xffffff) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: 0.88, map: gripTex(rx, ry), bumpMap: gripTex(rx, ry), bumpScale: 0.5 }),
};

// =================================================================== MIG torch
export function buildTorch(): ToolModel {
  const g = new THREE.Group();
  const rubber = M.rubber(10, 2);
  const black = M.black();
  const steel = M.steel();
  const brass = M.brass();
  const brassDS = M.brass();
  brassDS.side = THREE.DoubleSide;
  const copper = M.copper();
  const red = M.plastic(0xc81e1e, 0.45);

  // ergonomic ribbed handle along +Z (towards the cable)
  const prof: [number, number][] = [
    [0, -0.064],
    [0.0148, -0.064],
    [0.0162, -0.056],
    [0.017, -0.042],
    [0.0178, -0.026],
    [0.0186, -0.008],
  ];
  for (let k = 0; k < 10; k++) {
    const z = -0.002 + k * 0.0075;
    prof.push([0.0195, z], [0.0184, z + 0.0037]);
  }
  prof.push([0.0182, 0.078], [0.0172, 0.094], [0.0158, 0.104], [0.0138, 0.112], [0, 0.112]);
  lathe(prof, 28, rubber, g, 'z');
  // front collar
  lathe(
    [
      [0, -0.074],
      [0.0118, -0.074],
      [0.0152, -0.068],
      [0.0156, -0.06],
      [0, -0.06],
    ],
    24,
    steel,
    g,
    'z',
  );
  // trigger
  const trig = rbox(0.0085, 0.026, 0.012, 0.003, red, g, 0, -0.026, -0.036);
  trig.rotation.x = 0.35;
  rbox(0.0105, 0.006, 0.03, 0.002, black, g, 0, -0.018, -0.03);

  // swan neck with insulating sleeve
  const pts = [V3(0, 0, -0.07), V3(0, -0.004, -0.112), V3(0, -0.03, -0.155), V3(0, -0.066, -0.181)];
  const curve = new THREE.CatmullRomCurve3(pts);
  mesh(new THREE.TubeGeometry(curve, 26, 0.0082, 12), steel, g);
  const sleeve = Array.from({ length: 9 }, (_, i) => curve.getPoint((i / 8) * 0.42));
  mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sleeve), 14, 0.0101, 12), black, g);

  const end = pts[3].clone();
  const dir = pts[3].clone().sub(pts[2]).normalize();
  const ring = mesh(new THREE.CylinderGeometry(0.0104, 0.0104, 0.008, 18), black, g);
  ring.position.copy(end).addScaledVector(dir, 0.002);
  alignY(ring, dir);
  const nozzle = mesh(new THREE.CylinderGeometry(0.0084, 0.0112, 0.048, 24, 1, true), brassDS, g);
  nozzle.position.copy(end).addScaledVector(dir, 0.028);
  alignY(nozzle, dir.clone().negate());
  const lip = mesh(new THREE.TorusGeometry(0.0084, 0.0011, 6, 24), brass, g);
  lip.position.copy(end).addScaledVector(dir, 0.052);
  alignZ(lip, dir);
  const diffuser = mesh(new THREE.CylinderGeometry(0.0058, 0.0058, 0.04, 14), copper, g);
  diffuser.position.copy(end).addScaledVector(dir, 0.026);
  alignY(diffuser, dir);
  const ctip = mesh(new THREE.CylinderGeometry(0.0021, 0.0031, 0.012, 10), copper, g);
  ctip.position.copy(end).addScaledVector(dir, 0.052);
  alignY(ctip, dir);
  const wire = mesh(new THREE.CylinderGeometry(0.00055, 0.00055, 0.012, 6), steel, g);
  wire.position.copy(end).addScaledVector(dir, 0.062);
  alignY(wire, dir);
  const tip = end.clone().addScaledVector(dir, 0.068);

  // strain relief: rubber boot + steel spring
  lathe(
    [
      [0, 0.106],
      [0.0112, 0.106],
      [0.0104, 0.13],
      [0.0092, 0.155],
      [0.0082, 0.17],
      [0, 0.17],
    ],
    20,
    black,
    g,
    'z',
  );
  mesh(new THREE.TubeGeometry(new Helix(0.0118, 0.108, 0.166, 9), 180, 0.0013, 6), steel, g);

  return finish({
    kind: 'torch',
    name: 'Зварювальний пальник',
    group: g,
    grip: V3(0, -0.006, -0.028),
    tip,
    holdQuat: q(-0.36, 0, 0),
    restQuat: q(0, 0, Math.PI / 2),
    cableAnchor: V3(0, 0, 0.168),
    cableDir: V3(0, 0, 1),
  });
}

// =================================================================== hand saw
export function buildSaw(): ToolModel {
  const T = tex();
  const g = new THREE.Group();
  const bladeMat = new THREE.MeshStandardMaterial({ map: T.blade, metalness: 0.82, roughness: 0.32 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0x8f969f, metalness: 0.9, roughness: 0.35 });
  const handleMat = M.plastic(0xe8561c, 0.4);
  const softMat = M.rubber(14, 14);
  const brass = M.brass();
  const dark = M.black();

  const L = 0.45;
  const s = new THREE.Shape();
  s.moveTo(0, -0.06);
  let up = false;
  for (let x = 0.0045; x < L; x += 0.0045) {
    s.lineTo(x, up ? -0.06 : -0.0553);
    up = !up;
  }
  s.lineTo(L, -0.06);
  s.lineTo(L, -0.008);
  s.lineTo(0, 0.056);
  s.lineTo(0, -0.06);
  const hang = new THREE.Path();
  hang.absarc(0.43, -0.034, 0.0045, 0, Math.PI * 2, true);
  s.holes.push(hang);
  const bladeGeo = new THREE.ExtrudeGeometry(s, { depth: 0.0009, bevelEnabled: false, curveSegments: 10 });
  bladeGeo.rotateY(Math.PI / 2);
  bladeGeo.translate(-0.00045, 0, -0.03);
  mesh(bladeGeo, [bladeMat, edgeMat], g);

  // D-handle
  const hs = new THREE.Shape();
  hs.moveTo(-0.012, -0.064);
  hs.lineTo(0.085, -0.074);
  hs.quadraticCurveTo(0.128, -0.03, 0.108, 0.05);
  hs.quadraticCurveTo(0.09, 0.082, 0.04, 0.08);
  hs.lineTo(-0.005, 0.072);
  hs.lineTo(-0.012, 0.03);
  hs.lineTo(-0.012, -0.064);
  const hole = new THREE.Path();
  hole.absellipse(0.055, 0.0, 0.03, 0.024, 0, Math.PI * 2, false, 0);
  hs.holes.push(hole);
  const hGeo = new THREE.ExtrudeGeometry(hs, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 3,
    curveSegments: 20,
  });
  hGeo.rotateY(-Math.PI / 2);
  hGeo.translate(0.011, 0, -0.03);
  mesh(hGeo, handleMat, g);

  // soft-grip overmold band around the finger hole (bottom → back)
  const band = new THREE.Shape();
  const cx = 0.055;
  const a0 = (-160 * Math.PI) / 180;
  const a1 = (65 * Math.PI) / 180;
  const N = 24;
  for (let i = 0; i <= N; i++) {
    const a = a0 + ((a1 - a0) * i) / N;
    const p = [cx + Math.cos(a) * 0.046, Math.sin(a) * 0.04];
    if (i === 0) band.moveTo(p[0], p[1]);
    else band.lineTo(p[0], p[1]);
  }
  for (let i = N; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / N;
    band.lineTo(cx + Math.cos(a) * 0.0315, Math.sin(a) * 0.0255);
  }
  const bGeo = new THREE.ExtrudeGeometry(band, { depth: 0.031, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2 });
  bGeo.rotateY(-Math.PI / 2);
  bGeo.translate(0.0155, 0, -0.03);
  mesh(bGeo, softMat, g);

  // brass screws (through-bolts with slots on both sides)
  for (const [yy, zz] of [
    [0.03, -0.02],
    [-0.035, -0.02],
    [0.0, -0.034],
  ]) {
    const sc = mesh(new THREE.CylinderGeometry(0.0056, 0.0056, 0.0305, 16), brass, g, 0, yy, zz);
    sc.rotation.z = Math.PI / 2;
    for (const sx of [-1, 1]) {
      const slot = mesh(new THREE.BoxGeometry(0.0008, 0.0075, 0.0012), dark, g, sx * 0.0153, yy, zz);
      slot.rotation.x = 0.6;
    }
  }

  return finish({
    kind: 'saw',
    name: 'Ножівка по дереву',
    group: g,
    grip: V3(0, -0.035, 0.03),
    tip: V3(0, -0.06, -0.23),
    holdQuat: new THREE.Quaternion(),
    restQuat: q(0, 0, Math.PI / 2),
  });
}

// =================================================================== angle grinder
export function buildGrinder(): ToolModel {
  const T = tex();
  const g = new THREE.Group();
  const yellow = M.plastic(0xf2c014, 0.4);
  const rubber = M.rubber(26, 6);
  const black = M.black();
  const cast = new THREE.MeshStandardMaterial({ color: 0x3e4247, metalness: 0.6, roughness: 0.42 });
  const steel = M.steel();
  const guardMat = new THREE.MeshStandardMaterial({ color: 0xaab0b8, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide });
  const discMat = new THREE.MeshStandardMaterial({ map: T.disc, roughness: 0.85 });
  const abrasive = M.plastic(0x4b443d, 0.95);
  const vent = M.plastic(0x0c0c0d, 0.8);

  // ---- motor housing (lathe along +Z): yellow front, rubber grip band, yellow rear cap
  lathe(
    [
      [0, -0.034],
      [0.03, -0.034],
      [0.0345, -0.028],
      [0.036, -0.015],
      [0.0365, 0.02],
      [0.0362, 0.075],
      [0.0355, 0.092],
      [0, 0.092],
    ],
    40,
    yellow,
    g,
    'z',
  );
  lathe(
    [
      [0, 0.0915],
      [0.0358, 0.0915],
      [0.0338, 0.12],
      [0.0322, 0.15],
      [0.0326, 0.175],
      [0.0334, 0.1885],
      [0, 0.1885],
    ],
    40,
    rubber,
    g,
    'z',
  );
  lathe(
    [
      [0, 0.188],
      [0.0332, 0.188],
      [0.0324, 0.2],
      [0.0302, 0.21],
      [0.0264, 0.218],
      [0.018, 0.2225],
      [0, 0.223],
    ],
    40,
    yellow,
    g,
    'z',
  );
  // vents (rear + front)
  const addVents = (n: number, rad: number, z: number, len: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const v = mesh(new THREE.BoxGeometry(0.0042, 0.0022, len), vent, g, Math.cos(a) * rad, Math.sin(a) * rad, z);
      v.rotation.z = a + Math.PI / 2;
    }
  };
  addVents(12, 0.0306, 0.203, 0.012);
  addVents(10, 0.0359, -0.016, 0.012);
  // slide switch on top
  rbox(0.017, 0.006, 0.072, 0.0025, black, g, 0, 0.0362, 0.035);
  rbox(0.013, 0.008, 0.017, 0.003, yellow, g, 0, 0.0405, 0.018);
  // brand labels (curved, both sides)
  for (const side of [1, -1]) {
    const thetaStart = side > 0 ? Math.PI / 2 - 0.38 : (3 * Math.PI) / 2 - 0.38;
    const lg = new THREE.CylinderGeometry(0.0368, 0.0368, 0.086, 20, 1, true, thetaStart, 0.76);
    lg.rotateX(Math.PI / 2);
    const lm = new THREE.MeshStandardMaterial({ map: side > 0 ? T.labelR : T.labelL, roughness: 0.5 });
    mesh(lg, lm, g, 0, 0, 0.042);
  }

  // ---- gear head (die-cast)
  rbox(0.072, 0.06, 0.074, 0.012, cast, g, 0, -0.003, -0.068);
  mesh(new THREE.CylinderGeometry(0.0172, 0.0185, 0.018, 24), cast, g, 0, -0.036, -0.075);
  mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.008, 14), black, g, 0, 0.03, -0.075);
  for (const sx of [-1, 1]) {
    const boss = mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.006, 16), cast, g, sx * 0.0385, -0.002, -0.068);
    boss.rotation.z = Math.PI / 2;
  }
  // side handle (screwed into +X)
  const sh: [number, number][] = [
    [0, 0.038],
    [0.0065, 0.038],
    [0.0065, 0.05],
    [0.0158, 0.051],
    [0.0158, 0.056],
    [0.0128, 0.058],
  ];
  for (let k = 0; k < 7; k++) {
    const y = 0.064 + k * 0.01;
    sh.push([0.0146, y], [0.0134, y + 0.005]);
  }
  sh.push([0.0138, 0.135], [0.0122, 0.142], [0.0075, 0.146], [0, 0.147]);
  const handle = lathe(sh, 24, black, g, 'x');
  handle.position.set(0, -0.002, -0.068);

  // ---- guard (back half) with rolled rim, top cap and clamp band
  mesh(new THREE.CylinderGeometry(0.069, 0.069, 0.017, 40, 1, true, -Math.PI / 2, Math.PI), guardMat, g, 0, -0.0445, -0.075);
  const capGeo = new THREE.CircleGeometry(0.069, 40, Math.PI, Math.PI);
  capGeo.rotateX(-Math.PI / 2);
  mesh(capGeo, guardMat, g, 0, -0.036, -0.075);
  const rim = mesh(new THREE.TorusGeometry(0.069, 0.0022, 6, 40, Math.PI), guardMat, g, 0, -0.053, -0.075);
  rim.rotation.x = Math.PI / 2;
  const clampRing = mesh(new THREE.TorusGeometry(0.0192, 0.0024, 6, 24), steel, g, 0, -0.04, -0.075);
  clampRing.rotation.x = Math.PI / 2;
  rbox(0.008, 0.006, 0.022, 0.002, steel, g, 0.0, -0.04, -0.05);

  // ---- disc (spinner): labelled faces, abrasive rim, flange nut
  const spinner = new THREE.Group();
  spinner.position.set(0, -0.049, -0.075);
  g.add(spinner);
  const top = new THREE.CircleGeometry(0.0625, 56);
  top.rotateX(-Math.PI / 2);
  mesh(top, discMat, spinner, 0, 0.0009, 0);
  const bottom = new THREE.CircleGeometry(0.0625, 56);
  const buv = bottom.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < buv.count; i++) buv.setX(i, 1 - buv.getX(i));
  bottom.rotateX(Math.PI / 2);
  mesh(bottom, discMat, spinner, 0, -0.0009, 0);
  mesh(new THREE.CylinderGeometry(0.0625, 0.0625, 0.0018, 56, 1, true), abrasive, spinner);
  mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.0045, 6), steel, spinner, 0, -0.0034, 0);
  for (const sx of [-1, 1]) mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.0012, 8), vent, spinner, sx * 0.0072, -0.0057, 0);

  // ---- cord with strain relief
  const sr: [number, number][] = [[0, 0.22]];
  for (let k = 0; k < 6; k++) {
    const z = 0.222 + k * 0.007;
    sr.push([0.0095 - k * 0.0006, z], [0.0082 - k * 0.0006, z + 0.0035]);
  }
  sr.push([0.0052, 0.268], [0, 0.268]);
  lathe(sr, 16, black, g, 'z');
  const cord = new THREE.CatmullRomCurve3([V3(0, 0, 0.265), V3(0, -0.006, 0.31), V3(0.006, -0.03, 0.36), V3(0.012, -0.06, 0.39)]);
  mesh(new THREE.TubeGeometry(cord, 20, 0.0046, 8), black, g);

  const holdQuat = q(0, 0, Math.PI / 2);
  const discCenter = V3(0, -0.049, -0.075);
  const tip = discCenter.clone().add(V3(0, -0.0625, 0).applyQuaternion(holdQuat.clone().invert()));

  return finish({
    kind: 'grinder',
    name: 'Болгарка',
    group: g,
    grip: V3(0, 0, 0.135),
    tip,
    holdQuat,
    restQuat: new THREE.Quaternion(),
    spinner,
  });
}

// =================================================================== claw hammer
export function buildHammer(): ToolModel {
  const g = new THREE.Group();
  const fibre = M.plastic(0xf2c014, 0.35);
  const rubber = M.rubber(3, 8);
  const black = M.black();
  const forged = new THREE.MeshStandardMaterial({ color: 0x5c6168, metalness: 0.85, roughness: 0.42 });
  const polished = new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 1, roughness: 0.16 });

  // handle: fibreglass core, rubber overmold, end cap
  rbox(0.021, 0.3, 0.015, 0.006, fibre, g, 0, 0.01, 0);
  rbox(0.027, 0.14, 0.0205, 0.0095, rubber, g, 0, -0.085, 0);
  rbox(0.029, 0.012, 0.023, 0.005, black, g, 0, -0.158, 0);
  rbox(0.025, 0.012, 0.019, 0.004, black, g, 0, -0.012, 0);

  // head: eye block
  rbox(0.027, 0.036, 0.032, 0.005, forged, g, 0, 0.158, 0.0);
  // neck + polished striking face (lathe towards −Z)
  const face = lathe(
    [
      [0, 0.012],
      [0.0122, 0.012],
      [0.0108, 0.026],
      [0.0122, 0.036],
      [0.0152, 0.048],
      [0.0156, 0.054],
      [0.0146, 0.0585],
      [0, 0.0586],
    ],
    28,
    forged,
    g,
    '-z',
  );
  face.position.set(0, 0.158, 0);
  const strike = mesh(new THREE.CircleGeometry(0.0146, 28), polished, g, 0, 0.158, -0.0587);
  strike.rotation.y = Math.PI;

  // split claw (two curved prongs)
  const claw = new THREE.Shape();
  claw.moveTo(0.012, 0.1735);
  claw.quadraticCurveTo(0.044, 0.1725, 0.063, 0.142);
  claw.lineTo(0.0605, 0.1385);
  claw.quadraticCurveTo(0.04, 0.1555, 0.012, 0.149);
  claw.lineTo(0.012, 0.1735);
  for (const sx of [-1, 1]) {
    const cg = new THREE.ExtrudeGeometry(claw, { depth: 0.0092, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 1 });
    cg.rotateY(-Math.PI / 2);
    mesh(cg, forged, g, sx > 0 ? 0.0112 : -0.002, 0, 0);
  }
  rbox(0.024, 0.026, 0.02, 0.004, forged, g, 0, 0.16, 0.022);

  return finish({
    kind: 'hammer',
    name: 'Молоток',
    group: g,
    grip: V3(0, -0.08, 0),
    tip: V3(0, 0.158, -0.058),
    holdQuat: q(-1.15, 0, 0),
    restQuat: q(0, 0, Math.PI / 2),
  });
}
