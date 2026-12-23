// 競技場（Roguelike 分岔路線闖關模式）：
// - 玩家整趟攜帶 10 條命（雙打整隊共用），輸 1 分掉 1 條、贏 1 分對手掉 1 條
// - 固定 10 層分岔路線圖（開局一次生成、不可回頭），含 5 種節點：普通／菁英／首領／頭目／休息
// - 玩家（與雙打隊友）基礎能力固定全 50、3 格卡槽全開、空卡開局；開打前 3 選 1（不重複已有卡）
// - 雙打時玩家與隊友技能卡各自獨立選取；中途退出或重整時本場不扣命，可回開打前狀態重打
// - 在某個節點選過卡後就鎖定該節點，不能再改走同層其他節點（避免重複拿卡）
import {
  SKILL_CARDS, SKILL_SLOT_MAX, getSkillCard, buildCpuAI, stars,
} from '../config.js?v=40';
import { uiSound } from '../ui/sound.js?v=4';
import { t, tf, getLang } from '../ui/i18n.js?v=39';
import { cardText } from '../ui/cardText.js?v=2';

export const ARENA_MAX_LIVES = 10;
export const ARENA_LAYERS = 10;
export const ARENA_REST_HEAL = 3;
export const ARENA_DIFFICULTIES = [
  { level: 1, name: '輕鬆', stars: 2, color: '#34d399', statOffset: -10, lifeBonus: 0, skillBonus: -1 },
  { level: 2, name: '標準', stars: 3, color: '#ffb82e', statOffset: 0,   lifeBonus: 0, skillBonus: 0 },
  { level: 3, name: '困難', stars: 4, color: '#fb7185', statOffset: 10,  lifeBonus: 0, skillBonus: 1 },
  { level: 4, name: '夢魘', stars: 5, color: '#c084fc', statOffset: 18,  lifeBonus: 1, skillBonus: 1 },
];
export const getArenaDifficulty = (lv) => ARENA_DIFFICULTIES.find((d) => d.level === Number(lv)) || ARENA_DIFFICULTIES[1];
const STORAGE_KEY = 'smash-cross-arena-run-v1';

const $ = (s) => document.querySelector(s);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const NODE_META = {
  normal:   { label: '普通', en: 'BATTLE',   icon: 'swords',  cls: 'n-normal',   desc: '一般場館對手' },
  elite:    { label: '菁英', en: 'ELITE',    icon: 'surge',   cls: 'n-elite',    desc: '高強度菁英對手，攜帶雙技能卡' },
  miniboss: { label: '首領', en: 'LEADER',   icon: 'berserk', cls: 'n-miniboss', desc: '中段守關首領（第 5 層）' },
  boss:     { label: '頭目', en: 'BOSS',     icon: 'crown',   cls: 'n-boss',     desc: '最終頭目挑戰（第 10 層）' },
  rest:     { label: '休息', en: 'REST',     icon: 'revive',  cls: 'n-rest',     desc: '回復 3 條命，或進行一次戰術選卡' },
};

// 對手外觀池（讓每個階級的對手在 3D 場上有辨識度）
const OPPONENT_THEMES = {
  normal: [
    { name: '館內新星', opts: { sex: 'M', hairStyle: 'crew', bottom: 'Shorts', shirt: '#ff5d6c', trim: '#ffffff', shorts: '#242b3d', hair: '#2a221d', shoes: '#f4f6fb', shoeAccent: '#ff5d6c', racket: '#ff9066' } },
    { name: '網前快手', opts: { sex: 'F', hairStyle: 'ponytail', bottom: 'Skirt', shirt: '#fb7185', trim: '#fef08a', shorts: '#1e293b', hair: '#3b241c', shoes: '#ffffff', shoeAccent: '#fb7185', racket: '#facc15' } },
    { name: '後場砲手', opts: { sex: 'M', hairStyle: 'spiky', bottom: 'Shorts', shirt: '#f97316', trim: '#fff7ed', shorts: '#1f2937', hair: '#1c1917', shoes: '#fde047', shoeAccent: '#f97316', racket: '#fb923c' } },
    { name: '疾步好手', opts: { sex: 'F', hairStyle: 'bob', bottom: 'Shorts', shirt: '#ec4899', trim: '#ffffff', shorts: '#27272a', hair: '#4a2c20', shoes: '#f8fafc', shoeAccent: '#ec4899', racket: '#f472b6' } },
    { name: '穩健守衛', opts: { sex: 'M', hairStyle: 'swoop', bottom: 'Shorts', shirt: '#ef4444', trim: '#fde68a', shorts: '#1e1b4b', hair: '#292524', shoes: '#f1f5f9', shoeAccent: '#ef4444', racket: '#f87171' } },
  ],
  elite: [
    { name: '菁英 · 雷鳴獵手', opts: { sex: 'M', hairStyle: 'spiky', bottom: 'Shorts', shirt: '#d97706', trim: '#fef08a', shorts: '#18181b', hair: '#fbbf24', shoes: '#fef08a', shoeAccent: '#d97706', racket: '#ffd84a' } },
    { name: '菁英 · 緋紅魅影', opts: { sex: 'F', hairStyle: 'bun', bottom: 'Skirt', shirt: '#be123c', trim: '#fda4af', shorts: '#18181b', hair: '#7f1d1d', shoes: '#ffe4e6', shoeAccent: '#be123c', racket: '#fb7185' } },
    { name: '菁英 · 銀翼突襲', opts: { sex: 'M', hairStyle: 'swoop', bottom: 'Shorts', shirt: '#7c3aed', trim: '#e9d5ff', shorts: '#1e1b4b', hair: '#e2e8f0', shoes: '#f5f3ff', shoeAccent: '#7c3aed', racket: '#c084fc' } },
  ],
  miniboss: [
    { name: '首領 · 赤焰戰神', opts: { sex: 'M', hairStyle: 'spiky', bottom: 'Shorts', shirt: '#dc2626', trim: '#ffd84a', shorts: '#111827', hair: '#ff7a2e', shoes: '#ffd84a', shoeAccent: '#dc2626', racket: '#ff6b3d' } },
    { name: '首領 · 紫電女武神', opts: { sex: 'F', hairStyle: 'ponytail', bottom: 'Skirt', shirt: '#9333ea', trim: '#fde047', shorts: '#18181b', hair: '#e879f9', shoes: '#fef08a', shoeAccent: '#9333ea', racket: '#f0abfc' } },
  ],
  boss: [
    { name: '頭目 · 羽球帝王', opts: { sex: 'M', hairStyle: 'spiky', bottom: 'Shorts', shirt: '#18181b', trim: '#ffd84a', shorts: '#09090b', hair: '#ffd84a', shoes: '#ffd84a', shoeAccent: '#ef4444', racket: '#ffe066' } },
    { name: '頭目 · 蒼穹女帝', opts: { sex: 'F', hairStyle: 'ponytail', bottom: 'Skirt', shirt: '#1e1b4b', trim: '#ffcf40', shorts: '#0f172a', hair: '#ffe082', shoes: '#ffcf40', shoeAccent: '#ec4899', racket: '#ffd84a' } },
  ],
};

