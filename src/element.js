import * as THREE from 'three';
import { GeoWater } from './GeoWater.js';
import { GPURenderer } from './gpu/renderer.js';
import { Orbit, VIEWS, ROCK_VIEWS } from './orbit.js';
import { loadTerrain } from './terrain.js';

const HERE = import.meta.url; // 静止画(posters/)は、このファイルの隣から読む
const STILL_T = 4.4; // 「動きを減らす」設定のときに見せる時刻[s]。波が岸に届き、泡が残っている頃
const TEXT = {
  ja: { none: 'この端末では水面を動かせません(WebGL2 が必要です)', sand: '砂浜の波打ち際', rock: '岩場の波打ち際' },
  en: {
    none: 'Live water needs WebGL2, which is not available here.',
    sand: 'Waves on a sandy shore',
    rock: 'Waves on a rocky shore',
  },
};
// 軽い描き方の段(_adapt)。[間のコマを補う間隔, 内部解像度の倍率]
const LADDER = {
  auto: [
    [0, 1],
    [2, 1],
    [2, 0.86],
    [2, 0.74],
    [3, 0.74],
    [3, 0.64],
    [3, 0.55],
  ],
  off: [1, 0.86, 0.74, 0.64, 0.55].map((v) => [0, v]),
};
const CREDIT = { text: 'GeoWater © miiol', url: '' }; // url を入れるとリンクになる
const text = (el) => TEXT[(el.closest('[lang]')?.lang || navigator.language || 'en').startsWith('ja') ? 'ja' : 'en'];

/**
 * <geo-water scene="sand|rock" level="1|2|3" breaker="spilling|plunging|collapsing|surging" view="oblique" quality="low|medium|high" controls></geo-water>
 * 画面外では自動停止し、重い端末では解像度を下げて滑らかさを保つ。
 * OS の「動きを減らす」設定では1枚の静止画として描く(motion="full" で常に動かす、"still" で常に止める)。
 * 右下に小さく作者を表示する(credit="off" で消せる)。
 * 描けない端末では、中に書いた子要素、poster の画像、同梱の静止画の順に、使えるものを見せる。
 */
