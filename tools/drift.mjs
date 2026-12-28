// 浮かぶ物が水と一緒に動いているかを数値で調べる: node tools/drift.mjs sand|rock 段階 [秒]
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const [, , scene = 'sand', level = 2, sec = 12] = process.argv; const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }); const p = await b.newPage();
setTimeout(async () => { console.log('時間切れ'); await p.close().catch(() => {}); process.exit(2); }, +(process.env.T || 57) * 1000).unref(); p.setDefaultTimeout(0); p.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 600)); });
try {
  await p.setViewport({ width: 320, height: 200 }); await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?scene=${scene}&level=${level}&floats=both`); await p.waitForFunction('window.ready');
  const r = await p.evaluate((sec) => {
    const W = w.water, r = w.renderer, n = 24, D = 3, half = (h) => { const e = (h >> 10) & 31, m = h & 1023; return (h >> 15 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024); };
    const G = [{ n: 0, sv: 0, su: 0, svu: 0, svv: 0, suu: 0, d: 0, still: 0, x: [9, -9], tilt: 0, dy: 0, jump: 0 }, { n: 0, sv: 0, su: 0, svu: 0, svv: 0, suu: 0, d: 0, still: 0, x: [9, -9], tilt: 0, dy: 0, jump: 0 }]; let nan = 0, prev = null; const path = [];
    for (let k = 0; k < sec * 5; k++) {
      for (let i = 0; i < 12; i++) W._step(1 / 60, W.q.sub);
      const F = W._fl.rt[0], A = new Float32Array(n * 4), B = new Float32Array(n * 4), C = new Float32Array(n * 4); r.readRenderTargetPixels(F, 0, 0, n, 1, A, undefined, 0); r.readRenderTargetPixels(F, 0, 0, n, 1, B, undefined, 1); r.readRenderTargetPixels(F, 0, 0, n, 1, C, undefined, 2);
      const K = W.R.foam[0], S = W.R.state[0], k4 = new Uint16Array(K.width * K.height * 4), s4 = new Float32Array(S.width * S.height * 4); r.readRenderTargetPixels(K, 0, 0, K.width, K.height, k4, undefined, 2); r.readRenderTargetPixels(S, 0, 0, S.width, S.height, s4);
      for (let i = 0; i < n; i++) { const g = G[i < D ? 0 : 1], x = A[i * 4], y = A[i * 4 + 1], z = A[i * 4 + 2]; for (let q = 0; q < 4; q++) if (![A, B, C].every((a) => Number.isFinite(a[i * 4 + q]))) nan++;
        const at = (R) => (Math.min(R.height - 1, Math.floor((z + 1) / 2 * R.height)) * R.width + Math.min(R.width - 1, Math.floor((x + 1.25) / 2.25 * R.width))) * 4; const a = at(K), s = at(S), h = s4[s]; g.x[0] = Math.min(g.x[0], x); g.x[1] = Math.max(g.x[1], x); g.tilt = Math.max(g.tilt, Math.atan(Math.hypot(C[i * 4], C[i * 4 + 1])) * 57.3);
        if (prev) g.jump = Math.max(g.jump, Math.hypot(x - prev[i * 4], z - prev[i * 4 + 2]) / 0.2);
        if (h < (i < D ? 0.016 : 0.003)) { g.still++; continue; } g.dy += Math.abs(y - h - s4[s + 3]); g.n++; const pairs = [[B[i * 4], half(k4[a + 2])], [B[i * 4 + 2], half(k4[a + 3])]]; for (const [v, u] of pairs) { g.svu += v * u; g.svv += v * v; g.suu += u * u; g.d += Math.abs(v - u); } }
      prev = A; path.push([0, 1, 2].map((i) => A[i * 4].toFixed(2)).join('/'));
    }
    return { nan, g: G.map((g, i) => ({ 物: i ? '落ち葉' : 'アヒル', 浮いていた割合: +(g.n / (g.n + g.still)).toFixed(2), 水との相関: +(g.svu / Math.sqrt(g.svv * g.suu)).toFixed(3), 速さの比: +(g.svu / g.suu).toFixed(2), 平均のずれ_cm毎秒: +(g.d / g.n / 2 * 100).toFixed(1), 水面とのずれ_mm: +(g.dy / g.n * 1000).toFixed(1), x範囲: g.x.map((v) => +v.toFixed(2)), 最大傾き: +g.tilt.toFixed(0), 最大速さ: +g.jump.toFixed(2) })), path: path.filter((_, i) => i % 3 === 0).join('  ') };
  }, +sec);
  console.log(scene, level, '非数', r.nan); for (const g of r.g) console.log(JSON.stringify(g)); console.log('アヒルのx', r.path); process.exitCode = r.nan ? 1 : 0;
} finally { await p.close(); b.disconnect(); } process.exit();
