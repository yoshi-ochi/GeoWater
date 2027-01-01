// 配布物の自動検査(npm test)。先に npm run build が要る。GPU のない環境でも、ソフトウェア描画で動く
// 使い方: node tools/smoke.mjs [--gpu] [--only sand|rock|calm|none|gpu]   Chrome の場所は環境変数 CHROME でも指定できる
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const T0 = Date.now(),
  fails = [];
const ok = (name, pass, info = '') => {
  console.log(`${pass ? 'ok  ' : 'NG  '} ${((Date.now() - T0) / 1000).toFixed(1)}s ${name} ${info}`);
  if (!pass) fails.push(name);
};

// 1) 配布物と型定義
for (const [f, max] of [
  ['geowater.js', 215],
  ['geowater.standalone.js', 355],
]) {
  const kb = zlib.gzipSync(fs.readFileSync('dist/' + f)).length / 1024;
  ok(`dist/${f}`, kb < max, `圧縮時 ${kb.toFixed(0)} KB (上限 ${max})`);
}
for (const s of ['sand', 'rock'])
  for (const l of [1, 2, 3]) if (!fs.existsSync(`dist/posters/${s}-${l}.webp`)) ok(`posters/${s}-${l}.webp`, false);
for (const [f, names] of [
  ['geowater.js', ['miiol', 'Jarzynski']],
  ['geowater.standalone.js', ['miiol', 'Jarzynski', 'three.js authors']],
]) {
  const head = fs.readFileSync('dist/' + f, 'utf8').split('*/')[0];
  ok(
    `dist/${f} の著作権表示`,
    head.startsWith('/*!') && [...names, 'Permission is hereby granted', 'WITHOUT WARRANTY'].every((n) => head.includes(n)),
  );
}
const M = await import('../dist/geowater.js'); // Node で読めること = サーバー側の描画(Next.js など)で落ちないこと
const dts = fs.readFileSync('types/index.d.ts', 'utf8'),
  typed = [...dts.matchAll(/^export (?:const|function|class) (\w+)/gm)].map((m) => m[1]).sort();
