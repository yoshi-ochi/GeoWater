// 使い方: node tools/shot.mjs 出力名 '[{"scene":"sand","level":2,"t":[6,7],"views":["oblique"],"debug":0}]' [幅] [高さ] [列]
import puppeteer from 'puppeteer-core'; import sharp from 'sharp'; import fs from 'node:fs';
const [, , name, spec, W = 640, H = 420, C = 3] = process.argv; const w = +W, h = +H, cols = +C; fs.mkdirSync('shots', { recursive: true });
const ws = fs.existsSync('shots/ws.txt') && fs.readFileSync('shots/ws.txt', 'utf8'); const b = (ws && await puppeteer.connect({ browserWSEndpoint: ws, defaultViewport: null }).catch(() => null)) || await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, userDataDir: process.env.TEMP + '/geowater-chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'] });
const tiles = []; const p = await b.newPage(); setTimeout(async () => { console.log("時間切れ"); await p.close().catch(() => {}); process.exit(2); }, +(process.env.T || 55) * 1000).unref(); p.setDefaultTimeout(+(process.env.T || 55) * 1000); await p.setViewport({ width: w, height: h });
p.on('console', (m) => { if (['error', 'warn', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 1500)); }); p.on('pageerror', (e) => console.log('ERR', e.message));
try {
  for (const s of JSON.parse(spec)) {
    const u = new URLSearchParams({ scene: s.scene, level: s.level, quality: s.quality || 'medium', ...(s.sun ? { 'sun-azimuth': s.sun[0], 'sun-elevation': s.sun[1] } : {}), ...(s.clarity != null ? { clarity: s.clarity } : {}), ...(s.breaker != null ? { breaker: s.breaker } : {}), ...(s.sediment != null ? { sediment: s.sediment } : {}), ...(s.seed ? { seed: s.seed } : {}), ...(s.floats ? { floats: s.floats } : {}), ...(s.foam ? { foam: s.foam } : {}), ...(s.settle ? { settle: s.settle } : {}), ...(s.override ? { override: JSON.stringify(s.override) } : {}) });
    const t0 = Date.now(); await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?` + u, { waitUntil: 'domcontentloaded' }); await p.waitForFunction('window.ready'); let now = 0; await p.evaluate((v) => { w.setView(v, true); w.draw(); }, s.views[0]); // 遠目では砂粒の計算が省かれるので、先に視点を決める
    for (const t of s.t) {
      await p.evaluate((d) => { w.advance(d); const g = w.renderer.getContext(); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); }, t - now); now = t;
      for (const v of s.views) for (const dbg of [].concat(s.debug ?? 0)) {
        await p.evaluate((v, d) => { w.water.setDebug(d); w.setView(v, true); w.draw(); }, v, dbg);
        const png = Buffer.from((await p.evaluate(() => w.canvas.toDataURL('image/png'))).split(',')[1], 'base64');
        const lab = `${s.scene} L${s.level} ${s.breaker || ''} ${s.foam || ''} t${t} ${typeof v === 'string' ? v : 'custom'}`; const bg = await sharp({ create: { width: w, height: h, channels: 3, background: '#c6cdc8' } }).png().toBuffer();
        if (s.stat) console.log('t', t, await p.evaluate(() => { const r = w.renderer, R = w.water.R.white[0], n = R.width, a = new Float32Array(n * n * 4), b = new Float32Array(n * n * 4); r.readRenderTargetPixels(R, 0, 0, n, n, a, undefined, 0); r.readRenderTargetPixels(R, 0, 0, n, n, b, undefined, 1); let k = [0, 0, 0, 0, 0], hi = -9, nan = 0; for (let i = 0; i < a.length; i += 4) { if (!Number.isFinite(a[i])) nan++; if (a[i + 3] > 0) { const q = b[i + 3] | 0; k[q]++; if (q === 1) hi = Math.max(hi, a[i + 1]); } else k[0]++; } return `空き${k[0]} 飛沫${k[1]} 泡${k[2]} 最高${hi.toFixed(2)}m 非数${nan}`; }));
        if (s.front) console.log('t', t, await p.evaluate(() => { const r = w.renderer, R = w.water.R.front[0], n = R.height, a = new Float32Array(8), b = new Float32Array(8); const o = []; for (const y of [0, n / 4 | 0, n / 2 | 0]) { r.readRenderTargetPixels(R, 0, y, 2, 1, a, undefined, 0); r.readRenderTargetPixels(R, 0, y, 2, 1, b, undefined, 1); for (const i of [0, 4]) if (a[i] < 1.5) o.push(`s${i / 4} x${a[i].toFixed(2)} yc${a[i + 1].toFixed(3)} yt${a[i + 2].toFixed(3)} v${a[i + 3].toFixed(2)} e${b[i].toFixed(2)} P${b[i + 1].toFixed(2)} w${b[i + 2].toFixed(2)} J${b[i + 3].toFixed(3)}`); } return o.join(' | '); }));
        tiles.push(await sharp(bg).composite([{ input: png }, { input: Buffer.from(`<svg width="${w}" height="18"><rect width="190" height="17" fill="#223" opacity=".55"/><text x="4" y="13" font-size="12" font-family="Arial" fill="#eee">${lab}</text></svg>`), top: 0, left: 0 }]).png().toBuffer());
      }
    }
    console.log(s.scene, s.level, 'time', Date.now() - t0, 'ms');
  }
  const r = Math.ceil(tiles.length / cols); await sharp({ create: { width: w * cols, height: h * r, channels: 3, background: '#223' } }).composite(tiles.map((input, i) => ({ input, left: (i % cols) * w, top: Math.floor(i / cols) * h }))).jpeg({ quality: 90 }).toFile(`shots/${name}.jpg`);
} finally { await p.close(); if (b.process()) await b.close(); else b.disconnect(); }
