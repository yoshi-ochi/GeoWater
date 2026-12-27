// 砕波の追跡の中身を沿岸方向に並べて表示: node tools/front.mjs scene level breaker 時刻,時刻...
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const [, , scene = 'sand', level = 3, breaker = '', ts = '6'] = process.argv; const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage(); setTimeout(async () => { await p.close().catch(() => {}); process.exit(2); }, 50000).unref();
try {
  await p.goto(`http://localhost:5188/shot.html?scene=${scene}&level=${level}&quality=medium${breaker ? '&breaker=' + breaker : ''}`); await p.waitForFunction('window.ready', { timeout: 40000 }); let now = 0;
  for (const t of ts.split(',').map(Number)) {
    console.log(`t=${t}\n` + await p.evaluate((d) => {
      w.advance(d); const R = w.water.R.front[0], n = R.height, r = w.renderer, o = []; for (const i of [0, 1]) { const a = new Float32Array(n * 4), b = a.slice(); r.readRenderTargetPixels(R, i, 0, 1, n, a, undefined, 0); r.readRenderTargetPixels(R, i, 0, 1, n, b, undefined, 1); const row = (f) => Array.from({ length: 24 }, (_, k) => f(Math.floor((k + 0.5) * n / 24) * 4)).map((s) => String(s).padStart(5)).join(' ');
        o.push(`枠${i} x ${row((k) => a[k].toFixed(2))}`, `    e ${row((k) => b[k].toFixed(1))}`, `    w ${row((k) => b[k + 2].toFixed(1))}`, `    J ${row((k) => b[k + 3].toFixed(3))}`); } return o.join('\n');
    }, t - now)); now = t;
  }
} finally { await p.close(); b.disconnect(); } process.exit(0);
