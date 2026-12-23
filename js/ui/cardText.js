// 新版技能卡（gen）的說明文字：中英文都直接從卡片數值產生，改數值時文字會自動跟著對
import { getLang } from './i18n.js?v=38';

const ZH = { all: '全屬性', stamina: '耐力', react: '反應', speed: '速度', power: '力量', aim: '控制' };
const EN = { all: 'All stats', stamina: 'Endurance', react: 'React', speed: 'Speed', power: 'Power', aim: 'Control' };

const pct = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
const pick = (m, sign) => Object.entries(m || {}).filter(([, v]) => v * sign > 0);
const maxOf = (m) => Math.max(0, ...Object.values(m || {}));

export function cardText(c, st = null) {
  const en = getLang() === 'en';
  const N = en ? EN : ZH;
  const sep = en ? ', ' : '、';
  const T = (zh, e) => (en ? e : zh);
  const list = (arr) => arr.map(([k, v]) => `${N[k]} ${pct(v)}`).join(sep);
  const up = (m) => list(pick(m, 1));
  const down = (m) => list(pick(m, -1));
  const both = (m) => list(Object.entries(m || {}));
  const pts = Object.entries(c.statDelta || {}).map(([k, v]) => `${N[k]} ${v}`).join(sep);
  const best = (m) => {
    const hi = maxOf(m);
    const keys = Object.keys(m || {}).filter((k) => m[k] === hi);
    return keys.length ? `${N[keys[0]]}${en ? ' ' : ''}${pct(hi)}` : '';
  };
  let tag = '', effect = '', cost = '', mini = '';

  if (c.kind === 'active') {
    tag = `${c.duration}s · CD ${c.cooldown}s`;
    const eff = [], bad = [];
    if (c.silence) eff.push(T('對手無法開啟主動技能', 'Opponents cannot activate skills'));
    if (c.immune) eff.push(T('免疫對手的削弱與削體', 'Immune to enemy debuffs and stamina drain'));
    if (c.balance) eff.push(T('與體力最高的對手平分體力', 'Evens out stamina with the freshest opponent'));
    if (c.healStamina) eff.push(T(`立即回復 ${c.healStamina} 體力`, `Restores ${c.healStamina} stamina`));
    if (c.clearExhaust) eff.push(T('解除力竭', 'Clears exhaustion'));
    if (c.regenPerSec) eff.push(T(`每秒回復 ${c.regenPerSec} 體力`, `Restores ${c.regenPerSec} stamina per second`));
    if (c.hitHeal) eff.push(T(`自己每次擊球回復 ${c.hitHeal} 體力`, `Each of your hits restores ${c.hitHeal} stamina`));
    if (c.thornDrain) eff.push(T(`對手每次擊球流失 ${c.thornDrain} 體力`, `Opponents lose ${c.thornDrain} stamina per hit`));
    if (c.freeJump) eff.push(T('跳躍不耗體力', 'Jumping costs no stamina'));
    if (c.freeSprint) eff.push(T('衝刺不耗體力', 'Sprinting costs no stamina'));
    if (c.dynPerHit) eff.push(T(`全屬性 ${pct(c.dynBase)}，自己每擊球一次再 ${pct(c.dynPerHit)}（最高 ${pct(c.dynMax)}）`, `All stats ${pct(c.dynBase)}, then ${pct(c.dynPerHit)} per hit you land (max ${pct(c.dynMax)})`));
    if (c.dynPerDeficit) eff.push(T(`全屬性 ${pct(c.dynBase)}，每落後 1 分再 ${pct(c.dynPerDeficit)}（最高 ${pct(c.dynMax)}）`, `All stats ${pct(c.dynBase)}, plus ${pct(c.dynPerDeficit)} per point behind (max ${pct(c.dynMax)})`));
    if (c.enemyDebuff) eff.push(T(`對手${both(c.enemyDebuff)}`, `Enemy ${both(c.enemyDebuff)}`));
    if (up(c.boost)) eff.push(c.enemyDebuff ? T(`自身${up(c.boost)}`, `own ${up(c.boost)}`) : up(c.boost));

    if (c.staminaCost) bad.push(T(`開啟耗 ${c.staminaCost} 體力`, `Costs ${c.staminaCost} stamina`));
    if (c.hitCost) bad.push(T(`自己每次擊球多耗 ${c.hitCost} 體力`, `Each of your hits costs ${c.hitCost} extra stamina`));
    if (down(c.boost)) bad.push(T(`期間${down(c.boost)}`, `${down(c.boost)} while active`));
    if (c.endDrain) bad.push(T(`結束時流失 ${c.endDrain} 體力`, `Lose ${c.endDrain} stamina when it ends`));
    if (c.dynLead) bad.push(T(`領先時只有${en ? '' : '全屬性 '}${pct(c.dynLead)}`, `Only ${pct(c.dynLead)} while ahead`));
    if (c.balance) bad.push(T('自己體力較多時反而會變少', 'Costs you stamina if you have more'));
    if (c.afterBoost) bad.push(T(`結束後 ${c.afterDuration} 秒${down(c.afterBoost)}`, `${down(c.afterBoost)} for ${c.afterDuration}s afterwards`));
    if (!bad.length) bad.push(T('無額外代價', 'None'));
    effect = eff.join(en ? '; ' : '，');
    cost = bad.join(en ? '; ' : '，');
    mini = {
      silence: T('封鎖技能', 'Skill lock'), cleanse: T('免疫削弱', 'Immune'), echo: T(`每拍回體+${c.hitHeal}`, `+${c.hitHeal} per hit`),
      thorns: T(`對手每拍-${c.thornDrain}`, `Foe -${c.thornDrain}/hit`), crescendo: T(`最高${pct(c.dynMax || 0)}`, `Max ${pct(c.dynMax || 0)}`),
      libra: T('平分體力', 'Even stamina'), overdraw: T(`回體+${c.healStamina}`, `Heal +${c.healStamina}`),
      reversal: T(`最高${pct(c.dynMax || 0)}`, `Max ${pct(c.dynMax || 0)}`), breather: T(`回體+${c.regenPerSec}/s`, `+${c.regenPerSec}/s`),
      mark: T(`對手耐力${pct(c.enemyDebuff?.stamina || 0)}`, `Foe End. ${pct(c.enemyDebuff?.stamina || 0)}`),
    }[c.id] || best(c.boost);
    if (st && st.dynamicBoost && c.dyn) mini = `${N.all}${en ? ' ' : ''}${pct(st.dynamicBoost)}`;
    return { tag, effect, cost, mini };
  }

  const stackBest = c.stack ? Object.fromEntries(Object.entries(c.stack).map(([k, v]) => [k, v * c.stackMax])) : null;
  mini = best(c.on || stackBest || c.boost);
  switch (c.id) {
    case 'tide':
      tag = T(`${c.period} 秒一輪`, `${c.period}s cycle`);
      effect = T(`對打中每 ${c.period} 秒漲退交替，漲潮時${up(c.on)}`, `Tide turns every ${c.period}s in a rally. High tide: ${up(c.on)}`);
      cost = T(`退潮時${down(c.off)}`, `Low tide: ${down(c.off)}`);
      break;
    case 'pendulum':
      tag = T('一拍一換', 'Alternates');
      effect = T(`每次擊球後切換：力量擺${up(c.on)}，控制擺${up(c.off)}`, `Swaps every hit: ${up(c.on)}, then ${up(c.off)}`);
      cost = T(`力量擺時${down(c.on)}，控制擺時${down(c.off)}`, `${down(c.on)}, then ${down(c.off)}`);
      break;
    case 'ember':
      tag = T('體力越少越強', 'Low stamina');
      effect = T(`體力每少 ${c.perStam} 點，${up(c.stack)}（最多 ${c.stackMax} 層）`, `Per ${c.perStam} stamina missing: ${up(c.stack)} (max ${c.stackMax} stacks)`);
      cost = pts;
      break;
    case 'laststand':
      tag = T('常駐被動', 'Always on');
      effect = up(c.boost);
      cost = T(`體力上限只剩 ${c.stamCap}`, `Stamina is capped at ${c.stamCap}`);
      break;
    case 'fulldraw':
      tag = T(`第 ${c.cycleHits + 1} 拍爆發`, `Every ${c.cycleHits + 1}th hit`);
      effect = T(`自己每擊球 ${c.cycleHits} 次，下一拍${up(c.on)}`, `After every ${c.cycleHits} hits, your next hit gets ${up(c.on)}`);
      cost = pts;
      break;
    case 'reader':
      tag = T('讀穿重複球路', 'Punish repeats');
      effect = T(`對手連續打出同一種球路時，接球期間${up(c.on)}`, `When the opponent repeats a shot type: ${up(c.on)} while you receive it`);
      cost = T(`對手換球路時${down(c.off)}`, `${down(c.off)} when they change it up`);
      break;
    case 'variation':
      tag = T('換球路疊層', 'Mix it up');
      effect = T(`每次打出和上一拍不同的球路，${up(c.stack)}（最多 ${c.stackMax} 層，換球重置）`, `Each shot that differs from your last: ${up(c.stack)} (max ${c.stackMax}, resets each rally)`);
      cost = T(`連續打同一種球路會清空層數並流失 ${c.repeatCost} 體力`, `Repeating a shot clears the stacks and costs ${c.repeatCost} stamina`);
      break;
    case 'rampart':
      tag = T('防守專精', 'Defence');
      effect = T(`接對手的殺球或平抽時${up(c.on)}`, `${up(c.on)} while receiving a smash or drive`);
      cost = pts;
      break;
    case 'lure':
      tag = T('調動對手', 'Pull them away');
      effect = T(`對手離開中場 ${c.awayDist} 公尺以上時${up(c.on)}`, `${up(c.on)} while opponents are ${c.awayDist}m+ from their centre`);
      cost = T(`對手守在中場時${down(c.off)}`, `${down(c.off)} while they hold the centre`);
      break;
    case 'anvil':
      tag = T('重擊削體', 'Heavy hits');
      effect = T(`${up(c.boost)}，殺球與平抽額外削去對手 ${c.hardDrain} 體力`, `${up(c.boost)}. Smashes and drives drain ${c.hardDrain} stamina`);
      cost = T(`自己每次殺球或平抽多耗 ${c.hardCost} 體力`, `Each smash or drive costs you ${c.hardCost} extra stamina`);
      break;
    case 'silk':
      tag = T('網前小球', 'Soft shots');
      effect = T(`吊球、放網、擋網後回復 ${c.softHeal} 體力，${c.buffTime} 秒內${up(c.on)}`, `Soft shots restore ${c.softHeal} stamina and give ${up(c.on)} for ${c.buffTime}s`);
      cost = T(`每次殺球或平抽多耗 ${c.hardCost} 體力`, `Each smash or drive costs ${c.hardCost} extra stamina`);
      break;
    case 'slowburn': {
      const top = c.stack.all * c.stackMax + c.boost.all;
      tag = T('越打越強', 'Late game');
      effect = T(`雙方每打完 1 分，${up(c.stack)}（最後可達 ${pct(top)}）`, `${up(c.stack)} after every point played (ends at ${pct(top)})`);
      cost = T(`開場時${down(c.boost)}`, `Starts at ${down(c.boost)}`);
      mini = `${N.all}${en ? ' ' : ''}${pct(top)}`;
      break;
    }
    case 'minimal':
      tag = T('空槽越多越強', 'Empty slots');
      effect = T(`每有 1 個空的技能槽，${up(c.stack)}`, `${up(c.stack)} for each empty skill slot`);
      cost = T(`每多裝 1 張其他技能卡，全屬性 ${pct(c.otherPenalty)}`, `All stats ${pct(c.otherPenalty)} for each other card equipped`);
      break;
    case 'resonance':
      tag = T('配合主動技能', 'With actives');
      effect = T(`自己的主動技能開啟期間，額外${up(c.on)}`, `${up(c.on)} extra while one of your active skills is on`);
      cost = T(`沒有主動技能開啟時${down(c.off)}`, `${down(c.off)} while none is active`);
      break;
    case 'cycle':
      tag = T('加速冷卻', 'Cooldowns');
      effect = T(`${up(c.boost)}，每次擊球讓主動技能冷卻減少 ${c.cdHit} 秒，完美擊球減少 ${c.cdPerfect} 秒`, `${up(c.boost)}. Each hit cuts skill cooldowns by ${c.cdHit}s, or ${c.cdPerfect}s if perfect`);
      cost = pts;
      mini = T(`冷卻-${c.cdHit}s/拍`, `CD -${c.cdHit}s/hit`);
      break;
    default:
  }
  return { tag, effect, cost, mini };
}

// 數字加粗；能力扣點（沒有 % 的正負數）後面補上祈點圖示
export const cardTextHtml = (s, icon = '') => s.replace(/([+-]?)(\d+(?:\.\d+)?)(%?)/g,
  (m, sign, num, p) => `<b>${m}${sign && !p ? icon : ''}</b>`);
