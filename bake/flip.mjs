// 砕波の断面を 2 次元の粒子格子法(APIC/FLIP)で解く。起動時ではなく事前に 1 回だけ使う。
//   node bake/flip.mjs            全条件を並列に計算して bake/out/*.bin に保存
// 勾配 1/s の斜面へ孤立波を送り、飛び出し・着水・跳ね上がり・段波までを記録する
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'; import fs from 'node:fs';
export const CASES = [ // 砕け方の連続軸 p: 0 = 崩れ波 → 1 = 強い巻き波
  { id: 0, slope: 0.045, H: 0.30, d: 0.15, L: 4.5 }, { id: 1, slope: 0.05, H: 0.42, d: 0.15, L: 4.4 }, { id: 2, slope: 0.065, H: 0.52, d: 0.15, L: 3.9 }, { id: 3, slope: 0.085, H: 0.60, d: 0.15, L: 3.5 }, { id: 4, slope: 0.115, H: 0.66, d: 0.16, L: 3.3 },
];
export const DX = +(process.env.DX || 0.004), FPS = 120;
if (isMainThread) {
  fs.mkdirSync('bake/out', { recursive: true }); const only = process.argv[2]; const t0 = Date.now();
  await Promise.all(CASES.filter((c) => only == null || only.split(',').includes(String(c.id))).map((c) => new Promise((ok, ng) => { const w = new Worker(new URL(import.meta.url), { workerData: c }); w.on('message', (m) => console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', c.id, m)); w.on('error', ng); w.on('exit', ok); })));
} else {
  const C = workerData, dx = DX, g = 9.81, toe = 0.75, nx = Math.round(C.L / dx), ny = Math.round(0.36 / dx), X = 1 / dx;
  const floor = 2.5 * dx, bed = (x) => floor + Math.max(0, x - toe) * C.slope, sd = (x, y) => (y - bed(x)) / Math.hypot(1, x > toe ? C.slope : 0); // 正 = 水の入れる側
  const U = new Float64Array((nx + 1) * ny), V = new Float64Array(nx * (ny + 1)), Uo = U.slice(), Vo = V.slice(), WU = U.slice(), WV = V.slice(), AU = U.slice(), AV = V.slice(), N = nx * ny, phi = new Float64Array(N), P = new Float64Array(N), idx = new Int32Array(N);
  const iu = (i, j) => i + (nx + 1) * j, iv = (i, j) => i + nx * j, ic = (i, j) => i + nx * j, cl = (v, a, b) => v < a ? a : v > b ? b : v;
  const frac = (a, b) => a >= 0 && b >= 0 ? 1 : a < 0 && b < 0 ? 0 : a > 0 ? a / (a - b) : b / (b - a);
  for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) AU[iu(i, j)] = i === 0 || i === nx ? 0 : frac(sd(i * dx, j * dx), sd(i * dx, (j + 1) * dx));
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) AV[iv(i, j)] = j === 0 || j === ny ? 0 : frac(sd(i * dx, j * dx), sd((i + 1) * dx, j * dx));
  // 初期条件: 孤立波。前へ進む粒子速度を与える
  const d = C.d, H = C.H * d, k = Math.sqrt(3 * H / (4 * d * d * d)), c = Math.sqrt(g * (d + H)), xc = 0.62; const eta = (x) => H / Math.cosh(Math.min(20, Math.abs(k * (x - xc)))) ** 2;
  const px = [], py = [], pu = [], pv = []; let s = 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < ny * 2; j++) for (let i = 0; i < nx * 2; i++) { const x = (i + 0.2 + 0.6 * rnd()) * dx / 2, y = (j + 0.2 + 0.6 * rnd()) * dx / 2; if (sd(x, y) < 0.1 * dx) continue; const e = eta(x); if (y > floor + d + e) continue; px.push(x); py.push(y); const h = d + e; pu.push(c * e / h); const de = (eta(x + 1e-3) - eta(x - 1e-3)) / 2e-3; pv.push(-c * d * de / h * (y - floor) / h * (1 - 0)); }
  const np = px.length, x = Float64Array.from(px), y = Float64Array.from(py), u = Float64Array.from(pu), v = Float64Array.from(pv), cxx = new Float64Array(np), cxy = cxx.slice(), cyx = cxx.slice(), cyy = cxx.slice();
  const nmax = N, Adiag = new Float64Array(nmax), Ax = Adiag.slice(), Ay = Adiag.slice(), pre = Adiag.slice(), r = Adiag.slice(), z = Adiag.slice(), q = Adiag.slice(), S = Adiag.slice(), cellI = new Int32Array(nmax), eL = new Int32Array(nmax), eR = eL.slice(), eD = eL.slice(), eU = eL.slice();
  const sampU = (X_, Y_) => { let a = X_ * X, b = Y_ * X - 0.5; const i = cl(Math.floor(a), 0, nx - 1), j = cl(Math.floor(b), 0, ny - 2); a = cl(a - i, 0, 1); b = cl(b - j, 0, 1); const o = iu(i, j); return (U[o] * (1 - a) + U[o + 1] * a) * (1 - b) + (U[o + nx + 1] * (1 - a) + U[o + nx + 2] * a) * b; };
  const sampV = (X_, Y_) => { let a = X_ * X - 0.5, b = Y_ * X; const i = cl(Math.floor(a), 0, nx - 2), j = cl(Math.floor(b), 0, ny - 1); a = cl(a - i, 0, 1); b = cl(b - j, 0, 1); const o = iv(i, j); return (V[o] * (1 - a) + V[o + 1] * a) * (1 - b) + (V[o + nx] * (1 - a) + V[o + nx + 1] * a) * b; };
  function extrap(F, W, w, h, n) { const M = new Uint8Array(w * h); for (let i = 0; i < M.length; i++) M[i] = W[i] > 0 ? 1 : 0; for (let it = 0; it < n; it++) { const nw = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = i + w * j; if (M[o]) continue; let s = 0, k = 0; if (i > 0 && M[o - 1]) { s += F[o - 1]; k++; } if (i < w - 1 && M[o + 1]) { s += F[o + 1]; k++; } if (j > 0 && M[o - w]) { s += F[o - w]; k++; } if (j < h - 1 && M[o + w]) { s += F[o + w]; k++; } if (k) nw.push(o, s / k); } for (let i = 0; i < nw.length; i += 2) { F[nw[i]] = nw[i + 1]; M[nw[i]] = 1; } } }
  function step(dt) {
    // 粒子 → 格子(APIC)
    U.fill(0); V.fill(0); WU.fill(0); WV.fill(0); phi.fill(3 * dx);
    for (let p = 0; p < np; p++) {
      { const a = x[p] * X, b = y[p] * X - 0.5, i = cl(Math.floor(a), 0, nx - 1), j = cl(Math.floor(b), 0, ny - 2), fa = a - i, fb = b - j; for (let n = 0; n < 4; n++) { const di = n & 1, dj = n >> 1, w = (di ? fa : 1 - fa) * (dj ? fb : 1 - fb), o = iu(i + di, j + dj); U[o] += w * (u[p] + cxx[p] * (di - fa) * dx + cxy[p] * (dj - fb) * dx); WU[o] += w; } }
      { const a = x[p] * X - 0.5, b = y[p] * X, i = cl(Math.floor(a), 0, nx - 2), j = cl(Math.floor(b), 0, ny - 1), fa = a - i, fb = b - j; for (let n = 0; n < 4; n++) { const di = n & 1, dj = n >> 1, w = (di ? fa : 1 - fa) * (dj ? fb : 1 - fb), o = iv(i + di, j + dj); V[o] += w * (v[p] + cyx[p] * (di - fa) * dx + cyy[p] * (dj - fb) * dx); WV[o] += w; } }
      const ci = Math.floor(x[p] * X), cj = Math.floor(y[p] * X); for (let j = Math.max(0, cj - 1); j <= Math.min(ny - 1, cj + 1); j++) for (let i = Math.max(0, ci - 1); i <= Math.min(nx - 1, ci + 1); i++) { const D = Math.hypot((i + 0.5) * dx - x[p], (j + 0.5) * dx - y[p]) - 0.72 * dx, o = ic(i, j); if (D < phi[o]) phi[o] = D; }
    }
    for (let i = 0; i < U.length; i++) if (WU[i] > 1e-9) U[i] /= WU[i]; for (let i = 0; i < V.length; i++) if (WV[i] > 1e-9) V[i] /= WV[i];
    for (let i = 0; i < V.length; i++) if (WV[i] > 1e-9) V[i] -= g * dt;
    // 圧力(切断セル + 自由表面の副格子位置)
    let n = 0; idx.fill(-1); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const o = ic(i, j); if (phi[o] < 0 && (AU[iu(i, j)] + AU[iu(i + 1, j)] + AV[iv(i, j)] + AV[iv(i, j + 1)]) > 0) { idx[o] = n; cellI[n++] = o; } }
    const K = dt / (dx * dx); let rmax = 0;
    for (let m = 0; m < n; m++) { const o = cellI[m], i = o % nx, j = (o / nx) | 0; let D = 0; Ax[m] = Ay[m] = 0; eL[m] = eR[m] = eD[m] = eU[m] = -1; const po = phi[o];
      const nb = (a, q_, side) => { if (a <= 0) return; if (q_ >= 0 && idx[q_] >= 0) { D += a * K; const t = idx[q_]; if (side === 1) { Ax[m] = -a * K; eR[m] = t; } else if (side === 3) { Ay[m] = -a * K; eU[m] = t; } else if (side === 0) eL[m] = t; else eD[m] = t; } else { const pn = q_ >= 0 ? phi[q_] : dx; D += a * K / Math.max(0.05, pn > 0 ? po / (po - pn) : 1); } };
      nb(AU[iu(i, j)], i > 0 ? o - 1 : -1, 0); nb(AU[iu(i + 1, j)], i < nx - 1 ? o + 1 : -1, 1); nb(AV[iv(i, j)], j > 0 ? o - nx : -1, 2); nb(AV[iv(i, j + 1)], j < ny - 1 ? o + nx : -1, 3); Adiag[m] = Math.max(D, 1e-9);
      r[m] = -(AU[iu(i + 1, j)] * U[iu(i + 1, j)] - AU[iu(i, j)] * U[iu(i, j)] + AV[iv(i, j + 1)] * V[iv(i, j + 1)] - AV[iv(i, j)] * V[iv(i, j)]) / dx; rmax = Math.max(rmax, Math.abs(r[m])); q[m] = 0; }
    for (let m = 0; m < n; m++) { let e = Adiag[m]; const l = eL[m], b = eD[m]; if (l >= 0) e -= (Ax[l] * pre[l]) ** 2 + 0.97 * Ax[l] * Ay[l] * pre[l] ** 2; if (b >= 0) e -= (Ay[b] * pre[b]) ** 2 + 0.97 * Ay[b] * Ax[b] * pre[b] ** 2; if (e < 0.25 * Adiag[m]) e = Adiag[m]; pre[m] = 1 / Math.sqrt(e); }
    const app = () => { for (let m = 0; m < n; m++) { let t = r[m]; const l = eL[m], b = eD[m]; if (l >= 0) t -= Ax[l] * pre[l] * z[l]; if (b >= 0) t -= Ay[b] * pre[b] * z[b]; z[m] = t * pre[m]; } for (let m = n - 1; m >= 0; m--) { let t = z[m]; const a = eR[m], b = eU[m]; if (a >= 0) t -= Ax[m] * pre[m] * z[a]; if (b >= 0) t -= Ay[m] * pre[m] * z[b]; z[m] = t * pre[m]; } };
    app(); let sig = 0; for (let m = 0; m < n; m++) { S[m] = z[m]; sig += z[m] * r[m]; } const tol = 1e-4 * rmax; let it = 0;
    for (; it < 150 && rmax > 0; it++) { let sz = 0; for (let m = 0; m < n; m++) { let t = Adiag[m] * S[m]; const a = eL[m], b = eR[m], c_ = eD[m], d_ = eU[m]; if (a >= 0) t += Ax[a] * S[a]; if (b >= 0) t += Ax[m] * S[b]; if (c_ >= 0) t += Ay[c_] * S[c_]; if (d_ >= 0) t += Ay[m] * S[d_]; z[m] = t; sz += t * S[m]; } const al = sig / (sz || 1); let mx = 0; for (let m = 0; m < n; m++) { q[m] += al * S[m]; r[m] -= al * z[m]; const w = Math.abs(r[m]); if (w > mx) mx = w; } if (mx < tol) break; app(); let s2 = 0; for (let m = 0; m < n; m++) s2 += z[m] * r[m]; const be = s2 / sig; sig = s2; for (let m = 0; m < n; m++) S[m] = z[m] + be * S[m]; }
    P.fill(0); for (let m = 0; m < n; m++) P[cellI[m]] = q[m]; const kk = dt / dx;
    WU.fill(0); WV.fill(0);
    for (let j = 0; j < ny; j++) for (let i = 1; i < nx; i++) { const o = iu(i, j), a = ic(i - 1, j), b = ic(i, j); if (AU[o] <= 0) { U[o] = 0; continue; } const fa = idx[a] >= 0, fb = idx[b] >= 0; if (fa || fb) { let gp = P[b] - P[a]; if (!fa) gp = P[b] / Math.max(0.05, phi[b] / (phi[b] - phi[a])); if (!fb) gp = -P[a] / Math.max(0.05, phi[a] / (phi[a] - phi[b])); U[o] -= kk * gp; WU[o] = 1; } else U[o] = 0; }
    for (let j = 1; j < ny; j++) for (let i = 0; i < nx; i++) { const o = iv(i, j), a = ic(i, j - 1), b = ic(i, j); if (AV[o] <= 0) { V[o] = 0; continue; } const fa = idx[a] >= 0, fb = idx[b] >= 0; if (fa || fb) { let gp = P[b] - P[a]; if (!fa) gp = P[b] / Math.max(0.05, phi[b] / (phi[b] - phi[a])); if (!fb) gp = -P[a] / Math.max(0.05, phi[a] / (phi[a] - phi[b])); V[o] -= kk * gp; WV[o] = 1; } else V[o] = 0; }
    extrap(U, WU, nx + 1, ny, 4); extrap(V, WV, nx, ny + 1, 4);
    // 格子 → 粒子、移流(2 次)
    let vm = 0;
    for (let p = 0; p < np; p++) {
      { const a = x[p] * X, b = y[p] * X - 0.5, i = cl(Math.floor(a), 0, nx - 1), j = cl(Math.floor(b), 0, ny - 2), fa = a - i, fb = b - j, o = iu(i, j), A = U[o], B = U[o + 1], C_ = U[o + nx + 1], D = U[o + nx + 2]; u[p] = (A * (1 - fa) + B * fa) * (1 - fb) + (C_ * (1 - fa) + D * fa) * fb; cxx[p] = ((B - A) * (1 - fb) + (D - C_) * fb) * X; cxy[p] = ((C_ - A) * (1 - fa) + (D - B) * fa) * X; }
      { const a = x[p] * X - 0.5, b = y[p] * X, i = cl(Math.floor(a), 0, nx - 2), j = cl(Math.floor(b), 0, ny - 1), fa = a - i, fb = b - j, o = iv(i, j), A = V[o], B = V[o + 1], C_ = V[o + nx], D = V[o + nx + 1]; v[p] = (A * (1 - fa) + B * fa) * (1 - fb) + (C_ * (1 - fa) + D * fa) * fb; cyx[p] = ((B - A) * (1 - fb) + (D - C_) * fb) * X; cyy[p] = ((C_ - A) * (1 - fa) + (D - B) * fa) * X; }
      const mx = x[p] + 0.5 * dt * u[p], my = y[p] + 0.5 * dt * v[p]; let X1 = x[p] + dt * sampU(mx, my), Y1 = y[p] + dt * sampV(mx, my); const s_ = sd(X1, Y1); if (s_ < 0.1 * dx) { const nl = Math.hypot(1, C.slope), sl = X1 > toe ? C.slope : 0; X1 += (0.1 * dx - s_) * (-sl / nl); Y1 += (0.1 * dx - s_) / nl; }
      if (!(Math.abs(u[p]) < 5)) u[p] = Math.sign(u[p]) * 5 || 0; if (!(Math.abs(v[p]) < 5)) v[p] = Math.sign(v[p]) * 5 || 0;
      x[p] = cl(X1, 0.01 * dx, C.L - 0.01 * dx); y[p] = cl(Y1, 0.01 * dx, (ny - 0.01) * dx); vm = Math.max(vm, Math.abs(u[p]) + Math.abs(v[p]));
    }
    return [vm, it, n];
  }
  const T = Math.min(3.0, (C.L - xc) / c * 1.1), nf = Math.round(T * FPS), fd = fs.openSync(`bake/out/c${C.id}.bin`, 'w'); fs.writeSync(fd, new Float32Array([nx, ny, dx, nf, FPS, toe, floor, C.slope, d, H, np, 0])); let vm = c, info;
  for (let f = 0; f < nf; f++) {
    let t = 0; const F = 1 / FPS; while (t < F - 1e-9) { const dt = Math.min(F - t, 1 / 240, 1.6 * dx / Math.max(vm, 0.5)); info = step(dt); vm = info[0]; t += dt; }
    // 記録: 占有(粒子の体積割合)と速度
    const cnt = new Float32Array(N), su = cnt.slice(), sv = cnt.slice(); for (let p = 0; p < np; p++) { const o = Math.floor(x[p] * X) + nx * Math.floor(y[p] * X); cnt[o]++; su[o] += u[p]; sv[o] += v[p]; } const out = new Int8Array(N * 4); for (let o = 0; o < N; o++) { const m = cnt[o] || 1; out[o * 4] = cl(phi[o] / dx * 40, -127, 127); out[o * 4 + 1] = Math.min(127, cnt[o] * 8); out[o * 4 + 2] = cl(su[o] / m * 30, -127, 127); out[o * 4 + 3] = cl(sv[o] / m * 30, -127, 127); } fs.writeSync(fd, out);
    if (f % 40 === 0) parentPort.postMessage(`f${f}/${nf} np${np} n${info[2]} it${info[1]} v${vm.toFixed(2)}`);
  }
  fs.closeSync(fd); parentPort.postMessage('done');
}
