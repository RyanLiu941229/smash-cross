// 音效：真實錄音（sfx/ 資料夾，Freesound 上的 CC0 素材）＋ Web Audio 合成層
// 架構：每個聲音 → (左右聲道) → 乾聲 + 場館殘響 → 主音量 → 壓縮器 → 喇叭
// 錄音還沒載入完時，自動退回純合成的聲音

let ctx = null, master = null, dry = null, verb = null, noiseBuf = null;
let volume = 0.5, enabled = true;

function init() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4;
  comp.attack.value = 0.003; comp.release.value = 0.2;
  master = ctx.createGain(); master.gain.value = volume;
  master.connect(comp).connect(ctx.destination);
  dry = ctx.createGain(); dry.connect(master);
  // 場館殘響：用衰減的雜訊做脈衝響應（約 1.8 秒，大空間的尾音）
  verb = ctx.createConvolver();
  const len = Math.floor(ctx.sampleRate * 1.8);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (i < 400 ? i / 400 : 1);
  }
  verb.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.32;
  verb.connect(wet).connect(master);
  // 共用的白雜訊（2 秒）
  loadSamples();
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  return true;
}

// 一個聲音的出口：左右位置、殘響比例、音量
function out(pan = 0, rev = 0.25, vol = 1) {
  const g = ctx.createGain(); g.gain.value = vol;
  let node = g;
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p); node = p;
  }
  node.connect(dry);
  if (rev > 0) { const s = ctx.createGain(); s.gain.value = rev; node.connect(s).connect(verb); }
  return g;
}

// 濾波雜訊：type/freq/Q，可滑動頻率，ADSR 簡化成 attack + 指數衰減
function nz(dest, { t = 0, dur = 0.1, vol = 0.5, type = 'bandpass', f = 1000, f2 = 0, q = 1, atk = 0.002 }) {
  const t0 = ctx.currentTime + t;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  src.playbackRate.value = 0.9 + Math.random() * 0.2;
  const fl = ctx.createBiquadFilter(); fl.type = type; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t0);
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(fl).connect(g).connect(dest);
  // 共用雜訊只有 2 秒：長的聲音改成循環播放，短的從隨機位置開始（每次聽起來不一樣）
  if (dur > 1.2) { src.loop = true; src.start(t0, Math.random() * 1.9); src.stop(t0 + dur + 0.05); }
  else src.start(t0, Math.random() * (1.9 - dur), dur + 0.05);
}

