// 純前端 P2P WebRTC 連線房間引擎（支援 1v1 單打 & 2v2 雙打星狀主機架構 + 自動中繼備援）
// 1. 房主（Host / p1）作為星狀核心管理所有挑戰者連線（1v1 最多 1 位、2v2 最多 3 位）：
//    只要房主網路可打洞，其餘玩家即便在 4G/5G 也能全部直連房主 P2P，不必彼此打洞！
// 2. 信令層使用獨立收發頻道（to-h 與 to-<peerId>）並行 EMQX / EMQX-CN / HiveMQ WSS＋BroadcastChannel，零自我回音
// 3. 若個別玩家遇嚴格防火牆暫未打通 UDP，8 秒後自動啟用精簡低流量 WSS 中繼，並保留背景 P2P 自動升級
// 4. 支援即時換位／換隊、房主自動轉發事件與位置封包給全體成員

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker-cn.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.miwifi.com:3478' },
];

export const SEATS_SINGLES = ['p1', 'p2'];
export const SEATS_DOUBLES = ['p1', 'p2', 'p3', 'p4'];
export const seatTeam = (seat) => (seat === 'p1' || seat === 'p2' ? 'blue' : 'red');

const enc = new TextEncoder();
const dec = new TextDecoder();

export function generateRoomCode(len = 6) {
  let out = '';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  for (let i = 0; i < len; i++) out += CODE_CHARS[arr[i] % CODE_CHARS.length];
  return out;
}

export function normalizeRoomCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function roomInviteUrl(code) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}

export function readRoomFromUrl() {
  try {
    const code = new URLSearchParams(location.search).get('room');
    return code ? normalizeRoomCode(code) : '';
  } catch {
    return '';
  }
}

// ---------- 極簡零依賴 MQTT 3.1.1 over WSS 客戶端（支援指定目標頻道發送，零自我回音） ----------
function mqttStr(s) {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
}
function mqttRem(n) {
  const out = [];
  do {
    let d = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) d |= 128;
    out.push(d);
  } while (n > 0);
  return out;
}
function mqttPkt(hdr, body) {
  return new Uint8Array([hdr, ...mqttRem(body.length), ...body]);
}

class MiniMqtt {
  constructor(url, subTopic, onText, onStatus) {
    this.url = url;
    this.subTopic = subTopic;
    this.onText = onText;
    this.onStatus = onStatus;
    this.ws = null;
    this.ready = false;
    this.closed = false;
    this.queue = [];
    this.keepAlive = 0;
    this.reconnTimer = 0;
    this.latencyMs = 9999;
    this._subSentAt = 0;
    this._connect();
  }

