// 純前端 P2P WebRTC 連線房間引擎（支援房號開房／邀請連結，雙通道：可靠事件 + 低延遲動作串流）
// 信令層並行採用 BroadcastChannel（同機雙分頁瞬連）＋ PeerJS Cloud WS ＋ ntfy.sh HTTPS/SSE 備援，
// P2P 連線建立後立即關閉信令，賽局內 100% 點對點直連零伺服器負擔。
// 協議預留 seat（p1/p2/...）與 mode（singles/doubles）欄位，日後可直接擴充 2v2 連線。

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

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

// ---------- 三路備援信令（BroadcastChannel + PeerJS WS + ntfy SSE/POST） ----------
class SignalBus {
  constructor(roomCode, myId, peerTargetId, onMessage) {
    this.roomCode = roomCode;
    this.myId = myId;
    this.peerTargetId = peerTargetId;
    this.onMessage = onMessage;
    this.seen = new Set();
    this.closed = false;
    this.bc = null;
    this.ws = null;
    this.wsOpen = false;
    this.wsQueue = [];
    this.sse = null;
    this.ntfyTopic = `sc-p2p-v1-${roomCode.toLowerCase()}`;

    this._initBroadcast();
    this._initPeerWs();
    this._initNtfy();
  }

  _deliver(msg) {
    if (this.closed || !msg || typeof msg !== 'object') return;
    if (msg.from === this.myId) return;
    if (msg.mid && this.seen.has(msg.mid)) return;
    if (msg.mid) {
      this.seen.add(msg.mid);
      if (this.seen.size > 200) this.seen.clear();
    }
    this.onMessage(msg);
  }

  _initBroadcast() {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.bc = new BroadcastChannel(`smash-cross-sig-${this.roomCode}`);
      this.bc.onmessage = (e) => this._deliver(e.data);
    } catch { /* ignore */ }
  }

  _initPeerWs() {
    if (typeof WebSocket === 'undefined') return;
    try {
      const tok = Math.random().toString(36).slice(2, 10);
      const url = `wss://0.peerjs.com/peerjs?key=peerjs&id=${encodeURIComponent(this.myId)}&token=${tok}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        if (this.closed) { ws.close(); return; }
        this.wsOpen = true;
        while (this.wsQueue.length) {
          const raw = this.wsQueue.shift();
          try { ws.send(raw); } catch { /* ignore */ }
        }
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data?.type === 'HEARTBEAT') {
            ws.send(JSON.stringify({ type: 'HEARTBEAT' }));
            return;
          }
          if (data?.payload && typeof data.payload === 'object' && data.payload.sig) {
            this._deliver(data.payload);
          }
        } catch { /* ignore */ }
      };
      ws.onerror = () => { this.wsOpen = false; };
      ws.onclose = () => { this.wsOpen = false; };
    } catch { /* ignore */ }
  }

  _initNtfy() {
    if (typeof EventSource === 'undefined') return;
    try {
      const sse = new EventSource(`https://ntfy.sh/${encodeURIComponent(this.ntfyTopic)}/sse`);
      this.sse = sse;
      sse.onmessage = (ev) => {
        try {
          const wrap = JSON.parse(ev.data);
          if (wrap?.event !== 'message' || !wrap.message) return;
          const payload = JSON.parse(wrap.message);
          if (payload?.sig) this._deliver(payload);
        } catch { /* ignore */ }
      };
      sse.onerror = () => { /* 斷線不阻斷其他信令通道 */ };
    } catch { /* ignore */ }
  }

  setTarget(id) {
    if (id) this.peerTargetId = id;
  }

  send(type, data = {}) {
    if (this.closed) return;
    const msg = {
      sig: type,
      mid: `${this.myId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      from: this.myId,
      room: this.roomCode,
      ...data,
    };
    this.seen.add(msg.mid);

    // 1. 同機分頁瞬連
    try { this.bc?.postMessage(msg); } catch { /* ignore */ }

    // 2. PeerJS WS 轉發
    if (this.ws && this.peerTargetId) {
      const envelope = JSON.stringify({
        type: 'CANDIDATE',
        dst: this.peerTargetId,
        payload: msg,
      });
      if (this.wsOpen && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(envelope); } catch { /* ignore */ }
      } else if (this.wsQueue.length < 32) {
        this.wsQueue.push(envelope);
      }
    }

    // 3. ntfy.sh HTTPS POST 備援（僅在 SDP/join 重要訊號發送，減少請求數）
    if (type === 'join' || type === 'offer' || type === 'answer' || type === 'ice') {
      fetch(`https://ntfy.sh/${encodeURIComponent(this.ntfyTopic)}`, {
        method: 'POST',
        body: JSON.stringify(msg),
      }).catch(() => {});
    }
  }

  close() {
    this.closed = true;
    try { this.bc?.close(); } catch { /* ignore */ }
    try { this.ws?.close(); } catch { /* ignore */ }
    try { this.sse?.close(); } catch { /* ignore */ }
    this.bc = this.ws = this.sse = null;
    this.wsQueue.length = 0;
  }
}

