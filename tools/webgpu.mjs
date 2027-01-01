// 水の流れ(浅水方程式)だけを WebGPU に移し、WebGL2 と速さと答えを比べる: node tools/webgpu.mjs 場所 強さ [細かさ] [1回の測定で進める回数]
// 製品は WebGL2 のまま。ここの WGSL は src/shaders/sim.js の SWE_FS を1行ずつ書き写したもので、計測にだけ使う
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 3, q = 'medium', M = 170] = process.argv;

const CORE = /* wgsl */ `
struct Params {
  wave: array<vec4f, 5>, waveB: array<vec4f, 5>,
  dt: f32, g: f32, nu: f32, cf: f32, ks: f32, retain: f32, evap: f32, eddy: f32, time: f32, sea: f32, pad0: f32, pad1: f32,
}
@group(0) @binding(0) var tState: texture_2d<f32>;
@group(0) @binding(1) var tGround: texture_2d<f32>;
@group(0) @binding(2) var<uniform> U: Params;
const PI = 3.14159265359;
fn sq(x: f32) -> f32 { return x * x; }
fn ss(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
fn T(c0: vec2i, N: vec2i) -> vec4f {
  var c = c0;
  c.x = clamp(c.x, 0, N.x - 1);
  if (c.y < 0) { c.y += N.y; } else if (c.y >= N.y) { c.y -= N.y; }
  return textureLoad(tState, c, 0);
}
fn prim(q: vec4f) -> vec4f {
  let h = q.x; let e = 2e-4; let h4 = h * h * h * h;
  let k = 1.41421356 * h / sqrt(h4 + max(h4, e * e * e * e));
  return vec4f(h, h + q.w, q.yz * k);
}
fn mm(a: vec4f, b: vec4f) -> vec4f { return 0.5 * (sign(a) + sign(b)) * min(1.3 * min(abs(a), abs(b)), 0.5 * abs(a + b)); }
fn face(L: vec4f, R: vec4f) -> vec4f {
  let bs = max(L.y - L.x, R.y - R.x);
  let hl = max(0.0, L.y - bs); let hr = max(0.0, R.y - bs);
  if (hl + hr < 1e-7) { return vec4f(0.0, 0.5 * U.g * (L.x * L.x), 0.0, 0.5 * U.g * (R.x * R.x)); }
  let cl = sqrt(U.g * hl); let cr = sqrt(U.g * hr);
  var sl = min(L.z - cl, R.z - cr); var sr = max(L.z + cl, R.z + cr);
  if (hl < 1e-6) { sl = R.z - 2.0 * cr; }
  if (hr < 1e-6) { sr = L.z + 2.0 * cl; }
  sl = min(sl, 0.0);
  sr = max(sr, 0.0);
  let inv = 1.0 / max(sr - sl, 1e-6);
  let fl = vec2f(hl * L.z, hl * L.z * L.z + 0.5 * U.g * hl * hl);
  let fr = vec2f(hr * R.z, hr * R.z * R.z + 0.5 * U.g * hr * hr);
  let f = (sr * fl - sl * fr + sl * sr * (vec2f(hr, hr * R.z) - vec2f(hl, hl * L.z))) * inv;
  let ft = f.x * select(R.w, L.w, f.x > 0.0);
  return vec4f(f.x, f.y + 0.5 * U.g * (L.x * L.x - hl * hl), ft, f.y + 0.5 * U.g * (R.x * R.x - hr * hr));
}
fn half_(c: vec4f, s: vec4f, k: f32) -> vec4f {
  let l = c - s; let r = c + s;
  let dh = -k * (r.x * r.z - l.x * l.z);
  return vec4f(dh, dh, -2.0 * k * (c.z * s.z + U.g * s.y), -2.0 * k * c.z * s.w);
}
fn lim(t: vec4f, m: f32) -> vec4f { return vec4f(max(t.xy, vec2f(-0.4 * m)), t.zw); }
fn axis(m2: vec4f, m1: vec4f, c: vec4f, p1: vec4f, p2: vec4f, ny: f32) -> vec3f {
  var s0 = 0.5 * mm(m1 - m2, c - m1); var s1 = 0.5 * mm(c - m1, p1 - c); var s2 = 0.5 * mm(p1 - c, p2 - p1);
  let a0 = min(m1.x, c.x); let a1 = min(c.x, min(m1.x, p1.x)); let a2 = min(p1.x, c.x);
  if (a0 < 3e-4) { s0 = vec4f(0.0); }
  if (a1 < 3e-4) { s1 = vec4f(0.0); }
  if (a2 < 3e-4) { s2 = vec4f(0.0); }
  let k = 0.5 * U.dt * ny / 2.0;
  let t0 = lim(half_(m1, s0, k) * step(3e-4, a0), m1.x);
  let t1 = lim(half_(c, s1, k) * step(3e-4, a1), c.x);
  let t2 = lim(half_(p1, s2, k) * step(3e-4, a2), p1.x);
  let cl = c - s1 + t1; let cr = c + s1 + t1;
  let fw = face(m1 + s0 + t0, cl); let fe = face(cr, p1 - s2 + t2);
  let src = -0.5 * U.g * (cl.x + cr.x) * ((cr.y - cr.x) - (cl.y - cl.x));
  return vec3f(fw.x - fe.x, fw.w - fe.y + src, fw.z - fe.z);
}
// P0..P12 = まわりの (h, 水面高, u, w)
fn cell(c: vec2i, N: vec2i, q: vec4f, C: vec4f, W: vec4f, E: vec4f, S: vec4f, NN: vec4f, WW: vec4f, EE: vec4f, SS: vec4f, N2: vec4f) -> vec4f {
  let ny = f32(N.y); let idx = ny / 2.0; let dry = vec4f(0.0, 0.0, 0.0, q.w);
  if (C.x + W.x + E.x + S.x + NN.x < 1e-7) { return dry; }
  let dx = axis(WW, W, C, E, EE, ny);
  let dz = axis(SS.xywz, S.xywz, C.xywz, NN.xywz, N2.xywz, ny);
  let k = U.dt * idx;
  var h = q.x + k * (dx.x + dz.x);
  var m = q.yz + k * vec2f(dx.y + dz.z, dx.z + dz.y);
  h = max(h, 0.0);
  if (h < 1e-6) { return dry; }
  let lap = W.zw + E.zw + S.zw + NN.zw - 4.0 * C.zw;
  let sx = (E.zw - W.zw) * 0.5; let sz = (NN.zw - S.zw) * 0.5;
  let eddy = U.eddy + 0.030 / idx * sqrt(2.0 * (sx.x * sx.x + sz.y * sz.y) + sq(sx.y + sz.x));
  let wetN = step(1e-3, min(min(W.x, E.x), min(S.x, NN.x)));
  let gr = vec2f(E.y - W.y, NN.y - S.y) * 0.5 * idx;
  let br = ss(0.30, 0.75, length(gr)) * wetN * ss(0.012, 0.035, h);
  m += wetN * U.dt * (eddy + 0.0030 * br) * h * lap * idx * idx;
  m *= 1.0 - br * U.dt * 1.2;
  let e = 2e-4; let h4 = h * h * h * h;
  var u = m * 1.41421356 * h / sqrt(h4 + max(h4, e * e * e * e));
  var sp = length(u);
  let fr = 3.0 * U.nu / (h * h) + U.cf * sp / h;
  u /= 1.0 + U.dt * fr;
  u *= ss(U.retain * 0.35, U.retain, h);
  if (U.ks == 0.0 && h < 0.012) {
    let gb = vec2f((E.y - E.x) - (W.y - W.x), (NN.y - NN.x) - (S.y - S.x)) * 0.5 * idx;
    let gl = length(gb); let up = dot(u, gb) / max(gl, 1e-4);
    if (up > 0.0) { u -= gb / max(gl, 1e-4) * up * ss(0.25, 0.60, gl) * ss(0.012, 0.005, h) * ss(0.50, 0.25, up); }
  }
  sp = length(u);
  if (sp > 2.4) { u *= 2.4 / sp; }
  let s = textureLoad(tGround, c, 0).x;
  let inf = U.ks * (1.0 + 5.0 * (1.0 - s)) * ss(1.0, 0.86, s) + U.evap * step(h, 6e-4);
  h = max(0.0, h - inf * U.dt);
  if (U.ks == 0.0) { h *= 1.0 - U.dt * 9.0 * ss(f32(N.x) * 0.965, f32(N.x), f32(c.x)) * step(3e-4, h); }
  let p = vec2f(-1.25, -1.0) + (vec2f(c) + 0.5) / vec2f(N) * vec2f(2.25, 2.0);
  let zone = ss(-1.05, -1.25, p.x);
  if (zone > 0.0) {
    var eta = 0.0;
    for (var i = 0; i < 5; i++) {
      let wv = U.wave[i]; let wb = U.waveB[i]; let w = wv.w;
      let d = wb.x * (sin(PI * p.y + w) + 0.55 * sin(2.0 * PI * p.y + 2.3 * w) + 0.35 * sin(3.0 * PI * p.y + 4.1 * w));
      let t = (U.time - wv.x - d) / wv.z;
      let tt = select(t * 0.72, t * 1.35, t < 0.0);
      let amp = wv.y * (1.0 + 0.22 * sin(PI * p.y + w * 1.7) + 0.14 * sin(PI * p.y * 3.0 + w * 3.1));
      eta += amp / sq(cosh(clamp(tt, -8.0, 8.0))) - amp * wb.z * exp(-sq((t - 3.1) / 1.5));
    }
    let H = max(U.sea - q.w, 0.02); let c0 = sqrt(U.g * H);
    let etaNow = h + q.w - U.sea;
    let out_ = 0.5 * (etaNow - u.x * H / c0);
    let tgt = eta + out_ * (1.0 - zone);
    let r = 1.0 - exp(-U.dt * 26.0 * zone);
    h = max(0.0, h + (tgt - etaNow) * r);
    u.x += ((eta - out_ * (1.0 - zone)) * c0 / H - u.x) * r;
    u.y *= 1.0 - r;
  }
  return vec4f(h, u * h, q.w);
}
fn direct(c: vec2i) -> vec4f {
  let N = vec2i(textureDimensions(tState)); let q = T(c, N);
  return cell(c, N, q, prim(q), prim(T(c + vec2i(-1, 0), N)), prim(T(c + vec2i(1, 0), N)), prim(T(c + vec2i(0, -1), N)), prim(T(c + vec2i(0, 1), N)),
    prim(T(c + vec2i(-2, 0), N)), prim(T(c + vec2i(2, 0), N)), prim(T(c + vec2i(0, -2), N)), prim(T(c + vec2i(0, 2), N)));
}
`;
// 1) 描画: WebGL2 と同じやり方
const RENDER =
  CORE +
  /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1) * 4.0 - 1.0, f32(i >> 1) * 4.0 - 1.0, 0.0, 1.0); }
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { return direct(vec2i(p.xy)); }`;
// 2) 計算シェーダー: 1マスずつ同じ計算
const OUT = '\n@group(0) @binding(3) var tOut: texture_storage_2d<rgba32float, write>;\n';
const COMPUTE =
  CORE +
  OUT +
  /* wgsl */ `
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (any(g.xy >= textureDimensions(tState))) { return; }
  textureStore(tOut, g.xy, direct(vec2i(g.xy)));
}`;
// 3) 計算シェーダー: 16×16マスの組で、まわりの値を一度だけ読んで共有する(WebGL2 ではできない)
const SHARED =
  CORE +
  OUT +
  /* wgsl */ `
