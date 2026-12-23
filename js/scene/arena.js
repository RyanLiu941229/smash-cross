import * as THREE from 'three';
import { toon, canvasTexture } from './materials.js?v=4';
import { mergeStatic } from './merge.js?v=1';

// 場館：看台、觀眾、廣告看板、背景大玻璃牆外的風景

function backdropTexture(mobile = false) {
  return canvasTexture(mobile ? 1024 : 2048, mobile ? 512 : 1024, (ctx, w, h) => {
    if (mobile) ctx.scale(0.5, 0.5);
    const W = 2048, H = 1024;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#4fa8f0');
    sky.addColorStop(0.55, '#9fd4ff');
    sky.addColorStop(0.85, '#ffe3c2');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // 太陽光暈
    const sun = ctx.createRadialGradient(W * 0.72, H * 0.42, 10, W * 0.72, H * 0.42, 260);
    sun.addColorStop(0, 'rgba(255,250,220,0.95)');
    sun.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, W, H);

    // 雲
    const cloud = (x, y, s) => {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (const [dx, dy, r] of [[0, 0, 60], [55, -20, 70], [120, 0, 55], [60, 20, 60]]) {
        ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2); ctx.fill();
      }
    };
    cloud(260, 220, 1.1); cloud(900, 150, 0.8); cloud(1500, 260, 1.0); cloud(1850, 120, 0.6);

    // 遠山
    const ridge = (base, amp, color, seed) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) {
        const u = (x / W) * Math.PI * 2;      // 整數週期：左右兩端接得起來
        const y = base - amp * (0.55 + 0.3 * Math.sin(u + seed) + 0.15 * Math.sin(u * 3 + seed * 2));
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.fill();
    };
    ridge(760, 220, '#86a9da', 1.3);
    ridge(820, 160, '#6c93cc', 4.1);

    // 城市剪影
    let x = 0;
    while (x < W) {
      const bw = Math.min(40 + Math.random() * 70, W - x);
      const bh = 60 + Math.random() * 170;
      ctx.fillStyle = Math.random() < 0.5 ? '#5a7fbf' : '#4e72b2';
      ctx.fillRect(x, 880 - bh, bw - 6, bh + 200);
      ctx.fillStyle = 'rgba(255,240,190,0.55)';
      for (let wy = 880 - bh + 12; wy < 870; wy += 22) {
        for (let wx = x + 8; wx < x + bw - 16; wx += 16) {
          if (Math.random() < 0.35) ctx.fillRect(wx, wy, 7, 10);
        }
      }
      x += bw;
    }

    // 樹叢
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = ['#3f9a6a', '#4fae72', '#358a5f'][i % 3];
      ctx.beginPath();
      ctx.arc(95 + Math.random() * (W - 190), 930 + Math.random() * 60, 40 + Math.random() * 50, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function floorTexture() {
  const tex = canvasTexture(512, 512, (ctx, w, h) => {
    // 場館藍紫運動地坪：保留原本的藍調，但加上柔和木紋／拼塊與接縫質感
    ctx.fillStyle = '#2d4078';
    ctx.fillRect(0, 0, w, h);
    const cols = 4, rows = 8;
    const cw = w / cols, rh = h / rows;
    const tones = ['#2a3c72', '#304480', '#2d417a', '#334886'];
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        ctx.fillStyle = tones[(r * 3 + c + 4) % tones.length];
        ctx.fillRect(c * cw + offset, r * rh, cw - 2, rh - 2);
        // 細微表面高光紋理
        ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
        ctx.fillRect(c * cw + offset + 3, r * rh + 4, cw - 8, 3);
      }
    }
    ctx.strokeStyle = 'rgba(12, 22, 54, 0.22)';
    ctx.lineWidth = 2;
    for (let r = 0; r <= rows; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * rh); ctx.lineTo(w, r * rh); ctx.stroke();
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  return tex;
}

function adTexture() {
  const tex = canvasTexture(2048, 128, (ctx, w, h) => {
    const blocks = [
      ['#ff4d6d', '#d82b4d', 'SMASH CROSS'],
      ['#2f6bff', '#1c4bc8', 'SMASH CROSS'],
      ['#ffb020', '#e08500', 'SMASH!'],
      ['#13b38a', '#0c8868', 'CROSS COURT'],
    ];
    const bw = w / blocks.length;
    blocks.forEach(([c1, c2, text], i) => {
      const grd = ctx.createLinearGradient(i * bw, 0, (i + 1) * bw, h);
      grd.addColorStop(0, c1);
      grd.addColorStop(1, c2);
      ctx.fillStyle = grd;
      ctx.fillRect(i * bw, 0, bw, h);
      // 俐落斜切運動裝飾紋
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.beginPath();
      ctx.moveTo(i * bw + 18, 0); ctx.lineTo(i * bw + 66, 0);
      ctx.lineTo(i * bw + 34, h); ctx.lineTo(i * bw - 14, h);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(i * bw, 0, bw, 5);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 66px "Microsoft JhengHei", "PingFang TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, i * bw + bw / 2, h / 2 + 4, bw - 48);
      // 區塊分隔條
      ctx.fillStyle = 'rgba(16, 24, 56, 0.35)';
      ctx.fillRect((i + 1) * bw - 4, 0, 4, h);
    });
  });
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function screenTexture() {
  return canvasTexture(1024, 384, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#17255c');
    g.addColorStop(0.5, '#25327a');
    g.addColorStop(1, '#371f6e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // 柔光裝飾環
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.45, 420);
    glow.addColorStop(0, 'rgba(95, 165, 255, 0.25)');
    glow.addColorStop(1, 'rgba(95, 165, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    // 上下金青飾條
    ctx.fillStyle = '#ffd84a';
    ctx.fillRect(42, 24, w - 84, 6);
    ctx.fillStyle = '#5ee6ff';
    ctx.fillRect(42, h - 30, w - 84, 5);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd84a';
    ctx.font = '900 116px "Segoe UI", "Microsoft JhengHei", sans-serif';
    ctx.fillText('SMASH CROSS', w / 2, 182);
    ctx.fillStyle = '#a8ecff';
    ctx.font = '800 46px "Segoe UI", sans-serif';
    ctx.fillText('3D BADMINTON ARENA', w / 2, 288);
  });
}

function createStand(width, tiers, crowdSlots) {
  const g = new THREE.Group();
  const depth = 0.95, rise = 0.5;
  const mats = [toon('#3b5fc0'), toon('#4b73d6')];
  const trimMat = toon('#78a0f8');
  const railMat = toon('#dbe8ff');
  const aisleMat = toon('#263d86');
  const aisleXs = width > 23 ? [-6.5, 6.5] : [0];

  for (let i = 0; i < tiers; i++) {
    const h = rise * (i + 1);
    const z = -i * depth;
    const step = new THREE.Mesh(new THREE.BoxGeometry(width, h, depth), mats[i % 2]);
    step.position.set(0, h / 2, z);
    step.receiveShadow = true;
    g.add(step);
    // 每階前緣亮邊飾條，增加看台層次
    const nose = new THREE.Mesh(new THREE.BoxGeometry(width, 0.06, 0.06), trimMat);
    nose.position.set(0, h - 0.03, z + depth / 2 + 0.005);
    g.add(nose);
    // 走道階梯
    for (const ax of aisleXs) {
      const aisle = new THREE.Mesh(new THREE.BoxGeometry(1.15, h + 0.015, depth + 0.02), aisleMat);
      aisle.position.set(ax, (h + 0.015) / 2, z);
      g.add(aisle);
    }
    // 觀眾座位（避開走道）
    const n = Math.floor(width / 0.62);
    for (let k = 0; k < n; k++) {
      const lx = -width / 2 + 0.31 + k * 0.62;
      if (aisleXs.some((ax) => Math.abs(lx - ax) < 0.72)) continue;
      if (Math.random() < 0.76) {
        crowdSlots.push({ stand: g, local: new THREE.Vector3(lx, h, z - 0.1) });
      }
    }
  }
  // 看台前緣安全扶手欄杆
  const railZ = depth / 2 + 0.06;
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(width, 0.045, 0.045), railMat);
  topRail.position.set(0, 0.96, railZ);
  g.add(topRail);
  const postStep = 2.6;
  for (let x = -width / 2 + 0.4; x <= width / 2 - 0.3; x += postStep) {
    const rp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.5, 8), railMat);
    rp.position.set(x, 0.72, railZ);
    g.add(rp);
  }
  const back = new THREE.Mesh(new THREE.BoxGeometry(width, rise * tiers + 2, 0.4), toon('#284190'));
  back.position.set(0, (rise * tiers + 2) / 2, -tiers * depth);
  g.add(back);
  const backCap = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, 0.48), trimMat);
  backCap.position.set(0, rise * tiers + 2.02, -tiers * depth);
  g.add(backCap);
  return g;
}

