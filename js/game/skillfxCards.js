// 100 張技能卡各自的特效配方（引擎在 skillfx.js）
// e.t 亮起多久、e.h 擊球觸發進度 0–1（沒觸發是 -1）、e.s 狀態（1 生效、-1 代價或未解鎖）、e.n 層數、e.spd 移動速度
// 原則：每張卡一個主要造型，配角色輪廓光；集中在腳邊和身側，不擋住球

const { sin, cos, abs, min, max, floor, PI } = Math;
const TAU = PI * 2;
const rnd = (i) => { const v = sin(i * 127.1 + 11.7) * 43758.5453; return v - floor(v); };
const fr = (v) => v - floor(v);
const cl = (v) => min(1, max(0, v));
const bell = (p) => min(1, 1.6 * sin(PI * cl(p)));
const ease = (p) => 1 - (1 - cl(p)) ** 3;
const loop = (n, f) => { for (let i = 0; i < n; i++) f(i, i / n); };

export const COLORS = {
  shackles: '#a855f7', shine: '#ffd34d', gale: '#3be0c4', cannon: '#ff5a36', pinpoint: '#2df0a0', berserk: '#ff1f4b', rhythm: '#7c7bff', dash: '#25b4ff', revive: '#2fe38c', hammer: '#ffa51f',
  focus: '#8f9bff', surge: '#ff4f8b', aegis: '#9ec5ff', momentum: '#ffe14d', mastery: '#c25bff', swallow: '#5cc8ff', netlord: '#22f0d0', charge: '#ffc61a', blaze: '#ff7a14', bastion: '#d99a4e',
  hawkeye: '#ffb01f', dawn: '#ff9d5c', vampire: '#e0143c', skywalker: '#8fdcff', phoenix: '#ff6a13', gambler: '#ffcf33', mirror: '#c9dcff', acrobat: '#2fd6ff', baseline: '#ff9b21', clutch: '#ffd400',
  assassin: '#ff2e5e', chrono: '#3fb6ff', gravity: '#8b3dff', blink: '#1fe5ff', overclock: '#b6ff2e', mirage: '#ff6fd0', thunder: '#ffe83b', sacrifice: '#d3122b', vortex: '#7a4dff', zen: '#4ff0dc',
  ace: '#ffd23f', marathon: '#4fe39a', sniper: '#18d3f5', phantom: '#9a7bff', streak: '#ffdf2e', vengeance: '#ff2447', sideline: '#a6f02b', anchor: '#4d94ff', titan: '#e8b13a', feather: '#bfe6ff',
  breaker: '#ff8330', executioner: '#ff1d45', counter: '#1fe08f', combo: '#ffc922', duelist: '#ffb43b', meteor: '#ff8a1f', windwalk: '#46f0cf', magnet: '#ff4f9e', frost: '#8fdcff', inferno: '#ff4312',
  pulse: '#45f0a5', shadow: '#6a1fd0', lockon: '#c0ff2e', shatter: '#ff9147', eclipse: '#ff9a1a', encore: '#ffe26a', tempest: '#6fa8ff', sanctuary: '#ffe89a', roulette: '#ff3f55', overdrive: '#1fa2ff',
  tide: '#21b8f5', pendulum: '#ff9a3c', ember: '#ff6a26', laststand: '#f1f5ff', fulldraw: '#ffe03a', reader: '#ffa35c', variation: '#e98bff', rampart: '#ffc04d', lure: '#6bf08c', anvil: '#ff8080',
  silk: '#ff9fd2', slowburn: '#ffc94d', minimal: '#ffffff', resonance: '#36f0cd', cycle: '#b8f52e', silence: '#c07bff', cleanse: '#b5f7ff', echo: '#6ff5de', thorns: '#7fd61f', crescendo: '#ff6f95',
  libra: '#ffdc73', overdraw: '#f4ff4d', frenzy: '#4d9dff', ascend: '#cfeaff', slipstream: '#7ff5cf', mark: '#ff7a2b', foresight: '#7cecff', reversal: '#4fe07a', breather: '#b9f56b', finale: '#ffcf52',
};

// ---------- 共用筆法 ----------
// 主動技能開啟的一瞬間：貼地衝擊波＋向上的光痕（每張卡再接自己的造型）
const open = (e, c, r = 2.6) => {
  if (e.t > 0.55 || e.s < 0) return;
  const p = e.t / 0.55;
  e.g('ring', 0, 0, 0.5 + ease(p) * r, (1 - p) * 0.9, c, { A: 0.05 * (1 - p) });
  loop(8, (i, q) => { const a = q * TAU + rnd(i), y = ease(p) * (0.9 + rnd(i + 3)); e.d('streak', cos(a) * 0.5, y, sin(a) * 0.5, 0, 1, 0, 0.7, 0.1, 1 - p, c); });
  e.q('flare', 0, 1.05, -0.1, 2.4 * (1 - p * 0.4), (1 - p) ** 2, c);
};
// 繞身的彗星光帶：頭在 a、往後拖 len 弧度
const orbit = (e, a, R, y, len, w, c, o = {}) => {
  const f = typeof y === 'function' ? y : () => y;
  e.rib(o.n || 18, (q) => { const b = a - (1 - q) * len; return [sin(b) * R, f(q, b), cos(b) * R]; }, w, o.a ?? 1, c, o);
  if (o.head !== 0) e.q('orb', sin(a) * R, f(1, a), cos(a) * R, w * (o.head || 2.6), o.a ?? 1, c);
};
const rise = (e, n, R, h, c, { sp = 1, len = 0.4, w = 0.05, seed = 0, a = 1 } = {}) => loop(n, (i, q) => {
  const p = fr(e.t * sp + rnd(i + seed)), b = q * TAU + rnd(i + seed + 9) * 2, r = R * (0.65 + rnd(i + seed + 4) * 0.5);
  e.d('streak', cos(b) * r, p * h, sin(b) * r, 0, 1, 0, len, w, bell(p) * a, c);
});
const motes = (e, n, R, h, c, { sp = 0.5, s = 0.1, seed = 0 } = {}) => loop(n, (i, q) => {
  const p = fr(e.t * sp + rnd(i + seed)), b = q * TAU + e.t * 0.5 + rnd(i + seed);
  e.q('orb', cos(b) * R * (0.7 + rnd(i + seed + 2) * 0.5), p * h, sin(b) * R * (0.7 + rnd(i + seed + 2) * 0.5), s * (1.2 - p * 0.6), bell(p), c);
});
const halo = (e, c, k = 0.5, s = 2.3) => e.q('orb', 0, 1.0, -0.05, s, k * 0.34, c, { A: 1 });
const sparks = (e, x, y, z, p, n, c, { r = 0.9, seed = 0, w = 0.06, g = 0.7 } = {}) => loop(n, (i, q) => {
  const a = q * TAU + rnd(i + seed), u = (rnd(i + seed + 5) - 0.3) * 1.3, d = ease(p) * r * (0.5 + rnd(i + seed + 8) * 0.7), dy = u - p * g * 2;
  e.d('streak', x + cos(a) * d, y + u * d - p * p * g, z + sin(a) * d, cos(a), dy, sin(a), 0.3 * (1 - p * 0.5), w, 1 - p, c);
});
// 閃電：兩點之間抖動的光帶，每 1/14 秒換一次形狀
const zap = (e, a, b, amp, w, c, seed = 0, alpha = 1) => {
  const s = floor(e.t * 14) * 7 + seed;
  e.rib(9, (q) => { const k = sin(q * PI) * amp, i = Math.round(q * 8); return [a[0] + (b[0] - a[0]) * q + (rnd(s + i) - 0.5) * k, a[1] + (b[1] - a[1]) * q + (rnd(s + i + 20) - 0.5) * k, a[2] + (b[2] - a[2]) * q + (rnd(s + i + 40) - 0.5) * k]; }, w, alpha, c, { taper: 0 });
};
// 一對光翼：每片羽毛是一條彎曲的光帶
const wings = (e, n, span, c, c2, flap, y = 1.32) => loop(2, (sd) => {
  const m = sd ? 1 : -1;
  loop(n, (i, q) => {
    const L = span * (1 - q * 0.52), up = 0.95 - q * 1.35 + flap * (1 - q * 0.5);
    e.rib(9, (t) => { const u = 1 - t; return [m * (0.08 + u * L * cos(up * 0.75)), y + u * L * sin(up) - u * u * 0.3 * (1 + q), -0.2 - u * 0.25]; }, 0.3 - q * 0.1, 0.95, i % 2 ? c2 : c, { taper: 2, style: 1 });
  });
});
const fires = (e, n, R, s, c, c2, seed = 0, y = 0) => loop(n, (i, q) => { const a = q * TAU + seed, k = 0.8 + 0.2 * sin(e.t * 7 + i * 2.3); e.q('flame', sin(a) * R, y + s * 0.42 * k, cos(a) * R, s * 0.72, 0.95, i % 2 ? c : c2, { h: s * k, A: i * 3.1 + seed }); });
const chain = (e, n, f, s, c, g) => loop(n, (i) => { const [a, r, y, sl] = f(i / n, i); e.solid('link', sin(a) * r, y, cos(a) * r, s, (i % 2) * PI / 2, -a, sl, c, g); });

