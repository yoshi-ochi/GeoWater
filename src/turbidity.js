// 水の濁り。植物プランクトンと河川水を、光の「吸収 a」「後ろへの散乱 bb」「全部の散乱 b」[1/m] で表す。
// 色は塗らない。深い水の明るさ R と光の弱まり方 K は、シェーダーが2流近似(Kubelka-Munk)で a と bb から求めるので、
// 薄いうちは底が染まって見え、濃くなるほど水そのものの色になる。値は赤・緑・青(620 / 550 / 450 nm)の順。
// 値の根拠: 泥水の吸収は Babin ほか 2003 (JGR 108, 3211) の 0.041 m²/g (443 nm) と傾き 0.0123 /nm、散乱は Babin ほか 2003 (Limnol. Oceanogr. 48, 843) の
// 約 0.5 m²/g。腐植の分光の傾きは 0.0145 /nm。プランクトンは Bricaud ほか 1995 の高濃度側を目安に、種類ごとの色素に合わせ、後ろへの散乱は見た目で決めた。
// 量の単位: プランクトン = クロロフィル 100 mg/m³ あたり、河川水 = 懸濁物 100 mg/L あたり
export const PLANKTON = {
  green: { label: '緑藻', a: [0.55, 0.28, 1.25], bb: [0.15, 0.15, 0.15], b: 5 },
  diatom: { label: '珪藻', a: [0.33, 0.5, 1.45], bb: [0.09, 0.09, 0.09], b: 5 }, // 褐色の色素(フコキサンチン)が緑まで吸う
  red: { label: '赤潮', a: [0.3, 1.15, 1.8], bb: [0.12, 0.11, 0.11], b: 5 },
  milky: { label: '円石藻', a: [0.5, 0.16, 0.15], bb: [0.5, 0.5, 0.5], b: 25 }, // 石灰の殻が光を強く散らす。赤は水が吸う
};
export const RIVER = {
  clay: { label: '泥水', a: [0.55, 1.15, 3.8], bb: [1.0, 1.0, 1.05], b: 50 },
  red: { label: '赤土', a: [0.62, 2.6, 6.0], bb: [1.0, 1.0, 1.0], b: 50 },
  gray: { label: '雪解け', a: [1.15, 0.85, 1.0], bb: [1.3, 1.3, 1.35], b: 60 }, // 岩の粉。ほとんど吸わない
  humic: { label: '腐植', a: [1.15, 3.5, 15.0], bb: [0.2, 0.2, 0.2], b: 7 }, // 落ち葉などから溶け出た色。粒は少ない
};
export const MAX = { plankton: 1000, river: 1000 }; // 目盛り 1 のときの濃さ [mg/m³], [mg/L]
/** 目盛り 0〜1 → 濃さ。薄い側を細かく選べるよう2乗にする */
export const amount = (kind, v) => MAX[kind] * v * v;
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const deepR = (a, bb) => {
  const x = a / bb;
  return 1 + x - Math.sqrt(x * (x + 2));
};
/** 種類の名前か #rrggbb を光学の値にする。任意の色は、深い水がその色に見える吸収を逆算する */
export function optics(kind, color) {
  const T = kind === 'river' ? RIVER : PLANKTON,
    first = Object.keys(T)[0];
  if (Object.hasOwn(T, color)) return { name: color, ...T[color] };
  const m = /^#?([0-9a-f]{6})$/i.exec(color || '');
  if (!m) return { name: first, ...T[first] };
  const base = kind === 'river' ? { bb: 1, b: 50 } : { bb: 0.15, b: 6 },
    rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  return {
    name: '#' + m[1].toLowerCase(),
    label: '自由',
    a: rgb.map((c) => {
      const r = Math.min(0.62, Math.max(0.012, lin(c)));
      return (base.bb * (1 - r) ** 2) / (2 * r);
    }),
    bb: [base.bb, base.bb, base.bb],
    b: base.b,
  };
}
/** 深い水の見た目に近い色(操作画面の見本用) */
export const swatch = (o) =>
  '#' +
  o.a
    .map((a, i) =>
      Math.round(255 * srgb(Math.min(1, deepR(a, o.bb[i]) * 1.15)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
/** 白い板が見えなくなるまでの、おおよその水の厚み [m]。濁りがなければ Infinity */
export function visibility(parts) {
  // parts = [[光学の値, 濃さの倍率], ...]
  let a = 0,
    bb = 0,
    b = 0;
  for (const [o, k] of parts) {
    a += o.a[1] * k;
    bb += o.bb[1] * k;
    b += o.b * k;
  }
  return a + b > 0 ? 4 / (Math.sqrt(a * (a + 2 * bb)) + VEIL * b) : Infinity;
}
export const VEIL = 0.5; // 散乱のうち、底の模様を隠すのに効く割合。前へ少しだけ曲がる光は像をほとんど崩さない
// 場 tGround の z = プランクトン, w = 河川水(どちらも上の単位の何倍か)。流れに乗って運ばれる
export const WATER_FN = /* glsl */ `
uniform vec4 uPlk[2], uRiv[2]; // [0] = (吸収 rgb, 像を隠す散乱), [1] = (後ろへの散乱 rgb, -)
uniform float uTurb; uniform vec2 uMurkC; /* 平均の濃さ */ vec3 wAbs, wSca; float wVeil, wF; // 吸収, 深い水の色, 像を隠す散乱[1/m], 濁りが占める割合
void setWater(vec2 c) {
  wAbs = uAbsorb; wSca = uScatter; wVeil = 0.0; wF = 0.0; if (uTurb < 0.5 || c.x + c.y < 1e-4) return;
  vec3 a = c.x * uPlk[0].rgb + c.y * uRiv[0].rgb, bb = max(c.x * uPlk[1].rgb + c.y * uRiv[1].rgb, 1e-5), x = a / bb, R = 1.0 + x - sqrt(x * (x + 2.0)), K = sqrt(a * (a + 2.0 * bb));
  wVeil = c.x * uPlk[0].w + c.y * uRiv[0].w; vec3 k = K + wVeil; wSca = (uScatter * uAbsorb + R * k) / (uAbsorb + k); wAbs = uAbsorb + K; wF = k.g / (uAbsorb.g + k.g);
}
`;
