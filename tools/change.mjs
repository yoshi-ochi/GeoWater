// 動かしながら設定を次々に変え、エラーと引っかかり(長いコマ)を調べる: node tools/change.mjs [renderer=webgpu] [tween=auto]
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , ren = 'webgpu', tween = 'auto'] = process.argv,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
let n = 0;
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(process.env.T || 110) * 1000,
).unref();
p.on('pageerror', (e) => (n++, console.log('ERR', e.message.slice(0, 500))));
p.on('console', (m) => m.type() === 'error' && n++ < 8 && console.log(m.text().slice(0, 500)));
await p.setViewport({ width: 900, height: 560 });
await p.goto(`http://localhost:5188/index.html?scene=sand&level=2&floats=none&renderer=${ren}&tween=${tween}`);
await p.waitForFunction('window.geoWater?.water?.started', { timeout: 90000 });
await new Promise((r) => setTimeout(r, +(process.env.WAIT || 16) * 1000));
for (const [name, js] of [
  ['そのまま', ''],
  ['岩礁へ', "w.setAttribute('scene','rock')"],
  ['砂浜へ', "w.setAttribute('scene','sand')"],
  ['波 大', "w.setAttribute('level','3')"],
  ['接写', "w.setView('close')"],
  ['水中', "w.setView('under')"],
  ['水面をまたぐ', "w.setView('split')"],
  ['断面', "w.setView('section')"],
  ['巻き波', "w.setAttribute('breaker','plunging')"],
  ['浮く物', "w.setAttribute('floats','both')"],
  ['濁り', "w.setAttribute('plankton','0.6');w.setAttribute('river','0.5')"],
  ['濁りなし', "w.setAttribute('plankton','0');w.setAttribute('river','0')"],
  ['太陽', "w.setAttribute('sun-elevation','20')"],
  ['網目', "w.setAttribute('mesh','split')"],
  ['網目なし', "w.removeAttribute('mesh')"],
  ['地形', 'W.setTerrain((x,z)=>0.15*(x-0.3+0.4*z*z))'],
  ['標準の地形', 'W.setTerrain(null)'],
  ['小さい画面', "w.style.width='360px';w.style.height='640px'"],
  ['元の画面', "w.style.width='';w.style.height=''"],
  ['停止', "w.setAttribute('paused','')"],
  ['再開', "w.removeAttribute('paused')"],
  ['やり直し', 'W.reset()'],
  ['岩礁 接写', "w.setAttribute('scene','rock');w.setView('close')"],
]) {
  const r = await p.evaluate(async (js) => {
    const w = geoWater,
      W = w.water,
      d = [];
    let last = performance.now();
    new Function('w', 'W', js)(w, W);
    await new Promise((r) => {
      let wait = last;
      const f = () => {
        const t = performance.now();
        d.push(t - last);
        last = t;
        if (w._busy) wait = t; // 用意が済んで切り替わってから 2.2 秒
        t - wait < 2200 ? requestAnimationFrame(f) : r();
      };
      requestAnimationFrame(f);
    });
    await w.renderer.finish?.();
    // 画面のどれだけに絵があるか
    const c = document.createElement('canvas');
    c.width = 90;
    c.height = 56;
    const g = c.getContext('2d');
    w.renderer.render(w.scene3, w.camera);
    g.drawImage(w.canvas, 0, 0, 90, 56);
    const q = g.getImageData(0, 0, 90, 56).data;
    let a = 0,
      l = 0;
    for (let i = 0; i < q.length; i += 4)
      if (q[i + 3] > 200) {
        a++;
        l += q[i] + q[i + 1] + q[i + 2];
      }
    return {
      最長: Math.round(Math.max(...d)),
      絵: Math.round((a / 5040) * 100) + '%',
      明: Math.round(l / 3 / Math.max(a, 1)),
      段: w.tween + '/' + w.scale,
    };
  }, js);
  console.log(name, JSON.stringify(r));
}
if (process.env.OUT) await p.screenshot({ path: process.env.OUT });
await p.close();
console.log(n ? `エラー ${n} 件` : 'エラーなし');
process.exit(n ? 1 : 0);
