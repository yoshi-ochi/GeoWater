import { VIEWS, BREAKERS, PLANKTON, RIVER, amount, swatch, loadTerrain } from '../src/index.js';
const $ = (id) => document.getElementById(id),
  w = $('water'),
  q = new URLSearchParams(location.search);
if (!q.has('floats')) w.setAttribute('floats', 'both');
for (const k of [
  'scene',
  'level',
  'view',
  'quality',
  'seed',
  'breaker',
  'floats',
  'foam',
  'settle',
  'plankton',
  'plankton-color',
  'river',
  'river-color',
  'mesh',
  'motion',
  'terrain',
  'terrain-min',
  'terrain-max',
  'terrain-detail',
])
  if (q.has(k)) w.setAttribute(k, q.get(k));
w.addEventListener('geowater-error', () => {
  $('loading').hidden = true;
  if (!w.water) $('panel').hidden = $('views').hidden = true; // 描けない端末では、静止画だけを見せる
});
await w.ready;
$('loading').hidden = true;
const water = w.water;
const group = (el, items, cur, on) => {
  const bs = items.map(([v, t]) => {
    const b = document.createElement('button');
    b.textContent = t;
    b.setAttribute('aria-pressed', v === cur);
    b.onclick = () => {
      bs.forEach((x) => x.setAttribute('aria-pressed', x === b));
      on(v);
    };
    el.append(b);
    return b;
  });
  return bs;
};
const range = (id, val, fn, fmt = (x) => x) => {
  const e = $(id),
    o = e.parentElement.querySelector('output');
  e.value = val;
  const f = () => {
    o.textContent = fmt(+e.value) + (e.dataset.unit || '');
  };
  e.oninput = () => {
    f();
    fn(+e.value);
  };
  f();
  return (v) => {
    e.value = v;
    f();
  };
};
let view = q.get('view') in VIEWS ? q.get('view') : 'oblique';
const vb = group(
  $('views'),
  Object.entries(VIEWS).map(([k, v]) => [k, v.label]),
  view,
  (v) => {
    view = v;
    w.setView(v);
  },
);
w.orbit.onUser = () => {
  view = null;
  vb.forEach((b) => b.setAttribute('aria-pressed', false));
};
group(
  $('scene'),
  [
    ['sand', '砂浜'],
    ['rock', '岩礁'],
  ],
  water.sceneName,
  (v) => {
    water.setScene(v);
    el(water.opts.sunElevation);
    az(water.opts.sunAzimuth);
    if (view) w.setView(view);
  },
);
group(
  $('level'),
  [
    [1, '小波'],
    [2, '中波'],
    [3, '荒波'],
  ],
  water.opts.level,
  (v) => w.setAttribute('level', v),
);
// 自分の地形を渡す例。画像は、黒 = -25cm、白 = +15cm、左が沖
const LANDS = {
  std: null,
  cove: (x, z) => 0.16 * (x - 0.55 + 0.75 * z * z),
  isle: (x, z) => -0.13 + 0.2 * Math.exp(-(((x - 0.1) / 0.33) ** 2 + (z / 0.38) ** 2)),
};
let land = 'std';
const lb = group(
  $('land'),
  [
    ['std', '標準'],
    ['cove', '入り江'],
    ['isle', '島'],
    ['file', '画像を選ぶ'],
  ],
  w.terrain ? 'file' : 'std',
  (v) => {
    if (v === 'file') {
      lb.forEach((b, i) => b.setAttribute('aria-pressed', ['std', 'cove', 'isle', 'file'][i] === land)); // 選び終えるまでは今のまま
      $('land-file').click();
      return;
    }
    land = v;
    w.terrain = LANDS[v];
    $('land-note').textContent = '';
  },
);
$('land-file').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const u = URL.createObjectURL(f);
  try {
    w.terrain = await loadTerrain(u);
    land = 'file';
    lb.forEach((b, i) => b.setAttribute('aria-pressed', i === 3));
    $('land-note').textContent = f.name + '(黒 −25cm、白 +15cm、左が沖)';
  } catch {
    $('land-note').textContent = 'この画像は読めませんでした。PNG か JPEG を選んでください';
  }
  URL.revokeObjectURL(u);
  e.target.value = '';
};
const nm = (x) => (x < 0.5 ? '崩れ' : x < 2.5 ? '巻き' : x < 3.3 ? '砕け寄せ' : '寄せ上がり');
const xi = range(
  'xi',
  Math.log(water.sea.xi),
  (v) => {
    water.setBreaker(Math.exp(v));
    bb.forEach((b) => b.setAttribute('aria-pressed', false));
  },
  (v) => `${nm(Math.exp(v))} ${Math.exp(v).toFixed(1)}`,
);
const bb = group(
  $('breaker'),
  [[null, '標準'], ...Object.entries(BREAKERS).map(([k, b]) => [k, b.label.replace('波', '')])],
  q.get('breaker'),
  (v) => {
    water.setBreaker(v);
    xi(Math.log(water.sea.xi));
  },
);
group(
  $('floats'),
  [
    ['none', 'なし'],
    ['leaf', '落ち葉'],
    ['duck', 'アヒル'],
    ['both', '両方'],
  ],
  water.opts.floats,
  (v) => water.setFloats(v),
);
group(
  $('foam'),
  [
    ['half', '半々'],
    ['bubble', '気泡'],
    ['cream', 'クリーム'],
  ],
  water.opts.foam,
  (v) => water.setFoam(v),
);
group(
  $('settle'),
  [
    ['patch', 'まだら'],
    ['net', '網目'],
  ],
  water.opts.settle,
  (v) => water.setSettle(v),
);
// 水の濁り: 種類(見本の色つき)か自由な色を選び、濃さを動かす。色を選んだとき濃さが 0 なら、見える濃さまで上げる
{
  const see = () => {
    const v = water.turbidity.visibility;
    $('see').textContent = v > 3 ? '見通し: 3 m 以上' : `見通し: 約 ${v < 0.1 ? (v * 100).toFixed(1) : Math.round(v * 100)} cm`;
  };
  for (const [k, set, T, unit] of [
    ['plankton', 'setPlankton', PLANKTON, ' mg/m³'],
    ['river', 'setRiver', RIVER, ' mg/L'],
  ]) {
    const box = $(k + '-color'),
      amt = (v) => Math.round(amount(k, v)) + unit,
      sl = range(
        k,
        water.opts[k],
        (v) => {
          water[set](v);
          see();
        },
        amt,
      ),
      pick = document.createElement('input');
    let bs = [];
    const on = (c, b) => {
      bs.forEach((x) => x.setAttribute('aria-pressed', x === b));
      water[set](water.opts[k] || 0.45, c);
      sl(water.opts[k]);
      see();
    };
    bs = Object.entries(T).map(([c, o]) => {
      const b = document.createElement('button'),
        i = document.createElement('i');
      i.style.background = swatch(o);
      b.append(i, o.label);
      b.setAttribute('aria-pressed', water.opts[k + 'Color'] === c);
      b.onclick = () => on(c, b);
      box.append(b);
      return b;
    });
    const free = document.createElement('label');
    free.className = 'free';
    pick.type = 'color';
    pick.value = water.opts[k + 'Color'][0] === '#' ? water.opts[k + 'Color'] : swatch(T[water.opts[k + 'Color']]);
    free.append(pick, '自由');
    free.setAttribute('aria-pressed', water.opts[k + 'Color'][0] === '#');
    bs.push(free);
    pick.oninput = () => on(pick.value, free);
    box.append(free);
  }
  see();
  if (water.opts.plankton || water.opts.river || innerHeight > 1000) $('murk').open = true;
}
const el = range('el', water.opts.sunElevation, (v) => water.setSun(water.opts.sunAzimuth, v));
const az = range('az', water.opts.sunAzimuth, (v) => water.setSun(v, water.opts.sunElevation));
range(
  'clarity',
  water.opts.clarity,
  (v) => water.setClarity(v),
  (x) => Math.round(x * 100) + '%',
);
range(
  'visc',
  0,
  (v) => water.setViscosity(10 ** v),
  (x) => (10 ** x).toFixed(x < 1 ? 1 : 0) + '倍',
);
range(
  'sediment',
  water.opts.sediment,
  (v) => water.setSediment(v),
  (x) => x.toFixed(2),
);
range(
  'speed',
  1,
  (v) => {
    w.speed = v;
  },
  (x) => x.toFixed(2),
);
group(
  $('mesh'),
  [
    ['none', 'なし'],
    ['split', '左右'],
    ['lens', '丸窓'],
    ['all', '全体'],
  ],
  water.opts.mesh,
  (v) => w.setAttribute('mesh', v),
);
$('debug').onchange = (e) => water.setDebug(+e.target.value);
$('walls').onchange = (e) => water.setWalls(e.target.checked);
$('reset').onclick = () => water.reset();
const shown = () => {
  const p = w.still || w.hasAttribute('paused');
  $('play').textContent = p ? '再生' : '一時停止';
  $('play').setAttribute('aria-pressed', p);
  if (p) $('fps').textContent = '';
};
w.addEventListener('geowater-motion', shown);
$('play').onclick = () => {
  if (w.still) {
    w.removeAttribute('paused'); // OS の「動きを減らす」設定でも、本人が押せば動かす
    w.setAttribute('motion', 'full');
  } else w.toggleAttribute('paused');
  shown();
};
shown();
w.addEventListener('geowater-stats', (e) => {
  $('fps').textContent = Math.round(e.detail.fps) + ' fps';
});
window.geoWater = w;