  _connect() {
    if (this.closed || typeof WebSocket === 'undefined') return;
    try {
      const ws = new WebSocket(this.url, 'mqtt');
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        if (this.closed) { ws.close(); return; }
        const cid = `sc_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
        ws.send(mqttPkt(0x10, [...mqttStr('MQTT'), 4, 2, 0, 45, ...mqttStr(cid)]));
      };
      ws.onmessage = (ev) => {
        if (this.closed || !(ev.data instanceof ArrayBuffer)) return;
        const buf = new Uint8Array(ev.data);
        let off = 0;
        while (off < buf.length) {
          const hdr = buf[off++];
          const type = hdr >> 4;
          let rem = 0, mul = 1, b = 0;
          do {
            if (off >= buf.length) return;
            b = buf[off++];
            rem += (b & 127) * mul;
            mul *= 128;
          } while (b & 128);
          const end = off + rem;
          if (end > buf.length) return;
          if (type === 2) {
            this._subSentAt = performance.now();
            ws.send(mqttPkt(0x82, [0, 1, ...mqttStr(this.subTopic), 0]));
          } else if (type === 9) {
            this.ready = true;
            if (this._subSentAt) {
              this.latencyMs = Math.max(1, performance.now() - this._subSentAt);
              this._subSentAt = 0;
            }
            this.onStatus?.(true);
            while (this.queue.length) {
              const item = this.queue.shift();
              this.publish(item.topic, item.text);
            }
            clearInterval(this.keepAlive);
            this.keepAlive = setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) {
                try { ws.send(new Uint8Array([0xC0, 0x00])); } catch { /* ignore */ }
              }
            }, 25000);
          } else if (type === 3) {
            const tLen = (buf[off] << 8) | buf[off + 1];
            const qos = (hdr >> 1) & 3;
            const pStart = off + 2 + tLen + (qos ? 2 : 0);
            if (pStart <= end) {
              this.onText(dec.decode(buf.subarray(pStart, end)));
            }
          }
          off = end;
        }
      };
      ws.onerror = () => { this.ready = false; };
      ws.onclose = () => {
        this.ready = false;
        clearInterval(this.keepAlive);
        this.onStatus?.(false);
        if (!this.closed) {
          this.reconnTimer = setTimeout(() => this._connect(), 2500);
        }
      };
    } catch { /* ignore */ }
  }

  publish(topic, text, { dropIfBacklogged = false } = {}) {
    if (this.closed) return false;
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) {
      if (dropIfBacklogged && this.ws.bufferedAmount > 1024) return false;
      try {
        const payload = enc.encode(text);
        this.ws.send(mqttPkt(0x30, [...mqttStr(topic), ...payload]));
        return true;
      } catch {
        return false;
      }
    }
    if (!dropIfBacklogged && this.queue.length < 160) this.queue.push({ topic, text });
    return false;
  }

  close() {
    this.closed = true;
    this.ready = false;
    clearInterval(this.keepAlive);
    clearTimeout(this.reconnTimer);
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
    this.queue.length = 0;
  }
}

// ---------- 星狀獨立收發 MQTT + BroadcastChannel 信令匯流排 ----------
class SignalBus {
  constructor(roomCode, myId, role, onMessage, onReadyChange) {
    this.roomCode = roomCode;
    this.myId = myId;
    this.role = role;
    this.onMessage = onMessage;
    this.onReadyChange = onReadyChange;
    this.seen = new Set();
    this.closed = false;
    this.bc = null;
    this.brokers = [];
    this.prefix = `smashcross/v4/room/${roomCode}`;
    // 房主只訂閱 to-h；每位挑戰者只訂閱專屬的 to-<myId>，完全零自我回音
    this.subTopic = role === 'host' ? `${this.prefix}/to-h` : `${this.prefix}/to-${myId}`;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel(`smash-cross-sig4-${roomCode}`);
        this.bc.onmessage = (e) => {
          const d = e.data;
          if (!d || d.from === this.myId) return;
          if (d.to && d.to !== (role === 'host' ? 'h' : this.myId)) return;
          this._deliver(d);
        };
      } catch { /* ignore */ }
    }

    for (const url of MQTT_BROKERS) {
      const m = new MiniMqtt(
        url,
        this.subTopic,
        (txt) => {
          try { this._deliver(JSON.parse(txt)); } catch { /* ignore */ }
        },
        () => this.onReadyChange?.(this.hasRemoteSignal),
      );
      this.brokers.push(m);
    }
  }

  get hasRemoteSignal() {
    return this.brokers.some((b) => b.ready);
  }

  _deliver(msg) {
    if (this.closed || !msg || typeof msg !== 'object') return;
    if (msg.from === this.myId) return;
    if (msg.mid && this.seen.has(msg.mid)) return;
    if (msg.mid) {
      this.seen.add(msg.mid);
      if (this.seen.size > 400) {
        this.seen = new Set(Array.from(this.seen).slice(-160));
      }
    }
    this.onMessage(msg);
  }

  sendTo(targetKey, type, data = {}, { fastOnly = false, singleBest = false } = {}) {
    if (this.closed) return false;
    const topic = targetKey === 'h' ? `${this.prefix}/to-h` : `${this.prefix}/to-${targetKey}`;
    const msg = fastOnly
      ? { sig: type, from: this.myId, to: targetKey, ...data }
      : {
          sig: type,
          mid: `${this.myId.slice(-4)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          from: this.myId,
          to: targetKey,
          ...data,
        };
    if (msg.mid) this.seen.add(msg.mid);
    const json = JSON.stringify(msg);

    let sent = false;
    try { this.bc?.postMessage(msg); sent = true; } catch { /* ignore */ }

    if (fastOnly || singleBest) {
      let best = null;
      for (const b of this.brokers) {
        if (b.ready && (!best || b.latencyMs < best.latencyMs)) best = b;
      }
      if (best) sent = best.publish(topic, json, { dropIfBacklogged: fastOnly }) || sent;
      else if (singleBest) {
        for (const b of this.brokers) if (b.publish(topic, json)) sent = true;
      }
    } else {
      for (const b of this.brokers) {
        if (b.publish(topic, json)) sent = true;
      }
    }
    return sent;
  }

  close() {
    this.closed = true;
    try { this.bc?.close(); } catch { /* ignore */ }
    for (const b of this.brokers) b.close();
    this.bc = null;
    this.brokers = [];
  }
}

function packPose(payload) {
  const flags = (payload.ex ? 1 : 0) | (payload.wind ? 2 : 0) | (payload.wk ? 4 : 0);
  return [
    payload.seat || '',
    +(payload.x || 0).toFixed(2),
    +(payload.z || 0).toFixed(2),
    +(payload.vx || 0).toFixed(1),
    +(payload.vz || 0).toFixed(1),
    +(payload.jy || 0).toFixed(2),
    Math.round(payload.stam ?? 100),
    flags,
    +(payload.dk || 0).toFixed(2),
    +(payload.dy || 0).toFixed(2),
  ];
}

// ---------- 星狀多人 P2P 連線房間（支援 1v1 單打 & 2v2 雙打） ----------
export class OnlineRoom {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.role = null;          // 'host' | 'guest'
    this.seat = null;          // 'p1' | 'p2' | 'p3' | 'p4'
    this.mode = 'singles';     // 'singles' | 'doubles'
    this.roomCode = '';
    this.state = 'idle';       // idle | waiting | connecting | connected | closed
    this.stageText = '';
    this.sig = null;
    this.rtt = 0;
    this._myId = '';
    this._peers = new Map();   // Host: guestId -> PeerConn; Guest: 'h' -> PeerConn
    this._pingTimer = 0;
    this._joinTimer = 0;
    this._timeoutTimer = 0;
    this._lastRelayPoseAt = new Map();
    this._lastRelayPoseKey = new Map();
  }

