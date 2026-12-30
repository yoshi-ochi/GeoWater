// 純白・純黒の画素と、計算の発散がないかを調べる: node tools/check.mjs sand|rock [秒]
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const [, , scene = 'sand', sec = 24] = process.argv; const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage();
setTimeout(async () => { console.log('時間切れ'); await p.close().catch(() => {}); process.exit(2); }, +(process.env.T || 100) * 1000).unref(); p.setDefaultTimeout(0);
p.on('pageerror', (e) => console.log('ERR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 300)); }); let bad = 0;
try {
  await p.setViewport({ width: 640, height: 400 }); await p.goto(`http://localhost:5188/shot.html?scene=${scene}&level=1&quality=medium${process.env.Q || ""}&floats=${process.env.FLOATS || "both"}`); await p.waitForFunction('window.ready');
  for (const level of (process.env.LEVELS || '1,2,3').split(',').map(Number)) {
    const r = await p.evaluate(async (level, sec) => {
      w.water.setLevel(level); w.water.reset(); let white = 0, black = 0, n = 0, lo = 255, hi = 0, nan = 0, hmax = 0; const R = w.renderer, g = R.getContext();
      for (let k = 1; k <= 4; k++) {
        w.advance(sec / 4); const rt = w.water.R.state[0]; const f = new Float32Array(rt.width * rt.height * 4); R.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, f);
        for (let i = 0; i < f.length; i++) { if (!Number.isFinite(f[i])) nan++; else if (i % 4 === 0) hmax = Math.max(hmax, f[i]); }
        for (const [az, el] of [[145, 42], [262, 14], [20, 70]]) { w.water.setSun(az, el); for (const v of ['oblique', 'shore', 'low', 'close', 'section', 'under', 'split']) { w.setView(v, true); w.draw(); const W = w.canvas.width, H = w.canvas.height, px = new Uint8Array(W * H * 4); g.readPixels(0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, px);
          for (let i = 0; i < px.length; i += 4) { if (px[i + 3] < 255) continue; n++; const a = Math.max(px[i], px[i + 1], px[i + 2]), c = Math.min(px[i], px[i + 1], px[i + 2]); if (c === 255) white++; if (a === 0) black++; hi = Math.max(hi, c); lo = Math.min(lo, a); } } }
      }
      return { pixels: n, white, black, 最暗: lo, 最明: hi, 非数: nan, 最大水深cm: +(hmax * 100).toFixed(1) };
    }, level, +sec);
    bad += r.white + r.black + r['非数']; console.log(scene, level, JSON.stringify(r));
  }
} finally { await p.close(); b.disconnect(); } process.exit(bad ? 1 : 0);
