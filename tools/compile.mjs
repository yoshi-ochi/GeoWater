// シェーダーごとのコンパイル時間(キャッシュなし)
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-shader-disk-cache'] });
try { const p = await b.newPage(); setTimeout(async () => { console.log("時間切れ"); await p.close().catch(() => {}); process.exit(2); }, 55000).unref(); await p.goto('http://localhost:5188/blank.html');
  console.log(await p.evaluate(async () => {
    const at = (m) => import('/@fs/D:/claude_app/GeoWater/src/shaders/' + m); const C = await at('common.js'), T = await at('terrain.js'), S = await at('sim.js'), R = await at('render.js');
    const gl = document.createElement('canvas').getContext('webgl2'); gl.getExtension('EXT_color_buffer_float'); const out = [];
    const list = [['swe', C.FULLSCREEN_VS, S.SWE_FS], ['surface', C.FULLSCREEN_VS, S.SURFACE_FS], ['foam', C.FULLSCREEN_VS, S.FOAM_FS], ['ground', C.FULLSCREEN_VS, S.GROUND_FS], ['spray', C.FULLSCREEN_VS, S.SPRAY_FS], ['ripple', C.FULLSCREEN_VS, S.RIPPLE_FS], ['height', C.FULLSCREEN_VS, T.TERRAIN_HEIGHT_FS], ['heightSand', C.FULLSCREEN_VS, T.SAND_HEIGHT_FS], ['heightRock', C.FULLSCREEN_VS, T.ROCK_HEIGHT_FS], ['light', C.FULLSCREEN_VS, T.TERRAIN_LIGHT_FS], ['detail', C.FULLSCREEN_VS, T.DETAIL_FS], ['foamTex', C.FULLSCREEN_VS, R.FOAM_TEX_FS], ['sky', C.FULLSCREEN_VS, R.SKY_FS], ['gbuf', R.GBUF_VS, R.GBUF_FS], ['shade', C.FULLSCREEN_VS, R.SHADE_FS], ['shadeWall', C.FULLSCREEN_VS, R.SHADE_WALL_FS], ['compose', R.COMPOSE_VS, R.COMPOSE_FS], ['sprayDraw', R.SPRAY_VS, R.SPRAY_DRAW_FS]];
    for (const [n, v, f] of list) { if (!f) continue; const t = performance.now(); const pr = gl.createProgram(); for (const [ty, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(ty); gl.shaderSource(h, '#version 300 es\n' + s); gl.compileShader(h); gl.attachShader(pr, h); } gl.linkProgram(pr); const ok = gl.getProgramParameter(pr, gl.LINK_STATUS); out.push(n + ' ' + Math.round(performance.now() - t) + 'ms' + (ok ? '' : ' FAIL ' + gl.getProgramInfoLog(pr).slice(0, 200))); }
    return out.join('\n');
  }));
} finally { await b.close(); }
