import * as THREE from 'three';
import { crowdAmbience, setVolume, unlockAudio } from './ui/sound.js?v=4';
import { createCourt } from './scene/court.js?v=8';
import { createArena } from './scene/arena.js?v=8';
import { createPlayer } from './scene/player.js?v=4';
import { createShuttle } from './scene/shuttle.js?v=4';
import { DemoRally } from './scene/demo.js?v=4';
import { CameraRig } from './scene/camera.js?v=4';
import { initUI } from './ui/menu.js?v=22';
import { Input } from './game/input.js?v=4';
import { Match } from './game/match.js?v=21';
import { TouchControls, isTouchDevice } from './game/mobile.js?v=4';

let fpsT = 0, fpsN = 0, quality = 1.5;     // 手機解析度（自動調整，見 adaptQuality）
let lastSize = '';                         // 上次的畫布尺寸，沒變就不重設
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9fd4ff');
scene.fog = new THREE.Fog('#a9cdf2', 28, 60);

const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 200);   // near 不要太小，手機深度精度才夠

// 燈光
scene.add(new THREE.HemisphereLight('#e6f3ff', '#3b4670', 1.6));
const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
sun.position.set(-5, 12, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
scene.add(sun);

// 場景
const arena = createArena();
scene.add(arena.group);
scene.add(createCourt(renderer));

const me = createPlayer({ shirt: '#2f7bff', trim: '#ffffff', shorts: '#1c2a5c', hair: '#5a3420', hairStyle: 'ponytail', shoes: '#ffffff', racket: '#2fd3ff', accent: '#ff6fb5' });
const cpu = createPlayer({ shirt: '#ff4d5e', trim: '#ffd84a', shorts: '#2b2b38', hair: '#ff8a2a', hairStyle: 'spiky', shoes: '#ffd84a', racket: '#ffd84a' });
scene.add(me.root, cpu.root);

const shuttle = createShuttle();
scene.add(shuttle.root, shuttle.shadow);

let demo = new DemoRally(me, cpu, shuttle);
const rig = new CameraRig(camera);
const input = new Input(canvas);
const match = new Match({ scene, camera, rig, me, cpu, shuttle, input });

// ---------- 手機（觸控）模式 ----------
// 一碰到觸控螢幕就切換：角色自動跑位、用滑動擊球
function setTouchMode(on) {
  if (match.touchMode === on) return;
  match.touchMode = on;
  document.body.classList.toggle('touch', on);
  if (on) {
    // 手機效能：解析度與陰影品質降一點
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    resize();
  }
}
const touch = new TouchControls({
  onSwipe: (s) => match.onSwipe(s),
  onPreview: (s) => match.previewSwipe(s),
  onTouchMode: () => setTouchMode(true),
});
if (isTouchDevice()) setTouchMode(true);

// 手機開賽時試著全螢幕＋鎖定直向（不支援的瀏覽器就略過）
async function goFullscreen() {
  if (!match.touchMode) return;
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    await screen.orientation?.lock?.('portrait');
  } catch { /* iPhone Safari 等不支援 */ }
}

const ui = initUI({
  onStart: (settings) => { goFullscreen(); rig.setMode('game'); match.start(settings); touch.enabled = true; },
  onBack: () => { touch.enabled = false; match.stop(); rig.setMode('menu'); demo = new DemoRally(me, cpu, shuttle); },
  onPause: (p) => { match.setPaused(p); touch.enabled = !p && match.active; },
  onSettings: (s) => { input.sensitivity = s.sensitivity; setVolume(s); },
});

// 游標鎖定被解除（例如按 Esc）時自動暫停
input.onLockLost = () => { if (match.active && !match.paused) ui.pause(); };
input.sensitivity = ui.settings.sensitivity;
setVolume(ui.settings);
unlockAudio(ui.settings);

// 切到別的視窗時自動暫停
document.addEventListener('visibilitychange', () => {
  if (document.hidden && match.active && !match.paused) ui.pause();
});

// 手機上畫面太卡時自動降低解析度（每 2 秒檢查一次平均幀數）
function adaptQuality(dt) {
  if (!match.touchMode || document.hidden) return;
  fpsT += dt; fpsN++;
  if (fpsT < 2) return;
  const fps = fpsN / fpsT;
  fpsT = 0; fpsN = 0;
  // 只往下調、不再調回去（以前調上調下會讓畫面每 2 秒閃一次）；最多降兩次
  if (fps < 40 && quality > 1.0) { quality -= 0.25; resize(); }
}

function resize() {
  const pr = Math.min(window.devicePixelRatio, match?.touchMode ? quality : 2);
  const key = `${window.innerWidth}x${window.innerHeight}@${pr}`;
  if (key === lastSize) return;            // 尺寸沒變就不要重設畫布（重設會閃一下）
  lastSize = key;
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let time = 0;
let modalThrottle = 0;
// 臨界阻尼彈簧（同 Unity SmoothDamp）：位置和速度都連續
const camVel = { x: 0, z: 0 };
function smoothDamp(cur, target, vel, k, smoothTime, dt) {
  const omega = 2 / smoothTime, x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const temp = (vel[k] + omega * change) * dt;
  vel[k] = (vel[k] - omega * temp) * exp;
  return target + (change + temp) * exp;
}
function frame(now) {
  // 手機掉格時也照真實時間跑（以前每格最多算 1/20 秒，掉到 20 fps 以下遊戲就會變慢）
  const dt = Math.min((now - last) / 1000, 1 / 8);
  last = now;
  // 視窗開啟時降低背景 3D 重繪頻率，讓角色／難度／技能卡介面維持流暢 60fps
  if (!match.active && document.body.classList.contains('modal-open')) {
    modalThrottle += dt;
    if (modalThrottle < 0.14) { requestAnimationFrame(frame); return; }
    modalThrottle = 0;
  } else {
    modalThrottle = 0;
  }
  time += dt;
  crowdAmbience(ui.settings, match.active ? match.crowdLevel() : (document.hidden ? 0 : 0.3));
  if (match.active) match.update(dt);
  else demo.update(dt);
  arena.update(time);
  // 鏡頭平滑跟隨：用彈簧（速度連續），目標突然換位置也不會頓一下
  const fz = match.active ? match.cameraFocusZ() : me.root.position.z;
  rig.focusX = smoothDamp(rig.focusX, me.root.position.x, camVel, 'x', 0.32, dt);
  rig.focusZ = smoothDamp(rig.focusZ, fz, camVel, 'z', 0.38, dt);
  rig.update(dt, window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);
  adaptQuality(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 方便在主控台除錯
window.__game = { scene, camera, rig, renderer, match, input };
