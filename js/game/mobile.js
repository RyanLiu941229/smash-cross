import { predict } from './physics.js?v=7';

// ===================== 手機玩法 =====================
// 1. TouchControls：辨識手指滑動（上滑／下滑、斜的角度、滑的長度與速度）
// 2. AutoMover：玩家的角色自動跑位（手機上只要負責「什麼時候、往哪裡打」）

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const isTouchDevice = () =>
  matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;

const FAST_SWIPE = 1.8;           // 每秒滑過 1.8 個畫面短邊以上算「快速一撥」
const STALE_TOUCH_MS = 2200;      // 觸控遺失 pointerup 時自動釋放，永不卡死滑動

export class TouchControls {
  constructor({ onSwipe, onTouchMode, onPreview }) {
    this.onSwipe = onSwipe;
    this.onPreview = onPreview;
    this.onTouchMode = onTouchMode;
    this.active = null;
    this.enabled = false;           // 比賽進行中才辨識滑動
    this.trail = document.getElementById('swipe-trail');

    const skip = (e) => e.target?.closest?.('button, .hud-hotbar, .touch-pause, .modal, .pause, input, a');
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.onTouchMode?.();
      if (!this.enabled || skip(e)) return;
      const now = performance.now();
      // 若上一筆滑動已出手、逾時或同 pointerId 殘留，直接覆寫避免手機觸控鎖死
      if (this.active) {
        if (this.active.fired || this.active.id === e.pointerId || (now - this.active.t0) > STALE_TOUCH_MS) {
          this.active = null;
        } else {
          return;
        }
      }
      this.active = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: now };
    }, { passive: true });
    window.addEventListener('pointermove', (e) => {
      const a = this.active;
      if (!a || e.pointerId !== a.id) return;
      if (!this.enabled) { this.cancel(); return; }
      a.x = e.clientX; a.y = e.clientY;
      if (a.fired) return;
      this.drawTrail(a, false);
      this.onPreview?.(this.read(a));          // 滑的同時在球場上顯示落點
      // 手指還沒放開也可以出手：已經滑出夠長、又滑了 0.2 秒就直接算（反應比較快）
      if ((performance.now() - a.t0) / 1000 > 0.2 && this.read(a)) this.fire(a);
    }, { passive: true });
    const end = (e) => {
      const a = this.active;
      if (!a || e.pointerId !== a.id) return;
      this.active = null;
      if (a.fired) return;
      if (e.type === 'pointercancel' || !this.enabled) { this.hideTrail(); this.onPreview?.(null); return; }
      a.x = e.clientX; a.y = e.clientY;
      if (this.read(a)) this.fire(a);
      else { this.hideTrail(); this.onPreview?.(null); }          // 太短 → 不算
    };
    window.addEventListener('pointerup', end, { passive: true });
    window.addEventListener('pointercancel', end, { passive: true });
    window.addEventListener('blur', () => this.cancel());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancel(); });
  }

  cancel() {
    this.active = null;
    this.hideTrail();
    this.onPreview?.(null);
  }

  // 把一次滑動換成：方向、左右、深淺、力道。太短回傳 null
  read(a) {
    const dx = a.x - a.x0, dy = a.y - a.y0;
    const dist = Math.hypot(dx, dy);
    const minDim = Math.min(window.innerWidth, window.innerHeight);
    if (!Number.isFinite(dist) || dist < minDim * 0.05) return null;
    const dur = Math.max(0.05, (performance.now() - a.t0) / 1000);
    // 左右看「角度」：正上／正下是中間，斜 45° 就是邊線（不用滑很寬）
    const ang = Math.atan2(dx, Math.abs(dy));                     // 0 = 垂直，正值往右
    const side = clamp((Math.abs(ang) - 0.09) / (0.70 - 0.09), 0, 1);  // 5° 以內當正中、40° 以上到邊
    return {
      dir: dy <= 0 ? 'up' : 'down',
      sx: Math.sign(ang) * side,
      ux: dx / dist, uy: dy / dist,        // 滑動的實際方向（螢幕座標）
      // 深淺看滑的總長度：0..1 對應場內近到遠（比照電腦版瞄準框，不再輕易拉出界）
      m: clamp(dist / Math.min(window.innerHeight * 0.42, window.innerWidth * 0.78), 0, 1),
      power: clamp((dist / minDim / dur - 0.8) / 3, 0.2, 1),
      // 滑動速度（每秒滑過幾個畫面短邊）：快速一撥 = 殺球，慢慢推 = 高遠球
      fast: dist / minDim / dur >= FAST_SWIPE,
    };
  }

  fire(a) {
    const s = this.read(a);
    if (!s) return;
    a.fired = true;
    this.drawTrail(a, true);
    this.onSwipe?.(s);
  }

  drawTrail(a, done) {
    const t = this.trail;
    if (!t) return;
    const dx = a.x - a.x0, dy = a.y - a.y0;
    t.style.left = `${a.x0}px`;
    t.style.top = `${a.y0}px`;
    t.style.width = `${Math.hypot(dx, dy)}px`;
    t.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    t.className = `swipe-trail show ${dy <= 0 ? 'up' : 'down'}${done ? ' done' : ''}`;
    if (done) {
      clearTimeout(this.fade);
      this.fade = setTimeout(() => this.hideTrail(), 260);
    }
  }

  hideTrail() { if (this.trail) this.trail.className = 'swipe-trail'; }
}

