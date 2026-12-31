// アヒルの形。距離の式を滑らかにつなぎ、格子から面を取り出す(surface nets)。単位は m、+x が前、y = 0 が喫水線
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
function sdf(x, y, z) {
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
export function duckMesh(s = 0.0024) {
  const o = [-0.06, -0.019, -0.042],
    n = [50, 40, 36],
    at = (i, j, k) => (k * (n[1] + 1) + j) * (n[0] + 1) + i;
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
