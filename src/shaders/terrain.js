import { COMMON, NOISE, MUSSEL_FN } from './common.js';

// ---- 地形の高さ(起動時に 1 回だけ GPU で焼く) ----
const HEAD =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv; out vec4 outColor;
uniform float uSlope, uShore; uniform int uSeed, uStage; uniform sampler2D tHeight; // 0: 大きな形, 1: 勾配を整えた後に割れ目・層・肌を刻む

uniform float uUser, uDetail; // uUser = 1 なら tHeight の利用者の地形を土台にする。uDetail = 重ねる自然な凹凸の強さ

// p は m。freq は 2m あたりの整数セル数
vec2 S(vec2 p, float n) { return (p + vec2(2.0, 1.0)) * n * 0.5; }
ivec2 P(float n) { return ivec2(0, int(n)); }
`;
export const SAND_HEIGHT_FS =
  HEAD +
  /* glsl */ `
float beachX(vec2 p) { return clamp(textureLod(tHeight, toUV(p), 0.0).x / 0.138 + 0.1, -1.25, 1.0); }
vec4 sandHeight(vec2 p) {
  // 前浜勾配 ~1/8、沖側はやや緩く、上部に弱いバーム
  float x = p.x - 0.045 * sin(PI * p.y + 0.6) - 0.02 * sin(3.0 * PI * p.y + 2.1); // カスプ
  float h = uSlope * (x - uShore) + 0.012 * x * abs(x);
  h += 0.012 * smoothstep(0.55, 0.85, x) - 0.010 * smoothstep(0.9, 1.15, x);
  h += 0.0065 * fbm(S(p, 4.0), P(4.0), 3, 0.5, uSeed + 3);
  // 水中の砂れん(峰は岸に平行、ところどころ分岐)
  // px = 標準の浜での位置。利用者の地形では高さから逆算し、水際や打ち上げ線を地形に合わせる
  float px = uUser > 0.5 ? beachX(p) : p.x;
  float sub = smoothstep(0.05, -0.35, px);
  float warp = 0.9 * gnoise(S(p, 5.0), P(5.0), uSeed + 11) + 0.35 * gnoise(S(p, 14.0), P(14.0), uSeed + 12);
  float ph = p.x / 0.066 + warp * 1.7;
  float rip = 1.0 - abs(2.0 * fract(ph) - 1.0);
  rip = rip * rip * (3.0 - 2.0 * rip);
  rip = sub * 0.0055 * (rip - 0.5) * (0.65 + 0.5 * gnoise(S(p, 6.0), P(6.0), uSeed + 21)); // 動く砂の初めの形として渡す(src/shaders/sand.js)
  if (uUser > 0.5) {
    h = texelFetch(tHeight, ivec2(gl_FragCoord.xy), 0).x;
    rip *= uDetail;
    // 平らすぎる面では、引き波の筋が櫛のように揃う
    h += uDetail * (0.0065 * fbm(S(p, 4.0), P(4.0), 3, 0.5, uSeed + 3) + 0.0030 * fbm(S(p, 11.0), P(11.0), 3, 0.5, uSeed + 4));
  }
  // 遡上帯のなめらかな凹凸、乾いた上部のざらつき
  float dry = smoothstep(0.55, 0.9, px + 0.1 * gnoise(S(p, 6.0), P(6.0), uSeed + 5));
  h += uDetail * 0.0011 * fbm(S(p, 40.0), P(40.0), 4, 0.55, uSeed + 31) * mix(0.55, 2.4, dry);
  h += uDetail * dry * 0.0035 * fbm(S(p, 22.0), P(22.0), 3, 0.5, uSeed + 41);
  // 小石と貝片。mask = 1 + 乱数
  float mask = 0.0;
  for (int k = 0; k < 3 + uZero; k++) {
    float n = k == 0 ? 16.0 : (k == 1 ? 34.0 : 76.0);
    float prob = k == 0 ? 0.022 : (k == 1 ? 0.040 : 0.075);
    vec2 q = S(p, n);
    ivec2 b = ivec2(floor(q));
    for (int j = -1; j <= 1 + uZero; j++) for (int i = -1; i <= 1 + uZero; i++) {
      ivec2 id = wrapCell(b + ivec2(i, j), P(n));
      vec3 r = hash3(id, uSeed + 50 + k);
      vec3 r2 = hash3(id, uSeed + 60 + k);
      // 打ち上げ線付近に集まる
      vec2 cp = (vec2(b + ivec2(i, j)) + 0.5) * 2.0 / n - vec2(2.0, 1.0);
      float cx = uUser > 0.5 ? beachX(cp) : cp.x;
      float gather = 0.55 + 1.5 * exp(-sq((cx - 0.62) / 0.13)) + 0.5 * exp(-sq((cx - 0.30) / 0.2));
      if (r.z > prob * gather * uDetail) continue;
      vec2 d = q - (vec2(b + ivec2(i, j)) + 0.3 + 0.4 * r.xy);
      float a = r2.x * 6.283;
      d = mat2(cos(a), -sin(a), sin(a), cos(a)) * d;
      float ra = mix(0.13, 0.27, r2.y);
      d /= ra * vec2(1.0, mix(0.62, 0.95, r2.z));
      float dd = dot(d, d) + 0.18 * gnoise(d * 1.6 + r.xy * 40.0, ivec2(0), uSeed + 71);
      if (dd < 1.0) {
        float dome = pow(1.0 - dd, 0.55) * ra * (2.0 / n) * 0.62;
        h += dome;
        mask = 1.0 + r2.x * 0.98;
      }
    }
  }
  return vec4(h, mask, rip, 0.0);
}

