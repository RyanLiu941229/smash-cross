import * as THREE from 'three';
import { RECIPES, STATE, ON_HIT, COLORS } from './skillfxCards.js?v=1';

// 技能特效引擎：發光粒子、拖尾光帶、環身能量罩、立體碎塊、角色輪廓光
// 每幀重畫（配方函式每幀擺一次），不必管理生成與回收；整套最多約 10 個 draw call，沒有技能亮著時為 0
// 每張卡長什麼樣子寫在 skillfxCards.js

const { sin, cos, min, max, floor, PI, hypot } = Math;
const TAU = PI * 2;
const HARD = ['smash', 'jumpSmash', 'halfSmash', 'drive'];
const HIT_TIME = 0.8;              // 擊球觸發的特效長度（秒）
const MAX_Q = 700, MAX_SHELL = 40, MAX_SOLID = 120;
const MAX_RIB = 5000;              // 光帶頂點上限
const TRAIL = 16;                  // 揮拍拖尾記幾點
const team = (who) => (who === 'me' || who === 'mate' ? 'me' : 'cpu');

const GLSL_NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.03 + 7.1) * 0.3 + noise(p * 4.1 + 3.7) * 0.15; }
  // 橫向可無縫接起來的雜訊（給繞一圈的能量罩用），n = 一圈幾格
  float wnoise(vec2 p, float n) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = mod(i.x, n), b = mod(i.x + 1.0, n);
    return mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), f.x), mix(hash(vec2(a, i.y + 1.0)), hash(vec2(b, i.y + 1.0)), f.x), f.y); }`;
// 預乘 alpha：add 越高越像光（疊加），越低越像實體；光芯自動偏白
const GLSL_OUT = `
  void emit(vec3 col, float a, float hot, float add) {
    a = clamp(a, 0.0, 1.0);
    if (a < 0.004) discard;
    add *= 0.62;                                  // 場地是綠的，疊加太多暖色會變黃綠
    vec3 c = mix(col, mix(col, vec3(1.0), 0.86), clamp(hot, 0.0, 1.0));
    gl_FragColor = vec4(c * a, a * (1.0 - add));
  }`;
const premul = {
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
};

// ---------- 粒子與地面陣紋（全部用算式畫，放多大都銳利） ----------
export const Q = {
  orb: 0, streak: 1, ring: 2, flare: 3, smoke: 4, flame: 5, slash: 6, rune: 7, leaf: 8, flake: 9, pillar: 10, eclipse: 11, eye: 12, pool: 13, note: 14, yin: 15,
};
const quadFrag = `
  uniform float uT; varying vec2 vP; varying vec4 vC; flat varying vec4 vD;
  ${GLSL_NOISE} ${GLSL_OUT}
  const float TAU = 6.2831853;
  float glow(float d, float w) { return exp(-d * d / (w * w)) + 0.32 * exp(-abs(d) / (w * 3.2)); }
  float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
  float polyEdge(vec2 p, float n, float r, float off) { float a = atan(p.x, p.y) + off, s = TAU / n; a = mod(a, s) - s * 0.5; return cos(a) * length(p) - r * cos(s * 0.5); }
  float runeAt(vec2 p, float n, float st) {
    float d = length(p), a = atan(p.x, p.y), g = 0.0, w = 0.014;
    if (st < 0.5) { g = max(glow(polyEdge(p, n, 0.78, 0.0), w), glow(polyEdge(p, n, 0.78, TAU / n * 0.5), w)); g = max(g, glow(d - 0.36, w)); }
    else if (st < 1.5) { float s = mod(a + TAU / n * 0.5, TAU / n) - TAU / n * 0.5; g = glow(sin(s) * d, w) * step(0.3, d) * step(d, 0.78); g = max(g, glow(d - 0.3, w)); g = max(g, glow(length(vec2(sin(s) * d, cos(s) * d - 0.78)) - 0.07, w)); }
    else if (st < 2.5) { float r = 0.3 + 0.46 * pow(abs(cos(a * n * 0.5)), 0.7); g = glow((d - r) * 0.7, w) + 0.18 * smoothstep(r, 0.1, d); }
    else if (st < 3.5) { float s = a / TAU * n + d * 1.5 - uT * 0.5; s = abs(fract(s) - 0.5) * TAU / n * d; g = glow(s, 0.02 + 0.05 * d) * smoothstep(0.86, 0.3, d); }
    else if (st < 4.5) { float s = mod(a + TAU / 24.0, TAU / 12.0) - TAU / 24.0; g = glow(sin(s) * d, 0.013) * step(0.66, d) * step(d, 0.8);
      float h1 = uT * 2.4, h2 = uT * 0.4; g = max(g, glow(seg(p, vec2(0.0), vec2(sin(h1), cos(h1)) * 0.62), 0.016)); g = max(g, glow(seg(p, vec2(0.0), vec2(sin(h2), cos(h2)) * 0.4), 0.024)); }
    else if (st < 5.5) { g = max(glow(d - 0.62, w), glow(d - 0.3, w)); vec2 q = abs(p); g = max(g, glow(min(q.x, q.y), w) * step(0.16, d) * step(d, 0.95)); g = max(g, glow(d, 0.05)); }
    else if (st < 6.5) { float c = 1.0; for (int i = 0; i < 7; i++) { float t = (float(i) + 0.5 * hash(vec2(float(i), n))) / 7.0 * TAU; vec2 dir = vec2(sin(t), cos(t)); float al = dot(p, dir), ac = dot(p, vec2(dir.y, -dir.x)) + (noise(vec2(al * 7.0, float(i) * 9.0 + n)) - 0.5) * 0.28 * al;
        c = min(c, abs(ac) / (1.02 - min(al, 1.0)) + step(al, 0.0) * 9.0 + smoothstep(0.75, 1.0, al)); } g = glow(c, 0.022) * 1.2; }
    else { float r = fract(d * n - uT * 0.35); g = glow((r - 0.5) / n, 0.02) * smoothstep(1.0, 0.2, d); }
    if (st < 5.5 && st > -0.5 && (st < 2.5 || st > 3.5)) { g = max(g, glow(d - 0.93, 0.013)); float s = fract(a / TAU * n * 6.0) - 0.5; g = max(g, 0.7 * smoothstep(0.12, 0.05, abs(s)) * step(0.85, d) * step(d, 0.92)); }
    return g;
  }
  void main() {
    vec2 p = vP; float A = vD.y, B = vD.z, C = vD.w, d = length(p), a = 0.0, hot = 0.0, add = 0.75; vec3 col = vC.rgb;
    int k = int(vD.x + 0.5);
    if (k == 0) { a = exp(-d * d * 4.5) * smoothstep(1.0, 0.6, d); hot = smoothstep(0.42, 0.0, d) * (1.0 - A); add = 0.9; }
    else if (k == 1) { float t = (p.x + 1.0) * 0.5, w = 0.55 * pow(t, 0.8) * smoothstep(1.0, 0.9, t); float e = p.y / max(w, 0.001); a = exp(-e * e * 2.2) * smoothstep(0.0, 0.35, t) * step(0.001, w); hot = exp(-e * e * 9.0) * t; add = 0.7; }
    else if (k == 2) { float w = 0.012 + A; float an = B > 0.0 ? fract(atan(p.x, p.y) / TAU + C) : 1.0; float arc = B > 0.0 ? smoothstep(1.0 - B, 1.0, an) : 1.0; float g = glow(d - 0.8, w); a = g * arc * smoothstep(1.0, 0.94, d); hot = smoothstep(0.75, 1.2, g) * arc; add = 0.6; }
    else if (k == 3) { vec2 q = abs(p); float f = pow(max(0.0, 1.0 - q.x), 3.0) * exp(-q.y * 22.0) + pow(max(0.0, 1.0 - q.y), 3.0) * exp(-q.x * 22.0) + exp(-d * d * 26.0); a = f; hot = f * 0.8; add = 0.85; }
    else if (k == 4) { float n = fbm(p * 1.7 + B + vec2(0.0, -uT * 0.35)); a = smoothstep(A, A + 0.4, (1.0 - d) * 0.75 + (n - 0.42) * 1.1) * smoothstep(1.0, 0.75, d) * 0.85; col *= 0.72 + n * 0.6; add = C; }
    else if (k == 5) { float y = (p.y + 1.0) * 0.5; float n = fbm(vec2(p.x * 1.8, y * 1.8 - uT * 2.6) + A); float w = 0.62 * pow(max(0.0, 1.0 - y), 0.75) * smoothstep(-0.02, 0.22, y); float m = w - abs(p.x + (n - 0.5) * 0.7 * y) + (n - 0.55) * 0.45; a = smoothstep(0.0, 0.16, m) * smoothstep(0.0, 0.1, y); hot = smoothstep(0.2, 0.62, m) * 0.85; col *= 0.75 + smoothstep(0.0, 0.3, m) * 0.45; add = 0.45; }
    else if (k == 6) { vec2 q = p + vec2(0.0, 0.62); float r = length(q), an = atan(q.x, q.y); float t = (an + 0.95) / 1.9; float w = 0.2 * sin(clamp(t, 0.0, 1.0) * 3.14159); float m = 1.0 - abs(r - 1.28) / max(w, 0.001); float sw = smoothstep(A * 1.8 - 0.85, A * 1.8, t) * (1.0 - smoothstep(A * 1.8, A * 1.8 + 0.06, t)); a = smoothstep(0.0, 0.5, m) * sw; hot = smoothstep(0.5, 1.0, m); add = 0.55; }
    else if (k == 7) { float g = runeAt(p, A, B); float an = fract(atan(p.x, p.y) / TAU + 0.5); float rv = smoothstep(an - 0.02, an + 0.06, C * 1.1) * smoothstep(1.0, 0.97, d); a = g * rv * 0.95 + 0.07 * smoothstep(1.0, 0.0, d) * C; hot = smoothstep(0.7, 1.25, g) * 0.8; add = 0.5; }
    else if (k == 8) { float y = p.y, w = A * (1.0 - y * y) * (1.0 - 0.35 * y); float m = w - abs(p.x + 0.12 * y * y); a = smoothstep(0.0, 0.05, m); float rib = smoothstep(0.045, 0.0, abs(p.x + 0.12 * y * y)); hot = rib * 0.75 + smoothstep(0.09, 0.0, m) * 0.5; col *= 0.75 + 0.45 * (y * 0.5 + 0.5); add = 0.15; }
    else if (k == 9) { float an = atan(p.x, p.y), s = TAU / 6.0; an = abs(mod(an + s * 0.5, s) - s * 0.5); vec2 q = vec2(sin(an), cos(an)) * d; float g = glow(q.x, 0.03) * step(q.y, 0.9); for (int i = 1; i < 4; i++) { float h = float(i) * 0.24; g = max(g, glow(seg(q, vec2(0.0, h), vec2(0.18, h + 0.17)), 0.028)); } a = g * smoothstep(1.0, 0.85, d); hot = g * 0.8; add = 0.5; }
    else if (k == 10) { float y = (p.y + 1.0) * 0.5; float n = noise(vec2(p.x * 5.0 + A, y * 1.5 - uT * 1.5)); a = exp(-p.x * p.x * 4.0) * pow(1.0 - y, 0.9) * (0.45 + n * 0.75) * smoothstep(0.0, 0.03, y); hot = exp(-p.x * p.x * 22.0) * (1.0 - y); add = 0.8; }
    else if (k == 11) { float n = fbm(vec2(atan(p.x, p.y) * 2.2, d * 2.0 - uT * 0.7)); float co = exp(-max(0.0, d - 0.5) * 7.0) * (0.55 + n) * smoothstep(1.0, 0.7, d); float disc = smoothstep(0.51, 0.49, d); a = max(co, disc); col = mix(col, vec3(0.05, 0.02, 0.09), disc); hot = (1.0 - disc) * smoothstep(0.62, 0.5, d); add = mix(0.6, 0.0, disc); }
    else if (k == 12) { float o = max(0.02, A); float lid = 0.5 * o * (1.0 - p.x * p.x * 1.2); float g = glow(abs(p.y) - lid, 0.03) * step(abs(p.x), 0.92); float ir = glow(d - 0.27, 0.035) * step(abs(p.y), lid) + exp(-d * d * 60.0); a = max(g, ir) + 0.14 * step(abs(p.y), lid) * step(abs(p.x), 0.9); hot = max(g, ir) * 0.55; add = 0.5; }
    else if (k == 13) { float n = fbm(p * 2.0 + vec2(uT * 0.2, B)); a = smoothstep(1.0, 0.55, d + (n - 0.5) * 0.45) * 0.9; float e = smoothstep(0.35, 0.0, a) * a; hot = A * smoothstep(0.55, 0.9, n) * 0.6; add = A; }
    else if (k == 14) { float g = length((p - vec2(-0.2, -0.55)) * vec2(0.85, 1.15)) - 0.24; g = min(g, seg(p, vec2(0.04, -0.5), vec2(0.04, 0.62)) - 0.045); g = min(g, seg(p, vec2(0.04, 0.62), vec2(0.46, 0.22)) - 0.075); a = smoothstep(0.03, 0.0, g) + 0.45 * exp(-max(g, 0.0) * 7.0); hot = smoothstep(0.0, -0.07, g) * 0.8; add = 0.45; }
    else { float R = 0.84, h = R * 0.5; float u = length(p - vec2(0.0, h)), l = length(p + vec2(0.0, h)); float w = u < h ? 1.0 : l < h ? 0.0 : step(0.0, p.x); w = u < h * 0.26 ? 0.0 : l < h * 0.26 ? 1.0 : w; float rim = glow(d - R, 0.018); float n = fbm(p * 3.0 - uT * 0.3); a = max(smoothstep(R, R - 0.02, d) * mix(0.62, 0.5 + n * 0.3, w), rim * smoothstep(1.0, 0.95, d)); col = mix(mix(vec3(0.03, 0.08, 0.09), col, w), col, rim); hot = max(w * 0.45 * smoothstep(R, R - 0.02, d), rim * 0.7); add = w * 0.4; }
    emit(col, a * vC.a, hot, add);
  }`;

// ---------- 環身能量罩 ----------
export const SHELL = { wind: 0, fire: 1, net: 2, hex: 3, water: 4, rays: 5, bars: 6, ecg: 7, brick: 8, bands: 9, drops: 10, mist: 11 };
const shellFrag = `
  uniform float uT; varying vec2 vU; varying vec4 vC; flat varying vec3 vD; varying float vF;
  ${GLSL_NOISE} ${GLSL_OUT}
  float ln(float d, float w) { return exp(-d * d / (w * w)) + 0.28 * exp(-abs(d) / (w * 3.0)); }
  void main() {
    float u = vU.x, v = vU.y, A = vD.y, B = vD.z, a = 0.0, hot = 0.0, add = 0.6; vec3 col = vC.rgb; int k = int(vD.x + 0.5);
    float ends = smoothstep(0.0, 0.12, v) * smoothstep(1.0, 0.75, v);
    if (k == 0) { float n = wnoise(vec2(u * A + v * B - uT * 2.6, v * 7.0), A); float n2 = wnoise(vec2(u * A * 2.0 + v * B * 2.0 - uT * 4.4, v * 15.0), A * 2.0); a = (smoothstep(0.58, 0.95, n) * 0.8 + smoothstep(0.72, 1.0, n2) * 0.7) * ends; hot = smoothstep(0.85, 1.0, n); }
    else if (k == 1) { float n = wnoise(vec2(u * A, v * 2.2 - uT * 2.4), A) * 0.62 + wnoise(vec2(u * A * 2.0, v * 4.5 - uT * 4.2), A * 2.0) * 0.38; float m = (1.0 - v) * 1.05 + (n - 0.62) * 1.25 - 0.22; a = smoothstep(0.0, 0.22, m) * smoothstep(0.0, 0.05, v); hot = smoothstep(0.45, 1.0, m) * 0.5; col *= 0.8 + 0.4 * smoothstep(0.0, 0.4, m); add = 0.4; }
    else if (k == 2) { float x = abs(fract(u * A + v * 0.0) - 0.5), y = abs(fract(v * B) - 0.5); float g = max(ln((0.5 - x) / A * 9.0, 0.09), ln((0.5 - y) / B * 2.0, 0.045)); float nd = ln(length(vec2((0.5 - x) / A * 9.0, (0.5 - y) / B * 2.0)), 0.13); float sc = exp(-pow((fract(uT * 0.45) * 1.5 - 0.25 - v) * 7.0, 2.0)); a = (g * (0.3 + sc * 0.6) + nd * 0.4) * (1.0 - v * 0.45) * smoothstep(0.0, 0.04, v) * smoothstep(1.0, 0.94, v); hot = nd * 0.7 + sc * g * 0.7; }
    else if (k == 3) { vec2 q = vec2(u * A, v * B); const vec2 s = vec2(1.0, 1.7320508); vec2 h1 = mod(q, s) - s * 0.5, h2 = mod(q + s * 0.5, s) - s * 0.5; vec2 h = dot(h1, h1) < dot(h2, h2) ? h1 : h2; h = abs(h); float e = 0.5 - max(dot(h, normalize(s)), h.x); float id = hash(floor((q - h) * 3.0)); float pl = 0.5 + 0.5 * sin(uT * 3.0 + v * 9.0); a = (ln(e, 0.055) * (0.5 + 0.5 * pl) + 0.1) * ends; hot = ln(e, 0.03) * pl * 0.6; }
    else if (k == 4) { float cr = 0.52 + 0.17 * sin(u * 18.85 - uT * 3.2) + 0.1 * sin(u * 31.4 + uT * 2.1); float m = cr - v; a = smoothstep(0.0, 0.03, m) * (0.28 + 0.5 * v); float foam = ln(m, 0.05); a = max(a, foam * 0.95); float ca = wnoise(vec2(u * 14.0 + uT * 0.6, v * 6.0 - uT), 14.0); hot = foam * 0.85 + smoothstep(0.7, 0.95, ca) * 0.45 * step(0.0, m); add = 0.2; }
    else if (k == 5) { float n = wnoise(vec2(u * A + uT * 0.4, 1.0), A); a = pow(n, 2.2) * pow(1.0 - v, 1.3) * smoothstep(0.0, 0.03, v); hot = smoothstep(0.7, 1.0, n) * (1.0 - v) * 0.7; add = 0.8; }
    else if (k == 6) { float b = floor(u * A), f = abs(fract(u * A) - 0.5); float h = B * (0.35 + 0.65 * noise(vec2(b * 3.7, uT * 5.0))); float s = fract(v * 11.0); a = smoothstep(0.38, 0.32, f) * step(floor(v * 11.0) / 11.0, h) * smoothstep(0.06, 0.14, s) * 0.85; hot = smoothstep(h - 0.14, h, v) * 0.75; add = 0.35; }
    else if (k == 7) { float x = fract(u * A - uT * 0.55) ; float y = 0.5; y += 0.4 * exp(-pow((x - 0.5) * 26.0, 2.0)) - 0.28 * exp(-pow((x - 0.56) * 30.0, 2.0)) - 0.14 * exp(-pow((x - 0.43) * 30.0, 2.0)) + 0.07 * exp(-pow((x - 0.75) * 14.0, 2.0)); float dv = abs(v - y); float sl = 1.0 + 9.0 * exp(-pow((x - 0.51) * 11.0, 2.0)); float g = ln(dv / sl, 0.022); a = g * (0.35 + 0.65 * smoothstep(0.2, 0.75, x)); hot = g * 0.8 * smoothstep(0.4, 0.6, x); }
    else if (k == 8) { float r = floor(v * B); vec2 q = vec2(u * A + mod(r, 2.0) * 0.5, v * B); vec2 f = abs(fract(q) - 0.5); float e = min(0.5 - f.x, (0.5 - f.y) * 0.6); float id = hash(floor(q)); float ap = smoothstep(id * 0.6, id * 0.6 + 0.35, C_REVEAL); a = (0.24 + ln(e, 0.05) * 0.85 + id * 0.16) * ap * smoothstep(0.5, 0.36, abs(u - 0.5)); hot = ln(e, 0.03) * 0.5; add = 0.3; }
    else if (k == 9) { float f = fract(v * A - uT * B); a = ln(f - 0.5, 0.07) * ends; hot = ln(f - 0.5, 0.04) * 0.7; }
    else if (k == 10) { float x = floor(u * A), sp = 0.6 + hash(vec2(x, 2.0)); float f = fract(v + uT * sp * B + hash(vec2(x, 9.0))); float w = abs(fract(u * A) - 0.5); a = smoothstep(0.75, 0.97, 1.0 - f) * exp(-w * w * 40.0) * ends * 1.1; hot = smoothstep(0.93, 1.0, 1.0 - f); }
    else { float n = wnoise(vec2(u * A - uT * 0.35, v * 3.0 - uT * 0.5), A) * 0.65 + wnoise(vec2(u * A * 2.0 + uT * 0.3, v * 6.0 - uT * 0.8), A * 2.0) * 0.35; a = smoothstep(0.35, 0.85, n) * ends * 0.75; add = B; }
    emit(col, a * vC.a * vF, hot, add);
  }`.replace('C_REVEAL', 'min(1.0, vC.a * 1.6)');

function instanced(geoBase, attrs, maxN, mat) {
  const stride = attrs.reduce((s, [, n]) => s + n, 0);
  const buf = new Float32Array(maxN * stride);
  const ib = new THREE.InstancedInterleavedBuffer(buf, stride);
  ib.setUsage(THREE.DynamicDrawUsage);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(geoBase.index);
  for (const [k, v] of Object.entries(geoBase.attributes)) g.setAttribute(k, v);
  let o = 0;
  for (const [n, s] of attrs) { g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, s, o)); o += s; }
  g.instanceCount = 0;
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.visible = false;
  return {
    mesh, buf, stride, maxN, n: 0,
    begin() { this.n = 0; },
    slot() { return this.n >= this.maxN ? -1 : this.n++ * stride; },
    end() {
      g.instanceCount = this.n; mesh.visible = this.n > 0;
      if (this.n) { ib.clearUpdateRanges(); ib.addUpdateRange(0, this.n * stride); ib.needsUpdate = true; }
    },
  };
}

// ---------- 立體物件 ----------
function solidGeos() {
  const flat = (g) => { const n = g.index ? g.toNonIndexed() : g; n.computeVertexNormals(); const o = new THREE.BufferGeometry(); o.setAttribute('position', n.attributes.position); o.setAttribute('normal', n.attributes.normal); return o; };
  const jitter = (g, k) => { const p = g.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const h = sin(v.x * 12.9 + v.y * 78.2 + v.z * 37.7) * 43758.5; v.multiplyScalar(1 + (h - floor(h) - 0.5) * k); p.setXYZ(i, v.x, v.y, v.z); } return g; };
  // 鍊環：拉長的圓環
  const link = new THREE.TorusGeometry(0.3, 0.1, 6, 14); { const p = link.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.sign(Math.round(p.getX(i) * 50)) * 0.17); }
  // 刀身：菱形截面、一頭尖
  const blade = new THREE.CylinderGeometry(0.0, 0.14, 0.78, 4); blade.scale(1, 1, 0.32); blade.translate(0, 0.25, 0);
  const guard = new THREE.BoxGeometry(0.42, 0.07, 0.1); guard.translate(0, -0.16, 0);
  const grip = new THREE.BoxGeometry(0.07, 0.26, 0.07); grip.translate(0, -0.32, 0);
  const merge = (...gs) => { const f = gs.map(flat), o = new THREE.BufferGeometry(); for (const k of ['position', 'normal']) o.setAttribute(k, new THREE.Float32BufferAttribute(f.flatMap((g) => [...g.attributes[k].array]), 3)); return o; };
  const crystal = new THREE.OctahedronGeometry(0.5, 0); crystal.scale(0.42, 1, 0.42);
  const head = new THREE.BoxGeometry(0.62, 0.36, 0.36), shaft = new THREE.CylinderGeometry(0.045, 0.045, 0.8, 6); head.translate(0, 0.4, 0);
  // 皇冠：一圈尖角
  const crown = new THREE.CylinderGeometry(0.54, 0.44, 0.4, 12, 1, true); { const p = crown.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setY(i, i % 2 ? 0.42 : 0.02); }
  const anvil = merge(new THREE.CylinderGeometry(0.3, 0.52, 0.62, 6), (() => { const t = new THREE.TorusGeometry(0.17, 0.05, 5, 10); t.translate(0, 0.42, 0); return t; })());
  const gear = (() => { const s = new THREE.Shape(); for (let i = 0; i < 32; i++) { const a = (i / 32) * TAU, r = i % 4 < 2 ? 0.5 : 0.38; s[i ? 'lineTo' : 'moveTo'](cos(a) * r, sin(a) * r); } s.closePath(); const h = new THREE.Path(); h.absarc(0, 0, 0.17, 0, TAU, true); s.holes.push(h); const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: false, curveSegments: 10 }); g.translate(0, 0, -0.06); return g; })();
  return {
    link: flat(link), rock: flat(jitter(new THREE.IcosahedronGeometry(0.5, 0), 0.5)), crystal: flat(crystal), cube: flat(new THREE.BoxGeometry(1, 1, 1)),
    sword: merge(blade, guard, grip), ball: (() => { const g = new THREE.SphereGeometry(0.5, 14, 10); const n = g.toNonIndexed(); const o = new THREE.BufferGeometry(); o.setAttribute('position', n.attributes.position); o.setAttribute('normal', n.attributes.normal); return o; })(),
    hammer: merge(head, shaft), coin: merge(...(() => { const a = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 18), b = new THREE.TorusGeometry(0.44, 0.075, 5, 18), c = new THREE.CylinderGeometry(0.2, 0.2, 0.17, 4); a.rotateX(PI / 2); c.rotateX(PI / 2); return [a, b, c]; })()), crown: flat(crown), anvil, gear: flat(gear),
  };
}
const solidMat = () => new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  vertexShader: `
    attribute vec4 iC; varying vec3 vN, vV; varying vec4 vC;
    void main() { vec4 w = instanceMatrix * vec4(position, 1.0); vec4 mv = viewMatrix * w; mat3 m = mat3(instanceMatrix);
      vec3 s2 = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
      vN = mat3(viewMatrix) * (m * (normal / max(s2, vec3(1e-8)))); vV = -mv.xyz; vC = iC; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `
    varying vec3 vN, vV; varying vec4 vC;
    void main() { vec3 n = normalize(vN), v = normalize(vV); if (dot(n, v) < 0.0) n = -n;
      float l = dot(n, normalize(vec3(-0.35, 0.85, 0.4))); float b = l > 0.45 ? 1.0 : l > 0.0 ? 0.74 : 0.5;
      float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.0);
      vec3 c = vC.rgb * mix(b, 1.0, vC.a * 0.35) + mix(vC.rgb, vec3(1.0), 0.5) * rim * (0.25 + vC.a * 0.9) + vC.rgb * vC.a * 0.18;
      gl_FragColor = vec4(c, 1.0); }`,
});

