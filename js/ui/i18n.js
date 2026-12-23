// 語言切換：預設中文，可在設定改成英文。
// 介面文字用字典對照；操作手冊的內容有中英兩份（article[lang]），用 CSS 顯示其中一份。
const EN = {
  // 主選單
  '開始比賽': 'Start match', '開始遊戲': 'Play', '自由對打 · 選擇難度': 'Free play · Pick difficulty', '角色': 'Character',
  '選擇模式': 'Choose Mode', '返回主選單': 'Main menu', '返回選擇模式': 'Back to modes',
  '自由對打': 'Free Play', '每球得分 · 沒有局數限制': 'Rally scoring · No game limit', '競技場': 'Arena', '10 條命分岔路線 · 戰前隨機選卡': '10-life branching run · Pre-match card draft',
  '單打': 'Singles', '雙打': 'Doubles', '未實裝': 'Soon', '即將開放 · 敬請期待': 'Coming soon',
  '切換單雙打': 'Switch Singles / Doubles', '雙打模式尚未實裝，敬請期待': 'Doubles mode is not yet available',
  '賽制': 'Mode', '即將開放': 'Coming Soon',
  '滾輪或左右箭頭切換難度': 'Scroll or use the arrows to change difficulty',
  '上一個難度': 'Previous difficulty', '下一個難度': 'Next difficulty', '耐力': 'Endurance', '體力': 'Stamina', '難度': 'Difficulty', '操作手冊': 'How to Play', '設定': 'Settings',
  '電腦版 · 鍵盤＋滑鼠': 'PC · Keyboard + mouse', '手機版 · 觸控滑動': 'Mobile · Touch swipe',
  // 比賽畫面
  '暫停': 'Pause', '繼續比賽': 'Resume',
  '快撥 殺球 · 慢推 長球／挑高': 'Flick: smash · Push: clear / lift',
  '下滑 吊球／放網': 'Swipe down: drop / net shot',
  '斜滑 控制左右': 'Swipe diagonally to aim',
  '滑越長落點越深': 'Longer swipe = deeper',
  '移動': 'Move', '衝刺': 'Sprint', '左鍵': 'Left click', '蓄力擊球': 'Charge & hit',
  '右鍵': 'Right click', '輕球': 'Soft shot', '重擊 · 按住蓄力': 'Power · hold to charge', '輕擊 · 吊球、放網': 'Soft · drop, net shot', '跳 · 空中左鍵跳殺': 'Jump · left click in air = jump smash', '空白': 'Space', '跳': 'Jump',
  '玩家': 'Player', '電腦': 'CPU',
  // 難度
  '選擇難度': 'Choose Difficulty',
  '自訂': 'Custom', '自訂對手': 'Custom opponent',
  '自己調整對手的每一項能力，預設和傳奇一樣，還能調得比傳奇更強。': 'Tune each of the opponent’s abilities. Starts equal to Legend and can go beyond it.', '確定': 'OK', '關閉': 'Close',
  '新手': 'Rookie', '業餘': 'Amateur', '校隊': 'Varsity', '職業': 'Pro', '傳奇': 'Legend',
  '反應': 'React', '速度': 'Speed', '控制': 'Control', '力量': 'Power',
  '電腦反應慢、跑位保守、幾乎不殺球。適合第一次熟悉操作。': 'Slow to react, plays it safe and rarely smashes. Good for learning the controls.',
  '會打基本的長球與吊球，偶爾殺球，失誤仍然不少。': 'Plays basic clears and drops, smashes now and then, still makes plenty of mistakes.',
  '跑位積極、會打回中，懂得把球送到你的空檔。': 'Moves well, recovers to center and finds the gaps in your court.',
  '反應快、殺球兇狠、失誤少，會看你的站位打空檔，偶爾跳殺。': 'Quick, smashes hard, rarely errs, reads your position to hit the gaps, and sometimes jump smashes.',
  '腳步極快、判斷精準、幾乎不失誤。專打你的空檔：你在後場就吊、你上網就壓後場，還會跳殺。': 'Lightning footwork, precise reads, almost no errors. Drops when you are deep, pushes deep when you rush the net, and jump smashes.',
  // 設定
  '玩家名稱': 'Player name', '音量': 'Volume', '語言': 'Language', '介面與操作手冊': 'Menus and manual',
  '滑鼠靈敏度': 'Mouse sensitivity', '準心跟隨滑鼠的速度': 'How fast the aim follows the mouse',
  '預設': 'Default', '遊戲速度': 'Game speed', '球和球員的整體節奏': 'Overall pace of the shuttle and players',
  '較慢': 'Slower', '標準': 'Standard', '快': 'Fast',
  '落點提示圈': 'Landing marker', '地上顯示球會掉在哪裡': 'Shows where the shuttle will land',
  '開': 'On', '關': 'Off', '音效': 'Sound', '擊球、腳步、按鈕': 'Hits, footsteps, buttons',
  '除了玩家名稱和語言，全部改回預設值': 'Reset everything except player name and language',
  '除了語言，全部改回預設值': 'Reset everything except language',
  '剩餘祈點': 'Points left', '已配': 'Used', '能力值祈點': 'Stat Allocation', '技能卡': 'Skill Cards', '能力值': 'Stats',
  '角色分頁': 'Character tabs', '已裝備的技能卡': 'Equipped Skill Cards', '技能卡圖鑑': 'Skill Cards',
  '枷鎖': 'Shackles', '枷鎖解放': 'Shackles Released', '枷鎖解放！': 'Shackles Released!', '解放': 'Released', '全能力': 'All stats', '全屬性': 'All stats',
  '閃耀': 'Shine', '閃耀！': 'Shine!', '全部': 'All', '篩選技能類型': 'Filter skill type', '上一張': 'Previous', '下一張': 'Next', '點擊空白處關閉': 'Click outside to close', '單擊檢視詳情 · 雙擊卸下 · 拖曳交換位置': 'Click to inspect · Double-click to remove · Drag to swap', '滾輪／左右鍵／左右拖曳切換卡片 · 點擊空白處關閉': 'Scroll / arrows / drag to switch cards · Click outside to close', '主動': 'Active', '被動': 'Passive', '主動技能': 'ACTIVE', '被動技能': 'PASSIVE', '就緒': 'Ready', '鍵': 'Key',
  '狂風': 'Gale', '重砲': 'Cannon', '針眼': 'Pinpoint', '燃血': 'Berserk', '連韻': 'Rhythm',
  '瞬步': 'Dash', '回春': 'Revive', '重錘': 'Hammer', '凝神': 'Focus', '逆襲': 'Surge',
  '狂風！': 'Gale!', '重砲！': 'Cannon!', '針眼！': 'Pinpoint!', '燃血！': 'Berserk!', '連韻！': 'Rhythm!',
  '瞬步！': 'Dash!', '回春！': 'Revive!', '重錘！': 'Hammer!', '凝神！': 'Focus!', '逆襲！': 'Surge!',
  '鐵壁': 'Aegis', '順風': 'Momentum', '精準': 'Mastery', '飛燕': 'Swallow', '網神': 'Netlord',
  '蓄勢': 'Charge', '燃燒': 'Blaze', '磐石': 'Bastion', '鷹眼': 'Hawkeye', '破曉': 'Dawn',
  '蓄勢！': 'Charge!', '燃燒！': 'Blaze!', '磐石！': 'Bastion!', '鷹眼！': 'Hawkeye!', '破曉！': 'Dawn!',
  '嗜血': 'Vampire', '凌空': 'Skywalker', '鳳凰': 'Phoenix', '賭徒': 'Gambler', '鏡像': 'Mirror',
  '魚躍': 'Acrobat', '底線': 'Baseline', '絕境': 'Clutch', '奇襲': 'Assassin',
  '時滯': 'Chrono', '重壓': 'Gravity', '閃現': 'Blink', '超頻': 'Overclock', '幻影': 'Mirage',
  '雷殛': 'Thunder', '獻祭': 'Sacrifice', '虹吸': 'Vortex', '止水': 'Zen',
  '發球王': 'Ace', '長征': 'Marathon', '狙擊': 'Sniper', '魅影': 'Phantom', '連勝': 'Streak',
  '復仇': 'Vengeance', '邊線': 'Sideline', '中樞': 'Anchor', '巨像': 'Titan', '羽翼': 'Feather',
  '破盾': 'Breaker', '斬殺': 'Executioner', '截擊': 'Counter', '連環': 'Combo', '決鬥': 'Duelist',
  '流星': 'Meteor', '疾風': 'Windwalk', '引力': 'Magnet', '霜域': 'Frost', '煉獄': 'Inferno',
  '脈衝': 'Pulse', '影襲': 'Shadow', '鎖定': 'Lockon', '碎甲': 'Shatter', '日蝕': 'Eclipse',
  '安可': 'Encore', '暴風': 'Tempest', '聖域': 'Sanctuary', '輪盤': 'Roulette', '過載': 'Overdrive',
  '長戰': 'Endure', '站穩': 'Still', '疾跑': 'Sprint', '失分': 'Revenge', '中場': 'Center',
  '高體': 'Full Stam', '破防': 'Break', '反擊': 'Counter', '連完美': 'Perf x4', '決勝': 'Match Pt',
  '減速': 'Slow', '灼燒': 'Burn', '全隊': 'Team', '回中瞬移': 'Recenter', '削體': 'Drain',
  '壓制': 'Suppress', '力速': 'Pwr/Spd', '全屬': 'All', '中斷': 'Broken', '反噬': 'Backfire', '頭獎': 'Jackpot',
  '全場灼燒': 'Arena Burn', '全隊回體': 'Team Heal', '下拍控制': 'Next Aim', '對手全屬': 'Enemy All', '力/速': 'Pwr/Spd',
  '吸體': 'Leech', '空中': 'Air', '重生': 'Rebirth', '最高': 'Max', '反制': 'Counter',
  '後場': 'Back', '焦灼': 'Clutch', '前3拍': '1st 3', '時滯62%': 'Slow 62%', '瞬移救球': 'Blink',
  '冷卻': 'CD', '隱匿落點': 'No Marker', '下拍': 'Next', '大獎': 'Jackpot', '好運': 'Lucky', '厄運': 'Cursed', '力竭': 'Tired',
  '球速 62%': 'Shuttle 62%', '對手速度': 'Enemy Spd', '下拍力量': 'Next Pwr',
  '領先': 'Ahead', '逆風': 'Trailing', '低體力': 'Low Stam', '網前': 'At Net', '速/力': 'Spd/Pwr',
  '主動開啟全屬性': 'Activate for all stats', '持續': 'for',
  '比分落後時每差 1 分全屬性': 'Trailing: per point behind, all stats', '（最高 +36%）': '(max +36%)',
  '同回合每連續擊球 1 拍全屬性': 'Per consecutive rally hit, all stats', '（最高 +40%，得分重置）': '(max +40%, resets on point)',
  '立即回復': 'Restore', '體力並解除力竭，耐力': 'stamina & clear exhaustion; Endurance',
  '比分落後時全屬性': 'While trailing, all stats', '打出 EARLY／LATE 額外消耗體力': 'EARLY / LATE costs extra stamina:',
  '體力高於 60 時力量': 'Above 60 stamina, Power', '期間每秒額外消耗體力': 'Extra stamina drain per sec:',
  '開啟時體力高於 50 會先降至 50': 'Caps stamina at 50 if above 50 on cast',
  '比分領先時每多 1 分全屬性': 'Leading: per point ahead, all stats', '（最高 +25%）': '(max +25%)',
  '打出 PERFECT 回復': 'PERFECT restores', '體力，並於': 'stamina and grants', '秒內全屬性': 's of all stats',
  '體力低於 60 時速度': 'Below 60 stamina: Speed', '離網 3.2 m 內反應': 'Within 3.2 m of net: React',
  '回復': 'Restore', '體力並解除力竭，速度／力量／反應': 'stamina & clear exhaustion; Speed / Power / React',
  '連擊': 'Rally', '體': 'Stam', '落後': 'Behind', '回體': 'Heal', '虛弱': 'Weak',
  '開啟消耗體力': 'Costs stamina on use:', '期間力量': 'Power while active:', '期間速度': 'Speed while active:',
  '結束後虛弱': 'Weakened after for', '秒（全屬性 -20%）': 's (all stats -20%)',
  '速度與加速': 'Speed & accel', '（獨立乘區，不受遞減影響）': '(independent multiplier, no diminishing returns)',
  '力量全面增強': 'Power boosted by', '（獨立乘區，球速／跳躍／蓄力皆強化）': '(independent multiplier: shot speed, jump & charge)',
  '（獨立乘區，落點更準、輕球更貼網）': '(independent multiplier: tighter aim & net shots)',
  '比分落後時每落後 1 分全屬性': 'While trailing, all stats per point behind:', '（獨立乘區，最高 +36%）': '(independent, up to +36%)',
  '同回合每連續擊球 1 拍全屬性': 'All stats per consecutive hit in a rally:', '（獨立乘區，最高 +40%，得分重置）': '(independent, up to +40%, resets each point)',
  '（獨立乘區），持續': '(independent), lasts', '立即回復': 'Instantly restore', '體力並解除力竭，體力效率': 'stamina & clear exhaustion; stamina eff.',
  '力量爆發': 'Power surge', '全屬性爆發': 'All stats surge',
  '裝備需花費': 'Equipping costs', '玩家裝備需花費': 'Player equip cost:', '（自訂對手免費）': ' (free for Custom CPU)', '祈點': 'pts', '祈點（自訂對手免費）': 'pts (free for Custom CPU)',
  '（不疊加，可刷新）': ' (non-stacking, refreshes)',
  '主動開啟全屬性增強': 'Activate for', '（獨立乘區，不受遞減影響），持續': '(independent multiplier, no diminishing returns) for', '秒、冷卻': 's · Cooldown', '秒': 's',
  '剩餘祈點不足': 'Not enough points', '需': 'need', '主動技能列': 'Active skill hotbar',
  '欄位': 'Slot', '卡槽': 'Slot', '空欄位': 'Empty', '點擊裝備': 'Equip', '點擊卸下': 'Unequip', '卸下': 'Remove',
  '已裝備': 'Equipped', '退回卡槽': 'Refund slot', '敬請期待': 'Coming Soon',
  '單擊檢視 · 雙擊裝備／取消': 'Click to inspect · Double-click to equip/remove',
  '單擊放大檢視 · 雙擊裝備／取消': 'Click to zoom · Double-click to equip/remove',
  '單擊放大 · 雙擊／拖曳裝備': 'Click to zoom · Double-click or drag to equip',
  '單擊放大檢視 · 雙擊或拖曳裝備／取消': 'Click to zoom · Double-click or drag to equip/remove',
  '點擊卸下 · 拖曳交換位置': 'Click to unequip · Drag to swap slots',
  '卡槽已滿': 'All slots full',
  '點擊空白處關閉 · 雙擊卡片可直接裝備／取消': 'Click outside to close · Double-click card in library to equip',
  '技能卡詳情': 'Skill Card Details', '常駐': 'FREE', '擴充': 'Extra',
  '返回圖鑑': 'Back to cards', '裝備技能卡': 'Equip Card', '卸下技能卡': 'Unequip Card',
  '雙擊卡片可直接裝備／取消': 'Tip: double-click card to equip or unequip',
  '開局減益': 'Debuff', '解放條件': 'Unlock', '解放增益': 'Bonus',
  '代價': 'Cost', '增益': 'Bonus',
  '單場比賽累計擊球': 'Land', '拍': 'hits in a match', '能力復原並各項': 'Restore stats & all',
  '拍解除，能力復原並全能力': 'hits to release — restore stats & all',
  '未解鎖': 'Locked', '解鎖': 'Unlock', '已解鎖': 'Unlocked', '欄': 'slots', '對手技能': 'CPU Skills',
  '需先解鎖': 'Unlock slot', '電腦技能列': 'CPU skill bar',
  '請先花費 50 點解鎖左側卡槽': 'Spend 50 pts to unlock a slot first',
  '開局全能力': 'Start: all stats', '單場打滿': 'after', '拍解除並各項': 'hits in a match, restore & all stats',
  '預設 50 · 範圍 0–150': 'Default 50 · Range 0–150', '重設祈點': 'Reset stats',
  '所有能力值回到預設 50，恢復 100 剩餘祈點': 'Reset all stats to 50 and restore 100 bonus points',
  '減少體力消耗並加快回復': 'Lower stamina drain & faster recovery',
  '放寬擊球時機與揮拍救球範圍': 'Wider hit timing window & reach',
  '提升移動、衝刺與起步速度': 'Faster movement, sprint & acceleration',
  '增強擊球速度、跳躍與蓄力效率': 'Stronger shots, higher jump & faster charge',
  '縮小落點誤差並讓輕球更貼網': 'Tighter accuracy & lower net shots',
  '恢復預設': 'Reset to default', '完成': 'Done',
  // 外觀
  '外觀': 'Appearance', '隊友外觀': 'Partner Appearance', '返回角色': 'Back to character', '性別': 'Gender', '女': 'Female', '男': 'Male',
  '髮型': 'Hairstyle', '下身款式': 'Bottom style', '髮色': 'Hair color', '上衣': 'Jersey', '下身': 'Bottom',
  '鞋子': 'Shoes', '球拍': 'Racket', '隨機外觀': 'Randomize', '拖曳可 360° 旋轉預覽': 'Drag to rotate 360°', '重設視角': 'Reset view',
  // 雙打與隊友
  '編輯對象': 'Edit profile', '隊友': 'Partner', '隊友名稱': 'Partner name',
  '隊友發球': 'Partner serve', '對手 1': 'CPU 1', '對手 2': 'CPU 2', '自動': 'Auto',
  '隊友技能列': 'Partner skill bar', '對手 2 技能列': 'CPU 2 skill bar',
  '請把手機轉成直向來玩': 'Please turn your phone upright to play',
  '請將手機轉為直向': 'Please Rotate to Portrait',
  '直向握持單手滑動即可輕鬆擊球': 'Hold upright for smooth one-handed swipe play',
  // 操作手冊分頁
  '電腦玩法': 'PC', '手機玩法': 'Mobile', '快速上手': 'Quick start', '按鍵': 'Controls',
  '球路與落點': 'Shots & targets', '蓄力與時機': 'Charge & timing', '發球': 'Serving',
  '規則與技巧': 'Rules & tips', '手勢與球路': 'Gestures & shots', '時機與發球': 'Timing & serving',
  // 比賽中的訊息
  '你發球': 'Your serve', '對手發球': "Opponent's serve",
  '往上滑 長球 · 往下滑 短球 · 往左右斜滑改變落點': 'Swipe up: high serve · Swipe down: short serve · Swipe diagonally to aim',
  '左鍵 長球 · 右鍵 短球': 'Left click: high serve · Right click: short serve',
  '基本': 'General', '遊戲': 'Gameplay',
  '魚躍救球！': 'Dive!', '發球得分': 'Service ace', '發球掛網': 'Serve into the net', '發球失誤': 'Service fault',
  '掛網': 'Net', '界內': 'In', '得分！': 'Point!', '出界': 'Out',
  // 球路
  '長球': 'Clear', '殺球': 'Smash', '跳殺': 'Jump smash', '點殺': 'Half smash', '吊球': 'Drop',
  '平抽': 'Drive', '擋網': 'Block', '挑球': 'Lift', '放網': 'Net shot', '發長球': 'High serve', '發短球': 'Short serve',
};