export class GeoWaterElement extends (globalThis.HTMLElement ?? class {}) {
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
    'weed',
    'foam',
    'settle',
    'plankton',
    'plankton-color',
    'river',
    'river-color',
    'mesh',
    'credit',
    'motion',
    'tween',
    'terrain',
    'terrain-min',
    'terrain-max',
    'terrain-detail',
  ];
  connectedCallback() {
    if (this._on) return;
    this._on = true;
    if (Object.hasOwn(this, 'terrain')) {
      const v = this.terrain; // 部品が登録される前に代入されていた値
      delete this.terrain;
      this.terrain = v;
    }
    if (!this.style.display) this.style.display = 'block';
    this.style.position ||= 'relative';
    this.style.overflow = 'hidden';
    const c = (this.canvas = document.createElement('canvas'));
    c.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    c.setAttribute('role', 'img');
    c.setAttribute(
      'aria-label',
      this.getAttribute('aria-label') || text(this)[this.getAttribute('scene') === 'rock' ? 'rock' : 'sand'],
    );
    this._kids = [...this.children].filter((k) => !k.hidden); // 利用者が書いた代わりの内容。描けるようになるまで見せる
    if (this._kids.length) c.style.display = 'none';
    this.append(c);
    if (this.getAttribute('poster')) this._showPoster(this.getAttribute('poster'));
    c.addEventListener('webglcontextlost', () => this._showPoster());
    c.addEventListener('webglcontextrestored', () => this._hidePoster());
    c.addEventListener(
      'geowater-gpu-lost',
      () => c === this.canvas && this.getAttribute('renderer') !== 'webgpu' && this._useGL(),
    );
    this._mq = matchMedia('(prefers-reduced-motion: reduce)');
    this._mq.addEventListener('change', (this._onMotion ||= () => this._motion()));
    // 止めて見せるときは最初の1枚まで数秒かかるので、同じ構図なら同梱の静止画でつなぐ
    if (
      this.still &&
      !this._kids.length &&
      !this._poster &&
      (this.getAttribute('view') || 'oblique') === 'oblique' &&
      !this.getAttribute('terrain') &&
      !this._land &&
      !this.hasAttribute('manual')
    )
      this._showPoster();
    this.ready = this._init(c);
    this.ready.catch((e) => {
      if (c !== this.canvas) return; // WebGL2 でやり直している
      this.renderer?.dispose();
      if (!this._on) return;
      c.remove();
      if (!this._kids.length) this._showPoster(null, true);
      this.dispatchEvent(new CustomEvent('geowater-error', { detail: e }));
    });
  }
  // 静止画を重ねる。say = 画像がなければ文で伝える
  _showPoster(src, say) {
    const own = this.getAttribute('poster'),
      rock = this.getAttribute('scene') === 'rock',
      lv = Math.min(3, Math.max(1, parseInt(this.getAttribute('level')) || 2));
    const list = [src, own, new URL(`./posters/${rock ? 'rock' : 'sand'}-${lv}.webp`, HERE).href].filter(
      (u, i, a) => u && a.indexOf(u) === i,
    );
    this._poster?.remove();
    const img = (this._poster = new Image());
    img.alt = this.canvas.getAttribute('aria-label');
    img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none';
    img.onerror = () => {
      if (list.length) img.src = list.shift();
      else {
        img.remove();
        if (say && this._on) {
          const p = (this._note = document.createElement('p'));
          p.textContent = text(this).none;
          p.style.cssText = 'padding:1em;margin:0';
          this.append(p);
        }
      }
    };
    img.src = list.shift();
    this.append(img);
  }
  _hidePoster() {
    this._poster?.remove();
    this._poster = null;
  }
  // 最初の1枚が描けたら、代わりの内容と入れ替える
  _reveal() {
    if (this._shown) return;
    this._shown = true;
    for (const k of this._kids) k.hidden = true;
    this.canvas.style.display = 'block';
    this._hidePoster();
    this._sign();
  }
  // 作者の表示。水が描けているときだけ出す
  _sign() {
    this._credit?.remove();
    this._credit = null;
    if (!this._shown || !this._on || this.getAttribute('credit') === 'off') return;
    const e = (this._credit = document.createElement(CREDIT.url ? 'a' : 'span'));
    if (CREDIT.url) Object.assign(e, { href: CREDIT.url, target: '_blank', rel: 'noopener' });
    e.className = 'geowater-credit';
    e.textContent = CREDIT.text;
    e.style.cssText =
      'position:absolute;right:6px;bottom:6px;padding:1px 6px;border-radius:3px;font:11px/1.5 system-ui,sans-serif;' +
      'color:#26343a;background:rgba(238,240,234,.72);text-decoration:none' +
      (CREDIT.url ? '' : ';pointer-events:none');
    this.append(e);
  }
  /** 動きを止めて見せているか。motion 属性がなければ OS の設定に従う */
  get still() {
    const m = this.getAttribute('motion');
    return m === 'still' || (m !== 'full' && !!this._mq?.matches);
  }
  _motion() {
    this._cm = null;
    this._last = 0;
    this._ft = [];
    this.dispatchEvent(new CustomEvent('geowater-motion', { detail: { still: this.still } }));
  }
  /** 自分の地形。(x, z) => 高さ[m]、{ data, width, height }、画像の URL、null(標準の地形) */
  get terrain() {
    return this._land ?? this.getAttribute('terrain');
  }
  set terrain(v) {
    if (typeof v === 'string') {
      this._land = null;
      this.setAttribute('terrain', v);
      return;
    }
    this._land = v || null;
    this._landId = (this._landId || 0) + 1;
    if (this.water) this._when('terrain', { terrain: !!v }, () => this.water.setTerrain(this._land, { detail: this._detail() }));
  }
  _detail() {
    const v = parseFloat(this.getAttribute('terrain-detail'));
    return Number.isFinite(v) ? v : 1;
  }
  // 属性の画像を読む。読めなければ知らせて、標準の地形のままにする
  async _readLand() {
    if (this._land) return this._land;
    const url = this.getAttribute('terrain');
    if (!url) return null;
    const n = (k, d) => {
      const v = parseFloat(this.getAttribute(k));
      return Number.isFinite(v) ? v : d;
    };
    try {
      return await loadTerrain(url, { min: n('terrain-min', -0.25), max: n('terrain-max', 0.15) });
    } catch (e) {
      console.error('GeoWater: could not read the terrain image', url, e);
      this.dispatchEvent(new CustomEvent('geowater-error', { detail: e }));
      return null;
    }
  }
  /** WebGPU が途中で使えなくなったら、同じ視点のまま WebGL2 で作り直す */
  _useGL() {
    const o = this.orbit;
    this._back = null;
    this.disconnectedCallback();
    this._noGPU = true;
    this.connectedCallback();
    if (o?.moved)
      this.ready.then(
        () => this.orbit && ((this.orbit.moved = true), this.orbit.set({ az: o.az, pol: o.pol, d: o.d, t: o.t.toArray() }, true)),
        () => {},
      );
    return this.ready;
  }
  async _init(c) {
    try {
      await this._build(c);
    } catch (e) {
      if (this.backend !== 'webgpu' || c !== this.canvas || this.getAttribute('renderer') === 'webgpu') throw e;
      console.warn('GeoWater: WebGPU failed, using WebGL2', e);
      await this._useGL();
    }
  }
  async _build(c) {
    await new Promise((r) => setTimeout(r));
    if (c !== this.canvas) return; // 直後にスクリプトが設定した属性も拾う
    const want = this.getAttribute('renderer'); // 'webgl' = 必ず WebGL2, それ以外は WebGPU を優先し、使えなければ WebGL2
    this.backend = null;
    const gpu =
      want === 'webgl' || this._noGPU ? null : await GPURenderer.create({ canvas: c, powerPreference: 'high-performance' });
    if (c !== this.canvas) return gpu?.dispose();
    const r = (this.renderer =
      gpu ||
      new THREE.WebGLRenderer({
        canvas: c,
        antialias: false,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: this.hasAttribute('preserve'),
      }));
    this.backend = gpu ? 'webgpu' : 'webgl2';
    r.setClearColor(0x000000, 0);
    this.scene3 = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.03, 30);
    const n = (k, d) => {
      const v = parseFloat(this.getAttribute(k));
      return Number.isFinite(v) ? v : d;
    };
    const landId = this._landId,
      landUrl = this.getAttribute('terrain'),
      land = await this._readLand();
    const first = this._first();
    const water = await GeoWater.create(r, {
      tween: first > 0,
      terrain: land,
      terrainDetail: this._detail(),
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
      weed: this.getAttribute('weed') !== 'off',
      foam: this.getAttribute('foam') || 'half',
      settle: this.getAttribute('settle') || 'patch',
      seed: n('seed', 1),
      walls: this.getAttribute('walls') !== 'off',
      override: JSON.parse(this.getAttribute('override') || '{}'),
    });
    if (c !== this.canvas) {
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
      if (landId !== this._landId) water.setTerrain(this._land, { detail: this._detail() });
      else if (landUrl !== this.getAttribute('terrain')) this._reland();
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
    this._rungs(first);
    this._born = performance.now();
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
    if (this.hasAttribute('manual')) this._reveal();
    this.dispatchEvent(new CustomEvent('geowater-ready'));
    if (!this.hasAttribute('manual')) setTimeout(() => this.water?.preload({ under: this.hasAttribute('controls') }), 1500);
  }
  resize() {
    const w = this.clientWidth || 1,
      h = this.clientHeight || 1;
    const px = 3.2e6 * Math.max(0.5, this.scale ** 2), // 内部解像度を下げたら、拡大した後の画素も減らす(見分けは付かない)
      pr = this.pixelRatio || Math.min(devicePixelRatio || 1, 2, Math.max(Math.sqrt(px / (w * h)), 0.75));
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this._lens();
  }
  // 縦長の画面では、横が切れないように視野を広げる
  _lens() {
    const f = this._fov || 34,
      k = 1 / this.camera.aspect;
    this.camera.fov = Math.min(100, k > 1 ? f * Math.min(2.1, 1 + ((k - 1) * 0.95 * 34) / f) : f);
    this.camera.updateProjectionMatrix();
    this._cm = null;
  }
  _tick(t) {
    if (!this.visible || document.hidden) {
      this._last = 0;
      return;
    }
    const dt = this._last ? Math.min((t - this._last) / 1000, 0.1) : 1 / 60,
      still = this.still;
    if (still && this.water.time < STILL_T) {
      // 静止画として見せる時刻まで、描かずに計算だけ進める。途中の動きは見せない
      this._last = t;
      for (let i = 0; i < 4; i++) {
        this.water._step(1 / 60, this.water.sub);
        if (i % 2) this.water._lay();
      }
      if (this.water.time < STILL_T) return;
      this.water._compose();
      this._cm = null;
    }
    if (this._last && !still) this._ft.push(t - this._last);
    this._last = t;
    if (this._ft.length >= 45) {
      const s = [...this._ft].sort((a, b) => a - b),
        med = s[22];
      this.stats = { fps: 1000 / (this._ft.reduce((a, b) => a + b) / this._ft.length), ms: med, scale: this.scale, made: 0 };
      this.stats.made = this.tween ? Math.min(this.stats.fps, 60) / this.tween : this.stats.fps;
      this._ft.length = 0;
      if (!this.pixelRatio && !this.hasAttribute('fixed')) this._adapt(s.slice(0, -2).reduce((a, b) => a + b) / (s.length - 2)); // 単発の引っかかりは除いた平均
      this.dispatchEvent(new CustomEvent('geowater-stats', { detail: this.stats }));
    }
    this.orbit.update(still ? 1e3 : dt); // 止めて見せるときは、視点も滑らせずに切り替える
    this._dive(still ? 1e3 : dt);
    const paused = still || this.hasAttribute('paused');
    if (paused) {
      // 停止中は視点が動いたときだけ毎コマ描き、それ以外は設定変更を拾う程度に間引く
      this.camera.updateMatrixWorld();
      const e = this.camera.matrixWorld.elements,
        l = this._cm || [];
      const same = l.length && e.every((v, i) => Math.abs(v - l[i]) < 1e-6);
      this._cm = [...e];
      if (same && (this._skip = (this._skip || 0) + 1) % (still ? 30 : 8)) return;
    }
    this.water.update(paused ? 0 : dt * this.speed, this.camera);
    this.renderer.render(this.scene3, this.camera);
    this._reveal();
  }
  // 自分で動かした視点が水に潜ったら、水中めがねのように視野を広げる。出たら戻す
  _dive(dt) {
    const p = this.camera.position,
      base = this._base || 34;
    if (!this.orbit.moved) return;
    const in_ = Math.max(Math.abs(p.x), Math.abs(p.z)) < 1 && p.y < (this._under ? 0.05 : 0.0);
    this._under = in_;
    const goal = in_ ? Math.max(58, base) : base > 50 ? 34 : base,
      f = this._fov || 34;
    if (Math.abs(goal - f) < 0.05) return;
    this._fov = f + (goal - f) * (1 - Math.exp(-dt * 4));
    this._lens();
  }
  // 遅いコマが続いたら軽い描き方へ1段ずつ移り、余裕があれば戻す。画面側の上限が 60fps より低い環境(省電力時など)もあるので、
  // 最後まで下げて出た速さをその環境の上限(_cap)として覚え、それを保てる範囲で最もきれいな段に落ち着かせる
  _adapt(ms) {
    const FULL = 16.7,
      L = this._ladder,
      at = this._rung,
      cap = this._cap || FULL;
    if (ms < cap) this._cap = Math.max(FULL, ms);
    const heavy = ms > cap * 1.1;
    if (this._up) {
      this._up = false;
      if (heavy) {
        this._step(at + 1);
        this._wait = this._back = Math.min(90, (this._back || 5) * 2);
        return;
      }
    } // 上げすぎたら1段戻し、次に試すまでの間隔を延ばす
    if (heavy && at < L.length - 1) {
      this._from ||= { ms, at };
      this._step(Math.min(L.length - 1, at + (ms > cap * 1.7 ? 2 : 1)));
      this._wait = Math.max(3, (this._back || 0) >> 1);
      return;
    }
    if (heavy && performance.now() - this._born < 12e3) {
      this._from = null;
      return; // 始まりの遅さは一時的。これをその環境の上限と思い込んで、重い段へ戻さない
    }
    if (heavy) {
      this._cap = ms;
      const d = this._from;
      this._from = null;
      if (d && ms > d.ms * 0.95) this._step(d.at);
      this._wait = 2;
      return;
    } // 軽くしても速くならなければ、描き方が原因ではない
    if (this._wait > 0) {
      this._wait--;
      return;
    }
    this._from = null;
    if (at > 0) {
      this._up = true;
      this._wait = 2;
      this._step(at - 1);
    }
  }
  // 段の一覧。[間のコマを補う間隔(0 = 補わない。tween.js), 内部解像度の倍率]
  _rungs(at = 0) {
    const t = this.getAttribute('tween');
    this._from = null;
    this._up = false;
    this._ladder = LADDER[t === 'off' ? 'off' : 'auto'].slice(t === 'on' ? 1 : 0);
    this._step(at);
  }
  // 始めの段。描き始めの数秒は、ドライバーが初めて使うシェーダーを裏で作り直していて遅い。軽い段から始め、余裕があれば上げる
  _first() {
    if (
      this.pixelRatio ||
      this.still ||
      ['fixed', 'manual'].some((k) => this.hasAttribute(k)) ||
      this.getAttribute('tween') === 'off'
    )
      return 0;
    return this.getAttribute('tween') === 'on' ? 3 : 4; // どちらも [3, 0.74]
  }
  _step(i) {
    this._rung = i;
    const [tween, scale] = this._ladder[i],
      same = scale === this.scale;
    this.tween = tween;
    this.scale = scale;
    this.water.setTween(tween);
    this.water.resolution = scale;
    if (!same) this.resize(); // 画面側の画素数も合わせる
  }
  /** 検証用: 秒数ぶん決定的に進める */
  advance(sec) {
    const n = Math.round(sec * 60);
    const g = this.renderer.getContext(),
      px = new Uint8Array(4);
    for (let i = 0; i < n; i++) {
      this.water._step(1 / 60, this.water.sub);
      if (i % 2) this.water._lay();
      if (this.renderer.isGPURenderer) this.renderer.flush();
      else if (i % 30 === 29) g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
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
    let o = typeof v === 'string' ? (this.water.sceneName === 'rock' && ROCK_VIEWS[v]) || VIEWS[v] || VIEWS.oblique : v;
    if (v === 'low' && this.water.sceneName === 'sand') {
      const S = this.water.sea,
        up = Math.max(0, S.slope * (1 - S.shore) - 0.138 * 0.9);
      o = { ...o, pol: o.pol - up * 2.2, t: [o.t[0], o.t[1] + up * 0.6, o.t[2]] };
    } // 急な浜では砂に隠れない高さへ
    this._base = o.fov || 34;
    this.orbit.moved = false;
    if ((this._fov || 34) !== this._base) {
      this._fov = this._base;
      if (this._ro) this.resize();
    }
    this.orbit.set(o, snap);
  }
  attributeChangedCallback(k, a, b) {
    if (!this.water || a === b) return;
    const w = this.water,
      o = w.opts;
    if (k === 'mesh')
      this._when(k, { mesh: b }, () => {
        this.water.setMesh(b);
        this._cm = null;
      });
    if (k === 'scene')
      this._when(k, { scene: b }, () => {
        this.water.setScene(b);
        this.dispatchEvent(new CustomEvent('geowater-scene', { detail: { scene: this.water.sceneName } }));
      });
    if (k === 'level') w.setLevel(+b);
    if (this.still && (k === 'level' || k === 'breaker')) queueMicrotask(() => this.water?.reset()); // 静止画も新しい波で描き直す
    if (k === 'credit') this._sign();
    if (k === 'motion') this._motion();
    if (k === 'tween') this._rungs();
    if (k.startsWith('terrain') && !this._land) this._reland();
    else if (k === 'terrain-detail') w.setTerrain(this._land, { detail: this._detail() });
    if (k === 'view' && VIEWS[b]) this.setView(b);
    if (k === 'sun-azimuth') w.setSun(+b, o.sunElevation);
    if (k === 'sun-elevation') w.setSun(o.sunAzimuth, +b);
    if (k === 'clarity') w.setClarity(+b);
    if (k === 'sediment') w.setSediment(b ?? 1);
    if (k === 'breaker') w.setBreaker(b);
    if (k === 'floats') this._when(k, { floats: b }, () => this.water.setFloats(b));
    if (k === 'weed') w.setWeed(b !== 'off');
    if (k === 'foam') w.setFoam(b);
    if (k === 'settle') w.setSettle(b);
    if (k === 'plankton') this._when(k, { murk: +b > 0 }, () => this.water.setPlankton(b ?? 0));
    if (k === 'plankton-color') w.setPlankton(null, b || 'green');
    if (k === 'river') this._when(k, { murk: +b > 0 }, () => this.water.setRiver(b ?? 0));
    if (k === 'river-color') w.setRiver(null, b || 'clay');
  }
  /** 設定 next に要るシェーダーがそろってから fn を呼ぶ。それまで今の絵が動き続ける。続けて変えたら、最後の1回だけを使う */
  _when(k, next, fn) {
    const W = this.water,
      N = (this._nth ||= {}),
      n = (N[k] = (N[k] || 0) + 1),
      ok = () => N[k] === n && this.water === W;
    if (!this._busy && !W.prepare(next)) return fn();
    const me = (this._busy = Promise.resolve(this._busy)
      .then(() => ok() && W.prepare(next))
      .then(() => ok() && fn())
      .catch((e) => console.error(e))
      .then(() => {
        if (this._busy === me) this._busy = null;
      }));
  }
  _reland() {
    const id = (this._landId = (this._landId || 0) + 1);
    queueMicrotask(async () => {
      if (id !== this._landId) return; // 続けて変わった属性は、最後の1回だけ読む
      const g = await this._readLand();
      if (id !== this._landId || !this.water) return;
      this._when('terrain', { terrain: !!g }, () => this.water.setTerrain(g, { detail: this._detail() }));
    });
  }
  disconnectedCallback() {
    cancelAnimationFrame(this._raf);
    this._ro?.disconnect();
    this._io?.disconnect();
    this.orbit?.dispose();
    this.water?.dispose();
    this.renderer?.dispose();
    this.water = null;
    this._mq?.removeEventListener('change', this._onMotion);
    this._hidePoster();
    this._note?.remove();
    this._credit?.remove();
    this.canvas?.remove();
    this.canvas = null;
    for (const k of this._kids || []) k.hidden = false;
    this._shown = false;
    this._on = false;
  }
}
export const defineGeoWater = (tag = 'geo-water') => {
  if (!customElements.get(tag)) customElements.define(tag, GeoWaterElement);
};
