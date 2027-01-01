import { loadTerrain } from '../src/index.js';
import { icon } from './icons.js';
const $ = (id) => document.getElementById(id),
  w = $('water'),
  q = new URLSearchParams(location.search);
if (!q.has('floats')) w.setAttribute('floats', q.get('scene') === 'rock' ? 'duck' : 'both');
// 検査や共有のために、URL でも指定できる
for (const k of [
  'scene',
  'level',
  'view',
  'quality',
  'seed',
  'breaker',
  'floats',
  'weed',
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

// ---- 設定の折り畳み。小さな画面では水面が隠れないよう、最初は畳んでおく
const label = (b, k, t, show) => {
  b.innerHTML = icon(k);
  if (show) b.append(t);
  else b.setAttribute('aria-label', t);
  b.title = t;
};
const fold = (open) => {
  $('panel-body').hidden = !open;
  $('fold').setAttribute('aria-expanded', open);
  $('fold').setAttribute('aria-pressed', open);
};
label($('fold'), 'tune', '設定');
label($('reset'), 'reset', '波を最初から');
label($('home'), 'home', '視点を元に戻す');
label($('play'), 'pause', '一時停止');
$('fold').onclick = () => fold($('panel-body').hidden);
fold(!matchMedia('(max-width:560px),(max-height:500px)').matches);

w.addEventListener('geowater-error', () => {
  $('loading').hidden = true;
  if (!w.water) $('panel').hidden = $('hint').hidden = true; // 描けない端末では、静止画だけを見せる
});
await w.ready;
$('loading').hidden = true;
const water = w.water;

// ---- 絵記号のボタン。items = [値, 絵記号, 名前]
const press = (bs, v) => bs.forEach((b) => b.setAttribute('aria-pressed', b.value === String(v)));
const group = (id, items, cur, on) => {
  const bs = items.map(([v, k, t]) => {
    const b = document.createElement('button');
    b.value = v;
    label(b, k, t, true);
    b.onclick = () => {
      if (on(v) !== false) press(bs, v);
    };
    $(id).append(b);
    return b;
  });
  press(bs, cur);
  return bs;
};
// 絵記号 + つまみ。返り値は、外から値を変えるときに呼ぶ
const slider = (id, k, name, [min, max, step], val, fmt, fn) => {
  const e = document.createElement('input'),
    o = document.createElement('output');
  Object.assign(e, { type: 'range', min, max, step, title: name });
  e.setAttribute('aria-label', name);
  const show = (v) => {
    e.value = v;
    o.textContent = fmt(+e.value);
    e.setAttribute('aria-valuetext', o.textContent);
  };
  e.oninput = () => {
    show(e.value);
    fn(+e.value);
  };
  $(id).insertAdjacentHTML('beforeend', icon(k));
  $(id).append(e, o);
  show(val);
  return show;
};

// ---- 置く物: アヒルはどちらにも、流木は砂浜に、海藻は岩礁に
const on = {
  duck: /duck|both/.test(water.opts.floats),
  wood: !q.has('floats') || /wood|both/.test(water.opts.floats),
  weed: water.opts.weed,
};
const things = [
  ['duck', 'duck', 'アヒル'],
  ['wood', 'wood', '流木'],
  ['weed', 'weed', '海藻'],
].map(([v, k, t]) => {
  const b = document.createElement('button');
  label(b, k, t, true);
  b.onclick = () => {
    on[v] = !on[v];
    place();
  };
  $('things').append(b);
  return [v, b];
});
const place = () => {
  const rock = water.sceneName === 'rock',
    wood = on.wood && !rock,
    f = on.duck ? (wood ? 'both' : 'duck') : wood ? 'wood' : 'none';
  if (f !== water.opts.floats) water.setFloats(f);
  water.setWeed(on.weed);
  for (const [v, b] of things) {
    b.setAttribute('aria-pressed', on[v]);
    b.hidden = v === 'wood' ? rock : v === 'weed' && !rock;
  }
};
place();

group(
  'scene',
  [
    ['sand', 'sand', '砂浜'],
    ['rock', 'rock', '岩礁'],
  ],
  water.sceneName,
  (v) => {
    water.setScene(v);
    place();
    el(water.opts.sunElevation);
    az(water.opts.sunAzimuth);
    if (!w.orbit.moved) w.setView('oblique');
  },
);
group(
  'level',
  [
    [1, 'low', '小波'],
    [2, 'mid', '中波'],
    [3, 'high', '荒波'],
  ],
  water.opts.level,
  (v) => w.setAttribute('level', v),
);
group(
  'breaker',
  [
    ['', 'auto', '標準'],
    ['spilling', 'spilling', '崩れ'],
    ['plunging', 'plunging', '巻き'],
    ['collapsing', 'collapsing', '砕け寄せ'],
    ['surging', 'surging', '寄せ上がり'],
  ],
  q.get('breaker') || '',
  (v) => water.setBreaker(v || null),
);

// ---- 自分の地形を渡す例。画像は、黒 = -25cm、白 = +15cm、左が沖
const LANDS = {
  std: null,
  cove: (x, z) => 0.16 * (x - 0.55 + 0.75 * z * z),
  isle: (x, z) => -0.13 + 0.2 * Math.exp(-(((x - 0.1) / 0.33) ** 2 + (z / 0.38) ** 2)),
};
const lands = group(
  'land',
  [
    ['std', 'std', '標準'],
    ['cove', 'cove', '入り江'],
    ['isle', 'isle', '島'],
    ['file', 'file', '画像'],
  ],
  w.terrain ? 'file' : 'std',
  (v) => {
    if (v === 'file') {
      $('land-file').click();
      return false; // 選び終えるまでは今のまま
    }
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
    press(lands, 'file');
    $('land-note').textContent = f.name + '(黒 −25cm、白 +15cm、左が沖)';
  } catch {
    $('land-note').textContent = 'この画像は読めませんでした。PNG か JPEG を選んでください';
  }
  URL.revokeObjectURL(u);
  e.target.value = '';
};
group(
  'mesh',
  [
    ['none', 'mNone', '網目なし'],
    ['split', 'mSplit', '左右'],
    ['lens', 'mLens', '丸窓'],
    ['all', 'mAll', '全体'],
  ],
  water.opts.mesh || 'none',
  (v) => w.setAttribute('mesh', v),
);

// ---- 水の濁り: 色と透明度だけ。80% が標準の海水で、上げると澄み、下げると選んだ色に濁る
{
  const CLEAR = 0.8,
    c = document.createElement('input');
  let t = water.opts.river ? CLEAR * (1 - water.opts.river) : CLEAR;
  const murk = () => {
    water.setClarity(0.6 + (0.4 * Math.max(0, t - CLEAR)) / (1 - CLEAR));
    water.setRiver(Math.max(0, 1 - t / CLEAR), c.value);
  };
  Object.assign(c, {
    type: 'color',
    value: /^#/.test(water.opts.riverColor) ? water.opts.riverColor : '#8a8a52',
    title: '水の色',
  });
  c.setAttribute('aria-label', '水の色');
  $('water-row').append(c);
  const show = slider(
    'water-row',
    'dropFull',
    '水の透明度',
    [0, 1, 0.01],
    t,
    (v) => Math.round(v * 100) + '%',
    (v) => {
      t = v;
      murk();
    },
  );
  $('water-row').lastChild.insertAdjacentHTML('beforebegin', icon('drop'));
  c.oninput = () => {
    if (t >= CLEAR) show((t = 0.5)); // 澄んだままでは色が見えないので、見える濃さまで濁らせる
    murk();
  };
}

// ---- 太陽と光
const deg = (v) => Math.round(v) + '°';
const el = slider('el-row', 'sunUp', '太陽の高さ', [8, 75, 1], water.opts.sunElevation, deg, (v) =>
  water.setSun(water.opts.sunAzimuth, v),
);
const az = slider('az-row', 'sunTurn', '太陽の向き', [0, 360, 1], water.opts.sunAzimuth, deg, (v) =>
  water.setSun(v, water.opts.sunElevation),
);
{
  const E = water.opts.exposure;
  slider(
    'ex-row',
    'bright',
    '明るさ',
    [0.5, 1.6, 0.01],
    1,
    (v) => Math.round(v * 100) + '%',
    (v) => water.setExposure(E * v),
  );
}

// ---- 視点: 左ドラッグで回転、右ドラッグで移動、ホイールで拡大。キーボードでも動かせる
const touch = matchMedia('(pointer:coarse)').matches;
$('hint').innerHTML = (
  touch
    ? [
        ['one', '回転'],
        ['two', '移動・拡大'],
      ]
    : [
        ['mouseL', '回転'],
        ['mouseR', '移動'],
        ['mouseW', '拡大'],
      ]
)
  .map(([k, t]) => `<span>${icon(k)}${t}</span>`)
  .join('');
w.orbit.onUser = () => $('hint').classList.add('off');
const home = () => w.setView(q.get('view') || 'oblique');
$('home').onclick = home;
w.addEventListener('keydown', (e) => {
  const o = w.orbit,
    [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] || [0, 0];
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (x || y) o[e.shiftKey ? 'pan' : 'turn'](x * 24, y * 24);
  else if (e.key === '+' || e.key === ';' || e.key === '=') o.d *= 0.9;
  else if (e.key === '-') o.d /= 0.9;
  else if (e.key === 'Home') return home();
  else return;
  e.preventDefault();
  o.clamp();
  o.used();
});

// ---- 再生
if (q.has('debug')) water.setDebug(+q.get('debug'));
$('reset').onclick = () => water.reset();
const shown = () => {
  const p = w.still || w.hasAttribute('paused');
  label($('play'), p ? 'play' : 'pause', p ? '再生' : '一時停止');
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
