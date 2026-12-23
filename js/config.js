// 難度與設定：自由對打電腦與玩家共用同一套 0–150 能力值系統（getPlayerMods）
export const DIFFICULTIES = [
  {
    level: 1, name: '新手', en: 'ROOKIE', color: '#4cd964',
    desc: '電腦反應慢、跑位保守、幾乎不殺球。適合第一次熟悉操作。',
    stats: { 耐力: 20, 反應: 15, 速度: 18, 力量: 8, 控制: 20 },
    cpuStats: { stamina: 20, react: 15, speed: 18, power: 8, aim: 20 },
  },
  {
    level: 2, name: '業餘', en: 'AMATEUR', color: '#a3d838',
    desc: '會打基本的長球與吊球，偶爾殺球，失誤仍然不少。',
    stats: { 耐力: 40, 反應: 40, 速度: 42, 力量: 30, 控制: 45 },
    cpuStats: { stamina: 40, react: 40, speed: 42, power: 30, aim: 45 },
  },
  {
    level: 3, name: '校隊', en: 'VARSITY', color: '#ffc531',
    desc: '跑位積極、會打回中，懂得把球送到你的空檔。',
    stats: { 耐力: 62, 反應: 60, 速度: 60, 力量: 52, 控制: 65 },
    cpuStats: { stamina: 62, react: 60, speed: 60, power: 52, aim: 65 },
  },
  {
    level: 4, name: '職業', en: 'PRO', color: '#ff8a2a',
    desc: '反應快、殺球兇狠、失誤少，會看你的站位打空檔，偶爾跳殺。',
    stats: { 耐力: 82, 反應: 82, 速度: 84, 力量: 76, 控制: 85 },
    cpuStats: { stamina: 82, react: 82, speed: 84, power: 76, aim: 85 },
  },
  {
    level: 5, name: '傳奇', en: 'LEGEND', color: '#ff3b5c',
    desc: '腳步極快、判斷精準、幾乎不失誤。專打你的空檔：你在後場就吊、你上網就壓後場，還會跳殺。',
    stats: { 耐力: 100, 反應: 100, 速度: 100, 力量: 100, 控制: 100 },
    cpuStats: { stamina: 100, react: 100, speed: 100, power: 100, aim: 100 },
  },
  {
    level: 6, name: '自訂', en: 'CUSTOM', color: '#9b6bff', custom: true,
    desc: '自己調整對手的每一項能力，預設和傳奇一樣，還能調得比傳奇更強。',
  },
];

// ---------- 自訂難度 ----------
// 五條能力滑桿 0–200 點：0 點 = 最低、100 點（50%）= 傳奇（預設）、200 點 = 超越傳奇上限
export const CUSTOM_MAX = 200;
export const CUSTOM_LEGEND = 100;
export const CUSTOM_KEYS = [
  { key: 'stamina', name: '耐力' },
  { key: 'react', name: '反應' },
  { key: 'speed', name: '速度' },
  { key: 'attack', name: '力量' },     // 力量（存檔鍵名沿用 attack）
  { key: 'aim', name: '控制' },
];
export const CUSTOM_DEFAULT = { react: 100, speed: 100, aim: 100, attack: 100, stamina: 100 };
// 舊版 0–100% 轉新版 0–200 點（50% → 100 點、100% → 200 點）
const migratePctToPts = (v) => Math.round(Math.max(0, Math.min(100, Number(v) || 0)) * 2);

// 能力值邊際效應（玩家與電腦共同適用）：
// 0–100 點為 100% 完整收益；超過 100 點的部分平滑遞減：
//   有效點數 = 100 + 超出 / (1 + 超出 / 100)
// 例：100 → 100、125 → 120、150 → 133.3、200 → 150
export function effectiveStat(v) {
  const n = Math.max(0, Number(v) || 0);
  if (n <= 100) return n;
  const over = n - 100;
  return 100 + over / (1 + over / 100);
}

// 0–150 有效點數映射（以 100 = 傳奇 為分界，200 點經邊際效應後剛好對應 150 有效點）
const cSpan = (e, lo, mid, hi) => (e <= 100 ? lo + (mid - lo) * (e / 100) : mid + (hi - mid) * ((e - 100) / 50));

export function customToCpuStats(c = CUSTOM_DEFAULT) {
  const v = (k) => Math.max(0, Math.min(CUSTOM_MAX, Math.round(c[k] ?? CUSTOM_LEGEND)));
  return {
    stamina: v('stamina'),
    react:   v('react'),
    speed:   v('speed'),
    power:   v('attack'),
    aim:     v('aim'),
  };
}

// 技能獨立乘區（不吃 100+ 邊際效應；之後所有技能的百分比增益／增傷皆彙整於此）
// 安全下限 0.45 並為 autoDelay／diveRecover 設上限，確保任何多張負面代價技能卡疊加都不會導致角色僵直或無法移動
const clampSkillMul = (v) => Math.max(0.45, Math.min(2.6, Number.isFinite(v) ? v : 1));
export function applySkillMultipliers(mods, boost = null) {
  if (!boost) return mods;
  const all = boost.all || 0;
  const mStam  = clampSkillMul(1 + all + (boost.stamina || 0));
  const mReact = clampSkillMul(1 + all + (boost.react   || 0));
  const mSpeed = clampSkillMul(1 + all + (boost.speed   || 0));
  const mPower = clampSkillMul(1 + all + (boost.power   || 0));
  const mAim   = clampSkillMul(1 + all + (boost.aim     || 0));
  if (mStam === 1 && mReact === 1 && mSpeed === 1 && mPower === 1 && mAim === 1) return mods;
  return {
    staminaDrain: Math.min(2.6,  Math.max(0.15, mods.staminaDrain / mStam)),
    staminaRegen: Math.max(0.35, mods.staminaRegen * mStam),
    timingMul:    Math.max(0.55, mods.timingMul    * mReact),
    reachMul:     Math.max(0.72, mods.reachMul     * mReact),
    diveRecover:  Math.min(1.65, Math.max(0.35, mods.diveRecover / mReact)),
    autoDelay:    Math.min(0.24, Math.max(0.01, mods.autoDelay / mReact)),
    moveSpeed:    Math.max(0.50, mods.moveSpeed    * mSpeed),
    moveAccel:    Math.max(0.50, mods.moveAccel    * mSpeed),
    shotPower:    Math.max(0.55, mods.shotPower    * mPower),
    jumpVel:      Math.max(0.72, mods.jumpVel      * mPower),
    chargeRate:   Math.max(0.50, mods.chargeRate   * mPower),
    errorMul:     Math.min(2.8,  Math.max(0.08, mods.errorMul / mAim)),
    netMarginMul: Math.min(2.2,  Math.max(0.35, mods.netMarginMul / mAim)),
  };
}

// 由 0–200 五項能力值組出電腦完整物理倍率（與玩家共用 getPlayerMods＋邊際效應）＋ AI 決策參數
export function buildCpuAI(rawStats, skillBoost = null) {
  const s = {
    stamina: Math.max(0, rawStats?.stamina ?? 60),
    react:   Math.max(0, rawStats?.react ?? 60),
    speed:   Math.max(0, rawStats?.speed ?? 60),
    power:   Math.max(0, rawStats?.power ?? 60),
    aim:     Math.max(0, rawStats?.aim ?? 60),
  };
  const baseMods = getPlayerMods(s, { allowOvercap: true });
  const mods = applySkillMultipliers(baseMods, skillBoost);
  const all = skillBoost?.all || 0;
  const mReact = clampSkillMul(1 + all + (skillBoost?.react || 0));
  const mPower = clampSkillMul(1 + all + (skillBoost?.power || 0));
  const mAim   = clampSkillMul(1 + all + (skillBoost?.aim   || 0));
  const eReact = effectiveStat(s.react);
  const ePower = effectiveStat(s.power);
  const eAim   = effectiveStat(s.aim);
  const skillAvg = (eReact + eAim) / 2;
  const mAvg = (mReact + mAim) / 2;
  return {
    stats: s,
    mods,
    read:        Math.min(1.25, cSpan(eReact,   0.08, 0.96, 1.15) * mReact),
    reaction:    Math.max(0,    cSpan(eReact,   0.52, 0.05, 0.0)  / mReact),
    perfectRate: Math.min(1,    cSpan(skillAvg, 0.06, 0.86, 1.0)  * mAvg),
    lateRate:    Math.max(0,    cSpan(skillAvg, 0.42, 0.02, 0.0)  / mAvg),
    aim:         Math.min(1.35, cSpan(eAim,     0.0,  1.0,  1.25) * mAim),
    smashRate:   Math.min(0.98, cSpan(ePower,   0.04, 0.68, 0.94) * mPower),
  };
}

