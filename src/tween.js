import * as THREE from 'three';
import * as TS from './shaders/tween.js';
import { COMPOSE_VS } from './shaders/render.js';
import { FULLSCREEN_VS } from './shaders/common.js';

// 計算と描画を毎秒30回にし、その仕事を2回の画面更新に割り振る。画面には、完成した前後2枚を水の速さとカメラの動きでずらして混ぜた絵を、更新のたびに出す。
// 半分のコマは計算した絵ではなく、補った絵。視点の動きには毎回追従する
const SPAN = 1 / 30,
  H = 1 / 60;
// 仕事の重さの目安(ミリ秒の比)。[水1歩目, 2歩目とその他の計算, 泡の地図, 水面, 位置, 気泡, 陰影, 泡と飛沫]。遠目と接写の間は、画素の大きさで補間する
const COST = {
  sand: [
    [3.9, 7.9, 1.8, 4.7, 0.8, 1, 1.2, 1.5],
    [4.8, 8.2, 3.2, 4.8, 0.9, 4.6, 3.2, 2.8],
  ],
  rock: [
    [3.6, 6.8, 1.8, 5, 1.6, 1.6, 4, 2],
    [3.6, 6.8, 3.2, 5.2, 2.7, 6.9, 9, 6.5],
  ],
};