void main() { outColor = sandHeight(toWorld(vUv)); }
`;

export const ROCK_HEIGHT_FS =
  HEAD +
  MUSSEL_FN +
  /* glsl */ `
// ムラサキイガイの集団: 平均水面の前後に、まとまって付く。at の貝が付いているか
bool musselOn(vec2 at, vec3 id) {
  #define HA(dx, dz) textureLod(tHeight, toUV(at + vec2(dx, dz)), 0.0).x
  float h = HA(0.0, 0.0), zone = smoothstep(-0.070, -0.030, h) * smoothstep(0.100, 0.060, h);
  // 急な面では真上からの形が縦に伸びるので、平らな所にだけ付ける
  zone *= smoothstep(1.05, 0.60, length(vec2(HA(0.011, 0.0) - HA(-0.011, 0.0), HA(0.0, 0.011) - HA(0.0, -0.011))) / 0.022);
  float c = fbm((at + vec2(2.0, 1.0)) * 2.0, ivec2(0, 4), 3, 0.5, uSeed + 230);
  return at.x < 0.97 && zone * smoothstep(-0.02, 0.20, c) * uDetail > 0.15 + 0.7 * fract(id.x * 7.31);
}
vec4 rockHeight(vec2 p) {
  vec2 w = 0.055 * vec2(fbm(S(p, 5.0), P(5.0), 3, 0.5, uSeed + 1), fbm(S(p, 5.0), P(5.0), 3, 0.5, uSeed + 2));
  vec2 q = p + w;
  // 沖に深く岸に高い基盤と、岸に直交する溝(サージチャネル)
  float base = mix(-0.27, 0.150, smoothstep(-1.05, 0.95, q.x + 0.20 * sin(PI * p.y * 1.0 + 0.9)));
  float chan = exp(-sq((abs(fract((q.y + 0.18 * sin(q.x * 2.6)) * 0.5 + 0.31) - 0.5) * 2.0) / 0.17));
  base -= 0.13 * chan * smoothstep(0.95, 0.1, q.x);
  // 節理で割れた岩塊
  Cell c = worley(S(q, 5.0) * vec2(1.0, 1.0), P(5.0), 0.85, uSeed + 7);
  vec3 r = hash3(c.id, uSeed + 8);
  float h = 0.0;
  Cell c2 = worley(S(q + 0.02 * r.xy, 13.0), P(13.0), 0.9, uSeed + 9);
  vec3 rr = hash3(c2.id, uSeed + 10);
  float j2 = smoothstep(0.0, 0.13, c2.edge);
  if (uStage == 0) {
    float block = (r.x - 0.42) * 0.155 * (1.0 - 0.7 * chan);
    // 地層は一定の走向傾斜(岸向きに傾く)
    vec2 dip = vec2(0.20, 0.09) + (r.yz - 0.5) * 0.16;
    block += dot(-c.d * (2.0 / 5.0), dip);
    // smoothstep と sqrt を続けると、Windows の WebGL(D3D)では t が1つ落ちて t(3-2t) になる。確定した岩の形はそれなので、はっきり書く
    float joint = sat(c.edge / 0.25);
    joint *= 3.0 - 2.0 * joint;
    joint = mix(joint, sqrt(joint), 0.35);
    h = base + block * mix(0.35, 1.0, joint) - 0.030 * (1.0 - joint);
    h += (rr.x - 0.5) * 0.034 * j2 - 0.014 * (1.0 - j2) + dot(c2.d, rr.yz - 0.5) * 0.050;
    return vec4(h, 0.0, 0.0, 0.0);
  }
  // 節理の割れ目
  h = texelFetch(tHeight, ivec2(gl_FragCoord.xy), 0).x;
  h -= 0.016 * (1.0 - smoothstep(0.0, 0.045, c.edge)) + 0.007 * (1.0 - smoothstep(0.0, 0.06, c2.edge));
  // 小さな割れ面
  Cell c3 = worley(S(q + 0.010 * rr.xy, 31.0), P(31.0), 1.0, uSeed + 11);
  vec3 r3 = hash3(c3.id, uSeed + 12);
  float e3 = sat(c3.edge / 0.10); // ここも WebGL での実際の形 t(3-2t)
  h += dot(c3.d, r3.yz - 0.5) * 0.026 + (r3.x - 0.5) * 0.008 - 0.004 * (1.0 - e3 * (3.0 - 2.0 * e3));
  // 地層の段差(硬軟互層の差別侵食)
  // 層の厚さは不揃い
  float s = (h + 0.30 * q.x + 0.12 * q.y + 0.030 * fbm(S(p, 8.0), P(8.0), 4, 0.5, uSeed + 13)) / 0.036;
  s += 0.42 * sin(s * 1.7) + 0.25 * sin(s * 0.61 + 1.0);
  float fs = fract(s);
  float stair = (floor(s) + smoothstep(0.45, 0.92, fs)) - s;
  h += stair * 0.036 * mix(0.12, 0.66, smoothstep(-0.35, 0.45, fbm(S(p, 6.0) + 9.0, P(6.0), 3, 0.5, uSeed + 33)));
  float bed = hash3(ivec2(int(floor(s)), 0), uSeed + 14).x;
  // 風化した表面
  h += 0.0100 * fbm(S(p, 18.0), P(18.0), 6, 0.52, uSeed + 15);
  h += 0.0050 * (ridged(S(q, 34.0), P(34.0), 4, 0.5, uSeed + 16) - 0.6);
  // ポットホール状の小さなくぼみ
  Cell pit = worley(S(p, 30.0), P(30.0), 1.0, uSeed + 17);
  float ph = hash3(pit.id, uSeed + 18).x;
  h -= step(0.70, ph) * 0.0075 * smoothstep(0.42, 0.12, pit.f1);
  // 潮だまり(利用者の地形では、くぼみも地形どおりにする)
  vec2 tp = p - vec2(0.42, -0.34);
  float tr = length(tp * vec2(1.0, 0.72)) + 0.05 * gnoise(p * 6.0, ivec2(0), uSeed + 19);
  float pool = smoothstep(0.30, 0.13, tr) * (1.0 - uUser);
  h = mix(h, min(h, 0.005 + 0.10 * h), pool);
  if (uUser > 0.5) h = mix(texelFetch(tHeight, ivec2(gl_FragCoord.xy), 0).x, h, uDetail);
  h = max(h, -0.36);
  // フジツボ帯: 平均水面のすぐ上に群生
  float zone = smoothstep(-0.03, 0.02, h) * smoothstep(0.115, 0.055, h);
  float cl = smoothstep(0.02, 0.36, fbm(S(p, 9.0), P(9.0), 4, 0.6, uSeed + 23));
  float stp = length(vec2(dFdx(h), dFdy(h))) / fwidth(p.x);
  zone *= smoothstep(0.70, 0.30, stp);
  float mask = 0.0;
  float bcov = 0.0;
  for (int k = 0; k < 2 + uZero; k++) {
    float n = k == 0 ? 170.0 : 270.0;
    Cell b = worley(S(p, n), P(n), 0.8, uSeed + 24 + k);
    vec3 br = hash3(b.id, uSeed + 26 + k);
    if (br.x < zone * cl * 0.95 * uDetail) {
      float R = mix(0.34, 0.50, br.y);
      float t = b.f1 / R;
      float cone = smoothstep(1.0, 0.36, t) - 0.75 * smoothstep(0.36, 0.20, t);
      if (t < 1.0) {
        h += cone * (2.0 / n) * 0.42;
        mask = 1.0 + 0.45 * br.z + (t < 0.27 ? 0.5 : 0.0);
        bcov = 1.0;
      }
    }
  }
  // 緑藻・褐藻の付き方
  float algae = smoothstep(0.03, -0.05, h) * smoothstep(-0.25, 0.55, fbm(S(p, 7.0), P(7.0), 5, 0.6, uSeed + 28) + 0.25);
  // 貝の重なり。いちばん高い貝の番号を残し、色を塗るときに同じ貝を選べるようにする
  float mz = -1.0, mid = 0.0;
  ivec2 mc = ivec2(floor(S(p, MUS_N)));
  for (int k = 0; k < 2 + uZero; k++) for (int i = 0; i < 9 + uZero; i++) {
    ivec2 c = mc + ivec2(i % 3, i / 3) - 1 - (k == 1 ? ivec2(fract(S(p, MUS_N).x) < 0.5, fract(S(p, MUS_N).y) < 0.5) : ivec2(0));
    vec3 id = musselId(c, k, uSeed);
    vec2 at = musselAt(c, k, uSeed), lo, gr;
    float z = mussel(p, at, id, uSeed, lo, gr);
    if (z > mz && musselOn(at, id)) {
      mz = z;
      mid = id.x;
    }
  }
  if (mz > 0.0) return vec4(mix(h, texelFetch(tHeight, ivec2(gl_FragCoord.xy), 0).x, 0.5) + mz, 0.0, 0.0, 2.0 + 0.9 * mid);
  return vec4(h, mask, algae * (1.0 - bcov), bed);
}
void main() { outColor = rockHeight(toWorld(vUv)); }
`;

// 利用者の地形。4mm おきの表を、角の立たない曲面として読む(3次のB-スプライン)
export const USER_HEIGHT_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tUser;
vec4 w4(float t) {
  float s = 1.0 - t;
  return vec4(s * s * s, 3.0 * t * t * t - 6.0 * t * t + 4.0, 3.0 * s * s * s - 6.0 * s * s + 4.0, t * t * t) / 6.0;
}
void main() {
  ivec2 n = textureSize(tUser, 0);
  vec2 q = vUv * vec2(n) - 0.5;
  ivec2 b = ivec2(floor(q));
  vec4 wx = w4(fract(q.x)), wy = w4(fract(q.y));
  float h = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    ivec2 c = b + ivec2(i, j) - 1;
    c = ivec2(clamp(c.x, 0, n.x - 1), (c.y + n.y) % n.y);
    h += wx[i] * wy[j] * texelFetch(tUser, c, 0).x;
  }
  outColor = vec4(h, 0.0, 0.0, 0.0);
}`;