export function customAI(c = CUSTOM_DEFAULT) {
  return buildCpuAI(customToCpuStats(c));
}

export const ONLINE_BOT_DIFFS = DIFFICULTIES.filter((d) => !d.custom);
export function getOnlineBotDifficulty(level = 3) {
  const lv = Math.max(1, Math.min(ONLINE_BOT_DIFFS.length, Math.round(Number(level) || 3)));
  const d = ONLINE_BOT_DIFFS[lv - 1] || ONLINE_BOT_DIFFS[2];
  return { ...d, ai: buildCpuAI(d.cpuStats) };
}

// 目前選的難度（一般難度與自訂難度皆使用同一套 0–150 能力值系統）
export function getDifficulty(settings) {
  const d = DIFFICULTIES[(settings.difficulty || 3) - 1] ?? DIFFICULTIES[2];
  if (!d.custom) return { ...d, ai: buildCpuAI(d.cpuStats), skills: [] };
  const c = { ...CUSTOM_DEFAULT, ...(settings.custom || {}) };
  const stats = {};
  for (const { key, name } of CUSTOM_KEYS) stats[name] = Math.round(((c[key] ?? CUSTOM_LEGEND) / CUSTOM_MAX) * 100);
  const cpuStats = customToCpuStats(c);
  const skills = sanitizePlayerSkills(settings.customSkills, [true, true, true]);
  return { ...d, cpuStats, ai: buildCpuAI(cpuStats), stats, values: c, skills };
}
// 自訂難度的星等：固定五顆星加「+」
export function customStars() { return `${stars(5)}+`; }

// ---------- 玩家角色能力值祈點 ----------
// 五項能力：預設各 50（最低 0、最高 150），額外 100 點自由祈點（總配額 350 點）
export const PLAYER_STAT_MIN = 0;
export const PLAYER_STAT_MAX = 150;
export const PLAYER_STAT_DEFAULT = 50;
export const PLAYER_STAT_BONUS = 100;
export const PLAYER_STAT_KEYS = [
  { key: 'stamina', name: '耐力', desc: '減少體力消耗並加快回復' },
  { key: 'react',   name: '反應', desc: '放寬擊球時機與揮拍救球範圍' },
  { key: 'speed',   name: '速度', desc: '提升移動、衝刺與起步速度' },
  { key: 'power',   name: '力量', desc: '增強擊球速度、跳躍與蓄力效率' },
  { key: 'aim',     name: '控制', desc: '縮小落點誤差並讓輕球更貼網' },
];
export const PLAYER_STATS_DEFAULT = { stamina: 50, react: 50, speed: 50, power: 50, aim: 50 };
export const PLAYER_STAT_TOTAL = PLAYER_STAT_KEYS.length * PLAYER_STAT_DEFAULT + PLAYER_STAT_BONUS;

// ---------- 基礎移動速度（玩家與電腦共用，公尺／秒） ----------
export const BASE_WALK = 4.0;
export const BASE_SPRINT = 5.7;

