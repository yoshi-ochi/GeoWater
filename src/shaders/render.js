import { WATER_FN } from '../turbidity.js';
import { COMMON, NOISE, AIR_FN, BEADS_FN, MUSSEL_FN, PLUME_FN, POP_FN } from './common.js';
import { BREAKER_FN, BREAKER_SURF } from './breaker.js';
import { KIND, PT } from './white.js';

export const SKY_FN = /* glsl */ `
// 空は半球を立体射影した 1 枚のテクスチャ。mip をぼけとして使う
vec2 skyUV(vec3 d) { d.y = max(d.y, 0.0); d = normalize(d); return d.xz / (1.0 + d.y) * 0.485 + 0.5; }
`;

export const SKY_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv; out vec4 outColor;
uniform vec3 uSun, uZenith, uHorizon, uSunColor; uniform float uCloud;
void main() {
  vec2 q = (vUv - 0.5) / 0.485; q /= max(length(q), 1.0); float r2 = dot(q, q); // 円の外は縁の色で埋める
  vec3 d = vec3(2.0 * q.x, 1.0 - r2, 2.0 * q.y) / (1.0 + r2);
  float y = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uZenith, pow(y, 0.52));
  float mu = max(dot(d, uSun), 0.0);
  c += uSunColor * (0.012 * pow(mu, 6.0) + 0.05 * pow(mu, 60.0) + 0.16 * pow(mu, 420.0));
  vec2 cp = d.xz / (y + 0.22) * 1.5;
  float f = fbm(cp + 3.7, ivec2(0), 6, 0.55, 40); float f2 = fbm(cp + 3.7 + uSun.xz * 0.16, ivec2(0), 4, 0.55, 40);
  float cov = smoothstep(0.42 - uCloud * 0.75, 0.95 - uCloud * 0.55, f + 0.25);
  vec3 lit = mix(uHorizon * 0.92, uHorizon * 1.05 + uSunColor * 0.085, sat(0.55 + (f - f2) * 1.6));
  c = mix(c, lit, cov * smoothstep(0.0, 0.14, y) * 0.86);
  outColor = vec4(c, 1.0);
}`;

// 泡の気泡構造(50cm タイル): R = 大きな網目, G = 中くらい, B = 気泡の高さ, A = むら
export const FOAM_TEX_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 w = 0.022 * vec2(fbm(vUv * 10.0, ivec2(10), 4, 0.55, 1), fbm(vUv * 10.0, ivec2(10), 4, 0.55, 2));
  vec2 u = vUv + w;
  float big = gnoise(vUv * 5.0, ivec2(5), 3);
  Cell a = worley(u * 13.0, ivec2(13), 1.0, 4);
  Cell b = worley(u * 31.0, ivec2(31), 1.0, 5);
  Cell e = worley(vUv * 84.0, ivec2(84), 1.0, 6);
  Cell g = worley(vUv * 170.0, ivec2(170), 1.0, 7);
  float re = hash3(e.id, 8).x, rg = hash3(g.id, 9).x;
  float de = sqrt(max(1.0 - sq(e.f1 / mix(0.34, 0.62, re)), 0.0));
  float dg = sqrt(max(1.0 - sq(g.f1 / mix(0.4, 0.66, rg)), 0.0));
  outColor = vec4(sat(a.edge * 1.75 + 0.10 * big), sat(b.edge * 1.8), max(de * step(0.45, re), dg * 0.72), 0.5 + 0.72 *
      fbm(vUv * 5.0, ivec2(5), 6, 0.62, 10));
}`;