// 垂直な崖は上から見た格子では表せず、水も模様も縦に伸びる。場所ごとに決めた最大勾配まで崩しておく
export const SLOPE_LIMIT_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tHeight;
uniform int uStep, uSeed;
uniform float uMax;
void main() {
  ivec2 s = textureSize(tHeight, 0), c = ivec2(gl_FragCoord.xy);
  vec4 v = texelFetch(tHeight, c, 0);
  vec2 d = DOM_SIZE / vec2(s) * float(uStep);
  vec2 p = toWorld(vUv);
  float S = uMax * (1.0 + 0.45 * gnoise((p + vec2(2.0, 1.0)) * 2.5, ivec2(0, 5), uSeed + 91));
  float h = v.x;
  for (int j = -1; j <= 1 + uZero; j++) for (int i = -1; i <= 1 + uZero; i++) {
    ivec2 q = c + ivec2(i, j) * uStep;
    q.x = clamp(q.x, 0, s.x - 1);
    q.y = (q.y + s.y) % s.y;
    h = min(h, texelFetch(tHeight, q, 0).x + S * length(vec2(i, j) * d));
  }
  outColor = vec4(h, h < v.x - 2e-3 ? 0.0 : v.y, v.zw);
}`;

// 傾きと高さ(描画用、mip 付き)
export const TERRAIN_NORMAL_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv; layout(location=0) out vec4 outN; layout(location=1) out vec4 outM;
uniform sampler2D tHeight;
void main() {
  ivec2 s = textureSize(tHeight, 0); ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 d = DOM_SIZE / vec2(s);
  #define H(i,j) texelFetch(tHeight, ivec2(clamp(c.x+(i),0,s.x-1), (c.y+(j)+s.y)%s.y), 0).x
  float gx = (H(1,0)-H(-1,0))*2.0 + H(1,1)-H(-1,1) + H(1,-1)-H(-1,-1);
  float gz = (H(0,1)-H(0,-1))*2.0 + H(1,1)-H(1,-1) + H(-1,1)-H(-1,-1);
  vec4 h = texelFetch(tHeight, c, 0);
  outN = vec4(gx / (8.0*d.x), gz / (8.0*d.y), h.x, 1.0);
  outM = vec4(h.y * 0.5, h.z, h.w > 1.5 ? (h.w - 2.0) / 0.9 : h.w, step(1.5, h.w)); // w = 貝
}`;

