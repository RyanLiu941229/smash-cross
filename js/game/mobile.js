import { predict } from './physics.js?v=5';

// ===================== 手機玩法 =====================
// 1. TouchControls：辨識手指滑動（上滑／下滑、斜的角度、滑的長度與速度）
// 2. AutoMover：玩家的角色自動跑位（手機上只要負責「什麼時候、往哪裡打」）

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const isTouchDevice = () =>
  matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;

const FAST_SWIPE = 1.8;           // 每秒滑過 1.8 個畫面短邊以上算「快速一撥」

export class TouchControls {
  constructor({ onSwipe, onTouchMode, onPreview }) {
    this.onSwipe = onSwipe;
    this.onPreview = onPreview;
    this.onTouchMode = onTouchMode;
    this.active = null;
    this.enabled = false;           // 比賽進行中才辨識滑動
    this.trail = document.getElementById('swipe-trail');

    const skip = (e) => e.target.closest?.('button, .hud-hotbar, .touch-pause, .modal, .pause, input, a');
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.onTouchMode?.();
      if (!this.enabled || skip(e) || this.active) return;
      this.active = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now() };
    }, { passive: true });
    window.addEventListener('pointermove', (e) => {
      const a = this.active;
      if (!a || e.pointerId !== a.id) return;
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
      if (e.type === 'pointercancel') { this.hideTrail(); this.onPreview?.(null); return; }
      a.x = e.clientX; a.y = e.clientY;
      if (this.read(a)) this.fire(a);
      else { this.hideTrail(); this.onPreview?.(null); }          // 太短 → 不算
    };
    window.addEventListener('pointerup', end, { passive: true });
    window.addEventListener('pointercancel', end, { passive: true });
  }

  // 把一次滑動換成：方向、左右、深淺、力道。太短回傳 null
  read(a) {
    const dx = a.x - a.x0, dy = a.y - a.y0;
    const dist = Math.hypot(dx, dy);
    const minDim = Math.min(window.innerWidth, window.innerHeight);
    if (dist < minDim * 0.05) return null;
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

// 玩家這一側（z > 0）的自動跑位：看到對手出手就算出球會經過哪裡，挑一個趕得到的最早擊球點跑過去
const BASE = { x: 0, z: 3.9 };

export class AutoMover {
  constructor(player) {
    this.p = player;
    this.basePos = { x: BASE.x, z: BASE.z };
    this.reset();
  }

  setBase(x, z) { this.basePos.x = x; this.basePos.z = z; }
  reset() { this.pts = null; this.plan = null; this.elapsed = 0; this.delay = 0; this.sprint = false; }

  onIncoming(pos, vel, speeds) {
    if (speeds?.chase === false) { this.pts = null; this.plan = null; this.sprint = false; return; }
    this.pts = [];
    this.apex = pos.y;
    predict(pos, vel, {
      dt: 1 / 120,
      onStep: (p, v, t) => {
        if (p.y > this.apex) this.apex = p.y;
        // 網前很貼網的小球（離網 0.1 m 也算）一樣要追
        if (p.z > 0.1 && v.y < 0 && p.y < 2.55 && p.y > 0.12) this.pts.push({ x: p.x, y: p.y, z: p.z, t });
        return false;
      },
    });
    this.speeds = speeds;
    this.elapsed = 0;
    this.delay = speeds.delay ?? 0.1;          // 反應時間
    this.replan = 0;
    this.pick();
  }

  onSelfHit() { this.pts = null; this.plan = null; }

  // 挑擊球點：能「走」到就走（不浪費體力），只有走路怎樣都趕不上、或走到時球已經快落地才奔跑
  pick() {
    if (!this.pts?.length) { this.plan = null; this.sprint = false; return; }
    const r = this.p.root.position;
    const { walk, sprint, reach = 1.0 } = this.speeds;
    let walkPick = null, runPick = null;
    for (const q of this.pts) {
      const remain = q.t - this.elapsed - Math.max(0, this.delay);
      if (remain <= 0) continue;
      // 扣除角色實際可揮拍半徑，避免明明走得到卻白白衝刺耗體力
      const hitReach = reach + (q.y < 1.0 ? 0.25 : 0) - 0.15;
      const travel = Math.max(0, Math.hypot(q.x - 0.3 - r.x, q.z + 0.2 - r.z) - hitReach);
      if (!walkPick && travel / walk <= remain - 0.04) walkPick = q;
      if (!runPick && travel / sprint <= remain) runPick = q;
      if (walkPick) break;
    }
    let pick, needSprint;
    // 走得到而且球還夠高（0.7 m 以上）→ 走；走過去球已經貼地、跑的話接得比較舒服 → 才跑
    if (walkPick && (walkPick.y >= 0.7 || !runPick || runPick.y < 0.7)) { pick = walkPick; needSprint = false; }
    else if (runPick) { pick = runPick; needSprint = true; }
    // 怎樣都趕不到：還是往最後的落點衝刺（夠近的話會自動魚躍救球）
    else { pick = this.pts[this.pts.length - 1]; needSprint = true; }
    this.plan = pick;
    this.sprint = needSprint;
  }

  // 回傳想要的移動方向與是否衝刺（必要時才衝刺，一進步行可及距離就切回走路省體力）
  update(dt) {
    let tx = this.basePos.x, tz = this.basePos.z, sprint = false;
    if (this.pts) {
      this.elapsed += dt;
      this.replan -= dt;
      if (this.replan <= 0) { this.replan = 0.1; this.pick(); }
    }
    if (this.delay > 0) { this.delay -= dt; return { x: 0, z: 0, sprint: false }; }
    if (this.plan) {
      // 站在球的左後方一點，讓球在右手（正手）邊
      tx = this.plan.x - 0.3;
      tz = this.plan.z + 0.2;
      sprint = this.sprint;
    }
    const r = this.p.root.position;
    const dx = tx - r.x, dz = tz - r.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.06) return { x: 0, z: 0, sprint: false };
    if (sprint && this.plan && this.speeds) {
      const rem = this.plan.t - this.elapsed;
      if (d < 0.35 || (rem > 0.08 && d <= this.speeds.walk * (rem - 0.06))) sprint = false;
    }
    const k = Math.min(1, d / 0.35);     // 接近目標時放慢，不會來回抖動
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
  if (dir === 'up') {
    // 自動起跳在空中：快速往上撥 = 跳殺（長短決定深淺）；慢推一樣是長球
    if (jumping && rel >= 1.75 && swipe.fast) { type = 'jumpSmash'; depth = 2.3 + m * 3.2; }
    else if (rel >= 1.75) {
      // 頭頂的球：站在底線（被動）就打高遠；網前只比網高一點的球壓不下去，改推後場；其他殺球
      if (hitterZ < 2.4 && y < 2.05) { type = 'lift'; depth = 4.7 + m * 1.75; }
      // 慢慢往上推 = 高遠球；快速一撥 = 殺球（短撥點殺、長撥重殺）
      else if (!swipe.fast) { type = 'clear'; depth = 5.1 + m * 1.35; }
      // 短滑 = 點殺（慢一點、落點近、角度利）；長滑 = 重殺（預留飛行延伸餘裕避免出底線）
      else if (m < 0.45) { type = 'halfSmash'; depth = 1.9 + m * 2.1; }
      else { type = 'smash'; depth = 2.5 + m * 3.1; }
    } else if (rel >= 0.95 && !(front && rel < 1.45)) {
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
