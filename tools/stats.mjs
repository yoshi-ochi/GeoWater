// 1歩ずつ(N=1)と、1コマで2歩(N=2)で、泡・濁り・ぬれの量の時間平均が同じかを比べる: node tools/stats.mjs 場所 強さ [秒=12]
// NS=1,3 で歩数の組を、SUBS=17,0 で水の計算の刻みの組(0 = 標準)を変える
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 3, T = 12] = process.argv,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(async () => (console.log('時間切れ'), await p.close().catch(() => {}), process.exit(2)), 115e3).unref();
await p.setViewport({ width: 800, height: 500 });
const rows = [];
const SUBS = (process.env.SUBS || '0,0').split(',').map(Number);
for (const [at, N] of (process.env.NS || '1,2').split(',').map(Number).entries()) {
  await p.goto(
    `http://localhost:${process.env.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=webgpu&seed=${process.env.SEED || 7}`,
  );
  await p.waitForFunction('window.ready', { timeout: 40000 });
  rows.push(
    await p.evaluate(
      async (N, T, SUB) => {
        const W = w.water,
          R = w.renderer,
          o = {},
          add = (k, d, c, f = (x) => x) => {
            let s = 0;
            for (let i = c; i < d.length; i += 4) s += f(d[i]);
            (o[k] ||= []).push(s / (d.length / 4));
          };
        const h = (x) => {
          const e = (x >> 10) & 31,
            m = x & 1023;
          return (x & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : (2 ** -14 * m) / 1024);
        };
        w.setView('oblique', true);
        w.draw();
        for (let i = 1; i <= (T * 60) / N; i++) {
          for (let k = 1; k <= N; k++) W._step(1 / 60, SUB || W.sub, k < N ? 0 : N / 60);
          if (N > 1 || i % 2) W._lay();
          if (i % 15 === 14) await R.finish();
          if ((i * N) % 30 < N && (i * N) / 60 > 2) {
            const g = async (t, n = 0) => {
              const d = await R.read(t, n);
              return d instanceof Uint16Array ? { length: d.length, h: d } : d;
            };
            const f = async (k, t, n, c) => {
              const d = await R.read(t, n);
              add(k, d, c, d instanceof Uint16Array ? h : d instanceof Uint8Array ? (x) => x / 255 : undefined);
            };
            await f('泡の地図', W.R.map, 0, 1);
            await f('泡の厚み×1000', W.R.foam[0], 3, 0);
            await f('乱れ', W.R.foam[0], 0, 0);
            await f('網の泡', W.R.lace[0], 0, 0);
            await f('水中の気泡', W.R.lace[0], 0, 2);
            await f('ぬれ', W.R.ground[0], 0, 0);
            await f('浮いた砂', W.R.sed[0], 2, 3);
            await f('水量×1000', W.R.state[0], 0, 0);
          }
        }
        const r = {};
        for (const k in o) r[k] = (o[k].reduce((a, x) => a + x, 0) / o[k].length) * (/1000/.test(k) ? 1000 : 1);
        return r;
      },
      N,
      +T,
      SUBS[at],
    ),
  );
}
for (const k in rows[0])
  console.log(k, rows[0][k].toFixed(4), '→', rows[1][k].toFixed(4), `${((rows[1][k] / rows[0][k] - 1) * 100).toFixed(1)}%`);
await p.close();
process.exit(0);
