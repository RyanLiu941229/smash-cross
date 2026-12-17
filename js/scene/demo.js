import * as THREE from 'three';

// 選單背景用的自動對打（不是正式物理，只是好看的弧線）
const Y = new THREE.Vector3(0, 1, 0);
const rand = (a, b) => a + Math.random() * (b - a);
const HAND = new THREE.Vector3(0.3, 2.1, -0.2); // 擊球點相對於球員腳底（面向 -z）

export class DemoRally {
  constructor(near, far, shuttle) {
    this.players = [near, far];
    this.side = [1, -1];
    this.targets = [new THREE.Vector3(0, 0, 4.3), new THREE.Vector3(0, 0, -4.3)];
    near.root.position.copy(this.targets[0]);
    near.root.rotation.y = 0;
    far.root.position.copy(this.targets[1]);
    far.root.rotation.y = Math.PI;
    for (const p of this.players) {
      p.setJump(0);
      p.setDive(0);
      p.setWindup(false);
    }
    this.shuttle = shuttle;
    this.from = new THREE.Vector3();
    this.to = new THREE.Vector3();
    this.pos = new THREE.Vector3();
    this.prev = new THREE.Vector3();
    this.vel = new THREE.Vector3(0, 1, 0);
    this.hitter = 0;
    this.from.copy(this.handOf(0, this.targets[0]));
    this.pos.copy(this.from);
    this.prev.copy(this.from);
    this.shuttle.setPose(this.pos, this.vel);
    this.plan();
  }

  handOf(i, rootPos) {
    return HAND.clone().applyAxisAngle(Y, this.players[i].root.rotation.y).add(rootPos);
  }

  plan() {
    const r = 1 - this.hitter;
    const side = this.side[r];
    const smash = Math.random() < 0.22;
    const rootTarget = new THREE.Vector3(rand(-1.8, 1.8), 0, side * (smash ? rand(2.6, 4) : rand(3.4, 5.4)));
    this.targets[r].copy(rootTarget);
    this.to.copy(this.handOf(r, rootTarget));
    if (smash) this.to.y = rand(0.9, 1.3);
    this.dur = smash ? rand(0.7, 0.85) : rand(1.3, 1.85);
    this.apex = smash ? 0.15 : rand(1.8, 3.8);
    this.ease = smash ? 1.25 : 1.8;
    this.t = 0;
    this.swung = false;
    // 擊球者打完回中
    this.targets[this.hitter].set(rand(-0.4, 0.4), 0, this.side[this.hitter] * 4.2);
  }

  update(dt) {
    const r = 1 - this.hitter;
    const receiver = this.players[r];
    this.t += dt / this.dur;
    if (!this.swung && (1 - this.t) * this.dur <= receiver.SWING_HIT_TIME) {
      receiver.swing();
      this.swung = true;
    }
    if (this.t >= 1) {
      this.hitter = r;
      this.from.copy(this.to);
      this.plan();
    }

    const t = Math.min(this.t, 1);
    const s = 1 - Math.pow(1 - t, this.ease);   // 前快後慢，模擬羽球的強阻力
    this.prev.copy(this.pos);
    this.pos.lerpVectors(this.from, this.to, s);
    this.pos.y = THREE.MathUtils.lerp(this.from.y, this.to.y, t) + this.apex * 4 * t * (1 - t);
    this.vel.subVectors(this.pos, this.prev);
    this.shuttle.setPose(this.pos, this.vel);

    this.players.forEach((p, i) => {
      const d = new THREE.Vector3().subVectors(this.targets[i], p.root.position);
      d.y = 0;
      const dist = d.length();
      const step = Math.min(dist, 5 * dt);
      if (dist > 1e-4) p.root.position.addScaledVector(d.normalize(), step);
      p.update(dt, dt > 0 ? step / dt : 0);
    });
  }
}
