import * as THREE from 'three';
import { step, isIn, predict, predictAtHeight, IN_TOL, CORK_R } from './physics.js?v=8';
import { chooseShot, executeShot, QUALITY } from './shots.js?v=30';
import { Cpu } from './cpu.js?v=45';
import { Fx } from './fx.js?v=7';
import { SkillFx } from './skillfx.js?v=1';
import { COURT } from '../scene/court.js?v=10';
import { CameraRig } from '../scene/camera.js?v=5';
import {
  BASE_WALK, BASE_SPRINT, SKILL_SLOT_MAX,
  getDifficulty, getPlayerMods, applySkillMultipliers, getSkillCard,
  sanitizePlayerBuild, buildCpuAI, applyStatDelta, appearanceToPlayerOpts,
} from '../config.js?v=40';
import { sfx } from '../ui/sound.js?v=4';
import { t, tf } from '../ui/i18n.js?v=39';
import { cardText } from '../ui/cardText.js?v=2';
import { AutoMover, touchShot } from './mobile.js?v=35';

const DT = 1 / 120;
const REACH = 1.0;                 // 揮拍可及的水平半徑（公尺）
const REACH_TOP = 2.65;            // 站著能打到的最高點（跳起來再加上跳躍高度）
const SWING_WINDOW = 0.26;         // 放開滑鼠後，這段時間內球進入範圍就算擊中（再早就揮空）
const LIMITS_SINGLES = { x: 3.3, zMin: 0.45, zMax: 7.3 };
const LIMITS_DOUBLES = { x: 3.75, zMin: 0.45, zMax: 7.3 };
const RALLY_AIM_SINGLES = { minX: -2.45, maxX: 2.45, minZ: -6.5, maxZ: -0.6 };
const RALLY_AIM_DOUBLES = { minX: -2.95, maxX: 2.95, minZ: -6.5, maxZ: -0.6 };
const SERVE_AIM = { minX: -5, maxX: 5, minZ: -9, maxZ: 0.5 };
const WALK = BASE_WALK, SPRINT = BASE_SPRINT;
const LUNGE = 0.3;                 // 低球（1 m 以下）多出來的跨步距離
const SWING_WINDOW_LOW = 0.36;     // 下手球的擊球時間窗比較寬
// 擊球時機（秒）：以「球進入揮拍範圍」為準，早放、晚放對稱
//   |差| ≤ perfect → PERFECT；≤ good → GOOD；更早 → EARLY；更晚 → LATE
const TIMING = { over: { perfect: 0.06, good: 0.14 }, under: { perfect: 0.08, good: 0.2 } };
// 耐力：衝刺、跳、每一拍都會消耗；對打中回復很慢，死球時才回得比較快
const STAM = {
  sprint: 13, regenStill: 6, regenMove: 2, regenDead: 16, jump: 7, dive: 13, recover: 25,
  hit: { clear: 3, smash: 6, jumpSmash: 12, halfSmash: 3.5, drive: 3, lift: 3, drop: 2, block: 1.5, net: 1.5 },
};
// 耐力對表現的影響：低於一半開始變慢、球變輕，低於 30 擊球也會變不準
export function staminaEffect(s) {
  return {
    move: 0.72 + 0.28 * Math.min(1, s / 50),
    power: 0.84 + 0.16 * Math.min(1, s / 40),
    error: s < 30 ? ((30 - s) / 30) * 0.8 : 0,
  };
}
const MOVE_ACCEL = 14;
const HARD_SHOTS = ['smash', 'jumpSmash', 'halfSmash', 'drive'];
const SOFT_SHOTS = ['drop', 'net', 'block'];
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