// 場邊賽事設施：主審高腳椅、發球審椅、選手毛巾器材箱（都擺在 LIMITS.x = 3.3 外，不影響走位）
function createCourtFurniture() {
  const g = new THREE.Group();
  const frameMat = toon('#eef3fc');
  const navyMat = toon('#1f2f63');
  const blueMat = toon('#2f7bff');
  const redMat = toon('#ff4d5e');
  const whiteMat = toon('#ffffff');

  // 主審高腳椅（左側網柱外，面向球網）
  const umpire = new THREE.Group();
  umpire.position.set(-4.65, 0, 0);
  for (const lx of [-0.26, 0.26]) {
    for (const lz of [-0.26, 0.26]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 1.48, 8), frameMat);
      leg.position.set(lx, 0.74, lz);
      leg.castShadow = true;
      umpire.add(leg);
    }
  }
  // 階梯踏板
  for (let i = 0; i < 3; i++) {
    const rung = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.03, 0.1), navyMat);
    rung.position.set(0, 0.34 + i * 0.34, 0.26);
    umpire.add(rung);
  }
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.52), blueMat);
  seat.position.set(0, 1.48, 0);
  seat.castShadow = true;
  umpire.add(seat);
  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 0.5), blueMat);
  backrest.position.set(-0.26, 1.72, 0);
  backrest.castShadow = true;
  umpire.add(backrest);
  // 主審前小記分板台
  const desk = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.44), whiteMat);
  desk.position.set(0.32, 1.84, 0);
  desk.rotation.z = -0.22;
  umpire.add(desk);
  const deskArm = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.38, 8), frameMat);
  deskArm.position.set(0.26, 1.66, 0);
  umpire.add(deskArm);
  g.add(umpire);

  // 發球審低椅（右側網柱外）
  const judge = new THREE.Group();
  judge.position.set(4.65, 0, 0);
  for (const lx of [-0.2, 0.2]) {
    for (const lz of [-0.2, 0.2]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.56, 8), frameMat);
      leg.position.set(lx, 0.28, lz);
      judge.add(leg);
    }
  }
  const jSeat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.46), navyMat);
  jSeat.position.set(0, 0.56, 0);
  jSeat.castShadow = true;
  judge.add(jSeat);
  const jBack = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.44), navyMat);
  jBack.position.set(0.21, 0.78, 0);
  judge.add(jBack);
  g.add(judge);

  // 兩側選手毛巾器材箱（藍隊在玩家側、紅隊在對手側）
  const boxes = [
    { x: -4.5, z: 3.0, mat: blueMat },
    { x: 4.5, z: 3.0, mat: blueMat },
    { x: -4.5, z: -3.0, mat: redMat },
    { x: 4.5, z: -3.0, mat: redMat },
  ];
  for (const b of boxes) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.56), b.mat);
    box.position.set(b.x, 0.17, b.z);
    box.castShadow = true;
    box.receiveShadow = true;
    g.add(box);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.6), navyMat);
    rim.position.set(b.x, 0.35, b.z);
    g.add(rim);
    const towel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.36), whiteMat);
    towel.position.set(b.x, 0.39, b.z);
    towel.rotation.y = 0.18;
    g.add(towel);
  }
  return g;
}

