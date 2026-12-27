// 小さな置換ツール: node tools/ed.mjs file <<< JSON [[old,new],...]
import fs from 'node:fs'; const p = process.argv[2]; let s = fs.readFileSync(p, 'utf8'); const L = (0, eval)(fs.readFileSync(0, 'utf8'));
for (const [a, b] of L) { const n = s.split(a).length - 1; if (!n) console.log('MISS', a.slice(0, 70)); s = s.split(a).join(b); } fs.writeFileSync(p, s);
