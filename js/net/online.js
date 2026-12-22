// 線上對戰大廳與會話控制器（串接 OnlineRoom、角色檔案同步、房主規則、結算與再戰）
import {
  OnlineRoom, normalizeRoomCode, roomInviteUrl, readRoomFromUrl,
} from './rtc.js?v=5';
import {
  PLAYER_STAT_KEYS, sanitizePlayerBuild, sanitizeAppearance, getSkillCard,
} from '../config.js?v=35';
import { t } from '../ui/i18n.js?v=35';
import { uiSound } from '../ui/sound.js?v=4';

const $ = (s) => document.querySelector(s);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

export function scoreRuleLabel(rules) {
  const base = rules.scoreLimit === 21 ? '21 分制' : rules.scoreLimit === 11 ? '11 分制' : '自由對打';
  return rules.fairMode ? `${base} · 公平全 50` : base;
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
  const codeInput = $('#ol-code-input');
  const entryErr = $('#ol-entry-err');
  const roomErr = $('#ol-room-err');
  const roomCodeEl = $('#ol-room-code');
  const connPill = $('#ol-conn-pill');
  const connText = $('#ol-conn-text');
  const hostSeatEl = $('#ol-seat-host');
  const guestSeatEl = $('#ol-seat-guest');
  const rulesWrap = $('#ol-rules');
  const ruleNote = $('#ol-rule-note');
  const primaryBtn = $('#ol-primary-btn');
  const resultModal = $('#online-result');
  const hobBar = $('#hud-online-bar');
  const hobRule = $('#hob-rule');
  const hobPing = $('#hob-ping');

  let view = 'entry';         // 'entry' | 'room'
  let inMatch = false;
  let rules = { scoreLimit: 21, fairMode: false };
  let localProfile = buildLocalProfile(getSettings());
  let remoteProfile = null;
  let guestReady = false;
  let rematchMe = false;
  let rematchPeer = false;
  let returnToRoomAfterChar = false;

  const setErr = (el, msg) => {
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('show', !!msg);
  };

  const setView = (v) => {
    view = v;
    if (box) box.dataset.view = v;
    setErr(entryErr, '');
    setErr(roomErr, '');
  };

  const updatePingUI = (ms) => {
    if (!hobPing || !hobBar) return;
    const modeTag = room.transport === 'relay' ? '中繼' : 'P2P';
    hobPing.textContent = ms > 0 ? `${modeTag} ${ms} ms` : `${modeTag} -- ms`;
    hobBar.classList.toggle('ping-mid', ms >= 80 && ms < 160);
    hobBar.classList.toggle('ping-high', ms >= 160);
    if (room.connected && connText) {
      connText.textContent = ms > 0 ? `已連線 (${modeTag}) · ${ms} ms` : `已連線 (${modeTag})`;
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

  const renderSeatCard = (el, profile, { roleLabel, isSelf, readyText, readyOn, waiting }) => {
    if (!el) return;
    if (waiting || !profile) {
      el.classList.add('waiting');
      el.innerHTML = `<b>等待對手加入…</b><small>分享上方房號或邀請連結給朋友</small>`;
      return;
    }
    el.classList.remove('waiting');
    const fair = rules.fairMode;
    const statsHtml = PLAYER_STAT_KEYS.map(({ key, name }) => {
      const val = fair ? 50 : (profile.stats?.[key] ?? 50);
      return `<span>${esc(t(name))} ${val}</span>`;
    }).join('');
    const skHtml = fair
      ? '<span class="ol-sk-pill empty">公平模式停用技能卡</span>'
      : ((profile.skills || []).filter(Boolean).map((id) => {
          const c = getSkillCard(id);
          return c ? `<span class="ol-sk-pill">${esc(t(c.name))}</span>` : '';
        }).join('') || '<span class="ol-sk-pill empty">無技能卡</span>');
    el.innerHTML = `
      <div class="ol-seat-top">
        <span class="ol-seat-role">${esc(roleLabel)}${isSelf ? '（你）' : ''}</span>
        <span class="ol-seat-ready${readyOn ? ' on' : ''}">${esc(readyText)}</span>
      </div>
      <div class="ol-seat-name">${esc(profile.name)}</div>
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
    if (ruleNote) {
      ruleNote.textContent = room.isHost
        ? '你是房主，可自由切換賽制與公平模式（公平模式：全能力 50 且停用技能卡，僅保留外觀）'
        : '由房主決定賽制與公平模式（公平模式全 50 且無技能卡），按「準備」即可開賽';
    }
  };

  const renderRoom = () => {
    localProfile = buildLocalProfile(getSettings());
    if (roomCodeEl) roomCodeEl.textContent = room.roomCode || '------';
    const isHost = room.isHost;
    const hostProf = isHost ? localProfile : remoteProfile;
    const guestProf = isHost ? remoteProfile : localProfile;

    renderSeatCard(hostSeatEl, hostProf, {
      roleLabel: '房主',
      isSelf: isHost,
      readyText: '房主就緒',
      readyOn: true,
      waiting: !hostProf,
    });
    renderSeatCard(guestSeatEl, guestProf, {
      roleLabel: '挑戰者',
      isSelf: !isHost,
      readyText: guestReady ? '已準備 ✓' : '等待準備',
      readyOn: guestReady,
      waiting: !guestProf,
    });
    syncRuleButtons();

    if (connPill && connText) {
      connPill.classList.toggle('ok', room.connected);
      if (room.connected) {
        const modeTag = room.transport === 'relay' ? '中繼' : 'P2P';
        connText.textContent = room.rtt > 0 ? `已連線 (${modeTag}) · ${Math.round(room.rtt)} ms` : `已連線 (${modeTag})`;
      } else {
        connText.textContent = room.stageText || (room.state === 'connecting' ? '正在建立連線…' : '等待對手加入…');
      }
    }

    if (primaryBtn) {
      if (isHost) {
        const canStart = room.connected && !!remoteProfile && guestReady;
        primaryBtn.disabled = !canStart;
        primaryBtn.textContent = !room.connected
          ? '等待對手加入'
          : !guestReady
            ? '等待對手準備…'
            : '開始比賽';
      } else {
        primaryBtn.disabled = !room.connected || !remoteProfile;
        primaryBtn.textContent = !room.connected
          ? '連線中…'
          : guestReady
            ? '取消準備'
            : '準備就緒';
      }
    }
  };

  const launchMatch = () => {
    if (!room.connected || !remoteProfile) return;
    localProfile = buildLocalProfile(getSettings());
    inMatch = true;
    rematchMe = false;
    rematchPeer = false;
    resultModal?.classList.remove('open');
    closeModals(true);
    showScreen('hud');
    if (hobRule) hobRule.textContent = scoreRuleLabel(rules);
    updatePingUI(Math.round(room.rtt));
    onStartMatch({
      room,
      isHost: room.isHost,
      localProfile,
      remoteProfile,
      rules: { ...rules },
      onMatchOver: (summary) => showResult(summary),
    });
  };

  const showResult = ({ myScore, oppScore, won, reason, disconnected = false }) => {
    inMatch = false;
    const orBox = resultModal?.querySelector('.or-box');
    orBox?.classList.toggle('win', !!won);
    orBox?.classList.toggle('lose', !won && !disconnected);
    $('#or-badge').textContent = scoreRuleLabel(rules);
    $('#or-title').textContent = disconnected ? '連線已中斷' : (won ? '勝利！' : '惜敗');
    $('#or-sub').textContent = reason || (won ? '漂亮的對決！' : '差一點，再來一局吧！');
    $('#or-name-me').textContent = localProfile.name;
    $('#or-name-opp').textContent = remoteProfile?.name || '對手';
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
    if (rematchMe && rematchPeer) {
      if (st) st.textContent = '雙方同意再戰，馬上開局！';
      if (room.isHost) {
        room.sendEvent({ t: 'start', rules });
        launchMatch();
      }
      return;
    }
    if (rematchMe) {
      if (st) st.textContent = '已送出再戰邀請，等待對手確認…';
      if (btn) { btn.disabled = true; btn.textContent = '等待對手…'; }
    } else if (rematchPeer) {
      if (st) st.textContent = '對手想再來一局！點擊「再來一局」立即開打';
    }
  };

  const room = new OnlineRoom({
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
      guestReady = false;
      room.sendEvent({ t: 'profile', profile: localProfile });
      if (room.isHost) room.sendEvent({ t: 'rules', rules });
      renderRoom();
    },
    onDisconnect: (reason) => {
      remoteProfile = null;
      guestReady = false;
      if (inMatch) {
        onStopMatch();
        showResult({ myScore: Number($('#hud-score-me')?.textContent || 0), oppScore: Number($('#hud-score-cpu')?.textContent || 0), won: false, reason, disconnected: true });
      } else {
        resultModal?.classList.remove('open');
        if (view === 'room') {
          setErr(roomErr, `${reason || '對手已離線'}，可重新建立房間`);
          setView('entry');
          setErr(entryErr, `${reason || '對手已離線'}`);
        }
        renderMyStrip();
      }
    },
    onEvent: (msg) => {
      if (!msg || !msg.t) return;
      if (msg.t === 'profile') {
        remoteProfile = msg.profile;
        renderRoom();
        return;
      }
      if (msg.t === 'rules' && !room.isHost && msg.rules) {
        rules = {
          scoreLimit: [0, 11, 21].includes(msg.rules.scoreLimit) ? msg.rules.scoreLimit : 21,
          fairMode: !!msg.rules.fairMode,
        };
        guestReady = false;
        renderRoom();
        return;
      }
      if (msg.t === 'ready' && room.isHost) {
        guestReady = !!msg.ready;
        uiSound('select', getSettings());
        renderRoom();
        return;
      }
      if (msg.t === 'start') {
        if (msg.rules) rules = { ...rules, ...msg.rules };
        launchMatch();
        return;
      }
      if (msg.t === 'rematch') {
        rematchPeer = !!msg.want;
        updateRematchUI();
        return;
      }
      if (msg.t === 'backToRoom') {
        if (inMatch) {
          inMatch = false;
          onStopMatch();
        }
        resultModal?.classList.remove('open');
        guestReady = false;
        showScreen('modes');
        openModalById('online');
        setView('room');
        renderRoom();
        return;
      }
      if (msg.t === 'leave') {
        room.close(false);
        const reason = '對手已離開房間';
        if (inMatch) {
          onStopMatch();
          showResult({ myScore: Number($('#hud-score-me')?.textContent || 0), oppScore: Number($('#hud-score-cpu')?.textContent || 0), won: false, reason, disconnected: true });
        } else {
          resultModal?.classList.remove('open');
          remoteProfile = null;
          guestReady = false;
          setView('entry');
          setErr(entryErr, reason);
          renderMyStrip();
        }
        return;
      }
      if (inMatch) onMatchEvent?.(msg);
    },
    onPose: (pose) => {
      if (inMatch) onMatchPose?.(pose);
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

  // ---------- 按鈕綁定 ----------
  $('#ol-create-btn')?.addEventListener('click', () => {
    uiSound('select', getSettings());
    remoteProfile = null;
    guestReady = false;
    room.createRoom();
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
    remoteProfile = null;
    guestReady = false;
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
    if (room.roomCode) copyText(room.roomCode, e.currentTarget, '已複製房號 ✓');
  });
  $('#ol-copy-link')?.addEventListener('click', (e) => {
    if (room.roomCode) copyText(roomInviteUrl(room.roomCode), e.currentTarget, '已複製連結 ✓');
  });

  document.querySelectorAll('#ol-rule-score button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!room.isHost) return;
      rules.scoreLimit = Number(btn.dataset.val);
      guestReady = false;
      uiSound('select', getSettings());
      if (room.connected) room.sendEvent({ t: 'rules', rules });
      renderRoom();
    });
  });
  document.querySelectorAll('#ol-rule-fair button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!room.isHost) return;
      rules.fairMode = btn.dataset.val === '1';
      guestReady = false;
      uiSound('select', getSettings());
      if (room.connected) room.sendEvent({ t: 'rules', rules });
      renderRoom();
    });
  });

  primaryBtn?.addEventListener('click', () => {
    if (!room.connected || !remoteProfile) return;
    if (room.isHost) {
      if (!guestReady) return;
      uiSound('start', getSettings());
      room.sendEvent({ t: 'start', rules });
      launchMatch();
    } else {
      guestReady = !guestReady;
      uiSound('select', getSettings());
      room.sendEvent({ t: 'ready', ready: guestReady });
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
    remoteProfile = null;
    guestReady = false;
    setView('entry');
    renderMyStrip();
  });

  $('#or-rematch-btn')?.addEventListener('click', () => {
    if (!room.connected) return;
    uiSound('select', getSettings());
    rematchMe = true;
    room.sendEvent({ t: 'rematch', want: true });
    updateRematchUI();
  });

  $('#or-lobby-btn')?.addEventListener('click', () => {
    uiSound('close', getSettings());
    resultModal?.classList.remove('open');
    if (room.connected) room.sendEvent({ t: 'backToRoom' });
    guestReady = false;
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
    remoteProfile = null;
    guestReady = false;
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
    openLobby() {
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
        if (room.connected) room.sendEvent({ t: 'profile', profile: localProfile });
        openModalById('online');
        if (room.state !== 'idle') { setView('room'); renderRoom(); }
      }
    },
    onLeaveMatchToModes() {
      inMatch = false;
      resultModal?.classList.remove('open');
      if (room.state !== 'idle') {
        room.close(true);
        remoteProfile = null;
        guestReady = false;
      }
    },
    isOnlineMatch() { return inMatch; },
  };
}