  get isHost() { return this.role === 'host'; }
  get myId() { return this._myId; }
  get maxSeats() { return this.mode === 'doubles' ? 4 : 2; }
  get peerCount() {
    let n = 0;
    for (const p of this._peers.values()) if (p.connected) n++;
    return n;
  }
  get connected() {
    if (this.state !== 'connected') return false;
    return this.peerCount > 0;
  }
  get transport() {
    let any = false, allP2P = true;
    for (const p of this._peers.values()) {
      if (!p.connected) continue;
      any = true;
      if (p.transport !== 'p2p') allP2P = false;
    }
    if (!any) return 'none';
    return allP2P ? 'p2p' : 'relay';
  }
  get signalReady() { return !!this.sig?.hasRemoteSignal; }

  _setState(next, stageText = '') {
    this.state = next;
    if (stageText) this.stageText = stageText;
    this.cb.onState?.(next, this.stageText);
  }

  _seatList() {
    return this.mode === 'doubles' ? SEATS_DOUBLES : SEATS_SINGLES;
  }

  _nextFreeSeat() {
    // 正在連線中的朋友也先佔住座位，避免兩人同時加入被分到同一格
    const used = new Set([this.seat || 'p1']);
    for (const p of this._peers.values()) if (p.seat) used.add(p.seat);
    if (typeof this.cb.pickSeat === 'function') {
      return this.cb.pickSeat(used);
    }
    // 雙打優先配 p2 → p3 → p4；1v1 只有 p2
    for (const s of this._seatList()) if (!used.has(s)) return s;
    return null;
  }

  setPeerSeat(peerId, newSeat) {
    const p = this._peers.get(peerId);
    if (!p) return false;
    p.seat = newSeat;
    return true;
  }

  // 房主婉拒已連上的玩家（座位在連線途中被別人坐走）
  rejectPeer(peerId) {
    const peer = this._peers.get(peerId);
    if (!this.isHost || !peer) return;
    this._sendEvtToPeer(peer, { t: 'room_full' });
    this._peers.delete(peerId);
    setTimeout(() => this._cleanupPeer(peer), 400);
    this._refreshGlobalConnText();
  }

  setLocalSeat(newSeat) {
    this.seat = newSeat;
  }

  getConnectedPeers() {
    const out = [];
    for (const p of this._peers.values()) {
      if (p.connected) out.push({ id: p.id, seat: p.seat, transport: p.transport, rtt: Math.round(p.rtt) });
    }
    return out;
  }

