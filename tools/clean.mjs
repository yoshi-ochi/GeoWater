// 途中で止まった撮影ページをテスト用 Chrome から閉じる
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
setTimeout(() => { console.log('時間切れ'); process.exit(2); }, 20000).unref();
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null, targetFilter: () => true });
const s = await b.target().createCDPSession(); const { targetInfos } = await s.send('Target.getTargets');
for (const t of targetInfos) if (t.type === 'page') { const mine = /localhost:51\d\d\/(shot|index|blank)|127\.0\.0\.1:5199\//.test(t.url); console.log(mine ? '閉じる' : '残す', t.url.slice(0, 90)); if (mine) await s.send('Target.closeTarget', { targetId: t.targetId }); }
b.disconnect();