// 玩家這一側（z > 0）的自動跑位：即時同步當前速度／耐力／力竭／時滯，
// 納入起步與折返慣性，必要時果斷衝刺、穩步到位且絕不反覆抽動
const BASE = { x: 0, z: 3.9 };
const DEFAULT_LIMITS = { x: 3.3, zMin: 0.45, zMax: 7.3 };

function travelTime(dx, dz, needDist, maxSpeed, accel, vx, vz) {
  if (needDist <= 0.01) return 0;
  const sp = Math.max(0.6, Number.isFinite(maxSpeed) ? maxSpeed : 4.0);
  const acc = Math.max(4, Number.isFinite(accel) ? accel : 14);
  const fullDist = Math.hypot(dx, dz) || 1;
  // 估算起步／折返的加速度延遲（若正往反方向跑，轉身加速約多花 0.14–0.20s）
  const vAlong = clamp((vx * dx + vz * dz) / fullDist, -sp, sp);
  const dv = Math.max(0, sp - vAlong);
  const ramp = (dv / (acc * sp)) * Math.min(1, needDist / 0.55) * 1.15;
  return needDist / sp + ramp;
}

export class AutoMover {
  constructor(player) {
    this.p = player;
    this.basePos = { x: BASE.x, z: BASE.z };
    this.speeds = {
      walk: 4.0, sprint: 5.7, accel: 14, reach: 1.0,
      stamina: 100, exhausted: false, vx: 0, vz: 0, timeScale: 1,
      limits: DEFAULT_LIMITS,
    };
    this.reset();
  }

  setBase(x, z) {
    if (Number.isFinite(x)) this.basePos.x = x;
    if (Number.isFinite(z)) this.basePos.z = z;
  }

  reset() {
    this.pts = null;
    this.plan = null;
    this.elapsed = 0;
    this.delay = 0;
    this.replan = 0;
    this.sprint = false;
    this.baseSprint = false;
    this.apex = 0;
  }

  syncLive(live) {
    if (!live) return;
    const s = this.speeds;
    if (Number.isFinite(live.walk) && live.walk > 0) s.walk = live.walk;
    if (Number.isFinite(live.sprint) && live.sprint > 0) s.sprint = live.sprint;
    if (Number.isFinite(live.accel) && live.accel > 0) s.accel = live.accel;
    if (Number.isFinite(live.reach) && live.reach > 0) s.reach = live.reach;
    if (Number.isFinite(live.stamina)) s.stamina = live.stamina;
    if (live.exhausted !== undefined) s.exhausted = Boolean(live.exhausted);
    if (Number.isFinite(live.vx)) s.vx = live.vx;
    if (Number.isFinite(live.vz)) s.vz = live.vz;
    if (Number.isFinite(live.timeScale) && live.timeScale > 0) s.timeScale = live.timeScale;
    if (live.limits) s.limits = live.limits;
  }

  targetFor(q) {
    const lim = this.speeds.limits || DEFAULT_LIMITS;
    // 站在球的左後方一點讓球在正手側，並夾在真實場地界線內避免撞牆
    return {
      x: clamp(q.x - 0.26, -lim.x, lim.x),
      z: clamp(q.z + 0.20, lim.zMin, lim.zMax),
    };
  }

  onIncoming(pos, vel, speeds) {
    this.syncLive(speeds);
    if (speeds?.chase === false) {
      this.pts = null;
      this.plan = null;
      this.sprint = false;
      return;
    }
    this.pts = [];
    this.apex = pos.y;
    predict(pos, vel, {
      dt: 1 / 120,
      onStep: (p, v, t) => {
        if (p.y > this.apex) this.apex = p.y;
        // 包含貼網小球與低平快平抽（過網後略帶上升的平抽也要提早攔截）
        if (p.z > 0.1 && p.y > 0.12 && p.y < 2.55 && (v.y < 0 || (p.z > 0.65 && v.y < 1.6))) {
          this.pts.push({ x: p.x, y: p.y, z: p.z, t });
        }
        return false;
      },
    });
    this.elapsed = 0;
    this.delay = clamp(speeds?.delay ?? 0.1, 0, 0.24);          // 反應時間（有安全上限，不會僵直）
    this.replan = 0;
    this.sprint = false;
    this.baseSprint = false;
    this.pick();
  }

