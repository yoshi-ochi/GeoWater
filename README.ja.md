# GeoWater

[English](README.md)

2 m 四方の波打ち際をリアルタイムに計算して描く Web 用アセット。砂浜と岩礁、波は3段階。崩れ波・中空の巻き波・砕け寄せ波・寄せ上がり波を、同じ仕組みで連続的に切り替えられる。画像・動画・3Dモデルの素材は使わず、地形、砂粒、泡、空まですべて自作のシェーダーで生成する(依存は three.js のみ)。

![波の種類と条件の一覧](docs/overview.jpg)

## 見る

```
npm install
npm run dev
```

http://localhost:5188 を開く。左ドラッグで回転、右ドラッグで移動、ホイールで拡大。スマホは1本指で回転、2本指で移動と拡大。矢印キーで回転、Shift + 矢印キーで移動、+ / - で拡大もできる。`?scene=rock&level=3&view=close` のように URL でも指定できる。

## サイトに載せる

1ファイル(圧縮時 約 340 KB)を置くだけ。[公開ページ](https://github.com/yoshi-ochi/GeoWater/releases)の `geowater-1.1.0.tgz` を展開し、`package/dist` の `geowater.standalone.js` と `posters` フォルダを使う。自分で作るなら `npm run build` で `dist` にできる。

npm には未登録。ビルドツールを使うなら、同じファイルを直接入れる。

```
npm install three https://github.com/yoshi-ochi/GeoWater/releases/download/v1.1.0/geowater-1.1.0.tgz
```

```html
<geo-water scene="sand" level="2" view="shore" controls style="display:block;height:420px"></geo-water>
<script type="module" src="./geowater.standalone.js"></script>
```

| 属性 | 値 |
|---|---|
| `scene` | `sand` / `rock` |
| `level` | `1` 小波 / `2` 中波 / `3` 荒波 |
| `breaker` | `spilling` 崩れ波 / `plunging` 巻き波 / `collapsing` 砕け寄せ波 / `surging` 寄せ上がり波、または 0.3〜5 の数値(省略時は波の段階なりの砕け方) |
| `mesh` | `none`(既定)/ `split` カーソルの左側を網目に / `lens` カーソルの周りの丸窓だけ網目に / `all` 全体。水面を作る三角形の網目を見せる。スクリプトからは `water.setMesh('split')` と `water.meshAt(x, y)`(左下が 0,0) |
| `floats` | `none`(既定)/ `duck` アヒル / `wood` 流木 / `both`。水に流され、浜に打ち上げられる |
| `weed` | `off` で岩礁の海藻を消す |
| `view` | `oblique` `shore` `top` `low` `close` `sea` `section` `wall` 断面接写 `under` 水中 `split` 水面ぎわ |
| `controls` | 付けると視点を操作できる |
| `quality` | `low` / `medium` / `high`(省略時: スマホは low、PC は medium) |
| `sun-azimuth` `sun-elevation` | 太陽の向きと高さ(度)。省略時は砂浜が逆光ぎみ、岩礁が横からの光 |
| `clarity` | 水の透明度 0〜1(濁りのない海水としての澄み具合) |
| `plankton` `plankton-color` | プランクトンの濁り。濃さ 0〜1(1 = クロロフィル 1000 mg/m³、目盛りの2乗に比例)と、種類 `green` 緑藻(標準)/ `diatom` 珪藻 / `red` 赤潮 / `milky` 円石藻、または `#rrggbb` |
| `river` `river-color` | 流れ込んだ河川水の濁り。濃さ 0〜1(1 = 懸濁物 1000 mg/L、同じく2乗)と、種類 `clay` 泥水(標準)/ `red` 赤土 / `gray` 雪解け / `humic` 腐植、または `#rrggbb` |
| `foam` | 水面の泡の質感。`half` 半々(標準) / `bubble` 粒と穴のある泡(タグ `foam-bubble`) / `cream` なめらかな泡(タグ `foam-cream`) |
| `settle` | 落ち着いた泡の形。`patch` まだらにちぎれ、砂の上では粒に崩れて消える(標準) / `net` 網目(以前の形。水が引いた所の泡はどちらも地面に留まるので、そこだけタグ `foam-half` の絵と違う) |
| `sediment` | 砂の巻き上がりの強さ 0〜3(省略時 1、0 で砂なし) |
| `renderer` | `webgl` で必ず WebGL 2 を使う。省略時は WebGPU、使えなければ WebGL 2。WebGPU は HTTPS のページと `localhost` でだけ使える |
| `tween` | 間のコマを補うか。`auto` 重いときだけ(標準) / `on` いつも / `off` 補わない |
| `seed` | 地形の乱数 |
| `walls` | `off` で断面を隠す |
| `paused` | 停止 |
| `terrain` | 自分の地形の画像(白黒)の URL。左が沖、右が岸 |
| `terrain-min` `terrain-max` | 画像の黒と白の高さ[m]。省略時 -0.25 と 0.15(平均水面が 0) |
| `terrain-detail` | 地形に重ねる自然な凹凸の強さ 0〜1(省略時 1) |
| `motion` | 省略時は OS の「動きを減らす」設定に従い、設定されていれば1枚の静止画として描く。`full` 常に動かす / `still` 常に止める |
| `poster` | 読み込み中と、描けない端末で見せる画像 |
| `credit` | `off` で、右下の小さな作者表示を消す。見た目はクラス `geowater-credit` で変えられる |

画面外と非表示のタブでは自動で止まる。`high` は性能を測っていない。

描画は WebGPU。使えない端末や、途中で使えなくなったときは WebGL 2 に切り替わる。シェーダーの元は GLSL の1本で、ブラウザの中で WGSL に訳すので、絵はどちらも同じ。WebGPU では、`scene` などを変えたときに新しいシェーダーが要ることがある。できるまでは今の絵が動き続け、切り替わると `geowater-scene` が発生する。切り替えは属性で行うこと。`el.water.setScene()` を直接呼ぶと待たずに切り替えるので、画面が数秒止まることがある。

重いときは、次の順に自動で軽くする。

1. 間のコマを補う: 計算と描画を毎秒30回(さらに重ければ20回)にし、その仕事を画面の更新に均等に割り振る。画面には、完成した前後2枚を水の速さと今の視点に合わせてずらし、混ぜた絵を出す。**表示が 55 fps でも、2枚に1枚(または3枚に2枚)は計算した絵ではなく補った絵**。本当に計算した枚数は `el.stats.made` で分かる。補わせないなら `tween="off"`。
2. 内部解像度を下げる(最低 0.55)。

速さ(2027-01-02、3回ずつ。Iris Xe の内蔵 GPU のノート PC、1440×900・画素密度2、`medium`、電源接続、場面の用意ができて25秒後。空ページでも 56 fps なので、これが上限):

| 場面 | 表示(毎秒) | 本当に計算した枚数(毎秒) | 前の版(全コマを計算) |
|---|---|---|---|
| 砂浜・中波・斜め上 | 55〜56 | 19〜29 | 27〜31 |
| 砂浜・荒波・波打ち際 | 52〜56 | 14〜19 | 23〜25 |
| 岩礁・荒波・接写 | 50〜54 | 18〜19 | 16〜23 |

動きは滑らかになったが、水を計算する回数が増えたわけではない。WebGL 2 でも 52〜56 fps で、この PC では WebGPU とほぼ同じ。ほかの GPU は測っていない。作者のスマホ(標準は `low`)は v1.1.0 で 60 fps だったが、この版では測っていない。

読み込み直後は、グラフィックドライバーがシェーダーを最適化しているので遅い(この PC で最初の6秒が約 40 fps。ほかの処理で混んでいると 20 秒ほど続く)。そのため軽い描き方から始め、余裕があれば数秒で画質を上げる。

### 動きを減らす設定と、描けない端末

- 「動きを減らす」設定の人には、波が砕けた瞬間の1枚を見せる。視点は動かせる。再生ボタンを置くなら `motion="full"` を付ける(今の状態は `el.still`、変化は `geowater-motion` で分かる)。
- WebGL2 などが使えない端末では、タグの中に書いた内容 → `poster` の画像 → 同梱の静止画 → 説明文 の順に、使えるものを見せる。同梱の静止画を使うには、`dist/posters` をスクリプトの隣に置く。

```html
<geo-water scene="rock"><img src="my-photo.jpg" alt="岩場に寄せる波"></geo-water>
```

## 自分の地形を渡す

```js
el.terrain = (x, z) => 0.16 * (x - 0.55 + 0.75 * z * z);      // 高さ[m]を返す関数
el.terrain = { data, width, height };                         // 高さ[m]の表。1列目が沖、1行目が z = -1
el.terrain = 'height.png';                                    // 画像(terrain="height.png" と同じ)
el.terrain = null;                                            // 標準の地形に戻す
water.setTerrain(source, { detail: 0.5 });                    // three.js に組み込むとき。画像は await loadTerrain(url, { min, max })
```

- 範囲は 2 m 四方のまま。x は沖 -1 → 岸 1(隠れた造波帯が -1.25 まで)、z は -1〜1、平均水面が 0。
- 高さは -0.36〜0.40 m に収め、急すぎる崖は崩す。水は z の両端でつながっているので、両端の高さが違うと 15 cm の幅でなだらかにつなぐ。沖の端(x < -1)は波を起こすため 12 cm 以上の深さにする。
- 質感(砂か岩か)は `scene` で選ぶ。砂れん、小石、割れ目、フジツボは、渡した地形の高さに合わせて付く。
- 画像は 8bit なので高さが粗い。細かい地形は表で渡す。`water.terrain` で、勾配・汀線の位置・端の食い違いを確かめられる。

## React と TypeScript

型定義を同梱している。JSX で使うときは `import type {} from 'geowater/react'` を1回書く。部品の例は `examples/react/Shore.tsx`、動かすには `npx vite --config examples/react/vite.config.js`(http://localhost:5189)。サーバー側で読み込んでも落ちない(描画はブラウザだけ)。

## three.js に組み込む

`three` は peerDependencies なので、自分のアプリの three.js(0.188 以上)を使う。

```js
import { GeoWater } from './geowater.js';
const water = await GeoWater.create(renderer, { scene: 'rock', level: 2 });
scene.add(water);
// 毎コマ
water.update(dt, camera); renderer.render(scene, camera);
```

`setScene` `setLevel` `setBreaker` `setSun` `setExposure(明るさ。標準 0.62)` `setClarity` `setViscosity(海水比)` `setSediment(0〜3)` `setPlankton(濃さ, 種類か色)` `setRiver(濃さ, 種類か色)` `setFloats('none'|'duck'|'wood'|'both')` `setWeed(真偽)` `setWalls` `setTerrain` `reset` `dispose`。奥行きも書き込むので、自分の物体と正しく前後する。例は `examples/`(先に `npm run build`)。

## 仕組み

- 水: 浅水方程式(256×約288 格子、1/60 秒を11〜13回に分ける)。水深、流れ、乾湿の境界、摩擦と粘度を計算する。
- 濁り: プランクトンと河川水の濃さを流れに乗せて運ぶ(沖から入り、岸へ広がる)。色は塗らず、種類ごとの光の吸収と散乱から求める(2流近似)。薄いと底が染まり、濃いと水そのものの色になる。`water.turbidity` で濃さと見通しの目安を読める。
- 砕波: 波の前面を沿岸方向256列で追跡し、水面の断面を前へ巻き込ませる。断面の形と速さは、事前に解いた2次元の流体計算(`bake/`)を圧縮した表から引く。砕け方はイリバレン数(海底勾配と波の険しさの比)から決め、砂浜では勾配・周期が連動する。岩礁では地形を変えず、周期と砕け方だけが変わる。
- 圧縮した流体計算: 砕け方の違う5条件を粒子法(APIC/FLIP、約8〜10万粒)で解き、共通の「型」の足し合わせに分解した(特異値分解)。計算結果 527 MB が 106 KB になる。係数を補間するので、計算していない中間の砕け方や時刻も連続値で引ける。
- 基質: 浸透、飽和度、毛管帯、薄い水膜を別々に持つ。暗くなる濡れと照る濡れは消える速さが違う。
- 泡: 1粒ずつ位置・速度・寿命を持つ約10万粒を GPU で動かす。水の流れに運ばれ、湧き出しで押しのけられ、表面張力で寄り集まるので、一面 → 網目 → 筋 → 切れ端 と崩れる。
- 残った泡: 引き波のあとの網目は、切れ端を1枚ずつ水の流れに乗せて動かす(`src/shaders/lace.js`)。寿命と模様が1枚ごとに違うので、全体が同時に張り替わらない。`node tools/turn.mjs sand 2` で泡の入れ替わり率、周期の有無、覆う割合を測れる
- 泡の体積: 砕けた波先、岩への衝突、遡上の先端で生まれる泡の層の厚み(最大9 cm)を計算し、流れに運ばせ、集まる所で盛り上げ、つぶれさせる。描くときは水面に厚みぶんの殻をかぶせ、画素ごとに殻の中を進んで塊の表面を探すので、張り出し、穴、輪郭の凹凸、塊どうしの影が出る。近づくと、流れに乗る3Dの気泡の断面が見える。乱れが強いほど速く湧いて弾け、新しい泡は細かく、古い泡は粗く、薄い所は気泡のすき間からほどける。
- 水中の気泡: 砕けた波が取り込んだ空気を、すぐ浮く大きい泡と数秒漂う細かい泡に分けて水の流れで運ぶ。屈折した視線に沿って濃さを積み上げ、1つずつ動く気泡の群れを重ねる(`src/shaders/air.js`)。水中で白いのは気泡の粒だけで、粒の間のもやは、気泡に散らされた光が水と砂を通って染まった色(`AIR_TINT`)で描く。漂える気泡の大きさは、波のかき混ぜの強さと深さで決まる(`src/shaders/common.js` の `airBig`)。波打ち際では大小が混ざり、沖や深い所では微細な泡だけになって、もやも薄れる。`node tools/airsize.mjs sand 2` で場所と深さごとの大きさを測れる。速さは表面の泡や波の前面と同じ場を使い、深さは水面からの割合で持つので、波と一緒に動く。`node tools/air.mjs sand 2` で気泡の多い水の割合、`node tools/airflow.mjs sand 2` で波との速さのずれ、`node tools/fold.mjs sand 2 3.4 1.4` で波の形の急な変化と前面の跳びを測れる
- 水中: カメラが水面より下に入ると、画素ごとに水面の裏と底を光線で探す。真上寄りは屈折で空と陸が、斜めは全反射で底が映る。途中の水の色、沈み込む気泡の雲、舞う砂、波で揺れる光の筋、浮き上がる気泡の粒を重ねる。レンズの途中に水面が来ると、上と下が同時に見える。
- 飛沫: 砕ける波先と岩への衝突で飛び出し、重力と空気抵抗で落ちる。水に落ちると波紋と泡になり、岩では跳ね返るかぬらす。
- 波紋: 水滴の輪と、岩や汀線で跳ね返る細かな波を波動方程式で解く。
- 岩礁の生き物: ムラサキイガイの集団は、水際の前後の、急でない岩に付く。地形の一部なので、水は貝をよけて流れる。海藻は1枚を9つの節をつないだひもとして GPU で動かし、流れになびき、水面に沿って寝て、水が引くと岩に張り付く(`src/shaders/weed.js`)。
- 流木: 長さに沿った5点で水と底を受け取り、浮き沈み、傾き、向きの変化を計算する。浅い側だけ砂につかえると、そこを軸に回る(`src/shaders/float.js`)。
- 砂: 粗・中・細の3粒径(0.35 / 0.20 / 0.08 mm)ごとに、底をこする力と砕波の乱れによる巻き上げ、流れによる移動、粒径と粘度で決まる速さの沈殿を計算する。水中の砂は濁りの雲として、近づくと1粒ずつの点としても見える。波打ち際の速く浅い流れでは底がまるごと流れ出し、水が砂色に濁る。
- 動く砂の地形: 砂浜の砂れんは固定の模様ではなく、流れで育ち、進み、強い流れでは平らにならされる。薄い引き波は斜めに交わる筋を刻む。巻き上げと沈殿で削れて積もり(1波で数 mm、積み重なって最大 ±15 mm)、その高さは水の流れにも戻る。強く洗われた所には重い黒い粒が残る。岩礁では岩の窪みにたまった砂だけが動く。

![濁った遡上 / 引き波 / 引いた後の砂の跡 / 濁り(橙)・堆積(緑)・侵食(紫)](docs/sediment.jpg)

- 光: 屈折、水による吸収、集光模様、空の反射。純白と純黒は出さない(出力は 18〜240/255 に収まる)。
- 描画: 位置 → 陰影 → 合成の3段。1画素につき陰影計算は1回だけ。

## 検査

```
npm run lint        # 整形の確認(直すのは npm run format。シェーダーは tools/fmt-glsl.mjs)
npm run typecheck   # 型定義と React の例
npm run build && npm test   # 配布物の検査。GPU なしでも動く。GPU を使うなら npm run test:gpu
```

同じ内容を GitHub Actions でも行う(`.github/workflows/ci.yml`)。

描画と計算を詳しく調べる道具。`npm run dev` と `node tools/browser.mjs` を起動した状態で:

```
node tools/check.mjs sand 16
node tools/check.mjs rock 16
node tools/embed-test.mjs
node tools/terrain.mjs                      # 8種の地形で、発散がないかと見え方(shots/terrain.jpg)
node tools/posters.mjs sand                # 同梱の静止画を作り直す(rock も)
node tools/murk.mjs sand 2                 # 濁りの広がり方と消え方、任意の色
node tools/sediment.mjs sand 2 [3,10,30]   # 時刻は省略可。 砂の濃度・底の増減・粒の数
node tools/fresh.mjs             # 開発サーバーが最新のコードを配信しているか
ONLY=sand,2,oblique node tools/fps.mjs 1440 900 2   # ONLY を省くと3場面
node tools/plume.mjs sand 3 3.6 4.8    # 波の下の縦の流れ(渦の数・縦の速さ・気泡の届く深さ)と、断面の図 shots/plume.png
node tools/foamcost.mjs sand 2 close   # 泡の質感の新旧で GPU 時間を比べる(BY=settle で、まだら/網目)
node tools/front2.mjs sand 3 2.8 3.7   # 波の前面の断面(水面の高さ・流速・泡の厚み)
node tools/adapt.mjs
node tools/stay.mjs sand 2         # 取り残された泡の模様が何mm動いたか(rock 3 5.0 なら岩礁・荒波を5秒から)
node tools/stayfade.mjs sand 2     # 取り残された泡の減り方の曲線(rock 3 4.6 なら岩礁・荒波)
node tools/stayview.mjs sand 2     # 同じことを最終の画面で確かめる(同じ場所の明るさの変わり方)
node tools/pop.mjs sand 2 4.4      # 泡の模様が急に切り替わっていないか(続く2コマの差)
node tools/xt.mjs 名前 sand 2 2.7 4.9  # 波と泡の動きのずれ(位置×時間の図 → shots/名前.jpg)
node tools/perf.mjs rock 3 medium
node tools/same.mjs sand 2 1,2 oblique,shore 5190 5188   # 2つの版を別々のポートで配信し、同じ絵になるか比べる(N=2 で2コマまとめ)
node tools/merge.mjs sand 2 8      # 気泡と砂粒を2コマまとめて進めても、泡や砂の量が偏らないか
node tools/load.mjs                # CPU の命令発行と GPU の終わりまでの時間を分けて測る
node tools/webgpu.mjs rock 3       # 水の流れの計算を WebGPU に移したときの速さと答えの差
node tools/change.mjs webgpu        # 設定を次々に変えて、エラーと長いコマを調べる
node tools/flash.mjs                # 開始・再開・やり直しのとき、壊れた絵が一瞬でも出ないか
node tools/tween.mjs rock 3 4 close   # 補ったコマを書き出す
node tools/cfl.mjs rock 13         # 水の計算の刻みの余裕を、波と砕け方の全組で調べる
node tools/stats.mjs sand 3 10     # まとめて計算しても、泡・ぬれ・砂の量が変わらないか
node tools/playab.mjs rock 3 close "W.setTween(false)" "W.setTween(3)"   # 再生しながら2つの設定の fps を比べる
node tools/passgpu.mjs rock 3 close   # WebGPU の処理ごとの GPU 時間
node tools/cost.mjs sand 2 oblique   # 要素を入れ切りして負荷を比べる
node tools/passes.mjs sand 2 medium 1000 625 inner shore   # 処理ごとの GPU 時間
```

撮影は `sh tools/shoot.sh 名前 '[{"scene":"sand","level":3,"t":[1.5],"views":["shore"]}]' 700 440 2`。途中で止まったページが残ると極端に遅くなるので、`node tools/clean.mjs` で閉じる。

流体計算をやり直すときは `node bake/flip.mjs`(5条件並列で約5分、`bake/out` に約500 MB)→ `node bake/fit.mjs`(約30秒、`src/wave-data.js` を書き換える)。処理ごとの GPU 時間は `node tools/passes.mjs rock 3`。

見比べの記録は `docs/review-log.md`、参照資料は `docs/references.md`。

## ライセンス

[MIT](LICENSE)、© 2026 miiol。商用でも使える。ビルドしたファイルの先頭にある著作権表示を残すか、`LICENSE` と `THIRD_PARTY_NOTICES.md` を添える。

右下の作者表示は任意で、`credit="off"` で消せる。自分の three.js シーンに組み込んで作者を載せる場合は「Water: GeoWater by miiol」で足りる。

[three.js](https://github.com/mrdoob/three.js)(単体版だけ)と、Mark Jarzynski と Marc Olano の乱数 [PCG3D](https://github.com/markjarzynski/PCG3D) を含む。どちらも MIT で、全文は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。参照した動画と写真は見ただけで、収録していない。
