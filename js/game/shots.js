import { solveShot, predict, NET_CLEAR } from './physics.js?v=8';
import { COURT } from '../scene/court.js?v=10';

// 球路表：球速（m/s，c = 蓄力 0..1）、優先弧線
export const SHOTS = {
  clear:      { name: '長球', speed: (c) => 23 + 9 * c, prefer: 'high' },
  smash:      { name: '殺球',   speed: (c) => 36 + 12 * c, prefer: 'low', deepen: true, power: true },
  jumpSmash:  { name: '跳殺',   speed: (c) => 46 + 8 * c, prefer: 'low', deepen: true, power: true },
  halfSmash:  { name: '點殺',   speed: (c) => 24 + 9 * Math.min(1, c / 0.45), prefer: 'low', deepen: true },   // 蓄力不到一半：越多越快
  drop:       { name: '吊球',   speed: () => 9.5, prefer: 'low' },
  drive:      { name: '平抽',   speed: (c) => 17 + 8 * c, prefer: 'low', deepen: true },
  block:      { name: '擋網',   speed: () => 7, prefer: 'low' },
  lift:       { name: '挑球',   speed: (c) => 19 + 7 * c, prefer: 'high' },
  net:        { name: '放網',   speed: () => 6, prefer: 'high' },
  serveHigh:  { name: '發長球', speed: (c) => 20 + 5 * c, prefer: 'high' },
  serveShort: { name: '發短球', speed: () => 6.5, prefer: 'low' },
};

const SOFT = new Set(['drop', 'block', 'net']);
const LOFT = new Set(['clear', 'lift']);
// 吊球過網的高度餘裕（公尺）：PERFECT 貼網、LATE 比較飄
const NET_MARGIN = { perfect: 0.06, good: 0.22, early: 0.45, late: 0.5 };

function netInfo(from, sol) {
  let top = from.y;
  const r = predict(from, sol.vel, { onStep: (p) => { if (p.y > top) top = p.y; return false; } });
  return { netY: r.netCross ? r.netCross.y : -1, top };
}

