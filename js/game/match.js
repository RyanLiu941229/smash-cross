import * as THREE from 'three';
import { step, isIn, predictAtHeight, IN_TOL, CORK_R } from './physics.js?v=4';
import { chooseShot, executeShot, QUALITY } from './shots.js?v=25';
import { Cpu } from './cpu.js?v=28';
import { Fx } from './fx.js?v=4';
import { COURT } from '../scene/court.js?v=8';
import { CameraRig } from '../scene/camera.js?v=4';
import { BASE_WALK, BASE_SPRINT, SKILL_SLOT_MAX, getDifficulty, getPlayerMods, applySkillMultipliers, getSkillCard, sanitizePlayerBuild, buildCpuAI, applyStatDelta } from '../config.js?v=28';
import { sfx } from '../ui/sound.js?v=4';
import { t } from '../ui/i18n.js?v=30';
import { AutoMover, touchShot } from './mobile.js?v=30';

const DT = 1 / 120;
const REACH = 1.0;                 // 揮拍可及的水平半徑（公尺）
const REACH_TOP = 2.65;            // 站著能打到的最高點（跳起來再加上跳躍高度）
const SWING_WINDOW = 0.26;         // 放開滑鼠後，這段時間內球進入範圍就算擊中（再早就揮空）
const LIMITS = { x: 3.3, zMin: 0.45, zMax: 7.3 };
const RALLY_AIM = { minX: -2.45, maxX: 2.45, minZ: -6.5, maxZ: -0.6 };
const SERVE_AIM = { minX: -5, maxX: 5, minZ: -9, maxZ: 0.5 };
const WALK = BASE_WALK, SPRINT = BASE_SPRINT;
const LUNGE = 0.3;                 // 低球（1 m 以下）多出來的跨步距離
const SWING_WINDOW_LOW = 0.36;     // 下手球的擊球時間窗比較寬
// 擊球時機（秒）：以「球進入揮拍範圍」為準，早放、晚放對稱
//   |差| ≤ perfect → PERFECT；≤ good → GOOD；更早 → EARLY；更晚 → LATE
const TIMING = { over: { perfect: 0.06, good: 0.14 }, under: { perfect: 0.08, good: 0.2 } };
// 體力：衝刺、跳、每一拍都會消耗；對打中回復很慢，死球時才回得比較快
const STAM = {
  sprint: 13, regenStill: 6, regenMove: 2, regenDead: 16, jump: 7, dive: 13, recover: 25,
  hit: { clear: 3, smash: 6, jumpSmash: 12, halfSmash: 3.5, drive: 3, lift: 3, drop: 2, block: 1.5, net: 1.5 },
};
// 體力對表現的影響：低於一半開始變慢、球變輕，低於 30 擊球也會變不準
export function staminaEffect(s) {
  return {
    move: 0.72 + 0.28 * Math.min(1, s / 50),
    power: 0.84 + 0.16 * Math.min(1, s / 40),
    error: s < 30 ? ((30 - s) / 30) * 0.8 : 0,
  };
}
const MOVE_ACCEL = 14;
// 魚躍：球快落地、在揮拍範圍外但撲得到、而且正朝那個方向跑 → 自動撲出去
const DIVE = {
  reach: 2.3,       // 超過這個距離就不會撲（撲了也救不到）
  minSpeed: 1.8,    // 至少要用這個速度朝球跑
  aim: 0.5,         // 跑的方向和球的方向夾角 cos 值下限（約 60°）
  speed: 6.0,       // 撲出去的初速
  slide: 0.32,      // 往前滑的時間
  hitWindow: 0.45,  // 撲出去後這段時間內碰到球就救起來
  down: 0.95,       // 趴在地上到這個時間點
  total: 1.4,       // 爬起來完成
  cost: 12,         // 體力消耗
};

const other = (w) => (w === 'me' ? 'cpu' : 'me');
const $ = (s) => document.querySelector(s);

