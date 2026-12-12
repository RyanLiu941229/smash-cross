import * as THREE from 'three';
import { toon } from './materials.js?v=4';

// 羽球：球頭（軟木）朝本地 +Y，飛行時對齊速度方向
export const SHUTTLE_VISUAL_SCALE = 2.4; // 真實尺寸太小，畫面上放大

export function createShuttle() {
  const root = new THREE.Group();
  const model = new THREE.Group();
  root.add(model);

  const cork = new THREE.Mesh(new THREE.SphereGeometry(0.0135, 14, 10), toon('#f4efe6'));
  cork.scale.set(1, 0.9, 1);
  cork.position.y = 0.0;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0138, 0.0138, 0.008, 14), toon('#e23b4e'));
  band.position.y = -0.008;
  const skirt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.013, 0.033, 0.065, 16, 1, true),
    toon('#ffffff', { side: THREE.DoubleSide, transparent: true, opacity: 0.92 }),
  );
  skirt.position.y = -0.045;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.033, 0.0016, 4, 24), toon('#dfe6ee'));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -0.077;
  for (const m of [cork, band, skirt]) m.castShadow = true;
  model.add(cork, band, skirt, rim);
  model.scale.setScalar(SHUTTLE_VISUAL_SCALE);

  // 地面投影點：判斷高度和落點最重要的視覺線索
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.07, 16),
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.35, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;

  const UP = new THREE.Vector3(0, 1, 0);
  const tmp = new THREE.Vector3();

  const targetQ = new THREE.Quaternion();
  // dt 有給時平滑轉向：擊球瞬間球會「翻身」，看起來更像真的羽球
  function setPose(pos, vel, dt = 0) {
    root.position.copy(pos);
    if (vel && (vel.x * vel.x + vel.y * vel.y + vel.z * vel.z) > 1e-6) {
      targetQ.setFromUnitVectors(UP, tmp.set(vel.x, vel.y, vel.z).normalize());
      if (dt > 0) root.quaternion.slerp(targetQ, 1 - Math.exp(-22 * dt));
      else root.quaternion.copy(targetQ);
    }
    shadow.position.set(pos.x, 0.013, pos.z);
    const h = Math.max(pos.y, 0);
    shadow.scale.setScalar(1 + h * 0.15);
    shadow.material.opacity = Math.max(0.12, 0.38 - h * 0.04);
  }

  return { root, shadow, setPose };
}
