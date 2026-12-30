// 濁りの動きを数値で確かめる: 注ぐ → 広がる → 0 に戻す → 薄まる、任意の色、非数。使い方: node tools/murk.mjs [scene] [level]
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const [, , scene = 'sand', level = 2] = process.argv, b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage(); setTimeout(async () => { console.log('時間切れ'); await p.close().catch(() => {}); process.exit(2); }, 57000).unref();
p.on('console', (m) => { if (m.type() === 'error') console.log('error', m.text().slice(0, 400)); }); await p.setViewport({ width: 480, height: 320 });
try {
  await p.goto(`http://localhost:5188/shot.html?scene=${scene}&level=${level}`, { waitUntil: 'domcontentloaded' }); await p.waitForFunction('window.ready');
  const read = (n) => p.evaluate((n) => { const W = w.water, R = W.R.ground[0], S = W.R.state[0], a = new Float32Array(R.width * R.height * 4), s = new Float32Array(a.length), h = new Uint16Array(a.length); w.renderer.readRenderTargetPixels(R, 0, 0, R.width, R.height, h); w.renderer.readRenderTargetPixels(S, 0, 0, S.width, S.height, s);
    const f = (v) => { const e = v >> 10 & 31, m = v & 1023; return (v & 32768 ? -1 : 1) * (e === 31 ? NaN : e ? 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24); }; let k = 0, x = 0, y = 0, mx = 0, bad = 0, off = 0, on = 0, kf = 0, kn = 0; for (let i = 0; i < a.length; i += 4) { const P = f(h[i + 2]), Q = f(h[i + 3]); if (!Number.isFinite(P + Q) || P < 0 || Q < 0) bad++; if (s[i] < 0.005) continue; k++; x += P; y += Q; mx = Math.max(mx, P, Q); if (i / 4 % R.width < R.width * 0.15) { off += Q; kf++; } else { on += Q; kn++; } }
    return n + ' プランクトン' + (x / k * 100).toFixed(0) + 'mg/m³ 河川水' + (y / k * 100).toFixed(0) + 'mg/L(沖' + (off / kf * 100).toFixed(0) + ' 岸側' + (on / kn * 100).toFixed(0) + ') 最大' + mx.toFixed(2) + ' 不正' + bad + ' 計算' + W.shared.uTurb.value; }, n);
  const go = (t) => p.evaluate((t) => { w.advance(t); w.draw(); }, t);
  await go(1.5); console.log(await read('澄んだ水 ')); await p.evaluate(() => { w.setAttribute('river', '0.5'); w.setAttribute('plankton', '0.4'); w.setAttribute('plankton-color', 'red'); });
  for (const t of [0.5, 1.5, 3]) { await go(t); console.log(await read('注いで+' + t + '秒')); }
  console.log(await p.evaluate(() => { w.setAttribute('river-color', '#3366aa'); const r = w.water.turbidity.river, bad = (w.setAttribute('plankton-color', 'zzz'), w.water.turbidity.plankton.name); return '任意の色 #3366aa → 見本 ' + r.swatch + ' / 不明な名前 → ' + bad; }));
  await p.evaluate(() => { w.removeAttribute('river'); w.removeAttribute('plankton'); }); for (const t of [3, 4]) { await go(t); console.log(await read('止めて+' + t + '秒')); }
  await p.evaluate(() => w.water.reset()); await go(0.3); console.log(await read('最初から '));
} finally { await p.close(); b.disconnect(); }