// ---------- P2P 連線房間 ----------
export class OnlineRoom {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.role = null;          // 'host' | 'guest'
    this.seat = null;          // 'p1' | 'p2'（預留未來 p3/p4）
    this.mode = 'singles';
    this.roomCode = '';
    this.state = 'idle';       // idle | waiting | connecting | connected | closed
    this.pc = null;
    this.evtCh = null;         // 可靠事件通道
    this.posCh = null;         // 低延遲位置串流通道
    this.sig = null;
    this.rtt = 0;
    this._pingTimer = 0;
    this._joinTimer = 0;
    this._timeoutTimer = 0;
    this._lastRecvAt = 0;
    this._pendingIce = [];
    this._remoteDescSet = false;
    this._peerJoined = false;
  }

  get isHost() { return this.role === 'host'; }
  get connected() { return this.state === 'connected' && this.evtCh?.readyState === 'open'; }

  _setState(next, detail = '') {
    this.state = next;
    this.cb.onState?.(next, detail);
  }

  createRoom(customCode = '') {
    this.close(false);
    this.role = 'host';
    this.seat = 'p1';
    this.roomCode = normalizeRoomCode(customCode) || generateRoomCode(6);
    const myId = `sc-h-${this.roomCode}`;
    this._setState('waiting', this.roomCode);
    this.sig = new SignalBus(this.roomCode, myId, '', (msg) => this._onSignal(msg));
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
    this.roomCode = clean;
    const myId = `sc-g-${clean}-${Math.random().toString(36).slice(2, 6)}`;
    const hostId = `sc-h-${clean}`;
    this._setState('connecting', clean);
    this.sig = new SignalBus(clean, myId, hostId, (msg) => this._onSignal(msg));

    // 主動發送 join 呼叫房主（每 1.8 秒重試一次直到收到 Offer，最長 18 秒）
    const sendJoin = () => {
      if (this.state !== 'connecting' || this._remoteDescSet) return;
      this.sig?.send('join', { seat: this.seat });
    };
    sendJoin();
    this._joinTimer = setInterval(sendJoin, 1800);
    this._timeoutTimer = setTimeout(() => {
      if (this.state === 'connecting') {
        this.cb.onError?.('找不到房間或連線逾時，請確認房號與房主是否已在等待中');
        this.close(false);
      }
    }, 18000);
    return true;
  }

  _ensurePC() {
    if (this.pc) return this.pc;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    this._remoteDescSet = false;
    this._pendingIce = [];

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sig?.send('ice', { candidate: e.candidate.toJSON() });
      }
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed' || st === 'closed') {
        if (this.state === 'connected' || this.state === 'connecting') {
          this._handleDisconnect('連線中斷');
        }
      } else if (st === 'disconnected') {
        // 給 WebRTC 短暫恢復機會，若 4 秒仍未恢復再斷線
        setTimeout(() => {
          if (this.pc === pc && (pc.connectionState === 'disconnected' || pc.connectionState === 'failed')) {
            this._handleDisconnect('對手連線中斷');
          }
        }, 4000);
      }
    };
    pc.ondatachannel = (e) => {
      if (e.channel.label === 'evt') this._bindEvtChannel(e.channel);
      else if (e.channel.label === 'pos') this._bindPosChannel(e.channel);
    };
    return pc;
  }

  _bindEvtChannel(ch) {
    this.evtCh = ch;
    ch.onopen = () => {
      clearInterval(this._joinTimer);
      clearTimeout(this._timeoutTimer);
      this._lastRecvAt = performance.now();
      this._setState('connected', this.roomCode);
      // P2P 已打通，關閉信令釋放資源
      setTimeout(() => this.sig?.close(), 800);
      this._startPing();
      this.cb.onConnect?.({ role: this.role, seat: this.seat, roomCode: this.roomCode });
    };
    ch.onmessage = (e) => {
      this._lastRecvAt = performance.now();
      try {
        const msg = JSON.parse(e.data);
        if (msg.t === 'ping') {
          this.sendEvent({ t: 'pong', ts: msg.ts });
          return;
        }
        if (msg.t === 'pong') {
          const sample = Math.max(0, performance.now() - msg.ts);
          this.rtt = this.rtt ? this.rtt * 0.65 + sample * 0.35 : sample;
          this.cb.onPing?.(Math.round(this.rtt));
          return;
        }
        this.cb.onEvent?.(msg);
      } catch { /* ignore */ }
    };
    ch.onclose = () => {
      if (this.state === 'connected') this._handleDisconnect('對手已離開房間');
    };
  }

  _bindPosChannel(ch) {
    this.posCh = ch;
    ch.onmessage = (e) => {
      this._lastRecvAt = performance.now();
      try {
        this.cb.onPose?.(JSON.parse(e.data));
      } catch { /* ignore */ }
    };
  }

  async _onSignal(msg) {
    try {
      if (this.role === 'host') {
        if (msg.sig === 'join' && !this._peerJoined) {
          this._peerJoined = true;
          this.sig?.setTarget(msg.from);
          this._setState('connecting', this.roomCode);
          const pc = this._ensurePC();
          this._bindEvtChannel(pc.createDataChannel('evt', { ordered: true }));
          this._bindPosChannel(pc.createDataChannel('pos', { ordered: false, maxRetransmits: 0 }));
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          this.sig?.send('offer', { sdp: pc.localDescription.toJSON() });
        } else if (msg.sig === 'answer' && this.pc && !this._remoteDescSet) {
          await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          this._remoteDescSet = true;
          await this._flushIce();
        } else if (msg.sig === 'ice' && msg.candidate) {
          await this._addIce(msg.candidate);
        }
      } else if (this.role === 'guest') {
        if (msg.sig === 'offer' && !this._remoteDescSet) {
          clearInterval(this._joinTimer);
          this.sig?.setTarget(msg.from);
          const pc = this._ensurePC();
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          this._remoteDescSet = true;
          await this._flushIce();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.sig?.send('answer', { sdp: pc.localDescription.toJSON() });
        } else if (msg.sig === 'ice' && msg.candidate) {
          await this._addIce(msg.candidate);
        }
      }
    } catch {
      this.cb.onError?.('P2P 握手失敗，請重新嘗試');
    }
  }

  async _addIce(cand) {
    if (this.pc && this._remoteDescSet) {
      try { await this.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch { /* ignore */ }
    } else {
      this._pendingIce.push(cand);
    }
  }

  async _flushIce() {
    while (this._pendingIce.length) {
      const c = this._pendingIce.shift();
      try { await this.pc.addIceCandidate(new RTCIceCandidate(c)); } catch { /* ignore */ }
    }
  }

  _startPing() {
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      if (!this.connected) return;
      if (this._lastRecvAt && performance.now() - this._lastRecvAt > 9000) {
        this._handleDisconnect('連線逾時');
        return;
      }
      this.sendEvent({ t: 'ping', ts: performance.now() });
    }, 1500);
  }

  _handleDisconnect(reason) {
    if (this.state === 'closed' || this.state === 'idle') return;
    this.close(false);
    this.cb.onDisconnect?.(reason);
  }

  sendEvent(payload) {
    if (this.evtCh?.readyState !== 'open') return false;
    try {
      this.evtCh.send(JSON.stringify({ from: this.seat, ...payload }));
      return true;
    } catch {
      return false;
    }
  }

  sendPose(payload) {
    if (this.posCh?.readyState !== 'open') return false;
    // 避免緩衝區堆積造成延遲累積
    if (this.posCh.bufferedAmount > 4096) return false;
    try {
      this.posCh.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  close(notify = true) {
    const wasConnected = this.state === 'connected';
    if (notify && wasConnected) {
      try { this.sendEvent({ t: 'leave' }); } catch { /* ignore */ }
    }
    clearInterval(this._pingTimer);
    clearInterval(this._joinTimer);
    clearTimeout(this._timeoutTimer);
    this._pingTimer = this._joinTimer = this._timeoutTimer = 0;
    try { this.sig?.close(); } catch { /* ignore */ }
    try { this.evtCh?.close(); } catch { /* ignore */ }
    try { this.posCh?.close(); } catch { /* ignore */ }
    try { this.pc?.close(); } catch { /* ignore */ }
    this.sig = this.evtCh = this.posCh = this.pc = null;
    this._pendingIce = [];
    this._remoteDescSet = false;
    this._peerJoined = false;
    this.rtt = 0;
    this._setState('idle', '');
  }
}
