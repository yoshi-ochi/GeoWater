# GeoWater

2 m 四方の波打ち際をリアルタイムに計算して描く Web 用アセット。砂浜と岩礁、波は3段階。画像・動画・3Dモデルの素材は使わず、地形、砂粒、泡、空まですべて自作のシェーダーで生成する(依存は three.js のみ)。

![6条件の一覧](docs/overview.jpg)

## 見る

```
npm install
npm run dev
```

http://localhost:5188 を開く。ドラッグで回転、ホイールで拡大。`?scene=rock&level=3&view=close` のように URL でも指定できる。

## サイトに載せる

`npm run build` で作られる1ファイル(圧縮時 172 KB)を置くだけ。

```html
<geo-water scene="sand" level="2" view="shore" controls style="display:block;height:420px"></geo-water>
<script type="module" src="./geowater.standalone.js"></script>
```

| 属性 | 値 |
|---|---|
| `scene` | `sand` / `rock` |
| `level` | `1` 凪 / `2` 中波 / `3` 荒波 |
| `view` | `oblique` `shore` `top` `low` `close` `sea` `section` |
| `controls` | 付けると視点を操作できる |
| `quality` | `low` / `medium` / `high`(省略時: スマホは low、PC は medium) |
| `sun-azimuth` `sun-elevation` | 太陽の向きと高さ(度) |
| `clarity` | 水の透明度 0〜1 |
| `seed` | 地形の乱数 |
| `walls` | `off` で断面を隠す |
| `paused` | 停止 |

画面外と非表示のタブでは自動で止まる。重いときは内部解像度を自動で下げる。`high` は性能を測っていない。

## three.js に組み込む

```js
import { GeoWater } from './geowater.js';
const water = await GeoWater.create(renderer, { scene: 'rock', level: 2 });
scene.add(water);
// 毎コマ
water.update(dt, camera); renderer.render(scene, camera);
```

`setScene` `setLevel` `setSun` `setClarity` `setViscosity(海水比)` `setWalls` `reset` `dispose`。奥行きも書き込むので、自分の物体と正しく前後する。例は `examples/`(先に `npm run build`)。

## 仕組み

- 水: 浅水方程式(256×約288 格子、1コマ17回)。水深、流れ、乾湿の境界、摩擦と粘度を計算する。
- 基質: 浸透、飽和度、毛管帯、薄い水膜を別々に持つ。暗くなる濡れと照る濡れは消える速さが違う。
- 泡: 砕波・せん断・先端で発生し、流れに運ばれて薄れる。
- 光: 屈折、水による吸収、集光模様、空の反射。純白と純黒は出さない(出力は 18〜240/255 に収まる)。
- 描画: 位置 → 陰影 → 合成の3段。1画素につき陰影計算は1回だけ。

## 検査

`npm run dev` と `node tools/browser.mjs` を起動した状態で:

```
node tools/check.mjs sand 16
node tools/check.mjs rock 16
node tools/embed-test.mjs
node tools/fps.mjs 1440 900 2
node tools/perf.mjs rock 3 medium
```

見比べの記録は `docs/review-log.md`、参照資料は `docs/references.md`。
