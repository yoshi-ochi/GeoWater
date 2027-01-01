# GeoWater 紹介文

動画: `geowater-20s.mp4`(20秒、1920×1080、60コマ/秒、音なし、59MB)と、軽い版 `geowater-20s-small.mp4`(1280×720、9.4MB)

動画は、部品の画面を1コマずつ高めの解像度で描き出してつないだものです。水の進みは実際と同じ速さですが、動きのなめらかさ(60コマ/秒)は、見る端末での速さを示すものではありません。

## 日本語

### 1行

2m四方の波打ち際を、ブラウザでそのまま動かせる Three.js の部品です。

### 投稿用

GeoWater: ブラウザで動く、2m四方の波打ち際。

波が砕けて泡が立ち、砂が動き、海藻がなびきます。水の流れは、ページの中でその場で計算しています。
砂浜と岩礁、水の上と下。HTML のタグ1つで置けます。

Three.js / WebGPU + WebGL2 / MIT

### くわしい説明

GeoWater は、リアルな波打ち際をウェブページに置くための部品です。

- **寄って見られる**: 泡の一粒、小石、砂粒まで描きます。水中からも見られます。
- **波の種類**: 崩れ波、巻き波、砕け寄せ波、寄せ上がる波。強さは3段階です。
- **浜が変わる**: 波が砂を巻き上げ、運び、積もらせます。ぬれた砂と岩は、ゆっくり乾きます。
- **岩礁の生き物**: 岩にはムラサキイガイが付き、海藻が流れになびきます。
- **浮かぶ物**: アヒルと流木が波に運ばれ、浜に打ち上げられます。
- **変えられるもの**: 水の色と透明度、太陽の高さと向き、明るさ。自分の地形も使えます。
- **素材なし**: 画像、動画、3Dモデルの素材は使っていません。地形も泡も光も計算で作ります。

```html
<geo-water scene="rock" level="3" controls></geo-water>
```

WebGPU で描き、使えない端末では WebGL2 に切り替わります。どちらも使えない端末では静止画を表示します。

## English

### One line

A 2 m patch of living shoreline for the web, built with Three.js.

### For a post

GeoWater: two metres of shoreline, running in your browser.

Waves break, foam piles up and pops, sand moves, seaweed sways. The water is simulated live in the page.
Sandy beach or rocky reef, above or below the surface, with a single HTML tag.

Three.js / WebGPU + WebGL2 / MIT

### Longer

GeoWater puts a realistic shoreline on a web page.

- **Made for close-ups.** Individual bubbles, pebbles and grains of sand, even from under water.
- **Every kind of breaker.** Spilling, plunging, collapsing and surging waves, in three strengths.
- **The beach changes.** Waves stir up sand, carry it and drop it. Wet sand and rock dry slowly.
- **Life on the reef.** Mussels grow on the rock and seaweed bends with the flow.
- **Things that float.** Ducks and driftwood ride the waves and get stranded on the beach.
- **Yours to adjust.** Water colour and clarity, sun height and direction, brightness, and your own terrain.
- **No image, video or 3D model assets.** Terrain, foam and light are all computed.

```html
<geo-water scene="rock" level="3" controls></geo-water>
```

Draws with WebGPU, or WebGL2 where WebGPU is not available. Devices with neither show a still picture instead.
