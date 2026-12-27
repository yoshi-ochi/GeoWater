// 処理ごとの GPU 時間: node tools/passes.mjs scene level quality w h
import puppeteer from 'puppeteer-core'; import fs from 'node:fs'; const [, , sc = 'rock', lv = 3, ql = 'medium', W = 1440, H = 900] = process.argv;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage(); setTimeout(() => process.exit(2), 55000).unref(); await p.setViewport({ width: +W, height: +H });
try { await p.goto(`http://localhost:5188/shot.html?scene=${sc}&level=${lv}&quality=${ql}&${process.argv[7] || ''}`); await p.waitForFunction('window.ready');
  console.log(sc, await p.evaluate(async () => { w.advance(4.8); w.setView('shore', true); const gl = w.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), W = w.water, qs = [], tot = {}; let on = false;
    const wrap = (o, k, nm) => { const f = o[k].bind(o); o[k] = (...a) => { if (on) return f(...a); on = true; const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); f(...a); gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push([nm(a), q]); on = false; }; };
    wrap(W, '_run', (a) => a[0]); wrap(W, '_points', (a) => a[0].name); const rr = w.renderer.render.bind(w.renderer); w.renderer.render = (s, c) => { if (on) return rr(s, c); on = true; const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); rr(s, c); gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(['three:' + (s.children[0]?.material?.name || s.children[0]?.type || s.type), q]); on = false; };
    const inner = location.search.includes('inner'); if (inner) { w.renderer.render = rr; }  const N = 16; for (let i = 0; i < N; i++) { W._step(1 / 60, W.q.sub); W._compose(); w.draw(); if (i % 4 === 3) await new Promise((r) => setTimeout(r, 30)); } gl.flush();
    for (const [n, q] of qs) { while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 4)); tot[n] = (tot[n] || 0) + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 / N; }
    return Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v.toFixed(2)).join('\n'); }));
} finally { await p.close(); b.disconnect(); }
