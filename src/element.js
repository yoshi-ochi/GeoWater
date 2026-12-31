import * as THREE from 'three';
import { GeoWater } from './GeoWater.js';
import { Orbit, VIEWS, ROCK_VIEWS } from './orbit.js';

/**
 * <geo-water scene="sand|rock" level="1|2|3" breaker="spilling|plunging|collapsing|surging" view="oblique" quality="low|medium|high" controls></geo-water>
 * 画面外では自動停止し、重い端末では解像度を下げて滑らかさを保つ。
 */
export class GeoWaterElement extends HTMLElement {
  static observedAttributes = [
    'scene',
    'level',
    'view',
    'paused',
    'sun-azimuth',
    'sun-elevation',
    'clarity',
    'breaker',
    'sediment',
    'floats',
    'foam',
    'settle',
    'plankton',
    'plankton-color',
    'river',
    'river-color',
    'mesh',
  ];
  connectedCallback() {
    if (this._on) return;
    this._on = true;
    if (!this.style.display) this.style.display = 'block';
    this.style.position ||= 'relative';
    this.style.overflow = 'hidden';
    const c = (this.canvas = document.createElement('canvas'));
    c.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    this.append(c);
    this.ready = this._init(c);
    this.ready.catch((e) => {
      c.remove();
      const p = document.createElement('p');
      p.textContent = 'この端末では水面を表示できません(WebGL2 が必要です)';
      p.style.cssText = 'padding:1em;margin:0';
      this.append(p);
      this.dispatchEvent(new CustomEvent('geowater-error', { detail: e }));
    });
  }
  async _init(c) {
    await new Promise((r) => setTimeout(r));
    if (!this._on) return; // 直後にスクリプトが設定した属性も拾う
    const r = (this.renderer = new THREE.WebGLRenderer({
      canvas: c,
      antialias: false,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.hasAttribute('preserve'),
    }));
    r.setClearColor(0x000000, 0);
    this.scene3 = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.03, 30);
    const n = (k, d) => {
      const v = parseFloat(this.getAttribute(k));
      return Number.isFinite(v) ? v : d;
    };
    const water = await GeoWater.create(r, {
      scene: this.getAttribute('scene') || 'sand',
      level: n('level', 2),
      quality: this.getAttribute('quality') || (matchMedia('(pointer:coarse)').matches ? 'low' : 'medium'),
      sunAzimuth: n('sun-azimuth', undefined),
      sunElevation: n('sun-elevation', undefined),
      clarity: n('clarity', 0.6),
      sediment: n('sediment', 1),
      plankton: n('plankton', 0),
      planktonColor: this.getAttribute('plankton-color') || 'green',
      river: n('river', 0),
      riverColor: this.getAttribute('river-color') || 'clay',
      breaker: this.getAttribute('breaker'),
      floats: this.getAttribute('floats') || 'none',
      foam: this.getAttribute('foam') || 'half',
      settle: this.getAttribute('settle') || 'patch',
      seed: n('seed', 1),
      walls: this.getAttribute('walls') !== 'off',
      override: JSON.parse(this.getAttribute('override') || '{}'),
    });
    if (!this._on) {
      water.dispose();
      r.dispose();
      return;
    }
    this.water = water;
    {
      // 準備中に変わった属性を反映
      const o = water.opts,
        sc = this.getAttribute('scene') || 'sand';
      if (sc !== water.sceneName) water.setScene(sc);
      if (n('level', 2) !== o.level) water.setLevel(n('level', 2));
      if (n('clarity', 0.6) !== o.clarity) water.setClarity(n('clarity', 0.6));
      water.setSediment(n('sediment', 1));
      water.setPlankton(n('plankton', 0), this.getAttribute('plankton-color') || 'green');
      water.setRiver(n('river', 0), this.getAttribute('river-color') || 'clay');
      water.setFoam(this.getAttribute('foam'));
      water.setSettle(this.getAttribute('settle'));
      const az = n('sun-azimuth', o.sunAzimuth),
        el = n('sun-elevation', o.sunElevation);
      if (az !== o.sunAzimuth || el !== o.sunElevation) water.setSun(az, el);
    }
    water.setMesh(this.getAttribute('mesh'));
    this.addEventListener(
      'pointermove',
      (this._aim ||= (e) => {
        const b = this.canvas.getBoundingClientRect();
        if (!this.water || this.water.opts.mesh === 'none') return;
        this.water.meshAt((e.clientX - b.left) / b.width, 1 - (e.clientY - b.top) / b.height);
        this._cm = null;
      }),
    );
    this.scene3.add(this.water);
    this.orbit = new Orbit(this.camera, c);
    this.orbit.floor = (x, z) => (this.camera.position.y < 0.3 ? this.water.groundAt(x, z) : -9);
    this.setView(VIEWS[this.getAttribute('view')] ? this.getAttribute('view') : 'oblique', true);
    if (!this.hasAttribute('controls')) c.style.pointerEvents = 'none';
    this.scale = 1;
    this.speed = 1;
    this.visible = true;
    this.stats = { fps: 0, ms: 0 };
    this._ft = [];
    this._last = 0;
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this);
    this._io = new IntersectionObserver((e) => {
      this.visible = e[0].isIntersecting;
      this._last = 0;
    });
    this._io.observe(this);
    this.resize();
    if (!this.hasAttribute('manual')) {
      const loop = (t) => {
        this._raf = requestAnimationFrame(loop);
        this._tick(t);
      };
      this._raf = requestAnimationFrame(loop);
    }
    this.dispatchEvent(new CustomEvent('geowater-ready'));
    if (!this.hasAttribute('manual')) setTimeout(() => this.water?.preload(), 1500);
  }
  resize() {
    const w = this.clientWidth || 1,
      h = this.clientHeight || 1;
    const pr = this.pixelRatio || Math.min(devicePixelRatio || 1, 2, Math.max(Math.sqrt(3.2e6 / (w * h)), 0.75));
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    {
      const f = this._fov || 34;
      this.camera.fov = Math.min(100, w < h ? f * Math.min(2.1, 1 + ((h / w - 1) * 0.95 * 34) / f) : f);
    }
    this.camera.updateProjectionMatrix();
    this._dirty = true;
  }
  _tick(t) {
    if (!this.visible || document.hidden) {
      this._last = 0;
      return;
    }
    const dt = this._last ? Math.min((t - this._last) / 1000, 0.1) : 1 / 60;
    if (this._last) this._ft.push(t - this._last);
    this._last = t;
    if (this._ft.length >= 45) {
      const s = [...this._ft].sort((a, b) => a - b),
        med = s[22];
      this.stats = { fps: 1000 / (this._ft.reduce((a, b) => a + b) / this._ft.length), ms: med, scale: this.scale };
      this._ft.length = 0;
      if (!this.pixelRatio && !this.hasAttribute('fixed')) this._adapt(s.slice(0, -2).reduce((a, b) => a + b) / (s.length - 2)); // 単発の引っかかりは除いた平均
      this.dispatchEvent(new CustomEvent('geowater-stats', { detail: this.stats }));
    }
    this.orbit.update(dt);
    const paused = this.hasAttribute('paused');
    if (paused) {
      // 停止中は視点が動いたときだけ毎コマ描き、それ以外は設定変更を拾う程度に間引く
      this.camera.updateMatrixWorld();
      const e = this.camera.matrixWorld.elements,
        l = this._cm || [];
      const same = l.length && e.every((v, i) => Math.abs(v - l[i]) < 1e-6);
      this._cm = [...e];
      if (same && (this._skip = (this._skip || 0) + 1) % 8) return;
    }
    this.water.update(paused ? 0 : dt * this.speed, this.camera);
    this.renderer.render(this.scene3, this.camera);
  }
  // 遅いコマが続いたら内部解像度を下げ、必要な分だけ戻す。画面側の上限が 60fps より低い環境(省電力時など)もあるので、
  // 最小まで下げて出た速さをその環境の上限(_cap)として覚え、それを保てる範囲で最も高い解像度に落ち着かせる
  _adapt(ms) {
    const MIN = 0.55,
      FULL = 16.7,
      set = (v) => {
        this.scale = v;
        this.water.resolution = v;
      };
    const cap = this._cap || FULL;
    if (ms < cap) this._cap = Math.max(FULL, ms);
    const heavy = ms > cap * 1.1;
    if (this._up) {
      const from = this._up;
      this._up = 0;
      if (heavy) {
        set(from);
        this._wait = this._back = Math.min(60, (this._back || 4) * 2);
        return;
      }
    } // 上げすぎたら1段戻し、次に試すまでの間隔を延ばす
    if (heavy && this.scale > MIN) {
      this._from ||= { ms, scale: this.scale };
      set(Math.max(MIN, this.scale * 0.74));
      this._wait = 1;
      return;
    }
    if (heavy) {
      this._cap = ms;
      const d = this._from;
      this._from = null;
      if (d && ms > d.ms * 0.95) set(d.scale);
      this._wait = 2;
      return;
    } // 下げても速くならなければ解像度は原因ではない
    if (this._wait > 0) {
      this._wait--;
      return;
    }
    this._from = null;
    if (this.scale < 1) {
      this._up = this.scale;
      set(Math.min(1, this.scale * 1.16));
    }
  }
  /** 検証用: 秒数ぶん決定的に進める */
  advance(sec) {
    const n = Math.round(sec * 60);
    const g = this.renderer.getContext(),
      px = new Uint8Array(4);
    for (let i = 0; i < n; i++) {
      this.water._step(1 / 60, this.water.q.sub);
      if (i % 2) this.water._lay();
      if (i % 30 === 29) g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
    }
    this.water._compose();
    this.draw();
  }
  draw() {
    this.orbit.update(1e3);
    this.water.setView(this.camera);
    this.renderer.render(this.scene3, this.camera);
  }
  setView(v, snap) {
    let o = typeof v === 'string' ? (this.water.sceneName === 'rock' && ROCK_VIEWS[v]) || VIEWS[v] : v;
    if (v === 'low' && this.water.sceneName === 'sand') {
      const S = this.water.sea,
        up = Math.max(0, S.slope * (1 - S.shore) - 0.138 * 0.9);
      o = { ...o, pol: o.pol - up * 2.2, t: [o.t[0], o.t[1] + up * 0.6, o.t[2]] };
    } // 急な浜では砂に隠れない高さへ
    if ((this._fov || 34) !== (o.fov || 34)) {
      this._fov = o.fov || 34;
      if (this._ro) this.resize();
    }
    this.orbit.set(o, snap);
  }
  attributeChangedCallback(k, a, b) {
    if (!this.water || a === b) return;
    const w = this.water,
      o = w.opts;
    if (k === 'mesh') {
      w.setMesh(b);
      this._cm = null;
    }
    if (k === 'scene') w.setScene(b);
    if (k === 'level') w.setLevel(+b);
    if (k === 'view' && VIEWS[b]) this.setView(b);
    if (k === 'sun-azimuth') w.setSun(+b, o.sunElevation);
    if (k === 'sun-elevation') w.setSun(o.sunAzimuth, +b);
    if (k === 'clarity') w.setClarity(+b);
    if (k === 'sediment') w.setSediment(b ?? 1);
    if (k === 'breaker') w.setBreaker(b);
    if (k === 'floats') w.setFloats(b);
    if (k === 'foam') w.setFoam(b);
    if (k === 'settle') w.setSettle(b);
    if (k === 'plankton') w.setPlankton(b ?? 0);
    if (k === 'plankton-color') w.setPlankton(null, b || 'green');
    if (k === 'river') w.setRiver(b ?? 0);
    if (k === 'river-color') w.setRiver(null, b || 'clay');
  }
  disconnectedCallback() {
    cancelAnimationFrame(this._raf);
    this._ro?.disconnect();
    this._io?.disconnect();
    this.orbit?.dispose();
    this.water?.dispose();
    this.renderer?.dispose();
    this.water = null;
    this.replaceChildren();
    this._on = false;
  }
}
export const defineGeoWater = (tag = 'geo-water') => {
  if (!customElements.get(tag)) customElements.define(tag, GeoWaterElement);
};
