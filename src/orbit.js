import * as THREE from 'three';
// 小さな自作オービット操作(左ドラッグ/1本指 = 回転, 右ドラッグ/中ドラッグ/2本指 = 画面に沿った移動, ホイール/ピンチ = 拡大)
const LO = new THREE.Vector3(-1, -0.35, -1),
  HI = new THREE.Vector3(1, 0.4, 1);
export class Orbit {
  constructor(camera, el) {
    this.cam = camera;
    this.el = el;
    this.t = new THREE.Vector3();
    this.az = 0;
    this.pol = 1;
    this.d = 3;
    this.goal = null;
    this.onUser = null;
    this.p = new Map();
    this.cur = { az: 0, pol: 1, d: 3, t: new THREE.Vector3() };
    el.style.touchAction = 'none';
    const on = (n, f, o) => {
      el.addEventListener(n, f, o);
      (this._off ||= []).push(() => el.removeEventListener(n, f, o));
    };
    on('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.p.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button });
      this.used();
    });
    const up = (e) => this.p.delete(e.pointerId);
    on('pointerup', up);
    on('pointercancel', up);
    on('pointermove', (e) => {
      const q = this.p.get(e.pointerId);
      if (!q) return;
      const dx = e.clientX - q.x,
        dy = e.clientY - q.y;
      if (this.p.size === 2) {
        const o = [...this.p.entries()].find(([k]) => k !== e.pointerId)[1];
        const a = Math.hypot(q.x - o.x, q.y - o.y),
          b = Math.hypot(e.clientX - o.x, e.clientY - o.y);
        if (a > 0) this.d *= a / b;
        this.pan(dx * 0.5, dy * 0.5);
      } else if (q.b === 2 || q.b === 1 || e.shiftKey) this.pan(dx, dy);
      else this.turn(dx, dy);
      q.x = e.clientX;
      q.y = e.clientY;
      this.clamp();
    });
    on(
      'wheel',
      (e) => {
        e.preventDefault();
        this.d *= Math.exp(e.deltaY * 0.0011);
        this.clamp();
        this.used();
      },
      { passive: false },
    );
    on('contextmenu', (e) => e.preventDefault());
  }
  /** つかんだ所がカーソルに付いてくるように、画面の縦横へ動かす(画素) */
  pan(dx, dy) {
    const s = (2 * this.d * Math.tan((this.cam.fov * Math.PI) / 360)) / (this.el.clientHeight || 600),
      sp = Math.sin(this.pol),
      cp = Math.cos(this.pol),
      sa = Math.sin(this.az),
      ca = Math.cos(this.az);
    this.t.x += (-dx * ca - dy * cp * sa) * s;
    this.t.y += dy * sp * s;
    this.t.z += (dx * sa - dy * cp * ca) * s;
  }
  used() {
    this.moved = true;
    this.onUser?.();
  }
  /** 回す(画素) */
  turn(dx, dy) {
    this.az -= dx * 0.0052;
    this.pol -= dy * 0.0046;
  }
  clamp() {
    const s = Math.sin(this.pol),
      x = this.t.x + this.d * s * Math.sin(this.az),
      z = this.t.z + this.d * s * Math.cos(this.az);
    this.pol = Math.min(
      Math.max(Math.abs(x), Math.abs(z)) < 0.98 ? 2.3 : 1.56, // 箱の中でだけ、水面の下へ回り込める
      Math.max(0.02, this.pol),
    );
    this.d = Math.min(7, Math.max(0.12, this.d));
    this.t.clamp(LO, HI);
  }
  set(v, snap) {
    this.az = v.az;
    this.pol = v.pol;
    this.d = v.d;
    this.t.fromArray(v.t);
    if (snap) {
      Object.assign(this.cur, { az: v.az, pol: v.pol, d: v.d });
      this.cur.t.copy(this.t);
    } else {
      while (this.az - this.cur.az > Math.PI) this.cur.az += 2 * Math.PI;
      while (this.az - this.cur.az < -Math.PI) this.cur.az -= 2 * Math.PI;
    }
  }
  update(dt) {
    const k = 1 - Math.exp(-dt * 7),
      c = this.cur;
    c.az += (this.az - c.az) * k;
    c.pol += (this.pol - c.pol) * k;
    c.d += (this.d - c.d) * k;
    c.t.lerp(this.t, k);
    const s = Math.sin(c.pol);
    this.cam.position.set(c.t.x + c.d * s * Math.sin(c.az), c.t.y + c.d * Math.cos(c.pol), c.t.z + c.d * s * Math.cos(c.az));
    {
      const p = this.cam.position;
      if (this.floor && Math.max(Math.abs(p.x), Math.abs(p.z)) < 1) p.y = Math.max(p.y, this.floor(p.x, p.z) + 0.035);
    }
    this.cam.up.set(0, 1, 0);
    if (c.pol < 0.05) this.cam.up.set(-Math.sin(c.az), 0, -Math.cos(c.az));
    this.cam.lookAt(c.t);
  }
  dispose() {
    this._off?.forEach((f) => f());
  }
}
// 視点。az は +z から +x へ測る方位、+x が陸
export const ROCK_VIEWS = {
  under: { az: -1.35, pol: 1.66, d: 0.5, t: [-0.36, -0.045, 0.1], fov: 62 },
  split: { az: -1.35, pol: 1.56, d: 0.5, t: [-0.36, 0.0, 0.1], fov: 58 },
  low: { az: 1.02, pol: 1.28, d: 1.9, t: [0.1, 0.06, 0.02] },
  close: { az: 1.25, pol: 0.8, d: 0.8, t: [0.2, 0.04, 0.05] },
  wall: { az: 0.0, pol: 1.49, d: 0.66, t: [-0.1, -0.04, 1] },
};
export const VIEWS = {
  oblique: { label: '斜め上', az: 0.95, pol: 0.98, d: 4.35, t: [0, -0.16, 0] },
  shore: { label: '岸から', az: Math.PI / 2, pol: 1.13, d: 1.75, t: [0.12, 0, 0] },
  top: { label: '真上', az: Math.PI / 2, pol: 0.02, d: 3.6, t: [0, 0, 0] },
  low: { label: '低い位置', az: 1.02, pol: 1.4, d: 1.25, t: [0.18, 0.03, 0.02] },
  close: { label: '接写', az: 1.25, pol: 0.86, d: 0.62, t: [0.32, 0.02, 0.05] },
  sea: { label: '沖から', az: -1.25, pol: 1.12, d: 2.5, t: [0.05, 0, 0] },
  under: { label: '水中', az: -1.42, pol: 1.68, d: 0.42, t: [-0.5, -0.028, 0], fov: 62 },
  split: { label: '水面ぎわ', az: -1.42, pol: 1.555, d: 0.42, t: [-0.5, 0.0, 0], fov: 58 },
  section: { label: '断面', az: 0.0, pol: 1.36, d: 2.9, t: [0, -0.1, 0.5] },
  wall: { label: '断面接写', az: 0.0, pol: 1.49, d: 0.6, t: [-0.4, 0.0, 1] }, // 波の砕ける所を真横から
};
