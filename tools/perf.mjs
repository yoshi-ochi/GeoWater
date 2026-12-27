// GPU 時間の実測(EXT_disjoint_timer_query)。node tools/perf.mjs scene level quality [w] [h]
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const [, , scene = 'sand', level = 2, quality = 'medium', W = 1440, H = 960, extra = ''] = process.argv;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage(); setTimeout(async () => { console.log("時間切れ"); await p.close().catch(() => {}); process.exit(2); }, 55000).unref(); await p.setViewport({ width: +W, height: +H });
try { await p.goto(`http://localhost:5188/shot.html?scene=${scene}&level=${level}&quality=${quality}&${extra}`, { waitUntil: 'domcontentloaded' }); await p.waitForFunction('window.ready', { timeout: 60000 });
  console.log(scene, level, quality, `${W}x${H}`, await p.evaluate(async () => {
    const gl = w.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); w.advance(4); w.water.spray.visible = true;
    const time = async (f, n) => { const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); const c0 = performance.now(); for (let i = 0; i < n; i++) f(); const cpu = (performance.now() - c0) / n; gl.endQuery(ext.TIME_ELAPSED_EXT); gl.flush(); while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 4)); return (gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 / n).toFixed(2) + 'ms gpu / ' + cpu.toFixed(2) + 'ms cpu'; };
    if (!ext) return 'no timer ext'; const W = w.water, out = {}; const run = W._run.bind(W);
    out.simAndFoam = await time(() => W._step(1 / 60, W.q.sub), 30); out.compose = await time(() => W._compose(), 30); for (const v of ['oblique', 'shore', 'close']) { w.setView(v, true); out['draw_' + v] = await time(() => w.draw(), 12); }
    return JSON.stringify(out, null, 1); }));
} finally { await p.close(); b.disconnect(); }