// 場館上方結構樑、燈排與遠側玻璃牆柱（不遮擋藍天風景，增加室內球館建築感）
function createHallStructure() {
  const g = new THREE.Group();
  const beamMat = toon('#243874');
  const lightFrame = toon('#192550');
  const lampMat = new THREE.MeshBasicMaterial({ color: '#fffbe8' });
  const cableMat = toon('#a7bce6');

  // 遠側大玻璃窗的立柱與頂樑框架
  for (const x of [-13.2, 13.2]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.7, 16, 0.7), beamMat);
    col.position.set(x, 8, -16.6);
    g.add(col);
  }
  const farHeader = new THREE.Mesh(new THREE.BoxGeometry(27.1, 0.55, 0.7), beamMat);
  farHeader.position.set(0, 12.2, -16.4);
  g.add(farHeader);
  // 頂部橫樑與球場燈組
  for (const z of [-13.5, -5.5]) {
    const truss = new THREE.Mesh(new THREE.BoxGeometry(27, 0.42, 0.42), beamMat);
    truss.position.set(0, 12.2, z);
    g.add(truss);
    for (const lx of [-6.5, -2.2, 2.2, 6.5]) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 0.52), lightFrame);
      housing.position.set(lx, 11.88, z);
      g.add(housing);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.4), lampMat);
      panel.rotation.x = Math.PI / 2;
      panel.position.set(lx, 11.79, z);
      g.add(panel);
    }
  }
  // 大螢幕吊掛鋼索（接到遠側頂樑）
  for (const sx of [-3.4, 3.4]) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.0, 8), cableMat);
    cable.position.set(sx, 10.7, -16.3);
    g.add(cable);
  }
  return g;
}