export const GRADE = /* glsl */ `
// 暗部と明部に色を残す階調。純黒・純白には到達しない
vec3 grade(vec3 c) {
  c *= uExposure; c = clamp(c, 0.0, 60.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 t = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  vec3 tl = c * ((l * (2.51 * l + 0.03)) / (l * (2.43 * l + 0.59) + 0.14) / max(l, 1e-4));
  t = mix(t, min(tl, 1.0), 0.45); t = clamp(t, 0.0, 1.0); t = mix(t, t * t * (3.0 - 2.0 * t), 0.22);
  t = mix(t * 12.92, 1.055 * pow(max(t, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, t));
  return uGradeLow + t * (uGradeHigh - uGradeLow);
}
`;
export const SCENE_FN =
  /* glsl */ `
uniform sampler2D tSed, tSedN, tGrain;
uniform sampler2D tSurf, tFoam, tFlowUV, tFoamK, tMap, tGround, tBedN, tBedM, tBedL, tDetail, tFoamTex, tCaustic, tSky;
uniform vec3 uCam, uSun, uSunColor, uAbsorb, uScatter, uGradeLow, uGradeHigh;
// uFroth = 泡の質感(0 なめらか, 1 粒と穴)
uniform float uTime, uSea, uExposure, uBase, uFroth, uNet;
uniform int uScene, uDebug;
uniform mat4 uInvModel;
uniform int uZero2;
` +
  WATER_FN +
  SKY_FN +
  MUSSEL_FN +
  /* glsl */ `
// 画面 1 画素が地面で占める幅[m]。mip はここから明示的に選ぶ(分岐を本当に省略させるため)
float gPx = 0.001;
float lodM(float texPerM) { return max(log2(gPx * texPerM) - 0.4, 0.0); }
#define DET(uv, sc) textureLod(tDetail, (uv), lodM(1024.0 * (sc)))
vec3 skyL(vec3 d, float lod) { return textureLod(tSky, skyUV(d), lod).rgb; }
vec3 irradiance(vec3 n) {
  vec3 up = textureLod(tSky, skyUV(normalize(vec3(n.x * 0.6, max(n.y, 0.15) + 0.35, n.z * 0.6))), 7.0).rgb;
  vec3 gnd = uScene == 0 ? vec3(0.20, 0.165, 0.125) : vec3(0.085, 0.085, 0.08);
  return mix(gnd * (up + uSunColor * 0.12), up, 0.5 + 0.5 * n.y);
}
// 濁った水の泡は、膜に残った水の色を帯びる
vec3 foamStain(vec3 alb) {
  return alb * mix(vec3(1.0), mix(vec3(1.0), sqrt(wSca / max(wSca.r, max(wSca.g, wSca.b))), 0.32), wF);
}
// 砂浜の底は動くので、水面の高さ - 水深 で引く
float bedH(vec2 p) {
  vec4 s = uScene == 0 ? textureLod(tSurf, toUV(p), 0.0) : vec4(0.0, 0.0, 0.0, textureLod(tBedN, toUV(p), 0.0).z);
  return s.w - s.z;
}

// 急斜面では側面から投影して、縦に伸びるのを防ぐ
vec4 rockDetail(vec2 p, float y, vec2 slope, float sc, float off) {
  float st = length(slope);
  float k = smoothstep(0.7, 1.5, st);
  vec4 a = k < 0.99 ? DET(p * sc + off, sc) : vec4(0.5);
  if (k > 0.01) a = mix(a, DET(vec2(abs(slope.x) > abs(slope.y) ? p.y : p.x, y) * sc + off, sc), k);
  return a;
}
struct Mat {
  vec3 albedo;
  vec3 n;
  float rough;
};
// フジツボ1つずつの形を、画素の細かさで描く。地図(1マス1〜2mm)のままでは、口や縁が四角くなる。地図は「ここに居るか」を確かめるためだけに使う
// 返り値: x = 覆う割合, y = 口の暗さ, zw = 傾き, col = 殻の明暗
uniform int uSeedB;
vec4 barnacle(vec2 p, out float tone) {
  tone = 1.0;
  ivec2 M = textureSize(tBedM, 0);
  vec4 o = vec4(0.0);
  for (int k = 0; k < 2; k++) {
    float n = k == 0 ? 170.0 : 270.0;
    ivec2 per = ivec2(0, int(n));
    vec2 q = (p + vec2(2.0, 1.0)) * n * 0.5;
    ivec2 b = ivec2(floor(q)), id = b;
    vec2 f = q - vec2(b), d = vec2(9.0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 c = wrapCell(b + ivec2(i, j), per);
      vec2 e = vec2(i, j) + 0.5 + (hash3(c, uSeedB + 24 + k).xy - 0.5) * 0.8 - f;
      if (dot(e, e) < dot(d, d)) {
        d = e;
        id = c;
      }
    }
    // 中心の番号が合うものだけ
    vec3 br = hash3(id, uSeedB + 26 + k);
    vec2 cu = toUV(p + d * 2.0 / n);
    ivec2 ct = ivec2(floor(vec2(cu.x, fract(cu.y)) * vec2(M)));
    float v = texelFetch(tBedM, clamp(ct, ivec2(0), M - 1), 0).x * 2.0 - 1.0 - 0.45 * br.z;
    if (abs(v) > 0.03 && abs(v - 0.5) > 0.03) continue;
    float R = mix(0.34, 0.50, br.y), w = clamp(gPx * n * 0.5 / R, 0.02, 0.5), an = atan(d.y, d.x), t = length(d) / R *
        (1.0 + 0.05 * sin(an * 5.0 + br.x * 40.0)), a = smoothstep(1.0 + 0.5 * w, 1.0 - 0.5 * w, t);
    if (a <= o.x) continue;
    float sl = t > 0.36 ? -1.0 : t > 0.20 ? 2.2 : 0.0; // 殻の外側は下り、口の縁は内へ下がる
    // 殻板の継ぎ目と、縁の陰
    o = vec4(a, smoothstep(0.30 + 0.5 * w, 0.30 - 0.5 * w, t), -d / max(length(d), 1e-3) * sl * 0.55 * smoothstep(1.2, 0.3, w));
    tone = (0.80 + 0.40 * br.z) * (1.0 - 0.28 * smoothstep(0.45, 0.95, cos(an * 6.0 + br.x * 60.0)) * smoothstep(0.35, 0.6, t)) *
        mix(1.0, 0.72, smoothstep(0.72, 1.0, t));
  }
  return o;
}
// 貝の色と向きを、画素の細かさで塗る。地図の周り4マスに番号のある貝だけを候補にする
// 戻り値 = (覆う割合, 照りの強さ)。col と slope を書き換える
vec2 mussels(vec2 p, vec2 uv, float tex, inout vec3 col, inout vec2 slope) {
  ivec2 M = textureSize(tBedM, 0);
  vec2 q = vec2(uv.x, fract(uv.y)) * vec2(M) - 0.5, fq = fract(q);
  ivec2 i0 = ivec2(floor(q));
  vec4 on, nm;
  for (int i = 0; i < 4; i++) {
    ivec2 c = i0 + ivec2(i & 1, i >> 1);
    vec4 t = texelFetch(tBedM, ivec2(clamp(c.x, 0, M.x - 1), (c.y + M.y) % M.y), 0);
    on[i] = t.w;
    nm[i] = t.z;
  }
  float cv = mix(mix(on.x, on.y, fq.x), mix(on.z, on.w, fq.x), fq.y);
  if (cv < 0.02) return vec2(0.0);
  vec2 s = (p + vec2(2.0, 1.0)) * MUS_N * 0.5, lb = vec2(0.0), gb = vec2(0.0);
  ivec2 mc = ivec2(floor(s));
  float z = -1.0;
  vec3 ib = vec3(0.5);
  for (int k = 0; k < 2; k++) for (int i = 0; i < 9 + uZero2; i++) {
    ivec2 c = mc + ivec2(i % 3, i / 3) - 1 - (k == 1 ? ivec2(fract(s.x) < 0.5, fract(s.y) < 0.5) : ivec2(0));
    vec3 id = musselId(c, k, uSeedB);
    vec4 e = abs(nm - id.x) + 1.0 - on;
    if (min(min(e.x, e.y), min(e.z, e.w)) > 2e-3) continue;
    vec2 lo, gr;
    float h = mussel(p, musselAt(c, k, uSeedB), id, uSeedB, lo, gr);
    if (h > z) {
      z = h;
      lb = lo;
      gb = gr;
      ib = id;
    }
  }
  if (z < 0.0) { // 貝と貝のすき間: 足糸と砂泥
    col = mix(col, vec3(0.050, 0.044, 0.036) * (0.6 + 0.8 * tex), smoothstep(0.3, 0.7, cv));
    return vec2(smoothstep(0.3, 0.7, cv), 0.0);
  }
  float e = dot(lb, lb), age = length(vec2(lb.x + 1.05, lb.y * 0.42)), fine = smoothstep(0.0022, 0.0006, gPx);
  float ring = 0.5 + 0.5 * sin(age * (26.0 + 16.0 * ib.y) + 3.0 * ib.z), young = step(0.86, fract(ib.x * 13.7));
  vec3 sh = mix(vec3(0.044, 0.050, 0.070), vec3(0.092, 0.097, 0.124), ib.z * ib.z);
  sh = mix(sh, vec3(0.165, 0.102, 0.052), 0.75 * young); // 若い貝は茶色い
  sh *= 1.0 + fine * 0.26 * (ring - 0.5) + 0.35 * (tex - 0.5);
  // 殻頂は擦れて下の層が出る
  sh = mix(sh, vec3(0.330, 0.300, 0.330), 0.80 * smoothstep(0.62, 0.22, age + 0.22 * (tex - 0.5)) * step(0.35, ib.y));
  sh = mix(sh, vec3(0.175, 0.165, 0.150), 0.55 * smoothstep(0.66, 0.86, tex) * step(0.55, fract(ib.y * 9.1))); // 付いたよごれ
  float slit = smoothstep(0.10, 0.03, abs(lb.y + 0.10 * sin(lb.x * 3.0))) * smoothstep(0.15, 0.55, lb.x) * fine;
  sh = mix(sh, vec3(0.012, 0.012, 0.014), 0.7 * slit); // 2枚の殻の合わせ目
  sh *= mix(0.30, 1.0, smoothstep(0.003, 0.013, z)) * mix(1.0, 0.55, smoothstep(0.72, 1.0, e));
  col = sh;
  slope += clamp(gb, -2.2, 2.2) + fine * 0.10 * cos(age * 38.0) * normalize(gb + 1e-4);
  return vec2(1.0, smoothstep(0.004, 0.012, z));
}
Mat groundMat(vec2 p, vec2 uv, float wet, float lod) {
  Mat m;
  float lb = lodM(1024.0);
  vec4 bn = textureLod(tBedN, uv, lb);
  vec4 bm = textureLod(tBedM, uv, lb);
  float sc = 1.0;
  if (lb < 1.2) { // 種類の番号は混ぜられないので、近傍 4 点の占有率で縁をなめらかにする
    ivec2 M = textureSize(tBedM, 0);
    vec2 q = vec2(uv.x, fract(uv.y)) * vec2(M) - 0.5, fq = fract(q);
    ivec2 i0 = ivec2(floor(q));
    vec4 v = vec4(0.0);
    for (int i = 0; i < 4; i++) {
      ivec2 c = i0 + ivec2(i & 1, i >> 1);
      c.x = clamp(c.x, 0, M.x - 1);
      c.y = (c.y + M.y) % M.y;
      v[i] = texelFetch(tBedM, c, 0).x;
    }
    vec4 on = step(0.49, v);
    sc = smoothstep(0.30, 0.70, mix(mix(on.x, on.y, fq.x), mix(on.z, on.w, fq.x), fq.y));
    bm.x = max(max(v.x, v.y), max(v.z, v.w));
    if (sc < 0.02) bm.x = 0.0;
  }
  vec4 bl = textureLod(tBedL, uv, lodM(512.0));
  vec4 d, d2;
  if (uScene == 0) {
    d = DET(p * 4.0, 4.0);
    d2 = DET(p.yx * 0.77 + 0.21, 0.77);
  } else {
    d = rockDetail(p, bn.z, bn.xy, 4.0, 0.0);
    d2 = rockDetail(p, bn.z, bn.xy, 0.8, 0.21);
  }
  vec2 g = (d.xy - 0.5) * 4.0;
  // sB = (細かい砂の割合, 重い粒の残り)
  vec4 sN = textureLod(tSedN, uv, 0.0);
  vec2 sB = uScene == 0 ? textureLod(tFoam, uv, 0.0).zw : vec2(0.0), slope = bn.xy + sN.xy;
  if (uScene == 0) {
    vec3 a = mix(vec3(0.365, 0.300, 0.222), vec3(0.500, 0.428, 0.330), d.z);
    a = mix(a, vec3(0.56, 0.49, 0.395), step(0.80, d.w) * 0.65); // 石英・貝の粒
    a = mix(a, vec3(0.135, 0.112, 0.098), step(d.w, 0.105 + 0.42 * sB.y * sB.y) * 0.72); // 有色鉱物。洗われた所では重い粒が残って増える
    a = mix(a, vec3(0.42, 0.25, 0.15), step(abs(d.w - 0.30), 0.035) * 0.5); // 鉄分のついた粒
    a = mix(a, vec3(0.475, 0.405, 0.305) * (0.90 + 0.20 * d.z), 0.55 * sB.x); // 沈んだ細かい砂がかぶさり、粒の粗さが隠れる
    a *= 0.90 + 0.20 * d2.z;
    m.rough = 0.92;
    slope += g * 0.50 * (1.0 - 0.55 * sB.x);
    float id = bm.x * 2.0;
    if (id > 0.99) {
      float r = clamp((id - 1.0) / 0.98, 0.0, 1.0);
      float f = fract(r * 7.13);
      vec3 st = r < 0.52 ? mix(vec3(0.70, 0.665, 0.60), vec3(0.62, 0.49, 0.39), f * f) :
          (r < 0.76 ? mix(vec3(0.21, 0.205, 0.20), vec3(0.33, 0.30, 0.27), f) :
          mix(vec3(0.36, 0.25, 0.18), vec3(0.45, 0.38, 0.28), f));
      a = mix(a, st * (0.86 + 0.28 * d2.z), sc);
      slope = mix(slope, bn.xy * 0.9 + g * 0.05, sc);
      m.rough = mix(0.92, 0.55, sc);
    }
    // 含水による暗化。飽和度に対して非線形
    float w = 1.0 - pow(1.0 - wet, 1.7);
    a *= mix(vec3(1.0), vec3(0.415, 0.392, 0.365), w);
    m.albedo = a;
  } else {
    float n = d2.z, bed = bm.w > 0.01 ? 0.3 : bm.z;
    vec3 a = mix(vec3(0.215, 0.195, 0.168), vec3(0.335, 0.300, 0.248), smoothstep(0.15, 0.9, d.z * 0.6 + n * 0.4));
    a = mix(a, vec3(0.225, 0.215, 0.205) * (0.7 + 0.6 * d.z), step(0.52, bed) * 0.75); // 泥質の層
    a = mix(a, vec3(0.37, 0.265, 0.165), smoothstep(0.55, 0.85, n) * 0.42); // 酸化鉄のしみ
    // 急な面に現れる層理
    float ly = (bn.z + 0.30 * p.x + 0.12 * p.y + 0.010 * (n - 0.5)) / 0.036;
    float lf = fract(ly);
    a *= 1.0 - 0.38 * smoothstep(0.8, 1.6, length(bn.xy)) * smoothstep(0.16, 0.0, min(lf, 1.0 - lf)) *
        smoothstep(0.2, 0.7, d2.w + 0.2);
    a *= mix(0.62, 1.08, smoothstep(0.45, 0.95, bl.z));
    float hh = bn.z - uSea;
    a = mix(a, vec3(0.105, 0.102, 0.088), smoothstep(0.16, 0.07, hh) * smoothstep(0.00, 0.05, hh) * 0.42 *
        smoothstep(0.3, 0.7, n)); // 藍藻帯
    vec3 al = mix(vec3(0.115, 0.150, 0.045), vec3(0.165, 0.105, 0.048), smoothstep(0.35, 0.65, d2.w * 0.5 + n * 0.5));
    a = mix(a, al * (0.6 + 0.8 * d.z), bm.y * 0.80);
    m.rough = 0.88;
    slope += g * 0.55;
    float id = bm.x * 2.0;
    if (lb < 1.2) {
      if (bm.x > 0.0) {
        float tone;
        vec4 b = barnacle(p, tone);
        a = mix(a, mix(mix(vec3(0.44, 0.415, 0.36), vec3(0.545, 0.515, 0.455), d.z) * tone, vec3(0.115, 0.10, 0.088), b.y), b.x);
        slope = mix(slope, textureLod(tBedN, uv, 3.0).xy * 0.8 + g * 0.12 + b.zw, max(b.x, 0.7));
      }
    } else if (id > 0.95) {
      a = id > 1.46 ? vec3(0.115, 0.10, 0.088) : mix(vec3(0.44, 0.415, 0.36), vec3(0.545, 0.515, 0.455), d.z);
      slope = bn.xy * 0.8;
    }
    if (bm.w > 0.01) {
      vec3 mc = a;
      vec2 ms = textureLod(tBedN, uv, max(lb, 4.5)).xy;
      vec2 mk = lb < 1.6 ? mussels(p, uv, d.z, mc, ms) : vec2(bm.w, 0.5);
      if (lb >= 1.6) {
        mc = vec3(0.074, 0.080, 0.110) * (0.55 + 0.9 * d.z);
        ms = bn.xy;
      }
      a = mix(a, mc, mk.x);
      slope = mix(slope, ms, mk.x);
      m.rough = mix(m.rough, 0.42, mk.y);
    }
    // 窪みにたまった砂
    float sv = smoothstep(0.35, 1.7, sN.z + (d.z - 0.5) * 1.6 + (d2.w - 0.5) * 1.2) * (1.0 - bm.w);
    if (sv > 0.0) {
      vec4 e = DET(p * 4.0 + 0.37, 4.0);
      vec3 sa = mix(vec3(0.300, 0.255, 0.195), vec3(0.440, 0.385, 0.300), e.z);
      sa = mix(sa, vec3(0.115, 0.10, 0.09), step(e.w, 0.16 + 0.3 * sB.y) * 0.7);
      a = mix(a, sa, sv);
      slope = mix(slope, bn.xy * 0.45 + sN.xy + (e.xy - 0.5) * 1.6, sv);
    }
    a *= mix(vec3(1.0), vec3(0.60, 0.575, 0.545), wet);
    m.albedo = a;
  }
  m.n = normalize(vec3(-slope.x, 1.0, -slope.y));
  return m;
}
float ggx(float nh, float a) {
  nh = min(nh, 1.0);
  float a2 = a * a;
  float d = max((1.0 - nh) * (1.0 + nh) + nh * nh * a2, 1e-6);
  return a2 / (PI * d * d);
}
float smithV(float nl, float nv, float a) {
  float k = a * 0.5;
  return 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
}
float fresnelW(float c) { // 空気→水(n = 1.34)の厳密な Fresnel
  c = clamp(c, 0.0, 1.0);
  float g = sqrt(1.7956 - 1.0 + c * c);
  float a = (g - c) / (g + c), b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}
` +
  GRADE +
  /* glsl */ `
vec3 rockReflect(vec3 p, vec3 r, vec3 sky) {
  // 水面に映り込む岩: 反射光線を高さ場に沿って数歩だけ進める
  if (r.y > 0.75) return sky;
  float t = 0.012;
  for (int i = 0; i < 11 + uZero2; i++) {
    vec3 q = p + r * t;
    if (abs(q.x) > 1.0 || abs(q.z) > 1.0 || q.y > 0.36) return sky;
    float g = textureLod(tBedN, toUV(q.xz), 1.0).z;
    if (g > q.y) {
      vec4 l = textureLod(tBedL, toUV(q.xz), 1.0);
      vec3 n = normalize(vec3(-textureLod(tBedN, toUV(q.xz), 1.5).x, 1.0, -textureLod(tBedN, toUV(q.xz), 1.5).y));
      float w = textureLod(tGround, toUV(q.xz), 0.0).x;
      return vec3(0.255, 0.23, 0.195) * mix(1.0, 0.55, w) * (uSunColor * max(dot(n, uSun), 0.0) * l.x + irradiance(n) * l.y);
    }
    t += max(0.012, (q.y - g) * 0.55);
  }
  return sky;
}
// 水中を通して見た底面。o = 水面(または側面)の点, r = 屈折後の向き
vec3 throughWater(vec3 o, vec3 r, float h, out float path, out vec2 hit, out bool escaped) {
  float t = 0.0;
  escaped = false;
  vec3 q = o;
  if (r.y < -0.25) {
    t = h / -r.y;
    for (int i = 0; i < 4; i++) {
      q = o + r * t;
      t += (q.y - bedH(q.xz)) / (-r.y + 0.35);
      t = max(t, 0.0);
    }
    q = o + r * t;
  } else {
    float st = 0.018;
    for (int i = 0; i < 26 + uZero2; i++) {
      t += st;
      q = o + r * t;
      if (abs(q.x) > 1.0 || abs(q.z) > 1.0) {
        escaped = true;
        break;
      }
      float b = bedH(q.xz);
      if (q.y < b) {
        t -= st * 0.5;
        q = o + r * t;
        break;
      }
      st = clamp((q.y - b) * 0.7, 0.008, 0.08);
    }
  }
  path = t;
  hit = q.xz;
  vec2 uv = toUV(hit);
  vec4 bl = textureLod(tBedL, uv, lodM(512.0));
  Mat m = groundMat(hit, uv, 1.0, -1.0);
  vec3 rs = refract(-uSun, vec3(0,1,0), 0.7463);
  float d = max(textureLod(tSurf, uv, 0.0).z, 0.0);
  float sp = d / -rs.y;
  vec2 suv = toUV(hit - rs.xz * sp); // 泡が底に落とす影
  float shade = 1.0 - 0.55 * smoothstep(0.05, 0.85, textureLod(tMap, suv, 2.5).g);
  // 濁った水では光の網もぼける
  float ca = textureLod(tCaustic, uv, 0.0).x;
  ca = mix(1.0, ca, (uScene == 1 ? smoothstep(0.008, 0.050, d) : smoothstep(0.002, 0.02, d)) * exp(-wVeil * sp));
  vec3 L = uSunColor * max(dot(m.n, -rs), 0.0) * 0.94 * ca * shade * mix(1.0, bl.x, 0.9) * exp(-wAbs * sp);
  L += irradiance(m.n) * bl.y * 0.90 * mix(1.0, shade, 0.6) * exp(-wAbs * d * 1.2);
  return m.albedo * L;
}
`;