export const RECIPES = {
  // 未解鎖：腳踝拖著暗鐵鍊；解放：兩條發光鎖鍊由外收緊、纏繞全身
  shackles(e) {
    if (e.s < 0) { chain(e, 11, (q) => [q * TAU + e.t * 0.2, 0.42, 0.1 + 0.03 * sin(q * TAU * 3), 0], 0.25, '#6f6886', e.n * 0.6); if (e.n > 0.5) e.g('ring', 0, 0, 1.1, (e.n - 0.5) * 0.9, e.c, { A: 0.02 }); return; }
    const o = 1 - ease(e.t / 0.7);
    e.glow(e.c, 0.9); halo(e, e.c, 0.9);
    loop(2, (k) => {
      const F = (q) => q * TAU * 1.45 + k * PI + e.t * 0.75, col = k ? '#ffb340' : '#b06bff';
      chain(e, 14, (q) => [F(q), 0.47 + o * 1.2, 0.12 + q * 1.5, 0.34], 0.27, col, 0.75);
      e.rib(30, (q) => [sin(F(q)) * (0.47 + o * 1.2), 0.12 + q * 1.5, cos(F(q)) * (0.47 + o * 1.2)], 0.2, 0.5, col, { taper: 2 });
    });
    if (e.t < 0.7) { e.g('ring', 0, 0, 0.6 + ease(e.t / 0.7) * 2.8, 1 - e.t / 0.7, e.c, { A: 0.04 }); sparks(e, 0, 0.9, 0, e.t / 0.7, 14, '#ffd08a', { r: 1.5 }); }
  },
  shine(e) {
    open(e, e.c); e.glow(e.c, 1); halo(e, e.c, 1.2);
    loop(2, (i) => orbit(e, e.t * 3.4 + i * PI, 0.62, (q, b) => 1.0 + sin(b * 2 + i) * 0.4, 1.9, 0.07, i ? '#ffffff' : e.c));
    loop(5, (i) => { const c = e.t * 1.3 + i / 5, p = fr(c), s = floor(c) * 5 + i, a = rnd(s) * TAU; e.q('flare', cos(a) * 0.65, 0.3 + rnd(s + 3) * 1.5, sin(a) * 0.65, 0.75 * bell(p), bell(p), i % 2 ? '#7fe8ff' : e.c, { rot: p }); });
  },
  gale(e) {
    const a = cl((e.spd - 1.4) / 2.2); if (a <= 0) return;
    e.shell('wind', 0.02, 0.42, 0.62, 1.35, a * 0.85, e.c, 5, 2.4, e.t * 2);
    loop(3, (i) => e.rib(14, (q) => { const u = 1 - q; return [-e.mx * u * 1.5 + sin(u * 5 + e.t * 8 + i * 2) * 0.16, 0.35 + i * 0.45, -e.mz * u * 1.5 + cos(u * 5 + e.t * 8 + i) * 0.12]; }, 0.09, a * 0.8, i === 1 ? '#ffffff' : e.c));
  },
  cannon(e) {
    if (e.h < 0 || !e.hard) return; const p = e.h, [x, y, z] = e.hp;
    e.racket(e.c, 0.42); e.v('ring', x, y, z + 0.2 + p * 1.1, 0.4 + ease(p) * 1.5, (1 - p), e.c, { A: 0.08 * (1 - p) }); e.v('ring', x, y, z + 0.1 + p * 0.5, 0.3 + ease(p) * 0.9, (1 - p) * 0.8, '#ffd9a0', { A: 0.04 });
    e.q('flare', x, y, z, 2.2 * (1 - p), (1 - p) ** 2, '#ffb05c'); sparks(e, x, y, z, p, 10, '#ffb05c', { r: 1.1 });
    loop(4, (i, q) => e.q('smoke', x + cos(q * TAU) * p * 0.5, y + sin(q * TAU) * p * 0.4, z, 0.6 + p * 0.5, (1 - p) * 0.8, '#8d8390', { A: 0.1 + p * 0.55, B: i * 4 }));
  },
  pinpoint(e) {
    if (e.h < 0) return; const p = e.h, [x, y, z] = e.hp;
    e.d('streak', x, y, z + 0.6 + p * 3.2, 0, 0.03, 1, 2.4, 0.09, 1 - p * p, e.c);
    loop(3, (i) => { const q = cl(p * 1.5 - i * 0.2); e.v('ring', x, y, z + 0.4 + i * 0.6, 0.65 - i * 0.18 - q * 0.12, bell(q), e.c, { A: 0.008 }); }); e.q('flare', x, y, z, 1.0 * (1 - p), 1 - p, '#ffffff');
  },
  berserk(e) {
    const k = min(1, 0.45 + e.n * 0.14); e.glow(e.c, k);
    e.shell('fire', 0.0, 0.4, 0.5, 0.9 + e.n * 0.18, k, e.c, 9); halo(e, e.c, k); motes(e, 5, 0.5, 2.0, '#ff7a8f', { sp: 0.8, s: 0.09 });
  },
  rhythm(e) {
    const n = min(6, e.n), beat = fr(e.t * 2.2);
    e.g('ring', 0, 0, 0.9 + beat * 0.7, (1 - beat) * (0.4 + n * 0.1), e.c, { A: 0.02 });
    loop(2, (k) => e.rib(26, (q) => { const a = q * TAU * 0.85 + e.t * 1.3; return [sin(a) * 0.66, 0.98 + k * 0.1 + sin(q * 9 - e.t * 5) * 0.09, cos(a) * 0.66]; }, 0.025, 0.7, e.c, { taper: 2 }));
    loop(n, (i) => { const a = (i / 6) * TAU * 0.85 + e.t * 1.3 + 0.3; e.q('note', sin(a) * 0.66, 1.08 + sin((i / 6) * 9 - e.t * 5) * 0.09, cos(a) * 0.66, 0.34, 1, i % 2 ? '#ff8bd8' : '#a9a8ff'); });
  },
  dash(e) {
    open(e, e.c, 1.8); e.glow(e.c, 0.8); const m = max(0.4, cl(e.spd / 3));
    loop(7, (i, q) => { const p = fr(e.t * 2.6 + rnd(i)), a = q * TAU; e.d('streak', cos(a) * 0.45 - e.mx * p, 0.25 + rnd(i + 3) * 1.4, sin(a) * 0.35 - e.mz * p, e.mx || 0, 0, e.mz || 1, 1.0, 0.06, bell(p) * m, i % 3 ? e.c : '#ffffff'); });
    loop(3, (i) => { const p = fr(e.t * 2 + i / 3); e.g('ring', -e.mx * p * 0.9, -e.mz * p * 0.9, 0.55, bell(p) * 0.8, e.c, { A: 0.03 }); });
  },
  revive(e) {
    open(e, e.c); e.glow(e.c, 0.8); e.g('rune', 0, 0, 1.9, 0.95, e.c, { A: 6, B: 2, C: ease(e.t / 0.6), rot: e.t * 0.3 });
    loop(2, (i) => orbit(e, e.t * 2 + i * PI, 0.55, (q) => 0.1 + fr(e.t * 0.45 + i / 2) * 1.6 + q * 0.3, 2.4, 0.08, i ? '#d9ffe9' : e.c, { a: bell(fr(e.t * 0.45 + i / 2)) }));
    loop(5, (i) => { const p = fr(e.t * 0.5 + rnd(i)), a = i * 1.3 + e.t; e.q('leaf', cos(a) * 0.6, 0.1 + p * 1.6, sin(a) * 0.6, 0.19, bell(p), '#6bff9f', { A: 0.42, rot: a * 2 }); });
  },
  hammer(e) {
    open(e, e.c); e.glow(e.c, 0.6); e.racket(e.c, 0.4);
    const d = ease(e.t / 0.4), sw = e.h >= 0 ? bell(e.h * 1.3) : 0;
    e.solid('hammer', 0.72, 1.75 + (1 - d) * 1.2 + sin(e.t * 2) * 0.05, -0.1, 0.52, -sw * 1.7 - 0.15, 0.5, -0.35, '#f0a030', 0.45); e.q('orb', 0.74, 1.95, -0.1, 0.8, 0.35, e.c, { A: 1 });
    if (e.h >= 0) { e.g('rune', 0, 0.5, 1.0 + ease(e.h) * 1.4, 1 - e.h, '#ffc76b', { A: 3, B: 6 }); sparks(e, 0, 0.1, 0.5, e.h, 10, '#ffd38a', { r: 1.2 }); }
  },
  focus(e) {
    open(e, e.c, 1.6); e.glow(e.c, 0.6);
    loop(3, (i) => { const p = fr(e.t * 0.6 + i / 3); e.q('ring', 0, 1.02, 0, 2.5 * (1 - ease(p) * 0.82), p * 0.85 * cl((1 - p) * 8), e.c, { A: 0.006 + p * 0.015 }); });
    loop(10, (i, q) => { const p = fr(e.t * 0.9 + rnd(i)), a = q * TAU + i, r = 1.15 * (1 - p); e.d('streak', cos(a) * r, 1.02 + sin(a) * r, 0, -cos(a), -sin(a), 0, 0.28, 0.035, bell(p), '#dfe3ff'); });
  },
  surge(e) {
    if (e.s < 0) { e.glow('#5d6a8c', 0.4); loop(3, (i) => { const p = fr(e.t * 0.7 + i / 3); e.q('smoke', (i - 1) * 0.3, 1.5 - p * 0.9, 0, 0.55, bell(p) * 0.55, '#5d6a8c', { A: 0.25, B: i }); }); return; }
    open(e, e.c, 3); e.glow(e.c, 1); halo(e, e.c, 1.1); rise(e, 12, 0.6, 2.2, e.c, { sp: 1.7, len: 0.9, w: 0.08 }); rise(e, 6, 0.45, 2.3, '#ffe08a', { sp: 2.1, len: 0.6, seed: 30 });
    e.g('rune', 0, 0, 1.7, 0.95, e.c, { A: 5, B: 0, C: ease(e.t / 0.4), rot: e.t * 1.2 });
  },
  aegis(e) {
    if (e.h < 0) return; const p = e.h; e.glow(e.c, 1 - p);
    e.shell('hex', 0.0, 0.72 + ease(p) * 0.12, 0.62 + ease(p) * 0.12, 1.85, bell(p * 0.85 + 0.15), e.c, 14, 7); e.g('ring', 0, 0, 1.4 + ease(p) * 0.6, 1 - p, e.c, { A: 0.03 });
  },
  momentum(e) {
    const n = min(5, e.n); e.glow(e.c, 0.25 + n * 0.1);
    loop(2 + n, (i) => { const sd = i % 2 ? 1 : -1, p = fr(e.t * 0.8 + rnd(i)); e.rib(14, (q) => { const u = p * 1.5 - (1 - q) * 0.75; return [sd * (0.42 + rnd(i + 2) * 0.3 + sin(u * 3) * 0.12), 0.3 + rnd(i + 5) * 1.3 + u * 0.18, -1.2 + u * 1.9]; }, 0.075, bell(p) * 0.95, i % 3 ? e.c : '#ffffff'); });
  },
  mastery(e) {
    e.glow(e.c, 0.6); e.racket(e.c, 0.26);
    e.g('rune', 0, 0, 1.75, 0.95, e.c, { A: 8, B: 5, C: ease(e.t / 0.35), rot: e.t * 0.7 });
    if (e.h >= 0) { e.q('flare', ...e.hp, 1.8 * (1 - e.h), 1 - e.h, '#f0c9ff'); loop(2, (i) => e.q('ring', ...e.hp, 0.3 + ease(cl(e.h * 1.4 - i * 0.25)) * 1.0, bell(e.h * 1.4 - i * 0.25), e.c, { A: 0.01 })); }
  },
  swallow(e) {
    e.glow(e.c, 0.35);
    loop(2, (i) => {
      const a = e.t * 3 + i * PI, Y = (b) => 1.05 + sin(b * 0.7 + i * 2) * 0.45, fl = sin(e.t * 15 + i) * 0.4, x = sin(a) * 0.75, z = cos(a) * 0.75, y = Y(a), tx = cos(a), tz = -sin(a), c = i ? '#ffffff' : e.c;
      orbit(e, a, 0.75, (q, b) => Y(b), 1.7, 0.06, c, { head: 0 });
      loop(2, (s) => { const m = s ? 1 : -1; e.rib(6, (q) => { const u = 1 - q; return [x + sin(a) * m * u * 0.36 - tx * u * u * 0.3, y + u * (0.14 + fl * 0.35), z + cos(a) * m * u * 0.36 - tz * u * u * 0.3]; }, 0.24, 1, c); });
    });
  },
  // 站上網前：發光的網子從地面升起圍住身體，掃描光一圈圈往上
  netlord(e) {
    const o = ease(e.t / 0.5); e.glow(e.c, 0.6);
    e.shell('net', 0.02, 0.74, 0.62, 1.3 * o, 0.8, e.c, 16, 6, e.t * 0.35); e.g('rune', 0, 0, 1.75 * o, 0.9, e.c, { A: 8, B: 1, rot: -e.t * 0.35 });
    const h = fr(e.t * 0.45); orbit(e, e.t * 4, 0.7, h * 1.3, 2.4, 0.05, '#d9fff8', { a: bell(h) });
  },
  charge(e) {
    open(e, e.c, 1.6); const b = fr(e.t * 1.2); e.glow(e.c, 0.4 + b * 0.6);
    loop(14, (i, q) => { const p = fr(e.t * 1.2 + rnd(i) * 0.4), a = q * TAU + e.t * 0.6, r = 1.25 * (1 - p) + 0.08, y = 0.95 + (rnd(i + 7) - 0.5) * 1.9 * (1 - p); e.d('streak', cos(a) * r, y, sin(a) * r, -cos(a), (0.95 - y), -sin(a), 0.34, 0.07, p, i % 3 ? e.c : '#ffffff'); });
    e.q('orb', 0, 0.98, 0, 0.7 + b * 0.8, 0.75, e.c); e.g('ring', 0, 0, 2.0 * (1 - b) + 0.4, b * 0.8, e.c, { A: 0.03 });
  },
  blaze(e) {
    open(e, e.c); e.glow(e.c, 0.8); e.shell('fire', 0.0, 0.52, 0.62, 0.95, 1, '#ff6a00', 10); fires(e, 7, 0.55, 0.62, '#ff8a1a', '#ffc02e'); motes(e, 7, 0.6, 2.1, '#ffb347', { sp: 0.9, s: 0.08 }); e.g('pool', 0, 0, 1.8, 0.55, '#ff5a00', { A: 0.8 });
  },
  bastion(e) {
    open(e, e.c, 1.8); const o = ease(e.t / 0.6); e.glow(e.c, 0.5);
    loop(7, (i, q) => { const a = q * TAU + e.t * 0.45; e.solid('rock', cos(a) * 0.74, -0.35 + o * (0.65 + sin(e.t * 1.4 + i * 1.7) * 0.1 + (i % 2) * 0.35), sin(a) * 0.74, 0.3 + rnd(i) * 0.16, e.t * 0.4 + i, i, 0, i % 2 ? '#b98452' : '#94673f', 0.35); });
    e.g('rune', 0, 0, 2.0, 0.95, e.c, { A: 7, B: 6, C: o }); loop(4, (i, q) => e.q('smoke', cos(q * TAU) * 0.75, 0.15, sin(q * TAU) * 0.75, 0.75, 0.5, '#c2a27d', { A: 0.3, B: i * 3 }));
  },
  hawkeye(e) {
    open(e, e.c, 1.4); e.glow(e.c, 0.5); const b = fr(e.t * 0.4) > 0.94 ? 0.12 : 1;
    e.q('eye', 0, 2.2, 0, 0.62, 1, e.c, { A: b * ease(e.t / 0.3) }); e.q('orb', 0, 2.2, 0, 0.55, 0.4, e.c, { A: 1 });
    loop(2, (i) => { const x = sin(e.t * 1.4) * 0.5 + (i ? 0.12 : -0.12); e.rib(8, (q) => [x * (1 - q) * 2.2, 0.05, 2.9 * (1 - q) + 0.35], 0.07, 0.7, e.c, { taper: 0 }); });
  },
  dawn(e) {
    open(e, e.c); const o = ease(e.t / 1.0); e.glow('#ffb866', 0.8);
    e.v('orb', 0, 0.25 + o * 0.75, 0.55, 2.3, 0.85, '#ff7d3a', { A: 0.2 }); e.v('ring', 0, 0.25 + o * 0.75, 0.55, 1.75, 0.7, '#ffd27a', { A: 0.02 });
    loop(9, (i) => { const a = (i / 8 - 0.5) * PI * 1.05, L = 0.9 + 0.22 * sin(e.t * 2.4 + i * 1.9); e.rib(5, (q) => [sin(a) * (0.72 + (1 - q) * L), 0.25 + o * 0.75 + cos(a) * (0.72 + (1 - q) * L), 0.56], 0.13, 0.75 * o, i % 2 ? '#ffd27a' : '#ff9d5c'); }); motes(e, 5, 0.6, 1.8, '#ffe0a0');
  },
  vampire(e) {
    if (e.h < 0) return; const p = e.h; e.glow(e.c, bell(p));
    loop(4, (i) => { const u = cl(p * 1.5 - i * 0.09), F = (v) => { const k = 1 - v; return [e.foe[0] * k + sin(v * PI) * (i - 1.5) * 0.8, 1.05 + sin(v * PI) * (0.5 + rnd(i) * 0.6), e.foe[2] * k]; }; e.rib(16, (q) => F(max(0, u - (1 - q) * 0.4)), 0.12, bell(u * 0.92 + 0.04), i % 2 ? '#ff4a66' : e.c); const h = F(u); e.q('orb', ...h, 0.26, bell(u), '#ff6078'); });
    if (p > 0.6) e.q('orb', 0, 1.05, 0, 1.6, (1 - p) * 2, e.c, { A: 0.6 });
  },
  skywalker(e) {
    e.glow(e.c, 0.6); e.racket('#ffffff', 0.3); const p = min(1, e.t / 0.45);
    e.g('ring', 0, 0, 0.6 + ease(p) * 1.8, 1 - p, e.c, { A: 0.05 }); loop(5, (i, q) => e.q('smoke', cos(q * TAU) * 0.3, -0.06, sin(q * TAU) * 0.22, 0.62, 0.95, '#f2fbff', { A: 0.08, B: i * 5 }));
    loop(2, (i) => e.rib(10, (q) => [(i ? 0.16 : -0.16), -e.y * (1 - q), 0], 0.16, 0.7, e.c));
  },
  phoenix(e) {
    const o = ease(e.t / 0.45); e.glow(e.c, 1); halo(e, e.c, 1.2); wings(e, 7, 1.12 * o, '#ff6a13', '#ffd24a', sin(e.t * 5) * 0.16);
    fires(e, 5, 0.36, 0.5, '#ff7a1a', '#ffc53d'); motes(e, 8, 0.8, 2.2, '#ffb14a', { sp: 0.7, s: 0.09 });
    if (e.t < 0.7) { const p = e.t / 0.7; e.q('pillar', 0, 1.6, 0, 1.5, 1 - p, '#ff8a2b', { h: 3.4 }); e.g('ring', 0, 0, 0.6 + ease(p) * 3, 1 - p, e.c, { A: 0.06 }); }
  },
  gambler(e) {
    const bad = e.s < 0, jack = e.n > 1, c = bad ? '#7f89a8' : jack ? '#ffd23a' : '#7ff0a8', sp = max(0, 1 - e.t / 0.9), y = 1.95 + abs(sin(e.t * 7)) * sp * 0.4;
    e.solid('coin', 0.62, y, 0, 0.27, sp * 16, e.t * 1.6, 0, c, jack ? 0.8 : 0.35); e.q('orb', 0.62, y, 0, 0.7, 0.35, c, { A: 1 }); e.glow(c, jack ? 0.7 : 0.2);
    if (jack) { loop(6, (i) => { const p = fr(e.t * 0.7 + rnd(i)), a = i * 1.1; e.solid('coin', cos(a) * 0.65, 2.1 - p * 1.95, sin(a) * 0.5, 0.13 * bell(p), e.t * 6 + i, i, 0, '#ffcb2e', 0.6); }); } else if (!bad) e.q('ring', 0.62, y, 0, 0.62, 0.8, c, { A: 0.01, B: 0.7, C: e.t * 0.5 });
  },
  mirror(e) {
    e.glow(e.c, 0.6); loop(5, (i, q) => { const a = q * TAU + e.t * 0.7; e.solid('crystal', sin(a) * 0.78, 1.0 + sin(e.t * 1.5 + i) * 0.08, cos(a) * 0.78, [0.42, 0.62, 0.12], 0, -a, 0, i % 2 ? '#e6efff' : '#a9c4ff', 0.6); const g = max(0, sin(a * 2 + e.t * 2)) ** 8; if (g > 0.05) e.q('flare', sin(a) * 0.78, 1.15, cos(a) * 0.78, 0.8 * g, g, '#ffffff'); });
    e.g('ring', 0, 0, 1.75, 0.7, e.c, { A: 0.01 }); e.g('ring', 0, 0, 1.55, 0.5, e.c, { A: 0.005 });
  },
  acrobat(e) {
    e.glow(e.c, 0.5); e.shell('water', 0, 0.5, 0.7, 0.55, 0.85, e.c);
    loop(2, (i) => { const p = fr(e.t * 0.8 + i / 2), F = (u) => { const a = u * PI; return [(i ? 1 : -1) * cos(a) * 0.85, sin(a) * 1.25, i ? 0.35 : -0.35]; }; e.rib(16, (q) => F(max(0, p - (1 - q) * 0.45)), 0.17, bell(p), e.c, { style: 0 }); const h = F(p); loop(4, (k) => e.q('orb', h[0] + (rnd(k + i) - 0.5) * 0.3, h[1] + (rnd(k + 9) - 0.5) * 0.3, h[2], 0.12, bell(p), '#d8f8ff')); });
  },
  baseline(e) {
    e.glow(e.c, 0.45); loop(2, (i) => e.rib(12, (q) => [(q - 0.5) * 2.4, 0.04, -0.5 - i * 0.09], i ? 0.05 : 0.12, 1, i ? '#fff0c4' : e.c, { taper: 2 }));
    loop(9, (i) => { const p = fr(e.t * 0.9 + rnd(i)); e.d('streak', (i / 8 - 0.5) * 2.1, 0.05 + p * 0.75, -0.5, 0, 1, 0, 0.5, 0.09, bell(p), i % 2 ? e.c : '#ffd27a'); });
  },
  clutch(e) { const b = max(0, sin(e.t * 7.5)) ** 5; e.glow(e.c, 0.35 + b * 0.6); e.shell('ecg', 0.62, 0.62, 0.62, 0.85, 1, e.c, 2); e.q('orb', 0, 1.15, 0.05, 0.6 + b * 0.7, 0.35 + b * 0.4, '#ff6a3d', { A: 0.5 }); e.g('ring', 0, 0, 0.9 + fr(e.t * 1.19) * 1.1, 1 - fr(e.t * 1.19), e.c, { A: 0.02 }); },
  assassin(e) {
    e.glow(e.c, 0.4); e.racket(e.c, 0.28);
    loop(max(1, e.n), (i) => { const a = (i / 3) * TAU + e.t * 2.6; e.solid('sword', sin(a) * 0.66, 1.05, cos(a) * 0.66, 0.5, 0, -a, -PI / 2, '#ff6b8c', 0.8); orbit(e, a, 0.66, 1.05, 1.2, 0.09, e.c, { head: 0 }); });
  },
  chrono(e) {
    open(e, e.c, 3); e.glow(e.c, 0.7); const o = ease(e.t / 0.5); e.g('rune', 0, 0, 2.7 * o, 1, e.c, { A: 12, B: 4 }); e.shell('bands', 0, 1.1 * o, 0.9 * o, 1.9, 0.5, e.c, 3, 0.35);
    loop(8, (i, q) => { const a = q * TAU + e.t * 0.12; e.solid('cube', sin(a) * 1.05, 0.55 + rnd(i) * 0.9 + sin(e.t * 0.8 + i) * 0.04, cos(a) * 1.05, 0.07, i, e.t * 0.3 + i, 0, '#a8e2ff', 0.9); });
  },
  gravity(e) {
    open(e, e.c); e.glow(e.c, 0.7); e.q('eclipse', 0, 2.25, 0, 0.58, 1, e.c); loop(2, (i) => e.q('ring', 0, 2.25, 0, 0.72, 0.9, i ? '#d9b8ff' : e.c, { h: 0.2, A: 0.03, rot: 0.3, B: 0.7, C: e.t * 0.8 + i / 2 }));
    e.foes(() => { e.glow(e.c, 0.6); e.g('rune', 0, 0, 2.1, 0.95, e.c, { A: 3.0, B: 7 }); loop(10, (i, q) => { const p = fr(e.t * 1.5 + rnd(i)), a = q * TAU; e.d('streak', cos(a) * 0.62, 2.3 - p * 2.2, sin(a) * 0.62, 0, -1, 0, 0.6, 0.08, bell(p), i % 3 ? e.c : '#d9b8ff'); }); e.shell('bands', 0, 0.75, 0.75, 2, 0.5, e.c, 3, -0.9); });
  },
  blink(e) {
    const p = e.t / 0.6; e.glow(e.c, 0.8);
    if (p < 1) { e.q('pillar', 0, 1.7, 0, 1.2 * (1 - p), 1, e.c, { h: 3.6 }); loop(18, (i, q) => { const a = q * TAU, d = 0.15 + ease(p) * (0.6 + rnd(i)); e.solid('cube', cos(a) * d, 0.2 + rnd(i + 3) * 1.6, sin(a) * d, 0.12 * (1 - p), i + e.t * 5, i, 0, i % 3 ? e.c : '#ffffff', 1); }); e.g('ring', 0, 0, 0.4 + ease(p) * 2.2, 1 - p, e.c, { A: 0.04 }); }
    loop(9, (i, q) => { const u = fr(e.t * 0.8 + rnd(i)), a = q * TAU + floor(e.t * 0.8 + rnd(i)) * 2; e.solid('cube', cos(a) * 0.55, u * 1.8, sin(a) * 0.55, 0.075 * bell(u) * (fr(e.t * 8 + i * 0.37) < 0.7 ? 1 : 0), 0, 0, 0, '#7ff2ff', 1); });
    loop(2, (i) => { const y = fr(e.t * 0.9 + i / 2) * 1.8; e.shell('bands', y, 0.5, 0.5, 0.12, 0.8, e.c, 1, 0); });
  },
  overclock(e) {
    open(e, e.c); e.glow(e.c, 0.85);
    e.solid('gear', 0.62, 1.42, 0, 0.42, 0, -0.35, e.t * 3.4, '#8fc52a', 0.35); e.solid('gear', 0.6, 1.04, 0.02, 0.3, 0, -0.35, -e.t * 4.8 + 0.2, '#dff7a0', 0.35); e.solid('gear', -0.6, 1.2, 0, 0.36, 0, 0.35, -e.t * 4, '#a9db3c', 0.35);
    const c = floor(e.t * 7); if (fr(e.t * 7) < 0.6) zap(e, [0.6, 1.25, 0], [(rnd(c) - 0.5) * 1.4, 0.3 + rnd(c + 3) * 1.6, 0], 0.3, 0.06, '#e9ffb0', 3); sparks(e, 0.6, 1.24, 0, fr(e.t * 1.6), 6, '#f2ff9a', { r: 0.6, seed: floor(e.t * 1.6) });
  },
  mirage(e) {
    open(e, e.c); e.glow(e.c, 0.6); e.shell('mist', 0, 0.62, 0.8, 1.8, 0.6, '#c48bff', 5, 0.25);
    loop(5, (i, q) => { const a = q * TAU + e.t * 0.8, x = sin(a) * 0.82, z = cos(a) * 0.82, y = 1.0 + sin(e.t * 1.7 + i * 2) * 0.5, fl = 0.25 + 0.75 * abs(sin(e.t * 9 + i)), c = i % 2 ? '#ffb0ec' : e.c;
      loop(2, (s) => { const m = s ? 1 : -1; e.q('leaf', x + m * 0.085 * fl, y + 0.05, z, 0.24 * fl + 0.03, 1, c, { h: 0.27, A: 0.75, rot: -m * 0.75 }); e.q('leaf', x + m * 0.06 * fl, y - 0.07, z, 0.16 * fl + 0.02, 1, c, { h: 0.18, A: 0.75, rot: -m * 2.2 }); });
      orbit(e, a, 0.82, () => y, 0.7, 0.03, c, { head: 0, a: 0.6 }); });
  },
  thunder(e) {
    if (e.k > 0 && !e.fired) { open(e, e.c); e.glow(e.c, 0.6 + 0.4 * (fr(e.t * 9) < 0.4)); loop(4, (i) => { const s = floor(e.t * 8 + i * 0.25) * 5 + i, a = rnd(s) * TAU; if (fr(e.t * 8 + i * 0.25) < 0.7) zap(e, [cos(a) * 0.3, 0.25 + rnd(s + 1) * 1.4, sin(a) * 0.3], [cos(a + 1) * 0.75, 0.2 + rnd(s + 2) * 1.6, sin(a + 1) * 0.6], 0.35, 0.09, i % 2 ? e.c : '#fffbd0', i * 9); }); e.q('orb', ...e.hand, 0.8, 0.75, e.c); zap(e, e.hand, [0.1, 1.3, 0], 0.3, 0.08, e.c, 60); }
    if (e.h >= 0 && e.fired) { const p = e.h, [x, y, z] = e.hp; const v = p < 0.45 ? 1 : cl((0.75 - p) * 3.3); loop(3, (i) => zap(e, [x + (i - 1) * 0.5, y + 4.2, z], [x, y, z], 0.9, i === 1 ? 0.34 : 0.14, i === 1 ? '#fff6a8' : e.c, i * 17, v)); e.q('flare', x, y, z, 3.6 * (1 - p), 1 - p, e.c); e.g('rune', 0, 0.2, 2.6, 1 - p, e.c, { A: 5, B: 6, C: ease(p * 4) }); sparks(e, x, y, z, p, 14, e.c, { r: 1.7 }); e.racket(e.c, 0.45); }
  },
  sacrifice(e) {
    open(e, e.c); e.glow(e.c, 0.9); e.g('pool', 0, 0, 2.2, 0.75, '#4a0310'); e.g('rune', 0, 0, 2.05, 1, '#ff2a3f', { A: 5, B: 0, C: ease(e.t / 0.6), rot: e.t * 0.35 });
    loop(5, (i, q) => { const a = q * TAU + e.t * 0.35, p = fr(e.t * 0.5 + i * 0.3); e.rib(12, (u) => { const y = p * 1.7 - (1 - u) * 0.8; return [sin(a + y * 1.4) * (0.78 - y * 0.18), max(0.03, y), cos(a + y * 1.4) * (0.78 - y * 0.18)]; }, 0.11, bell(p), i % 2 ? '#ff3b4f' : '#a30d22'); });
  },
  vortex(e) {
    open(e, e.c); e.glow(e.c, 0.7); e.g('rune', 0, 0, 2.3, 1, e.c, { A: 4, B: 3, rot: -e.t * 3.2 }); e.shell('wind', 0, 0.85, 0.35, 0.9, 0.7, e.c, 6, -3, -e.t * 4);
    loop(5, (i) => { const p = fr(e.t * 0.75 + i / 5), F = (v) => { const k = (1 - v) ** 1.25; return [e.foe[0] * k + sin(v * 9 + i * 1.3) * 0.35 * k, 0.95 + cos(v * 9 + i) * 0.3 * k, e.foe[2] * k]; }; e.rib(16, (q) => F(max(0, p - (1 - q) * 0.22)), 0.1, bell(p), i % 2 ? '#c9b3ff' : e.c); });
  },
  zen(e) {
    open(e, e.c, 1.6); const o = ease(e.t / 0.9); e.glow(e.c, 0.45); loop(2, (i) => { const p = fr(e.t * 0.3 + i / 2); e.g('ring', 0, 0, 1.2 + p * 2, (1 - p) * 0.8, e.c, { A: 0.008 }); });
    loop(2, (k) => loop(8, (i, q) => { const a = q * TAU + k * 0.39, r = (k ? 0.42 : 0.7) * o, L = k ? 0.5 : 0.62, up = k ? 0.95 : 0.45; e.rib(8, (u) => { const d = (u - 0.5) * L; return [sin(a) * (r + d * cos(up)), 0.12 + (d + L / 2) * sin(up) * o, cos(a) * (r + d * cos(up))]; }, 0.27, 0.78, k ? '#e2fffa' : e.c, { taper: 2, style: 1 }); }));
  },
  ace(e) { const y = 2.17 + sin(e.t * 2.2) * 0.04; e.solid('crown', 0, y, 0, 0.42, 0.12, e.t * 0.8, 0, '#ffc928', 0.65); e.q('orb', 0, y, 0, 1.1, 0.4, e.c, { A: 1 }); const g = fr(e.t * 0.6); e.q('flare', 0.17 * sin(floor(e.t * 0.6) * 2), y + 0.1, 0.1, 0.7 * bell(g), bell(g), '#ffffff'); if (e.h >= 0) e.racket(e.c, 0.3); },
  marathon(e) {
    e.glow(e.c, 0.45); e.g('rune', 0, 0, 1.9, 0.75, e.c, { A: 9, B: 7 }); loop(3, (i, q) => orbit(e, -(e.t * 2.4 + q * TAU), 0.82, 0.1 + i * 0.05, -1.7, 0.1, i ? e.c : '#dcffe9'));
    motes(e, 5, 0.6, 1.6, '#b4ffd2', { sp: 0.6 });
  },
  sniper(e) {
    const o = ease(e.t / 0.5), r = 1.5 - o * 0.45; e.glow(e.c, 0.35 * o); e.g('rune', 0, 0, r * 1.9, 0.95, e.c, { A: 4, B: 5, C: o });
    e.rib(6, (q) => [0.05, 0.05, 0.6 + (1 - q) * 5], 0.05, 0.75 * o, e.c, { taper: 0 }); loop(4, (i) => { const a = i * PI / 2 + PI / 4; e.d('streak', cos(a) * r * 0.62, 1.0 + sin(a) * r * 0.85, 0, -cos(a), -sin(a), 0, 0.42, 0.06, o, e.c); });
  },
  phantom(e) {
    e.glow(e.c, 0.6); loop(4, (i) => { const u = 0.28 + i * 0.3; e.q('smoke', -e.mx * u, 0.95, -e.mz * u, 0.85 - i * 0.08, 0.75 - i * 0.16, i % 2 ? '#6a4fd0' : e.c, { h: 1.7 - i * 0.12, A: 0.12 + i * 0.08, B: i * 7, C: 0.35 }); });
    loop(3, (i) => e.rib(12, (q) => { const u = (1 - q) * 1.5; return [-e.mx * u, 0.5 + i * 0.5 + sin(u * 6 + e.t * 6 + i) * 0.1, -e.mz * u]; }, 0.09, 0.8, '#d5c8ff'));
  },
  streak(e) {
    const n = min(4, e.n); e.glow(e.c, 0.15 + n * 0.15);
    loop(n, (i) => { const a = (i - (n - 1) / 2) * 0.46, x = sin(a) * 0.8, y = 1.52 + cos(a) * 0.75, b = bell(fr(e.t * 0.7 - i * 0.16)); e.solid('crystal', x, y, 0, 0.27, 0, e.t * 1.6 + i, -a, '#ffd21f', 0.6 + b * 0.4); e.q('flare', x, y, 0.05, 0.45 + b * 0.35, 0.5 + b * 0.5, e.c); });
    e.rib(16, (q) => { const a = (q - 0.5) * 0.46 * (n + 0.4); return [sin(a) * 0.8, 1.52 + cos(a) * 0.75, -0.03]; }, 0.05, 0.7, e.c, { taper: 2 });
  },
  vengeance(e) {
    e.glow(e.c, 0.5 + 0.3 * sin(e.t * 5)); e.racket(e.c, 0.36); const c = e.t * 0.8, p = fr(c), m = floor(c) % 2 ? 1 : -1;
    if (p < 0.55) loop(3, (i) => e.q('slash', m * (0.1 + i * 0.12), 1.05 + (i - 1) * 0.26, 0.15, 1.5, 1, i === 1 ? '#ff6a80' : e.c, { rot: m * 0.8, A: cl(p * 1.9 - i * 0.06) })); e.shell('mist', 0, 0.5, 0.6, 1.4, 0.5, '#8a0a20', 6, 0.3);
  },
  sideline(e) {
    const m = e.px >= 0 ? 1 : -1; e.glow(e.c, 0.4); e.rib(10, (q) => [m * 0.62, 0.04, (q - 0.5) * 2.8], 0.12, 1, e.c, { taper: 2 });
    loop(8, (i) => { const p = fr(e.t * 0.8 + rnd(i)); e.d('streak', m * 0.62, 0.05 + p * 0.9, (i / 7 - 0.5) * 2.2, 0, 1, 0, 0.55, 0.08, bell(p) * 0.9, i % 2 ? e.c : '#eaffb0'); });
    loop(2, (i) => { const p = fr(e.t * 1.2 + i / 2); e.d('streak', m * (0.7 + p * 0.5), 0.06, 0, m, 0, 0, 0.5, 0.12, bell(p), e.c); });
  },
  anchor(e) { const o = ease(e.t / 0.45); e.glow(e.c, 0.5); e.g('rune', 0, 0, 2.1 * o, 1, e.c, { A: 4, B: 1, rot: e.t * 0.25 }); e.g('rune', 0, 0, 1.15 * o, 0.9, '#cfe2ff', { A: 4, B: 0, rot: -e.t * 0.5 }); loop(4, (i) => { const a = i * PI / 2 + e.t * 0.25; e.q('pillar', sin(a) * 0.82, 0.35, cos(a) * 0.82, 0.2, 0.9, e.c, { h: 0.75 * o, A: i }); }); },
  titan(e) {
    e.glow(e.c, 0.5); loop(2, (i) => { const m = i ? 1 : -1; e.solid('rock', m * 0.52, 1.5 + sin(e.t * 1.5 + i) * 0.03, -0.05, [0.46, 0.4, 0.42], 0.3, m * 0.5 + 0.4, m * 0.2, '#d69a2d', 0.45); e.solid('rock', m * 0.72, 1.12 + sin(e.t * 1.5 + 1 + i) * 0.04, -0.05, 0.25, i, 1, 0, '#a97422', 0.4); e.q('orb', m * 0.52, 1.5, 0.05, 0.6, 0.4, e.c, { A: 1 }); });
    e.g('rune', 0, 0, 1.8, 0.8, e.c, { A: 6, B: 0 }); const p = fr(e.t * 0.6); e.g('ring', 0, 0, 0.8 + p * 1.4, (1 - p) * 0.7, e.c, { A: 0.05 });
  },
  feather(e) {
    if (e.h < 0) return; const p = e.h; e.glow(e.c, 1 - p); wings(e, 5, 0.95 * ease(p * 4), '#ffffff', e.c, 0.3 - ease(p * 2) * 0.5); e.alpha *= bell(p * 0.8 + 0.2);
    loop(6, (i) => { const a = i * 1.05; e.q('leaf', cos(a) * (0.4 + p * 0.5), 1.8 - p * 1.4 - rnd(i) * 0.4, sin(a) * 0.5, 0.17, bell(p), '#eef9ff', { h: 0.3, A: 0.45, rot: sin(p * 8 + i) }); });
  },
  breaker(e) {
    e.glow(e.c, 0.45); e.racket(e.c, 0.36); const p = fr(e.t * 0.7);
    e.foes(() => { e.shell('hex', 0.1, 0.66, 0.6, 1.6, 0.55 * (1 - p) + 0.1, '#ffb27a', 12, 6); loop(9, (i, q) => { const a = q * TAU + rnd(i), d = 0.62 + ease(p) * 0.55; e.solid('crystal', cos(a) * d, 0.4 + rnd(i + 2) * 1.2 - p * p * 0.5, sin(a) * d, 0.24 * (1 - p), p * 5 + i, i, a, i % 2 ? e.c : '#ffd2ab', 0.8); }); });
  },
  executioner(e) {
    e.glow(e.c, 0.5); e.racket(e.c, 0.36);
    e.foes(() => { const c = e.t * 0.9, p = fr(c), m = floor(c) % 2 ? 1 : -1; e.g('pool', 0, 0, 1.7, 0.7, '#3d0010'); e.g('ring', 0, 0, 1.6, 0.9, e.c, { A: 0.015, B: 0.6, C: e.t * 0.6 }); if (p < 0.6) e.q('slash', 0, 1.2, 0.3, 2.5, 1, e.c, { rot: m * 0.6, A: cl(p * 1.7) }); e.solid('sword', 0, 2.55 + sin(e.t * 3) * 0.06, 0, 0.75, 0, e.t * 1.2, PI, '#ff4d6d', 0.9); });
  },
  counter(e) {
    e.glow(e.c, 0.6); e.racket(e.c, 0.34); loop(2, (i) => { const a = e.t * 5 + i * PI; e.rib(20, (q) => { const b = a - (1 - q) * 2.6; return [sin(b) * 0.72, 1.05 + cos(b * 1 + i * PI) * 0.18, cos(b) * 0.72]; }, 0.24, 0.95, i ? '#c4ffe4' : e.c); });
    const p = fr(e.t * 1.4); e.v('ring', 0, 1.05, 0.55 + p * 0.5, 0.7 + p * 0.6, (1 - p) * 0.7, e.c, { A: 0.03 });
  },
  combo(e) { const cs = [e.c, '#ff9a2e', '#ff5a3c', '#ffffff']; e.glow(cs[min(3, e.n - 1)], 0.2 + e.n * 0.18); loop(min(4, e.n), (i) => { const tl = 0.5 * sin(e.t * 1.4 + i * 1.6), a = e.t * (3.4 - i * 0.4) * (i % 2 ? -1 : 1) + i; e.rib(30, (q) => { const b = a + q * TAU * 0.92 * (i % 2 ? -1 : 1); return [sin(b) * 0.68, 0.5 + i * 0.36 + sin(b + i) * tl * 0.45, cos(b) * 0.68]; }, 0.09, 1, cs[i]); }); },
  duelist(e) {
    const o = ease(e.t / 0.4); e.glow(e.c, 0.5); e.racket(e.c, 0.3); loop(2, (i) => { const m = i ? 1 : -1; e.solid('sword', m * (1.1 - o * 0.72), 1.25, -0.35, 0.95, 0, 0, -m * 0.65 + PI, i ? '#ffc65c' : '#e9eefc', 0.55); });
    if (e.t < 0.75) { const p = cl((e.t - 0.3) / 0.45); if (p > 0) { e.q('flare', 0, 1.0, -0.35, 1.9 * (1 - p), 1 - p, '#ffffff'); sparks(e, 0, 1.0, -0.35, p, 10, '#ffe0a0', { r: 0.9 }); } } e.g('rune', 0, 0, 1.6, 0.7, e.c, { A: 2, B: 1, rot: PI / 4 });
  },
  meteor(e) {
    if (e.s < 0) { loop(4, (i) => { const p = fr(e.t * 0.5 + i / 4); e.q('smoke', (rnd(i) - 0.5) * 0.7, 0.2 + p * 1.2, 0, 0.6 + p * 0.4, bell(p) * 0.6, '#5a5460', { A: 0.15 + p * 0.4, B: i * 3 }); }); return; }
    open(e, e.c, 3); e.glow(e.c, 0.7); e.racket(e.c, 0.45);
    loop(3, (i) => { const c = e.t * 0.95 + i / 3, p = fr(c), s = floor(c) * 3 + i, a = rnd(s) * TAU, x = cos(a) * 0.95, z = sin(a) * 0.8, k = cl(p / 0.62), X = x + (1 - k) * 1.3, Y = 0.12 + (1 - k) * 3.0;
      if (k < 1) { e.rib(10, (q) => [X + (1 - q) * 0.55, Y + (1 - q) * 1.25, z], 0.3, 0.95, '#ff7a1a'); e.solid('rock', X, Y, z, 0.22, e.t * 9, i, 0, '#ffb04a', 1); e.q('orb', X, Y, z, 0.7, 0.9, e.c); } else { const u = (p - 0.62) / 0.38; e.g('ring', x, z, 0.2 + ease(u) * 1.0, 1 - u, e.c, { A: 0.06 }); sparks(e, x, 0.08, z, u, 7, '#ffc46b', { r: 0.6, seed: s }); e.q('orb', x, 0.12, z, 0.9 * (1 - u), 1 - u, e.c); } });
  },
  windwalk(e) { open(e, e.c); e.glow(e.c, 0.5); loop(2, (i) => e.shell('wind', 0, 0.22 + i * 0.16, 0.6 + i * 0.22, 0.95 + i * 0.35, 0.95 - i * 0.35, i ? '#d9fff5' : e.c, 4 + i, 3.2, e.t * (7 - i * 3))); loop(3, (i, q) => orbit(e, e.t * 6 + q * TAU, 0.42 + i * 0.13, (u) => 0.12 + i * 0.3 + u * 0.12, 2.6, 0.06, i ? e.c : '#ffffff', { head: 0 })); },
  magnet(e) {
    open(e, e.c, 1.6); e.glow(e.c, 0.6); loop(8, (i) => { const m = i % 2 ? 1 : -1, r = 0.55 + floor(i / 2) * 0.28, y = 1.05; e.rib(16, (q) => { const a = q * PI; return [m * sin(a) * r, y + cos(a) * (0.45 + r * 0.62), 0]; }, 0.05, 0.5 + 0.5 * bell(fr(e.t * 0.9 - i / 8)), m > 0 ? e.c : '#6ab4ff', { taper: 2 }); const p = fr(e.t * 0.8 + rnd(i)), a = p * PI; e.q('orb', m * sin(a) * r, y + cos(a) * (0.45 + r * 0.62), 0, 0.15, bell(p), '#ffffff'); });
    e.q('orb', 0, 1.05 + 0.75, 0, 0.45, 0.7, e.c); e.q('orb', 0, 1.05 - 0.75, 0, 0.45, 0.7, '#4f9dff');
  },
  frost(e) {
    open(e, e.c); e.glow(e.c, 0.6); loop(6, (i, q) => { const p = fr(e.t * 0.3 + rnd(i)), a = q * TAU + e.t * 0.5; e.q('flake', cos(a) * 0.72, 1.95 - p * 1.8, sin(a) * 0.72, 0.17 + rnd(i) * 0.08, bell(p), '#eefaff', { rot: e.t + i }); }); e.shell('mist', 0, 0.75, 0.9, 0.6, 0.6, '#bfeaff', 6, 0.3);
    e.foes(() => { const o = ease(e.t / 0.45); e.glow('#a8e6ff', 0.8); e.g('rune', 0, 0, 2.1, 0.95, e.c, { A: 6, B: 0, C: o }); loop(11, (i, q) => { const a = q * TAU, r = 0.6 + (i % 2) * 0.18, h = (0.35 + rnd(i) * 0.4) * o; e.solid('crystal', sin(a) * r, h * 0.36, cos(a) * r, [h * 0.75, h * 1.15, h * 0.75], cos(a) * 0.35, 0, -sin(a) * 0.35, i % 2 ? '#a9e4ff' : '#e2f7ff', 0.55); }); e.shell('mist', 0, 0.8, 1.0, 0.45, 0.6, '#d8f4ff', 6, 0.3); });
  },
  inferno(e) {
    open(e, e.c); e.glow(e.c, 0.6); e.g('rune', 0, 0, 2.0, 1, e.c, { A: 2, B: 6, C: ease(e.t / 0.5) }); motes(e, 5, 0.6, 1.6, '#ff9a4a', { sp: 0.8 });
    e.foes(() => { e.glow(e.c, 0.8); e.g('pool', 0, 0, 2.2, 0.9, '#7a1200', { A: 0.6 }); e.g('rune', 0, 0, 2.2, 1, '#ff6a1a', { A: 5, B: 6 }); loop(4, (i) => { const c = e.t * 0.9 + i / 4, p = fr(c), a = rnd(floor(c) * 4 + i) * TAU, h = 1.7 * bell(p); e.q('flame', cos(a) * 0.6, h * 0.42, sin(a) * 0.6, 0.62, bell(p), i % 2 ? '#ff5a12' : '#ff8a1f', { h, A: i * 5 }); }); });
  },
  pulse(e) {
    open(e, e.c); e.team(() => { e.glow(e.c, 0.6); loop(3, (i) => { const p = fr(e.t * 0.7 + i / 3); e.g('ring', 0, 0, 0.5 + p * 2.6, (1 - p) ** 1.5, e.c, { A: 0.035 * (1 - p) + 0.005 }); }); const b = fr(e.t * 0.7); e.shell('bands', b * 1.7, 0.6, 0.6, 0.22, bell(b), '#d0ffe8', 1, 0); e.q('orb', 0, 1.1, 0, 0.6 + (1 - b) * 0.8, 0.6 * (1 - b), e.c); });
    e.team((w) => { if (w !== e.who) rise(e, 5, 0.5, 1.6, e.c); });
  },
  shadow(e) {
    open(e, '#9a4dff', 2); e.glow('#7a2fe8', 0.9); e.g('pool', 0, 0, 2.1, 0.92, '#0f0420'); e.shell('mist', 0, 0.6, 0.72, 1.5, 0.85, '#2a0c55', 6, 0.0);
    loop(2, (i) => { const c = e.t * 1.6 + i / 2, p = fr(c), s = floor(c) * 2 + i; if (p < 0.6) e.q('slash', 0, 0.75 + rnd(s) * 0.7, 0.2, 1.7, 1, i ? '#b57bff' : '#7a2fe8', { rot: rnd(s + 4) * TAU, A: cl(p * 1.7) }); });
  },
  lockon(e) {
    if (e.k > 0 && !e.fired) { open(e, e.c, 1.4); e.glow(e.c, 0.6); const o = ease(e.t / 0.6); e.g('rune', 0, 0, 3 - o * 1.1, 1, e.c, { A: 3, B: 0, rot: e.t * 0.9 }); e.q('ring', ...e.hand, 1.5 - o * 0.8, 0.95, e.c, { A: 0.012, B: 0.75, C: e.t * 0.7 }); e.q('ring', ...e.hand, 1.1 - o * 0.65, 0.95, '#ffffff', { A: 0.008, B: 0.5, C: -e.t }); }
    if (e.h >= 0 && e.fired) { const p = e.h, [x, y, z] = e.hp; e.d('streak', x, y, z + p * 4.5, 0, 0, 1, 3.4, 0.2, 1 - p, e.c); loop(4, (i) => { const q = cl(p * 1.6 - i * 0.12); e.v('ring', x, y, z + 0.4 + i * 0.75, 1.1 - i * 0.2 - q * 0.3, bell(q), e.c, { A: 0.015, B: 0.8, C: e.t + i * 0.2 }); }); e.q('flare', x, y, z, 2.4 * (1 - p), 1 - p, e.c); }
  },
  shatter(e) {
    open(e, e.c); e.glow(e.c, 0.6); e.racket(e.c, 0.38);
    e.foes(() => { const u = cl(e.t / 0.7); if (u < 1) { e.q('flare', 0, 1.1, 0.4, 2.8 * (1 - u), 1 - u, '#ffe0c0'); e.g('ring', 0, 0, 0.5 + ease(u) * 2.6, 1 - u, e.c, { A: 0.05 }); } e.glow(e.c, 0.4); loop(14, (i, q) => { const a = q * TAU + e.t * 0.25, d = 0.55 + ease(u) * (0.25 + rnd(i) * 0.35); e.solid('crystal', cos(a) * d, 0.35 + rnd(i + 2) * 1.5 + sin(e.t * 1.3 + i) * 0.05, sin(a) * d, [0.2, 0.3, 0.06], e.t * 0.8 + i, i, i * 2, i % 3 ? '#ffb98a' : e.c, 0.7); }); });
  },
  eclipse(e) {
    open(e, e.c); e.glow(e.c, 0.6); const o = ease(e.t / 0.6); e.q('eclipse', 0, 2.32, 0, 0.8 * o, 1, e.c); e.q('ring', 0, 2.32, 0, 0.5 * o, 0.9, '#fff0c8', { A: 0.008, B: 0.5, C: e.t * 0.2 });
    e.foes(() => { e.g('pool', 0, 0, 2.6 * o, 0.95, '#0a0612'); e.g('ring', 0, 0, 2.5 * o, 0.9, e.c, { A: 0.012 }); e.shell('mist', 0, 0.7, 0.8, 1.7, 0.7, '#120a20', 5, 0); e.glow('#38204d', 0.5); });
  },
  encore(e) {
    open(e, e.c); e.glow(e.c, 0.6); loop(2, (i) => { const m = i ? 1 : -1, s = sin(e.t * 1.3 + i) * 0.18; e.rib(4, (q) => [m * 1.0 * (1 - q) + s * (1 - q), 3.3 * (1 - q) + 0.02, 0], 0.95, 0.24, i ? '#ffb3e2' : '#a9e8ff', { taper: 0 }); }); e.g('orb', 0, 0, 2.2, 0.75, e.c, { A: 0.7 });
    loop(16, (i) => { const p = fr(e.t * 0.42 + rnd(i)), a = rnd(i + 5) * TAU, r = 0.3 + rnd(i + 9) * 0.7; e.solid('cube', cos(a) * r + sin(e.t * 2 + i) * 0.07, 2.4 - p * 2.35, sin(a) * r, [0.09 * bell(p), 0.05, 0.008], e.t * 5 + i, i + e.t * 2, e.t * 3, ['#ff5d9a', '#ffd23a', '#38c8ff', '#7dff8a'][i % 4], 0.6); });
  },
  tempest(e) {
    open(e, e.c, 3); e.glow(e.c, 0.7); e.shell('wind', 0, 0.35, 1.05, 2.1, 1, e.c, 5, 3, e.t * 5); e.shell('mist', 1.75, 0.6, 1.0, 0.6, 0.9, '#5a6788', 6, 0.0, e.t * 1.6);
    loop(7, (i, q) => { const p = fr(e.t * 1.5 + rnd(i)), a = q * TAU + e.t * 3; e.d('streak', cos(a) * 0.8, 2.1 - p * 2, sin(a) * 0.8, -sin(a) * 0.7, -1, cos(a) * 0.7, 0.5, 0.05, bell(p), '#d4e6ff'); }); const c = floor(e.t * 2.5); if (fr(e.t * 2.5) < 0.18) zap(e, [(rnd(c) - 0.5) * 0.9, 2.2, 0], [(rnd(c + 1) - 0.5) * 1.3, 0.05, 0.2], 0.6, 0.13, '#e8f1ff', c);
  },
  sanctuary(e) {
    open(e, e.c); const o = ease(e.t / 0.7); e.glow(e.c, 0.6); e.shell('rays', 0, 0.95, 0.95, 2.3 * o, 1, e.c, 18); e.g('rune', 0, 0, 2.3 * o, 1, e.c, { A: 6, B: 0, rot: e.t * 0.2 }); e.rib(30, (q) => { const a = q * TAU + e.t; return [sin(a) * 0.32, 2.16 + cos(a) * 0.09, cos(a) * 0.32]; }, 0.08, 1, '#fff6cf', { taper: 0 }); motes(e, 6, 0.7, 2.0, '#ffffff', { sp: 0.35, s: 0.09 });
  },
  roulette(e) {
    const sp = 9 * (1 - ease(e.t / 1.6)), rot = e.t * 0.8 + 9 * 1.6 / 4 * (1 - (1 - cl(e.t / 1.6)) ** 4), c = e.s < 0 ? '#8791b0' : e.n > 1 ? '#ffd23a' : e.c; if (e.t < 0.55) open(e, c);
    e.g('rune', 0, 0, 2.2, 1, c, { A: 12, B: 1, rot }); e.glow(c, 0.5); loop(12, (i, q) => { const a = q * TAU + rot; e.solid('cube', sin(a) * 0.98, 0.06, cos(a) * 0.98, [0.2, 0.08, 0.12], 0, -a, 0, i % 2 ? '#22202e' : c, 0.5); });
    const b = -rot * 1.5; orbit(e, b, 0.75, 0.12, -min(2.4, 0.3 + sp * 0.3), 0.08, '#ffffff'); if (e.n > 1 && e.t > 1.2) rise(e, 9, 0.8, 1.9, '#ffe27a');
  },
  overdrive(e) {
    if (e.s < 0) { e.glow('#59606e', 0.4); loop(4, (i) => { const p = fr(e.t * 0.8 + i / 4); e.q('smoke', (i % 2 ? 0.18 : -0.18), 1.3 + p * 1.0, -0.2, 0.4 + p * 0.5, bell(p) * 0.75, '#aab2c0', { A: 0.1 + p * 0.45, B: i * 6 }); }); return; }
    open(e, e.c, 3); e.glow(e.c, 1); loop(2, (i) => { const x = i ? 0.2 : -0.2, k = 0.85 + 0.15 * sin(e.t * 40 + i); e.q('flame', x, 0.75, -0.38, 0.42, 1, e.c, { h: 1.05 * k, rot: PI, A: i * 7 }); e.q('orb', x, 1.18, -0.38, 0.42, 0.9, '#d9f2ff'); }); e.shell('bands', 0, 0.55, 0.7, 1.7, 0.75, e.c, 3, 1.8);
    if (fr(e.t * 5) < 0.4) zap(e, [-0.4, 0.4 + rnd(floor(e.t * 5)) * 1.2, 0], [0.45, 0.4 + rnd(floor(e.t * 5) + 3) * 1.2, 0.1], 0.4, 0.06, '#c9ecff', 5);
  },
  tide(e) { if (e.s > 0) { e.glow(e.c, 0.6); e.shell('water', 0, 0.62, 0.86, 1.05, 1, e.c); e.g('rune', 0, 0, 2.2, 0.7, '#a8ecff', { A: 3, B: 7 }); loop(6, (i, q) => { const p = fr(e.t * 0.9 + rnd(i)), a = q * TAU + e.t; e.q('orb', cos(a) * (0.75 + p * 0.2), 0.5 + sin(p * PI) * 0.7, sin(a) * 0.8, 0.12, bell(p), '#d8f7ff'); }); } else { e.shell('water', 0, 0.85, 1.05, 0.25, 0.6, '#1c7fb0'); } },
  pendulum(e) {
    const a = sin(e.t * 2.6) * 0.85, c = e.s > 0 ? '#ff8a2a' : '#38a8ff', P = (b, L = 0.85) => [sin(b) * L, 2.75 - cos(b) * L, 0]; e.glow(c, 0.45);
    e.rib(4, (q) => P(a, 0.85 * q), 0.035, 0.9, '#fff0c9', { taper: 0 }); e.solid('ball', ...P(a), 0.2, 0, 0, 0, c, 0.8); e.q('orb', ...P(a), 0.6, 0.6, c, { A: 0.6 }); e.rib(14, (q) => P(sin((e.t - (1 - q) * 0.4) * 2.6) * 0.85), 0.16, 0.8, c);
  },
  ember(e) { const k = min(1, e.n / 6); e.glow(e.c, 0.15 + k * 0.6); motes(e, 3 + e.n * 2, 0.65, 2.1, e.c, { sp: 0.45, s: 0.1 }); e.g('pool', 0, 0, 1.3 + k * 0.6, 0.3 + k * 0.5, '#ff4a10', { A: 0.85 }); loop(e.n, (i, q) => e.q('smoke', cos(q * TAU) * 0.4, 0.5 + fr(e.t * 0.3 + q) * 1.4, sin(q * TAU) * 0.3, 0.5, 0.35 * bell(fr(e.t * 0.3 + q)), '#4a4148', { A: 0.3, B: i })); },
  laststand(e) {
    if (e.h < 0) return; const p = e.h, o = ease(p * 4); e.glow(e.c, bell(p)); e.alpha *= bell(p * 0.8 + 0.2); const x = -0.55;
    e.rib(4, (q) => [x, 2.35 * q * o, -0.4], 0.07, 1, '#d8c08a', { taper: 0 }); e.rib(16, (q) => { const u = 1 - q; return [x + 0.04 + u * 0.62 * o, 2.08 * o + sin(u * 6 - e.t * 9) * 0.08 * u, -0.4 + sin(u * 5 - e.t * 7) * 0.12 * u]; }, 0.4, 1, '#e8344a', { taper: 0, style: 1 });
    e.g('ring', 0, 0, 0.6 + ease(p) * 2.4, 1 - p, e.c, { A: 0.05 }); loop(4, (i, q) => e.q('smoke', cos(q * TAU) * (0.5 + p), 0.15, sin(q * TAU) * (0.5 + p), 0.7, (1 - p) * 0.7, '#cfd3e0', { A: 0.1 + p * 0.5, B: i }));
  },
  fulldraw(e) {
    const f = e.s > 0, p = f ? 1 : cl(e.n), z = 0.62, y = 1.35; e.glow(e.c, f ? 0.8 : p * 0.3); const pull = p * 0.5;
    e.rib(20, (q) => { const a = (q - 0.5) * 2.3; return [sin(a) * 0.85, y, z + cos(a) * 0.32 - 0.32]; }, 0.12, 0.45 + p * 0.55, e.c, { taper: 2 }); loop(2, (i) => e.rib(4, (q) => [(i ? 1 : -1) * 0.77 * (1 - q), y, z - 0.2 - pull * q], 0.025, 0.4 + p * 0.5, '#fff5bf', { taper: 0 }));
    e.d('streak', 0, y, z + 0.15 - pull * 0.5, 0, 0, 1, 1.0, 0.12, 0.35 + p * 0.65, f ? '#ffffff' : e.c); if (f) { e.q('flare', 0, y, z + 0.5, 0.95 + sin(e.t * 9) * 0.15, 1, e.c); e.racket(e.c, 0.4); }
  },
  reader(e) {
    if (e.s < 1) return; e.glow(e.c, 0.6); const p = cl(e.t / 0.5); e.q('ring', 0, 1.66, 0, 0.5 + ease(p) * 1.6, 1 - p, e.c, { A: 0.03 }); loop(3, (i) => { const a = (i - 1) * 0.55, o = ease(p * 1.6); e.d('streak', sin(a) * (0.34 + o * 0.22), 1.72 + cos(a) * (0.34 + o * 0.22), 0, sin(a), cos(a), 0, 0.42 * o, 0.13, 1, i === 1 ? '#fff0d8' : e.c); });
    e.rib(18, (q) => { const u = q; return [e.foe[0] * u * 0.5, 1.6 + sin(u * PI) * 0.35, 0.3 + e.foe[2] * u * 0.45]; }, 0.04, 0.7, e.c, { taper: 2 });
  },
  variation(e) { const cs = ['#ff6fb0', '#5fd0ff', '#ffe04d', '#7dff9a']; e.glow(cs[floor(e.t * 1.5) % max(1, e.n)], 0.35 + e.n * 0.1); loop(min(4, e.n), (i) => { const a = e.t * (1.8 + i * 0.35) + i * 1.57, w = 1.6 + i; orbit(e, a, 0.66 + (i % 2) * 0.1, (q, b) => 1.05 + sin(b * w) * 0.42, 1.8, 0.075, cs[i]); }); },
  rampart(e) { const o = ease(e.t / 0.35); e.glow(e.c, 0.5); e.shell('brick', 0, 0.92, 0.92, 1.3, o * 0.75, e.c, 14, 6); e.rib(20, (q) => { const a = (q - 0.5) * 2.0; return [sin(a) * 0.92, 1.31, cos(a) * 0.92]; }, 0.07, o, '#fff0c8', { taper: 2 }); },
  lure(e) {
    if (e.s < 0) return; e.glow(e.c, 0.35); e.foes(() => { loop(2, (i) => { const a = e.t * 2.1 + i * PI, r = 0.95 + sin(e.t * 1.3 + i) * 0.12; orbit(e, a, r, (q, b) => 0.28 + sin(b * 3) * 0.12, 2.3, 0.24, i ? '#ffd86b' : e.c, { head: 1.4 }); loop(2, (s) => e.q('orb', sin(a) * (r + (s ? 0.07 : -0.07)), 0.36 + sin(a * 3) * 0.12, cos(a) * r, 0.09, 1, '#ffffff')); }); e.g('rune', 0, 0, 2.1, 0.6, e.c, { A: 5, B: 3, rot: e.t }); });
  },
  anvil(e) {
    if (e.h < 0 || !e.hard) return; const p = e.h, d = cl(p / 0.28) ** 2; e.racket(e.c, 0.4); e.solid('anvil', 0, 0.3 + (1 - d) * 2.2, 0.95, 0.75 * cl((1 - p) * 5), 0, 0.3, 0, '#8f8794', 0.35); if (d < 1) e.rib(6, (q) => [0, 0.6 + (1 - d) * 2.2 + (1 - q) * 1.2, 0.95], 0.5, 0.6, e.c);
    else { const u = (p - 0.28) / 0.72; e.g('rune', 0, 0.95, 1.6 + ease(u) * 0.8, 1 - u, e.c, { A: 4, B: 6 }); e.g('ring', 0, 0.95, 0.5 + ease(u) * 2.6, 1 - u, '#ffc9c9', { A: 0.07 * (1 - u) }); loop(6, (i, q) => e.q('smoke', cos(q * TAU) * (0.4 + u * 0.8), 0.15, 0.95 + sin(q * TAU) * (0.4 + u * 0.8), 0.6, (1 - u) * 0.8, '#cbbdb8', { A: 0.1 + u * 0.5, B: i * 2 })); sparks(e, 0, 0.1, 0.95, u, 8, '#ffb0a0', { r: 0.9 }); }
  },
  silk(e) { e.glow(e.c, 0.5); loop(2, (i) => e.rib(44, (q) => { const a = q * TAU * 1.25 + e.t * 1.7 + i * PI, r = 0.58 + 0.12 * sin(q * 8 + e.t * 2.2); return [sin(a) * r, 0.25 + q * 1.45 + sin(q * 10 - e.t * 3 + i) * 0.07, cos(a) * r]; }, 0.2, 0.92, i ? '#ffd9ec' : e.c, { taper: 2, style: 1 })); },
  slowburn(e) {
    const q = cl(e.n / 7), y = 0.35; e.glow(q > 0.99 ? '#ff7a1f' : e.c, q * 0.7); const c = q > 0.7 ? '#ff5a1a' : q > 0.35 ? '#ff9a2e' : e.c; e.shell('rays', 0, 0.5, 0.62, y + q * 1.75, 0.35 + q * 0.65, c, 12); e.g('pool', 0, 0, 1.1 + q * 0.5, 0.25 + q * 0.5, c, { A: 0.8 }); if (q > 0.3) motes(e, floor(q * 7), 0.6, 1.8, e.c, { sp: 0.4, s: 0.08 }); e.g('ring', 0, 0, 1.3, 0.35 + q * 0.6, e.c, { A: 0.012 + q * 0.02, B: 0.05 + q * 0.95 });
  },
  minimal(e) { e.g('ring', 0, 0, 1.55, 0.85, '#ffffff', { A: 0.004 + 0.004 * e.n, B: 0.92, C: e.t * 0.12 }); const a = -e.t * 0.12 * TAU; e.q('orb', sin(a) * 0.62, 0.06, cos(a) * 0.62, 0.17, 1, '#ffffff'); e.glow('#ffffff', 0.15 * e.n); },
  resonance(e) { if (e.s < 0) return; e.glow(e.c, 0.5); loop(3, (i) => { const p = fr(e.t * 0.75 + i / 3); e.rib(56, (q) => { const a = q * TAU, r = 0.45 + p * 0.65; return [sin(a) * r, 1.05 + sin(a * 8 + e.t * 9) * 0.06 * (1 - p), cos(a) * r]; }, 0.05, bell(p), i % 2 ? '#d5fff5' : e.c, { taper: 0 }); }); },
  cycle(e) { if (e.h < 0) return; const p = e.h; e.glow(e.c, 1 - p); loop(3, (i) => { const a = -ease(p) * TAU * 1.4 + i * TAU / 3; e.rib(16, (q) => { const b = a + (1 - q) * 1.6; return [sin(b) * 0.55, 2.0 + cos(b) * 0.0 + 0.0, cos(b) * 0.55]; }, 0.13, bell(p * 0.8 + 0.2), i ? e.c : '#f3ffc4'); }); e.g('ring', 0, 0, 1.6 - p * 0.7, bell(p), e.c, { A: 0.02, B: 0.8, C: -p * 2 }); },
  silence(e) {
    open(e, e.c); e.glow(e.c, 0.5); e.g('rune', 0, 0, 1.7, 0.8, e.c, { A: 4, B: 0, rot: e.t * 0.4 });
    e.foes(() => { const o = ease(e.t / 0.4); e.glow(e.c, 0.6); loop(5, (i, q) => { const a = q * TAU + e.t * 0.9, r = 0.7 + (1 - o) * 0.8; e.rib(6, (u) => [sin(a) * r, 0.72 + u * 0.68, cos(a) * r], 0.26, 1, i % 2 ? '#fff0b8' : '#d9b0ff', { taper: 0, style: 1 }); e.q('ring', sin(a) * r, 1.06, cos(a) * r, 0.17, 1, '#c0143c', { A: 0.03 }); }); loop(2, (i) => orbit(e, e.t * (i ? -2 : 2), 0.72, 0.72 + i * 0.68, 5.6, 0.035, e.c, { head: 0, n: 30 })); });
  },
  cleanse(e) { open(e, e.c); e.glow(e.c, 0.6); e.q('ring', 0, 1.0, 0, 2.55 + sin(e.t * 2) * 0.05, 0.85, e.c, { A: 0.012 }); e.q('orb', 0, 1.0, 0, 2.4, 0.2, '#7fe9ff', { A: 1 }); e.q('ring', 0, 1.0, 0.1, 2.25, 0.8, '#ffffff', { A: 0.03, B: 0.16, C: 0.18 }); e.shell('drops', 0, 0.62, 0.62, 1.9, 0.8, '#bff6ff', 14, -0.8); loop(7, (i) => { const p = fr(e.t * 0.35 + rnd(i)), a = i * 2.1; e.q('ring', cos(a) * 0.7, p * 2, sin(a) * 0.5, 0.12 + rnd(i) * 0.14, bell(p), '#ffffff', { A: 0.05 }); }); },
  echo(e) { open(e, e.c, 1.6); e.glow(e.c, 0.45); loop(3, (i) => { const p = fr(e.t * 0.5 + i / 3); e.q('ring', 0, 1.0, -0.1, 1.3 + p * 1.5, (1 - p) * 0.4, e.c, { A: 0.006, h: 2.1 + p * 1.3 }); }); if (e.h >= 0) loop(4, (i) => { const p = cl(e.h * 1.9 - i * 0.28), [x, y, z] = e.hp; e.v('ring', x, y, z + p * 2.2, 0.4 + p * 1.5, bell(p) * (1 - i * 0.18), i ? e.c : '#ffffff', { A: 0.03 }); }); },
  thorns(e) {
    open(e, e.c, 1.8); e.glow(e.c, 0.4); const o = ease(e.t / 0.6); loop(3, (k) => { const F = (q) => { const a = q * TAU * 1.1 * o + k * TAU / 3 + e.t * 0.15; return [a, 0.62 + 0.08 * sin(q * 12 + k), 0.06 + (0.5 + 0.5 * sin(q * 6.3 + k * 2)) * 0.45]; }; e.rib(26, (q) => { const [a, r, y] = F(q); return [sin(a) * r, y, cos(a) * r]; }, 0.09, 1, k % 2 ? '#3f8f1c' : '#5fb52a', { taper: 2, style: 1 }); loop(6, (i, q) => { const [a, r, y] = F(q + 0.06); e.solid('crystal', sin(a) * (r + 0.05), y + 0.05, cos(a) * (r + 0.05), [0.12, 0.22, 0.12], cos(a) * 0.9, 0, -sin(a) * 0.9, '#c9f56a', 0.5); }); });
    if (e.h >= 0) e.g('ring', 0, 0, 1.2 + ease(e.h) * 1.4, 1 - e.h, e.c, { A: 0.04 });
  },
  crescendo(e) { open(e, e.c); const k = cl(e.n / 0.42); e.glow(e.c, 0.3 + k * 0.7); e.shell('bars', 0, 0.7, 0.74, 1.9, 1, e.c, 22, 0.25 + k * 0.75); e.g('ring', 0, 0, 1.75, 0.9, e.c, { A: 0.02 }); },
  libra(e) {
    open(e, e.c, 1.6); e.glow(e.c, 0.5); const a = sin(e.t * 2.2) * 0.35 * max(0.12, 1 - e.t / 2.5), y = 2.4, r = 0.62; e.rib(8, (q) => [cos(a) * (q - 0.5) * 2 * r, y + sin(a) * (q - 0.5) * 2 * r, 0], 0.06, 1, e.c, { taper: 0 }); e.solid('crystal', 0, y + 0.06, 0, 0.2, 0, e.t, 0, '#fff0b0', 0.9);
    loop(2, (i) => { const m = i ? 1 : -1, x = m * cos(a) * r, Y = y + m * sin(a) * r, c = i ? '#ff8a5c' : '#5cc3ff'; loop(2, (s) => e.rib(3, (q) => [x + (s ? 0.13 : -0.13) * (1 - q), Y - 0.32 * (1 - q), 0], 0.018, 0.9, '#fff0b0', { taper: 0 })); e.q('ring', x, Y - 0.33, 0, 0.36, 1, e.c, { h: 0.12, A: 0.05 }); e.q('orb', x, Y - 0.27, 0, 0.3, 1, c); });
    loop(2, (k) => e.rib(18, (q) => { const u = fr(e.t * 0.5 + k / 2) * 1.3 - (1 - q) * 0.3, v = cl(k ? u : 1 - u); return [e.foe[0] * v, 1.05 + sin(v * PI) * (k ? 1.0 : 0.6), e.foe[2] * v]; }, 0.07, 0.8, k ? '#5cc3ff' : '#ff8a5c', { taper: 2 }));
  },
  overdraw(e) {
    open(e, e.c); const l = cl(e.left), c = l > 0.35 ? e.c : '#ff4a3a', bl = l > 0.35 || fr(e.t * 5) < 0.6 ? 1 : 0.35; e.glow(c, (0.3 + l * 0.6) * bl);
    loop(5, (i) => { if (i / 5 < l) e.rib(24, (q) => { const a = q * TAU * 0.9 + e.t * (1 + i * 0.12); return [sin(a) * 0.62, 0.25 + i * 0.34, cos(a) * 0.62]; }, 0.13, bl, c, { taper: 2 }); }); loop(5, (i, q) => { const p = fr(e.t * 1.3 + q); e.d('streak', cos(i * 2.4) * 0.62, 1.7 - p * 1.6, sin(i * 2.4) * 0.62, 0, -1, 0, 0.35, 0.05, bell(p) * (1 - l * 0.5), '#ffffff'); });
  },
  frenzy(e) { open(e, e.c, 3); e.glow(e.c, 0.9); e.shell('water', 0, 0.55, 1.05, 1.5, 1, '#2f86ff'); e.shell('wind', 0, 0.5, 0.95, 1.7, 0.7, '#cfe4ff', 7, 4, e.t * 9); loop(10, (i, q) => { const p = fr(e.t * 1.5 + rnd(i)), a = q * TAU + e.t * 2; e.d('streak', cos(a) * (0.7 + p * 0.5), 0.4 + sin(p * PI) * 1.3, sin(a) * (0.7 + p * 0.5), cos(a), 1.5 - p * 3, sin(a), 0.28, 0.08, bell(p), '#dcecff'); }); },
  ascend(e) { open(e, e.c); e.glow(e.c, 0.6); loop(4, (i) => { const p = fr(e.t * 0.6 + i / 4); e.rib(24, (q) => { const a = q * TAU; return [sin(a) * (0.72 - p * 0.3), p * 2.3, cos(a) * (0.72 - p * 0.3)]; }, 0.06, bell(p), i % 2 ? '#ffffff' : e.c, { taper: 0 }); }); wings(e, 4, 0.62, '#ffffff', e.c, 0.15 + sin(e.t * 4) * 0.14); rise(e, 6, 0.55, 2.0, '#9fd4ff', { sp: 1.1, len: 0.5 }); },
  slipstream(e) { open(e, e.c, 1.8); e.glow(e.c, 0.45); loop(3, (i) => { const p = fr(e.t * 0.9 + i / 3), b = 1 + 0.3 * sin(p * PI); e.v('ring', 0, 0.98, 1.0 - p * 2.0, 1.25 * b, bell(p) * 0.6, e.c, { h: 2.1 * b, A: 0.008 }); }); loop(9, (i, q) => { const p = fr(e.t * 1.25 + rnd(i)), a = q * TAU; e.rib(12, (u) => { const z = 1.2 - p * 2.4 + (1 - u) * 0.9, b = 1 + 0.35 * Math.exp(-z * z * 3); return [cos(a) * 0.5 * b, 0.98 + sin(a) * 0.84 * b, z]; }, 0.05, bell(p), i % 3 ? e.c : '#ffffff', { taper: 2 }); }); },
  mark(e) {
    open(e, e.c, 1.6); e.glow(e.c, 0.4); e.foes(() => { const o = ease(e.t / 0.5), b = abs(sin(e.t * 3.5)); e.glow(e.c, 0.3 + b * 0.4); e.g('rune', 0, 0, 3.2 - o * 1.2, 1, e.c, { A: 3, B: 0, rot: e.t * 0.7 }); e.solid('crystal', 0, 2.42 + b * 0.12, 0, [0.42, 0.42, 0.42], 0, e.t * 2.5, 0, '#ff8a3a', 0.9); e.q('orb', 0, 2.42 + b * 0.12, 0, 0.85, 0.5, e.c, { A: 1 }); loop(3, (i, q) => { const a = q * TAU + e.t * 0.7; e.d('streak', sin(a) * (1.05 - b * 0.2), 0.06, cos(a) * (1.05 - b * 0.2), -sin(a), 0, -cos(a), 0.5, 0.16, 1, '#ffd0a0'); }); });
  },
  foresight(e) {
    open(e, e.c, 1.4); e.glow(e.c, 0.45); const F = (q) => [e.foe[0] * 0.35 * q, 1.45 + sin(q * PI) * 1.25, 0.45 + q * 3.6]; e.rib(26, F, 0.035, 0.7, e.c, { taper: 2 }); loop(3, (i) => { const p = fr(e.t * 0.8 + i / 3); e.q('orb', ...F(p), 0.22, bell(p), '#ffffff'); }); const h = F(1); e.g('ring', h[0], h[2], 0.7 + sin(e.t * 5) * 0.08, 0.9, e.c, { A: 0.02 }); e.q('eye', 0, 1.98, 0.1, 0.55, 0.9, e.c, { A: 0.9 });
  },
  reversal(e) {
    open(e, e.c); e.glow(e.c, 0.6); const o = ease(e.t / 0.6), a = -e.t * 1.8; e.g('yin', 0, 0, 2.0 * o, 1, e.c, { rot: a });
    loop(2, (i) => orbit(e, -(e.t * 2.6 + i * PI), 0.8, (q) => 0.2 + (i ? 1.1 : 0.2) + (i ? -q : q) * 0.5, -2.2, 0.09, i ? '#ffffff' : e.c));
  },
  breather(e) {
    const b = 0.5 + 0.5 * sin(e.t * 2.0); open(e, e.c, 1.4); e.glow(e.c, 0.2 + b * 0.5); e.q('orb', 0, 1.05, 0, 1.5 + b * 1.1, 0.42, e.c, { A: 1 }); e.g('ring', 0, 0, 1.1 + b * 0.9, 0.9, e.c, { A: 0.012 });
    loop(3, (i) => e.rib(18, (q) => { const a = q * 3.2 + e.t * 0.9 + i * TAU / 3, r = 0.4 + b * 0.32; return [sin(a) * r, 0.3 + q * 1.35, cos(a) * r]; }, 0.13, 0.65, '#efffd0', { taper: 2, style: 2 })); loop(6, (i, q) => { const a = q * TAU + e.t * 0.8, r = 0.5 + b * 0.35; e.q('leaf', sin(a) * r, 0.4 + fr(e.t * 0.2 + q) * 1.3, cos(a) * r, 0.17, bell(fr(e.t * 0.2 + q)), '#8ee63f', { h: 0.25, A: 0.5, rot: a + e.t }); });
  },
  finale(e) {
    if (e.s < 0) { e.glow('#6b6570', 0.35); loop(9, (i) => { const p = fr(e.t * 0.25 + rnd(i)), a = i * 0.9; e.solid('cube', cos(a) * 0.7 + sin(e.t + i) * 0.1, 2.1 - p * 2, sin(a) * 0.6, [0.05 * bell(p), 0.05, 0.01], e.t + i, i, 0, '#7d7783', 0.1); }); return; }
    open(e, e.c, 3.4); e.glow(e.c, 1); halo(e, e.c, 1.1); e.g('rune', 0, 0, 2.4, 1, e.c, { A: 8, B: 2, C: ease(e.t / 0.5), rot: e.t * 0.4 });
    loop(3, (i) => { const c = e.t * 0.75 + i / 3, p = fr(c), s = floor(c) * 3 + i, x = (rnd(s) - 0.5) * 2.0, y = 2.0 + rnd(s + 4) * 0.7, col = ['#ffcf3a', '#ff5fa2', '#4fc6ff'][s % 3]; if (p < 0.25) { const u = p / 0.25; e.rib(6, (q) => [x * 0.8, y * u - (1 - q) * 0.6 * u, -0.4], 0.06, 1, col); } else { const u = (p - 0.25) / 0.75, d = ease(u) * 0.75; loop(14, (k, q) => { const a = q * TAU + rnd(s); e.d('streak', x + cos(a) * d, y + sin(a) * d - u * u * 0.35, -0.4, cos(a), sin(a) - u, 0, 0.34 * (1 - u * 0.4), 0.06, (1 - u), k % 3 ? col : '#ffffff'); }); e.q('orb', x, y, -0.4, 1.4 * (1 - u), (1 - u) ** 2, col); } });
  },
};