export class Match {
  constructor({ scene, camera, rig, me, cpu, shuttle, input }) {
    Object.assign(this, { scene, camera, rig, input });
    this.P = { me, cpu };
    this.shuttle = shuttle;
    this.fx = new Fx(scene);
    this.fx.setVisible(false);
    this.active = false;
    this.paused = false;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.prev = new THREE.Vector3();
    this.aimPoint = new THREE.Vector3(0, 0, -4.5);
    this.rawAim = new THREE.Vector3(0, 0, -4.5);
    this.ray = new THREE.Raycaster();
    this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.tmp = new THREE.Vector3();

    this.auto = new AutoMover(me);
    this.touchMode = false;
    this.pMods = getPlayerMods();
    this.cpuMods = getPlayerMods();
    this.skillSlots = { me: [null, null, null], cpu: [null, null, null] };
    this.skillHudNodes = { me: [], cpu: [] };
    this.hotbarNodes = { me: [], cpu: [] };
    let lastHotbarTouchAt = 0;
    const hotbarEl = $('#hud-hotbar');
    hotbarEl?.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !this.active || this.paused) return;
      const b = e.target.closest('[data-hotbar-slot]');
      if (!b) return;
      e.stopPropagation();
      e.preventDefault();
      lastHotbarTouchAt = performance.now();
      this.tryActivateSkill('me', +b.dataset.hotbarSlot);
    });
    hotbarEl?.addEventListener('click', (e) => {
      if (!this.active || this.paused) return;
      if (performance.now() - lastHotbarTouchAt < 350) return;
      const b = e.target.closest('[data-hotbar-slot]');
      if (b) this.tryActivateSkill('me', +b.dataset.hotbarSlot);
    });
    this.input.onRelativeAim = () => { if (this.active && !this.paused) this.updateAim(); };
    this.input.onAbsoluteAim = (u, v) => this.setAimFromViewport(u, v);
  }

  // ---------- 流程 ----------
  start(settings) {
    this.settings = settings;
    this.diff = getDifficulty(settings);
    const pBuild = sanitizePlayerBuild(settings.playerStats, settings.playerUnlockedSlots ?? settings.playerSlots, settings.equippedSkills);
    this.basePlayerStats = pBuild.stats;
    this.baseCpuStats = { ...this.diff.ai.stats };
    const initSlots = (list) => Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
      const card = getSkillCard(list[i]);
      if (!card) return null;
      if (card.kind === 'active') return { card, active: 0, after: 0, cd: 0, dynamicBoost: 0 };
      return {
        card, hits: 0, unlocked: false, rallyHits: 0, buffTimer: 0,
        lowState: false, nearNet: false, inAir: false, backCourt: false,
        usedRally: false, roll: 0, enemyActive: false,
      };
    });
    this.score = { me: 0, cpu: 0 };
    this.stamina = 100;
    this.cpuStamina = 100;
    this.exhausted = false;
    this.cpuExhausted = false;
    this.skillSlots = {
      me: initSlots(pBuild.skills),
      cpu: initSlots(this.diff.skills || []),
    };
    this.rallyTime = 0;
    this.cpuSkillDelay = 0.7 + Math.random() * 0.7;
    this.cpuAI = new Cpu(this.P.cpu, this.diff);
    this.recomputeSideMods('me');
    this.recomputeSideMods('cpu');
    this.server = 'me';
    this.jump = { me: { y: 0, vy: 0 }, cpu: { y: 0, vy: 0 } };
    this.mv = { x: 0, z: 0 };
    this.speeds = { me: 0, cpu: 0 };
    this.acc = 0;
    this.freeze = 0;
    this.rally = 0;
    this.active = true;
    this.paused = false;
    this.P.me.root.rotation.y = 0;
    this.P.cpu.root.rotation.y = Math.PI;
    this.input.enabled = true;
    this.input.reset();
    this.input.sensitivity = settings.sensitivity;
    this.touchSwing = null;
    this.auto.reset();
    if (!this.touchMode) this.input.setRelative(true);
    this.syncMouseToAim(0, -4.0);
    this.applyAimPoint(0, -4.0);
    this.fx.setVisible(true);
    this.updateScoreHud();
    this.buildSkillHud('me');
    this.buildSkillHud('cpu');
    this.buildHotbar('me');
    this.buildHotbar('cpu');
    this.updateSkillHud('me');
    this.updateSkillHud('cpu');
    this.updateHotbar('me');
    this.updateHotbar('cpu');
    this.setupServe();
  }

  addStamina(who, delta) {
    if (who === 'me') {
      this.stamina = THREE.MathUtils.clamp(this.stamina + delta, 0, 100);
      if (delta > 0 && this.stamina >= STAM.recover) this.exhausted = false;
    } else {
      this.cpuStamina = THREE.MathUtils.clamp(this.cpuStamina + delta, 0, 100);
      if (delta > 0 && this.cpuStamina >= STAM.recover) this.cpuExhausted = false;
    }
  }

  hasSkillOn(who, id) {
    return (this.skillSlots?.[who] || []).some((st) => st?.card?.id === id && st.active > 0);
  }

  hasPassive(who, id) {
    return (this.skillSlots?.[who] || []).some((st) => st?.card?.id === id && st.card.kind === 'passive');
  }

  collectSkillBoost(who) {
    const boost = { all: 0, stamina: 0, react: 0, speed: 0, power: 0, aim: 0 };
    const addMap = (m) => { if (!m) return; for (const k in m) boost[k] = (boost[k] || 0) + m[k]; };
    for (const st of this.skillSlots[who] || []) {
      if (!st) continue;
      const c = st.card;
      if (c.kind === 'passive') {
        if (c.boost) addMap(c.boost);
        if (c.id === 'berserk') {
          const deficit = Math.max(0, (this.score?.[other(who)] || 0) - (this.score?.[who] || 0));
          boost.all += Math.min(c.maxBoost, deficit * c.perDeficit);
        } else if (c.id === 'momentum') {
          const lead = (this.score?.[who] || 0) - (this.score?.[other(who)] || 0);
          if (lead > 0) boost.all += Math.min(c.maxBoost, lead * c.perLead);
          else if (lead < 0) boost.all += c.behindPenalty;
        } else if (c.id === 'rhythm') {
          boost.all += Math.min(c.maxBoost, (st.rallyHits || 0) * c.perHit);
        } else if (c.id === 'mastery' && st.buffTimer > 0) {
          boost.all += c.perfectBoost;
        } else if (c.id === 'swallow') {
          if (st.lowState) addMap(c.lowBoost);
          else boost.power += c.highPowerPenalty;
        } else if (c.id === 'netlord' && st.nearNet) {
          addMap(c.netBoost);
        } else if (c.id === 'skywalker') {
          if (st.inAir) addMap(c.airBoost);
          else boost.speed += c.groundSpeedPenalty;
        } else if (c.id === 'phoenix' && st.buffTimer > 0) {
          boost.all += c.reviveBoost;
        } else if (c.id === 'gambler') {
          boost.all += (st.roll || 0);
        } else if (c.id === 'mirror') {
          if (st.enemyActive) boost.all += c.mirrorBoost;
          else if (((this.score?.[other(who)] || 0) - (this.score?.[who] || 0)) >= (c.trailingDiff || 2)) boost.all += (c.trailingBoost || 0);
        } else if (c.id === 'acrobat' && st.buffTimer > 0) {
          addMap(c.diveBoost);
        } else if (c.id === 'baseline') {
          if (st.backCourt) addMap(c.backBoost);
          else addMap(c.nearPenalty);
        } else if (c.id === 'clutch') {
          const diff = Math.abs((this.score?.me || 0) - (this.score?.cpu || 0));
          if (diff <= c.tightDiff) boost.all += c.clutchBoost;
          else if (diff >= c.farDiff) boost.all += c.farPenalty;
        } else if (c.id === 'assassin') {
          const h = st.rallyHits || 0;
          if (h < c.earlyHits) addMap(c.earlyBoost);
          else if (h >= c.lateFrom) boost.all += c.latePenalty;
        }
      } else {
        if (st.active > 0) {
          if (c.boost) addMap(c.boost);
          if (c.id === 'sacrifice') boost.all += (st.dynamicBoost || c.baseBoost);
        }
        if (st.after > 0 && c.afterBoost) addMap(c.afterBoost);
      }
    }
    // 對手主動干擾／壓制領域（重壓、幻影）
    for (const ost of this.skillSlots[other(who)] || []) {
      if (ost?.card?.kind === 'active' && ost.active > 0 && ost.card.enemyDebuff) {
        addMap(ost.card.enemyDebuff);
      }
    }
    return boost;
  }

  recomputeSideMods(who) {
    const base = who === 'me' ? this.basePlayerStats : this.baseCpuStats;
    let eff = { ...base };
    for (const st of this.skillSlots[who] || []) {
      if (!st) continue;
      const c = st.card;
      if (c.id === 'shackles') {
        eff = applyStatDelta(eff, st.unlocked ? c.bonus : -c.penalty);
      } else if (c.id === 'rhythm' || c.id === 'mirror') {
        eff = applyStatDelta(eff, -c.penalty);
      } else if (c.statDelta) {
        eff = applyStatDelta(eff, c.statDelta);
      }
    }
    const boost = this.collectSkillBoost(who);
    if (who === 'me') {
      this.pMods = applySkillMultipliers(getPlayerMods(eff, { allowOvercap: true }), boost);
    } else {
      const ai = buildCpuAI(eff, boost);
      this.cpuMods = ai.mods;
      if (this.cpuAI) { this.cpuAI.d = ai; this.cpuAI.mods = ai.mods; }
    }
  }

  activePopupSub(card, st) {
    switch (card.id) {
      case 'shine':     return `${t('全屬性')} +30%`;
      case 'dash':      return `${t('速度')} +55%`;
      case 'revive':    return `${t('體力')} +${card.healStamina}`;
      case 'hammer':    return `${t('力量')} +50%`;
      case 'focus':     return `${t('控制')} +60%`;
      case 'surge':     return `${t('全屬性')} +50%`;
      case 'charge':    return `${t('全屬性')} +20%`;
      case 'blaze':     return `${t('速/力')} +40%`;
      case 'bastion':   return `${t('體力')} +70%`;
      case 'hawkeye':   return `${t('控制')} +80%`;
      case 'dawn':      return `${t('體力')} +${card.healStamina}`;
      case 'chrono':    return t('球速 62%');
      case 'gravity':   return `${t('對手速度')} -25%`;
      case 'blink':     return t('瞬移救球');
      case 'overclock': return `${t('冷卻')} -${card.cdReduce}s`;
      case 'mirage':    return t('隱匿落點');
      case 'thunder':   return `${t('下拍力量')} +65%`;
      case 'sacrifice': return `${t('全屬性')} +${Math.round((st?.dynamicBoost || card.baseBoost) * 100)}%`;
      case 'vortex':    return `${t('吸體')} ${card.siphonStamina}`;
      case 'zen':       return `${t('控制')} +65%`;
      default:          return '';
    }
  }

  tryActivateSkill(who, idx) {
    if (!this.active || this.paused) return false;
    const st = this.skillSlots[who]?.[idx];
    // 沒有主動技能、作用中、虛弱中或冷卻中：直接靜默忽略（不顯示任何提示）
    if (!st || st.card.kind !== 'active' || st.active > 0 || st.after > 0 || st.cd > 0) return false;
    const c = st.card;
    const opp = other(who);
    if (c.staminaCost) {
      const curStam = who === 'me' ? this.stamina : this.cpuStamina;
      if (curStam < c.staminaCost) return false;
      this.addStamina(who, -c.staminaCost);
    }
    if (c.capStaminaBefore !== undefined) {
      if (who === 'me') this.stamina = Math.min(this.stamina, c.capStaminaBefore);
      else this.cpuStamina = Math.min(this.cpuStamina, c.capStaminaBefore);
    }
    if (c.healStamina) {
      this.addStamina(who, c.healStamina);
      if (who === 'me') this.exhausted = false;
      else this.cpuExhausted = false;
    }
    if (c.sacrificeFrac) {
      const cur = who === 'me' ? this.stamina : this.cpuStamina;
      const lost = Math.max(0, Math.min(cur - 5, cur * c.sacrificeFrac));
      this.addStamina(who, -lost);
      st.dynamicBoost = c.baseBoost + Math.min(c.maxExtra, Math.floor(lost / 10) * c.perTenStam);
    }
    if (c.siphonStamina) {
      const oppCur = opp === 'me' ? this.stamina : this.cpuStamina;
      const stolen = Math.min(oppCur, c.siphonStamina);
      this.addStamina(opp, -stolen);
      this.addStamina(who, stolen);
    }
    if (c.cdReduce) {
      for (const otherSt of this.skillSlots[who] || []) {
        if (otherSt && otherSt !== st && otherSt.cd > 0) {
          otherSt.cd = Math.max(0, otherSt.cd - c.cdReduce);
        }
      }
    }
    if (c.id === 'blink') {
      // 瞬間位移至來球落點附近（無來球則瞬移回半場中央）
      const sideSign = who === 'me' ? 1 : -1;
      let tx = 0, tz = sideSign * 3.1;
      if (this.flight && this.lastHitter !== who) {
        const pred = predict(this.pos, this.vel, 1.0);
        if (pred && Math.sign(pred.z) === sideSign) {
          tx = pred.x;
          tz = pred.z;
        } else if (who === 'me' && this.landingPoint) {
          tx = this.landingPoint.x;
          tz = this.landingPoint.z;
        }
      }
      const r = this.P[who].root.position;
      r.x = THREE.MathUtils.clamp(tx, -LIMITS.x, LIMITS.x);
      r.z = who === 'me'
        ? THREE.MathUtils.clamp(tz, LIMITS.zMin, LIMITS.zMax)
        : THREE.MathUtils.clamp(tz, -LIMITS.zMax, -LIMITS.zMin);
      this.dive[who] = null;
      this.P[who].setDive(0);
    }
    st.active = c.duration;
    this.recomputeSideMods(who);
    // 觸發對手「鏡像」或同步更新對手受領域干擾的能力值
    let oppDirty = Boolean(c.enemyDebuff);
    for (const ost of this.skillSlots[opp] || []) {
      if (ost?.card?.id === 'mirror') {
        ost.enemyActive = true;
        this.addStamina(opp, ost.card.mirrorHeal);
        oppDirty = true;
        const opos = this.P[opp].root.position;
        this.popup(`${t('鏡像')}！`, opos.clone().setY(2.5 + this.jump[opp].y), 'q-skill', `${t('全屬性')} +35%`);
      }
    }
    if (oppDirty) {
      this.recomputeSideMods(opp);
      this.updateSkillHud(opp);
    }
    const pos = this.P[who].root.position;
    this.popup(`${t(c.name)}！`, pos.clone().setY(2.6 + this.jump[who].y), 'q-shine', this.activePopupSub(c, st));
    sfx('point', this.settings, { power: 0.85 });
    this.updateSkillHud(who);
    this.updateHotbar(who);
    return true;
  }

  tickSkills(dt) {
    if (this.state === 'rally') this.rallyTime += dt;
    const anyActive = {
      me: (this.skillSlots.me || []).some((s) => s?.card?.kind === 'active' && s.active > 0),
      cpu: (this.skillSlots.cpu || []).some((s) => s?.card?.kind === 'active' && s.active > 0),
    };
    const dirtySide = { me: false, cpu: false };
    for (const who of ['me', 'cpu']) {
      const opp = other(who);
      const curStam = who === 'me' ? this.stamina : this.cpuStamina;
      const absZ = Math.abs(this.P[who].root.position.z);
      const airborne = this.jump[who].y > 0.05;
      for (const st of this.skillSlots[who] || []) {
        if (!st) continue;
        const c = st.card;
        if (c.kind === 'passive') {
          if ((c.id === 'mastery' || c.id === 'phoenix' || c.id === 'acrobat') && st.buffTimer > 0) {
            st.buffTimer = Math.max(0, st.buffTimer - dt);
            if (st.buffTimer <= 0) dirtySide[who] = true;
          } else if (c.id === 'swallow') {
            const isLow = curStam < c.threshold;
            if (isLow !== st.lowState) { st.lowState = isLow; dirtySide[who] = true; }
          } else if (c.id === 'netlord') {
            const isNear = absZ <= c.netDist;
            if (isNear !== st.nearNet) { st.nearNet = isNear; dirtySide[who] = true; }
          } else if (c.id === 'skywalker') {
            if (airborne !== st.inAir) { st.inAir = airborne; dirtySide[who] = true; }
          } else if (c.id === 'baseline') {
            const isBack = absZ >= c.backDist;
            if (isBack !== st.backCourt) { st.backCourt = isBack; dirtySide[who] = true; }
          } else if (c.id === 'mirror') {
            if (anyActive[opp] !== st.enemyActive) { st.enemyActive = anyActive[opp]; dirtySide[who] = true; }
          }
          if (c.id === 'phoenix' && !st.usedRally && curStam <= (c.triggerBelow ?? 15) && this.state === 'rally') {
            st.usedRally = true;
            st.buffTimer = c.reviveDuration;
            this.addStamina(who, c.reviveHeal);
            if (who === 'me') this.exhausted = false;
            else this.cpuExhausted = false;
            dirtySide[who] = true;
            const pos = this.P[who].root.position;
            this.popup(`${t('鳳凰')}！`, pos.clone().setY(2.6 + this.jump[who].y), 'q-shine', `${t('重生')} +${c.reviveHeal}`);
            sfx('point', this.settings, { power: 0.95 });
          }
          continue;
        }
        if (st.active > 0) {
          if (c.staminaPerSec) this.addStamina(who, -c.staminaPerSec * dt);
          if (c.regenPerSec) this.addStamina(who, c.regenPerSec * dt);
          if (c.enemyDrainPerSec) this.addStamina(opp, -c.enemyDrainPerSec * dt);
          st.active = Math.max(0, st.active - dt);
          if (st.active <= 0) {
            st.active = 0;
            if (c.afterDuration) st.after = c.afterDuration;
            else st.cd = c.cooldown;
            dirtySide[who] = true;
            if (c.enemyDebuff) dirtySide[opp] = true;
          }
        } else if (st.after > 0) {
          st.after = Math.max(0, st.after - dt);
          if (st.after <= 0) {
            st.after = 0;
            st.cd = c.cooldown;
            dirtySide[who] = true;
          }
        } else if (st.cd > 0) {
          st.cd = Math.max(0, st.cd - dt);
        }
      }
    }
    if (dirtySide.me) this.recomputeSideMods('me');
    if (dirtySide.cpu) this.recomputeSideMods('cpu');

    // 電腦主動技能 AI：依技能特性智慧使用
    if (this.state === 'rally' && this.flight && this.rally >= 1) {
      const slots = this.skillSlots.cpu || [];
      const meHasActive = anyActive.me;
      for (let i = 0; i < slots.length; i++) {
        const st = slots[i];
        if (!st || st.card.kind !== 'active' || st.active > 0 || st.after > 0 || st.cd > 0) continue;
        const c = st.card;
        if (c.id === 'revive') {
          if (this.cpuStamina < 50 || this.cpuExhausted) { this.tryActivateSkill('cpu', i); break; }
          continue;
        }
        if (c.id === 'dawn') {
          if (this.cpuStamina < 55 || this.cpuExhausted) { this.tryActivateSkill('cpu', i); break; }
          continue;
        }
        if (c.id === 'vortex') {
          if (this.cpuStamina < 75 || this.stamina > 35) { this.tryActivateSkill('cpu', i); break; }
          continue;
        }
        if (c.id === 'zen') {
          if (this.cpuStamina < 60 || meHasActive) { this.tryActivateSkill('cpu', i); break; }
          continue;
        }
        if (c.id === 'blink') {
          // 來球飛向電腦且距離較遠時瞬移救球
          if (this.lastHitter === 'me' && this.cpuAI.plan) {
            const r = this.P.cpu.root.position;
            const d = Math.hypot(this.cpuAI.plan.x - r.x, this.cpuAI.plan.z - r.z);
            if (d > 2.8 && this.cpuStamina >= 22) { this.tryActivateSkill('cpu', i); break; }
          }
          continue;
        }
        if (c.id === 'overclock') {
          const hasCooling = slots.some((s) => s && s !== st && s.cd >= 8);
          if (hasCooling && this.cpuStamina >= 32) { this.tryActivateSkill('cpu', i); break; }
          continue;
        }
        if (c.id === 'bastion' && meHasActive) { this.tryActivateSkill('cpu', i); break; }
        if (this.rallyTime < this.cpuSkillDelay) continue;
        if (c.id === 'dash' && (this.cpuStamina < 25 || !this.cpuAI.sprinting)) continue;
        if (c.id === 'blaze' && this.cpuStamina < 45) continue;
        if (c.id === 'charge' && this.cpuStamina < 20) continue;
        if (c.id === 'chrono' && this.cpuStamina < 22) continue;
        if (c.id === 'thunder' && (this.cpuStamina < 26 || this.lastHitter !== 'me')) continue;
        if (c.id === 'sacrifice' && this.cpuStamina < 45) continue;
        if (this.tryActivateSkill('cpu', i)) {
          this.cpuSkillDelay = this.rallyTime + 1.0 + Math.random() * 1.2;
          break;
        }
      }
    }
  }

  buildSkillHud(who) {
    const wrap = $(who === 'me' ? '#hud-skill' : '#hud-skill-cpu');
    if (!wrap) return;
    const slots = (this.skillSlots[who] || []).filter(Boolean);
    wrap.classList.toggle('show', this.active && slots.length > 0);
    wrap.innerHTML = slots.map((st, idx) => `
      <div class="hs-chip theme-${st.card.theme || st.card.id}" data-hs-idx="${idx}">
        <span class="hs-ic"><svg><use href="#i-${st.card.icon}"/></svg></span>
        <b class="hs-name">${t(st.card.name)}</b>
        <span class="hs-prog"></span>
        <div class="hs-bar"><i style="width:0%"></i></div>
      </div>`).join('');
    this.skillHudNodes[who] = slots.map((st, idx) => {
      const el = wrap.querySelector(`[data-hs-idx="${idx}"]`);
      return {
        st,
        el,
        name: el.querySelector('.hs-name'),
        prog: el.querySelector('.hs-prog'),
        fill: el.querySelector('.hs-bar i'),
      };
    });
  }

  updateSkillHud(who) {
    const wrap = $(who === 'me' ? '#hud-skill' : '#hud-skill-cpu');
    let visible = 0;
    for (const node of this.skillHudNodes[who] || []) {
      const { st, el, name, prog, fill } = node;
      const c = st.card;
      if (c.id === 'shackles') {
        el.classList.remove('hidden-status', 'active-on', 'cooling', 'debuff-on');
        el.classList.toggle('unlocked', st.unlocked);
        name.textContent = st.unlocked ? t('解放') : t(c.name);
        prog.textContent = st.unlocked ? `+${c.bonus}` : `${st.hits}/${c.hitsNeeded}`;
        fill.style.width = `${Math.min(100, (st.hits / c.hitsNeeded) * 100)}%`;
        visible++;
      } else if (c.id === 'berserk') {
        const deficit = Math.max(0, (this.score?.[other(who)] || 0) - (this.score?.[who] || 0));
        const pct = Math.round(Math.min(c.maxBoost, deficit * c.perDeficit) * 100);
        const on = pct > 0;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${pct}%`;
          fill.style.width = `${Math.min(100, (pct / (c.maxBoost * 100)) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'rhythm') {
        const pct = Math.round(Math.min(c.maxBoost, (st.rallyHits || 0) * c.perHit) * 100);
        const on = pct > 0;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${pct}%`;
          fill.style.width = `${Math.min(100, (pct / (c.maxBoost * 100)) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'momentum') {
        const lead = (this.score?.[who] || 0) - (this.score?.[other(who)] || 0);
        if (lead > 0) {
          const pct = Math.round(Math.min(c.maxBoost, lead * c.perLead) * 100);
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${pct}%`;
          fill.style.width = `${Math.min(100, (pct / (c.maxBoost * 100)) * 100)}%`;
          visible++;
        } else if (lead < 0) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t('逆風');
          prog.textContent = '-10%';
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'mastery') {
        const on = st.buffTimer > 0;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `${st.buffTimer.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.buffTimer / c.perfectDuration) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'swallow') {
        const on = !!st.lowState;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = '+30%';
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'netlord') {
        const on = !!st.nearNet;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = '+40%';
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'vampire') {
        el.classList.remove('hidden-status', 'cooling', 'debuff-on', 'active-on');
        el.classList.add('unlocked');
        name.textContent = t(c.name);
        prog.textContent = `+${c.drainHit}/${c.drainPerfect}`;
        fill.style.width = '100%';
        visible++;
      } else if (c.id === 'skywalker') {
        const on = !!st.inAir;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = '+55%';
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'phoenix') {
        const on = st.buffTimer > 0;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t('重生');
          prog.textContent = `${st.buffTimer.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.buffTimer / c.reviveDuration) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'gambler') {
        const r = st.roll || 0;
        el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on', 'debuff-on');
        el.classList.add(r >= 0 ? 'active-on' : 'debuff-on');
        name.textContent = r >= c.jackpotBoost ? t('大獎') : r > 0 ? t('好運') : t('厄運');
        prog.textContent = `${r >= 0 ? '+' : ''}${Math.round(r * 100)}%`;
        fill.style.width = '100%';
        visible++;
      } else if (c.id === 'mirror') {
        const trailingOn = !st.enemyActive && (((this.score?.[other(who)] || 0) - (this.score?.[who] || 0)) >= (c.trailingDiff || 2));
        const on = !!st.enemyActive || trailingOn;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = st.enemyActive ? '+35%' : '+12%';
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'acrobat') {
        const on = st.buffTimer > 0;
        el.classList.remove('hidden-status', 'cooling', 'debuff-on', 'active-on', 'unlocked');
        el.classList.add(on ? 'active-on' : 'unlocked');
        name.textContent = t(c.name);
        prog.textContent = on ? `${st.buffTimer.toFixed(1)}s` : '+22%';
        fill.style.width = on ? `${Math.min(100, (st.buffTimer / c.diveDuration) * 100)}%` : '100%';
        visible++;
      } else if (c.id === 'baseline') {
        const on = !!st.backCourt;
        el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on', 'debuff-on');
        el.classList.add(on ? 'active-on' : 'debuff-on');
        name.textContent = t(c.name);
        prog.textContent = on ? '+28%' : '-15%';
        fill.style.width = '100%';
        visible++;
      } else if (c.id === 'clutch') {
        const diff = Math.abs((this.score?.me || 0) - (this.score?.cpu || 0));
        if (diff <= c.tightDiff) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = '+24%';
          fill.style.width = '100%';
          visible++;
        } else if (diff >= c.farDiff) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = '-12%';
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'assassin') {
        const h = st.rallyHits || 0;
        if (h < c.earlyHits) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `${c.earlyHits - h}/${c.earlyHits}`;
          fill.style.width = `${((c.earlyHits - h) / c.earlyHits) * 100}%`;
          visible++;
        } else if (h >= c.lateFrom) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t('力竭');
          prog.textContent = '-15%';
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.kind === 'passive') {
        el.classList.remove('hidden-status', 'cooling', 'debuff-on', 'active-on');
        el.classList.add('unlocked');
        name.textContent = t(c.name);
        const mainPct = Math.round(Math.max(...Object.values(c.boost || { a: 0 })) * 100);
        prog.textContent = `+${mainPct}%`;
        fill.style.width = '100%';
        visible++;
      } else if (c.kind === 'active') {
        // 上方狀態欄只在主動技能「開啟作用中」或「後遺症虛弱中」時顯示並同步讀秒
        const on = st.active > 0;
        const weak = !on && st.after > 0;
        el.classList.toggle('hidden-status', !on && !weak);
        el.classList.toggle('active-on', on);
        el.classList.toggle('debuff-on', weak);
        el.classList.remove('cooling', 'unlocked');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `${st.active.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.active / c.duration) * 100)}%`;
          visible++;
        } else if (weak) {
          name.textContent = t('虛弱');
          prog.textContent = `${st.after.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.after / c.afterDuration) * 100)}%`;
          visible++;
        }
      }
    }
    wrap?.classList.toggle('show', this.active && visible > 0);
  }

  buildHotbar(who) {
    const isMe = who === 'me';
    const bar = $(isMe ? '#hud-hotbar' : '#hud-hotbar-cpu');
    if (!bar) return;
    const slots = this.skillSlots[who] || [null, null, null];
    bar.classList.toggle('show', this.active);
    bar.innerHTML = Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
      const st = slots[i];
      const isAct = st?.card?.kind === 'active';
      const iconHtml = st ? `<svg><use href="#i-${st.card.icon}"/></svg>` : '<span class="hh-empty">—</span>';
      const tag = isMe ? 'button' : 'div';
      const attrs = isMe
        ? `type="button" data-hotbar-slot="${i}"${isAct ? '' : ' tabindex="-1"'}`
        : `data-hotbar-slot="${i}"`;
      const keyBadge = isMe ? `<kbd class="hh-key">${i + 1}</kbd>` : `<span class="hh-key hh-key-cpu">${i + 1}</span>`;
      return `<${tag} class="hh-slot${isAct ? ` active-skill theme-${st.card.theme || st.card.id}` : ' dim'}" ${attrs}>
        ${keyBadge}
        <span class="hh-ic">${iconHtml}</span>
        <span class="hh-state"></span>
        <span class="hh-bar"><i></i></span>
      </${tag}>`;
    }).join('');
    this.hotbarNodes[who] = Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
      const el = bar.querySelector(`[data-hotbar-slot="${i}"]`);
      return {
        st: slots[i],
        el,
        state: el.querySelector('.hh-state'),
        fill: el.querySelector('.hh-bar i'),
      };
    });
  }

  updateHotbar(who) {
    for (const node of this.hotbarNodes[who] || []) {
      const { st, el, state, fill } = node;
      if (!st || st.card.kind !== 'active') {
        state.textContent = '';
        fill.style.width = '0%';
        continue;
      }
      const on = st.active > 0;
      const weak = !on && st.after > 0;
      const cooling = !on && !weak && st.cd > 0;
      el.classList.toggle('on', on);
      el.classList.toggle('after', weak);
      el.classList.toggle('cooling', cooling);
      el.classList.toggle('ready', !on && !weak && !cooling);
      if (on) {
        state.textContent = `${st.active.toFixed(1)}s`;
        fill.style.width = `${Math.min(100, (st.active / st.card.duration) * 100)}%`;
      } else if (weak) {
        state.textContent = `${t('虛弱')}${Math.ceil(st.after)}`;
        fill.style.width = `${Math.min(100, (st.after / st.card.afterDuration) * 100)}%`;
      } else if (cooling) {
        state.textContent = `${Math.ceil(st.cd)}s`;
        fill.style.width = `${Math.min(100, ((st.card.cooldown - st.cd) / st.card.cooldown) * 100)}%`;
      } else {
        state.textContent = t(st.card.name);
        fill.style.width = '100%';
      }
    }
  }

  onSkillHit(who, quality) {
    let changed = false;
    let recompute = false;
    for (const st of this.skillSlots[who] || []) {
      if (!st) continue;
      const c = st.card;
      if (c.id === 'shackles' && !st.unlocked) {
        st.hits++;
        changed = true;
        if (st.hits >= c.hitsNeeded) {
          st.unlocked = true;
          recompute = true;
          const pos = this.P[who].root.position;
          this.popup(t('枷鎖解放！'), pos.clone().setY(2.6 + this.jump[who].y), 'q-skill', `${t('全能力')} +${c.bonus}`);
          sfx('point', this.settings, { power: 1 });
        }
      } else if (c.id === 'rhythm') {
        st.rallyHits = (st.rallyHits || 0) + 1;
        changed = true;
        recompute = true;
      } else if (c.id === 'mastery' && quality) {
        if (quality === 'perfect') {
          this.addStamina(who, c.perfectHeal);
          const wasOff = st.buffTimer <= 0;
          st.buffTimer = c.perfectDuration;
          changed = true;
          if (wasOff) recompute = true;
        } else if (quality === 'early' || quality === 'late') {
          this.addStamina(who, -c.missStaminaCost);
        }
      } else if (c.id === 'vampire') {
        const amt = quality === 'perfect' ? c.drainPerfect : c.drainHit;
        const opp = other(who);
        const oppCur = opp === 'me' ? this.stamina : this.cpuStamina;
        const stolen = Math.min(oppCur, amt);
        this.addStamina(opp, -stolen);
        this.addStamina(who, stolen);
      } else if (c.id === 'assassin') {
        st.rallyHits = (st.rallyHits || 0) + 1;
        changed = true;
        if (st.rallyHits === c.earlyHits || st.rallyHits === c.lateFrom) recompute = true;
      } else if (c.id === 'thunder' && st.active > 0) {
        st.active = 0;
        st.cd = c.cooldown;
        recompute = true;
        changed = true;
      }
    }
    if (recompute) this.recomputeSideMods(who);
    if (changed) { this.updateSkillHud(who); this.updateHotbar(who); }
  }

  stop() {
    this.active = false;
    this.input.enabled = false;
    this.input.setRelative(false);
    this.fx.setVisible(false);
    this.fx.setLanding(null);
    for (const k of ['me', 'cpu']) { this.P[k].setJump(0); this.P[k].setWindup(false); }
    this.showCharge(false);
    this.message(null);
    this.rig.lookLift = 0; this.liftVel = 0;
    document.body.classList.remove('rallying');
    $('#shuttle-ind').classList.remove('show');
    $('#hud-skill')?.classList.remove('show');
    $('#hud-skill-cpu')?.classList.remove('show');
    $('#hud-hotbar')?.classList.remove('show');
    $('#hud-hotbar-cpu')?.classList.remove('show');
    document.body.classList.remove('in-match');
  }

  setPaused(p) {
    this.paused = p;
    this.input.enabled = !p;
    this.input.reset();
    // 暫停時放開游標讓你點選單；繼續時還原準心位置並重新鎖定
    // （還沒開賽時不處理：開始比賽會先解除暫停，再由 start() 鎖定游標）
    if (p) {
      this.savedAim = { x: this.input.mouse.x, y: this.input.mouse.y };
      this.input.relative = false;
      this.input.unlock();
    } else if (this.active && !this.touchMode) {
      this.input.relative = true;
      if (this.savedAim) Object.assign(this.input.mouse, this.savedAim);
      this.input.lock();
    }
    this.charging = false;
    this.P.me.setWindup(false);
    this.showCharge(false);
  }

  setupServe() {
    this.state = 'serve';
    this.serveTimer = 0;
    this.flight = false;
    this.netHit = false;
    this.lastHitter = null;
    this.isServe = true;
    this.swing = null;
    this.charging = false;
    this.inZone = 0;
    this.rally = 0; this.rallyTime = 0; this.cpuJumpFor = -1;
    this.cpuSkillDelay = 0.7 + Math.random() * 0.7;
    // 每回合發球前重置回合狀態（連韻、奇襲、鳳凰、賭徒抽籤）並重算雙方倍率
    for (const who of ['me', 'cpu']) {
      let dirty = false;
      for (const st of this.skillSlots[who] || []) {
        if (!st) continue;
        const c = st.card;
        if ((c.id === 'rhythm' || c.id === 'assassin') && st.rallyHits) { st.rallyHits = 0; dirty = true; }
        if (c.id === 'phoenix') st.usedRally = false;
        if (c.id === 'gambler') {
          const r = Math.random();
          st.roll = r < c.badChance ? c.badBoost : (r < c.badChance + c.jackpotChance ? c.jackpotBoost : c.goodBoost);
          dirty = true;
        }
      }
      if (dirty) { this.recomputeSideMods(who); this.updateSkillHud(who); }
    }
    this.fx.setLanding(null);
    this.landingTime = 0;
    this.fx.resetTrail();
    this.cpuAI.reset();
    this.auto.reset();
    this.touchSwing = null;
    this.dive = { me: null, cpu: null };
    this.P.me.setDive(0);
    this.P.cpu.setDive(0);

    // 發球方分數偶數 → 雙方都站右半場（玩家的右邊是 +x，電腦的右邊是 -x）
    const even = this.score[this.server] % 2 === 0;
    const s = even ? 1 : -1;
    // 單打站位：發球方站在自己發球區、靠中線、前發球線後約 1.2 m；接發方站對角發球區中間偏前
    const cpuServeX = 0.45 + Math.random() * 0.3, cpuServeZ = 3.0 + Math.random() * 0.4;
    this.P.me.root.position.set(s * (this.server === 'me' ? 0.6 : 0.75), 0, this.server === 'me' ? 3.2 : 3.5);
    this.P.cpu.root.position.set(-s * (this.server === 'cpu' ? cpuServeX : 0.75), 0, this.server === 'cpu' ? -cpuServeZ : -3.5);
    this.serveSide = s;
    this.mv.x = this.mv.z = 0;
    this.holdShuttle();
    document.body.classList.add('in-match');

    if (this.server === 'me') {
      this.message(t('你發球'), t(this.touchMode
        ? '往上滑 長球 · 往下滑 短球 · 往左右斜滑改變落點'
        : '左鍵 長球 · 右鍵 短球'));
    }
    else this.message(t('對手發球'));
  }

  holdShuttle() {
    const p = this.P[this.server].root.position;
    const f = this.server === 'me' ? 1 : -1;
    this.pos.set(p.x + 0.32 * f, 0.95, p.z - 0.45 * f);
    this.vel.set(0, -1, 0);
    this.shuttle.setPose(this.pos, this.tmp.set(0, -1, 0));
  }

  // ---------- 每幀 ----------
  update(dt) {
    if (!this.active) return;
    if (!this.paused && !this.touchMode) this.updateAim();

    if (!this.paused) {
      if (this.freeze > 0) {
        this.freeze -= dt;            // 擊球停頓（hit stop）
      } else {
        this.acc += dt * (this.settings.gameSpeed || 1);     // 遊戲速度設定（整體節奏）
        while (this.acc >= DT) { this.tick(DT); this.acc -= DT; }
      }
    }

    const moving = this.flight && !this.paused;
    this.shuttle.setPose(this.pos, this.vel, this.flight ? dt : 0);
    this.fx.update(dt, this.camera, this.pos, moving && this.freeze <= 0);

    const myServe = this.state === 'serve' && this.server === 'me';
    this.fx.setServeBox(myServe && !this.paused ? this.serveBox() : null);
    if (this.touchMode) {
      const tp = this.touchPreview;
      if (tp && !this.paused) {
        tp.t += dt;
        if (tp.released && tp.t > 0.7) this.touchPreview = null;
      }
      const show = !!this.touchPreview && !this.paused;
      this.fx.setAim(show ? this.touchPreview : null, show, show ? this.touchPreview.ok : true);
    }
    else if (myServe) this.fx.setAim(this.rawAim, !this.paused, this.inServeBox(this.rawAim));
    else this.fx.setAim(this.aimPoint, !this.paused && this.state === 'rally');
    this.fx.setZone(this.P.me.root.position, this.zoneLevel());

    // 看球提示
    this.fx.setShuttleHint(this.pos, this.flight);
    if (this.landingTime) this.fx.setLandingCountdown((this.landingTime - this.flightTime) / this.landingTime);
    this.updateOffscreen();
    // 球飛很高時鏡頭往上看一點（只在球往自己這邊來時）
    const coming = this.flight && (this.lastHitter === 'cpu' || this.pos.z > 0);
    const lift = coming ? THREE.MathUtils.clamp((this.pos.y - 3.2) * 0.45, 0, 2.2) : 0;
    // 彈簧式平滑（速度連續），球過網時鏡頭不會突然點頭
    {
      const w = 2 / 0.45, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const c = this.rig.lookLift - lift, tmp = ((this.liftVel || 0) + w * c) * dt;
      this.liftVel = ((this.liftVel || 0) - w * tmp) * e;
      this.rig.lookLift = lift + (c + tmp) * e;
    }
    document.body.classList.toggle('rallying', this.state === 'rally');
    for (const k of ['me', 'cpu']) {
      this.P[k].setJump(this.jump[k].y);
      this.P[k].update(this.paused ? 0 : dt, this.speeds[k]);
    }
    this.updateChargeHud();
    this.updateStaminaBar('#hud-stamina-me', this.stamina, this.exhausted);
    this.updateStaminaBar('#hud-stamina-cpu', this.cpuStamina, this.cpuExhausted);
    this.updateSkillHud('me');
    this.updateSkillHud('cpu');
    this.updateHotbar('me');
    this.updateHotbar('cpu');
  }

  // 取得該方（玩家或電腦）目前生效的能力倍率（雙方共用同一套系統）
  modsOf(who) { return who === 'me' ? this.pMods : this.cpuMods; }

  updateStaminaBar(sel, v, exhausted) {
    const el = $(sel);
    el.style.width = `${v}%`;
    el.parentElement.classList.toggle('mid', v < 55 && v >= 30);
    el.parentElement.classList.toggle('low', v < 30);
    el.parentElement.classList.toggle('out', exhausted);
  }

  ensureAimCam() {
    if (!this.aimCam) {
      this.aimCam = new THREE.PerspectiveCamera(52, -1, 0.1, 200);   // aspect -1 → 下面會立刻依畫面比例設定
      this.aimPose = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    }
    if (this.aimCam.aspect !== this.camera.aspect) {
      this.aimCam.aspect = this.camera.aspect;
      const portrait = CameraRig.portraitAmount(this.camera.aspect);
      CameraRig.gamePose(this.aimPose, 0, 4.3, 0, portrait);
      this.aimCam.position.copy(this.aimPose.pos);
      this.aimCam.lookAt(this.aimPose.look);
      this.aimCam.fov = THREE.MathUtils.lerp(52, 66, portrait);
      this.aimCam.updateMatrixWorld();
      this.aimCam.updateProjectionMatrix();
    }
    return this.aimCam;
  }

  aimBounds() {
    return this.state === 'serve' && this.server === 'me' ? SERVE_AIM : RALLY_AIM;
  }

  // 把世界落點反投影回固定瞄準鏡頭的 NDC，讓隱形游標始終停在準心位置
  syncMouseToAim(x, z) {
    const cam = this.ensureAimCam();
    const p = this.tmp.set(x, 0, z).project(cam);
    this.input.mouse.x = p.x;
    this.input.mouse.y = p.y;
  }

  applyAimPoint(x, z) {
    this.rawAim.set(
      THREE.MathUtils.clamp(x, SERVE_AIM.minX, SERVE_AIM.maxX),
      0,
      THREE.MathUtils.clamp(z, SERVE_AIM.minZ, SERVE_AIM.maxZ),
    );
    this.aimPoint.set(
      THREE.MathUtils.clamp(x, RALLY_AIM.minX, RALLY_AIM.maxX),
      0,
      THREE.MathUtils.clamp(z, RALLY_AIM.minZ, RALLY_AIM.maxZ),
    );
  }

  // 未鎖定游標時，把視窗座標 (u, v) 直接對應到有效落點範圍，避免產生死區
  setAimFromViewport(u, v) {
    if (!this.active || this.paused) return;
    const b = this.aimBounds();
    const x = b.minX + u * (b.maxX - b.minX);
    const z = b.minZ + v * (b.maxZ - b.minZ);
    this.syncMouseToAim(x, z);
    this.applyAimPoint(x, z);
  }

  updateAim() {
    // 用固定的「瞄準鏡頭」來算落點，而不是畫面上會移動的鏡頭：
    // 鏡頭為了高球往上看、往後退、跟著球員左右移動時，準心不會偷偷跑掉。
    // 碰到目前有效範圍邊界時，同步將 input.mouse 反投影夾回邊界，往回拉立刻就能動。
    const cam = this.ensureAimCam();
    const b = this.aimBounds();
    const yMax = this.tmp.set(0, 0, b.minZ).project(cam).y;
    const yMin = this.tmp.set(0, 0, b.maxZ).project(cam).y;
    const my = THREE.MathUtils.clamp(this.input.mouse.y, yMin, yMax);
    this.input.mouse.y = my;

    this.ray.setFromCamera({ x: this.input.mouse.x, y: my }, cam);
    const hit = this.ray.ray.intersectPlane(this.ground, this.tmp);
    const hx = hit ? hit.x : 0;
    const hz = hit ? hit.z : b.minZ;
    const cx = THREE.MathUtils.clamp(hx, b.minX, b.maxX);
    const cz = THREE.MathUtils.clamp(hz, b.minZ, b.maxZ);

    if (!hit || cx !== hx || cz !== hz) {
      this.syncMouseToAim(cx, cz);
    }
    this.applyAimPoint(cx, cz);
  }

  // 玩家發球時的對角發球區（單打：前發球線到底線、中線到單打邊線）
  serveBox() {
    const s = Math.sign(this.P.me.root.position.x) || 1;
    const x0 = 0, x1 = -s * COURT.halfWidthSingles;
    return {
      minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
      minZ: -COURT.halfLength, maxZ: -COURT.shortService,
    };
  }

  // 電腦判斷出界用的範圍：發球看對角發球區，對打看整個單打場地（電腦那半邊）
  cpuJudgeBox() {
    const S = COURT.halfWidthSingles, L = COURT.halfLength;
    if (this.serveLaunch) {
      const s = Math.sign(this.P.me.root.position.x) || 1;
      return { minX: s > 0 ? -S - IN_TOL : -IN_TOL, maxX: s > 0 ? IN_TOL : S + IN_TOL, minZ: -L - IN_TOL, maxZ: -COURT.shortService + IN_TOL };
    }
    return { minX: -S - IN_TOL, maxX: S + IN_TOL, minZ: -L - IN_TOL, maxZ: 5 };
  }

  inServeBox(p) {
    const b = this.serveBox(), e = IN_TOL;        // 準心的黃／紅跟判定一致：碰線算界內
    return p.x >= b.minX - e && p.x <= b.maxX + e && p.z >= b.minZ - e && p.z <= b.maxZ + e;
  }

  tick(dt) {
    const e = this.input.edges;
    this.tickSkills(dt);
    this.tickPlayer(dt, e);
    this.tickFootsteps(dt);
    this.input.clearEdges();
    this.tickCpu(dt);
    this.tickJumps(dt);
    if (this.flight) this.tickShuttle(dt);
    else if (this.state === 'serve') this.holdShuttle();

    if (this.state === 'rally') {
      this.tryDive('me');
      this.tryDive('cpu');
      this.checkHits(dt);
    }
    if (this.state === 'pointEnd') {
      this.endTimer -= dt;
      if (this.endTimer <= 0) this.setupServe();
    }
  }

  // ---------- 玩家 ----------
  tickPlayer(dt, e) {
    if (e.skills) {
      for (let i = 0; i < e.skills.length; i++) {
        if (e.skills[i]) this.tryActivateSkill('me', i);
      }
    }
    if (this.dive.me) {
      this.tickDive('me', dt);
      this.charging = false;
      this.swing = null;
      this.P.me.setWindup(false);
      this.speeds.me = 0;
      this.mv.x = this.mv.z = 0;
      return;
    }
    const me = this.P.me.root.position;
    const serving = this.state === 'serve' && this.server === 'me';
    // 魚躍要自己觸發：按左鍵或右鍵後 0.35 秒內，符合條件才會撲（手機：有滑動排著）
    this.diveIntent = Math.max(0, (this.diveIntent || 0) - dt);
    if (e.leftDown || e.rightDown) this.diveIntent = 0.35;
    // 手機：角色自動跑位；電腦：WASD
    let ax, wantSprint;
    if (this.touchMode) {
      const a = this.state === 'rally' ? this.auto.update(dt) : { x: 0, z: 0, sprint: false };
      ax = { x: a.x, z: a.z };
      wantSprint = a.sprint;
    } else {
      ax = this.input.axis();
      wantSprint = this.input.sprint;
    }
    const len = Math.max(1, Math.hypot(ax.x, ax.z));
    if (this.stamina <= 1) this.exhausted = true;
    if (this.exhausted && this.stamina >= STAM.recover) this.exhausted = false;
    const sprinting = wantSprint && !this.exhausted && (ax.x || ax.z);
    let speed = (sprinting ? SPRINT : WALK) * this.pMods.moveSpeed * staminaEffect(this.stamina).move;
    const inServe = this.state === 'serve';
    if (inServe) speed = Math.min(speed, WALK * 0.7);      // 發球前可以在發球區內慢慢調整站位
    const k = 1 - Math.exp(-MOVE_ACCEL * this.pMods.moveAccel * dt);
    this.mv.x += ((ax.x / len) * speed - this.mv.x) * k;
    this.mv.z += ((ax.z / len) * speed - this.mv.z) * k;
    me.x = THREE.MathUtils.clamp(me.x + this.mv.x * dt, -LIMITS.x, LIMITS.x);
    me.z = THREE.MathUtils.clamp(me.z + this.mv.z * dt, LIMITS.zMin, LIMITS.zMax);
    if (inServe) {
      // 限制在自己這邊的發球區（不能踩線）：偶數分在右邊（+x），奇數在左邊
      const S = COURT.halfWidthSingles - 0.2, side = this.serveSide || 1;
      me.x = side > 0 ? THREE.MathUtils.clamp(me.x, 0.2, S) : THREE.MathUtils.clamp(me.x, -S, -0.2);
      me.z = THREE.MathUtils.clamp(me.z, COURT.shortService + 0.25, COURT.halfLength - 0.3);
      if (serving) this.holdShuttle();
    }
    this.speeds.me = Math.hypot(this.mv.x, this.mv.z);

    let regen;
    if (this.state !== 'rally') regen = STAM.regenDead * this.pMods.staminaRegen;
    else if (sprinting) regen = -STAM.sprint * this.pMods.staminaDrain;
    else regen = (this.speeds.me < 1 ? STAM.regenStill : STAM.regenMove) * this.pMods.staminaRegen;
    this.stamina = THREE.MathUtils.clamp(this.stamina + regen * dt, 0, 100);

    if (e.jump && !inServe) this.playerJump();

    if (this.touchMode) {
      this.tryAutoJump();
      if (this.touchSwing) {
        this.touchSwing.t += dt;
        if (this.touchSwing.t > 1.6) { this.touchSwing = null; this.P.me.setWindup(false); }   // 滑太早，過期
      }
      return;
    }
    const kind = this.swingKind();
    if (e.leftDown) { this.charging = true; this.charge = 0; this.chargeT = 0; }
    if (this.charging) {
      if (this.input.mouse.left || e.leftUp) {
        // 蓄力會來回擺動：0.8 秒蓄滿，滿格停 0.12 秒，接著往下掉，要抓時機放開
        this.chargeT += dt * this.pMods.chargeRate;
        const ph = this.chargeT % 1.72;
        this.charge = ph < 0.8 ? ph / 0.8 : ph < 0.92 ? 1 : Math.max(0, 1 - (ph - 0.92) / 0.8);
        this.P.me.setWindup(true, serving ? 'under' : kind);
      }
      // 按住蓄力時，低球快要落地就自動出手（接吊球不用算準放開的時機）
      const autoLift = !serving && this.state === 'rally' && kind === 'under' && this.vel.y < 0
        && this.pos.y < 0.45 && this.reachable('me');
      if (e.leftUp || !this.input.mouse.left || autoLift) {
        this.charging = false;
        this.release('L', this.charge, serving, kind, autoLift);
      }
    }
    if (e.rightDown) {
      // 蓄力中按右鍵：取消蓄力，改打輕球（假動作：看起來要重擊，結果吊球）
      if (this.charging) { this.charging = false; this.charge = 0; this.P.me.setWindup(false); }
      this.release('R', 0, serving, kind);
    }

    if (this.swing) {
      this.swing.t += dt;
      if (this.swing.t > this.swing.window) this.swing = null;
    }
  }

  // 腳步聲：跑一步一聲（衝刺步伐比較大、比較重）；急停、急轉時球鞋「啾」一聲
  tickFootsteps(dt) {
    this.steps ??= { me: { d: 0, vx: 0, vz: 0, cd: 0 }, cpu: { d: 0, vx: 0, vz: 0, cd: 0 } };
    for (const k of ['me', 'cpu']) {
      const s = this.steps[k];
      const vx = k === 'me' ? this.mv.x : this.cpuAI.vx, vz = k === 'me' ? this.mv.z : this.cpuAI.vz;
      const sp = Math.hypot(vx, vz);
      const r = this.P[k].root.position;
      s.cd -= dt;
      const grounded = this.jump[k].y <= 0 && !this.dive[k];
      if (grounded && sp > 0.6) {
        s.d += sp * dt;
        const stride = sp > WALK + 0.3 ? 1.05 : 0.8;
        if (s.d >= stride) { s.d = 0; sfx('step', this.settings, { x: r.x, z: r.z, sprint: sp > WALK + 0.3 }); }
      } else s.d = 0.5;
      const acc = Math.hypot(vx - s.vx, vz - s.vz) / dt;
      const prev = Math.hypot(s.vx, s.vz);
      // 只有真的急停、急轉才會「啾」，而且不會太頻繁
      if (grounded && s.cd <= 0 && acc > 24 && Math.max(sp, prev) > 3.2) {
        s.cd = 1.1;
        sfx('squeak', this.settings, { x: r.x, z: r.z, amount: Math.min(1, acc / 30) });
      }
      s.vx = vx; s.vz = vz;
    }
  }

  // 觀眾的熱烈程度：來回越久越熱
  crowdLevel() {
    if (!this.active) return 0.35;
    if (this.paused) return 0.12;
    if (this.state === 'rally') return Math.min(1, 0.4 + this.rally * 0.05);
    return 0.45;
  }

  swingKind() {
    // 球在頭頂以上 → 上手揮拍；否則下手
    const rel = this.pos.y - this.jump.me.y;
    return this.flight && rel > 1.45 ? 'over' : 'under';
  }

  release(button, charge, serving, kind, auto = false) {
    if (serving) {
      this.P.me.strike('under');
      this.serve('me', button === 'L' ? 'serveHigh' : 'serveShort', charge);
      return;
    }
    if (this.state !== 'rally') { this.P.me.setWindup(false); return; }
    this.P.me.strike(kind);
    sfx('swing', this.settings, { x: this.P.me.root.position.x, z: this.P.me.root.position.z });
    const window = (kind === 'under' ? SWING_WINDOW_LOW : SWING_WINDOW) * this.pMods.timingMul;
    // 球已經在範圍內才放開 → 晚了 inZone 秒（會馬上擊球）；還沒進來 → 之後量早了幾秒
    // 自動挑球固定算 GOOD
    this.swing = { button, charge, t: 0, window, kind, auto, lateBy: auto ? 0 : this.inZone };
  }

  // ---------- 電腦 ----------
  tickCpu(dt) {
    if (this.state === 'serve') this.cpuStamina = Math.min(100, this.cpuStamina + STAM.regenDead * this.cpuMods.staminaRegen * dt);
    if (this.dive.cpu) {
      this.tickDive('cpu', dt);
      this.speeds.cpu = 0;
      this.cpuAI.vx = this.cpuAI.vz = 0;
      return;
    }
    if (this.state === 'serve' && this.server === 'cpu') {
      this.serveTimer += dt;
      this.speeds.cpu = 0;
      if (this.serveTimer > 1.2) {
        this.P.cpu.strike('under');
        const s = this.cpuAI.chooseServe(this.P.cpu.root.position);
        this.serve('cpu', s.type, s.charge, s);
      }
      return;
    }
    if (this.state === 'serve') { this.speeds.cpu = 0; return; }
    if (this.cpuStamina <= 1) this.cpuExhausted = true;
    if (this.cpuExhausted && this.cpuStamina >= STAM.recover) this.cpuExhausted = false;
    // 電腦與玩家共用同一套體力與速度規則
    this.cpuAI.staminaMul = staminaEffect(this.cpuStamina).move;
    this.cpuAI.exhausted = this.cpuExhausted;
    this.speeds.cpu = this.cpuAI.move(dt, LIMITS);
    let cpuRegen;
    if (this.state !== 'rally') cpuRegen = STAM.regenDead * this.cpuMods.staminaRegen;
    else if (this.cpuAI.isSprintingNow) cpuRegen = -STAM.sprint * this.cpuMods.staminaDrain;
    else cpuRegen = (this.speeds.cpu < 1 ? STAM.regenStill : STAM.regenMove) * this.cpuMods.staminaRegen;
    this.cpuStamina = THREE.MathUtils.clamp(this.cpuStamina + cpuRegen * dt, 0, 100);
    this.tryCpuJump();
    this.cpuAI.jumpY = this.jump.cpu.y;
  }

  playerJump() {
    const me = this.P.me.root.position;
    const jumpCost = STAM.jump * this.pMods.staminaDrain * (this.hasPassive('me', 'skywalker') ? 0.5 : 1);
    if (this.jump.me.y > 0 || this.jump.me.vy > 0 || this.stamina < jumpCost) return false;
    this.jump.me.vy = 3.4 * this.pMods.jumpVel;
    sfx('jump', this.settings, { x: me.x, z: me.z });
    this.stamina -= jumpCost;
    return true;
  }

  // 手機：高球（長球、挑球、高發球）落到中後場，角色已經走到位、時間充裕、體力夠 → 自動起跳，
  // 讓玩家在空中快撥 = 跳殺、往下滑 = 跳吊。時機不好（剛趕到、要衝刺、球太低太平、體力不足）就不跳。
  // 玩家已經慢推（長球）就不跳，省體力。每一球只決定一次。
  tryAutoJump() {
    if (this.autoJump !== 'pending') return;
    if (this.state !== 'rally' || !this.flight || this.lastHitter !== 'cpu' || this.dive.me) { this.autoJump = 'no'; return; }
    const plan = this.auto.plan;
    if (!plan || this.auto.delay > 0 || this.vel.y >= 0) return;
    if ((this.auto.apex ?? 0) < 4 || plan.y < 2.1 || plan.z < 2.4 || plan.z > 5.6) { this.autoJump = 'no'; return; }
    const sw = this.touchSwing;
    if (sw && sw.dir === 'up' && !sw.fast) { this.autoJump = 'no'; return; }
    const p = predictAtHeight(this.pos, this.vel, plan.y + 0.5);
    if (!p || p.t > 0.3) return;                       // 還太早，等球再掉一點
    this.autoJump = 'no';
    if (p.t < 0.2) return;                             // 太晚了，跳起來會揮空
    const r = this.P.me.root.position;
    const inPlace = Math.hypot(plan.x - 0.3 - r.x, plan.z + 0.2 - r.z) < 0.45 && !this.auto.sprint;
    if (!inPlace || this.exhausted || this.stamina < 40) return;
    if (this.playerJump()) this.autoJump = 'yes';
  }

  // 電腦起跳：高球往下掉到它的頭頂擊球點前，算好時間起跳，在跳到最高點附近出手
  tryCpuJump() {
    const j = this.jump.cpu, ai = this.cpuAI, plan = ai.plan;
    if (this.state !== 'rally' || !this.flight || this.lastHitter !== 'me' || ai.leave || !plan) return;
    if (j.y > 0 || j.vy > 0 || this.dive.cpu || this.vel.y >= 0 || this.pos.z > -0.5) return;
    if (plan.y < 2.0 || plan.z > -2.6 || plan.z < -5.2) return;          // 只有後場、中場的頭頂高球
    if (this.cpuJumpFor !== this.rally) {                                // 每一球只決定一次
      this.cpuJumpFor = this.rally;
      this.cpuJumpWant = this.cpuStamina > 30 && Math.random() < ai.jumpChance();
    }
    if (!this.cpuJumpWant) return;
    const r = this.P.cpu.root.position;
    if (Math.hypot(plan.x - r.x, plan.z - r.z) > 0.8 * this.cpuMods.reachMul) return;            // 還沒跑到位
    const p = predictAtHeight(this.pos, this.vel, plan.y + 0.5);
    if (!p || p.t > 0.3) return;
    j.vy = 3.4 * this.cpuMods.jumpVel;
    this.cpuJumpWant = false;
    const cpuJumpCost = STAM.jump * this.cpuMods.staminaDrain * (this.hasPassive('cpu', 'skywalker') ? 0.5 : 1);
    this.cpuStamina = Math.max(0, this.cpuStamina - cpuJumpCost);
    sfx('jump', this.settings, { x: r.x, z: r.z });
  }

  tickJumps(dt) {
    for (const k of ['me', 'cpu']) {
      const j = this.jump[k];
      if (j.y > 0 || j.vy > 0) {
        j.y += j.vy * dt;
        j.vy -= 9.81 * dt;
        if (j.y <= 0) {
          j.y = 0; j.vy = 0;
          const r = this.P[k].root.position;
          sfx('jumpLand', this.settings, { x: r.x, z: r.z });
        }
      }
    }
  }

  // ---------- 魚躍救球 ----------
  tryDive(who) {
    if (!this.flight || this.dive[who] || this.lastHitter === who) return;
    if (this.jump[who].y > 0 || this.vel.y >= 0 || this.pos.y > 1.3) return;
    if (who === 'me' && this.stamina < 8) return;
    if (who === 'me' && !(this.touchMode ? this.touchSwing : this.diveIntent > 0)) return;
    if (who === 'cpu' && !this.cpuDiveOK) return;         // 電腦不一定會撲（看難度）
    const mySide = who === 'me' ? this.pos.z > 0.05 : this.pos.z < -0.05;
    if (!mySide || this.reachable(who)) return;

    // 球快落地的位置與時間
    const p = this.pos.y > 0.25 ? predictAtHeight(this.pos, this.vel, 0.25) : { x: this.pos.x, z: this.pos.z, t: 0 };
    if (!p || p.t > 0.45) return;

    const r = this.P[who].root.position;
    const f = who === 'me' ? -1 : 1;
    const dx = p.x - r.x, dz = p.z - (r.z + f * 0.2);
    const d = Math.hypot(dx, dz);
    const m = this.modsOf(who);
    const maxDiveReach = DIVE.reach * m.reachMul;
    if (d < REACH * 0.9 || d > maxDiveReach) return;            // 太近不用撲、太遠撲不到

    const vx = who === 'me' ? this.mv.x : this.cpuAI.vx;
    const vz = who === 'me' ? this.mv.z : this.cpuAI.vz;
    const sp = Math.hypot(vx, vz);
    if (sp < DIVE.minSpeed) return;
    if ((vx * dx + vz * dz) / (sp * d) < DIVE.aim) return;    // 沒有朝球的方向跑

    const ux = dx / d, uz = dz / d;
    const world = Math.atan2(-ux, -uz);
    let yaw = world - this.P[who].root.rotation.y;
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    this.dive[who] = { t: 0, ux, uz, yaw };
    if (who === 'me') this.stamina = Math.max(0, this.stamina - STAM.dive * m.staminaDrain);
    else this.cpuStamina = Math.max(0, this.cpuStamina - STAM.dive * m.staminaDrain);
    const rp = this.P[who].root.position;
    sfx('dive', this.settings, { x: rp.x, z: rp.z });
    sfx('ooh', this.settings, { power: 0.7 });
  }

  tickDive(who, dt) {
    const dv = this.dive[who];
    dv.t += dt;
    const r = this.P[who].root.position;
    const m = this.modsOf(who);
    const slideSpeed = DIVE.speed * Math.sqrt(m.moveSpeed);
    const down = DIVE.down * m.diveRecover;
    const total = DIVE.total * m.diveRecover;
    if (dv.t < DIVE.slide) {
      const v = slideSpeed * (1 - dv.t / DIVE.slide);
      r.x = THREE.MathUtils.clamp(r.x + dv.ux * v * dt, -LIMITS.x, LIMITS.x);
      const z = r.z + dv.uz * v * dt;
      r.z = who === 'me' ? THREE.MathUtils.clamp(z, LIMITS.zMin, LIMITS.zMax) : THREE.MathUtils.clamp(z, -LIMITS.zMax, -LIMITS.zMin);
    }
    let k;
    if (dv.t < 0.12) k = dv.t / 0.12;
    else if (dv.t < down) k = 1;
    else k = 1 - (dv.t - down) / (total - down);
    this.P[who].setDive(Math.max(0, k), dv.yaw);
    if (dv.t >= total) { this.dive[who] = null; this.P[who].setDive(0); }
  }

  diveSave(who) {
    const hitterZ = this.P[who].root.position.z;
    const m = this.modsOf(who);
    let res;
    if (who === 'me') {
      const pick = chooseShot({
        relHeight: this.pos.y, button: Math.abs(hitterZ) < 2.6 ? 'R' : 'L', charge: 0.3,
        aim: this.aimPoint, jumping: false, hitterZ, dir: -1,
      });
      res = executeShot({
        ...pick, from: this.pos.clone(), charge: 0.3, quality: 'good',
        staminaFactor: 0.85 * m.shotPower, errorMul: m.errorMul, netMarginMul: m.netMarginMul,
      });
    } else {
      const s = this.cpuAI.chooseShot(this.pos, this.P.me.root.position, this.pos.y);
      res = executeShot({
        ...s, from: this.pos.clone(), quality: 'good',
        staminaFactor: 0.85 * m.shotPower, errorMul: m.errorMul, netMarginMul: m.netMarginMul,
      });
    }
    this.launch(who, res, 'good');
    for (const st of this.skillSlots[who] || []) {
      if (st?.card?.id === 'acrobat') {
        this.addStamina(who, st.card.diveHeal);
        st.buffTimer = st.card.diveDuration;
        this.recomputeSideMods(who);
        this.updateSkillHud(who);
      }
    }
    this.popup(t('魚躍救球！'), this.pos.clone().setY(this.pos.y + 0.9), who === 'me' ? 'q-dive' : 'q-cpu');
  }

  // ---------- 手機：滑動 ----------
  onSwipe(s) {
    if (!this.active || this.paused || !this.touchMode) return;
    if (this.touchPreview) { this.touchPreview.released = true; this.touchPreview.t = 0; }
    if (this.state === 'serve' && this.server === 'me') {
      const high = s.dir === 'up';
      const { x, z } = this.serveTouchTarget(s);
      this.rawAim.set(x, 0, z);
      this.P.me.strike('under');
      this.serve('me', high ? 'serveHigh' : 'serveShort', 0.4 + s.power * 0.6);
      return;
    }
    if (this.state !== 'rally' || this.lastHitter === 'me' || this.dive.me) return;
    this.touchSwing = { ...s, t: 0 };
    if (this.touchPreview) { this.touchPreview.released = true; this.touchPreview.t = 0; }
    // 球已經在揮拍範圍內 → 立刻打；還在飛過來 → 先記住，到了再打
    if (this.reachable('me')) { this.hitTouch(); return; }
    this.P.me.setWindup(true, this.swingKind());
  }

  // 滑動方向 → 落點左右：球在畫面上飛的方向 = 手指滑的方向。
  // 做法：從球正下方的地面點，沿手指方向在畫面上走一小段，投影回地面得到球場上的方向，再延伸到目標深度。
  // 吊球、放網、擋網的左右幅度打 65 折（比較不會出界，方向會比手指稍微正一點）。
  swipeTargetX(sw, type) {
    const maxX = type === 'net' ? 2.15 : RALLY_AIM.maxX;
    if (sw.ux === undefined) return THREE.MathUtils.clamp(sw.sx * maxX, -maxX, maxX);
    this._swFrom ??= new THREE.Vector3();
    this._swHs ??= new THREE.Vector3();
    this._swFwd ??= new THREE.Vector3();
    this._swHit ??= new THREE.Vector3();
    const from = this._swFrom.set(sw.fromX ?? this.pos.x, 0, sw.fromZ ?? this.pos.z);
    const hs = this._swHs.copy(from).project(this.camera);
    const W = window.innerWidth, H = window.innerHeight;
    // 「直直滑」= 沿著球場直線打；手指角度相對球場直線投影量測
    const fwd = this._swFwd.set(from.x, 0, from.z - 1).project(this.camera);
    let s0x = (fwd.x - hs.x) * W / 2, s0y = -(fwd.y - hs.y) * H / 2;
    const s0l = Math.hypot(s0x, s0y) || 1; s0x /= s0l; s0y /= s0l;
    // 下滑（吊球類）一樣往對面飛：上下方向一律當成往上
    const al = Math.atan2(sw.ux, Math.abs(sw.uy));
    const dxp = s0x * Math.cos(al) - s0y * Math.sin(al), dyp = s0x * Math.sin(al) + s0y * Math.cos(al);
    const ndx = dxp * 2 / W, ndy = -dyp * 2 / H;
    const k = 0.25 / (Math.hypot(ndx, ndy) || 1);
    this.ray.setFromCamera({ x: hs.x + ndx * k, y: hs.y + ndy * k }, this.camera);
    const hit = this.ray.ray.intersectPlane(this.ground, this._swHit);
    let dx, dz;
    if (hit && hit.z < from.z - 0.05) { dx = hit.x - from.x; dz = hit.z - from.z; }
    else { dx = Math.sign(sw.ux) || 1; dz = -0.05; }
    const targetZ = -(sw.depth ?? 4);
    let x = from.x + dx * ((targetZ - from.z) / dz);
    const soft = type === 'drop' || type === 'net' || type === 'block';
    if (soft) x = from.x + (x - from.x) * 0.65;
    // 比照電腦版 RALLY_AIM 限制在單打界內安全邊距，不再因斜滑輕易飛出邊線
    return THREE.MathUtils.clamp(x, -maxX, maxX);
  }

  // 依滑動算出「會打出什麼球、落在哪」（擊球和預覽共用）
  touchPlan(sw, rel, hitterZ, y, jumping = false) {
    const pick = touchShot(sw, rel, hitterZ, y, jumping);
    pick.target.z = THREE.MathUtils.clamp(pick.target.z, RALLY_AIM.minZ, RALLY_AIM.maxZ);
    pick.depth = -pick.target.z;
    pick.target.x = this.swipeTargetX({ ...sw, depth: pick.depth }, pick.type);
    return pick;
  }

  // 手指還在滑的時候：在球場上即時顯示落點（節流至 ~30fps 避免手機拖曳卡頓）
  previewSwipe(s) {
    if (!s || !this.active || this.paused || !this.touchMode) { this.touchPreview = null; return; }
    const now = performance.now();
    if (this._lastPrevT && now - this._lastPrevT < 32) return;
    this._lastPrevT = now;
    let p;
    if (this.state === 'serve' && this.server === 'me') {
      p = this.serveTouchTarget(s);
      this.touchPreview = { x: p.x, z: p.z, ok: true, t: 0 };
      return;
    }
    if (this.state !== 'rally' || this.lastHitter === 'me') { this.touchPreview = null; return; }
    const plan = this.auto.plan;
    const y = plan ? plan.y : this.pos.y;
    const hz = plan ? plan.z + 0.2 : this.P.me.root.position.z;
    const pick = this.touchPlan(plan ? { ...s, fromX: plan.x, fromZ: plan.z } : s, y, hz, y, this.jump.me.y > 0.15);
    let t = pick.target;
    if (plan && ['smash', 'halfSmash', 'jumpSmash', 'drive'].includes(pick.type)) {
      const sol = executeShot({ ...pick, from: new THREE.Vector3(plan.x, plan.y, plan.z), charge: s.power,
        quality: 'perfect', extraError: -QUALITY.perfect.error });
      if (sol.ok) t = sol.landing;
    }
    this.touchPreview = { x: t.x, z: t.z, ok: isIn(t.x, t.z, -1), t: 0 };
  }

  serveTouchTarget(s) {
    // 發球：落點一定在發球區內，左右照滑動方向、深淺照滑的長度
    const b = this.serveBox();
    const cx = (b.minX + b.maxX) / 2, half = (b.maxX - b.minX) / 2;
    const x = THREE.MathUtils.clamp(cx + s.sx * half, b.minX + 0.2, b.maxX - 0.2);
    const z = s.dir === 'up' ? -(5.3 + Math.min(1, s.m) * 1.0) : -(2.15 + Math.min(1, s.m) * 0.45);
    return { x, z };
  }

  hitTouch() {
    const sw = this.touchSwing;
    this.touchSwing = null;
    const rel = this.pos.y - this.jump.me.y;
    const hitterZ = this.P.me.root.position.z;
    const jumping = this.jump.me.y > 0.15;
    const pick = this.touchPlan(sw, rel, hitterZ, this.pos.y, jumping);
    // 時機：球到之前 0.4 秒內滑 → PERFECT，再早一點 → GOOD，太早 → EARLY（手機角色會自動在球到時出手，所以不會 LATE）
    const quality = sw.t < 0.4 * this.pMods.timingMul ? 'perfect' : sw.t < 0.9 * this.pMods.timingMul ? 'good' : 'early';
    this.P.me.setWindup(false);
    this.P.me.strike(rel >= 1.45 ? 'over' : 'under');
    const fx = staminaEffect(this.stamina);
    this.stamina = Math.max(0, this.stamina - (STAM.hit[pick.type] ?? 2) * this.pMods.staminaDrain);
    // 吊球／放網／擋網力道很小，從後場打可能到不了想要的深度：不夠深就自動多加一點力
    const soft = pick.type === 'drop' || pick.type === 'block' || pick.type === 'net';
    let res, mult = 1;
    for (let i = 0; i < 6; i++) {
      res = executeShot({ ...pick, from: this.pos.clone(), charge: sw.power, quality,
        staminaFactor: fx.power * this.pMods.shotPower * mult, extraError: fx.error,
        errorMul: this.pMods.errorMul, netMarginMul: this.pMods.netMarginMul });
      if (!soft || Math.abs(res.landing.z) >= Math.abs(pick.target.z) - 0.5) break;
      mult *= 1.12;
    }
    if (jumping && pick.type === 'drop') res.name = '跳吊';
    this.launch('me', res, quality);
  }

  // ---------- 發球 ----------
  serve(who, type, charge, cpuShot) {
    const srv = this.P[who].root.position;
    const dir = who === 'me' ? -1 : 1;
    const xSign = -Math.sign(srv.x) || 1;       // 對角
    let target;
    if (cpuShot) target = cpuShot.target;
    else {
      // 玩家：直接打向準心。準心在發球區外 → 球就會落在區外 → 發球失誤
      target = { x: this.rawAim.x, y: 0, z: this.rawAim.z };
    }
    const res = executeShot({ type, from: this.pos.clone(), target, charge, quality: 'perfect', extraError: cpuShot?.extraError ?? 0 });
    this.serveFromX = srv.x;          // 記下發球時站哪一邊（之後球員會移動，不能用落地時的位置判斷對角）
    this.serveLaunch = true;          // 讓電腦知道這是發球（判斷要看發球區）
    this.launch(who, res);
    this.serveLaunch = false;
    this.isServe = true;
    this.state = 'rally';
    this.message(null);
  }

  // ---------- 擊球判定 ----------
  reachable(who) {
    if (this.lastHitter === who) return false;
    const r = this.P[who].root.position;
    const dv = this.dive[who];
    const rMul = this.modsOf(who).reachMul;
    if (dv) {
      if (dv.t > DIVE.hitWindow) return false;
      const cx = r.x + dv.ux * 0.45, cz = r.z + dv.uz * 0.45;
      const side = who === 'me' ? this.pos.z > 0.05 : this.pos.z < -0.05;
      return side && Math.hypot(this.pos.x - cx, this.pos.z - cz) < 1.05 * rMul && this.pos.y > 0.02 && this.pos.y < 1.0;
    }
    const f = who === 'me' ? -1 : 1;           // 往網子方向偏一點
    const dx = this.pos.x - r.x;
    const dz = this.pos.z - (r.z + f * 0.2);
    const side = who === 'me' ? this.pos.z > 0.05 : this.pos.z < -0.05;
    const reach = (REACH + (this.pos.y < 1.0 ? LUNGE : 0)) * rMul;
    return side && Math.hypot(dx, dz) < reach && this.pos.y > 0.06 && this.pos.y < REACH_TOP + this.jump[who].y;
  }

  zoneLevel() {
    if (this.state !== 'rally' || !this.flight || this.lastHitter === 'me') return 0;
    if (this.reachable('me')) return 2;
    const r = this.P.me.root.position;
    return this.vel.z > 0 && this.pos.z > -1 && Math.hypot(this.pos.x - r.x, this.pos.z - r.z) < 2.4 ? 1 : 0;
  }

  checkHits(dt) {
    for (const who of ['me', 'cpu']) {
      if (this.dive[who] && this.reachable(who)) { this.diveSave(who); return; }
    }
    const meIn = this.reachable('me');
    this.inZone = meIn ? this.inZone + dt : 0;

    if (meIn && this.touchSwing && (this.auto.wantsHit(this.pos.y, this.jump.me.y) || this.pos.y < 0.45 || this.inZone > 0.45)) {
      this.hitTouch();
      return;
    }

    if (meIn && this.swing) {
      const sw = this.swing, lim = TIMING[sw.kind] ?? TIMING.over;
      const tMul = this.pMods.timingMul;
      const off = sw.lateBy > 0 ? sw.lateBy : -sw.t;     // 正 = 晚、負 = 早
      const quality = sw.auto ? 'good'
        : Math.abs(off) <= lim.perfect * tMul ? 'perfect'
        : Math.abs(off) <= lim.good * tMul ? 'good'
        : off < 0 ? 'early' : 'late';
      const jumping = this.jump.me.y > 0.15;
      const rel = this.pos.y - this.jump.me.y;
      const pick = chooseShot({
        relHeight: rel, button: this.swing.button, charge: this.swing.charge,
        aim: this.aimPoint, jumping, hitterZ: this.P.me.root.position.z, dir: -1,
      });
      const fx = staminaEffect(this.stamina);
      this.stamina = Math.max(0, this.stamina - (STAM.hit[pick.type] ?? 2) * this.pMods.staminaDrain);
      const res = executeShot({ ...pick, from: this.pos.clone(), charge: this.swing.charge, quality,
        staminaFactor: fx.power * this.pMods.shotPower, extraError: fx.error,
        errorMul: this.pMods.errorMul, netMarginMul: this.pMods.netMarginMul });
      this.swing = null;
      this.launch('me', res, quality);
      return;
    }

    if (this.reachable('cpu') && this.cpuAI.wantsToHit(this.pos.y)) {
      const rel = this.pos.y - this.jump.cpu.y;
      const s = this.cpuAI.chooseShot(this.pos, this.P.me.root.position, rel, this.jump.cpu.y > 0.15);
      this.P.cpu.strike(rel >= 1.45 ? 'over' : 'under');
      const fx = staminaEffect(this.cpuStamina);
      this.cpuStamina = Math.max(0, this.cpuStamina - (STAM.hit[s.type] ?? 2) * this.cpuMods.staminaDrain);
      const res = executeShot({
        ...s, from: this.pos.clone(),
        staminaFactor: fx.power * this.cpuMods.shotPower,
        extraError: (s.extraError ?? 0) + fx.error,
        errorMul: this.cpuMods.errorMul,
        netMarginMul: this.cpuMods.netMarginMul,
      });
      this.launch('cpu', res, s.quality);
    }
  }

  launch(who, res, quality) {
    this.vel.set(res.vel.x, res.vel.y, res.vel.z);
    this.flight = true;
    this.flightTime = 0;
    this.lastHitter = who;
    this.isServe = false;
    this.netHit = false;
    this.rally++;

    const thunderHit = this.hasSkillOn(who, 'thunder');
    const power = res.power || thunderHit;
    this.freeze = thunderHit ? 0.095 : power ? 0.08 : quality === 'perfect' ? 0.05 : 0.02;
    this.rig.shake = thunderHit ? 0.3 : power ? 0.22 : quality === 'perfect' ? 0.06 : 0;
    this.fx.setTrailColor(thunderHit ? '#ffe03b' : power ? '#ff6a4d' : quality === 'perfect' ? '#ffd84a' : '#ffffff');
    sfx('hit', this.settings, { type: res.type, quality, x: this.pos.x, z: this.pos.z, speed: res.speed || 20 });

    // 只有往自己這邊飛的球才顯示落點圈；對手開啟「幻影」時隱藏落點提示
    const mirageHide = who === 'cpu' && this.hasSkillOn('cpu', 'mirage');
    const showLanding = who === 'cpu' && this.settings.landingMarker && !mirageHide;
    this.fx.setLanding(showLanding ? res.landing : null);
    this.landingTime = showLanding ? res.time : 0;
    this.landingPoint = who === 'cpu' ? res.landing : null;

    if (who === 'me') {
      if (quality) this.popup(QUALITY[quality].label, this.pos, `q-${quality}`, t(res.name));
      else this.popup(t(res.name), this.pos, 'q-good');
      this.onSkillHit('me', quality);
      this.cpuAI.onOpponentHit(this.pos, this.vel, res.type, { landing: res.landing, box: this.cpuJudgeBox(), serve: !!this.serveLaunch });
      this.auto.onSelfHit();
      this.cpuDiveOK = !this.cpuAI.leave && Math.random() < 0.1 + this.diff.ai.read * 0.88;
    } else {
      this.popup(t(res.name), this.pos, 'q-cpu');
      this.onSkillHit('cpu', quality);
      this.cpuAI.onSelfHit();
      if (this.touchMode) {
        const fx = staminaEffect(this.stamina);
        this.autoJump = 'pending';
        this.auto.onIncoming(this.pos, this.vel, {
          walk: WALK * this.pMods.moveSpeed * fx.move,
          sprint: SPRINT * this.pMods.moveSpeed * fx.move,
          delay: this.pMods.autoDelay,
          reach: REACH * this.pMods.reachMul,
        });
      }
    }
  }

  // ---------- 羽球飛行 ----------
  tickShuttle(dt) {
    this.prev.copy(this.pos);
    const chronoSlow = (this.hasSkillOn('me', 'chrono') || this.hasSkillOn('cpu', 'chrono')) ? 0.62 : 1;
    step(this.pos, this.vel, dt * chronoSlow);
    this.flightTime += dt * chronoSlow;

    // 撞網：從下方穿過網子高度
    const crossed = this.prev.z !== 0 && Math.sign(this.prev.z) !== Math.sign(this.pos.z);
    if (crossed && !this.netHit && Math.abs(this.pos.x) < COURT.halfWidthDoubles + 0.05 && this.pos.y < COURT.netCenterHeight + 0.02) {
      this.netHit = true;
      this.pos.z = Math.sign(this.prev.z) * 0.04;
      this.vel.set(this.vel.x * 0.2, Math.min(this.vel.y, 0) * 0.3, -this.vel.z * 0.08);
      this.fx.setLanding(null);
      this.landingTime = 0;
      sfx('net', this.settings, { x: this.pos.x });
    }

    if (this.pos.y <= CORK_R) {
      // 落地點取球頭剛碰地的那一瞬間（內插，不會因為一步走太遠而多算幾公分）
      const f = this.prev.y > this.pos.y ? (this.prev.y - CORK_R) / (this.prev.y - this.pos.y) : 1;
      this.pos.x = this.prev.x + (this.pos.x - this.prev.x) * f;
      this.pos.z = this.prev.z + (this.pos.z - this.prev.z) * f;
      this.pos.y = CORK_R;
      this.flight = false;
      this.vel.set(this.vel.x, -0.01, this.vel.z);
      sfx('land', this.settings, { x: this.pos.x, z: this.pos.z });
      // 壓線附近（裡外 25 公分內）觀眾會「喔～」
      const nearLine = Math.min(Math.abs(Math.abs(this.pos.x) - COURT.halfWidthSingles), Math.abs(Math.abs(this.pos.z) - COURT.halfLength));
      if (this.state === 'rally' && !this.netHit && nearLine < 0.25) sfx('ooh', this.settings, { power: 1 });
      if (this.state === 'rally') this.resolvePoint();
    } else if (this.flightTime > 10) {
      this.flight = false;
      this.resolvePoint();
    }
  }

  // ---------- 得分 ----------
  resolvePoint() {
    const { x, z } = this.pos;
    const owner = z > 0 ? 'me' : 'cpu';                 // 落在誰的場地
    const inCourt = isIn(x, z, owner === 'me' ? 1 : -1);
    let winner, reason;

    if (this.isServe) {
      const srvX = this.serveFromX ?? this.P[this.lastHitter].root.position.x;
      const box = owner !== this.lastHitter && inCourt && Math.abs(z) >= COURT.shortService - IN_TOL && -Math.sign(srvX) * x >= -IN_TOL;   // 球頭碰到前發球線、中線也算界內
      if (box) { winner = this.lastHitter; reason = '發球得分'; }
      else { winner = other(this.lastHitter); reason = this.netHit ? '發球掛網' : '發球失誤'; }
    } else if (this.netHit) {
      winner = other(this.lastHitter); reason = '掛網';
    } else if (inCourt) {
      winner = other(owner); reason = owner === 'me' ? '界內' : '得分！';
    } else {
      winner = other(this.lastHitter); reason = '出界';
    }

    this.score[winner]++;
    this.server = winner;
    this.state = 'pointEnd';
    this.endTimer = 2.0;
    this.swing = null;
    this.fx.setLanding(null);
    this.landingTime = 0;
    this.updateScoreHud(winner);
    this.recomputeSideMods('me');
    this.recomputeSideMods('cpu');
    this.updateSkillHud('me');
    this.updateSkillHud('cpu');
    sfx(winner === 'me' ? 'point' : 'lose', this.settings, { power: Math.min(1, 0.35 + this.rally / 14) });
    this.message(t(reason), '', winner === 'me' ? 'good' : 'bad');
  }

  // ---------- HUD ----------
  updateScoreHud(flash) {
    const me = $('#hud-score-me'), cpu = $('#hud-score-cpu');
    me.textContent = this.score.me;
    cpu.textContent = this.score.cpu;
    const el = flash === 'me' ? me : flash === 'cpu' ? cpu : null;
    if (el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  }

  message(title, sub = '', tone = '') {
    const box = $('#hud-msg');
    if (!title) { box.classList.remove('show'); return; }
    box.className = `hud-msg show ${tone}`;
    box.querySelector('b').textContent = title;
    box.querySelector('span').textContent = sub;
  }

  project(p) {
    const v = this.tmp.copy(p).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  }

  popup(text, worldPos, cls, sub) {
    const s = this.project(worldPos);
    const el = document.createElement('div');
    el.className = `popup ${cls}`;
    el.innerHTML = `<b>${text}</b>${sub ? `<small>${sub}</small>` : ''}`;
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    $('#popups').appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  // 鏡頭跟隨的深度：球往自己後場飛時，鏡頭多退一點，讓落點留在畫面裡
  cameraFocusZ() {
    const z = this.P.me.root.position.z;
    if (this.state === 'rally' && this.flight && this.lastHitter === 'cpu' && this.landingPoint) {
      return Math.max(z, this.landingPoint.z - 1.1);
    }
    return z;
  }

  // 羽球跑出畫面時，在畫面邊緣顯示箭頭和高度
  updateOffscreen() {
    const el = $('#shuttle-ind');
    if (!this.flight || this.paused) { el.classList.remove('show'); return; }
    const v = this.tmp.copy(this.pos).project(this.camera);
    const behind = v.z > 1;
    const out = behind || Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.92;
    el.classList.toggle('show', out);
    if (!out) return;
    let x = behind ? -v.x : v.x, y = behind ? -v.y : v.y;
    const m = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.82, 1);
    x /= m; y /= m;
    const sx = (x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-y * 0.5 + 0.5) * window.innerHeight;
    el.style.left = `${sx}px`;
    el.style.top = `${Math.max(sy, 130)}px`;     // 不要蓋到上方比分
    const ang = Math.atan2(-(behind ? -v.y : v.y), behind ? -v.x : v.x);
    el.querySelector('i').style.transform = `rotate(${ang}rad)`;
    el.querySelector('b').textContent = `${this.pos.y.toFixed(1)} m`;
    el.classList.toggle('coming', this.lastHitter === 'cpu');
  }

  showCharge(on) { $('#charge').classList.toggle('show', on); }

  updateChargeHud() {
    const on = this.charging && !this.paused;
    this.showCharge(on);
    if (!on) return;
    const r = this.P.me.root.position;
    const s = this.project(this.tmp.set(r.x, 2.5 + this.jump.me.y, r.z));
    const el = $('#charge');
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    el.querySelector('i').style.width = `${Math.round(this.charge * 100)}%`;
    el.classList.toggle('full', this.charge >= 0.45);
  }
}
