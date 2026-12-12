import { predict, NET_CLEAR } from './physics.js?v=4';
import { QUALITY } from './shots.js?v=25';
import { COURT } from '../scene/court.js?v=8';
import { BASE_WALK, BASE_SPRINT } from '../config.js?v=28';

// 簡易電腦對手（這一階段先能對打；下一階段再加入完整戰術）
const rand = (a, b) => a + Math.random() * (b - a);
const BASE = { x: 0, z: -4.0 };
const WALK = BASE_WALK, SPRINT = BASE_SPRINT, MOVE_ACCEL = 14;
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

// 落點離框框邊緣多遠：正數 = 在框外幾公尺，負數 = 在框內幾公尺
function outMargin(p, b) {
  const inside = p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ;
  if (inside) return -Math.min(p.x - b.minX, b.maxX - p.x, p.z - b.minZ, b.maxZ - p.z);
  return Math.max(b.minX - p.x, p.x - b.maxX, b.minZ - p.z, p.z - b.maxZ, 0);
}

export class Cpu {
  constructor(player, difficulty) {
    this.p = player;
    this.d = difficulty.ai;
    this.mods = difficulty.ai.mods;
    this.reset();
  }

  reset() {
    this.plan = null;
    this.target = null;
    this.pts = null;
    this.delay = 0;
    this.leave = false;
    this.sprinting = false;
    this.exhausted = false;
    this.vx = 0; this.vz = 0;
  }

  // 判斷會不會出界：看得出明顯出界就不接；壓線附近的球會看錯（讀球能力越差越常看錯）
  judgeOut(landing, box) {
    const margin = outMargin(landing, box);
    const miss = Math.max(0, 1 - this.d.read);
    const sigma = 0.012 + Math.pow(miss, 1.5) * 0.2;     // 看錯的幅度：傳奇約 1 公分、校隊約 7 公分、新手約 18 公分
    const seen = margin + gauss() * sigma;
    return seen > 0.03 + this.d.read * 0.05;             // 越強越不敢放：壓線球一定接
  }

  // 對手（玩家）擊球後呼叫。
  // 電腦「看得到」真實軌跡，但一開始的判斷有誤差，球越接近誤差越小：
  // - 一般誤差：讀球能力（read）越差越大
  // - 假動作：吊球／放網／擋網和高遠／挑／平抽的出手動作很像，
  //   電腦一開始會以為是深球，往後場移動，等看清楚時可能已經來不及
  onOpponentHit(pos, vel, shotType = '', { landing, box, serve = false } = {}) {
    this.receivingServe = serve;
    this.leave = !!(landing && box && this.judgeOut(landing, box));
    this.pts = [];
    predict(pos, vel, {
      dt: 1 / 120,
      onStep: (p, v, t) => {
        if (p.z < -0.12 && v.y < 0 && p.y < 2.5 && p.y > 0.2) this.pts.push({ x: p.x, y: p.y, z: p.z, t });
        return false;
      },
    });
    const read = this.d.read;
    const soft = shotType === 'drop' || shotType === 'net' || shotType === 'block';
    const e0 = 0.35 + (1 - read) * 1.6;
    const a = Math.random() * Math.PI * 2;
    this.offset = {
      x: Math.cos(a) * e0 * 0.7,
      // z < 0 是電腦場地，再減就是「以為更深」
      z: Math.sin(a) * e0 * 0.5 - (soft ? Math.max(0, 1 - read) * 2.8 + rand(0, 0.6) : 0),
    };
    this.elapsed = 0;
    this.replan = 0;
    this.delay = this.d.reaction;
    this.pickTarget();
  }

  // 從真實軌跡裡挑一個「現在出發還趕得到」的最早擊球點（走得到就不衝刺，趕不到才衝刺）
  pickTarget() {
    if (!this.pts || !this.pts.length) { this.target = null; this.plan = null; this.sprinting = false; return; }
    const mul = this.mods.moveSpeed * (this.staminaMul ?? 1);
    const walk = WALK * mul;
    const sprint = (this.exhausted ? WALK : SPRINT) * mul;
    const reach = 0.75 * this.mods.reachMul;
    const me = this.p.root.position;
    let pick = null, needSprint = false;
    for (const q of this.pts) {
      const remain = q.t - this.elapsed - Math.max(0, this.delay);
      if (remain <= 0) continue;
      const travel = Math.max(0, Math.hypot(q.x - me.x, q.z - me.z) - reach);
      if (travel / walk <= remain) { pick = q; needSprint = false; break; }
      if (travel / sprint <= remain) { pick = q; needSprint = true; break; }
    }
    if (!pick) { pick = this.pts[this.pts.length - 1]; needSprint = !this.exhausted; }
    this.target = pick;
    this.sprinting = needSprint && !this.leave;
    this.updateBelief();
  }

