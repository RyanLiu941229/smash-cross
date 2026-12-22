import { predict, NET_CLEAR } from './physics.js?v=6';
import { QUALITY } from './shots.js?v=28';
import { COURT } from '../scene/court.js?v=9';
import { BASE_WALK, BASE_SPRINT } from '../config.js?v=35';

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
  constructor(player, difficulty, { side = -1, doubles = false } = {}) {
    this.p = player;
    this.d = difficulty.ai;
    this.mods = difficulty.ai.mods;
    this.side = side;          // -1 = 對手半場 (z<0)，+1 = 我方半場 (z>0，AI 隊友)
    this.doubles = doubles;
    this.basePos = { x: 0, z: side * 4.0 };
    this.chasing = true;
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
    this.receivingServe = false;
    this.chasing = true;
    this.swingDelay = 0;
    this.reactBeat = false;
    this.whiffed = false;
    this.jammed = false;
    this.vx = 0; this.vz = 0;
  }

  setBase(x, z) {
    this.basePos.x = x;
    this.basePos.z = z;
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
  onOpponentHit(pos, vel, shotType = '', { landing, box, serve = false, chase = true, quality = 'good' } = {}) {
    this.receivingServe = serve;
    this.chasing = chase;
    this.leave = !!(landing && box && this.judgeOut(landing, box));
    this.reactBeat = false;
    this.whiffed = false;
    this.jammed = false;
    this.pts = [];
    predict(pos, vel, {
      dt: 1 / 120,
      onStep: (p, v, t) => {
        if (this.side * p.z > 0.12 && v.y < 0 && p.y < 2.5 && p.y > 0.2) this.pts.push({ x: p.x, y: p.y, z: p.z, t });
        return false;
      },
    });
    const read = this.d.read;
    const soft = shotType === 'drop' || shotType === 'net' || shotType === 'block';
    // 只有高點擊球的吊球（drop）有長球假動作、擋網微幅混淆；低點放網（net）不會被誤認成長球
    const fakeW = shotType === 'drop' ? 1.0 : shotType === 'block' ? 0.4 : 0.0;
    const e0 = 0.35 + (1 - read) * 1.6;
    const a = Math.random() * Math.PI * 2;
    this.offset = {
      x: Math.cos(a) * e0 * 0.7,
      // 往自己底線方向偏移（假動作時以為球更深）
      z: Math.sin(a) * e0 * 0.5 + this.side * (fakeW > 0 ? (Math.max(0, 1 - read) * 2.4 + rand(0, 0.5)) * fakeW : 0),
    };
    this.elapsed = 0;
    this.replan = 0;
    this.delay = this.d.reaction;
    this.swingDelay = serve ? 0 : this.d.reaction * 0.75;
    this.pickTarget();

    // 高速／刁鑽／追身球反應判定（完全依「反應」能力與當下體力決定能否接住）
    if (!serve && !this.leave && this.pts.length) {
      const v0 = Math.hypot(vel.x, vel.y, vel.z);
      const land = landing || this.pts[this.pts.length - 1];
      const arriveT = this.target ? this.target.t : this.pts[this.pts.length - 1].t;
      const fastAttack = shotType === 'jumpSmash' || shotType === 'smash' || shotType === 'halfSmash' || shotType === 'drive';
      const me = this.p.root.position;
      const hw = this.doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles;
      const spdF = Math.max(0, Math.min(1.2, (v0 - 26) / 34));
      const timeF = Math.max(0, Math.min(1.05, (0.62 - arriveT) / 0.40));

      // 刁鑽因素：追身殺腳邊 + 貼邊線 + 大角度斜線 + 抓反方向（逆向位移） + PERFECT 時機品質
      const dMe = Math.hypot(land.x - me.x, land.z - me.z);
      const bodyJam = (fastAttack && v0 >= 28 && dMe < 0.95)
        ? Math.max(0, 0.26 * (1 - Math.abs(dMe - 0.30) / 0.70))
        : 0;
      const edgeDist = Math.max(0, hw - Math.abs(land.x));
      const edgeF = edgeDist < 0.60 ? 0.28 * (1 - edgeDist / 0.60) : 0;
      const angleRatio = Math.abs(land.x - pos.x) / Math.max(2.2, Math.abs(land.z - pos.z));
      const crossF = angleRatio > 0.38 ? Math.min(0.24, (angleRatio - 0.38) * 0.55) : 0;
      let wrongFootF = 0;
      const curSp = Math.hypot(this.vx, this.vz);
      if (curSp > 1.1 && dMe > 0.35) {
        const dot = (this.vx * (land.x - me.x) + this.vz * (land.z - me.z)) / (curSp * dMe);
        if (dot < -0.35) wrongFootF = Math.min(0.30, (-dot - 0.35) * 0.48 * Math.min(1, curSp / 3.2));
      }
      const qualF = quality === 'perfect' ? 0.12 : (quality === 'early' || quality === 'late') ? -0.14 : 0;

      let threat = 0;
      if (fastAttack) {
        threat = spdF * 0.44 + timeF * 0.30 + (bodyJam + edgeF + crossF + wrongFootF + qualF) * 0.52;
      } else if (soft && wrongFootF + edgeF > 0.28 && arriveT < 0.60) {
        threat = (wrongFootF + edgeF) * 0.62 + timeF * 0.18;
      }

      if (threat > 0.28) {
        const effReact = this.d.read * (0.80 + 0.20 * (this.staminaMul ?? 1));
        const missThresh = 0.28 + effReact * 0.68;
        if (threat > missThresh) {
          const missProb = Math.min(0.78, (threat - missThresh) * 1.15);
          if (Math.random() < missProb) {
            this.reactBeat = true;
            // 反應不及：明顯慢半拍，留到球飛過身邊時才揮空
            this.delay = Math.max(this.delay, Math.min(0.45, arriveT * 0.72));
          } else {
            this.jammed = true;
          }
        } else if (threat > missThresh - 0.12) {
          this.jammed = true;
        }
      }
    }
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
      // 高球搶高點、或網前短球需要搶上網時主動衝刺（不只等到走路趕不及才跑）
      if (travel / walk <= remain) {
        pick = q;
        const frontRush = q.z * this.side < 2.6 && travel > 0.75;
        const highRush = travel > 1.15 && q.y >= 1.55;
        needSprint = !this.exhausted && (this.staminaVal ?? 100) > 25 && (frontRush || highRush);
        break;
      }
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

  onSelfHit() {
    this.receivingServe = false; this.plan = null; this.target = null; this.pts = null;
    this.delay = 0.15; this.swingDelay = 0; this.leave = false; this.sprinting = false;
    this.reactBeat = false; this.whiffed = false; this.jammed = false;
  }

  move(dt, limits, partnerPos = null) {
    const pos = this.p.root.position;
    if (this.swingDelay > 0) this.swingDelay = Math.max(0, this.swingDelay - dt);
    let tx = this.basePos.x, tz = this.basePos.z;
    if (this.pts) {
      this.elapsed += dt;
      this.replan -= dt;
      if (this.replan <= 0) { this.replan = 0.1; this.pickTarget(); }
      else this.updateBelief();
    }
    if (!this.chasing) {
      // 隊友去接球：平滑移動到雙打補位站位
      this.sprinting = false;
    } else if (this.delay > 0) {
      this.delay -= dt;
      tx = pos.x; tz = pos.z;
    } else if (this.leave && this.plan) {
      // 判斷出界：不追，退到球的旁邊讓它掉（不會擋到球）
      const side = this.plan.x > pos.x ? -1 : 1;
      tx = Math.abs(this.plan.x - pos.x) < 1.2 ? this.plan.x + side * 1.3 : pos.x;
      tz = pos.z + (this.plan.z - pos.z) * 0.4;     // 一樣跟著球走過去看（不會呆站）
    } else if (this.plan) {
      // 站在球的正手側後方一點
      tx = this.plan.x - this.side * 0.25;
      tz = this.plan.z + this.side * 0.25;
    }
    // 雙打防重疊：若目標或站位與隊友過近，微幅側移避讓
    if (partnerPos) {
      const sx = tx - partnerPos.x, sz = tz - partnerPos.z;
      const sd = Math.hypot(sx, sz);
      if (sd < 0.85) {
        const push = (0.85 - sd) * 0.7;
        const ux = sd > 1e-3 ? sx / sd : (pos.x >= partnerPos.x ? 1 : -1);
        const uz = sd > 1e-3 ? sz / sd : 0;
        tx += ux * push;
        tz += uz * push;
      }
    }
    tx = Math.max(-limits.x, Math.min(limits.x, tx));
    tz = this.side < 0
      ? Math.max(-limits.zMax, Math.min(-limits.zMin, tz))
      : Math.max(limits.zMin, Math.min(limits.zMax, tz));
    const dx = tx - pos.x, dz = tz - pos.z;
    const dist = Math.hypot(dx, dz);
    const chaseSprint = this.chasing && this.sprinting && this.delay <= 0 && dist > 0.25;
    // 雙打補位距離較遠且體力充足時也會加速跑到位，不會慢吞吞散步
    const coverSprint = !this.chasing && this.doubles && dist > 1.35 && (this.staminaVal ?? 100) > 38;
    const activeSprint = !this.exhausted && (chaseSprint || coverSprint);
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
  // 這顆高球要不要跳：綜合進攻傾向（力量）與控制決定，預設能力值的隊友也會積極跳殺
  jumpChance() {
    const aim = this.d.aim ?? 0.5;
    const atk = this.d.smashRate ?? 0.4;
    const score = aim * 0.45 + atk * 0.55;
    return Math.min(0.82, Math.max(0.08, (score - 0.12) * 0.95));
  }

  wantsToHit(shuttleY) {
    if (this.leave || this.reactBeat || this.swingDelay > 0) return false;
    if (!this.plan) return shuttleY < 1.2;
    return shuttleY <= this.plan.y + 0.08 + (this.jumpY ?? 0) || shuttleY < 0.45;
  }

  // 反應不及被殺穿時，球逼近身邊仍做出晚半拍的揮空動作（視覺上更自然）
  tryLateWhiff(shuttlePos) {
    if (!this.reactBeat || this.whiffed) return;
    const p = this.p.root.position;
    if (shuttlePos.y < 0.6 && Math.hypot(shuttlePos.x - p.x, shuttlePos.z - p.z) < 1.35) {
      this.whiffed = true;
      this.p.strike('under');
    }
  }

  chooseShot(shuttle, opponentPositions, relHeight, jumping = false) {
    const d = this.d;
    const targetSide = -this.side;   // 打向對面半場：對手 (+1)、我方隊友 (-1)
    const hw = this.doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles;
    const opps = Array.isArray(opponentPositions) ? opponentPositions : [opponentPositions];
    const primaryOpp = opps[0];
    const oppAvgX = opps.reduce((s, o) => s + o.x, 0) / opps.length;
    const oppMinAbsZ = Math.min(...opps.map((o) => Math.abs(o.z)));
    const oppMaxAbsZ = Math.max(...opps.map((o) => Math.abs(o.z)));
    const away = oppAvgX > 0 ? -1 : 1;
    const aim = d.aim ?? 0.5;
    let r = Math.random();
    let type, depth;
    let x = away * rand(0.8 + aim * 0.9, (this.doubles ? 2.55 : 2.2) + aim * 0.3);
    // 雙打找空檔：若兩名對手左右分開，有時打中路結合部或空角
    if (this.doubles && opps.length === 2 && Math.random() < 0.35 + aim * 0.25) {
      const mid = (opps[0].x + opps[1].x) * 0.5;
      const spread = Math.abs(opps[0].x - opps[1].x);
      if (spread > 1.8 && Math.random() < 0.55) x = mid + rand(-0.3, 0.3);
      else x = (Math.abs(opps[0].x) > Math.abs(opps[1].x) ? -Math.sign(opps[0].x) : -Math.sign(opps[1].x) || 1) * rand(1.6, 2.75);
    }
    const atNet = Math.abs(shuttle.z) < 2.4;
    const oppBack = oppMinAbsZ > 4.0, oppFront = oppMaxAbsZ < 3.1;
    const tactic = Math.random() < aim * 0.8;
    if (this.receivingServe && shuttle.y < NET_CLEAR + 0.3) {
      if (r < 0.38) { type = 'net'; depth = rand(0.6, 1.3 - aim * 0.4); x *= 0.55; }
      else if (r < 0.88) { type = 'lift'; depth = rand(5.2 + aim * 0.6, 6.4); }
      else { type = 'block'; depth = rand(1.6, 2.4); }
    } else if (atNet && relHeight >= 1.75 && shuttle.y < 2.05) {
      if (tactic ? oppBack : r < 0.5) { type = 'net'; depth = rand(0.6, 1.3 - aim * 0.5); x *= 0.55; }
      else { type = 'lift'; depth = rand(5.2 + aim * 0.6, 6.4); }
    } else if (relHeight >= 1.75) {
      if (tactic && oppFront && r >= 0.62) r = 0.61;
      const dropIt = tactic && oppBack && Math.random() < 0.55;
      if (dropIt) r = 0.9;
      if (!dropIt && Math.abs(shuttle.z) < 5.8 && (jumping || r < d.smashRate * (this.doubles ? 1.7 : 1.5))) {
        type = jumping ? 'jumpSmash' : 'smash';
        depth = rand(2.4, 5.0);
        if (aim >= 0.5 && Math.random() < aim * 0.35) {
          x = primaryOpp.x + 0.35 * targetSide;
          depth = Math.max(2.4, Math.min(5.4, Math.abs(primaryOpp.z)));
        }
      }
      else if (r < 0.62) { type = 'clear'; depth = rand(5.3 + aim * 0.5, 6.4); }
      else { type = 'drop'; depth = rand(0.9, 2.4 - aim * 1.0); }
    } else if (relHeight >= 0.95) {
      if (tactic ? !oppBack : r < (this.doubles ? 0.72 : 0.6)) { type = 'drive'; depth = rand(3.5 + aim, 6.2); }
      else { type = 'block'; depth = rand(0.9, 2.2 - aim * 0.8); }
    } else if (Math.abs(shuttle.z) < 2.6 && (tactic ? oppBack : r < 0.5)) {
      type = 'net'; depth = rand(0.6, 1.3 - aim * 0.5); x *= 0.55;
    } else {
      type = 'lift'; depth = rand(5.2 + aim * 0.6, 6.4);
    }
    const q = Math.random();
    let quality = q < d.perfectRate ? 'perfect' : q < 1 - (d.lateRate ?? 0.05) ? 'good' : 'late';
    let extraError = 0;
    // 被高速／刁鑽殺球壓迫勉強救起：強制轉為被動回球（LATE + 偏移較大）
    if (this.jammed) {
      this.jammed = false;
      quality = 'late';
      extraError = 0.32;
      if (type === 'drive' || type === 'smash' || type === 'jumpSmash') {
        type = Math.random() < 0.65 ? 'lift' : 'block';
        depth = type === 'lift' ? rand(4.2, 5.6) : rand(1.3, 2.5);
      }
    }
    const margin = Math.min(1.1, 0.15 + QUALITY[quality].error * this.mods.errorMul * 0.7);
    x = Math.max(-(hw - margin), Math.min(hw - margin, x));
    depth = Math.min(depth, COURT.halfLength - margin);
    return { type, target: { x, y: 0, z: targetSide * depth }, charge: rand(0.5, 1), quality, extraError };
  }

  chooseServe(server) {
    const targetSide = -this.side;
    const short = Math.random() < (this.doubles ? 0.72 : 0.3);
    const xSign = -Math.sign(server.x) || 1;
    const x = xSign * (this.doubles ? rand(0.45, 2.35) : rand(0.6, 1.9));
    // 雙打高發球必須落在 5.94 m 雙打後發球線以內
    const depth = short
      ? rand(2.15, 2.55)
      : (this.doubles ? rand(5.05, 5.65) : rand(5.6, 6.4));
    return {
      type: short ? 'serveShort' : 'serveHigh',
      target: { x, y: 0, z: targetSide * depth },
      charge: rand(0.5, 1),
      quality: 'good',
      extraError: 0.12 * this.mods.errorMul,
    };
  }
}
