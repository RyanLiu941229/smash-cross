import * as THREE from 'three';
import { crowdAmbience, setVolume, unlockAudio } from './ui/sound.js?v=4';
import { createCourt } from './scene/court.js?v=10';
import { createArena } from './scene/arena.js?v=10';
import { createPlayer, loadCharacters } from './scene/player.js?v=9';
import { createShuttle } from './scene/shuttle.js?v=4';
import { DemoRally } from './scene/demo.js?v=5';
import { CameraRig } from './scene/camera.js?v=5';
import { initUI } from './ui/menu.js?v=46';
import { Input } from './game/input.js?v=4';
import { Match } from './game/match.js?v=56';
import { TouchControls, isTouchDevice } from './game/mobile.js?v=35';
import { appearanceToPlayerOpts, loadSettings } from './config.js?v=40';
import { initOnline } from './net/online.js?v=13';
import { initArena } from './game/arena.js?v=9';

const setBoot = (pct) => {
  const bar = document.getElementById('boot-bar-fill');
  if (bar) bar.style.width = `${pct}%`;
};
const hideBoot = () => {
  const sp = document.getElementById('boot-splash');
  if (!sp || sp.dataset.done) return;
  sp.dataset.done = '1';
  setBoot(100);
  requestAnimationFrame(() => {
    sp.classList.add('done');
    setTimeout(() => sp.remove(), 420);
  });
};
setBoot(32);

const initialMobile = isTouchDevice();
// 與場館建置並行預抓角色模型與動作，縮短冷啟動等待
const charsReady = loadCharacters();
let fpsT = 0, fpsN = 0, quality = initialMobile ? 1.25 : 2;     // 解析度上限（自動調整，見 adaptQuality）
let needsRender = false;
let pausedFrames = 0;
let lastSize = '';                         // 上次的畫布尺寸，沒變就不重設
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !initialMobile, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, initialMobile ? quality : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = initialMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9fd4ff');
scene.fog = new THREE.Fog('#a9cdf2', 28, 60);

const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 200);   // near 不要太小，手機深度精度才夠

