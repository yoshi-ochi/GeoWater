import * as THREE from 'three';
import * as TS from './shaders/tween.js';
import { COMPOSE_VS } from './shaders/render.js';
import { FULLSCREEN_VS } from './shaders/common.js';

// 計算と描画を毎秒30回(重いときは20回)にし、その仕事を2回(3回)の画面更新に割り振る。画面には、完成した前後2枚を水の速さとカメラの動きでずらして混ぜた絵を、更新のたびに出す。
// 2回に1回(3回に2回)のコマは計算した絵ではなく、補った絵。視点の動きには毎回追従する
const H = 1 / 60;
// 仕事の重さの目安(ミリ秒の比)。[水だけの1歩, 最後の1歩と泡や気泡, 砂と飛沫, 泡の地図, 水面, 位置, 気泡, 陰影, 泡と飛沫]。遠目と接写の間は、画素の大きさで補間する
const COST = {
  sand: [
    [2.9, 4.5, 2.6, 2.3, 2.9, 2.2, 1, 1, 1.7],
    [3.1, 5, 2.7, 3.4, 3.1, 0.6, 3.2, 2.5, 2.7],
  ],
  rock: [
    [3, 4.5, 2.6, 2.4, 2.9, 1.6, 1.5, 2.5, 2],
    [3.2, 4.8, 2.7, 2.4, 3.5, 1.2, 5, 6.5, 4.4],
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
    this.kept = [0, 1, 2].map(() => ({ rt: two(), mvp: new THREE.Matrix4(), span: 2 * H }));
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
    this.steps = 2; // 何歩(1/60秒)ごとに絵を作るか
    this.want = false;
    this.on = false;
  }
  /** 前もって準備しておくもの(処理と、その書き込み先) */
  passes() {
    return [
      [this.keepMat, this.kept[0].rt],
      [this.moveMat, this.motion],
      [this.warpMat, this.mixed],
      [this.showMat, null],
    ];
  }
  start() {
    if (this.want) return;
    this.want = true;
    this.reset();
  }
  stop() {
    this._finish();
    this.want = false;
    this._set(false);
  }
  /** 途中になっている水の計算を終わらせ、絵の方はやめる */
  _finish() {
    for (const j of this.jobs || []) if (j.sim) j.run();
    this.jobs = null;
  }
  /** 場面が変わったとき: 残した絵を捨て、次の更新で作り直す */
  reset() {
    this.jobs = null; // 場面ごと作り直されるので、途中の計算は捨ててよい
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
      n = this.steps,
      w = c[0].map((a, i) => (a + (c[1][i] - a) * near) * (i > 4 ? px : 1)),
      sub = W.sub,
      k = this.kept[2];
    const f = [
      ...Array.from({ length: n - 1 }, () => () => W._step(H, sub, 0)),
      () => W._step(H, sub, n * H, true),
      () => W._rest(),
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
    for (let i = 2; i < n; i++) w.unshift(w[0]);
    k.span = n * H;
    // 順番を守ったまま画面の更新 q 回に分け、いちばん重い回がいちばん軽くなる所で切る
    const q = Math.max(1, Math.round((n * H) / this.gap)),
      N = w.length,
      best = [Array(N + 1).fill(Infinity)],
      cut = [];
    best[0][0] = 0;
    for (let g = 1; g <= q; g++) {
      best[g] = Array(N + 1).fill(Infinity);
      cut[g] = Array(N + 1).fill(0);
      for (let i = 0; i <= N; i++)
        for (let j = i, sum = 0; j >= 0; sum += w[--j] || 0) {
          const m = Math.max(best[g - 1][j], sum);
          if (m < best[g][i]) ((best[g][i] = m), (cut[g][i] = j));
        }
    }
    const mid = [];
    for (let g = q, i = N; g > 0; g--) {
      const j = cut[g][i];
      for (let a = j; a < i; a++) mid[a] = (g - 0.5) / q;
      i = j;
    }
    this.jobs = f.map((run, i) => ({ run, mid: mid[i], sim: i <= n }));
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
      this._finish();
      if (this.on) this.reset();
      this._set(false);
      return false;
    }
    this.cam = camera;
    camera.updateMatrixWorld();
    if (!this.have) {
      this._plan();
      this._swap();
      this._plan(); // 次の1枚の仕事も並べる。忘れると、空の絵を次の絵として混ぜてしまう
      this.acc = -dt;
    }
    let SPAN = this.kept[1].span;
    // 画面の周期。1回の更新の仕事が膨らんで遅れが遅れを呼ばないよう、遅れているときの長い間隔は使わない
    this.gap = Math.min(Math.max(dt, 1 / 250), this.gap * 1.005, 1 / 50);
    this.acc = Math.min(this.acc + Math.min(dt, 1 / 48), 1.5 * SPAN); // 48fps を下回る間は、取り戻そうとせずに時間の方を遅らせる
    let p = this.acc / SPAN;
    let q = Math.round(SPAN / this.gap); // 画面の更新が割り切れる速さなら、ゆれを丸めて同じ刻みにそろえる
    if (q > 0 && Math.abs(p * q - Math.round(p * q)) < 0.3) p = Math.round(p * q) / q;
    if (!this.jobs) this._plan();
    if (p >= 1 - 1e-6) {
      this._swap();
      this._plan();
      this.acc -= SPAN;
      p = ((p - 1) * SPAN) / this.kept[1].span; // 間隔が変わることもある
      SPAN = this.kept[1].span;
      q = Math.round(SPAN / this.gap);
    }
    p = Math.min(Math.max(p, 0), 1);
    this._until(p + 1 / Math.max(1, q) + 1e-3);
    this.at = this.have < 2 ? 1 : Math.min(1, p + 1 / Math.max(1, q)); // 表示する時刻(0 = 前の絵, 1 = 今の絵)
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
    u.uGo.value.set(this.at * B.span, (this.at - 1) * B.span);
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
