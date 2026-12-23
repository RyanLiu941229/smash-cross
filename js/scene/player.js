import * as THREE from 'three';
import { toon, canvasTexture } from './materials.js?v=4';

// 卡通球員：模型面向 -z（朝網），右手持拍在 +x
// 正式角色是 Blender 做的 low poly 模型（assets/chars/*.json，見 loadCharacters）；
// 下面的 createBlockPlayer 是舊的方塊人，模型載入失敗時才會用到。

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

export function createBlockPlayer(o) {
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
  function setAppearance(next) {
    if (next.shirt) mat.shirt.color.set(next.shirt);
    if (next.trim) mat.trim.color.set(next.trim);
    if (next.shorts) mat.shorts.color.set(next.shorts);
    if (next.hair) mat.hair.color.set(next.hair);
    if (next.shoes) mat.shoe.color.set(next.shoes);
  }
  return { root, swing, setWindup, strike, setJump, setDive, setAppearance, isBusy, update, SWING_HIT_TIME: 0.16 + STRIKE_HIT };
}

// ================================================================ low poly 角色（Blender 做的模型＋動作）
// 資料由 Blender 的 smash_cross_export.py 匯出：char_M.json、char_F.json（網格、骨架、權重）、anims.json（動作）
const CHAR_VER = 2;
let CHAR = null;

// 上半身骨頭：揮拍時只換上半身，腳可以繼續跑
const UPPER = new Set(['spine', 'chest', 'neck', 'head', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R',
  'forearm_L', 'forearm_R', 'hand_L', 'hand_R']);
const FEMALE_HAIR = new Set(['ponytail', 'bob', 'bun']);

export async function loadCharacters(base = './assets/chars/') {
  try {
    const get = (n) => fetch(`${base}${n}?v=${CHAR_VER}`).then((r) => { if (!r.ok) throw new Error(n); return r.json(); });
    const [M, F, anims] = await Promise.all([get('char_M.json'), get('char_F.json'), get('anims.json')]);
    CHAR = { M: prepChar(M), F: prepChar(F), clips: prepClips(anims) };
  } catch (e) {
    console.warn('角色模型載入失敗，改用方塊人', e);
    CHAR = null;
  }
  return !!CHAR;
}

function prepChar(d) {
  const parts = {};
  for (const p of d.parts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p.position, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(p.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(p.skinWeight, 4));
    g.setIndex(p.index);
    g.computeVertexNormals();          // 描邊用的平滑法線（表面本身用平面著色）
    p.groups.forEach((gr, i) => g.addGroup(gr.start, gr.count, i));
    // 描邊與陰影用：同一份頂點，但全部零件合成一次繪製（去掉不需要描邊的零件）
    const og = new THREE.BufferGeometry();
    for (const k of Object.keys(g.attributes)) og.setAttribute(k, g.attributes[k]);
    og.setIndex(p.groups.filter((gr) => !NO_OUTLINE.has(gr.mat)).flatMap((gr) => p.index.slice(gr.start, gr.start + gr.count)));
    parts[p.name] = { geo: g, outline: og, mats: p.groups.map((x) => x.mat) };
  }
  return { bones: d.bones, parts, colors: d.colors };
}

function prepClips(anims) {
  const clips = {};
  for (const [name, a] of Object.entries(anims)) {
    const dt = 1 / a.fps;
    const n = a.frames + (a.loop ? 1 : 0);                 // 循環動作補上回到第一格
    const times = Array.from({ length: n }, (_, i) => i * dt);
    const U = [], L = [];
    for (const [bone, tr] of Object.entries(a.tracks)) {
      const list = UPPER.has(bone) ? U : L;
      if (tr.q.length === 4) list.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, [0], tr.q));
      else list.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, a.loop ? tr.q.concat(tr.q.slice(0, 4)) : tr.q));
      if (tr.p) {
        if (tr.p.length === 3) list.push(new THREE.VectorKeyframeTrack(`${bone}.position`, [0], tr.p));
        else list.push(new THREE.VectorKeyframeTrack(`${bone}.position`, times, a.loop ? tr.p.concat(tr.p.slice(0, 3)) : tr.p));
      }
    }
    const dur = (n - 1) * dt;
    clips[name] = { U: new THREE.AnimationClip(name + '_U', dur, U), L: new THREE.AnimationClip(name + '_L', dur, L), dur, loop: a.loop };
  }
  return clips;
}

