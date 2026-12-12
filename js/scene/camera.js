import * as THREE from 'three';

// 兩種鏡頭：選單（側上方慢慢擺動）與比賽（玩家身後、高處俯看對面場地）
export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'menu';
    this.blend = 0;          // 0 = 選單鏡頭, 1 = 比賽鏡頭
    this.time = 0;
    this.focusX = 0;
    this.focusZ = 4.3;
    this.shake = 0;
    this.lookLift = 0;
    this.menuShift = -0.16;  // 選單面板在左側時，把球場推到畫面右邊
    this.a = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this.b = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this.look = new THREE.Vector3();
  }

  setMode(mode) { this.mode = mode; }

  // 比賽視角（參考使用者提供的截圖：在自己身後、略高、看向對面底線）
  // 鏡頭會跟著球員左右、前後移動（退到底線時鏡頭跟著往後拉）
  // lift：球很高時鏡頭往上看（看向的點抬高、鏡頭略往後退）
  // portrait：0 = 橫向畫面、1 = 直向手機。直向時畫面很窄，鏡頭拉高、往後退，才看得到整個場地寬度
  static gamePose(out, focusX = 0, focusZ = 4.3, lift = 0, portrait = 0) {
    const dz = (focusZ - 4.3) * 0.55;
    const p = portrait;
    out.pos.set(focusX * (0.35 - 0.1 * p), 4.6 + 2.9 * p + lift * 0.15, 10.4 + 3.6 * p + dz + lift * 0.35);
    out.look.set(focusX * 0.25 * (1 - 0.3 * p), 0.5 - 0.3 * p + lift, -1.0 + 0.3 * p + dz * 0.5);
    return out;
  }

  // 畫面越窄越接近直向：寬高比 1.2 以上算橫向，0.6 以下算完全直向
  static portraitAmount(aspect) {
    return THREE.MathUtils.clamp((1.2 - aspect) / 0.6, 0, 1);
  }

  menuPose(out) {
    const a = 0.72 + 0.32 * Math.sin(this.time * 0.07);
    out.pos.set(Math.sin(a) * 12.5, 6.4, Math.cos(a) * 12.5);
    out.look.set(0, 0.6, -0.5);
    return out;
  }

  update(dt, w, h) {
    this.time += dt;
    const target = this.mode === 'game' ? 1 : 0;
    const dir = Math.sign(target - this.blend);
    this.blend = THREE.MathUtils.clamp(this.blend + dir * dt / 1.4, 0, 1);
    const s = this.blend * this.blend * (3 - 2 * this.blend);

    this.menuPose(this.a);
    const portrait = CameraRig.portraitAmount(w / h);
    CameraRig.gamePose(this.b, this.focusX, this.focusZ, this.lookLift, portrait);
    this.camera.position.lerpVectors(this.a.pos, this.b.pos, s);
    this.look.lerpVectors(this.a.look, this.b.look, s);
    if (this.shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-12 * dt);
    }
    this.camera.lookAt(this.look);
    this.camera.fov = THREE.MathUtils.lerp(42, THREE.MathUtils.lerp(52, 66, portrait), s);

    const shift = w > 900 ? this.menuShift * (1 - s) : 0;
    this.camera.setViewOffset(w, h, shift * w, 0, w, h);
    this.camera.updateProjectionMatrix();
  }
}