let lang = 'zh';
export const getLang = () => lang;
export const t = (s) => (lang === 'en' && EN[s]) || s;

// 不經過字典的區域：手冊內容（中英各一份）、由程式寫入的文字
const SKIP = 'script, style, #boot-splash, .rh-brand, .tab-pages article, .logo-brand, .mode-format, #diff-grid, #custom-panel, #mode-diff-name, #mode-toast, #hud-me, #hud-cpu, #hud-msg, #hud-skill, #hud-skill-mate, #hud-skill-cpu, #hud-skill-cpu2, .hud-sk-tag, #hud-hotbar, #hud-hotbar-mate, #hud-hotbar-cpu, #hud-hotbar-cpu2, #hud-st-lbl-me, #hud-st-lbl-mate, #hud-st-lbl-cpu, #hud-st-lbl-cpu2, #popups, #menu-char-name, #menu-char-pts, #menu-statbar, #char-title, #char-name-label, #char-stats, #char-radar, #char-pts, #char-pts-total, #char-tab-sub, #char-skill-slots, #char-skill-list, #char-skill-limit, #char-slot-cost, #skill-zoom, #app-hairstyle, #app-bottomtype, .app-swatches, .app-sw-val';
const origText = new WeakMap();
const origAttr = new WeakMap();

function swap(orig) {
  const key = orig.trim();
  if (!key) return orig;
  const tr = t(key);
  return tr === key ? orig : orig.replace(key, tr);
}

export function applyLang(l) {
  lang = l === 'en' ? 'en' : 'zh';
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
  document.body.classList.toggle('lang-en', lang === 'en');
  document.title = 'Smash Cross';
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest(SKIP)) continue;
    if (!origText.has(n)) origText.set(n, n.nodeValue);
    n.nodeValue = swap(origText.get(n));
  }
  document.querySelectorAll('[aria-label], [title], [placeholder]').forEach((el) => {
    if (el.closest(SKIP)) return;
    if (!origAttr.has(el)) {
      const o = {};
      for (const a of ['aria-label', 'title', 'placeholder']) if (el.hasAttribute(a)) o[a] = el.getAttribute(a);
      origAttr.set(el, o);
    }
    for (const [a, v] of Object.entries(origAttr.get(el))) el.setAttribute(a, swap(v));
  });
}