// 描邊：背面往外推一點（跟著骨架變形）
// glow：技能發動時輪廓線變成發光的顏色並加粗，身體邊緣也透出同色的光（每位球員一份，共用同一個著色器）
function makeOutlineMat(glow) {
  const m = new THREE.MeshBasicMaterial({ color: '#1b1b2a', side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = glow.color; sh.uniforms.uGlowK = glow.k;
    sh.vertexShader = `uniform float uGlowK;\n${sh.vertexShader}`.replace('#include <skinning_vertex>',
      '#include <skinning_vertex>\n\ttransformed += normalize( objectNormal ) * ( 0.011 + 0.009 * uGlowK );');
    sh.fragmentShader = `uniform vec3 uGlow; uniform float uGlowK;\n${sh.fragmentShader}`.replace('#include <opaque_fragment>',
      'outgoingLight = mix( outgoingLight, uGlow * 1.25, uGlowK );\n\t#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'sc-outline';
  return m;
}
function addRim(m, glow) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = glow.color; sh.uniforms.uGlowK = glow.k;
    sh.fragmentShader = `uniform vec3 uGlow; uniform float uGlowK;\n${sh.fragmentShader}`.replace('#include <opaque_fragment>',
      'float rimK = pow( 1.0 - clamp( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0, 1.0 ), 2.2 );\n\toutgoingLight += uGlow * rimK * uGlowK * 0.85;\n\t#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'sc-rim';
  return m;
}
const NO_OUTLINE = new Set(['Strings', 'StringLine', 'Eye', 'Brow', 'Mouth']);

export function createPlayer(o) {
  return CHAR ? createModelPlayer(o) : createBlockPlayer(o);
}

function createModelPlayer(o) {
  const root = new THREE.Group();
  const diveYawG = new THREE.Group();     // 魚躍：先轉向撲出去的方向（往前倒的動作在骨架裡）
  root.add(diveYawG);

  // 腳下陰影
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 24),
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.012;
  root.add(blob);

  const LOCO = ['idle', 'run', 'back', 'shuffleL', 'shuffleR'];
  const NATURAL = { idle: 0, run: 2.4, back: 1.5, shuffleL: 1.3, shuffleR: 1.3 };   // 動作原本的移動速度（公尺／秒）
  const STRIKE_HIT = 0.07;   // 揮拍開始到擊中的時間
  const STRIKE_LEN = 0.42;
  const darker = (c, k) => '#' + new THREE.Color(c).multiplyScalar(k).getHexString();
  const identity = new THREE.Matrix4();

  let model = null;
  let mixer = null;
  let A = {};
  let ownMats = [];
  const glow = { color: { value: new THREE.Color('#ffffff') }, k: { value: 0 } };
  const outlineSkinMat = makeOutlineMat(glow);
  let handBone = null;
  const headLocal = new THREE.Vector3();        // 拍面中心在手骨裡的位置

  function buildRig(opt) {
    if (mixer) { mixer.stopAllAction(); mixer = null; }
    if (model) { diveYawG.remove(model); model = null; }
    for (const m of ownMats) m.dispose();
    ownMats = [];

    const sex = opt.sex ?? (FEMALE_HAIR.has(opt.hairStyle) ? 'F' : 'M');
    const C = CHAR[sex];
    const hair = C.parts['Hair_' + opt.hairStyle] ? opt.hairStyle : (sex === 'M' ? 'crew' : 'ponytail');
    const bottom = opt.bottom && C.parts[opt.bottom] ? opt.bottom : (sex === 'F' ? 'Skirt' : 'Shorts');

    // 先在獨立群組內計算 rest-pose 並完成 bind，最後再掛到 diveYawG，避免繼承 root 位移／旋轉造成骨架錯亂
    model = new THREE.Group();

    // 骨架
    const bones = C.bones.map((b) => {
      const bo = new THREE.Bone();
      bo.name = b.name;
      bo.position.fromArray(b.pos);
      bo.quaternion.fromArray(b.quat);
      return bo;
    });
    C.bones.forEach((b, i) => (b.parent >= 0 ? bones[b.parent] : model).add(bones[i]));
    model.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);

    // 材質（依名稱換色）
    const col = {
      ...C.colors,
      ...(opt.skin && { Skin: opt.skin }),
      ...(opt.shirt && { Shirt: opt.shirt }),
      ...(opt.trim && { Trim: opt.trim }),
      ...(opt.shorts && { Bottom: opt.shorts }),
      ...(opt.hair && { Hair: opt.hair, Brow: opt.brow ?? darker(opt.hair, 0.7) }),
      ...(opt.accent && { HairTie: opt.accent }),
      ...(opt.shoes && { Shoe: opt.shoes }),
      ...(opt.sole && { Sole: opt.sole }),
      ShoeAccent: opt.shoeAccent ?? opt.shirt ?? C.colors.ShoeAccent,
      ...(opt.racket && { RacketFrame: opt.racket }),
    };
    const mats = {};
    const matFor = (name) => {
      if (mats[name]) return mats[name];
      const c = col[name] ?? '#ff00ff';
      let m;
      if (name === 'Strings') m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
      else if (name === 'StringLine') m = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
      else if (name === 'Eye') m = new THREE.MeshBasicMaterial({ color: c });
      else m = addRim(toon(c), glow);
      ownMats.push(m);
      return (mats[name] = m);
    };

    for (const name of ['Body', 'Shirt', 'Socks', 'Shoes', 'Racket', bottom, 'Hair_' + hair]) {
      const P = C.parts[name];
      if (!P) continue;
      const m = new THREE.SkinnedMesh(P.geo, P.mats.map(matFor));
      m.frustumCulled = false;
      model.add(m);
      m.bind(skeleton, identity);
      const ol = new THREE.SkinnedMesh(P.outline, outlineSkinMat);
      ol.castShadow = true;
      ol.frustumCulled = false;
      model.add(ol);
      ol.bind(skeleton, identity);
    }

    // 拍面中心（特效的揮拍拖尾要跟著它）
    handBone = bones[C.bones.findIndex((b) => b.name === 'hand_R')] ?? null;
    if (handBone && C.parts.Racket) {
      const R = C.parts.Racket, pa = R.geo.attributes.position, v = new THREE.Vector3();
      const gi = R.mats.indexOf('Strings'), gr = R.geo.groups[Math.max(0, gi)];
      headLocal.set(0, 0, 0);
      for (let i = gr.start; i < gr.start + gr.count; i++) headLocal.add(v.fromBufferAttribute(pa, R.geo.index.getX(i)));
      headLocal.divideScalar(gr.count).applyMatrix4(new THREE.Matrix4().copy(handBone.matrixWorld).invert());
    }

    diveYawG.add(model);

    // 動作
    mixer = new THREE.AnimationMixer(model);
    A = {};
    for (const [n, c] of Object.entries(CHAR.clips)) {
      const mk = (clip) => {
        const a = mixer.clipAction(clip);
        a.setLoop(c.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
        a.clampWhenFinished = true;
        a.timeScale = c.loop ? 1 : 0;      // 非循環的動作由程式直接指定時間
        a.play();
        a.setEffectiveWeight(n === 'idle' ? 1 : 0);
        return a;
      };
      A[n] = { U: mk(c.U), L: mk(c.L), dur: c.dur, wU: n === 'idle' ? 1 : 0, wL: n === 'idle' ? 1 : 0 };
      A[n].U.time = A[n].L.time = Math.random() * (c.loop ? c.dur : 0);
    }
  }
  buildRig(o);

  let windK = 0, windTarget = 0, windKind = 'over';
  let strikeT = -1, strikeKind = 'over';
  let autoT = -1;
  let jumpY = 0;
  let diveK = 0, diveYaw = 0;
  let px = null, pz = 0;
  const mv = new THREE.Vector2();

  function setWindup(on, kind = 'over') {
    windTarget = on ? 1 : 0;
    if (on && strikeT < 0) windKind = kind;
  }
  function strike(kind = 'over') {
    strikeKind = kind;
    strikeT = 0;
    windK = 0; windTarget = 0;
  }
  function swing() { autoT = 0; setWindup(true, 'over'); }
  function setJump(y) { jumpY = y; }
  function setDive(k, yaw = diveYaw) { diveK = k; diveYaw = yaw; }
  function setAppearance(next) { buildRig(next); update(0); }
  function isBusy() { return strikeT >= 0; }

  const clampT = (n, t) => Math.min(Math.max(t, 0), A[n].dur - 1e-4);

  function update(dt, speed = 0) {
    if (autoT >= 0) {
      autoT += dt;
      if (autoT >= 0.16) { autoT = -1; strike('over'); }
    }
    windK = THREE.MathUtils.clamp(windK + Math.sign(windTarget - windK) * dt / 0.16, 0, 1);
    if (strikeT >= 0) {
      strikeT += dt;
      if (strikeT >= STRIKE_LEN) strikeT = -1;
    }

    // 移動方向（角色自己的座標：-z 是前方、+x 是右手邊）
    if (dt > 0) {
      const p = root.position;
      if (px !== null) {
        let vx = (p.x - px) / dt, vz = (p.z - pz) / dt;
        if (vx * vx + vz * vz > 15 * 15) vx = vz = 0;      // 換場、重新站位時瞬移
        const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y);
        const k = 1 - Math.exp(-dt * 12);
        mv.x += (c * vx - s * vz - mv.x) * k;
        mv.y += (s * vx + c * vz - mv.y) * k;
      }
      px = p.x; pz = p.z;
    }
    const sp = mv.length();
    const moveK = THREE.MathUtils.clamp((sp - 0.15) / 1.0, 0, 1);
    const fwd = -mv.y, side = mv.x;
    const den = Math.abs(fwd) + Math.abs(side) || 1;
    const target = {};
    for (const n of LOCO) target[n] = { U: 0, L: 0 };
    const loco = {
      idle: 1 - moveK,
      run: moveK * Math.max(0, fwd) / den,
      back: moveK * Math.max(0, -fwd) / den,
      shuffleR: moveK * Math.max(0, side) / den,
      shuffleL: moveK * Math.max(0, -side) / den,
    };

    // 上半身／下半身各自要播的動作
    const air = jumpY > 0.02;
    let up = null, upT = 0, lo = null, loT = 0, loW = 0;
    if (diveK > 0.001) {
      up = lo = 'dive'; upT = loT = Math.min(diveK, 1) * A.dive.dur; loW = 1;
    } else {
      if (strikeT >= 0) {
        up = air && strikeKind === 'over' ? 'jump_strike' : strikeKind + '_strike'; upT = strikeT;
      } else if (windK > 0.001) {
        up = windKind + '_wind'; upT = windK * A[up].dur;
      } else if (air) {
        up = 'jump'; upT = 0;
      }
      if (air) {
        lo = up === 'jump_strike' ? 'jump_strike' : 'jump'; loT = lo === 'jump' ? 0 : upT; loW = 1;
      } else if (up && up !== 'jump') {
        lo = up; loT = upT; loW = 1 - moveK;          // 站著揮拍：整個身體一起動；邊跑邊揮：腳繼續跑
      }
    }
    if (up) { target[up] = target[up] || { U: 0, L: 0 }; target[up].U = 1; A[up].U.time = clampT(up, upT); }
    if (lo) { target[lo] = target[lo] || { U: 0, L: 0 }; target[lo].L = loW; A[lo].L.time = clampT(lo, loT); }

    // 平滑切換權重；疊加動作蓋過移動動作
    const fast = 1 - Math.exp(-dt * 28), slow = 1 - Math.exp(-dt * 10);
    let ovU = 0, ovL = 0;
    for (const n in A) {
      if (LOCO.includes(n)) continue;
      const t = target[n] || { U: 0, L: 0 };
      A[n].wU += (t.U - A[n].wU) * (dt > 0 ? fast : 1);
      A[n].wL += (t.L - A[n].wL) * (dt > 0 ? fast : 1);
      ovU += A[n].wU; ovL += A[n].wL;
    }
    const restU = Math.max(0, 1 - ovU), restL = Math.max(0, 1 - ovL);
    for (const n of LOCO) {
      A[n].wU += (loco[n] - A[n].wU) * (dt > 0 ? slow : 1);
      A[n].wL = A[n].wU;
      const ts = n === 'idle' ? 1 : THREE.MathUtils.clamp(sp / NATURAL[n], 0.7, 2.2);
      A[n].U.timeScale = A[n].L.timeScale = ts;
    }
    for (const n in A) {
      const loc = LOCO.includes(n);
      A[n].U.setEffectiveWeight(loc ? A[n].wU * restU : A[n].wU);
      A[n].L.setEffectiveWeight(loc ? A[n].wL * restL : A[n].wL);
    }
    mixer.update(dt);

    // 跳躍：整個人離地，影子留在地上；魚躍轉向
    model.position.y = jumpY;
    blob.scale.setScalar(1 - Math.min(jumpY, 0.6) * 0.6);
    diveYawG.rotation.y = diveYaw * Math.min(1, diveK * 4);
  }

  // 技能光：color 顏色、k 強度 0–1
  function setGlow(color, k) { glow.k.value = k; if (color) glow.color.value.copy(color); }
  // 拍面中心的世界座標
  function racketHead(out) {
    if (!handBone) return out.set(root.position.x + 0.3, 1.5, root.position.z);
    handBone.updateWorldMatrix(true, false);
    return out.copy(headLocal).applyMatrix4(handBone.matrixWorld);
  }

  update(0);
  return { root, swing, setWindup, strike, setJump, setDive, setAppearance, isBusy, update, setGlow, racketHead, SWING_HIT_TIME: 0.16 + STRIKE_HIT };
}

// ================================================================ 外觀視窗專用 3D 即時旋轉預覽器
export function createAppearancePreview(canvas, initialOpts) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#f2f7ff', '#3a4978', 1.75));
  const key = new THREE.DirectionalLight('#fff6e5', 2.2);
  key.position.set(2.2, 4.2, 3.6);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#8ec5ff', 0.85);
  rim.position.set(-2.4, 2.8, -2.5);
  scene.add(rim);

  // 腳下柔和展示圓盤
  const ped = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.68, 0.05, 32),
    new THREE.MeshBasicMaterial({ color: '#dce6fb', transparent: true, opacity: 0.72 }),
  );
  ped.position.y = -0.025;
  scene.add(ped);
  const pedRing = new THREE.Mesh(
    new THREE.RingGeometry(0.61, 0.65, 32),
    new THREE.MeshBasicMaterial({ color: '#6b95ff', transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
  );
  pedRing.rotation.x = -Math.PI / 2;
  pedRing.position.y = 0.002;
  scene.add(pedRing);

  const player = createPlayer(initialOpts);
  player.root.rotation.y = Math.PI - 0.25;   // 正面朝向鏡頭略帶角度
  scene.add(player.root);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
  camera.position.set(0, 1.05, 3.35);
  camera.lookAt(0, 0.92, 0);

  let raf = 0;
  let lastT = 0;
  let yaw = Math.PI - 0.25;
  let targetYaw = yaw;

  function resize() {
    const parent = canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth, h = parent.clientHeight;
    if (w < 10 || h < 10) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function renderFrame() {
    player.root.rotation.y = yaw;
    player.update(0, 0);
    renderer.render(scene, camera);
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = lastT ? Math.min((now - lastT) / 1000, 0.05) : 0.016;
    lastT = now;
    yaw += (targetYaw - yaw) * (1 - Math.exp(-dt * 14));
    player.root.rotation.y = yaw;
    player.update(dt, 0);
    renderer.render(scene, camera);
  }

  return {
    start() {
      resize();
      renderFrame();
      if (!raf) { lastT = 0; raf = requestAnimationFrame(tick); }
    },
    stop() {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    },
    update(opts) { player.setAppearance(opts); },
    rotateBy(deltaRad) { targetYaw += deltaRad; },
    resetRotation() { targetYaw = Math.PI - 0.25; },
    resize,
  };
}