export function createArena(mobile = false) {
  const g = new THREE.Group();

  // 場館地板（帶柔和運動地坪紋理與防閃爍深度偏移）
  const floorMat = toon('#ffffff', { map: floorTexture() });
  Object.assign(floorMat, { polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 8 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.01;
  floor.receiveShadow = true;
  g.add(floor);

  // 球場外圍環繞亮藍飾框（呼應地墊與場館色調）
  const frameColor = new THREE.MeshBasicMaterial({ color: '#5f8df0', transparent: true, opacity: 0.5, depthWrite: false });
  const fw = 9.4, fl = 17.6, ft = 0.09;
  for (const s of [-1, 1]) {
    const hb = new THREE.Mesh(new THREE.PlaneGeometry(fw + ft, ft), frameColor);
    hb.rotation.x = -Math.PI / 2; hb.position.set(0, 0.002, s * (fl / 2)); g.add(hb);
    const vb = new THREE.Mesh(new THREE.PlaneGeometry(ft, fl), frameColor);
    vb.rotation.x = -Math.PI / 2; vb.position.set(s * (fw / 2), 0.002, 0); g.add(vb);
  }

  // 看台
  const slots = [];
  const far = createStand(26, 6, slots);
  far.position.set(0, 0, -10.6);
  g.add(far);
  for (const s of [-1, 1]) {
    // 側看台到遠端看台前緣為止，轉角才不會互相穿插
    const side = createStand(20.4, 5, slots);
    side.position.set(s * 8.6, 0, 0.55);
    side.rotation.y = -s * Math.PI / 2;
    g.add(side);
  }

  // 觀眾（instanced）
  g.updateMatrixWorld(true);
  const n = slots.length;
  const bodies = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.2, 0.3, mobile ? 2 : 3, mobile ? 6 : 8), toon('#ffffff'), n);
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, mobile ? 7 : 8, mobile ? 5 : 6), toon('#ffffff'), n);
  const hairs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.163, mobile ? 7 : 8, mobile ? 3 : 4, 0, Math.PI * 2, 0, Math.PI * 0.5), toon('#ffffff'), n);
  const hairColors = ['#2b211c', '#4a3020', '#1d1a1f', '#7a4a28', '#c99a4e', '#3a2a22'];
  const shirtColors = ['#ff5a5f', '#ffd23f', '#3ec1d3', '#ffffff', '#ff9f1c', '#9b5de5', '#2ec4b6', '#f15bb5'];
  const skinColors = ['#f6d1b1', '#e8b48f', '#c98d63', '#8d5a3b'];
  const crowd = slots.map((s) => {
    const p = s.local.clone().applyMatrix4(s.stand.matrixWorld);
    return { p, phase: Math.random() * Math.PI * 2, speed: 2 + Math.random() * 3, cheer: Math.random() < 0.3 };
  });
  crowd.forEach((c, i) => {
    bodies.setColorAt(i, new THREE.Color(shirtColors[i % shirtColors.length]));
    heads.setColorAt(i, new THREE.Color(skinColors[(i * 7) % skinColors.length]));
    hairs.setColorAt(i, new THREE.Color(hairColors[(i * 5 + (i >> 3)) % hairColors.length]));
  });
  g.add(bodies, heads, hairs);

  // 廣告看板（加底座與上緣細發光邊框）
  const ad = adTexture();
  const adMat = new THREE.MeshBasicMaterial({ map: ad });
  const ledStrip = new THREE.MeshBasicMaterial({ color: '#9fe7ff' });
  const boards = [
    // n = 看板上放幾塊廣告（整數，字才不會在轉角被切斷）、from = 從第幾塊開始
    { w: 11.74, pos: [0, 0.45, -8.9], ry: 0, n: 3, from: 1 },
    { w: 17.8, pos: [-5.8, 0.45, 0], ry: Math.PI / 2, n: 5, from: 0 },
    { w: 17.8, pos: [5.8, 0.45, 0], ry: -Math.PI / 2, n: 5, from: 0 },
  ];
  for (const b of boards) {
    const m = adMat.clone();
    m.map = ad.clone();
    m.map.repeat.set(b.n / 4, 1);
    m.map.offset.set(b.from / 4, 0);
    m.map.needsUpdate = true;
    const board = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.88, 0.14), toon('#18224c'));
    board.position.set(...b.pos);
    board.rotation.y = b.ry;
    g.add(board);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(b.w, 0.88), m);
    face.position.copy(board.position);
    face.rotation.y = b.ry;
    face.translateZ(0.072);
    g.add(face);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.04, 0.035, 0.16), ledStrip);
    cap.position.set(b.pos[0], 0.91, b.pos[2]);
    cap.rotation.y = b.ry;
    g.add(cap);
  }

  // 場邊賽事設施與場館頂棚結構
  g.add(createCourtFurniture());
  g.add(createHallStructure());

  // 大螢幕（加雙色亮邊外框）
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), new THREE.MeshBasicMaterial({ map: screenTexture() }));
  screen.position.set(0, 7.6, -16.1);
  g.add(screen);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(8.5, 3.5, 0.34), toon('#141c44'));
  frame.position.set(0, 7.6, -16.3);
  g.add(frame);
  const frameAccent = new THREE.Mesh(new THREE.BoxGeometry(8.64, 0.12, 0.38), new THREE.MeshBasicMaterial({ color: '#ffd84a' }));
  frameAccent.position.set(0, 9.35, -16.28);
  g.add(frameAccent);

  // 背景大玻璃牆外的風景
  // 弧形布景：往左右包到側邊，從斜角看也不會露出布景的邊
  const sky = backdropTexture(mobile);
  sky.wrapS = THREE.RepeatWrapping;
  sky.repeat.set(-2, 1);
  sky.offset.set(0.5, 0);
  const backdrop = new THREE.Mesh(
    new THREE.CylinderGeometry(30, 30, 45, 40, 1, true, Math.PI * 0.3, Math.PI * 1.4),
    new THREE.MeshBasicMaterial({ map: sky, fog: false, side: THREE.BackSide }),
  );
  backdrop.position.set(0, 14, 0);
  g.add(backdrop);

  // 先初始化一次完整矩陣；後續只直接改 Y 偏移並降頻更新，大幅減少 CPU 與 GPU 上傳開銷
  const dummy = new THREE.Object3D();
  const tilt = new THREE.Vector3();
  for (let i = 0; i < crowd.length; i++) {
    const c = crowd[i];
    dummy.position.set(c.p.x, c.p.y + 0.38, c.p.z);
    dummy.updateMatrix();
    bodies.setMatrixAt(i, dummy.matrix);
    dummy.position.y += 0.42;
    dummy.updateMatrix();
    heads.setMatrixAt(i, dummy.matrix);
    // 頭髮往後腦勺傾斜：臉朝球場那側露出來
    tilt.set(c.p.x, 0, c.p.z).normalize();
    dummy.position.y += 0.012;
    dummy.quaternion.setFromAxisAngle(new THREE.Vector3(tilt.z, 0, -tilt.x), 0.42);
    dummy.updateMatrix();
    hairs.setMatrixAt(i, dummy.matrix);
    dummy.quaternion.identity();
  }
  bodies.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  hairs.instanceMatrix.needsUpdate = true;

  const bArr = bodies.instanceMatrix.array;
  const hArr = heads.instanceMatrix.array;
  const rArr = hairs.instanceMatrix.array;
  let lastCrowdT = -1;
  function update(t, isMobile = mobile) {
    const step = isMobile ? 0.085 : 0.045;
    if (lastCrowdT >= 0 && t - lastCrowdT < step) return;
    lastCrowdT = t;
    for (let i = 0; i < crowd.length; i++) {
      const c = crowd[i];
      const hop = c.cheer ? Math.max(0, Math.sin(t * c.speed + c.phase)) * 0.12 : Math.sin(t * 1.5 + c.phase) * 0.015;
      const by = c.p.y + 0.38 + hop;
      const off = i * 16 + 13;
      bArr[off] = by;
      hArr[off] = by + 0.42;
      rArr[off] = by + 0.432;
    }
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    hairs.instanceMatrix.needsUpdate = true;
  }
  update(0, mobile);

  mergeStatic(g);
  return { group: g, update };
}
