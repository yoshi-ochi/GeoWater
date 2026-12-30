// 取り残された泡の減り方(取り残された瞬間を1とした量の曲線): node tools/stayfade.mjs sand|rock 段階 [開始秒 patch|net]
// 1.5秒は波を進めて取り残させ、その後は水を止めて泡だけを進める。水がまた来た場所は、来るまでの分だけ数える
import puppeteer from 'puppeteer-core'; import fs from 'node:fs'; const [, , sc = 'sand', lv = 2, t0 = 5.4, st = 'patch'] = process.argv;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }), p = await b.newPage(); setTimeout(async () => { console.log('時間切れ'); await p.close().catch(() => {}); process.exit(2); }, 57000).unref(); p.setDefaultTimeout(56000); p.on('pageerror', (e) => console.log('ERR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 600)); });
try { await p.setViewport({ width: 320, height: 200 }); await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&quality=medium&settle=${st}`); await p.waitForFunction('window.ready');
  const r = await p.evaluate((t0) => {
    const W = w.water, r = W.renderer, D = 1 / 15, w_ = W.R.map.width, h_ = W.R.map.height, a = new Uint8Array(w_ * h_ * 4), rd = () => r.readRenderTargetPixels(W.R.map, 0, 0, w_, h_, a); w.advance(t0); const K = 110, N = Math.ceil(w_ * h_ / 9), born = new Int16Array(N).fill(-1), g = new Float32Array(N), A = new Float64Array(K), B = new Float64Array(K), CA = new Float64Array(K), CB = new Float64Array(K), wet = new Uint8Array(N); let n = 0;
    for (let k = 0; k < K; k++) { if (k < 22) w.advance(D); else { W.time += D; W.frame++; W._lay(); } rd(); for (let i = 0; i < N; i++) { const q = i * 36, v = a[q + 1], s = a[q + 3] > 235; if (!s) { if (a[q + 3] < 128) wet[i] = 1; born[i] = -1; continue; } if (born[i] < 0) { if (wet[i] && v > 60) { born[i] = k; g[i] = v; n++; } wet[i] = 0; continue; } const e = k - born[i] - 1; A[e] += g[i]; B[e] += v; CA[e] += g[i] > 50; CB[e] += v > 50; g[i] = v; } }
    let s = 1, c = 1; const S = [1], C = [1]; for (let e = 0; e < K - 1; e++) { if (A[e] < 50) break; s *= B[e] / A[e]; c *= CA[e] ? CB[e] / CA[e] : 0; S.push(s); C.push(c); } return { n, S, C, D }; }, +t0);
  const at = (a, v) => { const i = a.findIndex((x) => x < v); return i < 0 ? '-' : (i * r.D).toFixed(2); }; console.log(sc, lv, st, '数えた点', r.n);
  for (const [k, a] of [['量', r.S], ['広さ', r.C]]) console.log(k, '0.2秒ごと(%)', a.filter((_, i) => i % 3 === 0).map((x) => (x * 100).toFixed(0)).slice(0, 34).join(' '), '| 90/75/50/25/10/3%になる秒', [0.9, 0.75, 0.5, 0.25, 0.1, 0.03].map((v) => at(a, v)).join(' / '));
} finally { await p.close(); b.disconnect(); }
process.exit(0);
