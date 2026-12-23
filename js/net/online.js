// 線上對戰大廳與會話控制器（支援 1v1 單打 & 2v2 雙打星狀房間、自由選座換隊、空位電腦補位、結算與再戰）
import {
  OnlineRoom, SEATS_SINGLES, SEATS_DOUBLES, seatTeam,
  normalizeRoomCode, roomInviteUrl, readRoomFromUrl,
} from './rtc.js?v=6';
import {
  PLAYER_STAT_KEYS, getOnlineBotDifficulty, sanitizePlayerBuild, sanitizeAppearance, getSkillCard,
} from '../config.js?v=38';
import { t } from '../ui/i18n.js?v=35';
import { uiSound } from '../ui/sound.js?v=4';

const $ = (s) => document.querySelector(s);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const BOT_PRESETS = {
  p1: { name: '電腦 藍1', appearance: { sex: 'M', hairStyle: 'spiky', bottom: 'Shorts', shirt: '#3b82f6', shorts: '#1e293b', hair: '#23232c', racket: '#38bdf8' } },
  p2: { name: '電腦 藍2', appearance: { sex: 'F', hairStyle: 'ponytail', bottom: 'Skirt', shirt: '#06b6d4', shorts: '#1b2a55', hair: '#3b2417', racket: '#60a5fa' } },
  p3: { name: '電腦 紅1', appearance: { sex: 'M', hairStyle: 'spiky', bottom: 'Shorts', shirt: '#ff4d5e', shorts: '#2b2b38', hair: '#ff8a2a', racket: '#ffd84a' } },
  p4: { name: '電腦 紅2', appearance: { sex: 'F', hairStyle: 'bob', bottom: 'Skirt', shirt: '#e5484d', shorts: '#1b2a55', hair: '#3a2a22', racket: '#ff4d6d' } },
};

function makeBotProfile(seatId, botDiffLevel = 3) {
  const preset = BOT_PRESETS[seatId] || BOT_PRESETS.p3;
  const diff = getOnlineBotDifficulty(botDiffLevel);
  return {
    name: preset.name,
    botDifficulty: diff.level,
    botDiffName: diff.name,
    stats: { ...diff.cpuStats },
    unlockedSlots: [false, false, false],
    skills: [null, null, null],
    appearance: sanitizeAppearance(preset.appearance),
  };
}

export function buildLocalProfile(settings) {
  const build = sanitizePlayerBuild(
    settings.playerStats,
    settings.playerUnlockedSlots ?? settings.playerSlots,
    settings.equippedSkills,
  );
  const name = (settings.playerName || '').trim() || t('玩家');
  return {
    name,
    stats: { ...build.stats },
    unlockedSlots: [...build.unlocked],
    skills: [...build.skills],
    appearance: sanitizeAppearance(settings.playerAppearance),
  };
}

export function scoreRuleLabel(rules, mode = 'singles') {
  const prefix = mode === 'doubles' ? '2v2 · ' : '';
  const base = rules.scoreLimit === 21 ? '21 分制' : rules.scoreLimit === 11 ? '11 分制' : '自由對打';
  return rules.fairMode ? `${prefix}${base} · 公平全 50` : `${prefix}${base}`;
}

