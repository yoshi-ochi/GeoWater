// 1コマの内訳を CPU の発行時間と、終わるまでの時間で測る: node tools/load.mjs sand 2 oblique [PORT=5190]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 2, v = 'oblique'] = process.argv;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null });
const p = await b.newPage();
setTimeout(async () => {
  console.log('時間切れ');
  await p.close().catch(() => {});
  process.exit(2);
}, 85000).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
try {
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?scene=${sc}&level=${lv}`);
  await p.waitForFunction('window.ready', { timeout: 60000 });
  console.log(
    await p.evaluate(async (v) => {
      w.advance(3);
      w.setView(v, true);
      w.draw();
      const W = w.water,
        r = w.renderer,
        g = r.getContext(),
        px = new Uint8Array(4),
        fin = () => {
          g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
          if (g.getError()) throw new Error('readPixels'); // 失敗すると完了を待てず、速く見えてしまう
        },
        h = 1 / 60,
        out = [];
      const run = (nm, f, n = 15) => {
        const c = [],
          t = [];
        for (let i = 0; i < n; i++) {
          fin();
          const a = performance.now();
          f();
          const m = performance.now();
          fin();
          c.push(m - a);
          t.push(performance.now() - a);
        }
        const md = (x) => x.sort((a, b) => a - b)[x.length >> 1].toFixed(1);
        out.push(`${nm}: 発行 ${md(c)} ms / 終わるまで ${md(t)} ms`);
      };
      const all = (n) => {
        for (let k = 1; k <= n; k++) W._step(h, W.q.sub, k < n ? 0 : h * n);
        W._compose();
        w.draw();
      };
      {
        run('1歩', () => W._step(h, W.q.sub));
        run('1歩(気泡と砂なし)', () => W._step(h, W.q.sub, 0));
        run('合成', () => W._compose());
        run('表示', () => w.draw());
        run('1コマ(1歩)', () => all(1));
        run('1コマ(2歩)', () => all(2));
      }
      return out.join('\n');
    }, v),
  );
} finally {
  await p.close();
  b.disconnect();
}
process.exit(0);
