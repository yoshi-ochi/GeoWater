// 処理1つずつの実際の重さ(ミリ秒): node tools/costs.mjs 場所 強さ 視点 [測る秒数=40] [名前,名前…]
// 既定では、その処理だけ2回行って増えた時間を見る(後段の仕事量が変わらない)。SKIP=1 で、抜いて縮んだ時間を見る。
// 処理別の時刻計測と違い、切り替えや待ちも含む
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 2, v = 'oblique', rep = 40, only = ''] = process.argv,
  E = process.env,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 75) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 400)));
await p.setViewport({ width: 1440, height: 900 });
await p.goto(`http://localhost:${E.PORT || 5188}/shot.html?scene=${sc}&level=${lv}&renderer=${E.REN || 'webgpu'}&${E.Q || ''}`);
await p.waitForFunction('window.ready', { timeout: 40000 });
const r = await p.evaluate(
  async (v, rep, res, only, dup) => {
    const W = w.water,
      R = w.renderer,
      g = R.getContext(),
      px = new Uint8Array(4),
      sync = async () => (g ? g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px) : await R.finish());
    w.setView(v, true);
    w.pixelRatio = 1.571;
    w.resize();
    W.resolution = res;
    for (let i = 0; i < 150; i++) {
      W._step(1 / 60, W.q.sub);
      if (i % 2) W._lay();
      if (i % 15 === 14) await sync();
    }
    // 材質ごとに描画を抜く
    const name = new Map();
    for (const [k, m] of Object.entries(W.P)) name.set(m, k);
    for (const [k, m] of Object.entries(W)) if (m?.isMaterial) name.set(m, k);
    name.set(W._gMesh.material, 'gbuf');
    name.set(W._cMesh.material, 'caustic');
    name.set(W._vMesh.material, 'foamvol');
    name.set(W.surface.material, 'compose');
    let skip = '';
    const seen = new Map(),
      d0 = R.render.bind(R);
    R.render = (s, c) => {
      const o = s.children[0],
        k = name.get(o?.material);
      if (k && s !== w.scene3) {
        seen.set(k, (seen.get(k) || 0) + 1);
        if (k === skip) {
          if (!dup) return;
          d0(s, c); // 2回描く
        }
      }
      return d0(s, c);
    };
    const f = () => {
      w.orbit.update(1e3);
      W.update(1 / 60, w.camera);
      R.render(w.scene3, w.camera);
    };
    for (let i = 0; i < 4; i++) f();
    await sync();
    const L = only ? only.split(',') : [...seen.keys()],
      t = new Map(L.map((k) => [k, []])),
      run = async (k) => {
        skip = k;
        f();
        await sync();
        const a = performance.now();
        for (let i = 0; i < 3; i++) f();
        await sync();
        return (performance.now() - a) / 3;
      };
    const base = [];
    const end = performance.now() + rep * 1000;
    while (performance.now() < end) {
      let z = await run('');
      for (let i = 0; i < L.length; i += 3) {
        const q = L.slice(i, i + 3),
          x = [];
        for (const k of q) x.push(await run(k));
        const y = await run('');
        q.forEach((k, n) => t.get(k).push((z + ((y - z) * (n + 1)) / (q.length + 1) - x[n]) * (dup ? -1 : 1)));
        base.push(y);
        z = y;
      }
      L.reverse();
    }
    return [base, [...t], [...seen]];
  },
  v,
  +rep,
  +(E.RES || 0.74),
  only,
  !E.SKIP,
);
const md = (a) => [...a].sort((x, y) => x - y)[a.length >> 1],
  B = md(r[0]);
const t = r[1].map(([k, a]) => [k, md(a)]).sort((a, c) => c[1] - a[1]);
console.log(`${sc} ${lv} ${v} 1コマ ${B.toFixed(1)} ms, 処理の合計 ${t.reduce((a, x) => a + x[1], 0).toFixed(1)}`);
console.log(t.map(([k, x]) => `${k} ${x.toFixed(2)}`).join(', '));
await p.close();
process.exit(0);