// 振盪器：可滑音
function osc(dest, { t = 0, dur = 0.1, vol = 0.2, type = 'sine', f = 440, f2 = 0, atk = 0.003 }) {
  const t0 = ctx.currentTime + t;
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(dest);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

const rnd = (a, b) => a + Math.random() * (b - a);
// 場上位置 → 左右聲道、遠近音量（鏡頭在玩家這一側的後方）
function place(x = 0, z = 4) {
  const dist = Math.hypot(x, z - 13);
  return { pan: x / 6, vol: Math.min(1, 9 / Math.max(6, dist)), rev: 0.18 + Math.min(0.25, dist / 60) };
}

// ---------- 擊球 ----------
// 每種球路一套自己的聲音配方。共用零件：
//   swish 揮拍風聲（往哪個方向掃、多大力）、crack 球頭被打到的爆音、ring 拍弦共鳴、knock 打到拍框的木頭聲
// 聲音在呼叫的當下就是擊球瞬間；需要「先聽到揮拍、再聽到擊球」的球路，擊球延後幾十毫秒（聽不出延遲）
function swish(d, { t = 0, dur = 0.16, vol = 0.1, f = 600, f2 = 2400, q = 1.2 }) {
  nz(d, { t, dur, vol, f, f2, q, atk: dur * 0.6 });
}
function crack(d, { t = 0, vol = 0.5, f = 2200, dur = 0.012, body = 1200, bodyVol = 0.3, bodyQ = 2.5 }) {
  nz(d, { t, dur, vol, type: 'highpass', f, q: 0.7, atk: 0.0006 });                    // 最尖的一下
  nz(d, { t, dur: dur * 2.2, vol: bodyVol, f: body, q: bodyQ, atk: 0.0008 });            // 「啪／啵」的主體
}
function ring(d, { t = 0, f = 2600, vol = 0.1, dur = 0.08, q = 14 }) {
  nz(d, { t, dur, vol, f, q, atk: 0.001 });
  osc(d, { t, dur: dur * 0.8, vol: vol * 0.25, type: 'sine', f: f * 1.5, f2: f * 1.46 });
}
function knock(d, { t = 0, vol = 0.2 }) {        // 沒打到甜區：拍框「叩」
  nz(d, { t, dur: 0.05, vol, f: rnd(480, 620), q: 7, atk: 0.001 });
  osc(d, { t, dur: 0.04, vol: vol * 0.5, type: 'square', f: rnd(300, 360), f2: 250 });
}

// ---------- 錄音素材 ----------
// 擊球：3/4/6 清脆（高頻多）、1/5/7 中等、2/8 低沉。pre = 檔案開頭到最大聲的時間（秒）
const SAMPLE_INFO = {
  hit1: 0.027, hit2: 0.031, hit3: 0.019, hit4: 0.023, hit5: 0.023, hit6: 0.019, hit7: 0.015, hit8: 0.017,
  swish: 0.04,
  squeak1: 0.111, squeak2: 0.075, squeak3: 0.019, squeak4: 0.107, squeak5: 0.079, squeak6: 0.035, squeak7: 0.095,
};
const S = {};
function loadSamples() {
  for (const name of Object.keys(SAMPLE_INFO)) {
    fetch(new URL(`../../sfx/${name}.wav?v=1`, import.meta.url))
      .then((r) => r.arrayBuffer())
      .then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)))
      .then((buf) => { S[name] = buf; })
      .catch(() => { /* 載不到就用合成音 */ });
  }
}
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
// 播一段錄音：t = 最大聲的那一刻（相對現在）；可變速、加濾波、加低音
function play(dest, name, { t = 0, vol = 1, rate = 1, hp = 0, lp = 0, bass = 0, bassF = 160, dur = 0 } = {}) {
  const buf = S[name];
  if (!buf) return false;
  const src = ctx.createBufferSource(); src.buffer = buf;
  src.playbackRate.value = rate * rnd(0.97, 1.03);
  let node = src;
  if (hp) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; node.connect(f); node = f; }
  if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; node.connect(f); node = f; }
  if (bass) { const f = ctx.createBiquadFilter(); f.type = 'lowshelf'; f.frequency.value = bassF; f.gain.value = bass; node.connect(f); node = f; }
  const g = ctx.createGain(); g.gain.value = vol; node.connect(g).connect(dest);
  const pre = (SAMPLE_INFO[name] || 0) / src.playbackRate.value;
  const t0 = Math.max(ctx.currentTime, ctx.currentTime + t - pre);
  src.start(t0);
  if (dur) {           // 只播前面一小段，最後淡出（避免拖泥帶水）
    const end = t0 + pre + dur;
    g.gain.setValueAtTime(vol, end - 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    src.stop(end + 0.01);
  }
  return true;
}
// 低頻重擊：殺球的「沉」——短促的下滑正弦波＋一點失真
function thump(d, { t = 0, vol = 0.5, f = 110, f2 = 42, dur = 0.16 }) {
  const t0 = ctx.currentTime + t;
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(f, t0); o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  const sh = ctx.createWaveShaper();
  const c = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; c[i] = Math.tanh(x * 2.2); }
  sh.curve = c;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(sh).connect(g).connect(d); o.start(t0); o.stop(t0 + dur + 0.02);
}
const BRIGHT = ['hit3', 'hit4', 'hit6'], MID = ['hit1', 'hit5', 'hit7'], LOW = ['hit2', 'hit8'];
// 清脆的「啪」：羽球軟木頭被緊繃的拍弦彈出去的聲音（只留高頻，很短）
function snap(d, { t = 0, vol = 0.6, rate = 1.05 }) {
  if (!play(d, pick(BRIGHT), { t, vol, rate, hp: 2200, dur: 0.06 }))
    nz(d, { t, dur: 0.012, vol: vol * 0.6, type: 'highpass', f: 2600, q: 0.7, atk: 0.0006 });
  nz(d, { t, dur: 0.006, vol: vol * 0.35, type: 'highpass', f: 4500, q: 0.7, atk: 0.0004 });   // 最前面的一下「喀」
}
// 真實揮拍風聲；沒載入就用合成
function realSwish(d, { t = 0, vol = 0.5, rate = 1, synth = {} }) {
  if (!play(d, 'swish', { t, vol, rate, hp: 300 })) swish(d, { t: Math.max(0, t - 0.06), ...synth });
}