// 競技場選卡結構化資訊：拆分為「核心效果」、「代價／限制」與「時間／標籤」，方便玩家一眼比較決策
function arenaCardInfo(card) {
  const actTag = (c) => (c.duration ? `${c.duration}s · CD ${c.cooldown}s` : `CD ${c.cooldown}s`);
  switch (card.id) {
    case 'shackles': return { tag: `${card.hitsNeeded} 拍解封`, effect: `累計擊球 ${card.hitsNeeded} 拍解放，反應／速度／力量／控制 +${card.bonus}`, cost: `解放前全能力 -${card.penalty}，解放後耐力永久 -${card.staminaTax}` };
    case 'shine':    return { tag: actTag(card), effect: '全屬性 +22%', cost: '無額外代價' };
    case 'gale':     return { tag: '常駐被動', effect: '速度 +22%、反應 +8%', cost: '力量 -25、控制 -15' };
    case 'cannon':   return { tag: '常駐被動', effect: '力量 +24%', cost: '速度 -20、耐力 -20' };
    case 'pinpoint': return { tag: '常駐被動', effect: '控制 +32%、反應 +12%', cost: '力量 -25' };
    case 'berserk':  return { tag: '落後觸發', effect: '落後時每差 1 分全屬性 +5%（最高 +25%）', cost: '領先或平手不生效' };
    case 'rhythm':   return { tag: '連擊疊加', effect: '同回合每連擊 1 拍全屬性 +3%（最高 +18%）', cost: `全能力 -${card.penalty}，連擊越長每拍越耗體力（最多 +${card.tireMax}）` };
    case 'dash':     return { tag: actTag(card), effect: '速度 +38%、反應 +22%', cost: `開啟耗體 ${card.staminaCost}` };
    case 'revive':   return { tag: actTag(card), effect: '回體 +35 並解力竭，耐力 +45%', cost: '期間力量 -15%' };
    case 'hammer':   return { tag: actTag(card), effect: '力量 +36%', cost: '期間速度 -15%' };
    case 'focus':    return { tag: actTag(card), effect: '反應 +35%、控制 +42%', cost: '期間力量 -10%' };
    case 'surge':    return { tag: actTag(card), effect: '全屬性 +36%', cost: '結束後虛弱 5s（全屬性 -22%）' };
    case 'aegis':    return { tag: '常駐被動', effect: '耐力 +30%、反應 +16%', cost: '力量 -20、速度 -15' };
    case 'momentum': return { tag: '領先觸發', effect: '領先時每多 1 分全屬性 +4%（最高 +20%）', cost: '落後時全屬性 -10%' };
    case 'mastery':  return { tag: '完美觸發', effect: 'PERFECT 回體 +6 並全屬性 +12%（4s）', cost: `失誤額外耗體 ${card.missStaminaCost}` };
    case 'swallow':  return { tag: '低體觸發', effect: '體力 < 60 時速 +22%、反 +20%、耐 +25%', cost: '體力 > 60 時力量 -10%' };
    case 'netlord':  return { tag: '網前專精', effect: '離網 3.2m 內反 +22%、控 +32%、速 +10%', cost: '力量 -20、耐力 -10' };
    case 'charge':   return { tag: actTag(card), effect: '全屬性 +16%（短冷卻快節奏）', cost: `開啟耗體 ${card.staminaCost}` };
    case 'blaze':    return { tag: actTag(card), effect: '速度 +28%、力量 +28%', cost: `期間每秒額外耗體 ${card.staminaPerSec}` };
    case 'bastion':  return { tag: actTag(card), effect: '耐力 +50%、反應 +32%、控制 +25%', cost: '期間力量 -20%' };
    case 'hawkeye':  return { tag: actTag(card), effect: '控制 +55%、力量 +18%', cost: '期間速度 -15%' };
    case 'dawn':     return { tag: actTag(card), effect: '回體 +25 解力竭，速／力／反 +22%', cost: '開啟前體力高於 50 會先降至 50' };
    case 'vampire':  return { tag: '擊球吸體', effect: '每次擊球吸取對手 4–7 體力', cost: '耐力 -10' };
    case 'skywalker':return { tag: '空中專精', effect: '起跳耗體減半，滯空力 +38%、控 +28%、反 +20%', cost: '站在地面時速度 -12%' };
    case 'phoenix':  return { tag: '瀕危重生', effect: '體力 < 15 瞬間回體 +50，全屬性 +20%（5s）', cost: '耐力 -10（每回合限 1 次）' };
    case 'gambler':  return { tag: '每球抽籤', effect: '40% 全屬 +16% · 15% 大獎 +34%', cost: '45% 厄運全屬性 -22%' };
    case 'mirror':   return { tag: '反制主動', effect: '對手開主動技回體 +10、全屬性 +24%', cost: '基礎全能力 -5' };
    case 'acrobat':  return { tag: '魚躍專精', effect: '反應 +20%，魚躍成功回體 +18、速 +28%、力 +20%', cost: '力量 -20、控制 -10' };
    case 'baseline': return { tag: '後場專精', effect: '離網 4.2m 外力 +24%、控 +22%、耐 +18%', cost: '前場 4.2m 內速 -18%、控 -18%' };
    case 'clutch':   return { tag: '焦灼專精', effect: '平手或分差 1 分以內全屬性 +16%', cost: '分差 3 分以上全屬性 -12%' };
    case 'assassin': return { tag: '開局速攻', effect: '每回合前 3 拍力 +20%、速 +16%、控 +18%', cost: '第 5 拍起全屬性 -15%' };
    case 'chrono':   return { tag: actTag(card), effect: '羽球減速至 70% 子彈時間，反 +18%、速 +12%', cost: `開啟耗體 ${card.staminaCost}` };
    case 'gravity':  return { tag: actTag(card), effect: '壓制對手速 -18%、耐 -20% 並持續扣體', cost: '期間自身速度 -15%' };
    case 'blink':    return { tag: actTag(card), effect: '瞬移至來球落點附近，反 +28%、控 +22%', cost: `開啟耗體 ${card.staminaCost}` };
    case 'overclock':return { tag: actTag(card), effect: '其他技能冷卻 -9s，速度／反應 +20%', cost: `開啟耗體 ${card.staminaCost}` };
    case 'mirage':   return { tag: actTag(card), effect: '隱匿落點並干擾對手，自身控制 +30%', cost: '期間自身力量 -15%' };
    case 'thunder':  return { tag: actTag(card), effect: '下一記擊球力量 +45%、控制 +30%', cost: `開啟耗體 ${card.staminaCost}（5s 內有效）` };
    case 'sacrifice':return { tag: actTag(card), effect: '全屬性 +26%~+40%（獻祭越多越強）', cost: '立即獻祭當前 50% 體力' };
    case 'vortex':   return { tag: actTag(card), effect: '吸取對手 20 體力，速度 +18%', cost: '期間自身控制 -18%' };
    case 'zen':      return { tag: actTag(card), effect: '耐力 +65% 並持續回體，控制 +45%', cost: '期間速度 -12%、力量 -12%' };
    case 'ace':      return { tag: '發球專精', effect: '發球局全屬性 +24%，發球得分回體 +20', cost: '耐力 -10' };
    case 'marathon': return { tag: '長戰爆發', effect: '回合 6s 後耐 +45%、速/反 +16% 並持續回體', cost: '回合前 6s 速度 -10%' };
    case 'sniper':   return { tag: '靜止鎖定', effect: '站穩（移速 < 1.4）控制 +38%、力量 +18%', cost: '速度 -15' };
    case 'phantom':  return { tag: '疾跑殘影', effect: '高速移動速 +18%、反 +26%、控 +14%', cost: '力量 -20' };
    case 'streak':   return { tag: '連勝滾球', effect: '每連勝 1 分全屬性 +6%（最高 +24%）', cost: '失分歸零且下回合全屬性 -8%' };
    case 'vengeance':return { tag: '失分反撲', effect: '失分下回合力 +26%、速 +18%、反 +16%', cost: '得分下回合力量 -8%' };
    case 'sideline': return { tag: '邊線專精', effect: '靠邊線控 +34%、反 +22%、速 +12%', cost: '站中路力量 -10%' };
    case 'anchor':   return { tag: '中場核心', effect: '守中場核心區全屬性 +15%', cost: '偏離中路控制 -12%' };
    case 'titan':    return { tag: '高體巨像', effect: '體力 ≥ 55 時力量 +30%、耐力 +35%', cost: '速度 -25、反應 -10' };
    case 'feather':  return { tag: '輕盈步法', effect: '耐力 +38%、速度 +18%，每球開球回體 +15', cost: '力量 -20、控制 -10' };
    case 'breaker':  return { tag: '壓制高體', effect: '對手高體時力 +22%、速 +12% 並擊球削體 4', cost: '對手體力 < 50 時自身力量 -8%' };
    case 'executioner':return { tag: '低體收割', effect: '對手低體或力竭時力 +26%、速 +20%、控 +18%', cost: '對手體力 ≥ 65 時速度 -8%' };
    case 'counter':  return { tag: '防反截擊', effect: '接重球後 3.5s 反 +30%、速 +20%、力 +20%', cost: '耐力 -15' };
    case 'combo':    return { tag: '連續完美', effect: '連打 PERFECT 每層全屬性 +7%（最高 +28%）', cost: '失誤歸零並扣 4 體力' };
    case 'duelist':  return { tag: '決勝專精', effect: '10 分後或殘命 ≤ 4 全屬 +20%、擊球回體 +3', cost: '控制 -10' };
    case 'meteor':   return { tag: actTag(card), effect: '力量 +48% 超重殺爆發', cost: `開啟耗體 ${card.staminaCost}，結束虛弱 3s 速度 -15%` };
    case 'windwalk': return { tag: actTag(card), effect: '解力竭，速度 +32%、耐力 +80%', cost: '期間力量 -15%' };
    case 'magnet':   return { tag: actTag(card), effect: '反應 +52%（揮拍判定擴大）、控制 +20%', cost: `開啟耗體 ${card.staminaCost}，期間速度 -10%` };
    case 'frost':    return { tag: actTag(card), effect: '對手速度 -24%、反應 -16%', cost: `開啟耗體 ${card.staminaCost}，期間自身控制 -12%` };
    case 'inferno':  return { tag: actTag(card), effect: '力 +28%、速 +18%，對手每秒流失 7 體力', cost: `期間每秒消耗自身 ${card.staminaPerSec} 體力` };
    case 'pulse':    return { tag: actTag(card), effect: '全隊回體 +22 解力竭，耐 +35%、速 +16%', cost: '期間力量 -12%' };
    case 'shadow':   return { tag: actTag(card), effect: '瞬移回中場核心，速 +30%、力 +22%', cost: `開啟耗體 ${card.staminaCost}` };
    case 'lockon':   return { tag: actTag(card), effect: '下一記擊球控制 +75%、反應 +40%', cost: `開啟耗體 ${card.staminaCost}（6s 內有效）` };
    case 'shatter':  return { tag: actTag(card), effect: '立即削對手 18 體，對手力/控 -22%', cost: `開啟耗體 ${card.staminaCost}，期間耐力 -15%` };
    case 'eclipse':  return { tag: actTag(card), effect: '隱匿落點並壓制對手全屬性 -16%', cost: '期間自身速度 -12%、反應 -10%' };
    case 'encore':   return { tag: actTag(card), effect: '其他技能冷卻 -20s，反應 +22%', cost: `開啟耗體 ${card.staminaCost}` };
    case 'tempest':  return { tag: actTag(card), effect: '力量 +34%、速度 +30% 狂暴進攻', cost: `開啟耗體 ${card.staminaCost}，期間控制 -22%` };
    case 'sanctuary':return { tag: actTag(card), effect: '解力竭、每秒回體 +6，耐 +55%、反 +28%', cost: '期間力量 -18%' };
    case 'roulette': return { tag: actTag(card), effect: '45% 全屬 +28% · 25% 頭獎 +42% 並回體 25', cost: '30% 反噬全屬性 -16%' };
    case 'overdrive':return { tag: actTag(card), effect: '回體 +20，全屬 +30% 並羽球減速至 82%', cost: '結束疲勞 4s：速度 -18%、耐力 -25%' };
    default:         return { tag: '', effect: '', cost: '' };
  }
}

