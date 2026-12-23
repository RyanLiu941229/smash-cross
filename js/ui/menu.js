import {
  DIFFICULTIES, DEFAULT_SETTINGS, CUSTOM_KEYS, CUSTOM_DEFAULT, CUSTOM_MAX, CUSTOM_LEGEND,
  PLAYER_STAT_MIN, PLAYER_STAT_MAX, PLAYER_STAT_DEFAULT, PLAYER_STAT_KEYS, PLAYER_STATS_DEFAULT, PLAYER_STAT_TOTAL,
  SKILL_SLOT_FREE, SKILL_SLOT_MAX, SKILL_SLOT_COST, SKILL_CARDS, getSkillCard, sanitizeSkills,
  normalizeUnlockedSlots, unlockedSlotCount, sanitizePlayerSkills,
  remainingPlayerPoints, getDifficulty, customStars, loadSettings, saveSettings, stars,
  ONLINE_BOT_DIFFS, getOnlineBotDifficulty,
  APPEARANCE_OPTIONS, DEFAULT_APPEARANCE, DEFAULT_PARTNER_APPEARANCE, sanitizeAppearance, appearanceToPlayerOpts, randomAppearance,
} from '../config.js?v=40';
import { ARENA_DIFFICULTIES, getArenaDifficulty } from '../game/arena.js?v=8';
import { uiSound } from './sound.js?v=4';
import { t, applyLang, getLang } from './i18n.js?v=38';
import { cardText, cardTextHtml } from './cardText.js?v=1';
import { initFit } from './fit.js?v=1';
import { createAppearancePreview } from '../scene/player.js?v=9';