// 吊球的路線：在「過得了網」的路線裡，找飛得最低（出拍後往上升最少）的那條。
// 為了壓低弧線，落點可以比瞄準點深一點：PERFECT 最多深 1 m（壓得最低），GOOD 最多 0.6 m。
// 擊球點高（跳起來、球還很高就打）可以直接往下打；擊球點低就只能微微往上，越低越要往上。
const DROP_STYLE = {
  perfect: { margin: 0.04, errCap: 1.05, errW: 0.25, netW: 2.6, timeW: 2.0 },
  good:    { margin: 0.16, errCap: 0.70, errW: 0.75, netW: 1.2, timeW: 0.8 },
};
const NET_STYLE = {
  perfect: { margin: 0.03, errCap: 0.55, errW: 0.6 },
  good:    { margin: 0.14, errCap: 0.65, errW: 0.5 },
  early:   { margin: 0.32, errCap: 0.85, errW: 0.4 },
  late:    { margin: 0.38, errCap: 0.90, errW: 0.4 },
};
// 短發球專用求解：從 1.1m 發球高度打出緊貼球網、過網即開始下墜的低平弧線，
// 限制弧頂 <= 1.82m 並用細步長精搜，確保瞄準前發球線時每球高度一致、絕不忽高忽低
function solveShortServe(from, t) {
  const minZ = COURT.shortService + 0.05;
  // 若玩家瞄準位置在前發球線附近（含壓線），將求解目標微推至線內安全區，避免隨機微誤差讓求解掉出範圍
  const nearLine = Math.abs(t.z) >= COURT.shortService - 0.28;
  const tz = nearLine ? Math.sign(t.z || -1) * Math.max(Math.abs(t.z), minZ + 0.03) : t.z;
  const tx = t.x;
  const dx = tx - from.x, dz = tz - from.z, h = Math.hypot(dx, dz) || 1;
  const ux = dx / h, uz = dz / h;
  let best = null;
  const tryShot = (deg, sp) => {
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const vel = { x: ux * sp * ca, y: sp * sa, z: uz * sp * ca };
    let top = from.y, aborted = false;
    const r = predict(from, vel, {
      dt: 1 / 90,
      maxT: 1.35,
      onStep: (p) => {
        if (p.y > top) top = p.y;
        if (p.y > 1.82) { aborted = true; return true; }
        return false;
      },
    });
    if (aborted || !r.netCross || r.netCross.y < NET_CLEAR + 0.025) return;
    const land = r.pos;
    if (Math.sign(land.z) !== Math.sign(tz)) return;
    if (nearLine && Math.abs(land.z) < minZ) return;
    const err = Math.hypot(land.x - tx, land.z - tz);
    if (err > 0.55) return;
    // 優先壓低最高點與過網高度，並維持落點貼近瞄準點與俐落飛行時間
    const score = (top - NET_CLEAR) * 5.0 + (r.netCross.y - NET_CLEAR) * 3.0 + r.t * 0.45 + Math.max(0, err - 0.12) * 2.2;
    if (!best || score < best.score) {
      best = { vel, landing: { x: land.x, y: 0, z: land.z }, time: r.t, ok: true, speed: sp, score, deg };
    }
  };
  for (let deg = 6; deg <= 36; deg += 1.0) {
    for (let sp = 6.5; sp <= 14.0; sp += 0.35) tryShot(deg, sp);
    for (let sp = 14.6; sp <= 21.6; sp += 0.7) tryShot(deg, sp);
  }
  if (best) {
    const d0 = best.deg, s0 = best.speed;
    for (let deg = d0 - 1.0; deg <= d0 + 1.0; deg += 0.2) for (let sp = s0 - 0.4; sp <= s0 + 0.4; sp += 0.1) tryShot(deg, sp);
  }
  return best;
}
function lowDrop(from, t, quality, style, marginMul = 1) {
  const base = style ?? DROP_STYLE[quality];
  if (!base) return null;
  const st = marginMul === 1 ? base : { ...base, margin: Math.max(0.02, base.margin * marginMul) };
  const dx = t.x - from.x, dz = t.z - from.z, h = Math.hypot(dx, dz) || 1;
  const ux = dx / h, uz = dz / h;
  let best = null;
  const tryShot = (deg, sp) => {
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const vel = { x: ux * sp * ca, y: sp * sa, z: uz * sp * ca };
    let top = from.y;
    const r = predict(from, vel, { dt: 1 / 100, maxT: 1.8, onStep: (p) => { if (p.y > top) top = p.y; return false; } });
    if (!r.netCross || r.netCross.y < NET_CLEAR + st.margin) return;
    const land = r.pos;
    if (Math.sign(land.z) !== Math.sign(t.z)) return;
    if (st.minZ && Math.abs(land.z) < st.minZ) return;
    const err = Math.hypot(land.x - t.x, land.z - t.z);
    if (err > st.errCap) return;
    // 兼顧低弧頂、貼網高度與俐落過網時間：PERFECT 切吊快速貼網急墜，不再浮成慢速肉包
    const score = (top - from.y) * 1.4
      + (r.netCross.y - NET_CLEAR) * (st.netW ?? 1.5)
      + r.netCross.t * (st.timeW ?? 1.0)
      + Math.max(0, err - 0.35) * st.errW;
    if (!best || score < best.score) best = { vel, landing: { x: land.x, y: 0, z: land.z }, time: r.t, ok: true, speed: sp, score, deg };
  };
  // 先粗找（減量節省手機 CPU），再在最好的附近細找
  for (let deg = -22; deg <= 26; deg += 3) for (let sp = st.spMin ?? 7; sp <= 34; sp += 2.2) tryShot(deg, sp);
  if (best) {
    const d0 = best.deg, s0 = best.speed;
    for (let deg = d0 - 2.5; deg <= d0 + 2.5; deg += 0.5) for (let sp = s0 - 1.5; sp <= s0 + 1.5; sp += 0.4) tryShot(deg, sp);
  }
  return best;
}