const DEFAULT_CPU_OPTS = { shirt: '#ff4d5e', trim: '#ffd84a', shorts: '#2b2b38', hair: '#ff8a2a', hairStyle: 'spiky', shoes: '#ffd84a', racket: '#ffd84a' };
const DEFAULT_CPU2_OPTS = { sex: 'F', hairStyle: 'ponytail', bottom: 'Skirt', shirt: '#e5484d', trim: '#ffffff', shorts: '#1b2a55', hair: '#3a2a22', shoes: '#f4f6fb', shoeAccent: '#e5484d', racket: '#ff4d6d' };
const FAIR_STATS = { stamina: 50, react: 50, speed: 50, power: 50, aim: 50 };
const teamOf = (who) => (who === 'me' || who === 'mate' ? 'me' : 'cpu');
const otherTeam = (tm) => (tm === 'me' ? 'cpu' : 'me');
const sideSign = (who) => (teamOf(who) === 'me' ? 1 : -1);
const partnerOf = (who) => ({ me: 'mate', mate: 'me', cpu: 'cpu2', cpu2: 'cpu' }[who]);
// HUD 每格都會用到同樣的元素：找過一次就記住
const elCache = new Map();
const $ = (s) => {
  let el = elCache.get(s);
  if (!el || !el.isConnected) { el = document.querySelector(s); elCache.set(s, el); }
  return el;
};
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class Match {
  constructor({ scene, camera, rig, me, mate, cpu, cpu2, shuttle, input }) {
    Object.assign(this, { scene, camera, rig, input });
    this.P = { me, mate, cpu, cpu2 };
    this.shuttle = shuttle;
    this.fx = new Fx(scene);
    this.skillFx = new SkillFx(scene);
    this.fx.setVisible(false);
    this.active = false;
    this.paused = false;
    this.doubles = false;
    this.online = null;
    this.arena = null;
    this.arenaLives = null;
    this._arenaEndTimer = 0;
    this.remotePose = null;
    this.remoteLandGrace = 0;
    this.netPoseTick = 0;
    this.netPointSeq = 0;
    this.netHitSeq = 0;
    this.netLastRecvShot = 0;
    this.netLastSentShot = null;
    this.actors = ['me', 'cpu'];
    this.aiActors = ['cpu'];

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
    this.mods = {
      me: getPlayerMods(), mate: getPlayerMods(),
      cpu: getPlayerMods(), cpu2: getPlayerMods(),
    };
    this.pMods = this.mods.me;
    this.skillSlots = { me: [null, null, null], mate: [null, null, null], cpu: [null, null, null], cpu2: [null, null, null] };
    this.skillHudNodes = { me: [], mate: [], cpu: [], cpu2: [] };
    this.hotbarNodes = { me: [], mate: [], cpu: [], cpu2: [] };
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

  limits() { return this.doubles ? LIMITS_DOUBLES : LIMITS_SINGLES; }
  rallyAim() { return this.doubles ? RALLY_AIM_DOUBLES : RALLY_AIM_SINGLES; }
  teamMembers(tm) {
    if (tm === 'me') return this.doubles ? ['me', 'mate'] : ['me'];
    return this.doubles ? ['cpu', 'cpu2'] : ['cpu'];
  }
  modsOf(who) { return this.mods[who] || this.mods.me; }

  // ---------- 流程 ----------
  start(settings, onlineCtx = null, arenaCtx = null) {
    clearTimeout(this._arenaEndTimer);
    this._arenaEndTimer = 0;
    this.settings = settings;
    this.online = onlineCtx || null;
    this.arena = arenaCtx || null;
    this.arenaLives = this.arena ? { me: this.arena.playerLives, cpu: this.arena.oppLives } : null;
    this.doubles = this.arena
      ? !!this.arena.doubles
      : this.online
        ? this.online.mode === 'doubles'
        : settings.matchFormat === 'doubles';
    this.actors = this.doubles ? ['me', 'mate', 'cpu', 'cpu2'] : ['me', 'cpu'];

    // 線上座位 ↔ 本機角色映射 + 規範座標翻轉（藍隊 +1、紅隊 -1）
    this.netFlip = 1;
    this.netSeatToActor = null;
    this.netActorToSeat = null;
    this.netBotActors = [];
    this.netRemoteActors = [];
    let onlineSeatInfo = null;
    if (this.online) {
      const mySeat = this.online.mySeat || (this.online.isHost ? 'p1' : 'p2');
      const isMyBlue = this.doubles ? (mySeat === 'p1' || mySeat === 'p2') : (mySeat === 'p1');
      this.netFlip = isMyBlue ? 1 : -1;
      const s2a = {};
      if (!this.doubles) {
        s2a[mySeat] = 'me';
        s2a[isMyBlue ? 'p2' : 'p1'] = 'cpu';
      } else {
        const mateSeat = { p1: 'p2', p2: 'p1', p3: 'p4', p4: 'p3' }[mySeat];
        const oppSeats = isMyBlue ? ['p3', 'p4'] : ['p1', 'p2'];
        s2a[mySeat] = 'me';
        s2a[mateSeat] = 'mate';
        s2a[oppSeats[0]] = 'cpu';
        s2a[oppSeats[1]] = 'cpu2';
      }
      const a2s = {};
      for (const [s, a] of Object.entries(s2a)) a2s[a] = s;
      this.netSeatToActor = s2a;
      this.netActorToSeat = a2s;

      // 正規化座位資訊（相容 1v1 舊格式與 2v2 seats 物件）
      const rawSeats = this.online.seats || {
        [mySeat]: { isBot: false, profile: this.online.localProfile },
        [a2s.cpu]: { isBot: false, profile: this.online.remoteProfile },
      };
      onlineSeatInfo = {};
      for (const a of this.actors) {
        const s = a2s[a];
        onlineSeatInfo[a] = rawSeats[s] || { isBot: false, profile: a === 'me' ? this.online.localProfile : this.online.remoteProfile };
      }
      if (this.online.isHost) {
        this.netBotActors = this.actors.filter((a) => a !== 'me' && !!onlineSeatInfo[a]?.isBot);
      }
      this.netRemoteActors = this.actors.filter((a) => a !== 'me' && !this.netBotActors.includes(a));
    }

    this.aiActors = this.online
      ? [...this.netBotActors]
      : (this.doubles ? ['mate', 'cpu', 'cpu2'] : ['cpu']);
    document.body.classList.toggle('doubles', this.doubles);
    document.body.classList.toggle('online-match', !!this.online);
    document.body.classList.toggle('arena-match', !!this.arena);
    if (this.P.mate) this.P.mate.root.visible = this.doubles;
    if (this.P.cpu2) this.P.cpu2.root.visible = this.doubles;

    this.diff = this.arena ? this.arena.cpuDiff : getDifficulty(settings);
    const buildFromSeat = (seatEntry) => {
      const prof = seatEntry?.profile;
      // 線上補位電腦依照所選電腦難度直取真實數值（不吃玩家 350 點總和上限，避免職業／傳奇被壓回 50）
      if (seatEntry?.isBot && prof?.stats) {
        const s = prof.stats;
        return {
          stats: {
            stamina: Math.max(0, Math.min(200, Math.round(Number(s.stamina ?? 60)))),
            react:   Math.max(0, Math.min(200, Math.round(Number(s.react ?? 60)))),
            speed:   Math.max(0, Math.min(200, Math.round(Number(s.speed ?? 60)))),
            power:   Math.max(0, Math.min(200, Math.round(Number(s.power ?? 60)))),
            aim:     Math.max(0, Math.min(200, Math.round(Number(s.aim ?? 60)))),
          },
          skills: [null, null, null],
        };
      }
      return sanitizePlayerBuild(prof?.stats, prof?.unlockedSlots, prof?.skills);
    };
    const onlineBuilds = {};
    if (this.online) {
      for (const a of this.actors) onlineBuilds[a] = buildFromSeat(onlineSeatInfo[a]);
    }
    const pBuild = this.arena
      ? { stats: { ...FAIR_STATS }, skills: [...this.arena.playerSkills] }
      : this.online
        ? onlineBuilds.me
        : sanitizePlayerBuild(settings.playerStats, settings.playerUnlockedSlots ?? settings.playerSlots, settings.equippedSkills);
    const mateBuild = this.arena
      ? { stats: { ...FAIR_STATS }, skills: [...this.arena.partnerSkills] }
      : this.online
        ? (onlineBuilds.mate || { stats: { ...FAIR_STATS }, skills: [null, null, null] })
        : sanitizePlayerBuild(
            settings.partnerStats,
            settings.partnerUnlockedSlots ?? settings.partnerSlots,
            settings.partnerEquippedSkills,
          );
    const onlineFair = !!this.online?.rules?.fairMode;
    const isOnlineBot = (a) => !!(this.online && onlineSeatInfo?.[a]?.isBot);
    const fairFor = (a) => !!this.arena || (onlineFair && !isOnlineBot(a));
    const cpu2Diff = this.arena?.cpu2Diff || this.diff;
    this.baseStats = {
      me: fairFor('me') ? { ...FAIR_STATS } : pBuild.stats,
      mate: fairFor('mate') ? { ...FAIR_STATS } : mateBuild.stats,
      cpu: this.online ? (fairFor('cpu') ? { ...FAIR_STATS } : onlineBuilds.cpu.stats) : { ...this.diff.ai.stats },
      cpu2: this.online
        ? (fairFor('cpu2') ? { ...FAIR_STATS } : (onlineBuilds.cpu2?.stats || { ...FAIR_STATS }))
        : { ...cpu2Diff.ai.stats },
    };
    const initSlots = (list) => Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
      const card = getSkillCard(list[i]);
      if (!card) return null;
      if (card.kind === 'active') return { card, active: 0, after: 0, cd: 0, dynamicBoost: 0 };
      return {
        card, hits: 0, unlocked: false, rallyHits: 0, buffTimer: 0,
        lowState: false, nearNet: false, inAir: false, backCourt: false,
        usedRally: false, roll: 0, enemyActive: false,
        stillState: false, fastState: false, edgeState: 0, anchorState: 0,
        highStam: true, oppState: 0, streak: 0, lostLast: false, wonLast: false,
        perfectStacks: 0, marathonOn: false, duelOn: false,
        gs: 0, gn: 0, lastType: '',
      };
    });

    this.score = { me: 0, cpu: 0 };
    this.stamina = { me: 100, mate: 100, cpu: 100, cpu2: 100 };
    this.exhausted = { me: false, mate: false, cpu: false, cpu2: false };
    this.skillSlots = {
      me: onlineFair ? [null, null, null] : initSlots(pBuild.skills),
      mate: this.doubles ? (onlineFair ? [null, null, null] : initSlots(mateBuild.skills)) : [null, null, null],
      cpu: onlineFair ? [null, null, null] : initSlots(this.online ? onlineBuilds.cpu.skills : (this.diff.skills || [])),
      cpu2: this.doubles ? (onlineFair ? [null, null, null] : initSlots(this.online ? (onlineBuilds.cpu2?.skills || []) : (cpu2Diff.skills || []))) : [null, null, null],
    };
    this.rallyTime = 0;
    this.skillDelay = { mate: 0.8 + Math.random() * 0.7, cpu: 0.7 + Math.random() * 0.7, cpu2: 1.1 + Math.random() * 0.8 };
    this.netPoseTick = 0;
    this.netPointSeq = 0;
    this.netHitSeq = 0;
    this.netLastRecvSeq = {};
    this.netLastSentShot = null;
    this.remoteLandGrace = 0;
    this.remotePoses = null;
    if (this.online) {
      this.remotePoses = {};
      for (const a of this.netRemoteActors) {
        this.remotePoses[a] = {
          x: 0, z: sideSign(a) * 3.5, vx: 0, vz: 0, jy: 0,
          stam: 100, ex: false, wind: false, windKind: 'over', diveK: 0, diveYaw: 0, has: false,
        };
      }
    }

    if (this.online) {
      const pOf = (a) => onlineSeatInfo[a]?.profile;
      if (pOf('me')?.appearance) this.P.me.setAppearance(appearanceToPlayerOpts(pOf('me').appearance));
      if (this.doubles && this.P.mate && pOf('mate')?.appearance) this.P.mate.setAppearance(appearanceToPlayerOpts(pOf('mate').appearance));
      if (pOf('cpu')?.appearance) this.P.cpu.setAppearance(appearanceToPlayerOpts(pOf('cpu').appearance));
      if (this.doubles && this.P.cpu2 && pOf('cpu2')?.appearance) this.P.cpu2.setAppearance(appearanceToPlayerOpts(pOf('cpu2').appearance));
      const seatName = (a) => (onlineSeatInfo[a]?.isBot ? t(pOf(a)?.name) : pOf(a)?.name);
      const nMe = seatName('me') || t('玩家');
      const nMate = seatName('mate') || t('隊友');
      const nCpu = seatName('cpu') || t('對手 1');
      const nCpu2 = seatName('cpu2') || t('對手 2');
      $('#hud-me').textContent = this.doubles ? `${nMe} · ${nMate}` : nMe;
      $('#hud-cpu').textContent = this.doubles ? `${nCpu} · ${nCpu2}` : nCpu;
      const setLbl = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };
      setLbl('#hud-st-lbl-me', nMe);
      setLbl('#hud-st-lbl-mate', nMate);
      setLbl('#hud-st-lbl-cpu', nCpu);
      setLbl('#hud-st-lbl-cpu2', nCpu2);
      setLbl('#hud-tag-me', nMe);
      setLbl('#hud-tag-mate', nMate);
      setLbl('#hud-tag-cpu', nCpu);
      setLbl('#hud-tag-cpu2', nCpu2);
    } else if (this.arena) {
      if (this.arena.cpuAppearance) this.P.cpu.setAppearance(this.arena.cpuAppearance);
      if (this.doubles && this.P.cpu2 && this.arena.cpu2Appearance) this.P.cpu2.setAppearance(this.arena.cpu2Appearance);
      const pname = (!settings.playerName || settings.playerName === '玩家') ? t('玩家') : settings.playerName;
      const mname = (!settings.partnerName || settings.partnerName === '隊友') ? t('隊友') : settings.partnerName;
      $('#hud-me').textContent = this.doubles ? `${pname} · ${mname}` : pname;
      $('#hud-cpu').textContent = this.arena.oppName;
      const stCpu = $('#hud-st-lbl-cpu'); if (stCpu) stCpu.textContent = this.arena.oppLabel1 || t('對手 1');
      const stCpu2 = $('#hud-st-lbl-cpu2'); if (stCpu2) stCpu2.textContent = this.arena.oppLabel2 || t('對手 2');
      const tagCpu = $('#hud-tag-cpu'); if (tagCpu) tagCpu.textContent = this.arena.oppLabel1 || t('對手 1');
      const tagCpu2 = $('#hud-tag-cpu2'); if (tagCpu2) tagCpu2.textContent = this.arena.oppLabel2 || t('對手 2');
      const habFloor = $('#hab-floor');
      if (habFloor) habFloor.textContent = `${tf('第 {n} 層', { n: `${this.arena.layer}/${this.arena.totalLayers}` })} · ${t(this.arena.nodeLabel)}`;
      this.updateArenaBar();
    } else {
      this.P.cpu.setAppearance(DEFAULT_CPU_OPTS);
      if (this.P.cpu2) this.P.cpu2.setAppearance(DEFAULT_CPU2_OPTS);
    }

    const mateAiDiff = { ai: buildCpuAI(this.baseStats.mate) };
    if (this.online) {
      this.ais = {
        mate: this.netBotActors.includes('mate') && this.P.mate ? new Cpu(this.P.mate, mateAiDiff, { side: 1, doubles: true }) : null,
        cpu: this.netBotActors.includes('cpu') ? new Cpu(this.P.cpu, { ai: buildCpuAI(this.baseStats.cpu) }, { side: -1, doubles: this.doubles }) : null,
        cpu2: this.netBotActors.includes('cpu2') && this.P.cpu2 ? new Cpu(this.P.cpu2, { ai: buildCpuAI(this.baseStats.cpu2) }, { side: -1, doubles: true }) : null,
      };
    } else {
      this.ais = {
        mate: this.P.mate ? new Cpu(this.P.mate, mateAiDiff, { side: 1, doubles: true }) : null,
        cpu: new Cpu(this.P.cpu, this.diff, { side: -1, doubles: this.doubles }),
        cpu2: this.P.cpu2 ? new Cpu(this.P.cpu2, cpu2Diff, { side: -1, doubles: true }) : null,
      };
    }
    for (const a of this.actors) this.recomputeActorMods(a);

    // 正式 BWF 雙打站位（規範藍隊 p1:+1, p2:-1, p3:-1, p4:+1，再依本機 netFlip 轉換）
    if (this.online && this.doubles) {
      const canonInit = { p1: 1, p2: -1, p3: -1, p4: 1 };
      this.courtSide = { me: 1, mate: -1, cpu: -1, cpu2: 1 };
      for (const [s, val] of Object.entries(canonInit)) {
        const a = this.netSeatToActor[s];
        if (a) this.courtSide[a] = val * this.netFlip;
      }
      this.server = this.netSeatToActor.p1 || 'me';
    } else {
      this.courtSide = { me: 1, mate: -1, cpu: -1, cpu2: 1 };
      this.server = this.online ? (this.netSeatToActor?.p1 || (this.online.isHost ? 'me' : 'cpu')) : 'me';
    }
    this.receiver = this.server === 'me' ? 'cpu' : 'me';
    this.blueClaimer = 'me';
    this.redClaimer = 'cpu';
    this.formationAttack = { me: false, cpu: false };

    this.jump = {
      me: { y: 0, vy: 0 }, mate: { y: 0, vy: 0 },
      cpu: { y: 0, vy: 0 }, cpu2: { y: 0, vy: 0 },
    };
    this.dive = { me: null, mate: null, cpu: null, cpu2: null };
    this.mv = { x: 0, z: 0 };
    this.speeds = { me: 0, mate: 0, cpu: 0, cpu2: 0 };
    this.steps = null;
    this.acc = 0;
    this.freeze = 0;
    this.rally = 0;
    this.active = true;
    this.paused = false;

    this.P.me.root.rotation.y = 0;
    if (this.P.mate) this.P.mate.root.rotation.y = 0;
    this.P.cpu.root.rotation.y = Math.PI;
    if (this.P.cpu2) this.P.cpu2.root.rotation.y = Math.PI;
    for (const k of ['me', 'mate', 'cpu', 'cpu2']) {
      if (!this.P[k]) continue;
      this.P[k].setJump(0);
      this.P[k].setWindup(false);
      this.P[k].setDive(0);
    }

    const pop = $('#popups');
    if (pop) pop.innerHTML = '';
    this.touchPreview = null;
    this.swing = null;
    this.charging = false;
    this.landingPoint = null;
    this.landingTime = 0;
    this.flight = false;
    this.rig.shake = 0;
    this.rig.lookLift = 0;
    this.liftVel = 0;

    this.input.enabled = true;
    this.input.reset();
    this.input.sensitivity = settings.sensitivity;
    this.touchSwing = null;
    this.auto.reset();
    if (!this.touchMode) this.input.setRelative(true);
    this.syncMouseToAim(0, -4.0);
    this.applyAimPoint(0, -4.0);
    this.fx.reset();
    this.skillFx.reset();
    this.fx.setVisible(true);
    this.updateScoreHud();
    for (const a of ['me', 'mate', 'cpu', 'cpu2']) {
      this.buildSkillHud(a);
      this.buildHotbar(a);
      this.updateSkillHud(a);
      this.updateHotbar(a);
    }
    this.setupServe();
  }

  addStamina(who, delta) {
    this.stamina[who] = THREE.MathUtils.clamp((this.stamina[who] ?? 100) + delta, 0, 100);
    if (delta > 0 && this.stamina[who] >= STAM.recover) this.exhausted[who] = false;
  }

  hasSkillOn(who, id) {
    return (this.skillSlots?.[who] || []).some((st) => st?.card?.id === id && st.active > 0);
  }

  hasTeamSkillOn(tm, id) {
    return this.teamMembers(tm).some((a) => this.hasSkillOn(a, id));
  }

  hasPassive(who, id) {
    return (this.skillSlots?.[who] || []).some((st) => st?.card?.id === id && st.card.kind === 'passive');
  }

  shuttleTimeScale() {
    if (this.hasTeamSkillOn('me', 'chrono') || this.hasTeamSkillOn('cpu', 'chrono')) return 0.70;
    if (this.hasTeamSkillOn('me', 'overdrive') || this.hasTeamSkillOn('cpu', 'overdrive')) return 0.82;
    return 1;
  }

  collectSkillBoost(who) {
    const boost = { all: 0, stamina: 0, react: 0, speed: 0, power: 0, aim: 0 };
    const addMap = (m) => { if (!m) return; for (const k in m) boost[k] = (boost[k] || 0) + m[k]; };
    const myTeam = teamOf(who);
    const oppTeam = otherTeam(myTeam);
    for (const st of this.skillSlots[who] || []) {
      if (!st) continue;
      const c = st.card;
      if (c.kind === 'passive') {
        if (c.boost) addMap(c.boost);
        if (c.gen) {
          if (st.gs === 1) addMap(c.on);
          else if (st.gs === -1) addMap(c.off);
          if (c.stack && st.gn > 0) for (const k in c.stack) boost[k] += c.stack[k] * Math.min(st.gn, c.stackMax);
          if (c.otherPenalty) boost.all += c.otherPenalty * (this.skillSlots[who].filter(Boolean).length - 1);
        } else if (c.id === 'berserk') {
          const deficit = Math.max(0, (this.score?.[oppTeam] || 0) - (this.score?.[myTeam] || 0));
          boost.all += Math.min(c.maxBoost, deficit * c.perDeficit);
        } else if (c.id === 'momentum') {
          const lead = (this.score?.[myTeam] || 0) - (this.score?.[oppTeam] || 0);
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
          else if (((this.score?.[oppTeam] || 0) - (this.score?.[myTeam] || 0)) >= (c.trailingDiff || 2)) boost.all += (c.trailingBoost || 0);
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
          else if (h >= c.lateFrom - 1) boost.all += c.latePenalty;
        } else if (c.id === 'ace') {
          if (teamOf(this.server) === myTeam) boost.all += c.serveBoost;
        } else if (c.id === 'marathon') {
          if (st.marathonOn) addMap(c.lateBoost);
          else if (this.state === 'rally') boost.speed += c.earlySpeedPenalty;
        } else if (c.id === 'sniper' && st.stillState) {
          addMap(c.stillBoost);
        } else if (c.id === 'phantom' && st.fastState) {
          addMap(c.fastBoost);
        } else if (c.id === 'streak') {
          if (st.streak > 0) boost.all += Math.min(c.maxBoost, st.streak * c.perStreak);
          else if (st.lostLast) boost.all += c.brokenPenalty;
        } else if (c.id === 'vengeance') {
          if (st.lostLast) addMap(c.revengeBoost);
          else if (st.wonLast) boost.power += c.afterWinPenalty;
        } else if (c.id === 'sideline') {
          if (st.edgeState === 1) addMap(c.edgeBoost);
          else if (st.edgeState === -1) boost.power += c.midPenalty;
        } else if (c.id === 'anchor') {
          if (st.anchorState === 1) boost.all += c.anchorBoost;
          else if (st.anchorState === -1) boost.aim += c.widePenalty;
        } else if (c.id === 'titan' && st.highStam) {
          addMap(c.highBoost);
        } else if (c.id === 'breaker') {
          if (st.oppState === 1) addMap(c.breakBoost);
          else if (st.oppState === -1) boost.power += c.lowOppPenalty;
        } else if (c.id === 'executioner') {
          if (st.oppState === 1) addMap(c.execBoost);
          else if (st.oppState === -1) boost.speed += c.highOppPenalty;
        } else if (c.id === 'counter' && st.buffTimer > 0) {
          addMap(c.counterBoost);
        } else if (c.id === 'combo' && st.perfectStacks > 0) {
          boost.all += Math.min(c.maxStacks, st.perfectStacks) * c.perPerfect;
        } else if (c.id === 'duelist' && st.duelOn) {
          boost.all += c.duelBoost;
        }
      } else {
        if (st.active > 0) {
          if (c.boost) addMap(c.boost);
          if (c.id === 'sacrifice') boost.all += (st.dynamicBoost || c.baseBoost);
          if (c.id === 'roulette' || c.dyn) boost.all += (st.dynamicBoost || 0);
        }
        if (st.after > 0 && c.afterBoost) addMap(c.afterBoost);
      }
    }
    // 對手方主動干擾／壓制領域（重壓、幻影）；淨化期間免疫
    if (this.isImmune(who)) return boost;
    for (const opp of this.teamMembers(oppTeam)) {
      for (const ost of this.skillSlots[opp] || []) {
        if (ost?.card?.kind === 'active' && ost.active > 0 && ost.card.enemyDebuff) {
          addMap(ost.card.enemyDebuff);
        }
      }
    }
    return boost;
  }

  // 基礎能力值加上技能卡的固定增減
  effectiveStats(who) {
    let eff = { ...this.baseStats[who] };
    for (const st of this.skillSlots[who] || []) {
      if (!st) continue;
      const c = st.card;
      if (c.id === 'shackles') {
        // 解放後四項能力提升，但耐力永遠背著枷鎖的重量
        const b = c.bonus;
        eff = applyStatDelta(eff, st.unlocked ? { react: b, speed: b, power: b, aim: b, stamina: -c.staminaTax } : -c.penalty);
      } else if (c.id === 'rhythm' || c.id === 'mirror') {
        eff = applyStatDelta(eff, -c.penalty);
      } else if (c.statDelta) {
        eff = applyStatDelta(eff, c.statDelta);
      }
    }
    return eff;
  }

  // 淨化期間免疫對手的削弱與體力削減
  isImmune(who) {
    return (this.skillSlots?.[who] || []).some((st) => st?.active > 0 && st.card.immune);
  }

  // 封咒：對手方有人開著時，我方不能啟動主動技能
  isSilenced(who) {
    return this.teamMembers(otherTeam(teamOf(who))).some((o) => (this.skillSlots[o] || []).some((st) => st?.active > 0 && st.card.silence))
      && !this.isImmune(who);
  }

  // 削減對手體力，回傳實際削掉多少
  drainFrom(target, amount) {
    if (this.isImmune(target)) return 0;
    const lost = Math.min(this.stamina[target], Math.max(0, amount));
    this.addStamina(target, -lost);
    return lost;
  }

  jumpCostMul(who) {
    if ((this.skillSlots[who] || []).some((st) => st?.active > 0 && st.card.freeJump)) return 0;
    return this.hasPassive(who, 'skywalker') ? 0.5 : 1;
  }

  sprintDrain(who, m) {
    const free = (this.skillSlots[who] || []).some((st) => st?.active > 0 && st.card.freeSprint);
    return free ? 0 : -STAM.sprint * m.staminaDrain;
  }

  // 賭徒每球抽籤：線上用雙方都知道的比分算出來，兩邊畫面才會一致
  gambleRoll(who, card) {
    if (!this.online) return Math.random();
    const blue = this.netFlip === 1;
    const key = `${this.online.room?.roomCode || ''}|${blue ? this.score.me : this.score.cpu}|${blue ? this.score.cpu : this.score.me}|${this.netActorToSeat?.[who]}|${card.id}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  recomputeActorMods(who) {
    if (!this.baseStats?.[who]) return;
    const eff = this.effectiveStats(who);
    const boost = this.collectSkillBoost(who);
    if (who === 'me') {
      this.mods.me = applySkillMultipliers(getPlayerMods(eff, { allowOvercap: true }), boost);
      this.pMods = this.mods.me;
    } else if (this.online && this.netRemoteActors.includes(who)) {
      this.mods[who] = applySkillMultipliers(getPlayerMods(eff, { allowOvercap: true }), boost);
    } else {
      const ai = buildCpuAI(eff, boost);
      this.mods[who] = ai.mods;
      if (this.ais?.[who]) {
        this.ais[who].d = ai;
        this.ais[who].mods = ai.mods;
      }
    }
  }

  activePopupSub(card, st) {
    switch (card.id) {
      case 'shine':     return `${t('全屬性')} +22%`;
      case 'dash':      return `${t('速度')} +38%`;
      case 'revive':    return `${t('體力')} +${card.healStamina}`;
      case 'hammer':    return `${t('力量')} +36%`;
      case 'focus':     return `${t('控制')} +42%`;
      case 'surge':     return `${t('全屬性')} +36%`;
      case 'charge':    return `${t('全屬性')} +16%`;
      case 'blaze':     return `${t('速/力')} +28%`;
      case 'bastion':   return `${t('耐力')} +50%`;
      case 'hawkeye':   return `${t('控制')} +55%`;
      case 'dawn':      return `${t('體力')} +${card.healStamina}`;
      case 'chrono':    return t('球速 70%');
      case 'gravity':   return `${t('對手速度')} -18%`;
      case 'blink':     return t('瞬移救球');
      case 'overclock': return `${t('冷卻')} -${card.cdReduce}s`;
      case 'mirage':    return t('隱匿落點');
      case 'thunder':   return `${t('下拍力量')} +45%`;
      case 'sacrifice': return `${t('全屬性')} +${Math.round((st?.dynamicBoost || card.baseBoost) * 100)}%`;
      case 'vortex':    return `${t('吸體')} ${card.siphonStamina}`;
      case 'zen':       return `${t('控制')} +45%`;
      case 'meteor':    return `${t('力量')} +48%`;
      case 'windwalk':  return `${t('速度')} +32%`;
      case 'magnet':    return `${t('反應')} +52%`;
      case 'frost':     return `${t('對手速度')} -24%`;
      case 'inferno':   return `${t('全場灼燒')}`;
      case 'pulse':     return `${t('全隊回體')} +${card.teamHeal}`;
      case 'shadow':    return t('回中瞬移');
      case 'lockon':    return `${t('下拍控制')} +75%`;
      case 'shatter':   return `${t('削體')} ${card.enemyFlatDrain}`;
      case 'eclipse':   return `${t('對手全屬')} -16%`;
      case 'encore':    return `${t('冷卻')} -${card.cdReduce}s`;
      case 'tempest':   return `${t('力/速')} +34%`;
      case 'sanctuary': return `${t('耐力')} +55%`;
      case 'roulette': {
        const pct = Math.round((st?.dynamicBoost || 0) * 100);
        return `${t('全屬性')} ${pct >= 0 ? '+' : ''}${pct}%`;
      }
      case 'overdrive': return `${t('全屬性')} +30%`;
      default:          return card.gen ? cardText(card, st).mini : '';
    }
  }

  pickSiphonTarget(who) {
    const opps = this.teamMembers(otherTeam(teamOf(who)));
    return opps.reduce((best, a) => (this.stamina[a] > this.stamina[best] ? a : best), opps[0]);
  }

  tryActivateSkill(who, idx, fromNet = false, netRoll = null) {
    if (!this.active || (this.paused && !fromNet)) return false;
    const st = this.skillSlots[who]?.[idx];
    if (!st || st.card.kind !== 'active') return false;
    // 線上對手已經在他那邊成功開啟：以對方為準，不再用本機的冷卻與體力重新判斷
    if (!fromNet && (st.active > 0 || st.after > 0 || st.cd > 0)) return false;
    if (!fromNet && this.isSilenced(who)) {
      if (who === 'me') this.popup(t('被封咒'), this.P.me.root.position.clone().setY(2.6), 'q-late', t('暫時不能開技能'));
      return false;
    }
    st.after = 0;
    const c = st.card;
    const myTeam = teamOf(who);
    const oppTeam = otherTeam(myTeam);
    if (c.staminaCost) {
      if (!fromNet && this.stamina[who] < c.staminaCost) return false;
      this.addStamina(who, -c.staminaCost);
    }
    if (c.capStaminaBefore !== undefined) {
      this.stamina[who] = Math.min(this.stamina[who], c.capStaminaBefore);
    }
    if (c.clearExhaust) this.exhausted[who] = false;
    if (c.healStamina) {
      this.addStamina(who, c.healStamina);
      this.exhausted[who] = false;
    }
    if (c.teamHeal) {
      for (const m of this.teamMembers(myTeam)) {
        this.addStamina(m, c.teamHeal);
        this.exhausted[m] = false;
      }
    }
    if (c.sacrificeFrac) {
      const cur = this.stamina[who];
      const lost = Math.max(0, Math.min(cur - 5, cur * c.sacrificeFrac));
      this.addStamina(who, -lost);
      st.dynamicBoost = c.baseBoost + Math.min(c.maxExtra, Math.floor(lost / 10) * c.perTenStam);
    }
    if (c.roulette) {
      if (fromNet && Number.isFinite(netRoll)) {
        st.dynamicBoost = netRoll;
      } else {
        const r = Math.random();
        st.dynamicBoost = r < c.badChance ? c.badBoost : (r < c.badChance + c.jackpotChance ? c.jackpotBoost : c.goodBoost);
      }
      if (st.dynamicBoost >= c.jackpotBoost && c.jackpotHeal) {
        this.addStamina(who, c.jackpotHeal);
        this.exhausted[who] = false;
      }
    }
    if (c.siphonStamina) {
      const targetOpp = this.pickSiphonTarget(who);
      this.addStamina(who, this.drainFrom(targetOpp, c.siphonStamina));
    }
    if (c.enemyFlatDrain) {
      const opps = this.teamMembers(oppTeam);
      const share = c.enemyFlatDrain / opps.length;
      for (const o of opps) this.drainFrom(o, share);
    }
    if (c.balance) {
      const o = this.pickSiphonTarget(who);
      if (!this.isImmune(o)) {
        const avg = (this.stamina[who] + this.stamina[o]) / 2;
        this.addStamina(who, avg - this.stamina[who]);
        this.addStamina(o, avg - this.stamina[o]);
      }
    }
    if (c.dyn) {
      st.dynamicBoost = c.dynBase;
      if (c.dynPerDeficit) {
        const deficit = (this.score[oppTeam] || 0) - (this.score[myTeam] || 0);
        st.dynamicBoost = deficit < 0 ? c.dynLead : Math.min(c.dynMax, c.dynBase + deficit * c.dynPerDeficit);
      }
    }
    if (c.cdReduce) {
      for (const otherSt of this.skillSlots[who] || []) {
        if (otherSt && otherSt !== st && otherSt.cd > 0) {
          otherSt.cd = Math.max(0, otherSt.cd - c.cdReduce);
        }
      }
    }
    if (c.id === 'blink' || c.recenter) {
      const sSign = sideSign(who);
      const lim = this.limits();
      let tx = 0, tz = sSign * (c.recenter ? 3.55 : 3.1);
      if (c.id === 'blink' && this.flight && teamOf(this.lastHitter) !== myTeam) {
        const pred = predictAtHeight(this.pos, this.vel, 1.0);
        if (pred && Math.sign(pred.z) === sSign) {
          tx = pred.x;
          tz = pred.z;
        } else if (myTeam === 'me' && this.landingPoint) {
          tx = this.landingPoint.x;
          tz = this.landingPoint.z;
        }
      }
      const r = this.P[who].root.position;
      if (!Number.isFinite(tx)) tx = 0;
      if (!Number.isFinite(tz)) tz = sSign * 3.1;
      r.x = THREE.MathUtils.clamp(tx, -lim.x, lim.x);
      r.z = sSign > 0
        ? THREE.MathUtils.clamp(tz, lim.zMin, lim.zMax)
        : THREE.MathUtils.clamp(tz, -lim.zMax, -lim.zMin);
      this.dive[who] = null;
      this.P[who].setDive(0);
      if (who === 'me') {
        this.mv.x = this.mv.z = 0;
        if (this.touchMode) this.auto.onTeleport();
      }
    }
    st.active = c.duration;
    this.recomputeActorMods(who);
    // 觸發對手「鏡像」或同步更新對手受領域干擾的能力值
    for (const opp of this.teamMembers(oppTeam)) {
      let oppDirty = Boolean(c.enemyDebuff);
      for (const ost of this.skillSlots[opp] || []) {
        if (ost?.card?.id === 'mirror') {
          ost.enemyActive = true;
          this.addStamina(opp, ost.card.mirrorHeal || 0);
          oppDirty = true;
          const opos = this.P[opp].root.position;
          this.popup(`${t('鏡像')}！`, opos.clone().setY(2.5 + this.jump[opp].y), 'q-skill', `${t('全屬性')} +${Math.round((ost.card.mirrorBoost || 0) * 100)}%`);
        }
      }
      if (oppDirty) {
        this.recomputeActorMods(opp);
        this.updateSkillHud(opp);
      }
    }
    const pos = this.P[who].root.position;
    this.popup(`${t(c.name)}！`, pos.clone().setY(2.6 + this.jump[who].y), 'q-shine', this.activePopupSub(c, st));
    sfx('point', this.settings, { power: 0.85 });
    this.updateSkillHud(who);
    this.updateHotbar(who);
    if (this.online && !fromNet && (who === 'me' || this.netBotActors.includes(who))) {
      const payload = { t: 'skill', actorSeat: this.netActorToSeat?.[who], slot: idx };
      if (c.roulette) payload.roll = st.dynamicBoost;
      this.online.room.sendEvent(payload);
    }
    return true;
  }

  tickSkills(dt) {
    if (this.state === 'rally') this.rallyTime += dt;
    const teamAnyActive = {
      me: this.teamMembers('me').some((a) => (this.skillSlots[a] || []).some((s) => s?.card?.kind === 'active' && s.active > 0)),
      cpu: this.teamMembers('cpu').some((a) => (this.skillSlots[a] || []).some((s) => s?.card?.kind === 'active' && s.active > 0)),
    };
    const dirty = { me: false, mate: false, cpu: false, cpu2: false };
    for (const who of this.actors) {
      const myTeam = teamOf(who);
      const oppTeam = otherTeam(myTeam);
      const curStam = this.stamina[who];
      const curSpd = this.speeds[who] || 0;
      const absX = Math.abs(this.P[who].root.position.x);
      const absZ = Math.abs(this.P[who].root.position.z);
      const airborne = this.jump[who].y > 0.05;
      const opps = this.teamMembers(oppTeam);
      const maxOppStam = Math.max(...opps.map((o) => this.stamina[o] ?? 100));
      const minOppStam = Math.min(...opps.map((o) => this.stamina[o] ?? 100));
      const oppExh = opps.some((o) => this.exhausted[o]);
      for (const st of this.skillSlots[who] || []) {
        if (!st) continue;
        const c = st.card;
        if (c.kind === 'passive') {
          if (c.gen) {
            if (this.tickGenPassive(who, st, dt)) dirty[who] = true;
          } else if ((c.id === 'mastery' || c.id === 'phoenix' || c.id === 'acrobat' || c.id === 'counter') && st.buffTimer > 0) {
            st.buffTimer = Math.max(0, st.buffTimer - dt);
            if (st.buffTimer <= 0) dirty[who] = true;
          } else if (c.id === 'swallow') {
            const isLow = curStam < c.threshold;
            if (isLow !== st.lowState) { st.lowState = isLow; dirty[who] = true; }
          } else if (c.id === 'netlord') {
            const isNear = absZ <= c.netDist;
            if (isNear !== st.nearNet) { st.nearNet = isNear; dirty[who] = true; }
          } else if (c.id === 'skywalker') {
            if (airborne !== st.inAir) { st.inAir = airborne; dirty[who] = true; }
          } else if (c.id === 'baseline') {
            const isBack = absZ >= c.backDist;
            if (isBack !== st.backCourt) { st.backCourt = isBack; dirty[who] = true; }
          } else if (c.id === 'mirror') {
            if (teamAnyActive[oppTeam] !== st.enemyActive) { st.enemyActive = teamAnyActive[oppTeam]; dirty[who] = true; }
          } else if (c.id === 'marathon') {
            const on = this.state === 'rally' && this.rallyTime >= (c.lateTime ?? 6);
            if (on !== st.marathonOn) { st.marathonOn = on; dirty[who] = true; }
            if (on && c.lateRegen) this.addStamina(who, c.lateRegen * dt);
          } else if (c.id === 'sniper') {
            const still = curSpd <= (c.stillSpeed ?? 1.4);
            if (still !== st.stillState) { st.stillState = still; dirty[who] = true; }
          } else if (c.id === 'phantom') {
            const fast = curSpd >= (c.fastSpeed ?? 3.6);
            if (fast !== st.fastState) { st.fastState = fast; dirty[who] = true; }
          } else if (c.id === 'sideline') {
            const es = absX >= (c.edgeDist ?? 1.35) ? 1 : (absX < (c.midDist ?? 1.1) ? -1 : 0);
            if (es !== st.edgeState) { st.edgeState = es; dirty[who] = true; }
          } else if (c.id === 'anchor') {
            const as = (absX <= (c.centerX ?? 1.2) && absZ >= (c.zMin ?? 2.5) && absZ <= (c.zMax ?? 4.6))
              ? 1 : (absX > (c.wideX ?? 1.9) ? -1 : 0);
            if (as !== st.anchorState) { st.anchorState = as; dirty[who] = true; }
          } else if (c.id === 'titan') {
            const hi = curStam >= (c.threshold ?? 55);
            if (hi !== st.highStam) { st.highStam = hi; dirty[who] = true; }
          } else if (c.id === 'breaker') {
            const os = maxOppStam >= (c.oppHigh ?? 60) ? 1 : (maxOppStam < (c.oppLow ?? 50) ? -1 : 0);
            if (os !== st.oppState) { st.oppState = os; dirty[who] = true; }
          } else if (c.id === 'executioner') {
            const os = (minOppStam <= (c.oppLow ?? 45) || oppExh) ? 1 : (minOppStam >= (c.oppHigh ?? 65) ? -1 : 0);
            if (os !== st.oppState) { st.oppState = os; dirty[who] = true; }
          } else if (c.id === 'duelist') {
            const late = Math.max(this.score?.me || 0, this.score?.cpu || 0) >= (c.lateScore ?? 10)
              || (this.arenaLives && Math.min(this.arenaLives.me, this.arenaLives.cpu) <= (c.lateLives ?? 4));
            if (late !== st.duelOn) { st.duelOn = late; dirty[who] = true; }
          }
          if (c.id === 'phoenix' && !st.usedRally && curStam <= (c.triggerBelow ?? 15) && this.state === 'rally') {
            st.usedRally = true;
            st.buffTimer = c.reviveDuration;
            this.addStamina(who, c.reviveHeal);
            this.exhausted[who] = false;
            dirty[who] = true;
            const pos = this.P[who].root.position;
            this.popup(`${t('鳳凰')}！`, pos.clone().setY(2.6 + this.jump[who].y), 'q-shine', `${t('重生')} +${c.reviveHeal}`);
            sfx('point', this.settings, { power: 0.95 });
          }
          continue;
        }
        if (st.active > 0) {
          if (c.staminaPerSec) this.addStamina(who, -c.staminaPerSec * dt);
          if (c.regenPerSec) this.addStamina(who, c.regenPerSec * dt);
          if (c.enemyDrainPerSec) {
            const opps = this.teamMembers(oppTeam);
            const share = c.enemyDrainPerSec / opps.length;
            for (const o of opps) this.drainFrom(o, share * dt);
          }
          st.active = Math.max(0, st.active - dt);
          if (st.active <= 0) {
            st.active = 0;
            if (c.endDrain) this.addStamina(who, -c.endDrain);
            if (c.afterDuration) st.after = c.afterDuration;
            else st.cd = c.cooldown;
            dirty[who] = true;
            if (c.enemyDebuff) for (const o of this.teamMembers(oppTeam)) dirty[o] = true;
          }
        } else if (st.after > 0) {
          st.after = Math.max(0, st.after - dt);
          if (st.after <= 0) {
            st.after = 0;
            st.cd = c.cooldown;
            dirty[who] = true;
          }
        } else if (st.cd > 0) {
          st.cd = Math.max(0, st.cd - dt);
        }
      }
    }
    for (const who of this.actors) {
      if (dirty[who]) this.recomputeActorMods(who);
    }

    // AI 主動技能（對手與雙打 AI 隊友共用智慧施放）
    if (this.state === 'rally' && this.flight && this.rally >= 1) {
      for (const who of this.aiActors) {
        const slots = this.skillSlots[who] || [];
        const ai = this.ais[who];
        if (!ai) continue;
        const myTeam = teamOf(who);
        const oppTeam = otherTeam(myTeam);
        const oppHasActive = teamAnyActive[oppTeam];
        const curStam = this.stamina[who];
        const curExh = this.exhausted[who];
        for (let i = 0; i < slots.length; i++) {
          const st = slots[i];
          if (!st || st.card.kind !== 'active' || st.active > 0 || st.after > 0 || st.cd > 0) continue;
          const c = st.card;
          if (c.gen) {
            if (this.aiWantsGenSkill(who, c, { ai, curStam, curExh, oppHasActive, myTeam, oppTeam }) && this.tryActivateSkill(who, i)) {
              this.skillDelay[who] = this.rallyTime + 1.0 + Math.random() * 1.2;
              break;
            }
            continue;
          }
          if (c.id === 'revive' || c.id === 'sanctuary') {
            if (curStam < 50 || curExh) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'dawn' || c.id === 'pulse') {
            const lowMate = c.id === 'pulse' && this.doubles && this.teamMembers(myTeam).some((m) => this.stamina[m] < 55);
            if (curStam < 55 || curExh || lowMate) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'windwalk') {
            if (curExh || (curStam < 45 && ai.sprinting)) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'vortex') {
            const topOpp = this.pickSiphonTarget(who);
            if (curStam < 75 || this.stamina[topOpp] > 35) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'zen') {
            if (curStam < 60 || oppHasActive) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'blink') {
            if (teamOf(this.lastHitter) !== myTeam && ai.chasing && ai.plan) {
              const r = this.P[who].root.position;
              const d = Math.hypot(ai.plan.x - r.x, ai.plan.z - r.z);
              if (d > 2.8 && curStam >= 22) { this.tryActivateSkill(who, i); break; }
            }
            continue;
          }
          if (c.id === 'shadow') {
            const r = this.P[who].root.position;
            const dCenter = Math.hypot(r.x, r.z - sideSign(who) * 3.55);
            if (dCenter > 2.5 && teamOf(this.lastHitter) === myTeam && curStam >= 24) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'overclock' || c.id === 'encore') {
            const hasCooling = slots.some((s) => s && s !== st && s.cd >= (c.id === 'encore' ? 12 : 8));
            if (hasCooling && curStam >= (c.staminaCost || 25) + 6) { this.tryActivateSkill(who, i); break; }
            continue;
          }
          if (c.id === 'bastion' && oppHasActive) { this.tryActivateSkill(who, i); break; }
          if (this.rallyTime < (this.skillDelay[who] ?? 0.8)) continue;
          if (c.id === 'dash' && (curStam < 25 || !ai.sprinting)) continue;
          if ((c.id === 'blaze' || c.id === 'inferno') && curStam < 45) continue;
          if (c.id === 'charge' && curStam < 20) continue;
          if ((c.id === 'chrono' || c.id === 'meteor' || c.id === 'frost' || c.id === 'shatter' || c.id === 'tempest') && curStam < (c.staminaCost || 20) + 5) continue;
          if ((c.id === 'magnet' || c.id === 'lockon') && (curStam < (c.staminaCost || 16) + 5 || teamOf(this.lastHitter) === myTeam)) continue;
          if (c.id === 'thunder' && (curStam < 26 || teamOf(this.lastHitter) === myTeam)) continue;
          if (c.id === 'sacrifice' && curStam < 45) continue;
          if (c.id === 'overdrive' && curStam > 80 && this.rallyTime < 2.2) continue;
          if (this.tryActivateSkill(who, i)) {
            this.skillDelay[who] = this.rallyTime + 1.0 + Math.random() * 1.2;
            break;
          }
        }
      }
    }
  }

  // 共用引擎：依目前場況更新被動卡的狀態（gs：1 生效、-1 代價中、0 無；gn：疊加層數），有變動回傳 true
  tickGenPassive(who, st, dt) {
    const c = st.card;
    const rally = this.state === 'rally';
    let gs = st.gs, gn = st.gn;
    switch (c.id) {
      case 'tide':
        gs = !rally ? 0 : (Math.floor(this.rallyTime / c.period) % 2 === 0 ? 1 : -1);
        break;
      case 'pendulum':
        gs = st.hits % 2 === 0 ? 1 : -1;
        break;
      case 'ember':
        gn = Math.min(c.stackMax, Math.floor((100 - this.stamina[who]) / c.perStam));
        break;
      case 'laststand':
        if (this.stamina[who] > c.stamCap) this.stamina[who] = c.stamCap;
        break;
      case 'fulldraw':
        gs = st.hits >= c.cycleHits ? 1 : 0;
        break;
      case 'lure': {
        // 對手全部離開中場站位才算被調開
        const away = Math.min(...this.teamMembers(otherTeam(teamOf(who))).map((o) => {
          const p = this.P[o].root.position;
          return Math.hypot(p.x, Math.abs(p.z) - 3.9);
        }));
        gs = away >= c.awayDist ? 1 : -1;
        break;
      }
      case 'silk':
        if (st.buffTimer > 0) st.buffTimer = Math.max(0, st.buffTimer - dt);
        gs = st.buffTimer > 0 ? 1 : 0;
        break;
      case 'slowburn':
        gn = Math.min(c.stackMax, this.score.me + this.score.cpu);
        break;
      case 'minimal':
        gn = this.skillSlots[who].filter((s) => !s).length;
        break;
      case 'resonance':
        gs = this.skillSlots[who].some((s) => s?.card.kind === 'active' && s.active > 0) ? 1 : -1;
        break;
      default:
    }
    if (gs === st.gs && gn === st.gn) return false;
    st.gs = gs;
    st.gn = gn;
    return true;
  }

  // 自己擊球後：共用引擎卡片的觸發效果
  onGenHit(who, st, quality, type) {
    const c = st.card;
    const hard = HARD_SHOTS.includes(type);
    if (c.kind === 'active') {
      if (st.active <= 0) return false;
      if (c.hitHeal) this.addStamina(who, c.hitHeal);
      if (c.hitCost) this.addStamina(who, -c.hitCost);
      if (c.dynPerHit) {
        st.dynamicBoost = Math.min(c.dynMax, st.dynamicBoost + c.dynPerHit);
        return true;
      }
      return false;
    }
    if (c.id === 'pendulum') st.hits++;
    else if (c.id === 'fulldraw') {
      st.hits = st.hits >= c.cycleHits ? 0 : st.hits + 1;
    } else if (c.id === 'variation') {
      if (st.lastType && st.lastType === type) {
        st.gn = 0;
        this.addStamina(who, -c.repeatCost);
      } else if (st.lastType) st.gn = Math.min(c.stackMax, st.gn + 1);
      st.lastType = type;
    } else if (c.id === 'cycle') {
      const cut = quality === 'perfect' ? c.cdPerfect : c.cdHit;
      for (const s of this.skillSlots[who]) if (s && s.cd > 0) s.cd = Math.max(0, s.cd - cut);
      return false;
    }
    if (hard) {
      if (c.hardDrain) this.drainFrom(this.pickSiphonTarget(who), c.hardDrain);
      if (c.hardCost) this.addStamina(who, -c.hardCost);
    } else if (c.softHeal && SOFT_SHOTS.includes(type)) {
      this.addStamina(who, c.softHeal);
      st.buffTimer = c.buffTime;
    }
    return true;
  }

  // 任何人擊球後：對手方的識破、壁壘、荊棘，以及己方壁壘收起
  onSkillRally(hitter, type, isServe) {
    const hitTeam = teamOf(hitter);
    for (const who of this.actors) {
      const mine = teamOf(who) === hitTeam;
      let dirty = false;
      for (const st of this.skillSlots[who] || []) {
        const c = st?.card;
        if (!c?.gen) continue;
        const prev = st.gs;
        if (c.id === 'rampart') st.gs = !mine && HARD_SHOTS.includes(type) ? 1 : 0;
        else if (c.id === 'reader') {
          if (mine) st.gs = 0;
          else {
            st.gs = isServe || !st.lastType ? 0 : (st.lastType === type ? 1 : -1);
            st.lastType = isServe ? '' : type;
          }
        } else if (c.thornDrain && st.active > 0 && !mine) this.drainFrom(hitter, c.thornDrain);
        if (st.gs !== prev) dirty = true;
      }
      if (dirty) this.recomputeActorMods(who);
    }
  }

  // 電腦施放新主動技能的時機
  aiWantsGenSkill(who, c, { ai, curStam, curExh, oppHasActive, myTeam, oppTeam }) {
    const cost = c.staminaCost || 0;
    if (cost && curStam < cost + 6) return false;
    if (c.id === 'overdraw' || c.id === 'breather') return curStam < 42 || curExh;
    if (c.id === 'libra') return this.stamina[this.pickSiphonTarget(who)] - curStam > 22;
    if (c.id === 'cleanse' && oppHasActive) return true;
    if (this.rallyTime < (this.skillDelay[who] ?? 0.8)) return false;
    if (c.id === 'silence') {
      return this.teamMembers(oppTeam).some((o) => (this.skillSlots[o] || []).some((s) => s?.card.kind === 'active' && s.active <= 0 && s.cd < c.duration))
        || this.rallyTime > 3;
    }
    if (c.id === 'slipstream') return !!ai.sprinting;
    if (c.id === 'frenzy') return curStam > 45;
    if (c.id === 'reversal') return this.score[myTeam] <= this.score[oppTeam];
    if (c.id === 'foresight' || c.id === 'cleanse') return teamOf(this.lastHitter) !== myTeam;
    return true;
  }

  skillWrapFor(who) {
    return {
      me: $('#hud-skill'),
      mate: $('#hud-skill-mate'),
      cpu: $('#hud-skill-cpu'),
      cpu2: $('#hud-skill-cpu2'),
    }[who] || null;
  }

  skillRowFor(who) {
    return {
      me: $('#hud-row-me'),
      mate: $('#hud-row-mate'),
      cpu: $('#hud-row-cpu'),
      cpu2: $('#hud-row-cpu2'),
    }[who] || null;
  }

  hotbarElFor(who) {
    return {
      me: $('#hud-hotbar'),
      mate: $('#hud-hotbar-mate'),
      cpu: $('#hud-hotbar-cpu'),
      cpu2: $('#hud-hotbar-cpu2'),
    }[who] || null;
  }

  actorLabel(who) {
    if (who === 'me') return (!this.settings?.playerName || this.settings.playerName === '玩家') ? t('玩家') : this.settings.playerName;
    if (who === 'mate') return (!this.settings?.partnerName || this.settings.partnerName === '隊友') ? t('隊友') : this.settings.partnerName;
    return who === 'cpu2' ? t('對手 2') : t('對手 1');
  }

  buildSkillHud(who) {
    const wrap = this.skillWrapFor(who);
    const row = this.skillRowFor(who);
    if (!wrap) return;
    const isPartnerActor = who === 'mate' || who === 'cpu2';
    const slots = (this.skillSlots[who] || []).filter(Boolean);
    const show = this.active && slots.length > 0 && (!isPartnerActor || this.doubles);
    wrap.classList.toggle('show', show);
    row?.classList.toggle('show', show);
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
    const wrap = this.skillWrapFor(who);
    const row = this.skillRowFor(who);
    if (!wrap) return;
    const isPartnerActor = who === 'mate' || who === 'cpu2';
    if (isPartnerActor && !this.doubles) {
      wrap.classList.remove('show');
      row?.classList.remove('show');
      return;
    }
    const myTeam = teamOf(who);
    const oppTeam = otherTeam(myTeam);
    let visible = 0;
    for (const node of this.skillHudNodes[who] || []) {
      const { st, el, name, prog, fill } = node;
      const c = st.card;
      if (c.gen && c.kind === 'passive') {
        const sum = (m) => (m ? Math.max(...Object.values(m)) : 0);
        const low = (m) => (m ? Math.min(...Object.values(m)) : 0);
        const stackPct = c.stack ? sum(c.stack) * Math.min(st.gn, c.stackMax) + (c.boost?.all || 0) + (c.otherPenalty || 0) * (this.skillSlots[who].filter(Boolean).length - 1) : 0;
        const val = st.gs === 1 ? sum(c.on) : st.gs === -1 ? (c.id === 'pendulum' ? sum(c.off) : low(c.off)) : c.stack ? stackPct : sum(c.boost);
        const good = val > 0;
        const count = c.cycleHits && st.gs !== 1;
        const hide = !count && Math.abs(val) < 0.005;
        el.classList.remove('unlocked', 'cooling');
        el.classList.toggle('hidden-status', hide);
        el.classList.toggle('active-on', !hide && !count && good);
        el.classList.toggle('debuff-on', !hide && !count && !good);
        if (!hide) {
          name.textContent = t(c.name);
          prog.textContent = count ? `${st.hits}/${c.cycleHits}` : `${good ? '+' : ''}${Math.round(val * 100)}%`;
          fill.style.width = count ? `${(st.hits / c.cycleHits) * 100}%`
            : c.stack ? `${(Math.min(st.gn, c.stackMax) / c.stackMax) * 100}%`
              : c.buffTime ? `${(st.buffTimer / c.buffTime) * 100}%` : '100%';
          visible++;
        }
      } else if (c.id === 'shackles') {
        el.classList.remove('hidden-status', 'active-on', 'cooling', 'debuff-on');
        el.classList.toggle('unlocked', st.unlocked);
        name.textContent = st.unlocked ? t('解放') : t(c.name);
        prog.textContent = st.unlocked ? `+${c.bonus}` : `${st.hits}/${c.hitsNeeded}`;
        fill.style.width = `${Math.min(100, (st.hits / c.hitsNeeded) * 100)}%`;
        visible++;
      } else if (c.id === 'berserk') {
        const deficit = Math.max(0, (this.score?.[oppTeam] || 0) - (this.score?.[myTeam] || 0));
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
        const lead = (this.score?.[myTeam] || 0) - (this.score?.[oppTeam] || 0);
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
          prog.textContent = `+${Math.round((c.lowBoost?.stamina ?? 0) * 100)}%`;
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
          prog.textContent = `+${Math.round((c.netBoost?.aim ?? 0) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'vampire') {
        el.classList.remove('hidden-status', 'cooling', 'debuff-on', 'active-on');
        el.classList.add('unlocked');
        name.textContent = t(c.name);
        prog.textContent = `+${c.drainHit ?? 0}/${c.drainPerfect ?? 0}`;
        fill.style.width = '100%';
        visible++;
      } else if (c.id === 'skywalker') {
        const on = !!st.inAir;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.airBoost?.power ?? 0) * 100)}%`;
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
          fill.style.width = `${Math.min(100, (st.buffTimer / (c.reviveDuration || 1)) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'gambler') {
        const r = st.roll || 0;
        el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on', 'debuff-on');
        el.classList.add(r >= 0 ? 'active-on' : 'debuff-on');
        name.textContent = r >= (c.jackpotBoost ?? 0.3) ? t('大獎') : r > 0 ? t('好運') : t('厄運');
        prog.textContent = `${r >= 0 ? '+' : ''}${Math.round(r * 100)}%`;
        fill.style.width = '100%';
        visible++;
      } else if (c.id === 'mirror') {
        const trailingOn = !st.enemyActive && (((this.score?.[oppTeam] || 0) - (this.score?.[myTeam] || 0)) >= (c.trailingDiff || 2));
        const on = !!st.enemyActive || trailingOn;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = st.enemyActive ? `+${Math.round((c.mirrorBoost ?? 0) * 100)}%` : `+${Math.round((c.trailingBoost || 0) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'acrobat') {
        const on = st.buffTimer > 0;
        el.classList.remove('hidden-status', 'cooling', 'debuff-on', 'active-on', 'unlocked');
        el.classList.add(on ? 'active-on' : 'unlocked');
        name.textContent = t(c.name);
        prog.textContent = on ? `${st.buffTimer.toFixed(1)}s` : `+${Math.round((c.boost?.react || 0) * 100)}%`;
        fill.style.width = on ? `${Math.min(100, (st.buffTimer / (c.diveDuration || 1)) * 100)}%` : '100%';
        visible++;
      } else if (c.id === 'baseline') {
        const on = !!st.backCourt;
        el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on', 'debuff-on');
        el.classList.add(on ? 'active-on' : 'debuff-on');
        name.textContent = t(c.name);
        prog.textContent = on ? `+${Math.round((c.backBoost?.power ?? 0) * 100)}%` : `${Math.round((c.nearPenalty?.speed ?? 0) * 100)}%`;
        fill.style.width = '100%';
        visible++;
      } else if (c.id === 'clutch') {
        const diff = Math.abs((this.score?.me || 0) - (this.score?.cpu || 0));
        if (diff <= (c.tightDiff ?? 1)) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.clutchBoost ?? 0) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (diff >= (c.farDiff ?? 3)) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.round((c.farPenalty ?? 0) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'assassin') {
        const h = st.rallyHits || 0;
        if (h < (c.earlyHits ?? 3)) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `${(c.earlyHits ?? 3) - h}/${c.earlyHits ?? 3}`;
          fill.style.width = `${(((c.earlyHits ?? 3) - h) / (c.earlyHits || 1)) * 100}%`;
          visible++;
        } else if (h >= (c.lateFrom ?? 5) - 1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t('力竭');
          prog.textContent = `${Math.round((c.latePenalty ?? 0) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'ace') {
        const on = teamOf(this.server) === myTeam;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.serveBoost ?? 0.24) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'marathon') {
        if (st.marathonOn) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.lateBoost?.stamina ?? 0.45) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (this.state === 'rally') {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.max(0, (c.lateTime ?? 6) - (this.rallyTime || 0)).toFixed(1)}s`;
          fill.style.width = `${Math.min(100, ((this.rallyTime || 0) / (c.lateTime || 6)) * 100)}%`;
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'sniper') {
        const on = !!st.stillState;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.stillBoost?.aim ?? 0.38) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'phantom') {
        const on = !!st.fastState;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.fastBoost?.react ?? 0.26) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'streak') {
        if ((st.streak || 0) > 0) {
          const pct = Math.round(Math.min(c.maxBoost ?? 0.24, st.streak * (c.perStreak ?? 0.06)) * 100);
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${pct}%`;
          fill.style.width = `${Math.min(100, (pct / ((c.maxBoost ?? 0.24) * 100)) * 100)}%`;
          visible++;
        } else if (st.lostLast) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t('中斷');
          prog.textContent = `${Math.round((c.brokenPenalty ?? -0.08) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'vengeance') {
        if (st.lostLast) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.revengeBoost?.power ?? 0.26) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (st.wonLast) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.round((c.afterWinPenalty ?? -0.08) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'sideline') {
        if (st.edgeState === 1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.edgeBoost?.aim ?? 0.34) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (st.edgeState === -1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.round((c.midPenalty ?? -0.10) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'anchor') {
        if (st.anchorState === 1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.anchorBoost ?? 0.15) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (st.anchorState === -1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.round((c.widePenalty ?? -0.12) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'titan') {
        const on = !!st.highStam;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.highBoost?.power ?? 0.30) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.id === 'breaker') {
        if (st.oppState === 1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.breakBoost?.power ?? 0.22) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (st.oppState === -1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.round((c.lowOppPenalty ?? -0.08) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'executioner') {
        if (st.oppState === 1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'debuff-on');
          el.classList.add('active-on');
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.execBoost?.power ?? 0.26) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else if (st.oppState === -1) {
          el.classList.remove('hidden-status', 'unlocked', 'cooling', 'active-on');
          el.classList.add('debuff-on');
          name.textContent = t(c.name);
          prog.textContent = `${Math.round((c.highOppPenalty ?? -0.08) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        } else {
          el.classList.add('hidden-status');
        }
      } else if (c.id === 'counter') {
        const on = st.buffTimer > 0;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `${st.buffTimer.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.buffTimer / (c.counterDuration || 3.5)) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'combo') {
        const stk = st.perfectStacks || 0;
        const on = stk > 0;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          const pct = Math.round(stk * (c.perPerfect ?? 0.07) * 100);
          name.textContent = t(c.name);
          prog.textContent = `+${pct}%`;
          fill.style.width = `${Math.min(100, (stk / (c.maxStacks || 4)) * 100)}%`;
          visible++;
        }
      } else if (c.id === 'duelist') {
        const on = !!st.duelOn;
        el.classList.toggle('hidden-status', !on);
        el.classList.toggle('active-on', on);
        el.classList.remove('unlocked', 'cooling', 'debuff-on');
        if (on) {
          name.textContent = t(c.name);
          prog.textContent = `+${Math.round((c.duelBoost ?? 0.20) * 100)}%`;
          fill.style.width = '100%';
          visible++;
        }
      } else if (c.kind === 'passive') {
        el.classList.remove('hidden-status', 'cooling', 'debuff-on', 'active-on');
        el.classList.add('unlocked');
        name.textContent = t(c.name);
        const vals = Object.values(c.boost || { a: 0 });
        const mainPct = Math.round((vals.length ? Math.max(...vals) : 0) * 100);
        prog.textContent = `+${mainPct}%`;
        fill.style.width = '100%';
        visible++;
      } else if (c.kind === 'active') {
        const on = st.active > 0;
        const weak = !on && st.after > 0;
        const badRoll = on && c.id === 'roulette' && (st.dynamicBoost || 0) < 0;
        el.classList.toggle('hidden-status', !on && !weak);
        el.classList.toggle('active-on', on && !badRoll);
        el.classList.toggle('debuff-on', weak || badRoll);
        el.classList.remove('cooling', 'unlocked');
        if (on) {
          name.textContent = c.id === 'roulette'
            ? (badRoll ? t('反噬') : (st.dynamicBoost >= (c.jackpotBoost ?? 0.4) ? t('頭獎') : t(c.name)))
            : t(c.name);
          prog.textContent = `${st.active.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.active / (c.duration || 1)) * 100)}%`;
          visible++;
        } else if (weak) {
          name.textContent = t('虛弱');
          prog.textContent = `${st.after.toFixed(1)}s`;
          fill.style.width = `${Math.min(100, (st.after / (c.afterDuration || 1)) * 100)}%`;
          visible++;
        }
      }
    }
    const show = this.active && visible > 0;
    wrap.classList.toggle('show', show);
    row?.classList.toggle('show', show);
  }

  buildHotbar(who) {
    const bar = this.hotbarElFor(who);
    if (!bar) return;
    const isPartnerActor = who === 'mate' || who === 'cpu2';
    if (isPartnerActor && !this.doubles) {
      bar.classList.remove('show');
      bar.innerHTML = '';
      this.hotbarNodes[who] = [];
      return;
    }
    const isMe = who === 'me';
    const slots = this.skillSlots[who] || [null, null, null];
    bar.classList.toggle('show', this.active);
    const ownerTag = `<span class="hh-owner">${esc(this.actorLabel(who))}</span>`;
    bar.innerHTML = ownerTag + Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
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
        fill.style.width = `${Math.min(100, (st.active / (st.card.duration || 1)) * 100)}%`;
      } else if (weak) {
        state.textContent = `${t('虛弱')}${Math.ceil(st.after)}`;
        fill.style.width = `${Math.min(100, (st.after / (st.card.afterDuration || 1)) * 100)}%`;
      } else if (cooling) {
        state.textContent = `${Math.ceil(st.cd)}s`;
        fill.style.width = `${Math.min(100, (((st.card.cooldown || 1) - st.cd) / (st.card.cooldown || 1)) * 100)}%`;
      } else {
        state.textContent = t(st.card.name);
        fill.style.width = '100%';
      }
    }
  }

  onSkillHit(who, quality, type = '', isServe = false) {
    let changed = false;
    let recompute = false;
    for (const st of this.skillSlots[who] || []) {
      if (!st) continue;
      const c = st.card;
      if (c.gen) {
        if (this.onGenHit(who, st, quality, type)) { recompute = true; changed = true; }
      } else if (c.id === 'shackles' && !st.unlocked) {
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
        // 節奏越快越累：每疊 tireEvery 層，每拍多耗 1 體力
        this.addStamina(who, -Math.min(c.tireMax, Math.floor(st.rallyHits / c.tireEvery)));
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
        const opp = this.pickSiphonTarget(who);
        this.addStamina(who, this.drainFrom(opp, amt));
      } else if (c.id === 'assassin') {
        st.rallyHits = (st.rallyHits || 0) + 1;
        changed = true;
        if (st.rallyHits === c.earlyHits || st.rallyHits === c.lateFrom - 1) recompute = true;
      } else if (c.id === 'breaker' && st.oppState === 1) {
        const opp = this.pickSiphonTarget(who);
        this.drainFrom(opp, c.extraDrain || 4);
      } else if (c.id === 'combo' && quality) {
        if (quality === 'perfect') {
          const prev = st.perfectStacks || 0;
          st.perfectStacks = Math.min(c.maxStacks || 4, prev + 1);
          changed = true;
          if (st.perfectStacks !== prev) recompute = true;
        } else if (quality === 'early' || quality === 'late') {
          if (st.perfectStacks) { st.perfectStacks = 0; changed = true; recompute = true; }
          this.addStamina(who, -(c.breakCost || 4));
        }
      } else if (c.id === 'duelist' && st.duelOn) {
        this.addStamina(who, c.hitHeal || 3);
      } else if (c.id === 'counter' && ['smash', 'jumpSmash', 'halfSmash', 'drive'].includes(this.prevShotType)) {
        const wasOff = st.buffTimer <= 0;
        st.buffTimer = c.counterDuration || 3.5;
        changed = true;
        if (wasOff) recompute = true;
      } else if ((c.id === 'thunder' || c.id === 'lockon') && st.active > 0 && !isServe) {
        st.active = 0;
        st.cd = c.cooldown;
        recompute = true;
        changed = true;
      }
    }
    if (recompute) this.recomputeActorMods(who);
    if (changed) {
      this.updateSkillHud(who);
      this.updateHotbar(who);
    }
  }

  onSkillPointEnd(winner, wasServeAce = false) {
    for (const who of this.actors) {
      const myTeam = teamOf(who);
      const won = winner === myTeam;
      for (const st of this.skillSlots[who] || []) {
        if (!st || st.card.kind !== 'passive') continue;
        const c = st.card;
        if (c.id === 'ace' && wasServeAce && won) {
          this.addStamina(who, c.serveScoreHeal || 20);
        } else if (c.id === 'streak') {
          if (won) { st.streak = Math.min(4, (st.streak || 0) + 1); st.lostLast = false; }
          else { st.streak = 0; st.lostLast = true; }
        } else if (c.id === 'vengeance') {
          st.lostLast = !won;
          st.wonLast = won;
        }
      }
    }
  }

  // 競技場已分出勝負、等著跳結算時，立刻結算（這時按暫停退出也要算數）
  flushArenaEnd() {
    const cb = this._arenaEndCb;
    if (!cb) return false;
    clearTimeout(this._arenaEndTimer);
    this._arenaEndTimer = 0;
    this._arenaEndCb = null;
    cb();
    return true;
  }

  stop() {
    const wasOnline = !!this.online;
    this.active = false;
    this.state = 'idle';
    this.paused = false;
    const wasArena = !!this.arena;
    clearTimeout(this._arenaEndTimer);
    this._arenaEndTimer = 0;
    this._arenaEndCb = null;
    clearTimeout(this._onlineEndTimer);
    this.doubles = false;
    this.online = null;
    this.arena = null;
    this.arenaLives = null;
    this.remotePoses = null;
    this.netSeatToActor = null;
    this.netActorToSeat = null;
    this.netBotActors = [];
    this.netRemoteActors = [];
    this.remoteLandGrace = 0;
    this.flight = false;
    this.swing = null;
    this.touchSwing = null;
    this.touchPreview = null;
    this.charging = false;
    this.landingPoint = null;
    this.landingTime = 0;
    this.freeze = 0;
    this.acc = 0;
    this.input.enabled = false;
    this.input.reset();
    this.input.setRelative(false);
    this.fx.reset();
    this.skillFx.reset();
    this.fx.setVisible(false);
    for (const k of ['me', 'mate', 'cpu', 'cpu2']) {
      if (!this.P[k]) continue;
      this.P[k].setJump(0);
      this.P[k].setWindup(false);
      this.P[k].setDive(0);
    }
    this.P.me.root.rotation.y = 0;
    this.P.cpu.root.rotation.y = Math.PI;
    if (wasOnline || wasArena) this.P.cpu.setAppearance(DEFAULT_CPU_OPTS);
    if ((wasOnline || wasArena) && this.P.cpu2) this.P.cpu2.setAppearance(DEFAULT_CPU2_OPTS);
    if (wasOnline && this.P.mate && this.settings?.partnerAppearance) {
      this.P.mate.setAppearance(appearanceToPlayerOpts(this.settings.partnerAppearance));
    }
    if (this.P.mate) this.P.mate.root.visible = false;
    if (this.P.cpu2) this.P.cpu2.root.visible = false;
    const pop = $('#popups');
    if (pop) pop.innerHTML = '';
    this.showCharge(false);
    this.message(null);
    this.rig.shake = 0;
    this.rig.lookLift = 0;
    this.liftVel = 0;
    document.body.classList.remove('rallying', 'in-match', 'doubles', 'online-match', 'arena-match');
    $('#shuttle-ind').classList.remove('show');
    for (const sel of ['#hud-stamina-me', '#hud-stamina-mate', '#hud-stamina-cpu', '#hud-stamina-cpu2']) {
      this.updateStaminaBar(sel, 100, false);
    }
    for (const sel of ['#hud-skill', '#hud-skill-mate', '#hud-skill-cpu', '#hud-skill-cpu2', '#hud-hotbar', '#hud-hotbar-mate', '#hud-hotbar-cpu', '#hud-hotbar-cpu2']) {
      const el = $(sel);
      if (el) { el.classList.remove('show'); el.innerHTML = ''; }
    }
    for (const sel of ['#hud-row-me', '#hud-row-mate', '#hud-row-cpu', '#hud-row-cpu2']) {
      $(sel)?.classList.remove('show');
    }
    this.skillHudNodes = { me: [], mate: [], cpu: [], cpu2: [] };
    this.hotbarNodes = { me: [], mate: [], cpu: [], cpu2: [] };
  }

  setPaused(p) {
    this.paused = p;
    this.input.enabled = !p;
    this.input.reset();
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
    this.rally = 0; this.rallyTime = 0;
    this.lastShotType = '';
    this.prevShotType = '';
    this.aiJumpFor = { mate: -1, cpu: -1, cpu2: -1 };
    this.aiJumpWant = { mate: false, cpu: false, cpu2: false };
    this.aiDiveOK = { mate: false, cpu: false, cpu2: false };
    this.skillDelay = { mate: 0.8 + Math.random() * 0.7, cpu: 0.7 + Math.random() * 0.7, cpu2: 1.1 + Math.random() * 0.8 };
    this.formationAttack = { me: false, cpu: false };

    // 每回合發球前重置回合狀態（連韻、奇襲、鳳凰、賭徒、長征、羽翼、發球王）並重算倍率
    for (const who of this.actors) {
      let dirty = false;
      for (const st of this.skillSlots[who] || []) {
        if (!st) continue;
        const c = st.card;
        if ((c.id === 'rhythm' || c.id === 'assassin') && st.rallyHits) { st.rallyHits = 0; dirty = true; }
        if (c.id === 'marathon' && st.marathonOn) { st.marathonOn = false; dirty = true; }
        if (c.id === 'ace') dirty = true;
        if (c.id === 'feather' && c.pointHeal) this.addStamina(who, c.pointHeal);
        if (c.id === 'phoenix') st.usedRally = false;
        if (c.gen) {
          st.lastType = '';
          if (c.id === 'variation' || c.id === 'reader' || c.id === 'rampart') { st.gs = 0; st.gn = 0; dirty = true; }
        }
        if (c.id === 'gambler') {
          const r = this.gambleRoll(who, c);
          st.roll = r < c.badChance ? c.badBoost : (r < c.badChance + c.jackpotChance ? c.jackpotBoost : c.goodBoost);
          dirty = true;
        }
      }
      if (dirty) { this.recomputeActorMods(who); this.updateSkillHud(who); }
    }
    this.fx.setLanding(null);
    this.landingTime = 0;
    this.fx.resetTrail();
    for (const a of this.aiActors) this.ais[a]?.reset();
    this.auto.reset();
    this.touchSwing = null;
    this.dive = { me: null, mate: null, cpu: null, cpu2: null };
    for (const a of this.actors) this.P[a].setDive(0);

    if (!this.doubles) {
      // 單打：發球方偶數分站右半場（玩家右邊 +x、電腦右邊 -x）
      const even = this.score[this.server] % 2 === 0;
      const s = even ? 1 : -1;
      const cpuServeX = this.online ? 0.6 : (0.45 + Math.random() * 0.3);
      const cpuServeZ = this.online ? 3.2 : (3.0 + Math.random() * 0.4);
      this.P.me.root.position.set(s * (this.server === 'me' ? 0.6 : 0.75), 0, this.server === 'me' ? 3.2 : 3.5);
      this.P.cpu.root.position.set(-s * (this.server === 'cpu' ? cpuServeX : 0.75), 0, this.server === 'cpu' ? -cpuServeZ : -3.5);
      this.serveSide = s;
      this.receiver = this.server === 'me' ? 'cpu' : 'me';
    } else {
      // 正式 BWF 雙打發球站位：
      // 發球者在自己所屬左右發球區靠近前發球線；隊友站後場；對角接發球者站前中場；接發球者隊友站後場
      const srv = this.server;
      const srvTeam = teamOf(srv);
      const oppTeam = otherTeam(srvTeam);
      const srvPartner = partnerOf(srv);
      const srvX = this.courtSide[srv];
      const oppMembers = this.teamMembers(oppTeam);
      this.receiver = oppMembers.find((o) => this.courtSide[o] === -srvX) || oppMembers[0];
      const recvPartner = partnerOf(this.receiver);

      this.P[srv].root.position.set(srvX * 0.68, 0, sideSign(srv) * 2.55);
      this.P[srvPartner].root.position.set(this.courtSide[srvPartner] * 1.15, 0, sideSign(srvPartner) * 4.45);
      this.P[this.receiver].root.position.set(this.courtSide[this.receiver] * 1.15, 0, sideSign(this.receiver) * 2.85);
      this.P[recvPartner].root.position.set(this.courtSide[recvPartner] * 1.25, 0, sideSign(recvPartner) * 4.7);
      this.serveSide = this.courtSide.me;
      this.blueClaimer = teamOf(this.receiver) === 'me' ? this.receiver : 'me';
      this.redClaimer = teamOf(this.receiver) === 'cpu' ? this.receiver : 'cpu';
    }
    if (this.remotePoses) {
      for (const a of this.netRemoteActors) {
        const rp = this.remotePoses[a];
        const pos = this.P[a]?.root?.position;
        if (rp && pos) Object.assign(rp, { x: pos.x, z: pos.z, vx: 0, vz: 0, jy: 0, diveK: 0, has: false });
      }
    }
    this.remoteLandGrace = 0;
    this.netLastSentShot = null;

    this.mv.x = this.mv.z = 0;
    this.holdShuttle();
    this.fx.setSelfMark(this.P.me.root.position, this.doubles);
    document.body.classList.add('in-match');

    if (this.server === 'me') {
      this.message(t('你發球'), t(this.touchMode
        ? '往上滑 長球 · 往下滑 短球 · 往左右斜滑改變落點'
        : '左鍵 長球 · 右鍵 短球'));
    } else if (this.server === 'mate') {
      this.message(t('隊友發球'));
    } else {
      this.message(t('對手發球'));
    }
  }

  holdShuttle() {
    const p = this.P[this.server].root.position;
    const f = sideSign(this.server);
    // BWF 合法發球擊球點上限 1.15m，取 1.10m 讓短發球能平順貼網而不必過高挑起
    this.pos.set(p.x + 0.32 * f, 1.1, p.z - 0.45 * f);
    this.vel.set(0, -1, 0);
    this.shuttle.setPose(this.pos, this.tmp.set(0, -1, 0));
  }

  // ---------- 每幀 ----------
  update(dt) {
    if (!this.active) return;
    const simPaused = this.paused && !this.online;
    if (!this.paused && !this.touchMode) this.updateAim();

    if (!simPaused) {
      if (this.freeze > 0) {
        this.freeze -= dt;
      } else {
        const spd = this.online ? 1 : (this.settings.gameSpeed || 1);
        this.acc += dt * spd;
        while (this.acc >= DT) { this.tick(DT); this.acc -= DT; }
      }
      if (this.online) {
        this.tickRemoteActors(dt);
        this.sendLocalPose(dt);
      }
    }

    const moving = this.flight && !simPaused;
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
    } else if (myServe) {
      this.fx.setAim(this.rawAim, !this.paused, this.inServeBox(this.rawAim));
    } else {
      this.fx.setAim(this.aimPoint, !this.paused && this.state === 'rally');
    }
    this.fx.setZone(this.P.me.root.position, this.zoneLevel());
    this.fx.setSelfMark(this.P.me.root.position, this.doubles);

    this.fx.setShuttleHint(this.pos, this.flight);
    if (this.landingTime) this.fx.setLandingCountdown((this.landingTime - this.flightTime) / this.landingTime);
    this.updateOffscreen();

    const coming = this.flight && (teamOf(this.lastHitter) === 'cpu' || this.pos.z > 0);
    const lift = coming ? THREE.MathUtils.clamp((this.pos.y - 3.2) * 0.45, 0, 2.2) : 0;
    {
      const w = 2 / 0.45, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const c = this.rig.lookLift - lift, tmp = ((this.liftVel || 0) + w * c) * dt;
      this.liftVel = ((this.liftVel || 0) - w * tmp) * e;
      this.rig.lookLift = lift + (c + tmp) * e;
    }
    document.body.classList.toggle('rallying', this.state === 'rally');
    for (const k of this.actors) {
      this.P[k].setJump(this.jump[k].y);
      this.P[k].update(this.paused ? 0 : dt, this.speeds[k]);
    }
    this.skillFx.update(this, simPaused ? 0 : dt, this.camera);
    this.updateChargeHud();
    this.updateStaminaBar('#hud-stamina-me', this.stamina.me, this.exhausted.me);
    this.updateStaminaBar('#hud-stamina-cpu', this.stamina.cpu, this.exhausted.cpu);
    if (this.doubles) {
      this.updateStaminaBar('#hud-stamina-mate', this.stamina.mate, this.exhausted.mate);
      this.updateStaminaBar('#hud-stamina-cpu2', this.stamina.cpu2, this.exhausted.cpu2);
    }
    for (const a of this.actors) {
      this.updateSkillHud(a);
      this.updateHotbar(a);
    }
  }

  updateStaminaBar(sel, v, exhausted) {
    const el = $(sel);
    if (!el) return;
    el.style.width = `${v}%`;
    el.parentElement.classList.toggle('mid', v < 55 && v >= 30);
    el.parentElement.classList.toggle('low', v < 30);
    el.parentElement.classList.toggle('out', exhausted);
  }

  ensureAimCam() {
    if (!this.aimCam) {
      this.aimCam = new THREE.PerspectiveCamera(52, -1, 0.1, 200);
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
    return this.state === 'serve' && this.server === 'me' ? SERVE_AIM : this.rallyAim();
  }

  syncMouseToAim(x, z) {
    const cam = this.ensureAimCam();
    const p = this.tmp.set(x, 0, z).project(cam);
    this.input.mouse.x = p.x;
    this.input.mouse.y = p.y;
  }

  applyAimPoint(x, z) {
    const ra = this.rallyAim();
    this.rawAim.set(
      THREE.MathUtils.clamp(x, SERVE_AIM.minX, SERVE_AIM.maxX),
      0,
      THREE.MathUtils.clamp(z, SERVE_AIM.minZ, SERVE_AIM.maxZ),
    );
    this.aimPoint.set(
      THREE.MathUtils.clamp(x, ra.minX, ra.maxX),
      0,
      THREE.MathUtils.clamp(z, ra.minZ, ra.maxZ),
    );
  }

  setAimFromViewport(u, v) {
    if (!this.active || this.paused) return;
    const b = this.aimBounds();
    const x = b.minX + u * (b.maxX - b.minX);
    const z = b.minZ + v * (b.maxZ - b.minZ);
    this.syncMouseToAim(x, z);
    this.applyAimPoint(x, z);
  }

  updateAim() {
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

  // 玩家發球時的對角發球區（單打：±2.59m × 1.98~6.70m；雙打：±3.05m × 1.98~5.94m）
  serveBox() {
    const s = Math.sign(this.P.me.root.position.x) || 1;
    const hw = this.doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles;
    const longLine = this.doubles ? COURT.longServiceDoubles : COURT.halfLength;
    const x0 = 0, x1 = -s * hw;
    return {
      minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
      minZ: -longLine, maxZ: -COURT.shortService,
    };
  }

  // AI 判斷界內／出界用的範圍（recvTeam: 'me' 玩家半場 z>0，'cpu' 對手半場 z<0）
  judgeBox(recvTeam, isServe = this.serveLaunch) {
    const hw = this.doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles;
    const L = COURT.halfLength;
    const longSrv = this.doubles ? COURT.longServiceDoubles : L;
    const sgn = recvTeam === 'me' ? 1 : -1;
    if (isServe) {
      const sx = Math.sign(this.serveFromX || 1) || 1;
      const xMin = sx > 0 ? -hw - IN_TOL : -IN_TOL;
      const xMax = sx > 0 ? IN_TOL : hw + IN_TOL;
      return sgn < 0
        ? { minX: xMin, maxX: xMax, minZ: -longSrv - IN_TOL, maxZ: -COURT.shortService + IN_TOL }
        : { minX: xMin, maxX: xMax, minZ: COURT.shortService - IN_TOL, maxZ: longSrv + IN_TOL };
    }
    return sgn < 0
      ? { minX: -hw - IN_TOL, maxX: hw + IN_TOL, minZ: -L - IN_TOL, maxZ: 5 }
      : { minX: -hw - IN_TOL, maxX: hw + IN_TOL, minZ: -5, maxZ: L + IN_TOL };
  }

  inServeBox(p) {
    const b = this.serveBox(), e = IN_TOL;
    return p.x >= b.minX - e && p.x <= b.maxX + e && p.z >= b.minZ - e && p.z <= b.maxZ + e;
  }

  // 雙打攻守補位站位：進攻前後站位、防守左右平站
  updateDoublesFormations() {
    if (!this.doubles) return;
    // 藍隊（AI 隊友依玩家站位自動補位）
    const mePos = this.P.me.root.position;
    const matePos = this.P.mate.root.position;
    if (this.ais.mate) {
      if (this.formationAttack.me) {
        if (mePos.z > 3.45) {
          this.ais.mate.setBase(THREE.MathUtils.clamp(-mePos.x * 0.35, -1.0, 1.0), 2.05);
        } else {
          this.ais.mate.setBase(THREE.MathUtils.clamp(-mePos.x * 0.45, -1.25, 1.25), 4.75);
        }
      } else {
        this.ais.mate.setBase(mePos.x >= 0 ? -1.48 : 1.48, 3.85);
      }
    }
    if (this.touchMode) {
      if (this.formationAttack.me) {
        this.auto.setBase(THREE.MathUtils.clamp(-matePos.x * 0.35, -1.0, 1.0), matePos.z > 3.45 ? 2.15 : 4.65);
      } else {
        this.auto.setBase(matePos.x >= 0 ? -1.45 : 1.45, 3.85);
      }
    }

    // 紅隊（兩名電腦互補站位，線上僅套用於房主控制的補位電腦）
    const lead = this.redClaimer || 'cpu';
    const cover = partnerOf(lead);
    const lp = this.P[lead].root.position;
    this.ais[lead]?.setBase(this.courtSide[lead] * 0.95, -3.85);
    if (this.ais[cover]) {
      if (this.formationAttack.cpu) {
        if (Math.abs(lp.z) > 3.45) {
          this.ais[cover].setBase(THREE.MathUtils.clamp(-lp.x * 0.35, -1.0, 1.0), -2.05);
        } else {
          this.ais[cover].setBase(THREE.MathUtils.clamp(-lp.x * 0.45, -1.25, 1.25), -4.75);
        }
      } else {
        this.ais[cover].setBase(lp.x >= 0 ? -1.48 : 1.48, -3.85);
      }
    }
  }

  tick(dt) {
    const e = this.input.edges;
    this.tickSkills(dt);
    if (this.state === 'rally') this.updateDoublesFormations();
    this.tickPlayer(dt, e);
    this.tickAIs(dt);
    this.tickFootsteps(dt);
    this.input.clearEdges();
    this.tickJumps(dt);
    if (this.flight) this.tickShuttle(dt);
    else if (this.state === 'serve') this.holdShuttle();

    if (this.state === 'rally') {
      if (this.online && this.remoteLandGrace > 0) {
        this.remoteLandGrace -= dt;
        if (this.remoteLandGrace <= 0) this.resolvePoint();
      }
      for (const a of this.actors) this.tryDive(a);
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
    if (!Number.isFinite(me.x)) me.x = 0;
    if (!Number.isFinite(me.z)) me.z = 3.9;
    if (!Number.isFinite(this.mv.x)) this.mv.x = 0;
    if (!Number.isFinite(this.mv.z)) this.mv.z = 0;
    if (!Number.isFinite(this.stamina.me)) this.stamina.me = 100;
    const serving = this.state === 'serve' && this.server === 'me';
    const lim = this.limits();
    this.diveIntent = Math.max(0, (this.diveIntent || 0) - dt);
    if (e.leftDown || e.rightDown) this.diveIntent = 0.35;

    if (this.stamina.me <= 1) this.exhausted.me = true;
    if (this.exhausted.me && this.stamina.me >= STAM.recover) this.exhausted.me = false;

    const fxMe = staminaEffect(this.stamina.me);
    const walkSpd = WALK * this.pMods.moveSpeed * fxMe.move;
    const sprintSpd = SPRINT * this.pMods.moveSpeed * fxMe.move;

    let ax, wantSprint;
    if (this.touchMode) {
      const chronoSlow = this.shuttleTimeScale();
      const a = this.state === 'rally'
        ? this.auto.update(dt, {
            walk: walkSpd,
            sprint: sprintSpd,
            accel: MOVE_ACCEL * this.pMods.moveAccel,
            reach: REACH * this.pMods.reachMul,
            stamina: this.stamina.me,
            exhausted: this.exhausted.me,
            vx: this.mv.x,
            vz: this.mv.z,
            timeScale: chronoSlow,
            limits: lim,
          })
        : { x: 0, z: 0, sprint: false };
      ax = { x: Number.isFinite(a.x) ? a.x : 0, z: Number.isFinite(a.z) ? a.z : 0 };
      wantSprint = !!a.sprint;
    } else {
      ax = this.input.axis();
      wantSprint = this.input.sprint;
    }
    const len = Math.max(1, Math.hypot(ax.x, ax.z));
    const sprinting = Boolean(wantSprint && !this.exhausted.me && (ax.x || ax.z));
    let speed = sprinting ? sprintSpd : walkSpd;
    const inServe = this.state === 'serve';
    if (inServe) speed = Math.min(speed, WALK * 0.7);
    const k = 1 - Math.exp(-MOVE_ACCEL * this.pMods.moveAccel * dt);
    this.mv.x += ((ax.x / len) * speed - this.mv.x) * k;
    this.mv.z += ((ax.z / len) * speed - this.mv.z) * k;
    if (!Number.isFinite(this.mv.x)) this.mv.x = 0;
    if (!Number.isFinite(this.mv.z)) this.mv.z = 0;
    me.x = THREE.MathUtils.clamp(me.x + this.mv.x * dt, -lim.x, lim.x);
    me.z = THREE.MathUtils.clamp(me.z + this.mv.z * dt, lim.zMin, lim.zMax);
    if (inServe) {
      const hw = (this.doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles) - 0.2;
      const side = this.serveSide || 1;
      const zMax = this.doubles && serving ? COURT.longServiceDoubles - 0.25 : COURT.halfLength - 0.3;
      me.x = side > 0 ? THREE.MathUtils.clamp(me.x, 0.2, hw) : THREE.MathUtils.clamp(me.x, -hw, -0.2);
      me.z = THREE.MathUtils.clamp(me.z, COURT.shortService + 0.25, zMax);
      if (serving) this.holdShuttle();
    }
    this.speeds.me = Math.hypot(this.mv.x, this.mv.z);

    let regen;
    if (this.state !== 'rally') regen = STAM.regenDead * this.pMods.staminaRegen;
    else if (sprinting) regen = this.sprintDrain('me', this.pMods);
    else regen = (this.speeds.me < 1 ? STAM.regenStill : STAM.regenMove) * this.pMods.staminaRegen;
    this.stamina.me = THREE.MathUtils.clamp(this.stamina.me + regen * dt, 0, 100);

    if (e.jump && !inServe) this.playerJump();

    if (this.touchMode) {
      this.tryAutoJump();
      if (this.touchSwing) {
        this.touchSwing.t += dt;
        if (this.touchSwing.t > 1.6) { this.touchSwing = null; this.P.me.setWindup(false); }
      }
      return;
    }
    const kind = this.swingKind();
    if (e.leftDown) { this.charging = true; this.charge = 0; this.chargeT = 0; }
    if (this.charging) {
      if (this.input.mouse.left || e.leftUp) {
        this.chargeT += dt * this.pMods.chargeRate;
        const ph = this.chargeT % 1.72;
        this.charge = ph < 0.8 ? ph / 0.8 : ph < 0.92 ? 1 : Math.max(0, 1 - (ph - 0.92) / 0.8);
        this.P.me.setWindup(true, serving ? 'under' : kind);
      }
      const autoLift = !serving && this.state === 'rally' && kind === 'under' && this.vel.y < 0
        && this.pos.y < 0.45 && this.reachable('me');
      if (e.leftUp || !this.input.mouse.left || autoLift) {
        this.charging = false;
        this.release('L', this.charge, serving, kind, autoLift);
      }
    }
    if (e.rightDown) {
      if (this.charging) { this.charging = false; this.charge = 0; this.P.me.setWindup(false); }
      this.release('R', 0, serving, kind);
    }

    if (this.swing) {
      this.swing.t += dt;
      if (this.swing.t > this.swing.window) this.swing = null;
    }
  }

  // ---------- AI 球員（電腦對手 + 雙打 AI 隊友） ----------
  tickAIs(dt) {
    const lim = this.limits();
    for (const who of this.aiActors) {
      const ai = this.ais[who];
      const m = this.modsOf(who);
      if (!ai) continue;
      if (this.state === 'serve') {
        this.stamina[who] = Math.min(100, this.stamina[who] + STAM.regenDead * m.staminaRegen * dt);
      }
      if (this.dive[who]) {
        this.tickDive(who, dt);
        this.speeds[who] = 0;
        ai.vx = ai.vz = 0;
        continue;
      }
      if (this.state === 'serve' && this.server === who) {
        this.serveTimer += dt;
        this.speeds[who] = 0;
        const wait = who === 'mate' ? 0.9 : 1.15;
        if (this.serveTimer > wait) {
          this.P[who].strike('under');
          const s = ai.chooseServe(this.P[who].root.position);
          this.serve(who, s.type, s.charge, s);
        }
        continue;
      }
      if (this.state === 'serve') {
        this.speeds[who] = 0;
        continue;
      }
      if (this.stamina[who] <= 1) this.exhausted[who] = true;
      if (this.exhausted[who] && this.stamina[who] >= STAM.recover) this.exhausted[who] = false;
      ai.staminaVal = this.stamina[who];
      ai.staminaMul = staminaEffect(this.stamina[who]).move;
      ai.exhausted = this.exhausted[who];
      // 雙打動態補救：原本由玩家接的球若玩家沒衝過去（特別是網前球或中路球），隊友立即接手衝刺救球
      if (who === 'mate' && this.doubles && this.state === 'rally' && this.flight && !this.isServe
        && teamOf(this.lastHitter) === 'cpu' && this.blueClaimer === 'me' && this.landingPoint
        && this.pos.z > -0.8 && this.pos.y < 2.5) {
        const lx = this.landingPoint.x, lz = this.landingPoint.z;
        const meP = this.P.me.root.position;
        const mateP = this.P.mate.root.position;
        const dMe = Math.hypot(lx - meP.x, lz - meP.z);
        const dMate = Math.hypot(lx - mateP.x, lz - mateP.z);
        // 檢查玩家是否正朝落點跑去（往落點方向的移動分量）
        const meToward = dMe > 0.2 ? ((lx - meP.x) * this.mv.x + (lz - meP.z) * this.mv.z) / dMe : 0;
        const meNotChasing = meToward < 1.2;
        const mateCanTake = (dMe > 1.55 && meNotChasing && dMate <= dMe + 0.35)
          || (dMe > 1.75 && dMate < dMe - 0.25);
        if (mateCanTake) {
          this.blueClaimer = 'mate';
          if (this.touchMode) this.auto.onSelfHit();
          ai.chasing = true;
          ai.delay = Math.min(ai.delay, 0.04);
          ai.pickTarget();
          this.aiDiveOK.mate = !ai.leave && !ai.reactBeat && Math.random() < 0.2 + ai.d.read * 0.8;
        }
      }
      // 紅隊雙打動態補救：若原本負責接球的電腦因反應不及／離球較遠無法救球，另一名電腦立刻接手補救
      if ((who === 'cpu' || who === 'cpu2') && this.doubles && this.state === 'rally' && this.flight && !this.isServe
        && teamOf(this.lastHitter) === 'me' && this.redClaimer !== who && this.pos.z < 0.8 && !ai.chasing && !ai.leave) {
        const primary = this.ais[this.redClaimer];
        const primaryPos = this.P[this.redClaimer]?.root?.position;
        const myPos = this.P[who].root.position;
        const refPt = primary?.target || this.redLanding;
        if (refPt && primaryPos) {
          const dPrim = Math.hypot(refPt.x - primaryPos.x, refPt.z - primaryPos.z);
          const dMe = Math.hypot(refPt.x - myPos.x, refPt.z - myPos.z);
          const primFailed = !primary || primary.reactBeat || primary.exhausted;
          if ((primFailed && dMe < 2.8) || (dPrim > 1.75 && dMe + 0.35 < dPrim)) {
            this.redClaimer = who;
            ai.chasing = true;
            ai.delay = Math.min(ai.delay, 0.04);
            ai.pickTarget();
            this.aiDiveOK[who] = !ai.leave && !ai.reactBeat && Math.random() < 0.2 + ai.d.read * 0.8;
          }
        }
      }
      const pPos = this.doubles ? this.P[partnerOf(who)]?.root.position : null;
      this.speeds[who] = ai.move(dt, lim, pPos);

      let regen;
      if (this.state !== 'rally') regen = STAM.regenDead * m.staminaRegen;
      else if (ai.isSprintingNow) regen = this.sprintDrain(who, m);
      else regen = (this.speeds[who] < 1 ? STAM.regenStill : STAM.regenMove) * m.staminaRegen;
      this.stamina[who] = THREE.MathUtils.clamp(this.stamina[who] + regen * dt, 0, 100);
      this.tryAiJump(who);
      ai.jumpY = this.jump[who].y;
    }
  }

  tickFootsteps(dt) {
    if (!this.steps) {
      this.steps = {};
      for (const k of ['me', 'mate', 'cpu', 'cpu2']) this.steps[k] = { d: 0, vx: 0, vz: 0, cd: 0 };
    }
    for (const k of this.actors) {
      const s = this.steps[k];
      const rp = this.remotePoses?.[k];
      const vx = k === 'me' ? this.mv.x : (this.ais[k]?.vx ?? rp?.vx ?? 0);
      const vz = k === 'me' ? this.mv.z : (this.ais[k]?.vz ?? rp?.vz ?? 0);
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
      if (grounded && s.cd <= 0 && acc > 24 && Math.max(sp, prev) > 3.2) {
        s.cd = 1.1;
        sfx('squeak', this.settings, { x: r.x, z: r.z, amount: Math.min(1, acc / 30) });
      }
      s.vx = vx; s.vz = vz;
    }
  }

  crowdLevel() {
    if (!this.active) return 0.35;
    if (this.paused) return 0.12;
    if (this.state === 'rally') return Math.min(1, 0.4 + this.rally * 0.05);
    return 0.45;
  }

  swingKind() {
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
    this.swing = { button, charge, t: 0, window, kind, auto, lateBy: auto ? 0 : this.inZone };
  }

  playerJump() {
    const me = this.P.me.root.position;
    const jumpCost = STAM.jump * this.pMods.staminaDrain * this.jumpCostMul('me');
    if (this.jump.me.y > 0 || this.jump.me.vy > 0 || this.stamina.me < jumpCost) return false;
    this.jump.me.vy = 3.4 * this.pMods.jumpVel;
    sfx('jump', this.settings, { x: me.x, z: me.z });
    this.stamina.me -= jumpCost;
    return true;
  }

  tryAutoJump() {
    if (this.autoJump !== 'pending') return;
    if (this.state !== 'rally' || !this.flight || teamOf(this.lastHitter) === 'me' || this.dive.me) { this.autoJump = 'no'; return; }
    if (this.doubles && this.blueClaimer !== 'me') { this.autoJump = 'no'; return; }
    const plan = this.auto.plan;
    if (!plan || this.auto.delay > 0 || this.vel.y >= 0) return;
    if ((this.auto.apex ?? 0) < 4 || plan.y < 2.1 || plan.z < 2.4 || plan.z > 5.6) { this.autoJump = 'no'; return; }
    const sw = this.touchSwing;
    if (sw && sw.dir === 'up' && !sw.fast) { this.autoJump = 'no'; return; }
    const p = predictAtHeight(this.pos, this.vel, plan.y + 0.5);
    if (!p || p.t > 0.3) return;
    this.autoJump = 'no';
    if (p.t < 0.2) return;
    const r = this.P.me.root.position;
    const inPlace = Math.hypot(plan.x - 0.3 - r.x, plan.z + 0.2 - r.z) < 0.45 && !this.auto.sprint;
    if (!inPlace || this.exhausted.me || this.stamina.me < 40) return;
    if (this.playerJump()) this.autoJump = 'yes';
  }

  tryAiJump(who) {
    const j = this.jump[who], ai = this.ais[who], plan = ai?.plan;
    const myTeam = teamOf(who);
    if (this.state !== 'rally' || !this.flight || teamOf(this.lastHitter) === myTeam || !ai?.chasing || ai.leave || ai.reactBeat || !plan) return;
    if (j.y > 0 || j.vy > 0 || this.dive[who] || this.vel.y >= 0) return;
    const sgn = sideSign(who);
    if (sgn * this.pos.z < 0.2 || this.pos.y < 2.0) return;
    const absPZ = Math.abs(plan.z);
    if (plan.y < 1.75 || absPZ < 2.1 || absPZ > 6.1) return;
    if (this.aiJumpFor[who] !== this.rally) {
      this.aiJumpFor[who] = this.rally;
      this.aiJumpWant[who] = this.stamina[who] > 28 && Math.random() < ai.jumpChance();
    }
    if (!this.aiJumpWant[who]) return;
    const r = this.P[who].root.position;
    const m = this.modsOf(who);
    if (Math.hypot(plan.x - r.x, plan.z - r.z) > 1.15 * m.reachMul) return;
    const hitH = Math.min(this.pos.y - 0.05, Math.max(plan.y + 0.35, 2.3));
    const p = predictAtHeight(this.pos, this.vel, hitH);
    if (!p || p.t > 0.36 || p.t < 0.1) return;
    j.vy = 3.4 * m.jumpVel;
    this.aiJumpWant[who] = false;
    const jumpCost = STAM.jump * m.staminaDrain * this.jumpCostMul(who);
    this.stamina[who] = Math.max(0, this.stamina[who] - jumpCost);
    sfx('jump', this.settings, { x: r.x, z: r.z });
  }

  tickJumps(dt) {
    for (const k of this.actors) {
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
    if (!this.flight || this.dive[who] || teamOf(this.lastHitter) === teamOf(who)) return;
    if (this.isServe && who !== this.receiver) return;
    if (this.jump[who].y > 0 || this.vel.y >= 0 || this.pos.y > 1.3) return;
    if (who === 'me') {
      if (this.stamina.me < 8) return;
      if (!(this.touchMode ? this.touchSwing : this.diveIntent > 0)) return;
    } else {
      if (this.online && !this.netBotActors.includes(who)) return;
      if (!this.aiDiveOK[who] || !this.ais[who]?.chasing || this.stamina[who] < 8) return;
    }
    const sgn = sideSign(who);
    if (sgn * this.pos.z <= 0.05 || this.reachable(who)) return;

    const p = this.pos.y > 0.25 ? predictAtHeight(this.pos, this.vel, 0.25) : { x: this.pos.x, z: this.pos.z, t: 0 };
    if (!p || p.t > 0.45) return;

    if (who !== 'me' && this.ais[who]?.reactBeat) return;
    const r = this.P[who].root.position;
    const f = -sgn;
    const dx = p.x - r.x, dz = p.z - (r.z + f * 0.2);
    const d = Math.hypot(dx, dz);
    const m = this.modsOf(who);
    const maxDiveReach = DIVE.reach * m.reachMul;
    if (d < REACH * 0.9 || d > maxDiveReach) return;

    const vx = who === 'me' ? this.mv.x : (this.ais[who]?.vx || 0);
    const vz = who === 'me' ? this.mv.z : (this.ais[who]?.vz || 0);
    const sp = Math.hypot(vx, vz);
    if (sp < DIVE.minSpeed) return;
    if ((vx * dx + vz * dz) / (sp * d) < DIVE.aim) return;

    const ux = dx / d, uz = dz / d;
    const world = Math.atan2(-ux, -uz);
    let yaw = world - this.P[who].root.rotation.y;
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    this.dive[who] = { t: 0, ux, uz, yaw };
    this.stamina[who] = Math.max(0, this.stamina[who] - STAM.dive * m.staminaDrain);
    sfx('dive', this.settings, { x: r.x, z: r.z });
    sfx('ooh', this.settings, { power: 0.7 });
  }

  tickDive(who, dt) {
    const dv = this.dive[who];
    dv.t += dt;
    const r = this.P[who].root.position;
    const m = this.modsOf(who);
    const lim = this.limits();
    const rec = Math.min(1.65, Math.max(0.35, Number.isFinite(m.diveRecover) ? m.diveRecover : 1));
    const slideSpeed = DIVE.speed * Math.sqrt(Math.max(0.4, m.moveSpeed || 1));
    const down = DIVE.down * rec;
    const total = Math.max(down + 0.12, DIVE.total * rec);
    if (dv.t < DIVE.slide) {
      const v = slideSpeed * (1 - dv.t / DIVE.slide);
      r.x = THREE.MathUtils.clamp(r.x + dv.ux * v * dt, -lim.x, lim.x);
      const z = r.z + dv.uz * v * dt;
      r.z = sideSign(who) > 0
        ? THREE.MathUtils.clamp(z, lim.zMin, lim.zMax)
        : THREE.MathUtils.clamp(z, -lim.zMax, -lim.zMin);
    }
    let k;
    if (dv.t < 0.12) k = dv.t / 0.12;
    else if (dv.t < down) k = 1;
    else k = 1 - (dv.t - down) / (total - down);
    this.P[who].setDive(Math.max(0, Number.isFinite(k) ? k : 0), dv.yaw);
    if (!Number.isFinite(dv.t) || dv.t >= total) { this.dive[who] = null; this.P[who].setDive(0); }
  }

  recoverIfCorrupted() {
    for (const k of this.actors || ['me', 'cpu']) {
      const p = this.P[k]?.root?.position;
      if (p) {
        if (!Number.isFinite(p.x)) p.x = 0;
        if (!Number.isFinite(p.y)) p.y = 0;
        if (!Number.isFinite(p.z)) p.z = sideSign(k) * 3.8;
      }
      if (!Number.isFinite(this.stamina?.[k])) this.stamina[k] = 100;
      if (this.dive?.[k] && !Number.isFinite(this.dive[k].t)) {
        this.dive[k] = null;
        this.P[k]?.setDive(0);
      }
    }
    if (!Number.isFinite(this.mv.x)) this.mv.x = 0;
    if (!Number.isFinite(this.mv.z)) this.mv.z = 0;
  }

  opponentPositionsFor(who) {
    return this.teamMembers(otherTeam(teamOf(who))).map((o) => this.P[o].root.position);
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
      const s = this.ais[who].chooseShot(this.pos, this.opponentPositionsFor(who), this.pos.y);
      res = executeShot({
        ...s, from: this.pos.clone(), quality: 'good',
        staminaFactor: 0.85 * m.shotPower, errorMul: m.errorMul, netMarginMul: m.netMarginMul,
      });
    }
    this.launch(who, res, 'good', true);
    for (const st of this.skillSlots[who] || []) {
      if (st?.card?.id === 'acrobat') {
        this.addStamina(who, st.card.diveHeal);
        st.buffTimer = st.card.diveDuration;
        this.recomputeActorMods(who);
        this.updateSkillHud(who);
      }
    }
    this.popup(t('魚躍救球！'), this.pos.clone().setY(this.pos.y + 0.9), teamOf(who) === 'me' ? 'q-dive' : 'q-cpu');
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
    if (this.state !== 'rally' || teamOf(this.lastHitter) === 'me' || this.dive.me) return;
    this.touchSwing = { ...s, t: 0 };
    if (this.touchPreview) { this.touchPreview.released = true; this.touchPreview.t = 0; }
    if (this.reachable('me')) { this.hitTouch(); return; }
    this.P.me.setWindup(true, this.swingKind());
  }

  swipeTargetX(sw, type) {
    const ra = this.rallyAim();
    const maxX = type === 'net' ? (this.doubles ? 2.55 : 2.15) : ra.maxX;
    if (sw.ux === undefined) return THREE.MathUtils.clamp(sw.sx * maxX, -maxX, maxX);
    this._swFrom ??= new THREE.Vector3();
    this._swHs ??= new THREE.Vector3();
    this._swFwd ??= new THREE.Vector3();
    this._swHit ??= new THREE.Vector3();
    const from = this._swFrom.set(sw.fromX ?? this.pos.x, 0, sw.fromZ ?? this.pos.z);
    const hs = this._swHs.copy(from).project(this.camera);
    const W = window.innerWidth, H = window.innerHeight;
    const fwd = this._swFwd.set(from.x, 0, from.z - 1).project(this.camera);
    let s0x = (fwd.x - hs.x) * W / 2, s0y = -(fwd.y - hs.y) * H / 2;
    const s0l = Math.hypot(s0x, s0y) || 1; s0x /= s0l; s0y /= s0l;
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
    return THREE.MathUtils.clamp(x, -maxX, maxX);
  }

  touchPlan(sw, rel, hitterZ, y, jumping = false) {
    const ra = this.rallyAim();
    const pick = touchShot(sw, rel, hitterZ, y, jumping);
    pick.target.z = THREE.MathUtils.clamp(pick.target.z, ra.minZ, ra.maxZ);
    pick.depth = -pick.target.z;
    pick.target.x = this.swipeTargetX({ ...sw, depth: pick.depth }, pick.type);
    return pick;
  }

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
    if (this.state !== 'rally' || teamOf(this.lastHitter) === 'me') { this.touchPreview = null; return; }
    const plan = this.auto.plan;
    const y = plan ? plan.y : this.pos.y;
    const hz = plan ? plan.z + 0.2 : this.P.me.root.position.z;
    const pick = this.touchPlan(plan ? { ...s, fromX: plan.x, fromZ: plan.z } : s, y, hz, y, this.jump.me.y > 0.15);
    let tgt = pick.target;
    if (plan && ['smash', 'halfSmash', 'jumpSmash', 'drive'].includes(pick.type)) {
      const sol = executeShot({
        ...pick, from: new THREE.Vector3(plan.x, plan.y, plan.z), charge: s.power,
        quality: 'perfect', extraError: -QUALITY.perfect.error,
      });
      if (sol.ok) tgt = sol.landing;
    }
    this.touchPreview = { x: tgt.x, z: tgt.z, ok: isIn(tgt.x, tgt.z, -1, this.doubles), t: 0 };
  }

  serveTouchTarget(s) {
    const b = this.serveBox();
    const cx = (b.minX + b.maxX) / 2, half = (b.maxX - b.minX) / 2;
    const x = THREE.MathUtils.clamp(cx + s.sx * half, b.minX + 0.2, b.maxX - 0.2);
    const highZ = this.doubles
      ? -(4.8 + Math.min(1, s.m) * 0.9)     // 雙打後發球線 5.94m 以內
      : -(5.3 + Math.min(1, s.m) * 1.0);
    const z = s.dir === 'up' ? highZ : -(2.15 + Math.min(1, s.m) * 0.45);
    return { x, z };
  }

  hitTouch() {
    const sw = this.touchSwing;
    this.touchSwing = null;
    const rel = this.pos.y - this.jump.me.y;
    const hitterZ = this.P.me.root.position.z;
    const jumping = this.jump.me.y > 0.15;
    const pick = this.touchPlan(sw, rel, hitterZ, this.pos.y, jumping);
    const quality = sw.t < 0.4 * this.pMods.timingMul ? 'perfect' : sw.t < 0.9 * this.pMods.timingMul ? 'good' : 'early';
    this.P.me.setWindup(false);
    this.P.me.strike(rel >= 1.45 ? 'over' : 'under');
    const fx = staminaEffect(this.stamina.me);
    this.stamina.me = Math.max(0, this.stamina.me - (STAM.hit[pick.type] ?? 2) * this.pMods.staminaDrain);
    const soft = pick.type === 'drop' || pick.type === 'block' || pick.type === 'net';
    let res, mult = 1;
    for (let i = 0; i < 6; i++) {
      res = executeShot({
        ...pick, from: this.pos.clone(), charge: sw.power, quality,
        staminaFactor: fx.power * this.pMods.shotPower * mult, extraError: fx.error,
        errorMul: this.pMods.errorMul, netMarginMul: this.pMods.netMarginMul,
      });
      if (!soft || Math.abs(res.landing.z) >= Math.abs(pick.target.z) - 0.5) break;
      mult *= 1.12;
    }
    this.launch('me', res, quality);
  }

  // ---------- 發球 ----------
  serve(who, type, charge, aiShot) {
    const srv = this.P[who].root.position;
    let target;
    if (aiShot) target = aiShot.target;
    else target = { x: this.rawAim.x, y: 0, z: this.rawAim.z };
    const res = executeShot({ type, from: this.pos.clone(), target, charge, quality: 'perfect', extraError: aiShot?.extraError ?? 0 });
    this.serveFromX = srv.x;
    this.serveLaunch = true;
    this.launch(who, res);
    this.serveLaunch = false;
    this.isServe = true;
    this.state = 'rally';
    this.message(null);
  }

  // ---------- 擊球判定 ----------
  reachable(who) {
    if (this.lastHitter && teamOf(this.lastHitter) === teamOf(who)) return false;
    if (this.isServe && who !== this.receiver) return false;
    const r = this.P[who].root.position;
    const dv = this.dive[who];
    const rMul = this.modsOf(who).reachMul;
    const sgn = sideSign(who);
    if (dv) {
      if (dv.t > DIVE.hitWindow) return false;
      const cx = r.x + dv.ux * 0.45, cz = r.z + dv.uz * 0.45;
      const side = sgn * this.pos.z > 0.05;
      return side && Math.hypot(this.pos.x - cx, this.pos.z - cz) < 1.05 * rMul && this.pos.y > 0.02 && this.pos.y < 1.0;
    }
    const f = -sgn;
    const dx = this.pos.x - r.x;
    const dz = this.pos.z - (r.z + f * 0.2);
    const side = sgn * this.pos.z > 0.05;
    const reach = (REACH + (this.pos.y < 1.0 ? LUNGE : 0)) * rMul;
    return side && Math.hypot(dx, dz) < reach && this.pos.y > 0.06 && this.pos.y < REACH_TOP + this.jump[who].y;
  }

  zoneLevel() {
    if (this.state !== 'rally' || !this.flight || teamOf(this.lastHitter) === 'me') return 0;
    if (this.isServe && this.receiver !== 'me') return 0;
    if (this.reachable('me')) return 2;
    const r = this.P.me.root.position;
    return this.vel.z > 0 && this.pos.z > -1 && Math.hypot(this.pos.x - r.x, this.pos.z - r.z) < 2.4 ? 1 : 0;
  }

  executeAiHit(who) {
    const ai = this.ais[who];
    const m = this.modsOf(who);
    const rel = this.pos.y - this.jump[who].y;
    const s = ai.chooseShot(this.pos, this.opponentPositionsFor(who), rel, this.jump[who].y > 0.15);
    this.P[who].strike(rel >= 1.45 ? 'over' : 'under');
    const fx = staminaEffect(this.stamina[who]);
    this.stamina[who] = Math.max(0, this.stamina[who] - (STAM.hit[s.type] ?? 2) * m.staminaDrain);
    const res = executeShot({
      ...s, from: this.pos.clone(),
      staminaFactor: fx.power * m.shotPower,
      extraError: (s.extraError ?? 0) + fx.error,
      errorMul: m.errorMul,
      netMarginMul: m.netMarginMul,
    });
    this.launch(who, res, s.quality);
  }

  checkHits(dt) {
    for (const who of this.actors) {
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
      const off = sw.lateBy > 0 ? sw.lateBy : -sw.t;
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
      const fx = staminaEffect(this.stamina.me);
      this.stamina.me = Math.max(0, this.stamina.me - (STAM.hit[pick.type] ?? 2) * this.pMods.staminaDrain);
      const res = executeShot({
        ...pick, from: this.pos.clone(), charge: this.swing.charge, quality,
        staminaFactor: fx.power * this.pMods.shotPower, extraError: fx.error,
        errorMul: this.pMods.errorMul, netMarginMul: this.pMods.netMarginMul,
      });
      this.swing = null;
      this.launch('me', res, quality);
      return;
    }

    // AI 隊友擊球（玩家優先：球不在玩家擊球範圍、且輪到隊友負責或緊急低球救球才出手）
    if (this.doubles && this.ais.mate) {
      this.ais.mate.tryLateWhiff(this.pos);
      if (this.reachable('mate') && this.ais.mate.wantsToHit(this.pos.y)) {
        const meDist = Math.hypot(this.pos.x - this.P.me.root.position.x, this.pos.z - this.P.me.root.position.z);
        const emergency = !meIn && this.pos.y < 0.72 && meDist > 1.35;
        if (this.blueClaimer === 'mate' || emergency) {
          this.executeAiHit('mate');
          return;
        }
      }
    }

    // 對手 AI 擊球
    const cpuList = this.doubles
      ? [this.redClaimer, partnerOf(this.redClaimer)]
      : ['cpu'];
    for (const cWho of cpuList) {
      const ai = this.ais[cWho];
      if (!ai) continue;
      ai.tryLateWhiff(this.pos);
      if (!this.reachable(cWho) || !ai.wantsToHit(this.pos.y)) continue;
      if (!this.doubles || cWho === this.redClaimer || this.pos.y < 0.85) {
        this.executeAiHit(cWho);
        return;
      }
    }
  }

  launch(who, res, quality, isDive = false) {
    this.vel.set(res.vel.x, res.vel.y, res.vel.z);
    this.flight = true;
    this.flightTime = 0;
    this.lastHitter = who;
    this.isServe = false;
    this.netHit = false;
    this.remoteLandGrace = 0;
    this.rally++;
    this.prevShotType = this.lastShotType || '';
    this.lastShotType = res.type || '';

    const myTeam = teamOf(who);
    const oppTeam = otherTeam(myTeam);

    // 攻防隊形判定：下壓／搶網球 → 我方進攻（前後）、對方防守（左右）；高遠／挑高 → 反之
    const attackingShot = ['smash', 'jumpSmash', 'halfSmash', 'drop', 'net', 'drive', 'block', 'serveShort'].includes(res.type);
    this.formationAttack[myTeam] = attackingShot;
    this.formationAttack[oppTeam] = !attackingShot;

    const thunderHit = !this.serveLaunch && this.hasSkillOn(who, 'thunder');
    const power = res.power || thunderHit;

    // 線上對戰第一時間送出擊球封包（排在音效與特效前，減少本機微延遲；含房主控制的補位電腦）
    if (this.online && (who === 'me' || this.netBotActors.includes(who))) {
      const f = this.netFlip;
      const shotPacket = {
        t: 'shot',
        actorSeat: this.netActorToSeat?.[who] || this.online.mySeat,
        seq: ++this.netHitSeq,
        pointSeq: this.netPointSeq,
        isServe: !!this.serveLaunch,
        serveFromX: +((this.serveFromX || 0) * f).toFixed(3),
        pos: [+(this.pos.x * f).toFixed(3), +this.pos.y.toFixed(3), +(this.pos.z * f).toFixed(3)],
        vel: [+(this.vel.x * f).toFixed(3), +this.vel.y.toFixed(3), +(this.vel.z * f).toFixed(3)],
        type: res.type,
        name: res.name,
        quality: quality || '',
        power: !!power,
        thunderHit: !!thunderHit,
        landing: res.landing ? [+(res.landing.x * f).toFixed(3), +(res.landing.z * f).toFixed(3)] : null,
        time: +(res.time || 0).toFixed(3),
        speed: +(res.speed || 20).toFixed(1),
        rally: this.rally,
        hitKind: this.serveLaunch ? 'under' : (this.pos.y - this.jump[who].y >= 1.45 ? 'over' : 'under'),
        isDive: !!isDive,
      };
      this.netLastSentShot = shotPacket;
      this.online.room.sendEvent(shotPacket);
    }

    this.freeze = thunderHit ? 0.095 : power ? 0.08 : quality === 'perfect' ? 0.05 : 0.02;
    this.rig.shake = thunderHit ? 0.16 : power ? 0.1 : 0;   // 只有重殺輕震一下，一般擊球不晃
    this.fx.setTrailColor(thunderHit ? '#ffe03b' : power ? '#ff6a4d' : quality === 'perfect' ? '#ffd84a' : '#ffffff');
    sfx('hit', this.settings, { type: res.type, quality, x: this.pos.x, z: this.pos.z, speed: res.speed || 20 });

    const mirageHide = myTeam === 'cpu' && (this.hasTeamSkillOn('cpu', 'mirage') || this.hasTeamSkillOn('cpu', 'eclipse'));
    const showLanding = myTeam === 'cpu' && this.settings.landingMarker && !mirageHide;
    this.fx.setLanding(showLanding ? res.landing : null);
    this.landingTime = showLanding ? res.time : 0;
    this.landingPoint = myTeam === 'cpu' ? res.landing : null;

    if (who === 'me') {
      if (quality) this.popup(QUALITY[quality].label, this.pos, `q-${quality}`, t(res.name));
      else this.popup(t(res.name), this.pos, 'q-good');
    } else if (who === 'mate') {
      this.popup(t(res.name), this.pos, 'q-good');
    } else {
      this.popup(t(res.name), this.pos, 'q-cpu');
    }
    this.skillFx.onHit(this, who, res.type);
    this.onSkillHit(who, quality, res.type, !!this.serveLaunch);
    this.onSkillRally(who, res.type, !!this.serveLaunch);

    // 己方 AI 停止追球；準備接球方分配負責接球的人（球權分配）
    for (const a of this.teamMembers(myTeam)) {
      if (a === 'me') this.auto.onSelfHit();
      else this.ais[a]?.onSelfHit();
    }

    this.dispatchIncomingToAIs(oppTeam, res.type, res.landing, !!this.serveLaunch, quality);
  }

  dispatchIncomingToAIs(oppTeam, resType, landing, isServe, quality, netLag = 0) {
    const landPt = landing || (this.flight ? predict(this.pos, this.vel, { dt: 1 / 100 }).pos : null);
    if (!landPt) return;
    const lx = landPt.x, lz = landPt.z;
    if (oppTeam === 'cpu') {
      this.redLanding = landPt;
      if (!this.doubles) {
        this.redClaimer = 'cpu';
        if (this.ais.cpu) {
          this.ais.cpu.onOpponentHit(this.pos, this.vel, resType, { landing: landPt, box: this.judgeBox('cpu', isServe), serve: isServe, chase: true, quality, netLag });
          this.aiDiveOK.cpu = !this.ais.cpu.leave && !this.ais.cpu.reactBeat && Math.random() < 0.1 + this.ais.cpu.d.read * 0.88;
        }
      } else {
        if (isServe) {
          this.redClaimer = this.receiver;
        } else {
          const p1 = this.P.cpu.root.position;
          const p2 = this.P.cpu2.root.position;
          const d1 = Math.hypot(lx - p1.x, lz - p1.z);
          const d2 = Math.hypot(lx - p2.x, lz - p2.z);
          const sideBySide = Math.abs(p1.x - p2.x) >= 1.0 && Math.abs(p1.z - p2.z) < 1.5;
          const frontBack = Math.abs(p1.z - p2.z) >= 1.5;
          if (sideBySide) {
            this.redClaimer = Math.abs(lx - p1.x) <= Math.abs(lx - p2.x) ? 'cpu' : 'cpu2';
          } else if (frontBack) {
            const midZ = (p1.z + p2.z) * 0.5;
            const c1Front = p1.z > p2.z; // 紅隊在 z < 0，較靠近 0 代表前排
            if (c1Front) this.redClaimer = lz >= midZ - 0.25 ? 'cpu' : 'cpu2';
            else this.redClaimer = lz <= midZ + 0.25 ? 'cpu' : 'cpu2';
          } else {
            this.redClaimer = d1 <= d2 ? 'cpu' : 'cpu2';
          }
        }
        const jBox = this.judgeBox('cpu', isServe);
        for (const cWho of ['cpu', 'cpu2']) {
          if (!this.ais[cWho]) continue;
          const chase = cWho === this.redClaimer;
          this.ais[cWho].onOpponentHit(this.pos, this.vel, resType, { landing: landPt, box: jBox, serve: isServe, chase, quality, netLag });
          this.aiDiveOK[cWho] = chase && !this.ais[cWho].leave && !this.ais[cWho].reactBeat && Math.random() < 0.1 + this.ais[cWho].d.read * 0.88;
        }
      }
    } else {
      if (!this.doubles) {
        this.blueClaimer = 'me';
      } else {
        if (isServe) {
          this.blueClaimer = this.receiver;
        } else {
          const meP = this.P.me.root.position;
          const mateP = this.P.mate.root.position;
          const dMe = Math.hypot(lx - meP.x, lz - meP.z);
          const dMate = Math.hypot(lx - mateP.x, lz - mateP.z);
          const sideBySide = Math.abs(meP.x - mateP.x) >= 1.0 && Math.abs(meP.z - mateP.z) < 1.5;
          const frontBack = Math.abs(meP.z - mateP.z) >= 1.5;
          if (sideBySide) {
            const dxMe = Math.abs(lx - meP.x);
            const dxMate = Math.abs(lx - mateP.x);
            this.blueClaimer = dxMate + 0.15 < dxMe ? 'mate' : 'me';
          } else if (frontBack) {
            const midZ = (meP.z + mateP.z) * 0.5;
            const mateFront = mateP.z < meP.z;
            if (mateFront) this.blueClaimer = lz <= midZ + 0.3 ? 'mate' : 'me';
            else this.blueClaimer = lz >= midZ - 0.15 ? 'mate' : 'me';
          } else {
            this.blueClaimer = (dMe <= dMate + 0.35 || (dMe < 1.35 && dMe <= dMate + 0.65)) ? 'me' : 'mate';
          }
        }
        if (this.ais.mate) {
          const mateChase = this.blueClaimer === 'mate';
          this.ais.mate.onOpponentHit(this.pos, this.vel, resType, {
            landing: landPt, box: this.judgeBox('me', isServe), serve: isServe, chase: mateChase, quality, netLag,
          });
          this.aiDiveOK.mate = mateChase && !this.ais.mate.leave && !this.ais.mate.reactBeat && Math.random() < 0.12 + this.ais.mate.d.read * 0.85;
        }
      }
      if (this.touchMode) {
        const fx = staminaEffect(this.stamina.me);
        const chronoSlow = this.shuttleTimeScale();
        this.autoJump = 'pending';
        this.auto.onIncoming(this.pos, this.vel, {
          walk: WALK * this.pMods.moveSpeed * fx.move,
          sprint: SPRINT * this.pMods.moveSpeed * fx.move,
          accel: MOVE_ACCEL * this.pMods.moveAccel,
          delay: this.pMods.autoDelay,
          reach: REACH * this.pMods.reachMul,
          stamina: this.stamina.me,
          exhausted: this.exhausted.me,
          vx: this.mv.x,
          vz: this.mv.z,
          timeScale: chronoSlow,
          limits: this.limits(),
          chase: !this.doubles || this.blueClaimer === 'me',
        });
      }
    }
  }

  // ---------- 羽球飛行 ----------
  tickShuttle(dt) {
    this.prev.copy(this.pos);
    const chronoSlow = this.shuttleTimeScale();
    step(this.pos, this.vel, dt * chronoSlow);
    this.flightTime += dt * chronoSlow;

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
      const f = this.prev.y > this.pos.y ? (this.prev.y - CORK_R) / (this.prev.y - this.pos.y) : 1;
      this.pos.x = this.prev.x + (this.pos.x - this.prev.x) * f;
      this.pos.z = this.prev.z + (this.pos.z - this.prev.z) * f;
      this.pos.y = CORK_R;
      this.flight = false;
      this.vel.set(this.vel.x, -0.01, this.vel.z);
      const landTeam = this.pos.z > 0 ? 'me' : 'cpu';
      const netSelfFault = this.netHit && (this.lastHitter === 'me' || this.netBotActors.includes(this.lastHitter));
      const waitRemote = this.state === 'rally' && this.online && !netSelfFault && !this.isOnlineTeamReporter(landTeam);
      if (waitRemote) {
        // 防守端權威：由落點所屬半場的負責人即時回報漏球得分或送來極限救球封包；
        // 僅留寬裕的斷包保險時間，徹底避免高延遲時把極限挑球誤判成落地得分
        const rttSec = (this.online.room.rtt || 140) / 1000;
        this.remoteLandGrace = Math.max(1.2, Math.min(2.6, rttSec * 2.5 + 0.85));
      } else {
        sfx('land', this.settings, { x: this.pos.x, z: this.pos.z });
        const hw = this.doubles ? COURT.halfWidthDoubles : COURT.halfWidthSingles;
        const nearLine = Math.min(Math.abs(Math.abs(this.pos.x) - hw), Math.abs(Math.abs(this.pos.z) - COURT.halfLength));
        if (this.state === 'rally' && !this.netHit && nearLine < 0.25) sfx('ooh', this.settings, { power: 1 });
        if (this.state === 'rally') this.resolvePoint();
      }
    } else if (this.flightTime > 10) {
      this.flight = false;
      this.resolvePoint();
    }
  }

  // ---------- 得分與 BWF 雙打輪發換邊 ----------
  resolvePoint() {
    const { x, z } = this.pos;
    const ownerTeam = z > 0 ? 'me' : 'cpu';
    const hitterTeam = teamOf(this.lastHitter);
    const inCourt = isIn(x, z, ownerTeam === 'me' ? 1 : -1, this.doubles);
    let winner, reason;

    if (this.isServe) {
      const srvX = this.serveFromX ?? this.P[this.lastHitter].root.position.x;
      const longLine = this.doubles ? COURT.longServiceDoubles : COURT.halfLength;
      const box = ownerTeam !== hitterTeam && inCourt
        && Math.abs(z) >= COURT.shortService - IN_TOL
        && Math.abs(z) <= longLine + IN_TOL
        && -Math.sign(srvX) * x >= -IN_TOL;
      if (box) { winner = hitterTeam; reason = '發球得分'; }
      else { winner = otherTeam(hitterTeam); reason = this.netHit ? '發球掛網' : '發球失誤'; }
    } else if (this.netHit) {
      winner = otherTeam(hitterTeam); reason = '掛網';
    } else if (inCourt) {
      winner = otherTeam(ownerTeam); reason = ownerTeam === 'me' ? '界內' : '得分！';
    } else {
      winner = otherTeam(hitterTeam); reason = '出界';
    }

    this.score[winner]++;
    if (this.arena && this.arenaLives) {
      const loser = otherTeam(winner);
      this.arenaLives[loser] = Math.max(0, this.arenaLives[loser] - 1);
    }
    if (!this.doubles) {
      this.server = winner;
    } else {
      const prevSrvTeam = teamOf(this.server);
      if (winner === prevSrvTeam) {
        // 原發球方得分：發球方兩人左右換邊，由同一人繼續發球
        const [a, b] = this.teamMembers(winner);
        this.courtSide[a] *= -1;
        this.courtSide[b] *= -1;
      } else {
        // 換發球權：雙方皆不換邊，由得分方對應奇偶數站位區的人發球
        const wantX = (this.score[winner] % 2 === 0 ? 1 : -1) * (winner === 'me' ? 1 : -1);
        this.server = this.teamMembers(winner).find((p) => this.courtSide[p] === wantX) || this.teamMembers(winner)[0];
      }
    }

    this.state = 'pointEnd';
    // 線上模式讓接發球端略早 0.2s 歸位，避免發球方秒發時接球方還在死球畫面
    const localServesNext = this.server === 'me' || this.netBotActors.includes(this.server);
    this.endTimer = this.online ? (localServesNext ? 2.15 : 1.92) : 2.0;
    this.remoteLandGrace = 0;
    this.swing = null;
    this.fx.setLanding(null);
    this.landingTime = 0;
    this.updateScoreHud(this.arena ? otherTeam(winner) : winner);
    if (this.arena) this.updateArenaBar();
    this.onSkillPointEnd(winner, this.isServe && reason === '發球得分');
    for (const a of this.actors) {
      this.recomputeActorMods(a);
      this.updateSkillHud(a);
    }
    sfx(winner === 'me' ? 'point' : 'lose', this.settings, { power: Math.min(1, 0.35 + this.rally / 14) });
    this.message(t(reason), '', winner === 'me' ? 'good' : 'bad');

    if (this.arena && this.arenaLives && (this.arenaLives.cpu <= 0 || this.arenaLives.me <= 0)) {
      const won = this.arenaLives.cpu <= 0;
      const cb = this.arena.onBattleEnd;
      const summary = {
        won,
        remainingLives: this.arenaLives.me,
        myPoints: this.score.me,
        oppPoints: this.score.cpu,
      };
      this.state = 'matchOver';
      this.active = false;
      this.flight = false;
      this.mv.x = this.mv.z = 0;
      this.speeds = { me: 0, mate: 0, cpu: 0, cpu2: 0 };
      this.shuttle.setPose(this.pos, this.vel, 0);
      this.input.enabled = false;
      this.input.setRelative(false);
      this.message(won ? t('過關！') : t('命數歸零'), t(reason), won ? 'good' : 'bad');
      clearTimeout(this._arenaEndTimer);
      this._arenaEndCb = () => cb?.(summary);
      this._arenaEndTimer = setTimeout(() => this.flushArenaEnd(), 1050);
      return;
    }

    if (this.online) {
      const matchOver = this.isOnlineMatchOver();
      const myBlue = this.netFlip === 1;
      const winnerTeam = (winner === 'me') === myBlue ? 'blue' : 'red';
      const scoreBlue = myBlue ? this.score.me : this.score.cpu;
      const scoreRed = myBlue ? this.score.cpu : this.score.me;
      const serverSeat = this.netActorToSeat?.[this.server] || (winnerTeam === 'blue' ? 'p1' : 'p2');
      let canonSides = null;
      if (this.doubles && this.netSeatToActor) {
        canonSides = {};
        for (const [s, a] of Object.entries(this.netSeatToActor)) {
          canonSides[s] = (this.courtSide[a] || 1) * this.netFlip;
        }
      }
      this.online.room.sendEvent({
        t: 'point',
        seq: ++this.netPointSeq,
        rally: this.rally,
        winnerTeam,
        scoreBlue,
        scoreRed,
        serverSeat,
        courtSide: canonSides,
        reason,
        matchOver,
      });
      if (matchOver) this.finishOnlineMatch(reason);
    }
  }

  // ---------- 線上 1v1 / 2v2 同步與勝負結算 ----------
  isOnlineTeamReporter(team) {
    if (!this.online) return true;
    const mySeat = this.online.mySeat || (this.online.isHost ? 'p1' : 'p2');
    const rawSeats = this.online.seats;
    const members = this.teamMembers(team);
    const humanSeats = members
      .map((a) => this.netActorToSeat?.[a])
      .filter((s) => s && !rawSeats?.[s]?.isBot)
      .sort();
    if (team === 'me') {
      return !humanSeats.length || humanSeats[0] === mySeat;
    }
    // 若對手全為電腦補位（如 2v2 雙人合作打電腦），由房主判定對面半場落地
    return humanSeats.length === 0 && !!this.online.isHost;
  }

  isOnlineMatchOver() {
    const lim = this.online?.rules?.scoreLimit || 0;
    if (lim <= 0) return false;
    const cap = lim === 21 ? 30 : 15;
    const hi = Math.max(this.score.me, this.score.cpu);
    const lo = Math.min(this.score.me, this.score.cpu);
    return (hi >= lim && hi - lo >= 2) || hi >= cap;
  }

  finishOnlineMatch(reason = '') {
    if (!this.online) return;
    this.state = 'matchOver';
    this.active = false;
    this.skillFx.reset();
    this.flight = false;
    this.mv.x = this.mv.z = 0;
    this.speeds = { me: 0, mate: 0, cpu: 0, cpu2: 0 };
    this.shuttle.setPose(this.pos, this.vel, 0);
    this.input.enabled = false;
    this.input.setRelative(false);
    const cb = this.online.onMatchOver;
    const summary = {
      myScore: this.score.me,
      oppScore: this.score.cpu,
      won: this.score.me > this.score.cpu,
      reason: this.score.me > this.score.cpu ? tf('恭喜獲勝！（{why}）', { why: t(reason) }) : tf('對手獲勝（{why}）', { why: t(reason) }),
    };
    clearTimeout(this._onlineEndTimer);
    this._onlineEndTimer = setTimeout(() => cb?.(summary), 900);
  }

  sendLocalPose(dt) {
    this.netPoseTick += dt;
    if (this.netPoseTick < 1 / 30) return;
    this.netPoseTick = 0;
    const f = this.netFlip;
    const sendActors = ['me', ...this.netBotActors];
    for (const who of sendActors) {
      const r = this.P[who].root.position;
      const dv = this.dive[who];
      let diveK = 0, diveYaw = 0;
      if (dv) {
        const m = this.modsOf(who);
        const down = DIVE.down * m.diveRecover;
        const total = DIVE.total * m.diveRecover;
        diveK = dv.t < 0.12 ? dv.t / 0.12 : dv.t < down ? 1 : Math.max(0, 1 - (dv.t - down) / (total - down));
        diveYaw = dv.yaw;
      }
      const vx = who === 'me' ? this.mv.x : (this.ais[who]?.vx || 0);
      const vz = who === 'me' ? this.mv.z : (this.ais[who]?.vz || 0);
      this.online.room.sendPose({
        seat: this.netActorToSeat?.[who] || this.online.mySeat,
        x: +(r.x * f).toFixed(3),
        z: +(r.z * f).toFixed(3),
        vx: +(vx * f).toFixed(2),
        vz: +(vz * f).toFixed(2),
        jy: +this.jump[who].y.toFixed(3),
        stam: Math.round(this.stamina[who]),
        ex: this.exhausted[who] ? 1 : 0,
        wind: who === 'me' && this.charging ? 1 : 0,
        wk: who === 'me' && this.swingKind() === 'over' ? 1 : 0,
        dk: +diveK.toFixed(2),
        dy: +diveYaw.toFixed(2),
      });
    }
  }

  onNetPose(p, fallbackSeat = '') {
    if (!this.online || !this.remotePoses || !p) return;
    const f = this.netFlip;
    let seat = fallbackSeat;
    if (Array.isArray(p)) {
      const hasSeat = p.length >= 10;
      if (hasSeat && p[0]) seat = p[0];
      const off = hasSeat ? 1 : 0;
      const actor = this.netSeatToActor?.[seat] || (this.doubles ? null : 'cpu');
      const rp = actor ? this.remotePoses[actor] : null;
      if (!rp) return;
      const flags = p[off + 6] || 0;
      rp.x = (Number(p[off]) || 0) * f;
      rp.z = (Number(p[off + 1]) || 0) * f;
      rp.vx = (Number(p[off + 2]) || 0) * f;
      rp.vz = (Number(p[off + 3]) || 0) * f;
      rp.jy = Math.max(0, Number(p[off + 4]) || 0);
      rp.stam = THREE.MathUtils.clamp(Number(p[off + 5]) || 0, 0, 100);
      rp.ex = !!(flags & 1);
      rp.wind = !!(flags & 2);
      rp.windKind = (flags & 4) ? 'over' : 'under';
      rp.diveK = Number(p[off + 7]) || 0;
      rp.diveYaw = Number(p[off + 8]) || 0;
      rp.has = true;
    } else {
      if (p.seat) seat = p.seat;
      const actor = this.netSeatToActor?.[seat] || (this.doubles ? null : 'cpu');
      const rp = actor ? this.remotePoses[actor] : null;
      if (!rp) return;
      rp.x = (Number(p.x) || 0) * f;
      rp.z = (Number(p.z) || 0) * f;
      rp.vx = (Number(p.vx) || 0) * f;
      rp.vz = (Number(p.vz) || 0) * f;
      rp.jy = Math.max(0, Number(p.jy) || 0);
      rp.stam = THREE.MathUtils.clamp(Number(p.stam) || 0, 0, 100);
      rp.ex = !!p.ex;
      rp.wind = !!p.wind;
      rp.windKind = p.wk ? 'over' : 'under';
      rp.diveK = Number(p.dk) || 0;
      rp.diveYaw = Number(p.dy) || 0;
      rp.has = true;
    }
  }

  tickRemoteActors(dt) {
    if (!this.remotePoses) return;
    const lim = this.limits();
    const lead = Math.min(0.085, Math.max(0.022, ((this.online?.room?.rtt || 0) / 2000) * 0.45));
    const kPos = 1 - Math.exp(-20 * dt);
    const kJump = 1 - Math.exp(-24 * dt);
    for (const who of this.netRemoteActors) {
      const rp = this.remotePoses[who];
      if (!rp || !rp.has) continue;
      const pos = this.P[who].root.position;
      const sgn = sideSign(who);
      const tx = THREE.MathUtils.clamp(rp.x + rp.vx * lead, -lim.x, lim.x);
      const tz = sgn > 0
        ? THREE.MathUtils.clamp(rp.z + rp.vz * lead, lim.zMin, lim.zMax)
        : THREE.MathUtils.clamp(rp.z + rp.vz * lead, -lim.zMax, -lim.zMin);
      pos.x += (tx - pos.x) * kPos;
      pos.z += (tz - pos.z) * kPos;
      this.jump[who].y += (rp.jy - this.jump[who].y) * kJump;
      this.stamina[who] = rp.stam;
      this.exhausted[who] = rp.ex;
      this.speeds[who] = Math.hypot(rp.vx, rp.vz);
      this.P[who].setWindup(rp.wind, rp.windKind);
      this.P[who].setDive(rp.diveK, rp.diveYaw);
    }
  }

  onNetEvent(msg) {
    if (!this.online || !msg || !msg.t) return;
    if (msg.t === 'shot') {
      if (msg.pointSeq !== undefined && msg.pointSeq < this.netPointSeq) return;
      const senderKey = msg.actorSeat || msg.from || 'cpu';
      const hitter = this.netSeatToActor?.[senderKey] || 'cpu';
      if (hitter === 'me' || this.netBotActors.includes(hitter)) return;
      if (msg.seq && msg.seq <= (this.netLastRecvSeq[senderKey] || 0)) return;
      if (this.flight && msg.rally !== undefined && msg.rally < this.rally) return;
      if (msg.seq) this.netLastRecvSeq[senderKey] = msg.seq;
      // 若對手／隊友極快發球而我方剛處於死球倒數最後 0.1s，先強制歸位重設站位與每分技能
      if (msg.isServe && this.state === 'pointEnd') this.setupServe();
      this.remoteLandGrace = 0;
      this.netLastSentShot = null;
      const f = this.netFlip;
      // 規範座標轉本機座標 + 適度 RTT 快轉補償
      this.pos.set((msg.pos[0] || 0) * f, msg.pos[1] || 1, (msg.pos[2] || 0) * f);
      this.vel.set((msg.vel[0] || 0) * f, msg.vel[1] || 0, (msg.vel[2] || 0) * f);
      const rttSec = Math.max(0, (this.online.room.rtt || 0) / 1000);
      const lag = Math.min(0.14, rttSec * 0.35);
      const steps = Math.floor(lag / DT);
      const chronoSlow = this.shuttleTimeScale();
      for (let i = 0; i < steps; i++) {
        step(this.pos, this.vel, DT * chronoSlow);
        if (this.pos.y < CORK_R + 0.05) { this.pos.y = CORK_R + 0.05; break; }
      }
      this.flight = true;
      this.flightTime = lag;
      this.lastHitter = hitter;
      this.prevShotType = this.lastShotType || '';
      this.lastShotType = msg.type || '';
      this.isServe = !!msg.isServe;
      this.serveFromX = (msg.serveFromX || 0) * f;
      this.netHit = false;
      this.rally = msg.rally || (this.rally + 1);
      this.state = 'rally';
      this.message(null);

      const hitterTeam = teamOf(hitter);
      const oppTeam = otherTeam(hitterTeam);
      const attackingShot = ['smash', 'jumpSmash', 'halfSmash', 'drop', 'net', 'drive', 'block', 'serveShort'].includes(msg.type);
      this.formationAttack[hitterTeam] = attackingShot;
      this.formationAttack[oppTeam] = !attackingShot;

      this.P[hitter].strike(msg.hitKind || 'over');
      const baseFreeze = msg.thunderHit ? 0.09 : msg.power ? 0.07 : msg.quality === 'perfect' ? 0.04 : 0.015;
      this.freeze = Math.max(0, baseFreeze - rttSec * 0.4);
      this.rig.shake = msg.thunderHit ? 0.16 : msg.power ? 0.1 : 0;
      this.fx.setTrailColor(msg.thunderHit ? '#ffe03b' : msg.power ? '#ff6a4d' : msg.quality === 'perfect' ? '#ffd84a' : '#ffffff');
      sfx('hit', this.settings, { type: msg.type, quality: msg.quality || 'good', x: this.pos.x, z: this.pos.z, speed: msg.speed || 20 });

      const land = msg.landing ? { x: msg.landing[0] * f, y: 0, z: msg.landing[1] * f } : null;
      const mirageHide = hitterTeam === 'cpu' && (this.hasTeamSkillOn('cpu', 'mirage') || this.hasTeamSkillOn('cpu', 'eclipse'));
      const showLanding = hitterTeam === 'cpu' && !!land && this.settings.landingMarker && !mirageHide;
      this.fx.setLanding(showLanding ? land : null);
      this.landingTime = showLanding ? (msg.time || 0) : 0;
      this.landingPoint = hitterTeam === 'cpu' ? land : null;

      const popStyle = hitterTeam === 'me' ? 'q-good' : 'q-cpu';
      if (msg.isDive) this.popup(t('魚躍救球！'), this.pos.clone().setY(this.pos.y + 0.9), popStyle);
      else if (msg.name) this.popup(t(msg.name), this.pos, popStyle);
      this.skillFx.onHit(this, hitter, msg.type || '');
      this.onSkillHit(hitter, msg.quality || undefined, msg.type || '', !!msg.isServe);
      this.onSkillRally(hitter, msg.type || '', !!msg.isServe);

      // 己方擊球（例如雙打隊友擊球）→ 停止我方自動追球；並通知房主控制的 AI（若有）追球
      for (const a of this.teamMembers(hitterTeam)) {
        if (a === 'me') this.auto.onSelfHit();
        else this.ais[a]?.onSelfHit();
      }
      this.dispatchIncomingToAIs(oppTeam, msg.type, land, !!msg.isServe, msg.quality || 'good', lag + rttSec * 0.5);
      return;
    }

    if (msg.t === 'skill') {
      const actor = this.netSeatToActor?.[msg.actorSeat || msg.from] || 'cpu';
      if (actor !== 'me' && !this.netBotActors.includes(actor)) {
        this.tryActivateSkill(actor, msg.slot, true, msg.roll);
      }
      return;
    }

    if (msg.t === 'point') {
      if (msg.rally !== undefined && this.state === 'rally' && this.flight && teamOf(this.lastHitter) === 'me' && this.rally > msg.rally) {
        // 我方已經極限救起並擊出下一拍：忽略過時的落地得分判例，並補送最新擊球封包同步
        if (this.netLastSentShot) this.online.room.sendEvent(this.netLastSentShot);
        return;
      }
      // 若極少數邊界情況同時發出同編號 point：以房主判決為準，確保全體記分板永不分歧
      const hostOverride = !this.online.isHost && msg.seq && msg.seq === this.netPointSeq && msg.from === 'p1';
      if (msg.seq && msg.seq <= this.netPointSeq && !hostOverride) return;
      const wasWaitingLand = this.remoteLandGrace > 0;
      this.netPointSeq = msg.seq || (this.netPointSeq + 1);
      this.remoteLandGrace = 0;
      this.netLastSentShot = null;
      this.flight = false;
      if (wasWaitingLand && !hostOverride) sfx('land', this.settings, { x: this.pos.x, z: this.pos.z });
      const myBlue = this.netFlip === 1;
      if (msg.scoreBlue !== undefined) {
        this.score.me = myBlue ? msg.scoreBlue : msg.scoreRed;
        this.score.cpu = myBlue ? msg.scoreRed : msg.scoreBlue;
      } else {
        this.score.me = msg.scoreOther;
        this.score.cpu = msg.scoreSender;
      }
      const winner = msg.winnerTeam
        ? ((msg.winnerTeam === 'blue') === myBlue ? 'me' : 'cpu')
        : (msg.winnerIsSender ? 'cpu' : 'me');
      if (msg.serverSeat && this.netSeatToActor?.[msg.serverSeat]) {
        this.server = this.netSeatToActor[msg.serverSeat];
      } else {
        this.server = msg.serverIsSender ? 'cpu' : 'me';
      }
      if (this.doubles && msg.courtSide && this.netSeatToActor) {
        for (const [s, val] of Object.entries(msg.courtSide)) {
          const a = this.netSeatToActor[s];
          if (a) this.courtSide[a] = val * this.netFlip;
        }
      }
      const localReason = (msg.reason === '得分！' || msg.reason === '界內')
        ? (winner === 'me' ? '得分！' : '界內')
        : msg.reason;
      this.state = 'pointEnd';
      const localServesNext = this.server === 'me' || this.netBotActors.includes(this.server);
      this.endTimer = localServesNext ? 2.15 : 1.92;
      this.swing = null;
      this.fx.setLanding(null);
      this.landingTime = 0;
      this.updateScoreHud(winner);
      this.onSkillPointEnd(winner, msg.reason === '發球得分');
      for (const a of this.actors) {
        this.recomputeActorMods(a);
        this.updateSkillHud(a);
      }
      if (!hostOverride) {
        sfx(winner === 'me' ? 'point' : 'lose', this.settings, { power: Math.min(1, 0.35 + this.rally / 14) });
      }
      this.message(t(localReason), '', winner === 'me' ? 'good' : 'bad');
      if (msg.matchOver || this.isOnlineMatchOver()) this.finishOnlineMatch(localReason);
    }
  }

  // ---------- HUD ----------
  updateArenaBar() {
    if (!this.arena || !this.arenaLives) return;
    const el = $('#hab-lives');
    if (el) el.textContent = `♥ ${this.arenaLives.me}/${this.arena.maxLives}  vs  ♥ ${this.arenaLives.cpu}`;
    const bar = $('#hud-arena-bar');
    if (bar) bar.classList.toggle('low', this.arenaLives.me <= 3);
  }

  updateScoreHud(flash) {
    const me = $('#hud-score-me'), cpu = $('#hud-score-cpu');
    if (this.arena && this.arenaLives) {
      me.textContent = `♥${this.arenaLives.me}`;
      cpu.textContent = `♥${this.arenaLives.cpu}`;
    } else {
      me.textContent = this.score.me;
      cpu.textContent = this.score.cpu;
    }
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
    // 一律當純文字：線上對手傳來的球路名稱也會顯示在這裡
    const b = document.createElement('b');
    b.textContent = text;
    el.append(b);
    if (sub) {
      const small = document.createElement('small');
      small.textContent = sub;
      el.append(small);
    }
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    $('#popups').appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  cameraFocusZ() {
    const z = this.P.me.root.position.z;
    if (this.state === 'rally' && this.flight && teamOf(this.lastHitter) === 'cpu' && this.landingPoint) {
      return Math.max(z, this.landingPoint.z - 1.1);
    }
    return z;
  }

  updateOffscreen() {
    const el = $('#shuttle-ind');
    if (!this.flight || this.paused) { if (el.classList.contains('show')) el.classList.remove('show'); return; }
    const v = this.tmp.copy(this.pos).project(this.camera);
    const behind = v.z > 1;
    const out = behind || Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.92;
    if (el.classList.contains('show') !== out) el.classList.toggle('show', out);
    if (!out) return;
    let x = behind ? -v.x : v.x, y = behind ? -v.y : v.y;
    const m = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.82, 1);
    x /= m; y /= m;
    const sx = (x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-y * 0.5 + 0.5) * window.innerHeight;
    el.style.transform = `translate(${sx.toFixed(1)}px, ${Math.max(sy, 130).toFixed(1)}px) translate(-50%, -50%)`;
    const ang = Math.atan2(-(behind ? -v.y : v.y), behind ? -v.x : v.x);
    el.querySelector('i').style.transform = `rotate(${ang}rad)`;
    el.querySelector('b').textContent = `${this.pos.y.toFixed(1)} m`;
    el.classList.toggle('coming', teamOf(this.lastHitter) === 'cpu');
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