// 太陽の影と環境遮蔽(太陽が動いた時だけ焼き直す)
export const TERRAIN_LIGHT_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv; out vec4 outColor;
uniform sampler2D tBedN; uniform vec3 uSun; uniform int uScene;
float H(vec2 p, float l) { return textureLod(tBedN, toUV(p), l).z; }
void main() {
  vec2 p = toWorld(vUv); float h0 = H(p, 0.0) + 0.0012;
  // 半影付きの影: 遮蔽角と太陽高度の差で薄める
  vec2 dir = normalize(uSun.xz + 1e-5); float slope = uSun.y / max(length(uSun.xz), 1e-3);
  float sh = 1.0;
  for (int i = 0; i < 56; i++) {
    float t = 0.0022 * pow(1.086, float(i)) + 0.0011 * float(i);
    vec2 q = p + dir * t; if (q.x < -1.25 || q.x > 1.0) break;
    float gap = (h0 + slope * t - H(q, t > 0.08 ? 1.5 : 0.0)) / t;
    sh = min(sh, sat(0.5 + gap / 0.075));
    if (h0 + slope * t > 0.5) break;
  }
  float ao = 0.0; float cav = 0.0;
  for (int a = 0; a < 12; a++) {
    float an = (float(a) + 0.5) * PI / 6.0; vec2 d = vec2(cos(an), sin(an)); float hz = 0.0;
    for (int i = 0; i < 9; i++) {
      float t = 0.003 * pow(1.72, float(i)); float hh = H(p + d * t, clamp(log2(t / 0.004), 0.0, 6.0));
      float an2 = (hh - h0) / sqrt(t * t + sq(hh - h0)); hz = max(hz, an2); if (i == 2) cav += hz;
    }
    ao += 1.0 - sat(hz);
  }
  outColor = vec4(sh * sh * (3.0 - 2.0 * sh), ao / 12.0, 1.0 - cav / 12.0, 1.0);
}`;

// 砂粒・岩肌の細部(25cm タイル)。xy = 傾き, z = 明るさ, w = 粒の色分け
export const DETAIL_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv; out vec4 outColor; uniform int uScene, uSize;
float height(vec2 u, out float tone, out float kind) {
  float r_ = 0.0; tone = 0.0; kind = 0.0;
  if (uScene == 0) {
    Cell c = worley(u * 300.0, ivec2(300), 0.95, 5); vec3 r = hash3(c.id, 6);
    Cell c2 = worley(u * 170.0, ivec2(170), 0.95, 7); vec3 r2 = hash3(c2.id, 8);
    float big = step(0.86, r2.x);
    tone = mix(r.x, r2.y, big); kind = mix(r.y, r2.z, big);
    float g = (1.0 - sat(c.f1 * 1.3)) * (0.5 + 0.7 * r.z) * 0.00038;
    float g2 = (1.0 - sat(c2.f1 * 1.5)) * 0.00075;
    r_ = max(g, big * g2) + 0.0003 * fbm(u * 24.0, ivec2(24), 3, 0.5, 9);
  } else {
  float f = fbm(u * 14.0, ivec2(14), 6, 0.62, 5);
  Cell c = worley(u * 90.0 + 0.4 * f, ivec2(90), 1.0, 6); vec3 r = hash3(c.id, 7);
  tone = 0.5 + 0.38 * f + 0.22 * (r.x - 0.5); kind = r.y;
  r_ = 0.0013 * f + 0.00045 * (1.0 - c.f1) * r.z - 0.0007 * smoothstep(0.55, 0.75, gnoise(u * 60.0, ivec2(60), 12) + 0.3);
  }
  return r_;
}
void main() {
  float e = 1.0 / float(uSize); float t = 0.0, k = 0.0; vec3 hh = vec3(0.0);
  for (int i = 2; i >= uZero; i--) hh[i] = height(vUv + e * vec2(i == 1, i == 2), t, k);
  vec2 g = (hh.yz - hh.x) / (e * 0.25);
  outColor = vec4(g * 0.25 + 0.5, t, k);
}`;
