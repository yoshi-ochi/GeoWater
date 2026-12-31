import * as THREE from 'three';
import { WAVE as W } from './wave-data.js';
// 圧縮した砕波の表を展開する。形・速度 = 平均 + Σ 基底 × 係数(砕け方 p, 時間 e)。係数を p 方向に曲線で補うので、計算していない中間の砕け方も引ける
const un = (o, T) => {
  const s = atob(o.b),
    u = new Uint8Array(s.length);
  for (let i = 0; i < u.length; i++) u[i] = s.charCodeAt(i);
  return Float32Array.from(new T(u.buffer), (v) => v * o.s);
};
const cat = (a, b, c, d, t) => {
  const m1 = (c - a) / 2,
    m2 = (d - b) / 2,
    t2 = t * t,
    t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * c + (t3 - t2) * m2;
};
function table(D, T, np) {
  // → (p, e) ごとの行
  const mean = un(D.mean, T),
    basis = un(D.basis, T),
    coef = un(D.coef, Int16Array),
    { NC, NE } = W,
    rows = [];
  for (let a = 0; a < np; a++) {
    const x = (a / (np - 1)) * (NC - 1),
      i = Math.min(NC - 2, Math.floor(x)),
      t = x - i,
      at = (c, e, k) => coef[(Math.min(NC - 1, Math.max(0, c)) * NE + e) * D.k + k];
    for (let e = 0; e < NE; e++) {
      const r = Float32Array.from(mean);
      for (let k = 0; k < D.k; k++) {
        const c = cat(at(i - 1, e, k), at(i, e, k), at(i + 1, e, k), at(i + 2, e, k), t),
          o = k * D.n;
        for (let n = 0; n < D.n; n++) r[n] += c * basis[o + n];
      }
      rows.push(r);
    }
  }
  return rows;
}
const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const tex = (data, x, y, z) => {
  const h = new Uint16Array(data.length);
  for (let i = 0; i < h.length; i++) h[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const t = new THREE.Data3DTexture(h, x, y, z);
  t.format = THREE.RGBAFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
};
export function waveTextures() {
  const NP = 9,
    { NE, NQ, GX, GY, NC } = W,
    A = table(W.curve, Int16Array, NP),
    a = new Float32Array(NQ * NE * NP * 4);
  A.forEach((r, m) => {
    let tip = -1,
      best = 0;
    const L = [0];
    for (let q = 1; q < NQ; q++) L.push(L[q - 1] + Math.hypot(r[q * 2] - r[q * 2 - 2], r[q * 2 + 1] - r[q * 2 - 1])); // 先端 = 前へ突き出してから戻る点
    for (let q = 6; q < NQ - 6; q++) {
      let back = 0;
      for (let k = q; k < NQ; k++) back = Math.max(back, r[q * 2] - r[k * 2]);
      if (r[q * 2 + 1] > 0.02 && r[q * 2] >= r[q * 2 - 2] && back > best + 1e-4) {
        best = back;
        tip = q;
      }
    }
    for (let q = 0; q < NQ; q++) {
      const x = r[q * 2],
        y = r[q * 2 + 1],
        o = (m * NQ + q) * 4;
      a[o] = x;
      a[o + 1] = y;
      const e = ((m % NE) / (NE - 1)) * W.EMAX,
        land = ss(1.0, 1.9, e),
        run = ss(1.8, 3.2, e);
      a[o + 2] =
        ss(-0.75, -0.3, x) *
        ss(0.03 - 0.1 * land, 0.22 - 0.21 * land, y) *
        ss(2.5 - 0.5 * land + 0.7 * run, 1.9 - 0.7 * land + 1.2 * run, x - 0.25 * land);
      a[o + 3] = tip < 0 ? 0 : ss(0.02, 0.25, best) * Math.exp(-(((L[q] - L[tip]) / 0.24) ** 2));
    }
  });
  const J = table(W.field, Int8Array, NC),
    n = GX * GY,
    b = new Float32Array(GX * GY * NC * NE * 4);
  for (let p = 0; p < NC; p++)
    for (let e = 0; e < NE; e++) {
      const r = J[p * NE + e];
      for (let i = 0; i < n; i++) {
        const o = (e * n * NC + p * n + i) * 4;
        b[o] = r[i];
        b[o + 1] = r[n + i];
        b[o + 2] = r[2 * n + i];
      }
    }
  return { curve: tex(a, NQ, NE, NP), jet: tex(b, GX, GY * NC, NE) };
}
export const TD = W.td;
