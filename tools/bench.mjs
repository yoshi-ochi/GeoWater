// 続けて描いたときの1コマの時間を、2つの描き方で交互に比べる: node tools/bench.mjs 場所 強さ 視点 [A=webgl] [B=webgpu] [回数=3]
// 画面の更新待ちを除いた GPU と CPU の合計。N=1コマに進める回数, RES=内部解像度の倍率, Q/QA/QB=属性, SIZE=1440x900
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 2, v = 'oblique', A = 'webgl', B = 'webgpu', rep = 3] = process.argv,
  E = process.env,
  [W, H] = (E.SIZE || '1440x900').split('x').map(Number);
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  ps = [];
let errs = 0;
setTimeout(
  async () => {
    console.log('時間切れ');
    for (const p of ps) await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 58) * 1000,
).unref();
// KA / KB = 計算シェーダー版を外す処理の名前(カンマ区切り)
const open = async (ren, q, off) => {
  const p = await b.newPage();
  ps.push(p);
  p.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 400)));
  p.on('console', (m) => m.type() === 'error' && errs++ < 2 && console.log(m.text().slice(0, 300)));
  await p.setViewport({ width: W, height: H });
  await p.goto(`http://localhost:${E.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=${ren}&${E.Q || ''}&${q || ''}`);
  await p.waitForFunction('window.ready', { timeout: 50000 });
  await p.evaluate(
    async (v, res, off, PR) => {
      const W = w.water,
        R = w.renderer,
        g = R.getContext();
      w.setView(v, true);
      for (const k of off.split(',')) if (W.P[k]) W.P[k].kernel = null;
      w.pixelRatio = PR;
      w.resize();
      W.resolution = res;
      window.sync = async () => {
        if (!g) return R.finish();
        const px = new Uint8Array(4);
        g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
      };
      for (let i = 0; i < 90; i++) {
        W._step(1 / 60, W.q.sub);
        if (i % 2) W._lay();
        if (i % 15 === 14) await sync();
      }
      window.run = async (K, N) => {
        const f = () => {
          w.orbit.update(1e3);
          W.update(N / 60, w.camera);
          R.render(w.scene3, w.camera);
        };
        for (let i = 0; i < 6; i++) f();
        await sync();
        const t = performance.now();
        let c = 0;
        for (let i = 0; i < K; i++) {
          const q = performance.now();
          f();
          c += performance.now() - q;
          if (i % 4 === 3) await sync(); // ためすぎない
        }
        await sync();
        return [(performance.now() - t) / K, c / K];
      };
    },
    v,
    +(E.RES || 0.74),
    off || '',
    +(E.PR || 1.571),
  );
  return p;
};
const pa = await open(A, E.QA, E.KA),
  pb = await open(B, E.QB, E.KB),
  out = [[], []];
for (let i = 0; i < +rep; i++)
  for (const k of i % 2 ? [1, 0] : [0, 1]) {
    const p = [pa, pb][k];
    await p.bringToFront();
    out[k].push(await p.evaluate((N, K) => run(K, N), +(E.N || 1), +(E.K || 40)));
  }
const md = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
console.log(
  `${sc} ${lv} ${v} N=${E.N || 1}:`,
  [A, B]
    .map(
      (n, k) =>
        `${n}${[E.QA, E.QB][k] ? '(' + [E.QA, E.QB][k] + ')' : ''} ${md(out[k].map((x) => x[0])).toFixed(1)} ms [${out[k].map((x) => x[0].toFixed(1))}] CPU ${md(out[k].map((x) => x[1])).toFixed(1)}`,
    )
    .join(' / '),
);
const rt = out[0].map((x, i) => out[1][i][0] / x[0]);
console.log('  B/A の比', rt.map((x) => x.toFixed(3)).join(' '), '中央', md(rt).toFixed(3));
for (const p of ps) await p.close();
process.exit(0);