  // 目前「以為」的擊球點：真實點 + 隨時間縮小的誤差
  updateBelief() {
    const q = this.target;
    if (!q) { this.plan = null; return; }
    const k = Math.max(0, Math.min(1, (q.t - this.elapsed) / (q.t * 0.85 + 0.01)));
    const f = Math.pow(k, 1.2);
    this.plan = { x: q.x + this.offset.x * f, z: q.z + this.offset.z * f, y: q.y };
  }

  onSelfHit() { this.receivingServe = false; this.plan = null; this.target = null; this.pts = null; this.delay = 0.15; this.leave = false; this.sprinting = false; }

  move(dt, limits) {
    const pos = this.p.root.position;
    let tx = BASE.x, tz = BASE.z;
    if (this.pts) {
      this.elapsed += dt;
      this.replan -= dt;
      if (this.replan <= 0) { this.replan = 0.1; this.pickTarget(); }
      else this.updateBelief();
    }
    if (this.delay > 0) {
      this.delay -= dt;
      tx = pos.x; tz = pos.z;
    } else if (this.leave && this.plan) {
      // 判斷出界：不追，退到球的旁邊讓它掉（不會擋到球）
      const side = this.plan.x > pos.x ? -1 : 1;
      tx = Math.abs(this.plan.x - pos.x) < 1.2 ? this.plan.x + side * 1.3 : pos.x;
      tz = pos.z + (this.plan.z - pos.z) * 0.4;     // 一樣跟著球走過去看（不會呆站）
    } else if (this.plan) {
      // 站在球的正手側後方一點
      tx = this.plan.x + 0.25;
      tz = this.plan.z - 0.25;
    }
    tx = Math.max(-limits.x, Math.min(limits.x, tx));
    tz = Math.max(-limits.zMax, Math.min(-limits.zMin, tz));
    const dx = tx - pos.x, dz = tz - pos.z;
    const dist = Math.hypot(dx, dz);
    const activeSprint = this.sprinting && !this.exhausted && this.delay <= 0 && dist > 0.25;
    const baseSpeed = activeSprint ? SPRINT : WALK;
    const maxV = baseSpeed * this.mods.moveSpeed * (this.staminaMul ?? 1);
    const want = dist > 0.05 ? Math.min(maxV, dist * 6) : 0;
    const ux = dist > 1e-4 ? dx / dist : 0, uz = dist > 1e-4 ? dz / dist : 0;
    const acc = 1 - Math.exp(-MOVE_ACCEL * this.mods.moveAccel * dt);
    this.vx += (ux * want - this.vx) * acc;
    this.vz += (uz * want - this.vz) * acc;
    pos.x += this.vx * dt;
    pos.z += this.vz * dt;
    this.isSprintingNow = activeSprint;
    return Math.hypot(this.vx, this.vz);
  }

  // 球進到揮拍範圍時呼叫：是否現在出手
  // 這顆高球要不要跳：越強越常跳殺（職業以上），弱的偶爾跳一下
  jumpChance() {
    const aim = this.d.aim;
    return aim >= 0.75 ? 0.35 + (aim - 0.75) : aim >= 0.5 ? 0.12 : 0.04;
  }

  wantsToHit(shuttleY) {
    if (this.leave) return false;
    if (!this.plan) return shuttleY < 1.2;
    return shuttleY <= this.plan.y + 0.08 + (this.jumpY ?? 0) || shuttleY < 0.45;
  }