  createRoom(customCode = '', { mode = 'singles' } = {}) {
    this.close(false);
    this.role = 'host';
    this.mode = mode === 'doubles' ? 'doubles' : 'singles';
    this.seat = 'p1';
    this.roomCode = normalizeRoomCode(customCode) || generateRoomCode(6);
    this._myId = `h-${this.roomCode}-${Math.random().toString(36).slice(2, 6)}`;
    this._setState('waiting', '正在連線信令伺服器…');
    this.sig = new SignalBus(
      this.roomCode,
      this._myId,
      'host',
      (msg) => this._onSignal(msg),
      (ok) => {
        if (this.state === 'waiting') {
          this._setState('waiting', ok ? '等待玩家加入…（信令已就緒）' : '正在連線信令伺服器…');
        }
      },
    );
    this._startPing();
    return this.roomCode;
  }

  joinRoom(code) {
    const clean = normalizeRoomCode(code);
    if (clean.length < 4) {
      this.cb.onError?.('請輸入正確的房號');
      return false;
    }
    this.close(false);
    this.role = 'guest';
    this.seat = 'p2';
    this.mode = 'singles';
    this.roomCode = clean;
    this._myId = `g-${clean}-${Math.random().toString(36).slice(2, 6)}`;
    this._setState('connecting', '正在連線信令伺服器…');
    this.sig = new SignalBus(
      clean,
      this._myId,
      'guest',
      (msg) => this._onSignal(msg),
      (ok) => {
        if (this.state === 'connecting' && ok && !this._peers.get('h')?.remoteDescSet) {
          this._setState('connecting', '正在尋找房主…');
          this.sig?.sendTo('h', 'join', {});
        }
      },
    );

    const sendJoin = () => {
      if (this.state !== 'connecting' || this._peers.get('h')?.remoteDescSet) return;
      this.sig?.sendTo('h', 'join', {});
    };
    sendJoin();
    this._joinTimer = setInterval(sendJoin, 1400);
    this._timeoutTimer = setTimeout(() => {
      const hp = this._peers.get('h');
      if (this.state === 'connecting' && !hp?.connected && !hp?.remoteDescSet) {
        this.cb.onError?.('找不到房間或房主尚未開房，請確認 6 碼房號是否一致');
        this.close(false);
      }
    }, 25000);
    return true;
  }

  _makePeer(id, seat = '') {
    const peer = {
      id,
      seat,
      pc: null,
      evtCh: null,
      posCh: null,
      transport: 'none',
      connected: false,
      rtt: 0,
      lastRecvAt: performance.now(),
      pendingIce: [],
      localIce: [],
      addedIce: new Set(),
      remoteDescSet: false,
      lastOfferSdp: null,
      lastAnswerSdp: null,
      offerRetryTimer: 0,
      answerRetryTimer: 0,
      relayTimer: 0,
    };
    this._peers.set(id, peer);
    return peer;
  }

