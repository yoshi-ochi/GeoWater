// 1 回だけ一致する置換をまとめて行う: node tools/rep.mjs < 'export default [[file, old, new], ...]'
import fs from 'node:fs'; const src = fs.readFileSync(0, 'utf8'); const L = (0, eval)(src), F = {}; let bad = 0;
for (const [f0, a, b] of L) { const f = { G: 'src/GeoWater.js', W: 'src/shaders/white.js', R: 'src/shaders/render.js', S: 'src/shaders/sim.js', B: 'src/shaders/breaker.js', T: 'src/shaders/terrain.js' }[f0] || f0; const s = F[f] ??= fs.readFileSync(f, 'utf8'), n = s.split(a).length - 1; if (n !== 1) { console.log(`${f}: ${n}件 ${a.slice(0, 90)}`); bad++; continue; } F[f] = s.replace(a, () => b); }
if (!bad) { for (const f in F) fs.writeFileSync(f, F[f]); console.log('ok', L.length); } else process.exit(1);
