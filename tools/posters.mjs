// 描けない端末で見せる静止画(背景は透明)を作る: node tools/posters.mjs sand|rock  → src/posters/*.webp と、見比べ用の shots/posters-*.jpg
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';
import fs from 'node:fs';
const W = 1200,
  H = 800,
  AT = 4.4; // src/element.js の STILL_T と同じ時刻
const b = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null });
const p = await b.newPage(),
  tiles = [];
fs.mkdirSync('src/posters', { recursive: true });
try {
  await p.setViewport({ width: W, height: H });
  for (const scene of [process.argv[2] || 'sand']) {
    await p.goto(`http://localhost:5188/shot.html?scene=${scene}&level=1&quality=medium`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction('window.ready', { timeout: 80000 });
    for (const level of [1, 2, 3]) {
      const url = await p.evaluate(
        (level, t) => {
          w.water.setLevel(level);
          w.water.reset();
          w.setView('oblique', true);
          w.draw();
          w.advance(t - w.water.time);
          return w.canvas.toDataURL('image/png');
        },
        level,
        AT,
      );
      const png = Buffer.from(url.split(',')[1], 'base64'),
        f = `src/posters/${scene}-${level}.webp`;
      const webp = await sharp(png).resize(960, 640).webp({ quality: 78, alphaQuality: 90 }).toBuffer();
      fs.writeFileSync(f, webp);
      console.log(f, (webp.length / 1024).toFixed(0) + ' KB');
      tiles.push(await sharp(webp).flatten({ background: '#c6cdc8' }).png().toBuffer());
    }
  }
  await sharp({ create: { width: 2880, height: 640, channels: 3, background: '#223' } })
    .composite(tiles.map((input, i) => ({ input, left: i * 960, top: 0 })))
    .jpeg({ quality: 85 })
    .toFile(`shots/posters-${process.argv[2] || 'sand'}.jpg`);
} finally {
  await p.close();
  b.disconnect();
}
process.exit(0);