const RECIPES = {
  // 殺球：「咻—碰！」揮拍風聲 → 清脆的爆音 ＋ 三層厚實的擊球 ＋ 很深很重的低頻衝擊 ＋ 球的嘶聲
  smash(d, k) {
    const T = 0.06;
    realSwish(d, { t: T - 0.005, vol: 0.85 * k, rate: 0.85, synth: { dur: 0.09, vol: 0.16 * k, f: 900, f2: 3200, q: 1.5 } });
    snap(d, { t: T, vol: 0.9 * k, rate: 0.95 });
    const ok = play(d, pick(BRIGHT), { t: T, vol: 0.9 * k, rate: 0.82, bass: 10 });
    play(d, pick(MID), { t: T + 0.002, vol: 0.75 * k, rate: 0.7, bass: 10, bassF: 220 });
    play(d, pick(LOW), { t: T + 0.003, vol: 0.55 * k, rate: 0.7, lp: 900 });
    if (!ok) crack(d, { t: T, vol: 0.85 * k, f: 2600, dur: 0.009, body: 1500, bodyVol: 0.55 * k, bodyQ: 1.6 });
    thump(d, { t: T, vol: 0.95 * k, f: 95, f2: 36, dur: 0.26 });
    nz(d, { t: T, dur: 0.12, vol: 0.35 * k, type: 'lowpass', f: 380, q: 0.8, atk: 0.002 });       // 空氣被打爆的「轟」
    nz(d, { t: T + 0.01, dur: 0.34, vol: 0.06 * k, f: 4200, f2: 1600, q: 3, atk: 0.03 });
  },
  // 跳殺：比殺球更重更長
  jumpSmash(d, k) {
    const T = 0.08;
    realSwish(d, { t: T - 0.01, vol: 1.0 * k, rate: 0.78, synth: { dur: 0.12, vol: 0.2 * k, f: 700, f2: 3600, q: 1.4 } });
    snap(d, { t: T, vol: 1.0 * k, rate: 0.9 });
    const ok = play(d, pick(BRIGHT), { t: T, vol: 1.0 * k, rate: 0.78, bass: 12 });
    play(d, pick(MID), { t: T + 0.002, vol: 0.85 * k, rate: 0.66, bass: 12, bassF: 220 });
    play(d, pick(LOW), { t: T + 0.004, vol: 0.7 * k, rate: 0.66, lp: 900 });
    if (!ok) crack(d, { t: T, vol: 1.0 * k, f: 2300, dur: 0.011, body: 1300, bodyVol: 0.7 * k, bodyQ: 1.3 });
    thump(d, { t: T, vol: 1.1 * k, f: 85, f2: 30, dur: 0.34 });
    nz(d, { t: T, dur: 0.16, vol: 0.45 * k, type: 'lowpass', f: 340, q: 0.8, atk: 0.002 });
    nz(d, { t: T + 0.01, dur: 0.42, vol: 0.08 * k, f: 4600, f2: 1400, q: 3, atk: 0.03 });
  },
  // 點殺：手腕一抖，乾脆的「嗒！」
  halfSmash(d, k) {
    const T = 0.03;
    realSwish(d, { t: T, vol: 0.35 * k, rate: 1.25, synth: { dur: 0.05, vol: 0.07 * k, f: 1400, f2: 3000, q: 2 } });
    snap(d, { t: T, vol: 0.8 * k, rate: 1.1 });
    if (!play(d, pick(BRIGHT), { t: T, vol: 0.6 * k, rate: 0.95, bass: 4 }))
      crack(d, { t: T, vol: 0.6 * k, f: 3000, dur: 0.007, body: 1900, bodyVol: 0.4 * k, bodyQ: 2.2 });
    thump(d, { t: T, vol: 0.35 * k, f: 130, f2: 60, dur: 0.1 });
  },
  // 高遠球：清脆的「啪」＋飽滿的「砰～」
  clear(d, k) {
    const T = 0.07;
    realSwish(d, { t: T - 0.005, vol: 0.55 * k, rate: 0.95, synth: { dur: 0.13, vol: 0.11 * k, f: 500, f2: 1800, q: 1.1 } });
    snap(d, { t: T, vol: 0.7 * k });
    if (!play(d, pick(MID), { t: T, vol: 0.7 * k, rate: 0.95, hp: 250 }))
      crack(d, { t: T, vol: 0.45 * k, f: 1800, dur: 0.012, body: 950, bodyVol: 0.45 * k, bodyQ: 3.5 });
    ring(d, { t: T, f: 2400, vol: 0.06 * k, dur: 0.12, q: 18 });
  },
  // 挑球：下手撈，「啪」＋低一點的「啵」
  lift(d, k) {
    const T = 0.06;
    realSwish(d, { t: T - 0.005, vol: 0.4 * k, rate: 0.85, synth: { dur: 0.12, vol: 0.09 * k, f: 350, f2: 1300, q: 1 } });
    snap(d, { t: T, vol: 0.55 * k, rate: 1.0 });
    if (!play(d, pick(['hit7', 'hit1']), { t: T, vol: 0.6 * k, rate: 0.92, hp: 200 }))
      crack(d, { t: T, vol: 0.32 * k, f: 1500, dur: 0.012, body: 720, bodyVol: 0.42 * k, bodyQ: 4 });
  },
  // 平抽：短而清脆的「答」
  drive(d, k) {
    const T = 0.035;
    realSwish(d, { t: T, vol: 0.3 * k, rate: 1.3, synth: { dur: 0.06, vol: 0.08 * k, f: 1100, f2: 2200, q: 1.8 } });
    snap(d, { t: T, vol: 0.75 * k, rate: 1.12 });
    if (!play(d, pick(['hit5', 'hit3']), { t: T, vol: 0.5 * k, rate: 1.1, hp: 400 }))
      crack(d, { t: T, vol: 0.55 * k, f: 2400, dur: 0.008, body: 1650, bodyVol: 0.5 * k, bodyQ: 3 });
  },
  // 吊球：切球的「唰」＋輕輕的「嗒」
  drop(d, k) {
    const T = 0.05;
    realSwish(d, { t: T - 0.01, vol: 0.35 * k, rate: 1.05, synth: { dur: 0.1, vol: 0.06 * k, f: 700, f2: 1900, q: 1.2 } });
    nz(d, { t: T - 0.005, dur: 0.05, vol: 0.1 * k, type: 'highpass', f: 3800, f2: 2200, q: 0.8, atk: 0.003 });
    snap(d, { t: T, vol: 0.28 * k, rate: 1.15 });
    play(d, pick(MID), { t: T, vol: 0.18 * k, rate: 1.1, lp: 3000 });
  },
  // 擋網：拍子不動，悶悶的「嘟」
  block(d, k) {
    if (!play(d, pick(LOW), { vol: 0.35 * k, rate: 1.05, lp: 1600 }))
      crack(d, { vol: 0.08 * k, f: 1800, dur: 0.006, body: 850, bodyVol: 0.18 * k, bodyQ: 5 });
    snap(d, { vol: 0.12 * k, rate: 1.1 });
  },
  // 放網：很小的「滴」
  net(d, k) {
    snap(d, { vol: 0.2 * k, rate: 1.3 });
  },
  // 發高遠球：下手大揮「呼—啪」
  serveHigh(d, k) {
    const T = 0.09;
    realSwish(d, { t: T - 0.01, vol: 0.5 * k, rate: 0.85, synth: { dur: 0.16, vol: 0.1 * k, f: 300, f2: 1500, q: 1 } });
    snap(d, { t: T, vol: 0.6 * k });
    if (!play(d, pick(['hit7', 'hit1']), { t: T, vol: 0.6 * k, rate: 0.95, hp: 200 }))
      crack(d, { t: T, vol: 0.38 * k, f: 1700, dur: 0.012, body: 800, bodyVol: 0.45 * k, bodyQ: 3.5 });
  },
  // 發短球：反手輕推「得」
  serveShort(d, k) {
    snap(d, { vol: 0.22 * k, rate: 1.2 });
  },
};