// 燈光
scene.add(new THREE.HemisphereLight('#e6f3ff', '#3b4670', 1.6));
const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
sun.position.set(-5, 12, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(initialMobile ? 512 : 2048, initialMobile ? 512 : 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
scene.add(sun);

// 場景
const arena = createArena(initialMobile);
scene.add(arena.group);
scene.add(createCourt(renderer, initialMobile));
setBoot(66);

await charsReady;      // 角色模型（失敗就用方塊人）
setBoot(88);
const initSettings = loadSettings();
const me = createPlayer(appearanceToPlayerOpts(initSettings.playerAppearance));
const mate = createPlayer(appearanceToPlayerOpts(initSettings.partnerAppearance));
const cpu = createPlayer({ shirt: '#ff4d5e', trim: '#ffd84a', shorts: '#2b2b38', hair: '#ff8a2a', hairStyle: 'spiky', shoes: '#ffd84a', racket: '#ffd84a' });
const cpu2 = createPlayer({ sex: 'F', hairStyle: 'ponytail', bottom: 'Skirt', shirt: '#e5484d', trim: '#ffffff', shorts: '#1b2a55', hair: '#3a2a22', shoes: '#f4f6fb', shoeAccent: '#e5484d', racket: '#ff4d6d' });
mate.root.visible = false;
cpu2.root.visible = false;
scene.add(me.root, mate.root, cpu.root, cpu2.root);

const shuttle = createShuttle();
scene.add(shuttle.root, shuttle.shadow);

let demo = new DemoRally(me, cpu, shuttle);
const rig = new CameraRig(camera);
const input = new Input(canvas);
const match = new Match({ scene, camera, rig, me, mate, cpu, cpu2, shuttle, input });

// ---------- 手機（觸控）模式 ----------
// 一碰到觸控螢幕就切換：角色自動跑位、用滑動擊球
function setTouchMode(on) {
  if (match.touchMode === on) return;
  match.touchMode = on;
  document.body.classList.toggle('touch', on);
  if (on) {
    // 手機效能：陰影貼圖改 512 並切換較省資源的濾波
    renderer.shadowMap.type = THREE.PCFShadowMap;
    sun.shadow.mapSize.set(512, 512);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    if (quality > 1.25) quality = 1.25;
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

let online = null;
let arenaRun = null;
const ui = initUI({
  onStart: (settings) => { goFullscreen(); camVel.x = camVel.z = 0; rig.setMode('game'); match.start(settings); touch.cancel(); touch.enabled = true; },
  onBack: () => {
    touch.enabled = false;
    touch.cancel();
    if (arenaRun?.isInBattle()) {
      if (match.flushArenaEnd()) return true;   // 勝負已定：照常結算，不能靠退出躲掉
      return arenaRun.onAbortBattleToMap();
    }
    online?.onLeaveMatchToModes();
    match.stop();
    camVel.x = camVel.z = 0;
    rig.setMode('menu');
    demo = new DemoRally(me, cpu, shuttle);
    return false;
  },
  onPause: (p) => { match.setPaused(p); if (p) touch.cancel(); touch.enabled = !p && match.active; },
  onSettings: (s) => { input.sensitivity = s.sensitivity; setVolume(s); },
  onAppearance: (app, role) => {
    const target = role === 'partner' ? mate : me;
    target.setAppearance(appearanceToPlayerOpts(app));
  },
  onOpenOnline: (fmt) => online?.openLobby(fmt),
  onOpenArena: () => arenaRun?.openArena(),
  onModalClose: (closedId) => online?.onModalClosed(closedId),
});

arenaRun = initArena({
  getSettings: () => ui.settings,
  getFormat: () => ui.getModeFormat('arena'),
  getDifficultyLevel: () => ui.settings.arenaDifficulty || 2,
  openModalById: (id) => ui.openModal(id),
  closeModals: (silent) => ui.closeModal(silent),
  showScreen: (name) => ui.showScreen(name),
  onStartMatch: (arenaCtx) => {
    goFullscreen();
    camVel.x = camVel.z = 0;
    ui.setPause(false);
    rig.setMode('game');
    match.start(ui.settings, null, arenaCtx);
    touch.cancel();
    touch.enabled = true;
  },
  onStopMatch: () => {
    touch.enabled = false;
    touch.cancel();
    match.stop();
    ui.setPause(false);
    camVel.x = camVel.z = 0;
    rig.setMode('menu');
    demo = new DemoRally(me, cpu, shuttle);
  },
});

online = initOnline({
  getSettings: () => ui.settings,
  openModalById: (id) => ui.openModal(id),
  closeModals: (silent) => ui.closeModal(silent),
  showScreen: (name) => ui.showScreen(name),
  onStartMatch: (onlineCtx) => {
    goFullscreen();
    camVel.x = camVel.z = 0;
    ui.setPause(false);
    rig.setMode('game');
    match.start(ui.settings, onlineCtx);
    touch.cancel();
    touch.enabled = true;
  },
  onStopMatch: () => {
    touch.enabled = false;
    touch.cancel();
    match.stop();
    ui.setPause(false);
    camVel.x = camVel.z = 0;
    rig.setMode('menu');
    demo = new DemoRally(me, cpu, shuttle);
  },
  onMatchEvent: (msg) => match.onNetEvent(msg),
  onMatchPose: (pose, seat) => match.onNetPose(pose, seat),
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

// 畫面太卡時自動降低解析度（每 2 秒檢查一次平均幀數，手機、電腦都適用）
// 降了兩次幀數還是沒變好，代表卡的不是解析度（例如省電模式鎖 30 幀）：恢復原本清晰度，不再調整
let qLocked = false, qDrops = 0, qBaseFps = 0, qBase = 0;
function adaptQuality(dt) {
  if (qLocked || document.hidden || !match.active) { fpsT = fpsN = 0; return; }
  fpsT += dt; fpsN++;
  if (fpsT < 2) return;
  const fps = fpsN / fpsT;
  fpsT = 0; fpsN = 0;
  const min = match.touchMode ? 0.85 : 1;
  if (qDrops >= 2 && fps < qBaseFps * 1.1) { quality = qBase; qLocked = true; resize(); return; }
  if (fps >= 42 || quality <= min) return;
  if (!qDrops) { qBaseFps = fps; qBase = quality; }
  qDrops++;
  quality = Math.max(min, +(quality - 0.2).toFixed(2));
  resize();
}

function resize() {
  const pr = Math.min(window.devicePixelRatio, quality);
  const key = `${window.innerWidth}x${window.innerHeight}@${pr}`;
  if (key === lastSize) return;            // 尺寸沒變就不要重設畫布（重設會閃一下）
  lastSize = key;
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  needsRender = true;                      // 重設畫布會清空畫面，背景停畫時也要補畫一格
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let time = 0;
let audioTick = 0;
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
function redraw(dt = 0) {
  needsRender = false;
  rig.update(dt, window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);
}
let frameErrLogged = false;
function frame(now) {
  requestAnimationFrame(frame);
  // 手機掉格時也照真實時間跑（以前每格最多算 1/20 秒，掉到 20 fps 以下遊戲就會變慢）
  const dt = Math.min((now - last) / 1000, 1 / 8);
  last = now;
  // 視窗開啟時暫停背景 3D 繪製，讓角色／難度／技能卡介面在手機與電腦都維持滿幀流暢
  if (!match.active && document.body.classList.contains('modal-open')) {
    if (needsRender) redraw();
    return;
  }
  // 暫停時畫面不會動：畫完幾格就停，省電也不發燙（線上對戰暫停時球賽還在進行，照常畫）
  pausedFrames = match.active && match.paused && !match.online && rig.blend >= 1 ? pausedFrames + 1 : 0;
  if (pausedFrames > 20) {
    if (needsRender) redraw();
    return;
  }
  time += dt;
  audioTick += dt;
  if (audioTick >= 0.15) {
    audioTick = 0;
    crowdAmbience(ui.settings, match.active ? match.crowdLevel() : (document.hidden ? 0 : 0.3));
  }
  try {
    if (match.active) match.update(dt);
    else if (match.state !== 'matchOver') demo.update(dt);
  } catch (err) {
    if (!frameErrLogged) { frameErrLogged = true; console.error('[SmashCross] frame recovery:', err); }
    match.recoverIfCorrupted?.();
  }
  adaptQuality(dt);          // 要在繪製之前：調整解析度會清空畫布
  arena.update(time, match.touchMode);
  // 鏡頭平滑跟隨：用彈簧（速度連續），目標突然換位置也不會頓一下
  const fz = (match.active || match.state === 'matchOver') ? match.cameraFocusZ() : me.root.position.z;
  const tx = Number.isFinite(me.root.position.x) ? me.root.position.x : 0;
  const tz = Number.isFinite(fz) ? fz : 4.3;
  rig.focusX = smoothDamp(Number.isFinite(rig.focusX) ? rig.focusX : tx, tx, camVel, 'x', 0.32, dt);
  rig.focusZ = smoothDamp(Number.isFinite(rig.focusZ) ? rig.focusZ : tz, tz, camVel, 'z', 0.38, dt);
  redraw(dt);
}
// 先完整算好並畫出第一幀 3D 球場，再平滑淡出開機載入畫面（徹底避免空白背景閃現）
demo.update(0);
rig.focusX = me.root.position.x;
rig.focusZ = me.root.position.z;
rig.update(0, window.innerWidth, window.innerHeight);
renderer.render(scene, camera);
hideBoot();
match.skillFx.warm(renderer, scene, camera);   // 技能特效的著色器先編譯好，第一次發動才不會頓一下
requestAnimationFrame(frame);

// 方便在主控台除錯
window.__game = { scene, camera, rig, renderer, match, input };