// ---------- 技能卡 ----------
// 第 1 個卡槽永久免費解鎖（不可退回）；第 2、3 個卡槽各需花費 50 祈點解鎖（隨時可退回領回 50 祈點）
export const SKILL_SLOT_FREE = 1;
export const SKILL_SLOT_MAX = 3;
export const SKILL_SLOT_COST = 50;
export const SKILL_CARDS = [
  {
    id: 'shackles', name: '枷鎖', en: 'SHACKLES', kind: 'passive', theme: 'shackles', icon: 'chain',
    pointCost: 10, penalty: 25, hitsNeeded: 24, bonus: 10, staminaTax: 30,
  },
  {
    id: 'shine', name: '閃耀', en: 'SHINE', kind: 'active', theme: 'shine', icon: 'shine',
    pointCost: 25, boost: { all: 0.22 }, duration: 8, cooldown: 32,
  },
  {
    id: 'gale', name: '狂風', en: 'GALE', kind: 'passive', theme: 'gale', icon: 'gale',
    pointCost: 10, statDelta: { power: -25, aim: -15 }, boost: { speed: 0.22, react: 0.08 },
  },
  {
    id: 'cannon', name: '重砲', en: 'CANNON', kind: 'passive', theme: 'cannon', icon: 'cannon',
    pointCost: 10, statDelta: { speed: -20, stamina: -20 }, boost: { power: 0.24 },
  },
  {
    id: 'pinpoint', name: '針眼', en: 'PINPOINT', kind: 'passive', theme: 'pinpoint', icon: 'pinpoint',
    pointCost: 5, statDelta: { power: -25 }, boost: { aim: 0.32, react: 0.12 },
  },
  {
    id: 'berserk', name: '燃血', en: 'BERSERK', kind: 'passive', theme: 'berserk', icon: 'berserk',
    pointCost: 20, perDeficit: 0.05, maxBoost: 0.25,
  },
  {
    id: 'rhythm', name: '連韻', en: 'RHYTHM', kind: 'passive', theme: 'rhythm', icon: 'rhythm',
    pointCost: 10, penalty: 10, perHit: 0.03, maxBoost: 0.18, tireEvery: 2, tireMax: 4,
  },
  {
    id: 'dash', name: '瞬步', en: 'DASH', kind: 'active', theme: 'dash', icon: 'dash',
    pointCost: 15, staminaCost: 15, boost: { speed: 0.38, react: 0.22 }, duration: 5, cooldown: 18,
  },
  {
    id: 'revive', name: '回春', en: 'REVIVE', kind: 'active', theme: 'revive', icon: 'revive',
    pointCost: 15, healStamina: 35, boost: { stamina: 0.45, power: -0.15 }, duration: 6, cooldown: 22,
  },
  {
    id: 'hammer', name: '重錘', en: 'HAMMER', kind: 'active', theme: 'hammer', icon: 'hammer',
    pointCost: 20, boost: { power: 0.36, speed: -0.15 }, duration: 6, cooldown: 24,
  },
  {
    id: 'focus', name: '凝神', en: 'FOCUS', kind: 'active', theme: 'focus', icon: 'focus',
    pointCost: 20, boost: { react: 0.35, aim: 0.42, power: -0.10 }, duration: 7, cooldown: 25,
  },
  {
    id: 'surge', name: '逆襲', en: 'SURGE', kind: 'active', theme: 'surge', icon: 'surge',
    pointCost: 25, boost: { all: 0.36 }, duration: 5, afterDuration: 5, afterBoost: { all: -0.22 }, cooldown: 34,
  },
  {
    id: 'aegis', name: '鐵壁', en: 'AEGIS', kind: 'passive', theme: 'aegis', icon: 'aegis',
    pointCost: 5, statDelta: { power: -20, speed: -15 }, boost: { stamina: 0.30, react: 0.16 },
  },
  {
    id: 'momentum', name: '順風', en: 'MOMENTUM', kind: 'passive', theme: 'momentum', icon: 'momentum',
    pointCost: 20, perLead: 0.04, maxBoost: 0.20, behindPenalty: -0.10,
  },
  {
    id: 'mastery', name: '精準', en: 'MASTERY', kind: 'passive', theme: 'mastery', icon: 'mastery',
    pointCost: 15, perfectHeal: 6, perfectBoost: 0.12, perfectDuration: 4, missStaminaCost: 6,
  },
  {
    id: 'swallow', name: '飛燕', en: 'SWALLOW', kind: 'passive', theme: 'swallow', icon: 'swallow',
    pointCost: 15, threshold: 60, highPowerPenalty: -0.10, lowBoost: { speed: 0.22, react: 0.20, stamina: 0.25 },
  },
  {
    id: 'netlord', name: '網神', en: 'NETLORD', kind: 'passive', theme: 'netlord', icon: 'netlord',
    pointCost: 5, statDelta: { power: -20, stamina: -10 }, netDist: 3.2, netBoost: { react: 0.22, aim: 0.32, speed: 0.10 },
  },
  {
    id: 'charge', name: '蓄勢', en: 'CHARGE', kind: 'active', theme: 'charge', icon: 'charge',
    pointCost: 10, staminaCost: 12, boost: { all: 0.16 }, duration: 4, cooldown: 14,
  },
  {
    id: 'blaze', name: '燃燒', en: 'BLAZE', kind: 'active', theme: 'blaze', icon: 'blaze',
    pointCost: 20, staminaPerSec: 8, boost: { speed: 0.28, power: 0.28 }, duration: 6, cooldown: 22,
  },
  {
    id: 'bastion', name: '磐石', en: 'BASTION', kind: 'active', theme: 'bastion', icon: 'bastion',
    pointCost: 15, boost: { stamina: 0.50, react: 0.32, aim: 0.25, power: -0.20 }, duration: 7, cooldown: 22,
  },
  {
    id: 'hawkeye', name: '鷹眼', en: 'HAWKEYE', kind: 'active', theme: 'hawkeye', icon: 'hawkeye',
    pointCost: 15, boost: { aim: 0.55, power: 0.18, speed: -0.15 }, duration: 6, cooldown: 20,
  },
  {
    id: 'dawn', name: '破曉', en: 'DAWN', kind: 'active', theme: 'dawn', icon: 'dawn',
    pointCost: 25, capStaminaBefore: 50, healStamina: 25, boost: { speed: 0.22, power: 0.22, react: 0.22 }, duration: 7, cooldown: 28,
  },
  // ---------- 新增 18 張技能卡（9 被動 + 9 主動，含大膽創新機制） ----------
  {
    id: 'vampire', name: '嗜血', en: 'VAMPIRE', kind: 'passive', theme: 'vampire', icon: 'vampire',
    pointCost: 15, statDelta: { stamina: -10 }, drainHit: 4, drainPerfect: 7,
  },
  {
    id: 'skywalker', name: '凌空', en: 'SKYWALKER', kind: 'passive', theme: 'skywalker', icon: 'skywalker',
    pointCost: 15, groundSpeedPenalty: -0.12, jumpCostMul: 0.5, airBoost: { power: 0.38, aim: 0.28, react: 0.20 },
  },
  {
    id: 'phoenix', name: '鳳凰', en: 'PHOENIX', kind: 'passive', theme: 'phoenix', icon: 'phoenix',
    pointCost: 15, statDelta: { stamina: -10 }, triggerBelow: 15, reviveHeal: 50, reviveBoost: 0.20, reviveDuration: 5,
  },
  {
    id: 'gambler', name: '賭徒', en: 'GAMBLER', kind: 'passive', theme: 'gambler', icon: 'gambler',
    pointCost: 15, badChance: 0.45, jackpotChance: 0.15, badBoost: -0.22, goodBoost: 0.16, jackpotBoost: 0.34,
  },
  {
    id: 'mirror', name: '鏡像', en: 'MIRROR', kind: 'passive', theme: 'mirror', icon: 'mirror',
    pointCost: 15, penalty: 5, mirrorBoost: 0.24, mirrorHeal: 10, trailingBoost: 0.10, trailingDiff: 2,
  },
  {
    id: 'acrobat', name: '魚躍', en: 'ACROBAT', kind: 'passive', theme: 'acrobat', icon: 'acrobat',
    pointCost: 10, statDelta: { power: -20, aim: -10 }, boost: { react: 0.20 }, diveHeal: 18, diveBoost: { speed: 0.28, power: 0.20 }, diveDuration: 5,
  },
  {
    id: 'baseline', name: '底線', en: 'BASELINE', kind: 'passive', theme: 'baseline', icon: 'baseline',
    pointCost: 10, backDist: 4.2, nearPenalty: { speed: -0.18, aim: -0.18 }, backBoost: { power: 0.24, aim: 0.22, stamina: 0.18 },
  },
  {
    id: 'clutch', name: '絕境', en: 'CLUTCH', kind: 'passive', theme: 'clutch', icon: 'clutch',
    pointCost: 15, tightDiff: 1, farDiff: 3, clutchBoost: 0.16, farPenalty: -0.12,
  },
  {
    id: 'assassin', name: '奇襲', en: 'ASSASSIN', kind: 'passive', theme: 'assassin', icon: 'assassin',
    pointCost: 20, earlyHits: 3, lateFrom: 5, earlyBoost: { power: 0.20, speed: 0.16, aim: 0.18 }, latePenalty: -0.15,
  },
  {
    id: 'chrono', name: '時滯', en: 'CHRONO', kind: 'active', theme: 'chrono', icon: 'chrono',
    pointCost: 30, staminaCost: 20, timeScale: 0.70, boost: { react: 0.18, speed: 0.12 }, duration: 3.5, cooldown: 30,
  },
  {
    id: 'gravity', name: '重壓', en: 'GRAVITY', kind: 'active', theme: 'gravity', icon: 'gravity',
    pointCost: 25, boost: { speed: -0.15 }, enemyDebuff: { speed: -0.18, stamina: -0.20 }, enemyDrainPerSec: 3.5, duration: 5, cooldown: 26,
  },
  {
    id: 'blink', name: '閃現', en: 'BLINK', kind: 'active', theme: 'blink', icon: 'blink',
    pointCost: 25, staminaCost: 18, boost: { react: 0.28, aim: 0.22 }, duration: 3, cooldown: 20,
  },
  {
    id: 'overclock', name: '超頻', en: 'OVERCLOCK', kind: 'active', theme: 'overclock', icon: 'overclock',
    pointCost: 20, staminaCost: 25, cdReduce: 9, boost: { speed: 0.20, react: 0.20 }, duration: 5, cooldown: 30,
  },
  {
    id: 'mirage', name: '幻影', en: 'MIRAGE', kind: 'active', theme: 'mirage', icon: 'mirage',
    pointCost: 20, boost: { aim: 0.30, power: -0.15 }, enemyDebuff: { aim: -0.28, react: -0.16 }, hideLanding: true, duration: 6, cooldown: 24,
  },
  {
    id: 'thunder', name: '雷殛', en: 'THUNDER', kind: 'active', theme: 'thunder', icon: 'thunder',
    pointCost: 25, staminaCost: 20, oneShot: true, boost: { power: 0.45, aim: 0.30 }, duration: 5, cooldown: 26,
  },
  {
    id: 'sacrifice', name: '獻祭', en: 'SACRIFICE', kind: 'active', theme: 'sacrifice', icon: 'sacrifice',
    pointCost: 25, sacrificeFrac: 0.50, baseBoost: 0.26, perTenStam: 0.03, maxExtra: 0.14, duration: 5, cooldown: 32,
  },
  {
    id: 'vortex', name: '虹吸', en: 'VORTEX', kind: 'active', theme: 'vortex', icon: 'vortex',
    pointCost: 25, siphonStamina: 20, boost: { speed: 0.18, aim: -0.18 }, duration: 5, cooldown: 26,
  },
  {
    id: 'zen', name: '止水', en: 'ZEN', kind: 'active', theme: 'zen', icon: 'zen',
    pointCost: 20, regenPerSec: 4, boost: { stamina: 0.65, react: 0.38, aim: 0.45, speed: -0.12, power: -0.12 }, duration: 6, cooldown: 26,
  },
  // ---------- 新增 30 張技能卡（15 被動 + 15 主動，擴充至 70 張） ----------
  {
    id: 'ace', name: '發球王', en: 'ACE', kind: 'passive', theme: 'ace', icon: 'ace',
    pointCost: 10, statDelta: { stamina: -10 }, serveBoost: 0.24, serveScoreHeal: 20,
  },
  {
    id: 'marathon', name: '長征', en: 'MARATHON', kind: 'passive', theme: 'marathon', icon: 'marathon',
    pointCost: 15, lateTime: 6, earlySpeedPenalty: -0.10, lateBoost: { stamina: 0.45, speed: 0.16, react: 0.16 }, lateRegen: 2.5,
  },
  {
    id: 'sniper', name: '狙擊', en: 'SNIPER', kind: 'passive', theme: 'sniper', icon: 'sniper',
    pointCost: 15, statDelta: { speed: -15 }, stillSpeed: 1.4, stillBoost: { aim: 0.38, power: 0.18 },
  },
  {
    id: 'phantom', name: '魅影', en: 'PHANTOM', kind: 'passive', theme: 'phantom', icon: 'phantom',
    pointCost: 15, statDelta: { power: -20 }, fastSpeed: 3.6, fastBoost: { speed: 0.18, react: 0.26, aim: 0.14 },
  },
  {
    id: 'streak', name: '連勝', en: 'STREAK', kind: 'passive', theme: 'streak', icon: 'streak',
    pointCost: 20, perStreak: 0.06, maxBoost: 0.24, brokenPenalty: -0.08,
  },
  {
    id: 'vengeance', name: '復仇', en: 'VENGEANCE', kind: 'passive', theme: 'vengeance', icon: 'vengeance',
    pointCost: 15, afterWinPenalty: -0.08, revengeBoost: { power: 0.26, speed: 0.18, react: 0.16 },
  },
  {
    id: 'sideline', name: '邊線', en: 'SIDELINE', kind: 'passive', theme: 'sideline', icon: 'sideline',
    pointCost: 10, edgeDist: 1.35, midDist: 1.1, midPenalty: -0.10, edgeBoost: { aim: 0.34, react: 0.22, speed: 0.12 },
  },
  {
    id: 'anchor', name: '中樞', en: 'ANCHOR', kind: 'passive', theme: 'anchor', icon: 'anchor',
    pointCost: 10, centerX: 1.2, wideX: 1.9, zMin: 2.5, zMax: 4.6, anchorBoost: 0.15, widePenalty: -0.12,
  },
  {
    id: 'titan', name: '巨像', en: 'TITAN', kind: 'passive', theme: 'titan', icon: 'titan',
    pointCost: 15, statDelta: { speed: -25, react: -10 }, threshold: 55, highBoost: { power: 0.30, stamina: 0.35 },
  },
  {
    id: 'feather', name: '羽翼', en: 'FEATHER', kind: 'passive', theme: 'feather', icon: 'feather',
    pointCost: 15, statDelta: { power: -20, aim: -10 }, boost: { stamina: 0.38, speed: 0.18 }, pointHeal: 15,
  },
  {
    id: 'breaker', name: '破盾', en: 'BREAKER', kind: 'passive', theme: 'breaker', icon: 'breaker',
    pointCost: 15, oppHigh: 60, oppLow: 50, lowOppPenalty: -0.08, breakBoost: { power: 0.22, speed: 0.12 }, extraDrain: 4,
  },
  {
    id: 'executioner', name: '斬殺', en: 'EXECUTIONER', kind: 'passive', theme: 'executioner', icon: 'executioner',
    pointCost: 15, oppLow: 45, oppHigh: 65, highOppPenalty: -0.08, execBoost: { power: 0.26, speed: 0.20, aim: 0.18 },
  },
  {
    id: 'counter', name: '截擊', en: 'COUNTER', kind: 'passive', theme: 'counter', icon: 'counter',
    pointCost: 15, statDelta: { stamina: -15 }, counterDuration: 3.5, counterBoost: { react: 0.30, speed: 0.20, power: 0.20 },
  },
  {
    id: 'combo', name: '連環', en: 'COMBO', kind: 'passive', theme: 'combo', icon: 'combo',
    pointCost: 15, perPerfect: 0.07, maxStacks: 4, breakCost: 4,
  },
  {
    id: 'duelist', name: '決鬥', en: 'DUELIST', kind: 'passive', theme: 'duelist', icon: 'duelist',
    pointCost: 15, statDelta: { aim: -10 }, lateScore: 10, lateLives: 4, duelBoost: 0.20, hitHeal: 3,
  },
  {
    id: 'meteor', name: '流星', en: 'METEOR', kind: 'active', theme: 'meteor', icon: 'meteor',
    pointCost: 25, staminaCost: 22, boost: { power: 0.48 }, duration: 5, afterDuration: 3, afterBoost: { speed: -0.15 }, cooldown: 28,
  },
  {
    id: 'windwalk', name: '疾風', en: 'WINDWALK', kind: 'active', theme: 'windwalk', icon: 'windwalk',
    pointCost: 20, clearExhaust: true, boost: { speed: 0.32, stamina: 0.80, power: -0.15 }, duration: 6, cooldown: 22,
  },
  {
    id: 'magnet', name: '引力', en: 'MAGNET', kind: 'active', theme: 'magnet', icon: 'magnet',
    pointCost: 20, staminaCost: 16, boost: { react: 0.52, aim: 0.20, speed: -0.10 }, duration: 6, cooldown: 24,
  },
  {
    id: 'frost', name: '霜域', en: 'FROST', kind: 'active', theme: 'frost', icon: 'frost',
    pointCost: 25, staminaCost: 18, boost: { aim: -0.12 }, enemyDebuff: { speed: -0.24, react: -0.16 }, duration: 5, cooldown: 26,
  },
  {
    id: 'inferno', name: '煉獄', en: 'INFERNO', kind: 'active', theme: 'inferno', icon: 'inferno',
    pointCost: 25, staminaPerSec: 6, enemyDrainPerSec: 7, boost: { power: 0.28, speed: 0.18 }, duration: 5, cooldown: 28,
  },
  {
    id: 'pulse', name: '脈衝', en: 'PULSE', kind: 'active', theme: 'pulse', icon: 'pulse',
    pointCost: 20, teamHeal: 22, boost: { stamina: 0.35, speed: 0.16, power: -0.12 }, duration: 5, cooldown: 24,
  },
  {
    id: 'shadow', name: '影襲', en: 'SHADOW', kind: 'active', theme: 'shadow', icon: 'shadow',
    pointCost: 25, staminaCost: 20, recenter: true, boost: { speed: 0.30, power: 0.22 }, duration: 4, cooldown: 20,
  },
  {
    id: 'lockon', name: '鎖定', en: 'LOCKON', kind: 'active', theme: 'lockon', icon: 'lockon',
    pointCost: 20, staminaCost: 14, oneShot: true, boost: { aim: 0.75, react: 0.40 }, duration: 6, cooldown: 18,
  },
  {
    id: 'shatter', name: '碎甲', en: 'SHATTER', kind: 'active', theme: 'shatter', icon: 'shatter',
    pointCost: 25, staminaCost: 18, enemyFlatDrain: 18, boost: { stamina: -0.15 }, enemyDebuff: { power: -0.22, aim: -0.22 }, duration: 5, cooldown: 26,
  },
  {
    id: 'eclipse', name: '日蝕', en: 'ECLIPSE', kind: 'active', theme: 'eclipse', icon: 'eclipse',
    pointCost: 25, hideLanding: true, boost: { speed: -0.12, react: -0.10 }, enemyDebuff: { all: -0.16 }, duration: 5, cooldown: 28,
  },
  {
    id: 'encore', name: '安可', en: 'ENCORE', kind: 'active', theme: 'encore', icon: 'encore',
    pointCost: 20, staminaCost: 28, cdReduce: 20, boost: { react: 0.22 }, duration: 4, cooldown: 36,
  },
  {
    id: 'tempest', name: '暴風', en: 'TEMPEST', kind: 'active', theme: 'tempest', icon: 'tempest',
    pointCost: 25, staminaCost: 18, boost: { power: 0.34, speed: 0.30, aim: -0.22 }, duration: 6, cooldown: 25,
  },
  {
    id: 'sanctuary', name: '聖域', en: 'SANCTUARY', kind: 'active', theme: 'sanctuary', icon: 'sanctuary',
    pointCost: 20, clearExhaust: true, regenPerSec: 6, boost: { stamina: 0.55, react: 0.28, power: -0.18 }, duration: 6, cooldown: 28,
  },
  {
    id: 'roulette', name: '輪盤', en: 'ROULETTE', kind: 'active', theme: 'roulette', icon: 'roulette',
    pointCost: 15, roulette: true, badChance: 0.30, jackpotChance: 0.25, badBoost: -0.16, goodBoost: 0.28, jackpotBoost: 0.42, jackpotHeal: 25, duration: 6, cooldown: 22,
  },
  {
    id: 'overdrive', name: '過載', en: 'OVERDRIVE', kind: 'active', theme: 'overdrive', icon: 'overdrive',
    pointCost: 25, healStamina: 20, timeScale: 0.82, boost: { all: 0.30 }, duration: 5, afterDuration: 4, afterBoost: { speed: -0.18, stamina: -0.25 }, cooldown: 34,
  },
  // ---------- 新增 30 張技能卡（15 被動 + 15 主動，擴充至 100 張）：gen 卡由共用引擎依欄位運作，說明文字見 ui/cardText.js ----------
  {
    id: 'tide', name: '潮汐', en: 'TIDE', kind: 'passive', theme: 'tide', icon: 'tide', gen: true,
    pointCost: 10, period: 4, on: { power: 0.26, speed: 0.20 }, off: { power: -0.10, speed: -0.06 },
  },
  {
    id: 'pendulum', name: '鐘擺', en: 'PENDULUM', kind: 'passive', theme: 'pendulum', icon: 'pendulum', gen: true,
    pointCost: 10, on: { power: 0.28, aim: -0.08 }, off: { aim: 0.32, power: -0.08 },
  },
  {
    id: 'ember', name: '餘燼', en: 'EMBER', kind: 'passive', theme: 'ember', icon: 'ember', gen: true,
    pointCost: 15, statDelta: { stamina: -15 }, stack: { power: 0.05, speed: 0.04 }, stackMax: 6, perStam: 10,
  },
  {
    id: 'laststand', name: '背水', en: 'LAST STAND', kind: 'passive', theme: 'laststand', icon: 'laststand', gen: true,
    pointCost: 20, boost: { all: 0.10 }, stamCap: 60,
  },
  {
    id: 'fulldraw', name: '滿弦', en: 'FULL DRAW', kind: 'passive', theme: 'fulldraw', icon: 'fulldraw', gen: true,
    pointCost: 10, statDelta: { react: -5 }, cycleHits: 3, on: { power: 0.45, aim: 0.35 },
  },
  {
    id: 'reader', name: '識破', en: 'READER', kind: 'passive', theme: 'reader', icon: 'reader', gen: true,
    pointCost: 10, on: { react: 0.36, speed: 0.26 }, off: { react: -0.06 },
  },
  {
    id: 'variation', name: '變奏', en: 'VARIATION', kind: 'passive', theme: 'variation', icon: 'variation', gen: true,
    pointCost: 15, stack: { all: 0.06 }, stackMax: 4, repeatCost: 5,
  },
  {
    id: 'rampart', name: '壁壘', en: 'RAMPART', kind: 'passive', theme: 'rampart', icon: 'rampart', gen: true,
    pointCost: 10, statDelta: { power: -15 }, on: { react: 0.34, speed: 0.22, aim: 0.18 },
  },
  {
    id: 'lure', name: '調虎', en: 'LURE', kind: 'passive', theme: 'lure', icon: 'lure', gen: true,
    pointCost: 15, awayDist: 1.8, on: { power: 0.24, aim: 0.18 }, off: { power: -0.08 },
  },
  {
    id: 'anvil', name: '千斤', en: 'ANVIL', kind: 'passive', theme: 'anvil', icon: 'anvil', gen: true,
    pointCost: 15, boost: { power: 0.16 }, hardDrain: 9, hardCost: 3,
  },
  {
    id: 'silk', name: '柔絲', en: 'SILK', kind: 'passive', theme: 'silk', icon: 'silk', gen: true,
    pointCost: 10, softHeal: 5, buffTime: 3, on: { speed: 0.24, aim: 0.24, react: 0.12 }, hardCost: 4,
  },
  {
    id: 'slowburn', name: '慢熱', en: 'SLOW BURN', kind: 'passive', theme: 'slowburn', icon: 'slowburn', gen: true,
    pointCost: 15, boost: { all: -0.12 }, stack: { all: 0.03 }, stackMax: 7,
  },
  {
    id: 'minimal', name: '極簡', en: 'MINIMAL', kind: 'passive', theme: 'minimal', icon: 'minimal', gen: true,
    pointCost: 15, stack: { all: 0.05 }, stackMax: 2, otherPenalty: -0.04,
  },
  {
    id: 'resonance', name: '共鳴', en: 'RESONANCE', kind: 'passive', theme: 'resonance', icon: 'resonance', gen: true,
    pointCost: 15, on: { all: 0.20 }, off: { speed: -0.04 },
  },
  {
    id: 'cycle', name: '循環', en: 'CYCLE', kind: 'passive', theme: 'cycle', icon: 'cycle', gen: true,
    pointCost: 15, statDelta: { stamina: -10 }, boost: { react: 0.08 }, cdHit: 1.2, cdPerfect: 2.4,
  },
  {
    id: 'silence', name: '封咒', en: 'SILENCE', kind: 'active', theme: 'silence', icon: 'silence', gen: true,
    pointCost: 25, staminaCost: 16, silence: true, enemyDebuff: { react: -0.18, aim: -0.12 }, duration: 6, cooldown: 26,
  },
  {
    id: 'cleanse', name: '淨化', en: 'CLEANSE', kind: 'active', theme: 'cleanse', icon: 'cleanse', gen: true,
    pointCost: 15, immune: true, boost: { react: 0.24, aim: 0.24, power: -0.10 }, duration: 6, cooldown: 20,
  },
  {
    id: 'echo', name: '回響', en: 'ECHO', kind: 'active', theme: 'echo', icon: 'echo', gen: true,
    pointCost: 15, hitHeal: 7, boost: { speed: 0.18, stamina: 0.25, power: -0.12 }, duration: 8, cooldown: 22,
  },
  {
    id: 'thorns', name: '荊棘', en: 'THORNS', kind: 'active', theme: 'thorns', icon: 'thorns', gen: true,
    pointCost: 20, thornDrain: 10, boost: { react: 0.22, speed: -0.08 }, duration: 8, cooldown: 24,
  },
  {
    id: 'crescendo', name: '漸強', en: 'CRESCENDO', kind: 'active', theme: 'crescendo', icon: 'crescendo', gen: true,
    pointCost: 25, staminaCost: 15, dyn: true, dynBase: 0.10, dynPerHit: 0.08, dynMax: 0.42, duration: 8, cooldown: 28,
  },
  {
    id: 'libra', name: '天秤', en: 'LIBRA', kind: 'active', theme: 'libra', icon: 'libra', gen: true,
    pointCost: 20, balance: true, boost: { all: 0.12 }, duration: 5, cooldown: 26,
  },
  {
    id: 'overdraw', name: '透支', en: 'OVERDRAW', kind: 'active', theme: 'overdraw', icon: 'overdraw', gen: true,
    pointCost: 15, healStamina: 60, endDrain: 40, boost: { speed: 0.14 }, duration: 8, cooldown: 26,
  },
  {
    id: 'frenzy', name: '狂潮', en: 'FRENZY', kind: 'active', theme: 'frenzy', icon: 'frenzy', gen: true,
    pointCost: 25, hitCost: 7, boost: { all: 0.24 }, duration: 7, cooldown: 28,
  },
  {
    id: 'ascend', name: '躍升', en: 'ASCEND', kind: 'active', theme: 'ascend', icon: 'ascend', gen: true,
    pointCost: 20, freeJump: true, boost: { power: 0.36, aim: 0.18, speed: -0.10 }, duration: 7, cooldown: 24,
  },
  {
    id: 'slipstream', name: '滑流', en: 'SLIPSTREAM', kind: 'active', theme: 'slipstream', icon: 'slipstream', gen: true,
    pointCost: 15, freeSprint: true, boost: { speed: 0.30, react: 0.12, aim: -0.12 }, duration: 7, cooldown: 22,
  },
  {
    id: 'mark', name: '獵印', en: 'MARK', kind: 'active', theme: 'mark', icon: 'mark', gen: true,
    pointCost: 20, staminaCost: 14, enemyDebuff: { stamina: -0.45, speed: -0.12 }, boost: { power: 0.18 }, duration: 7, cooldown: 26,
  },
  {
    id: 'foresight', name: '預判', en: 'FORESIGHT', kind: 'active', theme: 'foresight', icon: 'foresight', gen: true,
    pointCost: 15, staminaCost: 10, boost: { react: 0.46, speed: 0.18 }, duration: 4, cooldown: 14,
  },
  {
    id: 'reversal', name: '翻盤', en: 'REVERSAL', kind: 'active', theme: 'reversal', icon: 'reversal', gen: true,
    pointCost: 20, staminaCost: 12, dyn: true, dynBase: 0.22, dynPerDeficit: 0.05, dynMax: 0.38, dynLead: 0.08, duration: 6, cooldown: 26,
  },
  {
    id: 'breather', name: '調息', en: 'BREATHER', kind: 'active', theme: 'breather', icon: 'breather', gen: true,
    pointCost: 10, regenPerSec: 12, clearExhaust: true, boost: { react: 0.24, power: -0.12, speed: -0.06 }, duration: 5, cooldown: 18,
  },
  {
    id: 'finale', name: '終幕', en: 'FINALE', kind: 'active', theme: 'finale', icon: 'finale', gen: true,
    pointCost: 30, boost: { all: 0.44 }, duration: 9, afterDuration: 8, afterBoost: { all: -0.15 }, cooldown: 55,
  },
];
export const getSkillCard = (id) => SKILL_CARDS.find((c) => c.id === id) || null;

