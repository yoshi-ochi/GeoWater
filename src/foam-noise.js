import * as THREE from 'three';
/** 泡のかたまりの立体模様(48^3、くり返し可能)。R = 大小の丸い盛り上がり, G = 細かな気泡 */
export function foamNoise(n = 48) {
  const rnd = (x, y, z, s) => {
    let h =
      Math.imul(x + 1, 374761393) ^
      Math.imul(y + 1, 668265263) ^
      Math.imul(z + 1, 2147483647 - 58) ^
      Math.imul(s + 1, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const cells = (m, s) => {
    const c = new Float32Array(m * m * m * 4);
    let i = 0;
    for (let z = 0; z < m; z++)
      for (let y = 0; y < m; y++)
        for (let x = 0; x < m; x++) {
          c[i++] = rnd(x, y, z, s);
          c[i++] = rnd(x, y, z, s + 1);
          c[i++] = rnd(x, y, z, s + 2);
          c[i++] = 0.46 + 0.38 * rnd(x, y, z, s + 3);
        }
    return c;
  };
  const dome = (c, m, px, py, pz) => {
    // 近くの球のうち、いちばん外へ出ているもの
    px *= m;
    py *= m;
    pz *= m;
    const ix = Math.floor(px),
      iy = Math.floor(py),
      iz = Math.floor(pz);
    let b = 0;
    for (let k = -1; k < 2; k++)
      for (let j = -1; j < 2; j++)
        for (let i = -1; i < 2; i++) {
          const q = ((((iz + k + m) % m) * m + ((iy + j + m) % m)) * m + ((ix + i + m) % m)) * 4,
            dx = ix + i + c[q] - px,
            dy = iy + j + c[q + 1] - py,
            dz = iz + k + c[q + 2] - pz,
            r = c[q + 3],
            v = 1 - (dx * dx + dy * dy + dz * dz) / (r * r);
          if (v > b) b = v;
        }
    return Math.sqrt(b);
  };
  const A = cells(4, 1),
    B = cells(9, 11),
    C = cells(16, 21),
    d = new Uint8Array(n * n * n * 2);
  let o = 0;
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const X = (x + 0.5) / n,
          Y = (y + 0.5) / n,
          Z = (z + 0.5) / n;
        const b = dome(B, 9, X, Y, Z);
        d[o++] = 255 * (0.84 * dome(A, 4, X, Y, Z) + 0.16 * b);
        d[o++] = 255 * dome(C, 16, X, Y, Z);
      }
  const t = new THREE.Data3DTexture(d, n, n, n);
  t.format = THREE.RGFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
