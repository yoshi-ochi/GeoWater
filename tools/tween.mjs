// 間のコマを補う方式(src/tween.js)の確認: node tools/tween.mjs 場所 強さ 秒 視点 [renderer=webgpu]
// 前の絵・補った絵・今の絵を続けて描き、補った絵が2枚の中間になっているかを見る。OUT=名前 で絵を書き出す(左から 前, 補った絵, 今, 補った絵と単純平均の差×4)
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import sharp from 'sharp';
const [, , sc = 'sand', lv = 2, sec = '4', vs = 'oblique', ren = 'webgpu'] = process.argv,
  E = process.env,
  [W, H] = (E.SIZE || '800x500').split('x').map(Number),
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 100) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 600)));
p.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log(m.text().slice(0, 900)));
await p.setViewport({ width: W, height: H });
await p.goto(`http://localhost:${E.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=${ren}&${E.Q || ''}`);
await p.waitForFunction('window.ready', { timeout: 90000 });
for (const v of vs.split(',')) {
  const s = await p.evaluate(
    async (t, v, pan) => {
      const R = w.renderer,
        W = w.water,
        g = R.getContext(),
        C = w.camera,
        grab = async () => {
          const X = w.canvas.width,
            Y = w.canvas.height;
          let q;
          if (g) {
            q = new Uint8Array(X * Y * 4);
            g.readPixels(0, 0, X, Y, g.RGBA, g.UNSIGNED_BYTE, q);
          } else q = await R.read(null);
          let s = '';
          for (let i = 0; i < q.length; i += 8192) s += String.fromCharCode(...q.subarray(i, i + 8192));
          return [X, Y, btoa(s)];
        },
        wait = async () => (g ? g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)) : R.finish());
      W.setTween(false);
      W.groundAt(0, 0);
      while (!W._gh) await new Promise((f) => setTimeout(f, 10));
      w.setView(v, true);
      w.draw();
      for (let i = 0; W.time < t; i++) {
        W._step(1 / 60, W.q.sub, 0);
        W._step(1 / 60, W.q.sub, 1 / 30);
        W._lay();
        if (i % 8 === 7) await wait();
      }
      W._compose();
      W.setTween(true);
      const o = [],
        at = [];
      for (let i = 0; i < 11; i++) {
        if (pan) C.position.applyAxisAngle(C.up, (pan * Math.PI) / 180);
        if (pan) C.lookAt(0, 0, 0);
        W.update(1 / 60, C);
        at.push(+W._tween.at.toFixed(2));
        R.render(w.scene3, C);
        if (i > 7) o.push(await grab());
      }
      return { o, at, t: W.time };
    },
    +sec,
    v,
    +(E.PAN || 0),
  );
  const im = s.o.map(([x, y, d]) => Buffer.from(d, 'base64')),
    [X, Y] = s.o[0],
    n = im[0].length,
    D = Buffer.alloc(n, 255),
    dif = (a, c) => {
      let e = 0;
      for (let i = 0; i < n; i++) e += Math.abs(a[i] - c[i]);
      return (e / n).toFixed(3);
    },
    sharpness = (a) => {
      let e = 0;
      for (let y = 0; y < Y - 1; y++)
        for (let x = 0; x < X - 1; x++) {
          const i = (y * X + x) * 4 + 1;
          e += Math.abs(a[i] - a[i + 4]) + Math.abs(a[i] - a[i + X * 4]);
        }
      return (e / (X * Y)).toFixed(3);
    };
  const avg = Buffer.alloc(n, 255);
  for (let i = 0; i < n; i++) {
    avg[i] = (im[0][i] + im[2][i]) / 2;
    if (i % 4 < 3) D[i] = Math.min(255, Math.abs(im[1][i] - avg[i]) * 4);
  }
  console.log(
    `${sc} ${lv} ${v} 時刻 ${s.at.slice(-3)} | 続く2枚の差 ${dif(im[0], im[1])}, ${dif(im[1], im[2])} 1つ飛ばし ${dif(im[0], im[2])} | 細かさ ${im.map(sharpness)} 単純平均なら ${sharpness(avg)}`,
  );
  if (E.OUT) {
    const pg = await Promise.all(
      [...im, D].map((x) =>
        sharp(x, { raw: { width: X, height: Y, channels: 4 } })
          .flip()
          .flatten({ background: '#c4ccc8' })
          .png()
          .toBuffer(),
      ),
    );
    await sharp({ create: { width: X * 2, height: Y * 2, channels: 3, background: '#000' } })
      .composite(pg.map((input, i) => ({ input, left: (i % 2) * X, top: (i >> 1) * Y })))
      .jpeg({ quality: 90 })
      .toFile(`${E.OUT}-${v}.jpg`);
  }
}
await p.close();
process.exit(0);