function hit({ type = 'clear', quality = 'good', x = 0, z = 4, speed = 25 }) {
  const pl = place(x, z);
  const late = quality === 'late' || quality === 'early', perfect = quality === 'perfect';
  // 打得不好：聲音悶（濾掉高頻）；打得好：亮一點、大聲一點
  const big = type === 'smash' || type === 'jumpSmash';
  let d = out(pl.pan, pl.rev + (big ? 0.15 : 0), pl.vol);
  if (late) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1700; lp.Q.value = 0.7;
    lp.connect(d); d = lp;
  }
  const k = (perfect ? 1.15 : late ? 0.8 : 1) * (0.85 + Math.min(1, speed / 60) * 0.3);
  (RECIPES[type] || RECIPES.clear)(d, k);
  if (late && type !== 'net' && type !== 'serveShort') knock(d, { t: 0.03, vol: 0.18 });
  // 完美擊球：一點點清脆的甜區聲
  if (perfect && !['net', 'block', 'serveShort', 'drop'].includes(type)) {
    const t = type === 'smash' ? 0.06 : type === 'jumpSmash' ? 0.08 : 0.04;
    osc(d, { t, dur: 0.1, vol: 0.03, type: 'sine', f: 3800, f2: 4100 });
  }
}

// ---------- 球員 ----------
function step({ x = 0, z = 4, sprint = false, hard = false }) {
  const pl = place(x, z);
  const d = out(pl.pan, 0.12, pl.vol * (sprint ? 1 : 0.7));
  // 球鞋踩地：低頻悶響 + 一點點摩擦
  nz(d, { dur: 0.05, vol: hard ? 0.22 : 0.13, type: 'lowpass', f: rnd(180, 260), q: 0.8, atk: 0.002 });
  nz(d, { dur: 0.025, vol: 0.03, f: rnd(2500, 3500), q: 2, atk: 0.001 });
}