// 放網專用求解：貼網翻滾即急墜（避免低點退化成 2m 高拋肉包）
function solveNetShot(from, t, quality, marginMul = 1) {
  const base = NET_STYLE[quality] || NET_STYLE.good;
  const margin = Math.max(0.02, base.margin * marginMul);
  const dx = t.x - from.x, dz = t.z - from.z, h = Math.hypot(dx, dz) || 1;
  const ux = dx / h, uz = dz / h;
  let best = null;
  const tryShot = (deg, sp) => {
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const vel = { x: ux * sp * ca, y: sp * sa, z: uz * sp * ca };
    let top = from.y, aborted = false;
    const r = predict(from, vel, {
      dt: 1 / 100,
      maxT: 1.6,
      onStep: (p) => {
        if (p.y > top) top = p.y;
        if (p.y > 2.55) { aborted = true; return true; }
        return false;
      },
    });
    if (aborted || !r.netCross || r.netCross.y < NET_CLEAR + margin) return;
    const land = r.pos;
    if (Math.sign(land.z) !== Math.sign(t.z)) return;
    const err = Math.hypot(land.x - t.x, land.z - t.z);
    if (err > base.errCap) return;
    const score = (r.netCross.y - NET_CLEAR) * 4.5
      + (top - NET_CLEAR) * 3.0
      + r.netCross.t * 1.4
      + Math.max(0, err - 0.15) * base.errW;
    if (!best || score < best.score) best = { vel, landing: { x: land.x, y: 0, z: land.z }, time: r.t, ok: true, speed: sp, score, deg };
  };
  for (let deg = 14; deg <= 72; deg += 3.5) for (let sp = 4.5; sp <= 16.5; sp += 1.0) tryShot(deg, sp);
  if (best) {
    const d0 = best.deg, s0 = best.speed;
    for (let deg = d0 - 2.5; deg <= d0 + 2.5; deg += 0.5) for (let sp = s0 - 0.8; sp <= s0 + 0.8; sp += 0.2) tryShot(deg, sp);
  }
  return best;
}

// 在幾種力道裡找：落點接近目標、過網高度至少 NET_CLEAR + margin，且過網最低的那條
function lowestOverNet(from, t, base, margin) {
  let best = null;
  for (let k = 0.55; k <= 1.65; k += 0.1) {
    const speed = base * k;
    const sol = solveShot(from, t, speed, { prefer: 'low' });
    if (!sol.ok) continue;
    if (Math.hypot(sol.landing.x - t.x, sol.landing.z - t.z) > 0.35) continue;
    const { netY } = netInfo(from, sol);
    if (netY < NET_CLEAR + margin) continue;
    if (!best || netY < best.netY) best = { ...sol, speed, netY };
  }
  return best;
}

// 依蓄力挑飛行時間：蓄滿約 1.25 秒（平快），沒蓄約 2.3 秒（高慢）；一定要高過對手頭頂（3.4 m 以上）
function loftByCharge(from, t, charge, type, mult) {
  const want = (type === 'lift' ? 2.5 : 2.3) - Math.min(1, Math.max(0, charge)) * (type === 'lift' ? 0.9 : 1.05);
  let best = null;
  for (let speed = 16; speed <= 40; speed += 3) {
    for (const prefer of ['low', 'high']) {
      const sol = solveShot(from, t, speed * mult, { prefer });
      if (!sol.ok) continue;
      if (Math.hypot(sol.landing.x - t.x, sol.landing.z - t.z) > 0.4) continue;
      if (netInfo(from, sol).top < 3.4) continue;
      const d = Math.abs(sol.time - want);
      if (!best || d < best.d) best = { ...sol, speed: speed * mult, d };
    }
  }
  return best;
}

