// 起動にかかる時間とエラーを見る: node tools/ready.mjs [URL の後ろ]
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage(), t = Date.now(), T = () => ((Date.now() - t) / 1000).toFixed(1); await p.setViewport({ width: 320, height: 220 });
p.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log(T(), m.text().slice(0, 1800))); p.on('pageerror', (e) => console.log(T(), 'ERR', e.message)); p.on('requestfailed', (r) => console.log('failed', r.url()));
await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?${process.argv[2] || ''}`, { waitUntil: 'domcontentloaded' }); console.log(T(), 'loaded');
await p.waitForFunction('window.ready', { timeout: 55000 }).then(() => console.log(T(), 'ready'), () => console.log(T(), 'not ready')); await p.close(); b.disconnect();
