// 利用者の地形を、計算に使える高さの表(m、平均水面が 0)にそろえる
import * as THREE from 'three';

// 計算する範囲。x は沖から岸、見えるのは -1〜1 で、-1.25〜-1 は波を起こす隠れた帯。z は岸に沿う向き
const X0 = -1.25,
  X1 = 1,
  Z0 = -1,
  Z1 = 1;
const W = 576,
  H = 512; // 約 4 mm おき
export const TERRAIN_LIMITS = { min: -0.36, max: 0.4 }; // 水の計算が安定し、断面の箱に収まる高さ
const OFFSHORE = -0.12; // 波を起こす帯に最低限要る深さ
const SEAM = 0.15; // 手前と奥の端をつなぐ幅。水は z の両端でつながっている

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 表を双線形で読む。1列目が沖(x = -1)、1行目が奥(z = -1) */
function gridSampler({ data, width, height, scale = 1, offset = 0 }) {
  if (!(width >= 2 && height >= 2) || !data || data.length < width * height)
    throw new TypeError('GeoWater: terrain grid needs data (width * height values), width >= 2 and height >= 2');
  return (x, z) => {
    const u = Math.min(1, Math.max(0, (x + 1) / 2)) * (width - 1),
      v = Math.min(1, Math.max(0, (z + 1) / 2)) * (height - 1);
    const i = Math.min(width - 2, Math.floor(u)),
      j = Math.min(height - 2, Math.floor(v)),
      a = u - i,
      b = v - j,
      k = j * width + i;
    return (
      ((data[k] * (1 - a) + data[k + 1] * a) * (1 - b) + (data[k + width] * (1 - a) + data[k + width + 1] * a) * b) * scale +
      offset
    );
  };
}

/** 関数 (x, z) => 高さ[m] か、表 { data, width, height } から、描画に渡すテクスチャと海岸の性質を作る */
export function buildTerrain(source) {
  const f = typeof source === 'function' ? source : gridSampler(source || {});
  const h = new Float32Array(W * H);
  let min = Infinity,
    max = -Infinity;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const v = +f(X0 + ((i + 0.5) / W) * (X1 - X0), Z0 + ((j + 0.5) / H) * (Z1 - Z0));
      if (!Number.isFinite(v)) throw new RangeError('GeoWater: terrain height must be a finite number (metres)');
      min = Math.min(min, v);
      max = Math.max(max, v);
      h[j * W + i] = Math.min(TERRAIN_LIMITS.max, Math.max(TERRAIN_LIMITS.min, v));
    }
  let seam = 0;
  const n = Math.round((SEAM / (Z1 - Z0)) * H);
  for (let i = 0; i < W; i++) {
    // z の両端の段差を、端に近いほど強く寄せて消す。もとから合っていれば何も変わらない
    const a = h[i],
      b = h[(H - 1) * W + i],
      d = (b - a) / 2;
    seam = Math.max(seam, Math.abs(b - a));
    for (let j = 0; j < n; j++) {
      const w = 1 - smooth(0, n, j);
      h[j * W + i] += d * w;
      h[(H - 1 - j) * W + i] -= d * w;
    }
    const x = X0 + ((i + 0.5) / W) * (X1 - X0),
      k = 1 - smooth(-1.15, -1.0, x);
    if (k > 0) for (let j = 0; j < H; j++) h[j * W + i] += Math.min(0, OFFSHORE - h[j * W + i]) * k;
  }
  const t = new THREE.DataTexture(h, W, H, THREE.RedFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return { texture: t, ...shape(h), min, max, clamped: min < TERRAIN_LIMITS.min || max > TERRAIN_LIMITS.max, seam };
}

// 波の砕け方を決めるための、岸に沿って平均した勾配と汀線の位置
function shape(h) {
  const p = new Float64Array(W);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) p[i] += h[j * W + i] / H;
  let shore = 0.1,
    s = 0,
    n = 0,
    found = false;
  for (let i = 1; i < W; i++) {
    const x = X0 + (i / W) * (X1 - X0);
    if (x < -1) continue;
    if (!found && p[i - 1] <= 0 && p[i] > 0) {
      shore = x;
      found = true;
    }
    const y = p[i];
    if (y > -0.13 && y < 0.05) {
      s += ((p[i] - p[i - 1]) / (X1 - X0)) * W;
      n++;
    }
  }
  return { slope: Math.min(0.35, Math.max(0.05, n > 8 ? s / n : 0.138)), shore };
}

/** 白黒の高さ画像を読む。黒 = min[m]、白 = max[m]。画像の左が沖、上が奥 */
export async function loadTerrain(url, { min = -0.25, max = 0.15 } = {}) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const width = Math.min(512, img.naturalWidth),
    height = Math.min(512, img.naturalHeight);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, width, height);
  const px = g.getImageData(0, 0, width, height).data;
  let a = new Float32Array(width * height),
    b = new Float32Array(width * height);
  for (let i = 0; i < a.length; i++) a[i] = min + ((px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 765) * (max - min);
  // 8bit の画像は高さが階段になるので、隣どうしをならす
  for (let q = 0; q < 6; q++) {
    const sx = q % 2 ? 1 : 0,
      sy = 1 - sx;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const at = (d) => a[Math.min(height - 1, Math.max(0, y + d * sy)) * width + Math.min(width - 1, Math.max(0, x + d * sx))];
        b[y * width + x] = 0.25 * at(-1) + 0.5 * at(0) + 0.25 * at(1);
      }
    [a, b] = [b, a];
  }
  return { data: a, width, height };
}
