// 全シェーダー共通。座標: x = 岸沖方向(+x が陸)、z = 沿岸方向(周期 2m)、y = 上。単位は m。
export const DOMAIN = { minX: -1.25, minZ: -1, sizeX: 2.25, sizeZ: 2 };

export const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
#define PI 3.14159265359
#define CYC 0.9 // さざ波と気泡の細部の移流座標を張り替える周期[s]
const vec2 DOM_MIN = vec2(-1.25, -1.0);
const vec2 DOM_SIZE = vec2(2.25, 2.0);
vec2 toUV(vec2 p) { return (p - DOM_MIN) / DOM_SIZE; }
vec2 toWorld(vec2 uv) { return DOM_MIN + uv * DOM_SIZE; }
// 移流座標の 2 相それぞれの、張り替えの番号から決まる乱数(同じ模様へ戻らないようにする)と、張り替えてからの時間[s]
vec2 cycSeed(float t) {
  vec2 n = floor(t / CYC + vec2(0.0, 0.5));
  return fract(n * 0.6180340 + vec2(0.0, 0.37));
}
// 強く引き伸ばされる所の短い周期の2相: (経過 xy[秒, 中央が0], 張り替え番号の乱数 zw)。毎回別の模様にして、進んでは戻る動きを防ぐ
#define CYC2 0.42
vec4 cyc2(float t) {
  vec2 g = t / CYC2 + vec2(0.0, 0.5);
  return vec4((fract(g) - 0.5) * CYC2, fract(sin(floor(g) * vec2(12.99, 78.23) + 1.7) * 437.58));
}
// 泡が地面に取り残された度合い。水が薄く、岸へ寄せていない所で 1 になる。速く流れる膜ほど、薄くなるまで泡を運ぶ
float stickOf(float h, vec2 u) {
  float a = mix(3.5e-3, 1.8e-3, smoothstep(0.10, 0.50, length(u)));
  return smoothstep(a, 0.5 * a, h) * (1.0 - smoothstep(0.10, 0.30, u.x) * smoothstep(1.0e-4, 4.0e-4, h));
}
vec2 cycAge(float t) { return fract(t / CYC + vec2(0.0, 0.5)) * CYC; }
// 水中の気泡: TINT = 気泡に散らされて水と砂を通ってきた光の色, WHITE = 気泡そのもの
#define AIR_TINT (uScene == 0 ? vec3(0.560, 0.462, 0.318) : vec3(0.330, 0.455, 0.420))
#define AIR_WHITE (uScene == 0 ? vec3(0.90, 0.885, 0.835) : vec3(0.76, 0.83, 0.815))
float sat(float x) { return clamp(x, 0.0, 1.0); }
float sq(float x) { return x * x; }
// 1回で進めるコマ数(1/60秒が1)。重い端末では水中の気泡と砂粒を2コマぶんまとめて進めるので、1回あたりで決めた割合や乱数をこれで合わせる
#define STEPS max(floor(uDt * 60.0 + 0.5), 1.0)
// 1回ごとに乱数で揺らす速さの補正。なます速さ k[1/s] のとき、揺れの大きさがまとめ方によらず同じになる
float kickOf(float dt, float k) { return dt > 0.017 ? sqrt((1.0 - exp(-2.0 * k * dt)) / (1.0 - exp(-k / 30.0))) : 1.0; }
`;

// 水面の段差(段波、引き波と次の波がぶつかる跳水)。計算格子では 1〜2 マスの崖になるので、その場で見つけて幅のある泡の斜面として扱う
// 戻り値 = (段差の進む速さ xz[m/s], 強さ, 段差の高さ[m])。速さは前後の水量の釣り合い c = (h1 u1 - h2 u2) / (h1 - h2)
export const JUMP_FN = /* glsl */ `
float etaS(vec4 s) { return s.x + s.w; }
vec4 jumpAt(vec2 uv) {
  vec2 e = 1.0 / vec2(textureSize(tState, 0));
  const float R = 7.5;
  vec2 g = vec2(etaS(textureLod(tState, uv - vec2(R * e.x, 0.0), 0.0)) - etaS(textureLod(tState, uv + vec2(R * e.x, 0.0), 0.0)),
      etaS(textureLod(tState, uv - vec2(0.0, R * e.y), 0.0)) - etaS(textureLod(tState, uv + vec2(0.0, R * e.y), 0.0)));
  float J = length(g);
  if (J < 0.014) return vec4(0.0);
  // 落差は 3 マス分、位置は重心で見る。1 マスだけ見ると、崖が格子をまたぐたびに判定が明滅し、波が折れて見える
  vec2 n = g / J;
  vec4 a = textureLod(tState, uv - n * R * e, 0.0), s = a, z = a;
  float pv = etaS(a), pw = pv, md = 0.0, at_ = 0.0, ws = 1e-9;
  for (int i = -4; i <= 5; i++) {
    float r = float(i) * 1.5;
    s = textureLod(tState, uv + n * r * e, 0.0);
    float v = etaS(s), d = max(pv - v, 0.0), w = d * d;
    md = max(md, pw - v);
    at_ += w * (r - 0.75);
    ws += w;
    pw = pv;
    pv = v;
  }
  at_ /= ws;

  J = etaS(a) - etaS(s);
  float k = smoothstep(0.009, 0.022, md) * smoothstep(0.34, 0.60, md / max(J, 1e-3)) * smoothstep(7.2, 3.0, abs(at_)) *
      smoothstep(0.012, 0.028, J) * smoothstep(0.008, 0.02, a.x);
  if (k <= 0.0) return vec4(0.0);
  float c = (dot(a.yz, n) - dot(s.yz, n)) / max(a.x - s.x, 0.012);
  return vec4(clamp(c, -1.2, 2.4) * n, k, J);
}
`;

// pcg3 は PCG3D(Copyright 2020 Mark Jarzynski & Marc Olano、MIT)を GLSL に移したもの。全文は THIRD_PARTY_NOTICES.md
export const NOISE = /* glsl */ `
// 値は常に 0。ループ展開を止めてコンパイルを速くする
uniform int uZero;
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec2 p, int s) { return vec3(pcg3(uvec3(ivec3(p, s) + 32768))) * (1.0 / 4294967295.0); }
int imod(int a, int n) {
  n = max(n, 1);
  int r = a % n;
  return r < 0 ? r + n : r;
}
ivec2 wrapCell(ivec2 c, ivec2 per) {
  if (per.x > 0) c.x = imod(c.x, per.x);
  if (per.y > 0) c.y = imod(c.y, per.y);
  return c;
}
// 周期付き勾配ノイズ(per = 0 で非周期)
float gnoise(vec2 p, ivec2 per, int seed) {
  ivec2 i = ivec2(floor(p));
  vec2 f = p - vec2(i);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float v[4];
  for (int k = 0; k < 4 + uZero; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    float a = hash3(wrapCell(i + o, per), seed).x * 6.2831853;
    v[k] = dot(vec2(cos(a), sin(a)), f - vec2(o));
  }
  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y) * 1.5;
}
float fbm(vec2 p, ivec2 per, int oct, float gain, int seed) {
  float a = 1.0, s = 0.0;
  for (int i = 0; i < oct + uZero; i++) {
    s += a * gnoise(p, per, seed + i * 17);
    p *= 2.0;
    per *= 2;
    a *= gain;
  }
  return s;
}
float ridged(vec2 p, ivec2 per, int oct, float gain, int seed) {
  float a = 1.0, s = 0.0, n = 0.0;
  for (int i = 0; i < oct + uZero; i++) {
    s += a * (1.0 - abs(gnoise(p, per, seed + i * 31)) * 1.8);
    n += a;
    p *= 2.0;
    per *= 2;
    a *= gain;
  }
  return s / n;
}
struct Cell {
  float f1;
  float f2;
  float edge;
  ivec2 id;
  vec2 d;
};
// 周期付き Worley。edge はセル境界までの正確な距離
Cell worley(vec2 p, ivec2 per, float jit, int seed) {
  ivec2 b = ivec2(floor(p));
  vec2 f = p - vec2(b);
  Cell c;
  c.f1 = 9.0;
  c.f2 = 9.0;
  c.edge = 9.0;
  ivec2 bo = ivec2(0);
  for (int y = -1; y <= 1 + uZero; y++) for (int x = -1; x <= 1 + uZero; x++) {
    ivec2 o = ivec2(x, y);
    ivec2 id = wrapCell(b + o, per);
    vec2 r = vec2(o) + 0.5 + (hash3(id, seed).xy - 0.5) * jit - f;
    float d = dot(r, r);
    if (d < c.f1) {
      c.f2 = c.f1;
      c.f1 = d;
      c.id = id;
      c.d = r;
      bo = o;
    } else if (d < c.f2) c.f2 = d;
  }
  for (int y = -2; y <= 2 + uZero; y++) for (int x = -2; x <= 2 + uZero; x++) {
    ivec2 o = bo + ivec2(x, y);
    ivec2 id = wrapCell(b + o, per);
    vec2 r = vec2(o) + 0.5 + (hash3(id, seed).xy - 0.5) * jit - f;
    vec2 e = r - c.d;
    if (dot(e, e) > 1e-5) c.edge = min(c.edge, dot(0.5 * (c.d + r), normalize(e)));
  }
  c.f1 = sqrt(c.f1);
  c.f2 = sqrt(c.f2);
  return c;
}
`;

export const FULLSCREEN_VS = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// ---- 水中の気泡に共通の式(air.js, render.js, under.js で使う) ----
export const AIR_FN = /* glsl */ `
// 立体模様の画素の角を見せない
vec3 smoothQ(vec3 q) {
  q = q * 48.0 - 0.5;
  vec3 i = floor(q), f = q - i;
  return (i + f * f * (3.0 - 2.0 * f) + 0.5) / 48.0;
}
vec3 tilt(vec3 q) { return mat3(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60) * q; }
// もやの塊の模様。向きを斜めにして波打たせ、くり返しの並びを見せない
vec3 cloudQ(vec3 q) {
  q.xz = mat2(0.82, 0.57, -0.57, 0.82) * q.xz + 0.045 * sin(q.zx * vec2(11.0, 13.7) + vec2(0.0, 2.0)) + 0.09 *
      sin(q.zx * vec2(4.3, 3.1) + 1.0);
  return vec3(q.x + 0.35 * q.y, q.y * 1.3 + 0.21 * q.x, q.z);
}
// 波が水をかき混ぜる強さ。空気を取り込んだばかりの所(A.x)と、気泡の残る浅瀬で大きい
float airStir(vec3 A, float h) { return sat(0.60 * A.x + 0.45 * A.y * smoothstep(0.065, 0.020, h)); }
// 深さ dz に漂っていられる気泡の大きさの上限(0 = 微細だけ, 1 = 大きい泡まで)。大きい泡ほど速く浮くので、よくかき混ざる所でしか深くへ届かない
float airBig(vec3 A, float dz, float h) {
  float w = airStir(A, h);
  return w * exp(-sq(dz / (0.012 + 0.044 * w)));
}
// 水面から dz 下での濃さ[1/m]。大きい泡は水面近くに集まり、細かい泡は深くまで漂うが、深いほど薄れる。まばらになった細かい泡は、水を濁らせず粒としてだけ見える
float airThin(float dz) { return 1.0 / (1.0 + sq(dz / 0.055)); }
float airAt(vec3 A, float dz, float h) {
  float d = clamp(A.z, 0.006, max(h, 0.006)), z = dz / d, y = dz / max(h, 0.006);
  return (A.x * 1.45 * exp(-1.4 * z * z) + A.y * sat(0.30 + 1.1 * A.y) * 1.25 * exp(-0.7 * z)) / d * airThin(dz) *
      smoothstep(1.25, 0.80, y);
}
`;
// ---- 砕けた波の下の3次元の格子(plume.js)。12 層を 4×3 枚のタイルに並べた1枚の絵として持つ。s = 底から水面までの割合 ----
export const PLUME_FN = /* glsl */ `
const ivec3 PN = ivec3(160, 128, 12);
const vec2 PT = vec2(164.0, 132.0), PS = vec2(656.0, 396.0);
vec2 plXY(vec2 uv) {
  return vec2(clamp(uv.x * float(PN.x), 0.5, float(PN.x) - 0.5), fract(uv.y) * float(PN.y)) + 2.0;
}
vec4 plSlice(sampler2D t, vec2 p, float l) {
  return textureLod(t, (p + vec2(mod(l, 4.0), floor(l / 4.0)) * PT) / PS, 0.0);
}
vec4 plume(sampler2D t, vec2 uv, float s) {
  float l = clamp(s * float(PN.z) - 0.5, 0.0, float(PN.z - 1)), l0 = min(floor(l), float(PN.z - 2));
  vec2 p = plXY(uv);
  return mix(plSlice(t, p, l0), plSlice(t, p, l0 + 1.0), l - l0);
}
`;
// 並んだ気泡(NOISE と gPx が要る)。cs = 升目の大きさ[m], p = 気泡のある割合。x = 覆う割合, y = 明るさ(縁が銀色で、光の点が1つ)。粒が画素より小さい遠目でも、面を白く塗らない
export const BEADS_FN = /* glsl */ `
// 粒の模様を運ぶ速さ。前後 9cm でならし、速さが急に変わる所では運ぶ量を抑えて、粒が引き伸ばされないようにする
vec2 beadFlow(vec2 uv) {
  const vec2 e = vec2(0.02, 0.0);
  vec2 a = textureLod(tFoamK, uv - 2.0 * e, 0.0).zw, b = textureLod(tFoamK, uv - e, 0.0).zw, c = textureLod(tFoamK, uv, 0.0).zw,
      d = textureLod(tFoamK, uv + e, 0.0).zw, f = textureLod(tFoamK, uv + 2.0 * e, 0.0).zw;
  return (a + 2.0 * b + 3.0 * c + 2.0 * d + f) / (9.0 + 3.0 * (length(f - a) + length(d - b)) / 0.135);
}
// 流れの差で模様の座標が歪んだとき、歪みを打ち消して粒を丸く描くための行列。G = 運ぶ量の傾き
mat2 unbend(mat2 G) {
  mat2 J = mat2(1.0) - G;
  float d = determinant(J);
  d = d < 0.0 ? min(d, -0.12) : max(d, 0.12);
  float s = min(sqrt(dot(J[0], J[0]) + dot(J[1], J[1])), 3.0);
  return mat2(J[1].y, -J[0].y, -J[1].x, J[0].x) / d * max(s * 0.7071, 1.0);
}
vec2 beads(vec2 q, float cs, int sd, float p, mat2 M) {
  vec2 r = vec2(0.0, 0.8), g = mat2(0.80, 0.60, -0.60, 0.80) * q / cs + 0.45 * sin(q.yx / cs * vec2(0.37, 0.31) + float(sd));
  float px = gPx / cs, fd = smoothstep(0.55, 0.22, px);
  if (fd > 0.01) {
    g.x += 0.5 * mod(floor(g.y), 2.0);
    vec3 h = hash3(ivec2(floor(g)), sd), h2 = hash3(ivec2(floor(g)), sd + 17);
    float R = mix(0.12, 0.46, h.z * h.z);
    vec2 e = (fract(g) - 0.5 - (h.xy - 0.5) * (1.0 - 2.0 * R)) / R;
    e = mat2(0.80, 0.60, -0.60, 0.80) * (M * (e * mat2(0.80, 0.60, -0.60, 0.80)));
    float d = length(e), c = sat((1.0 - d) * R / max(px, 1e-3) + 0.5) * smoothstep(0.0, 0.12, p - h2.x);
    r = vec2(c, 0.62 + 0.42 * smoothstep(0.35, 0.90, d) + 0.7 * smoothstep(0.42, 0.12, length(e - vec2(-0.25, 0.40))));
  }
  return mix(vec2(0.07 * p, 0.85), r, fd);
}
`;

// 取り残された泡が弾ける時期(NOISE が要る)。地図(lace.js)と画面(render.js)で同じ泡を指す
export const POP_FN = /* glsl */ `
#define POP_C 0.0030 // 泡1つの差し渡し[m]
#define POP_T 0.10   // 弾けきるまで[秒]
// 弾ける時期(寿命のどこか)。隣どうしが続けて弾けるよう、2cmほどのまとまりでも揃える。どちらも一様乱数なので、全体の減り方は 1 - 経過^3 のまま
float popAt(ivec2 id, float r) {
  float x = 0.6 * r + 0.4 * hash3(ivec2(floor((vec2(id) + r) * POP_C / 0.021)), 41).x, y = 1.0 - x;
  x = x < 0.4 ? x * x / 0.48 : y < 0.4 ? 1.0 - y * y / 0.48 : (x - 0.2) / 0.6;
  return pow(x, 1.0 / 3.0);
}
// 取り残された泡の1粒。c.xy = 中心からの向き, c.z = 中心0〜縁1(1より外は泡どうしの隙間), c.w = 弾けるまでの熟し具合。返り値 = 残っている割合
float popCell(vec2 p, float u, float life, out vec4 c) {
  vec2 q = p / POP_C;
  ivec2 g = ivec2(floor(q)), i1 = g, i2 = g;
  vec2 f = q - vec2(g), v1 = vec2(0.0);
  float d1 = 9.0, d2 = 9.0, r1 = 0.0, r2 = 0.0, R1 = 0.6;
  // w = 粒の大きさの違い
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 o = ivec2(i, j);
    vec3 h = hash3(g + o, 23);
    vec2 v = vec2(o) + 0.5 + (h.xy - 0.5) * 0.8 - f;
    float w = 0.40 * (fract(h.x * 13.7 + h.y * 5.1) - 0.6), d = length(v) - w;
    if (d < d1) {
      d2 = d1;
      i2 = i1;
      r2 = r1;
      d1 = d;
      v1 = v;
      i1 = g + o;
      r1 = h.z;
      R1 = 0.62 + w;
    } else if (d < d2) {
      d2 = d;
      i2 = g + o;
      r2 = h.z;
    }
  }
  float t = popAt(i1, r1), e = u - t, z = length(v1) / R1, b = e * life / POP_T, a = e < 0.0 ? 1.0 :
      smoothstep(b * 1.3 - 0.30, b * 1.3, z) * step(b, 1.0) * smoothstep(1.25, 1.05, z); // 中央から穴が広がり、縁が最後に切れる
  if (z > 1.0 && u > popAt(i2, r2)) a *= smoothstep(1.16, 1.0, z);
  /* 隣が弾けた側は、多角形でなく丸い輪郭になる */ c = vec4(-v1 / R1, z, smoothstep(-0.20, -0.02, e));
  return a;
}
`;

// ムラサキイガイ。貝1つずつの形(25mm のマスに2層)。地形へ焼くときと、近くで色を塗るときに同じ式を使う
// 戻り値 = 岩肌からの高さ[m](負なら外)。loc = (長さ方向 -1 = 殻頂, 幅方向), g = 高さの傾き, id = 貝ごとの乱数
export const MUSSEL_FN = /* glsl */ `
#define MUS_N 80.0
vec3 musselId(ivec2 c, int k, int seed) { return hash3(wrapCell(c, ivec2(0, int(MUS_N))), seed + 200 + k); }
vec2 musselAt(ivec2 c, int k, int seed) {
  vec3 j = hash3(wrapCell(c, ivec2(0, int(MUS_N))), seed + 210 + k);
  return (vec2(c) + 0.5 + 0.5 * float(k) + (j.xy - 0.5) * 0.56) * 2.0 / MUS_N - vec2(2.0, 1.0);
}
float mussel(vec2 p, vec2 at, vec3 id, int seed, out vec2 loc, out vec2 g) {
  vec2 d = p - at;
  // となり合う貝は、おおよそ同じ向きにそろう
  float a = 5.0 * gnoise((at + vec2(2.0, 1.0)) * 3.0, ivec2(0, 6), seed + 220) + (id.x - 0.5) * 1.9, L =
      mix(0.0125, 0.0215, id.y), ca = cos(a), sa = sin(a);
  vec2 q = vec2(ca * d.x + sa * d.y, -sa * d.x + ca * d.y) / L;
  float w = mix(0.24, 0.50, smoothstep(-1.0, 0.25, q.x));
  loc = vec2(q.x, q.y / w);
  float e = dot(loc, loc);
  g = vec2(0.0);
  if (e >= 1.0) return -1.0;
  // 太い側を上へ向けて立つ
  float H = L * mix(0.50, 0.72, id.z), dome = pow(1.0 - e, 0.42), tilt = 0.62 + 0.38 * q.x;
  vec2 dq = vec2(0.38 * dome - tilt * 0.84 * dome / max(1.0 - e, 0.05) * loc.x, -tilt * 0.84 * dome / max(1.0 - e, 0.05) *
      loc.y / w) * H / L;
  g = vec2(ca * dq.x - sa * dq.y, sa * dq.x + ca * dq.y);
  return 0.002 + 0.006 * id.z + H * dome * tilt;
}
`;