// 球鞋和地板摩擦的「啾」：急停、轉向時
function squeak({ x = 0, z = 4, amount = 1 }) {
  const pl = place(x, z);
  const d = out(pl.pan, 0.2, pl.vol * Math.min(1, amount));
  // 只用音高乾淨的那幾聲，小聲、只播最響的一小段（原本太大聲又太亂）
  const name = pick(['squeak1', 'squeak3', 'squeak6', 'squeak7']);
  if (play(d, name, { t: 0.02, vol: 0.13, rate: rnd(0.95, 1.06), hp: 1500, lp: 5000, dur: 0.16 })) return;
  const f = rnd(2300, 3400), dur = rnd(0.07, 0.15);
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(f, t0);
  o.frequency.linearRampToValueAtTime(f * rnd(1.05, 1.18), t0 + dur * 0.5);
  o.frequency.linearRampToValueAtTime(f * rnd(0.85, 0.95), t0 + dur);
  // 抖動（摩擦的顆粒感）
  const lfo = ctx.createOscillator(); lfo.frequency.value = rnd(55, 85);
  const lg = ctx.createGain(); lg.gain.value = f * 0.04; lfo.connect(lg).connect(o.frequency);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.07, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(bp).connect(g).connect(d);
  o.start(t0); lfo.start(t0); o.stop(t0 + dur + 0.02); lfo.stop(t0 + dur + 0.02);
}

