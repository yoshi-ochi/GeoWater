// 自動解像度の検査: 画面側の上限と描画の重さを仮定して _adapt を回し、落ち着く縮尺を見る。node tools/adapt.mjs
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../src/element.js', import.meta.url), 'utf8'); const i = src.indexOf('  _adapt(ms) {'), j = src.indexOf('  /** 検証用', i);
const adapt = new Function(`return ({ ${src.slice(i, j).trim()} })._adapt`)();
// ms = 上限間隔と(固定分 + 画素分×縮尺²)の大きい方
const run = (cap, fix, px, n = 240, change) => { const e = { scale: 1, water: {} }; let sum = 0, k = 0; for (let t = 0; t < n; t++) { if (change && t === n / 2) [cap, fix, px] = change; const ms = Math.max(cap, fix + px * e.scale ** 2); adapt.call(e, ms * (1 + 0.02 * Math.sin(t * 2.3))); if (t > n * 0.8) { sum += e.scale; k++; } } return sum / k; };
let bad = 0; const T = (name, v, lo, hi) => { const ok = v >= lo && v <= hi; if (!ok) bad++; console.log(ok ? '合格' : '不合格', name, v.toFixed(2), `(${lo}〜${hi})`); };
T('60Hz・軽い', run(16.7, 5, 8), 0.99, 1); T('42Hz・軽い', run(24, 8, 12), 0.97, 1); T('30Hz・軽い', run(33.3, 8, 12), 0.97, 1);
T('60Hz・画素が重い', run(16.7, 6, 20), 0.6, 0.8); T('42Hz・画素が重い', run(24, 10, 20), 0.74, 0.95); T('画素以外が重い', run(16.7, 40, 1), 0.95, 1);
T('60Hzから42Hzへ', run(16.7, 5, 8, 400, [24, 5, 8]), 0.97, 1); T('42Hzから60Hzへ', run(24, 5, 8, 400, [16.7, 5, 8]), 0.97, 1);
process.exit(bad ? 1 : 0);