// 支援第 1 槽常駐免費，第 2、3 槽各自獨立解鎖（例：[true, false, true]）
export function normalizeUnlockedSlots(raw) {
  if (Array.isArray(raw)) {
    return Array.from({ length: SKILL_SLOT_MAX }, (_, i) => (i < SKILL_SLOT_FREE ? true : Boolean(raw[i])));
  }
  const n = Math.max(SKILL_SLOT_FREE, Math.min(SKILL_SLOT_MAX, Math.round(Number(raw) || SKILL_SLOT_FREE)));
  return Array.from({ length: SKILL_SLOT_MAX }, (_, i) => i < n);
}

export function paidSkillSlots(slotsOrMask = SKILL_SLOT_FREE) {
  const mask = normalizeUnlockedSlots(slotsOrMask);
  let paid = 0;
  for (let i = SKILL_SLOT_FREE; i < SKILL_SLOT_MAX; i++) if (mask[i]) paid++;
  return paid;
}

export function unlockedSlotCount(slotsOrMask = SKILL_SLOT_FREE) {
  return SKILL_SLOT_FREE + paidSkillSlots(slotsOrMask);
}

// 玩家裝備陣列為固定 3 格（位置對應卡槽 1/2/3 與按鍵 1/2/3），未解鎖格為 null
export function sanitizePlayerSkills(list, unlockedMask) {
  const mask = normalizeUnlockedSlots(unlockedMask);
  const out = Array(SKILL_SLOT_MAX).fill(null);
  if (!Array.isArray(list)) return out;
  const seen = new Set();
  const hasPositionalNull = list.length === SKILL_SLOT_MAX && list.some((x) => x == null);
  if (hasPositionalNull) {
    for (let i = 0; i < SKILL_SLOT_MAX; i++) {
      const id = list[i];
      if (mask[i] && id && getSkillCard(id) && !seen.has(id)) { out[i] = id; seen.add(id); }
    }
    return out;
  }
  // 舊版密集陣列：依序放入已解鎖的欄位
  for (const id of list) {
    if (!id || !getSkillCard(id) || seen.has(id)) continue;
    const slot = mask.findIndex((open, i) => open && !out[i]);
    if (slot < 0) break;
    out[slot] = id;
    seen.add(id);
  }
  return out;
}