// ---------- 對外：比賽音效 ----------
export function sfx(kind, settings, o = {}) {
  if (!settings?.sound || !init()) return;
  if (typeof o === 'number') o = { power: o };
  try {
    switch (kind) {
      case 'hit': hit(o); break;
      case 'swing': {     // 揮空
        const pl = place(o.x, o.z); const d = out(pl.pan, 0.15, pl.vol);
        realSwish(d, { t: 0.04, vol: 0.5, synth: { dur: 0.2, vol: 0.08, f: 600, f2: 2200, q: 1.3 } });
        break;
      }
      case 'step': step(o); break;
      case 'squeak': squeak(o); break;
      case 'jump': {
        const pl = place(o.x, o.z); const d = out(pl.pan, 0.15, pl.vol);
        nz(d, { dur: 0.06, vol: 0.16, type: 'lowpass', f: 300, atk: 0.002 });
        if (Math.random() < 0.6) squeak({ ...o, amount: 0.7 });
        break;
      }
      case 'jumpLand': {
        const pl = place(o.x, o.z); const d = out(pl.pan, 0.2, pl.vol);
        nz(d, { dur: 0.09, vol: 0.3, type: 'lowpass', f: 220, atk: 0.002 });
        osc(d, { dur: 0.08, vol: 0.12, f: 90, f2: 55 });
        break;
      }
      case 'dive': {
        const pl = place(o.x, o.z); const d = out(pl.pan, 0.25, pl.vol);
        nz(d, { dur: 0.45, vol: 0.14, f: 1500, f2: 500, q: 0.9, atk: 0.02 });                 // 滑地
        nz(d, { t: 0.08, dur: 0.14, vol: 0.32, type: 'lowpass', f: 200, atk: 0.003 });        // 身體著地
        osc(d, { t: 0.08, dur: 0.12, vol: 0.14, f: 80, f2: 50 });
        break;
      }
      case 'net': {
        const pl = place(o.x, 0); const d = out(pl.pan, 0.3, 1);
        nz(d, { dur: 0.32, vol: 0.22, f: 650, q: 1.6, atk: 0.003 });                          // 網子晃動
        for (let i = 0; i < 4; i++) nz(d, { t: i * 0.045, dur: 0.05, vol: 0.06 / (i + 1), f: 1800, q: 3 });
        osc(d, { dur: 0.1, vol: 0.08, f: 140, f2: 90 });
        break;
      }
      case 'land': {     // 球掉地上：羽毛球很輕，只有小小的「嗒」
        const pl = place(o.x, o.z); const d = out(pl.pan, 0.25, pl.vol);
        nz(d, { dur: 0.03, vol: 0.12, f: 2400, q: 1.5, atk: 0.001 });
        nz(d, { dur: 0.05, vol: 0.08, type: 'lowpass', f: 400, atk: 0.002 });
        break;
      }
      case 'point': {    // 你得分：清亮的提示音＋觀眾歡呼
        const d = out(0, 0.3, 1);
        osc(d, { dur: 0.14, vol: 0.09, type: 'triangle', f: 784 });
        osc(d, { t: 0.09, dur: 0.18, vol: 0.09, type: 'triangle', f: 1047 });
        osc(d, { t: 0.18, dur: 0.35, vol: 0.08, type: 'triangle', f: 1568 });
        break;
      }
      case 'lose': {     // 對手得分：低一點的提示音，觀眾還是會拍手（中立觀眾）
        const d = out(0, 0.3, 1);
        osc(d, { dur: 0.18, vol: 0.08, type: 'triangle', f: 523, f2: 494 });
        osc(d, { t: 0.14, dur: 0.32, vol: 0.07, type: 'triangle', f: 392, f2: 370 });
        break;
      }
      case 'ooh': case 'aww': break;   // 已拿掉觀眾聲
    }
  } catch (e) { if (window.__sfxDebug) console.error(e); }
}