export class Tween {
  constructor(W) {
    this.W = W;
    const kept = () =>
      new THREE.WebGLRenderTarget(4, 4, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        count: 2,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });
    const two = () => {
      const t = kept(),
        p = t.textures[1];
      p.type = THREE.HalfFloatType;
      p.minFilter = p.magFilter = THREE.NearestFilter;
      return t;
    };
    this.kept = [0, 1, 2].map(() => ({ rt: two(), mvp: new THREE.Matrix4() }));
    this.mixed = two();
    this.motion = new THREE.WebGLRenderTarget(4, 4, {
      count: 2,
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    const S = W.shared,
      v = (x = null) => ({ value: x }),
      mat = (name, fs, uniforms, vs = FULLSCREEN_VS, o = { depthTest: false, depthWrite: false }) => {
        const m = new THREE.RawShaderMaterial({
          name,
          glslVersion: THREE.GLSL3,
          vertexShader: vs,
          fragmentShader: fs,
          uniforms,
          ...o,
        });
        W._disposables.push(m);
        return m;
      },
      uNow = (this.now = v(new THREE.Matrix4()));
    this.keepMat = mat('gwKeep', TS.KEEP_FS, {
      tShade: v(W._sRT.texture),
      tPos: v(W._gRT.textures[0]),
      tSpr: v(W._wRT.texture),
      tFVol: v(W._vRT.texture),
      uGradeLow: S.uGradeLow,
      uGradeHigh: S.uGradeHigh,
      uExposure: S.uExposure,
    });
    this.moveMat = mat('gwMotion', TS.MOTION_FS, {
      tCA: v(),
      tCB: v(),
      tPA: v(),
      tPB: v(),
      tFoamK: v(),
      tState: v(),
      tSurf: S.tSurf,
      uNow,
      uInv: v(new THREE.Matrix4()),
      uMA: v(),
      uMB: v(),
      uGo: v(new THREE.Vector2()),
      uBase: S.uBase,
      uZero: v(0),
    });
    this.warpMat = mat('gwWarp', TS.WARP_FS, {
      tCA: v(),
      tCB: v(),
      tPA: v(),
      tPB: v(),
      tMotion: v(this.motion.textures[0]),
      tLow: v(this.motion.textures[1]),
      uMix: v(1),
    });
    this.plain = W.surface.material;
    this.showMat = mat(
      'gwShow',
      TS.SHOW_FS,
      {
        tC: v(),
        tP: v(),
        uNow,
        uGradeLow: S.uGradeLow,
        uGradeHigh: S.uGradeHigh,
      },
      COMPOSE_VS,
      {
        transparent: true,
        premultipliedAlpha: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: true,
      },
    );
    W._disposables.push(this.motion, this.mixed, ...this.kept.map((k) => k.rt));
    this.span = SPAN;
    this.want = false;
    this.on = false;
  }
  start() {
    if (this.want) return;
    this.want = true;
    this.reset();
  }
  stop() {
    this.want = false;
    this._set(false);
  }
  /** 場面が変わったとき: 残した絵を捨て、次の更新で2枚とも作り直す */
  reset() {
    this.jobs = null;
    this.have = 0;
    this.acc = 0;
    this.gap = H;
  }
  _set(on) {
    if (this.on === on) return;
    this.on = on;
    this.W.surface.material = on ? this.showMat : this.plain;
  }
  /** 1枚ぶんの仕事を並べる */
  _plan() {
    const W = this.W,
      c = COST[W.sceneName] || COST.sand,
      near = Math.min(1, Math.max(0, Math.log2(0.0033 / Math.max(W._px || 0.0033, 1e-5)) / 2)),
      px = (W._gRT.width * W._gRT.height) / 547560,
      w = c[0].map((a, i) => (a + (c[1][i] - a) * near) * (i > 3 ? px : 1)),
      sub = W.q.sub,
      k = this.kept[2];
    const f = [
      () => W._step(H, sub, 0),
      () => W._step(H, sub, SPAN),
      () => W._lay(),
      () => W._top(),
      () => {
        W._drawPos(this.cam);
        k.mvp.copy(W._gU.uMVP.value);
      },
      () => W._drawAir(),
      () => W._drawShade(),
      () => {
        W._drawFoam();
        this._keep(k);
      },
    ];
    const sum = w.reduce((a, b) => a + b);
    let at = 0;
    this.jobs = f.map((run, i) => {
      const o = { run, mid: (at + w[i] / 2) / sum };
      at += w[i];
      return o;
    });
  }
  _keep(k) {
    const W = this.W,
      { width, height } = W._gRT;
    if (k.rt.width !== width || k.rt.height !== height) k.rt.setSize(width, height);
    W._guard(() => this._pass(this.keepMat, k.rt));
  }
  _pass(m, t) {
    const W = this.W;
    W._quad.material = m;
    W.renderer.setRenderTarget(t);
    W.renderer.render(W._qScene, W._qCam);
  }
  _until(p) {
    while (this.jobs.length && this.jobs[0].mid < p) this.jobs.shift().run();
  }
  _swap() {
    this._until(9);
    const [a, b, n] = this.kept;
    this.kept = [b, n, a];
    this.have = Math.min(2, this.have + 1);
    this.W._ready = true;
  }
  /** 受け持ったら true。止まっているとき、網目を見せているときは、いつもの描き方に任せる */
  update(dt, camera) {
    const W = this.W;
    if (!this.want || !camera || dt <= 0 || W._wire.value > 0) {
      if (this.jobs && this.on) this._until(0.45); // 途中の計算は終わらせておく
      if (this.on) this.reset();
      this._set(false);
      return false;
    }
    this.cam = camera;
    camera.updateMatrixWorld();
    while (this.have < 2) {
      this._plan();
      this._swap();
      this.acc = -dt;
    }
    this.gap += (Math.min(dt, SPAN) - this.gap) * 0.1;
    this.acc = Math.min(this.acc + Math.min(dt, SPAN), 1.5 * SPAN); // 間に合わないときは、取り戻そうとせずに時間の方を遅らせる
    let p = this.acc / SPAN;
    const q = Math.round(SPAN / this.gap), // 画面の更新が割り切れる速さなら、ゆれを丸めて同じ刻みにそろえる
      g = Math.round(p * q) / q;
    if (q > 0 && Math.abs(p - g) < 0.3 / q) p = g;
    if (!this.jobs) this._plan();
    if (p >= 1 - 1e-6) {
      this._swap();
      this._plan();
      this.acc -= SPAN;
      p -= 1;
    }
    p = Math.min(Math.max(p, 0), 1);
    this._until(p + 1 / Math.max(1, q) + 1e-3);
    this.at = Math.min(1, p + 1 / Math.max(1, q)); // 表示する時刻(0 = 前の絵, 1 = 今の絵)
    this._set(true);
    return true;
  }
  /** 画面へ出す直前に、ずれの地図を作る */
  show(camera) {
    const W = this.W,
      [A, B] = this.kept,
      u = this.moveMat.uniforms,
      m = this.warpMat.uniforms,
      s = this.showMat.uniforms,
      { width, height } = B.rt;
    W.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const now = this.now.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(W.matrixWorld),
      e = B.mvp.elements;
    // ちょうど今の絵の時刻で、視点も動いていなければ、そのまま出す
    if (this.at > 0.999 && now.elements.every((x, i) => Math.abs(x - e[i]) < 1e-6)) {
      [s.tC.value, s.tP.value] = B.rt.textures;
      return;
    }
    for (const o of [u, m]) {
      [o.tCA.value, o.tPA.value] = A.rt.textures;
      [o.tCB.value, o.tPB.value] = B.rt.textures;
    }
    u.uInv.value.copy(now).invert();
    u.uMA.value = A.mvp;
    u.uMB.value = B.mvp;
    u.uGo.value.set(this.at * this.span, (this.at - 1) * this.span);
    u.tFoamK.value = W.R.foam[0].textures[2];
    u.tState.value = W.R.state[0].texture;
    m.uMix.value = this.at;
    const w = Math.max(2, width >> 1),
      h = Math.max(2, height >> 1);
    if (this.motion.width !== w || this.motion.height !== h) this.motion.setSize(w, h);
    if (this.mixed.width !== width || this.mixed.height !== height) this.mixed.setSize(width, height);
    W._guard(() => {
      this._pass(this.moveMat, this.motion);
      this._pass(this.warpMat, this.mixed);
    });
    [s.tC.value, s.tP.value] = this.mixed.textures;
  }
}
