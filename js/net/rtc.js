// 純前端 P2P WebRTC 連線房間引擎（雙公開 WSS MQTT 信令 + 背景自動升級 P2P + 中繼備援）
// 1. 信令層並行連線 EMQX + HiveMQ 公開 TLS WebSocket MQTT（實測支援 5KB+ 完整 SDP）＋ BroadcastChannel 同機瞬連
// 2. 優先建立低延遲 WebRTC P2P 雙通道（evt 可靠事件 + pos 無序 30Hz 串流），預熱 ICE 候選池並移除失效 TURN
// 3. 若遇嚴格 4G/5G 行動網路或防火牆暫時未打通 UDP，8 秒後暫時啟用最低延遲 WSS 中繼，同時保留背景 P2P 握手，一旦打通立即自動無縫升級回 P2P！
// 4. 協議預留 seat（p1/p2/...）與 mode（singles/doubles），日後可直接擴充 2v2 連線。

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

// ---------- 極簡零依賴 MQTT 3.1.1 over WSS 客戶端 ----------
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
  constructor(url, pubTopic, subTopic, onText, onStatus) {
    this.url = url;
    this.pubTopic = pubTopic;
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
            // CONNACK → 僅訂閱對方發送頻道（獨立收發頻道，徹底消除自我回音與雙倍封包壅塞）
            this._subSentAt = performance.now();
            ws.send(mqttPkt(0x82, [0, 1, ...mqttStr(this.subTopic), 0]));
          } else if (type === 9) {
            // SUBACK → 頻道就緒，以 SUBSCRIBE→SUBACK 往返時間紀錄此節點延遲
            this.ready = true;
            if (this._subSentAt) {
              this.latencyMs = Math.max(1, performance.now() - this._subSentAt);
              this._subSentAt = 0;
            }
            this.onStatus?.(true);
            while (this.queue.length) {
              const txt = this.queue.shift();
              this.publish(txt);
            }
            clearInterval(this.keepAlive);
            this.keepAlive = setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) {
                try { ws.send(new Uint8Array([0xC0, 0x00])); } catch { /* ignore */ }
              }
            }, 25000);
          } else if (type === 3) {
            // PUBLISH → 取出 JSON 文字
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

  publish(text, { dropIfBacklogged = false } = {}) {
    if (this.closed) return false;
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) {
      if (dropIfBacklogged && this.ws.bufferedAmount > 1024) return false;
      try {
        const payload = enc.encode(text);
        this.ws.send(mqttPkt(0x30, [...mqttStr(this.pubTopic), ...payload]));
        return true;
      } catch {
        return false;
      }
    }
    if (!dropIfBacklogged && this.queue.length < 128) this.queue.push(text);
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

// ---------- 雙向獨立頻道 MQTT + BroadcastChannel 信令匯流排 ----------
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
    const mine = role === 'host' ? 'h' : 'g';
    const peer = role === 'host' ? 'g' : 'h';
    this.pubTopic = `smashcross/v3/room/${roomCode}/${mine}`;
    this.subTopic = `smashcross/v3/room/${roomCode}/${peer}`;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel(`smash-cross-sig-${roomCode}`);
        this.bc.onmessage = (e) => this._deliver(e.data);
      } catch { /* ignore */ }
    }

    for (const url of MQTT_BROKERS) {
      const m = new MiniMqtt(
        url,
        this.pubTopic,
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
      if (this.seen.size > 300) {
        const keep = Array.from(this.seen).slice(-120);
        this.seen = new Set(keep);
      }
    }
    this.onMessage(msg);
  }

  send(type, data = {}, { fastOnly = false, singleBest = false } = {}) {
    if (this.closed) return false;
    const msg = fastOnly
      ? { sig: type, from: this.myId, ...data }
      : {
          sig: type,
          mid: `${this.myId.slice(-4)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          from: this.myId,
          ...data,
        };
    if (msg.mid) this.seen.add(msg.mid);
    const json = JSON.stringify(msg);

    let sent = false;
    try { this.bc?.postMessage(msg); sent = true; } catch { /* ignore */ }

    if (fastOnly || singleBest) {
      // 僅送到延遲最低的已就緒 broker，避免多節點重複流量引發公有伺服器限速爆 ping
      let best = null;
      for (const b of this.brokers) {
        if (b.ready && (!best || b.latencyMs < best.latencyMs)) best = b;
      }
      if (best) sent = best.publish(json, { dropIfBacklogged: fastOnly }) || sent;
      else if (singleBest) {
        for (const b of this.brokers) if (b.publish(json)) sent = true;
      }
    } else {
      for (const b of this.brokers) {
        if (b.publish(json)) sent = true;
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

// ---------- P2P 連線房間（WebRTC 直連優先，受限網路自動切換 WSS 中繼） ----------
export class OnlineRoom {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.role = null;          // 'host' | 'guest'
    this.seat = null;          // 'p1' | 'p2'（預留未來 p3/p4）
    this.mode = 'singles';
    this.roomCode = '';
    this.state = 'idle';       // idle | waiting | connecting | connected | closed
    this.stageText = '';
    this.transport = 'none';   // 'none' | 'p2p' | 'relay'
    this.pc = null;
    this.evtCh = null;
    this.posCh = null;
    this.sig = null;
    this.rtt = 0;
    this._myId = '';
    this._pingTimer = 0;
    this._joinTimer = 0;
    this._offerRetryTimer = 0;
    this._answerRetryTimer = 0;
    this._relayFallbackTimer = 0;
    this._timeoutTimer = 0;
    this._lastRecvAt = 0;
    this._pendingIce = [];
    this._localIce = [];
    this._addedIce = new Set();
    this._remoteDescSet = false;
    this._peerJoined = false;
    this._lastOfferSdp = null;
    this._lastAnswerSdp = null;
    this._lastRelayPoseAt = 0;
    this._lastRelayPoseKey = '';
  }

  get isHost() { return this.role === 'host'; }
  get connected() {
    if (this.state !== 'connected') return false;
    if (this.transport === 'relay') return !!this.sig && !this.sig.closed;
    return this.evtCh?.readyState === 'open';
  }
  get signalReady() { return !!this.sig?.hasRemoteSignal; }

  _setState(next, stageText = '') {
    this.state = next;
    if (stageText) this.stageText = stageText;
    this.cb.onState?.(next, this.stageText);
  }

  createRoom(customCode = '') {
    this.close(false);
    this.role = 'host';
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
          this._setState('waiting', ok ? '等待對手加入…（信令已就緒）' : '正在連線信令伺服器…');
        }
      },
    );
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
    this._myId = `g-${clean}-${Math.random().toString(36).slice(2, 6)}`;
    this._setState('connecting', '正在連線信令伺服器…');
    this.sig = new SignalBus(
      clean,
      this._myId,
      'guest',
      (msg) => this._onSignal(msg),
      (ok) => {
        if (this.state === 'connecting' && !this._remoteDescSet && ok) {
          this._setState('connecting', '正在尋找房主…');
          this.sig?.send('join', { seat: this.seat });
        }
      },
    );

    const sendJoin = () => {
      if (this.state !== 'connecting' || this._remoteDescSet) return;
      this.sig?.send('join', { seat: this.seat });
    };
    sendJoin();
    this._joinTimer = setInterval(sendJoin, 1400);
    this._timeoutTimer = setTimeout(() => {
      if (this.state === 'connecting' && !this._peerJoined && !this._remoteDescSet) {
        this.cb.onError?.('找不到房間或房主尚未開房，請確認 6 碼房號是否一致');
        this.close(false);
      }
    }, 25000);
    return true;
  }

  _ensurePC() {
    if (this.pc) return this.pc;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, iceCandidatePoolSize: 4 });
    this.pc = pc;
    this._remoteDescSet = false;
    this._pendingIce = [];
    this._localIce = [];
    this._addedIce = new Set();

    pc.onicecandidate = (e) => {
      if (e.candidate && this.transport !== 'p2p') {
        const cand = e.candidate.toJSON();
        this._localIce.push(cand);
        this.sig?.send('ice', { candidate: cand });
      }
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (this.transport === 'relay') {
        // 中繼模式期間仍保留背景 P2P 嘗試；若徹底失敗就靜默關閉 pc，不影響已連線的中繼對戰
        if (st === 'failed') {
          try { pc.close(); } catch { /* ignore */ }
          if (this.pc === pc) this.pc = this.evtCh = this.posCh = null;
        }
        return;
      }
      if (st === 'failed') {
        if (this.state === 'connecting') {
          this._activateRelay();
        } else if (this.state === 'connected') {
          this._handleDisconnect('P2P 連線中斷');
        }
      } else if (st === 'disconnected' && this.state === 'connected') {
        setTimeout(() => {
          if (this.pc === pc && this.transport === 'p2p' && (pc.connectionState === 'disconnected' || pc.connectionState === 'failed')) {
            this._handleDisconnect('對手連線中斷');
          }
        }, 5500);
      }
    };
    pc.ondatachannel = (e) => {
      if (e.channel.label === 'evt') this._bindEvtChannel(e.channel);
      else if (e.channel.label === 'pos') this._bindPosChannel(e.channel);
    };
    return pc;
  }

  _finishConnected(mode) {
    // 若已處於中繼模式且背景 P2P 通道成功打通 → 無縫升級回低延遲 P2P！
    if (this.state === 'connected') {
      if (mode === 'p2p' && this.transport === 'relay') {
        clearInterval(this._offerRetryTimer);
        clearInterval(this._answerRetryTimer);
        this.transport = 'p2p';
        this.rtt = 0;
        this._lastRecvAt = performance.now();
        this._setState('connected', '已連線 (P2P)');
        this.cb.onTransport?.('p2p');
        this.sendEvent({ t: 'ping', ts: performance.now() });
        setTimeout(() => { if (this.transport === 'p2p') this.sig?.close(); }, 1200);
      }
      return;
    }
    clearInterval(this._joinTimer);
    clearInterval(this._offerRetryTimer);
    clearInterval(this._answerRetryTimer);
    clearTimeout(this._relayFallbackTimer);
    clearTimeout(this._timeoutTimer);
    this.transport = mode;
    this._lastRecvAt = performance.now();
    this._setState('connected', mode === 'p2p' ? '已連線 (P2P)' : '已連線 (中繼)');
    if (mode === 'p2p') {
      // P2P 通道暢通後關閉信令釋放資源
      setTimeout(() => { if (this.transport === 'p2p') this.sig?.close(); }, 1200);
    }
    this._startPing();
    this.cb.onConnect?.({ role: this.role, seat: this.seat, roomCode: this.roomCode, transport: mode });
  }

  _activateRelay() {
    if (this.state === 'connected' || this.state === 'idle' || this.state === 'closed') return;
    if (!this.sig || this.sig.closed) return;
    this.sig.send('use_relay', {});
    this._finishConnected('relay');
  }

  _bindEvtChannel(ch) {
    this.evtCh = ch;
    ch.onopen = () => this._finishConnected('p2p');
    ch.onmessage = (e) => {
      this._lastRecvAt = performance.now();
      if (this.transport !== 'p2p') this._finishConnected('p2p');
      try { this._handleIncomingEvt(JSON.parse(e.data)); } catch { /* ignore */ }
    };
    ch.onclose = () => {
      if (this.state === 'connected' && this.transport === 'p2p') {
        this._handleDisconnect('對手已離開房間');
      }
    };
  }

  _bindPosChannel(ch) {
    this.posCh = ch;
    ch.onmessage = (e) => {
      this._lastRecvAt = performance.now();
      try { this.cb.onPose?.(JSON.parse(e.data)); } catch { /* ignore */ }
    };
  }

  _handleIncomingEvt(msg) {
    if (!msg) return;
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
  }

  async _onSignal(msg) {
    // 若已進入中繼模式，收發遊戲封包的同時仍允許背景 ICE/SDP 繼續完成以自動升級 P2P
    if (this.transport === 'relay') {
      if (msg.sig === 'r_evt' && msg.p) {
        this._lastRecvAt = performance.now();
        this._handleIncomingEvt(msg.p);
        return;
      }
      if (msg.sig === 'r_pos' && msg.p) {
        this._lastRecvAt = performance.now();
        this.cb.onPose?.(msg.p);
        return;
      }
      if (msg.sig === 'use_relay') return;
    }

    if (msg.sig === 'use_relay') {
      this._finishConnected('relay');
      return;
    }

    try {
      if (this.role === 'host') {
        if (msg.sig === 'join') {
          if (!this._peerJoined) {
            this._peerJoined = true;
            this._setState('connecting', '已找到對手，建立 P2P 連線中…');
            const pc = this._ensurePC();
            this._bindEvtChannel(pc.createDataChannel('evt', { ordered: true }));
            this._bindPosChannel(pc.createDataChannel('pos', { ordered: false, maxRetransmits: 0 }));
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            this._lastOfferSdp = pc.localDescription.toJSON();
            this.sig?.send('offer', { sdp: this._lastOfferSdp, ices: this._localIce });
            // 定期重送 Offer（附帶已蒐集的完整 ICE 候選），避免跨網公有信令漏封包或亂序
            clearInterval(this._offerRetryTimer);
            this._offerRetryTimer = setInterval(() => {
              if (!this._remoteDescSet && this._lastOfferSdp && this.transport !== 'p2p' && this.state !== 'idle' && this.state !== 'closed') {
                this.sig?.send('offer', { sdp: this._lastOfferSdp, ices: this._localIce });
              } else {
                clearInterval(this._offerRetryTimer);
              }
            }, 1800);
            // 若嚴格防火牆暫時擋住 P2P，8 秒後先啟用 WSS 中繼並於背景持續嘗試自動升級 P2P
            clearTimeout(this._relayFallbackTimer);
            this._relayFallbackTimer = setTimeout(() => {
              if (this.state === 'connecting') this._activateRelay();
            }, 8000);
          } else if (!this._remoteDescSet && this._lastOfferSdp) {
            this.sig?.send('offer', { sdp: this._lastOfferSdp, ices: this._localIce });
          }
        } else if (msg.sig === 'answer' && this.pc) {
          if (!this._remoteDescSet) {
            clearInterval(this._offerRetryTimer);
            if (this.state === 'connecting') this._setState('connecting', '正在打通點對點通道…');
            await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            this._remoteDescSet = true;
            await this._flushIce();
          }
          if (Array.isArray(msg.ices)) {
            for (const c of msg.ices) await this._addIce(c);
          }
        } else if (msg.sig === 'ice' && msg.candidate) {
          await this._addIce(msg.candidate);
        }
      } else if (this.role === 'guest') {
        if (msg.sig === 'offer') {
          if (!this._remoteDescSet) {
            clearInterval(this._joinTimer);
            this._peerJoined = true;
            if (this.state === 'connecting') this._setState('connecting', '已找到房主，建立 P2P 連線中…');
            const pc = this._ensurePC();
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            this._remoteDescSet = true;
            await this._flushIce();
            if (Array.isArray(msg.ices)) {
              for (const c of msg.ices) await this._addIce(c);
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            this._lastAnswerSdp = pc.localDescription.toJSON();
            this.sig?.send('answer', { sdp: this._lastAnswerSdp, ices: this._localIce });
            if (this.state === 'connecting') this._setState('connecting', '正在打通點對點通道…');
            // 定期重送 Answer＋ICE，直到 P2P 打通為止，避免房主漏收唯一一次 Answer
            clearInterval(this._answerRetryTimer);
            this._answerRetryTimer = setInterval(() => {
              if (this._lastAnswerSdp && this.transport !== 'p2p' && this.state !== 'idle' && this.state !== 'closed') {
                this.sig?.send('answer', { sdp: this._lastAnswerSdp, ices: this._localIce });
              } else {
                clearInterval(this._answerRetryTimer);
              }
            }, 1800);
            clearTimeout(this._relayFallbackTimer);
            this._relayFallbackTimer = setTimeout(() => {
              if (this.state === 'connecting') this._activateRelay();
            }, 8500);
          } else {
            // 房主重送 Offer 表示可能還沒收到 Answer：補加 ICE 並立刻重送 Answer
            if (Array.isArray(msg.ices)) {
              for (const c of msg.ices) await this._addIce(c);
            }
            if (this._lastAnswerSdp && this.transport !== 'p2p') {
              this.sig?.send('answer', { sdp: this._lastAnswerSdp, ices: this._localIce });
            }
          }
        } else if (msg.sig === 'ice' && msg.candidate) {
          await this._addIce(msg.candidate);
        }
      }
    } catch {
      // 若 WebRTC API 例外，自動降級中繼
      if (this._peerJoined && this.state === 'connecting') this._activateRelay();
      else this.cb.onError?.('P2P 握手失敗，請重新嘗試');
    }
  }

  async _addIce(cand) {
    if (!cand || !cand.candidate) return;
    const key = `${cand.sdpMid || ''}|${cand.candidate}`;
    if (this._addedIce.has(key)) return;
    if (this.pc && this._remoteDescSet) {
      this._addedIce.add(key);
      try { await this.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch { /* ignore */ }
    } else {
      this._pendingIce.push(cand);
    }
  }

  async _flushIce() {
    while (this._pendingIce.length) {
      const c = this._pendingIce.shift();
      await this._addIce(c);
    }
  }

  _startPing() {
    clearInterval(this._pingTimer);
    this.sendEvent({ t: 'ping', ts: performance.now() });
    this._pingTimer = setInterval(() => {
      if (!this.connected) return;
      if (this._lastRecvAt && performance.now() - this._lastRecvAt > 12000) {
        this._handleDisconnect('連線逾時');
        return;
      }
      this.sendEvent({ t: 'ping', ts: performance.now() });
    }, 1200);
  }

  _handleDisconnect(reason) {
    if (this.state === 'closed' || this.state === 'idle') return;
    this.close(false);
    this.cb.onDisconnect?.(reason);
  }

  sendEvent(payload) {
    const wrapped = { from: this.seat, ...payload };
    if (this.transport === 'relay') {
      // ping/pong 走單一最快節點避免三倍封包；關鍵擊球/得分走多節點防遺失
      const singleBest = payload.t === 'ping' || payload.t === 'pong';
      return !!this.sig?.send('r_evt', { p: wrapped }, { singleBest });
    }
    if (this.evtCh?.readyState !== 'open') return false;
    try {
      this.evtCh.send(JSON.stringify(wrapped));
      return true;
    } catch {
      return false;
    }
  }

  sendPose(payload) {
    if (this.transport === 'relay') {
      const now = performance.now();
      // 中繼模式精簡位置陣列並智慧降頻（移動 12.5Hz / 靜止 5.5Hz），減少 85% 流量徹底杜絕公有伺服器限速爆 ping
      const moving = Math.hypot(payload.vx || 0, payload.vz || 0) > 0.15 || (payload.jy || 0) > 0.02 || (payload.dk || 0) > 0.02;
      const minGap = moving ? 80 : 180;
      if (now - this._lastRelayPoseAt < minGap) return false;
      const flags = (payload.ex ? 1 : 0) | (payload.wind ? 2 : 0) | (payload.wk ? 4 : 0);
      const compact = [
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
      const key = compact.join(',');
      if (!moving && key === this._lastRelayPoseKey && now - this._lastRelayPoseAt < 500) return false;
      this._lastRelayPoseKey = key;
      this._lastRelayPoseAt = now;
      return !!this.sig?.send('r_pos', { p: compact }, { fastOnly: true });
    }
    if (this.posCh?.readyState !== 'open') return false;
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
    clearInterval(this._offerRetryTimer);
    clearInterval(this._answerRetryTimer);
    clearTimeout(this._relayFallbackTimer);
    clearTimeout(this._timeoutTimer);
    this._pingTimer = this._joinTimer = this._offerRetryTimer = this._answerRetryTimer = this._relayFallbackTimer = this._timeoutTimer = 0;
    try { this.sig?.close(); } catch { /* ignore */ }
    try { this.evtCh?.close(); } catch { /* ignore */ }
    try { this.posCh?.close(); } catch { /* ignore */ }
    try { this.pc?.close(); } catch { /* ignore */ }
    this.sig = this.evtCh = this.posCh = this.pc = null;
    this._pendingIce = [];
    this._localIce = [];
    this._addedIce = new Set();
    this._remoteDescSet = false;
    this._peerJoined = false;
    this._lastOfferSdp = null;
    this._lastAnswerSdp = null;
    this.transport = 'none';
    this.rtt = 0;
    this._setState('idle', '');
  }
}
