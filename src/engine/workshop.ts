import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeStatic } from './merge';
import {
  woodTexture,
  pegboardTexture,
  concreteTexture,
  wallTexture,
  sidingTexture,
  doorTexture,
  frostedPanelTexture,
  createWelderPanel,
  labelTexture,
} from './textures';
import { rng } from './utils';

export const BENCH_TOP = 0.92;
export const BENCH = { x0: -0.92, x1: 0.92, z0: -0.74, z1: 0.0 };

export type Axis = 'x' | 'y' | 'z';

/** Remap box UVs to world units so textures keep a constant density and grain direction. */
export function applyBoxUV(
  g: THREE.BufferGeometry,
  grain: Axis,
  scaleU: number,
  scaleV: number,
  offsetU = 0,
  offsetV = 0,
) {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nor = g.attributes.normal as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const axes: Axis[] = ['x', 'y', 'z'];
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    const nAxis: Axis = nx > ny && nx > nz ? 'x' : ny > nz ? 'y' : 'z';
    const inFace = axes.filter((a) => a !== nAxis);
    let u: number;
    let v: number;
    if (inFace.includes(grain)) {
      const other = inFace.find((a) => a !== grain)!;
      u = (p[grain] + offsetU) / scaleU;
      v = (p[other] + offsetV) / scaleV;
    } else {
      u = (p[inFace[0]] + offsetV) / (scaleV * 0.35);
      v = (p[inFace[1]] + offsetV) / (scaleV * 0.35);
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

export interface WorkshopInfo {
  staticBoxes: THREE.Box3[];
  welderSocket: THREE.Vector3;
  welderPanel: { draw: (amps: number, active: boolean) => void };
  groundClampPoint: THREE.Vector3;
  fluorescent: THREE.Mesh;
}

export function buildWorkshop(scene: THREE.Scene): WorkshopInfo {
  RectAreaLightUniformsLib.init();
  const R = rng(1234);

  // ---------- Materials ----------
  // warm golden pine, like the photo
  const topTex = woodTexture({ base: [224, 170, 104], strips: 8, seed: 3, knots: 1 });
  const lumberTex = woodTexture({ base: [228, 174, 106], strips: 1, seed: 9, w: 1024, h: 256, knots: 1 });
  const lumberTex2 = woodTexture({ base: [214, 160, 96], strips: 1, seed: 19, w: 1024, h: 256, knots: 1 });
  const plyTex = woodTexture({ base: [204, 160, 108], strips: 3, seed: 29, contrast: 0.6 });

  const matTop = new THREE.MeshStandardMaterial({ map: topTex, bumpMap: topTex, bumpScale: 0.35, roughness: 0.55, metalness: 0 });
  const matLumber = new THREE.MeshStandardMaterial({ map: lumberTex, bumpMap: lumberTex, bumpScale: 0.4, roughness: 0.72 });
  const matLumber2 = new THREE.MeshStandardMaterial({ map: lumberTex2, bumpMap: lumberTex2, bumpScale: 0.4, roughness: 0.75 });
  const matPly = new THREE.MeshStandardMaterial({ map: plyTex, roughness: 0.8 });
  const pegTex = pegboardTexture();
  const matPeg = new THREE.MeshStandardMaterial({ map: pegTex, bumpMap: pegTex, bumpScale: 2.5, color: 0xc2c6cb, roughness: 0.5, metalness: 0.45 });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.9, roughness: 0.3 });
  const matDarkSteel = new THREE.MeshStandardMaterial({ color: 0x3b3e44, metalness: 0.8, roughness: 0.45 });
  const matBlack = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.6 });
  const matBlue = new THREE.MeshStandardMaterial({ color: 0x1f5fd1, roughness: 0.45 });
  const matYellow = new THREE.MeshStandardMaterial({ color: 0xf2c014, roughness: 0.45 });
  const matRed = new THREE.MeshStandardMaterial({ color: 0xc61b1b, roughness: 0.45 });
  const matWhite = new THREE.MeshStandardMaterial({ color: 0xf3f3f0, roughness: 0.85 });

  const scaleFor = (g: THREE.BoxGeometry, w: number, h: number, d: number, tex: 'top' | 'lumber') => {
    const grain: Axis = w >= h && w >= d ? 'x' : h >= d ? 'y' : 'z';
    if (tex === 'top') applyBoxUV(g, grain, 1.0, 0.5, R() * 2, R());
    else applyBoxUV(g, grain, 1.3, 0.32, R() * 3, R() * 0.3);
  };

  const add = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    o: { cast?: boolean; receive?: boolean; rx?: number; ry?: number; rz?: number; parent?: THREE.Object3D } = {},
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    m.castShadow = o.cast ?? true;
    m.receiveShadow = o.receive ?? true;
    (o.parent ?? scene).add(m);
    return m;
  };

  const board = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material = matLumber,
    o: { cast?: boolean; receive?: boolean; rx?: number; ry?: number; rz?: number; parent?: THREE.Object3D } = {},
  ) => {
    // slightly rounded edges catch the light like real sanded lumber
    const g = new RoundedBoxGeometry(w, h, d, 1, Math.min(0.003, Math.min(w, h, d) * 0.25));
    scaleFor(g, w, h, d, mat === matTop ? 'top' : 'lumber');
    return add(g, mat, x, y, z, o);
  };

  // ---------- Room ----------
  const floorTex = concreteTexture();
  floorTex.repeat.set(5, 5);
  const floor = add(
    new THREE.PlaneGeometry(9, 9),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0.05 }),
    0.5,
    0,
    1.2,
    { rx: -Math.PI / 2, cast: false },
  );
  floor.receiveShadow = true;

  const wallTex = wallTexture();
  wallTex.repeat.set(4, 2);
  const matWall = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.92 });
  add(new THREE.PlaneGeometry(6, 2.8), matWall, 0.8, 1.4, -0.8, { cast: false });
  const sidTex = sidingTexture();
  sidTex.repeat.set(2, 3);
  add(new THREE.PlaneGeometry(5, 2.8), new THREE.MeshStandardMaterial({ map: sidTex, roughness: 0.85 }), -1.12, 1.4, 1.7, {
    ry: Math.PI / 2,
    cast: false,
  });
  add(new THREE.PlaneGeometry(5, 2.8), matWall, 3.2, 1.4, 1.7, { ry: -Math.PI / 2, cast: false });
  add(new THREE.PlaneGeometry(6, 5), new THREE.MeshStandardMaterial({ color: 0xe9e7e1, roughness: 0.95 }), 0.8, 2.8, 1.7, {
    rx: Math.PI / 2,
    cast: false,
  });
  // baseboard trim
  board(4.4, 0.08, 0.015, 1.0, 0.04, -0.79, matWhite, { cast: false });

  // ---------- Workbench ----------
  const top = board(1.84, 0.05, 0.74, 0, BENCH_TOP - 0.025, -0.37, matTop);
  top.castShadow = true;

  // legs (doubled 2x4)
  for (const sx of [-1, 1]) {
    board(0.078, BENCH_TOP - 0.05, 0.09, sx * 0.862, (BENCH_TOP - 0.05) / 2, -0.055);
    board(0.078, 2.16, 0.09, sx * 0.862, 1.08, -0.715);
  }
  // aprons
  board(1.84, 0.09, 0.038, 0, BENCH_TOP - 0.095, -0.019);
  board(1.84, 0.09, 0.038, 0, BENCH_TOP - 0.095, -0.72);
  for (const sx of [-1, 1]) board(0.038, 0.09, 0.62, sx * 0.88, BENCH_TOP - 0.095, -0.38);
  // lower cabinet frame + frosted panel
  board(1.64, 0.07, 0.038, 0, 0.785, -0.045, matLumber2);
  board(1.64, 0.08, 0.038, 0, 0.305, -0.045, matLumber2);
  for (const sx of [-1, 1]) board(0.06, 0.55, 0.038, sx * 0.79, 0.545, -0.045, matLumber2);
  const panelMat = new THREE.MeshPhysicalMaterial({
    map: frostedPanelTexture(),
    roughness: 0.35,
    metalness: 0.05,
    clearcoat: 0.6,
    clearcoatRoughness: 0.3,
  });
  add(new THREE.BoxGeometry(1.52, 0.42, 0.01), panelMat, 0, 0.545, -0.06);
  // lower shelf + stretchers
  board(1.7, 0.02, 0.64, 0, 0.13, -0.38, matPly);
  board(1.7, 0.07, 0.038, 0, 0.09, -0.06);
  board(1.7, 0.07, 0.038, 0, 0.09, -0.7);
  // under-shelf stuff
  add(new THREE.BoxGeometry(0.4, 0.22, 0.34), matBlack, -0.5, 0.25, -0.4);
  add(new THREE.CylinderGeometry(0.15, 0.15, 0.3, 24), matYellow, 0.5, 0.29, -0.42);

  // pegboard + frame
  add(new THREE.BoxGeometry(1.66, 0.8, 0.008), matPeg, 0, 1.38, -0.765);
  board(1.66, 0.04, 0.03, 0, 1.79, -0.76, matLumber2);
  board(1.66, 0.05, 0.03, 0, 0.975, -0.755, matLumber2);
  board(0.03, 0.84, 0.03, -0.81, 1.38, -0.75, matLumber2);
  board(0.03, 0.84, 0.03, 0.81, 1.38, -0.75, matLumber2);

  // canopy: sloped "roof" board with a front fascia and diagonal side braces (as in the photo)
  const roof = board(1.98, 0.028, 0.56, 0, 2.15, -0.53);
  roof.rotation.x = 0.17;
  const fascia = board(1.98, 0.15, 0.032, 0, 2.06, -0.255, matLumber2);
  fascia.rotation.x = 0.17;
  for (const sx of [-1, 1]) {
    // diagonal 2x4 brace from the back post up to the front of the roof
    const brace = board(0.06, 0.53, 0.075, sx * 0.875, 1.9, -0.5, matLumber2);
    brace.rotation.x = -0.86;
    // short horizontal rail under the roof edge
    board(0.05, 0.075, 0.5, sx * 0.9, 2.08, -0.52, matLumber);
  }
  // left side board of the upper frame
  board(0.03, 1.1, 0.12, -0.915, 1.56, -0.7, matLumber);
  // LED strip + light under canopy
  add(
    new THREE.BoxGeometry(1.7, 0.012, 0.025),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.0, 2.6) }),
    0,
    2.13,
    -0.42,
    { cast: false, receive: false },
  );
  const rect = new THREE.RectAreaLight(0xfff0d8, 5, 1.7, 0.12);
  rect.position.set(0, 2.12, -0.43);
  rect.lookAt(0, 0.9, -0.62);
  scene.add(rect);


  // blue bins rail
  board(1.6, 0.03, 0.03, 0, 1.0, -0.745, matLumber2);
  const binGeo = new THREE.BoxGeometry(0.105, 0.075, 0.11);
  const binInner = new THREE.MeshStandardMaterial({ color: 0x0c2b66, roughness: 0.6 });
  const matLabel = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.9 });
  for (let i = 0; i < 13; i++) {
    const x = -0.72 + i * 0.12;
    add(binGeo, matBlue, x, 1.045, -0.7);
    add(new THREE.BoxGeometry(0.088, 0.01, 0.09), binInner, x, 1.079, -0.7, { cast: false });
    add(new THREE.BoxGeometry(0.06, 0.03, 0.004), matLabel, x, 1.04, -0.643, { cast: false });
  }

  // paper towel holder
  board(0.03, 0.08, 0.1, -0.64, 1.71, -0.71, matLumber2);
  board(0.03, 0.08, 0.1, -0.33, 1.71, -0.71, matLumber2);
  add(new THREE.CylinderGeometry(0.055, 0.055, 0.27, 28), matWhite, -0.485, 1.705, -0.69, { rz: Math.PI / 2 });

  // ---------- Pegboard tools ----------
  const pegZ = -0.752;
  const pegGroup = new THREE.Group();
  scene.add(pegGroup);
  // ---- detailed pegboard tools (geometries are shared between all copies)
  const colorMats = new Map<number, THREE.MeshStandardMaterial>();
  const plastic = (c: number) => {
    let m = colorMats.get(c);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.38 });
      colorMats.set(c, m);
    }
    return m;
  };
  const hookCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, -0.004),
    new THREE.Vector3(0, 0, 0.03),
    new THREE.Vector3(0, 0.004, 0.042),
    new THREE.Vector3(0, 0.013, 0.046),
  ]);
  const hookGeo = new THREE.TubeGeometry(hookCurve, 12, 0.0022, 6);
  const hook = (x: number, y: number) => add(hookGeo, matSteel, x, y, pegZ, { parent: pegGroup, cast: false });

  // combination pliers (local: jaws +Y, handles −Y)
  const jawShape = new THREE.Shape();
  jawShape.moveTo(-0.0115, -0.004);
  jawShape.lineTo(-0.0095, 0.028);
  jawShape.quadraticCurveTo(-0.006, 0.05, -0.0028, 0.056);
  jawShape.lineTo(0.0028, 0.056);
  jawShape.quadraticCurveTo(0.006, 0.05, 0.0095, 0.028);
  jawShape.lineTo(0.0115, -0.004);
  jawShape.lineTo(-0.0115, -0.004);
  const jawGeo = new THREE.ExtrudeGeometry(jawShape, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 1 });
  jawGeo.translate(0, 0, -0.004);
  const handlePath = (s: number) =>
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.004, -0.006, 0),
      new THREE.Vector3(s * 0.011, -0.03, 0),
      new THREE.Vector3(s * 0.017, -0.07, 0),
      new THREE.Vector3(s * 0.02, -0.118, 0),
    ]);
  const shankGeo = [-1, 1].map((s) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(handlePath(s).getPoints(20).slice(0, 7)), 8, 0.0042, 8));
  const gripGeo = [-1, 1].map((s) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(handlePath(s).getPoints(20).slice(5)), 18, 0.0062, 10));
  const gripEnd = new THREE.SphereGeometry(0.0062, 10, 8);
  const pivotGeo = new THREE.CylinderGeometry(0.0072, 0.0072, 0.0112, 16).rotateX(Math.PI / 2);
  const slitGeo = new THREE.BoxGeometry(0.0007, 0.03, 0.0102);
  const pliers = (x: number, y: number, color: number, scale = 1, rot = 0) => {
    const g = new THREE.Group();
    const pm = plastic(color);
    g.add(new THREE.Mesh(jawGeo, matDarkSteel));
    const slit = new THREE.Mesh(slitGeo, matBlack);
    slit.position.y = 0.04;
    g.add(slit);
    g.add(new THREE.Mesh(pivotGeo, matSteel));
    for (let i = 0; i < 2; i++) {
      g.add(new THREE.Mesh(shankGeo[i], matDarkSteel));
      g.add(new THREE.Mesh(gripGeo[i], pm));
      const e = new THREE.Mesh(gripEnd, pm);
      e.position.set((i ? 1 : -1) * 0.02, -0.118, 0);
      g.add(e);
    }
    g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
    g.position.set(x, y, pegZ + 0.012);
    g.rotation.z = Math.PI + rot;
    g.scale.setScalar(scale);
    pegGroup.add(g);
    hook(x, y + 0.02);
  };

  // screwdriver: lathe handle (soft-grip look), ferrule, shaft, tip
  const sdHandle = new THREE.LatheGeometry(
    [
      [0, -0.046],
      [0.0055, -0.046],
      [0.0072, -0.04],
      [0.0112, -0.03],
      [0.0126, -0.018],
      [0.0122, 0.0],
      [0.0128, 0.02],
      [0.0124, 0.034],
      [0.0108, 0.042],
      [0.006, 0.046],
      [0, 0.0465],
    ].map(([r, yy]) => new THREE.Vector2(r, yy)),
    8,
  );
  const sdRing = new THREE.CylinderGeometry(0.0129, 0.0129, 0.008, 8);
  const sdFerrule = new THREE.CylinderGeometry(0.0045, 0.0058, 0.008, 10);
  const screwdriver = (x: number, y: number, color: number, len = 0.1) => {
    const z = pegZ + 0.025;
    add(sdHandle, plastic(color), x, y, z, { parent: pegGroup });
    add(sdRing, matBlack, x, y + 0.006, z, { parent: pegGroup });
    add(sdFerrule, matSteel, x, y - 0.049, z, { parent: pegGroup });
    add(new THREE.CylinderGeometry(0.0031, 0.0031, len, 8), matSteel, x, y - 0.052 - len / 2, z, { parent: pegGroup });
    add(new THREE.BoxGeometry(0.0062, 0.008, 0.0012), matSteel, x, y - 0.052 - len - 0.003, z, { parent: pegGroup });
  };

  // combination wrench (open end up, box end down), modelled at 0.15 m and scaled
  const wrOpen = new THREE.Shape();
  const ro = 0.0125;
  const ri = 0.0062;
  wrOpen.absarc(0, 0, ro, Math.PI / 2 + 0.55, Math.PI / 2 - 0.55 + Math.PI * 2, false);
  wrOpen.lineTo(Math.cos(Math.PI / 2 - 0.55) * ri * 0.9, Math.sin(Math.PI / 2 - 0.55) * ri);
  wrOpen.absarc(0, 0, ri, Math.PI / 2 - 0.55, Math.PI / 2 + 0.55 - Math.PI * 2, true);
  const wrOpenGeo = new THREE.ExtrudeGeometry(wrOpen, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 1, curveSegments: 16 });
  const wrBox = new THREE.Shape();
  wrBox.absarc(0, 0, 0.0115, 0, Math.PI * 2, false);
  const wrHole = new THREE.Path();
  wrHole.absarc(0, 0, 0.0066, 0, Math.PI * 2, true);
  wrBox.holes.push(wrHole);
  const wrBoxGeo = new THREE.ExtrudeGeometry(wrBox, { depth: 0.005, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 1, curveSegments: 18 });
  const wrShank = new THREE.Shape();
  wrShank.moveTo(-0.0052, -0.122);
  wrShank.lineTo(0.0052, -0.122);
  wrShank.lineTo(0.0042, -0.012);
  wrShank.lineTo(-0.0042, -0.012);
  wrShank.lineTo(-0.0052, -0.122);
  const wrShankGeo = new THREE.ExtrudeGeometry(wrShank, { depth: 0.0036, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 1 });
  const wrench = (x: number, y: number, len: number) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(wrOpenGeo, matSteel));
    const bx = new THREE.Mesh(wrBoxGeo, matSteel);
    bx.position.y = -0.134;
    g.add(bx);
    g.add(new THREE.Mesh(wrShankGeo, matSteel));
    g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
    g.scale.setScalar(len / 0.15);
    g.position.set(x, y, pegZ + 0.004);
    pegGroup.add(g);
  };
  const tape = (x: number, y: number, color: number, r: number, w: number) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: color === 0xc8c8c8 ? 0.35 : 0.6, metalness: color === 0xc8c8c8 ? 0.6 : 0 });
    add(new THREE.CylinderGeometry(r, r, w, 24), m, x, y, pegZ + 0.035, { rx: Math.PI / 2, parent: pegGroup });
    add(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.002, 20), new THREE.MeshStandardMaterial({ color: 0x8b6a3e }), x, y, pegZ + 0.035, {
      rx: Math.PI / 2,
      parent: pegGroup,
      cast: false,
    });
  };

  // left section
  const pColors = [0xd52b1e, 0xf2c014, 0x1f5fd1, 0xff7a1a, 0xd52b1e, 0x2a2a2a, 0xf2c014];
  pColors.forEach((c, i) => pliers(-0.74 + i * 0.055, 1.52 - (i % 2) * 0.03, c, 1, (R() - 0.5) * 0.15));
  const sColors = [0xf2c014, 0xd52b1e, 0x1f5fd1, 0x2a2a2a, 0xf2c014, 0xd52b1e, 0x3ad16b];
  sColors.forEach((c, i) => screwdriver(-0.74 + i * 0.045, 1.27, c, 0.06 + R() * 0.07));
  // yellow tape measure + utility knife
  add(new THREE.BoxGeometry(0.07, 0.07, 0.04), matYellow, -0.42, 1.16, pegZ + 0.025, { parent: pegGroup });
  add(new THREE.BoxGeometry(0.05, 0.05, 0.042), matBlack, -0.42, 1.16, pegZ + 0.026, { parent: pegGroup });
  add(new THREE.BoxGeometry(0.11, 0.025, 0.015), matYellow, -0.7, 1.08, pegZ + 0.012, { parent: pegGroup });

  // middle: tape rolls on rod, wrenches
  add(new THREE.CylinderGeometry(0.004, 0.004, 0.55, 8), matSteel, 0.0, 1.6, pegZ + 0.04, { rz: Math.PI / 2, parent: pegGroup });
  const tapes: [number, number, number][] = [
    [0x1f5fd1, 0.05, 0.05],
    [0x1f5fd1, 0.05, 0.05],
    [0xf3f3f0, 0.045, 0.045],
    [0x111111, 0.042, 0.04],
    [0xc8c8c8, 0.055, 0.05],
    [0x1f5fd1, 0.04, 0.04],
    [0xd52b1e, 0.04, 0.04],
    [0xf2c014, 0.04, 0.04],
  ];
  tapes.forEach(([c, r, w], i) => tape(-0.22 + i * 0.062, 1.6, c, r, w));
  for (let i = 0; i < 9; i++) wrench(-0.24 + i * 0.03, 1.46, 0.09 + i * 0.012);
  // red/black pliers + clamps middle-right
  for (let i = 0; i < 4; i++) pliers(0.08 + i * 0.06, 1.42, [0xd52b1e, 0x2a2a2a, 0xff7a1a, 0x1f5fd1][i], 1.15);
  // F-clamps
  for (let i = 0; i < 3; i++) {
    const x = 0.36 + i * 0.07;
    add(new THREE.BoxGeometry(0.012, 0.26, 0.012), matSteel, x, 1.4, pegZ + 0.02, { parent: pegGroup });
    add(new THREE.BoxGeometry(0.06, 0.02, 0.018), matDarkSteel, x + 0.02, 1.52, pegZ + 0.02, { parent: pegGroup });
    add(new THREE.BoxGeometry(0.05, 0.025, 0.02), new THREE.MeshStandardMaterial({ color: 0xff6a00 }), x + 0.02, 1.3, pegZ + 0.022, {
      parent: pegGroup,
    });
  }
  // right section: hammer, level, saw outline, chisels
  add(new THREE.BoxGeometry(0.026, 0.3, 0.02), new THREE.MeshStandardMaterial({ color: 0x2a2a2a }), 0.62, 1.42, pegZ + 0.02, {
    parent: pegGroup,
  });
  add(new THREE.BoxGeometry(0.11, 0.028, 0.028), matDarkSteel, 0.62, 1.575, pegZ + 0.024, { parent: pegGroup });
  add(new THREE.BoxGeometry(0.03, 0.08, 0.022), matYellow, 0.62, 1.29, pegZ + 0.02, { parent: pegGroup });
  add(new THREE.BoxGeometry(0.5, 0.045, 0.02), new THREE.MeshStandardMaterial({ color: 0x3ad16b, roughness: 0.4 }), 0.5, 1.7, pegZ + 0.012, {
    parent: pegGroup,
  });
  for (let i = 0; i < 4; i++) screwdriver(0.7 + i * 0.03, 1.25, [0xd52b1e, 0xf2c014, 0x1f5fd1, 0x2a2a2a][i], 0.05);

  // ---- denser arrangement like in the photo ----
  // second row of pliers / cutters on the left
  [0x1f5fd1, 0xd52b1e, 0xf2c014, 0x2a2a2a, 0xd52b1e, 0x1f5fd1].forEach((c, i) =>
    pliers(-0.75 + i * 0.05, 1.38 - (i % 2) * 0.02, c, 0.85, (R() - 0.5) * 0.25),
  );
  // row of red / black screwdrivers in the centre
  for (let i = 0; i < 8; i++) screwdriver(-0.21 + i * 0.03, 1.26, i % 2 ? 0x1b1b1d : 0xd52b1e, 0.07 + (i % 3) * 0.02);
  // more tape rolls (top, right of the rod)
  add(new THREE.CylinderGeometry(0.004, 0.004, 0.3, 8), matSteel, 0.42, 1.66, pegZ + 0.04, { rz: Math.PI / 2, parent: pegGroup });
  [
    [0x1f5fd1, 0.045],
    [0xc8c8c8, 0.05],
    [0xf3f3f0, 0.042],
    [0x1f5fd1, 0.04],
  ].forEach(([c, r], i) => tape(0.32 + i * 0.065, 1.66, c, r, 0.045));
  // orange heat gun
  const hg = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.45 });
  add(new THREE.BoxGeometry(0.13, 0.05, 0.05), hg, 0.24, 1.36, pegZ + 0.03, { parent: pegGroup });
  add(new THREE.BoxGeometry(0.04, 0.1, 0.04), matBlack, 0.27, 1.29, pegZ + 0.03, { parent: pegGroup });
  add(new THREE.CylinderGeometry(0.016, 0.02, 0.06, 12), matDarkSteel, 0.155, 1.36, pegZ + 0.03, { rz: Math.PI / 2, parent: pegGroup });
  // red drill (bottom right) + yellow/black tape measures
  add(new THREE.BoxGeometry(0.15, 0.055, 0.05), matRed, 0.48, 1.15, pegZ + 0.03, { parent: pegGroup });
  add(new THREE.BoxGeometry(0.045, 0.1, 0.045), matBlack, 0.5, 1.08, pegZ + 0.03, { parent: pegGroup });
  for (let i = 0; i < 3; i++) {
    add(new THREE.BoxGeometry(0.06, 0.06, 0.035), matYellow, 0.6 + i * 0.07, 1.14, pegZ + 0.022, { parent: pegGroup });
    add(new THREE.BoxGeometry(0.035, 0.035, 0.037), matBlack, 0.6 + i * 0.07, 1.14, pegZ + 0.023, { parent: pegGroup });
  }
  // vertical level on the right edge + wire cutters
  add(new THREE.BoxGeometry(0.035, 0.5, 0.02), matYellow, 0.785, 1.42, pegZ + 0.012, { parent: pegGroup });
  for (let i = 0; i < 3; i++) pliers(0.45 + i * 0.05, 1.56, [0xd52b1e, 0x2a2a2a, 0xd52b1e][i], 0.9);
  // yellow DeWalt drill on pegboard (top-left)
  const drill = (x: number, y: number, z: number, parent: THREE.Object3D, rotY = 0) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.055), matYellow);
    body.castShadow = true;
    g.add(body);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.12, 0.045), matBlack);
    grip.position.set(0.035, -0.08, 0);
    g.add(grip);
    const bat = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.045, 0.07), matBlack);
    bat.position.set(0.035, -0.16, 0);
    g.add(bat);
    const batY = new THREE.Mesh(new THREE.BoxGeometry(0.087, 0.012, 0.072), matYellow);
    batY.position.set(0.035, -0.14, 0);
    g.add(batY);
    const chuck = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.05, 12), matBlack);
    chuck.rotation.z = Math.PI / 2;
    chuck.position.set(-0.1, 0, 0);
    g.add(chuck);
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    parent.add(g);
  };
  drill(-0.66, 1.72, pegZ + 0.04, pegGroup);
  // left post: yellow tools + green hose on left wall
  drill(-0.93, 1.45, -0.6, scene, Math.PI / 2);
  drill(-0.93, 1.18, -0.6, scene, Math.PI / 2);
  add(new THREE.BoxGeometry(0.04, 0.12, 0.08), matYellow, -0.93, 0.98, -0.62);
  const hoseMat = new THREE.MeshStandardMaterial({ color: 0x2f8f3a, roughness: 0.5 });
  for (let i = 0; i < 6; i++) {
    add(new THREE.TorusGeometry(0.17 + i * 0.006, 0.009, 8, 40), hoseMat, -1.1, 1.72 - i * 0.012, -0.42 + i * 0.004, {
      ry: Math.PI / 2,
      rx: 0.05 * i,
    });
  }
  add(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 8), matSteel, -1.08, 1.9, -0.42, { rz: Math.PI / 2 });

  // bench vise at right front corner
  const viseMat = new THREE.MeshStandardMaterial({ color: 0x202226, metalness: 0.6, roughness: 0.4 });
  add(new THREE.BoxGeometry(0.12, 0.02, 0.16), viseMat, 0.8, BENCH_TOP + 0.01, -0.1);
  add(new THREE.BoxGeometry(0.11, 0.08, 0.05), viseMat, 0.8, BENCH_TOP + 0.06, -0.15);
  add(new THREE.BoxGeometry(0.11, 0.08, 0.04), viseMat, 0.8, BENCH_TOP + 0.06, -0.06);
  add(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8), matSteel, 0.8, BENCH_TOP + 0.05, 0.02, { rx: Math.PI / 2 });
  add(new THREE.CylinderGeometry(0.006, 0.006, 0.1, 8), matSteel, 0.8, BENCH_TOP + 0.05, 0.09, { rz: Math.PI / 2 });

  // ---------- Right side: door, panel ----------
  const doorMat = new THREE.MeshStandardMaterial({ map: doorTexture(), roughness: 0.5 });
  const doorGeo = new THREE.BoxGeometry(0.9, 2.03, 0.04);
  const doorMats = [matWhite, matWhite, matWhite, matWhite, doorMat, matWhite];
  const door = new THREE.Mesh(doorGeo, doorMats);
  door.position.set(1.66, 1.015, -0.775);
  door.receiveShadow = true;
  scene.add(door);
  for (const [w, h, x, y] of [
    [0.06, 2.1, 1.18, 1.05],
    [0.06, 2.1, 2.14, 1.05],
    [1.02, 0.06, 1.66, 2.07],
  ] as [number, number, number, number][]) {
    add(new THREE.BoxGeometry(w, h, 0.03), matWhite, x, y, -0.77, { cast: false });
  }
  add(new THREE.SphereGeometry(0.028, 16, 12), matSteel, 1.28, 0.98, -0.73);
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.04, 12), matSteel, 1.28, 0.98, -0.75, { rx: Math.PI / 2 });
  // dark wall cabinet / panel to the right of the pegboard (as in the photo)
  add(new THREE.BoxGeometry(0.24, 0.5, 0.09), new THREE.MeshStandardMaterial({ color: 0x232527, metalness: 0.4, roughness: 0.55 }), 1.04, 1.52, -0.755);
  add(new THREE.BoxGeometry(0.21, 0.46, 0.005), new THREE.MeshStandardMaterial({ color: 0x2e3134, metalness: 0.5, roughness: 0.4 }), 1.04, 1.52, -0.708);
  // black bin next to the red toolbox
  add(new THREE.CylinderGeometry(0.2, 0.17, 0.62, 28), new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.7 }), -0.42, 0.31, 0.66);
  // door mat
  add(new THREE.BoxGeometry(0.95, 0.012, 0.62), new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.95 }), 1.66, 0.006, -0.42, {
    cast: false,
  });

  // ---------- Floor props ----------
  const tb = new THREE.Group();
  const tbRed = new THREE.MeshStandardMaterial({ color: 0xc8161d, roughness: 0.42 });
  const tbBlack = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.6 });
  const tbBox = (w: number, h: number, d: number, y: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), tbRed);
    m.position.y = y + h / 2;
    m.castShadow = m.receiveShadow = true;
    tb.add(m);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const c = new THREE.Mesh(new THREE.BoxGeometry(0.05, h + 0.01, 0.05), tbBlack);
        c.position.set(sx * (w / 2 - 0.02), y + h / 2, sz * (d / 2 - 0.02));
        tb.add(c);
      }
    const lid = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.02, 0.06), tbBlack);
    lid.position.set(0, y + h + 0.01, 0);
    tb.add(lid);
  };
  tbBox(0.56, 0.3, 0.4, 0.04);
  tbBox(0.56, 0.22, 0.4, 0.35);
  tbBox(0.52, 0.12, 0.38, 0.58);
  for (const sx of [-1, 1]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 16), tbBlack);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx * 0.26, 0.05, -0.15);
    tb.add(wheel);
  }
  tb.position.set(-0.92, 0, 0.42);
  tb.rotation.y = 0.35;
  scene.add(tb);
  const tbLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.22, 0.05),
    new THREE.MeshStandardMaterial({ map: labelTexture('PACKOUT', { bg: '#c8161d', fg: '#ffffff' }) }),
  );
  tbLabel.position.set(0, 0.22, 0.201);
  tb.add(tbLabel);

  // ---------- Welding machine (static, on bench back-right) ----------
  const welder = new THREE.Group();
  const wBody = new THREE.MeshStandardMaterial({ color: 0xf26a1b, roughness: 0.45, metalness: 0.2 });
  const wSize = { w: 0.22, h: 0.31, d: 0.36 };
  const wb = new THREE.Mesh(new THREE.BoxGeometry(wSize.w, wSize.h, wSize.d), wBody);
  wb.castShadow = wb.receiveShadow = true;
  welder.add(wb);
  const panel = createWelderPanel();
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(wSize.w - 0.02, wSize.h - 0.02),
    new THREE.MeshStandardMaterial({ map: panel.texture, roughness: 0.5, emissive: 0xffffff, emissiveMap: panel.texture, emissiveIntensity: 0.25 }),
  );
  face.position.z = wSize.d / 2 + 0.001;
  welder.add(face);
  for (const kx of [-0.045, 0.045]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.02, 20), matBlack);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, -0.045, wSize.d / 2 + 0.01);
    welder.add(knob);
  }
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.009, 8, 20, Math.PI), matBlack);
  handle.rotation.y = Math.PI / 2;
  handle.position.y = wSize.h / 2;
  welder.add(handle);
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.025, 16), matDarkSteel);
  socket.rotation.x = Math.PI / 2;
  socket.position.set(-0.06, -wSize.h / 2 + 0.035, wSize.d / 2 + 0.012);
  welder.add(socket);
  const socket2 = socket.clone();
  socket2.position.x = 0.06;
  welder.add(socket2);
  // vents on side
  for (let i = 0; i < 6; i++) {
    const v = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.012, 0.2), matBlack);
    v.position.set(-wSize.w / 2 - 0.001, 0.08 - i * 0.025, -0.02);
    welder.add(v);
  }
  // the welder sits on the lower shelf behind the frosted panel (bench top stays clean like the photo);
  // its torch cable comes up along the right leg and over the bench edge
  const wx = 0.56;
  const wz = -0.4;
  welder.position.set(wx, 0.14 + wSize.h / 2, wz);
  scene.add(welder);
  const exit = new THREE.Vector3(0.925, BENCH_TOP + 0.008, -0.07);
  const lowCable = new THREE.CatmullRomCurve3([
    new THREE.Vector3(wx - 0.06, 0.19, wz + wSize.d / 2 + 0.02),
    new THREE.Vector3(wx + 0.1, 0.17, -0.12),
    new THREE.Vector3(0.95, 0.3, -0.08),
    new THREE.Vector3(0.965, 0.7, -0.07),
    new THREE.Vector3(0.95, BENCH_TOP - 0.01, -0.07),
    exit,
  ]);
  add(new THREE.TubeGeometry(lowCable, 48, 0.0065, 6), matBlack, 0, 0, 0);
  const welderSocket = exit.clone();
  const viseBox = new THREE.Box3(new THREE.Vector3(0.745, BENCH_TOP, -0.18), new THREE.Vector3(0.855, BENCH_TOP + 0.1, -0.02));

  // ---------- Fluorescent fixture ----------
  const fx = new THREE.Group();
  const housing = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.06, 0.16), matWhite);
  fx.add(housing);
  const tube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 1.18, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 4.6, 4.8) }),
  );
  tube.rotation.z = Math.PI / 2;
  tube.position.y = -0.04;
  fx.add(tube);
  for (const sx of [-0.5, 0.5]) {
    const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.3, 4), matDarkSteel);
    ch.position.set(sx, 0.18, 0);
    fx.add(ch);
  }
  fx.position.set(0.95, 2.45, -0.15);
  fx.rotation.y = -0.15;
  scene.add(fx);
  const cord = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.5, 2.45, -0.15),
    new THREE.Vector3(1.62, 2.2, -0.3),
    new THREE.Vector3(1.7, 2.3, -0.7),
    new THREE.Vector3(1.75, 2.6, -0.78),
  ]);
  add(new THREE.TubeGeometry(cord, 20, 0.004, 5), matWhite, 0, 0, 0, { cast: false });

  // ---------- screws at the joints (instanced Phillips heads) ----------
  const screwPts: [number, number, number][] = [];
  for (const sx of [-1, 1]) {
    screwPts.push([sx * 0.845, BENCH_TOP - 0.075, 0.0], [sx * 0.845, BENCH_TOP - 0.115, 0.0]);
    screwPts.push([sx * 0.79, 0.795, -0.026], [sx * 0.79, 0.3, -0.026]);
    screwPts.push([sx * 0.82, 0.09, -0.041], [sx * 0.862, 0.45, -0.01], [sx * 0.862, 0.2, -0.01]);
    screwPts.push([sx * 0.81, 1.78, -0.735], [sx * 0.81, 0.985, -0.735], [sx * 0.78, 1.0, -0.73]);
    screwPts.push([sx * 0.85, 2.075, -0.236], [sx * 0.85, 2.035, -0.243]);
  }
  screwPts.push([0, 1.78, -0.735]);
  const headGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.0018, 14).rotateX(Math.PI / 2);
  const slotGeo = new THREE.BoxGeometry(0.0062, 0.0009, 0.0006);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.85, roughness: 0.35 }), screwPts.length);
  const slots = new THREE.InstancedMesh(slotGeo, matBlack, screwPts.length * 2);
  {
    const m4 = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const zAxis = new THREE.Vector3(0, 0, 1);
    screwPts.forEach(([x, y, z], i) => {
      const rot = R() * Math.PI;
      m4.compose(new THREE.Vector3(x, y, z + 0.0009), qq.identity(), one);
      heads.setMatrixAt(i, m4);
      for (let k = 0; k < 2; k++) {
        qq.setFromAxisAngle(zAxis, rot + (k * Math.PI) / 2);
        m4.compose(new THREE.Vector3(x, y, z + 0.0019), qq, one);
        slots.setMatrixAt(i * 2 + k, m4);
      }
    });
  }
  scene.add(heads, slots);

  // ---------- Lights ----------
  const hemi = new THREE.HemisphereLight(0xeef2ff, 0x857563, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xf3f6ff, 2.1);
  sun.position.set(1.0, 3.2, 1.5);
  sun.target.position.set(0, 0.9, -0.35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -1.5;
  sc.right = 1.5;
  sc.top = 1.6;
  sc.bottom = -1.4;
  sc.near = 0.5;
  sc.far = 7;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.015;
  scene.add(sun);
  scene.add(sun.target);
  const fill = new THREE.PointLight(0xfff4e6, 1.2, 6, 2);
  fill.position.set(-0.4, 2.2, 1.4);
  scene.add(fill);

  mergeStatic(scene);

  return {
    staticBoxes: [viseBox],
    welderSocket,
    welderPanel: panel,
    groundClampPoint: welderSocket.clone(),
    fluorescent: tube,
  };
}
