// 実際の再生を続けながら A と B を交互に切り替え、表示 fps を比べる: node tools/playab.mjs 場所 強さ 視点 "A の JS" "B の JS" [組=5] [秒=4]
// JS の中では W = 水, w = 要素。RES=0.74 で内部解像度を固定。止まらず描き続けたときの速さ(発熱や省電力の影響を含む)が分かる
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , s = 'sand', l = 2, v = 'oblique', A = 'W.setTween(false)', B = 'W.setTween(true)', n = 5, sec = 4] = process.argv,
  E = process.env,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 110) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
await p.goto(
  `http://localhost:5188/index.html?scene=${s}&level=${l}&view=${v}&floats=none&renderer=${E.REN || 'webgpu'}&${E.Q || ''}`,
);
await p.waitForFunction('window.geoWater?.water?.started', { timeout: 60000 });
const r = await p.evaluate(
  async (A, B, n, sec, res) => {
    const w = geoWater,
      W = w.water,
      f = [A, B].map((c) => new Function('W', 'w', c)),
      o = [[], []],
      wait = (t) => new Promise((r) => setTimeout(r, t));
    w.setAttribute('fixed', '');
    W.resolution = res;
    await wait(8000); // 読み込み直後は、残りの準備で遅い
    for (let i = 0; i < n * 2; i++) {
      const k = (i ^ (i >> 1)) & 1; // A B B A …
      f[k](W, w);
      await wait(700);
      let c = 0,
        last;
      const t0 = performance.now();
      await new Promise((r) => {
        const g = (t) => {
          c++;
          last = t;
          performance.now() - t0 < sec * 1000 ? requestAnimationFrame(g) : r();
        };
        requestAnimationFrame(g);
      });
      o[k].push((c / (performance.now() - t0)) * 1000);
    }
    return { o, size: W._gRT.width + 'x' + W._gRT.height };
  },
  A,
  B,
  +n,
  +sec,
  +(E.RES || 0.74),
);
const mean = (a) => a.reduce((x, y) => x + y) / a.length;
console.log(
  `${s} ${l} ${v} 内部 ${r.size} A ${mean(r.o[0]).toFixed(1)} fps / B ${mean(r.o[1]).toFixed(1)} fps  (A ${r.o[0].map(Math.round)} | B ${r.o[1].map(Math.round)})`,
);
await p.close();
process.exit(0);
