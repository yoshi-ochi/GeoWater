import { loadTerrain } from '../src/index.js';
import { icon } from './icons.js';
const $ = (id) => document.getElementById(id),
  w = $('water'),
  q = new URLSearchParams(location.search),
  JA = document.documentElement.lang === 'ja';
// 画面には言葉を出さない。名前は、読み上げとカーソルを重ねたときの説明だけに使う(日本語の環境は日本語、ほかは英語)
const T = (ja, en) => (JA ? ja : en);
if (JA)
  for (const [id, t] of Object.entries({
    water: '波打ち際の3D表示。矢印キーで回転、Shift と矢印キーで移動、プラスとマイナスで拡大縮小',
    loading: '水面を準備しています',
    panel: '設定',
    scene: '場所',
    level: '波の大きさ',
    breaker: '波の砕け方',
    land: '地形',
    things: '置く物',
    mesh: '網目の表示',
  }))
    $(id).setAttribute('aria-label', t);
if (!q.has('floats')) w.setAttribute('floats', q.get('scene') === 'rock' ? 'duck' : 'both');
// 検査や共有のために、URL でも指定できる
for (const k of [
  'renderer',
  'tween',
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

if (w.canvas) w.canvas.setAttribute('aria-label', w.getAttribute('aria-label'));

// ---- 設定の折り畳み。小さな画面では水面が隠れないよう、最初は畳んでおく
const label = (b, k, t) => {
  b.innerHTML = icon(k);
  b.setAttribute('aria-label', t);
  b.title = t;
};
const fold = (open) => {
  $('panel-body').hidden = !open;
  $('fold').setAttribute('aria-expanded', open);
  $('fold').setAttribute('aria-pressed', open);
};
label($('fold'), 'tune', T('設定', 'Settings'));
label($('reset'), 'reset', T('波を最初から', 'Restart the waves'));
label($('home'), 'home', T('視点を元に戻す', 'Reset the view'));
label($('play'), 'pause', T('一時停止', 'Pause'));
$('fold').onclick = () => fold($('panel-body').hidden);
fold(!matchMedia('(max-width:560px),(max-height:500px)').matches);

w.addEventListener('geowater-error', () => {
  $('loading').classList.add('off');
  if (!w.water) $('panel').hidden = $('hint').hidden = true; // 描けない端末では、静止画だけを見せる
});
await w.ready;
$('loading').classList.add('off');
const water = w.water;

// ---- 絵記号のボタン。items = [値, 絵記号, 名前]
const press = (bs, v) => bs.forEach((b) => b.setAttribute('aria-pressed', b.value === String(v)));
const group = (id, items, cur, on) => {
  const bs = items.map(([v, k, t]) => {
    const b = document.createElement('button');
    b.value = v;
    label(b, k, t);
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
  ['duck', 'duck', T('アヒル', 'Duck')],
  ['wood', 'wood', T('流木', 'Driftwood')],
  ['weed', 'weed', T('海藻', 'Seaweed')],
].map(([v, k, t]) => {
  const b = document.createElement('button');
  label(b, k, t);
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
  if (f !== water.opts.floats) w.setAttribute('floats', f);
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
    ['sand', 'sand', T('砂浜', 'Sandy beach')],
    ['rock', 'rock', T('岩礁', 'Rocky reef')],
  ],
  water.sceneName,
  (v) => {
    $('scene').setAttribute('aria-busy', true); // 用意ができるまで、今の場面が動き続ける
    w.setAttribute('scene', v);
  },
);
w.addEventListener('geowater-scene', () => {
  $('scene').removeAttribute('aria-busy');
  place();
  el(water.opts.sunElevation);
  az(water.opts.sunAzimuth);
  if (!w.orbit.moved) w.setView('oblique');
});
$('scene').addEventListener('pointerenter', () => water.prepare({ scene: water.sceneName === 'rock' ? 'sand' : 'rock' }));
group(
  'level',
  [
    [1, 'low', T('小波', 'Small waves')],
    [2, 'mid', T('中波', 'Medium waves')],
    [3, 'high', T('荒波', 'Rough waves')],
  ],
  water.opts.level,
  (v) => w.setAttribute('level', v),
);
group(
  'breaker',
  [
    ['', 'auto', T('標準', 'Standard')],
    ['spilling', 'spilling', T('崩れ', 'Spilling')],
    ['plunging', 'plunging', T('巻き', 'Plunging')],
    ['collapsing', 'collapsing', T('砕け寄せ', 'Collapsing')],
    ['surging', 'surging', T('寄せ上がり', 'Surging')],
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
    ['std', 'std', T('標準', 'Standard')],
    ['cove', 'cove', T('入り江', 'Cove')],
    ['isle', 'isle', T('島', 'Island')],
    ['file', 'file', T('高さの画像(黒 −25cm、白 +15cm、左が沖)', 'Height image (black −25 cm, white +15 cm, left is the sea)')],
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
    $('land-note').innerHTML = '-25 cm<i></i>+15 cm'; // 画像の黒から白までが、どの高さになるか
  } catch {
    $('land-note').innerHTML = icon('bad') + 'PNG / JPEG';
  }
  URL.revokeObjectURL(u);
  e.target.value = '';
};
group(
  'mesh',
  [
    ['none', 'mNone', T('網目なし', 'No wireframe')],
    ['split', 'mSplit', T('左右', 'Wireframe on one side')],
    ['lens', 'mLens', T('丸窓', 'Wireframe lens')],
    ['all', 'mAll', T('全体', 'Wireframe everywhere')],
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
    w.setAttribute('river-color', c.value);
    w.setAttribute('river', Math.max(0, 1 - t / CLEAR));
  };
  Object.assign(c, {
    type: 'color',
    value: /^#/.test(water.opts.riverColor) ? water.opts.riverColor : '#8a8a52',
    title: T('水の色', 'Water color'),
  });
  c.setAttribute('aria-label', T('水の色', 'Water color'));
  $('water-row').append(c);
  const show = slider(
    'water-row',
    'dropFull',
    T('水の透明度', 'Water clarity'),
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
const el = slider('el-row', 'sunUp', T('太陽の高さ', 'Sun height'), [8, 75, 1], water.opts.sunElevation, deg, (v) =>
  water.setSun(water.opts.sunAzimuth, v),
);
const az = slider('az-row', 'sunTurn', T('太陽の向き', 'Sun direction'), [0, 360, 1], water.opts.sunAzimuth, deg, (v) =>
  water.setSun(v, water.opts.sunElevation),
);
{
  const E = water.opts.exposure;
  slider(
    'ex-row',
    'bright',
    T('明るさ', 'Brightness'),
    [0.5, 1.6, 0.01],
    1,
    (v) => Math.round(v * 100) + '%',
    (v) => water.setExposure(E * v),
  );
}

// ---- 視点: 左ドラッグで回転、右ドラッグで移動、ホイールで拡大。キーボードでも動かせる
const touch = matchMedia('(pointer:coarse)').matches;
$('hint').innerHTML = (touch ? ['one turn', 'two move zoom'] : ['mouseL turn', 'mouseR move', 'mouseW zoom'])
  .map((g) => `<span>${g.split(' ').map(icon).join('')}</span>`)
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
  label($('play'), p ? 'play' : 'pause', p ? T('再生', 'Play') : T('一時停止', 'Pause'));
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
  const { fps, made } = e.detail; // 間のコマを補っているときは「実際に計算した枚数→表示した枚数」
  $('fps').textContent = (made < fps * 0.8 ? Math.round(made) + '→' : '') + Math.round(fps) + ' fps';
});
window.geoWater = w;
