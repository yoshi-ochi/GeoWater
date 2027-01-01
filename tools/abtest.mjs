// 同じページの中で設定 A と B を数コマごとに切り替え、1コマの時間を比べる(端末の速さの揺れを打ち消す)
// node tools/abtest.mjs 場所 強さ 視点 "A の JS" "B の JS" [往復=40]   JS では W = GeoWater, R = 描画役 が使える
// 例: node tools/abtest.mjs sand 2 oblique "W.P.surface.kernel = null" "W.P.surface.kernel = R.kernels.surface"
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 2, v = 'oblique', A = '', B = '', rep = 40] = process.argv,
  E = process.env,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 56) * 1000,
).unref();
let errs = 0;
p.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 400)));
p.on('console', (m) => m.type() === 'error' && errs++ < 2 && console.log(m.text().slice(0, 400)));
await p.setViewport({ width: 1440, height: 900 });
await p.goto(`http://localhost:${E.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=${E.REN || 'webgpu'}&${E.Q || ''}`);
await p.waitForFunction('window.ready', { timeout: 40000 });
const r = await p.evaluate(
  async (v, A, B, rep, res, K, N) => {
    const W = w.water,
      R = w.renderer,
      g = R.getContext(),
      px = new Uint8Array(4),
      sync = async () => (g ? g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px) : await R.finish()),
      S = [A, B].map((s) => new Function('W', 'R', 'w', s)),
      t = [[], []],
      c = [[], []];
    w.setView(v, true);
    w.pixelRatio = 1.571;
    w.resize();
    W.resolution = res;
    for (let i = 0; i < 150; i++) {
      W._step(1 / 60, W.q.sub);
      if (i % 2) W._lay();
      if (i % 15 === 14) await sync();
    }
    const f = () => {
      w.orbit.update(1e3);
      W.update(N / 60, w.camera);
      R.render(w.scene3, w.camera);
    };
    for (const k of [0, 1]) {
      S[k](W, R, w);
      for (let i = 0; i < 4; i++) f();
      await sync();
    }
    for (let j = 0; j < rep; j++)
      for (const k of j % 2 ? [1, 0] : [0, 1]) {
        S[k](W, R, w);
        f();
        await sync();
        const a = performance.now();
        for (let i = 0; i < K; i++) f();
        const d = performance.now();
        await sync();
        t[k].push((performance.now() - a) / K);
        c[k].push((d - a) / K);
      }
    return [t, c];
  },
  v,
  A,
  B,
  +rep,
  +(E.RES || 0.74),
  +(E.K || 5),
  +(E.N || 1),
);
const q = (a, f = 0.5) => [...a].sort((x, y) => x - y)[Math.floor(a.length * f)],
  [t, c] = r,
  rt = t[0].map((x, i) => t[1][i] / x);
console.log(
  `${sc} ${lv} ${v} A ${q(t[0]).toFixed(2)} ms / B ${q(t[1]).toFixed(2)} ms(CPU ${q(c[0]).toFixed(1)} / ${q(c[1]).toFixed(1)}) B/A ${q(rt).toFixed(3)} [${q(rt, 0.25).toFixed(3)}〜${q(rt, 0.75).toFixed(3)}] ±${(((q(rt, 0.75) - q(rt, 0.25)) / 1.35 / Math.sqrt(rt.length)) * 1.25).toFixed(3)}`,
);
await p.close();
process.exit(0);