const HEXCOL = new Map();
export function rgb(hex) {
  let c = HEXCOL.get(hex);
  if (!c) { const v = parseInt(hex.slice(1), 16); c = [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; HEXCOL.set(hex, c); }
  return c;
}
const NONE = [0, 0];
function stateOf(st, m, who) {
  const c = st.card;
  if (c.kind !== 'active') return STATE[c.id]?.(st, c, m, who) ?? NONE;
  if (st.active > 0) {
    if (c.id === 'roulette') return [st.dynamicBoost < 0 ? -1 : 1, st.dynamicBoost >= c.jackpotBoost ? 2 : 1];
    return [1, st.dynamicBoost || 0];
  }
  return st.after > 0 ? [-1, 0] : NONE;
}

export class SkillFx {
  constructor(scene) {
    this.uT = { value: 0 };
    const uniforms = { uT: this.uT };
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.q = instanced(quad, [['iP', 3], ['iR', 3], ['iU', 3], ['iC', 4], ['iD', 4]], MAX_Q, new THREE.ShaderMaterial({
      ...premul, uniforms,
      vertexShader: `attribute vec3 iP, iR, iU; attribute vec4 iC, iD; varying vec2 vP; varying vec4 vC; flat varying vec4 vD;
        void main() { vP = position.xy; vC = iC; vD = iD; gl_Position = projectionMatrix * viewMatrix * vec4(iP + iR * position.x + iU * position.y, 1.0); }`,
      fragmentShader: quadFrag,
    }));
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 48, 6, true);
    cyl.translate(0, 0.5, 0);
    this.s = instanced(cyl, [['iP', 3], ['iS', 4], ['iC', 4], ['iD', 3]], MAX_SHELL, new THREE.ShaderMaterial({
      ...premul, uniforms,
      // iS = 底半徑、頂半徑、高、旋轉
      vertexShader: `attribute vec3 iP, iD; attribute vec4 iS, iC; varying vec2 vU; varying vec4 vC; flat varying vec3 vD; varying float vF;
        void main() { vU = uv; vC = iC; vD = iD; float r = mix(iS.x, iS.y, position.y), c = cos(iS.w), s = sin(iS.w);
          vec3 p = vec3(position.x * c + position.z * s, 0.0, position.z * c - position.x * s); vec3 w = iP + vec3(p.x * r, position.y * iS.z, p.z * r);
          vec3 v = normalize(cameraPosition - w); float nv = abs(dot(normalize(p), v)); vF = mix(1.0, 0.45, smoothstep(0.5, 1.0, nv)) * smoothstep(0.0, 0.18, nv + 0.06);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: shellFrag,
    }));

    // 光帶：全部接在同一條幾何裡
    const rg = new THREE.BufferGeometry();
    this.rp = new Float32Array(MAX_RIB * 3); this.rc = new Float32Array(MAX_RIB * 4); this.ru = new Float32Array(MAX_RIB * 3);
    [['position', this.rp, 3], ['aC', this.rc, 4], ['aU', this.ru, 3]].forEach(([n, a, s]) => { const at = new THREE.BufferAttribute(a, s); at.setUsage(THREE.DynamicDrawUsage); rg.setAttribute(n, at); });
    this.ri = new Uint16Array(MAX_RIB * 3);
    const ix = new THREE.BufferAttribute(this.ri, 1); ix.setUsage(THREE.DynamicDrawUsage); rg.setIndex(ix);
    this.rib = new THREE.Mesh(rg, new THREE.ShaderMaterial({
      ...premul, uniforms,
      vertexShader: 'attribute vec4 aC; attribute vec3 aU; varying vec4 vC; varying vec3 vU; void main() { vC = aC; vU = aU; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      // aU = 長度方向、寬度方向、風格（0 光束、1 緞帶、2 霧狀）
      fragmentShader: `uniform float uT; varying vec4 vC; varying vec3 vU; ${GLSL_NOISE} ${GLSL_OUT}
        void main() { float y = vU.y; if (vU.z < 0.5) { float g = exp(-y * y * 5.0); emit(vC.rgb, g * vC.a, exp(-y * y * 26.0) * 0.8 * vC.a, 0.6); }
          else if (vU.z < 1.5) { float f = 0.62 + 0.38 * sin(vU.x * 16.0 - uT * 3.0); emit(vC.rgb * (0.72 + 0.4 * f), smoothstep(1.0, 0.86, abs(y)) * vC.a * 0.92, smoothstep(0.72, 0.95, abs(y)) * 0.6 + f * 0.12, 0.12); }
          else { float n = fbm(vec2(vU.x * 7.0 - uT * 1.6, y * 1.6)); emit(vC.rgb * (0.7 + n * 0.6), smoothstep(0.25, 0.75, n * (1.0 - y * y) * 1.5) * vC.a, 0.0, 0.3); } }`,
    }));
    this.rib.frustumCulled = false; this.rib.visible = false;

    this.solids = {};
    const sm = solidMat();
    const group = new THREE.Group();
    for (const [n, g] of Object.entries(solidGeos())) {
      const mesh = new THREE.InstancedMesh(g, sm, MAX_SOLID);
      const col = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SOLID * 4), 4);
      col.setUsage(THREE.DynamicDrawUsage); mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('iC', col);
      mesh.frustumCulled = false; mesh.visible = false; mesh.count = 0;
      this.solids[n] = mesh; group.add(mesh);
    }
    this.s.mesh.renderOrder = 3; this.q.mesh.renderOrder = 4; this.rib.renderOrder = 5;
    group.add(this.s.mesh, this.q.mesh, this.rib);
    scene.add(group);

    this.right = [1, 0, 0]; this.up = [0, 1, 0]; this.back = [0, 0, 1];
    this.mat = new THREE.Matrix4(); this.eu = new THREE.Euler(); this.qt = new THREE.Quaternion(); this.v1 = new THREE.Vector3(); this.v2 = new THREE.Vector3();
    this.glowC = new THREE.Color();
    this.off = new Set();
    this.initPen();
    this.reset();
  }

  reset() {
    this.mem = new WeakMap();
    this.track = {};
    this.begin(); this.flush();
    for (const P of Object.values(this.m?.P || {})) P?.setGlow?.(null, 0);
  }

  // 第一次出現時才編譯著色器會頓一下：開賽時先畫過一次
  warm(renderer, scene, camera) {
    const list = [this.s.mesh, this.q.mesh, this.rib, ...Object.values(this.solids)];
    list.forEach((o) => { o.visible = true; });
    renderer.compile(scene, camera);
    list.forEach((o) => { o.visible = false; });
  }

  // 擊球當下由 match 呼叫（在技能結算之前，才看得出一次性技能是這一拍用掉的）
  onHit(m, who, type) {
    for (const st of m.skillSlots[who] || []) {
      if (!st || (st.card.kind === 'active' && st.active <= 0)) continue;
      const g = this.memo(st);
      g.hit = 0; g.hard = HARD.includes(type); g.fired = !!st.card.oneShot;
      g.hp = [m.pos.x, m.pos.y, m.pos.z];
    }
  }

  memo(st) {
    let g = this.mem.get(st);
    if (!g) { g = { k: 0, t: 0, s: 0, n: 0, hit: -1, hard: false, fired: false, active: 0, hp: [0, 0, 0] }; this.mem.set(st, g); }
    return g;
  }

  begin() { this.q.begin(); this.s.begin(); this.rv = 0; this.rx = 0; for (const n in this.solids) this.solids[n].count = 0; }

  flush() {
    this.q.end(); this.s.end();
    this.rib.visible = this.rv > 0;
    if (this.rv) {
      const g = this.rib.geometry; g.setDrawRange(0, this.rx);
      for (const [n, s] of [['position', 3], ['aC', 4], ['aU', 3]]) { const a = g.attributes[n]; a.clearUpdateRanges(); a.addUpdateRange(0, this.rv * s); a.needsUpdate = true; }
      g.index.clearUpdateRanges(); g.index.addUpdateRange(0, this.rx); g.index.needsUpdate = true;
    }
    for (const n in this.solids) {
      const o = this.solids[n]; o.visible = o.count > 0;
      if (o.count) { o.instanceMatrix.needsUpdate = true; o.geometry.attributes.iC.needsUpdate = true; }
    }
  }

  quad(kind, x, y, z, r, u, a, col, A, B, C) {
    if (a <= 0.01) return;
    const o = this.q.slot(); if (o < 0) return;
    const b = this.q.buf, c = rgb(col);
    b[o] = x; b[o + 1] = y; b[o + 2] = z; b[o + 3] = r[0]; b[o + 4] = r[1]; b[o + 5] = r[2]; b[o + 6] = u[0]; b[o + 7] = u[1]; b[o + 8] = u[2];
    b[o + 9] = c[0]; b[o + 10] = c[1]; b[o + 11] = c[2]; b[o + 12] = min(1, a); b[o + 13] = kind; b[o + 14] = A; b[o + 15] = B; b[o + 16] = C;
  }

  // 配方用的畫筆。座標以角色腳底為原點：x 右、y 上、z 往球網
  initPen() {
    const S = this, e = {}, base = { x: 0, y: 0, z: 0, f: 1 }, R3 = [0, 0, 0], U3 = [0, 0, 0];
    e.set = (x, y, z, f) => { base.x = x; base.y = y; base.z = z; base.f = f; };
    // 面向鏡頭
    e.q = (kind, x, y, z, w, a, col, { h = w, rot = 0, A = 0, B = 0, C = 0 } = {}) => {
      const f = base.f, cs = cos(rot), sn = sin(rot), R = S.right, U = S.up;
      for (let i = 0; i < 3; i++) { R3[i] = (R[i] * cs + U[i] * sn) * w * 0.5; U3[i] = (U[i] * cs - R[i] * sn) * h * 0.5; }
      S.quad(Q[kind], base.x + x * f, base.y + y, base.z - z * f, R3, U3, a * e.alpha, col, A, B, C);
    };
    // 貼地（rot 順時針；不跟著跳起來）
    e.g = (kind, x, z, s, a, col, { rot = 0, A = 0, B = 0, C = 1, y = 0.03 } = {}) => {
      const f = base.f, cs = cos(rot) * s * 0.5, sn = sin(rot) * s * 0.5;
      R3[0] = cs * f; R3[1] = 0; R3[2] = sn * f; U3[0] = sn * f; U3[1] = 0; U3[2] = -cs * f;
      S.quad(Q[kind], base.x + x * f, y, base.z - z * f, R3, U3, a * e.alpha, col, A, B, C);
    };
    // 直立、面向球網
    e.v = (kind, x, y, z, w, a, col, { h = w, rot = 0, A = 0, B = 0, C = 0 } = {}) => {
      const f = base.f, cs = cos(rot), sn = sin(rot);
      R3[0] = cs * w * 0.5 * f; R3[1] = sn * w * 0.5; R3[2] = 0; U3[0] = -sn * h * 0.5 * f; U3[1] = cs * h * 0.5; U3[2] = 0;
      S.quad(Q[kind], base.x + x * f, base.y + y, base.z - z * f, R3, U3, a * e.alpha, col, A, B, C);
    };
    // 沿著方向拉長的光痕（頭在前）
    e.d = (kind, x, y, z, dx, dy, dz, len, w, a, col, o = {}) => {
      const f = base.f, l = hypot(dx, dy, dz) || 1, X = (dx / l) * f, Y = dy / l, Z = (-dz / l) * f, b = S.back;
      let ox = Y * b[2] - Z * b[1], oy = Z * b[0] - X * b[2], oz = X * b[1] - Y * b[0]; const q = hypot(ox, oy, oz) || 1; ox /= q; oy /= q; oz /= q;
      R3[0] = X * len * 0.5; R3[1] = Y * len * 0.5; R3[2] = Z * len * 0.5; U3[0] = ox * w * 0.5; U3[1] = oy * w * 0.5; U3[2] = oz * w * 0.5;
      S.quad(Q[kind], base.x + x * f, base.y + y, base.z - z * f, R3, U3, a * e.alpha, col, o.A || 0, o.B || 0, o.C || 0);
    };
    // 環身能量罩
    e.shell = (kind, y, r0, r1, h, a, col, A = 8, B = 2, spin = 0) => {
      if (a <= 0.01) return;
      const o = S.s.slot(); if (o < 0) return;
      const b = S.s.buf, c = rgb(col);
      b[o] = base.x; b[o + 1] = base.y + y; b[o + 2] = base.z; b[o + 3] = r0; b[o + 4] = r1; b[o + 5] = h; b[o + 6] = spin + (base.f > 0 ? PI : 0);
      b[o + 7] = c[0]; b[o + 8] = c[1]; b[o + 9] = c[2]; b[o + 10] = min(1, a * e.alpha); b[o + 11] = SHELL[kind]; b[o + 12] = A; b[o + 13] = B;
    };
    // 光帶：f(q) 回傳 [x, y, z]，q = 0 尾 → 1 頭；taper 1 = 尾巴收尖、2 = 兩頭收尖、0 = 不收
    const P0 = [0, 0, 0], P1 = [0, 0, 0], P2 = [0, 0, 0];
    e.rib = (n, f, w, a, col, { taper = 1, style = 0, world = false } = {}) => {
      if (a <= 0.01 || S.rv + n * 2 > MAX_RIB) return;
      const c = rgb(col), al = a * e.alpha, start = S.rv, get = (i, out) => {
        const p = f(i / (n - 1)); if (world) { out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; } else { out[0] = base.x + p[0] * base.f; out[1] = base.y + p[1]; out[2] = base.z - p[2] * base.f; }
      };
      get(0, P1); P0[0] = P1[0]; P0[1] = P1[1]; P0[2] = P1[2];
      for (let i = 0; i < n; i++) {
        if (i < n - 1) get(i + 1, P2);
        const dx = P2[0] - P0[0], dy = P2[1] - P0[1], dz = P2[2] - P0[2], b = S.back, q = i / (n - 1);
        let ox = dy * b[2] - dz * b[1], oy = dz * b[0] - dx * b[2], oz = dx * b[1] - dy * b[0]; const l = hypot(ox, oy, oz) || 1;
        const tp = taper === 1 ? q ** 0.7 * min(1, 0.12 + (1 - q) * 7) : taper === 2 ? sin(q * PI) ** (style === 1 ? 0.9 : 0.6) : 1, hw = (w * tp) / 2 / l, fade = taper === 1 ? q : taper === 2 ? min(1, sin(q * PI) * 2) : 1;
        ox *= hw; oy *= hw; oz *= hw;
        for (let sd = -1; sd <= 1; sd += 2) {
          const v = S.rv++, k = v * 3, m4 = v * 4;
          S.rp[k] = P1[0] + ox * sd; S.rp[k + 1] = P1[1] + oy * sd; S.rp[k + 2] = P1[2] + oz * sd;
          S.rc[m4] = c[0]; S.rc[m4 + 1] = c[1]; S.rc[m4 + 2] = c[2]; S.rc[m4 + 3] = min(1, al * fade);
          S.ru[k] = q; S.ru[k + 1] = sd; S.ru[k + 2] = style;
        }
        if (i < n - 1) { const t = start + i * 2; S.ri[S.rx++] = t; S.ri[S.rx++] = t + 1; S.ri[S.rx++] = t + 2; S.ri[S.rx++] = t + 1; S.ri[S.rx++] = t + 3; S.ri[S.rx++] = t + 2; }
        for (let j = 0; j < 3; j++) { P0[j] = P1[j]; P1[j] = P2[j]; }
      }
    };
    // 立體物件：s 可以是數字或 [x, y, z]，g = 發光程度。淡入淡出用大小表現
    e.solid = (kind, x, y, z, s, rx, ry, rz, col, g = 0.5) => {
      const o = S.solids[kind], i = o.count; if (i >= MAX_SOLID) return;
      const k = e.alphaK, f = base.f, c = rgb(col);
      const sx = (s[0] ?? s) * k, sy = (s[1] ?? s) * k, sz = (s[2] ?? s) * k; if (sx < 0.004) return;
      S.eu.set(rx, ry + (f > 0 ? 0 : PI), rz, 'YZX'); S.qt.setFromEuler(S.eu);
      S.mat.compose(S.v1.set(base.x + x * f, base.y + y, base.z - z * f), S.qt, S.v2.set(sx, sy, sz));
      S.mat.toArray(o.instanceMatrix.array, i * 16);
      o.geometry.attributes.iC.array.set([c[0], c[1], c[2], g], i * 4);
      o.count = i + 1;
    };
    // 角色輪廓光（同時有好幾張卡時取最亮的）
    e.glow = (col, k = 1) => { const G = S.glowOf[e.on]; if (G && k * e.alphaK > G.k) { G.k = k * e.alphaK; G.c = col; } };
    // 揮拍拖尾：動得快才看得到
    e.racket = (col, w = 0.3, a = 1) => {
      const T = S.track[e.who].tr; if (!T || T.length < 4) return;
      let L = 0; for (let i = 1; i < T.length; i++) L += hypot(T[i][0] - T[i - 1][0], T[i][1] - T[i - 1][1], T[i][2] - T[i - 1][2]);
      const vis = min(1, max(0, (L - 0.7) / 1.1)); if (vis <= 0) return;
      e.rib(T.length, (q) => T[Math.round((1 - q) * (T.length - 1))], w, a * vis, col, { world: true });
    };
    const around = (list, fn) => {
      const { x, y, z, f } = base, on = e.on;
      for (const w of list) { const r = S.m.P[w].root.position; e.on = w; e.set(r.x, S.m.jump[w].y, r.z, team(w) === 'me' ? 1 : -1); fn(w); }
      e.on = on; e.set(x, y, z, f);
    };
    e.foes = (fn) => around(S.m.teamMembers(team(e.who) === 'me' ? 'cpu' : 'me'), fn);
    e.team = (fn) => around(S.m.teamMembers(team(e.who)), fn);
    this.pen = e;
  }

  update(m, dt, camera) {
    this.m = m;
    this.uT.value = (this.uT.value + dt) % 600;
    const el = camera.matrixWorld.elements;
    for (let i = 0; i < 3; i++) { this.right[i] = el[i]; this.up[i] = el[4 + i]; this.back[i] = el[8 + i]; }
    this.begin();
    const e = this.pen;
    this.glowOf = {};
    for (const who of m.actors) this.glowOf[who] = { k: 0, c: '#ffffff' };
    for (const who of m.actors) {
      const slots = m.skillSlots[who] || [];
      if (!slots.some(Boolean)) continue;
      const P = m.P[who], r = P.root.position, f = team(who) === 'me' ? 1 : -1;
      const tr = (this.track[who] ??= { x: r.x, z: r.z, mx: 0, mz: 0, tr: [] });
      if (dt > 0) {
        const vx = (r.x - tr.x) * f, vz = -(r.z - tr.z) * f, l = hypot(vx, vz);
        if (l > 0.002) { const q = min(1, dt * 10); tr.mx += (vx / l - tr.mx) * q; tr.mz += (vz / l - tr.mz) * q; }
        tr.x = r.x; tr.z = r.z;
        if (P.racketHead) { const h = tr.tr.length >= TRAIL ? tr.tr.pop() : [0, 0, 0]; P.racketHead(this.v1); h[0] = this.v1.x; h[1] = this.v1.y; h[2] = this.v1.z; tr.tr.unshift(h); if (l > 0.8) tr.tr.length = 0; }
      }
      const head = tr.tr[0] || [r.x + 0.3 * f, 1.5, r.z];
      for (const st of slots) {
        const draw = st && RECIPES[st.card.id];
        if (!draw || this.off.has(st.card.id)) continue;
        const g = this.memo(st), [s, n] = stateOf(st, m, who);
        if (s) {
          if (g.s !== s || g.k <= 0 || st.active > g.active + 0.05) g.t = 0;      // 剛亮起、換邊或重新開啟：從頭播
          g.s = s; g.n = n;
        }
        g.active = st.active || 0;
        g.k = min(1, max(0, g.k + (s ? dt / 0.22 : -dt / 0.35)));
        g.t += dt;
        if (g.hit >= 0) { g.hit += dt / HIT_TIME; if (g.hit >= 1) { g.hit = -1; g.fired = false; } }
        const flash = g.hit >= 0 && ON_HIT.has(st.card.id);
        if (g.k <= 0 && !flash) continue;
        const fp = m.P[m.pickSiphonTarget(who)].root.position;
        e.who = e.on = who; e.y = m.jump[who].y; e.px = r.x * f; e.c = COLORS[st.card.id];
        e.t = g.t; e.k = g.k; e.s = g.s; e.n = g.n; e.h = g.hit; e.hard = g.hard; e.fired = g.fired;
        e.spd = m.speeds[who] || 0; e.mx = tr.mx; e.mz = tr.mz;
        e.left = st.active > 0 ? st.active / st.card.duration : 0;
        e.foe = [(fp.x - r.x) * f, 0, -(fp.z - r.z) * f];
        e.hand = [(head[0] - r.x) * f, head[1] - e.y, -(head[2] - r.z) * f];
        e.hp = [(g.hp[0] - r.x) * f, g.hp[1] - e.y, -(g.hp[2] - r.z) * f];
        e.alphaK = flash ? 1 : g.k;
        e.alpha = e.alphaK * (who === 'me' ? 0.9 : 1);        // 自己離鏡頭近，稍微淡一點不擋球
        e.set(r.x, e.y, r.z, f);
        try { draw(e); } catch (err) { console.error('[skillfx]', st.card.id, err); this.off.add(st.card.id); }   // 特效出錯只關掉那一張，不影響比賽
      }
    }
    for (const who of m.actors) { const G = this.glowOf[who], c = rgb(G.c); m.P[who].setGlow?.(this.glowC.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace), G.k); }
    this.flush();
  }
}
