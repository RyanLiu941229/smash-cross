// 鍵盤＋滑鼠輸入。按下/放開等「瞬間事件」存在 edges，每幀由比賽邏輯讀完後清掉。
//
// 比賽中用「相對移動」瞄準：滑鼠移動量 × 靈敏度 推動畫面上的虛擬準心，
// 並鎖定游標（Pointer Lock），游標不會跑出視窗。選單中則用一般的絕對位置。
export const SENSITIVITY_BASE = 0.4;   // 靈敏度 50% 時，準心移動量 = 滑鼠實際移動的 0.4 倍

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, left: false, right: false };
    this.edges = this.emptyEdges();
    this.enabled = false;
    this.relative = false;       // 比賽中為 true
    this.sensitivity = 50;       // 1–100
    this.locking = false;
    this.onLockLost = null;
    this.onRelativeAim = null;
    this.onAbsoluteAim = null;

    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) this.edges.jump = true;
      } else if (!e.repeat) {
        // 僅對應主鍵盤上排 1 / 2 / 3（不對應右方九宮格數字鍵 Numpad1–3）
        if (e.code === 'Digit1') this.edges.skills[0] = true;
        else if (e.code === 'Digit2') this.edges.skills[1] = true;
        else if (e.code === 'Digit3') this.edges.skills[2] = true;
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.left = this.mouse.right = false; });

    window.addEventListener('mousemove', (e) => {
      if (this.relative) {
        const k = (this.sensitivity / 50) * SENSITIVITY_BASE;
        if (this.locked) {
          // 游標鎖住：照滑鼠移動量 × 靈敏度推動準心，並立即回夾到有效落點框內
          this.mouse.x = clamp(this.mouse.x + (e.movementX * 2 / window.innerWidth) * k, -1, 1);
          this.mouse.y = clamp(this.mouse.y - (e.movementY * 2 / window.innerHeight) * k, -1, 1);
          this.onRelativeAim?.();
        } else if (!this.locking) {
          // 鎖不住游標時：把整個視窗範圍直接對應到目前有效的落點框，
          // 避免游標在視窗內提前碰到落點框邊緣而產生死區。
          const r = canvas.getBoundingClientRect();
          const u = clamp((e.clientX - r.left) / r.width, 0, 1);
          const v = clamp((e.clientY - r.top) / r.height, 0, 1);
          if (this.onAbsoluteAim) {
            this.onAbsoluteAim(u, v);
          } else {
            const a = clamp(k, 0.15, 1);
            const curve = (c) => { c = clamp(c, -1, 1); return a * c + (1 - a) * c * c * c; };
            this.mouse.x = curve(u * 2 - 1);
            this.mouse.y = curve(1 - v * 2);
          }
        }
      } else {
        const r = canvas.getBoundingClientRect();
        this.mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        this.mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (this.relative && !this.locked) this.lock();   // 順便重新鎖定游標（瀏覽器不支援鎖定時，照樣可以玩）
      if (e.button === 0) { this.mouse.left = true; this.edges.leftDown = true; }
      if (e.button === 2) { this.mouse.right = true; this.edges.rightDown = true; }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.mouse.left) { this.mouse.left = false; if (this.enabled) this.edges.leftUp = true; }
      if (e.button === 2) this.mouse.right = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.locking = false;
      if (!this.locked && this.relative && this.enabled) this.onLockLost?.();
    });
    document.addEventListener('pointerlockerror', () => { this.locking = false; });
  }

  get locked() { return document.pointerLockElement === this.canvas; }

  lock() {
    if (this.locked) return;
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p?.then) {
        this.locking = true;
        p.then(() => {
          this.locking = false;
          if (!this.relative) this.unlock();     // 鎖定完成前已經離開比賽：馬上放開游標
        }, () => { this.locking = false; });
      }
    } catch { /* 不支援就維持一般游標 */ }
  }

  unlock() {
    this.locking = false;
    if (this.locked) document.exitPointerLock();
  }

  // 進入/離開比賽
  setRelative(on) {
    this.relative = on;
    if (on) { this.mouse.x = 0; this.mouse.y = 0.07; this.lock(); }
    else this.unlock();
  }

  emptyEdges() { return { leftDown: false, leftUp: false, rightDown: false, jump: false, skills: [false, false, false] }; }
  clearEdges() { this.edges = this.emptyEdges(); }

  reset() {
    this.keys.clear();
    this.mouse.left = this.mouse.right = false;
    this.clearEdges();
  }

  axis() {
    const k = this.keys;
    const x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const z = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
    return { x, z };
  }

  get sprint() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); }
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
