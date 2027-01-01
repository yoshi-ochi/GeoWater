// 水に浮かぶ物の形。距離の式を滑らかにつなぎ、格子から面を取り出す(surface nets)。単位は m
// アヒルは +x が前、y = 0 が喫水線。流木は x が長さの向き、y = 0 が芯
const len = Math.hypot;
const el = (x, y, z, a, b, c) => {
  const k0 = len(x / a, y / b, z / c),
    k1 = len(x / (a * a), y / (b * b), z / (c * c));
  return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(a, b, c);
};
const mn = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
function duck(x, y, z) {
  const w = Math.abs(z);
  let d = el(x, y - 0.0085, z, 0.0415, 0.0245, 0.031);
  d = mn(d, el(x + 0.0375, y - 0.0245, z, 0.015, 0.0085, 0.013), 0.022); // 尾
  d = mn(d, el(x - 0.016, y - 0.02, z, 0.022, 0.019, 0.022), 0.012); // 胸
  d = mn(d, len(x - 0.022, y - 0.05, z) - 0.0215, 0.013); // 頭
  {
    const c = 0.94,
      s = 0.34,
      X = x + 0.006,
      Y = y - 0.0165;
    d = mn(d, el(X * c - Y * s, X * s + Y * c, w - 0.0275, 0.023, 0.0115, 0.0068), 0.0045);
  } // 羽
  d = mn(
    d,
    Math.min(el(x - 0.0455, y - 0.0475, z, 0.015, 0.0044, 0.0112), el(x - 0.044, y - 0.043, z, 0.011, 0.0036, 0.009)),
    0.0018,
  ); // くちばし
  const f = -(y + 0.0135),
    h = Math.max(0.006 - Math.abs(d - f), 0) / 0.006;
  return Math.max(d, f) + h * h * 0.006 * 0.25; // 平らな底
}
// 流木: 波に磨かれて丸くなった枝。ゆるく曲がり、折れた小枝の根元が残る
function wood(x, y, z) {
  const Y = y - 0.007 * Math.cos(x * 15 + 0.6),
    Z = z - 0.011 * Math.sin(x * 11 - 0.4),
    a = Math.atan2(Y, Z),
    t = (x + WOOD_L) / (2 * WOOD_L);
  const r =
    0.0163 -
    0.0062 * t +
    0.0011 * Math.sin(x * 47 + 2 * a) +
    0.0008 * Math.sin(3 * a + x * 23) +
    0.0024 * Math.exp(-(((x - 0.045) / 0.013) ** 2));
  const cap = Math.max(Math.abs(x + 0.004 * Math.sin(2 * a) + 0.003 * Math.cos(3 * a)) - WOOD_L * 0.97, 0);
  let d = len(Y, Z, cap * 1.7) - r;
  const stub = (px, dy, dz, l, r0) => {
    const c = Math.min(l, Math.max(0, (x - px) * 0.42 + Y * dy + Z * dz)); // 幹から斜めに出る小枝
    return len(x - px - c * 0.42, Y - c * dy, Z - c * dz) - r0 * (1 - (0.35 * c) / l);
  };
  d = mn(d, stub(0.042, 0.62, 0.66, 0.043, 0.0058), 0.009);
  return mn(d, stub(-0.07, 0.35, -0.84, 0.024, 0.0049), 0.008);
}
export const WOOD_L = 0.17; // 芯の長さの半分[m]
export const duckMesh = () => nets(duck, [-0.06, -0.019, -0.042], [50, 40, 36], 0.0024);
export const woodMesh = () => nets(wood, [-0.184, -0.045, -0.054], [123, 30, 35], 0.003);
function nets(sdf, o, n, s) {
  const at = (i, j, k) => (k * (n[1] + 1) + j) * (n[0] + 1) + i;
  const v = new Float32Array((n[0] + 1) * (n[1] + 1) * (n[2] + 1));
  for (let k = 0; k <= n[2]; k++)
    for (let j = 0; j <= n[1]; j++)
      for (let i = 0; i <= n[0]; i++) v[at(i, j, k)] = sdf(o[0] + i * s, o[1] + j * s, o[2] + k * s);
  const P = [],
    N = [],
    I = [],
    id = new Int32Array(v.length).fill(-1),
    E = [
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
      [0, 2],
      [1, 3],
      [4, 6],
      [5, 7],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ];
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) {
        const c = [];
        let m = 0;
        for (let q = 0; q < 8; q++) {
          c[q] = v[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))];
          if (c[q] < 0) m |= 1 << q;
        }
        if (!m || m === 255) continue;
        let x = 0,
          y = 0,
          z = 0,
          t = 0;
        for (const [a, b] of E)
          if (c[a] < 0 !== c[b] < 0) {
            const f = c[a] / (c[a] - c[b]);
            x += (a & 1) + ((b & 1) - (a & 1)) * f;
            y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * f;
            z += (a >> 2) + ((b >> 2) - (a >> 2)) * f;
            t++;
          }
        const X = o[0] + (i + x / t) * s,
          Y = o[1] + (j + y / t) * s,
          Z = o[2] + (k + z / t) * s,
          e = 6e-4;
        let a = sdf(X + e, Y, Z) - sdf(X - e, Y, Z),
          b = sdf(X, Y + e, Z) - sdf(X, Y - e, Z),
          g = sdf(X, Y, Z + e) - sdf(X, Y, Z - e);
        const l = len(a, b, g) || 1;
        id[at(i, j, k)] = P.length / 3;
        P.push(X, Y, Z);
        N.push(a / l, b / l, g / l);
      }
  const quad = (a, b, c, d, f) => {
    if (Math.min(a, b, c, d) < 0) return;
    if (f) I.push(a, b, c, a, c, d);
    else I.push(a, c, b, a, d, c);
  };
  for (let k = 1; k < n[2]; k++)
    for (let j = 1; j < n[1]; j++)
      for (let i = 1; i < n[0]; i++) {
        const q = v[at(i, j, k)] < 0;
        if (q !== v[at(i + 1, j, k)] < 0)
          quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], q);
        if (q !== v[at(i, j + 1, k)] < 0)
          quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], q);
        if (q !== v[at(i, j, k + 1)] < 0)
          quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], q);
      }
  return { position: new Float32Array(P), normal: new Float32Array(N), index: new Uint16Array(I) };
}
