# 参照した資料

## 動画(見え方の確認のみ。素材としては使っていない)

© University of South Florida, ClipVideo ETC(Florida Center for Instructional Technology)。教育・非商用の利用条件とクレジット表記がある。

- [3405 Close-Up Surf](https://etc.usf.edu/clipvideo/3405-close-up-surf)
- [3409 Foam on the Beach](https://etc.usf.edu/clipvideo/3409-foam-on-the-beach)
- [3410 Rippling Foam](https://etc.usf.edu/clipvideo/3410-rippling-foam)
- [3540 Gentle Waves and Rocks](https://etc.usf.edu/clipvideo/3540-gentle-waves-and-rocks)
- [3830 Waves on Stone](https://etc.usf.edu/clipvideo/3830-waves-on-stone)
- [3888 Water Splashing Against Rocks](https://etc.usf.edu/clipvideo/3888-water-splashing-against-rocks)

### 2回目の調整で追加(Wikimedia Commons、閲覧のみ)

| ファイル | 許諾 | 見た点 |
|---|---|---|
| Breaking wave in wavemaker.ogv | CC BY-SA 3.0 | 造波水路の側面。波頭の突き出しから低い段波まで |
| Schwallbrecher.webm | CC BY-SA 4.0 | 崩れ波。波頭の一部だけ白く、前面はオリーブ色に透ける |
| Water waves in Herzliya beach.webm | CC BY-SA 4.0 | 網目 → 虫食い → 点 と消える泡、青灰色 |
| Rocks-1350018, Dingle Peninsula(略).webm | CC BY-SA 4.0 | 遡上から引き波の泡、残る最大遡上線 |
| Oystercatcher-1013013(略) | CC BY-SA 4.0 | 段波前面の塊と影 |
| Plage d'Isola Rossa - 2017 - vagues.webm | CC0 | 岸近くの巻き波 |
| Portrait(略)Thotlakonda Beach.webm | CC BY-SA 4.0 | 岩場。泡は岩でなく水面の側 |
| 春の寄田海岸の波の様子.webm | CC BY-SA 4.0 | 一面の泡と穴 |
| Strong waves from hurricane Erin(略).webm | CC BY 4.0 | 遠景の巻き波 |

CG と分かったもの(Breaking of a wave reaching the beach.ogv)は基準から外した。

## 物性値の目安

数値は Gemini に調べさせたもの。論文の実在は下の一覧だけ DOI の登録情報で確認した。**本文の数値は未確認**なので、研究用途で引用するときは原典を確かめること。

| 項目 | 使った目安 |
|---|---|
| 遡上の速さ・水深 | 1〜5 m/s、0〜30 cm |
| 海水の動粘性 | 約 1.05e-6 m²/s |
| 濡れ/乾きの反射率比 | 0.5〜0.8(見え方を優先し砂は約0.4に設定) |
| 砂の透水係数 | 1e-5〜1e-3 m/s |
| 泡の反射率 | 0.20〜0.55 から約10秒で 0.03〜0.10 |
| 水の吸収(赤/緑/青) | 0.340 / 0.0565 / 0.0092 /m |

### 砂の巻き上げと沈殿

| 項目 | 使った式・目安 | 確かめた範囲 |
|---|---|---|
| 沈む速さ | Ferguson & Church (2004)、C1=18、C2=1 | 論文の実在は確認。式と係数は Gemini の回答と一致、本文は未確認 |
| 動き出す条件 | Soulsby (1997) の限界シールズ数 | 式は Gemini の回答と一致、原典は未確認 |
| 巻き上げ量 | van Rijn (1984) の 1.5 乗則。強い流れで過大になるため頭打ちにした | 論文の実在は確認。頭打ちの形は独自 |
| 濃度 | 遡上帯で数〜数十 g/L、波の先端で 40〜100 g/L 超 | Gemini の回答のみ、未確認 |
| 砂浜の模様の厚み | 1〜2 mm | Gemini の回答のみ、未確認 |

見え方は Wikimedia Commons の写真「Makena Big Beach, sand churned in breaking wave」(Nick Hoke、CC BY 3.0)を画面で見て比べた。素材には使っていない。

登録情報を確認できた論文:

- Ferguson & Church (2004) A Simple Universal Equation for Grain Settling Velocity. https://doi.org/10.1306/051204740933
- van Rijn (1984) Sediment Pick-Up Functions. https://doi.org/10.1061/(ASCE)0733-9429(1984)110:10(1494)
- Masselink & Puleo (2006) Swash-zone morphodynamics. https://doi.org/10.1016/j.csr.2006.01.015
- Callaghan, Deane & Stokes (2012) Observed variation in the decay time of oceanic whitecap foam. https://doi.org/10.1029/2012JC008147
- Jensen, Legakis & Dorsey (1999) Rendering of Wet Materials. https://doi.org/10.2312/EGWR/EGWR99/273-282
- Nolet et al. (2014) Measuring and Modeling the Effect of Surface Moisture on the Spectral Reflectance of Coastal Beach Sand. https://doi.org/10.1371/journal.pone.0112151
- Battjes (1974) Surf similarity. https://doi.org/10.9753/icce.v14.26 (砕け方が1つの相似パラメータで決まることを要旨で確認。崩れ波 0.5 未満、巻き波 0.5〜3.3 という境界値は Gemini の回答で、原典の本文では未確認)

## 泡の体積と水中の見え方(2026-12-28)

| 項目 | 値 | 確認 |
|---|---|---|
| 白波の実効反射率 | 可視域で約 22% | Gemini の調査後、要旨で確認。Koepke (1984) https://doi.org/10.1364/AO.23.001816 |
| 水中から見た臨界角 | 約 48.3°。それより外は全反射 | Gemini の調査後、本文で確認。https://www.oceanopticsbook.info/view/surfaces/level-2/fresnel-equations-for-polarization |
| 気泡の大きさの境目 | 半径約 1 mm | Gemini の回答のみ、出典のページを開けず未確認 |
| 段波の先端のうねり | 沿岸方向に約 0.2 m | Gemini の回答のみ、出典のページを開けず未確認 |

見え方は Wikimedia Commons の写真2枚を画面で見て比べた。素材には使っていない: 「Undersea bubble clouds」(気泡の雲の下面はこぶ状で青緑、水ぎわは暗い帯)、「Bubbles on seawater (Unsplash mxPgL7cG QQ)」(泡の裏は1粒ずつ逆光で光る)。


## 波打ち際の砂と地形の変化(2026-12-28)

| 項目 | 値 | 確認 |
|---|---|---|
| 遡上では先端に濁りが集まり、底から1〜2 cm より上ではほぼ一様。引き波では底のすぐ近くに集まる | - | Gemini の調査後、要旨で確認。Puleo et al. (2000) https://doi.org/10.1029/2000JC900024 |
| 菱形模様は cm の大きさで、水の流れと砂の移動の組み合わせで生じる。角度は主にフルード数で決まる | - | Gemini の調査後、要旨で確認。Devauchelle et al. (2010) https://doi.org/10.1029/2009JF001471 |
| 菱形模様の角度と高さ | 30〜45°、1〜数 mm | Gemini の回答のみ、未確認 |
| 1回の遡上・引き波での砂面の変化 | 多くは数 mm 以下、最大 +18 / −26 mm | Gemini の回答。論文の実在だけ確認。Turner et al. (2008) https://doi.org/10.1016/j.coastaleng.2008.09.009 |
| 濃度のピーク | 平均 90〜145 g/L | Gemini の回答。論文の実在だけ確認。Cáceres & Alsina (2012) https://doi.org/10.1016/j.csr.2012.04.004 |
| 砂れんが消えて平らになる条件 | シールズ数 約0.8〜1.0 | Gemini の回答。論文の実在だけ確認。O'Donoghue et al. (2006) https://doi.org/10.1016/j.coastaleng.2006.06.008 |

論文検索サービス Consensus は利用枠切れのため使っていない。

## ライセンス表示が必要なもの(2026-12-31 に確認)

| 使っているもの | ライセンス | 確認 |
|---|---|---|
| three.js(単体版とビュアーに同梱) | MIT | `node_modules/three/LICENSE` |
| PCG3D(`src/shaders/common.js` の `pcg3`) | MIT、Copyright 2020 Mark Jarzynski & Marc Olano | 配布元の LICENSE と `pcg3d.hlsl` を開き、定数と手順が同じことを確認。https://github.com/markjarzynski/PCG3D |

ほかに配布元の URL や移植の注記があるコードは、`src` を検索した範囲では見つからなかった。全文は `THIRD_PARTY_NOTICES.md`。
