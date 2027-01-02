// 始めた直後・場面の切り替え・停止からの再開で、壊れた絵が一瞬でも出ないか: node tools/flash.mjs [属性]
// 画面に出た絵を1枚ずつ縮めて読み、前後の絵より大きく違う絵(1枚だけの乱れ)を探す。OUT=名前 で怪しい絵の前後を書き出す
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import sharp from 'sharp';
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage(),
  q = process.argv[2] || 'scene=rock&level=2&view=close',
  W = 96,
  H = 60;
setTimeout(async () => (console.log('時間切れ'), await p.close().catch(() => {}), process.exit(2)), 80e3).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.setViewport({ width: 900, height: 560 });
await p.evaluateOnNewDocument(
  (W, H) => {
    window.S = [];
    window.at = '開始';
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true }),
      hook = () => {
        const w = document.querySelector('geo-water');
        if (!w?._raf) return setTimeout(hook, 1);
        const tick = w._tick.bind(w),
          draw = w.renderer.render.bind(w.renderer);
        let drawn = false;
        w.renderer.render = (a, b) => {
          if (a === w.scene3) drawn = true;
          draw(a, b);
        };
        w._tick = (t) => {
          drawn = false;
          tick(t);
          if (!drawn) return; // 停止中は間引いて描く。描いていない回の画面は読めない
          x.fillStyle = '#c4ccc8';
          x.fillRect(0, 0, W, H);
          x.drawImage(w.canvas, 0, 0, W, H);
          S.push([at, w.tween, x.getImageData(0, 0, W, H).data]);
        };
      };
    hook();
  },
  W,
  H,
);
await p.goto(`http://localhost:${process.env.PORT || 5188}/index.html?${q}`);
await p.waitForFunction('S.length > 90', { timeout: 60000 });
for (const [n, js] of [
  ['停止と再開', "w.setAttribute('paused','');setTimeout(()=>w.removeAttribute('paused'),400)"],
  ['補間を切って入れる', "w.setAttribute('tween','off');setTimeout(()=>w.setAttribute('tween','on'),400)"],
  ['やり直し', 'w.water.reset()'],
]) {
  await p.evaluate((n, js) => ((window.at = n), new Function('w', js)(geoWater)), n, js);
  await new Promise((r) => setTimeout(r, 2500));
}
const S = (await p.evaluate(() => S.map(([a, t, d]) => [a, t, btoa(String.fromCharCode(...d))]))).map(([a, t, d]) => [
    a,
    t,
    Buffer.from(d, 'base64'),
  ]),
  diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
let bad = 0;
const by = {};
for (let i = 1; i < S.length - 4; i++) {
  // 直前の絵と4枚先までの絵は近いのに、この絵だけ離れている
  const [a, , d] = S[i],
    near = Math.min(...[1, 2, 3, 4].map((k) => diff(S[i - 1][2], S[i + k][2]))),
    off = diff(d, S[i - 1][2]);
  (by[a] ||= [0, 0, 0])[0]++;
  by[a][1] = Math.max(by[a][1], off - near);
  if (off - near > 6) {
    bad++;
    by[a][2]++;
    if (process.env.OUT && bad < 4)
      await sharp({ create: { width: W * 8, height: H, channels: 3, background: '#fff' } })
        .composite(
          S.slice(Math.max(0, i - 2), i + 6).map(([, , input], k) => ({
            input,
            raw: { width: W, height: H, channels: 4 },
            left: k * W,
            top: 0,
          })),
        )
        .png()
        .toFile(`${process.env.OUT}-${bad}.png`);
  }
}
for (const k in by) console.log(k, `${by[k][0]}枚 1枚だけの乱れの最大 ${by[k][1].toFixed(2)} 乱れた絵 ${by[k][2]}`);
console.log(bad ? `乱れあり ${bad}` : '乱れなし');
await p.close();
process.exit(0);
