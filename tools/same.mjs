// 2つの版が同じ絵になるか: node tools/same.mjs 場所 強さ 秒,秒 視点,視点 [ポートA] [ポートB]。同じ乱数で進めるので、計算が同じなら差は 0
// N=2 ならポートBの側だけ2コマずつまとめて進める。OUT=名前 で絵と差を書き出す(名前-A-秒-視点.png など)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const [, , sc = 'sand', lv = 2, ts = '3', v = 'oblique', A = 5190, B = 5188] = process.argv,
  T = ts.split(',').map(Number),
  VS = v.split(','),
  W = 800,
  H = 500;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null });
const pages = [];
setTimeout(
  async () => {
    console.log('時間切れ');
    for (const p of pages) await p.close().catch(() => {});
    process.exit(2);
  },
  +(process.env.T || 110) * 1000,
).unref();
const shoot = async (port, N) => {
  const p = await b.newPage(),
    out = [];
  pages.push(p);
  p.on('pageerror', (e) => console.log('ERR', e.message));
  p.on('console', (m) => m.type() === 'error' && console.log(port, m.text().slice(0, 600)));
  await p.setViewport({ width: W, height: H });
  await p.goto(`http://localhost:${port}/shot.html?scene=${sc}&level=${lv}&${process.env.Q || ''}`);
  await p.waitForFunction('window.ready', { timeout: 100000 });
  let last = 0;
  for (const t of T)
    for (const v of VS) {
      const s = await p.evaluate(
        (t, v, N) => {
          const g = w.renderer.getContext(),
            a = new Uint8Array(4),
            W = w.water;
          for (let i = 0; i < Math.round((t * 60) / N); i++) {
            for (let k = 1; k <= N; k++) W._step(1 / 60, W.q.sub, k < N ? 0 : N / 60);
            if (N > 1 || i % 2) W._lay();
            if (i % 15 === 14) g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, a);
          }
          W._compose();
          w.setView(v, true);
          w.draw();
          const X = g.drawingBufferWidth,
            Y = g.drawingBufferHeight,
            q = new Uint8Array(X * Y * 4);
          g.readPixels(0, 0, X, Y, g.RGBA, g.UNSIGNED_BYTE, q);
          let s = '';
          for (let i = 0; i < q.length; i += 8192) s += String.fromCharCode(...q.subarray(i, i + 8192));
          return [X, Y, btoa(s)];
        },
        t - last,
        v,
        N,
      );
      last = t;
      out.push([s[0], s[1], Buffer.from(s[2], 'base64')]);
    }
  await p.close();
  return out;
};
const a = await shoot(A, 1),
  c = await shoot(B, +(process.env.N || 1));
for (let k = 0; k < a.length; k++) {
  const nt = T[Math.floor(k / VS.length)],
    nv = VS[k % VS.length];
  const [X, Y, P] = a[k],
    Q = c[k][2],
    n = P.length,
    D = Buffer.alloc(n, 255);
  let m = 0,
    s = 0,
    d8 = 0,
    ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(P[i] - Q[i]);
    m = Math.max(m, d);
    s += d;
    d8 += d > 8;
    ma += P[i];
    mb += Q[i];
    if (i % 4 < 3) D[i] = Math.min(255, d * 4);
  }
  console.log(
    `${sc} ${lv} ${nt}秒 ${nv} 最大 ${m} 平均 ${(s / n).toFixed(4)} 8超 ${((d8 / n) * 100).toFixed(2)}% 明るさ ${(ma / n).toFixed(2)} → ${(mb / n).toFixed(2)}`,
  );
  if (process.env.OUT)
    for (const [nm, x] of [
      ['A', P],
      ['B', Q],
      ['D', D],
    ])
      execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgba',
          '-s',
          `${X}x${Y}`,
          '-i',
          '-',
          '-vf',
          'vflip',
          '-pix_fmt',
          'rgb24',
          `${process.env.OUT}-${nm}-${nt}-${nv}.png`,
        ],
        { input: x },
      );
}
b.disconnect();
process.exit(0);