  onSelfHit() {
    this.pts = null;
    this.plan = null;
    this.sprint = false;
  }

  // 閃現瞬移後立即重算跑位，不發呆、不回頭跑向舊點
  onTeleport() {
    this.delay = 0;
    this.replan = 0;
    if (this.pts?.length) this.pick();
  }

  // 挑擊球點：納入起步／折返慣性與即時速度／耐力／力竭，必要時果斷衝刺、不抽動
  pick() {
    if (!this.pts?.length) { this.plan = null; this.sprint = false; return; }
    const r = this.p.root.position;
    const s = this.speeds;
    const walk = Math.max(0.8, s.walk);
    const canSprint = !s.exhausted && s.sprint > walk + 0.15;
    const sprint = canSprint ? s.sprint : walk;
    const accel = s.accel || 14;
    const reach = s.reach || 1.0;
    const ts = Math.max(0.25, s.timeScale || 1);
    const delayReal = Math.max(0, this.delay);

    let walkPick = null;
    let runPick = null;
    let highRunPick = null;
    let tightWalkPick = null;
    let walkMargin = Infinity;

    for (const q of this.pts) {
      const realRemain = (q.t - this.elapsed) / ts - delayReal;
      if (realRemain <= -0.05) continue;
      const tgt = this.targetFor(q);
      const dx = tgt.x - r.x;
      const dz = tgt.z - r.z;
      const dist = Math.hypot(dx, dz);
      const hitReach = reach + (q.y < 1.0 ? 0.25 : 0);
      // 舒適擊球距離：走到能穩定揮拍的內圈（不再靠最極限邊緣硬撐）
      const comfortDist = Math.max(0, dist - hitReach * 0.42);
      const reachDist = Math.max(0, dist - hitReach * 0.78);

      // 若已站在理想擊球點等待來球，不需額外預留 0.03s 餘裕，確保在最高點穩定揮拍
      const walkReq = comfortDist <= 0.02 ? 0 : 0.03;
      const runReq = comfortDist <= 0.02 ? 0 : 0.01;
      const tWalk = travelTime(dx, dz, comfortDist, walk, accel, s.vx, s.vz);
      if (!walkPick && tWalk <= realRemain - walkReq) {
        walkPick = q;
        walkMargin = realRemain - tWalk;
      }
      if (!tightWalkPick) {
        const tWalkEdge = travelTime(dx, dz, reachDist, walk, accel, s.vx, s.vz);
        if (tWalkEdge <= realRemain) tightWalkPick = q;
      }
      if (canSprint) {
        const tRun = travelTime(dx, dz, comfortDist, sprint, accel, s.vx, s.vz);
        if (!runPick && tRun <= realRemain - runReq) runPick = q;
        if (!highRunPick && q.y >= 1.50 && tRun <= realRemain - 0.015) highRunPick = q;
      }
      if (walkPick && (!canSprint || runPick)) break;
    }

    let pick = null;
    let needSprint = false;

    if (!canSprint) {
      pick = walkPick || tightWalkPick || this.pts[this.pts.length - 1];
      needSprint = false;
    } else if (walkPick) {
      const lowRescue = walkPick.y < 0.95 && runPick && runPick.y >= walkPick.y + 0.35;
      const attackHigh = s.stamina > 28 && walkPick.y < 1.25 && highRunPick && highRunPick.y >= 1.50;
      if (lowRescue) {
        pick = runPick;
        needSprint = true;
      } else if (attackHigh) {
        pick = highRunPick;
        needSprint = true;
      } else if (this.sprint && walkMargin < 0.18) {
        // 原本就在衝刺且走路餘裕不大：繼續衝到位，避免中途停頓抽動
        pick = runPick || walkPick;
        needSprint = true;
      } else {
        pick = walkPick;
        needSprint = false;
      }
    } else if (runPick) {
      pick = runPick;
      needSprint = true;
    } else {
      // 走路與衝刺都極限：全力衝向最後落點（夠近時可觸發自動魚躍救球）
      pick = this.pts[this.pts.length - 1];
      needSprint = true;
    }

    this.plan = pick;
    this.sprint = needSprint;
  }