ok(
  '型定義と公開名が一致',
  typed.join() === Object.keys(M).sort().join(),
  typed.join() === Object.keys(M).sort().join() ? `${typed.length} 個` : `型 ${typed} / 実物 ${Object.keys(M).sort()}`,
);
for (const [c, C] of [
  ['GeoWater', M.GeoWater],
  ['GeoWaterElement', M.GeoWaterElement],
]) {
  const body = dts.split(`export class ${c} `)[1].split('\n}')[0],
    names = [...body.matchAll(/^  (?:get |set )?(\w+)(?:<[^>]*>)?\(/gm)]
      .map((m) => m[1])
      .filter((n) => !/constructor|EventListener/.test(n)),
    miss = names.filter((n) => !Object.getOwnPropertyDescriptor(C.prototype, n)),
    hidden = Object.getOwnPropertyNames(C.prototype).filter((n) => /^set[A-Z]/.test(n) && !names.includes(n) && n !== 'setDebug');
  ok(
    `${c} の型と実物が一致`,
    !miss.length && !hidden.length,
    `${names.length} 個 ${miss.length ? '実物にない: ' + miss : ''}${hidden.length ? '型にない: ' + hidden : ''}`,
  );
}

// 2) ブラウザでの動き
const chrome = [
  process.env.CHROME,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((f) => f && fs.existsSync(f));
if (!chrome) throw new Error('Chrome が見つからない。環境変数 CHROME に場所を指定する');
const type = { '.js': 'text/javascript', '.webp': 'image/webp', '.html': 'text/html', '.svg': 'image/svg+xml' };
const srv = http
  .createServer((q, r) => {
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (u === '/')
      return (r.setHeader('content-type', 'text/html'), r.end('<!doctype html><html lang="en"><title>t</title><body>'));
    const f = path.join('dist', path.normalize(u));
    if (!f.startsWith('dist') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return ((r.statusCode = 404), r.end());
    r.setHeader('content-type', type[path.extname(f)] || 'application/octet-stream');
    r.end(fs.readFileSync(f));
  })
  .listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const url = `http://127.0.0.1:${srv.address().port}/`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geowater-smoke-'));
const launch = (args, sub) =>
  puppeteer.launch({
    executablePath: chrome,
    headless: true,
    userDataDir: path.join(dir, sub),
    args: ['--no-sandbox', '--mute-audio', ...args],
    protocolTimeout: 240000,
  });
const kill = setTimeout(() => (console.log('NG   時間切れ(5分)'), process.exit(2)), 300000);
// 格子と粒をぎりぎりまで減らす。見た目ではなく、全部の処理が通ることを確かめる
const TINY = JSON.stringify({
  n: 64,
  sub: 5,
  surf: 128,
  bed: 256,
  mesh: 64,
  caustic: 64,
  grains: 32,
  map: 256,
  sed: 64,
  sand: 32,
  air: 32,
});
const open = async (b, attrs, inner = '', media) => {
  const p = await b.newPage(),
    errs = [];
  p.setDefaultTimeout(240000);
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && errs.push(m.text().slice(0, 300)));
  if (media) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: media }]);
  await p.setViewport({ width: 320, height: 220 });
  await p.goto(url);
  await p.evaluate(
    async (attrs, inner) => {
      await import('/geowater.standalone.js');
      const w = (window.w = document.createElement('geo-water'));
      for (const k in attrs) w.setAttribute(k, attrs[k]);
      w.style.cssText = 'display:block;width:320px;height:220px';
      w.innerHTML = inner;
      w.addEventListener('geowater-error', (e) => (window.err = String(e.detail)));
      document.body.append(w);
      await w.ready.catch(() => {});
      window.altShown = !!document.getElementById('alt') && !document.getElementById('alt').hidden; // 最初の1枚が描ける前に見る
    },
    attrs,
    inner,
  );
  return [p, errs];
};
try {
  // 互いに独立なので、別々のブラウザで同時に進める
  const GL = process.argv.includes('--gpu') ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const live = async (scene) => {
    const b = await launch(GL, scene);
    const [p, errs] = await open(b, { scene, level: 2, quality: 'low', override: TINY, manual: '', preserve: '', renderer: 'webgl' });
    const r = await p.evaluate(() => {
      const T = w.water;
      if (!T) return { err: window.err };
      const look = () => {
        const R = T.R.state[0],
          f = new Float32Array(R.width * R.height * 4),
          g = w.renderer.getContext(),
          px = new Uint8Array(320 * 220 * 4);
        w.renderer.readRenderTargetPixels(R, 0, 0, R.width, R.height, f);
        w.draw();
        g.readPixels(0, 0, 320, 220, g.RGBA, g.UNSIGNED_BYTE, px);
        let nan = 0,
          v = 0,
          n = 0;
        for (let i = 0; i < f.length; i += 4) {
          if (![0, 1, 2, 3].every((k) => Number.isFinite(f[i + k]))) nan++;
          else if (f[i] > 0.005) v = Math.max(v, Math.hypot(f[i + 1], f[i + 2]) / f[i]);
        }
        for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 250 && px[i] + px[i + 1] + px[i + 2] > 60) n++;
        return { nan, v, area: n / 70400 };
      };
      w.advance(1.6);
      const a = look();
      T.setTerrain((x, z) => 0.15 * (x - 0.3 + 0.4 * z * z));
      const info = T.terrain,
        mid = T.groundAt(0.6, 0);
      w.advance(0.6);
      const c = look();
      let kept = false;
      try {
        T.setTerrain(() => NaN);
      } catch {
        kept = T.terrain?.shore === info.shore;
      }
      T.setTerrain(null);
      return { a, c, info, mid, kept, back: T.terrain === null, gl: w.renderer.getContext().getError() };
    });
    ok(`${scene}: 水が動き、絵が出る`, !r.err && !r.a.nan && r.a.v > 0.05 && r.a.area > 0.15, JSON.stringify(r.err || r.a));
    ok(
      `${scene}: 自分の地形`,
      !!r.info && !r.c.nan && r.c.area > 0.15 && Math.abs(r.mid - 0.045) < 0.03 && Math.abs(r.info.slope - 0.15) < 0.01,
      JSON.stringify(r.info),
    );
    ok(`${scene}: 読めない地形では元のまま、null で標準に戻る`, r.kept && r.back);
    ok(`${scene}: エラーなし`, !errs.length && r.gl === 0, errs.join(' | '));
    await b.close();
  };
  const calm = async () => {
    const b = await launch(GL, 'calm');
    const [p, errs] = await open(b, { quality: 'low', override: TINY }, '<p id="alt">alt</p>', 'reduce');
    const r = await p.evaluate(async () => {
      const wait = (f) =>
        new Promise((r) => {
          const t = setInterval(() => f() && (clearInterval(t), r()), 50);
        });
      const before = altShown;
      await wait(() => w._shown);
      const a = w.water.time;
      await new Promise((r) => setTimeout(r, 700));
      const same = w.water.time === a,
        still = w.still,
        gone = document.getElementById('alt').hidden;
      w.setAttribute('motion', 'full');
      await wait(() => w.water.time > a);
      const moves = !w.still,
        mark = () => w.innerText.includes('miiol'),
        signed = mark();
      w.setAttribute('credit', 'off');
      const unsigned = !mark();
      w.removeAttribute('credit');
      const again = mark();
      w.remove();
      return {
        before,
        a,
        same,
        still,
        gone,
        moves,
        credit: signed && unsigned && again,
        clean: !document.getElementById('alt') && w.children.length === 1 && !w.children[0].hidden,
      };
    });
    ok(
      '動きを減らす設定: 1枚で止まり、motion="full" で動く。作者表示を消せる',
      r.before && r.same && r.still && r.gone && r.moves && r.credit && r.clean && !errs.length,
      JSON.stringify(r) + errs,
    );
    await b.close();
  };
  // WebGPU で描き、途中で使えなくなったら WebGL2 で続ける。本物の GPU が要るので、ない環境では WebGL2 になることだけを確かめる
  const gpu = async () => {
    const real = process.argv.includes('--gpu'),
      b = await launch(GL, 'gpu');
    const [p, errs] = await open(b, { scene: 'rock', level: 3, quality: 'low', override: TINY, tween: 'on' });
    const r = await p.evaluate(async () => {
      const until = async (f) => {
          for (let i = 0; i < 2400 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
          return !!f();
        },
        look = () => {
          const c = document.createElement('canvas');
          c.width = 80;
          c.height = 55;
          const g = c.getContext('2d');
          w.renderer.render(w.scene3, w.camera);
          g.drawImage(w.canvas, 0, 0, 80, 55);
          const q = g.getImageData(0, 0, 80, 55).data;
          let n = 0;
          for (let i = 0; i < q.length; i += 4) if (q[i + 3] > 250 && q[i] + q[i + 1] + q[i + 2] > 60) n++;
          return n / 4400;
        },
        o = { first: w.backend, err: window.err };
      o.runs = await until(() => w.water?.time > 0.5);
      o.area = look();
      o.bad = w.renderer.errors || [];
      if (w.backend === 'webgpu') {
        w.renderer.device.destroy();
        await until(() => w.backend === 'webgl2' && w.water?.time > 0.3);
        o.then = w.backend;
        o.area2 = look();
      }
      return o;
    });
    ok(
      real ? 'WebGPU で描き、失われたら WebGL2 で続ける' : 'GPU のない環境では WebGL2 で描く',
      r.runs && r.area > 0.15 && !r.bad.length && !errs.length && (r.first === 'webgpu' ? r.then === 'webgl2' && r.area2 > 0.15 : !real),
      JSON.stringify(r) + errs.join(' | '),
    );
    await b.close();
  };
  const none = async () => {
    const n = await launch(['--disable-gpu', '--disable-webgl', '--disable-webgl2', '--disable-3d-apis'], 'b');
    const seen = async (attrs, inner) => {
      const [p] = await open(n, attrs, inner);
      const r = await p.evaluate(async () => {
        for (let k = 0; k < 200; k++) {
          // 画像が読めるか、代わりの文が出るまで待つ(最長10秒)
          await new Promise((r) => setTimeout(r, 50));
          const q = w.querySelector('img');
          if (window.err && (q ? q.naturalWidth > 0 : w.innerText.trim())) break;
        }
        const i = w.querySelector('img');
        return {
          err: !!window.err,
          img: i && i.naturalWidth > 0 ? i.src.split('/').pop() : null,
          alt: i?.alt,
          text: w.innerText.trim(),
          canvas: !!w.querySelector('canvas'),
        };
      });
      await p.close();
      return r;
    };
    const x = await seen({ scene: 'rock', level: 3 }),
      y = await seen({ poster: 'posters/sand-1.webp' }),
      z = await seen({}, '<p>my fallback</p>');
    ok('描けない端末: 同梱の静止画', x.err && x.img === 'rock-3.webp' && !!x.alt && !x.canvas, JSON.stringify(x));
    ok('描けない端末: poster の画像', y.img === 'sand-1.webp', JSON.stringify(y));
    ok('描けない端末: 中に書いた内容', !z.img && z.text === 'my fallback', JSON.stringify(z));
    await n.close();
  };
  const only = process.argv[process.argv.indexOf('--only') + 1],
    parts = { sand: () => live('sand'), rock: () => live('rock'), calm, none, gpu };
  await Promise.all((parts[only] ? [parts[only]] : Object.values(parts)).map((f) => f()));
} finally {
  clearTimeout(kill);
  srv.close();
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}
console.log(fails.length ? `NG ${fails.length} 件` : `すべて合格 ${((Date.now() - T0) / 1000).toFixed(0)} 秒`);
process.exit(fails.length ? 1 : 0);
