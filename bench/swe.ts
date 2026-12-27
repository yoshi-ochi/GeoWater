// 浅水方程式 1 ステップ(1 次精度 HLL 相当の Rusanov フラックス)。JS 版 bench/run.mjs と同じ式
export function step(n: i32, m: i32, dt: f32): void { // 配列は h, hu, hw, b を n*m ずつ、入力 0〜, 出力は後ろ半分
  const N = n * m, g: f32 = 9.81, k: f32 = dt * <f32>m / 2.0;
  for (let j = 0; j < m; j++) { const ju = ((j + 1) % m) * n, jd = ((j - 1 + m) % m) * n, j0 = j * n;
    for (let i = 1; i < n - 1; i++) { const c = j0 + i;
      let a0: f32 = 0, a1: f32 = 0, a2: f32 = 0; const h: f32 = L(c), u: f32 = L(N + c) / max<f32>(h, 1e-4), w: f32 = L(2 * N + c) / max<f32>(h, 1e-4), b: f32 = L(3 * N + c), s: f32 = sqrt<f32>(g * h);
      for (let d = 0; d < 4; d++) { const q = d == 0 ? c + 1 : d == 1 ? c - 1 : d == 2 ? ju + i : jd + i, sg: f32 = (d & 1) ? -1 : 1; const h2: f32 = L(q), u2: f32 = L(N + q) / max<f32>(h2, 1e-4), w2: f32 = L(2 * N + q) / max<f32>(h2, 1e-4), b2: f32 = L(3 * N + q); const v: f32 = d < 2 ? u : w, v2: f32 = d < 2 ? u2 : w2; const lam: f32 = max<f32>(abs<f32>(v) + s, abs<f32>(v2) + sqrt<f32>(g * h2)); const bm = max<f32>(b, b2), hl = max<f32>(0, h + b - bm), hr = max<f32>(0, h2 + b2 - bm);
        const fm: f32 = 0.5 * (hl * v + hr * v2) * sg - 0.5 * lam * (hr - hl); a0 += fm; const pr: f32 = 0.25 * g * (hl * hl + hr * hr) * sg + 0.5 * g * (h * h - hl * hl) * sg; a1 += 0.5 * sg * (hl * v * u + hr * v2 * u2) - 0.5 * lam * (hr * u2 - hl * u) + (d < 2 ? pr : 0); a2 += 0.5 * sg * (hl * v * w + hr * v2 * w2) - 0.5 * lam * (hr * w2 - hl * w) + (d < 2 ? 0 : pr); }
      const o = 4 * N; S(o + c, max<f32>(0, h - k * a0)); S(o + N + c, h * u - k * a1); S(o + 2 * N + c, h * w - k * a2); S(o + 3 * N + c, b); } } }
@inline function L(i: i32): f32 { return load<f32>(i << 2); }
@inline function S(i: i32, v: f32): void { store<f32>(i << 2, v); }
// 4 マス同時(SIMD)
@inline function V(i: i32): v128 { return v128.load(i << 2); }
export function stepSimd(n: i32, m: i32, dt: f32): void {
  const N = n * m, g = f32x4.splat(9.81), k = f32x4.splat(dt * <f32>m / 2.0), e = f32x4.splat(1e-4), z = f32x4.splat(0), hf = f32x4.splat(0.5), qg = f32x4.splat(0.25 * 9.81), hg = f32x4.splat(0.5 * 9.81);
  for (let j = 0; j < m; j++) { const ju = ((j + 1) % m) * n, jd = ((j - 1 + m) % m) * n, j0 = j * n;
    for (let i = 1; i < n - 4; i += 4) { const c = j0 + i; let a0 = z, a1 = z, a2 = z; const h = V(c), hm = f32x4.max(h, e), u = f32x4.div(V(N + c), hm), w = f32x4.div(V(2 * N + c), hm), b = V(3 * N + c), s = f32x4.sqrt(f32x4.mul(g, h));
      for (let d = 0; d < 4; d++) { const q = d == 0 ? c + 1 : d == 1 ? c - 1 : d == 2 ? ju + i : jd + i, sg = f32x4.splat((d & 1) ? -1 : 1), x = d < 2; const h2 = V(q), hn = f32x4.max(h2, e), u2 = f32x4.div(V(N + q), hn), w2 = f32x4.div(V(2 * N + q), hn), b2 = V(3 * N + q); const v = x ? u : w, v2 = x ? u2 : w2; const lam = f32x4.mul(hf, f32x4.max(f32x4.add(f32x4.abs(v), s), f32x4.add(f32x4.abs(v2), f32x4.sqrt(f32x4.mul(g, h2))))); const bm = f32x4.max(b, b2), hl = f32x4.max(z, f32x4.sub(f32x4.add(h, b), bm)), hr = f32x4.max(z, f32x4.sub(f32x4.add(h2, b2), bm)); const ml = f32x4.mul(hl, v), mr = f32x4.mul(hr, v2), hs = f32x4.mul(hf, sg);
        a0 = f32x4.add(a0, f32x4.sub(f32x4.mul(hs, f32x4.add(ml, mr)), f32x4.mul(lam, f32x4.sub(hr, hl)))); const pr = f32x4.mul(sg, f32x4.add(f32x4.mul(qg, f32x4.add(f32x4.mul(hl, hl), f32x4.mul(hr, hr))), f32x4.mul(hg, f32x4.sub(f32x4.mul(h, h), f32x4.mul(hl, hl)))));
        a1 = f32x4.add(a1, f32x4.sub(f32x4.mul(hs, f32x4.add(f32x4.mul(ml, u), f32x4.mul(mr, u2))), f32x4.mul(lam, f32x4.sub(f32x4.mul(hr, u2), f32x4.mul(hl, u))))); a2 = f32x4.add(a2, f32x4.sub(f32x4.mul(hs, f32x4.add(f32x4.mul(ml, w), f32x4.mul(mr, w2))), f32x4.mul(lam, f32x4.sub(f32x4.mul(hr, w2), f32x4.mul(hl, w))))); if (x) a1 = f32x4.add(a1, pr); else a2 = f32x4.add(a2, pr); }
      const o = 4 * N; v128.store((o + c) << 2, f32x4.max(z, f32x4.sub(h, f32x4.mul(k, a0)))); v128.store((o + N + c) << 2, f32x4.sub(f32x4.mul(h, u), f32x4.mul(k, a1))); v128.store((o + 2 * N + c) << 2, f32x4.sub(f32x4.mul(h, w), f32x4.mul(k, a2))); v128.store((o + 3 * N + c) << 2, b); } } }