export const QUALITY = {
  perfect: { label: 'PERFECT', speed: 1.06, error: 0.12 },
  good:    { label: 'GOOD',    speed: 1.0,  error: 0.45 },
  early:   { label: 'EARLY',   speed: 0.9,  error: 1.0 },
  late:    { label: 'LATE',    speed: 0.86, error: 1.1 },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// 依擊球高度 + 按鍵 + 準心決定球路與目標。dir = -1 代表打向 z<0（玩家打給電腦）
export function chooseShot({ relHeight, button, charge, aim, jumping, hitterZ, dir }) {
  const az = Math.abs(aim.z);              // 以「對手場地深度」思考，最後再乘上 dir
  let type, depth = az, x = aim.x;

  const netKill = Math.abs(hitterZ) < 2.4 && relHeight >= 1.62;
  if (relHeight >= 1.75 || (netKill && button === 'L' && az < 4.2)) {
    if (button === 'L') {
      if (jumping) type = 'jumpSmash';
      else if (az >= 4.2) type = 'clear';
      else type = (charge >= 0.45 && relHeight >= 1.75) ? 'smash' : 'halfSmash';
    } else {
      type = 'drop';
      depth = clamp(az, 0.9, 3.2);
    }
  } else if (relHeight >= 0.95) {
    // 網前、球低於網帶較多時：左鍵直接挑後場（接吊球、放網最常用）；接近網帶則平抽
    if (button === 'L' && Math.abs(hitterZ) < 2.8 && relHeight < 1.38) { type = 'lift'; depth = Math.max(az, 4.6); }
    else if (button === 'L') type = 'drive';
    else { type = 'block'; depth = clamp(az, 0.8, 2.4); }
  } else if (button === 'L') {
    type = 'lift';
    depth = Math.max(az, 4.6);
  } else if (Math.abs(hitterZ) < 2.6) {
    type = 'net';
    depth = clamp(az, 0.7, 1.4);
    x *= 0.6;
  } else {
    type = 'block';
    depth = clamp(az, 1.2, 2.6);
  }
  return { type, target: { x, y: 0, z: dir * depth } };
}

// 加上時機誤差並反算初速度
export function executeShot({ type, from, target, charge = 0.5, quality = 'good', extraError = 0, staminaFactor = 1, errorMul = 1, netMarginMul = 1 }) {
  const shot = SHOTS[type];
  const q = QUALITY[quality];
  const err = Math.max(0, q.error * errorMul + extraError);
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(Math.random()) * err;
  const t = { x: target.x + Math.cos(a) * r, y: 0, z: target.z + Math.sin(a) * r };
  let speed = shot.speed(charge) * q.speed * staminaFactor;
  let sol = solveShot(from, t, speed, { prefer: shot.prefer, deepen: shot.deepen });

  // 吊球、擋網、放網：找「剛好過網」的最低弧線。打得越好越貼網，打不好才會飄高
  if (type === 'drop') {
    const low = lowDrop(from, t, quality, null, netMarginMul);
    if (low) return { ...low, type, name: shot.name, power: false };
  }
  if (type === 'net') {
    const low = solveNetShot(from, t, quality, netMarginMul);
    if (low) return { ...low, type, name: shot.name, power: false };
  }
  if (type === 'serveShort') {
    const low = solveShortServe(from, t);
    if (low) return { ...low, type, name: shot.name, power: false };
  }
  if (SOFT.has(type)) {
    const best = lowestOverNet(from, t, shot.speed(charge) * staminaFactor, Math.max(0.02, (NET_MARGIN[quality] ?? 0.2) * netMarginMul));
    if (best) return { ...best, type, name: shot.name, power: false, speed: best.speed };
  }
  // 高遠球、挑球：蓄力決定弧線。蓄滿 = 平快的進攻高遠（球快到）；蓄得少 = 又高又慢的防守高球
  if (LOFT.has(type)) {
    const best = loftByCharge(from, t, charge, type, q.speed * staminaFactor);
    if (best) return { ...best, type, name: shot.name, power: false, speed: best.speed };
  }
  // 輕球過不了網時，自動加一點力（最多約 +70%）
  for (let i = 0; i < 4 && !sol.ok && !shot.deepen; i++) {
    speed *= 1.15;
    sol = solveShot(from, t, speed, { prefer: shot.prefer });
  }
  // 快球（殺球、點殺、平抽）在網前高度剛好略高於網帶時，太快會壓不過網：
  // 適度收一點球速並保持低弧線過網（絕不退化成高拋挑球）
  for (let i = 0; i < 8 && shot.deepen && !sol.ok && speed > 12; i++) {
    speed *= 0.86;
    sol = solveShot(from, t, speed, { prefer: shot.prefer, deepen: shot.deepen });
  }
  // 快球（殺球、平抽）從低點打，太快會壓不下來而飛出底線：
  // 比瞄準點深很多又出了底線，就自動收一點力（瞄準界外的球照樣會出界）
  const limit = Math.max(Math.abs(t.z) + 0.6, 6.6);
  for (let i = 0; i < 8 && shot.deepen && sol.ok && Math.abs(sol.landing.z) > limit; i++) {
    speed *= 0.9;
    sol = solveShot(from, t, speed, { prefer: shot.prefer, deepen: shot.deepen });
  }
  // 發短球力道很輕：飛不到瞄準點（例如過不了前發球線）就自動加一點力
  // 發球（長短都一樣）：可以在發球區裡往後站，站得遠就自動加力，落點才會到瞄準的地方
  for (let i = 0; i < 18 && (type === 'serveShort' || type === 'serveHigh') && (!sol.ok || Math.sign(sol.landing.z) !== Math.sign(t.z) || Math.abs(sol.landing.z) < Math.abs(t.z) - 0.08); i++) {
    speed *= 1.08;
    sol = solveShot(from, t, speed, { prefer: shot.prefer });
  }
  return { ...sol, type, name: shot.name, power: !!shot.power, speed };
}