// ---- 1) 位置・向き・巻き込みの情報を書く ----
export const GBUF_VS =
  COMMON +
  BREAKER_FN +
  /* glsl */ `
in vec3 position; in float aFace; uniform mat4 uMVP; uniform sampler2D tSurf, tFoamTex; uniform float uBase, uTime;
out vec4 vP; out vec4 vN; out vec3 vI; ` +
  BREAKER_SURF +
  /* glsl */ `
void main() {
  vec3 p = position;
  float top = etaAt(p.xz);
  vN = vec4(0.0, 1.0, 0.0, p.x);
  vI = vec3(0.0, 0.0, 1.0);
  vP = vec4(p, aFace + 1.0);
  if (aFace < 0.5) {
    p = curlPos(position.xz, top, vI);
    if (vI.x > 0.002) {
      vec3 t;
      vec2 a = position.xz;
      float h = 0.0035;
      vec3 u = curlPos(a + vec2(h, 0.0), etaAt(a + vec2(h, 0.0)), t) - curlPos(a - vec2(h, 0.0), etaAt(a - vec2(h, 0.0)), t), v =
          curlPos(a + vec2(0.0, 0.006), etaAt(a + vec2(0.0, 0.006)), t) -
          curlPos(a - vec2(0.0, 0.006), etaAt(a - vec2(0.0, 0.006)), t);
      vN.xyz = normalize(cross(v, u) + 1e-9);
      vN.w = p.x;
    }
  } else {
    // 断面: 巻き込みの分だけ上端を持ち上げ、画素ごとに水の内側かを判定する
    if (aFace > 2.5) for (int s = 0; s < 2; s++) {
      Front f = getFront(s, p.z);
      float q = curlQ(f, p.x);
      if (f.w > 0.01 && q > -0.03 && q < 1.03) {
        top = max(top, f.yt + (f.yc - f.yt) * 1.25);
        vI.x = 1.0;
      }
    }
    p.y = mix(uBase, top, position.y);
  }
  vP.xyz = p;
  gl_Position = uMVP * vec4(p, 1.0);
}`;
export const GBUF_FS =
  COMMON +
  BREAKER_FN +
  /* glsl */ `
in vec4 vP;
in vec4 vN;
in vec3 vI;
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outN;
uniform sampler2D tSurf, tFoamTex;
uniform float uTime;
uniform vec3 uCam;` +
  BREAKER_SURF +
  /* glsl */ `
void main() {
  bool cut_ = false;
  if (vP.w > 3.5 && vI.x > 0.0) {
    // 真上へたどって水面を横切る回数が奇数なら水の中
    float n = 0.0;
    bool any_ = false;
    vec3 t;
    for (int s = 0; s < 2; s++) {
      Front f = getFront(s, vP.z);
      if (f.w < 0.01) continue;
      float len = CURL_LEN * f.J, x0 = f.x - CURL_BACK * f.J;
      if (vP.x < x0 || vP.x > x0 + len || any_) continue;
      any_ = true;
      vec2 a = vec2(x0, etaAt(vec2(x0, vP.z)));
      for (int i = 1; i <= 56; i++) {
        float x = x0 + len * float(i) / 56.0;
        vec3 C = curlPos(vec2(x, vP.z), etaAt(vec2(x, vP.z)), t);
        if ((a.x > vP.x) != (C.x > vP.x)) {
          float y = mix(a.y, C.y, (vP.x - a.x) / (C.x - a.x));
          if (y > vP.y) n += 1.0;
        }
        a = C.xy;
      }
    }
    if (any_ ? mod(n, 2.0) < 0.5 : vP.y > etaAt(vP.xz)) discard;
    cut_ = any_;
  }
  // 折れ目では面そのものの向きを使う
  vec3 Ng = vN.xyz / max(length(vN.xyz), 1e-4);
  if (vI.x > 0.002 && vP.w < 1.5) {
    vec3 fn = cross(dFdx(vP.xyz), dFdy(vP.xyz));
    fn /= max(length(fn), 1e-12);
    vec3 tc = normalize(uCam - vP.xyz);
    if (dot(fn, tc) < 0.0) fn = -fn;
    if (dot(Ng, tc) < 0.0) Ng = -Ng;
    Ng = normalize(mix(fn, Ng, smoothstep(0.0, 0.5, dot(Ng, fn))));
  }
  outP = vP.w < 1.5 ? vec4(vP.xyz, 1.0 + 0.45 * vI.x) : vP + vec4(0.0, 0.0, 0.0, cut_ ? 0.3 : 0.0);
  outN = vec4(Ng.xz, vN.w, sat(vI.y) * 0.98 + floor(clamp(vI.z, 0.0, 0.5) * 1000.0));
  if (Ng.y < 0.0) outN.x += 4.0;
}`;

// ---- 2) 1 画素 1 回だけ陰影を計算(上面と側壁は別プログラム) ----
export const SHADE_FS =
  COMMON +
  NOISE +
  POP_FN +
  SCENE_FN +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tPos, tNrm;