  _ensurePeerPC(peer) {
    if (peer.pc) return peer.pc;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, iceCandidatePoolSize: 4 });
    peer.pc = pc;
    peer.remoteDescSet = false;
    peer.pendingIce = [];
    peer.localIce = [];
    peer.addedIce = new Set();

    pc.onicecandidate = (e) => {
      if (e.candidate && peer.transport !== 'p2p') {
        const cand = e.candidate.toJSON();
        peer.localIce.push(cand);
        this.sig?.sendTo(this.isHost ? peer.id : 'h', 'ice', { candidate: cand });
      }
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (peer.transport === 'relay') {
        if (st === 'failed') {
          try { pc.close(); } catch { /* ignore */ }
          if (peer.pc === pc) peer.pc = peer.evtCh = peer.posCh = null;
        }
        return;
      }
      if (st === 'failed') {
        if (!peer.connected) {
          this._activatePeerRelay(peer);
        } else {
          this._dropPeer(peer.id, 'P2P 連線中斷');
        }
      } else if (st === 'disconnected' && peer.connected) {
        setTimeout(() => {
          if (peer.pc === pc && peer.transport === 'p2p' && (pc.connectionState === 'disconnected' || pc.connectionState === 'failed')) {
            this._dropPeer(peer.id, '對手連線中斷');
          }
        }, 5500);
      }
    };
    pc.ondatachannel = (e) => {
      if (e.channel.label === 'evt') this._bindEvtChannel(peer, e.channel);
      else if (e.channel.label === 'pos') this._bindPosChannel(peer, e.channel);
    };
    return pc;
  }

  _bindEvtChannel(peer, ch) {
    peer.evtCh = ch;
    ch.onopen = () => this._finishPeerConnected(peer, 'p2p');
    ch.onmessage = (e) => {
      peer.lastRecvAt = performance.now();
      if (peer.transport !== 'p2p') this._finishPeerConnected(peer, 'p2p');
      try { this._handlePeerEvt(peer, JSON.parse(e.data)); } catch { /* ignore */ }
    };
    ch.onclose = () => {
      if (peer.connected && peer.transport === 'p2p') {
        this._dropPeer(peer.id, '玩家已離開房間');
      }
    };
  }

  _bindPosChannel(peer, ch) {
    peer.posCh = ch;
    ch.onmessage = (e) => {
      peer.lastRecvAt = performance.now();
      try { this._handlePeerPose(peer, JSON.parse(e.data)); } catch { /* ignore */ }
    };
  }

  _finishPeerConnected(peer, mode) {
    if (peer.connected) {
      if (mode === 'p2p' && peer.transport === 'relay') {
        clearInterval(peer.offerRetryTimer);
        clearInterval(peer.answerRetryTimer);
        peer.transport = 'p2p';
        peer.rtt = 0;
        peer.lastRecvAt = performance.now();
        this._refreshGlobalConnText();
        this.cb.onTransport?.(this.transport);
        this._sendEvtToPeer(peer, { t: 'ping', ts: performance.now() });
        if (!this.isHost) {
          setTimeout(() => { if (peer.transport === 'p2p') this.sig?.close(); }, 1200);
        }
      }
      return;
    }

    clearInterval(peer.offerRetryTimer);
    clearInterval(peer.answerRetryTimer);
    clearTimeout(peer.relayTimer);
    if (!this.isHost) {
      clearInterval(this._joinTimer);
      clearTimeout(this._timeoutTimer);
    }

    peer.connected = true;
    peer.transport = mode;
    peer.lastRecvAt = performance.now();

    const wasConnected = this.state === 'connected';
    this._refreshGlobalConnText();

    if (!this.isHost) {
      if (mode === 'p2p') {
        setTimeout(() => { if (peer.transport === 'p2p') this.sig?.close(); }, 1200);
      }
      this._startPing();
    } else {
      this._sendEvtToPeer(peer, { t: 'ping', ts: performance.now() });
    }

    if (!wasConnected) {
      this.cb.onConnect?.({ role: this.role, seat: this.seat, mode: this.mode, roomCode: this.roomCode, transport: this.transport });
    }
    this.cb.onPeerConnect?.({ id: peer.id, seat: peer.seat, transport: mode });
  }

  _refreshGlobalConnText() {
    const cnt = this.peerCount;
    if (cnt === 0) {
      if (this.isHost) this._setState('waiting', this.signalReady ? '等待玩家加入…（信令已就緒）' : '正在連線信令伺服器…');
      return;
    }
    const tag = this.transport === 'p2p' ? 'P2P' : '中繼';
    const label = this.mode === 'doubles'
      ? `已連線 (${tag}) · ${cnt + 1}/4 人`
      : `已連線 (${tag})`;
    this._setState('connected', label);
  }

  _activatePeerRelay(peer) {
    if (!peer || peer.connected || this.state === 'idle' || this.state === 'closed') return;
    if (!this.sig || this.sig.closed) return;
    this.sig.sendTo(this.isHost ? peer.id : 'h', 'use_relay', { seat: peer.seat, mode: this.mode });
    this._finishPeerConnected(peer, 'relay');
  }

  async _addPeerIce(peer, cand) {
    if (!cand || !cand.candidate) return;
    const key = `${cand.sdpMid || ''}|${cand.candidate}`;
    if (peer.addedIce.has(key)) return;
    if (peer.pc && peer.remoteDescSet) {
      peer.addedIce.add(key);
      try { await peer.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch { /* ignore */ }
    } else {
      peer.pendingIce.push(cand);
    }
  }

  async _flushPeerIce(peer) {
    while (peer.pendingIce.length) {
      await this._addPeerIce(peer, peer.pendingIce.shift());
    }
  }

  async _onSignal(msg) {
    const senderId = msg.from;
    if (!senderId) return;

    if (this.isHost) {
      let peer = this._peers.get(senderId);

      // 中繼遊戲封包
      if (peer && peer.transport === 'relay') {
        if (msg.sig === 'r_evt' && msg.p) {
          peer.lastRecvAt = performance.now();
          this._handlePeerEvt(peer, msg.p);
          return;
        }
        if (msg.sig === 'r_pos' && msg.p) {
          peer.lastRecvAt = performance.now();
          this._handlePeerPose(peer, msg.p);
          return;
        }
        if (msg.sig === 'use_relay') return;
      }

      if (msg.sig === 'use_relay' && peer) {
        this._finishPeerConnected(peer, 'relay');
        return;
      }

      try {
        if (msg.sig === 'join') {
          if (!peer) {
            const seat = this._nextFreeSeat();
            if (!seat) {
              this.sig?.sendTo(senderId, 'room_full', {});
              return;
            }
            peer = this._makePeer(senderId, seat);
            if (this.state === 'waiting') this._setState('connecting', '已找到玩家，建立 P2P 連線中…');
            const pc = this._ensurePeerPC(peer);
            this._bindEvtChannel(peer, pc.createDataChannel('evt', { ordered: true }));
            this._bindPosChannel(peer, pc.createDataChannel('pos', { ordered: false, maxRetransmits: 0 }));
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            peer.lastOfferSdp = pc.localDescription.toJSON();
            this.sig?.sendTo(peer.id, 'offer', { sdp: peer.lastOfferSdp, ices: peer.localIce, seat: peer.seat, mode: this.mode });
            clearInterval(peer.offerRetryTimer);
            peer.offerRetryTimer = setInterval(() => {
              if (!peer.remoteDescSet && peer.lastOfferSdp && peer.transport !== 'p2p' && this._peers.has(peer.id)) {
                this.sig?.sendTo(peer.id, 'offer', { sdp: peer.lastOfferSdp, ices: peer.localIce, seat: peer.seat, mode: this.mode });
              } else {
                clearInterval(peer.offerRetryTimer);
              }
            }, 1800);
            clearTimeout(peer.relayTimer);
            peer.relayTimer = setTimeout(() => {
              if (!peer.connected && this._peers.has(peer.id)) this._activatePeerRelay(peer);
            }, 8000);
          } else if (!peer.remoteDescSet && peer.lastOfferSdp) {
            this.sig?.sendTo(peer.id, 'offer', { sdp: peer.lastOfferSdp, ices: peer.localIce, seat: peer.seat, mode: this.mode });
          }
        } else if (msg.sig === 'answer' && peer && peer.pc) {
          if (!peer.remoteDescSet) {
            clearInterval(peer.offerRetryTimer);
            await peer.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            peer.remoteDescSet = true;
            await this._flushPeerIce(peer);
          }
          if (Array.isArray(msg.ices)) {
            for (const c of msg.ices) await this._addPeerIce(peer, c);
          }
        } else if (msg.sig === 'ice' && peer && msg.candidate) {
          await this._addPeerIce(peer, msg.candidate);
        }
      } catch {
        if (peer && !peer.connected) this._activatePeerRelay(peer);
      }
      return;
    }

    // ---------- Guest ----------
    if (msg.sig === 'room_full') {
      this.cb.onError?.('房間人數已滿');
      this.close(false);
      return;
    }
    let hp = this._peers.get('h');
    if (hp && hp.transport === 'relay') {
      if (msg.sig === 'r_evt' && msg.p) {
        hp.lastRecvAt = performance.now();
        this._handlePeerEvt(hp, msg.p);
        return;
      }
      if (msg.sig === 'r_pos' && msg.p) {
        hp.lastRecvAt = performance.now();
        this._handlePeerPose(hp, msg.p);
        return;
      }
      if (msg.sig === 'use_relay') return;
    }
    if (msg.sig === 'use_relay') {
      if (!hp) hp = this._makePeer('h', 'p1');
      if (msg.mode) this.mode = msg.mode === 'doubles' ? 'doubles' : 'singles';
      if (msg.seat) this.seat = msg.seat;
      this._finishPeerConnected(hp, 'relay');
      return;
    }
    try {
      if (msg.sig === 'offer') {
        if (!hp) hp = this._makePeer('h', 'p1');
        if (msg.mode) this.mode = msg.mode === 'doubles' ? 'doubles' : 'singles';
        if (msg.seat) this.seat = msg.seat;
        if (!hp.remoteDescSet) {
          clearInterval(this._joinTimer);
          if (this.state === 'connecting') this._setState('connecting', '已找到房主，建立 P2P 連線中…');
          const pc = this._ensurePeerPC(hp);
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          hp.remoteDescSet = true;
          await this._flushPeerIce(hp);
          if (Array.isArray(msg.ices)) {
            for (const c of msg.ices) await this._addPeerIce(hp, c);
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          hp.lastAnswerSdp = pc.localDescription.toJSON();
          this.sig?.sendTo('h', 'answer', { sdp: hp.lastAnswerSdp, ices: hp.localIce });
          if (this.state === 'connecting') this._setState('connecting', '正在打通點對點通道…');
          clearInterval(hp.answerRetryTimer);
          hp.answerRetryTimer = setInterval(() => {
            if (hp.lastAnswerSdp && hp.transport !== 'p2p' && this._peers.has('h')) {
              this.sig?.sendTo('h', 'answer', { sdp: hp.lastAnswerSdp, ices: hp.localIce });
            } else {
              clearInterval(hp.answerRetryTimer);
            }
          }, 1800);
          clearTimeout(hp.relayTimer);
          hp.relayTimer = setTimeout(() => {
            if (!hp.connected && this._peers.has('h')) this._activatePeerRelay(hp);
          }, 8500);
        } else {
          if (Array.isArray(msg.ices)) {
            for (const c of msg.ices) await this._addPeerIce(hp, c);
          }
          if (hp.lastAnswerSdp && hp.transport !== 'p2p') {
            this.sig?.sendTo('h', 'answer', { sdp: hp.lastAnswerSdp, ices: hp.localIce });
          }
        }
      } else if (msg.sig === 'ice' && hp && msg.candidate) {
        await this._addPeerIce(hp, msg.candidate);
      }
    } catch {
      if (!hp) hp = this._makePeer('h', 'p1');
      if (!hp.connected) this._activatePeerRelay(hp);
    }
  }

  _handlePeerEvt(peer, msg) {
    if (!msg) return;
    if (msg.t === 'ping') {
      this._sendEvtToPeer(peer, { t: 'pong', ts: msg.ts });
      return;
    }
    if (msg.t === 'pong') {
      const sample = Math.max(0, performance.now() - msg.ts);
      peer.rtt = peer.rtt ? peer.rtt * 0.65 + sample * 0.35 : sample;
      let maxRtt = 0;
      for (const p of this._peers.values()) if (p.connected && p.rtt > maxRtt) maxRtt = p.rtt;
      this.rtt = maxRtt || peer.rtt;
      this.cb.onPing?.(Math.round(this.rtt));
      return;
    }
    if (msg.t === 'room_full' && !this.isHost) {
      this.cb.onError?.('房間人數已滿');
      this.close(false);
      return;
    }
    if (msg.t === 'leave') {
      this._dropPeer(peer.id, '玩家已離開房間');
      return;
    }
    // 房主負責將非控制類事件（shot/skill/point 等）廣播給其餘挑戰者（星狀轉發）
    if (this.isHost && msg._relay !== false && (msg.t === 'shot' || msg.t === 'skill' || msg.t === 'point')) {
      for (const other of this._peers.values()) {
        if (other.id !== peer.id && other.connected) {
          this._sendEvtToPeer(other, msg);
        }
      }
    }
    this.cb.onEvent?.(msg, peer.id);
  }

  _handlePeerPose(peer, pose) {
    if (!pose) return;
    // 房主轉發此玩家位置給房間內其餘挑戰者
    if (this.isHost) {
      for (const other of this._peers.values()) {
        if (other.id !== peer.id && other.connected) {
          this._sendPoseToPeer(other, pose);
        }
      }
    }
    this.cb.onPose?.(pose, peer.seat);
  }

  _startPing() {
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      const now = performance.now();
      for (const peer of Array.from(this._peers.values())) {
        if (!peer.connected) continue;
        if (peer.lastRecvAt && now - peer.lastRecvAt > 12000) {
          this._dropPeer(peer.id, '連線逾時');
          continue;
        }
        this._sendEvtToPeer(peer, { t: 'ping', ts: now });
      }
    }, 1200);
  }

  _cleanupPeer(peer) {
    clearInterval(peer.offerRetryTimer);
    clearInterval(peer.answerRetryTimer);
    clearTimeout(peer.relayTimer);
    try { peer.evtCh?.close(); } catch { /* ignore */ }
    try { peer.posCh?.close(); } catch { /* ignore */ }
    try { peer.pc?.close(); } catch { /* ignore */ }
    peer.evtCh = peer.posCh = peer.pc = null;
    peer.connected = false;
  }

  _dropPeer(peerId, reason) {
    const peer = this._peers.get(peerId);
    if (!peer) return;
    const wasConn = peer.connected;
    const droppedSeat = peer.seat;
    this._cleanupPeer(peer);
    this._peers.delete(peerId);

    if (!this.isHost) {
      // 挑戰者與房主斷線 → 整個房間結束
      if (this.state !== 'closed' && this.state !== 'idle') {
        this.close(false);
        this.cb.onDisconnect?.(reason);
      }
      return;
    }

    if (wasConn) {
      this._refreshGlobalConnText();
      // 房間仍開著，由上層決定留在大廳或顯示結算（onDisconnect 只用在挑戰者與房主斷線）
      this.cb.onPeerDisconnect?.({ id: peerId, seat: droppedSeat, reason });
    }
  }

  _sendEvtToPeer(peer, wrapped) {
    if (!peer || !peer.connected) return false;
    if (peer.transport === 'relay') {
      const singleBest = wrapped.t === 'ping' || wrapped.t === 'pong';
      return !!this.sig?.sendTo(this.isHost ? peer.id : 'h', 'r_evt', { p: wrapped }, { singleBest });
    }
    if (peer.evtCh?.readyState !== 'open') return false;
    try {
      peer.evtCh.send(JSON.stringify(wrapped));
      return true;
    } catch {
      return false;
    }
  }

  sendEventTo(peerId, payload) {
    const peer = this._peers.get(peerId);
    if (!peer) return false;
    return this._sendEvtToPeer(peer, { from: this.seat, ...payload });
  }

  sendEvent(payload) {
    const wrapped = { from: this.seat, ...payload };
    let ok = false;
    for (const peer of this._peers.values()) {
      if (peer.connected && this._sendEvtToPeer(peer, wrapped)) ok = true;
    }
    return ok;
  }

  _sendPoseToPeer(peer, payload) {
    if (!peer || !peer.connected) return false;
    if (peer.transport === 'relay') {
      const now = performance.now();
      const seatKey = `${peer.id}:${Array.isArray(payload) ? payload[0] : (payload.seat || '')}`;
      const prevAt = this._lastRelayPoseAt.get(seatKey) || 0;
      const isArr = Array.isArray(payload);
      const vx = isArr ? payload[3] : (payload.vx || 0);
      const vz = isArr ? payload[4] : (payload.vz || 0);
      const jy = isArr ? payload[5] : (payload.jy || 0);
      const dk = isArr ? payload[8] : (payload.dk || 0);
      const moving = Math.hypot(vx, vz) > 0.15 || jy > 0.02 || dk > 0.02;
      const minGap = moving ? 80 : 180;
      if (now - prevAt < minGap) return false;
      const compact = isArr ? payload : packPose(payload);
      const key = compact.join(',');
      if (!moving && key === this._lastRelayPoseKey.get(seatKey) && now - prevAt < 500) return false;
      this._lastRelayPoseKey.set(seatKey, key);
      this._lastRelayPoseAt.set(seatKey, now);
      return !!this.sig?.sendTo(this.isHost ? peer.id : 'h', 'r_pos', { p: compact }, { fastOnly: true });
    }
    if (peer.posCh?.readyState !== 'open') return false;
    if (peer.posCh.bufferedAmount > 4096) return false;
    try {
      peer.posCh.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  sendPose(payload) {
    const tagged = Array.isArray(payload) ? payload : { seat: this.seat, ...payload };
    let ok = false;
    for (const peer of this._peers.values()) {
      if (peer.connected && this._sendPoseToPeer(peer, tagged)) ok = true;
    }
    return ok;
  }

  close(notify = true) {
    if (notify) {
      for (const peer of this._peers.values()) {
        if (peer.connected) {
          try { this._sendEvtToPeer(peer, { from: this.seat, t: 'leave' }); } catch { /* ignore */ }
        }
      }
    }
    clearInterval(this._pingTimer);
    clearInterval(this._joinTimer);
    clearTimeout(this._timeoutTimer);
    this._pingTimer = this._joinTimer = this._timeoutTimer = 0;
    for (const peer of this._peers.values()) this._cleanupPeer(peer);
    this._peers.clear();
    try { this.sig?.close(); } catch { /* ignore */ }
    this.sig = null;
    this._lastRelayPoseAt.clear();
    this._lastRelayPoseKey.clear();
    this.rtt = 0;
    this._setState('idle', '');
  }
}
