// 基準(WebGL2)の絵と WebGPU の絵を、決まった場面でまとめて比べる: node tools/refs.mjs [sand|rock|more]
// 基準が無ければ先に REF=1 で作る。1場面ずつ順に行う(GPU を取り合わない)
import { spawnSync } from 'node:child_process';
const S = {
  sand: [
    ['sand', 2, '5', 'oblique,low'],
    ['sand', 3, '4', 'oblique,shore,close'],
  ],
  sand2: [['sand', 3, '2.5', 'under,section,split']],
  rock: [['rock', 3, '3', 'close,shore,low']],
  rock2: [['rock', 2, '4', 'oblique,under']],
  more: [
    ['sand', 3, '4', 'oblique,split', 'floats=both&plankton=0.5&river=0.3'],
    ['rock', 2, '4', 'oblique,under', 'floats=both&river=0.4'],
  ],
};
for (const k of process.argv[2] ? process.argv[2].split(',') : Object.keys(S))
  for (const [sc, lv, t, v, Q = ''] of S[k]) {
    const r = spawnSync(process.execPath, ['tools/shotgpu.mjs', sc, lv, t, v], {
      env: { Q, T: process.env.T || 100, ...process.env },
      encoding: 'utf8',
    });
    console.log(
      (r.stdout + r.stderr)
        .split('\n')
        .filter((l) => l && !/準備|powerPref/.test(l))
        .slice(0, 8)
        .join('\n'),
    );
  }