uniform float uPixel;
// cw = 巻き込みの割合, cn = その面の向き, ci = (白さ, 厚み)
vec3 shadeSurface(vec3 vPos, vec2 p, float nvar, float cw, vec3 cn, vec2 ci) {
  vec2 uv = toUV(p);
  vec4 s = textureLod(tSurf, uv, 0.0);
  float h = mix(s.z, max(s.z, ci.y), cw);
  // 水のない岩: 網目は隣の水位につられて動くので、その上の点で模様を決めると岩がちらつく。視線が本当の岩に当たる点を求めて使う
  float slope = uScene == 1 ? smoothstep(0.30, 0.60, length(textureLod(tBedN, uv, lodM(512.0) + 1.0).xy)) : 0.0, lim =
      mix(0.012, 0.034, slope); // lim = これより薄い水は、岩に張り付いた膜として扱う
  vec3 rp = vPos; // 岩の模様と照りを決める点。膜の厚みによらず、必ず岩の上に置く
  // 刻みはカメラからの距離で固定する。網目が動いても調べる点が変わらず、細い稜線に当たったり外れたりしない
  if (uScene == 1 && h < lim && cw < 0.01) {
    vec3 d = normalize(vPos - uCam), q;
    float l = length(vPos - uCam), t0 = (floor(l / 0.008) - 5.0) * 0.008 - l, a = t0, fa = 0.0, b = 9.0, fb = 0.0, u = t0, fu =
        0.0;
    // 岩に入る区間のうち、今の位置に一番近いものを選ぶ
    for (int i = 0; i < 12 + uZero2; i++) {
      float t = t0 + 0.008 * float(i);
      q = vPos + d * t;
      float e = q.y - bedH(q.xz);
      if (e <= 0.0 && fu > 0.0 && abs(t - 0.004) < abs(b - 0.004)) {
        a = u;
        fa = fu;
        b = t;
        fb = e;
      }
      if (t > 0.0 && b < 1.0) break;
      u = t;
      fu = e;
    }
    if (b < 1.0) {
      for (int i = 0; i < 4; i++) {
        float t = mix(a, b, clamp(fa / max(fa - fb, 1e-7), 0.1, 0.9));
        q = vPos + d * t;
        float e = q.y - bedH(q.xz);
        if (e <= 0.0) {
          b = t;
          fb = e;
        } else {
          a = t;
          fa = e;
        }
      }
      q = vPos + d * mix(a, b, fa / max(fa - fb, 1e-7));
      if (abs(q.z) < 0.999 && q.x > -1.249 && q.x < 0.999) {
        rp = q;
        vPos = mix(vPos, q, smoothstep(lim, lim * 0.4, h));
        p = vPos.xz;
        uv = toUV(p);
      }
    }
  }
  vec4 F = textureLod(tFoam, uv, 0.0);
  vec2 ru = toUV(rp.xz);
  vec4 G = textureLod(tGround, ru, 0.0);
  vec4 bl = textureLod(tBedL, ru, lodM(512.0));
  setWater(G.zw);
  vec3 V = normalize(uCam - vPos);
  // ---- ぬれと水膜は別々に扱う(暗化は長く、照りは水膜がある間だけ) ----
  vec4 dt = DET(rp.xz * 4.0, 4.0);
  float wetSoft = sat(G.x + (dt.z - 0.5) * 0.16 * (1.0 - abs(2.0 * G.x - 1.0)));
  float grain = uScene == 0 ? 0.00042 : 0.00020;
  float cover = smoothstep(grain * 0.25, grain * 1.9, h + (0.5 - dt.z) * grain * 0.9);
  if (slope > 0.0) cover = mix(cover, smoothstep(0.008, 0.034, h), slope); // 岩の斜面: 数mmの水では空を映さず、ぬれた岩のまま見せる。水面の見え方は厚みとともに徐々に出す
  bool bare = cover < 0.999 || h < (uScene == 1 ? lim : 0.004);
  Mat m;
  m.albedo = vec3(0.0);
  m.n = vec3(0.0, 1.0, 0.0);
  m.rough = 1.0;
  if (bare) m = groundMat(rp.xz, ru, max(wetSoft, cover), -1.0);
  vec3 Nw = normalize(vec3(-s.x, 1.0, -s.y));
  // 岩の薄い水: 照りの向きは岩に合わせ、揺れる水面の傾きを使わない
  if (uScene == 1) {
    cover *= smoothstep(0.0, 0.0010, h);
    if (h < lim) {
      float e = smoothstep(0.001, lim, h);
      vec2 bs = textureLod(tBedN, ru, lodM(1024.0) + 2.5).xy;
      Nw = normalize(mix(normalize(vec3(-bs.x, 1.0, -bs.y)), Nw, e));
      nvar *= e;
    }
    /* 膜は細かな凹凸を埋めるので、なめらかにした岩の向きを使う */
  } else if (h < 0.004) Nw = normalize(mix(m.n, Nw, smoothstep(0.0, 0.0022, h) * 0.75 + 0.25));
  if (cw > 0.0) { // 巻き込む面では計算した向きに、細かなさざ波だけを足す
    vec2 rq = abs(cn.x) > abs(cn.y) ? vec2(vPos.y - uTime * 0.25, p.y) : vec2(vPos.x, p.y);
    vec4 r = textureLod(tFoamTex, rq * 1.5, 3.5), r2 = textureLod(tFoamTex, (rq + vec2(0.004, 0.0)) * 1.5, 3.5), r3 =
        textureLod(tFoamTex, (rq + vec2(0.0, 0.004)) * 1.5, 3.5);
    vec3 c2 = normalize(cn + vec3(r.w - r2.w, 0.0, r.w - r3.w) * 0.9);
    if (dot(c2, V) < 0.0) c2 = -c2;
    Nw = normalize(mix(Nw, c2, smoothstep(0.0, 0.35, cw)));
  }
  float nv = dot(Nw, V);
  if (nv < 0.03) {
    Nw = normalize(Nw + V * (0.03 - nv));
    nv = 0.03;
  }

  // ---- 泡: 気泡の塊ひとつずつの丸みから、覆う範囲・向き・厚みを求める ----
  // 取り残された泡: 模様を流さず、その場に留める
  float stp = max(smoothstep(0.9, 2.4, length(s.xy)) * (1.0 - cw), smoothstep(0.10, 0.55, cw));
  vec3 sb = vec3(0.0);
  float ml = lodM(float(textureSize(tMap, 0).y) * 0.5) + 1.9 * stp;
  vec4 fm = textureLod(tMap, uv, ml);
  bool stay = fm.a > 0.5;
  float age = stay ? fm.b : 0.0;
  if (stay) fm.b = fm.g * 0.3;
  float tm = stay ? 0.0 : uTime;
  // 急な落ち口と砕けた前面: 真上からの地図では縦に伸びるので、面に沿う座標で気泡の塊を作り直す
  float cov = max(fm.g, smoothstep(0.05, 0.75, ci.x) * smoothstep(0.10, 0.55, cw));
  if (stp > 0.01 && cov > 0.01) {
    float al = abs(Nw.x) > abs(Nw.z) ? p.y : p.x, up1 = smoothstep(0.80, 0.55, Nw.y);
    bool dn = up1 >= 0.5;
    vec4 c2 = cyc2(uTime), fu = vec4(0.0);
    if (!dn && !stay) {
      vec4 f = textureLod(tFlowUV, uv, 0.0);
      vec2 ag = max(cycAge(uTime), 0.05);
      fu = mix(f.xy / ag.x, f.zw / ag.y, smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0))).xyxy * c2.xxyy;
    }
    /* 移動量 ÷ 経過 = 表面の速さ(テクスチャの数は上限なので増やせない) */ float kw = dn || stay ? 0.0 : smoothstep(0.15, 0.85, abs(c2.x) / (0.5 * CYC2));
    vec2 cs = stay ? vec2(0.0) : c2.zw * 5.0;
    float lf = lodM(2.1 * float(textureSize(tFoamTex, 0).x)), e = max(0.0040, gPx);
#define LUMP(q) (0.50 * textureLod(tFoamTex, (q) * 1.7 + vec2(0.17, tm * 0.11), max(lf, 4.0)).w + 0.33 * textureLod(tFoamTex, (q) * 3.1, max(lf + 0.5, 3.0)).w + 0.17 * textureLod(tFoamTex, (q) * vec2(5.3, 4.6) + vec2(0.31, tm * 0.23), max(lf + 1.3, 2.4)).w)
    // 落ちる水は下へ、それ以外は水と一緒に運ぶ
    float cl = 0.0, th = 0.72 - 0.42 * sat(cov * 1.15), nr = smoothstep(2.2, 0.2, lf);
    for (int i = 0; i < 2; i++) {
      float wi = i == 0 ? 1.0 - kw : kw;
      if (wi < 0.01) continue;
      vec2 d = i == 0 ? fu.xy : fu.zw, fq = dn ? vec2(al, vPos.y * 0.85 + tm * 0.50) : vec2(p.y - d.y, vPos.x - d.x) +
          (i == 0 ? cs.x : cs.y) * vec2(1.0, 2.7);
      float c0 = LUMP(fq);
      sb += wi * vec3(LUMP(fq + vec2(e, 0.0)) - c0, LUMP(fq + vec2(0.0, e)) - c0, 0.0) / e * 0.050 * stp;
      // 接写: 縁を細かな気泡でほぐす
      if (nr > 0.01) {
        float a = textureLod(tFoamTex, fq * vec2(6.1, 5.2) + vec2(0.13, tm * 0.21), max(lf + 1.5, 0.0)).z, b =
            textureLod(tFoamTex, fq * vec2(11.7, 10.3) + vec2(0.63, 0.29), max(lf + 2.5, 0.0)).z;
        c0 += nr * ((a - 0.5) * 0.26 + (b - 0.5) * 0.16);
      }
      cl += wi * c0;
    }
    sb = abs(Nw.x) > abs(Nw.z) ? vec3(0.0, sb.y, sb.x) : vec3(sb.x, sb.y, 0.0);
    fm.g = mix(fm.g, smoothstep(th - 0.14, th + 0.16, cl), stp);
    fm.r = mix(fm.r, (cl - 0.5) * 2.2 + 0.36, stp);
    fm.b = mix(fm.b, fm.g * 0.8, stp);
  }
  float op = 0.0;
  vec3 fcol = vec3(0.0);
  if (fm.g > 0.01) {
    vec2 px = exp2(ml) / vec2(textureSize(tMap, 0)), wd = 2.0 * px * DOM_SIZE;
    float den = textureLod(tMap, uv, max(3.6, ml)).g, low = textureLod(tMap, uv, max(2.5, ml)).r;
    vec2 gb = vec2(textureLod(tMap, uv + vec2(px.x, 0.0), ml).r - textureLod(tMap, uv - vec2(px.x, 0.0), ml).r,
        textureLod(tMap, uv + vec2(0.0, px.y), ml).r - textureLod(tMap, uv - vec2(0.0, px.y), ml).r) / wd * 0.0021;
    // 接写: 流れに乗る細かな気泡。地図の解像度より小さい粒を補う
    // 網目の大小の穴。古い所ほど開く
    float fin = smoothstep(0.0011, 0.0005, gPx), bub = 0.5, ew = 1.0, gr0 = 0.0;
    if (uFroth > 0.0 && stp < 0.95) {
      vec4 fu = textureLod(tFlowUV, uv, 0.0);
      float k = smoothstep(0.35, 0.65, abs(2.0 * fract(uTime / CYC) - 1.0)), lf = lodM(2.4 * float(textureSize(tFoamTex, 0).x)),
          fr = fm.b / max(fm.g, 0.05);
      vec2 cs = cycSeed(uTime);
      vec4 T = stay ? textureLod(tFoamTex, p * 2.4, lf) :
          mix(textureLod(tFoamTex, (p - fu.xy) * 2.4 + cs.x * vec2(1.0, 2.7), lf),
          textureLod(tFoamTex, (p - fu.zw) * 2.4 + cs.y * vec2(2.3, 1.0), lf), k);
      // 引き伸ばされた模様は使わない
      vec2 ex = vec2(0.008, 0.0) / DOM_SIZE.x, ey = vec2(0.0, 0.008) / DOM_SIZE.y;
      vec4 fx = textureLod(tFlowUV, uv + ex, 0.0) - fu, fy = textureLod(tFlowUV, uv + ey, 0.0) - fu;
      vec2 sw = smoothstep(vec2(0.95), vec2(0.35), vec2(length(vec4(fx.xy, fy.xy)), length(vec4(fx.zw, fy.zw))) / 0.008);
      ew = k < 0.5 ? mix(sw.x, min(sw.x, sw.y), 2.0 * k) : mix(min(sw.x, sw.y), sw.y, 2.0 * k - 1.0);
      float o = ew * max(smoothstep(0.72, 0.95, T.x * (0.60 + 0.80 * T.w) + 0.14 - 0.26 * fr),
          smoothstep(0.80, 0.98, T.y * (0.62 + 0.70 * T.w) - 0.15 * fr));
      {
        float c = pow(1.0 - uFroth, 1.6);
        o = sat((o - c) / (1.0 - c));
      }
      /* 半々では穴を薄くせず、小さく少なくする */ o *= mix(0.8 * smoothstep(0.54, 0.74, T.w), 1.0, uNet);
      /* まだら: 穴も所々にかたまって開く */ fm.g *= 1.0 - 0.94 * o * (1.0 - stp);
      fm.r -= uFroth * ew * 0.30 * smoothstep(0.35, 0.80, T.y) * (1.0 - stp);
    }
    if (uFroth > 0.0 && gPx < 0.0022) { // 気泡の粒: 引き伸ばされないよう短い周期で運ぶ。粒の間は水が透けて暗い
      float fg = sqrt(uFroth) * smoothstep(0.0022, 0.0009, gPx) * (1.0 - stp), lf =
          lodM(3.0 * float(textureSize(tFoamTex, 0).x)) * 0.8;
      vec4 c2 = cyc2(uTime);
      vec4 fw = textureLod(tFlowUV, uv, 1.0);
      vec2 ag = max(cycAge(uTime), 0.05), us =
          mix(fw.xy / ag.x, fw.zw / ag.y, smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0))), qa = (p - us * c2.x) *
          3.0 + c2.z * vec2(3.0, 7.0), qb = (p - us * c2.y) * 3.0 + c2.w * vec2(5.0, 2.0), o = vec2(0.0045, 0.0);
      float ka = smoothstep(0.25, 0.75, 1.0 - abs(c2.x) / (0.5 * CYC2));
      if (stay) {
        qa = p * 3.0;
        qb = qa;
      }
