// WebGPU と WebGL2 を同じ乱数で進めて、絵を比べる: node tools/shotgpu.mjs 場所 強さ 秒,秒 視点,視点 [A=webgl] [B=webgpu]
// A, B は renderer の値(webgl / webgpu)。Q=属性, QA/QB=片方だけの属性, N=2 で2コマまとめ, OUT=名前 で絵を書き出す
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import sharp from 'sharp';
const [, , sc = 'sand', lv = 2, ts = '1', vs = 'oblique', A = 'webgl', B = 'webgpu'] = process.argv,
  T = ts.split(',').map(Number),
  V = vs.split(','),
  E = process.env,
  [W, H] = (E.SIZE || '800x500').split('x').map(Number);
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  pages = [];
setTimeout(
  async () => {
    console.log('時間切れ');
    for (const p of pages) await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 110) * 1000,
).unref();
// base = 比較の基準(軽量化を始める前の版を PA=5190 で配る。作り方は docs/review-log.md)
const shoot = async (ren, N, extra, base) => {
  const p = await b.newPage(),
    out = [];
  pages.push(p);
  p.on('pageerror', (e) => console.log(ren, 'ERR', e.message.slice(0, 600)));
  p.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log(ren, m.text().slice(0, 900)));
  await p.setViewport({ width: W, height: H });
  const t0 = Date.now();
  await p.goto(
    `http://localhost:${base ? E.PA || 5190 : E.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=${ren}&${E.Q || ''}&${extra || ''}`,
  );
  await p.waitForFunction('window.ready', { timeout: 90000 });
  const load = Date.now() - t0;
  await p.evaluate((v) => (w.setView(v, true), w.draw()), V[0]); // 視点に応じた準備(泡の地図の大きさなど)を先に済ませる
  let last = 0;
  for (const t of T)
    for (const v of V) {
      const s = await p.evaluate(
        async (t, v, N) => {
          const R = w.renderer,
            g = R.getContext(),
            a = new Uint8Array(4),
            W = w.water;
          if (!g) {
            W.groundAt(0, 0); // 地面の高さは非同期で届く。届く前に撮ると、水中の視点がずれる
            while (!W._gh) await new Promise((f) => setTimeout(f, 10));
          }
          for (let i = 0; i < Math.round((t * 60) / N); i++) {
            for (let k = 1; k <= N; k++) W._step(1 / 60, W.q.sub, k < N ? 0 : N / 60);
            if (N > 1 || i % 2) W._lay();
            if (!g) R.flush();
            if (i % 15 === 14) g ? g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, a) : await R.finish();
          }
          W._compose();
          w.setView(v, true);
          w.draw();
          let X = w.canvas.width,
            Y = w.canvas.height,
            q;
          if (g) {
            q = new Uint8Array(X * Y * 4);
            g.readPixels(0, 0, X, Y, g.RGBA, g.UNSIGNED_BYTE, q);
          } else q = await R.read(null);
          let s = '';
          for (let i = 0; i < q.length; i += 8192) s += String.fromCharCode(...q.subarray(i, i + 8192));
          return [X, Y, btoa(s), w.backend];
        },
        t - last,
        v,
        N,
      );
      last = t;
      out.push([s[0], s[1], Buffer.from(s[2], 'base64')]);
      if (out.length === 1) console.log(`${ren} → ${s[3]} 準備 ${load} ms`);
    }
  await p.close();
  return out;
};
// A が webgl のときは、一度描いた絵を shots/ref に残して使い回す(基準は変わらないので、毎回描き直さない)。FRESH=1 で描き直す
const key = (t, v) =>
    `shots/ref/${[sc, lv, T.slice(0, T.indexOf(t) + 1).join('_'), v, E.NA || 1, W + 'x' + H, E.Q || '', E.QA || ''].join('-').replace(/[^\w.=-]/g, '+')}.gz`,
  all = T.flatMap((t) => V.map((v) => key(t, v)));
let a;
if (A === 'webgl' && !E.FRESH && all.every((f) => fs.existsSync(f)))
  a = all.map((f) => {
    const d = gunzipSync(fs.readFileSync(f));
    return [d.readUInt32LE(0), d.readUInt32LE(4), d.subarray(8)];
  });
else {
  a = await shoot(A, +(E.NA || 1), E.QA, A === 'webgl');
  if (A === 'webgl') {
    fs.mkdirSync('shots/ref', { recursive: true });
    a.forEach(([x, y, d], i) => {
      const h = Buffer.alloc(8);
      h.writeUInt32LE(x, 0);
      h.writeUInt32LE(y, 4);
      fs.writeFileSync(all[i], gzipSync(Buffer.concat([h, d]), { level: 1 }));
    });
  }
}
if (E.REF) process.exit(0); // 基準を作るだけ
const c = await shoot(B, +(E.N || 1), E.QB);
for (let k = 0; k < a.length; k++) {
  const nt = T[Math.floor(k / V.length)],
    nv = V[k % V.length],
    [X, Y, P] = a[k],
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
  // 8画素四方でならしてから比べた差(細かな粒の位置ではなく、見た目の濃さの違い)
  let bs = 0,
    bn = 0;
  for (let y = 0; y + 8 <= Y; y += 8)
    for (let x = 0; x + 8 <= X; x += 8)
      for (let q = 0; q < 3; q++) {
        let e = 0;
        for (let j = 0; j < 8; j++)
          for (let i = 0; i < 8; i++) e += P[((y + j) * X + x + i) * 4 + q] - Q[((y + j) * X + x + i) * 4 + q];
        bs += Math.abs(e / 64);
        bn++;
      }
  console.log(
    `${sc} ${lv} ${nt}秒 ${nv} 最大 ${m} 平均 ${(s / n).toFixed(4)} ならし ${(bs / bn).toFixed(3)} 8超 ${((d8 / n) * 100).toFixed(2)}% 明るさ ${(ma / n).toFixed(2)} → ${(mb / n).toFixed(2)}`,
  );
  if (E.OUT) {
    const im = await Promise.all(
      [P, Q, D].map((x) =>
        sharp(x, { raw: { width: X, height: Y, channels: 4 } })
          .flip()
          .flatten({ background: '#c4ccc8' })
          .png()
          .toBuffer(),
      ),
    );
    await sharp({ create: { width: X * 3, height: Y, channels: 3, background: '#000' } })
      .composite(im.map((input, i) => ({ input, left: i * X, top: 0 })))
      .jpeg({ quality: 88 })
      .toFile(`${E.OUT}-${nt}-${nv}.jpg`);
  }
}
b.disconnect();
process.exit(0);
