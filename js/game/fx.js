import * as THREE from 'three';

// 比賽中的 3D 提示與特效：準心、落點圈、擊球範圍圈、羽球拖尾
function ring(inner, outer, color, opacity) {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}

export class Fx {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    // 準心
    this.aim = new THREE.Group();
    this.aim.add(ring(0.26, 0.34, '#ffd84a', 0.95));
    this.aim.add(ring(0.05, 0.09, '#ffd84a', 0.95));
    for (let i = 0; i < 4; i++) {
      const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.18), new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, depthWrite: false }));
      tick.rotation.x = -Math.PI / 2;
      const a = (i * Math.PI) / 2;
      tick.position.set(Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45);
      tick.rotation.z = a;
      this.aim.add(tick);
    }
    this.aim.position.y = 0.02;
    this.group.add(this.aim);

    // 落點圈
    this.landing = new THREE.Group();
    this.landing.add(ring(0.3, 0.38, '#ffffff', 0.9));
    this.landing.add(ring(0.0, 0.3, '#ff4d5e', 0.28));
    this.landing.position.y = 0.021;
    this.landing.visible = false;
    this.group.add(this.landing);

    // 擊球範圍圈（球進入範圍時亮起）
    this.zone = ring(0.92, 1.0, '#7dff6a', 0.0);
    this.zone.position.y = 0.019;
    this.group.add(this.zone);

    // 雙打玩家腳下標示圈（一眼辨識哪位是自己，內圈位於擊球範圍圈內不互相干擾）
    this.selfMark = new THREE.Group();
    this.selfMark.add(ring(0.0, 0.45, '#38bdf8', 0.14));
    this.selfMark.add(ring(0.45, 0.54, '#ffe047', 0.92));
    this.selfMark.add(ring(0.54, 0.62, '#38bdf8', 0.36));
    const triShape = new THREE.Shape();
    triShape.moveTo(0, 0.16);
    triShape.lineTo(-0.14, -0.08);
    triShape.lineTo(0.14, -0.08);
    triShape.closePath();
    const chevron = new THREE.Mesh(
      new THREE.ShapeGeometry(triShape),
      new THREE.MeshBasicMaterial({ color: '#ffe047', transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }),
    );
    chevron.rotation.x = -Math.PI / 2;
    chevron.position.set(0, 0.001, -0.66);
    chevron.renderOrder = 2;
    this.selfMark.add(chevron);
    this.selfMark.position.y = 0.016;
    this.selfMark.visible = false;
    this.group.add(this.selfMark);

    // 拖尾
    this.trailN = 22;
    this.trailPts = [];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.trailN * 2 * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.trailN * 2 * 4), 4));
    const idx = [];
    for (let i = 0; i < this.trailN - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    this.trail = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.trail.frustumCulled = false;
    this.group.add(this.trail);
    this.trailColor = new THREE.Color('#ffffff');
    this.time = 0;
    this._view = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._dir = new THREE.Vector3();

    // 落點倒數圈：從大縮到小，縮到落點圈大小時球就落地
    this.landingCountdown = ring(0.34, 0.42, '#ffd84a', 0.9);
    this.landingCountdown.position.y = 0.001;
    this.landing.add(this.landingCountdown);

    // 發球區提示
    this.serveBox = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: 0.18, depthWrite: false }),
    );
    this.serveBox.rotation.x = -Math.PI / 2;
    this.serveBox.position.y = 0.015;
    this.serveBox.visible = false;
    this.group.add(this.serveBox);
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: '#ffd84a', transparent: true, opacity: 0.9 }),
    );
    this.serveBox.add(edge);

    // 羽球光暈：固定螢幕大小，再遠都看得到
    const glowTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.25, 'rgba(255,250,200,0.85)');
      grd.addColorStop(0.6, 'rgba(255,220,90,0.25)');
      grd.addColorStop(1, 'rgba(255,220,90,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false }));
    this.glow.renderOrder = 5;
    this.group.add(this.glow);

    // 高度線：羽球到地面的垂直虛線 + 地面標記
    this.dropLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]),
      new THREE.LineDashedMaterial({ color: '#ffffff', dashSize: 0.18, gapSize: 0.12, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.dropLine.frustumCulled = false;
    this.group.add(this.dropLine);
    this.groundMark = ring(0.1, 0.16, '#ffffff', 0.7);
    this.group.add(this.groundMark);
  }

  setAim(p, visible, valid = true) {
    this.aim.visible = visible;
    if (p) this.aim.position.set(p.x, 0.02, p.z);
    const color = valid ? '#ffd84a' : '#ff4d5e';
    this.aim.children.forEach((c) => c.material.color.set(color));
  }

  setServeBox(b) {
    this.serveBox.visible = !!b;
    if (!b) return;
    this.serveBox.scale.set(b.maxX - b.minX, b.maxZ - b.minZ, 1);
    this.serveBox.position.set((b.minX + b.maxX) / 2, 0.015, (b.minZ + b.maxZ) / 2);
    this.serveBox.material.opacity = 0.28 + Math.sin(this.time * 4) * 0.08;
  }

  setLanding(p) {
    this.landing.visible = !!p;
    if (p) this.landing.position.set(p.x, 0.021, p.z);
  }

  // k: 剩餘時間比例 1 → 0
  setLandingCountdown(k) {
    const s = 1 + Math.max(0, Math.min(1, k)) * 2.5;
    this.landingCountdown.scale.setScalar(s);
    this.landingCountdown.material.opacity = 0.35 + (1 - k) * 0.6;
  }

  // 羽球位置提示：光暈大小與高度線
  setShuttleHint(pos, active) {
    this.glow.visible = active;
    this.dropLine.visible = active && pos.y > 0.3;
    this.groundMark.visible = this.dropLine.visible;
    if (!active) return;
    this.glow.position.copy(pos);
    const s = 0.045 + Math.min(pos.y, 8) * 0.004;
    this.glow.scale.set(s, s, 1);
    const geo = this.dropLine.geometry;
    geo.attributes.position.setXYZ(0, pos.x, 0.02, pos.z);
    geo.attributes.position.setXYZ(1, pos.x, pos.y, pos.z);
    geo.attributes.position.needsUpdate = true;
    this.dropLine.computeLineDistances();
    this.groundMark.position.set(pos.x, 0.02, pos.z);
  }

  setZone(pos, level) {
    // level: 0 不顯示, 1 快到了（黃）, 2 可以打（綠）
    this.zone.position.set(pos.x, 0.019, pos.z);
    const target = level === 2 ? 0.85 : level === 1 ? 0.45 : 0;
    const m = this.zone.material;
    m.opacity += (target - m.opacity) * 0.35;
    m.color.set(level === 2 ? '#7dff6a' : '#ffd84a');
  }

  setSelfMark(pos, visible) {
    this.selfMark.visible = !!visible;
    if (visible && pos) this.selfMark.position.set(pos.x, 0.016, pos.z);
  }

  resetTrail() {
    this.trailPts.length = 0;
    const pos = this.trail.geometry.attributes.position;
    const col = this.trail.geometry.attributes.color;
    pos.array.fill(0);
    col.array.fill(0);
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  reset() {
    this.resetTrail();
    this.aim.visible = false;
    this.landing.visible = false;
    this.serveBox.visible = false;
    this.glow.visible = false;
    this.dropLine.visible = false;
    this.groundMark.visible = false;
    this.selfMark.visible = false;
    this.zone.material.opacity = 0;
  }

  setTrailColor(c) { this.trailColor.set(c); }

  update(dt, camera, shuttlePos, moving) {
    this.time += dt;
    const s = 1 + Math.sin(this.time * 6) * 0.06;
    this.aim.scale.setScalar(s);
    this.aim.rotation.y += dt * 0.8;
    if (this.landing.visible) this.landing.scale.setScalar(1 + Math.sin(this.time * 9) * 0.08);
    if (this.selfMark.visible) this.selfMark.scale.setScalar(1 + Math.sin(this.time * 4.5) * 0.035);

    if (moving) {
      // 點數滿了就重複使用最舊的那一點，不必每格配置新物件
      const p = this.trailPts.length >= this.trailN ? this.trailPts.pop() : new THREE.Vector3();
      this.trailPts.unshift(p.copy(shuttlePos));
    } else if (this.trailPts.length) {
      this.trailPts.pop();
    }
    const pos = this.trail.geometry.attributes.position;
    const col = this.trail.geometry.attributes.color;
    const view = this._view, side = this._side, dir = this._dir;
    const n = this.trailPts.length;
    for (let i = 0; i < this.trailN; i++) {
      const p = this.trailPts[Math.min(i, n - 1)] ?? shuttlePos;
      const q = this.trailPts[Math.min(i + 1, n - 1)] ?? p;
      dir.subVectors(p, q);
      if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
      view.subVectors(camera.position, p);
      side.crossVectors(dir, view).normalize();
      const k = i < n ? 1 - i / this.trailN : 0;
      const w = 0.07 * k;
      pos.setXYZ(i * 2, p.x + side.x * w, p.y + side.y * w, p.z + side.z * w);
      pos.setXYZ(i * 2 + 1, p.x - side.x * w, p.y - side.y * w, p.z - side.z * w);
      const a = k * k * 0.75;
      col.setXYZW(i * 2, this.trailColor.r, this.trailColor.g, this.trailColor.b, a);
      col.setXYZW(i * 2 + 1, this.trailColor.r, this.trailColor.g, this.trailColor.b, a);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  setVisible(v) { this.group.visible = v; }
}