function arenaCardInfoEn(card) {
  const act = card.duration ? `${card.duration}s · CD ${card.cooldown}s` : `CD ${card.cooldown}s`;
  switch (card.id) {
    case 'shackles': return { tag: `${card.hitsNeeded} hits`, effect: `Land ${card.hitsNeeded} hits to break free: React / Speed / Power / Control +${card.bonus}`, cost: `All stats -${card.penalty} until released, then Endurance -${card.staminaTax} for good` };
    case 'shine': return { tag: act, effect: 'All stats +22%', cost: 'None' };
    case 'gale': return { tag: 'Passive', effect: 'Speed +22%, React +8%', cost: 'Power -25, Control -15' };
    case 'cannon': return { tag: 'Passive', effect: 'Power +24%', cost: 'Speed -20, Endurance -20' };
    case 'pinpoint': return { tag: 'Passive', effect: 'Control +32%, React +12%', cost: 'Power -25' };
    case 'berserk': return { tag: 'Trailing', effect: 'All stats +5% per point behind (max +25%)', cost: 'No effect when ahead or tied' };
    case 'rhythm': return { tag: 'Rally stack', effect: 'All stats +3% per hit in a rally (max +18%)', cost: `All stats -${card.penalty}; longer streaks cost more stamina per hit (up to +${card.tireMax})` };
    case 'dash': return { tag: act, effect: 'Speed +38%, React +22%', cost: `Costs ${card.staminaCost} stamina` };
    case 'revive': return { tag: act, effect: 'Restore 35 stamina, clear exhaustion, Endurance +45%', cost: 'Power -15% while active' };
    case 'hammer': return { tag: act, effect: 'Power +36%', cost: 'Speed -15% while active' };
    case 'focus': return { tag: act, effect: 'React +35%, Control +42%', cost: 'Power -10% while active' };
    case 'surge': return { tag: act, effect: 'All stats +36%', cost: 'Weakened 5s after (all stats -22%)' };
    case 'aegis': return { tag: 'Passive', effect: 'Endurance +30%, React +16%', cost: 'Power -20, Speed -15' };
    case 'momentum': return { tag: 'Leading', effect: 'All stats +4% per point ahead (max +20%)', cost: 'All stats -10% while trailing' };
    case 'mastery': return { tag: 'On PERFECT', effect: 'PERFECT restores 6 stamina, all stats +12% (4s)', cost: `Mistimed hits cost ${card.missStaminaCost} extra stamina` };
    case 'swallow': return { tag: 'Low stamina', effect: 'Below 60 stamina: Speed +22%, React +20%, Endurance +25%', cost: 'Power -10% above 60 stamina' };
    case 'netlord': return { tag: 'Net play', effect: 'Within 3.2m of net: React +22%, Control +32%, Speed +10%', cost: 'Power -20, Endurance -10' };
    case 'charge': return { tag: act, effect: 'All stats +16% (short cooldown)', cost: `Costs ${card.staminaCost} stamina` };
    case 'blaze': return { tag: act, effect: 'Speed +28%, Power +28%', cost: `Drains ${card.staminaPerSec} extra stamina/s` };
    case 'bastion': return { tag: act, effect: 'Endurance +50%, React +32%, Control +25%', cost: 'Power -20% while active' };
    case 'hawkeye': return { tag: act, effect: 'Control +55%, Power +18%', cost: 'Speed -15% while active' };
    case 'dawn': return { tag: act, effect: 'Restore 25, clear exhaustion, Speed / Power / React +22%', cost: 'Stamina above 50 drops to 50 first' };
    case 'vampire': return { tag: 'On hit', effect: 'Each hit steals 4–7 stamina from the opponent', cost: 'Endurance -10' };
    case 'skywalker': return { tag: 'Airborne', effect: 'Jumps cost half; in the air Power +38%, Control +28%, React +20%', cost: 'Speed -12% on the ground' };
    case 'phoenix': return { tag: 'Rebirth', effect: 'Below 15 stamina: restore 50, all stats +20% (5s)', cost: 'Endurance -10 (once per rally)' };
    case 'gambler': return { tag: 'Each rally', effect: '40%: all stats +16% · 15%: +34%', cost: '45%: all stats -22%' };
    case 'mirror': return { tag: 'Counter', effect: 'When the opponent uses an active: restore 10, all stats +24%', cost: 'Base stats -5' };
    case 'acrobat': return { tag: 'Dives', effect: 'React +20%; a dive save restores 18, Speed +28%, Power +20%', cost: 'Power -20, Control -10' };
    case 'baseline': return { tag: 'Back court', effect: 'Beyond 4.2m from net: Power +24%, Control +22%, Endurance +18%', cost: 'Within 4.2m: Speed -18%, Control -18%' };
    case 'clutch': return { tag: 'Close score', effect: 'All stats +16% when tied or within 1 point', cost: 'All stats -12% at a 3+ point gap' };
    case 'assassin': return { tag: 'Fast start', effect: 'First 3 hits of a rally: Power +20%, Speed +16%, Control +18%', cost: 'All stats -15% from the 5th hit' };
    case 'chrono': return { tag: act, effect: 'Shuttle slows to 70%, React +18%, Speed +12%', cost: `Costs ${card.staminaCost} stamina` };
    case 'gravity': return { tag: act, effect: 'Opponent Speed -18%, Endurance -20% and drains stamina', cost: 'Own Speed -15% while active' };
    case 'blink': return { tag: act, effect: 'Teleport near the landing spot, React +28%, Control +22%', cost: `Costs ${card.staminaCost} stamina` };
    case 'overclock': return { tag: act, effect: 'Other cooldowns -9s, Speed / React +20%', cost: `Costs ${card.staminaCost} stamina` };
    case 'mirage': return { tag: act, effect: 'Hides your landing spot, disrupts the opponent, Control +30%', cost: 'Own Power -15% while active' };
    case 'thunder': return { tag: act, effect: 'Next hit: Power +45%, Control +30%', cost: `Costs ${card.staminaCost} stamina (within 5s)` };
    case 'sacrifice': return { tag: act, effect: 'All stats +26% to +40% (more spent, stronger)', cost: 'Spends 50% of current stamina' };
    case 'vortex': return { tag: act, effect: 'Steal 20 stamina, Speed +18%', cost: 'Own Control -18% while active' };
    case 'zen': return { tag: act, effect: 'Endurance +65%, steady recovery, Control +45%', cost: 'Speed -12%, Power -12% while active' };
    case 'ace': return { tag: 'Serving', effect: 'All stats +24% when your side serves; aces restore 20', cost: 'Endurance -10' };
    case 'marathon': return { tag: 'Long rallies', effect: 'After 6s: Endurance +45%, Speed / React +16%, steady recovery', cost: 'Speed -10% for the first 6s' };
    case 'sniper': return { tag: 'Standing still', effect: 'Feet set (speed < 1.4): Control +38%, Power +18%', cost: 'Speed -15' };
    case 'phantom': return { tag: 'Sprinting', effect: 'Moving fast: Speed +18%, React +26%, Control +14%', cost: 'Power -20' };
    case 'streak': return { tag: 'Win streak', effect: 'All stats +6% per point in a row (max +24%)', cost: 'Resets on a lost point; all stats -8% next rally' };
    case 'vengeance': return { tag: 'After a loss', effect: 'Rally after a lost point: Power +26%, Speed +18%, React +16%', cost: 'Power -8% after winning a point' };
    case 'sideline': return { tag: 'Sidelines', effect: 'Near a sideline: Control +34%, React +22%, Speed +12%', cost: 'Power -10% in the middle' };
    case 'anchor': return { tag: 'Center court', effect: 'All stats +15% while holding center', cost: 'Control -12% away from center' };
    case 'titan': return { tag: 'High stamina', effect: 'At 55+ stamina: Power +30%, Endurance +35%', cost: 'Speed -25, React -10' };
    case 'feather': return { tag: 'Light feet', effect: 'Endurance +38%, Speed +18%, restore 15 each rally', cost: 'Power -20, Control -10' };
    case 'breaker': return { tag: 'Vs high stamina', effect: 'Opponent high on stamina: Power +22%, Speed +12%, hits drain 4', cost: 'Own Power -8% if opponent is below 50' };
    case 'executioner': return { tag: 'Vs low stamina', effect: 'Opponent low or exhausted: Power +26%, Speed +20%, Control +18%', cost: 'Speed -8% if opponent is at 65+' };
    case 'counter': return { tag: 'Counter-hit', effect: '3.5s after returning a hard shot: React +30%, Speed / Power +20%', cost: 'Endurance -15' };
    case 'combo': return { tag: 'PERFECT chain', effect: 'All stats +7% per PERFECT in a row (max +28%)', cost: 'A mistimed hit resets it and costs 4 stamina' };
    case 'duelist': return { tag: 'Endgame', effect: 'At 10+ points or 4 or fewer lives: all stats +20%, hits restore 3', cost: 'Control -10' };
    case 'meteor': return { tag: act, effect: 'Power +48%', cost: `Costs ${card.staminaCost} stamina; Speed -15% for 3s after` };
    case 'windwalk': return { tag: act, effect: 'Clear exhaustion, Speed +32%, Endurance +80%', cost: 'Power -15% while active' };
    case 'magnet': return { tag: act, effect: 'React +52% (wider reach), Control +20%', cost: `Costs ${card.staminaCost} stamina; Speed -10% while active` };
    case 'frost': return { tag: act, effect: 'Opponent Speed -24%, React -16%', cost: `Costs ${card.staminaCost} stamina; own Control -12%` };
    case 'inferno': return { tag: act, effect: 'Power +28%, Speed +18%, opponent loses 7 stamina/s', cost: `Costs you ${card.staminaPerSec} stamina/s` };
    case 'pulse': return { tag: act, effect: 'Team restores 22, clear exhaustion, Endurance +35%, Speed +16%', cost: 'Power -12% while active' };
    case 'shadow': return { tag: act, effect: 'Teleport to center, Speed +30%, Power +22%', cost: `Costs ${card.staminaCost} stamina` };
    case 'lockon': return { tag: act, effect: 'Next hit: Control +75%, React +40%', cost: `Costs ${card.staminaCost} stamina (within 6s)` };
    case 'shatter': return { tag: act, effect: 'Drain 18 stamina; opponent Power / Control -22%', cost: `Costs ${card.staminaCost} stamina; Endurance -15% while active` };
    case 'eclipse': return { tag: act, effect: 'Hides landing spots, opponent all stats -16%', cost: 'Own Speed -12%, React -10%' };
    case 'encore': return { tag: act, effect: 'Other cooldowns -20s, React +22%', cost: `Costs ${card.staminaCost} stamina` };
    case 'tempest': return { tag: act, effect: 'Power +34%, Speed +30%', cost: `Costs ${card.staminaCost} stamina; Control -22% while active` };
    case 'sanctuary': return { tag: act, effect: 'Clear exhaustion, +6 stamina/s, Endurance +55%, React +28%', cost: 'Power -18% while active' };
    case 'roulette': return { tag: act, effect: '45%: all stats +28% · 25%: +42% and restore 25', cost: '30%: all stats -16%' };
    case 'overdrive': return { tag: act, effect: 'Restore 20, all stats +30%, shuttle slows to 82%', cost: 'Tired 4s after: Speed -18%, Endurance -25%' };
    default: return { tag: '', effect: '', cost: '' };
  }
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function drawDraftChoices(ownedSkills = [], count = 3) {
  const owned = new Set((ownedSkills || []).filter(Boolean));
  const pool = SKILL_CARDS.filter((c) => !owned.has(c.id)).map((c) => c.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

function drawEnemySkills(count) {
  if (count <= 0) return [];
  // 對手避免帶對 AI 無意義的 mirage，其他卡皆可隨機
  const pool = SKILL_CARDS.filter((c) => c.id !== 'mirage').map((c) => c.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

function nodeLives(type, layer, diff) {
  const bonus = diff?.lifeBonus || 0;
  if (type === 'boss') return 7 + bonus;
  if (type === 'miniboss') return 5 + bonus;
  if (type === 'elite') return 5 + bonus;
  if (type === 'normal') return (layer <= 3 ? 3 : 4) + bonus;
  return 0;
}

function buildNodeEnemy(type, layer, diff) {
  if (type === 'rest') return null;
  const themes = OPPONENT_THEMES[type] || OPPONENT_THEMES.normal;
  const primary = pickRandom(themes);
  const secondaryPool = themes.filter((x) => x !== primary);
  const secondary = secondaryPool.length ? pickRandom(secondaryPool) : primary;

  // 隨層數、階級與選擇的競技場難度平滑遞增的能力值（玩家固定 50 + 技能卡構築）
  let baseStat;
  let skCount;
  if (type === 'boss') {
    baseStat = 78;
    skCount = 3;
  } else if (type === 'miniboss') {
    baseStat = 64;
    skCount = 2;
  } else if (type === 'elite') {
    baseStat = layer < 4 ? 54 : 68;
    skCount = 2;
  } else {
    baseStat = Math.round(32 + layer * 3.4);
    skCount = layer === 0 ? 0 : layer <= 3 ? 1 : 2;
  }
  baseStat += (diff?.statOffset || 0);
  skCount = Math.max(0, Math.min(3, skCount + (layer === 0 && (diff?.skillBonus || 0) < 0 ? 0 : (diff?.skillBonus || 0))));

  const jitter = () => Math.round((Math.random() - 0.5) * 8);
  const clampStat = (v) => Math.max(18, Math.min(108, v));
  const stats = {
    stamina: clampStat(baseStat + jitter()),
    react:   clampStat(baseStat + jitter()),
    speed:   clampStat(baseStat + jitter()),
    power:   clampStat(baseStat + jitter()),
    aim:     clampStat(baseStat + jitter()),
  };
  const skills = drawEnemySkills(skCount);
  const partnerSkills = drawEnemySkills(Math.max(0, skCount - 1));

  return {
    name: primary.name,
    partnerName: secondary.name === primary.name ? `${secondary.name} 搭檔` : secondary.name,
    lives: nodeLives(type, layer, diff),
    stats,
    skills,
    partnerSkills,
    appearance: primary.opts,
    partnerAppearance: secondary.opts,
  };
}

// 生成整張固定 10 層分岔 DAG（開局生成、全趟不變、無交叉邊、所有節點可達頭目）
export function generateArenaRun(format = 'singles', difficulty = 2) {
  const diff = getArenaDifficulty(difficulty);
  const layerLayouts = [
    // layer 0 (第 1 層)：2 個普通起點
    [0.28, 0.72],
    // layer 1 (第 2 層)：3 條分岔
    [0.18, 0.50, 0.82],
    // layer 2 (第 3 層)：3 條分岔
    [0.18, 0.50, 0.82],
    // layer 3 (第 4 層)：3 條分岔（首領前）
    [0.18, 0.50, 0.82],
    // layer 4 (第 5 層)：中段首領（匯聚點）
    [0.50],
    // layer 5 (第 6 層)：3 條分岔
    [0.18, 0.50, 0.82],
    // layer 6 (第 7 層)：3 條分岔
    [0.18, 0.50, 0.82],
    // layer 7 (第 8 層)：3 條分岔
    [0.18, 0.50, 0.82],
    // layer 8 (第 9 層)：3 條分岔（頭目前）
    [0.18, 0.50, 0.82],
    // layer 9 (第 10 層)：最終頭目（頂點）
    [0.50],
  ];

  const layers = [];
  const nodes = {};

  for (let row = 0; row < ARENA_LAYERS; row++) {
    const xs = layerLayouts[row];
    const rowTypes = new Array(xs.length).fill('normal');

    if (row === 4) {
      rowTypes[0] = 'miniboss';
    } else if (row === 9) {
      rowTypes[0] = 'boss';
    } else if (row === 0) {
      rowTypes.fill('normal');
    } else if (row === 1) {
      rowTypes.fill('normal');
      if (Math.random() < 0.45) rowTypes[Math.floor(Math.random() * 3)] = 'rest';
    } else if (row === 2) {
      const eCol = Math.floor(Math.random() * 3);
      rowTypes[eCol] = 'elite';
      const others = [0, 1, 2].filter((c) => c !== eCol);
      if (Math.random() < 0.6) rowTypes[pickRandom(others)] = 'rest';
    } else if (row === 3) {
      // 首領前保證至少 1 個休息點、1 個菁英
      const perm = [0, 1, 2].sort(() => Math.random() - 0.5);
      rowTypes[perm[0]] = 'rest';
      rowTypes[perm[1]] = 'elite';
      rowTypes[perm[2]] = Math.random() < 0.45 ? 'rest' : 'normal';
    } else if (row === 5) {
      const perm = [0, 1, 2].sort(() => Math.random() - 0.5);
      rowTypes[perm[0]] = 'normal';
      rowTypes[perm[1]] = 'normal';
      rowTypes[perm[2]] = Math.random() < 0.5 ? 'elite' : 'rest';
    } else if (row === 6 || row === 7) {
      const perm = [0, 1, 2].sort(() => Math.random() - 0.5);
      rowTypes[perm[0]] = 'elite';
      rowTypes[perm[1]] = 'rest';
      rowTypes[perm[2]] = Math.random() < 0.5 ? 'elite' : 'normal';
    } else if (row === 8) {
      // 頭目前保證 2 休息 + 1 菁英（或 1 休息 + 2 菁英）讓玩家能選擇最後補血或拚卡
      const perm = [0, 1, 2].sort(() => Math.random() - 0.5);
      rowTypes[perm[0]] = 'rest';
      rowTypes[perm[1]] = 'elite';
      rowTypes[perm[2]] = Math.random() < 0.65 ? 'rest' : 'normal';
    }

    const rowIds = [];
    for (let col = 0; col < xs.length; col++) {
      const id = `r${row}c${col}`;
      const type = rowTypes[col];
      const node = {
        id,
        row,
        col,
        x: xs[col],
        type,
        next: [],
        enemy: buildNodeEnemy(type, row, diff),
        draftOffers: null,
        draftDone: false,
      };
      nodes[id] = node;
      rowIds.push(id);
    }
    layers.push(rowIds);
  }

  // 建立無交叉、連通的分岔邊
  for (let row = 0; row < ARENA_LAYERS - 1; row++) {
    const cur = layers[row];
    const nxt = layers[row + 1];
    if (nxt.length === 1) {
      for (const id of cur) nodes[id].next.push(nxt[0]);
      continue;
    }
    if (cur.length === 1) {
      nodes[cur[0]].next.push(...nxt);
      continue;
    }
    if (cur.length === 2 && nxt.length === 3) {
      nodes[cur[0]].next.push(nxt[0], nxt[1]);
      nodes[cur[1]].next.push(nxt[1], nxt[2]);
      continue;
    }
    // 3 → 3：維持平面不交叉，每點連向同欄＋至多一個相鄰欄，保證所有目標皆有入邊
    const inDeg = [0, 0, 0];
    const addEdge = (ci, ni) => {
      const nid = nxt[ni];
      if (!nodes[cur[ci]].next.includes(nid)) {
        nodes[cur[ci]].next.push(nid);
        inDeg[ni]++;
      }
    };
    addEdge(0, 0);
    addEdge(1, 1);
    addEdge(2, 2);
    // 隨機加入不交叉斜邊（(0→1) 與 (1→0) 二選一；(1→2) 與 (2→1) 二選一）
    if (Math.random() < 0.55) addEdge(0, 1);
    else if (Math.random() < 0.7) addEdge(1, 0);
    if (Math.random() < 0.55) addEdge(2, 1);
    else if (Math.random() < 0.7) addEdge(1, 2);
    for (let ni = 0; ni < 3; ni++) {
      if (inDeg[ni] === 0) addEdge(ni, ni);
    }
  }

  return {
    id: `run-${Date.now().toString(36)}`,
    format: format === 'doubles' ? 'doubles' : 'singles',
    difficulty: diff.level,
    maxLives: ARENA_MAX_LIVES,
    lives: ARENA_MAX_LIVES,
    playerSkills: [null, null, null],
    partnerSkills: [null, null, null],
    layers,
    nodes,
    currentNodeId: null,
    clearedIds: [],
    pathIds: [],
    status: 'active',    // 'active' | 'won' | 'lost'
    wins: 0,
    totalPointsWon: 0,
    totalPointsLost: 0,
  };
}

export function getAvailableNodeIds(run) {
  if (!run || run.status !== 'active') return [];
  const ids = run.currentNodeId ? (run.nodes[run.currentNodeId]?.next || []) : (run.layers[0] || []);
  const locked = ids.filter((id) => run.nodes[id]?.draftDone || run.nodes[id]?.draftStep);
  return locked.length ? locked : [...ids];
}

export function loadArenaRun() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const run = JSON.parse(raw);
    if (!run || run.status !== 'active' || !Array.isArray(run.layers) || !run.nodes) return null;
    if (typeof run.lives !== 'number' || run.lives <= 0) return null;
    return run;
  } catch {
    return null;
  }
}

export function saveArenaRun(run) {
  try {
    if (!run || run.status !== 'active') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(run));
  } catch { /* ignore */ }
}

export function clearArenaRun() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

// 對手名稱：資料存中文，顯示時才翻譯
const PARTNER_SUFFIX = ' 搭檔';
function enemyName(name = '') {
  return name.endsWith(PARTNER_SUFFIX)
    ? tf('{name} 搭檔', { name: t(name.slice(0, -PARTNER_SUFFIX.length)) })
    : t(name);
}
const enemyTitle = (e, doubles) => (doubles ? tf('{name} 雙人組', { name: enemyName(e?.name) }) : enemyName(e?.name));
const floorText = (n) => tf('第 {n} 層', { n });

export function buildArenaMatchContext(run, node, onBattleEnd) {
  const doubles = run.format === 'doubles';
  const e = node.enemy;
  const cpuDiff = {
    name: e.name,
    ai: buildCpuAI(e.stats),
    skills: e.skills || [],
  };
  const cpu2Diff = doubles ? {
    name: e.partnerName,
    ai: buildCpuAI(e.stats),
    skills: e.partnerSkills || [],
  } : null;

  return {
    runId: run.id,
    nodeId: node.id,
    layer: node.row + 1,
    totalLayers: ARENA_LAYERS,
    nodeType: node.type,
    nodeLabel: NODE_META[node.type]?.label || '戰鬥',
    doubles,
    maxLives: run.maxLives,
    playerLives: run.lives,
    oppLives: e.lives,
    oppName: enemyTitle(e, doubles),
    oppLabel1: enemyName(e.name),
    oppLabel2: enemyName(e.partnerName),
    playerSkills: [...run.playerSkills],
    partnerSkills: [...run.partnerSkills],
    cpuDiff,
    cpu2Diff,
    cpuAppearance: e.appearance,
    cpu2Appearance: e.partnerAppearance,
    onBattleEnd,
  };
}

// ---------- UI 控制器 ----------
export function initArena({
  getSettings,
  getFormat,
  getDifficultyLevel,
  openModalById,
  closeModals,
  showScreen,
  onStartMatch,
  onStopMatch,
}) {
  const modalBox = $('#arena-modal-box');
  const mapStage = $('#ar-map-stage');
  const mapScroll = $('#ar-map-scroll');
  const livesEl = $('#ar-lives-val');
  const floorEl = $('#ar-floor-val');
  const formatEl = $('#ar-format-tag');
  const buildStrip = $('#ar-build-strip');
  const draftWrap = $('#ar-draft-wrap');
  const restWrap = $('#ar-rest-wrap');
  const summaryWrap = $('#ar-summary-wrap');
  const abandonBtn = $('#ar-abandon-btn');
  const cardSub = $('#mode-arena-sub');

  let run = loadArenaRun();
  let inBattle = false;
  let activeNodeId = null;
  let draftState = null;       // { nodeId, mode: 'battle' | 'rest', step: 'player' | 'partner', offers, selectedCardId }
  let abandonArmed = false;

  const setView = (v) => {
    if (modalBox) modalBox.dataset.view = v;
    if (abandonBtn) abandonBtn.style.display = (v === 'map' && run?.status === 'active') ? '' : 'none';
    abandonArmed = false;
    if (abandonBtn) abandonBtn.textContent = t('放棄挑戰');
  };

  const syncModeCard = () => {
    if (!cardSub) return;
    if (run && run.status === 'active') {
      const fmt = run.format === 'doubles' ? t('雙打') : t('單打');
      const d = getArenaDifficulty(run.difficulty);
      const cleared = run.clearedIds.length;
      cardSub.textContent = `${t('進行中')} · ${fmt} · ${t(d.name)} · ♥ ${run.lives}/${run.maxLives} · ${cleared}/${ARENA_LAYERS}`;
    } else {
      cardSub.textContent = t('10 條命分岔路線 · 戰前隨機選卡');
    }
  };

  const renderSlotStrip = (skills, ownerLabel = '', { highlightReplace = false, selectedCard = null } = {}) => {
    const slotsHtml = Array.from({ length: SKILL_SLOT_MAX }, (_, idx) => {
      const id = skills[idx];
      const card = id ? getSkillCard(id) : null;
      if (!card) {
        return `<div class="ar-slot empty" data-slot="${idx}"><span>+</span><small>${t('空槽')} ${idx + 1}</small></div>`;
      }
      const cls = `ar-slot filled ar-themed theme-${card.theme || card.id}${highlightReplace ? ' replaceable' : ''}`;
      return `
        <button type="button" class="${cls}" data-replace-slot="${idx}" ${highlightReplace ? '' : 'disabled'}>
          <span class="ar-slot-ic"><svg><use href="#i-${card.icon}"/></svg></span>
          <span class="ar-slot-name">${esc(t(card.name))}</span>
          ${highlightReplace && selectedCard ? `<em class="ar-slot-rep">${t('點擊替換')}</em>` : `<em class="ar-slot-kind">${card.kind === 'active' ? `${t('鍵')} ${idx + 1}` : t('被動')}</em>`}
        </button>`;
    }).join('');
    return `
      <div class="ar-slot-group">
        ${ownerLabel ? `<span class="ar-slot-owner">${esc(ownerLabel)}</span>` : ''}
        <div class="ar-slots">${slotsHtml}</div>
      </div>`;
  };

  const renderHeaderStats = () => {
    if (!run) return;
    if (livesEl) {
      livesEl.textContent = `${run.lives} / ${run.maxLives}`;
      livesEl.parentElement?.classList.toggle('low', run.lives <= 3);
    }
    if (floorEl) {
      const cur = run.currentNodeId ? (run.nodes[run.currentNodeId]?.row + 1) : 0;
      floorEl.textContent = `${cur} / ${ARENA_LAYERS}`;
    }
    if (formatEl) {
      const d = getArenaDifficulty(run.difficulty);
      formatEl.textContent = `${run.format === 'doubles' ? t('雙打 2v2') : t('單打 1v1')} · ${t(d.name)}`;
    }
    if (buildStrip) {
      const s = getSettings();
      const pname = (!s.playerName || s.playerName === '玩家') ? t('玩家') : s.playerName;
      const mname = (!s.partnerName || s.partnerName === '隊友') ? t('隊友') : s.partnerName;
      if (run.format === 'doubles') {
        buildStrip.innerHTML =
          renderSlotStrip(run.playerSkills, pname) +
          renderSlotStrip(run.partnerSkills, mname);
      } else {
        buildStrip.innerHTML = renderSlotStrip(run.playerSkills, t('已攜帶技能卡'));
      }
    }
  };

  // 繪製 10 層由下往上爬的分岔路線圖（含 SVG 路徑線）
  const renderMap = () => {
    if (!run || !mapStage) return;
    setView('map');
    renderHeaderStats();

    const avail = new Set(getAvailableNodeIds(run));
    const cleared = new Set(run.clearedIds || []);
    const pathSet = new Set(run.pathIds || []);

    const ROW_H = 82;
    const PAD_TOP = 46;
    const PAD_BOT = 48;
    const W = 540;
    const H = PAD_TOP + (ARENA_LAYERS - 1) * ROW_H + PAD_BOT;

    const posOf = (node) => ({
      x: Math.round(node.x * W),
      y: Math.round(PAD_TOP + (ARENA_LAYERS - 1 - node.row) * ROW_H),
    });

    // 畫 SVG 連線
    const edgeParts = [];
    for (let row = 0; row < ARENA_LAYERS - 1; row++) {
      for (const id of run.layers[row]) {
        const from = run.nodes[id];
        const p1 = posOf(from);
        for (const tid of from.next) {
          const to = run.nodes[tid];
          const p2 = posOf(to);
          const taken = pathSet.has(id) && pathSet.has(tid) && (run.pathIds.indexOf(tid) === run.pathIds.indexOf(id) + 1);
          const reachable = (run.currentNodeId === id && avail.has(tid));
          const cls = taken ? 'edge-taken' : reachable ? 'edge-avail' : 'edge-dim';
          const cy = (p1.y + p2.y) / 2;
          edgeParts.push(`<path class="ar-edge ${cls}" d="M${p1.x},${p1.y} C${p1.x},${cy} ${p2.x},${cy} ${p2.x},${p2.y}"/>`);
        }
      }
    }

    // 畫每層刻度標籤
    const floorMarks = [];
    for (let row = 0; row < ARENA_LAYERS; row++) {
      const y = Math.round(PAD_TOP + (ARENA_LAYERS - 1 - row) * ROW_H);
      const isHighlight = (row === 4 || row === 9);
      floorMarks.push(`<span class="ar-floor-mark${isHighlight ? ' major' : ''}" style="top:${y}px">F${row + 1}</span>`);
    }

    // 畫節點
    const nodeHtml = [];
    for (let row = 0; row < ARENA_LAYERS; row++) {
      for (const id of run.layers[row]) {
        const node = run.nodes[id];
        const meta = NODE_META[node.type];
        const p = posOf(node);
        const isCleared = cleared.has(id);
        const isCurrent = run.currentNodeId === id;
        const isAvail = avail.has(id);
        const stateCls = isCurrent ? 'is-current' : isCleared ? 'is-cleared' : isAvail ? 'is-avail' : 'is-locked';
        const sub = node.type === 'rest'
          ? `+${ARENA_REST_HEAL} ♥`
          : `♥ ${node.enemy.lives}`;
        nodeHtml.push(`
          <button type="button" class="ar-node ${meta.cls} ${stateCls}" data-node-id="${id}"
            style="left:${(node.x * 100).toFixed(1)}%;top:${p.y}px"
            ${isAvail ? '' : 'disabled'}
            title="${esc(`${t(meta.label)}${node.enemy ? ` · ${enemyName(node.enemy.name)} (♥${node.enemy.lives})` : ` · ${t('回復生命')} +${ARENA_REST_HEAL}`}`)}">
            <span class="ar-node-ic"><svg><use href="#i-${meta.icon}"/></svg></span>
            <span class="ar-node-lbl">${esc(t(meta.label))}</span>
            <span class="ar-node-sub">${isCleared ? '✓' : sub}</span>
          </button>`);
      }
    }

    mapStage.style.height = `${H}px`;
    mapStage.innerHTML = `
      <svg class="ar-edges-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        ${edgeParts.join('')}
      </svg>
      ${floorMarks.join('')}
      ${nodeHtml.join('')}
    `;

    // 自動捲動到可點擊的下一層位置
    requestAnimationFrame(() => {
      if (!mapScroll) return;
      const targetRow = run.currentNodeId ? Math.min(ARENA_LAYERS - 1, run.nodes[run.currentNodeId].row + 1) : 0;
      const targetY = PAD_TOP + (ARENA_LAYERS - 1 - targetRow) * ROW_H;
      mapScroll.scrollTop = Math.max(0, targetY - mapScroll.clientHeight * 0.62);
    });
  };

  // ---------- 戰前選卡（3 選 1，滿 3 張可替換或不換；雙打依序替玩家與隊友選） ----------
  const openDraft = (nodeId, mode = 'battle') => {
    const node = run?.nodes?.[nodeId];
    if (!node) return;
    activeNodeId = nodeId;
    if (!node.draftOffers) {
      node.draftOffers = {
        player: drawDraftChoices(run.playerSkills, 3),
        partner: run.format === 'doubles' ? drawDraftChoices(run.partnerSkills, 3) : [],
      };
      saveArenaRun(run);
    }
    draftState = {
      nodeId,
      mode,
      step: node.draftStep || 'player',   // 雙打選到一半關掉視窗，回來接著選隊友的
      selectedCardId: null,
    };
    renderDraft();
  };

  const renderDraft = () => {
    if (!run || !draftState || !draftWrap) return;
    setView('draft');
    renderHeaderStats();
    const node = run.nodes[draftState.nodeId];
    const isPartner = draftState.step === 'partner';
    const owned = isPartner ? run.partnerSkills : run.playerSkills;
    const isFull = owned.filter(Boolean).length >= SKILL_SLOT_MAX;
    const offers = (isPartner ? node.draftOffers?.partner : node.draftOffers?.player) || [];
    const s = getSettings();
    const pname = (!s.playerName || s.playerName === '玩家') ? t('玩家') : s.playerName;
    const mname = (!s.partnerName || s.partnerName === '隊友') ? t('隊友') : s.partnerName;
    const ownerName = isPartner ? mname : pname;

    let oppBanner = '';
    if (draftState.mode === 'battle' && node.enemy) {
      const meta = NODE_META[node.type];
      const enemySkHtml = (node.enemy.skills || []).map((id) => {
        const c = getSkillCard(id);
        return c ? `<span class="ar-opp-sk ar-themed theme-${c.theme || c.id}">${esc(t(c.name))}</span>` : '';
      }).join('') || `<span class="ar-opp-sk none">${t('無技能卡')}</span>`;
      oppBanner = `
        <div class="ar-opp-banner ${meta.cls}">
          <div class="ar-opp-left">
            <span class="ar-opp-tag">${floorText(node.row + 1)} · ${esc(t(meta.label))}</span>
            <b>${esc(enemyTitle(node.enemy, run.format === 'doubles'))}</b>
          </div>
          <div class="ar-opp-right">
            <span class="ar-opp-hp">♥ ${node.enemy.lives}</span>
            <div class="ar-opp-sks">${enemySkHtml}</div>
          </div>
        </div>`;
    } else {
      oppBanner = `
        <div class="ar-opp-banner n-rest">
          <div class="ar-opp-left">
            <span class="ar-opp-tag">${floorText(node.row + 1)} · ${t('休息營地')}</span>
            <b>${t('戰術整備 · 選擇一張技能卡')}</b>
          </div>
        </div>`;
    }

    const stepBadge = run.format === 'doubles'
      ? `<span class="ar-step-pill">${isPartner ? `2 / 2 · ${esc(mname)}` : `1 / 2 · ${esc(pname)}`}</span>`
      : '';

    const promptText = !isFull
      ? tf('為 {name} 挑選 1 張技能卡', { name: `<b>${esc(ownerName)}</b>` })
      : draftState.selectedCardId
        ? `${t('已選')} <b>${esc(t(getSkillCard(draftState.selectedCardId)?.name || ''))}</b> · ${t('請點擊下方卡槽替換')}`
        : `${esc(ownerName)} ${t('卡槽已滿 · 必選 1 張新卡並替換下方欄位')}`;

    const cardsHtml = offers.map((id) => {
      const card = getSkillCard(id);
      if (!card) return '';
      const picked = draftState.selectedCardId === id;
      const isAct = card.kind === 'active';
      const info = card.gen ? cardText(card) : getLang() === 'en' ? arenaCardInfoEn(card) : arenaCardInfo(card);
      return `
        <button type="button" class="ar-pick-card${picked ? ' selected' : ''}" data-pick-card="${id}">
          <div class="ar-pc-frame ar-themed theme-${card.theme || card.id}">
            <div class="ar-pc-top">
              <span class="ar-pc-kind ${isAct ? 'act' : 'pas'}">${isAct ? t('主動') : t('被動')}</span>
              <span class="ar-pc-meta">${esc(info.tag)}</span>
            </div>
            <div class="ar-pc-hero">
              <span class="ar-pc-ic"><svg><use href="#i-${card.icon}"/></svg></span>
              <div class="ar-pc-titles">
                <b class="ar-pc-name">${esc(t(card.name))}</b>
                <span class="ar-pc-en">${esc(card.en)}</span>
              </div>
            </div>
            <div class="ar-pc-panel">
              <div class="ar-pc-eff"><em>${t('效果')}</em><p class="ar-pc-desc">${esc(info.effect)}</p></div>
              <div class="ar-pc-cost"><em>${t('代價')}</em><span>${esc(info.cost)}</span></div>
            </div>
            <span class="ar-pc-cta">${!isFull ? t('選擇此卡') : picked ? t('已選取 ✓') : t('選取以替換')}</span>
          </div>
        </button>`;
    }).join('');

    draftWrap.innerHTML = `
      ${oppBanner}
      <div class="ar-draft-head">
        <div class="ar-draft-title">${stepBadge}<span>${promptText}</span></div>
      </div>
      <div class="ar-pick-grid">${cardsHtml}</div>
      <div class="ar-draft-foot">
        <span class="ar-draft-foot-lbl">${esc(ownerName)} · ${t('現有技能槽')}</span>
        <div class="ar-draft-slots">
          ${renderSlotStrip(owned, '', { highlightReplace: isFull && !!draftState.selectedCardId, selectedCard: draftState.selectedCardId })}
        </div>
      </div>
    `;
  };

  const finishDraftStep = () => {
    if (!run || !draftState) return;
    if (run.format === 'doubles' && draftState.step === 'player') {
      draftState.step = 'partner';
      run.nodes[draftState.nodeId].draftStep = 'partner';
      draftState.selectedCardId = null;
      saveArenaRun(run);
      renderDraft();
      return;
    }
    const node = run.nodes[draftState.nodeId];
    node.draftDone = true;
    const mode = draftState.mode;
    draftState = null;

    if (mode === 'rest') {
      completeRestNode(node.id);
    } else {
      saveArenaRun(run);
      launchNodeBattle(node.id);
    }
  };

  // ---------- 休息節點（回 3 條命 或 戰術選卡） ----------
  const openRest = (nodeId) => {
    const node = run?.nodes?.[nodeId];
    if (!node) return;
    activeNodeId = nodeId;
    setView('rest');
    renderHeaderStats();
    const afterLives = Math.min(run.maxLives, run.lives + ARENA_REST_HEAL);
    const gain = afterLives - run.lives;
    if (restWrap) {
      restWrap.innerHTML = `
        <div class="ar-rest-card">
          <span class="ar-rest-ic"><svg><use href="#i-revive"/></svg></span>
          <h3>${floorText(node.row + 1)} · ${t('休息營地')}</h3>
          <p>${t('喘口氣整備狀態，為接下來的硬仗做準備。')}</p>
          <div class="ar-rest-choices">
            <button type="button" class="ar-rest-opt heal" id="ar-rest-heal" ${gain <= 0 ? 'disabled' : ''}>
              <b>♥ ${t('回復生命')} +${ARENA_REST_HEAL}</b>
              <small>${gain > 0 ? `♥ ${run.lives} → ${afterLives} (${t('上限')} ${run.maxLives})` : `${t('生命已滿')} (♥ ${run.lives}/${run.maxLives})`}</small>
            </button>
            <button type="button" class="ar-rest-opt draft" id="ar-rest-draft">
              <b>✦ ${t('戰術選卡')}</b>
              <small>${t('從 3 張隨機技能卡挑選或替換 1 張')}</small>
            </button>
          </div>
        </div>`;
    }
  };

  const completeRestNode = (nodeId) => {
    if (!run) return;
    if (!run.clearedIds.includes(nodeId)) run.clearedIds.push(nodeId);
    if (!run.pathIds.includes(nodeId)) run.pathIds.push(nodeId);
    run.currentNodeId = nodeId;
    saveArenaRun(run);
    syncModeCard();
    renderMap();
  };

  // ---------- 進入 3D 競技場戰鬥 ----------
  const launchNodeBattle = (nodeId) => {
    const node = run?.nodes?.[nodeId];
    if (!node || !node.enemy) return;
    activeNodeId = nodeId;
    inBattle = true;
    closeModals(true);
    showScreen('hud');
    const ctx = buildArenaMatchContext(run, node, (res) => handleBattleEnd(nodeId, res));
    onStartMatch(ctx);
  };

  const handleBattleEnd = (nodeId, { won, remainingLives, myPoints, oppPoints }) => {
    inBattle = false;
    onStopMatch();
    if (!run) {
      showScreen('modes');
      return;
    }
    const node = run.nodes[nodeId];
    run.lives = Math.max(0, Math.min(run.maxLives, remainingLives));
    run.totalPointsWon += myPoints || 0;
    run.totalPointsLost += oppPoints || 0;

    if (won) {
      run.wins += 1;
      if (!run.clearedIds.includes(nodeId)) run.clearedIds.push(nodeId);
      if (!run.pathIds.includes(nodeId)) run.pathIds.push(nodeId);
      run.currentNodeId = nodeId;
      if (node?.type === 'boss' || node?.row === ARENA_LAYERS - 1) {
        run.status = 'won';
        clearArenaRun();
        syncModeCard();
        showScreen('modes');
        openModalById('arena');
        renderSummary(true, node);
        return;
      }
      saveArenaRun(run);
      syncModeCard();
      showScreen('modes');
      openModalById('arena');
      renderMap();
    } else {
      run.status = 'lost';
      clearArenaRun();
      syncModeCard();
      showScreen('modes');
      openModalById('arena');
      renderSummary(false, node);
    }
  };

  const renderSummary = (won, lastNode) => {
    if (!summaryWrap || !run) return;
    setView('summary');
    renderHeaderStats();
    const s = getSettings();
    const pname = (!s.playerName || s.playerName === '玩家') ? t('玩家') : s.playerName;
    const mname = (!s.partnerName || s.partnerName === '隊友') ? t('隊友') : s.partnerName;
    const buildHtml = run.format === 'doubles'
      ? renderSlotStrip(run.playerSkills, pname) + renderSlotStrip(run.partnerSkills, mname)
      : renderSlotStrip(run.playerSkills, t('最終構築'));
    summaryWrap.innerHTML = `
      <div class="ar-sum-card ${won ? 'win' : 'lose'}">
        <span class="ar-sum-badge">${won ? 'ARENA CHAMPION' : 'RUN ENDED'}</span>
        <h3>${won ? t('競技場通關！') : t('挑戰失敗')}</h3>
        <p>${won
          ? t('你擊敗了最終頭目，帶著勝利登頂競技場！')
          : `${tf('止步於第 {n} 層', { n: (lastNode?.row ?? 0) + 1 })} · ${esc(enemyName(lastNode?.enemy?.name))}`}</p>
        <div class="ar-sum-stats">
          <div><b>${run.clearedIds.length} / ${ARENA_LAYERS}</b><span>${t('通過層數')}</span></div>
          <div><b>${run.wins}</b><span>${t('擊敗對手')}</span></div>
          <div><b>♥ ${run.lives}</b><span>${t('剩餘命數')}</span></div>
          <div><b>${run.totalPointsWon} : ${run.totalPointsLost}</b><span>${t('總得失分')}</span></div>
        </div>
        <div class="ar-sum-build">${buildHtml}</div>
        <div class="ar-sum-actions">
          <button type="button" class="btn btn-primary" id="ar-new-run-btn">${t('再挑戰一趟')}</button>
          <button type="button" class="btn" id="ar-close-sum-btn">${t('返回模式選擇')}</button>
        </div>
      </div>`;
    run = null;
    syncModeCard();
  };

  // ---------- 事件監聽 ----------
  mapStage?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ar-node[data-node-id]');
    if (!btn || btn.disabled || !run) return;
    const id = btn.dataset.nodeId;
    const node = run.nodes[id];
    if (!node) return;
    uiSound('select', getSettings());
    if (node.type === 'rest') {
      if (node.draftStep) openDraft(id, 'rest');
      else openRest(id);
    } else if (node.draftDone) {
      // 中途退出重打：已選過本關卡技能直接進場，命數仍為開打前
      launchNodeBattle(id);
    } else {
      openDraft(id, 'battle');
    }
  });

  draftWrap?.addEventListener('click', (e) => {
    if (!run || !draftState) return;
    const isPartner = draftState.step === 'partner';
    const owned = isPartner ? run.partnerSkills : run.playerSkills;
    const emptyIdx = owned.findIndex((x) => !x);

    const pickBtn = e.target.closest('[data-pick-card]');
    if (pickBtn) {
      const cardId = pickBtn.dataset.pickCard;
      uiSound('select', getSettings());
      if (emptyIdx !== -1) {
        owned[emptyIdx] = cardId;
        finishDraftStep();
      } else {
        draftState.selectedCardId = draftState.selectedCardId === cardId ? null : cardId;
        renderDraft();
      }
      return;
    }

    const repBtn = e.target.closest('[data-replace-slot]');
    if (repBtn && !repBtn.disabled && draftState.selectedCardId) {
      const idx = +repBtn.dataset.replaceSlot;
      if (idx >= 0 && idx < SKILL_SLOT_MAX) {
        uiSound('select', getSettings());
        owned[idx] = draftState.selectedCardId;
        finishDraftStep();
      }
      return;
    }
  });

  restWrap?.addEventListener('click', (e) => {
    if (!run || !activeNodeId) return;
    if (e.target.closest('#ar-rest-heal')) {
      if (run.lives >= run.maxLives) return;
      uiSound('select', getSettings());
      run.lives = Math.min(run.maxLives, run.lives + ARENA_REST_HEAL);
      completeRestNode(activeNodeId);
      return;
    }
    if (e.target.closest('#ar-rest-draft')) {
      uiSound('select', getSettings());
      openDraft(activeNodeId, 'rest');
    }
  });

  summaryWrap?.addEventListener('click', (e) => {
    if (e.target.closest('#ar-new-run-btn')) {
      uiSound('start', getSettings());
      run = generateArenaRun(getFormat(), getDifficultyLevel?.() ?? 2);
      saveArenaRun(run);
      syncModeCard();
      renderMap();
    } else if (e.target.closest('#ar-close-sum-btn')) {
      uiSound('close', getSettings());
      closeModals(true);
    }
  });

  abandonBtn?.addEventListener('click', () => {
    if (!run) return;
    if (!abandonArmed) {
      abandonArmed = true;
      abandonBtn.textContent = t('確認放棄？');
      uiSound('select', getSettings());
      return;
    }
    uiSound('close', getSettings());
    clearArenaRun();
    run = null;
    abandonArmed = false;
    syncModeCard();
    closeModals(true);
  });

  syncModeCard();
  document.addEventListener('langchange', syncModeCard);

  return {
    openArena() {
      if (!run || run.status !== 'active') {
        run = generateArenaRun(getFormat(), getDifficultyLevel?.() ?? 2);
        saveArenaRun(run);
        syncModeCard();
      }
      openModalById('arena');
      renderMap();
    },
    // 中途按暫停→返回：不扣命，回到路線圖（保留開打前命數，可立即重打本場）
    onAbortBattleToMap() {
      if (!inBattle) return false;
      inBattle = false;
      onStopMatch();
      showScreen('modes');
      if (run && run.status === 'active') {
        openModalById('arena');
        renderMap();
      }
      return true;
    },
    isInBattle() { return inBattle; },
    syncModeCard,
  };
}
