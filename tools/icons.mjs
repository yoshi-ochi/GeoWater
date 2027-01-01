// 絵記号の一覧 → shots/icons.png
import { icon } from '../preview/icons.js'; import sharp from 'sharp'; import fs from 'node:fs';
const k = [...new Set([...fs.readFileSync('preview/icons.js', 'utf8').matchAll(/^  (\w+):/gm)].map((m) => m[1]))], C = 10, Z = 110;
const s = k.map((x, i) => `<g transform="translate(${(i % C) * Z + 12} ${Math.floor(i / C) * (Z + 12) + 6})">${icon(x).replace('<svg', '<svg width="86" height="86"').replaceAll('currentColor', '#26343a').replaceAll('class="f"', 'fill="#26343a" stroke="none"')}<text x="43" y="104" font-size="13" text-anchor="middle" font-family="Arial">${x}</text></g>`);
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${C * Z}" height="${Math.ceil(k.length / C) * (Z + 12)}"><rect width="100%" height="100%" fill="#eef0ea"/>${s.join('')}</svg>`)).png().toFile('shots/icons.png');
