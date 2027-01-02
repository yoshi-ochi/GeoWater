// 水の計算の刻み(1/60秒を何回に分けるか)の余裕を、波の強さと砕け方の全組で調べる: node tools/cfl.mjs 場所 回数 [秒=10] [強さ=1,2,3] [地形の JS]
// CFL 数 = 1刻みで波が進むマス数(縦横の和)。1 を超えると発散しうる。勢い・体積・ぬれは、刻みを変えても同じかを見るため
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , scene, sub = 13, sec = 10, lv = '1,2,3', T = ''] = process.argv,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(() => (console.log('時間切れ'), process.exit(2)), 115000).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto(`http://localhost:5188/shot.html?scene=${scene}&renderer=webgpu`);
await p.waitForFunction('window.ready', { timeout: 60000 });
for (const l of lv.split(','))
  for (const k of (process.env.BR || ',spilling,plunging,collapsing,surging').split(',')) {
    const r = await p.evaluate(
      async (l, k, sub, sec, T) => {
        const W = w.water;
        if (T && !W.terrain) W.setTerrain(new Function('x', 'z', 'return ' + T));
        W.setLevel(l);
        W.setBreaker(k || null);
        W.reset(false);
        W._ready = false;
        let top = 0,
          n = 0,
          bad = 0;
        const a = [0, 0, 0];
        for (let i = 1; i <= sec * 60; i++) {
          W._step(1 / 60, sub);
          if (i % 15) continue;
          const t = W.R.state[0],
            d = await w.renderer.read(t);
          n++;
          for (let j = 0; j < d.length; j += 4) {
            const h = d[j];
            if (!(h >= 0 && h < 5)) bad++;
            if (!(h > 1e-3)) continue;
            const u = Math.abs(d[j + 1] / h),
              v = Math.abs(d[j + 2] / h);
            top = Math.max(top, u + v + 2 * Math.sqrt(9.81 * h));
            a[0] += h;
            a[1] += (u * u + v * v) * h;
            a[2]++;
          }
        }
        return [((top / 60 / sub) * W.R.state[0].height) / 2, bad, ...a.map((x) => x / n)];
      },
      +l,
      k,
      +sub,
      +sec,
      T,
    );
    console.log(
      scene,
      l,
      (k || '標準').padEnd(10),
      'CFL',
      r[0].toFixed(2),
      '異常',
      r[1],
      '体積',
      r[2].toFixed(0),
      '勢い',
      r[3].toFixed(0),
      'ぬれ',
      r[4].toFixed(0),
    );
  }
await p.close();
process.exit(0);