  // 回傳想要的移動方向與是否衝刺（與 match.js 即時同步速度、耐力與時滯）
  update(dt, live = null) {
    const prevExh = this.speeds.exhausted;
    this.syncLive(live);
    const s = this.speeds;
    const ts = Math.max(0.25, s.timeScale || 1);

    if (this.pts) {
      this.elapsed += dt * ts;
      this.replan -= dt;
      const planExpired = this.plan && this.plan.t < this.elapsed - 0.06;
      if (this.replan <= 0 || prevExh !== s.exhausted || planExpired) {
        this.replan = 0.08;
        this.pick();
      }
    }
    if (this.delay > 0) {
      this.delay = Math.max(0, this.delay - dt);
      return { x: 0, z: 0, sprint: false };
    }

    const r = this.p.root.position;
    let tx = this.basePos.x;
    let tz = this.basePos.z;
    let sprint = false;
    let brakeDist = 0.24;

    if (this.plan) {
      const tgt = this.targetFor(this.plan);
      tx = tgt.x;
      tz = tgt.z;
      const dx = tx - r.x;
      const dz = tz - r.z;
      const d = Math.hypot(dx, dz);
      if (!Number.isFinite(d) || d < 0.05) {
        this.sprint = false;
        return { x: 0, z: 0, sprint: false };
      }
      const realRem = (this.plan.t - this.elapsed) / ts;
      sprint = this.sprint && !s.exhausted;
      // 滯後門檻：只有在已非常靠近目標，或確定走路游刃有餘時才切回步行省耐力
      if (sprint) {
        const walkEst = travelTime(dx, dz, d, s.walk, s.accel, s.vx, s.vz);
        if (d < 0.28 || (d < 0.85 && realRem > walkEst + 0.28)) {
          sprint = false;
          this.sprint = false;
        }
      }
      // 球快落地時不提早減速煞車，保持全速搶球
      brakeDist = realRem < 0.45 ? 0.14 : 0.24;
      const k = Math.min(1, d / brakeDist);
      return { x: (dx / d) * k, z: (dz / d) * k, sprint };
    }

    // 回中站位：若打完網前球離回中點很遠且耐力充裕，短暫加速回位不呆站
    const lim = s.limits || DEFAULT_LIMITS;
    tx = clamp(tx, -lim.x, lim.x);
    tz = clamp(tz, lim.zMin, lim.zMax);
    const dx = tx - r.x;
    const dz = tz - r.z;
    const d = Math.hypot(dx, dz);
    if (!Number.isFinite(d) || d < 0.08) {
      this.baseSprint = false;
      return { x: 0, z: 0, sprint: false };
    }
    if (!s.exhausted && d > 1.85 && s.stamina > 48) this.baseSprint = true;
    else if (s.exhausted || d < 1.15 || s.stamina <= 38) this.baseSprint = false;
    sprint = this.baseSprint;
    const k = Math.min(1, d / 0.28);
    return { x: (dx / d) * k, z: (dz / d) * k, sprint };
  }

  // 球到了預定擊球高度就出手（自動起跳時，擊球點跟著跳起來的高度往上）
  wantsHit(y, jumpY = 0) {
    if (!this.plan) return y < 1.3 + jumpY;
    return y <= this.plan.y + jumpY + 0.08;
  }
}

// 滑動 → 球路與落點。rel = 擊球點相對身高的高度，hitterZ = 玩家所在深度
export function touchShot(swipe, rel, hitterZ, y = 2.5, jumping = false) {
  const { dir, sx, m } = swipe;
  const front = Math.abs(hitterZ) < 2.8;
  let type, depth;
  const netKill = front && rel >= 1.62;
  if (dir === 'up') {
    // 自動起跳在空中：快速往上撥 = 跳殺（長短決定深淺）；慢推一樣是長球
    if (jumping && rel >= 1.75 && swipe.fast) { type = 'jumpSmash'; depth = 2.3 + m * 3.2; }
    else if (rel >= 1.75 || (netKill && swipe.fast)) {
      // 慢慢往上推 = 長球；快速一撥 = 殺球／網前撲殺（短撥或略高於網帶時打點殺，長撥重殺）
      if (!swipe.fast) { type = 'clear'; depth = 5.1 + m * 1.35; }
      else if (m < 0.45 || rel < 1.75) { type = 'halfSmash'; depth = 1.9 + m * 2.1; }
      else { type = 'smash'; depth = 2.5 + m * 3.1; }
    } else if (rel >= 0.95 && !(front && rel < 1.38)) {
      type = 'drive'; depth = 3.1 + m * 2.9;
    } else {
      type = 'lift'; depth = 4.7 + m * 1.75;           // 被動：挑高
    }
  } else if (rel >= 1.75) {
    type = 'drop'; depth = 1.0 + m * 2.0;
  } else if (rel >= 0.95) {
    type = 'block'; depth = 0.9 + m * 1.5;
  } else if (front) {
    type = 'net'; depth = 0.7 + m * 0.7;
  } else {
    type = 'block'; depth = 1.1 + m * 1.4;
  }
  // x 只是備用值，實際左右由 match.js 依滑動方向投影到球場上決定
  const x = sx * (type === 'net' ? 1.6 : 2.3);
  return { type, depth, target: { x, y: 0, z: -depth } };
}
