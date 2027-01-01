// 気泡と砂粒を2コマまとめて進めても、量と明るさが偏らないか: node tools/merge.mjs 場所 強さ 秒。1歩ずつと2歩まとめを同じ条件で進め、時間平均を比べる
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , sc = 'sand', lv = 2, T = 12] = process.argv;
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null });
const p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(process.env.T || 110) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
p.on('console', (m) => m.type() === 'error' && console.log(m.text().slice(0, 600)));
const run = async (N, seed = 0) => {
  await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?scene=${sc}&level=${lv}`);
  await p.waitForFunction('window.ready', { timeout: 60000 });
  return p.evaluate(
    async (N, T, seed, only) => {
      w.water.frame += seed;
      if (seed) w.water.opts.sediment *= 0.98;
      // ONLY=air か sand なら、片方だけを2歩まとめにする
      if (only && N > 1) {
        const q = w.water,
          run = q._run.bind(q),
          M = only === 'air' ? { vortSim: 'vort', plumeSim: 'plume', airSim: 'air' } : { grain: 'grain' };
        q._run = (n, t, u) => {
          if (!M[n]) return run(n, t, u);
          if (!q._last) return void q.R[M[n]].reverse();
          return run(n, t, { ...u, uDt: N / 60 });
        };
      }
      const W = w.water,
        r = w.renderer,
        R = W.R,
        half = (h) => {
          const e = (h >> 10) & 31,
            f = h & 1023;
          return (h >> 15 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : (2 ** -14 * f) / 1024);
        },
        rd = (t, i, y0, y1) => {
          const H = t.textures[i].type === 1016,
            a = new (H ? Uint16Array : t.textures[i].type === 1009 ? Uint8Array : Float32Array)(t.width * (y1 - y0) * 4);
          r.readRenderTargetPixels(t, 0, y0, t.width, y1 - y0, a, undefined, i);
          return H ? Float32Array.from(a, half) : a;
        },
        mean = (a, c, f = (x) => x) => {
          let s = 0;
          for (let i = c; i < a.length; i += 4) s += f(a[i]);
          return (s * 4) / a.length;
        },
        out = {},
        add = (k, v) => (out[k] = (out[k] || 0) + v);
      let n = 0;
      for (let i = 1; i <= (T * 60) / N; i++) {
        for (let k = 1; k <= N; k++) {
          W._last = k === N;
          W._step(1 / 60, W.q.sub, only ? 1 / 60 : k < N ? 0 : N / 60);
        }
        if (N > 1 || i % 2 === 0) W._lay();
        if ((i * N) % 30) continue;
        if (i * N < 90) continue;
        n++;
        const st = rd(R.state[0], 0, 0, R.state[0].height),
          F = rd(R.foam[0], 0, 0, R.foam[0].height),
          V = rd(R.foam[0], 3, 0, R.foam[0].height),
          L = rd(R.lace[0], 0, 0, R.lace[0].height),
          S = rd(R.sed[0], 0, 0, R.sed[0].height),
          P = rd(R.white[0], 0, 0, R.white[0].height),
          Q = rd(R.white[0], 1, 0, R.white[0].height),
          A = rd(R.air[0], 0, 0, R.air[0].height),
          M = rd(R.map, 0, 0, R.map.height),
          X = rd(R.rip[0], 0, 0, R.rip[0].height),
          B = rd(R.plume[0], 0, 0, R.plume[0].height),
          G = rd(R.grain[0], 0, 0, R.grain[0].height);
        add('水の深さ', mean(st, 0) * 1e3);
        add('泡立ち', mean(F, 0));
        add('厚い泡mm', mean(V, 0) * 1e3);
        add('泡の網', mean(L, 0));
        add('水中の空気', mean(L, 1) + mean(L, 2));
        add('縦の気泡', mean(B, 0) + mean(B, 1));
        add('表面の白', mean(M, 1) / 255);
        add('浮いた砂', mean(S, 0) + mean(S, 1) + mean(S, 2));
        add('波紋', mean(X, 0, Math.abs) * 1e3);
        let sp = 0,
          fo = 0;
        for (let k = 0; k < P.length; k += 4) if (P[k + 3] > 0) Math.floor(Q[k + 3]) === 1 ? sp++ : fo++;
        add('飛沫の粒', sp);
        add('泡の粒', fo);
        add('気泡の粒', mean(A, 3, (x) => +(x > 0)) * 1e3);
        add('砂の粒', mean(G, 3, (x) => +(x > 0)) * 1e3);
      }
      for (const k in out) out[k] /= n;
      return out;
    },
    N,
    +T,
    seed,
    process.env.ONLY,
  );
};
await p.setViewport({ width: 320, height: 200 });
const a = await run(1),
  c = process.env.SEED ? await run(1, 1000) : await run(2); // SEED=1 なら、乱数と砂の巻き上がり(2%)だけ変えた1歩ずつどうしを比べて揺れの大きさを見る
console.log(sc, lv, `${T}秒 1歩ずつ → 2歩まとめ`);
for (const k in a)
  console.log(`  ${k}: ${a[k].toPrecision(4)} → ${c[k].toPrecision(4)} (${((c[k] / a[k] - 1) * 100).toFixed(1)}%)`);
await p.close();
b.disconnect();
process.exit(0);
