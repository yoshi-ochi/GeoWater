import * as THREE from 'three';
import { optics, amount, swatch, visibility, VEIL } from './turbidity.js';
import { FULLSCREEN_VS } from './shaders/common.js';
import * as TS from './shaders/terrain.js';
import * as SS from './shaders/sim.js';
import { Tween } from './tween.js';
import * as RS from './shaders/render.js';
import { FRONT_FS } from './shaders/breaker.js';
const nets = (k) => (k === 'net' ? 1 : 0); // 落ち着いた泡の形
const FOAMS = { cream: 0, half: 0.5, bubble: 1 }; // 泡の質感
import * as WS from './shaders/white.js';
import * as DS from './shaders/sand.js';
import { waveTextures } from './wave-table.js';
import * as VS from './shaders/foamvol.js';
import * as US from './shaders/under.js';
import * as LS from './shaders/lace.js';
import * as AS from './shaders/air.js';
import * as PL from './shaders/plume.js';
import * as FS from './shaders/float.js';
import * as WD from './shaders/weed.js';
import { duckMesh, woodMesh } from './duck.js';
import { foamNoise } from './foam-noise.js';
import { buildTerrain } from './terrain.js';

const MESHES = ['none', 'split', 'lens', 'all'];
export const SCENES = { sand: 0, rock: 1 };
// 太陽の既定の向き(方位, 高さ)。砂浜は沖側からの逆光で波が透け、岩礁は横からの光で岩の立体が出る
const SUN = { sand: [243, 36], rock: [208, 42] };

// 波の 3 段階。H = 沖での波高[m], T = 周期[s], w = 波形の幅[s]
export const LEVELS = {
  1: { H: 0.03, T: 2.7, w: 0.34, ripple: 0.95, foam: 0.75, spray: 0.5, back: 0.25, skew: 0.1 },
  2: { H: 0.052, T: 2.9, w: 0.3, ripple: 1.0, foam: 1.0, spray: 0.8, back: 0.3, skew: 0.12 },
  3: { H: 0.115, T: 3.9, w: 0.27, ripple: 1.25, foam: 1.1, spray: 1.3, back: 0.3, skew: 0.09 },
};
// 砕け方。イリバレン数 xi = 海底勾配 / sqrt(波高 / 沖での波長) で決まる(Battjes 1974)
export const BREAKERS = {
  spilling: { xi: 0.45, label: '崩れ波' },
  plunging: { xi: 1.5, label: '巻き波' },
  collapsing: { xi: 2.9, label: '砕け寄せ波' },
  surging: { xi: 4.2, label: '寄せ上がり波' },
};
const BASE_SLOPE = 0.138,
  ss = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

export const QUALITY = {
  low: { n: 192, sub: 13, surf: 384, bed: 1024, mesh: 224, caustic: 384, grains: 224, map: 1024, sed: 256, sand: 144, air: 136 },
  medium: {
    n: 256,
    sub: 17,
    surf: 512,
    bed: 2048,
    mesh: 320,
    caustic: 512,
    grains: 320,
    map: 1280,
    sed: 384,
    sand: 224,
    air: 224,
  },
  high: { n: 320, sub: 21, surf: 768, bed: 2048, mesh: 448, caustic: 768, grains: 512, map: 2048, sed: 512, sand: 352, air: 336 },
};

const PHYS = {
  0: { g: 9.81, nu: 1.05e-6, cf: 0.009, ks: 2.6e-4, retain: 1.2e-4, evap: 2e-6, drain: 14, dry: 7200, foamLife: 3.4, stir: 2.2 },
  1: { g: 9.81, nu: 1.05e-6, cf: 0.016, ks: 0, retain: 2.2e-4, evap: 9e-6, drain: 20, dry: 7200, foamLife: 3.8, stir: 1.2 },
};

// 砂の 3 つの粒径[mm]と、巻き上げに占める割合
const SAND = { d: [0.35, 0.2, 0.08], p: [0.38, 0.48, 0.14] };
/** 沈む速さ[m/s]: Ferguson & Church (2004) */
export const fallSpeed = (mm, nu) => {
  const d = mm * 1e-3;
  return (1.65 * 9.81 * d * d) / (18 * nu + Math.sqrt(0.75 * 1.65 * 9.81 * d ** 3));
};
/** 動き出す流速[m/s]: 限界シールズ数は Soulsby (1997) */
const critSpeed = (mm, nu, cf) => {
  const d = mm * 1e-3,
    D = d * Math.cbrt((1.65 * 9.81) / (nu * nu));
  return Math.sqrt(((0.3 / (1 + 1.2 * D) + 0.055 * (1 - Math.exp(-0.02 * D))) * 1.65 * 9.81 * d) / cf);
};
/** 巻き上げの係数[mm/s]: van Rijn (1984) */
const pickUp = (mm, nu) => (1e3 * 0.00033 * 1.65 ** 0.6 * 9.81 ** 0.6 * (mm * 1e-3) ** 0.8) / nu ** 0.2;

const hash = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * 2 m x 2 m の波打ち際。THREE.Group として任意のシーンに置ける。
 *   const w = new GeoWater(renderer, { scene: 'sand', level: 2 });
 *   scene.add(w); // 毎フレーム w.update(dt, camera)
 */
export class GeoWater extends THREE.Group {
  constructor(renderer, opts = {}) {
    super();
    if (!renderer.capabilities.isWebGL2 && renderer.capabilities.isWebGL2 !== undefined)
      throw new Error('GeoWater: WebGL2 is required');
    if (!renderer.extensions.has('EXT_color_buffer_float'))
      throw new Error('GeoWater: this device cannot render to float textures (EXT_color_buffer_float)');
    renderer.extensions.get('OES_texture_float_linear');
    this.renderer = renderer;
    this.opts = {
      scene: 'sand',
      level: 2,
      quality: 'medium',
      seed: 1,
      walls: true,
      clarity: 0.6,
      sediment: 1,
      viscosity: 1,
      exposure: 0.62,
      maxPixels: 1.0e6,
      cloud: 0.45,
      floats: 'none',
      weed: true,
      foam: 'half',
      settle: 'patch',
      terrain: null,
      terrainDetail: 1,
      plankton: 0,
      planktonColor: 'green',
      river: 0,
      riverColor: 'clay',
      ...opts,
    };
    this._sunAuto = this.opts.sunAzimuth == null && this.opts.sunElevation == null;
    {
      const d = SUN[this.opts.scene] || SUN.sand;
      this.opts.sunAzimuth ??= d[0];
      this.opts.sunElevation ??= d[1];
    }
    this.q = { ...(QUALITY[this.opts.quality] || QUALITY.medium), ...this.opts.override };
    this.time = 0;
    this.frame = 0;
    this.acc = 0;
    this._waves = [];
    this._nextWave = 0;
    this._waveN = 0;
    this.resolution = 1;
    this._v2 = new THREE.Vector2();
    {
      const b = this.opts.breaker,
        v = b in BREAKERS ? BREAKERS[b].xi : parseFloat(b);
      this.opts.breaker = Number.isFinite(v) ? v : null;
    }
    this.sceneName = this.opts.scene;
    this._sea();
    this._disposables = [];
    if (opts.profile) this._prof = {};
    this._initPasses();
    this._initTargets();
    this._initMeshes();
    if (!opts.defer) this._start();
  }
  /** シェーダーを並列コンパイルしてから返す。読み込み中も画面が固まらない */
  static async create(renderer, opts = {}) {
    const w = new GeoWater(renderer, { ...opts, defer: true });
    if (renderer.isGPURenderer) await w._warmGPU();
    else await w._warm(SCENES[w.opts.scene] ?? 0);
    if (w._dead) return w;
    w._start();
    return w;
  }
  _start() {
    const c = this.renderer.domElement;
    this._onRestore = () =>
      setTimeout(() => {
        if (!this._dead) {
          this._bakeStatic();
          this.setSun(this.opts.sunAzimuth, this.opts.sunElevation, true);
          this.setScene(this.sceneName);
        }
      }, 0); // GPU が一時的に失われた後の作り直し
    c.addEventListener('webglcontextrestored', this._onRestore);
    this.setSun(this.opts.sunAzimuth, this.opts.sunElevation, true);
    this._bakeStatic();
    this._terrain = this._readTerrain(this.opts.terrain);
    this.setScene(this.opts.scene);
    this.setFloats(this.opts.floats);
    this.setWeed(this.opts.weed);
    this.started = true;
  }
  /** WebGPU: 描かずに一通り呼び出し、要るシェーダーを並列に用意する */
  async _warmGPU(scene = this.opts.scene, cams = [[0, 1, 3]]) {
    const r = this.renderer,
      cam = new THREE.PerspectiveCamera(34, 1, 0.03, 30);
    await r.collect(() => {
      if (!this.started) this._start();
      this._far = false;
      this._step(1 / 60, 1);
      this._compose();
      r.domElement.width ||= 4;
      for (const p of cams) {
        cam.position.set(...p);
        cam.lookAt(0, 0, 0);
        cam.updateMatrixWorld();
        for (const o of [this._grnMat, this._airMat]) this._points(o, this._nRT, false);
        if (this.opts.walls) this._points(this._airWall, this._nRT, false);
        r.setRenderTarget(null);
        this.surface.onBeforeRender(r, null, cam);
        r.setRenderTarget(null);
        r.draw(this.surface.material, this.surface.geometry, false);
      }
      if (this.opts.tween)
        for (const [m, t] of [...this._passes(), [this.P.mapCopy, this.R.map]]) {
          r.setRenderTarget(t);
          r.draw(m, this._quad.geometry, false);
        }
    });
    this.started = false;
  }
  async _warm(scene) {
    const r = this.renderer,
      g = this._quad.geometry,
      off = new THREE.Scene(),
      scr = new THREE.Scene();
    const add = (sc, m, geo = g) => {
      const o = new THREE.Mesh(geo, m);
      o.frustumCulled = false;
      sc.add(o);
    };
    for (const [k, m] of Object.entries(this.P))
      if (k !== 'height' + (1 - scene) && !k.startsWith('under') && (k !== 'userHeight' || this.opts.terrain)) add(off, m);
    add(off, this._gMesh.material, this._gMesh.geometry);
    add(off, this._cMesh.material, this._cMesh.geometry);
    add(off, this._vMesh.material, this._vMesh.geometry);
    add(scr, this.surface.material);
    if (this.opts.tween) for (const [m, t] of this._passes()) add(t ? off : scr, m);
    for (const m of [this._mapMat, this._impMat, this._sprMat]) add(off, m, this._pts);
    add(off, this._pdMat, this._lGeo);
    add(off, this._pkMat, this._lGeo);
    add(off, this._psiMat, this._psiGeo);
    add(off, this._grnMat, this._gPts);
    add(off, this._airMat, this._aPts);
    if (this.opts.walls) add(off, this._airWall, this._aPts);
    if (this.opts.floats !== 'none') {
      this._initFloats();
      const F = this._fl;
      add(off, F.sim);
      for (const m of F.draws) add(off, m.material, m.geometry);
      add(off, F.imp.material, F.imp.geometry);
    }
    if (this.opts.weed && scene) {
      this._initWeed();
      add(off, this._wd.sim);
      for (const m of this._wd.draws) add(off, m.material, m.geometry);
    }
    const t = r.getRenderTarget();
    r.setRenderTarget(this.R.surf);
    const a = r.compileAsync(off, this._qCam);
    r.setRenderTarget(t);
    await Promise.all([a, r.compileAsync(scr, this._qCam)]);
  }
  /**
   * 設定を変える前に、要るシェーダーを裏で用意する(WebGPU)。今の絵は動き続ける。そろっていれば null を返す。
   * 先回りで全部を用意すると、CPU を長く使い続けて描画まで遅くなるので、選ばれてから用意する
   */
  prepare({ scene, floats, murk, terrain, mesh } = {}) {
    const r = this.renderer,
      S = this.shared,
      v = {},
      q = this._quad.geometry,
      a = [];
    if (!r.isGPURenderer) return null;
    const s = SCENES[scene] ?? S.uScene.value,
      u = terrain ?? !!this._terrain;
    if (s !== S.uScene.value) v.uScene = v.uRock = s;
    if (murk) v.uTurb = 1;
    if (u !== !!this._terrain) v.uUser = +u;
    if (MESHES.includes(mesh)) v.uWire = MESHES.indexOf(mesh);
    const all = { uScene: s, uRock: s, uUser: +u, uTurb: +(murk || S.uTurb.value) }; // 変わらない値も、材質に残っている古い値ではなくこれで用意する
    const at = (m, t, g = q, pts = false) => {
      r.setRenderTarget(t);
      r.draw(m, g, pts);
    };
    const { P, R } = this;
    if ('uScene' in v || 'uUser' in v) {
      const f = new THREE.WebGLRenderTarget(4, 4, { type: THREE.FloatType, depthBuffer: false });
      if (s && this.opts.weed) this._initWeed();
      a.push(
        r.collect(() => {
          if (u) at(P.userHeight, f);
          at(P['height' + s], f);
          if (s || u) at(P.relax, f);
          if (s) {
            at(P.pool, R.bed0);
            at(P.surfCopy, R.surfP);
          } else at(P.bedUp, R.state[0]);
          if (s && this._wd) {
            const { sim, rt, draws } = this._wd;
            at(sim, rt[0]);
            at(draws[0].material, this._gRT, draws[0].geometry);
            at(draws[1].material, this._sRT, draws[1].geometry);
          }
        }, all),
      );
      f.dispose();
    }
    if (floats && floats !== 'none') {
      this._initFloats();
      const F = this._fl,
        vis = F.draws.map((m) => m.visible);
      for (const m of F.draws) m.visible = true; // 隠れている物は描かれず、用意から漏れる
      a.push(
        r.collect(() => {
          at(F.sim, F.rt[1]);
          r.setRenderTarget(R.impact);
          r.render(F.is, this._qCam);
          r.setRenderTarget(this._gRT);
          r.render(F.pos, this._qCam);
          r.setRenderTarget(this._sRT);
          r.render(F.sh, this._qCam);
          r.render(F.col, this._qCam);
        }, all),
      );
      F.draws.forEach((m, k) => (m.visible = vis[k]));
    }
    if (Object.keys(v).length) a.push(r.variant(v));
    const w = a.filter(Boolean);
    return w.length ? Promise.all(w).then(() => {}) : null;
  }
  /** 見ている間に要るようになるシェーダー(間のコマを補う処理、水中)を裏で用意する。WebGL2 では、もう片方の基質のぶんも */
  async preload({ under = true } = {}) {
    const T = this._passes();
    if (this.renderer.isGPURenderer) {
      const { P, renderer: r } = this,
        L = T.map(([m, t]) => [m, t]);
      if (under)
        L.push(
          [P.underPos, this._gRT],
          [P.underVol, this._uRT],
          [P.under, this._sRT],
          [this._bubMat, this._wRT, this._pts, true],
          [this._airSub, this._wRT, this._aPts, true],
        );
      L.push([P.mapCopy, this.R.map]);
      // 描画の邪魔をしないよう、1つずつ
      for (const [m, t, g = this._quad.geometry, pts = false] of L) {
        if (this._dead) return;
        await r.collect(() => {
          r.setRenderTarget(t);
          r.draw(m, g, pts);
        });
      }
      return;
    }
    const s = new THREE.Scene(),
      m = new THREE.Mesh(this._quad.geometry, this.P['height' + (1 - this.shared.uScene.value)]);
    s.add(m);
    for (const k of ['underPos', 'underVol', 'under']) s.add(new THREE.Mesh(this._quad.geometry, this.P[k]));
    for (const [p] of T) s.add(new THREE.Mesh(this._quad.geometry, p));
    s.add(new THREE.Mesh(this._pts, this._bubMat));
    s.add(new THREE.Mesh(this._aPts, this._airSub));
    if (this.opts.weed && !this._wd) {
      this._initWeed();
      s.add(
        new THREE.Mesh(this._quad.geometry, this._wd.sim),
        ...this._wd.draws.map((d) => new THREE.Mesh(d.geometry, d.material)),
      );
    }
    const r = this.renderer,
      t = r.getRenderTarget();
    r.setRenderTarget(this.R.surf);
    const a = r.compileAsync(s, this._qCam);
    r.setRenderTarget(t);
    await a;
  }