// 選單、難度、設定、操作手冊
export function initUI({ onStart, onBack, onPause, onSettings, onAppearance, onOpenOnline, onOpenArena, onModalClose }) {
  const $ = (s) => document.querySelector(s);
  const settings = loadSettings();
  let screen = 'menu';
  let openModal = null;

  const diff = () => getDifficulty(settings);
  const starsOf = (d) => (d.custom ? customStars(settings.custom) : stars(d.level));
  // 滑桿：藍色填滿剛好到圓點中心（--f 0..1）
  const paint = (el) => {
    const f = (+el.value - +el.min) / ((+el.max - +el.min) || 1);
    el.style.setProperty('--f', f.toFixed(4));
  };
  let saveTimer = null;
  const persist = (defer = false) => {
    clearTimeout(saveTimer);
    if (defer) saveTimer = setTimeout(() => { saveSettings(settings); refreshLabels(); onSettings?.(settings); }, 140);
    else { saveSettings(settings); refreshLabels(); onSettings?.(settings); }
  };

  // ---------- 標籤 ----------
  const STAT_COLORS = { stamina: '#ff6eb4', react: '#ffb020', speed: '#38bdf8', power: '#ff4d5e', aim: '#34d399' };
  let charRole = 'player';   // 'player' | 'partner'
  const isPartnerRole = () => charRole === 'partner';
  const getRoleProfile = () => (isPartnerRole() ? {
    nameKey: 'partnerName', defaultName: '隊友',
    statsKey: 'partnerStats', unlockedKey: 'partnerUnlockedSlots',
    slotsKey: 'partnerSlots', skillsKey: 'partnerEquippedSkills',
    appKey: 'partnerAppearance', defaultApp: DEFAULT_PARTNER_APPEARANCE,
  } : {
    nameKey: 'playerName', defaultName: '玩家',
    statsKey: 'playerStats', unlockedKey: 'playerUnlockedSlots',
    slotsKey: 'playerSlots', skillsKey: 'equippedSkills',
    appKey: 'playerAppearance', defaultApp: DEFAULT_APPEARANCE,
  });
  const playerDisplayName = () => (!settings.playerName || settings.playerName === '玩家' ? t('玩家') : settings.playerName);
  const partnerDisplayName = () => (!settings.partnerName || settings.partnerName === '隊友' ? t('隊友') : settings.partnerName);
  function refreshLabels() {
    const d = diff();
    const pname = playerDisplayName();
    const mname = partnerDisplayName();
    const isDoubles = settings.matchFormat === 'doubles';
    $('#mode-diff-name').textContent = t(d.name);
    $('#mode-diff').style.setProperty('--c', d.color);
    $('#mode-diff-stars').textContent = starsOf(d);
    const ad = getArenaDifficulty(settings.arenaDifficulty);
    const adBox = $('#mode-arena-diff');
    if (adBox) {
      adBox.style.setProperty('--c', ad.color);
      const adName = $('#mode-arena-diff-name'); if (adName) adName.textContent = t(ad.name);
      const adStars = $('#mode-arena-diff-stars'); if (adStars) adStars.textContent = stars(ad.stars);
    }
    const obd = getOnlineBotDifficulty(settings.onlineBotDifficulty);
    const obdBox = $('#mode-online-diff');
    if (obdBox) {
      obdBox.style.setProperty('--c', obd.color);
      const obdName = $('#mode-online-diff-name'); if (obdName) obdName.textContent = t(obd.name);
      const obdStars = $('#mode-online-diff-stars'); if (obdStars) obdStars.textContent = stars(obd.level);
    }
    $('#hud-me').textContent = isDoubles ? `${pname} · ${mname}` : pname;
    $('#hud-cpu').textContent = `${t('電腦')} · ${t(d.name)}`;
    const stMe = $('#hud-st-lbl-me'); if (stMe) stMe.textContent = pname;
    const stMate = $('#hud-st-lbl-mate'); if (stMate) stMate.textContent = mname;
    const stCpu = $('#hud-st-lbl-cpu'); if (stCpu) stCpu.textContent = t('對手 1');
    const stCpu2 = $('#hud-st-lbl-cpu2'); if (stCpu2) stCpu2.textContent = t('對手 2');
    const tagMe = $('#hud-tag-me'); if (tagMe) tagMe.textContent = pname;
    const tagMate = $('#hud-tag-mate'); if (tagMate) tagMate.textContent = mname;
    const tagCpu = $('#hud-tag-cpu'); if (tagCpu) tagCpu.textContent = t('對手 1');
    const tagCpu2 = $('#hud-tag-cpu2'); if (tagCpu2) tagCpu2.textContent = t('對手 2');
    const mName = $('#menu-char-name');
    if (mName) mName.textContent = pname;
    const mSlots = $('#menu-char-slots');
    if (mSlots) {
      const mask = normalizeUnlockedSlots(settings.playerUnlockedSlots ?? settings.playerSlots);
      const eq = sanitizePlayerSkills(settings.equippedSkills, mask);
      mSlots.innerHTML = Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
        if (!mask[i]) {
          return `<span class="mss-slot locked" title="${t('卡槽')} ${i + 1} · ${t('未解鎖')}"><svg><use href="#i-lock"/></svg></span>`;
        }
        const card = eq[i] ? getSkillCard(eq[i]) : null;
        if (!card) {
          return `<span class="mss-slot open" title="${t('卡槽')} ${i + 1} · ${t('空欄位')}"><i>+</i></span>`;
        }
        return `<span class="mss-slot filled theme-${card.theme || card.id}" title="${t(card.name)}"><svg><use href="#i-${card.icon}"/></svg></span>`;
      }).join('');
    }
    const bar = $('#menu-statbar');
    if (bar) {
      bar.innerHTML = PLAYER_STAT_KEYS.map(({ key, name }) => {
        const v = settings.playerStats[key] ?? PLAYER_STAT_DEFAULT;
        const pct = ((v - PLAYER_STAT_MIN) / (PLAYER_STAT_MAX - PLAYER_STAT_MIN)) * 100;
        const cls = v > PLAYER_STAT_DEFAULT ? 'up' : v < PLAYER_STAT_DEFAULT ? 'down' : '';
        return `<span class="ms-item" style="--c:${STAT_COLORS[key]}"><span class="ms-top"><span>${t(name)}</span><b class="${cls}">${v}</b></span><span class="ms-bar"><i style="width:${pct.toFixed(1)}%"></i></span></span>`;
      }).join('');
    }
  }

  // ---------- 難度卡片 ----------
  const grid = $('#diff-grid');
  const renderGrid = () => {
    grid.innerHTML = DIFFICULTIES.map((d0) => {
      const d = d0.custom ? getDifficulty({ ...settings, difficulty: d0.level }) : d0;
      return `
    <button class="diff-card${d.custom ? ' is-custom' : ''}" data-level="${d.level}" style="--c:${d.color}">
      <span class="diff-num">${d.custom ? '✦' : d.level}</span>
      <span class="diff-en">${d.en}</span>
      <span class="diff-name">${t(d.name)}</span>
      <span class="stars">${starsOf(d)}</span>
      <span class="diff-desc">${t(d.desc)}</span>
      <span class="diff-stats">
        ${Object.entries(d.stats).map(([k, v]) => `
          <span class="stat"><em>${t(k)}</em><i><b style="width:${v}%"></b>${d.custom ? '<s class="stat-mark"></s>' : ''}</i></span>`).join('')}
      </span>
    </button>`;
    }).join('');
    renderCustom();
  };

  // ---------- 自訂難度：五條 0–150 點滑桿（100 點 = 傳奇）＋ 3 個對手技能卡槽 ----------
  const SP_IC = '<svg class="sp-ic"><use href="#i-sp"/></svg>';
  const cpanel = $('#custom-panel');
  const STAT_ICON_ID = { stamina: 'stat-stamina', react: 'stat-react', speed: 'stat-speed', power: 'stat-power', attack: 'stat-power', aim: 'stat-aim' };
  const statIconSvg = (k) => `<svg><use href="#i-${STAT_ICON_ID[k]}"/></svg>`;
  let cpPage = 0;

  function skillMiniText(card, active) {
    if (active) return t('已裝備');
    if (card.gen) return cardText(card).mini;
    switch (card.id) {
      case 'shackles': return `${t('解放')}+${card.bonus}`;
      case 'shine':    return `${t('全屬性')}+22%`;
      case 'gale':      return `${t('速度')}+22%`;
      case 'cannon':    return `${t('力量')}+24%`;
      case 'pinpoint':  return `${t('控制')}+32%`;
      case 'berserk':   return `${t('落後')}+25%`;
      case 'rhythm':    return `${t('連擊')}+18%`;
      case 'dash':      return `${t('速度')}+38%`;
      case 'revive':    return `${t('回體')}+${card.healStamina}`;
      case 'hammer':    return `${t('力量')}+36%`;
      case 'focus':     return `${t('控制')}+42%`;
      case 'surge':     return `${t('全屬性')}+36%`;
      case 'aegis':     return `${t('耐力')}+30%`;
      case 'momentum':  return `${t('領先')}+20%`;
      case 'mastery':   return `${t('完美')}+12%`;
      case 'swallow':   return `${t('低體')}+25%`;
      case 'netlord':   return `${t('網前')}+32%`;
      case 'charge':    return `${t('全屬性')}+16%`;
      case 'blaze':     return `${t('速力')}+28%`;
      case 'bastion':   return `${t('耐力')}+50%`;
      case 'hawkeye':   return `${t('控制')}+55%`;
      case 'dawn':      return `${t('回體')}+25`;
      case 'vampire':   return `${t('吸體')}+7`;
      case 'skywalker': return `${t('空中')}+38%`;
      case 'phoenix':   return `${t('重生')}+50`;
      case 'gambler':   return `${t('最高')}+34%`;
      case 'mirror':    return `${t('反制')}+24%`;
      case 'acrobat':   return `${t('魚躍')}+28%`;
      case 'baseline':  return `${t('後場')}+24%`;
      case 'clutch':    return `${t('焦灼')}+16%`;
      case 'assassin':  return `${t('前3拍')}+20%`;
      case 'chrono':    return t('時滯70%');
      case 'gravity':   return `${t('重壓')}-18%`;
      case 'blink':     return t('瞬移救球');
      case 'overclock': return `${t('冷卻')}-9s`;
      case 'mirage':    return t('隱匿落點');
      case 'thunder':   return `${t('下拍')}+45%`;
      case 'sacrifice': return `${t('最高')}+40%`;
      case 'vortex':    return `${t('吸體')}+20`;
      case 'zen':       return `${t('控制')}+45%`;
      case 'ace':       return `${t('發球')}+24%`;
      case 'marathon':  return `${t('長戰')}+45%`;
      case 'sniper':    return `${t('站穩')}+38%`;
      case 'phantom':   return `${t('疾跑')}+26%`;
      case 'streak':    return `${t('連勝')}+24%`;
      case 'vengeance': return `${t('失分')}+26%`;
      case 'sideline':  return `${t('邊線')}+34%`;
      case 'anchor':    return `${t('中場')}+15%`;
      case 'titan':     return `${t('高體')}+35%`;
      case 'feather':   return `${t('耐力')}+38%`;
      case 'breaker':   return `${t('破防')}+22%`;
      case 'executioner':return `${t('斬殺')}+26%`;
      case 'counter':   return `${t('反擊')}+30%`;
      case 'combo':     return `${t('連完美')}+28%`;
      case 'duelist':   return `${t('決勝')}+20%`;
      case 'meteor':    return `${t('力量')}+48%`;
      case 'windwalk':  return `${t('耐力')}+80%`;
      case 'magnet':    return `${t('反應')}+52%`;
      case 'frost':     return `${t('減速')}-24%`;
      case 'inferno':   return `${t('灼燒')}-7/s`;
      case 'pulse':     return `${t('全隊')}+22`;
      case 'shadow':    return t('回中瞬移');
      case 'lockon':    return `${t('下拍')}+75%`;
      case 'shatter':   return `${t('削體')}-18`;
      case 'eclipse':   return `${t('壓制')}-16%`;
      case 'encore':    return `${t('冷卻')}-20s`;
      case 'tempest':   return `${t('力速')}+34%`;
      case 'sanctuary': return `${t('回體')}+6/s`;
      case 'roulette':  return `${t('最高')}+42%`;
      case 'overdrive': return `${t('全屬')}+30%`;
      default:          return '';
    }
  }
  function skillSlotSummary(card) {
    if (card.gen) return `${t(card.kind === 'active' ? '主動' : '被動')} · ${cardText(card).mini}${card.kind === 'active' ? ` / ${card.duration}s` : ''}`;
    switch (card.id) {
      case 'shackles': return `${t('被動')} · ${t('解放')} +${card.bonus}${SP_IC}`;
      case 'shine':    return `${t('主動')} · +22% / 8s`;
      case 'gale':      return `${t('被動')} · ${t('速度')} +22%`;
      case 'cannon':    return `${t('被動')} · ${t('力量')} +24%`;
      case 'pinpoint':  return `${t('被動')} · ${t('控制')} +32%`;
      case 'berserk':   return `${t('被動')} · ${t('落後')} +5%/${t('分')}`;
      case 'rhythm':    return `${t('被動')} · ${t('連擊')} +3%/${getLang() === 'en' ? 'hit' : '拍'}`;
      case 'dash':      return `${t('主動')} · ${t('速度')} +38% / 5s`;
      case 'revive':    return `${t('主動')} · ${t('回體')} +35 / 6s`;
      case 'hammer':    return `${t('主動')} · ${t('力量')} +36% / 6s`;
      case 'focus':     return `${t('主動')} · ${t('控制')} +42% / 7s`;
      case 'surge':     return `${t('主動')} · +36% / 5s`;
      case 'aegis':     return `${t('被動')} · ${t('耐力')} +30%`;
      case 'momentum':  return `${t('被動')} · ${t('領先')} +4%/${t('分')}`;
      case 'mastery':   return `${t('被動')} · PERFECT +12%`;
      case 'swallow':   return `${t('被動')} · ${t('低體力')} +25%`;
      case 'netlord':   return `${t('被動')} · ${t('網前')} +32%`;
      case 'charge':    return `${t('主動')} · +16% / 4s`;
      case 'blaze':     return `${t('主動')} · ${t('速/力')} +28% / 6s`;
      case 'bastion':   return `${t('主動')} · ${t('耐力')} +50% / 7s`;
      case 'hawkeye':   return `${t('主動')} · ${t('控制')} +55% / 6s`;
      case 'dawn':      return `${t('主動')} · ${t('回體')} +25 / 7s`;
      case 'vampire':   return `${t('被動')} · ${t('擊球吸體')} 4–7`;
      case 'skywalker': return `${t('被動')} · ${t('空中力量')} +38%`;
      case 'phoenix':   return `${t('被動')} · ${t('殘體重生')} +50`;
      case 'gambler':   return `${t('被動')} · ${t('抽籤')} -22%~+34%`;
      case 'mirror':    return `${t('被動')} · ${t('反制主動')} +24%`;
      case 'acrobat':   return `${t('被動')} · ${t('魚躍救球')} +28%`;
      case 'baseline':  return `${t('被動')} · ${t('後場力量')} +24%`;
      case 'clutch':    return `${t('被動')} · ${t('焦灼全屬')} +16%`;
      case 'assassin':  return `${t('被動')} · ${t('前3拍力')} +20%`;
      case 'chrono':    return `${t('主動')} · ${t('子彈時間')} / 3.5s`;
      case 'gravity':   return `${t('主動')} · ${t('重壓對手')} / 5s`;
      case 'blink':     return `${t('主動')} · ${t('瞬移落點')} / 3s`;
      case 'overclock': return `${t('主動')} · ${t('減冷卻')} 9s`;
      case 'mirage':    return `${t('主動')} · ${t('隱匿落點')} / 6s`;
      case 'thunder':   return `${t('主動')} · ${t('下拍力')} +45%`;
      case 'sacrifice': return `${t('主動')} · ${t('獻祭全屬')} +26%+`;
      case 'vortex':    return `${t('主動')} · ${t('吸取體力')} 20`;
      case 'zen':       return `${t('主動')} · ${t('止水回體')} / 6s`;
      case 'ace':       return `${t('被動')} · ${t('發球局')} +24%`;
      case 'marathon':  return `${t('被動')} · ${t('6s 後耐力')} +45%`;
      case 'sniper':    return `${t('被動')} · ${t('站穩控制')} +38%`;
      case 'phantom':   return `${t('被動')} · ${t('高速反應')} +26%`;
      case 'streak':    return `${t('被動')} · ${t('連勝')} +6%/${t('分')}`;
      case 'vengeance': return `${t('被動')} · ${t('失分反撲')} +26%`;
      case 'sideline':  return `${t('被動')} · ${t('邊線控制')} +34%`;
      case 'anchor':    return `${t('被動')} · ${t('中場全屬')} +15%`;
      case 'titan':     return `${t('被動')} · ${t('高體力')} +30%`;
      case 'feather':   return `${t('被動')} · ${t('耐力')} +38% · ${t('回體')}15`;
      case 'breaker':   return `${t('被動')} · ${t('高體對手')} +22%`;
      case 'executioner':return `${t('被動')} · ${t('低體追擊')} +26%`;
      case 'counter':   return `${t('被動')} · ${t('接重球反擊')} +30%`;
      case 'combo':     return `${t('被動')} · ${t('連續完美')} +28%`;
      case 'duelist':   return `${t('被動')} · ${t('決勝期全屬')} +20%`;
      case 'meteor':    return `${t('主動')} · ${t('力量')} +48% / 5s`;
      case 'windwalk':  return `${t('主動')} · ${t('速/耐爆發')} / 6s`;
      case 'magnet':    return `${t('主動')} · ${t('反應')} +52% / 6s`;
      case 'frost':     return `${t('主動')} · ${t('霜域減速')} / 5s`;
      case 'inferno':   return `${t('主動')} · ${t('全場灼燒')} / 5s`;
      case 'pulse':     return `${t('主動')} · ${t('全隊回體')} +22`;
      case 'shadow':    return `${t('主動')} · ${t('回中瞬移')} / 4s`;
      case 'lockon':    return `${t('主動')} · ${t('下拍控制')} +75%`;
      case 'shatter':   return `${t('主動')} · ${t('削體壓制')} / 5s`;
      case 'eclipse':   return `${t('主動')} · ${t('日蝕全壓')} / 5s`;
      case 'encore':    return `${t('主動')} · ${t('減冷卻')} 20s`;
      case 'tempest':   return `${t('主動')} · ${t('力/速')} +34% / 6s`;
      case 'sanctuary': return `${t('主動')} · ${t('聖域回體')} / 6s`;
      case 'roulette':  return `${t('主動')} · ${t('轉盤')} -16%~+42%`;
      case 'overdrive': return `${t('主動')} · ${t('過載時滯')} / 5s`;
      default:          return '';
    }
  }
  function skillCostLine(card, isPlayer) {
    const pt = card.pointCost
      ? (isPlayer ? `${t('裝備需花費')} <b>${card.pointCost}${SP_IC}</b>` : `${t('玩家裝備需花費')} <b>${card.pointCost}${SP_IC}</b>${t('（自訂對手免費）')}`)
      : '';
    if (card.gen) return `${pt}；${cardTextHtml(cardText(card).cost, SP_IC)}`;
    switch (card.id) {
      case 'shackles': return `${pt}；${t('解放前全能力')} <b>-${card.penalty}${SP_IC}</b>，${t('解放後耐力永久')} <b>-${card.staminaTax}${SP_IC}</b>`;
      case 'shine':    return pt;
      case 'gale':      return `${pt}；${t('力量')} <b>-25${SP_IC}</b>、${t('控制')} <b>-15${SP_IC}</b>`;
      case 'cannon':    return `${pt}；${t('速度')} <b>-20${SP_IC}</b>、${t('耐力')} <b>-20${SP_IC}</b>`;
      case 'pinpoint':  return `${pt}；${t('力量')} <b>-25${SP_IC}</b>`;
      case 'berserk':   return pt;
      case 'rhythm':    return `${pt}；${t('全能力')} <b>-${card.penalty}${SP_IC}</b>，${t('每連擊 2 拍，擊球多耗')} <b>1</b> ${t('體力（最多 4）')}`;
      case 'dash':      return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'revive':    return `${pt}；${t('期間力量')} <b>-15%</b>`;
      case 'hammer':    return `${pt}；${t('期間速度')} <b>-15%</b>`;
      case 'focus':     return `${pt}；${t('期間力量')} <b>-10%</b>`;
      case 'surge':     return `${pt}；${t('結束後虛弱')} <b>5</b> ${t('秒（全屬性 -22%）')}`;
      case 'aegis':     return `${pt}；${t('力量')} <b>-20${SP_IC}</b>、${t('速度')} <b>-15${SP_IC}</b>`;
      case 'momentum':  return `${pt}；${t('比分落後時全屬性')} <b>-10%</b>`;
      case 'mastery':   return `${pt}；${t('打出 EARLY／LATE 額外消耗體力')} <b>${card.missStaminaCost}</b>`;
      case 'swallow':   return `${pt}；${t('體力高於 60 時力量')} <b>-10%</b>`;
      case 'netlord':   return `${pt}；${t('力量')} <b>-20${SP_IC}</b>、${t('耐力')} <b>-10${SP_IC}</b>`;
      case 'charge':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'blaze':     return `${pt}；${t('期間每秒額外消耗體力')} <b>${card.staminaPerSec}</b>`;
      case 'bastion':   return `${pt}；${t('期間力量')} <b>-20%</b>`;
      case 'hawkeye':   return `${pt}；${t('期間速度')} <b>-15%</b>`;
      case 'dawn':      return `${pt}；${t('開啟時體力高於 50 會先降至 50')}`;
      case 'vampire':   return `${pt}；${t('耐力')} <b>-10${SP_IC}</b>`;
      case 'skywalker': return `${pt}；${t('站在地面時速度')} <b>-12%</b>`;
      case 'phoenix':   return `${pt}；${t('耐力')} <b>-10${SP_IC}</b>`;
      case 'gambler':   return `${pt}；${t('每球開球有')} <b>45%</b> ${t('機率陷入厄運（全屬性 -22%）')}`;
      case 'mirror':    return `${pt}；${t('開局全能力')} <b>-5${SP_IC}</b>`;
      case 'acrobat':   return `${pt}；${t('力量')} <b>-20${SP_IC}</b>、${t('控制')} <b>-10${SP_IC}</b>`;
      case 'baseline':  return `${pt}；${t('離網 4.2 m 內速度')} <b>-18%</b>、${t('控制')} <b>-18%</b>`;
      case 'clutch':    return `${pt}；${t('雙方分差達 3 分以上時全屬性')} <b>-12%</b>`;
      case 'assassin':  return `${pt}；${t('同回合第 5 拍起全屬性')} <b>-15%</b>`;
      case 'chrono':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'gravity':   return `${pt}；${t('期間自身速度')} <b>-15%</b>`;
      case 'blink':     return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'overclock': return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'mirage':    return `${pt}；${t('期間自身力量')} <b>-15%</b>`;
      case 'thunder':   return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>${t('（5 秒內未擊球失效）')}`;
      case 'sacrifice': return `${pt}；${t('開啟立即獻祭當前')} <b>50%</b> ${t('體力（至少保留 5）')}`;
      case 'vortex':    return `${pt}；${t('期間自身控制')} <b>-18%</b>`;
      case 'zen':       return `${pt}；${t('期間速度')} <b>-12%</b>、${t('力量')} <b>-12%</b>`;
      case 'ace':       return `${pt}；${t('耐力')} <b>-10${SP_IC}</b>`;
      case 'marathon':  return `${pt}；${t('回合前 6 秒速度')} <b>-10%</b>`;
      case 'sniper':    return `${pt}；${t('速度')} <b>-15${SP_IC}</b>`;
      case 'phantom':   return `${pt}；${t('力量')} <b>-20${SP_IC}</b>`;
      case 'streak':    return `${pt}；${t('失分時連勝歸零且下回合全屬性')} <b>-8%</b>`;
      case 'vengeance': return `${pt}；${t('得分後的下一回合力量')} <b>-8%</b>`;
      case 'sideline':  return `${pt}；${t('站中路（|x| < 1.1m）力量')} <b>-10%</b>`;
      case 'anchor':    return `${pt}；${t('偏離中路（|x| > 1.9m）控制')} <b>-12%</b>`;
      case 'titan':     return `${pt}；${t('速度')} <b>-25${SP_IC}</b>、${t('反應')} <b>-10${SP_IC}</b>`;
      case 'feather':   return `${pt}；${t('力量')} <b>-20${SP_IC}</b>、${t('控制')} <b>-10${SP_IC}</b>`;
      case 'breaker':   return `${pt}；${t('對手體力低於 50 時自身力量')} <b>-8%</b>`;
      case 'executioner':return `${pt}；${t('對手體力高於 65 時自身速度')} <b>-8%</b>`;
      case 'counter':   return `${pt}；${t('耐力')} <b>-15${SP_IC}</b>`;
      case 'combo':     return `${pt}；${t('打出 EARLY／LATE 連擊歸零並扣')} <b>4</b> ${t('體力')}`;
      case 'duelist':   return `${pt}；${t('控制')} <b>-10${SP_IC}</b>`;
      case 'meteor':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>，${t('結束後虛弱 3 秒速度')} <b>-15%</b>`;
      case 'windwalk':  return `${pt}；${t('期間力量')} <b>-15%</b>`;
      case 'magnet':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>，${t('期間速度')} <b>-10%</b>`;
      case 'frost':     return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>，${t('期間自身控制')} <b>-12%</b>`;
      case 'inferno':   return `${pt}；${t('期間每秒消耗自身體力')} <b>${card.staminaPerSec}</b>`;
      case 'pulse':     return `${pt}；${t('期間力量')} <b>-12%</b>`;
      case 'shadow':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'lockon':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>${t('（6 秒內未擊球失效）')}`;
      case 'shatter':   return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>，${t('期間自身耐力')} <b>-15%</b>`;
      case 'eclipse':   return `${pt}；${t('期間自身速度')} <b>-12%</b>、${t('反應')} <b>-10%</b>`;
      case 'encore':    return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>`;
      case 'tempest':   return `${pt}；${t('開啟消耗體力')} <b>${card.staminaCost}</b>，${t('期間控制')} <b>-22%</b>`;
      case 'sanctuary': return `${pt}；${t('期間力量')} <b>-18%</b>`;
      case 'roulette':  return `${pt}；${t('有')} <b>30%</b> ${t('機率轉到反噬（6 秒全屬性 -16%）')}`;
      case 'overdrive': return `${pt}；${t('結束後疲勞 4 秒：速度')} <b>-18%</b>、${t('耐力')} <b>-25%</b>`;
      default:          return pt;
    }
  }
  function skillBonusLine(card) {
    if (card.gen) {
      const act = card.kind === 'active' ? `，${t('持續')} ${card.duration} ${t('秒、冷卻')} ${card.cooldown} ${t('秒')}` : '';
      return cardTextHtml(cardText(card).effect + act, SP_IC);
    }
    switch (card.id) {
      case 'shackles': return `${t('單場比賽累計擊球')} <b>${card.hitsNeeded}</b> ${t('拍解放：反應、速度、力量、控制')} <b>+${card.bonus}${SP_IC}</b>`;
      case 'shine':    return `${t('主動開啟全屬性')} <b>+22%</b>，${t('持續')} <b>8</b> ${t('秒、冷卻')} <b>32</b> ${t('秒')}`;
      case 'gale':      return `${t('速度')} <b>+22%</b>、${t('反應')} <b>+8%</b>`;
      case 'cannon':    return `${t('力量')} <b>+24%</b>`;
      case 'pinpoint':  return `${t('控制')} <b>+32%</b>、${t('反應')} <b>+12%</b>`;
      case 'berserk':   return `${t('比分落後時每差 1 分全屬性')} <b>+5%</b>${t('（最高 +25%）')}`;
      case 'rhythm':    return `${t('同回合每連續擊球 1 拍全屬性')} <b>+3%</b>${t('（最高 +18%，每球重置）')}`;
      case 'dash':      return `${t('速度')} <b>+38%</b>、${t('反應')} <b>+22%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>18</b> ${t('秒')}`;
      case 'revive':    return `${t('立即回復')} <b>35</b> ${t('體力並解除力竭，耐力')} <b>+45%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>22</b> ${t('秒')}`;
      case 'hammer':    return `${t('力量')} <b>+36%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>24</b> ${t('秒')}`;
      case 'focus':     return `${t('反應')} <b>+35%</b>、${t('控制')} <b>+42%</b>，${t('持續')} <b>7</b> ${t('秒、冷卻')} <b>25</b> ${t('秒')}`;
      case 'surge':     return `${t('全屬性')} <b>+36%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>34</b> ${t('秒')}`;
      case 'aegis':     return `${t('耐力')} <b>+30%</b>、${t('反應')} <b>+16%</b>`;
      case 'momentum':  return `${t('比分領先時每多 1 分全屬性')} <b>+4%</b>${t('（最高 +20%）')}`;
      case 'mastery':   return `${t('打出 PERFECT 回復')} <b>6</b> ${t('體力，並於')} <b>4</b> ${t('秒內全屬性')} <b>+12%</b>${t('（不疊加，可刷新）')}`;
      case 'swallow':   return `${t('體力低於 60 時速度')} <b>+22%</b>、${t('反應')} <b>+20%</b>、${t('耐力')} <b>+25%</b>`;
      case 'netlord':   return `${t('離網 3.2 m 內反應')} <b>+22%</b>、${t('控制')} <b>+32%</b>、${t('速度')} <b>+10%</b>`;
      case 'charge':    return `${t('全屬性')} <b>+16%</b>，${t('持續')} <b>4</b> ${t('秒、冷卻')} <b>14</b> ${t('秒')}`;
      case 'blaze':     return `${t('速度')} <b>+28%</b>、${t('力量')} <b>+28%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>22</b> ${t('秒')}`;
      case 'bastion':   return `${t('耐力')} <b>+50%</b>、${t('反應')} <b>+32%</b>、${t('控制')} <b>+25%</b>，${t('持續')} <b>7</b> ${t('秒、冷卻')} <b>22</b> ${t('秒')}`;
      case 'hawkeye':   return `${t('控制')} <b>+55%</b>、${t('力量')} <b>+18%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>20</b> ${t('秒')}`;
      case 'dawn':      return `${t('回復')} <b>25</b> ${t('體力並解除力竭，速度／力量／反應')} <b>+22%</b>，${t('持續')} <b>7</b> ${t('秒、冷卻')} <b>28</b> ${t('秒')}`;
      case 'vampire':   return `${t('每次擊球吸取對手')} <b>4</b> ${t('體力回復自身（打出 PERFECT 吸取')} <b>7</b> ${t('體力）')}`;
      case 'skywalker': return `${t('起跳耗體減半，滯空時力量')} <b>+38%</b>、${t('控制')} <b>+28%</b>、${t('反應')} <b>+20%</b>`;
      case 'phoenix':   return `${t('體力降至 15 以下時浴火重生，瞬間回復')} <b>50</b> ${t('體力並於')} <b>5</b> ${t('秒內全屬性')} <b>+20%</b>${t('（每回合限 1 次）')}`;
      case 'gambler':   return `${t('每球開球抽籤：')}<b>40%</b> ${t('全屬性')} <b>+16%</b>、<b>15%</b> ${t('抽中大獎全屬性')} <b>+34%</b>`;
      case 'mirror':    return `${t('對手開啟主動技能時回復')} <b>10</b> ${t('體力並於期間全屬性')} <b>+24%</b>${t('；落後 2 分以上時全屬性')} <b>+10%</b>`;
      case 'acrobat':   return `${t('反應')} <b>+20%</b>，${t('魚躍救球成功回復')} <b>18</b> ${t('體力並於')} <b>5</b> ${t('秒內速度')} <b>+28%</b>、${t('力量')} <b>+20%</b>`;
      case 'baseline':  return `${t('離網 4.2 m 外力量')} <b>+24%</b>、${t('控制')} <b>+22%</b>、${t('耐力')} <b>+18%</b>`;
      case 'clutch':    return `${t('雙方平手或分差 1 分以內時，全屬性')} <b>+16%</b>`;
      case 'assassin':  return `${t('每回合自身前 3 拍擊球期間，力量')} <b>+20%</b>、${t('速度')} <b>+16%</b>、${t('控制')} <b>+18%</b>`;
      case 'chrono':    return `${t('羽球飛行減速至')} <b>70%</b>${t('（子彈時間），自身反應')} <b>+18%</b>、${t('速度')} <b>+12%</b>，${t('持續')} <b>3.5</b> ${t('秒、冷卻')} <b>30</b> ${t('秒')}`;
      case 'gravity':   return `${t('壓制對手速度')} <b>-18%</b>、${t('耐力')} <b>-20%</b> ${t('且每秒流失')} <b>3.5</b> ${t('體力，持續')} <b>5</b> ${t('秒、冷卻')} <b>26</b> ${t('秒')}`;
      case 'blink':     return `${t('瞬間位移至來球落點附近，')}<b>3</b> ${t('秒內反應')} <b>+28%</b>、${t('控制')} <b>+22%</b>，${t('冷卻')} <b>20</b> ${t('秒')}`;
      case 'overclock': return `${t('立即縮短其他技能冷卻')} <b>9</b> ${t('秒，且')} <b>5</b> ${t('秒內速度')} <b>+20%</b>、${t('反應')} <b>+20%</b>，${t('冷卻')} <b>30</b> ${t('秒')}`;
      case 'mirage':    return `${t('隱匿己方擊球落點提示，干擾對手控制')} <b>-28%</b>、${t('反應')} <b>-16%</b>，${t('自身控制')} <b>+30%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>24</b> ${t('秒')}`;
      case 'thunder':   return `${t('下一記擊球力量')} <b>+45%</b>、${t('控制')} <b>+30%</b>${t('（擊球後結束），持續')} <b>5</b> ${t('秒、冷卻')} <b>26</b> ${t('秒')}`;
      case 'sacrifice': return `${t('全屬性')} <b>+26%</b>${t('（每獻祭 10 體力額外 +3%，最高 +40%），持續')} <b>5</b> ${t('秒、冷卻')} <b>32</b> ${t('秒')}`;
      case 'vortex':    return `${t('立即吸取對手')} <b>20</b> ${t('體力回復自身，並於')} <b>5</b> ${t('秒內速度')} <b>+18%</b>，${t('冷卻')} <b>26</b> ${t('秒')}`;
      case 'zen':       return `${t('耐力')} <b>+65%</b>${t('、每秒回復')} <b>4</b> ${t('體力，反應')} <b>+38%</b>、${t('控制')} <b>+45%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>26</b> ${t('秒')}`;
      case 'ace':       return `${t('我方發球回合（含首拍）全屬性')} <b>+24%</b>，${t('發球直接得分額外回復')} <b>20</b> ${t('體力')}`;
      case 'marathon':  return `${t('同回合對打滿 6 秒起耐力')} <b>+45%</b>、${t('速度')} <b>+16%</b>、${t('反應')} <b>+16%</b>，${t('且每秒回復')} <b>2.5</b> ${t('體力')}`;
      case 'sniper':    return `${t('雙腳站穩（移速 < 1.4）時控制')} <b>+38%</b>、${t('力量')} <b>+18%</b>`;
      case 'phantom':   return `${t('高速移動（移速 > 3.6）時速度')} <b>+18%</b>、${t('反應')} <b>+26%</b>、${t('控制')} <b>+14%</b>`;
      case 'streak':    return `${t('每連續得分 1 分全屬性')} <b>+6%</b>${t('（最高 4 連勝 +24%）')}`;
      case 'vengeance': return `${t('失分後的下一回合力量')} <b>+26%</b>、${t('速度')} <b>+18%</b>、${t('反應')} <b>+16%</b>`;
      case 'sideline':  return `${t('靠近左右邊線（|x| ≥ 1.35m）時控制')} <b>+34%</b>、${t('反應')} <b>+22%</b>、${t('速度')} <b>+12%</b>`;
      case 'anchor':    return `${t('穩守中場核心區時全屬性')} <b>+15%</b>`;
      case 'titan':     return `${t('體力達 55 以上時力量')} <b>+30%</b>、${t('耐力')} <b>+35%</b>`;
      case 'feather':   return `${t('耐力')} <b>+38%</b>、${t('速度')} <b>+18%</b>，${t('且每回合開球額外回復')} <b>15</b> ${t('體力')}`;
      case 'breaker':   return `${t('對手體力 ≥ 60 時力量')} <b>+22%</b>、${t('速度')} <b>+12%</b>，${t('每次擊球額外削去對手')} <b>4</b> ${t('體力')}`;
      case 'executioner':return `${t('對手體力 ≤ 45 或力竭時力量')} <b>+26%</b>、${t('速度')} <b>+20%</b>、${t('控制')} <b>+18%</b>`;
      case 'counter':   return `${t('回擊對手重球（殺球／平抽）後 3.5 秒內反應')} <b>+30%</b>、${t('速度')} <b>+20%</b>、${t('力量')} <b>+20%</b>`;
      case 'combo':     return `${t('連續打出 PERFECT（跨回合保留）每層全屬性')} <b>+7%</b>${t('（最高 4 層 +28%）')}`;
      case 'duelist':   return `${t('任一方達 10 分（或競技場殘命 ≤ 4）時全屬性')} <b>+20%</b>，${t('每次擊球回復')} <b>3</b> ${t('體力')}`;
      case 'meteor':    return `${t('力量爆發')} <b>+48%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>28</b> ${t('秒')}`;
      case 'windwalk':  return `${t('解除力竭，速度')} <b>+32%</b>、${t('耐力')} <b>+80%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>22</b> ${t('秒')}`;
      case 'magnet':    return `${t('反應')} <b>+52%</b>${t('（大幅放寬揮拍判定與救球半徑）、控制')} <b>+20%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>24</b> ${t('秒')}`;
      case 'frost':     return `${t('凍結對手腳步：對手速度')} <b>-24%</b>、${t('反應')} <b>-16%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>26</b> ${t('秒')}`;
      case 'inferno':   return `${t('自身力量')} <b>+28%</b>、${t('速度')} <b>+18%</b>，${t('並使對手每秒流失')} <b>7</b> ${t('體力，持續')} <b>5</b> ${t('秒、冷卻')} <b>28</b> ${t('秒')}`;
      case 'pulse':     return `${t('己方全隊立即回復')} <b>22</b> ${t('體力並解除力竭，耐力')} <b>+35%</b>、${t('速度')} <b>+16%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>24</b> ${t('秒')}`;
      case 'shadow':    return `${t('瞬間回歸最佳中場站位，並於')} <b>4</b> ${t('秒內速度')} <b>+30%</b>、${t('力量')} <b>+22%</b>，${t('冷卻')} <b>20</b> ${t('秒')}`;
      case 'lockon':    return `${t('下一記擊球控制')} <b>+75%</b>、${t('反應')} <b>+40%</b>${t('（擊球後結束），持續')} <b>6</b> ${t('秒、冷卻')} <b>18</b> ${t('秒')}`;
      case 'shatter':   return `${t('立即削去對手')} <b>18</b> ${t('體力，並壓制對手力量')} <b>-22%</b>、${t('控制')} <b>-22%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>26</b> ${t('秒')}`;
      case 'eclipse':   return `${t('隱匿落點並壓制對手全屬性')} <b>-16%</b>，${t('持續')} <b>5</b> ${t('秒、冷卻')} <b>28</b> ${t('秒')}`;
      case 'encore':    return `${t('立即縮短其他技能冷卻')} <b>20</b> ${t('秒，且')} <b>4</b> ${t('秒內反應')} <b>+22%</b>，${t('冷卻')} <b>36</b> ${t('秒')}`;
      case 'tempest':   return `${t('力量')} <b>+34%</b>、${t('速度')} <b>+30%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>25</b> ${t('秒')}`;
      case 'sanctuary': return `${t('解除力竭、每秒回復')} <b>6</b> ${t('體力，耐力')} <b>+55%</b>、${t('反應')} <b>+28%</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>28</b> ${t('秒')}`;
      case 'roulette':  return `${t('隨機轉盤：')}<b>45%</b> ${t('全屬性')} <b>+28%</b>、<b>25%</b> ${t('頭獎全屬性')} <b>+42%</b> ${t('並回體')} <b>25</b>，${t('持續')} <b>6</b> ${t('秒、冷卻')} <b>22</b> ${t('秒')}`;
      case 'overdrive': return `${t('立即回復')} <b>20</b> ${t('體力，')}<b>5</b> ${t('秒內全屬性')} <b>+30%</b> ${t('並使羽球減速至')} <b>82%</b>，${t('冷卻')} <b>34</b> ${t('秒')}`;
      default:          return '';
    }
  }
  // 說明是中文標點串起來的片段，英文模式換成半形標點
  const enPunct = (html) => (getLang() === 'en'
    ? html.replace(/^；/, '').replace(/；/g, '; ').replace(/[，、]/g, ', ').replace(/ +([,;)])/g, '$1')
    : html);
  function skillDetailSections(card, isPlayer) {
    return `
      <div class="zc-section">
        <span class="sd-eff-tag debuff">${t('代價')}</span>
        <p>${enPunct(skillCostLine(card, isPlayer))}</p>
      </div>
      <div class="zc-section">
        <span class="sd-eff-tag buff">${t('增益')}</span>
        <p>${enPunct(skillBonusLine(card))}</p>
      </div>`;
  }

  let charSkillFilter = 'all';
  let cpSkillFilter = 'all';

  function filteredSkillCards(filter = 'all') {
    const out = [];
    SKILL_CARDS.forEach((card, idx) => {
      if (filter === 'all' || card.kind === filter) out.push({ card, idx });
    });
    return out;
  }

  function skillCardsMarkup(equippedList, ghostTotal = 0, filter = 'all') {
    const cards = filteredSkillCards(filter).map(({ card, idx }) => {
      const active = equippedList.includes(card.id);
      const code = String(idx + 1).padStart(2, '0');
      const kindTag = card.kind === 'active' ? t('主動') : t('被動');
      return `<button type="button" class="skill-card theme-${card.theme || card.id}${active ? ' equipped' : ''}" data-skill="${card.id}" draggable="true" title="${t('單擊放大檢視 · 雙擊或拖曳裝備／取消')}">
        <span class="sc-frame">
          <span class="sc-sheen" aria-hidden="true"></span>
          <span class="sc-corner sc-top"><b>${code}</b><svg><use href="#i-${card.icon}"/></svg></span>
          ${active ? '<span class="sc-eq-badge">✓</span>' : `<span class="sc-kind-tag ${card.kind}">${kindTag}</span>`}
          <span class="sc-emblem"><svg><use href="#i-${card.icon}"/></svg></span>
          <span class="sc-caption">
            <span class="sc-name">${t(card.name)}</span>
            <span class="sc-en">${card.en}</span>
          </span>
          <span class="sc-mini">${skillMiniText(card, active)}</span>
        </span>
      </button>`;
    }).join('');
    const ghosts = Array.from({ length: Math.max(0, ghostTotal - SKILL_CARDS.length) }, () =>
      `<div class="skill-card-ghost"><span class="scg-frame"><span>✦</span><small>${t('敬請期待')}</small></span></div>`).join('');
    return cards + ghosts;
  }

  // ---------- 拖曳裝備與卡槽交換（玩家角色頁與自訂對手頁共用） ----------
  let dragState = null; // { scope: 'player' | 'cpu', kind: 'lib' | 'slot', id, fromSlot }

  // 以原生縮小尺寸建立半透明拖曳縮影（不用 transform: scale，確保在各種 DPI 下都精準對齊滑鼠中心）
  function setCardDragGhost(e, cardId) {
    if (!e.dataTransfer?.setDragImage) return;
    const card = getSkillCard(cardId);
    if (!card) return;
    const w = 72, h = 100;
    const ghost = document.createElement('div');
    ghost.className = `drag-card-ghost theme-${card.theme || card.id}`;
    ghost.innerHTML = `<span class="dcg-frame">
      <span class="dcg-emblem"><svg><use href="#i-${card.icon}"/></svg></span>
      <span class="dcg-name">${t(card.name)}</span>
    </span>`;
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, Math.round(w / 2), Math.round(h / 2));
    requestAnimationFrame(() => ghost.remove());
  }

  function clearDragVisuals() {
    document.querySelectorAll('.dragging, .drag-valid, .drag-over, .drag-blocked').forEach((el) => {
      el.classList.remove('dragging', 'drag-valid', 'drag-over', 'drag-blocked');
    });
  }
  function canDropOnSlot(scope, targetSlot) {
    if (!dragState || dragState.scope !== scope) return false;
    if (targetSlot < 0 || targetSlot >= SKILL_SLOT_MAX) return false;
    const isPlayer = scope === 'player';
    const P = getRoleProfile();
    const mask = isPlayer ? normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]) : [true, true, true];
    if (!mask[targetSlot]) return false;
    const cur = sanitizePlayerSkills(isPlayer ? settings[P.skillsKey] : settings.customSkills, mask);
    if (dragState.kind === 'slot') {
      return dragState.fromSlot !== targetSlot;
    }
    // 從圖鑑拖曳：若此卡已在某格，允許拖到任一已解鎖槽交換／移動；若未裝備，僅能放入空槽（不可覆蓋現有卡）
    const existing = cur.indexOf(dragState.id);
    if (existing >= 0) return existing !== targetSlot;
    return !cur[targetSlot];
  }
  function highlightValidSlots(scope) {
    const sel = scope === 'player' ? '#char-skill-slots .cm-slot[data-slot]' : '#cp-slots-col .cp-slot-card[data-cp-slot]';
    document.querySelectorAll(sel).forEach((el) => {
      const idx = +(el.dataset.slot ?? el.dataset.cpSlot);
      el.classList.toggle('drag-valid', canDropOnSlot(scope, idx));
    });
  }
  function performSlotDrop(scope, targetSlot) {
    if (!dragState || dragState.scope !== scope) return false;
    const isPlayer = scope === 'player';
    const P = getRoleProfile();
    const mask = isPlayer ? normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]) : [true, true, true];
    if (!mask[targetSlot]) return false;
    const cur = sanitizePlayerSkills(isPlayer ? settings[P.skillsKey] : settings.customSkills, mask);
    const finish = () => {
      if (isPlayer) { settings[P.skillsKey] = cur; syncCharacter(); renderSkills(); }
      else { settings.customSkills = cur; syncCustomSkills(); }
      persist(); uiSound('select', settings);
    };
    const reject = () => {
      const box = $(isPlayer ? '#char-skill-slots' : '#cp-slots-col');
      const targetEl = box?.querySelector(isPlayer ? `[data-slot="${targetSlot}"]` : `[data-cp-slot="${targetSlot}"]`) || box;
      if (targetEl) { targetEl.classList.remove('shake'); void targetEl.offsetWidth; targetEl.classList.add('shake'); }
      uiSound('close', settings);
    };
    if (dragState.kind === 'slot') {
      const from = dragState.fromSlot;
      if (from === targetSlot || !cur[from]) return false;
      const tmp = cur[targetSlot];
      cur[targetSlot] = cur[from];
      cur[from] = tmp;
      finish();
      return true;
    }
    const id = dragState.id;
    const existing = cur.indexOf(id);
    if (existing >= 0) {
      if (existing === targetSlot) return false;
      const tmp = cur[targetSlot];
      cur[targetSlot] = cur[existing];
      cur[existing] = tmp;
      finish();
      return true;
    }
    // 不得替代任何已裝備卡片：目標格必須為空
    if (cur[targetSlot]) { reject(); return false; }
    if (isPlayer) {
      const need = getSkillCard(id)?.pointCost || 0;
      const rem = remainingPlayerPoints(settings[P.statsKey], mask, cur);
      if (rem < need) {
        const box = $('#char-pts-box');
        if (box) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); }
        uiSound('close', settings);
        return false;
      }
    }
    cur[targetSlot] = id;
    finish();
    return true;
  }
  document.addEventListener('dragend', () => { dragState = null; clearDragVisuals(); });

  // ---------- 撲克牌放大檢視（單擊放大看詳情；雙擊直接裝備／卸下，電腦與手機統一穩準判定） ----------
  const zoomOverlay = $('#skill-zoom');
  const zoomStage = $('#skill-zoom-stage');
  let zoomState = null; // { id, mode: 'player' | 'cpu', locked?: boolean }
  let cardClickTimer = null;
  let lastCardClick = null; // { key, time }
  const CARD_DBL_MS = 230;

  function cancelPendingCardClick() {
    clearTimeout(cardClickTimer);
    cardClickTimer = null;
    lastCardClick = null;
  }

  function handleSkillCardClick(id, mode, el, e) {
    if (zoomState) return;
    const key = `lib:${mode}:${id}`;
    const now = performance.now();
    const isDouble = (e.detail >= 2 && lastCardClick && lastCardClick.key === key)
      || (lastCardClick && lastCardClick.key === key && (now - lastCardClick.time) <= CARD_DBL_MS + 40);
    if (isDouble) {
      cancelPendingCardClick();
      if (mode === 'player') togglePlayerSkill(id);
      else toggleCustomSkill(id);
      return;
    }
    cancelPendingCardClick();
    lastCardClick = { key, time: now };
    cardClickTimer = setTimeout(() => {
      cancelPendingCardClick();
      openSkillZoom(id, mode, el, false);
    }, CARD_DBL_MS);
  }

  // 攜帶的技能槽：單擊開啟該卡詳情（鎖定單張、不可左右滑動），雙擊直接取消裝備
  function handleEquippedSlotClick(mode, slotIdx, cardId, el, e) {
    if (zoomState) return;
    const key = `slot:${mode}:${slotIdx}:${cardId}`;
    const now = performance.now();
    const isDouble = (e.detail >= 2 && lastCardClick && lastCardClick.key === key)
      || (lastCardClick && lastCardClick.key === key && (now - lastCardClick.time) <= CARD_DBL_MS + 40);
    if (isDouble) {
      cancelPendingCardClick();
      if (mode === 'player') {
        const P = getRoleProfile();
        const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
        const eq = sanitizePlayerSkills(settings[P.skillsKey], mask);
        eq[slotIdx] = null;
        settings[P.skillsKey] = eq;
        syncCharacter(); renderSkills(); persist(); uiSound('select', settings);
      } else {
        const cur = sanitizePlayerSkills(settings.customSkills, [true, true, true]);
        cur[slotIdx] = null;
        settings.customSkills = cur;
        syncCustomSkills(); persist(); uiSound('select', settings);
      }
      return;
    }
    cancelPendingCardClick();
    lastCardClick = { key, time: now };
    cardClickTimer = setTimeout(() => {
      cancelPendingCardClick();
      openSkillZoom(cardId, mode, el, true);
    }, CARD_DBL_MS);
  }

  function renderSkillZoom(animateFromEl = null, slideDir = null) {
    if (!zoomOverlay || !zoomStage) return;
    if (!zoomState) {
      zoomOverlay.classList.remove('open');
      zoomStage.innerHTML = '';
      return;
    }
    const card = getSkillCard(zoomState.id);
    if (!card) { closeSkillZoom(true); return; }
    const cardIdx = Math.max(0, SKILL_CARDS.findIndex((c) => c.id === card.id));
    const code = String(cardIdx + 1).padStart(2, '0');
    const isPlayer = zoomState.mode === 'player';
    const P = getRoleProfile();
    const mask = isPlayer ? normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]) : [true, true, true];
    const equippedList = sanitizePlayerSkills(isPlayer ? settings[P.skillsKey] : settings.customSkills, mask);
    const equipped = equippedList.includes(card.id);
    const hasEmpty = mask.some((open, i) => open && !equippedList[i]);
    const needPts = isPlayer && !equipped ? (card.pointCost || 0) : 0;
    const remPts = isPlayer ? remainingPlayerPoints(settings[P.statsKey], mask, equippedList) : Infinity;
    const canAfford = equipped || (hasEmpty && remPts >= needPts);
    const kindShort = card.kind === 'active' ? t('主動') : t('被動');
    const btnText = equipped
      ? t('卸下技能卡')
      : (!hasEmpty
        ? t('卡槽已滿')
        : (canAfford ? t('裝備技能卡') : t('剩餘祈點不足')));

    let fromStyle = '';
    if (animateFromEl) {
      const r = animateFromEl.getBoundingClientRect();
      const dx = (r.left + r.width / 2) - window.innerWidth / 2;
      const dy = (r.top + r.height / 2) - window.innerHeight / 2;
      fromStyle = ` style="--from-x:${dx.toFixed(1)}px;--from-y:${dy.toFixed(1)}px"`;
    }
    const animCls = animateFromEl ? ' anim' : (slideDir === 'next' ? ' slide-next' : (slideDir === 'prev' ? ' slide-prev' : ''));
    const locked = Boolean(zoomState.locked);

    const cardHtml = `
      <div class="zoom-card theme-${card.theme || card.id}${equipped ? ' equipped' : ''}${locked ? ' zoom-locked' : ''}${animCls}"${fromStyle}>
        <div class="zc-frame">
          <span class="zc-corner zc-top"><b>${code}</b><svg><use href="#i-${card.icon}"/></svg></span>
          <div class="zc-art">
            <span class="zc-top-right">
              <span class="zc-kind-tag ${card.kind}">${kindShort}</span>
              ${equipped ? `<span class="zc-badge">✓ ${t('已裝備')}</span>` : ''}
            </span>
            <span class="zc-halo" aria-hidden="true"></span>
            <span class="zc-emblem"><svg><use href="#i-${card.icon}"/></svg></span>
            <b class="zc-title">${t(card.name)}</b>
            <span class="zc-en">${card.en}</span>
          </div>
          <div class="zc-body">${skillDetailSections(card, isPlayer)}</div>
          <div class="zc-foot">
            <button type="button" class="zc-btn${equipped ? ' remove' : ''}${!canAfford ? ' locked' : ''}" data-sz-toggle="${card.id}">${btnText}</button>
          </div>
        </div>
      </div>`;

    const existingRow = zoomStage.querySelector('.sz-row');
    const slot = zoomStage.querySelector('.sz-card-slot');
    if (!slot || (existingRow?.dataset.locked === '1') !== locked) {
      zoomStage.innerHTML = `
        <div class="sz-row" data-locked="${locked ? '1' : '0'}">
          ${locked ? '' : `<button type="button" class="sz-nav sz-prev" data-sz-step="-1" aria-label="${t('上一張')}"><svg><use href="#i-chev"/></svg></button>`}
          <div class="sz-card-slot">${cardHtml}</div>
          ${locked ? '' : `<button type="button" class="sz-nav sz-next" data-sz-step="1" aria-label="${t('下一張')}"><svg><use href="#i-chev"/></svg></button>`}
        </div>
        <div class="sz-tip">${locked ? t('點擊空白處關閉') : t('滾輪／左右鍵／左右拖曳切換卡片 · 點擊空白處關閉')}</div>`;
    } else {
      slot.innerHTML = cardHtml;
    }
    zoomOverlay.classList.add('open');
  }

  function stepSkillZoom(delta) {
    if (!zoomState || zoomState.locked || !SKILL_CARDS.length) return;
    const filter = zoomState.mode === 'player' ? charSkillFilter : cpSkillFilter;
    const pool = filteredSkillCards(filter).map((x) => x.card);
    if (!pool.length) return;
    const cur = Math.max(0, pool.findIndex((c) => c.id === zoomState.id));
    const nextIdx = (cur + delta + pool.length) % pool.length;
    zoomState.id = pool[nextIdx].id;
    renderSkillZoom(null, delta > 0 ? 'next' : 'prev');
    uiSound('select', settings);
  }

  function openSkillZoom(id, mode, sourceEl, locked = false) {
    zoomState = { id, mode, locked };
    renderSkillZoom(sourceEl);
    uiSound('open', settings);
  }
  function closeSkillZoom(silent) {
    clearTimeout(cardClickTimer);
    cardClickTimer = null;
    lastCardClick = null;
    if (!zoomState) return;
    zoomState = null;
    renderSkillZoom();
    if (!silent) uiSound('close', settings);
  }

  let szWheelAt = 0;
  let szSuppressClick = false;
  let szDrag = null;

  zoomOverlay?.addEventListener('wheel', (e) => {
    if (!zoomState || zoomState.locked) return;
    e.preventDefault();
    e.stopPropagation();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) < 4) return;
    const now = performance.now();
    if (now - szWheelAt < 220) return;
    szWheelAt = now;
    stepSkillZoom(d > 0 ? 1 : -1);
  }, { passive: false });

  zoomOverlay?.addEventListener('pointerdown', (e) => {
    if (!zoomState || zoomState.locked) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button')) return;
    const cardEl = zoomStage?.querySelector('.zoom-card');
    if (!cardEl) return;
    szDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      t0: performance.now(),
      dx: 0,
      moved: false,
      cardEl,
    };
  });

  window.addEventListener('pointermove', (e) => {
    if (!szDrag || e.pointerId !== szDrag.pointerId) return;
    const dx = e.clientX - szDrag.startX;
    const dy = e.clientY - szDrag.startY;
    szDrag.dx = dx;
    if (!szDrag.moved) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.8 && Math.abs(dy) > 16) { szDrag = null; return; }
      szDrag.moved = true;
      szDrag.cardEl.classList.remove('anim', 'slide-next', 'slide-prev');
      szDrag.cardEl.classList.add('swiping');
    }
    szDrag.cardEl.style.transition = 'none';
    szDrag.cardEl.style.transform = `translateX(${(dx * 0.58).toFixed(1)}px)`;
    szDrag.cardEl.style.opacity = String(Math.max(0.82, 1 - Math.abs(dx) / 850));
  });

  function finishZoomSwipe(e) {
    if (!szDrag || e.pointerId !== szDrag.pointerId) return;
    const d = szDrag;
    szDrag = null;
    if (!d.moved) return;
    szSuppressClick = true;
    setTimeout(() => { szSuppressClick = false; }, 120);
    d.cardEl.classList.remove('swiping');
    const elapsed = Math.max(1, performance.now() - d.t0);
    const fastFlick = elapsed < 240 && Math.abs(d.dx) >= 22;
    if (d.dx <= -36 || (fastFlick && d.dx < 0)) {
      stepSkillZoom(1); // 由右往左拖曳 -> 下一張
    } else if (d.dx >= 36 || (fastFlick && d.dx > 0)) {
      stepSkillZoom(-1); // 由左往右拖曳 -> 上一張
    } else {
      d.cardEl.style.transition = 'transform 0.16s cubic-bezier(.22, 1, .36, 1), opacity 0.16s ease';
      d.cardEl.style.transform = '';
      d.cardEl.style.opacity = '';
    }
  }
  zoomOverlay?.addEventListener('touchmove', (e) => {
    if (szDrag) e.preventDefault();
  }, { passive: false });

  window.addEventListener('pointerup', finishZoomSwipe);
  window.addEventListener('pointercancel', finishZoomSwipe);

  zoomOverlay?.addEventListener('click', (e) => {
    if (szSuppressClick) return;
    const nav = e.target.closest('[data-sz-step]');
    if (nav && zoomState) {
      stepSkillZoom(+nav.dataset.szStep);
      return;
    }
    if (e.target === zoomOverlay || e.target === zoomStage || e.target.classList.contains('sz-row') || e.target.closest('[data-sz-close]')) {
      closeSkillZoom();
      return;
    }
    const tog = e.target.closest('[data-sz-toggle]');
    if (tog && zoomState) {
      if (zoomState.mode === 'player') togglePlayerSkill(tog.dataset.szToggle);
      else toggleCustomSkill(tog.dataset.szToggle);
      renderSkillZoom();
    }
  });

  function renderCustom() {
    cpanel.innerHTML = `
      <div class="cp-head">
        <span class="cp-badge">✦</span>
        <b>${t('自訂對手')}</b>
        <div class="char-pill-toggle" id="cp-toggle" data-page="${cpPage}" role="tablist">
          <span class="cpt-thumb" aria-hidden="true"></span>
          <button type="button" role="tab" data-cppage="0" class="${cpPage === 0 ? 'active' : ''}">${t('能力值')}</button>
          <button type="button" role="tab" data-cppage="1" class="${cpPage === 1 ? 'active' : ''}">${t('技能卡')}</button>
        </div>
        <button type="button" class="cp-reset"><span>↺</span>${t('恢復預設')}</button>
      </div>
      <div class="cp-body">
        <div class="cp-main">
          <div class="cp-pane${cpPage === 0 ? ' active' : ''}" data-cppane="0">
            <div class="cp-list">
              <div class="cp-row cp-legend-row"><span></span><div class="cp-track"><button type="button" class="cp-legend" data-snap="all">${t('傳奇')} 100</button></div><span></span></div>
            ${CUSTOM_KEYS.map(({ key, name }) => `
              <div class="cp-row">
                <span class="cp-name"><i class="cp-ic cp-ic-${key}">${statIconSvg(key)}</i>${t(name)}</span>
                <div class="cp-track">
                  <input type="range" class="rng" min="0" max="${CUSTOM_MAX}" step="1" data-key="${key}" aria-label="${t(name)}">
                  <i class="cp-mark"></i>
                </div>
                <b class="cp-val" data-val="${key}"></b>
              </div>`).join('')}
            </div>
          </div>
          <div class="cp-pane${cpPage === 1 ? ' active' : ''}" data-cppane="1">
            <div class="cp-skills-body">
              <div class="skill-lib-head">
                <div class="skill-lib-left">
                  <h5>${t('技能卡圖鑑')}</h5>
                  <div class="skill-filter-pill" id="cp-skill-filter" data-filter="${cpSkillFilter}" role="tablist" aria-label="${t('篩選技能類型')}">
                    <span class="sfp-thumb" aria-hidden="true"></span>
                    <button type="button" role="tab" data-cpsf="all" class="${cpSkillFilter === 'all' ? 'active' : ''}" aria-selected="${cpSkillFilter === 'all'}">${t('全部')}</button>
                    <button type="button" role="tab" data-cpsf="active" class="${cpSkillFilter === 'active' ? 'active' : ''}" aria-selected="${cpSkillFilter === 'active'}">${t('主動')}</button>
                    <button type="button" role="tab" data-cpsf="passive" class="${cpSkillFilter === 'passive' ? 'active' : ''}" aria-selected="${cpSkillFilter === 'passive'}">${t('被動')}</button>
                  </div>
                </div>
                <span>${t('單擊放大 · 雙擊／拖曳裝備')}</span>
              </div>
              <div class="skill-grid" id="cp-skill-list"></div>
            </div>
          </div>
        </div>
        <aside class="cp-side">
          <div class="cp-side-head">
            <span>${t('對手技能')}</span>
            <small id="cp-slot-count">0 / ${SKILL_SLOT_MAX}</small>
          </div>
          <div class="cp-slots-col" id="cp-slots-col"></div>
        </aside>
      </div>`;
    syncCustom();
  }
  function setCpPage(idx) {
    cpPage = idx === 1 ? 1 : 0;
    closeSkillZoom(true);
    const tog = cpanel.querySelector('#cp-toggle');
    if (tog) {
      tog.dataset.page = String(cpPage);
      tog.querySelectorAll('button[data-cppage]').forEach((b, i) => b.classList.toggle('active', i === cpPage));
    }
    cpanel.querySelectorAll('.cp-pane').forEach((p, i) => p.classList.toggle('active', i === cpPage));
  }
  function toggleCustomSkill(id) {
    const cur = sanitizePlayerSkills(settings.customSkills, [true, true, true]);
    const existing = cur.indexOf(id);
    if (existing >= 0) {
      cur[existing] = null;
      settings.customSkills = cur;
      syncCustomSkills(); persist(); uiSound('select', settings);
      return;
    }
    const emptyIdx = cur.findIndex((x) => !x);
    if (emptyIdx < 0) {
      // 沒有空槽不可覆蓋現有技能卡，需先取消現有卡片
      const col = cpanel.querySelector('#cp-slots-col');
      if (col) { col.classList.remove('shake'); void col.offsetWidth; col.classList.add('shake'); }
      uiSound('close', settings);
      return;
    }
    cur[emptyIdx] = id;
    settings.customSkills = cur;
    syncCustomSkills(); persist(); uiSound('select', settings);
  }
  // 選自訂時：難度卡片只留星星以上（編號、名稱、星星），面板接在下面、壓住卡片底部
  function placePanel() {
    grid.parentElement.classList.toggle('cp-over', cpanel.classList.contains('show'));
  }
  function syncCustomSliders() {
    const c = settings.custom;
    cpanel.querySelectorAll('input[data-key]').forEach((el) => {
      const v = c[el.dataset.key] ?? CUSTOM_LEGEND;
      el.value = v; paint(el);
      const val = cpanel.querySelector(`[data-val="${el.dataset.key}"]`);
      val.textContent = `${v}`;
      val.dataset.tone = v > CUSTOM_LEGEND ? 'up' : v < CUSTOM_LEGEND ? 'down' : 'eq';
    });
    cpanel.classList.toggle('show', diff().custom === true);
    placePanel();
    const card = grid.querySelector('.diff-card.is-custom');
    if (card) {
      card.querySelectorAll('.stat b').forEach((b, i) => { b.style.width = `${((c[CUSTOM_KEYS[i].key] ?? CUSTOM_LEGEND) / CUSTOM_MAX) * 100}%`; });
      card.querySelector('.stars').textContent = customStars(c);
    }
  }
  function syncCustomSkills() {
    const skills = sanitizePlayerSkills(settings.customSkills, [true, true, true]);
    settings.customSkills = skills;
    const count = skills.filter(Boolean).length;
    const cnt = cpanel.querySelector('#cp-slot-count');
    if (cnt) cnt.textContent = `${count} / ${SKILL_SLOT_MAX}`;
    const col = cpanel.querySelector('#cp-slots-col');
    if (col) {
      col.innerHTML = Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
        const card = getSkillCard(skills[i]);
        if (card) {
          return `<button type="button" class="cp-slot-card filled theme-${card.theme || card.id}" data-cp-slot="${i}" data-cp-skill="${card.id}" draggable="true" title="${t('單擊檢視詳情 · 雙擊卸下 · 拖曳交換位置')}">
            <span class="cps-ic"><svg><use href="#i-${card.icon}"/></svg></span>
            <span class="cps-info"><b>${t(card.name)}</b><small>${skillSlotSummary(card)}</small></span>
            <span class="cps-act" data-cp-unequip-now="${i}">${t('卸下')}</span>
          </button>`;
        }
        return `<button type="button" class="cp-slot-card" data-cp-slot="${i}" data-cp-goto="1">
          <span class="cps-num">${i + 1}</span>
          <span class="cps-info"><b>${t('卡槽')} ${i + 1}</b><small>${t('空欄位')}</small></span>
        </button>`;
      }).join('');
    }
    const list = cpanel.querySelector('#cp-skill-list');
    if (list) list.innerHTML = skillCardsMarkup(skills, 0, cpSkillFilter);
  }
  function syncCustom() {
    syncCustomSliders();
    syncCustomSkills();
  }
  cpanel.addEventListener('input', (e) => {
    const el = e.target.closest('input[data-key]');
    if (!el) return;
    settings.custom = { ...settings.custom, [el.dataset.key]: +el.value };
    syncCustomSliders(); persist(true);
  });
  cpanel.addEventListener('change', (e) => { if (e.target.closest('input[data-key]')) { persist(); uiSound('select', settings); } });
  cpanel.addEventListener('click', (e) => {
    const tog = e.target.closest('button[data-cppage]');
    if (tog) {
      const next = +tog.dataset.cppage;
      if (next !== cpPage) { uiSound('select', settings); setCpPage(next); }
      return;
    }
    const sfBtn = e.target.closest('button[data-cpsf]');
    if (sfBtn) {
      const next = sfBtn.dataset.cpsf;
      if (next !== cpSkillFilter) {
        cpSkillFilter = next;
        const wrap = cpanel.querySelector('#cp-skill-filter');
        if (wrap) {
          wrap.dataset.filter = cpSkillFilter;
          wrap.querySelectorAll('button[data-cpsf]').forEach((b) => {
            const on = b.dataset.cpsf === cpSkillFilter;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
          });
        }
        syncCustomSkills();
        uiSound('select', settings);
      }
      return;
    }
    if (e.target.closest('[data-cp-goto]')) { uiSound('select', settings); setCpPage(1); return; }
    const uneqNow = e.target.closest('[data-cp-unequip-now]');
    if (uneqNow) {
      clearTimeout(cardClickTimer); cardClickTimer = null; lastCardClick = null;
      const idx = +uneqNow.dataset.cpUnequipNow;
      const cur = sanitizePlayerSkills(settings.customSkills, [true, true, true]);
      cur[idx] = null;
      settings.customSkills = cur;
      syncCustomSkills(); persist(); uiSound('select', settings);
      return;
    }
    const cpSlotFilled = e.target.closest('.cp-slot-card.filled[data-cp-skill]');
    if (cpSlotFilled) {
      handleEquippedSlotClick('cpu', +cpSlotFilled.dataset.cpSlot, cpSlotFilled.dataset.cpSkill, cpSlotFilled, e);
      return;
    }
    const skBtn = e.target.closest('button[data-skill]');
    if (skBtn) {
      handleSkillCardClick(skBtn.dataset.skill, 'cpu', skBtn, e);
      return;
    }
    if (e.target.closest('[data-snap]')) {
      settings.custom = { ...CUSTOM_DEFAULT };
      syncCustom(); persist(); uiSound('select', settings);
      return;
    }
    if (e.target.closest('.cp-reset')) {
      settings.custom = { ...CUSTOM_DEFAULT };
      settings.customSkills = [null, null, null];
      closeSkillZoom(true);
      syncCustom(); persist(); uiSound('select', settings);
    }
  });
  cpanel.addEventListener('dragstart', (e) => {
    const skBtn = e.target.closest('button[data-skill]');
    const slotBtn = e.target.closest('.cp-slot-card.filled[data-cp-slot]');
    if (!skBtn && !slotBtn) return;
    clearTimeout(cardClickTimer); cardClickTimer = null; lastCardClick = null;
    if (skBtn) {
      dragState = { scope: 'cpu', kind: 'lib', id: skBtn.dataset.skill, fromSlot: -1 };
      setCardDragGhost(e, dragState.id);
      requestAnimationFrame(() => { if (dragState) skBtn.classList.add('dragging'); highlightValidSlots('cpu'); });
    } else {
      const fromSlot = +slotBtn.dataset.cpSlot;
      const cur = sanitizePlayerSkills(settings.customSkills, [true, true, true]);
      if (!cur[fromSlot]) { e.preventDefault(); return; }
      dragState = { scope: 'cpu', kind: 'slot', id: cur[fromSlot], fromSlot };
      setCardDragGhost(e, dragState.id);
      requestAnimationFrame(() => { if (dragState) slotBtn.classList.add('dragging'); highlightValidSlots('cpu'); });
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragState.id);
  });
  cpanel.addEventListener('dragover', (e) => {
    if (!dragState || dragState.scope !== 'cpu') return;
    const slotEl = e.target.closest('.cp-slot-card[data-cp-slot]');
    if (!slotEl) return;
    e.preventDefault();
    const idx = +slotEl.dataset.cpSlot;
    const ok = canDropOnSlot('cpu', idx);
    e.dataTransfer.dropEffect = ok ? 'move' : 'none';
    slotEl.classList.toggle('drag-over', ok);
    slotEl.classList.toggle('drag-blocked', !ok);
  });
  cpanel.addEventListener('dragleave', (e) => {
    const slotEl = e.target.closest('.cp-slot-card[data-cp-slot]');
    if (slotEl && !slotEl.contains(e.relatedTarget)) slotEl.classList.remove('drag-over', 'drag-blocked');
  });
  cpanel.addEventListener('drop', (e) => {
    if (!dragState || dragState.scope !== 'cpu') return;
    const slotEl = e.target.closest('.cp-slot-card[data-cp-slot]');
    if (!slotEl) return;
    e.preventDefault();
    const idx = +slotEl.dataset.cpSlot;
    performSlotDrop('cpu', idx);
    dragState = null;
    clearDragVisuals();
  });
  renderGrid();

  function selectDifficulty(level) {
    settings.difficulty = level;
    grid.querySelectorAll('.diff-card').forEach((c) => c.classList.toggle('selected', +c.dataset.level === level));
    cpanel.classList.toggle('show', DIFFICULTIES[level - 1]?.custom === true);
    placePanel();
    persist();
  }
  grid.addEventListener('click', (e) => {
    const card = e.target.closest('.diff-card');
    if (card) { uiSound('select', settings); selectDifficulty(+card.dataset.level); }
  });
  grid.addEventListener('dblclick', (e) => { if (e.target.closest('.diff-card')) closeModal(); });
  selectDifficulty(settings.difficulty);

  // ---------- 設定 ----------
  const syncs = [];
  const seg = (id, get, set) => {
    const el = $(id);
    const sync = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.value === get()));
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      set(b.dataset.value); uiSound('select', settings); sync(); persist();
    });
    sync();
    syncs.push(sync);
  };
  seg('#set-speed', () => String(settings.gameSpeed ?? 1.15), (v) => { settings.gameSpeed = +v; });
  seg('#set-marker', () => (settings.landingMarker ? 'on' : 'off'), (v) => { settings.landingMarker = v === 'on'; });
  // 語言
  const modeFormats = { free: settings.matchFormat === 'doubles' ? 'doubles' : 'singles', online: 'singles', arena: 'singles' };
  function syncModeFormats() {
    document.querySelectorAll('.mode-format[data-format-card]').forEach((btn) => {
      const key = btn.dataset.formatCard;
      const fmt = modeFormats[key] || 'singles';
      btn.dataset.format = fmt;
      btn.classList.remove('shake');
      const nameEl = btn.querySelector('.mf-name');
      const badgeEl = btn.querySelector('.mf-badge');
      if (nameEl) nameEl.textContent = fmt === 'doubles' ? t('雙打') : t('單打');
      if (badgeEl) badgeEl.textContent = fmt === 'doubles' ? '2v2' : '1v1';
    });
  }
  const setLang = (l) => {
    applyLang(l); renderGrid(); renderCharacter(); renderAppearance(); refreshLabels(); syncModeFormats();
    grid.querySelectorAll('.diff-card').forEach((c) => c.classList.toggle('selected', +c.dataset.level === settings.difficulty));
  };
  seg('#set-lang', () => settings.lang || 'zh', (v) => { settings.lang = v; setLang(v); });
  seg('#set-sound', () => (settings.sound ? 'on' : 'off'), (v) => { settings.sound = v === 'on'; });
  // 滑鼠靈敏度
  const sens = $('#set-sens');
  const sensVal = $('#set-sens-val');
  const syncSens = () => {
    sens.value = settings.sensitivity;
    sensVal.textContent = `${settings.sensitivity}%`;
    paint(sens);
  };
  sens.addEventListener('input', () => { settings.sensitivity = +sens.value; syncSens(); persist(); });
  syncSens();
  // 音量
  const vol = $('#set-vol'), volVal = $('#set-vol-val');
  const syncVol = () => {
    const v = settings.volume ?? 50;
    vol.value = v; volVal.textContent = `${v}%`; paint(vol);
  };
  vol.addEventListener('input', () => { settings.volume = +vol.value; syncVol(); persist(); });
  vol.addEventListener('change', () => uiSound('select', settings));
  syncVol();

  // 恢復預設：除了玩家名稱、角色祈點、語言（和難度），全部改回預設值
  $('#set-reset').addEventListener('click', () => {
    for (const k of ['sensitivity', 'gameSpeed', 'landingMarker', 'sound', 'volume']) settings[k] = DEFAULT_SETTINGS[k];
    syncs.forEach((f) => f()); syncSens(); syncVol(); persist();
    uiSound('select', settings);
  });

  // ---------- 角色（玩家／隊友切換＋名稱＋3 個可購買／退回卡槽＋祈點能力值／技能卡膠囊切換） ----------
  const CHAR_PAGES = [
    { id: 'char-page-stats',  sub: () => t('預設 50 · 範圍 0–150') },
    { id: 'char-page-skills', sub: () => {
      const P = getRoleProfile();
      return `${t('已解鎖')} ${unlockedSlotCount(settings[P.unlockedKey] ?? settings[P.slotsKey])} / ${SKILL_SLOT_MAX}`;
    } },
  ];
  let charPage = 0;
  let charView = 'char';   // 'char' | 'appearance'（同框切換，不關閉視窗）
  const charBoxEl = $('#char-modal-box');
  const charTitleEl = $('#char-title');
  const nameInput = $('#char-name');
  const nameLabelEl = $('#char-name-label');
  const charRoleToggle = $('#char-role-toggle');
  const charStatsEl = $('#char-stats');
  const charRadarEl = $('#char-radar');
  const charToggle = $('#char-toggle');
  const skillSlotsEl = $('#char-skill-slots');
  const skillListEl = $('#char-skill-list');
  const updateCharTitle = () => {
    if (!charTitleEl) return;
    charTitleEl.textContent = t(charView === 'appearance' ? (isPartnerRole() ? '隊友外觀' : '外觀') : '角色');
  };
  const syncName = () => {
    const P = getRoleProfile();
    const val = settings[P.nameKey];
    nameInput.value = !val || val === P.defaultName ? '' : val;
    nameInput.placeholder = t(P.defaultName);
    if (nameLabelEl) nameLabelEl.textContent = t(isPartnerRole() ? '隊友名稱' : '玩家名稱');
    $('#char-avatar-btn')?.classList.toggle('is-partner', isPartnerRole());
  };
  function setCharRole(role) {
    charRole = role === 'partner' ? 'partner' : 'player';
    closeSkillZoom(true);
    if (charRoleToggle) {
      charRoleToggle.dataset.role = charRole;
      charRoleToggle.querySelectorAll('button[data-role]').forEach((b) => {
        const on = b.dataset.role === charRole;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
    }
    syncName();
    syncCharacter();
    renderSkills();
    updateCharTitle();
    if (charView === 'appearance') {
      renderAppearance();
      const P = getRoleProfile();
      appPreview?.update(appearanceToPlayerOpts(settings[P.appKey]));
    }
    if (charPage === 1) $('#char-tab-sub').textContent = CHAR_PAGES[1].sub();
  }
  charRoleToggle?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-role]');
    const next = b ? b.dataset.role : (charRole === 'player' ? 'partner' : 'player');
    if (next !== charRole) { uiSound('select', settings); setCharRole(next); }
  });
  syncName();
  nameInput.addEventListener('input', () => {
    const P = getRoleProfile();
    settings[P.nameKey] = nameInput.value.trim() || P.defaultName;
    persist();
  });

  function setCharPage(idx) {
    charPage = Math.max(0, Math.min(CHAR_PAGES.length - 1, idx));
    closeSkillZoom(true);
    charToggle.dataset.page = String(charPage);
    charToggle.querySelectorAll('button[data-page]').forEach((b, i) => {
      const on = i === charPage;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('#char-tab-sub').textContent = CHAR_PAGES[charPage].sub();
    CHAR_PAGES.forEach((pg, i) => $(`#${pg.id}`).classList.toggle('active', i === charPage));
    $('#char-reset').classList.toggle('hidden', charPage !== 0);
  }
  function togglePlayerSkill(id) {
    const P = getRoleProfile();
    const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
    const cur = sanitizePlayerSkills(settings[P.skillsKey], mask);
    const existing = cur.indexOf(id);
    if (existing >= 0) {
      cur[existing] = null;
      settings[P.skillsKey] = cur;
      syncCharacter(); renderSkills(); persist(); uiSound('select', settings);
      return;
    }
    const emptyIdx = mask.findIndex((open, i) => open && !cur[i]);
    if (emptyIdx < 0) {
      // 沒有空槽不可替代已裝備技能，需先取消現有卡片
      skillSlotsEl.classList.remove('shake'); void skillSlotsEl.offsetWidth; skillSlotsEl.classList.add('shake');
      uiSound('close', settings);
      return;
    }
    const need = getSkillCard(id)?.pointCost || 0;
    const rem = remainingPlayerPoints(settings[P.statsKey], mask, cur);
    if (rem < need) {
      const box = $('#char-pts-box');
      if (box) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); }
      uiSound('close', settings);
      return;
    }
    cur[emptyIdx] = id;
    settings[P.skillsKey] = cur;
    syncCharacter(); renderSkills(); persist(); uiSound('select', settings);
  }
  charToggle.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-page]');
    const next = b ? +b.dataset.page : (charPage === 0 ? 1 : 0);
    if (next !== charPage) { uiSound('select', settings); setCharPage(next); }
  });

  function renderSkills() {
    const P = getRoleProfile();
    const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
    settings[P.unlockedKey] = mask;
    settings[P.slotsKey] = unlockedSlotCount(mask);
    const equipped = sanitizePlayerSkills(settings[P.skillsKey], mask);
    settings[P.skillsKey] = equipped;
    const rem = remainingPlayerPoints(settings[P.statsKey], mask, equipped);
    const costEl = $('#char-slot-cost');
    if (costEl) costEl.innerHTML = `${t('擴充')} ${SKILL_SLOT_COST}${SP_IC} / ${t('欄')}`;
    const limitEl = $('#char-skill-limit');
    if (limitEl) {
      limitEl.textContent = t('單擊放大 · 雙擊／拖曳裝備');
    }
    if (charPage === 1) $('#char-tab-sub').textContent = CHAR_PAGES[1].sub();

    skillSlotsEl.innerHTML = Array.from({ length: SKILL_SLOT_MAX }, (_, i) => {
      const isFree = i < SKILL_SLOT_FREE;
      const open = mask[i];
      const card = open ? getSkillCard(equipped[i]) : null;
      const cornerBadge = isFree
        ? `<span class="cm-free">${t('常駐')}</span>`
        : `<button type="button" class="cm-refund" data-slot-refund="${i}" draggable="false" title="${t('退回卡槽')} (+${SKILL_SLOT_COST})">↺+${SKILL_SLOT_COST}</button>`;
      if (card) {
        const subText = card.kind === 'active'
          ? (isPartnerRole() ? t('自動') : `${t('鍵')} ${i + 1}`)
          : t('被動');
        return `<div class="cm-slot filled theme-${card.theme || card.id}" data-slot-action="inspect" data-slot="${i}" data-slot-skill="${card.id}" draggable="true" title="${t('單擊檢視詳情 · 雙擊卸下 · 拖曳交換位置')}">
          ${cornerBadge}
          <span class="cm-ic"><svg><use href="#i-${card.icon}"/></svg></span>
          <span class="cm-name">${t(card.name)}</span>
          <span class="cm-sub">${subText}</span>
        </div>`;
      }
      if (open) {
        return `<div class="cm-slot open" data-slot-action="goto" data-slot="${i}">
          ${cornerBadge}
          <span class="cm-name">${t('卡槽')} ${i + 1}</span>
          <span class="cm-sub">${t('空欄位')}</span>
        </div>`;
      }
      const canBuy = rem >= SKILL_SLOT_COST;
      return `<button type="button" class="cm-slot locked${canBuy ? ' can-buy' : ''}" data-slot-buy="${i}" ${canBuy ? '' : 'disabled'}>
        <svg class="cm-lock"><use href="#i-lock"/></svg>
        <span class="cm-name">${t('卡槽')} ${i + 1}</span>
        <span class="cm-sub">-${SKILL_SLOT_COST}${SP_IC}</span>
      </button>`;
    }).join('');

    skillListEl.innerHTML = skillCardsMarkup(equipped, 0, charSkillFilter);
  }

  const charSkillFilterEl = $('#char-skill-filter');
  charSkillFilterEl?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sf]');
    if (!b) return;
    const next = b.dataset.sf;
    if (next === charSkillFilter) return;
    charSkillFilter = next;
    charSkillFilterEl.dataset.filter = charSkillFilter;
    charSkillFilterEl.querySelectorAll('button[data-sf]').forEach((btn) => {
      const on = btn.dataset.sf === charSkillFilter;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderSkills();
    uiSound('select', settings);
  });

  skillSlotsEl.addEventListener('click', (e) => {
    const P = getRoleProfile();
    const refBtn = e.target.closest('[data-slot-refund]');
    if (refBtn) {
      e.stopPropagation();
      const idx = +refBtn.dataset.slotRefund;
      const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
      if (idx < SKILL_SLOT_FREE || idx >= SKILL_SLOT_MAX || !mask[idx]) return;
      mask[idx] = false;
      const eq = sanitizePlayerSkills(settings[P.skillsKey], mask);
      eq[idx] = null;
      settings[P.unlockedKey] = mask;
      settings[P.slotsKey] = unlockedSlotCount(mask);
      settings[P.skillsKey] = eq;
      syncCharacter(); renderSkills(); persist(); uiSound('select', settings);
      return;
    }
    const buyBtn = e.target.closest('[data-slot-buy]');
    if (buyBtn && !buyBtn.disabled) {
      const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
      const wantIdx = +buyBtn.dataset.slotBuy;
      const rem = remainingPlayerPoints(settings[P.statsKey], mask, settings[P.skillsKey]);
      if (wantIdx < SKILL_SLOT_FREE || wantIdx >= SKILL_SLOT_MAX || mask[wantIdx] || rem < SKILL_SLOT_COST) return;
      mask[wantIdx] = true;
      settings[P.unlockedKey] = mask;
      settings[P.slotsKey] = unlockedSlotCount(mask);
      syncCharacter(); renderSkills(); persist(); uiSound('select', settings);
      return;
    }
    const slotEl = e.target.closest('[data-slot-action]');
    if (!slotEl) return;
    if (slotEl.dataset.slotAction === 'inspect' && slotEl.dataset.slotSkill) {
      handleEquippedSlotClick('player', +slotEl.dataset.slot, slotEl.dataset.slotSkill, slotEl, e);
    } else if (slotEl.dataset.slotAction === 'goto' && charPage !== 1) {
      uiSound('select', settings); setCharPage(1);
    }
  });
  skillListEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-skill]');
    if (!b) return;
    handleSkillCardClick(b.dataset.skill, 'player', b, e);
  });
  skillListEl.addEventListener('dragstart', (e) => {
    cancelPendingCardClick();
    const b = e.target.closest('button[data-skill]');
    if (!b) return;
    clearTimeout(cardClickTimer); cardClickTimer = null; lastCardClick = null;
    dragState = { scope: 'player', kind: 'lib', id: b.dataset.skill, fromSlot: -1 };
    setCardDragGhost(e, dragState.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragState.id);
    requestAnimationFrame(() => { if (dragState) b.classList.add('dragging'); highlightValidSlots('player'); });
  });
  skillSlotsEl.addEventListener('dragstart', (e) => {
    cancelPendingCardClick();
    if (e.target.closest('[data-slot-refund]')) { e.preventDefault(); return; }
    const slotEl = e.target.closest('.cm-slot.filled[data-slot]');
    if (!slotEl) return;
    const fromSlot = +slotEl.dataset.slot;
    const P = getRoleProfile();
    const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
    const cur = sanitizePlayerSkills(settings[P.skillsKey], mask);
    if (!cur[fromSlot]) { e.preventDefault(); return; }
    dragState = { scope: 'player', kind: 'slot', id: cur[fromSlot], fromSlot };
    setCardDragGhost(e, dragState.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragState.id);
    requestAnimationFrame(() => { if (dragState) slotEl.classList.add('dragging'); highlightValidSlots('player'); });
  });
  skillSlotsEl.addEventListener('dragover', (e) => {
    if (!dragState || dragState.scope !== 'player') return;
    const slotEl = e.target.closest('.cm-slot[data-slot]');
    if (!slotEl) return;
    e.preventDefault();
    const idx = +slotEl.dataset.slot;
    const ok = canDropOnSlot('player', idx);
    e.dataTransfer.dropEffect = ok ? 'move' : 'none';
    slotEl.classList.toggle('drag-over', ok);
    slotEl.classList.toggle('drag-blocked', !ok);
  });
  skillSlotsEl.addEventListener('dragleave', (e) => {
    const slotEl = e.target.closest('.cm-slot[data-slot]');
    if (slotEl && !slotEl.contains(e.relatedTarget)) slotEl.classList.remove('drag-over', 'drag-blocked');
  });
  skillSlotsEl.addEventListener('drop', (e) => {
    if (!dragState || dragState.scope !== 'player') return;
    const slotEl = e.target.closest('.cm-slot[data-slot]');
    if (!slotEl) return;
    e.preventDefault();
    const idx = +slotEl.dataset.slot;
    performSlotDrop('player', idx);
    dragState = null;
    clearDragVisuals();
  });

  let radarNodes = null;
  function renderRadar(rebuild = false) {
    const cx = 110, cy = 104, R = 68, n = PLAYER_STAT_KEYS.length;
    const pt = (i, r) => {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / n;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    };
    const poly = (vals) => vals.map((v, i) => pt(i, (v / PLAYER_STAT_MAX) * R).map((c) => c.toFixed(1)).join(',')).join(' ');
    const P = getRoleProfile();
    const vals = PLAYER_STAT_KEYS.map(({ key }) => settings[P.statsKey][key] ?? PLAYER_STAT_DEFAULT);
    if (!rebuild && radarNodes) {
      radarNodes.poly.setAttribute('points', poly(vals));
      vals.forEach((v, i) => {
        const [x, y] = pt(i, (v / PLAYER_STAT_MAX) * R);
        radarNodes.dots[i].setAttribute('cx', x.toFixed(1));
        radarNodes.dots[i].setAttribute('cy', y.toFixed(1));
        radarNodes.vals[i].textContent = v;
      });
      return;
    }
    const rings = [50, 100, 150].map((lv) => {
      const pts = poly(Array(n).fill(lv));
      return lv === 50
        ? `<polygon points="${pts}" fill="none" stroke="#9aa8cc" stroke-width="1.4" stroke-dasharray="3 3"/>`
        : `<polygon points="${pts}" fill="none" stroke="#e2e8f7" stroke-width="1.2"/>`;
    }).join('');
    const spokes = PLAYER_STAT_KEYS.map((_, i) => {
      const [x, y] = pt(i, R);
      return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e4eaf7" stroke-width="1.2"/>`;
    }).join('');
    const dataPoly = poly(vals);
    const dots = vals.map((v, i) => {
      const [x, y] = pt(i, (v / PLAYER_STAT_MAX) * R);
      return `<circle data-rdot="${i}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#fff" stroke="${STAT_COLORS[PLAYER_STAT_KEYS[i].key]}" stroke-width="2.5"/>`;
    }).join('');
    const labels = PLAYER_STAT_KEYS.map(({ key, name }, i) => {
      const [x, y] = pt(i, R + 22);
      const anchor = Math.abs(x - cx) < 8 ? 'middle' : x > cx ? 'start' : 'end';
      const dy = y < cy - 30 ? -4 : y > cy + 30 ? 10 : 2;
      return `<text x="${x.toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${anchor}">${t(name)}</text>` +
             `<text class="cr-val" data-rval="${i}" x="${x.toFixed(1)}" y="${(y + dy + 13).toFixed(1)}" text-anchor="${anchor}">${vals[i]}</text>`;
    }).join('');
    charRadarEl.innerHTML = `<svg class="char-radar" viewBox="0 0 220 218" aria-hidden="true">
      <defs>
        <linearGradient id="cr-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#3b82ff" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0.28"/>
        </linearGradient>
      </defs>
      ${rings}${spokes}
      <polygon data-rpoly points="${dataPoly}" fill="url(#cr-fill)" stroke="#2f7bff" stroke-width="2.4" stroke-linejoin="round"/>
      ${dots}${labels}
    </svg>`;
    radarNodes = {
      poly: charRadarEl.querySelector('[data-rpoly]'),
      dots: PLAYER_STAT_KEYS.map((_, i) => charRadarEl.querySelector(`[data-rdot="${i}"]`)),
      vals: PLAYER_STAT_KEYS.map((_, i) => charRadarEl.querySelector(`[data-rval="${i}"]`)),
    };
  }

  function renderCharacter() {
    charStatsEl.innerHTML = PLAYER_STAT_KEYS.map(({ key, name, desc }) => `
      <div class="char-row" data-stat="${key}">
        <div class="char-row-top">
          <i class="cp-ic cp-ic-${key}">${statIconSvg(key)}</i>
          <span class="char-row-name">${t(name)}</span>
          <span class="char-row-desc">${t(desc)}</span>
          <b class="char-val" data-pval="${key}">50</b>
        </div>
        <div class="char-row-ctrl">
          <button type="button" class="char-step big" data-key="${key}" data-delta="-5" aria-label="${t(name)} -5">−5</button>
          <button type="button" class="char-step" data-key="${key}" data-delta="-1" aria-label="${t(name)} -1">−</button>
          <div class="char-track">
            <input type="range" class="rng" min="${PLAYER_STAT_MIN}" max="${PLAYER_STAT_MAX}" step="1" data-pstat="${key}" aria-label="${t(name)}">
            <i class="char-mark"></i>
          </div>
          <button type="button" class="char-step" data-key="${key}" data-delta="1" aria-label="${t(name)} +1">+</button>
          <button type="button" class="char-step big" data-key="${key}" data-delta="5" aria-label="${t(name)} +5">+5</button>
        </div>
      </div>`).join('');
    renderRadar(true);
    syncCharacter();
    renderSkills();
    setCharPage(charPage);
  }

  function syncCharacter() {
    const P = getRoleProfile();
    const s = settings[P.statsKey];
    const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
    const rem = remainingPlayerPoints(s, mask, settings[P.skillsKey]);
    const used = PLAYER_STAT_TOTAL - rem;
    $('#char-pts').textContent = rem;
    $('#char-pts-total').textContent = `${t('已配')} ${used} / ${PLAYER_STAT_TOTAL}`;
    $('#char-pts-box').classList.toggle('zero', rem <= 0);
    for (const { key } of PLAYER_STAT_KEYS) {
      const v = s[key] ?? PLAYER_STAT_DEFAULT;
      const cap = Math.min(PLAYER_STAT_MAX, v + rem);
      const inp = charStatsEl.querySelector(`input[data-pstat="${key}"]`);
      if (inp) {
        inp.value = v;
        paint(inp);
        inp.style.setProperty('--cap', ((cap - PLAYER_STAT_MIN) / (PLAYER_STAT_MAX - PLAYER_STAT_MIN)).toFixed(4));
      }
      const valEl = charStatsEl.querySelector(`[data-pval="${key}"]`);
      if (valEl) {
        valEl.textContent = v;
        valEl.dataset.tone = v >= PLAYER_STAT_MAX ? 'max' : v > PLAYER_STAT_DEFAULT ? 'up' : v < PLAYER_STAT_DEFAULT ? 'down' : 'eq';
      }
      charStatsEl.querySelectorAll(`button[data-key="${key}"]`).forEach((b) => {
        const d = +b.dataset.delta;
        b.disabled = d < 0 ? v <= PLAYER_STAT_MIN : (v >= PLAYER_STAT_MAX || rem <= 0);
      });
    }
    renderRadar();
  }

  let lastCanBuySlot = null;
  function setPlayerStat(key, want, defer = false) {
    const P = getRoleProfile();
    const s = settings[P.statsKey];
    const cur = s[key] ?? PLAYER_STAT_DEFAULT;
    const mask = normalizeUnlockedSlots(settings[P.unlockedKey] ?? settings[P.slotsKey]);
    const rem = remainingPlayerPoints(s, mask, settings[P.skillsKey]);
    const maxAllowed = Math.min(PLAYER_STAT_MAX, cur + rem);
    const next = Math.max(PLAYER_STAT_MIN, Math.min(maxAllowed, Math.round(want)));
    if (next === cur) { syncCharacter(); return false; }
    settings[P.statsKey] = { ...s, [key]: next };
    syncCharacter();
    const canBuy = remainingPlayerPoints(settings[P.statsKey], mask, settings[P.skillsKey]) >= SKILL_SLOT_COST;
    if (canBuy !== lastCanBuySlot) { lastCanBuySlot = canBuy; renderSkills(); }
    persist(defer);
    return true;
  }

  charStatsEl.addEventListener('input', (e) => {
    const el = e.target.closest('input[data-pstat]');
    if (!el) return;
    setPlayerStat(el.dataset.pstat, +el.value, true);
  });
  charStatsEl.addEventListener('change', (e) => {
    if (e.target.closest('input[data-pstat]')) { persist(); uiSound('select', settings); }
  });
  charStatsEl.addEventListener('click', (e) => {
    const b = e.target.closest('button.char-step');
    if (!b || b.disabled) return;
    const key = b.dataset.key;
    const P = getRoleProfile();
    const cur = settings[P.statsKey][key] ?? PLAYER_STAT_DEFAULT;
    if (setPlayerStat(key, cur + +b.dataset.delta)) uiSound('select', settings);
  });
  $('#char-reset').addEventListener('click', () => {
    const P = getRoleProfile();
    settings[P.statsKey] = { ...PLAYER_STATS_DEFAULT };
    settings[P.unlockedKey] = [true, false, false];
    settings[P.slotsKey] = SKILL_SLOT_FREE;
    settings[P.skillsKey] = [null, null, null];
    closeSkillZoom(true);
    syncCharacter(); renderSkills(); persist(); uiSound('select', settings);
  });
  renderCharacter();

  // ---------- 角色外觀自訂（支援玩家與隊友） ----------
  settings.playerAppearance = sanitizeAppearance(settings.playerAppearance);
  settings.partnerAppearance = sanitizeAppearance(settings.partnerAppearance);
  const lastFemaleBottomByRole = {
    player: settings.playerAppearance.sex === 'F' ? settings.playerAppearance.bottomType : 'Skirt',
    partner: settings.partnerAppearance.sex === 'F' ? settings.partnerAppearance.bottomType : 'Skirt',
  };
  let appPreview = null;
  const appStageEl = $('#app-stage');
  const appCanvasEl = $('#app-preview-canvas');
  const appSexToggle = $('#app-sex-toggle');
  const appHairStyleEl = $('#app-hairstyle');
  const appBottomTypeEl = $('#app-bottomtype');
  const appPaletteEl = $('#app-palette');

  const LIGHT_SWATCHES = new Set(['#f2f4f8', '#eef1f6', '#f4f6fb']);
  function swatchBg(part, item) {
    if (part === 'shirt') return `linear-gradient(135deg, ${item.shirt} 56%, ${item.trim} 56%)`;
    if (part === 'shoes') return `linear-gradient(135deg, ${item.shoe} 56%, ${item.accent} 56%)`;
    if (part === 'hair') return item.hair;
    if (part === 'bottom') return item.bottom;
    return item.racket;
  }
  function swatchPrimaryHex(part, item) {
    if (part === 'shirt') return item.shirt;
    if (part === 'shoes') return item.shoe;
    if (part === 'hair') return item.hair;
    if (part === 'bottom') return item.bottom;
    return item.racket;
  }

  function renderAppearance() {
    if (!appSexToggle) return;
    const P = getRoleProfile();
    const a = sanitizeAppearance(settings[P.appKey]);
    settings[P.appKey] = a;
    const lk = getLang() === 'en' ? 'en' : 'zh';
    updateCharTitle();

    appSexToggle.dataset.page = a.sex === 'F' ? '1' : '0';
    appSexToggle.querySelectorAll('button[data-sex]').forEach((b) => {
      const on = b.dataset.sex === a.sex;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });

    appHairStyleEl.innerHTML = APPEARANCE_OPTIONS.hairStyle[a.sex].map((h) => {
      const on = h.id === a.hairStyle;
      return `<button type="button" role="radio" data-hairstyle="${h.id}" class="${on ? 'active' : ''}" aria-checked="${on}">${h[lk]}</button>`;
    }).join('');

    appBottomTypeEl.innerHTML = APPEARANCE_OPTIONS.bottomType.map((b) => {
      const disabled = a.sex === 'M' && b.id === 'Skirt';
      const on = !disabled && b.id === a.bottomType;
      return `<button type="button" role="radio" data-bottomtype="${b.id}" class="${on ? 'active' : ''}" aria-checked="${on}"${disabled ? ' disabled' : ''}>${b[lk]}</button>`;
    }).join('');

    for (const part of ['hair', 'shirt', 'bottom', 'shoes', 'racket']) {
      const list = APPEARANCE_OPTIONS[part];
      const curIdx = a[part];
      const wrap = $(`#app-sw-${part}`);
      const valEl = $(`#app-val-${part}`);
      if (valEl) valEl.textContent = list[curIdx]?.[lk] || '';
      if (!wrap) continue;
      wrap.innerHTML = list.map((item, idx) => {
        const on = idx === curIdx;
        const light = LIGHT_SWATCHES.has(swatchPrimaryHex(part, item)) ? ' is-light' : '';
        const label = item[lk];
        return `<button type="button" class="app-swatch${on ? ' active' : ''}${light}" data-part="${part}" data-idx="${idx}" style="--sw:${swatchBg(part, item)}" title="${label}" aria-label="${label}" aria-pressed="${on}"></button>`;
      }).join('');
    }
  }

  function applyAppearance(next, playSound = true) {
    const P = getRoleProfile();
    settings[P.appKey] = sanitizeAppearance(next);
    if (settings[P.appKey].sex === 'F') lastFemaleBottomByRole[charRole] = settings[P.appKey].bottomType;
    renderAppearance();
    const opts = appearanceToPlayerOpts(settings[P.appKey]);
    appPreview?.update(opts);
    onAppearance?.(settings[P.appKey], charRole);
    persist();
    if (playSound) uiSound('select', settings);
  }

  appSexToggle?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sex]');
    if (!b) return;
    const P = getRoleProfile();
    const nextSex = b.dataset.sex;
    if (nextSex === settings[P.appKey].sex) return;
    applyAppearance({
      ...settings[P.appKey],
      sex: nextSex,
      bottomType: nextSex === 'F' ? lastFemaleBottomByRole[charRole] : 'Shorts',
    });
  });

  appHairStyleEl?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-hairstyle]');
    const P = getRoleProfile();
    if (!b || b.dataset.hairstyle === settings[P.appKey].hairStyle) return;
    applyAppearance({ ...settings[P.appKey], hairStyle: b.dataset.hairstyle });
  });

  appBottomTypeEl?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-bottomtype]');
    const P = getRoleProfile();
    if (!b || b.disabled || b.dataset.bottomtype === settings[P.appKey].bottomType) return;
    applyAppearance({ ...settings[P.appKey], bottomType: b.dataset.bottomtype });
  });

  appPaletteEl?.addEventListener('click', (e) => {
    const b = e.target.closest('button.app-swatch[data-part]');
    if (!b) return;
    const P = getRoleProfile();
    const part = b.dataset.part;
    const idx = +b.dataset.idx;
    if (settings[P.appKey][part] === idx) return;
    applyAppearance({ ...settings[P.appKey], [part]: idx });
  });

  $('#app-random')?.addEventListener('click', () => applyAppearance(randomAppearance()));
  $('#app-reset')?.addEventListener('click', () => {
    const P = getRoleProfile();
    lastFemaleBottomByRole[charRole] = P.defaultApp.sex === 'F' ? P.defaultApp.bottomType : 'Skirt';
    applyAppearance({ ...P.defaultApp });
  });
  $('#app-rot-reset')?.addEventListener('click', (e) => {
    e.stopPropagation();
    appPreview?.resetRotation();
    uiSound('select', settings);
  });

  let appDrag = null;
  appStageEl?.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#app-rot-reset')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    appDrag = { pointerId: e.pointerId, lastX: e.clientX };
    appStageEl.classList.add('dragging');
    appStageEl.setPointerCapture?.(e.pointerId);
  });
  appStageEl?.addEventListener('pointermove', (e) => {
    if (!appDrag || e.pointerId !== appDrag.pointerId) return;
    const dx = e.clientX - appDrag.lastX;
    appDrag.lastX = e.clientX;
    appPreview?.rotateBy(dx * 0.012);
  });
  appStageEl?.addEventListener('touchmove', (e) => {
    if (appDrag) e.preventDefault();
  }, { passive: false });
  const endAppDrag = (e) => {
    if (!appDrag || e.pointerId !== appDrag.pointerId) return;
    appDrag = null;
    appStageEl?.classList.remove('dragging');
  };
  appStageEl?.addEventListener('pointerup', endAppDrag);
  appStageEl?.addEventListener('pointercancel', endAppDrag);
  window.addEventListener('resize', () => {
    if (openModal?.id === 'modal-character' && charView === 'appearance') appPreview?.resize();
  });
  function ensureAppPreview() {
    if (appPreview || !appCanvasEl) return;
    const P = getRoleProfile();
    appPreview = createAppearancePreview(appCanvasEl, appearanceToPlayerOpts(settings[P.appKey]));
  }
  function setCharView(view) {
    charView = view === 'appearance' ? 'appearance' : 'char';
    closeSkillZoom(true);
    if (charBoxEl) charBoxEl.dataset.view = charView;
    const isApp = charView === 'appearance';
    charBoxEl?.querySelector('.char-view-main')?.setAttribute('aria-hidden', String(isApp));
    charBoxEl?.querySelector('.char-view-app')?.setAttribute('aria-hidden', String(!isApp));
    updateCharTitle();
    if (isApp) {
      renderAppearance();
      ensureAppPreview();
      const P = getRoleProfile();
      appPreview?.update(appearanceToPlayerOpts(settings[P.appKey]));
      appPreview?.start();
    } else {
      appPreview?.stop();
      syncName(); syncCharacter(); renderSkills();
    }
  }
  renderAppearance();

  // ---------- 操作手冊分頁 ----------
  const tabs = $('#manual-tabs');
  // 同一頁（規則與技巧）在兩個分類下都有按鈕：只亮被點的那一顆
  const tabBtns = () => tabs.querySelectorAll('.tab-list button');
  function showTab(name, btn) {
    btn ??= tabs.querySelector(`.tab-list button[data-tab="${name}"]`);
    tabBtns().forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-pages article').forEach((a) => a.classList.toggle('active', a.dataset.page === name));
    const pages = document.querySelector('.tab-pages'); if (pages) pages.scrollTop = 0;
    if (btn && tabs.scrollWidth > tabs.clientWidth) {
      // 手機上分頁是橫的一排：捲到這個分類的標題（看得到「手機玩法」），按鈕太遠才改捲到按鈕
      const base = tabs.getBoundingClientRect().left - tabs.scrollLeft;
      const secX = btn.closest('.tab-sec').getBoundingClientRect().left - base;
      const r = btn.getBoundingClientRect(), btnEnd = r.right - base;
      tabs.scrollLeft = btnEnd - secX < tabs.clientWidth ? secX - 4 : r.left - base - 60;
    }
  }
  // 分類可以展開／收起
  function setGroup(sec, open) {
    sec.classList.toggle('collapsed', !open);
    sec.querySelector('.tab-group').setAttribute('aria-expanded', String(open));
  }
  tabs.addEventListener('click', (e) => {
    const g = e.target.closest('.tab-group');
    if (g) { uiSound('toggle', settings); const sec = g.closest('.tab-sec'); setGroup(sec, sec.classList.contains('collapsed')); return; }
    const b = e.target.closest('.tab-list button');
    if (b) { uiSound('select', settings); showTab(b.dataset.tab, b); }
  });
  // 操作手冊「角色」頁內的「能力值祈點 / 技能卡」膠囊切換（中英文同步）
  let manCharPage = 0;
  function setManCharPage(idx) {
    manCharPage = idx === 1 ? 1 : 0;
    document.querySelectorAll('.man-char-toggle').forEach((tog) => {
      tog.dataset.page = String(manCharPage);
      tog.querySelectorAll('button[data-mpage]').forEach((b, i) => {
        const on = i === manCharPage;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
    });
    document.querySelectorAll('.man-subpane').forEach((p) => {
      p.classList.toggle('active', +p.dataset.mpane === manCharPage);
    });
    const pages = document.querySelector('.tab-pages');
    if (pages) pages.scrollTop = 0;
  }
  document.querySelector('.tab-pages')?.addEventListener('click', (e) => {
    const b = e.target.closest('.man-char-toggle button[data-mpage]');
    if (!b) return;
    const next = +b.dataset.mpage;
    if (next !== manCharPage) { uiSound('select', settings); setManCharPage(next); }
  });
  setManCharPage(0);
  // 每次打開手冊都重新判斷（不記上次）：電腦 → 攤開電腦玩法、收起手機玩法；手機反過來
  const openManualTab = () => {
    const mobile = document.body.classList.contains('touch');
    tabs.querySelectorAll('.tab-sec').forEach((sec) => setGroup(sec, (sec.dataset.group === 'mobile') === mobile));
    showTab(mobile ? 'm-start' : 'start', tabs.querySelector(`.tab-sec[data-group="${mobile ? 'mobile' : 'pc'}"] .tab-list button`));
  };
  openManualTab();
  if ((settings.lang || 'zh') !== 'zh') setLang(settings.lang);

  // ---------- 畫面切換 ----------
  function showScreen(name) {
    screen = name;
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === name));
  }
  let appPrewarmTimer = null;
  function openM(id) {
    closeModal(true);
    openModal = $(`#modal-${id}`);
    openModal.classList.add('open');
    document.body.classList.add('modal-open');
    uiSound('open', settings);
  }
  function closeModal(silent) {
    clearTimeout(appPrewarmTimer); appPrewarmTimer = null;
    closeSkillZoom(true);
    if (!openModal) return;
    const closedId = openModal.id;
    if (closedId === 'modal-character') {
      appPreview?.stop();
      if (charView !== 'char') setCharView('char');
    }
    openModal.classList.remove('open');
    openModal = null;
    document.body.classList.remove('modal-open');
    if (!silent) {
      uiSound('close', settings);
      onModalClose?.(closedId);
    }
  }

  let paused = false;
  let pausedAt = 0;
  function setPause(p) {
    if (p && !paused) pausedAt = performance.now();
    paused = p;
    $('#pause').classList.toggle('open', p);
    document.body.classList.toggle('paused', p);
    onPause?.(p);
  }

  // ---------- 模式選擇：單打／雙打切換（雙打尚未實裝） ----------
  const modeToastEl = $('#mode-toast');
  let modeToastTimer = null;
  function showModeToast(msg) {
    if (!modeToastEl) return;
    modeToastEl.textContent = msg;
    modeToastEl.classList.add('show');
    clearTimeout(modeToastTimer);
    modeToastTimer = setTimeout(() => modeToastEl.classList.remove('show'), 2200);
  }
  syncModeFormats();
  document.querySelectorAll('.mode-format[data-format-card]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.formatCard;
      modeFormats[key] = modeFormats[key] === 'doubles' ? 'singles' : 'doubles';
      if (key === 'free') {
        settings.matchFormat = modeFormats.free;
        persist();
      }
      syncModeFormats();
      uiSound('select', settings);
    });
    btn.addEventListener('mouseenter', () => uiSound('hover', settings));
  });

  const actions = {
    modes() { closeModal(true); uiSound('open', settings); showScreen('modes'); },
    home() { closeModal(true); uiSound('close', settings); showScreen('menu'); },
    start() {
      settings.matchFormat = modeFormats.free === 'doubles' ? 'doubles' : 'singles';
      refreshLabels();
      closeModal(true); uiSound('start', settings); showScreen('hud'); setPause(false); onStart(settings);
    },
    // 先結束比賽再解除暫停：不然解除暫停會重新鎖定游標，回到主選單時游標就不見了
    back() {
      closeModal(true);
      uiSound('close', settings);
      const handled = onBack();
      setPause(false);
      if (!handled) showScreen('modes');
    },
    resume() { uiSound('select', settings); setPause(false); },
    difficulty() {
      openM('difficulty');
      // 打開時捲到目前選的難度（自訂的話連下面的調整面板一起看得到）
      requestAnimationFrame(() => {
        const sel = grid.querySelector('.diff-card.selected');
        placePanel();
        sel?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    },
    character() {
      setCharRole('player'); setCharPage(0); setCharView('char'); openM('character');
      // 打開角色視窗後背景預熱 3D 外觀預覽器（保持停止不耗能），點頭像時即刻顯示零卡頓
      clearTimeout(appPrewarmTimer);
      appPrewarmTimer = setTimeout(() => {
        if (openModal?.id === 'modal-character' && !appPreview) ensureAppPreview();
      }, 220);
    },
    appearance() {
      uiSound('select', settings);
      setCharView('appearance');
    },
    appearanceBack() {
      uiSound('close', settings);
      setCharView('char');
    },
    manual() { openManualTab(); openM('manual'); },
    settings() { openM('settings'); },
    online() { onOpenOnline?.(modeFormats.online); },
    arena() { onOpenArena?.(); },
    close() { closeModal(); },
    togglePause() { if (screen === 'hud') { uiSound(paused ? 'close' : 'open', settings); setPause(!paused); } },
  };

  let lastPauseTouchAt = 0;
  document.querySelector('.touch-pause')?.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    e.stopPropagation();
    e.preventDefault();
    lastPauseTouchAt = performance.now();
    actions.togglePause();
  });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (el) {
      if (el.dataset.action === 'togglePause' && performance.now() - lastPauseTouchAt < 350) return;
      actions[el.dataset.action]?.();
    } else if (e.target.classList.contains('modal')) {
      if (openModal?.id === 'modal-character' && charView === 'appearance') actions.appearanceBack();
      else closeModal();   // 點背景關閉
    }
  });

  // ---------- 模式選擇：自由對打卡片下方的難度（點中間開視窗，左右箭頭或滾輪直接切換） ----------
  const modeDiff = $('#mode-diff');
  const stepDifficulty = (d) => {
    const lv = Math.max(1, Math.min(DIFFICULTIES.length, settings.difficulty + d));
    if (lv === settings.difficulty) return;
    uiSound('select', settings);
    selectDifficulty(lv);
    modeDiff.classList.remove('bump-l', 'bump-r'); void modeDiff.offsetWidth;
    modeDiff.classList.add(d > 0 ? 'bump-r' : 'bump-l');
  };
  modeDiff.querySelectorAll('.md-arrow').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); stepDifficulty(+b.dataset.dir); }));
  let wheelAcc = 0, wheelAt = 0;
  modeDiff.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    const now = performance.now();
    if (now - wheelAt > 250) wheelAcc = 0;
    wheelAt = now;
    wheelAcc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(wheelAcc) >= 60) { stepDifficulty(wheelAcc > 0 ? 1 : -1); wheelAcc = 0; }
  }, { passive: false });
  // 滑鼠拖曳／手機左右滑動直接切換難度（左滑下一個、右滑上一個）
  let mdDrag = null;
  let mdSuppressClick = false;
  modeDiff.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.md-arrow')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    mdDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, dragged: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!mdDrag || e.pointerId !== mdDrag.pointerId) return;
    const dx = e.clientX - mdDrag.startX;
    const dy = e.clientY - mdDrag.startY;
    if (!mdDrag.dragged) {
      if (Math.abs(dx) < 10) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 14) { mdDrag = null; return; }
      mdDrag.dragged = true;
    }
    const stepDx = e.clientX - mdDrag.lastX;
    if (Math.abs(stepDx) >= 38) {
      stepDifficulty(stepDx < 0 ? 1 : -1);
      mdDrag.lastX = e.clientX;
    }
  });
  modeDiff.addEventListener('touchmove', (e) => {
    if (mdDrag?.dragged) e.preventDefault();
  }, { passive: false });
  const endModeDiffDrag = (e) => {
    if (!mdDrag || e.pointerId !== mdDrag.pointerId) return;
    const wasDragged = mdDrag.dragged;
    mdDrag = null;
    if (wasDragged) {
      mdSuppressClick = true;
      setTimeout(() => { mdSuppressClick = false; }, 160);
    }
  };
  window.addEventListener('pointerup', endModeDiffDrag);
  window.addEventListener('pointercancel', endModeDiffDrag);
  modeDiff.addEventListener('click', (e) => {
    if (mdSuppressClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // ---------- 模式選擇：競技場卡片右下的難度選擇（左右箭頭、點擊循環、滾輪與滑鼠／觸控拖曳） ----------
  const arenaDiffEl = $('#mode-arena-diff');
  const stepArenaDiff = (d, wrap = false) => {
    const cur = settings.arenaDifficulty || 2;
    const max = ARENA_DIFFICULTIES.length;
    const lv = wrap ? ((cur - 1 + d + max) % max) + 1 : Math.max(1, Math.min(max, cur + d));
    if (lv === cur) return;
    settings.arenaDifficulty = lv;
    uiSound('select', settings);
    persist();
    arenaDiffEl?.classList.remove('bump-l', 'bump-r');
    if (arenaDiffEl) void arenaDiffEl.offsetWidth;
    arenaDiffEl?.classList.add(d > 0 ? 'bump-r' : 'bump-l');
  };
  if (arenaDiffEl) {
    arenaDiffEl.querySelectorAll('.md-arrow').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      stepArenaDiff(+b.dataset.dir);
    }));
    arenaDiffEl.querySelector('.md-mid')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stepArenaDiff(1, true);
    });
    let aWheelAcc = 0, aWheelAt = 0;
    arenaDiffEl.addEventListener('wheel', (e) => {
      e.preventDefault(); e.stopPropagation();
      const now = performance.now();
      if (now - aWheelAt > 250) aWheelAcc = 0;
      aWheelAt = now;
      aWheelAcc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(aWheelAcc) >= 60) { stepArenaDiff(aWheelAcc > 0 ? 1 : -1); aWheelAcc = 0; }
    }, { passive: false });
    let adDrag = null, adSuppress = false;
    arenaDiffEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.md-arrow')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      adDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, dragged: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (!adDrag || e.pointerId !== adDrag.pointerId) return;
      const dx = e.clientX - adDrag.startX, dy = e.clientY - adDrag.startY;
      if (!adDrag.dragged) {
        if (Math.abs(dx) < 10) return;
        if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 14) { adDrag = null; return; }
        adDrag.dragged = true;
      }
      const stepDx = e.clientX - adDrag.lastX;
      if (Math.abs(stepDx) >= 38) {
        stepArenaDiff(stepDx < 0 ? 1 : -1);
        adDrag.lastX = e.clientX;
      }
    });
    arenaDiffEl.addEventListener('touchmove', (e) => { if (adDrag?.dragged) e.preventDefault(); }, { passive: false });
    const endArenaDrag = (e) => {
      if (!adDrag || e.pointerId !== adDrag.pointerId) return;
      const was = adDrag.dragged;
      adDrag = null;
      if (was) { adSuppress = true; setTimeout(() => { adSuppress = false; }, 160); }
    };
    window.addEventListener('pointerup', endArenaDrag);
    window.addEventListener('pointercancel', endArenaDrag);
    arenaDiffEl.addEventListener('click', (e) => {
      if (adSuppress) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }

  // ---------- 模式選擇：線上對戰卡片右下的補位電腦難度（左右箭頭、點擊循環、滾輪與滑鼠／觸控拖曳） ----------
  const onlineDiffEl = $('#mode-online-diff');
  const stepOnlineBotDiff = (d, wrap = false) => {
    const cur = settings.onlineBotDifficulty || 3;
    const max = ONLINE_BOT_DIFFS.length;
    const lv = wrap ? ((cur - 1 + d + max) % max) + 1 : Math.max(1, Math.min(max, cur + d));
    if (lv === cur) return;
    settings.onlineBotDifficulty = lv;
    uiSound('select', settings);
    persist();
    onlineDiffEl?.classList.remove('bump-l', 'bump-r');
    if (onlineDiffEl) void onlineDiffEl.offsetWidth;
    onlineDiffEl?.classList.add(d > 0 ? 'bump-r' : 'bump-l');
  };
  if (onlineDiffEl) {
    onlineDiffEl.querySelectorAll('.md-arrow').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      stepOnlineBotDiff(+b.dataset.dir);
    }));
    onlineDiffEl.querySelector('.md-mid')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stepOnlineBotDiff(1, true);
    });
    let oWheelAcc = 0, oWheelAt = 0;
    onlineDiffEl.addEventListener('wheel', (e) => {
      e.preventDefault(); e.stopPropagation();
      const now = performance.now();
      if (now - oWheelAt > 250) oWheelAcc = 0;
      oWheelAt = now;
      oWheelAcc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(oWheelAcc) >= 60) { stepOnlineBotDiff(oWheelAcc > 0 ? 1 : -1); oWheelAcc = 0; }
    }, { passive: false });
    let odDrag = null, odSuppress = false;
    onlineDiffEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.md-arrow')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      odDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, dragged: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (!odDrag || e.pointerId !== odDrag.pointerId) return;
      const dx = e.clientX - odDrag.startX, dy = e.clientY - odDrag.startY;
      if (!odDrag.dragged) {
        if (Math.abs(dx) < 10) return;
        if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 14) { odDrag = null; return; }
        odDrag.dragged = true;
      }
      const stepDx = e.clientX - odDrag.lastX;
      if (Math.abs(stepDx) >= 38) {
        stepOnlineBotDiff(stepDx < 0 ? 1 : -1);
        odDrag.lastX = e.clientX;
      }
    });
    onlineDiffEl.addEventListener('touchmove', (e) => { if (odDrag?.dragged) e.preventDefault(); }, { passive: false });
    const endOnlineDrag = (e) => {
      if (!odDrag || e.pointerId !== odDrag.pointerId) return;
      const was = odDrag.dragged;
      odDrag = null;
      if (was) { odSuppress = true; setTimeout(() => { odSuppress = false; }, 160); }
    };
    window.addEventListener('pointerup', endOnlineDrag);
    window.addEventListener('pointercancel', endOnlineDrag);
    onlineDiffEl.addEventListener('click', (e) => {
      if (odSuppress) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }
  // 模式一排可以左右滑；滑鼠滾輪在空白處也能左右捲
  const modeRow = $('#mode-row');
  modeRow.addEventListener('wheel', (e) => {
    if (modeRow.scrollWidth <= modeRow.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); modeRow.scrollLeft += e.deltaY;
  }, { passive: false });
  document.querySelectorAll('.mode-card .mode-main, .md-arrow, .md-mid').forEach((b) => b.addEventListener('mouseenter', () => uiSound('hover', settings)));

  document.querySelectorAll('.menu-buttons .btn, .menu-char-card').forEach((b) => {
    b.addEventListener('mouseenter', () => uiSound('hover', settings));
  });

  document.addEventListener('keydown', (e) => {
    if (e.target === nameInput || e.target === sens || e.target?.id === 'ol-code-input' || e.target?.matches?.('input[data-pstat]')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.key === 'Escape') {
      if (zoomState) { closeSkillZoom(); return; }
      if (openModal?.id === 'modal-character' && charView === 'appearance') { actions.appearanceBack(); return; }
      if (openModal) closeModal();
      else if ($('#online-result')?.classList.contains('open')) return;
      else if (screen === 'modes') actions.home();
      // 按 Esc 時瀏覽器會先解除游標鎖定而自動暫停，同一下 Esc 不要又把它取消
      else if (screen === 'hud' && !(paused && performance.now() - pausedAt < 300)) {
        uiSound(paused ? 'close' : 'open', settings);
        setPause(!paused);
      }
      return;
    }
    if (openModal?.id === 'modal-difficulty' && /^[1-6]$/.test(e.key)) {
      uiSound('select', settings);
      selectDifficulty(+e.key);
      return;
    }
    if (zoomState && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      if (!zoomState.locked) stepSkillZoom(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (openModal?.id === 'modal-character' && charView === 'char' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const next = charPage + (e.key === 'ArrowRight' ? 1 : -1);
      if (next >= 0 && next < CHAR_PAGES.length) { uiSound('select', settings); setCharPage(next); }
      return;
    }
    if (screen === 'modes' && !openModal) {
      if (/^[1-6]$/.test(e.key)) { uiSound('select', settings); selectDifficulty(+e.key); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { stepDifficulty(e.key === 'ArrowRight' ? 1 : -1); return; }
      if (e.key === 'Enter') { actions.start(); return; }
    }
    if (e.key === 'Enter' && screen === 'menu' && !openModal) actions.modes();
  });

  refreshLabels();
  initFit();
  return {
    settings,
    pause: () => setPause(true),
    setPause,
    openModal: (id) => { if (id === 'character') actions.character(); else openM(id); },
    closeModal,
    showScreen,
    getModeFormat: (key) => modeFormats[key] || 'singles',
  };
}