#define GRN(o) mix(mix(textureLod(tFoamTex, qb + (o), lf).z, textureLod(tFoamTex, qa + (o), lf).z, ka), mix(textureLod(tFoamTex, qb * 0.43 + (o), lf).z, textureLod(tFoamTex, qa * 0.43 + (o), lf).z, ka), 0.45)
      float b0 = GRN(vec2(0.0));
      bub = b0;
      gb += vec2(GRN(o) - b0, GRN(o.yx) - b0) * 0.75 * fg;
      if (uNet > 0.5) {
        fm.g *= mix(1.0, smoothstep(0.02, 0.42, fm.g * 0.75 + 0.55 * b0 - 0.12), fg);
        gr0 = fg;
      } else {
        float tn = smoothstep(0.0022, 0.0009, gPx) * (1.0 - stp), th = 0.80 - 0.98 * fm.g;
        fm.g = mix(fm.g, smoothstep(th - 0.10, th + 0.12, b0), tn);
        /* 濃さに応じた数の気泡を描く。薄い所は半透明の白でなく、まばらな粒になる */ gr0 = mix(fg, tn, smoothstep(0.75, 0.30, textureLod(tMap, uv, max(3.0, ml)).g));
        gb += vec2(GRN(o) - b0, GRN(o.yx) - b0) * 0.4 * (gr0 - fg);
      }
    }
    if (stay && gPx < 0.0022) { // 弾ける前の泡: 膜が薄く膨らんで砂が透け、縁が光る。弾けると中央から穴が広がる
      vec4 c;
      float al = popCell(p, age, 1.7, c), nr = smoothstep(0.0018, 0.0009, gPx) * (1.0 - stp), rp = c.w * nr, rim =
          smoothstep(0.50, 0.88, c.z), spot = smoothstep(0.30, 0.12, length(c.xy - vec2(-0.30, -0.32)));
      {
        vec2 e = vec2(px.x, 0.0) / exp2(ml), f = vec2(0.0, px.y) / exp2(ml);
        float m = max(max(textureLod(tMap, uv + e, ml).g, textureLod(tMap, uv - e, ml).g),
            max(textureLod(tMap, uv + f, ml).g, textureLod(tMap, uv - f, ml).g)), gr = nr * smoothstep(0.05, 0.25, age);
        fm.g = mix(fm.g, max(fm.g, smoothstep(0.10, 0.40, m)), gr);
      } /* 地図の粗い欠け方でなく、画面の細かさで切り抜く */
      fm.g *= mix(1.0, al, nr) * mix(1.0, mix(0.46, 1.0, max(rim, spot)), rp);
      fm.r += rp * (0.34 * max(rim, spot) - 0.14);
      gb += c.xy * rp * 0.8 * (1.0 - rim);
    }
    if (uFroth > 0.0) fin = 0.0;
    /* 長く運ぶ粒は伸びて縞になるので、なめらかな泡だけで使う */ if (fin > 0.0) {
      vec4 fu = textureLod(tFlowUV, uv, 0.0);
      float k = abs(2.0 * fract(uTime / CYC) - 1.0), lf = lodM(3.2 * float(textureSize(tFoamTex, 0).x));
      vec2 cs = cycSeed(uTime);
      if (stay) {
        fu = vec4(0.0);
        cs = vec2(0.0);
      }
      vec2 q0 = (p - fu.xy) * 3.2 + cs.x * vec2(1.0, 2.7), q1 = (p - fu.zw) * 3.2 + cs.y * vec2(2.3, 1.0), o =
          vec2(0.0018 * 3.2, 0.0);
      float b0 = mix(textureLod(tFoamTex, q0, lf).z, textureLod(tFoamTex, q1, lf).z, k), bx =
          mix(textureLod(tFoamTex, q0 + o, lf).z, textureLod(tFoamTex, q1 + o, lf).z, k), by =
          mix(textureLod(tFoamTex, q0 + o.yx, lf).z, textureLod(tFoamTex, q1 + o.yx, lf).z, k);
      bub = b0;
      gb += vec2(bx - b0, by - b0) * 0.55 * fin;
      fm.g *= mix(1.0, smoothstep(0.10, 0.55, fm.g + 0.45 * b0), fin);
      fm.r += (b0 - 0.4) * 0.35 * fin;
    }
    vec3 nf = normalize(Nw - vec3(gb.x, 0.0, gb.y) * (1.0 - stp) - clamp(sb, -1.2, 1.2));
    den = mix(den, cov, stp);
    low = mix(low, 0.42, stp);
    float thick = smoothstep(0.30, 0.90, den), fresh = fm.b / max(fm.g, 0.05);
    float wrap = max((dot(nf, uSun) + 0.45) / 1.45, 0.0) * mix(1.0, mix(0.50, 1.10, smoothstep(0.05, 0.60, bub)), gr0), back =
        pow(max(dot(-V, uSun), 0.0), 2.0);
    float cav = mix(0.58, 1.0, smoothstep(-0.20, 0.25, fm.r - low * 0.85));
    // 粒の間は下の水の色
    cav *= mix(1.0, mix(0.70, 1.05, smoothstep(0.05, 0.50, bub)), gr0);
    vec3 alb = mix(vec3(0.42, 0.455, 0.465), vec3(0.655, 0.665, 0.655), thick * (0.6 + 0.4 * fresh));
    alb = foamStain(alb);
    alb = mix(alb, mix(AIR_TINT * 0.86, wSca, wF), 0.60 * gr0 * smoothstep(0.34, 0.04, bub));
    fcol = alb * cav * (uSunColor * wrap * mix(textureLod(tBedL, uv, 4.0).x, 1.0, 0.35) * 0.78 +
        irradiance(normalize(nf + vec3(0.0, 0.3, 0.0))) * mix(bl.y, 1.0, 0.5) + uSunColor * back * 0.10);
    // 泡の膜の小さな照り
    vec3 Hf = normalize(V + uSun);
    fcol += uSunColor * 0.05 * pow(max(dot(nf, Hf), 0.0), 40.0) + skyL(reflect(-V, nf), 4.0) * 0.05;
    op = fm.g * mix(mix(0.66, 0.30, uNet), 0.96,
        max(smoothstep(0.12, 0.70, den), smoothstep(0.4, 0.9, fm.a))) /* 取り残された泡は、まばらになっても透けない。まだら: 薄くなるのでなく、粒の数が減って消える */ *
        mix(0.75, 1.0, cover);
    if (uScene == 1) {
      vec2 bs = textureLod(tBedN, uv, 1.0).xy;
      float st = smoothstep(0.9, 1.8, length(bs)) * smoothstep(0.020, 0.006, h);
      if (st > 0.01) {
        vec4 g = DET(vec2(abs(bs.x) > abs(bs.y) ? p.y : p.x, vPos.y * 0.45 + tm * 0.16) * 2.6, 2.6);
        op *= mix(1.0, smoothstep(0.42, 0.72, 0.5 * g.z + 0.5 * g.w) * 0.9, st);
      }
    }
    op = sat(op);
    op = op > 0.93 ? 1.0 : op;
  }
  if (op > 0.99 && uDebug == 0) return fcol; // 厚い泡の下は見えないので計算しない
  // ---- 乾いた面 / 湿った面 ----
  vec3 irr = vec3(0.0);
  float ndl = 0.0;
  if (bare) {
    irr = irradiance(m.n) * bl.y;
    ndl = max(dot(m.n, uSun), 0.0);
  }
  vec3 dryC = m.albedo * (uSunColor * ndl * bl.x + irr);
  if (cover < 0.999) { // 湿った砂のにぶい照り
    float a = mix(0.75, uScene == 0 ? 0.36 : 0.30, wetSoft);
    vec3 H = normalize(V + uSun);
    float nvg = max(dot(m.n, V), 0.05);
    float f = 0.028 + 0.972 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
    // 際限なく明るくしない
    float sg = ndl * ggx(max(dot(m.n, H), 0.0), a * a) * smithV(ndl, nvg, a * a) * f;
    sg = sg / (1.0 + sg / 0.22);
    dryC += uSunColor * bl.x * sg * PI * 0.32 * (0.35 + 0.65 * wetSoft);
    dryC += skyL(reflect(-V, m.n), 6.0) * bl.y * (0.028 + 0.62 * pow(1.0 - nvg, 4.0)) * wetSoft * wetSoft * 0.95;
  }
  vec3 col = dryC;
  float path = 0.0;
  vec2 hit = p;
  bool esc;
  if (cover > 0.001) {
    // 岩の薄い水: 浅いほど屈折を弱め、下の岩が揺れて見えないようにする
    vec3 R = refract(-V, Nw, 1.0 / 1.34);
    float rk = uScene == 1 ? smoothstep(lim * 0.9, lim * 2.0, h) : 1.0;
    if (rk < 1.0) R = normalize(mix(-V, R, rk));
    vec3 under;
    if (cw > 0.60) under = vec3(0.0);
    else if (h > 0.0025) {
      under = throughWater(vPos, R, h, path, hit, esc);
      if (esc) {
        under = (wSca * 0.8 + (1.0 - wF) * mix(vec3(0.13, 0.17, 0.165), vec3(0.20, 0.185, 0.13), uScene == 0 ? 1.0 : 0.25)) *
            (irradiance(vec3(0,1,0)) + uSunColor * uSun.y * 0.45) * 0.62;
        path = min(path, 0.12);
      }
      if (uScene == 1 && h < lim) under = mix(m.albedo * (uSunColor * ndl * bl.x + irr) * 0.96, under,
          smoothstep(lim * 0.2, lim, h)); // 境目をつくらない
    } else under = m.albedo * (uSunColor * ndl * bl.x + irr) * 0.96;
    // 吸収と散乱(濁り・水中の気泡)
    // 底の凹凸の陰は、濁った水の明るさには出ない
    if (wF > 0.0) bl = mix(bl, 0.5 + 0.5 * textureLod(tBedL, uv, 5.0), wF * (1.0 - exp(-2.5 * (wAbs.g + wVeil) * h)));
    vec3 amb = irradiance(vec3(0,1,0)) * mix(bl.y, 1.0, 0.5) + uSunColor * uSun.y * 0.42 * mix(bl.x, 1.0, 0.35);
    vec3 T = exp(-(wAbs + wVeil) * path);
    // 濃いほど砂粒が何度も光をはね返し、明るい砂色になる
    float od = textureLod(tSedN, uv, 0.0).w;
    vec3 silt = uScene == 0 ? mix(vec3(0.455, 0.352, 0.222), vec3(0.545, 0.450, 0.322), smoothstep(0.8, 5.0, od)) :
        vec3(0.315, 0.275, 0.205);
    // 浮いた砂の濁り: 流れに乗るむらと、日の当たる側の明るさ
    float sd = 0.0, slit = 1.0;
    if (od > 0.02) {
      vec4 fu = textureLod(tFlowUV, uv, 0.0);
      float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0));
      float n = mix(textureLod(tFoamTex, (p - fu.xy) * 1.3, 2.5).w, textureLod(tFoamTex, (p - fu.zw) * 1.3 + 0.37, 2.5).w, k);
      sd = od * clamp(0.30 + 1.4 * n, 0.15, 1.9) * clamp(path / max(h, 0.003), 1.0, 2.4) * smoothstep(0.0003, 0.0045, h);
      slit = clamp(1.0 + 0.30 * (sd - 1.6 * textureLod(tSedN, uv + uSun.xz * 0.018 / DOM_SIZE, 0.0).w) / (1.0 + 0.5 * od), 0.86,
          1.22) * mix(1.08, 0.90, smoothstep(0.4, 4.0, sd));
      // 立った波の面: 砂は足元から立ちのぼり、上ほど澄む
      float sf = smoothstep(0.35, 1.0, length(s.xy));
      sd = mix(sd, od * (1.35 - 1.05 * smoothstep(0.015, 0.085, h)) *
          (0.65 + 0.7 * textureLod(tFoamTex, vec2(p.y, vPos.y * 1.3 - uTime * 0.10) * 1.1, 2.5).w), sf);
      slit = mix(slit, 1.0, sf);
      // 接写: 雲を作る粒のざらつき
      if (gPx < 0.0010) {
        vec4 g = mix(DET((p - fu.xy) * 9.0, 9.0), DET((p - fu.zw) * 9.0 + 0.37, 9.0), k);
        silt *= 1.0 + smoothstep(0.0010, 0.0004, gPx) * ((g.z - 0.5) * 0.34 - 0.22 * step(g.w, 0.12));
      }
    }
    vec3 sc = wSca * amb * (1.0 - T);
    float tv = wF * (wAbs.g + wVeil) * path, o1 = (1.0 - exp(-sd)) * (sd + 1e-3) / (sd + tv + 1e-3); // 巻き上がった砂は、水の濁りと見える割合を分け合う
    // 舞う砂粒と、水中の気泡(air.js)
    under = under * T + sc;
    under = mix(under, silt * amb * 0.80 * slit, o1 * 0.92);
    vec4 gr = texelFetch(tGrain, ivec2(gl_FragCoord.xy), 0);
    float ga = 1.0 - exp(-gr.a);
    vec3 gc = gr.rgb / max(gr.a, 1e-3) * amb * (uScene == 0 ? 1.0 : 0.62) * slit;
    under = mix(under, mix(gc, max(gc, under * 1.12), 0.35), ga);
    // 立ち上がった波の面も、底より水の色が見える
    float up = smoothstep(0.015, 0.10, vPos.y - uSea) * (uScene == 0 ? smoothstep(0.050, 0.115, h) : smoothstep(0.02, 0.06, h));
    float cs = max(cw, (uScene == 0 ? 0.75 : 0.38) * smoothstep(0.12, 0.50, length(s.xy)) *
        (uScene == 0 ? smoothstep(0.045, 0.10, h) : smoothstep(0.015, 0.045, h)) * (0.35 + 0.65 * up));
    if (cs > 0.02) { // 水脈: 向こう側の空や底の色が厚みに応じて透け、日が当たると内から光る
      // 足元の浅い所は実際の水深で色が決まる
      float dp = max(vPos.y - bedH(vPos.xz), 0.003), th = min(min(ci.y, 0.075), mix(dp, dp * 1.6, cw)) * 1.4 / max(nv, 0.45);
      vec3 dn = (uScene == 0 ? vec3(0.300, 0.250, 0.180) : vec3(0.120, 0.120, 0.095)) * amb * 0.62, bg =
          mix(dn, skyL(normalize(R + vec3(0.0, 1e-3, 0.0)), 4.5) * 0.85, smoothstep(-0.25, 0.30, R.y));
      vec3 Tc = exp(-(wAbs + wVeil) * th * 1.3);
      float ck = exp(-wVeil * th);
      float back = pow(max(dot(-V, uSun), 0.0), 3.0) * smoothstep(0.12, 0.01, ci.y);
      vec3 cu = bg * Tc + mix(mix(uScatter * 0.9 + vec3(0.020, 0.030, 0.024), wSca, wF), silt * 0.55, (1.0 - exp(-0.45 * sd)) *
          (sd + 1e-3) / (sd + tv + 1e-3)) * mix(uScene == 0 ? 1.0 : 0.62, 1.0, wF) * amb *
          (1.0 - exp(-th * (3.6 + wF * wAbs + wVeil))) + mix(vec3(1.0), 2.2 * wSca, wF) * ck * uSunColor * back *
          vec3(0.10, 0.17, 0.14) + mix(vec3(1.0), 2.2 * wSca, wF) * ck * uSunColor * (1.0 - cw) * up *
          (uScene == 0 ? vec3(0.066, 0.098, 0.070) : vec3(0.034, 0.056, 0.046)) *
          (0.35 + 0.65 * pow(max(dot(-V, uSun), 0.0), 1.5));
      cu = mix(cu, gc, 0.92 * ga);
      under = mix(under, cu, smoothstep(0.02, 0.60, cs));
      path = mix(path, th, cw);
    }
    // 水面反射と太陽のきらめき
    // 薄い膜は粒の凹凸を拾ってにじむ
    float var = min(nvar * (uScene == 1 ? 0.55 : 0.30), uScene == 1 ? 0.30 : 0.10);
    float thin = smoothstep(0.0035, 0.0006, h);
    float rough = sqrt(sq(uScene == 0 ? 0.042 : 0.055) + var * (uScene == 0 ? 0.55 : 1.0) + 0.020 * cw);
    float fr = fresnelW(nv);
    vec3 rr = reflect(-V, Nw);
    float dk = cw * smoothstep(0.15, -0.45, rr.y);
    rr.y = abs(rr.y) + 0.01;
    vec3 sky = skyL(rr, clamp(1.2 + rough * 9.0, 0.0, 5.0));
    if (uScene == 1 && fr > 0.022) sky = rockReflect(vPos + vec3(0, 0.002, 0), normalize(rr), sky);
    // 筒の内側は空ではなく水と底を映す
    sky = mix(sky, mix(uScatter * 2.2 + (uScene == 0 ? vec3(0.13, 0.105, 0.075) : vec3(0.05)), wSca, wF) * amb, dk);
    vec3 H = normalize(V + uSun);
    float nl = max(dot(Nw, uSun), 0.0);
    float a2 = rough * rough + 0.0012 + thin * (uScene == 1 ? 0.07 : 0.05);
    float spec = ggx(max(dot(Nw, H), 0.0), a2) * smithV(nl, nv, a2) * nl * fresnelW(max(dot(V, H), 0.0));
    vec3 water = under * (1.0 - fr) + sky * fr + uSunColor * spec /
        (1.0 + spec / mix(uScene == 1 ? 1.6 : 2.4, uScene == 1 ? 0.24 : 0.32, thin)) * PI * 0.55 * bl.x * (1.0 - 0.75 * cw);
    col = mix(dryC, water, cover);
  }
  // ぬれた岩: 薄い水膜が細かな凹凸をなぞり、面の粒ごとに日差しと空を返す。粒の大きさは画素に合わせて2段を混ぜるので、離れても潰れたり、ちらついたりしない
  if (uScene == 1 && bare) {
    float film = smoothstep(0.35, 0.95, max(wetSoft, cover)) * mix(smoothstep(0.0045, 0.0012, h), 1.0 - cover, slope);
    if (film > 0.01) {
      vec2 bs = textureLod(tBedN, ru, 1.0).xy, q = length(bs) < 1.0 ? rp.xz : vec2(abs(bs.x) > abs(bs.y) ? rp.z : rp.x, rp.y);
      q += 0.0045 * (dt.xy - 0.5) + 0.0022 * sin(q.yx * 310.0 + 9.0 * dt.w);
      float L = log2(max(gPx * 2.0, 0.0018) / 0.0018), l0 = floor(L), lf = L - l0;
      vec3 H = normalize(V + uSun), gl = vec3(0.0);
      for (int i = 0; i < 2; i++) {
        float cs = 0.0018 * exp2(l0 + float(i)), wi = i == 0 ? 1.0 - lf : lf;
        vec2 g = mat2(0.80, 0.60, -0.60, 0.80) * q / cs + 0.5 * sin(q.yx / cs * 0.37 + float(i));
        g.x += 0.5 * mod(floor(g.y), 2.0);
        ivec2 id = ivec2(floor(g));
        int sd = 40 + int(l0) + i;
        vec3 r = hash3(id, sd), r2 = hash3(id, sd + 31);
        vec2 o = fract(g) - 0.5 - (r.xy - 0.5) * 0.62, t = r2.xy + r2.yz - 1.0;
        vec3 nn = normalize(m.n + vec3(t.x, 0.35 * (r.z - 0.5), t.y) * 0.85);
        o.x *= 0.7 + 0.8 * r2.z;
        float rr = mix(0.14, 0.46, r.z * r.z), spot = smoothstep(rr, rr * 0.35, length(o)) * wi * step(0.18, r2.y), su =
            pow(max(dot(nn, H), 0.0), 120.0) * step(0.0, dot(nn, uSun));
        gl += spot * (uSunColor * bl.x * su * 1.10 + skyL(reflect(-V, nn), 3.0) * mix(bl.y, 1.0, 0.25) * mix(0.45, 1.0, bl.x) *
            fresnelW(max(dot(nn, V), 0.0)) * 2.6);
      }
      col += film * gl;
    }
  }
  col = mix(col, fcol, op);
  if (uDebug > 0) {
    if (uDebug == 1) col = mix(vec3(0.30, 0.25, 0.19), vec3(0.05, 0.28, 0.42), sat(h / 0.12)) + vec3(0.1, 0.25, 0.25) *
        step(4e-4, h);
    if (uDebug == 2) col = mix(vec3(0.42, 0.33, 0.21), vec3(0.06, 0.16, 0.25), G.x) + vec3(0.0, 0.16, 0.2) * cover;
    if (uDebug == 3) col = vec3(0.05, 0.07, 0.10) + vec3(0.75, 0.62, 0.42) * textureLod(tMap, uv, 0.0).g + vec3(0.05, 0.30, 0.42)
        * F.y + vec3(0.3, 0.0, 0.1) * F.x;
    // 格子(実際の網目の 8 本に 1 本)
    if (uDebug == 5) {
      vec2 g = vec2(p.x + 1.25, p.y + 1.0) * 20.0, d = abs(fract(g + 0.5) - 0.5) / max(fwidth(g), 1e-4);
      col = mix(col * 0.35 + vec3(0.05, 0.07, 0.09), vec3(0.45, 0.85, 0.80), smoothstep(1.3, 0.4, min(d.x, d.y)));
    }
    // 濁り(橙)・堆積(緑)・侵食(紫)
    if (uDebug == 6) {
      vec4 b = textureLod(tSedN, uv, 0.0);
      col = mix(vec3(0.16, 0.20, 0.24), vec3(0.95, 0.70, 0.30), 1.0 - exp(-0.5 * b.w)) + vec3(0.0, 0.35, 0.15) * sat(b.z * 0.7) +
          vec3(0.35, 0.0, 0.25) * sat(-b.z * 0.7);
    }
    if (uDebug == 4) col = vec3(0.45, 0.45, 0.42) * (0.25 + 0.75 * max(dot(normalize(vec3(-s.x, 1.0, -s.y)), uSun), 0.0));
  }
  return col;
}
void main() {
  vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0);
  vec4 Q = texelFetch(tNrm, ivec2(gl_FragCoord.xy), 0);
  vec2 p0 = vec2(Q.z, P.z);
  float cw = sat((P.w - 1.0) / 0.45), sg = Q.x > 2.0 ? -1.0 : 1.0;
  Q.x -= Q.x > 2.0 ? 4.0 : 0.0;
  vec3 cn = vec3(Q.x, sg * sqrt(max(1.0 - dot(Q.xy, Q.xy), 0.0)), Q.y);
  vec4 s = textureLod(tSurf, toUV(p0), 0.0);
  vec3 n = normalize(mix(vec3(-s.x, 1.0, -s.y), cn, cw));
  vec3 dn = fwidth(n);
  float nvar = dot(dn, dn) + 0.05 * cw;
  if (P.w < 0.5 || P.w > 1.5) discard;
  vec3 v = uCam - P.xyz;
  float dist = length(v);
  gPx = dist * uPixel / sqrt(clamp(abs(v.y / dist), 0.12, 1.0));
  outColor = vec4(grade(shadeSurface(P.xyz, p0, nvar, cw < 0.01 ? 0.0 : cw, cn, vec2(fract(Q.w) / 0.98, floor(Q.w) * 0.001))),
      1.0);
}`;
export const SHADE_WALL_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  PLUME_FN +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tPos, tPlA;
uniform highp sampler3D tNoise3;
uniform float uPixel;
// 浮いた砂の縦の分布。底ほど濃く、かき混ぜが強いほど上まで届く(平均が 1)
float wallProf(float us, float z) {
  float r = min(0.13 / (0.4 * us + 1e-3), 12.0);
  return r * exp(-r * sat(z)) / (1.0 - exp(-r));
}
vec3 shadeWall(vec3 vPos, vec3 vN, bool curl) {
  vec2 uv = toUV(vPos.xz);
  vec4 s = textureLod(tSurf, uv, 0.0);
  float b = bedH(vPos.xz);
  setWater(textureLod(tGround, uv, 0.0).zw);
  vec3 V = normalize(uCam - vPos);
  vec2 q = vec2(abs(vN.x) > 0.5 ? vPos.z : vPos.x, vPos.y);
  vec3 col;
  float ndl = max(dot(vN, uSun), 0.0);
  vec3 irr = irradiance(normalize(vN + vec3(0, 0.25, 0)));
  if (curl && vPos.y > b + 0.002) s.z = max(s.z, 0.03);
  if (vPos.y > b && s.z > 0.0015) {
    vec3 R = refract(-V, vN, 1.0 / 1.34);
    float path;
    vec2 hit;
    bool esc;
    vec3 under = throughWater(vPos, R, 0.0, path, hit, esc);
    vec4 F = textureLod(tFoam, uv, 0.0);
    vec3 amb = irradiance(vec3(0,1,0)) + uSunColor * uSun.y * 0.45;
    {
      vec4 bl = textureLod(tBedL, uv, 0.0);
      Mat gm = groundMat(vPos.xz, uv, 1.0, -1.0);
      under = mix(gm.albedo * (uSunColor * uSun.y * 0.7 * bl.x + irr), under, smoothstep(0.006, 0.030, s.z));
      if (s.z < 0.012) esc = false;
    }
    if (esc) under = mix(mix(uScatter * 1.5 + 0.10, vec3(0.42, 0.52, 0.53), 0.5) * 0.62, wSca, wF) * amb;
    vec3 T = exp(-(wAbs + wVeil) * path);
    col = under * T + wSca * amb * (1.0 - T);
    float tv = wF * (wAbs.g + wVeil) * min(path, 0.10);
    col = mix(col, (uScene == 0 ? vec3(0.455, 0.352, 0.222) : vec3(0.315, 0.275, 0.205)) * amb * 0.8,
        (1.0 - exp(-textureLod(tSedN, uv, 0.0).w * min(path, 0.10) / max(s.z, 0.012) *
        wallProf(textureLod(tSed, uv, 0.0).w, (vPos.y - b) / max(s.z, 1e-3)))) * 0.88);
    // 断面に見える気泡の雲。濃さは渦に運ばれた3次元の計算から読む
    {
      float dz = max(s.w - vPos.y, 0.0);
      vec2 pc = plume(tPlA, uv, 1.0 - dz / max(s.z, 0.004)).xy;
      float cn = (pc.x + pc.y) / (1.0 + 0.03 * wVeil);
      vec4 gr = texelFetch(tGrain, ivec2(gl_FragCoord.xy), 0);
      if (cn > 0.05) {
        vec3 o = vec3(0.0, -uTime * 0.05, 0.0);
        float n = textureLod(tNoise3, (vPos + o).yzx * 13.0 + vPos.x * 1.7, 0.0).r, tau = cn * (0.70 + 0.35 * n) *
            min(path, 0.030);
        col = mix(col, mix(AIR_TINT, 0.5 * wSca + 0.5 * AIR_TINT * wSca / max(wSca.r, max(wSca.g, wSca.b)), wF) * amb *
            mix(0.80, 1.06, smoothstep(0.2, 3.0, tau)) * exp(-uAbsorb * (0.02 + 1.8 * dz)), 1.0 - exp(-tau));
      }
      if (gr.a > 0.004) col = mix(col, gr.rgb / gr.a * amb * 0.84, 1.0 - exp(-1.4 * gr.a));
    }
    float f = fresnelW(max(dot(vN, V), 0.02));
    col = mix(col, skyL(reflect(-V, vN), 5.0), f);
    // 水面のふち
    float rim = smoothstep(0.0045, 0.0, abs(s.w - vPos.y));
    col = mix(col, skyL(vec3(vN.x, 0.8, vN.z), 5.0) * 0.8, rim * (curl ? 0.0 : 0.55));
  } else {
    float dep = b - vPos.y;
    vec4 d = DET(q * 4.0, 4.0), d2 = DET(q.yx * 0.9 + 0.3, 0.9);
    vec3 a;
    float g = textureLod(tGround, uv, 0.0).x;
    if (uScene == 0) {
      a = mix(vec3(0.360, 0.292, 0.212), vec3(0.490, 0.415, 0.318), d.z);
      a = mix(a, vec3(0.135, 0.112, 0.098), step(d.w, 0.105) * 0.7);
      a = mix(a, vec3(0.56, 0.49, 0.395), step(0.82, d.w) * 0.6);
      float lam = gnoise(vec2(q.x * 3.0, dep * 95.0 + 0.8 * gnoise(vec2(q.x * 5.0, dep * 9.0), ivec2(0), 4)), ivec2(0), 5); // 葉理
      a *= 0.93 + 0.16 * lam;
      a = mix(a, a * vec3(0.72, 0.66, 0.62), smoothstep(0.35, 0.62, gnoise(vec2(q.x * 1.2, dep * 34.0), ivec2(0), 6)));
      // 地下水面より下は飽和、上は毛管帯で徐々に乾く。表層からの浸透も重ねる
      float wt = smoothstep(0.075, 0.0, vPos.y - uSea + 0.012 * gnoise(q * 14.0, ivec2(0), 7));
      float inf = g * exp(-dep / 0.028);
      float w = 1.0 - (1.0 - wt) * (1.0 - inf);
      a *= mix(vec3(1.0), vec3(0.56, 0.53, 0.49), w);
    } else {
      float s1 = (vPos.y + 0.30 * vPos.x + 0.12 * vPos.z + 0.012 * gnoise(q * 7.0, ivec2(0), 4)) / 0.036;
      float r = hash3(ivec2(int(floor(s1)), 0), 9).x;
      a = mix(vec3(0.20, 0.183, 0.158), vec3(0.325, 0.29, 0.24), r * 0.7 + d2.z * 0.4);
      a *= 0.78 + 0.34 * d.z;
      a *= mix(0.80, 1.0, smoothstep(0.0, 0.16 + 0.2 * r, min(fract(s1), 1.0 - fract(s1))) );
      a *= mix(1.0, 0.62, max(smoothstep(0.03, -0.02, vPos.y - uSea), g * exp(-dep / 0.012)));
    }
    vec2 gg = (d.xy - 0.5) * 1.1;
    vec3 n = normalize(vN + (abs(vN.x) > 0.5 ? vec3(0, gg.y, gg.x) : vec3(gg.x, gg.y, 0)));
    col = a * (uSunColor * max(dot(n, uSun), 0.0) + irr * mix(1.05, 1.45, smoothstep(uBase, 0.0, vPos.y)) + uSunColor * uSun.y *
        0.16);
  }
  return col;
}
void main() {
  vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0);
  if (P.w < 1.5 || P.w > 6.5) discard;
  vec3 v = uCam - P.xyz;
  float dist = length(v);
  vec3 fn = P.w < 2.5 ? vec3(1,0,0) : P.w < 3.5 ? vec3(-1,0,0) : P.w < 4.5 ? vec3(0,0,1) : vec3(0,0,-1);
  gPx = dist * uPixel / sqrt(clamp(abs(dot(fn, v / dist)), 0.12, 1.0));
  outColor = vec4(grade(shadeWall(P.xyz, fn, fract(P.w) > 0.2 && fract(P.w) < 0.4)), 1.0);
}`;