export function equippedSkillPointCost(skills = []) {
  let cost = 0;
  const seen = new Set();
  if (!Array.isArray(skills)) return 0;
  for (const id of skills) {
    if (!id || seen.has(id)) continue;
    const card = getSkillCard(id);
    if (card) { seen.add(id); cost += card.pointCost || 0; }
  }
  return cost;
}

export function sanitizeSkills(list, maxSlots = SKILL_SLOT_MAX) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const id of list) {
    if (out.length >= maxSlots) break;
    if (id && getSkillCard(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export function applyStatDelta(stats, delta) {
  const out = {};
  const isObj = delta && typeof delta === 'object';
  for (const { key } of PLAYER_STAT_KEYS) {
    const d = isObj ? (delta[key] || 0) : (Number(delta) || 0);
    out[key] = Math.max(PLAYER_STAT_MIN, (stats?.[key] ?? PLAYER_STAT_DEFAULT) + d);
  }
  return out;
}

export function sanitizePlayerBuild(rawStats, rawSlots = [true, false, false], rawSkills = []) {
  const unlocked = normalizeUnlockedSlots(rawSlots);
  const stats = {};
  let sum = 0;
  for (const { key } of PLAYER_STAT_KEYS) {
    const n = Number(rawStats?.[key]);
    const v = Number.isFinite(n) ? Math.max(PLAYER_STAT_MIN, Math.min(PLAYER_STAT_MAX, Math.round(n))) : PLAYER_STAT_DEFAULT;
    stats[key] = v;
    sum += v;
  }
  let skills = sanitizePlayerSkills(rawSkills, unlocked);
  // 確保 能力值總和 + 擴充卡槽花費 + 技能卡裝備花費 <= 總配額 350（第 1 槽永遠免費）
  while (sum + paidSkillSlots(unlocked) * SKILL_SLOT_COST + equippedSkillPointCost(skills) > PLAYER_STAT_TOTAL) {
    let dropped = false;
    for (let i = SKILL_SLOT_MAX - 1; i >= 0; i--) {
      if (skills[i] && (getSkillCard(skills[i])?.pointCost || 0) > 0) { skills[i] = null; dropped = true; break; }
    }
    if (dropped) continue;
    let lockedOne = false;
    for (let i = SKILL_SLOT_MAX - 1; i >= SKILL_SLOT_FREE; i--) {
      if (unlocked[i]) { unlocked[i] = false; skills[i] = null; lockedOne = true; break; }
    }
    if (lockedOne) continue;
    break;
  }
  const fixedCost = paidSkillSlots(unlocked) * SKILL_SLOT_COST + equippedSkillPointCost(skills);
  if (sum + fixedCost > PLAYER_STAT_TOTAL) {
    let over = sum + fixedCost - PLAYER_STAT_TOTAL;
    for (const { key } of PLAYER_STAT_KEYS) {
      if (over <= 0) break;
      const take = Math.min(stats[key], over);
      stats[key] -= take;
      over -= take;
    }
  }
  return { stats, unlocked, slots: unlockedSlotCount(unlocked), skills };
}

export function sanitizePlayerStats(raw) {
  return sanitizePlayerBuild(raw, [true, false, false], []).stats;
}

export function remainingPlayerPoints(stats, slotsOrMask = [true, false, false], skills = []) {
  let used = paidSkillSlots(slotsOrMask) * SKILL_SLOT_COST + equippedSkillPointCost(skills);
  for (const { key } of PLAYER_STAT_KEYS) used += stats?.[key] ?? PLAYER_STAT_DEFAULT;
  return Math.max(0, PLAYER_STAT_TOTAL - used);
}

// 0 → lo、50 → mid（原版基準 1.0）、150 有效點 → hi（100 點以上先套用邊際效應 effectiveStat）
const pSpan = (e, lo, mid, hi) => (e <= 50 ? lo + (mid - lo) * (e / 50) : mid + (hi - mid) * ((e - 50) / 100));
export function getPlayerMods(stats = PLAYER_STATS_DEFAULT, { allowOvercap = false } = {}) {
  const raw = allowOvercap
    ? Object.fromEntries(PLAYER_STAT_KEYS.map(({ key }) => [key, Math.max(0, Math.min(250, Number(stats?.[key]) || 0))]))
    : sanitizePlayerStats(stats);
  const s = Object.fromEntries(PLAYER_STAT_KEYS.map(({ key }) => [key, effectiveStat(raw[key])]));
  return {
    staminaDrain: Math.max(0.25, pSpan(s.stamina, 1.45, 1.0, 0.45)),
    staminaRegen: pSpan(s.stamina, 0.70, 1.0, 1.55),
    timingMul:    pSpan(s.react,   0.75, 1.0, 1.45),
    reachMul:     pSpan(s.react,   0.88, 1.0, 1.20),
    diveRecover:  Math.max(0.55, pSpan(s.react, 1.25, 1.0, 0.72)),
    autoDelay:    Math.max(0.01, pSpan(s.react, 0.16, 0.10, 0.04)),
    moveSpeed:    pSpan(s.speed,   0.78, 1.0, 1.32),
    moveAccel:    pSpan(s.speed,   0.80, 1.0, 1.35),
    shotPower:    pSpan(s.power,   0.84, 1.0, 1.24),
    jumpVel:      pSpan(s.power,   0.88, 1.0, 1.18),
    chargeRate:   pSpan(s.power,   0.80, 1.0, 1.30),
    errorMul:     Math.max(0.15, pSpan(s.aim, 1.55, 1.0, 0.35)),
    netMarginMul: Math.max(0.50, pSpan(s.aim, 1.35, 1.0, 0.70)),
  };
}

export const STORAGE_KEY = 'badminton3d.settings.v1';

// ---------- 角色外觀選項（對應 Blender low poly 模型與 colors.json 配色，純外觀無數值加成） ----------
export const APPEARANCE_OPTIONS = {
  sex: [
    { id: 'F', zh: '女', en: 'Female' },
    { id: 'M', zh: '男', en: 'Male' },
  ],
  hairStyle: {
    F: [
      { id: 'ponytail', zh: '馬尾', en: 'Ponytail' },
      { id: 'bob',      zh: '鮑伯頭', en: 'Bob' },
      { id: 'bun',      zh: '丸子頭', en: 'Bun' },
    ],
    M: [
      { id: 'crew',  zh: '平頭', en: 'Crew' },
      { id: 'spiky', zh: '刺蝟頭', en: 'Spiky' },
      { id: 'swoop', zh: '側分', en: 'Swoop' },
    ],
  },
  bottomType: [
    { id: 'Shorts', zh: '短褲', en: 'Shorts' },
    { id: 'Skirt',  zh: '裙子', en: 'Skirt' },
  ],
  hair: [
    { zh: '黑',   en: 'Black',      hair: '#1f1a17', brow: '#1f1a17' },
    { zh: '深棕', en: 'Dark brown', hair: '#3a2a22', brow: '#3a2a22' },
    { zh: '棕',   en: 'Brown',      hair: '#5a3825', brow: '#5a3825' },
    { zh: '栗紅', en: 'Auburn',     hair: '#7d3b22', brow: '#5a2a1a' },
    { zh: '金',   en: 'Blond',      hair: '#c9a15a', brow: '#8a6a3a' },
    { zh: '銀灰', en: 'Silver',     hair: '#a8adb8', brow: '#6b7080' },
  ],
  shirt: [
    { zh: '藍',   en: 'Blue',   shirt: '#2f6fe4', trim: '#ffffff' },
    { zh: '粉紅', en: 'Pink',   shirt: '#ff5b8a', trim: '#ffffff' },
    { zh: '紅',   en: 'Red',    shirt: '#e5484d', trim: '#ffffff' },
    { zh: '橘',   en: 'Orange', shirt: '#ff8a3d', trim: '#ffffff' },
    { zh: '黃',   en: 'Yellow', shirt: '#f5c518', trim: '#2a2d36' },
    { zh: '綠',   en: 'Green',  shirt: '#2fb36b', trim: '#ffffff' },
    { zh: '紫',   en: 'Purple', shirt: '#8b5cf6', trim: '#ffffff' },
    { zh: '白',   en: 'White',  shirt: '#f2f4f8', trim: '#2f6fe4' },
    { zh: '黑',   en: 'Black',  shirt: '#262a33', trim: '#f5c518' },
  ],
  bottom: [
    { zh: '深藍', en: 'Navy',  bottom: '#1b2a55' },
    { zh: '黑',   en: 'Black', bottom: '#23262e' },
    { zh: '白',   en: 'White', bottom: '#eef1f6' },
    { zh: '灰',   en: 'Grey',  bottom: '#6b7280' },
    { zh: '深紫', en: 'Plum',  bottom: '#2b2f5c' },
    { zh: '紅',   en: 'Red',   bottom: '#c0392b' },
    { zh: '粉紅', en: 'Pink',  bottom: '#e86a92' },
  ],
  shoes: [
    { zh: '白藍', en: 'White / blue',   shoe: '#f4f6fb', accent: '#2f6fe4', sole: '#7a8194' },
    { zh: '白紅', en: 'White / red',    shoe: '#f4f6fb', accent: '#e5484d', sole: '#7a8194' },
    { zh: '白粉', en: 'White / pink',   shoe: '#f4f6fb', accent: '#ff5b8a', sole: '#7a8194' },
    { zh: '黑黃', en: 'Black / yellow', shoe: '#2a2d36', accent: '#f5c518', sole: '#e8e8e8' },
    { zh: '藍白', en: 'Blue / white',   shoe: '#2f6fe4', accent: '#ffffff', sole: '#e8e8e8' },
    { zh: '全白', en: 'All white',      shoe: '#f4f6fb', accent: '#dfe3ea', sole: '#f4f6fb' },
  ],
  racket: [
    { zh: '天藍', en: 'Cyan',   racket: '#2fd3ff' },
    { zh: '莓紅', en: 'Crimson', racket: '#ff4d6d' },
    { zh: '耀金', en: 'Gold',   racket: '#ffd84a' },
    { zh: '電紫', en: 'Violet', racket: '#8b5cf6' },
    { zh: '翠綠', en: 'Green',  racket: '#2fb36b' },
    { zh: '酷黑', en: 'Black',  racket: '#2a2d36' },
  ],
};

export const DEFAULT_APPEARANCE = {
  sex: 'F',
  hairStyle: 'ponytail',
  bottomType: 'Skirt',
  hair: 2,
  shirt: 0,
  bottom: 0,
  shoes: 0,
  racket: 0,
};

export const DEFAULT_PARTNER_APPEARANCE = {
  sex: 'M',
  hairStyle: 'swoop',
  bottomType: 'Shorts',
  hair: 1,
  shirt: 7,
  bottom: 0,
  shoes: 0,
  racket: 2,
};

export function sanitizeAppearance(raw) {
  const sex = raw?.sex === 'M' ? 'M' : 'F';
  const validHairs = APPEARANCE_OPTIONS.hairStyle[sex].map((h) => h.id);
  const hairStyle = validHairs.includes(raw?.hairStyle) ? raw.hairStyle : validHairs[0];
  const bottomType = sex === 'F' && raw?.bottomType === 'Shorts' ? 'Shorts' : (sex === 'F' ? 'Skirt' : 'Shorts');
  const clampIdx = (v, len, def) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n < len ? n : def;
  };
  return {
    sex,
    hairStyle,
    bottomType,
    hair:   clampIdx(raw?.hair,   APPEARANCE_OPTIONS.hair.length,   DEFAULT_APPEARANCE.hair),
    shirt:  clampIdx(raw?.shirt,  APPEARANCE_OPTIONS.shirt.length,  DEFAULT_APPEARANCE.shirt),
    bottom: clampIdx(raw?.bottom, APPEARANCE_OPTIONS.bottom.length, DEFAULT_APPEARANCE.bottom),
    shoes:  clampIdx(raw?.shoes,  APPEARANCE_OPTIONS.shoes.length,  DEFAULT_APPEARANCE.shoes),
    racket: clampIdx(raw?.racket, APPEARANCE_OPTIONS.racket.length, DEFAULT_APPEARANCE.racket),
  };
}

export function appearanceToPlayerOpts(raw) {
  const a = sanitizeAppearance(raw);
  const h = APPEARANCE_OPTIONS.hair[a.hair];
  const s = APPEARANCE_OPTIONS.shirt[a.shirt];
  const b = APPEARANCE_OPTIONS.bottom[a.bottom];
  const sh = APPEARANCE_OPTIONS.shoes[a.shoes];
  const rk = APPEARANCE_OPTIONS.racket[a.racket];
  return {
    sex: a.sex,
    hairStyle: a.hairStyle,
    bottom: a.bottomType,
    hair: h.hair,
    brow: h.brow,
    shirt: s.shirt,
    trim: s.trim,
    shorts: b.bottom,
    shoes: sh.shoe,
    shoeAccent: sh.accent,
    sole: sh.sole,
    racket: rk.racket,
    accent: s.shirt === '#f2f4f8' ? '#2f6fe4' : s.shirt,
  };
}

export function randomAppearance() {
  const pick = (arr) => Math.floor(Math.random() * arr.length);
  const sex = Math.random() < 0.5 ? 'F' : 'M';
  const hairs = APPEARANCE_OPTIONS.hairStyle[sex];
  return sanitizeAppearance({
    sex,
    hairStyle: hairs[pick(hairs)].id,
    bottomType: sex === 'F' ? (Math.random() < 0.7 ? 'Skirt' : 'Shorts') : 'Shorts',
    hair: pick(APPEARANCE_OPTIONS.hair),
    shirt: pick(APPEARANCE_OPTIONS.shirt),
    bottom: pick(APPEARANCE_OPTIONS.bottom),
    shoes: pick(APPEARANCE_OPTIONS.shoes),
    racket: pick(APPEARANCE_OPTIONS.racket),
  });
}

export const DEFAULT_SETTINGS = {
  difficulty: 3,
  sensitivity: 50,        // 滑鼠靈敏度 1–100（%）
  gameSpeed: 1.15,        // 遊戲速度：1 較慢、1.15 標準（預設）、1.3 快
  landingMarker: true,    // 落點提示圈
  sound: true,
  volume: 50,             // 音量 0–100
  volumeV: 2,             // 預設音量改過的版本（舊存檔會被改回新的預設）
  customV: 2,             // 自訂難度從 0–100% 改成 0–150 點的版本
  playerName: '玩家',
  lang: 'zh',             // 介面語言：zh 中文（預設）、en 英文
  custom: { ...CUSTOM_DEFAULT },                                         // 自訂難度（0–200 點，100 = 傳奇）
  customSkills: [null, null, null],                                      // 自訂對手 3 格技能槽（位置對應 1/2/3）
  playerStats: { ...PLAYER_STATS_DEFAULT },                              // 玩家角色能力值祈點
  playerUnlockedSlots: [true, false, false],                             // 卡槽解鎖狀態（第 1 槽常駐，第 2、3 槽可分開解鎖）
  playerSlots: SKILL_SLOT_FREE,                                          // 已解鎖卡槽數
  equippedSkills: [null, null, null],                                    // 玩家 3 格技能卡槽（位置對應按鍵 1/2/3）
  playerAppearance: { ...DEFAULT_APPEARANCE },                           // 玩家角色外觀（純外觀無數值加成）
  partnerName: '隊友',                                                    // 雙打 AI 隊友名稱
  partnerStats: { ...PLAYER_STATS_DEFAULT },                             // 隊友能力值祈點（獨立 350 點）
  partnerUnlockedSlots: [true, false, false],                            // 隊友卡槽解鎖狀態
  partnerSlots: SKILL_SLOT_FREE,                                         // 隊友已解鎖卡槽數
  partnerEquippedSkills: [null, null, null],                             // 隊友 3 格技能卡槽
  partnerAppearance: { ...DEFAULT_PARTNER_APPEARANCE },                  // 隊友外觀（純外觀無數值加成）
  matchFormat: 'singles',                                                // 自由對打賽制：singles | doubles
  arenaDifficulty: 2,                                                    // 競技場難度：1 輕鬆 / 2 標準 / 3 困難 / 4 夢魘
  onlineBotDifficulty: 3,                                                // 線上雙打補位電腦難度：1 新手 ~ 5 傳奇
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    // 預設音量從 80% 改成 50%：舊存檔的音量也一起改成新預設
    if ((saved.volumeV ?? 1) < DEFAULT_SETTINGS.volumeV) { saved.volume = DEFAULT_SETTINGS.volume; saved.volumeV = DEFAULT_SETTINGS.volumeV; }
    // 自訂難度由 0–100% 升級為 0–150 點（50% → 100 點）
    let custom = { ...CUSTOM_DEFAULT };
    if (saved.custom) {
      if ((saved.customV ?? 1) < DEFAULT_SETTINGS.customV) {
        for (const { key } of CUSTOM_KEYS) custom[key] = migratePctToPts(saved.custom[key] ?? 50);
      } else {
        for (const { key } of CUSTOM_KEYS) custom[key] = Math.max(0, Math.min(CUSTOM_MAX, Math.round(Number(saved.custom[key] ?? CUSTOM_LEGEND))));
      }
    }
    const rawSkills = Array.isArray(saved.equippedSkills) ? saved.equippedSkills
      : (saved.equippedSkill ? [saved.equippedSkill] : []);
    const rawUnlocked = Array.isArray(saved.playerUnlockedSlots)
      ? saved.playerUnlockedSlots
      : (saved.playerSlots !== undefined ? saved.playerSlots : SKILL_SLOT_FREE);
    const build = sanitizePlayerBuild(saved.playerStats, rawUnlocked, rawSkills);
    const pBuild = sanitizePlayerBuild(
      saved.partnerStats,
      Array.isArray(saved.partnerUnlockedSlots) ? saved.partnerUnlockedSlots : (saved.partnerSlots ?? SKILL_SLOT_FREE),
      Array.isArray(saved.partnerEquippedSkills) ? saved.partnerEquippedSkills : [],
    );
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      customV: DEFAULT_SETTINGS.customV,
      custom,
      customSkills: sanitizePlayerSkills(saved.customSkills, [true, true, true]),
      playerStats: build.stats,
      playerUnlockedSlots: build.unlocked,
      playerSlots: build.slots,
      equippedSkills: build.skills,
      playerAppearance: sanitizeAppearance(saved.playerAppearance),
      partnerName: typeof saved.partnerName === 'string' ? saved.partnerName : DEFAULT_SETTINGS.partnerName,
      partnerStats: pBuild.stats,
      partnerUnlockedSlots: pBuild.unlocked,
      partnerSlots: pBuild.slots,
      partnerEquippedSkills: pBuild.skills,
      partnerAppearance: saved.partnerAppearance ? sanitizeAppearance(saved.partnerAppearance) : { ...DEFAULT_PARTNER_APPEARANCE },
      matchFormat: saved.matchFormat === 'doubles' ? 'doubles' : 'singles',
      arenaDifficulty: Math.max(1, Math.min(4, Math.round(Number(saved.arenaDifficulty) || DEFAULT_SETTINGS.arenaDifficulty))),
    };
  } catch {
    return {
      ...DEFAULT_SETTINGS,
      custom: { ...CUSTOM_DEFAULT },
      customSkills: [null, null, null],
      playerStats: { ...PLAYER_STATS_DEFAULT },
      playerUnlockedSlots: [true, false, false],
      playerSlots: SKILL_SLOT_FREE,
      equippedSkills: [null, null, null],
      playerAppearance: { ...DEFAULT_APPEARANCE },
      partnerStats: { ...PLAYER_STATS_DEFAULT },
      partnerUnlockedSlots: [true, false, false],
      partnerSlots: SKILL_SLOT_FREE,
      partnerEquippedSkills: [null, null, null],
      partnerAppearance: { ...DEFAULT_PARTNER_APPEARANCE },
      matchFormat: 'singles',
    };
  }
}

export function saveSettings(s) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* 無痕模式等 */ }
}

export const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
