// WebGPU の処理ごとの GPU 時間: node tools/passgpu.mjs 場所 強さ 視点 [幅=1440] [高さ=900]
// N=2 で1コマに2回進める(重い端末の動き)。既定は1回。RES=内部解像度の倍率, AT=始める秒, Q=属性, K=コマ数
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 2, v = 'oblique', W = 1440, H = 900] = process.argv,
  E = process.env;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
let errs = 0;
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 58) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 400)));
p.on('console', (m) => m.type() === 'error' && errs++ < 2 && console.log(m.text().slice(0, 300)));
await p.setViewport({ width: +W, height: +H });
await p.goto(`http://localhost:${E.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=webgpu&${E.Q || ''}`);
await p.waitForFunction('window.ready', { timeout: 50000 });
const r = await p.evaluate(
  async (v, N, res, at, K, kern, PR) => {
    const R = w.renderer,
      W = w.water;
    w.setView(v, true);
    for (const k of kern) if (W.P[k]) W.P[k].kernel = W.P[k].kernel ? null : true; // 手書きの核があれば外す
    w.pixelRatio = PR;
    w.resize();
    W.resolution = res;
    for (let i = 0; i < at * 60; i++) {
      W._step(1 / 60, W.q.sub);
      if (i % 2) W._lay();
      R.flush();
      if (i % 20 === 19) await R.finish();
    }
    const frame = (n) => {
      w.orbit.update(1e3);
      W.update(n / 60, w.camera);
      R.render(w.scene3, w.camera);
    };
    const tot = [],
      cpu = [];
    for (let i = 0; i < 4; i++) frame(N);
    await R.finish();
    // 合計: 切れ目なしで描いたときの、1コマの始まりから終わりまで
    for (let i = 0; i < 24; i++) {
      const t = performance.now();
      frame(N);
      const c = performance.now();
      await R.finish();
      cpu.push(c - t);
      tot.push(performance.now() - t);
    }
    // 基準の計算: GPU の速さは熱や電力で2倍近く変わるので、同じコマの中で測って割り戻す
    const d = R.device,
      rt = d.createTexture({ size: [512, 512], format: 'rgba16float', usage: 16 }).createView(),
      mod = d.createShaderModule({
        code: `@vertex fn v(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0); }
@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
@fragment fn f(@builtin(position) p: vec4f) -> @location(0) vec4f { var a = vec4f(p.xy / 512.0, 0.3, 0.7); for (var i = 0; i < 6; i++) { a = fract(sin(a * 1.7 + a.yzwx) * 3.1 + textureSampleLevel(t, s, a.xy, 0.0)); } return a; }`,
      }),
      pl = d.createRenderPipeline({
        layout: 'auto',
        vertex: { module: mod },
        fragment: { module: mod, targets: [{ format: 'rgba16float' }] },
      }),
      bg = d.createBindGroup({
        layout: pl.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: R._rt(W.R.eddy).c[0].view },
          { binding: 1, resource: d.createSampler({ magFilter: 'linear' }) },
        ],
      });
    const ref = () => {
      R._end();
      const q = R._encoder().beginRenderPass({
        colorAttachments: [{ view: rt, loadOp: 'clear', storeOp: 'store' }],
        ...R._stamp('基準', true, true),
      });
      q.setPipeline(pl);
      q.setBindGroup(0, bg);
      q.draw(3);
      q.end();
    };
    R.times = new Map();
    R.profile = true;
    for (let i = 0; i < K; i++) {
      ref();
      frame(N);
      await R.finish();
    }
    await new Promise((f) => setTimeout(f, 200));
    R.profile = false;
    const md = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    const names = Object.fromEntries(Object.entries(W.P).map(([k, m]) => [m.name, k]));
    return {
      tot: md(tot),
      cpu: md(cpu),
      draws: R.info.draws,
      t: [...R.times].map(([k, e]) => [names[k] || k, e[0] / K, e[1] / K]),
      res: [W._gRT.width, W._gRT.height],
    };
  },
  v,
  +(E.N || 1),
  +(E.RES || 0.74),
  +(E.AT || 2.5),
  +(E.K || 12),
  (E.KERN || '').split(','), // 描画と計算シェーダーを入れ替えて比べる処理の名前
  +(E.PR || 1.571),
);
const NOM = 0.58, // 基準の計算が、速い状態で掛かる時間[ms]
  rf = r.t.find((x) => x[0] === '基準')[1],
  kk = E.RAW ? 1 : NOM / rf;
r.t = r.t.filter((x) => x[0] !== '基準').map(([k, a, n]) => [k, a * kk, n]);
const t = r.t.sort((a, c) => c[1] - a[1]),
  sum = t.reduce((a, x) => a + x[1], 0);
console.log(
  `${sc} ${lv} ${v} 内部 ${r.res.join('x')} 1コマ ${r.tot.toFixed(1)} ms(CPU ${r.cpu.toFixed(1)}) GPU 合計 ${sum.toFixed(1)} ms(基準 ${rf.toFixed(2)} で補正)`,
);
console.log(
  t
    .filter((x) => x[1] > 0.04)
    .map(([k, a, n]) => `${k} ${a.toFixed(2)}${n > 1.1 ? '×' + n.toFixed(0) : ''}`)
    .join(', '),
);
await p.close();
process.exit(0);