// ---- 3) 埋め込み先の画面へ合成(輪郭のアンチエイリアスと奥行き付き) ----
export const COMPOSE_VS =
  COMMON +
  /* glsl */ `
in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
export const COMPOSE_FS =
  COMMON +
  /* glsl */ `
// uMesh: xy = カーソル(画面の割合), z = 丸窓の半径(高さの割合)。uWire = 0 なし / 1 左右 / 2 丸窓 / 3 全体。uCell = 網目の1目[m]
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tShade, tPos, tSpr, tFVol;
uniform mat4 uMVP;
uniform vec3 uGradeLow, uGradeHigh;
uniform float uExposure;
uniform vec3 uMesh;
uniform int uWire;
uniform vec2 uCell;
` +
  GRADE +
  /* glsl */ `
float L(vec4 c) { return dot(c.rgb, vec3(0.299, 0.587, 0.114)) + c.a * 0.4; }
// 網目: 描画に使う三角形と同じ目。1目が 8 画素より細かくなる遠くでは、2倍ずつ粗い目へなめらかに移す
float wires(vec2 g, vec2 fw) {
  fw = max(fw, 1e-5);
  float l = log2(max(max(fw.x, fw.y) * 8.0, 1.0)), k = exp2(floor(l)), o = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 q = g / k, f = fw / k;
    vec3 a = abs(fract(vec3(q, q.x + q.y) + 0.5) - 0.5) / vec3(f, f.x + f.y);
    o = max(o, smoothstep(1.2, 0.3, min(a.x, min(a.y, a.z))) * (i == 0 ? 1.0 - fract(l) : 1.0));
    k *= 2.0;
  }
  return o;
}
void main() {
  vec2 r = 1.0 / vec2(textureSize(tShade, 0));
  vec4 m = textureLod(tShade, vUv, 0.0);
  vec4 nw = textureLod(tShade, vUv + r * vec2(-0.5, -0.5), 0.0), ne = textureLod(tShade, vUv + r * vec2(0.5, -0.5), 0.0), sw =
      textureLod(tShade, vUv + r * vec2(-0.5, 0.5), 0.0), se = textureLod(tShade, vUv + r * vec2(0.5, 0.5), 0.0);
  float a = L(nw), b = L(ne), c = L(sw), d = L(se), e = L(m);
  float mn = min(e, min(min(a, b), min(c, d))), mx = max(e, max(max(a, b), max(c, d)));
  vec4 sp = textureLod(tSpr, vUv, 0.0), fv = textureLod(tFVol, vUv, 0.0);
  if (mx <= 0.0 && sp.a < 0.01 && fv.a < 0.01) discard;
  vec4 col = m;
  if (mx - mn > max(0.06, mx * 0.14)) {
    vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d));
    float rd = max((a + b + c + d) * 0.03, 1.0 / 128.0);
    dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + rd), -6.0, 6.0) * r;
    vec4 A = 0.5 * (textureLod(tShade, vUv - dir / 6.0, 0.0) + textureLod(tShade, vUv + dir / 6.0, 0.0));
    vec4 B = A * 0.5 + 0.25 * (textureLod(tShade, vUv - dir * 0.5, 0.0) + textureLod(tShade, vUv + dir * 0.5, 0.0));
    float lb = L(B);
    col = (lb < mn || lb > mx) ? A : B;
  } else { col.rgb += (m.rgb - 0.25 * (nw + ne + sw + se).rgb) * 0.45 * m.a; } // 拡大で失われる細部を少し戻す
  if (fv.a > 0.004) col = mix(col, vec4(grade(fv.rgb / fv.a), 1.0), min(fv.a, 1.0)); // 厚みのある泡
  if (sp.a > 0.004) {
    float c = 1.0 - exp(-sp.a);
    col = mix(col, vec4(grade(sp.rgb / sp.a), 1.0), c);
  }
  if (col.a < 0.004) discard;
  vec4 P = textureLod(tPos, vUv, 0.0);
  if (P.w < 0.5) {
    vec2 o = r;
    for (int i = 0; i < 4; i++) {
      vec4 Q = textureLod(tPos, vUv + o * vec2(i < 2 ? (i == 0 ? 1 : -1) : 0, i < 2 ? 0 : (i == 2 ? 1 : -1)), 0.0);
      if (Q.w > 0.5) P = Q;
    }
  }
  vec4 q = uMVP * vec4(P.xyz, 1.0);
  gl_FragDepth = P.w > 0.5 ? clamp(q.z / q.w * 0.5 + 0.5, 0.0, 1.0) : 1.0;
  if (uWire > 0) { // カーソルを境に、完成画と網目を入れ替える
    // 境目までの画素数。正の側が網目
    vec2 dl = (vUv - uMesh.xy) / r;
    float e = uWire > 2 ? 1e4 : uWire > 1 ? uMesh.z / max(r.x, r.y) - length(dl) : -dl.x;
    // 内部の解像度が画面より粗くても線がギザギザにならないよう、位置は周りの4点から補間し、傾きもそこから求める
    vec2 g = vUv / r - 0.5, gf = fract(g);
    ivec2 gi = ivec2(floor(g)), gm = textureSize(tPos, 0) - 1;
    vec4 c0 = texelFetch(tPos, clamp(gi, ivec2(0), gm), 0), c1 = texelFetch(tPos, clamp(gi + ivec2(1, 0), ivec2(0), gm), 0), c2 =
        texelFetch(tPos, clamp(gi + ivec2(0, 1), ivec2(0), gm), 0), c3 = texelFetch(tPos, clamp(gi + 1, ivec2(0), gm), 0);
    vec4 cw = vec4(c0.w, c1.w, c2.w, c3.w);
    bool same = all(lessThan(abs(cw - P.w), vec4(0.6)));
    if (same) P.xyz = mix(mix(c0.xyz, c1.xyz, gf.x), mix(c2.xyz, c3.xyz, gf.x), gf.y);
    vec3 px = same ? mix(c1.xyz - c0.xyz, c3.xyz - c2.xyz, gf.y) : vec3(1e-3), py = same ?
        mix(c2.xyz - c0.xyz, c3.xyz - c1.xyz, gf.x) : vec3(1e-3, 0.0, -1e-3);
    vec2 sc = fwidth(vUv) / r;
    vec3 fp = abs(px) * sc.x + abs(py) * sc.y;
    vec3 fn = abs(cross(px, py));
    bool top = P.w < 1.5 || P.w > 8.5 || (fn.y > fn.x && fn.y > fn.z);
    float ln = (top ? wires((P.xz + 1.0) / uCell, fp.xz / uCell) : fn.x > fn.z ? wires(P.zy / uCell.y, fp.zy / uCell.y) :
        wires(P.xy / uCell.y, fp.xy / uCell.y)) * step(P.w, 10.5) * step(0.5, P.w);
    vec3 net = mix(col.rgb * 0.42 + vec3(0.040, 0.060, 0.080) * col.a, mix(vec3(0.24, 0.52, 0.62), vec3(0.72, 0.90, 0.78),
        smoothstep(-0.12, 0.14, P.y)) * col.a, ln * 0.9);
    col.rgb = mix(col.rgb, net, smoothstep(-0.5, 0.5, e));
    col.rgb = mix(col.rgb, vec3(0.86, 0.80, 0.62) * col.a, 0.8 * smoothstep(1.6, 0.6, abs(e)));
  }
  outColor = vec4(clamp(col.rgb, uGradeLow * col.a, uGradeHigh * col.a), col.a); // 強調しても階調の範囲を出さない
}`;

// ---- 飛沫: 点として描き、速さの分だけ伸ばす。色と濃さを足し合わせ、重なりの順によらず合成する ----
export const SPRAY_VS =
  COMMON +
  KIND +
  PT +
  /* glsl */ `
