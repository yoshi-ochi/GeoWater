// 自分の地形を渡したときの見え方と数値を確かめる: node tools/terrain.mjs [秒]  → shots/terrain.jpg
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';
import fs from 'node:fs';
const sec = +(process.argv[2] || 3.6),
  W = 560,
  H = 380;
const CASES = [
  ['標準の砂浜', 'sand', 'null', 1],
  ['一定勾配', 'sand', '(x) => 0.12 * (x - 0.2)', 1],
  ['入り江', 'sand', '(x, z) => 0.16 * (x - 0.55 + 0.75 * z * z)', 1],
  ['砂州と島', 'sand', '(x, z) => -0.13 + 0.2 * Math.exp(-(((x - 0.1) / 0.33) ** 2 + (z / 0.38) ** 2))', 1],
  ['標準の岩礁', 'rock', 'null', 1],
  ['岩の段', 'rock', '(x, z) => -0.2 + 0.11 * Math.floor((x + 1) * 1.6 + 0.3 * Math.sin(3 * z))', 1],
  ['岩の段・なめらか', 'rock', '(x, z) => -0.2 + 0.11 * Math.floor((x + 1) * 1.6 + 0.3 * Math.sin(3 * z))', 0],
  [
    '粗い表 5×4',
    'rock',
    '({ width: 5, height: 4, data: [-0.2,-0.15,-0.05,0.08,0.1,-0.2,-0.2,0.06,-0.05,0.1,-0.2,-0.1,-0.12,0,0.12,-0.2,-0.15,-0.05,0.08,0.1] })',
    1,
  ],
];
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null });
const p = await b.newPage(),
  tiles = [];
p.on('console', (m) => ['error', 'warn', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 400)));
p.on('pageerror', (e) => console.log('ERR', e.message));
let bad = 0;
try {
  await p.setViewport({ width: W, height: H });
  await p.goto('http://localhost:5188/shot.html?scene=sand&level=2&quality=medium', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.ready');
  for (const [name, scene, src, detail] of CASES) {
    const r = await p.evaluate(
      (scene, src, detail, sec) => {
        const T = w.water;
        T.setTerrain(null);
        T.setScene(scene);
        const t0 = performance.now();
        T.setTerrain((0, eval)('(' + src + ')'), { detail });
        const ms = performance.now() - t0;
        w.advance(sec);
        const R = T.R.state[0],
          f = new Float32Array(R.width * R.height * 4);
        w.renderer.readRenderTargetPixels(R, 0, 0, R.width, R.height, f);
        let nan = 0,
          wet = 0,
          lo = 9,
          hi = -9,
          v = 0;
        for (let i = 0; i < f.length; i += 4) {
          if (![0, 1, 2, 3].every((k) => Number.isFinite(f[i + k]))) nan++;
          if (f[i] > 1e-3) {
            wet++;
            v = Math.max(v, Math.hypot(f[i + 1], f[i + 2]) / f[i]);
          }
          lo = Math.min(lo, f[i + 3]);
          hi = Math.max(hi, f[i + 3]);
        }
        const n = (x) => +x.toFixed(3),
          q = T.terrain;
        return {
          非数: nan,
          ぬれた割合: n(wet / (f.length / 4)),
          底: [n(lo), n(hi)],
          最大流速: n(v),
          地形: q && { 勾配: n(q.slope), 汀線: n(q.shore), 端の食い違い: n(q.seam) },
          準備ms: Math.round(ms),
        };
      },
      scene,
      src,
      detail,
      sec,
    );
    bad += r.非数;
    console.log(name, JSON.stringify(r));
    for (const v of ['oblique', 'close']) {
      await p.evaluate((v) => {
        w.setView(v, true);
        w.draw();
      }, v);
      const png = Buffer.from((await p.evaluate(() => w.canvas.toDataURL('image/png'))).split(',')[1], 'base64');
      tiles.push(
        await sharp({ create: { width: W, height: H, channels: 3, background: '#c6cdc8' } })
          .composite([
            { input: png },
            {
              input: Buffer.from(
                `<svg width="${W}" height="20"><rect width="190" height="19" fill="#223" opacity=".6"/><text x="5" y="14" font-size="13" fill="#eee">${name}</text></svg>`,
              ),
              top: 0,
              left: 0,
            },
          ])
          .png()
          .toBuffer(),
      );
    }
  }
  await sharp({ create: { width: W * 4, height: H * Math.ceil(tiles.length / 4), channels: 3, background: '#223' } })
    .composite(tiles.map((input, i) => ({ input, left: (i % 4) * W, top: Math.floor(i / 4) * H })))
    .jpeg({ quality: 88 })
    .toFile('shots/terrain.jpg');
} finally {
  await p.close();
  b.disconnect();
}
process.exit(bad ? 1 : 0);