  chooseShot(shuttle, opponentPos, relHeight, jumping = false) {
    const d = this.d;
    const away = opponentPos.x > 0 ? -1 : 1;    // 打向玩家的反方向
    const aim = d.aim ?? 0.5;
    let r = Math.random();
    let type, z, x = away * rand(0.8 + aim * 0.9, 2.2 + aim * 0.3);   // 越強越貼邊線
    const atNet = shuttle.z > -2.4;
    // 看你的站位打空檔：你在後場 → 偏向吊、殺；你在網前 → 偏向壓後場（越強越常這樣打）
    const oppBack = opponentPos.z > 4.2, oppFront = opponentPos.z < 2.8;
    const tactic = Math.random() < aim * 0.8;
    if (this.receivingServe && shuttle.y < NET_CLEAR + 0.3) {
      // 接發球（單打）：好的短發球貼網過來、已經在往下掉，撲不下去，只能放網、推後場或挑高
      // 發得太高（比網高 30 cm 以上）才會被撲殺，跟真的一樣
      if (r < 0.38) { type = 'net'; z = rand(0.6, 1.3 - aim * 0.4); x *= 0.5; }
      else if (r < 0.88) { type = 'lift'; z = rand(5.2 + aim * 0.6, 6.4); }
      else { type = 'block'; z = rand(1.6, 2.4); }
    } else if (atNet && relHeight >= 1.75 && shuttle.y < 2.05) {
      // 網前的球只比網高一點：撲不下去，只能推後場或回放網
      if (tactic ? oppBack : r < 0.5) { type = 'net'; z = rand(0.6, 1.3 - aim * 0.5); x *= 0.5; }
      else { type = 'lift'; z = rand(5.2 + aim * 0.6, 6.4); }
    } else if (relHeight >= 1.75) {
      if (tactic && oppFront && r >= 0.62) r = 0.61;                                     // 你在網前：不吊，殺或壓後場
      const dropIt = tactic && oppBack && Math.random() < 0.55;                         // 你在後場：常常改吊網前
      if (dropIt) r = 0.9;
      if (!dropIt && shuttle.z > -5.2 && r < d.smashRate * 1.5) {
        type = jumping && aim >= 0.75 ? 'jumpSmash' : 'smash';     // 真的跳起來才是跳殺
        z = rand(2.4, 5.0);
        // 強的電腦會殺追身（你的身上）或殺邊線
        if (aim >= 0.5 && Math.random() < aim * 0.35) { x = opponentPos.x + 0.35; z = Math.max(2.4, Math.min(5.4, opponentPos.z)); }
      }
      else if (r < 0.62) { type = 'clear'; z = rand(5.3 + aim * 0.5, 6.4); }
      else { type = 'drop'; z = rand(0.9, 2.4 - aim * 1.0); }
    } else if (relHeight >= 0.95) {
      if (tactic ? !oppBack : r < 0.6) { type = 'drive'; z = rand(3.5 + aim, 6.2); }
      else { type = 'block'; z = rand(0.9, 2.2 - aim * 0.8); }
    } else if (shuttle.z > -2.6 && (tactic ? oppBack : r < 0.5)) {
      type = 'net'; z = rand(0.6, 1.3 - aim * 0.5); x *= 0.5;
    } else {
      type = 'lift'; z = rand(5.2 + aim * 0.6, 6.4);
    }
    const q = Math.random();
    const quality = q < d.perfectRate ? 'perfect' : q < 1 - (d.lateRate ?? 0.05) ? 'good' : 'late';
    // 與玩家共用同一套控制誤差倍率（mods.errorMul），瞄準界內時依預計誤差留邊
    const margin = Math.min(1.1, 0.15 + QUALITY[quality].error * this.mods.errorMul * 0.7);
    x = Math.max(-(COURT.halfWidthSingles - margin), Math.min(COURT.halfWidthSingles - margin, x));
    z = Math.min(z, COURT.halfLength - margin);
    return { type, target: { x, y: 0, z }, charge: rand(0.5, 1), quality, extraError: 0 };
  }

  chooseServe(server) {
    const short = Math.random() < 0.3;
    const xSign = -Math.sign(server.x) || 1;
    return {
      type: short ? 'serveShort' : 'serveHigh',
      target: { x: xSign * rand(0.6, 1.9), y: 0, z: short ? rand(2.3, 2.6) : rand(5.6, 6.4) },
      charge: rand(0.5, 1),
      quality: 'good',
      extraError: 0.12 * this.mods.errorMul,
    };
  }
}