// 觀眾環境聲：level 0..1（選單小聲、比賽中、長來回越來越熱烈）
export function crowdAmbience() { /* 觀眾聲已拿掉 */ }

export function setVolume(settings) {
  volume = Math.max(0, Math.min(1, (settings?.volume ?? 50) / 100));
  enabled = !!settings?.sound;
  if (master) master.gain.setTargetAtTime(enabled ? volume : 0, ctx.currentTime, 0.05);
}

// ---------- 介面音效 ----------
export function uiSound(kind, settings) {
  if (!settings?.sound || !init()) return;
  try {
    const d = out(0, 0.12, 1);
    switch (kind) {
      case 'hover':    // 輕輕的「滴」
        osc(d, { dur: 0.045, vol: 0.025, f: 1900, f2: 2100 });
        break;
      case 'select':   // 按鈕「啵」
        osc(d, { dur: 0.07, vol: 0.12, f: 520, f2: 880, atk: 0.002 });
        nz(d, { dur: 0.015, vol: 0.05, f: 3000, q: 1, atk: 0.001 });
        break;
      case 'toggle':
        osc(d, { dur: 0.05, vol: 0.09, type: 'triangle', f: 880, f2: 1320 });
        break;
      case 'open':     // 視窗打開：往上的「咻」＋輕音
        nz(d, { dur: 0.18, vol: 0.07, f: 600, f2: 2400, q: 1.2, atk: 0.04 });
        osc(d, { t: 0.04, dur: 0.12, vol: 0.06, type: 'triangle', f: 660, f2: 990 });
        break;
      case 'close':    // 關閉：往下的「咻」
        nz(d, { dur: 0.16, vol: 0.06, f: 2200, f2: 600, q: 1.2, atk: 0.02 });
        osc(d, { dur: 0.1, vol: 0.05, type: 'triangle', f: 880, f2: 560 });
        break;
      case 'start': {  // 開始比賽：明亮的上行和弦＋哨音
        [523, 659, 784, 1047].forEach((f, i) => osc(d, { t: i * 0.07, dur: 0.35 - i * 0.03, vol: 0.07, type: 'triangle', f }));
        osc(d, { t: 0.3, dur: 0.5, vol: 0.05, type: 'sine', f: 2093 });
        const w = out(0, 0.4, 1);                                  // 裁判哨
        osc(w, { t: 0.32, dur: 0.35, vol: 0.06, type: 'sine', f: 2800, f2: 2750 });
        break;
      }
    }
  } catch (e) { if (window.__sfxDebug) console.error(e); }
}

// 第一次點擊／按鍵時解鎖音訊（瀏覽器規定要有使用者操作）
export function unlockAudio(settings) {
  const go = () => {
    if (settings?.sound) { init(); setVolume(settings); }
    window.removeEventListener('pointerdown', go, true);
    window.removeEventListener('keydown', go, true);
  };
  window.addEventListener('pointerdown', go, true);
  window.addEventListener('keydown', go, true);
}