// ---------- 被動卡什麼時候亮：回傳 [狀態, 層數]，0 = 不亮 ----------
const team = (who) => (who === 'me' || who === 'mate' ? 'me' : 'cpu');
const lead = (m, who) => { const a = team(who); return (m.score[a] || 0) - (m.score[a === 'me' ? 'cpu' : 'me'] || 0); };
const on = (v, n = 0) => [v ? 1 : 0, n];
// 平常不亮、擊球時才閃一下的卡片（雷殛、鎖定是發動後的那一拍）
export const ON_HIT = new Set(['cannon', 'pinpoint', 'aegis', 'vampire', 'feather', 'laststand', 'anvil', 'cycle', 'thunder', 'lockon']);
export const STATE = {
  shackles: (s, c) => [s.unlocked ? 1 : -1, s.hits / c.hitsNeeded],
  gale: () => on(1),
  berserk: (s, c, m, w) => on(lead(m, w) < 0, min(5, -lead(m, w))),
  rhythm: (s) => on(s.rallyHits > 0, s.rallyHits),
  momentum: (s, c, m, w) => on(lead(m, w) > 0, lead(m, w)),
  mastery: (s) => on(s.buffTimer > 0),
  swallow: (s) => on(s.lowState),
  netlord: (s) => on(s.nearNet),
  skywalker: (s) => on(s.inAir),
  phoenix: (s) => on(s.buffTimer > 0),
  gambler: (s, c) => [s.roll < 0 ? -1 : s.roll > 0 ? 1 : 0, s.roll >= c.jackpotBoost ? 2 : 1],
  mirror: (s, c, m, w) => on(s.enemyActive || lead(m, w) <= -c.trailingDiff),
  acrobat: (s) => on(s.buffTimer > 0),
  baseline: (s) => on(s.backCourt),
  clutch: (s, c, m, w) => on(abs(lead(m, w)) <= c.tightDiff),
  assassin: (s, c) => on(s.rallyHits < c.earlyHits, c.earlyHits - s.rallyHits),
  ace: (s, c, m, w) => on(team(m.server) === team(w)),
  marathon: (s) => on(s.marathonOn),
  sniper: (s, c, m) => on(s.stillState && m.state === 'rally'),
  phantom: (s) => on(s.fastState),
  streak: (s) => on(s.streak > 0, s.streak),
  vengeance: (s) => on(s.lostLast),
  sideline: (s) => on(s.edgeState === 1),
  anchor: (s) => on(s.anchorState === 1),
  titan: (s) => on(s.highStam),
  breaker: (s) => on(s.oppState === 1),
  executioner: (s) => on(s.oppState === 1),
  counter: (s) => on(s.buffTimer > 0),
  combo: (s) => on(s.perfectStacks > 0, s.perfectStacks),
  duelist: (s) => on(s.duelOn),
  tide: (s) => [s.gs, 0],
  pendulum: (s) => [s.gs, 0],
  ember: (s) => on(s.gn > 0, s.gn),
  fulldraw: (s, c) => [s.gs === 1 ? 1 : s.hits > 0 ? -1 : 0, s.hits / c.cycleHits],
  reader: (s) => on(s.gs === 1),
  variation: (s) => on(s.gn > 0, s.gn),
  rampart: (s) => on(s.gs === 1),
  lure: (s) => on(s.gs === 1),
  silk: (s) => on(s.gs === 1),
  slowburn: (s) => on(1, s.gn),
  minimal: (s) => on(s.gn > 0, s.gn),
  resonance: (s) => on(s.gs === 1),
};
