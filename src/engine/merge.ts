import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Bakes all static single-material meshes under `root` into one mesh per (material, castShadow)
 * – hundreds of decorative objects become a handful of draw calls.
 */
export function mergeStatic(root: THREE.Object3D, keep?: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const groups = new Map<string, { mat: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[] }>();
  const victims: THREE.Mesh[] = [];
  const kept = new Set<THREE.Object3D>();
  keep?.traverse((o) => kept.add(o));
  root.traverse((o) => {
    if (kept.has(o)) return;
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || !m.visible) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld));
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups();
    g.morphAttributes = {};
    const mat = m.material as THREE.Material;
    const key = mat.uuid + (m.castShadow ? ':c' : ':n');
    let e = groups.get(key);
    if (!e) {
      e = { mat, cast: m.castShadow, geos: [] };
      groups.set(key, e);
    }
    e.geos.push(g);
    victims.push(m);
  });
  for (const v of victims) v.removeFromParent();
  for (const e of groups.values()) {
    const merged = mergeGeometries(e.geos, false);
    e.geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, e.mat);
    mesh.castShadow = e.cast;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

