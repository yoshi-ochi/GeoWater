// 間のコマを補うとき、画面の更新1回ごとの GPU 時間がそろっているかを見る: node tools/slices.mjs 場所,強さ,視点 … (STEPS=3, RES=0.74, N=40)
// 仕事の名前と時間は GPU の時刻から。src/tween.js の COST(割り振りの目安)を決めるのに使う
import './fresh.mjs';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const E = process.env,
  b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null }),
  p = await b.newPage();
setTimeout(
  async () => {
    console.log('時間切れ');
    await p.close().catch(() => {});
    process.exit(2);
  },
  +(E.T || 110) * 1000,
).unref();
p.on('pageerror', (e) => console.log('ERR', e.message));
for (const a of process.argv.slice(2)) {
  const [s, l, v] = a.split(',');
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto(`http://localhost:5188/shot.html?scene=${s}&level=${l}&renderer=webgpu&tween=on`);
  await p.waitForFunction('window.ready', { timeout: 60000 });
  const r = await p.evaluate(
    async (v, RES, STEPS, N) => {
      const W = w.water,
        R = w.renderer,
        C = w.camera,
        med = (a) => a.sort((x, y) => x - y)[a.length >> 1],
        sum = () => [...R.times.values()].reduce((x, y) => x + y[0], 0);
      w.pixelRatio = 1.25;
      w.resize();
      W.resolution = RES;
      w.setView(v, true);
      w.draw();
      W.setTween(false);
      for (let i = 0; i < 150; i++) {
        W._step(1 / 60, W.sub, i % 2 ? 1 / 30 : 0);
        if (i % 2) W._lay();
        if (i % 15 === 14) await R.finish();
      }
      W.setTween(STEPS);
      const T = W._tween,
        by = {},
        at = {},
        plan = T._plan.bind(T);
      // 仕事ごとの時間
      T._plan = () => {
        plan();
        T.jobs.forEach((j, i) => {
          const run = j.run;
          j.run = () => {
            T.log.push(i);
            run();
          };
        });
      };
      T.log = [];
      for (let i = 0; i < N * STEPS; i++) {
        T.log = [];
        R.times = new Map();
        R.profile = true;
        W.update(1 / 60, C);
        R.render(w.scene3, C);
        await R.finish();
        await new Promise((f) => setTimeout(f, 12));
        R.profile = false;
        if (i > STEPS * 2) (at[T.at.toFixed(2)] ||= []).push(sum(), T.log.join('+'));
      }
      const o = {};
      for (const k in at)
        o[k] =
          `${med(at[k].filter((x) => typeof x === 'number')).toFixed(1)}ms [${at[k].filter((x) => typeof x === 'string')[1]}]`;
      // 1つずつ
      T._plan = plan;
      for (let n = 0; n < 14; n++) {
        T.jobs = null;
        plan();
        const J = T.jobs;
        for (let i = 0; i < J.length; i++) {
          R.times = new Map();
          R.profile = true;
          J[i].run();
          await R.finish();
          await new Promise((f) => setTimeout(f, 12));
          R.profile = false;
          (by[i] ||= []).push(sum());
        }
      }
      return [o, Object.values(by).map((x) => +med(x).toFixed(1)), W._px];
    },
    v,
    +(E.RES || 0.74),
    +(E.STEPS || 3),
    +(E.N || 20),
  );
  console.log(
    a,
    JSON.stringify(r[0]),
    '仕事ごと',
    r[1].join(' '),
    '合計',
    r[1].reduce((x, y) => x + y).toFixed(1),
    'px',
    r[2].toFixed(5),
  );
}
await p.close();
process.exit(0);
