// 開いたままのページで、少しずつ進めて撮る(毎回の組み立て直しを省く)
// node tools/lab.mjs open "scene=rock&level=2" 760 540   → 準備ができるまで待つ(最長55秒。まだなら同じ命令をもう一度)
// node tools/lab.mjs go 1.2                              → 1.2秒進める
// node tools/lab.mjs shot 名前 '["oblique",{"az":1,"pol":1,"d":1,"t":[0,0,0]}]' 2    /    node tools/lab.mjs eval 'JS の式'    /    close
import puppeteer from 'puppeteer-core'; import sharp from 'sharp'; import fs from 'node:fs';
const [, , cmd, a, b, c] = process.argv, t0 = Date.now(), T = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
const br = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null, protocolTimeout: 100000 });
const url = `http://localhost:${process.env.PORT || 5188}/shot.html?lab&`, end = (m, code = 0) => { console.log(T(), m); br.disconnect(); process.exit(code); };
setTimeout(() => end('まだ終わっていない', 3), 100000).unref();
let p = (await br.pages()).find((q) => q.url().includes('shot.html?lab'));
if (cmd === 'close') { await p?.close(); end('closed'); }
if (cmd === 'open') {
  if (!p || p.url() !== url + a) { await p?.close(); p = await br.newPage(); await p.setViewport({ width: +(b || 760), height: +(c || 540) }); await p.evaluateOnNewDocument(() => { window.logs = []; for (const k of ['error', 'warn']) { const f = console[k]; console[k] = (...x) => { logs.push(k + ' ' + x.join(' ').slice(0, 1500)); f(...x); }; } addEventListener('error', (e) => logs.push('ERR ' + e.message)); addEventListener('unhandledrejection', (e) => logs.push('REJ ' + e.reason)); }); await p.goto(url + a, { waitUntil: 'domcontentloaded' }); }
  await p.waitForFunction('window.ready', { timeout: 55000, polling: 500 }).catch(() => {}); const r = await p.evaluate(() => ({ ready: !!window.ready, logs })); end(JSON.stringify(r, null, 1), r.ready ? 0 : 3);
}
if (cmd === 'go') { let n = +a; while (n > 1e-6) { const d = Math.min(0.2, n); await p.evaluate((d) => { w.advance(d); const g = w.renderer.getContext(); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); }, d); n -= d; } end('time ' + (await p.evaluate(() => w.water.time.toFixed(2)))); }
if (cmd === 'eval') end(JSON.stringify(await p.evaluate(a), null, 1));
if (cmd === 'shot') {
  const V = JSON.parse(b), cols = +(c || 2), im = [];
  for (const v of V) { const s = await p.evaluate((v) => { w.setView(v, true); w.draw(); return [w.canvas.toDataURL('image/png'), w.canvas.width, w.canvas.height]; }, v); im.push(s); }
  const [, W, H] = im[0]; await sharp({ create: { width: W * cols, height: H * Math.ceil(im.length / cols), channels: 3, background: '#c6cdc8' } }).composite(im.map(([d], i) => ({ input: Buffer.from(d.split(',')[1], 'base64'), left: (i % cols) * W, top: Math.floor(i / cols) * H }))).jpeg({ quality: 90 }).toFile(`shots/${a}.jpg`);
  end('shots/' + a + '.jpg ' + JSON.stringify(await p.evaluate(() => logs)));
}
