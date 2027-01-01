// 紹介動画(20秒、1920×1080、60コマ/秒)。先に node tools/browser.mjs と npm run dev を起動しておく
// node tools/film.mjs A       場面 A のコマを shots/film/A に書き出す(A〜F)。2560×1440 で描いて縮める。水の進みは実際と同じ速さ
// TRY=30 node tools/film.mjs A   30コマおきの粗い試し撮り → shots/try-A.jpg
// node tools/film.mjs join    全場面をつなぎ、題字と札を重ねて release/ に書き出す
import puppeteer from 'puppeteer-core'; import sharp from 'sharp'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const FPS = 60, U = { az: -1.35, pol: 1.66, d: 0.5, t: [-0.36, -0.045, 0.1], fov: 62 };
// q: 設定、at: 何秒目から撮るか、len: 長さ、a → b: 視点、tag: 左下の札(実際に指定している属性だけを書く)
const SHOTS = {
  A: { q: 'scene=sand&floats=both', at: 3, len: 4, a: { az: 1.28, pol: 1.02, d: 4.1, t: [0, -0.14, 0] }, b: { az: 1.0, pol: 1.04, d: 3.3, t: [0.02, -0.1, 0] } },
  B: { q: 'scene=sand&floats=both', at: 5.3, len: 3, a: { az: 1.25, pol: 0.95, d: 0.95, t: [0.24, 0.02, 0.1] }, b: { az: 1.1, pol: 0.9, d: 0.8, t: [0.26, 0.02, 0.08] }, tag: 'scene="sand" floats="both"' },
  C: { q: 'scene=sand&floats=both&breaker=plunging', at: 3, len: 3, a: { az: 0.12, pol: 1.4, d: 0.72, t: [-0.38, 0.07, 0.98] }, b: { az: 0.12, pol: 1.4, d: 0.72, t: [-0.1, 0.085, 0.98] }, tag: 'breaker="plunging"' },
  D: { q: 'scene=rock&level=3&floats=duck', at: 4.6, len: 3.5, a: { az: 1.25, pol: 0.85, d: 1.05, t: [0.2, 0.04, 0.0] }, b: { az: 1.05, pol: 0.85, d: 0.8, t: [0.26, 0.04, -0.04] }, tag: 'scene="rock" level="3"' },
  E: { q: 'scene=rock', at: 3, len: 3, a: { ...U, d: 0.56 }, b: { ...U, az: -1.27, d: 0.46 }, tag: 'scene="rock" view="under"' },
  F: { q: 'scene=rock&floats=duck', at: 3, len: 3.5, a: { az: 0.8, pol: 1.0, d: 3.8, t: [0, -0.1, 0] }, b: { az: 1.05, pol: 1.0, d: 5.0, t: [0, -0.08, 0] }, tag: 'mesh="split"', mesh: true },
};
const cmd = process.argv[2], t0 = Date.now();
if (SHOTS[cmd]) {
  const s = SHOTS[cmd], TRY = +process.env.TRY || 0, dir = `shots/${TRY ? 'try' : 'film'}/${cmd}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const br = await puppeteer.connect({ browserWSEndpoint: fs.readFileSync('shots/ws.txt', 'utf8'), defaultViewport: null, protocolTimeout: 100000 });
  for (const o of await br.pages()) if (o.url().includes('shot.html')) await o.close(); // 途中で止めたページが残っていると遅くなる
  const p = await br.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message)); await p.setViewport({ width: 1280, height: 720 });
  await p.goto(`http://localhost:${process.env.PORT || 5188}/shot.html?quality=medium&` + s.q, { waitUntil: 'domcontentloaded' }); await p.waitForFunction('window.ready', { timeout: 90000, polling: 300 });
  await p.evaluate((s) => {
    for (let t = 0; t < s.at - 1e-6; t += 0.5) w.advance(Math.min(0.5, s.at - t));
    w.pixelRatio = s.TRY ? 1 : 2; w.resize(); if (s.mesh) w.setAttribute('mesh', 'split');
    const c = document.createElement('canvas'), g = c.getContext('2d', { alpha: false }), bg = g.createLinearGradient(0, 0, 0, 1080); c.width = 1920; c.height = 1080; bg.addColorStop(0, '#b3c4ca'); bg.addColorStop(1, '#d8d8cb');
    const mix = (a, b, k) => a + (b - a) * k, ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    window.shot = async (k, skip) => { // k: 0〜1
      const { a, b } = s, sec = k * s.len;
      w.setView({ az: mix(a.az, b.az, k), pol: mix(a.pol, b.pol, k), d: mix(a.d, b.d, k), t: a.t.map((v, i) => mix(v, b.t[i], k)), fov: a.fov }, true); w.orbit.update(1e3);
      if (s.mesh) w.water.meshAt(0.92 * ease((sec - 0.15) / 0.9) - 1.1 * ease((sec - 1.15) / 0.9), 0.5); // 網目が左から広がり、また戻る
      w.water.update(1 / 60, w.camera); if (skip) return ''; w.renderer.render(w.scene3, w.camera);
      g.fillStyle = bg; g.fillRect(0, 0, 1920, 1080); g.imageSmoothingQuality = 'high'; g.drawImage(w.canvas, 0, 0, 1920, 1080); return c.toDataURL('image/jpeg', 0.96).split(',')[1];
    };
  }, { ...s, TRY });
  const N = Math.round(s.len * FPS); let last;
  for (let i = 0; i < N; i++) { const d = await p.evaluate((k) => shot(...k), [i / (N - 1), TRY && i % TRY]); if (!d) continue; await last; last = fs.promises.writeFile(`${dir}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(d, 'base64')); }
  await last; await p.close(); if (TRY) { const f = fs.readdirSync(dir); await sharp({ create: { width: 1920, height: 360 * Math.ceil(f.length / 3), channels: 3, background: '#888' } }).composite(await Promise.all(f.map(async (x, i) => ({ input: await sharp(`${dir}/${x}`).resize(640).toBuffer(), left: (i % 3) * 640, top: Math.floor(i / 3) * 360 })))).jpeg().toFile(`shots/try-${cmd}.jpg`); } br.disconnect(); console.log(cmd, N, 'コマ', ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
if (cmd === 'join') {
  const K = Object.keys(SHOTS), run = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: 'inherit' }), ink = '#1f2d33';
  fs.mkdirSync('release', { recursive: true });
  const png = (n, body) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080">${body}</svg>`)).png().toFile(`shots/film/${n}.png`);
  const title = (sub) => `<g font-family="Segoe UI" fill="${ink}"><text x="92" y="150" font-size="104" font-weight="600">GeoWater</text><text x="98" y="208" font-size="38">${sub}</text></g>`;
  await png('title', title('Real-time shoreline for the web'));
  await png('end', title('Three.js · WebGL2 · MIT') + `<text x="1828" y="1012" font-family="Segoe UI" font-size="30" text-anchor="end" fill="${ink}">© miiol</text>`);
  const F = 0.3, over = { A: ['title', 0.2, 3.5] };
  for (const k of K) {
    const s = SHOTS[k];
    if (!s.tag) continue;
    const x = `<geo-water ${s.tag}>`;
    await png('tag' + k, `<rect x="92" y="946" width="${x.length * 17.6 + 48}" height="66" rx="8" fill="#eef0ea" fill-opacity=".9"/><text x="116" y="989" font-family="Consolas" font-size="32" fill="${ink}" xml:space="preserve">${x.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text>`);
    over[k] = ['tag' + k, 0.1, k === 'F' ? 2 : s.len - 0.05];
  }
  // 場面ごとに動画にして(札は最後の場面だけ2枚)、最後に無劣化でつなぐ
  const t = K.reduce((a, k) => a + SHOTS[k].len, 0), enc = (k) => {
    const o = [over[k], ...(k === 'F' ? [['end', 2.05, 9]] : [])], n = SHOTS[k].len;
    let f = '[0:v]null[v0]';
    o.forEach(([, a, b], i) => { f += `;[${i + 1}:v]format=rgba,fade=in:st=${a}:d=${F}:alpha=1,fade=out:st=${b - F}:d=${F}:alpha=1[o${i}];[v${i}][o${i}]overlay=format=gbrp:enable='between(t,${a},${b})'[v${i + 1}]`; });
    f += `;[v${o.length}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`;
    run('-framerate', FPS, '-i', `shots/film/${k}/%04d.jpg`, ...o.flatMap(([x]) => ['-loop', '1', '-framerate', FPS, '-t', n, '-i', `shots/film/${x}.png`]), '-filter_complex', f, '-map', '[v]', '-frames:v', Math.round(n * FPS), '-r', FPS, '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-maxrate', '30M', '-bufsize', '60M', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', `shots/film/${k}.mp4`);
    console.log(k, ((Date.now() - t0) / 1000).toFixed(0) + 's');
  };
  const only = process.argv[3]; // node tools/film.mjs join AB  一部の場面だけ動画にする。省略すると全部作ってつなぐ。link なら、つなぐだけ
  if (only !== 'link') K.filter((k) => !only || only.includes(k)).forEach(enc);
  if (only && only !== 'link') process.exit();
  fs.writeFileSync('shots/film/list.txt', K.map((k) => `file '${k}.mp4'`).join('\n'));
  run('-f', 'concat', '-safe', '0', '-i', 'shots/film/list.txt', '-c', 'copy', '-movflags', '+faststart', 'release/geowater-20s.mp4');
  run('-i', 'release/geowater-20s.mp4', '-vf', 'scale=1280:720:flags=lanczos', '-c:v', 'libx264', '-preset', 'medium', '-b:v', '3600k', '-maxrate', '6M', '-bufsize', '8M', '-movflags', '+faststart', 'release/geowater-20s-small.mp4'); // 10MB までの所に置く軽い版
  console.log('release/geowater-20s.mp4', t + '秒', (fs.statSync('release/geowater-20s.mp4').size / 1e6).toFixed(1) + 'MB', ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
