// 離線快取（PWA）
// 1. 安裝時一次預快取所有遊戲檔案（HTML / CSS / JS / Three.js / 音效 / 圖示，共 ~2.2 MB），連網開過一次即可完整離線遊玩
// 2. 有網路時一律先抓最新檔案並更新快取；斷網時自動讀取快取（含 ignoreSearch 容錯）
const CACHE = 'smash-cross-v65';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest?v=2',
  './css/style.css?v=53',
  './vendor/three.module.min.js',
  './js/main.js?v=59',
  './js/config.js?v=40',
  './js/net/rtc.js?v=7',
  './js/net/online.js?v=13',
  './js/game/arena.js?v=9',
  './js/game/cpu.js?v=45',
  './js/game/fx.js?v=7',
  './js/game/input.js?v=4',
  './js/game/match.js?v=56',
  './js/game/mobile.js?v=35',
  './js/game/physics.js?v=8',
  './js/game/shots.js?v=30',
  './js/game/skillfx.js?v=1',
  './js/game/skillfxCards.js?v=1',
  './js/scene/arena.js?v=10',
  './js/scene/camera.js?v=5',
  './js/scene/court.js?v=10',
  './js/scene/demo.js?v=5',
  './js/scene/materials.js?v=4',
  './js/scene/merge.js?v=1',
  './js/scene/player.js?v=9',
  './assets/chars/char_M.json?v=2',
  './assets/chars/char_F.json?v=2',
  './assets/chars/anims.json?v=2',
  './js/scene/shuttle.js?v=4',
  './js/ui/i18n.js?v=39',
  './js/ui/cardText.js?v=2',
  './js/ui/menu.js?v=46',
  './js/ui/fit.js?v=1',
  './js/ui/sound.js?v=4',
  './sfx/hit1.wav?v=1',
  './sfx/hit2.wav?v=1',
  './sfx/hit3.wav?v=1',
  './sfx/hit4.wav?v=1',
  './sfx/hit5.wav?v=1',
  './sfx/hit6.wav?v=1',
  './sfx/hit7.wav?v=1',
  './sfx/hit8.wav?v=1',
  './sfx/squeak1.wav?v=1',
  './sfx/squeak2.wav?v=1',
  './sfx/squeak3.wav?v=1',
  './sfx/squeak4.wav?v=1',
  './sfx/squeak5.wav?v=1',
  './sfx/squeak6.wav?v=1',
  './sfx/squeak7.wav?v=1',
  './sfx/swish.wav?v=1',
  './icons/icon-192.png?v=2',
  './icons/icon-512.png?v=2',
  './icons/icon-maskable-512.png?v=2',
  './icons/apple-touch-icon.png?v=2',
  './icons/favicon-64.png?v=2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(CORE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // HTML 入口一律略過瀏覽器 10 分鐘 HTTP 快取（ETag 驗證），避免更新推送後還看到舊版按鈕
  const isHtml = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  const netReq = isHtml ? new Request(req, { cache: 'no-cache' }) : req;
  e.respondWith(
    fetch(netReq)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req)
        .then((hit) => hit || caches.match(req, { ignoreSearch: true }))
        .then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined))
        .then((hit) => hit || Response.error())),
  );
});