  // ---------------- 準備 ----------------
  _initPasses() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this._quad = new THREE.Mesh(g);
    this._quad.frustumCulled = false;
    this._qScene = new THREE.Scene();
    this._qScene.add(this._quad);
    this._qCam = new THREE.Camera();
    this._disposables.push(g);
    const u = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));
    const pass = (fs, uni) => {
      const m = new THREE.RawShaderMaterial({
        name: 'gw' + (this._mi = (this._mi || 0) + 1),
        glslVersion: THREE.GLSL3,
        vertexShader: FULLSCREEN_VS,
        fragmentShader: fs,
        uniforms: u(uni),
        depthTest: false,
        depthWrite: false,
      });
      this._disposables.push(m);
      return m;
    };
    const S = (this.shared = u({
      tSurf: null,
      tFoam: null,
      tFlowUV: null,
      tFoamK: null,
      tMap: null,
      tCurve: null,
      tJet: null,
      tGround: null,
      tBedN: null,
      tBedM: null,
      tBedL: null,
      tDetail: null,
      tFoamTex: null,
      tCaustic: null,
      tSky: null,
      tSed: null,
      tSedN: null,
      tGrain: null,
      tVol: null,
      tLaceA: null,
      tPlA: null,
      tNoise3: null,
      tFrA: null,
      tFrB: null,
      uCam: new THREE.Vector3(),
      uSun: new THREE.Vector3(0, 1, 0),
      uSunColor: new THREE.Color(),
      uAbsorb: new THREE.Vector3(),
      uScatter: new THREE.Vector3(),
      uGradeLow: new THREE.Vector3(0.05, 0.058, 0.072),
      uGradeHigh: new THREE.Vector3(0.982, 0.968, 0.94),
      uTime: 0,
      uSea: 0,
      uExposure: 1,
      uBase: -0.4,
      uScene: 0,
      uSeedB: this.opts.seed * 100,
      uDebug: 0,
      uFroth: FOAMS[this.opts.foam] ?? 0.5,
      uNet: nets(this.opts.settle),
      uInvModel: new THREE.Matrix4(),
      uTurb: 0,
      uMurkC: new THREE.Vector2(),
      uPlk: [new THREE.Vector4(), new THREE.Vector4()],
      uRiv: [new THREE.Vector4(), new THREE.Vector4()],
    }));
    this.shared.tNoise3.value = foamNoise();
    this._disposables.push(this.shared.tNoise3.value);
    const wt = waveTextures();
    this.shared.tCurve.value = wt.curve;
    this.shared.tJet.value = wt.jet;
    this._disposables.push(wt.curve, wt.jet);
    const WT = { tCurve: wt.curve, tJet: wt.jet };
    this.P = {
      userHeight: pass(TS.USER_HEIGHT_FS, { tUser: null }),
      height0: pass(TS.SAND_HEIGHT_FS, { uSlope: 0.138, uShore: 0.1, uSeed: 1, uStage: 0, tHeight: null, uUser: 0, uDetail: 1 }),
      height1: pass(TS.ROCK_HEIGHT_FS, { uSeed: 1, uStage: 0, tHeight: null, uUser: 0, uDetail: 1 }),
      relax: pass(TS.SLOPE_LIMIT_FS, { tHeight: null, uStep: 1, uSeed: 1, uMax: 1.5 }),
      normal: pass(TS.TERRAIN_NORMAL_FS, { tHeight: null }),
      light: pass(TS.TERRAIN_LIGHT_FS, { tBedN: null, uSun: S.uSun.value, uScene: 0 }),
      detail: pass(TS.DETAIL_FS, { uScene: 0, uSize: 1024 }),
      foamTex: pass(RS.FOAM_TEX_FS, {}),
      sky: pass(RS.SKY_FS, {
        uSun: S.uSun.value,
        uZenith: new THREE.Color(),
        uHorizon: new THREE.Color(),
        uSunColor: S.uSunColor.value,
        uCloud: 0.45,
      }),
      bed: pass(SS.COPY_BED_FS, { tHeight: null, uSea: 0, uScene: 0 }),
      swe: pass(SS.SWE_FS, {
        tState: null,
        tGround: null,
        uDt: 0,
        uG: 9.81,
        uNu: 1e-6,
        uCf: 0.01,
        uKs: 0,
        uRetain: 1e-4,
        uEvap: 0,
        uEddy: 1e-4,
        uTime: 0,
        uSea: 0,
        uWave: Array.from({ length: 5 }, () => new THREE.Vector4(-100, 0, 1, 0)),
        uWaveB: Array.from({ length: 5 }, () => new THREE.Vector4()),
      }),
      surfCopy: pass(SS.COPY_FS, { tSrc: null }),
      mapCopy: pass(SS.MAP_COPY_FS, { tSrc: null, tAge: null, uK: 0 }),
      surface: pass(SS.SURFACE_FS, {
        tPrev: null,
        uKeep: 0,
        uScene: 0,
        tState: null,
        tBedN: null,
        tRipple: null,
        tFlowUV: null,
        tFoam: null,
        tMap: null,
        tRip: null,
        tVol: null,
        tSedN: null,
        uTime: 0,
        uRipple: 1,
        uMeniscus: 0.0016,
      }),
      ripple: pass(SS.RIPPLE_FS, { uTime: 0 }),
      laceSim: pass(LS.LACE_SIM_FS, {
        tLaceA: null,
        tFoamK: null,
        tVol: null,
        tState: null,
        tBedN: null,
        tFoam: null,
        uDt: 0,
        uTime: 0,
        uScene: 0,
      }),
      airSim: pass(AS.AIR_SIM_FS, {
        tPos: null,
        tVel: null,
        tState: null,
        tFoam: null,
        tFoamK: null,
        tFlowUV: null,
        tEddy: null,
        tLaceA: null,
        tPlA: null,
        tPlB: null,
        uDt: 0,
        uTime: 0,
        uFrame: 0,
      }),
      vortSim: pass(PL.VORT_SIM_FS, {
        tPos: null,
        tVel: null,
        tState: null,
        tFoam: null,
        tFoamK: null,
        tPlA: null,
        tPlB: null,
        uDt: 0,
        uFrame: 0,
      }),
      plumeSim: pass(PL.PLUME_SIM_FS, {
        tPlA: null,
        tPsi: null,
        tState: null,
        tFoam: null,
        tFoamK: null,
        tLaceA: null,
        tNoise3: this.shared.tNoise3.value,
        uDt: 0,
        uTime: 0,
        uScene: 0,
      }),
      stay: pass(LS.STAY_FS, {
        tGround: null,
        uScene: 0,
        tLive: null,
        tStay: null,
        tAge: null,
        tState: null,
        tFoamTex: null,
        tBedN: null,
        uDt: 0,
        uFrame: 0,
      }),
      lace: pass(LS.LACE_MAP_FS, {
        tPos: null,
        tVel: null,
        tP0: null,
        tP1: null,
        tP2: null,
        tLaceA: null,
        tFoamTex: null,
        tVol: null,
        tState: null,
      }),
      patchSim: pass(LS.PATCH_SIM_FS, {
        tPos: null,
        tVel: null,
        tLaceA: null,
        tFoamK: null,
        tVol: null,
        tDens: null,
        uDt: 0,
        uFrame: 0,
      }),
      vol: pass(SS.VOL_FS, { tMap: null, tFoamK: null, tVol: null, tFlowUV: null, tNoise3: this.shared.tNoise3.value, uTime: 0 }),
      pool: pass(SS.POOL_FS, { tState: null, tPool: null, uFirst: 1 }),
      foam: pass(SS.FOAM_FS, {
        ...WT,
        tFrA: null,
        tFrB: null,
        tState: null,
        tFoam: null,
        tFlowUV: null,
        tFoamTex: null,
        tBedN: null,
        tSedB: null,
        tVol: null,
        tEddy: null,
        tNoise3: this.shared.tNoise3.value,
        uDt: 0,
        uTime: 0,
        uScene: 0,
      }),
      bedUp: pass(DS.BED_UP_FS, { tState: null, tBed0: null, tSedB: null }),
      sed: pass(DS.SED_FS, {
        tBedM: null,
        tSed: null,
        tSedB: null,
        tState: null,
        tFoam: null,
        tFlowUV: null,
        tEddy: null,
        tBedN: null,
        uDt: 0,
        uTime: 0,
        uStir: 1,
        uCf: 0.01,
        uInit: 1,
        uScene: 0,
        uWs: new THREE.Vector3(),
        uUc: new THREE.Vector3(),
        uPick: new THREE.Vector3(),
        uDiam: new THREE.Vector3(...SAND.d),
      }),
      grain: pass(DS.GRAIN_FS, {
        tPos: null,
        tVel: null,
        tSed: null,
        tSedB: null,
        tState: null,
        tSurf: null,
        tFoam: null,
        tFlowUV: null,
        tEddy: null,
        tBedN: null,
        uDt: 0,
        uTime: 0,
        uStir: 1,
        uNu: 1e-6,
        uFrame: 0,
        uScene: 0,
      }),
      white: pass(WS.WHITE_FS, {
        ...WT,
        tFrA: null,
        tFrB: null,
        tPos: null,
        tVel: null,
        tState: null,
        tSurf: null,
        tFoam: null,
        tFoamK: null,
        tFlowUV: null,
        tMap: null,
        tEddy: null,
        tBedN: null,
        uDt: 0,
        uTime: 0,
        uSpray: 1,
        uFoamGain: 1,
        uFoamLife: 3,
        uFrame: 0,
        uScene: 0,
      }),
      eddy: pass(WS.EDDY_FS, {}),
      raft: pass(WS.RAFT_FS, {}),
      wavelet: pass(WS.WAVELET_FS, {
        tRip: null,
        tState: null,
        tImpact: null,
        tFoam: null,
        tEddy: null,
        uDt: 0,
        uTime: 0,
        uFirst: 1,
      }),
      ground: pass(SS.GROUND_FS, {
        tState: null,
        tGround: null,
        tImpact: null,
        uDt: 0,
        uKs: 0,
        uDrain: 10,
        uDry: 30,
        uSea: 0,
        uInit: 1,
        uScene: 0,
        uTime: 0,
        uMurk: new THREE.Vector2(),
      }),
      front: pass(FRONT_FS, {
        tFrA: null,
        tFrB: null,
        tState: null,
        uDt: 0,
        uDead: 0,
        uRock: 0,
        uFrame: 0,
        uPlunge: 1,
        uOnset: 0.5,
        uTime: 0,
        uW: [0, 1].map(() => new THREE.Vector4(-100, 0, 0, 1)),
        uSeedW: new THREE.Vector4(),
      }),
    };
    for (const k in this.P) this.P[k].name = 'gw_' + k;
    this.P.surface.userData.unroll = 16;
    this.P.ground.userData.unroll = 5;
    this.P.vol.uniforms.uFroth = this.shared.uFroth;
    this.P.lace.uniforms.uNet = this.P.stay.uniforms.uNet = this.shared.uNet;
  }

  /** 泡の地図の2枚目: 取り残された瞬間の量と、寿命のどこまで来たか */
  _aged(t) {
    const a = t.textures[1];
    a.type = THREE.HalfFloatType;
    a.format = THREE.RGFormat;
    a.generateMipmaps = false;
    a.minFilter = a.magFilter = THREE.NearestFilter;
    a.anisotropy = 1;
    return t;
  }
  _rt(w, h, o = {}) {
    const mip = !!o.mip;
    const t = new THREE.WebGLRenderTarget(w, h, {
      type: o.type ?? THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      count: o.count ?? 1,
      depthBuffer: !!o.depth,
      minFilter: mip ? THREE.LinearMipmapLinearFilter : (o.filter ?? THREE.LinearFilter),
      magFilter: o.filter ?? THREE.LinearFilter,
      wrapS: o.wrapS ?? THREE.ClampToEdgeWrapping,
      wrapT: o.wrapT ?? THREE.RepeatWrapping,
      generateMipmaps: mip,
      anisotropy: o.aniso ?? 1,
    });
    this._disposables.push(t);
    return t;
  }

  _initTargets() {
    const { n, surf, bed, caustic } = this.q;
    const k = 1.125;
    const F = THREE.FloatType,
      R = THREE.RepeatWrapping,
      B = THREE.UnsignedByteType;
    const fl = this.renderer.extensions.has('OES_texture_float_linear') ? THREE.LinearFilter : THREE.NearestFilter;
    this.R = {
      state: [0, 1].map(() => this._rt(n * k, n, { type: F, filter: fl })),
      ground: [0, 1].map(() => this._rt(n * k, n)),
      bed0: this._rt(n * k, n, { type: F, filter: fl }),
      foam: [0, 1].map(() => this._rt(surf * k, surf, { count: 4 })),
      lace: [0, 1].map(() => this._rt(n * k, n)),
      patch: [0, 1].map(() => this._rt(20, 20, { type: F, count: 2, filter: THREE.NearestFilter })),
      dens: this._rt(144, 128),
      pick: [0, 1, 2].map((i) => this._rt(288, 256, { filter: i < 2 ? THREE.NearestFilter : THREE.LinearFilter, depth: true })),
      vol: this._rt(surf * k * 1.5, surf * 1.5),
      surf: this._rt(surf * k, surf),
      surfP: this._rt(surf * k, surf),
      front: [0, 1].map(() => this._rt(2, n, { type: F, count: 2, filter: THREE.NearestFilter })),
      ripple: this._rt(256, 256, { wrapS: R }),
      bed: this._rt(bed * k, bed, { count: 2, mip: true, aniso: 4 }),
      light: this._rt(1152, 1024, { type: B, mip: true }),
      detail: this._rt(1024, 1024, { type: B, mip: true, wrapS: R, aniso: 8 }),
      foamTex: this._rt(1024, 1024, { type: B, mip: true, wrapS: R, aniso: 8 }),
      caustic: this._rt(caustic * k, caustic),
      sky: this._rt(512, 512, { mip: true, wrapT: THREE.ClampToEdgeWrapping }),
      white: [0, 1].map(() => this._rt(this.q.grains, this.q.grains, { type: F, count: 2, filter: THREE.NearestFilter })),
      eddy: this._rt(256, 256, { wrapS: R }),
      raft: this._rt(512, 512, { type: B, mip: true, wrapS: R }),
      map: this._aged(this._rt(this.q.map * k, this.q.map, { type: B, mip: true, aniso: 2, count: 2 })),
      map2: this._aged(this._rt(this.q.map * k, this.q.map, { type: B, mip: true, aniso: 2, count: 2 })),
      live: this._rt(this.q.map * k, this.q.map, { type: B, mip: true }),
      sed: [0, 1].map(() => this._rt(this.q.sed * k, this.q.sed, { type: F, filter: fl, count: 3 })),
      grain: [0, 1].map(() => this._rt(this.q.sand, this.q.sand, { type: F, count: 2, filter: THREE.NearestFilter })),
      air: [0, 1].map(() => this._rt(this.q.air, this.q.air, { type: F, count: 2, filter: THREE.NearestFilter })),
      vort: [0, 1].map(() => this._rt(PL.VORT, PL.VORT, { type: F, count: 2, filter: THREE.NearestFilter })),
      psi: this._rt(656, 396, { filter: THREE.NearestFilter }),
      plume: [0, 1].map(() => this._rt(656, 396, { count: 2 })), // 砕けた波の下の縦の渦と、3次元の気泡の濃さ
      impact: this._rt(576, 512),
      rip: [0, 1].map(() => this._rt(576, 512)),
    };
    const S = this.shared,
      T = this.R;
    S.tSurf.value = T.surf.texture;
    S.tBedN.value = T.bed.textures[0];
    S.tBedM.value = T.bed.textures[1];
    S.tBedL.value = T.light.texture;
    S.tDetail.value = T.detail.texture;
    S.tFoamTex.value = T.foamTex.texture;
    S.tCaustic.value = T.caustic.texture;
    S.tSky.value = T.sky.texture;
    S.tMap.value = T.map.texture;
  }

  _initMeshes() {
    const mat = (vs, fs, extra = {}, o = {}) => {
      const m = new THREE.RawShaderMaterial({
        name: 'gwDraw' + (this._mi = (this._mi || 0) + 1),
        glslVersion: THREE.GLSL3,
        vertexShader: vs,
        fragmentShader: fs,
        uniforms: { ...this.shared, ...extra },
        ...o,
      });
      this._disposables.push(m);
      return m;
    };
    const m = this.q.mesh,
      mx = Math.round(m * 1.4);
    const grid = (nx, nz, x0, x1, z0, z1, uv) => {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
      const idx = new Uint32Array(nx * nz * 6);
      let i = 0;
      for (let b = 0; b <= nz; b++)
        for (let a = 0; a <= nx; a++) {
          const x = x0 + ((x1 - x0) * a) / nx,
            z = z0 + ((z1 - z0) * b) / nz;
          pos[i++] = x;
          pos[i++] = uv ? z : 0;
          pos[i++] = uv ? 0 : z;
        }
      i = 0;
      for (let b = 0; b < nz; b++)
        for (let a = 0; a < nx; a++) {
          const p = b * (nx + 1) + a;
          idx[i++] = p;
          idx[i++] = p + nx + 1;
          idx[i++] = p + 1;
          idx[i++] = p + 1;
          idx[i++] = p + nx + 1;
          idx[i++] = p + nx + 2;
        }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      this._disposables.push(g);
      return g;
    };
    // 上面と側壁。位置バッファだけに描く
    const top = grid(mx, m, -1, 1, -1, 1);
    const nt = top.attributes.position.count;
    const pos = Array.from(top.attributes.position.array),
      face = new Array(nt).fill(0),
      idx = Array.from(top.index.array);
    this._topCount = idx.length;
    const wall = (ax, sgn, id) => {
      const s0 = pos.length / 3;
      for (let i = 0; i <= m; i++) {
        const t = -1 + (2 * i) / m;
        for (const y of [0, 1]) {
          pos.push(ax ? sgn : t, y, ax ? t : sgn);
          face.push(id);
        }
      }
      for (let i = 0; i < m; i++) {
        const p = s0 + i * 2;
        if ((ax ? 1 : -1) * sgn > 0) idx.push(p, p + 1, p + 2, p + 2, p + 1, p + 3);
        else idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
      }
    };
    wall(true, 1, 1);
    wall(true, -1, 2);
    wall(false, 1, 3);
    wall(false, -1, 4);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    gg.setAttribute('aFace', new THREE.Float32BufferAttribute(face, 1));
    gg.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    this._disposables.push(gg);
    this._gU = { uMVP: { value: new THREE.Matrix4() }, uPixel: { value: 0.001 } };
    this._gMesh = new THREE.Mesh(gg, mat(RS.GBUF_VS, RS.GBUF_FS, this._gU, { side: THREE.DoubleSide }));
    this._gMesh.frustumCulled = false;
    this._gScene = new THREE.Scene();
    this._gScene.add(this._gMesh);
    this.setWalls(this.opts.walls);
    this._gRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      count: 2,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this._sRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this._wRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this._nRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    this.shared.tGrain.value = this._nRT.texture;
    this._vRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this._disposables.push(this._gRT, this._sRT, this._wRT, this._nRT, this._vRT);
    {
      const v = grid(mx >> 1, m >> 1, -1, 1, -1, 1); // 厚みのある泡: 水面を泡の厚みだけ持ち上げた殻。表面は画素ごとに探すので、網目は水面の半分でよい
      this._vMesh = new THREE.Mesh(
        v,
        mat(
          VS.FOAMVOL_VS,
          VS.FOAMVOL_FS,
          {
            ...this._gU,
            uPixel: (this._vPx = { value: 0 }),
            uVK: (this._vK = { value: new THREE.Vector2(1, 1) }),
            tGPos: { value: this._gRT.textures[0] },
          },
          { side: THREE.FrontSide },
        ),
      );
      this._vMesh.material.name = 'gwFoamVol';
      this._vMesh.frustumCulled = false;
      this._vScene = new THREE.Scene();
      this._vScene.add(this._vMesh);
    }
    for (const [k, fs, unroll] of [
      ['shade', RS.SHADE_FS, 5],
      ['shadeWall', RS.SHADE_WALL_FS, 5],
      ['air', AS.AIR_FS],
    ]) {
      this.P[k] = new THREE.RawShaderMaterial({
        name: 'gw_' + k,
        userData: { unroll },
        glslVersion: THREE.GLSL3,
        vertexShader: FULLSCREEN_VS,
        fragmentShader: fs,
        uniforms: {
          ...this.shared,
          tPos: { value: this._gRT.textures[0] },
          tNrm: { value: this._gRT.textures[1] },
          uPixel: this._gU.uPixel,
        },
        depthTest: false,
        depthWrite: false,
      });
      this._disposables.push(this.P[k]);
    }
    this._uRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      count: 2,
      depthBuffer: false,
    });
    this._disposables.push(this._uRT);
    {
      const U = this._gU;
      U.uInvMVP = { value: new THREE.Matrix4() };
      U.uGRes = { value: new THREE.Vector2(4, 4) };
      const mk = (name, vs, fs, u) => {
        const m = (this.P[name] = new THREE.RawShaderMaterial({
          name: 'gw_' + name,
          glslVersion: THREE.GLSL3,
          vertexShader: vs,
          fragmentShader: fs,
          uniforms: u,
          depthTest: false,
          depthWrite: false,
        }));
        this._disposables.push(m);
      }; // 水中の視点
      mk('underPos', US.UNDER_VS, US.UNDER_POS_FS, {
        uInvMVP: U.uInvMVP,
        uGRes: U.uGRes,
        tSurf: this.shared.tSurf,
        tBedN: this.shared.tBedN,
        uCam: this.shared.uCam,
        uScene: this.shared.uScene,
      });
      mk('under', FULLSCREEN_VS, US.UNDER_FS, {
        ...this.shared,
        tPos: { value: this._gRT.textures[0] },
        tUA: { value: this._uRT.textures[0] },
        tUB: { value: this._uRT.textures[1] },
        uInvMVP: U.uInvMVP,
        uGRes: U.uGRes,
        uPixel: U.uPixel,
      });
      mk('underVol', FULLSCREEN_VS, US.UNDER_VOL_FS, { ...this.shared, tPos: { value: this._gRT.textures[0] } });
    }
    this.surface = new THREE.Mesh(
      this._quad.geometry,
      new THREE.RawShaderMaterial({
        name: 'gwCompose',
        glslVersion: THREE.GLSL3,
        vertexShader: RS.COMPOSE_VS,
        fragmentShader: RS.COMPOSE_FS,
        uniforms: {
          tShade: { value: this._sRT.texture },
          tSpr: { value: this._wRT.texture },
          tFVol: { value: this._vRT.texture },
          uExposure: this.shared.uExposure,
          uMesh: (this._mesh = { value: new THREE.Vector3(0.5, 0.5, 0.22) }),
          uWire: (this._wire = { value: 0 }),
          uCell: { value: new THREE.Vector2(2 / mx, 2 / m) },
          tPos: { value: this._gRT.textures[0] },
          uMVP: this._gU.uMVP,
          uGradeLow: this.shared.uGradeLow,
          uGradeHigh: this.shared.uGradeHigh,
        },
        transparent: true,
        premultipliedAlpha: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: true,
      }),
    );
    this._disposables.push(this.surface.material);
    this.surface.frustumCulled = false;
    this.surface.onBeforeRender = (r, sc, cam) => (this._tween?.on ? this._tween.show(cam) : this._render(cam));
    this.add(this.surface);
    // 泡と飛沫の粒(点)。最大値で重ねると気泡どうしの境目が残る
    const n = this.q.grains,
      pg = (this._pts = new THREE.BufferGeometry());
    pg.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(n * n), 1));
    pg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 9);
    this._disposables.push(pg);
    const pu = (this._ptU = { tPos: { value: null }, tVel: { value: null } });
    const pm = (name, vs, fs, u, eq) => {
      const m = new THREE.RawShaderMaterial({
        name,
        glslVersion: THREE.GLSL3,
        vertexShader: vs,
        fragmentShader: fs,
        uniforms: { ...u, ...pu },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendEquation: eq,
      });
      this._disposables.push(m);
      return m;
    };
    this._mapMat = pm(
      'gwMap',
      WS.MAP_VS,
      WS.MAP_FS,
      { tRaft: { value: this.R.raft.texture }, tSurf: { value: this.R.surf.texture }, uTexel: { value: this.q.map / 2 } },
      THREE.MaxEquation,
    );
    this._impMat = pm('gwImpact', WS.IMPACT_VS, WS.IMPACT_FS, { uTexel: { value: 256 } }, THREE.AddEquation);
    this._sprMat = pm(
      'gwSpray',
      RS.SPRAY_VS,
      RS.SPRAY_DRAW_FS,
      {
        ...this.shared,
        tGPos: { value: this._gRT.textures[0] },
        uMVP: this._gU.uMVP,
        uPixel: this._gU.uPixel,
        uRes: { value: new THREE.Vector2() },
      },
      THREE.AddEquation,
    );
    this._bubMat = pm(
      'gwBubble',
      US.BUBBLE_VS,
      US.BUBBLE_FS,
      {
        ...this.shared,
        tGPos: { value: this._gRT.textures[0] },
        tUA: { value: this._uRT.textures[0] },
        tUB: { value: this._uRT.textures[1] },
        uMVP: this._gU.uMVP,
        uPixel: this._gU.uPixel,
      },
      THREE.AddEquation,
    );
    const gn = this.q.sand,
      gp = (this._gPts = new THREE.BufferGeometry());
    gp.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(gn * gn), 1));
    gp.boundingSphere = pg.boundingSphere;
    this._disposables.push(gp); // 砂粒
    this._grnMat = pm(
      'gwGrain',
      DS.GRAIN_VS,
      DS.GRAIN_DRAW_FS,
      { ...this.shared, tGPos: { value: this._gRT.textures[0] }, uMVP: this._gU.uMVP, uPixel: this._gU.uPixel },
      THREE.AddEquation,
    );
    this._grnMat.uniforms.tPos = { value: null };
    this._grnMat.uniforms.tVel = { value: null };
    {
      const an = this.q.air,
        g = (this._aPts = new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(an * an), 1));
      g.boundingSphere = pg.boundingSphere;
      this._disposables.push(g);
    } // 水中の気泡
    this._airMat = pm(
      'gwAir',
      AS.AIR_VS,
      AS.AIR_DRAW_FS,
      { ...this.shared, tGPos: { value: this._gRT.textures[0] }, uMVP: this._gU.uMVP, uPixel: this._gU.uPixel },
      THREE.AddEquation,
    );
    this._airSub = pm(
      'gwAirSub',
      AS.AIR_SUB_VS,
      AS.AIR_SUB_FS,
      {
        ...this.shared,
        tGPos: { value: this._gRT.textures[0] },
        tUA: { value: this._uRT.textures[0] },
        tUB: { value: this._uRT.textures[1] },
        uMVP: this._gU.uMVP,
        uPixel: this._gU.uPixel,
      },
      THREE.AddEquation,
    );
    this._airWall = pm(
      'gwAirWall',
      AS.AIR_WALL_VS,
      AS.AIR_WALL_FS,
      { ...this.shared, tGPos: { value: this._gRT.textures[0] }, uMVP: this._gU.uMVP, uPixel: this._gU.uPixel },
      THREE.AddEquation,
    );
    for (const m of [this._airMat, this._airSub, this._airWall]) {
      m.uniforms.tPos = { value: null };
      m.uniforms.tVel = { value: null };
    }
    {
      const g = (this._lGeo = new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(400 * 12), 1));
      g.boundingSphere = pg.boundingSphere;
      this._disposables.push(g); // 残った泡の網の切れ端
      this._pdMat = pm('gwPatchDens', LS.PATCH_VS, LS.PATCH_DENS_FS, {}, THREE.AddEquation);
      this._pkMat = pm(
        'gwPatchPick',
        LS.PATCH_VS,
        LS.PATCH_PICK_FS,
        { tP0: { value: null }, tP1: { value: null }, uK: { value: 0 } },
        THREE.AddEquation,
      );
      Object.assign(this._pkMat, { transparent: false, blending: THREE.NoBlending, depthTest: true, depthWrite: true });
      for (const m of [this._pdMat, this._pkMat]) {
        m.side = THREE.DoubleSide;
        m.uniforms.tPos = { value: null };
        m.uniforms.tVel = { value: null };
      }
      this._lMesh = new THREE.Mesh(g, this._pdMat);
      this._lMesh.frustumCulled = false;
      this._lScene = new THREE.Scene();
      this._lScene.add(this._lMesh);
    }
    {
      const g = (this._psiGeo = new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(PL.VORT * PL.VORT * 2 * 12 * 6), 1));
      g.boundingSphere = pg.boundingSphere;
      this._disposables.push(g);
      this._psiMat = pm('gwPsi', PL.PSI_VS, PL.PSI_FS, { tState: { value: null } }, THREE.AddEquation);
      this._psiMat.side = THREE.DoubleSide;
      this._psiMat.uniforms.tPos = { value: null };
      this._psiMat.uniforms.tVel = { value: null };
    }
    this._pMesh = new THREE.Points(pg, this._mapMat);
    this._pMesh.frustumCulled = false;
    this._pScene = new THREE.Scene();
    this._pScene.add(this._pMesh);
    // 集光
    const cg = grid(Math.round(this.q.surf * 0.46), Math.round(this.q.surf * 0.46), 0, 1, -0.06, 1.06, true);
    this._cMesh = new THREE.Mesh(
      cg,
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: SS.CAUSTIC_VS,
        fragmentShader: SS.CAUSTIC_FS,
        uniforms: {
          tSurf: this.shared.tSurf,
          uSun: this.shared.uSun,
          uCell: { value: new THREE.Vector2(1.5, 1.5).divideScalar(this.q.surf * 0.46) },
        },
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendEquation: THREE.AddEquation,
      }),
    );
    this._cMesh.frustumCulled = false;
    this._cScene = new THREE.Scene();
    this._cScene.add(this._cMesh);
    this._disposables.push(this._cMesh.material);
  }

  // 埋め込み先のカメラで位置→陰影の順に描く(three が合成メッシュを描く直前に呼ぶ)
  _render(camera) {
    this._drawPos(camera);
    this._drawAir();
    this._drawShade();
    this._drawFoam();
  }
  _drawPos(camera) {
    const r = this.renderer,
      cur = r.getRenderTarget();
    const sz = cur ? this._v2.set(cur.width, cur.height) : r.getDrawingBufferSize(this._v2);
    const k = Math.min(1, Math.sqrt(this.opts.maxPixels / (sz.x * sz.y))) * this.resolution;
    const w = Math.max(2, Math.round(sz.x * k)),
      h = Math.max(2, Math.round(sz.y * k));
    if (this._gRT.width !== w || this._gRT.height !== h) {
      this._gRT.setSize(w, h);
      this._sRT.setSize(w, h);
      this._wRT.setSize(w, h);
      this._nRT.setSize(w, h);
      {
        const a = Math.ceil(w * 0.75),
          b = Math.ceil(h * 0.75);
        this._vRT.setSize(a, b);
        this._vK.value.set(w / a, h / b);
      }
      this._uRT.setSize((w + 1) >> 1, (h + 1) >> 1);
      this._sprMat.uniforms.uRes.value.set(w, h);
      this._gU.uGRes.value.set(w, h);
    }
    this.setView(camera);
    this._gU.uMVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld);
    this._gU.uPixel.value = 2 / (camera.projectionMatrix.elements[5] * h);
    this._vPx.value = 2 / (camera.projectionMatrix.elements[5] * this._vRT.height);
    this._guard(() => {
      r.setRenderTarget(this._gRT);
      r.setClearColor(0x000000, 0);
      r.clear(true, true, false);
      r.render(this._gScene, this._qCam);
      {
        const c = this.shared.uCam.value;
        this._sub = Math.max(Math.abs(c.x), Math.abs(c.z)) < 1 && c.y < 0.4 && c.y > this.shared.uBase.value;
        if (this._weedOn) r.render(this._wd.pos, this._qCam);
        if (this._flOn) r.render(this._fl.pos, this._qCam);
        if (this._sub) {
          this._gU.uInvMVP.value.copy(this._gU.uMVP.value).invert();
          this._run('underPos', this._gRT, {});
        }
      }
    });
  }
  _drawAir() {
    this._guard(() => {
      {
        const c = this.shared.uCam.value,
          g = (v, m) => Math.max(Math.abs(v) - m, 0),
          d = Math.hypot(g(c.x, 1), g(c.y, 0.1), g(c.z, 1)) * this._gU.uPixel.value;
        this._far = d > 0.0017;
        this._px = d;
        this._run('air', this._nRT, {});
        if (!this._far) this._points(this._grnMat, this._nRT, false);
        if (d < 0.003) this._points(this._airMat, this._nRT, false);
        if (d < 0.006 && this.opts.walls && Math.max(Math.abs(c.z), -c.x) > 1) this._points(this._airWall, this._nRT, false);
      } // 砂粒が 1 画素よりずっと小さい遠目では省く
    });
  }
  _drawShade() {
    const r = this.renderer;
    this._guard(() => {
      r.setRenderTarget(this._sRT);
      r.setClearColor(0x000000, 0);
      r.clear(true, false, false);
      this._run('shade', this._sRT, {});
      if (this.opts.walls) this._run('shadeWall', this._sRT, {});
      if (this._sub) {
        this._run('underVol', this._uRT, {});
        this._run('under', this._sRT, {});
      }
      if (this._flOn || this._weedOn) {
        r.setRenderTarget(this._sRT);
        r.clear(false, true, false);
        if (this._flOn) r.render(this._fl.sh, this._qCam);
        if (this._weedOn) r.render(this._wd.col, this._qCam);
        if (this._flOn) r.render(this._fl.col, this._qCam);
      }
    });
  }
  _drawFoam() {
    const r = this.renderer;
    this._guard(() => {
      r.setRenderTarget(this._vRT);
      r.setClearColor(0x000000, 0);
      r.clear(true, true, false);
      r.render(this._vScene, this._qCam);
      this._points(this._sprMat, this._wRT, true);
      if (this._sub) {
        this._points(this._airSub, this._wRT, false);
        this._points(this._bubMat, this._wRT, false);
      }
    });
  }
  /** 底の高さ[m]。水中の視点が地面にもぐらないために使う */
  groundAt(x, z) {
    const R = this.R.state[0];
    if (this._gz !== this.R.bed.version_) {
      this._gz = this.R.bed.version_;
      const a = new Float32Array(R.width * R.height * 4);
      if (this.renderer.isGPURenderer) this.renderer.read(R).then((d) => (this._gh = d));
      else {
        this._guard(() => this.renderer.readRenderTargetPixels(R, 0, 0, R.width, R.height, a));
        this._gh = a;
      }
    }
    if (!this._gh) return -9; // 読み終わるまでは制限しない
    const i = Math.min(R.width - 1, Math.max(0, Math.floor(((x + 1.25) / 2.25) * R.width))),
      j = ((Math.floor(((z + 1) / 2) * R.height) % R.height) + R.height) % R.height;
    return this._gh[(j * R.width + i) * 4 + 3];
  }
  /** 水に浮かぶ物。'none' | 'duck'(アヒル) | 'wood'(流木) | 'both'。呼ぶたびに最初の位置へ置き直す */
  setFloats(kind) {
    const k = ['duck', 'wood', 'both'].includes(kind) ? kind : 'none';
    this.opts.floats = k;
    const on = k !== 'none';
    if (on) {
      this._initFloats();
      const F = this._fl;
      F.show.set(k !== 'wood' ? 1 : 0, k !== 'duck' ? 1 : 0);
      F.init = true;
      for (const m of F.draws) m.visible = m.userData.wood ? k !== 'duck' : k !== 'wood';
    }
    this._flOn = on;
    return this;
  }
  _initFloats() {
    if (this._fl) return;
    const rt = [0, 1].map(() => this._rt(FS.FLOATS, 1, { type: THREE.FloatType, count: 3, filter: THREE.NearestFilter })),
      show = new THREE.Vector2(1, 1),
      pose = { tA: { value: null }, tB: { value: null }, tC: { value: null } };
    const D = this._disposables,
      gp = { value: this._gRT.textures[0] };
    const mk = (name, vs, fs, u, o) => {
      const m = new THREE.RawShaderMaterial({
        name,
        glslVersion: THREE.GLSL3,
        vertexShader: vs,
        fragmentShader: fs,
        uniforms: { ...this.shared, ...pose, uMVP: this._gU.uMVP, tGPos: gp, ...u },
        ...o,
      });
      D.push(m);
      return m;
    };
    const sim = mk(
      'gwFloatSim',
      FULLSCREEN_VS,
      FS.FLOAT_SIM_FS,
      { tState: { value: null }, uDt: { value: 0 }, uInit: { value: 1 }, uShow: { value: show } },
      { depthTest: false, depthWrite: false },
    );
    const over = {
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      premultipliedAlpha: true,
    };
    const inst = (g, n) => {
      const q = new THREE.InstancedBufferGeometry();
      q.index = g.index;
      for (const k in g.attributes) q.setAttribute(k, g.attributes[k]);
      q.instanceCount = n;
      D.push(q);
      return q;
    };
    const body = (d) => {
      const q = new THREE.BufferGeometry();
      q.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
      q.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3));
      q.setIndex(new THREE.BufferAttribute(d.index, 1));
      return q;
    };
    const bg = new THREE.BoxGeometry(1, 1, 1);
    bg.deleteAttribute('normal');
    bg.deleteAttribute('uv');
    const draws = [],
      scene = (wood, geo, mat) => {
        const m = new THREE.Mesh(geo, mat);
        m.frustumCulled = false;
        m.userData.wood = wood;
        draws.push(m);
        return m;
      };
    const pos = new THREE.Scene(),
      sh = new THREE.Scene(),
      col = new THREE.Scene();
    for (const wood of [0, 1]) {
      const u = { uWood: { value: wood } },
        n = wood ? FS.WOODS : FS.DUCKS,
        geo = inst(body(wood ? woodMesh() : duckMesh()), n),
        vs = wood ? FS.WOOD_VS : FS.DUCK_VS;
      pos.add(scene(wood, geo, mk('gwFloatPos' + wood, vs, FS.FLOAT_POS_FS, u, {})));
      sh.add(
        scene(
          wood,
          inst(bg, n),
          mk('gwFloatShadow' + wood, FS.SHADOW_VS, FS.SHADOW_FS, u, {
            ...over,
            side: THREE.BackSide,
            depthTest: false,
            depthWrite: false,
          }),
        ),
      );
      col.add(scene(wood, geo, mk('gwFloat' + wood, vs, FS.FLOAT_FS, u, over)));
    }
    const ig = new THREE.BufferGeometry();
    ig.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(FS.DUCKS + FS.WOODS * 3), 1));
    ig.boundingSphere = this._pts.boundingSphere;
    D.push(ig);
    const imp = new THREE.Points(
      ig,
      mk(
        'gwFloatImp',
        FS.FLOAT_IMP_VS,
        WS.IMPACT_FS,
        { uTexel: { value: 256 }, uShow: { value: show } },
        {
          transparent: true,
          depthTest: false,
          depthWrite: false,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneFactor,
        },
      ),
    );
    imp.frustumCulled = false;
    const is = new THREE.Scene();
    is.add(imp);
    this._fl = { rt, show, pose, sim, draws, pos, sh, col, imp, is, init: true };
  }
  _stepFloats(dt) {
    const F = this._fl,
      r = this.renderer,
      U = F.sim.uniforms,
      R = this.R,
      a = F.rt[0].textures;
    F.pose.tA.value = a[0];
    F.pose.tB.value = a[1];
    F.pose.tC.value = a[2];
    U.tState.value = R.state[0].texture;
    U.tFoamK.value = R.foam[0].textures[2];
    U.tVol.value = R.foam[0].textures[3];
    U.uDt.value = dt;
    U.uInit.value = F.init ? 1 : 0;
    F.init = false;
    U.uTime.value = this.time;
    this._quad.material = F.sim;
    r.setRenderTarget(F.rt[1]);
    r.render(this._qScene, this._qCam);
    F.rt.reverse();
    const b = F.rt[0].textures;
    F.pose.tA.value = b[0];
    F.pose.tB.value = b[1];
    F.pose.tC.value = b[2];
    r.setRenderTarget(R.impact);
    r.render(F.is, this._qCam);
  }
  /** 岩礁の海藻。水に揺れ、潮が引くと岩に張り付く。砂浜には出ない */
  setWeed(on) {
    this.opts.weed = !!on;
    if (this.opts.weed && this.sceneName === 'rock') this._initWeed();
    return this;
  }
  get _weedOn() {
    return this.opts.weed && this.sceneName === 'rock' && !!this._wd;
  }
  _initWeed() {
    if (this._wd) return;
    const n = Math.round(WD.BLADES * Math.min(1, this.q.mesh / 320)),
      rt = [0, 1].map(() => this._rt(WD.NODES, n, { type: THREE.FloatType, count: 2, filter: THREE.NearestFilter })),
      u = { tWP: { value: null }, tWV: { value: null } };
    const mk = (name, vs, fs, uni, o) => {
      const m = new THREE.RawShaderMaterial({
        name,
        glslVersion: THREE.GLSL3,
        vertexShader: vs,
        fragmentShader: fs,
        uniforms: { ...this.shared, ...u, ...uni },
        ...o,
      });
      this._disposables.push(m);
      return m;
    };
    const sim = mk(
      'gwWeedSim',
      FULLSCREEN_VS,
      WD.WEED_SIM_FS,
      { tState: { value: null }, uDt: { value: 0 }, uInit: { value: 1 } },
      { depthTest: false, depthWrite: false },
    );
    const pg = new THREE.PlaneGeometry(2, 1, 2, 12),
      geo = new THREE.InstancedBufferGeometry();
    geo.index = pg.index;
    geo.setAttribute('position', pg.attributes.position);
    geo.instanceCount = n;
    this._disposables.push(geo);
    const draw = { uMVP: this._gU.uMVP, tGPos: { value: this._gRT.textures[0] } },
      mesh = (mat) => {
        const m = new THREE.Mesh(geo, mat),
          s = new THREE.Scene();
        m.frustumCulled = false;
        s.add(m);
        return [m, s];
      };
    const [a, pos] = mesh(mk('gwWeedPos', WD.WEED_VS, WD.WEED_POS_FS, draw, { side: THREE.DoubleSide })),
      [b, col] = mesh(
        mk('gwWeed', WD.WEED_VS, WD.WEED_FS, draw, {
          side: THREE.DoubleSide,
          transparent: true,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
          premultipliedAlpha: true,
        }),
      );
    this._wd = { rt, u, sim, pos, col, draws: [a, b], init: true };
  }
  _stepWeed(dt) {
    const W = this._wd,
      U = W.sim.uniforms;
    W.u.tWP.value = W.rt[0].textures[0];
    W.u.tWV.value = W.rt[0].textures[1];
    U.tState.value = this.R.state[0].texture;
    U.uDt.value = dt;
    U.uInit.value = W.init ? 1 : 0;
    W.init = false;
    this._quad.material = W.sim;
    this.renderer.setRenderTarget(W.rt[1]);
    this.renderer.render(this._qScene, this._qCam);
    W.rt.reverse();
    W.u.tWP.value = W.rt[0].textures[0];
    W.u.tWV.value = W.rt[0].textures[1];
  }
  /** 間のコマを補う(tween.js)。計算と描画を毎秒30回(3 なら20回)にして2(3)回の画面更新に割り振り、間のコマは水の速さから作る */
  _passes() {
    return (this._tween ||= new Tween(this)).passes();
  }
  setTween(on) {
    if (!on) this._tween?.stop();
    else {
      this._tween ||= new Tween(this);
      this._tween.steps = on === 3 ? 3 : 2;
      this._tween.start();
    }
    return this;
  }
  setWalls(on) {
    this.opts.walls = !!on;
    this._gMesh.geometry.setDrawRange(0, on ? Infinity : this._topCount);
    return this;
  }

  _run(name, target, set) {
    const m = this.P[name];
    for (const k in set) m.uniforms[k].value = set[k];
    this._quad.material = m;
    this.renderer.setRenderTarget(target);
    const T = this._prof && !this._prof[name] ? performance.now() : 0;
    this.renderer.render(this._qScene, this._qCam);
    if (T) {
      this.renderer.getContext().finish();
      this._prof[name] = Math.round(performance.now() - T);
    }
  }
  _psi(st) {
    const r = this.renderer,
      u = this._psiMat.uniforms,
      v = this.R.vort[0].textures,
      g = this._lMesh.geometry;
    r.setRenderTarget(this.R.psi);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    u.tPos.value = v[0];
    u.tVel.value = v[1];
    u.tState.value = st;
    this._lMesh.material = this._psiMat;
    this._lMesh.geometry = this._psiGeo;
    r.render(this._lScene, this._qCam);
    this._lMesh.geometry = g;
  }
  _patches(mat, rt) {
    const r = this.renderer,
      u = mat.uniforms,
      v = this.R.patch[0].textures;
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    u.tPos.value = v[0];
    u.tVel.value = v[1];
    this._lMesh.material = mat;
    r.render(this._lScene, this._qCam);
  }
  _points(mat, rt, clear) {
    const r = this.renderer;
    r.setRenderTarget(rt);
    if (clear) {
      r.setClearColor(0x000000, 0);
      r.clear(true, false, false);
    }
    this._pMesh.material = mat;
    const g = mat === this._grnMat,
      a = mat === this._airMat || mat === this._airSub || mat === this._airWall,
      v = (g ? this.R.grain : a ? this.R.air : this.R.white)[0].textures,
      u = g || a ? mat.uniforms : this._ptU;
    this._pMesh.geometry = g ? this._gPts : a ? this._aPts : this._pts;
    u.tPos.value = v[0];
    u.tVel.value = v[1];
    r.render(this._pScene, this._qCam);
  }
  _guard(fn) {
    // 埋め込み先の描画状態を壊さない
    const r = this.renderer,
      t = r.getRenderTarget(),
      ac = r.autoClear,
      xr = r.xr.enabled,
      sm = r.shadowMap.autoUpdate;
    const cc = r.getClearColor(new THREE.Color()),
      ca = r.getClearAlpha();
    r.autoClear = false;
    r.xr.enabled = false;
    r.shadowMap.autoUpdate = false;
    try {
      fn();
    } finally {
      r.setRenderTarget(t);
      r.autoClear = ac;
      r.xr.enabled = xr;
      r.shadowMap.autoUpdate = sm;
      r.setClearColor(cc, ca);
    }
  }

  _bakeStatic() {
    this._guard(() => {
      this._run('foamTex', this.R.foamTex, {});
      this._run('eddy', this.R.eddy, {});
      this._run('raft', this.R.raft, {});
    });
  }

  // ---------------- 公開 API ----------------
  setScene(name) {
    this._tween?.reset();
    this.sceneName = name in SCENES ? name : 'sand';
    this._sea();
    const s = SCENES[this.sceneName];
    this.opts.scene = this.sceneName;
    if (this.started && s && this.opts.weed) this._initWeed();
    this.shared.uScene.value = s;
    this.phys = PHYS[s];
    const T = this._terrain;
    this.shared.uBase.value = Math.min(s ? -0.42 : -0.29, T ? Math.max(T.min, -0.36) - 0.06 : 0);
    if (this._sunAuto) {
      this.setSun(...SUN[this.sceneName], true);
      this._sunAuto = true;
    }
    const { bed } = this.q;
    this._guard(() => {
      const mk = () =>
        new THREE.WebGLRenderTarget(bed * 1.125, bed, {
          type: THREE.FloatType,
          format: THREE.RGBAFormat,
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
          depthBuffer: false,
        });
      let tmp = mk();
      const own = { uUser: T ? 1 : 0, uDetail: T ? this.opts.terrainDetail : 1 };
      if (T) this._run('userHeight', tmp, { tUser: T.texture });
      else
        this._run('height' + s, tmp, {
          uSeed: this.opts.seed * 100,
          uStage: 0,
          tHeight: null,
          ...own,
          ...(s ? {} : { uSlope: this.sea.slope, uShore: this.sea.shore }),
        });
      if (s || T) {
        let t2 = mk();
        const px = bed / 2048,
          relax = (list, m) => {
            for (const st of list) {
              this._run('relax', t2, {
                tHeight: tmp.texture,
                uStep: Math.max(1, Math.round(st * px)),
                uSeed: this.opts.seed * 100,
                uMax: m,
              });
              [tmp, t2] = [t2, tmp];
            }
          };
        relax([48, 24, 12, 6, 3, 2, 1], s ? 1.35 : 1.1);
        this._run('height' + s, t2, { uSeed: this.opts.seed * 100, uStage: 1, tHeight: tmp.texture, ...own });
        [tmp, t2] = [t2, tmp];
        if (s) relax([3, 2, 1], 2.6);
        this.renderer.setRenderTarget(null);
        t2.dispose();
      }
      this._run('normal', this.R.bed, { tHeight: tmp.texture });
      this.R.bed.version_ = (this.R.bed.version_ || 0) + 1;
      this._run('detail', this.R.detail, { uScene: s });
      for (const t of [...this.R.state, this.R.bed0]) this._run('bed', t, { tHeight: tmp.texture, uSea: 0, uScene: s });
      if (s) {
        const R = this.R;
        let a = R.bed0,
          b = this._rt(a.width, a.height, { type: THREE.FloatType, filter: THREE.NearestFilter });
        const t = b;
        for (let i = 0; i < 401; i++) {
          this._run('pool', b, { tState: R.state[0].texture, tPool: a.texture, uFirst: i ? 0 : 1 });
          [a, b] = [b, a];
        }
        if (a !== R.bed0) this._run('pool', R.bed0, { tPool: t.texture });
        this.renderer.setRenderTarget(null);
        t.dispose();
      } // 岩では bed0 に水たまりの地図を入れる(砂だけが元の地形を使う)
      this.renderer.setRenderTarget(null);
      tmp.dispose();
    });
    this._bakeLight();
    this._applyClarity();
    this._murk('plankton');
    this._murk('river');
    this.reset(false);
    return this;
  }
  /**
   * 自分の地形を渡す。source = (x, z) => 高さ[m] の関数、または { data, width, height } の表。null で標準の地形に戻す。
   * x は沖 -1 → 岸 1、z は -1〜1、平均水面が 0。高さは -0.36〜0.40 m に収める
   */
  setTerrain(source, { detail } = {}) {
    const t = this._readTerrain(source); // 読めない入力なら、ここで止まって元の地形が残る
    this._terrain?.texture.dispose();
    this._terrain = t;
    this.opts.terrain = source || null;
    if (detail != null) this.opts.terrainDetail = Math.min(1, Math.max(0, +detail || 0));
    this.setScene(this.sceneName);
    return this;
  }
  /** 渡した地形の要約(高さの範囲、勾配、汀線の位置、手前と奥の端の食い違い)。標準の地形なら null */
  get terrain() {
    if (!this._terrain) return null;
    const { min, max, slope, shore, seam, clamped } = this._terrain;
    return { min, max, slope, shore, seam, clamped };
  }
  _readTerrain(source) {
    if (!source) return null;
    const t = buildTerrain(source);
    if (t.clamped)
      console.warn(`GeoWater: terrain heights ${t.min.toFixed(2)}..${t.max.toFixed(2)} m were limited to -0.36..0.40 m`);
    return t;
  }
  /**
   * 1/60 秒を、水の計算で何回に分けるか。1回で波が進むのが1マスに満たない範囲で、いちばん少なくする。
   * 小中の波で 0.87 マス、大波で 0.90 マスまで(tools/cfl.mjs)。q.sub の回数と比べた水面の差は、同じ計算を2度走らせたときの差と変わらない
   */
  get sub() {
    return Math.ceil((this.q.sub * (this.opts.level > 2 ? 13 : 11)) / 17);
  }
  setLevel(l) {
    this.opts.level = Math.min(3, Math.max(1, l | 0));
    if (this.opts.breaker != null) this._reslope();
    else this._sea();
    return this;
  }
  /** 砕け方。'spilling' | 'plunging' | 'collapsing' | 'surging'、イリバレン数(0.3〜5)、または null(段階ごとの標準) */
  setBreaker(b) {
    const v = b in BREAKERS ? BREAKERS[b].xi : parseFloat(b);
    this.opts.breaker = Number.isFinite(v) ? Math.min(5, Math.max(0.3, v)) : null;
    this._reslope();
    return this;
  }
  _reslope() {
    const a = this.sea.slope;
    this._sea();
    if (!this.shared.uScene.value && Math.abs(a - this.sea.slope) > 1e-4) this.setScene(this.sceneName);
  }
  // 砕け方から、砂浜の勾配・波の周期・飛び出しの強さを決める
  _sea() {
    const L = LEVELS[this.opts.level],
      rock = this.sceneName === 'rock',
      H = L.H * (rock ? 1.05 : 1),
      L0 = (T) => (9.81 * T * T) / 6.2832;
    let xi = this.opts.breaker,
      slope = this._terrain ? this._terrain.slope : rock ? 0.2 : BASE_SLOPE,
      T = L.T;
    if (xi == null) xi = slope / Math.sqrt(H / L0(T));
    else {
      if (!rock && !this._terrain) slope = BASE_SLOPE * Math.min(1.5, Math.max(0.46, Math.pow(xi / 1.6, 0.55)));
      T = Math.min(5.2, Math.max(1.8, (xi * Math.sqrt((H * 6.2832) / 9.81)) / slope));
    }
    this.sea = {
      xi,
      slope,
      T,
      H,
      shore: this._terrain ? this._terrain.shore : 0.055 + ((1.6 * Math.max(0, BASE_SLOPE - slope)) / BASE_SLOPE) * 0.55,
      plunge: ss(0.42, 0.95, xi) * (1 - ss(2.2, 3.5, xi)),
      onset: 0.5 + 8 * ss(3.1, 4.1, xi),
      wide: rock ? 1 : 1 + 1.6 * ss(2.9, 4.1, xi),
    }; // 勾配が急で波が緩いほど、崩れずに駆け上がる
  }
  /** 水面の泡の質感: 'bubble' = 粒と穴のある泡, 'half' = 半々, 'cream' = なめらかな泡(以前の版) */
  setFoam(k) {
    this.opts.foam = k in FOAMS ? k : 'half';
    this.shared.uFroth.value = FOAMS[this.opts.foam];
    return this;
  }
  /** 落ち着いた泡の形: 'patch' = まだらにちぎれて粒で消える, 'net' = 網目(以前の版) */
  setSettle(k) {
    this.opts.settle = k === 'net' ? 'net' : 'patch';
    this.shared.uNet.value = nets(this.opts.settle);
    return this;
  }
  /** 画面全体の明るさ。標準は 0.62 */
  setExposure(v) {
    this.opts.exposure = Math.min(2, Math.max(0.1, +v || 0.62));
    this.shared.uExposure.value = this.opts.exposure;
    return this;
  }
  setClarity(c) {
    this.opts.clarity = c;
    this._applyClarity();
    return this;
  }
  /** 植物プランクトンの濁り。v = 0〜1, color = 'green' 緑藻 | 'diatom' 珪藻 | 'red' 赤潮 | 'milky' 円石藻 | '#rrggbb' */
  setPlankton(v, color) {
    return this._murk('plankton', v, color);
  }
  /** 流れ込んだ河川水の濁り。v = 0〜1, color = 'clay' 泥水 | 'red' 赤土 | 'gray' 雪解け | 'humic' 腐植 | '#rrggbb' */
  setRiver(v, color) {
    return this._murk('river', v, color);
  }
  /** 濁りの今の値: 濃さ(mg/m³, mg/L)、色の見本、見通せる水の厚み[m] */
  get turbidity() {
    const o = this.opts,
      p = optics('plankton', o.planktonColor),
      r = optics('river', o.riverColor),
      a = amount('plankton', o.plankton),
      b = amount('river', o.river);
    return {
      plankton: { ...p, amount: a, swatch: swatch(p) },
      river: { ...r, amount: b, swatch: swatch(r) },
      visibility: visibility([
        [p, a / 100],
        [r, b / 100],
      ]),
    };
  }
  _murk(kind, v, color) {
    const o = this.opts;
    if (v != null && Number.isFinite(+v)) o[kind] = Math.min(1, Math.max(0, +v));
    if (color) o[kind + 'Color'] = optics(kind, color).name;
    const q = optics(kind, o[kind + 'Color']),
      U = this.shared[kind === 'river' ? 'uRiv' : 'uPlk'].value;
    U[0].set(...q.a, VEIL * q.b);
    U[1].set(...q.bb, 0);
    const m = this.P.ground.uniforms.uMurk.value;
    m[kind === 'river' ? 'y' : 'x'] = amount(kind, o[kind]) / 100;
    if (m.x + m.y > 0) this.shared.uTurb.value = 1;
    return this;
  }
  setViscosity(v) {
    this.opts.viscosity = v;
    return this;
  }
  /** 砂の巻き上がりやすさ。0 で止まり、1 が標準の砂浜 */
  setSediment(v) {
    this.opts.sediment = Math.min(3, Math.max(0, +v || 0));
    return this;
  }
  /** 網目(計算の格子から作る三角形)の表示。'none' | 'split'(カーソルの左が網目) | 'lens'(カーソルの周りの丸窓) | 'all' */
  setMesh(mode) {
    this.opts.mesh = MESHES.includes(mode) ? mode : 'none';
    this._wire.value = MESHES.indexOf(this.opts.mesh);
    return this;
  }
  /** 網目との境目の位置。画面の左下が (0,0)、右上が (1,1) */
  meshAt(x, y) {
    this._mesh.value.x = x;
    this._mesh.value.y = y;
    return this;
  }
  setDebug(i) {
    this.shared.uDebug.value = i;
    return this;
  }
  setSun(az, el, first) {
    if (!first) this._sunAuto = false; // 明示された向きは場面を変えても保つ
    this.opts.sunAzimuth = az;
    this.opts.sunElevation = el;
    const a = (az * Math.PI) / 180,
      e = (Math.max(6, Math.min(80, el)) * Math.PI) / 180;
    this.shared.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    // 低い太陽ほど暖かく弱い
    const t = Math.min(1, Math.max(0, (Math.sin(e) - 0.08) / 0.62));
    const s = Math.pow(t, 0.6);
    this.shared.uSunColor.value.setRGB(2.55 * (0.42 + 0.58 * s), 2.32 * (0.24 + 0.76 * s), 2.02 * (0.11 + 0.89 * s));
    const z = this.P.sky.uniforms;
    z.uZenith.value.setRGB(0.185 + 0.03 * (1 - s), 0.315 * (0.72 + 0.28 * s), 0.52 * (0.7 + 0.3 * s));
    z.uHorizon.value.setRGB(0.7 + 0.12 * (1 - s), 0.745 * (0.8 + 0.2 * s), 0.775 * (0.68 + 0.32 * s));
    z.uCloud.value = this.opts.cloud;
    this._guard(() => this._run('sky', this.R.sky, {}));
    if (!first) this._bakeLight();
    return this;
  }
  _bakeLight() {
    this._guard(() => this._run('light', this.R.light, { tBedN: this.R.bed.textures[0], uScene: this.shared.uScene.value }));
  }
  _applyClarity() {
    // 純水の吸収 + 沿岸の溶存有機物・懸濁粒子
    const m = 1 - this.opts.clarity;
    this.shared.uAbsorb.value.set(0.34 + 1.5 * m, 0.0565 + 1.05 * m, 0.0092 + 1.9 * m);
    this.shared.uScatter.value.set(0.02 + 0.05 * m, 0.07 + 0.05 * m, 0.072 + 0.02 * m);
  }
  reset(water = true) {
    this._surfT = null;
    {
      const c = this.shared.uMurkC.value.copy(this.P.ground.uniforms.uMurk.value);
      this.shared.uTurb.value = c.x + c.y > 0 ? 1 : 0;
    }
    this.time = 0;
    this.frame = 0;
    this.acc = 0;
    this._waves = [];
    this._waveN = 0;
    this._nextWave = 0.9;
    this._spawn = [];
    if (this._fl) this._fl.init = true;
    if (this._wd) this._wd.init = true;
    if (water) {
      this.setScene(this.sceneName);
      return this;
    }
    this._guard(() => {
      const r = this.renderer;
      r.setClearColor(0x000000, 0);
      for (const t of [
        ...this.R.foam,
        ...this.R.lace,
        ...this.R.patch,
        this.R.dens,
        ...this.R.white,
        ...this.R.rip,
        ...this.R.grain,
        ...this.R.air,
        ...this.R.vort,
        ...this.R.plume,
        this.R.map,
        this.R.map2,
        this.R.live,
        this.R.impact,
      ]) {
        r.setRenderTarget(t);
        r.clear(true, false, false);
      }
      for (const i of [0, 1]) this._run('front', this.R.front[i], { tFrA: null, tFrB: null, uDead: 1 });
      for (const v of this.P.front.uniforms.uW.value) v.set(-100, 0, 0, 1);
      for (const t of this.R.sed)
        this._run('sed', t, {
          tSed: null,
          tSedB: null,
          tBedN: this.R.bed.textures[0],
          tBedM: this.R.bed.textures[1],
          uInit: 1,
          uScene: this.shared.uScene.value,
        });
      for (const t of this.R.ground)
        this._run('ground', t, {
          tState: this.R.state[0].texture,
          tGround: null,
          uInit: 1,
          uSea: 0,
          uScene: this.shared.uScene.value,
        });
    });
    this._step(1 / 60, 1);
    return this;
  }

  _emitWaves() {
    const L = LEVELS[this.opts.level];
    const { H, T, wide } = this.sea;
    while (this._nextWave < this.time + 3) {
      const n = this._waveN++,
        s = this.opts.seed * 53;
      const r = (k) => hash(n * 7 + k + s);
      const group = 0.8 + 0.26 * Math.sin(n * 1.9 + s) + 0.24 * (r(1) - 0.5); // 波群
      this._waves.push({
        t: this._nextWave,
        a: H * group * (1 - 0.12 * (wide - 1)),
        w: L.w * wide * (0.85 + 0.4 * r(2)),
        p: r(3) * 6.283,
        d: L.skew * (0.5 + r(4)),
        b: L.back,
      });
      this._spawn.push({ ...this._waves[this._waves.length - 1], s: n % 2 });
      if (r(5) > 0.55)
        this._waves.push({
          t: this._nextWave + T * (0.36 + 0.2 * r(6)),
          a: H * 0.34 * r(7),
          w: L.w * 0.7 * wide,
          p: r(8) * 6.283,
          d: L.skew,
          b: 0.1,
        });
      this._nextWave += T * (0.82 + 0.36 * r(9));
    }
    this._waves = this._waves.filter((w) => w.t > this.time - 4.5);
    const near = [...this._waves].sort((a, b) => Math.abs(a.t - this.time) - Math.abs(b.t - this.time)).slice(0, 5);
    const U = this.P.swe.uniforms;
    for (let i = 0; i < 5; i++) {
      const w = near[i];
      if (w) {
        U.uWave.value[i].set(w.t, w.a, w.w, w.p);
        U.uWaveB.value[i].set(w.d, 0, w.b, 0);
      } else U.uWave.value[i].set(-100, 0, 1, 0);
    }
  }
  // 1/60 秒進める。db = 水中の気泡と砂粒を進める時間。0 なら飛ばし、次の回にまとめて進める(1コマで2回進める重い端末だけ。ほかの計算には影響しない)
  // split なら、後半(砂・粒・飛沫)を呼ぶ関数を this._rest に残す
  _step(dt, sub, db = dt, split = false) {
    const R = this.R,
      ph = this.phys,
      vis = this.opts.viscosity,
      s = this.shared.uScene.value;
    this._emitWaves();
    this._guard(() => {
      const U = this.P.swe.uniforms;
      U.uG.value = ph.g;
      U.uNu.value = ph.nu * vis;
      U.uCf.value = ph.cf;
      U.uKs.value = ph.ks;
      U.uRetain.value = ph.retain * Math.sqrt(vis);
      U.uEvap.value = ph.evap;
      U.uEddy.value = 6e-5 * vis;
      U.uDt.value = dt / sub;
      U.tGround.value = R.ground[0].texture;
      if (!s) {
        this._run('bedUp', R.state[1], { tState: R.state[0].texture, tBed0: R.bed0.texture, tSedB: R.sed[0].textures[1] });
        R.state.reverse();
      }
      for (let i = 0; i < sub; i++) {
        this._run('swe', R.state[1], { tState: R.state[0].texture, uTime: this.time + dt * (i / sub) });
        R.state.reverse();
      }
      this.time += dt;
      this.frame++;
      const st = R.state[0].texture;
      while (this._spawn.length && this._spawn[0].t - 0.9 <= this.time) {
        const w = this._spawn.shift();
        this.P.front.uniforms.uW.value[w.s].set(w.t, w.d, w.p, w.w);
      }
      this.P.front.uniforms.uSeedW.value.set(this._waveN * 1.7, this._waveN * 2.9, 0, 0);
      this._run('front', R.front[1], {
        tFrA: R.front[0].textures[0],
        tFrB: R.front[0].textures[1],
        tState: st,
        uDead: 0,
        uRock: s,
        uFrame: this.frame,
        uDt: dt,
        uPlunge: this.sea.plunge,
        uOnset: this.sea.onset,
        uTime: this.time,
      });
      R.front.reverse();
      const fr = { tFrA: R.front[0].textures[0], tFrB: R.front[0].textures[1] };
      {
        const c = this.shared.uMurkC.value,
          m = this.P.ground.uniforms.uMurk.value;
        c.lerp(m, 1 - Math.exp(-dt * 0.25));
        if (m.x + m.y === 0 && c.x + c.y < 2e-3) {
          c.set(0, 0);
          this.shared.uTurb.value = 0;
        }
      } // 0 に戻しても、残った濁りが薄まるまで描く
      if (!db) return this._stepSmall(dt, st); // 残りは、このあとの1歩にまとめる
      this._run('ground', R.ground[1], {
        tState: st,
        tGround: R.ground[0].texture,
        tImpact: R.impact.texture,
        uDt: db,
        uKs: ph.ks,
        uDrain: ph.drain,
        uDry: ph.dry,
        uInit: 0,
        uSea: 0,
        uScene: s,
        uTime: this.time,
      });
      R.ground.reverse();
      this._run('foam', R.foam[1], {
        ...fr,
        tState: st,
        tFoam: R.foam[0].textures[0],
        tFlowUV: R.foam[0].textures[1],
        tFoamTex: R.foamTex.texture,
        tBedN: R.bed.textures[0],
        tSedB: s ? R.bed0.texture : R.sed[0].textures[1],
        tVol: R.foam[0].textures[3],
        tEddy: R.eddy.texture,
        uDt: db,
        uTime: this.time,
        uScene: s,
      });
      R.foam.reverse();
      const [fF, fU, fK] = R.foam[0].textures;
      this._run('laceSim', R.lace[1], {
        tLaceA: R.lace[0].texture,
        tFoamK: fK,
        tVol: R.foam[0].textures[3],
        tState: st,
        tBedN: R.bed.textures[0],
        tFoam: fF,
        uDt: db,
        uTime: this.time,
        uScene: s,
      });
      R.lace.reverse();
      this._patches(this._pdMat, R.dens);
      this._run('patchSim', R.patch[1], {
        tPos: R.patch[0].textures[0],
        tVel: R.patch[0].textures[1],
        tLaceA: R.lace[0].texture,
        tFoamK: fK,
        tVol: R.foam[0].textures[3],
        tDens: R.dens.texture,
        uDt: db,
        uFrame: this.frame,
      });
      R.patch.reverse();
      {
        const p = R.plume[0].textures;
        this._run('vortSim', R.vort[1], {
          tPos: R.vort[0].textures[0],
          tVel: R.vort[0].textures[1],
          tState: st,
          tFoam: fF,
          tFoamK: fK,
          tPlA: p[0],
          tPlB: p[1],
          uDt: db,
          uFrame: this.frame,
        });
        R.vort.reverse();
        this._psi(st);
        this._run('plumeSim', R.plume[1], {
          tPlA: p[0],
          tPsi: R.psi.texture,
          tState: st,
          tFoam: fF,
          tFoamK: fK,
          tLaceA: R.lace[0].texture,
          uDt: db,
          uTime: this.time,
          uScene: s,
        });
        R.plume.reverse();
        this._run('airSim', R.air[1], {
          tPlA: R.plume[0].textures[0],
          tPlB: R.plume[0].textures[1],
          tPos: R.air[0].textures[0],
          tVel: R.air[0].textures[1],
          tState: st,
          tFoam: fF,
          tFoamK: fK,
          tFlowUV: fU,
          tEddy: R.eddy.texture,
          tLaceA: R.lace[0].texture,
          uDt: db,
          uTime: this.time,
          uFrame: this.frame,
        });
        R.air.reverse();
      }
      if (split) this._rest = () => this._guard(() => this._stepRest(dt, db, st));
      else this._stepRest(dt, db, st);
    });
  }
  /** _step の後半: 砂、粒、飛沫 */
  _stepRest(dt, db, st) {
    const R = this.R,
      ph = this.phys,
      L = LEVELS[this.opts.level],
      s = this.shared.uScene.value,
      [fF, fU, fK] = R.foam[0].textures,
      fr = { tFrA: R.front[0].textures[0], tFrB: R.front[0].textures[1] };
    const X = this.P.sed.uniforms,
      nu = ph.nu * this.opts.viscosity,
      stir = ph.stir * this.opts.sediment;
    if (this._nu !== nu || this._cf !== ph.cf) {
      this._nu = nu;
      this._cf = ph.cf;
      X.uWs.value.set(...SAND.d.map((d) => fallSpeed(d, nu)));
      X.uUc.value.set(...SAND.d.map((d) => critSpeed(d, nu, ph.cf)));
      X.uPick.value.set(...SAND.d.map((d, i) => SAND.p[i] * pickUp(d, nu)));
    } // 粘いほどゆっくり沈む
    const sd = {
      tState: st,
      tFoam: fF,
      tFlowUV: fU,
      tEddy: R.eddy.texture,
      tBedN: R.bed.textures[0],
      uDt: db,
      uTime: this.time,
      uStir: stir,
      uScene: s,
    };
    this._run('sed', R.sed[1], { ...sd, tSed: R.sed[0].textures[0], tSedB: R.sed[0].textures[1], uCf: ph.cf, uInit: 0 });
    R.sed.reverse();
    const [sS, sB] = R.sed[0].textures;
    if (!this._far) {
      this._run('grain', R.grain[1], {
        ...sd,
        tPos: R.grain[0].textures[0],
        tVel: R.grain[0].textures[1],
        tSed: sS,
        tSedB: sB,
        tSurf: R.surf.texture,
        uNu: nu,
        uFrame: this.frame,
      });
      R.grain.reverse();
    }
    this._run('white', R.white[1], {
      ...fr,
      tPos: R.white[0].textures[0],
      tVel: R.white[0].textures[1],
      tState: st,
      tSurf: R.surf.texture,
      tFoam: fF,
      tFoamK: fK,
      tFlowUV: fU,
      tMap: R.map.texture,
      tEddy: R.eddy.texture,
      tBedN: R.bed.textures[0],
      uDt: db,
      uTime: this.time,
      uSpray: L.spray,
      uFoamGain: L.foam,
      uFoamLife: ph.foamLife,
      uFrame: this.frame,
      uScene: s,
    });
    R.white.reverse();
    this._points(this._impMat, R.impact, true);
    this._drops = true;
    this._stepSmall(dt, st);
  }
  /** 細かい刻みが要るもの: 浮く物、海藻、落ちた粒の波紋 */
  _stepSmall(dt, st) {
    const R = this.R;
    if (this._flOn) this._stepFloats(dt);
    if (this._weedOn) this._stepWeed(dt);
    for (let i = 0; i < 2; i++) {
      this._run('wavelet', R.rip[1], {
        tRip: R.rip[0].texture,
        tState: st,
        tImpact: R.impact.texture,
        tFoam: R.foam[0].textures[0],
        tEddy: R.eddy.texture,
        uDt: dt / 2,
        uTime: this.time,
        uFirst: this._drops ? 1 : 0,
      });
      this._drops = false;
      R.rip.reverse();
    }
  }
  /** 泡の地図の大きさを、画面の1画素が水面で占める長さ px[m] に合わせる。1画素より細かいマスは見えないので作らない */
  _fitMap(px) {
    const R = this.R,
      n = this.q.map,
      now = R.map.height / n;
    let k = 1;
    for (const s of [Math.SQRT1_2, 0.5]) if (2 / (n * s) < px * (s < now ? 0.95 : 1.05)) k = s;
    const h = Math.round((n * k) / 8) * 8;
    if (h === R.map.height) return;
    const old = R.map.height,
      w = h * 1.125;
    R.map2.setSize(w, h);
    this._run('mapCopy', R.map2, { tSrc: R.map.texture, tAge: R.map.textures[1], uK: Math.max(0, Math.log2(old / h)) });
    [R.map, R.map2] = [R.map2, R.map];
    R.map2.setSize(w, h);
    R.live.setSize(w, h);
    this._mapMat.uniforms.uTexel.value = h / 2;
    this.shared.tMap.value = R.map.texture;
  }
  /** 泡の地図: 水に乗った泡(live)を描き、取り残された泡は地面に留める(map) */
  _lay() {
    const R = this.R;
    if (this._px) this._guard(() => this._fitMap(this._px));
    this._guard(() => {
      const pk = R.pick.map((t) => t.texture),
        pu = this._pkMat.uniforms;
      for (let i = 0; i < 3; i++) {
        pu.uK.value = i;
        pu.tP0.value = i ? pk[0] : R.dens.texture;
        pu.tP1.value = i > 1 ? pk[1] : R.dens.texture;
        this._patches(this._pkMat, R.pick[i]);
      }
      R.live.texture.generateMipmaps = false;
      this._run('lace', R.live, {
        tPos: R.patch[0].textures[0],
        tVel: R.patch[0].textures[1],
        tP0: pk[0],
        tP1: pk[1],
        tP2: pk[2],
        tLaceA: R.lace[0].texture,
        tFoamTex: R.foamTex.texture,
        tVol: R.foam[0].textures[3],
        tState: R.state[0].texture,
      });
      R.live.texture.generateMipmaps = true;
      this._points(this._mapMat, R.live, false);
      const dt = this.time - (this._layT ?? 0);
      this._layT = this.time;
      this._run('stay', R.map2, {
        tLive: R.live.texture,
        tStay: R.map.texture,
        tAge: R.map.textures[1],
        tState: R.state[0].texture,
        tFoamTex: R.foamTex.texture,
        tBedN: R.bed.textures[0],
        tGround: R.ground[0].texture,
        uScene: this.shared.uScene.value,
        uDt: Math.min(Math.max(dt, 0), 0.1),
        uFrame: this.frame,
      });
      [R.map, R.map2] = [R.map2, R.map];
      this.shared.tMap.value = R.map.texture;
    });
  }
  _compose() {
    this._lay();
    this._top();
  }
  /** 水面の形、集光 */
  _top() {
    const R = this.R,
      L = LEVELS[this.opts.level];
    this._guard(() => {
      this._run('ripple', R.ripple, { uTime: this.time });
      this._run('vol', R.vol, {
        tMap: R.map.texture,
        tFoamK: R.foam[0].textures[2],
        tVol: R.foam[0].textures[3],
        tFlowUV: R.foam[0].textures[1],
        uTime: this.time,
      });
      this._run('surface', R.surf, {
        tState: R.state[0].texture,
        tBedN: R.bed.textures[0],
        tRipple: R.ripple.texture,
        tFlowUV: R.foam[0].textures[1],
        tFoam: R.foam[0].textures[0],
        tMap: R.map.texture,
        tRip: R.rip[0].texture,
        tVol: R.foam[0].textures[3],
        tSedN: R.sed[0].textures[2],
        uTime: this.time,
        uRipple: L.ripple,
        tPrev: R.surfP.texture,
        uScene: this.shared.uScene.value,
        uKeep:
          this.sceneName === 'rock' && this._surfT != null && this.time >= this._surfT
            ? Math.exp(-(this.time - this._surfT) / 0.14)
            : 0,
      });
      if (this.sceneName === 'rock') {
        this._run('surfCopy', R.surfP, { tSrc: R.surf.texture });
        this._surfT = this.time;
      }
      const r = this.renderer;
      r.setRenderTarget(R.caustic);
      r.setClearColor(0x000000, 0);
      r.clear(true, false, false);
      r.render(this._cScene, this._qCam);
    });
    const S = this.shared;
    S.tFrA.value = R.front[0].textures[0];
    S.tFrB.value = R.front[0].textures[1];
    S.tFoam.value = R.foam[0].textures[0];
    S.tFlowUV.value = R.foam[0].textures[1];
    S.tFoamK.value = R.foam[0].textures[2];
    S.tVol.value = R.vol.texture;
    S.tLaceA.value = R.lace[0].texture;
    S.tPlA.value = R.plume[0].textures[0];
    S.tSed.value = R.sed[0].textures[0];
    S.tSedN.value = R.sed[0].textures[2];
    S.tGround.value = R.ground[0].texture;
    S.uTime.value = this.time;
    S.uExposure.value = this.opts.exposure;
  }

  /** dt 秒進めて描画用テクスチャを更新する */
  update(dt, camera) {
    if (this._tween?.update(dt, camera)) return;
    const h = 1 / 60;
    this.acc = Math.min(this.acc + dt, 2.5 * h);
    const n = Math.floor(this.acc / h + 0.02);
    if (n > 0) {
      for (let k = 1; k <= n; k++) this._step(h, this.sub, k < n ? 0 : h * n);
      this.acc -= n * h;
    }
    if (n > 0 || !this._ready) {
      this._compose();
      this._ready = true;
    }
    if (camera) this.setView(camera);
  }
  setView(camera) {
    this.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    this.shared.uCam.value
      .setFromMatrixPosition(camera.matrixWorld)
      .applyMatrix4(this.shared.uInvModel.value.copy(this.matrixWorld).invert());
  }

  dispose() {
    this._dead = true;
    this._terrain?.texture.dispose();
    this.renderer.domElement.removeEventListener('webglcontextrestored', this._onRestore);
    for (const d of this._disposables) d.dispose();
    this._disposables = [];
    this.removeFromParent();
  }
}