uniform sampler2D tSurf, tFoam;
uniform mat4 uMVP;
uniform vec3 uCam, uSun;
uniform vec2 uRes;
uniform float uPixel;
flat out vec4 vS;
flat out vec4 vC;
flat out vec3 vD;
void main() {
  ivec2 c = cell();
  vec4 P = texelFetch(tPos, c, 0);
  vec4 V = texelFetch(tVel, c, 0);
  if (P.w <= 0.0 || int(V.w) != SPRAY) CULL
  float s = fract(V.w) / 0.98, r = dropR(s);
  vec4 a = uMVP * vec4(P.xyz, 1.0), b = uMVP * vec4(P.xyz - V.xyz * 0.0013, 1.0);
  if (a.w < 0.02) CULL
  vec2 pa = a.xy / a.w * uRes * 0.5, pb = b.xy / b.w * uRes * 0.5, d = pa - pb;
  float l = length(d), dist = length(uCam - P.xyz), R = r * mix(1.6, 0.85, smoothstep(0.0007, 0.0022, r)) / (dist * uPixel), R1 =
      max(R, 0.62);
  vS = vec4(l > 0.01 ? d / l : vec2(1.0, 0.0), min(l, 9.0 + 2.0 * R1) * 0.5, R1);
  float age = 2.0 - P.w, C = min((0.0022 + 0.026 * min(age, 0.45)) * (0.4 + 1.2 * fract(s * 77.7)) / (dist * uPixel), 11.0);
  vD = vec3(dist, C, s * 40.0);
  float half_ = vS.z + R1 + C + 0.7;
  float dep = P.y - textureLod(tSurf, toUV(P.xz), 0.0).w;
  float ao = mix(0.62, 1.0, smoothstep(0.0, 0.06, dep));
  vC = vec4(ao, min(1.0, R * R / (R1 * R1)) * R1 * 1.9 / (vS.z + R1 * 1.9) , smoothstep(1.6, 3.4, R), s);
  gl_Position = vec4((pa + pb) * 0.5 / (uRes * 0.5) * a.w, a.z, a.w);
  gl_PointSize = half_ * 2.0;
}`;
export const SPRAY_DRAW_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  /* glsl */ `
flat in vec4 vS;
flat in vec4 vC;
flat in vec3 vD;
out vec4 outColor;
uniform sampler2D tGPos;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  if (g.w > 8.0 || (g.w > 0.5 && length(uCam - g.xyz) < vD.x - 0.004)) discard;
  vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * (vS.z + vS.w + vD.y + 0.7) * 2.0;
  float d = 9.0, m = 0.0;
  vec2 e = vec2(0.0);
  for (int i = 0; i < 7; i++) { // 1 粒 = いっしょに飛ぶ小滴の群れ。時間とともに広がる
    float fi = float(i), a = 6.283 * fract(vD.z * (3.17 + fi * 1.93)), rr = i == 0 ? 0.9 :
        mix(0.22, 0.72, pow(fract(vD.z * (1.7 + fi * 0.61)), 2.0));
    vec2 o = i == 0 ? vec2(0.0) : vec2(cos(a), sin(a)) * vD.y * sqrt(fract(vD.z * (5.3 + fi * 2.71)));
    vec2 k = q - o;
    vec2 ee = k - vS.xy * clamp(dot(k, vS.xy), -vS.z, vS.z);
    float R = max(vS.w * rr, 0.5), dd = length(ee) / R, mm = smoothstep(1.0 + 0.5 / R, 1.0 - 0.6 / R, dd) *
        min(1.0, vS.w * rr / R + 0.15);
    if (mm > m) {
      m = mm;
      d = dd;
      e = ee * (vS.w / R);
    }
  }
  if (m < 0.01) discard;
  // 細かい粒: 光を散らして白っぽい
  vec3 up = irradiance(vec3(0.0, 1.0, 0.0));
  vec3 white = (up * 0.62 + uSunColor * 0.40) * vC.x * 0.80;
  // 大きい粒: 上下が逆さに映る水玉
  vec2 n = e / vS.w;
  float rim = smoothstep(0.45, 1.0, d);
  vec3 clear = 0.45 * white + 0.55 * mix(up * vec3(0.52, 0.58, 0.57), up * vec3(0.95, 1.0, 1.02), smoothstep(-0.7, 0.7, -n.y)) *
      mix(1.0, 0.62, rim) + uSunColor * 0.75 * smoothstep(0.42, 0.10, length(n - vec2(0.30, 0.38)));
  float a = m * vC.y * mix(1.5, 1.7, vC.z);
  outColor = vec4(mix(white, clear, vC.z) * a, a);
}`;
