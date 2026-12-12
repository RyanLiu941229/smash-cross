import * as THREE from 'three';
import { toon, canvasTexture } from './materials.js?v=4';

// 卡通球員：模型面向 -z（朝網），右手持拍在 +x
// 之後換成 GLB 模型時，只要保留 root / swing() / update() 介面即可

const outlineMat = new THREE.MeshBasicMaterial({ color: '#1b1b2a', side: THREE.BackSide });

const stringTex = canvasTexture(64, 64, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1;
  for (let i = 2; i < w; i += 6) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
  }
});

function createRacket(frameColor) {
  const g = new THREE.Group();
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.2, 10), toon('#22252e'));
  grip.position.y = 0.06;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.26, 6), toon('#cfd6e0'));
  shaft.position.y = 0.29;
  const frameMat = toon(frameColor);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.008, 6, 32), frameMat);
  frame.scale.set(1, 1.28, 1);
  frame.position.y = 0.55;
  const strings = new THREE.Mesh(
    new THREE.CircleGeometry(0.1, 24),
    new THREE.MeshBasicMaterial({ map: stringTex, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
  );
  strings.scale.copy(frame.scale);
  strings.position.copy(frame.position);
  for (const m of [grip, shaft, frame]) m.castShadow = true;
  g.add(grip, shaft, frame, strings);
  return g;
}

export function createPlayer(o) {
  const root = new THREE.Group();
  // 魚躍用：先轉向撲出去的方向（diveYaw），再以腳為支點往前倒（divePitch）
  const diveYawG = new THREE.Group();
  const divePitchG = new THREE.Group();
  const body = new THREE.Group();
  root.add(diveYawG);
  diveYawG.add(divePitchG);
  divePitchG.add(body);

  const mat = {
    skin: toon(o.skin ?? '#f4c9a4'),
    shirt: toon(o.shirt),
    trim: toon(o.trim ?? '#ffffff'),
    shorts: toon(o.shorts),
    hair: toon(o.hair),
    shoe: toon(o.shoes ?? '#ffffff'),
    sock: toon('#ffffff'),
    eye: new THREE.MeshBasicMaterial({ color: '#1d1b26' }),
  };

  const mesh = (geo, m, parent, x = 0, y = 0, z = 0, outline = true) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x, y, z);
    me.castShadow = true;
    parent.add(me);
    if (outline) {
      const ol = new THREE.Mesh(geo, outlineMat);
      ol.scale.setScalar(1.08);
      me.add(ol);
    }
    return me;
  };

  // 腿
  const hipY = 0.8;
  const leg = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(0.1 * side, hipY, 0);
    body.add(pivot);
    mesh(new THREE.CapsuleGeometry(0.075, 0.5, 4, 10), mat.skin, pivot, 0, -0.36, 0);
    mesh(new THREE.CapsuleGeometry(0.082, 0.05, 4, 10), mat.sock, pivot, 0, -0.65, 0, false);
    mesh(new THREE.BoxGeometry(0.14, 0.09, 0.27), mat.shoe, pivot, 0, -0.76, -0.045);
    return pivot;
  };
  const legL = leg(-1);
  const legR = leg(1);

  // 軀幹
  mesh(new THREE.CylinderGeometry(0.2, 0.235, 0.28, 14), mat.shorts, body, 0, 0.8, 0);
  const torso = mesh(new THREE.CapsuleGeometry(0.2, 0.26, 4, 14), mat.shirt, body, 0, 1.12, 0);
  torso.scale.set(1.1, 1, 0.8);
  mesh(new THREE.TorusGeometry(0.1, 0.02, 6, 16), mat.trim, body, 0, 1.36, 0, false).rotation.x = Math.PI / 2;

  // 頭
  const head = new THREE.Group();
  head.position.set(0, 1.58, 0);
  body.add(head);
  mesh(new THREE.SphereGeometry(0.19, 20, 16), mat.skin, head);
  for (const s of [-1, 1]) {
    const eye = mesh(new THREE.SphereGeometry(0.026, 10, 8), mat.eye, head, s * 0.068, 0.0, -0.172, false);
    eye.scale.set(0.8, 1.25, 0.5);
  }
  const cap = mesh(new THREE.SphereGeometry(0.205, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), mat.hair, head, 0, 0.01, 0.01);
  cap.rotation.x = 0.42;
  if (o.hairStyle === 'spiky') {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const spike = mesh(new THREE.ConeGeometry(0.06, 0.16, 6), mat.hair, head, Math.cos(a) * 0.1, 0.19, Math.sin(a) * 0.1 + 0.02, false);
      spike.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6);
    }
  } else if (o.hairStyle === 'ponytail') {
    mesh(new THREE.SphereGeometry(0.075, 12, 10), mat.hair, head, 0, 0.1, 0.19);
    const tail = mesh(new THREE.CapsuleGeometry(0.055, 0.22, 4, 10), mat.hair, head, 0, -0.07, 0.25);
    tail.rotation.x = 0.35;
    mesh(new THREE.TorusGeometry(0.05, 0.016, 6, 12), toon(o.accent ?? '#ff6fb5'), head, 0, 0.06, 0.22, false);
  }

  // 手臂：pivot 在肩膀，rotation.x 正值把手往前（-z）抬
  const arm = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(0.28 * side, 1.3, 0);
    body.add(pivot);
    mesh(new THREE.CapsuleGeometry(0.058, 0.4, 4, 10), mat.skin, pivot, 0, -0.26, 0);
    mesh(new THREE.CapsuleGeometry(0.068, 0.08, 4, 10), mat.shirt, pivot, 0, -0.06, 0);
    mesh(new THREE.SphereGeometry(0.065, 10, 8), mat.skin, pivot, 0, -0.52, 0);
    return pivot;
  };
  const armL = arm(-1);
  const armR = arm(1);

  const racket = createRacket(o.racket ?? '#ff4d6d');
  racket.position.set(0, -0.54, 0);
  armR.add(racket);

  // 腳下陰影（比即時陰影更穩定，手機版也能用）
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 24),
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.012;
  root.add(blob);

  // ---- 動畫 ----
  // 姿勢 = 右手臂 x/z、球拍 x、身體扭轉
  const POSE = {
    ready: { ax: 0.85, az: 0.32, rx: -1.05, tw: 0 },
    overWind: { ax: 3.0, az: 0.15, rx: -1.9, tw: 0.55 },
    overHit: { ax: 0.45, az: 0.15, rx: -0.4, tw: -0.35 },
    underWind: { ax: -0.7, az: 0.45, rx: -2.0, tw: 0.45 },
    underHit: { ax: 1.9, az: 0.3, rx: -1.2, tw: -0.3 },
  };
  const STRIKE_HIT = 0.07;   // 揮拍開始到擊中的時間
  const STRIKE_LEN = 0.42;
  let windK = 0, windTarget = 0, windKind = 'over';
  let strikeT = -1, strikeKind = 'over', strikeFrom = null;
  let autoT = -1;            // 選單自動對打用
  let runPhase = 0;
  let idleT = Math.random() * 10;
  let jumpY = 0;

  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => t * t * (3 - 2 * t);
  const mix = (A, B, t) => ({ ax: lerp(A.ax, B.ax, t), az: lerp(A.az, B.az, t), rx: lerp(A.rx, B.rx, t), tw: lerp(A.tw, B.tw, t) });
  const current = () => mix(POSE.ready, windKind === 'over' ? POSE.overWind : POSE.underWind, ease(windK));

  function setWindup(on, kind = 'over') {
    windTarget = on ? 1 : 0;
    if (on && strikeT < 0) windKind = kind;
  }
  function strike(kind = 'over') {
    strikeFrom = windK > 0.05 && windKind === kind ? current() : mix(POSE.ready, kind === 'over' ? POSE.overWind : POSE.underWind, 0.6);
    strikeKind = kind;
    strikeT = 0;
    windK = 0; windTarget = 0;
  }
  // 選單用：自動引拍 + 揮拍，擊中點在呼叫後 SWING_HIT_TIME 秒
  function swing() { autoT = 0; setWindup(true, 'over'); }
  function setJump(y) { jumpY = y; }
  // k: 0 站立 → 1 完全撲倒；yaw：撲出方向（相對於球員面向）
  let diveK = 0, diveYaw = 0;
  function setDive(k, yaw = diveYaw) { diveK = k; diveYaw = yaw; }
  function isBusy() { return strikeT >= 0; }

  function update(dt, speed = 0) {
    if (autoT >= 0) {
      autoT += dt;
      if (autoT >= 0.16) { autoT = -1; strike('over'); }
    }
    windK = THREE.MathUtils.clamp(windK + Math.sign(windTarget - windK) * dt / 0.16, 0, 1);
    idleT += dt;
    runPhase += dt * (4 + speed * 3.2);
    const run = Math.min(speed / 3, 1);

    // 準備姿勢：微蹲、前傾、輕微彈動
    body.position.y = -0.04 + Math.sin(idleT * 4) * 0.012 * (1 - run) + Math.abs(Math.sin(runPhase)) * 0.05 * run;
    body.rotation.x = -0.1 - run * 0.08;
    legL.rotation.x = Math.sin(runPhase) * 0.7 * run + 0.12;
    legR.rotation.x = -Math.sin(runPhase) * 0.7 * run + 0.12;
    legL.rotation.z = -0.06;
    legR.rotation.z = 0.06;
    armL.rotation.x = 0.55 - Math.sin(runPhase) * 0.4 * run;
    armL.rotation.z = -0.35;

    let pose = current();
    if (strikeT >= 0) {
      strikeT += dt;
      const hitPose = strikeKind === 'over' ? POSE.overHit : POSE.underHit;
      if (strikeT < STRIKE_HIT * 1.3) {
        pose = mix(strikeFrom, hitPose, Math.min(strikeT / (STRIKE_HIT * 1.3), 1));
      } else if (strikeT < STRIKE_LEN) {
        pose = mix(hitPose, POSE.ready, ease((strikeT - STRIKE_HIT * 1.3) / (STRIKE_LEN - STRIKE_HIT * 1.3)));
      } else {
        strikeT = -1;
      }
    }
    armR.rotation.x = pose.ax;
    armR.rotation.z = pose.az;
    racket.rotation.x = pose.rx;
    racket.rotation.z = 0.15;
    body.rotation.y = pose.tw;
    head.rotation.y = -pose.tw * 0.6;

    // 跳躍：身體離地、腿收起、影子留在地上
    body.position.y += jumpY;
    if (jumpY > 0.02) {
      legL.rotation.x = 0.7; legR.rotation.x = -0.2;
    }
    blob.scale.setScalar(1 - Math.min(jumpY, 0.6) * 0.6);

    // 魚躍：整個人朝撲出方向倒下，雙手往前伸
    const k = ease(Math.min(diveK, 1));
    diveYawG.rotation.y = diveYaw * Math.min(1, diveK * 4);
    divePitchG.rotation.x = -1.32 * k;
    divePitchG.position.y = 0.22 * k;
    if (k > 0.01) {
      armR.rotation.x = lerp(armR.rotation.x, 2.95, k);
      armR.rotation.z = lerp(armR.rotation.z, 0.2, k);
      racket.rotation.x = lerp(racket.rotation.x, -1.7, k);
      armL.rotation.x = lerp(armL.rotation.x, 2.7, k);
      armL.rotation.z = lerp(armL.rotation.z, -0.3, k);
      legL.rotation.x = lerp(legL.rotation.x, -0.25, k);
      legR.rotation.x = lerp(legR.rotation.x, 0.1, k);
      body.rotation.y *= 1 - k;
      head.rotation.x = 0.9 * k;    // 身體趴下時抬頭看前方
    } else {
      head.rotation.x = 0;
    }
  }

  update(0);
  return { root, swing, setWindup, strike, setJump, setDive, isBusy, update, SWING_HIT_TIME: 0.16 + STRIKE_HIT };
}
