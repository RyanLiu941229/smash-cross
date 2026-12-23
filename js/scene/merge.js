import * as THREE from 'three';
import { toon } from './materials.js?v=4';

// 把不會動的純色零件合併成少數幾個網格（顏色改存在頂點上），大幅減少每格的繪製次數
const plain = (m) => (m.isMeshToonMaterial || m.isMeshBasicMaterial) && !m.map && !m.transparent && !m.alphaMap
  && m.side === THREE.FrontSide && !m.polygonOffset && !m.flatShading && !m.vertexColors && m.visible && m.fog;

export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const drop = [];
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.children.length || Array.isArray(o.material) || !o.visible || !plain(o.material)) return;
    const key = `${o.material.type}|${o.castShadow}|${o.receiveShadow}`;
    if (!buckets.has(key)) buckets.set(key, { basic: !!o.material.isMeshBasicMaterial, cast: o.castShadow, receive: o.receiveShadow, pos: [], nor: [], col: [], idx: [] });
    const b = buckets.get(key);
    const P = o.geometry.attributes.position, N = o.geometry.attributes.normal, I = o.geometry.index;
    const base = b.pos.length / 3;
    nm.getNormalMatrix(o.matrixWorld);
    const c = o.material.color;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); b.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); b.nor.push(v.x, v.y, v.z);
      b.col.push(c.r, c.g, c.b);
    }
    const n = I ? I.count : P.count;
    for (let i = 0; i < n; i++) b.idx.push(base + (I ? I.getX(i) : i));
    drop.push(o);
  });
  for (const o of drop) { o.removeFromParent(); o.geometry.dispose(); }
  for (const b of buckets.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    g.setIndex(b.idx);
    const m = new THREE.Mesh(g, b.basic ? new THREE.MeshBasicMaterial({ vertexColors: true }) : toon('#ffffff', { vertexColors: true }));
    m.castShadow = b.cast;
    m.receiveShadow = b.receive;
    root.add(m);
  }
  // 沒有移動的物件不必每格重算矩陣
  root.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
  return root;
}
