// 開発サーバーが最新のコードを配信しているか確かめる(変更の見落としで古い結果を測るのを防ぐ): node tools/fresh.mjs
import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..').replaceAll('\\', '/'); let bad = 0;
const norm = (s) => s.replace(/\/\/# sourceMappingURL[^\n]*/g, '').replace(/^import [^\n]*$/gm, '').replace(/^export \{[^\n]*$/gm, '').replace(/\s+/g, '');
for (const d of ['src', 'src/shaders', 'src/gpu']) for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.js'))) { const a = norm(fs.readFileSync(`${d}/${f}`, 'utf8')), b = norm(await (await fetch(`http://localhost:${process.env.PORT || 5188}/@fs/${root}/${d}/${f}`)).text()); if (a !== b) { bad++; console.log('古い', `${d}/${f}`, a.length, b.length); } }
// 他の計測道具は先頭でこれを読み込む。古ければそこで止まる
if (bad) { console.log(`${bad} 件が古い。開発サーバーを再起動する`); process.exit(1); } else if (/fresh\.mjs$/.test(process.argv[1])) console.log('配信中のコードは最新');