export function initOnline({
  getSettings,
  openModalById,
  closeModals,
  showScreen,
  onStartMatch,
  onStopMatch,
  onMatchEvent,
  onMatchPose,
}) {
  const box = $('#online-modal-box');
  const headTag = $('#ol-head-tag');
  const codeInput = $('#ol-code-input');
  const entryErr = $('#ol-entry-err');
  const roomErr = $('#ol-room-err');
  const roomCodeEl = $('#ol-room-code');
  const connPill = $('#ol-conn-pill');
  const connText = $('#ol-conn-text');
  const hostSeatEl = $('#ol-seat-host');
  const guestSeatEl = $('#ol-seat-guest');
  const doublesGrid = $('#ol-doubles-grid');
  const rulesWrap = $('#ol-rules');
  const ruleNote = $('#ol-rule-note');
  const primaryBtn = $('#ol-primary-btn');
  const resultModal = $('#online-result');
  const hobBar = $('#hud-online-bar');
  const hobRule = $('#hob-rule');
  const hobPing = $('#hob-ping');

  let view = 'entry';          // 'entry' | 'room'
  let createMode = 'singles';  // 建房選擇：'singles' | 'doubles'
  let roomMode = 'singles';    // 目前房間實際模式
  let inMatch = false;
  let rules = { scoreLimit: 21, fairMode: false, botDifficulty: getSettings()?.onlineBotDifficulty || 3 };
  let localProfile = buildLocalProfile(getSettings());
  let seats = { p1: null, p2: null, p3: null, p4: null };
  let rematchSeats = new Set();
  let returnToRoomAfterChar = false;

  const seatIds = () => (roomMode === 'doubles' ? SEATS_DOUBLES : SEATS_SINGLES);

  const findSeatByPeer = (peerId) => {
    for (const s of seatIds()) {
      if (seats[s]?.peerId === peerId) return s;
    }
    return null;
  };

  const mySeatId = () => {
    if (room.isHost) return findSeatByPeer('host') || room.seat || 'p1';
    return findSeatByPeer(room.myId) || room.seat || 'p2';
  };

  const humanSeatIds = () => seatIds().filter((s) => seats[s] && !seats[s].isBot);
  const allSeatsFilled = () => seatIds().every((s) => !!seats[s] && !!seats[s].profile);
  const allGuestsReady = () => seatIds().every((s) => !seats[s] || seats[s].isHost || seats[s].isBot || seats[s].ready);

  const setErr = (el, msg) => {
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('show', !!msg);
  };

  const syncModeUI = (mode) => {
    const m = mode === 'doubles' ? 'doubles' : 'singles';
    if (box) box.dataset.mode = m;
    if (headTag) headTag.textContent = m === 'doubles' ? 'P2P 2v2' : 'P2P 1v1';
    document.querySelectorAll('#ol-create-mode button').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === createMode);
    });
  };

  const setView = (v) => {
    view = v;
    if (box) box.dataset.view = v;
    syncModeUI(v === 'room' ? roomMode : createMode);
    setErr(entryErr, '');
    setErr(roomErr, '');
  };

  const resetSeatsForHost = () => {
    localProfile = buildLocalProfile(getSettings());
    seats = {
      p1: { peerId: 'host', isHost: true, isBot: false, ready: true, profile: localProfile },
      p2: null,
      p3: null,
      p4: null,
    };
  };

  const resetSeatsEmpty = () => {
    seats = { p1: null, p2: null, p3: null, p4: null };
  };

  const broadcastRoomState = () => {
    if (!room.isHost) return;
    room.sendEvent({
      t: 'room_state',
      mode: roomMode,
      rules: { ...rules },
      seats,
    });
  };

  const updatePingUI = (ms) => {
    if (!hobPing || !hobBar) return;
    const modeTag = room.transport === 'relay' ? '中繼' : 'P2P';
    hobPing.textContent = ms > 0 ? `${modeTag} ${ms} ms` : `${modeTag} -- ms`;
    hobBar.classList.toggle('ping-mid', ms >= 80 && ms < 160);
    hobBar.classList.toggle('ping-high', ms >= 160);
    if (room.connected && connText) {
      const cntTag = roomMode === 'doubles' ? ` · ${humanSeatIds().length}/4 人` : '';
      connText.textContent = ms > 0 ? `已連線 (${modeTag})${cntTag} · ${ms} ms` : `已連線 (${modeTag})${cntTag}`;
    }
  };

  const renderMyStrip = () => {
    localProfile = buildLocalProfile(getSettings());
    const el = $('#ol-my-strip');
    if (!el) return;
    const skHtml = localProfile.skills.filter(Boolean).map((id) => {
      const c = getSkillCard(id);
      return c ? `<span class="ol-sk-pill">${esc(t(c.name))}</span>` : '';
    }).join('') || '<span class="ol-sk-pill empty">未裝備技能卡</span>';
    const statSum = Object.values(localProfile.stats).reduce((a, b) => a + b, 0);
    el.innerHTML = `
      <div class="ol-my-id">
        <b>${esc(localProfile.name)}</b>
        <small>總能力 ${statSum}</small>
      </div>
      <div class="ol-my-skills">${skHtml}</div>`;
  };

  const renderSeatCard = (el, seatId, entry, { isDoubles = false } = {}) => {
    if (!el) return;
    const mine = mySeatId();
    const isSelf = !!entry && seatId === mine;
    const canSwap = isDoubles && !entry && (room.isHost || room.connected);
    el.classList.toggle('can-swap', canSwap);
    el.classList.toggle('is-bot', !!entry?.isBot);
    el.classList.toggle('is-self', isSelf);

    if (!entry || !entry.profile) {
      el.classList.add('waiting');
      const waitTitle = entry && !entry.profile
        ? '同步資料中…'
        : isDoubles
          ? '空位（點此換座）'
          : '等待對手加入…';
      const waitSub = entry && !entry.profile
        ? '已連線，正在載入角色資料'
        : isDoubles
          ? (room.isHost ? '等待朋友或補位電腦' : '點擊移到此座位')
          : '分享上方房號或邀請連結給朋友';
      const botBtn = (isDoubles && room.isHost && !entry)
        ? `<button type="button" class="ol-bot-btn" data-bot-seat="${seatId}">+ 補電腦</button>`
        : '';
      el.innerHTML = `<b>${waitTitle}</b><small>${waitSub}</small>${botBtn}`;
      return;
    }

    el.classList.remove('waiting');
    const prof = entry.profile;
    const fair = rules.fairMode;
    const roleLabel = entry.isHost
      ? '房主'
      : entry.isBot
        ? '補位電腦'
        : isDoubles
          ? (seatTeam(seatId) === 'blue' ? '藍隊玩家' : '紅隊玩家')
          : '挑戰者';
    const readyText = entry.isHost
      ? '房主就緒'
      : entry.isBot
        ? 'AI 就緒'
        : entry.ready
          ? '已準備 ✓'
          : '等待準備';
    const readyOn = entry.isHost || entry.isBot || entry.ready;

    const statsHtml = PLAYER_STAT_KEYS.map(({ key, name }) => {
      const val = (!entry.isBot && fair) ? 50 : (prof.stats?.[key] ?? 50);
      return `<span>${esc(t(name))} ${val}</span>`;
    }).join('');
    const botDiffLbl = entry.isBot ? getOnlineBotDifficulty(prof.botDifficulty || rules.botDifficulty).name : '';
    const skHtml = entry.isBot
      ? `<span class="ol-sk-pill">AI · ${esc(t(botDiffLbl))}</span>`
      : fair
        ? '<span class="ol-sk-pill empty">公平模式停用技能卡</span>'
        : ((prof.skills || []).filter(Boolean).map((id) => {
            const c = getSkillCard(id);
            return c ? `<span class="ol-sk-pill">${esc(t(c.name))}</span>` : '';
          }).join('') || '<span class="ol-sk-pill empty">無技能卡</span>');
    const removeBotBtn = (isDoubles && room.isHost && entry.isBot)
      ? `<button type="button" class="ol-bot-rm" data-bot-seat="${seatId}" title="移除補位電腦">移除</button>`
      : '';
    el.innerHTML = `
      <div class="ol-seat-top">
        <span class="ol-seat-role">${esc(roleLabel)}${isSelf ? '（你）' : ''}</span>
        <span class="ol-seat-top-r">
          ${removeBotBtn}
          <span class="ol-seat-ready${readyOn ? ' on' : ''}">${esc(readyText)}</span>
        </span>
      </div>
      <div class="ol-seat-name">${esc(prof.name)}</div>
      <div class="ol-seat-stats">${statsHtml}</div>
      <div class="ol-seat-skills">${skHtml}</div>`;
  };

  const syncRuleButtons = () => {
    rulesWrap?.classList.toggle('readonly', !room.isHost);
    document.querySelectorAll('#ol-rule-score button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.val) === rules.scoreLimit);
    });
    document.querySelectorAll('#ol-rule-fair button').forEach((b) => {
      b.classList.toggle('active', (b.dataset.val === '1') === rules.fairMode);
    });
    document.querySelectorAll('#ol-rule-bot button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.val) === (rules.botDifficulty || 3));
    });
    if (ruleNote) {
      ruleNote.textContent = room.isHost
        ? '你是房主，可自由切換賽制與公平模式（公平模式：全能力 50 且停用技能卡，僅保留外觀）'
        : '由房主決定賽制與公平模式（公平模式全 50 且無技能卡），按「準備」即可開賽';
    }
  };

  const renderRoom = () => {
    localProfile = buildLocalProfile(getSettings());
    syncModeUI(view === 'room' ? roomMode : createMode);
    if (roomCodeEl) roomCodeEl.textContent = room.roomCode || '------';

    const isHost = room.isHost;
    if (isHost) {
      const hs = mySeatId();
      if (seats[hs]?.isHost) seats[hs].profile = localProfile;
    }

    if (roomMode === 'doubles') {
      for (const s of SEATS_DOUBLES) {
        renderSeatCard($(`#ol-seat-${s}`), s, seats[s], { isDoubles: true });
      }
    } else {
      renderSeatCard(hostSeatEl, 'p1', seats.p1, { isDoubles: false });
      renderSeatCard(guestSeatEl, 'p2', seats.p2, { isDoubles: false });
    }
    syncRuleButtons();

    if (connPill && connText) {
      connPill.classList.toggle('ok', room.connected);
      if (room.connected) {
        const modeTag = room.transport === 'relay' ? '中繼' : 'P2P';
        const cntTag = roomMode === 'doubles' ? ` · ${humanSeatIds().length}/4 人` : '';
        connText.textContent = room.rtt > 0
          ? `已連線 (${modeTag})${cntTag} · ${Math.round(room.rtt)} ms`
          : `已連線 (${modeTag})${cntTag}`;
      } else {
        connText.textContent = room.stageText || (room.state === 'connecting' ? '正在建立連線…' : '等待玩家加入…');
      }
    }

    if (primaryBtn) {
      const mine = mySeatId();
      const myEntry = seats[mine];
      if (isHost) {
        const hasFriend = room.connected && room.peerCount > 0;
        const filled = allSeatsFilled();
        const ready = allGuestsReady();
        const canStart = hasFriend && filled && ready;
        primaryBtn.disabled = !canStart;
        if (!hasFriend) primaryBtn.textContent = '等待朋友加入';
        else if (!filled) primaryBtn.textContent = roomMode === 'doubles' ? '需補滿 4 位' : '同步資料中…';
        else if (!ready) primaryBtn.textContent = '等待全員準備';
        else primaryBtn.textContent = roomMode === 'doubles' ? '開始 2v2 比賽' : '開始比賽';
      } else {
        const readyOn = !!myEntry?.ready;
        primaryBtn.disabled = !room.connected || !seats.p1?.profile;
        primaryBtn.textContent = !room.connected
          ? '連線中…'
          : readyOn
            ? '取消準備'
            : '準備就緒';
      }
    }
  };

  const teamLabel = (team) => {
    const ids = roomMode === 'doubles'
      ? (team === 'blue' ? ['p1', 'p2'] : ['p3', 'p4'])
      : (team === 'blue' ? ['p1'] : ['p2']);
    return ids.map((s) => seats[s]?.profile?.name || s).join(' · ');
  };

  const launchMatch = () => {
    if (!room.connected || !allSeatsFilled()) return;
    localProfile = buildLocalProfile(getSettings());
    const mine = mySeatId();
    if (seats[mine]) seats[mine].profile = localProfile;
    inMatch = true;
    rematchSeats.clear();
    resultModal?.classList.remove('open');
    closeModals(true);
    showScreen('hud');
    if (hobRule) hobRule.textContent = scoreRuleLabel(rules, roomMode);
    updatePingUI(Math.round(room.rtt));
    const oppSeat = roomMode === 'doubles' ? (seatTeam(mine) === 'blue' ? 'p3' : 'p1') : (mine === 'p1' ? 'p2' : 'p1');
    onStartMatch({
      room,
      isHost: room.isHost,
      mode: roomMode,
      mySeat: mine,
      seats: JSON.parse(JSON.stringify(seats)),
      localProfile,
      remoteProfile: seats[oppSeat]?.profile || localProfile,
      rules: { ...rules },
      onMatchOver: (summary) => showResult(summary),
    });
  };

  const showResult = ({ myScore, oppScore, won, reason, disconnected = false }) => {
    inMatch = false;
    const orBox = resultModal?.querySelector('.or-box');
    orBox?.classList.toggle('win', !!won);
    orBox?.classList.toggle('lose', !won && !disconnected);
    $('#or-badge').textContent = scoreRuleLabel(rules, roomMode);
    $('#or-title').textContent = disconnected ? '連線已中斷' : (won ? '勝利！' : '惜敗');
    $('#or-sub').textContent = reason || (won ? '漂亮的對決！' : '差一點，再來一局吧！');
    const mine = mySeatId();
    const myTeam = roomMode === 'doubles' ? seatTeam(mine) : (mine === 'p1' ? 'blue' : 'red');
    const oppTeam = myTeam === 'blue' ? 'red' : 'blue';
    $('#or-name-me').textContent = teamLabel(myTeam) || localProfile.name;
    $('#or-name-opp').textContent = teamLabel(oppTeam) || '對手';
    $('#or-score-me').textContent = myScore ?? 0;
    $('#or-score-opp').textContent = oppScore ?? 0;
    $('#or-status').textContent = '';
    const rematchBtn = $('#or-rematch-btn');
    const lobbyBtn = $('#or-lobby-btn');
    if (rematchBtn) {
      rematchBtn.style.display = disconnected ? 'none' : '';
      rematchBtn.disabled = false;
      rematchBtn.textContent = '再來一局';
    }
    if (lobbyBtn) lobbyBtn.style.display = disconnected ? 'none' : '';
    resultModal?.classList.add('open');
  };

  const updateRematchUI = () => {
    const st = $('#or-status');
    const btn = $('#or-rematch-btn');
    const humans = humanSeatIds();
    const total = Math.max(2, humans.length);
    const mine = mySeatId();
    const meWant = rematchSeats.has(mine);
    const count = humans.filter((s) => rematchSeats.has(s)).length;

    if (count >= total && humans.length > 0) {
      if (st) st.textContent = '全員同意再戰，馬上開局！';
      if (room.isHost) {
        room.sendEvent({ t: 'start', mode: roomMode, rules, seats });
        launchMatch();
      }
      return;
    }
    if (meWant) {
      if (st) st.textContent = `已同意再戰 (${count}/${total})，等待其餘玩家確認…`;
      if (btn) { btn.disabled = true; btn.textContent = '等待確認…'; }
    } else if (count > 0) {
      if (st) st.textContent = `已有 ${count}/${total} 人想再來一局！點擊「再來一局」立即開打`;
    }
  };

  const clearAllGuestReady = () => {
    for (const s of seatIds()) {
      if (seats[s] && !seats[s].isHost && !seats[s].isBot) seats[s].ready = false;
    }
  };

  const room = new OnlineRoom({
    pickSeat: () => {
      // 優先分配給真正空位；若全被補位電腦佔滿，自動取代其中一個電腦座位，絕不擋真人朋友！
      for (const s of seatIds()) {
        if (!seats[s]) return s;
      }
      for (const s of seatIds()) {
        if (seats[s]?.isBot) return s;
      }
      return null;
    },
    onState: () => renderRoom(),
    onTransport: () => { renderRoom(); updatePingUI(Math.round(room.rtt)); },
    onPing: (ms) => updatePingUI(ms),
    onError: (msg) => {
      setErr(view === 'entry' ? entryErr : roomErr, msg);
      renderRoom();
    },
    onConnect: () => {
      uiSound('select', getSettings());
      localProfile = buildLocalProfile(getSettings());
      if (!room.isHost) {
        roomMode = room.mode === 'doubles' ? 'doubles' : 'singles';
        syncModeUI(roomMode);
        room.sendEvent({ t: 'profile', profile: localProfile });
      }
      renderRoom();
    },
    onPeerConnect: ({ id, seat }) => {
      if (!room.isHost) return;
      uiSound('select', getSettings());
      seats[seat] = { peerId: id, isHost: false, isBot: false, ready: false, profile: null };
      broadcastRoomState();
      renderRoom();
    },
    onPeerDisconnect: ({ id, seat, reason }) => {
      if (!room.isHost) return;
      const droppedName = seats[seat]?.profile?.name || '玩家';
      if (seats[seat]?.peerId === id) seats[seat] = null;
      rematchSeats.delete(seat);
      if (inMatch) {
        const msgReason = `${droppedName}${reason ? `（${reason}）` : '已離線'}`;
        room.sendEvent({ t: 'peer_left', reason: msgReason });
        onStopMatch();
        showResult({
          myScore: Number($('#hud-score-me')?.textContent || 0),
          oppScore: Number($('#hud-score-cpu')?.textContent || 0),
          won: false,
          reason: msgReason,
          disconnected: true,
        });
      } else if (roomMode === 'doubles') {
        // 雙打大廳：只清空該座位，其餘朋友繼續留在房間內
        setErr(roomErr, `${droppedName} 已離開房間`);
        broadcastRoomState();
        renderRoom();
      }
    },
    onDisconnect: (reason) => {
      if (inMatch) {
        onStopMatch();
        showResult({
          myScore: Number($('#hud-score-me')?.textContent || 0),
          oppScore: Number($('#hud-score-cpu')?.textContent || 0),
          won: false,
          reason,
          disconnected: true,
        });
        resetSeatsEmpty();
        rematchSeats.clear();
      } else {
        resetSeatsEmpty();
        rematchSeats.clear();
        resultModal?.classList.remove('open');
        if (view === 'room') {
          setView('entry');
          setErr(entryErr, `${reason || '連線已中斷'}`);
        }
        renderMyStrip();
      }
    },
    onEvent: (msg, peerId) => {
      if (!msg || !msg.t) return;
      if (msg.t === 'room_state' && !room.isHost) {
        roomMode = msg.mode === 'doubles' ? 'doubles' : 'singles';
        room.mode = roomMode;
        if (msg.rules) {
          rules = {
            scoreLimit: [0, 11, 21].includes(msg.rules.scoreLimit) ? msg.rules.scoreLimit : 21,
            fairMode: !!msg.rules.fairMode,
            botDifficulty: getOnlineBotDifficulty(msg.rules.botDifficulty).level,
          };
        }
        if (msg.seats) {
          seats = msg.seats;
          const myS = findSeatByPeer(room.myId);
          if (myS) room.setLocalSeat(myS);
        }
        renderRoom();
        return;
      }
      if (msg.t === 'profile' && room.isHost) {
        const s = findSeatByPeer(peerId);
        if (s && seats[s]) {
          seats[s].profile = msg.profile;
          broadcastRoomState();
          renderRoom();
        }
        return;
      }
      if (msg.t === 'ready' && room.isHost) {
        const s = findSeatByPeer(peerId);
        if (s && seats[s] && !seats[s].isHost && !seats[s].isBot) {
          seats[s].ready = !!msg.ready;
          uiSound('select', getSettings());
          broadcastRoomState();
          renderRoom();
        }
        return;
      }
      if (msg.t === 'req_seat' && room.isHost && roomMode === 'doubles') {
        const target = msg.seat;
        const fromSeat = findSeatByPeer(peerId);
        if (fromSeat && SEATS_DOUBLES.includes(target) && !seats[target]) {
          const entry = seats[fromSeat];
          entry.ready = false;
          seats[target] = entry;
          seats[fromSeat] = null;
          room.setPeerSeat(peerId, target);
          uiSound('select', getSettings());
          broadcastRoomState();
          renderRoom();
        }
        return;
      }
      if (msg.t === 'start') {
        if (msg.mode) { roomMode = msg.mode === 'doubles' ? 'doubles' : 'singles'; room.mode = roomMode; }
        if (msg.rules) rules = { ...rules, ...msg.rules };
        if (msg.seats) {
          seats = msg.seats;
          if (!room.isHost) {
            const myS = findSeatByPeer(room.myId);
            if (myS) room.setLocalSeat(myS);
          }
        }
        launchMatch();
        return;
      }
      if (msg.t === 'rematch') {
        if (room.isHost) {
          const s = findSeatByPeer(peerId);
          if (s && msg.want) rematchSeats.add(s);
          room.sendEvent({ t: 'rematch_state', seats: Array.from(rematchSeats) });
          updateRematchUI();
        }
        return;
      }
      if (msg.t === 'rematch_state' && !room.isHost) {
        rematchSeats = new Set(Array.isArray(msg.seats) ? msg.seats : []);
        updateRematchUI();
        return;
      }
      if (msg.t === 'backToRoom') {
        if (room.isHost) {
          clearAllGuestReady();
          room.sendEvent({ t: 'backToRoom' });
          broadcastRoomState();
        }
        if (inMatch) {
          inMatch = false;
          onStopMatch();
        }
        resultModal?.classList.remove('open');
        rematchSeats.clear();
        showScreen('modes');
        openModalById('online');
        setView('room');
        renderRoom();
        return;
      }
      if (msg.t === 'peer_left') {
        if (inMatch) {
          onStopMatch();
          showResult({
            myScore: Number($('#hud-score-me')?.textContent || 0),
            oppScore: Number($('#hud-score-cpu')?.textContent || 0),
            won: false,
            reason: msg.reason || '玩家已離開房間',
            disconnected: true,
          });
        }
        return;
      }
      if (inMatch) onMatchEvent?.(msg);
    },
    onPose: (pose, seat) => {
      if (inMatch) onMatchPose?.(pose, seat);
    },
  });

  // ---------- 剪貼簿輔助 ----------
  async function copyText(text, btn, okLabel) {
    const orig = btn.innerHTML;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      ta.remove();
    }
    uiSound('select', getSettings());
    btn.textContent = okLabel;
    setTimeout(() => { btn.innerHTML = orig; }, 1400);
  }

  // ---------- 入口建房模式切換（1v1 / 2v2） ----------
  document.querySelectorAll('#ol-create-mode button').forEach((btn) => {
    btn.addEventListener('click', () => {
      createMode = btn.dataset.mode === 'doubles' ? 'doubles' : 'singles';
      uiSound('select', getSettings());
      syncModeUI(createMode);
    });
  });

  // ---------- 按鈕綁定 ----------
  $('#ol-create-btn')?.addEventListener('click', () => {
    uiSound('select', getSettings());
    roomMode = createMode;
    rules.botDifficulty = getOnlineBotDifficulty(getSettings()?.onlineBotDifficulty).level;
    rematchSeats.clear();
    resetSeatsForHost();
    room.createRoom('', { mode: roomMode });
    setView('room');
    renderRoom();
  });

  const doJoin = () => {
    const code = normalizeRoomCode(codeInput?.value);
    if (code.length < 4) {
      setErr(entryErr, '請輸入 6 碼房號');
      codeInput?.focus();
      return;
    }
    uiSound('select', getSettings());
    resetSeatsEmpty();
    rematchSeats.clear();
    if (room.joinRoom(code)) {
      setView('room');
      renderRoom();
    }
  };
  $('#ol-join-btn')?.addEventListener('click', doJoin);
  codeInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
  codeInput?.addEventListener('input', () => {
    codeInput.value = normalizeRoomCode(codeInput.value);
    setErr(entryErr, '');
  });

  $('#ol-copy-code')?.addEventListener('click', (e) => {
    if (room.roomCode) copyText(room.roomCode, e.currentTarget, '已複製 ✓');
  });
  $('#ol-copy-link')?.addEventListener('click', (e) => {
    if (room.roomCode) copyText(roomInviteUrl(room.roomCode), e.currentTarget, '已複製 ✓');
  });

  // 雙打座位點擊：空位換座 + 房主「補電腦 / 移除電腦」
  doublesGrid?.addEventListener('click', (e) => {
    if (roomMode !== 'doubles') return;
    const botBtn = e.target.closest('[data-bot-seat]');
    if (botBtn) {
      e.stopPropagation();
      if (!room.isHost) return;
      const target = botBtn.dataset.botSeat;
      if (!SEATS_DOUBLES.includes(target)) return;
      if (seats[target]?.isBot) {
        seats[target] = null;
      } else if (!seats[target]) {
        seats[target] = { peerId: 'bot', isHost: false, isBot: true, ready: true, profile: makeBotProfile(target, rules.botDifficulty) };
      }
      uiSound('select', getSettings());
      broadcastRoomState();
      renderRoom();
      return;
    }

    const seatEl = e.target.closest('.ol-seat[data-seat]');
    if (!seatEl) return;
    const target = seatEl.dataset.seat;
    if (!SEATS_DOUBLES.includes(target) || seats[target]) return;

    if (room.isHost) {
      const fromSeat = mySeatId();
      if (fromSeat === target || !seats[fromSeat]) return;
      seats[target] = seats[fromSeat];
      seats[fromSeat] = null;
      room.setLocalSeat(target);
      uiSound('select', getSettings());
      broadcastRoomState();
      renderRoom();
    } else if (room.connected) {
      uiSound('select', getSettings());
      room.sendEvent({ t: 'req_seat', seat: target });
    }
  });

  document.querySelectorAll('#ol-rule-score button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!room.isHost) return;
      rules.scoreLimit = Number(btn.dataset.val);
      clearAllGuestReady();
      uiSound('select', getSettings());
      broadcastRoomState();
      renderRoom();
    });
  });
  document.querySelectorAll('#ol-rule-fair button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!room.isHost) return;
      rules.fairMode = btn.dataset.val === '1';
      clearAllGuestReady();
      uiSound('select', getSettings());
      broadcastRoomState();
      renderRoom();
    });
  });
  document.querySelectorAll('#ol-rule-bot button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!room.isHost) return;
      rules.botDifficulty = getOnlineBotDifficulty(Number(btn.dataset.val)).level;
      for (const s of SEATS_DOUBLES) {
        if (seats[s]?.isBot) seats[s].profile = makeBotProfile(s, rules.botDifficulty);
      }
      uiSound('select', getSettings());
      broadcastRoomState();
      renderRoom();
    });
  });

  primaryBtn?.addEventListener('click', () => {
    if (!room.connected) return;
    if (room.isHost) {
      if (!allSeatsFilled() || !allGuestsReady()) return;
      uiSound('start', getSettings());
      room.sendEvent({ t: 'start', mode: roomMode, rules, seats });
      launchMatch();
    } else {
      const mine = mySeatId();
      const cur = !!seats[mine]?.ready;
      if (seats[mine]) seats[mine].ready = !cur;
      uiSound('select', getSettings());
      room.sendEvent({ t: 'ready', ready: !cur });
      renderRoom();
    }
  });

  $('#ol-char-btn')?.addEventListener('click', () => {
    returnToRoomAfterChar = true;
    openModalById('character');
  });

  $('#ol-leave-room-btn')?.addEventListener('click', () => {
    uiSound('close', getSettings());
    room.close(true);
    resetSeatsEmpty();
    rematchSeats.clear();
    setView('entry');
    renderMyStrip();
  });

  $('#or-rematch-btn')?.addEventListener('click', () => {
    if (!room.connected) return;
    uiSound('select', getSettings());
    const mine = mySeatId();
    rematchSeats.add(mine);
    if (room.isHost) {
      room.sendEvent({ t: 'rematch_state', seats: Array.from(rematchSeats) });
    } else {
      room.sendEvent({ t: 'rematch', want: true });
    }
    updateRematchUI();
  });

  $('#or-lobby-btn')?.addEventListener('click', () => {
    uiSound('close', getSettings());
    resultModal?.classList.remove('open');
    rematchSeats.clear();
    if (room.isHost) clearAllGuestReady();
    if (room.connected) {
      room.sendEvent({ t: 'backToRoom' });
      if (room.isHost) broadcastRoomState();
    }
    onStopMatch();
    showScreen('modes');
    openModalById('online');
    setView('room');
    renderRoom();
  });

  $('#or-leave-btn')?.addEventListener('click', () => {
    uiSound('close', getSettings());
    resultModal?.classList.remove('open');
    room.close(true);
    resetSeatsEmpty();
    rematchSeats.clear();
    onStopMatch();
    showScreen('modes');
  });

  // 網址帶 ?room=XXXXXX 時自動跳轉加入房間
  const urlRoom = readRoomFromUrl();
  if (urlRoom) {
    try {
      const cleanUrl = new URL(location.href);
      cleanUrl.searchParams.delete('room');
      history.replaceState(null, '', cleanUrl.toString());
    } catch { /* ignore */ }
    setTimeout(() => {
      showScreen('modes');
      openModalById('online');
      if (codeInput) codeInput.value = urlRoom;
      doJoin();
    }, 220);
  }

  return {
    openLobby(preferredMode = null) {
      if (preferredMode === 'singles' || preferredMode === 'doubles') {
        createMode = preferredMode;
      }
      renderMyStrip();
      if (room.state === 'waiting' || room.state === 'connecting' || room.state === 'connected') {
        setView('room');
        renderRoom();
      } else {
        setView('entry');
      }
      openModalById('online');
    },
    onModalClosed(closedId) {
      if (closedId === 'modal-character' && returnToRoomAfterChar) {
        returnToRoomAfterChar = false;
        localProfile = buildLocalProfile(getSettings());
        const mine = mySeatId();
        if (room.isHost && seats[mine]) {
          seats[mine].profile = localProfile;
          broadcastRoomState();
        } else if (room.connected) {
          room.sendEvent({ t: 'profile', profile: localProfile });
        }
        openModalById('online');
        if (room.state !== 'idle') { setView('room'); renderRoom(); }
      }
    },
    onLeaveMatchToModes() {
      inMatch = false;
      resultModal?.classList.remove('open');
      if (room.state !== 'idle') {
        room.close(true);
        resetSeatsEmpty();
        rematchSeats.clear();
      }
    },
    isOnlineMatch() { return inMatch; },
  };
}
