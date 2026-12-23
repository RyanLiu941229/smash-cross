// 羽球物理：重力 + 二次空氣阻力 a = -K|v|v
// K = 0.15 → 終端速度約 8 m/s（真實約 6.8，稍微調低阻力讓遊戲手感更好）
import { COURT } from '../scene/court.js?v=10';

export const G = 9.81;
export const K = 0.15;
export const NET_CLEAR = COURT.netCenterHeight + 0.05;

export function step(p, v, dt) {
  const s = Math.hypot(v.x, v.y, v.z);
  v.x -= K * s * v.x * dt;
  v.y -= (G + K * s * v.y) * dt;
  v.z -= K * s * v.z * dt;
  p.x += v.x * dt;
  p.y += v.y * dt;
  p.z += v.z * dt;
}

// 快轉模擬：回傳停止點、經過網子時的高度
// onStep(p, v, t) 回傳 true 可提早停止
export function predict(pos, vel, { stopY = 0, maxT = 6, dt = 1 / 240, onStep } = {}) {
  const p = { x: pos.x, y: pos.y, z: pos.z };
  const v = { x: vel.x, y: vel.y, z: vel.z };
  let t = 0;
  let netCross = null;
  while (t < maxT) {
    const px = p.x, py = p.y, pz = p.z;
    step(p, v, dt);
    t += dt;
    if (!netCross && pz !== 0 && Math.sign(pz) !== Math.sign(p.z)) {
      const f = pz / (pz - p.z);
      netCross = { x: px + (p.x - px) * f, y: py + (p.y - py) * f, t };
    }
    if (onStep && onStep(p, v, t)) break;
    if (p.y <= stopY && v.y < 0) break;
  }
  return { pos: p, vel: v, t, netCross };
}

const clearsNet = (r, fromZ) =>
  r.netCross ? r.netCross.y > NET_CLEAR && Math.abs(r.netCross.x) < COURT.halfWidthDoubles + 0.3 : false;

// 給定出手點、目標落點、球速，反算仰角。
// branch: 'high' 走高弧線（高遠、挑球），'low' 走平/下壓弧線（殺球、平抽、吊球）
function solveBranch(from, target, speed, branch) {
  const dx = target.x - from.x;
  const dz = target.z - from.z;
  const dist = Math.hypot(dx, dz) || 1e-3;
  const ux = dx / dist, uz = dz / dist;

  const shoot = (th) => {
    const vel = { x: ux * speed * Math.cos(th), y: speed * Math.sin(th), z: uz * speed * Math.cos(th) };
    const r = predict(from, vel, { dt: 1 / 180 });
    const R = (r.pos.x - from.x) * ux + (r.pos.z - from.z) * uz;
    return { th, vel, r, R };
  };

  const LO = -1.25, HI = 1.45, N = 28;
  const samples = [];
  for (let i = 0; i <= N; i++) samples.push(shoot(LO + ((HI - LO) * i) / N));
  let peak = 0;
  samples.forEach((s, i) => { if (s.R > samples[peak].R) peak = i; });

  if (dist >= samples[peak].R) return samples[peak];   // 打不到那麼遠：用最遠的角度（球會短）

  // 在單調區段做二分搜尋
  let a, b;
  if (branch === 'high') {
    if (dist <= samples[N].R) return samples[N];
    let i = peak; while (i < N && samples[i + 1].R > dist) i++;
    a = samples[i]; b = samples[Math.min(i + 1, N)];
  } else {
    if (dist <= samples[0].R) return samples[0];
    let i = peak; while (i > 0 && samples[i - 1].R > dist) i--;
    a = samples[Math.max(i - 1, 0)]; b = samples[i];
  }
  let lo = a.th, hi = b.th, best = a;
  const increasing = branch !== 'high';
  for (let k = 0; k < 22; k++) {
    const mid = shoot((lo + hi) / 2);
    best = mid;
    if ((mid.R < dist) === increasing) lo = mid.th; else hi = mid.th;
  }
  return best;
}

/**
 * 反算擊球初速度。
 * prefer: 'high' | 'low'；過不了網時會換另一條弧線，或（deepen=true）把落點往後移。
 * 回傳 { vel, landing, time, ok }，ok=false 代表這球會掛網。
 */
export function solveShot(from, target, speed, { prefer = 'low', deepen = false } = {}) {
  const dirZ = Math.sign(target.z - from.z) || -1;
  let s = solveBranch(from, target, speed, prefer);
  if (!clearsNet(s.r, from.z)) {
    if (deepen) {
      const t = { ...target };
      for (let i = 0; i < 16 && !clearsNet(s.r, from.z); i++) {
        t.z += dirZ * 0.45;
        s = solveBranch(from, t, speed, prefer);
      }
    }
    if (!clearsNet(s.r, from.z) && !deepen) {
      const alt = solveBranch(from, target, speed, prefer === 'high' ? 'low' : 'high');
      if (clearsNet(alt.r, from.z)) s = alt;
    }
  }
  return { vel: s.vel, landing: s.r.pos, time: s.r.t, ok: clearsNet(s.r, from.z) };
}

// 預測球第一次下降到某高度時的位置（給 AI 和擊球提示用）
export function predictAtHeight(pos, vel, h) {
  let hit = null;
  predict(pos, vel, {
    onStep: (p, v, t) => {
      if (v.y < 0 && p.y <= h) { hit = { x: p.x, y: p.y, z: p.z, t }; return true; }
      return false;
    },
  });
  return hit;
}

// 界內判定看「球頭」：球頭（畫面上半徑約 3.2 cm）只要碰到線（線寬 4.5 cm）就算界內
export const CORK_R = 0.032;
export const LINE_HALF = 0.0225;
export const IN_TOL = CORK_R + LINE_HALF;
export function isIn(x, z, side, doubles = false) {
  // side: +1 玩家場地 (z>0)，-1 對手場地；壓線算界內（雙打用 ±3.05m、單打用 ±2.59m）
  const hw = doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles;
  const lw = IN_TOL;
  return Math.abs(x) <= hw + lw && side * z >= -lw && side * z <= COURT.halfLength + lw;
}