const G = 16; const K = 20;
var<workgroup> P: array<vec4f, 400>;
var<workgroup> Q: array<vec4f, 256>;
fn at(l: vec2i) -> vec4f { return P[(l.y + 2) * K + l.x + 2]; }
@compute @workgroup_size(16, 16) fn main(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) li: u32, @builtin(local_invocation_id) lid: vec3u) {
  let N = vec2i(textureDimensions(tState)); let o = vec2i(w.xy) * G;
  for (var i = i32(li); i < K * K; i += G * G) {
    let l = vec2i(i % K, i / K) - 2; let q = T(o + l, N);
    P[i] = prim(q);
    if (all(l >= vec2i(0)) && all(l < vec2i(G))) { Q[l.y * G + l.x] = q; }
  }
  workgroupBarrier();
  let l = vec2i(lid.xy); let c = o + l;
  if (any(c >= N)) { return; }
  textureStore(tOut, c, cell(c, N, Q[l.y * G + l.x], at(l), at(l + vec2i(-1, 0)), at(l + vec2i(1, 0)), at(l + vec2i(0, -1)), at(l + vec2i(0, 1)),
    at(l + vec2i(-2, 0)), at(l + vec2i(2, 0)), at(l + vec2i(0, -2)), at(l + vec2i(0, 2))));
}`;

const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null });
const p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(process.env.T || 100) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
p.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log(m.text().slice(0, 800)));
await p.setViewport({ width: 320, height: 200 });
await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&quality=${q}`);
await p.waitForFunction('window.ready', { timeout: 60000 });
const res = await p.evaluate(
  async (codes, M) => {
    const ad = await navigator.gpu?.requestAdapter();
    if (!ad) return { err: 'この環境では WebGPU を使えない' };
    const ts = ad.features.has('timestamp-query'),
      dev = await ad.requestDevice({ requiredFeatures: ts ? ['timestamp-query'] : [] });
    const errs = [];
    dev.onuncapturederror = (e) => errs.push(e.error.message.slice(0, 600));
    w.advance(3);
    const W = w.water,
      r = w.renderer,
      gl = r.getContext(),
      R = W.R,
      S0 = R.state[0],
      Gd = R.ground[0],
      half = (h) => {
        const e = (h >> 10) & 31,
          f = h & 1023;
        return (h >> 15 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : (2 ** -14 * f) / 1024);
      },
      rd = (t) => {
        const H = t.texture.type === 1016,
          a = new (H ? Uint16Array : Float32Array)(t.width * t.height * 4);
        r.readRenderTargetPixels(t, 0, 0, t.width, t.height, a);
        return H ? Float32Array.from(a, half) : a;
      };
    const st = rd(S0),
      gr = rd(Gd),
      X = S0.width,
      Y = S0.height,
      V = W.P.swe.uniforms;
    // --- WebGL2: 製品のシェーダーをそのまま使う
    const A = S0.clone(),
      B = S0.clone(),
      ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'),
      t0 = W.time,
      px = new Float32Array(4);
    V.tGround.value = Gd.texture;
    const glRun = async () => {
      gl.finish();
      const q = ext && gl.createQuery(),
        s = performance.now();
      if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      let src = S0,
        dst = A;
      W._guard(() => {
        for (let i = 0; i < M; i++) {
          W._run('swe', dst, { tState: src.texture, uTime: t0 });
          src = dst;
          dst = dst === A ? B : A;
        }
      });
      if (q) gl.endQuery(ext.TIME_ELAPSED_EXT);
      const send = performance.now() - s;
      r.readRenderTargetPixels(src, 0, 0, 1, 1, px);
      const wall = performance.now() - s;
      let gpu = null;
      if (q) {
        while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((f) => setTimeout(f, 2));
        gpu = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      }
      return { wall, gpu, send, out: () => rd(src) };
    };
    // --- WebGPU
    const U = GPUTextureUsage,
      tex = (n, d) => {
        const t = dev.createTexture({
          size: [X, Y],
          format: 'rgba32float',
          usage: U.TEXTURE_BINDING | U.STORAGE_BINDING | U.RENDER_ATTACHMENT | U.COPY_DST | U.COPY_SRC,
        });
        if (d) dev.queue.writeTexture({ texture: t }, d, { bytesPerRow: X * 16 }, [X, Y]);
        return t;
      },
      tI = tex('init', st),
      tG = tex('ground', gr),
      tt = [tex('a'), tex('b')],
      ub = dev.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const wv = (a) => a.flatMap((v) => [v.x, v.y, v.z, v.w]);
    dev.queue.writeBuffer(
      ub,
      0,
      new Float32Array([
        ...wv(V.uWave.value),
        ...wv(V.uWaveB.value),
        ...['uDt', 'uG', 'uNu', 'uCf', 'uKs', 'uRetain', 'uEvap', 'uEddy'].map((k) => V[k].value),
        t0,
        V.uSea.value,
        0,
        0,
      ]),
    );
    const mk = async (code, kind) => {
      const module = dev.createShaderModule({ code }),
        info = await module.getCompilationInfo();
      for (const m of info.messages) if (m.type === 'error') errs.push(`${kind} ${m.lineNum}: ${m.message}`);
      const vis = kind === 'render' ? GPUShaderStage.FRAGMENT : GPUShaderStage.COMPUTE,
        bt = (n) => ({ binding: n, visibility: vis, texture: { sampleType: 'unfilterable-float' } }),
        L = dev.createBindGroupLayout({
          entries: [
            bt(0),
            bt(1),
            { binding: 2, visibility: vis, buffer: {} },
            ...(kind === 'render' ? [] : [{ binding: 3, visibility: vis, storageTexture: { format: 'rgba32float' } }]),
          ],
        }),
        layout = dev.createPipelineLayout({ bindGroupLayouts: [L] }),
        pipe =
          kind === 'render'
            ? await dev.createRenderPipelineAsync({
                layout,
                vertex: { module },
                fragment: { module, targets: [{ format: 'rgba32float' }] },
              })
            : await dev.createComputePipelineAsync({ layout, compute: { module } }),
        bg = (i, o) =>
          dev.createBindGroup({
            layout: L,
            entries: [
              { binding: 0, resource: i.createView() },
              { binding: 1, resource: tG.createView() },
              { binding: 2, resource: { buffer: ub } },
              ...(kind === 'render' ? [] : [{ binding: 3, resource: o.createView() }]),
            ],
          }),
        first = bg(tI, tt[0]),
        ab = [bg(tt[1], tt[0]), bg(tt[0], tt[1])],
        vw = tt.map((t) => t.createView()),
        g = kind === 'shared' ? 16 : 8;
      const qs = ts && dev.createQuerySet({ type: 'timestamp', count: 2 }),
        qb = ts && dev.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      return async () => {
        await dev.queue.onSubmittedWorkDone();
        const s = performance.now(),
          en = dev.createCommandEncoder();
        const tw = (i, e) =>
          ts && (i || e)
            ? {
                timestampWrites: {
                  querySet: qs,
                  ...(i && { beginningOfPassWriteIndex: 0 }),
                  ...(e && { endOfPassWriteIndex: 1 }),
                },
              }
            : {};
        if (kind === 'render')
          for (let i = 0; i < M; i++) {
            const c = en.beginRenderPass({
              colorAttachments: [{ view: vw[i % 2], loadOp: 'clear', storeOp: 'store' }],
              ...tw(i === 0, i === M - 1),
            });
            c.setPipeline(pipe);
            c.setBindGroup(0, i ? ab[i % 2] : first);
            c.draw(3);
            c.end();
          }
        else {
          const c = en.beginComputePass(tw(true, true));
          c.setPipeline(pipe);
          for (let i = 0; i < M; i++) {
            c.setBindGroup(0, i ? ab[i % 2] : first);
            c.dispatchWorkgroups(Math.ceil(X / g), Math.ceil(Y / g));
          }
          c.end();
        }
        const rb = ts && dev.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        if (ts) {
          en.resolveQuerySet(qs, 0, 2, qb, 0);
          en.copyBufferToBuffer(qb, 0, rb, 0, 16);
        }
        dev.queue.submit([en.finish()]);
        const send = performance.now() - s;
        await dev.queue.onSubmittedWorkDone();
        const wall = performance.now() - s;
        let gpu = null;
        if (ts) {
          await rb.mapAsync(GPUMapMode.READ);
          const a = new BigInt64Array(rb.getMappedRange());
          gpu = Number(a[1] - a[0]) / 1e6;
          rb.destroy();
        }
        const out = async () => {
          const bpr = Math.ceil((X * 16) / 256) * 256,
            o = dev.createBuffer({ size: bpr * Y, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
            e2 = dev.createCommandEncoder();
          e2.copyTextureToBuffer({ texture: tt[(M - 1) % 2] }, { buffer: o, bytesPerRow: bpr }, [X, Y]);
          dev.queue.submit([e2.finish()]);
          await o.mapAsync(GPUMapMode.READ);
          const a = new Float32Array(o.getMappedRange()),
            f = new Float32Array(X * Y * 4);
          for (let y = 0; y < Y; y++) f.set(a.subarray((y * bpr) / 4, (y * bpr) / 4 + X * 4), y * X * 4);
          return f;
        };
        return { wall, gpu, send, out };
      };
    };
    const runs = { webgl2: glRun };
    for (const k in codes) runs[k] = await mk(codes[k], k);
    if (errs.length) return { err: errs.join('\n') };
    const rec = {},
      outs = {};
    for (const k in runs) {
      await runs[k](); // 準備のぶんは捨てる
      outs[k] = await (await runs[k]()).out();
    }
    const ks = Object.keys(runs);
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < ks.length; j++) {
        const k = ks[(i + j) % ks.length], // 順番を回して、熱や周波数の偏りを散らす
          x = await runs[k]();
        (rec[k] ||= []).push([x.wall, x.gpu, x.send]);
        await new Promise((f) => setTimeout(f, 60));
      }
    const diff = {};
    for (const k of ks.slice(1)) {
      let m = 0,
        s = 0,
        n = 0,
        nan = 0;
      for (let i = 0; i < X * Y * 4; i += 4) {
        const d = Math.abs(outs[k][i] - outs.webgl2[i]);
        if (!Number.isFinite(d)) nan++;
        else {
          m = Math.max(m, d);
          s += d;
          n++;
        }
      }
      diff[k] = [(s / n) * 1e3, m * 1e3, nan];
    }
    const I = ad.info || {},
      di = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      X,
      Y,
      M,
      sub: W.q.sub,
      rec,
      diff,
      errs,
      gpu: `${I.vendor} ${I.architecture} ${I.description || ''}`,
      gl: di && gl.getParameter(di.UNMASKED_RENDERER_WEBGL),
      moved: (() => {
        let s = 0;
        for (let i = 0; i < X * Y * 4; i += 4) s += Math.abs(outs.webgl2[i] - st[i]);
        return (s / X / Y) * 1e3;
      })(),
    };
  },
  { render: RENDER, compute: COMPUTE, shared: SHARED },
  +M,
);
if (res.err) console.log(res.err);
else {
  const md = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1],
    nm = { webgl2: 'WebGL2(製品の版)', render: 'WebGPU 描画', compute: 'WebGPU 計算', shared: 'WebGPU 計算+共有メモリ' };
  console.log(`${sc} ${lv} ${q} 格子 ${res.X}×${res.Y}、${res.M} 回の中央値を1回あたりに直した値`);
  console.log(`  WebGL2: ${res.gl}\n  WebGPU: ${res.gpu}`);
  const base = md(res.rec.webgl2.map((x) => x[0]));
  for (const k in res.rec) {
    const a = res.rec[k],
      t = md(a.map((x) => x[0])),
      g = a[0][1] === null ? '-' : (md(a.map((x) => x[1])) / res.M).toFixed(4);
    const w = a.map((x) => x[0] / res.M).sort((x, y) => x - y);
    console.log(
      `  ${nm[k]}: 終わるまで ${(t / res.M).toFixed(4)} ms(${w[0].toFixed(4)}〜${w.at(-1).toFixed(4)})、GPU ${g} ms、命令の発行 ${(md(a.map((x) => x[2])) / res.M).toFixed(4)} ms、速さ ${(base / t).toFixed(2)} 倍` +
        (res.diff[k]
          ? `、水深の差 平均 ${res.diff[k][0].toExponential(1)} mm 最大 ${res.diff[k][1].toExponential(1)} mm 非数 ${res.diff[k][2]}`
          : `、水深の動き 平均 ${res.moved.toFixed(2)} mm`),
    );
  }
}
await p.close();
b.disconnect();
process.exit(0);
