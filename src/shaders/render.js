import { COMMON, NOISE } from './common.js';

export const SKY_FN = /* glsl */`
// 空は半球を立体射影した 1 枚のテクスチャ。mip をぼけとして使う
vec2 skyUV(vec3 d) { d.y = max(d.y, 0.0); d = normalize(d); return d.xz / (1.0 + d.y) * 0.485 + 0.5; }
`;

export const SKY_FS = COMMON + NOISE + /* glsl */`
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
export const FOAM_TEX_FS = COMMON + NOISE + /* glsl */`
in vec2 vUv; out vec4 outColor;
void main() {
  vec2 w = 0.022 * vec2(fbm(vUv * 10.0, ivec2(10), 4, 0.55, 1), fbm(vUv * 10.0, ivec2(10), 4, 0.55, 2));
  vec2 u = vUv + w;
  float big = gnoise(vUv * 5.0, ivec2(5), 3);
  Cell a = worley(u * 13.0, ivec2(13), 1.0, 4);
  Cell b = worley(u * 31.0, ivec2(31), 1.0, 5);
  Cell e = worley(vUv * 84.0, ivec2(84), 1.0, 6);
  Cell g = worley(vUv * 170.0, ivec2(170), 1.0, 7);
  float re = hash3(e.id, 8).x, rg = hash3(g.id, 9).x;
  float de = sqrt(max(1.0 - sq(e.f1 / mix(0.34, 0.62, re)), 0.0)); float dg = sqrt(max(1.0 - sq(g.f1 / mix(0.4, 0.66, rg)), 0.0));
  outColor = vec4(sat(a.edge * 1.75 + 0.10 * big), sat(b.edge * 1.8), max(de * step(0.45, re), dg * 0.72), 0.5 + 0.72 * fbm(vUv * 5.0, ivec2(5), 6, 0.62, 10));
}`;

const SCENE_FN = /* glsl */`
uniform sampler2D tSurf, tFoam, tFlowUV, tFlowUF, tGround, tBedN, tBedM, tBedL, tDetail, tFoamTex, tCaustic, tSky;
uniform vec3 uCam, uSun, uSunColor, uAbsorb, uScatter, uGradeLow, uGradeHigh;
uniform float uTime, uSea, uExposure, uBase; uniform int uScene, uDebug;
uniform mat4 uInvModel; uniform int uZero2;
` + SKY_FN + /* glsl */`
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
float bedH(vec2 p) { return textureLod(tBedN, toUV(p), 0.0).z; }

// 泡の被覆率と気泡の凹凸。density = 泡の量, age = 古さ(0 新しい → 1 レース状)
vec4 foamPattern(vec2 p, vec2 uv, float lodBias) {
  vec4 fu = textureLod(tFlowUV, uv, 0.0), ff = textureLod(tFlowUF, uv, 0.0); float l = lodM(2048.0) + lodBias;
  float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0)), kf = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYCF) - 1.0));
  // 大きなむらは長く追い、網目と気泡は短い周期で張り替えて伸びすぎを防ぐ
  float w = mix(textureLod(tFoamTex, (p - fu.xy) * 2.0, l + 1.0 + lodBias * 2.3).w, textureLod(tFoamTex, (p - fu.zw) * 2.0 + vec2(0.37, 0.5), l + 1.0 + lodBias * 2.3).w, k);
  vec3 f = mix(textureLod(tFoamTex, (p - ff.xy) * 2.0, l).xyz, textureLod(tFoamTex, (p - ff.zw) * 2.0 + vec2(0.71, 0.5), l).xyz, kf);
  w = sat((w - 0.5) / sqrt(k * k + (1.0 - k) * (1.0 - k)) + 0.5); // 混合で失われる濃淡を戻す
  // 強く伸びた所は糸状になるので、沸き立って入れ替わる模様へ移す
  float c = smoothstep(0.35, 1.15, lodBias);
  if (c > 0.01) {
    float q = uTime / 0.55, q2 = q + 0.5, kc = smoothstep(0.0, 1.0, abs(2.0 * fract(q) - 1.0)); float lc = lodM(2048.0) + 0.7;
    vec2 o1 = fract(vec2(0.754, 0.569) * floor(q)), o2 = fract(vec2(0.569, 0.754) * floor(q2) + 0.31);
    vec4 b = mix(textureLod(tFoamTex, p * 2.0 + o1, lc), textureLod(tFoamTex, p * 2.0 + o2, lc), kc);
    b.w = sat((b.w - 0.5) / sqrt(kc * kc + (1.0 - kc) * (1.0 - kc)) + 0.5); f = mix(f, b.xyz, c); w = mix(w, b.w, c);
  }
  return vec4(f, w);
}
// 泡模様が流れで圧縮された割合。縞の折り返しを防ぐため mip に足す
float foamSqueeze(vec2 uv) {
  float kf = abs(2.0 * fract(uTime / CYCF) - 1.0); vec2 e = 0.006 / DOM_SIZE; vec4 c = textureLod(tFlowUF, uv, 0.0), x = textureLod(tFlowUF, uv + vec2(e.x, 0.0), 0.0) - c, y = textureLod(tFlowUF, uv + vec2(0.0, e.y), 0.0) - c;
  vec4 J1 = vec4(1.0 - x.x / 0.006, x.y / 0.006, y.x / 0.006, 1.0 - y.y / 0.006), J2 = vec4(1.0 - x.z / 0.006, x.w / 0.006, y.z / 0.006, 1.0 - y.w / 0.006);
  return clamp(mix(length(J1), length(J2), kf) * 0.707, 1.0, 40.0);
}
float foamCover(vec4 t, float d, float age) {
  // 濃い塊: むらの低いところから侵食されて穴が開く
  float net = (1.0 - t.w) * 0.66 + min(t.x, t.y + 0.10) * 0.62 - 0.08 * t.z;
  float th = sat(d) * 1.06 - 0.20; float e = 0.15;
  float dense = 1.0 - smoothstep(th - e, th + e * 0.7, net); dense = pow(dense, 1.35);
  // 糸状の網目: 気泡の壁だけが残ったレース
  float wd = 0.045 + 0.26 * d; float web = min(t.x, 0.06 + t.y * mix(1.5, 1.0, age));
  float patchy = smoothstep(0.62 - d * 1.1, 0.95 - d * 0.8, t.w + 0.12);
  float lace = (1.0 - smoothstep(wd * 0.35, wd, web)) * patchy * 0.60;
  float bub = smoothstep(0.30, 0.80, t.z) * smoothstep(0.55, 0.95, t.w + d * 0.4) * 0.40;
  return sat(max(dense, max(lace, bub)) * smoothstep(0.015, 0.09, d));
}
float foamHeight(vec4 t, float d) { return sat(d) * (0.70 * t.w + 0.55 * (1.0 - t.y) + 0.30 * t.z); }

// 急斜面では側面から投影して、縦に伸びるのを防ぐ
vec4 rockDetail(vec2 p, float y, vec2 slope, float sc, float off) {
  float st = length(slope); float k = smoothstep(0.7, 1.5, st); vec4 a = k < 0.99 ? DET(p * sc + off, sc) : vec4(0.5);
  if (k > 0.01) a = mix(a, DET(vec2(abs(slope.x) > abs(slope.y) ? p.y : p.x, y) * sc + off, sc), k); return a;
}
struct Mat { vec3 albedo; vec3 n; float rough; };
Mat groundMat(vec2 p, vec2 uv, float wet, float lod) {
  Mat m; float lb = lodM(1024.0); vec4 bn = textureLod(tBedN, uv, lb); vec4 bm = textureLod(tBedM, uv, lb); float sc = 1.0;
  if (lb < 1.2) { // 種類の番号は混ぜられないので、近傍 4 点の占有率で縁をなめらかにする
    ivec2 M = textureSize(tBedM, 0); vec2 q = vec2(uv.x, fract(uv.y)) * vec2(M) - 0.5, fq = fract(q); ivec2 i0 = ivec2(floor(q)); vec4 v = vec4(0.0);
    for (int i = 0; i < 4; i++) { ivec2 c = i0 + ivec2(i & 1, i >> 1); c.x = clamp(c.x, 0, M.x - 1); c.y = (c.y + M.y) % M.y; v[i] = texelFetch(tBedM, c, 0).x; }
    vec4 on = step(0.49, v); sc = smoothstep(0.30, 0.70, mix(mix(on.x, on.y, fq.x), mix(on.z, on.w, fq.x), fq.y)); bm.x = max(max(v.x, v.y), max(v.z, v.w)); if (sc < 0.02) bm.x = 0.0;
  }
  vec4 bl = textureLod(tBedL, uv, lodM(512.0));
  vec4 d, d2;
  if (uScene == 0) { d = DET(p * 4.0, 4.0); d2 = DET(p.yx * 0.77 + 0.21, 0.77); } else { d = rockDetail(p, bn.z, bn.xy, 4.0, 0.0); d2 = rockDetail(p, bn.z, bn.xy, 0.8, 0.21); }
  vec2 g = (d.xy - 0.5) * 4.0;
  vec2 slope = bn.xy;
  if (uScene == 0) {
    vec3 a = mix(vec3(0.365, 0.300, 0.222), vec3(0.500, 0.428, 0.330), d.z);
    a = mix(a, vec3(0.56, 0.49, 0.395), step(0.80, d.w) * 0.65);          // 石英・貝の粒
    a = mix(a, vec3(0.135, 0.112, 0.098), step(d.w, 0.105) * 0.72);        // 有色鉱物
    a = mix(a, vec3(0.42, 0.25, 0.15), step(abs(d.w - 0.30), 0.035) * 0.5); // 鉄分のついた粒
    a *= 0.90 + 0.20 * d2.z; m.rough = 0.92; slope += g * 0.50;
    float id = bm.x * 2.0;
    if (id > 0.99) {
      float r = clamp((id - 1.0) / 0.98, 0.0, 1.0); float f = fract(r * 7.13);
      vec3 st = r < 0.52 ? mix(vec3(0.70, 0.665, 0.60), vec3(0.62, 0.49, 0.39), f * f) : (r < 0.76 ? mix(vec3(0.21, 0.205, 0.20), vec3(0.33, 0.30, 0.27), f) : mix(vec3(0.36, 0.25, 0.18), vec3(0.45, 0.38, 0.28), f));
      a = mix(a, st * (0.86 + 0.28 * d2.z), sc); slope = mix(slope, bn.xy * 0.9 + g * 0.05, sc); m.rough = mix(0.92, 0.55, sc);
    }
    // 含水による暗化。飽和度に対して非線形
    float w = 1.0 - pow(1.0 - wet, 1.7);
    a *= mix(vec3(1.0), vec3(0.415, 0.392, 0.365), w); m.albedo = a;
  } else {
    float n = d2.z, bed = bm.z;
    vec3 a = mix(vec3(0.215, 0.195, 0.168), vec3(0.335, 0.300, 0.248), smoothstep(0.15, 0.9, d.z * 0.6 + n * 0.4));
    a = mix(a, vec3(0.225, 0.215, 0.205) * (0.7 + 0.6 * d.z), step(0.52, bed) * 0.75);     // 泥質の層
    a = mix(a, vec3(0.37, 0.265, 0.165), smoothstep(0.55, 0.85, n) * 0.42);                 // 酸化鉄のしみ
    float ly = (bn.z + 0.30 * p.x + 0.12 * p.y + 0.010 * (n - 0.5)) / 0.036; float lf = fract(ly); // 急な面に現れる層理
    a *= 1.0 - 0.38 * smoothstep(0.8, 1.6, length(bn.xy)) * smoothstep(0.16, 0.0, min(lf, 1.0 - lf)) * smoothstep(0.2, 0.7, d2.w + 0.2);
    a *= mix(0.62, 1.08, smoothstep(0.45, 0.95, bl.z));
    float hh = bn.z - uSea;
    a = mix(a, vec3(0.105, 0.102, 0.088), smoothstep(0.16, 0.07, hh) * smoothstep(0.00, 0.05, hh) * 0.42 * smoothstep(0.3, 0.7, n)); // 藍藻帯
    vec3 al = mix(vec3(0.115, 0.150, 0.045), vec3(0.165, 0.105, 0.048), smoothstep(0.35, 0.65, d2.w * 0.5 + n * 0.5));
    a = mix(a, al * (0.6 + 0.8 * d.z), bm.y * 0.80);
    m.rough = 0.88; slope += g * 0.55;
    float id = bm.x * 2.0;
    if (id > 0.95) { a = id > 1.46 ? vec3(0.115, 0.10, 0.088) : mix(vec3(0.44, 0.415, 0.36), vec3(0.545, 0.515, 0.455), d.z); slope = bn.xy * 0.8; }
    a *= mix(vec3(1.0), vec3(0.47, 0.45, 0.425), wet); m.albedo = a;
  }
  m.n = normalize(vec3(-slope.x, 1.0, -slope.y));
  return m;
}
float ggx(float nh, float a) { nh = min(nh, 1.0); float a2 = a * a; float d = max((1.0 - nh) * (1.0 + nh) + nh * nh * a2, 1e-6); return a2 / (PI * d * d); }
float smithV(float nl, float nv, float a) { float k = a * 0.5; return 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)); }
float fresnelW(float c) { // 空気→水(n = 1.34)の厳密な Fresnel
  c = clamp(c, 0.0, 1.0);
  float g = sqrt(1.7956 - 1.0 + c * c); float a = (g - c) / (g + c), b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}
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
vec3 rockReflect(vec3 p, vec3 r, vec3 sky) {
  // 水面に映り込む岩: 反射光線を高さ場に沿って数歩だけ進める
  if (r.y > 0.75) return sky;
  float t = 0.012;
  for (int i = 0; i < 11 + uZero2; i++) {
    vec3 q = p + r * t; if (abs(q.x) > 1.0 || abs(q.z) > 1.0 || q.y > 0.36) return sky;
    float g = textureLod(tBedN, toUV(q.xz), 1.0).z;
    if (g > q.y) {
      vec4 l = textureLod(tBedL, toUV(q.xz), 1.0); vec3 n = normalize(vec3(-textureLod(tBedN, toUV(q.xz), 1.5).x, 1.0, -textureLod(tBedN, toUV(q.xz), 1.5).y));
      float w = textureLod(tGround, toUV(q.xz), 0.0).x;
      return vec3(0.255, 0.23, 0.195) * mix(1.0, 0.55, w) * (uSunColor * max(dot(n, uSun), 0.0) * l.x + irradiance(n) * l.y);
    }
    t += max(0.012, (q.y - g) * 0.55);
  }
  return sky;
}
// 水中を通して見た底面。o = 水面(または側面)の点, r = 屈折後の向き
vec3 throughWater(vec3 o, vec3 r, float h, out float path, out vec2 hit, out bool escaped) {
  float t = 0.0; escaped = false; vec3 q = o;
  if (r.y < -0.25) { t = h / -r.y; for (int i = 0; i < 4; i++) { q = o + r * t; t += (q.y - bedH(q.xz)) / (-r.y + 0.35); t = max(t, 0.0); } q = o + r * t; }
  else { float st = 0.018; for (int i = 0; i < 26 + uZero2; i++) { t += st; q = o + r * t; if (abs(q.x) > 1.0 || abs(q.z) > 1.0) { escaped = true; break; } float b = bedH(q.xz); if (q.y < b) { t -= st * 0.5; q = o + r * t; break; } st = clamp((q.y - b) * 0.7, 0.008, 0.08); } }
  path = t; hit = q.xz;
  vec2 uv = toUV(hit); vec4 bl = textureLod(tBedL, uv, lodM(512.0));
  Mat m = groundMat(hit, uv, 1.0, -1.0);
  vec3 rs = refract(-uSun, vec3(0,1,0), 0.7463); float d = max(textureLod(tSurf, uv, 0.0).z, 0.0); float sp = d / -rs.y;
  vec2 suv = toUV(hit - rs.xz * sp); // 泡が底に落とす影
  float fd = textureLod(tFoam, suv, 0.0).x; float shade = 1.0; if (fd > 0.03) shade -= 0.40 * foamCover(foamPattern(hit - rs.xz * sp, suv, 0.35), fd, 0.6);
  float ca = textureLod(tCaustic, uv, 0.0).x; ca = mix(1.0, ca, smoothstep(0.002, 0.02, d));
  vec3 L = uSunColor * max(dot(m.n, -rs), 0.0) * 0.94 * ca * shade * mix(1.0, bl.x, 0.9) * exp(-uAbsorb * sp);
  L += irradiance(m.n) * bl.y * 0.90 * mix(1.0, shade, 0.6) * exp(-uAbsorb * d * 1.2);
  return m.albedo * L;
}
`;

// ---- 1) 位置だけを書く ----
export const GBUF_VS = COMMON + /* glsl */`
in vec3 position; in float aFace; uniform mat4 uMVP; uniform sampler2D tSurf; uniform float uBase;
out vec4 vP;
void main() {
  vec3 p = position; float top = textureLod(tSurf, toUV(p.xz), 0.0).w; p.y = aFace < 0.5 ? top : mix(uBase, top, position.y);
  vP = vec4(p, aFace + 1.0); gl_Position = uMVP * vec4(p, 1.0);
}`;
export const GBUF_FS = COMMON + /* glsl */`
in vec4 vP; out vec4 outColor; void main() { outColor = vP; }`;

// ---- 2) 1 画素 1 回だけ陰影を計算(上面と側壁は別プログラム) ----
export const SHADE_FS = COMMON + NOISE + SCENE_FN + /* glsl */`
in vec2 vUv; out vec4 outColor; uniform sampler2D tPos; uniform float uPixel;
vec3 shadeSurface(vec3 vPos, vec3 Nf, float nvar) {
  vec2 p = vPos.xz, uv = toUV(p);
  vec4 s = textureLod(tSurf, uv, 0.0); float h = s.z;
  vec4 F = textureLod(tFoam, uv, 0.0); vec4 G = textureLod(tGround, uv, 0.0); vec4 bl = textureLod(tBedL, uv, lodM(512.0));
  vec3 V = normalize(uCam - vPos);
  // ---- ぬれと水膜は別々に扱う(暗化は長く、照りは水膜がある間だけ) ----
  vec4 dt = DET(p * 4.0, 4.0);
  float wetSoft = sat(G.x + (dt.z - 0.5) * 0.16 * (1.0 - abs(2.0 * G.x - 1.0)));
  float grain = uScene == 0 ? 0.00042 : 0.00020;
  float cover = smoothstep(grain * 0.25, grain * 1.9, h + (0.5 - dt.z) * grain * 0.9);
  bool bare = cover < 0.999 || h < 0.004; Mat m; m.albedo = vec3(0.0); m.n = vec3(0.0, 1.0, 0.0); m.rough = 1.0; if (bare) m = groundMat(p, uv, max(wetSoft, cover), -1.0);
  vec3 Nw = normalize(vec3(-s.x, 1.0, -s.y));
  if (h < 0.004) Nw = normalize(mix(m.n, Nw, smoothstep(0.0, 0.0022, h) * 0.75 + 0.25));
  float nv = dot(Nw, V); if (nv < 0.03) { Nw = normalize(Nw + V * (0.03 - nv)); nv = 0.03; }

  // ---- 乾いた面 / 湿った面 ----
  vec3 irr = vec3(0.0); float ndl = 0.0; if (bare) { irr = irradiance(m.n) * bl.y; ndl = max(dot(m.n, uSun), 0.0); }
  vec3 dryC = m.albedo * (uSunColor * ndl * bl.x + irr);
  if (cover < 0.999) { // 湿った砂のにぶい照り
    float a = mix(0.75, uScene == 0 ? 0.36 : 0.30, wetSoft); vec3 H = normalize(V + uSun); float nvg = max(dot(m.n, V), 0.05);
    float f = 0.028 + 0.972 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
    float sg = ndl * ggx(max(dot(m.n, H), 0.0), a * a) * smithV(ndl, nvg, a * a) * f; sg = sg / (1.0 + sg / 0.22); // 際限なく明るくしない
    dryC += uSunColor * bl.x * sg * PI * 0.32 * (0.35 + 0.65 * wetSoft);
    dryC += skyL(reflect(-V, m.n), 6.0) * bl.y * (0.028 + 0.62 * pow(1.0 - nvg, 4.0)) * wetSoft * wetSoft * 0.95;
  }
  vec3 col = dryC; float path = 0.0; vec2 hit = p; bool esc;
  if (cover > 0.001) {
    vec3 R = refract(-V, Nw, 1.0 / 1.34);
    vec3 under;
    if (h > 0.0025) {
      under = throughWater(vPos, R, h, path, hit, esc);
      if (esc) under = uScatter * 0.6;
    } else under = m.albedo * (uSunColor * ndl * bl.x + irr) * 0.96;
    // 吸収と散乱(濁り・水中の気泡)
    vec3 amb = irradiance(vec3(0,1,0)) * mix(bl.y, 1.0, 0.5) + uSunColor * uSun.y * 0.42 * mix(bl.x, 1.0, 0.35);
    vec3 T = exp(-uAbsorb * path);
    vec3 silt = uScene == 0 ? vec3(0.40, 0.325, 0.225) : vec3(0.26, 0.255, 0.21);
    float sd = F.z * (uScene == 0 ? 26.0 : 7.0) * path; float bd = F.y * F.y * 34.0 * path;
    vec3 sc = uScatter * amb * (1.0 - T);
    float o1 = 1.0 - exp(-sd), o2 = 1.0 - exp(-bd);
    under = under * T + sc; under = mix(under, silt * amb * 0.80, o1 * 0.80); under = mix(under, vec3(0.56, 0.635, 0.635) * amb * 0.84, o2 * 0.86);
    // 水面反射と太陽のきらめき
    float var = min(nvar * (uScene == 1 ? 0.55 : 0.30), uScene == 1 ? 0.30 : 0.10); float thin = smoothstep(0.0035, 0.0006, h); // 薄い膜は粒の凹凸を拾ってにじむ
    float rough = sqrt(sq(0.055) + var); float fr = fresnelW(nv);
    vec3 rr = reflect(-V, Nw); rr.y = abs(rr.y) + 0.01; vec3 sky = skyL(rr, clamp(1.2 + rough * 9.0, 0.0, 5.0));
    if (uScene == 1 && fr > 0.022) sky = rockReflect(vPos + vec3(0, 0.002, 0), normalize(rr), sky);
    vec3 H = normalize(V + uSun); float nl = max(dot(Nw, uSun), 0.0);
    float a2 = rough * rough + 0.0012 + thin * (uScene == 1 ? 0.07 : 0.05); float spec = ggx(max(dot(Nw, H), 0.0), a2) * smithV(nl, nv, a2) * nl * fresnelW(max(dot(V, H), 0.0));
    vec3 water = under * (1.0 - fr) + sky * fr + uSunColor * spec / (1.0 + spec / mix(uScene == 1 ? 1.6 : 2.4, uScene == 1 ? 0.24 : 0.32, thin)) * PI * 0.55 * bl.x;
    // ---- 泡 ----
    if (F.x > 0.016) {
      float str = foamSqueeze(uv); float fb = log2(str) * 0.8; vec4 ft = foamPattern(p, uv, fb); float fc = foamCover(ft, F.x, F.w);
      // 太陽側へ少しずらした高さとの差で、泡の盛り上がりに陰影をつける
      vec2 so = normalize(uSun.xz) * 0.0032; float hA = foamHeight(ft, F.x); vec2 u2 = toUV(p + so);
      vec4 F2 = textureLod(tFoam, u2, 0.0); float hB = foamHeight(foamPattern(p + so, u2, fb), F2.x);
      float lit = clamp(1.0 + (hA - hB) * 2.3 / (1.0 + 0.5 * max(str - 1.3, 0.0)), 0.45, 1.32); float th = smoothstep(0.12, 0.90, F.x) * (0.55 + 0.45 * fc);
      vec3 alb = mix(vec3(0.31, 0.328, 0.326), vec3(0.500, 0.513, 0.505), th) * (0.58 + 0.42 * ft.w + 0.20 * ft.z + 0.14 * (1.0 - ft.y));
      alb *= 1.0 - 0.42 * smoothstep(0.80, 0.97, ft.z) * smoothstep(0.62, 0.45, ft.w); // はじけた気泡の穴
      if (uScene == 0) alb *= vec3(0.960, 0.955, 0.915);
      float wrap = max((dot(Nw, uSun) + 0.35) / 1.35, 0.0);
      vec3 fcol = alb * (uSunColor * wrap * lit * mix(textureLod(tBedL, uv, 4.0).x, 1.0, 0.30) + irradiance(Nw) * mix(lit, 1.0, 0.45) * mix(bl.y, 1.0, 0.4));
      fcol += skyL(reflect(-V, Nw), 4.5) * 0.04;
      water = mix(water, fcol, fc * mix(0.42, 0.93, smoothstep(0.1, 0.95, fc * (0.3 + F.x) * (0.75 + 0.4 * ft.w)))); // 薄い泡は下が透ける
    }
    col = mix(dryC, water, cover);
  } else if (F.x > 0.02) { // 砂に取り残された泡
    vec4 ft = foamPattern(p, uv, 0.0); float fc = foamCover(ft, F.x * 0.85, 1.0);
    col = mix(col, vec3(0.60, 0.60, 0.565) * (uSunColor * uSun.y * bl.x + irr), fc * 0.62);
  }
  if (uDebug > 0) {
    if (uDebug == 1) col = mix(vec3(0.30, 0.25, 0.19), vec3(0.05, 0.28, 0.42), sat(h / 0.12)) + vec3(0.1, 0.25, 0.25) * step(4e-4, h);
    if (uDebug == 2) col = mix(vec3(0.42, 0.33, 0.21), vec3(0.06, 0.16, 0.25), G.x) + vec3(0.0, 0.16, 0.2) * cover;
    if (uDebug == 3) col = vec3(0.05, 0.07, 0.10) + vec3(0.75, 0.62, 0.42) * F.x + vec3(0.05, 0.30, 0.42) * F.y;
    if (uDebug == 4) col = vec3(0.45, 0.45, 0.42) * (0.25 + 0.75 * max(dot(normalize(vec3(-s.x, 1.0, -s.y)), uSun), 0.0));
  }
  return col;
}
void main() {
  vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0);
  vec4 s = textureLod(tSurf, toUV(P.xz), 0.0); vec3 n = normalize(vec3(-s.x, 1.0, -s.y)); vec3 dn = fwidth(n); float nvar = dot(dn, dn);
  if (P.w < 0.5 || P.w > 1.5) discard;
  vec3 v = uCam - P.xyz; float dist = length(v); gPx = dist * uPixel / sqrt(clamp(abs(v.y / dist), 0.12, 1.0));
  outColor = vec4(grade(shadeSurface(P.xyz, n, nvar)), 1.0);
}`;
export const SHADE_WALL_FS = COMMON + NOISE + SCENE_FN + /* glsl */`
in vec2 vUv; out vec4 outColor; uniform sampler2D tPos; uniform float uPixel;
vec3 shadeWall(vec3 vPos, vec3 vN) {
  vec2 uv = toUV(vPos.xz); vec4 s = textureLod(tSurf, uv, 0.0); float b = bedH(vPos.xz);
  vec3 V = normalize(uCam - vPos); vec2 q = vec2(abs(vN.x) > 0.5 ? vPos.z : vPos.x, vPos.y);
  vec3 col; float ndl = max(dot(vN, uSun), 0.0); vec3 irr = irradiance(normalize(vN + vec3(0, 0.25, 0)));
  if (vPos.y > b && s.z > 0.0015) {
    vec3 R = refract(-V, vN, 1.0 / 1.34); float path; vec2 hit; bool esc;
    vec3 under = throughWater(vPos, R, 0.0, path, hit, esc);
    vec4 F = textureLod(tFoam, uv, 0.0); vec3 amb = irradiance(vec3(0,1,0)) + uSunColor * uSun.y * 0.45;
    { vec4 bl = textureLod(tBedL, uv, 0.0); Mat gm = groundMat(vPos.xz, uv, 1.0, -1.0); under = mix(gm.albedo * (uSunColor * uSun.y * 0.7 * bl.x + irr), under, smoothstep(0.006, 0.030, s.z)); if (s.z < 0.012) esc = false; }
    if (esc) under = mix(uScatter * 1.5 + 0.10, vec3(0.42, 0.52, 0.53), 0.5) * amb * 0.62;
    vec3 T = exp(-uAbsorb * path * 1.0); col = under * T + uScatter * amb * (1.0 - T);
    col = mix(col, vec3(0.56, 0.635, 0.635) * amb * 0.85, (1.0 - exp(-F.y * F.y * 22.0 * path)) * 0.8 * smoothstep(-0.10, 0.0, vPos.y - s.w));
    if (uScene == 0) col = mix(col, vec3(0.40, 0.325, 0.225) * amb * 0.8, (1.0 - exp(-F.z * 16.0 * path)) * 0.7);
    float f = fresnelW(max(dot(vN, V), 0.02)); col = mix(col, skyL(reflect(-V, vN), 5.0), f);
    // 水面のふち
    float rim = smoothstep(0.0045, 0.0, s.w - vPos.y); col = mix(col, skyL(vec3(vN.x, 0.8, vN.z), 5.0) * 0.8, rim * 0.55);
  } else {
    float dep = b - vPos.y; vec4 d = DET(q * 4.0, 4.0), d2 = DET(q.yx * 0.9 + 0.3, 0.9); vec3 a;
    float g = textureLod(tGround, uv, 0.0).x;
    if (uScene == 0) {
      a = mix(vec3(0.360, 0.292, 0.212), vec3(0.490, 0.415, 0.318), d.z); a = mix(a, vec3(0.135, 0.112, 0.098), step(d.w, 0.105) * 0.7);
      a = mix(a, vec3(0.56, 0.49, 0.395), step(0.82, d.w) * 0.6);
      float lam = gnoise(vec2(q.x * 3.0, dep * 95.0 + 0.8 * gnoise(vec2(q.x * 5.0, dep * 9.0), ivec2(0), 4)), ivec2(0), 5); // 葉理
      a *= 0.93 + 0.16 * lam; a = mix(a, a * vec3(0.72, 0.66, 0.62), smoothstep(0.35, 0.62, gnoise(vec2(q.x * 1.2, dep * 34.0), ivec2(0), 6)));
      // 地下水面より下は飽和、上は毛管帯で徐々に乾く。表層からの浸透も重ねる
      float wt = smoothstep(0.075, 0.0, vPos.y - uSea + 0.012 * gnoise(q * 14.0, ivec2(0), 7)); float inf = g * exp(-dep / 0.028);
      float w = 1.0 - (1.0 - wt) * (1.0 - inf); a *= mix(vec3(1.0), vec3(0.56, 0.53, 0.49), w);
    } else {
      float s1 = (vPos.y + 0.30 * vPos.x + 0.12 * vPos.z + 0.012 * gnoise(q * 7.0, ivec2(0), 4)) / 0.036; float r = hash3(ivec2(int(floor(s1)), 0), 9).x;
      a = mix(vec3(0.20, 0.183, 0.158), vec3(0.325, 0.29, 0.24), r * 0.7 + d2.z * 0.4); a *= 0.78 + 0.34 * d.z;
      a *= mix(0.80, 1.0, smoothstep(0.0, 0.16 + 0.2 * r, min(fract(s1), 1.0 - fract(s1))) ); a *= mix(1.0, 0.62, max(smoothstep(0.03, -0.02, vPos.y - uSea), g * exp(-dep / 0.012)));
    }
    vec2 gg = (d.xy - 0.5) * 1.1; vec3 n = normalize(vN + (abs(vN.x) > 0.5 ? vec3(0, gg.y, gg.x) : vec3(gg.x, gg.y, 0)));
    col = a * (uSunColor * max(dot(n, uSun), 0.0) + irr * mix(1.05, 1.45, smoothstep(uBase, 0.0, vPos.y)) + uSunColor * uSun.y * 0.16);
  }
  return col;
}
void main() {
  vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0); if (P.w < 1.5) discard;
  vec3 v = uCam - P.xyz; float dist = length(v); vec3 fn = P.w < 2.5 ? vec3(1,0,0) : P.w < 3.5 ? vec3(-1,0,0) : P.w < 4.5 ? vec3(0,0,1) : vec3(0,0,-1);
  gPx = dist * uPixel / sqrt(clamp(abs(dot(fn, v / dist)), 0.12, 1.0));
  outColor = vec4(grade(shadeWall(P.xyz, fn)), 1.0);
}`;

// ---- 3) 埋め込み先の画面へ合成(輪郭のアンチエイリアスと奥行き付き) ----
export const COMPOSE_VS = COMMON + /* glsl */`
in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
export const COMPOSE_FS = COMMON + /* glsl */`
in vec2 vUv; out vec4 outColor; uniform sampler2D tShade, tPos; uniform mat4 uMVP; uniform vec3 uGradeLow, uGradeHigh;
float L(vec4 c) { return dot(c.rgb, vec3(0.299, 0.587, 0.114)) + c.a * 0.4; }
void main() {
  vec2 r = 1.0 / vec2(textureSize(tShade, 0)); vec4 m = textureLod(tShade, vUv, 0.0);
  vec4 nw = textureLod(tShade, vUv + r * vec2(-0.5, -0.5), 0.0), ne = textureLod(tShade, vUv + r * vec2(0.5, -0.5), 0.0), sw = textureLod(tShade, vUv + r * vec2(-0.5, 0.5), 0.0), se = textureLod(tShade, vUv + r * vec2(0.5, 0.5), 0.0);
  float a = L(nw), b = L(ne), c = L(sw), d = L(se), e = L(m); float mn = min(e, min(min(a, b), min(c, d))), mx = max(e, max(max(a, b), max(c, d)));
  if (mx <= 0.0) discard;
  vec4 col = m;
  if (mx - mn > max(0.06, mx * 0.14)) {
    vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d)); float rd = max((a + b + c + d) * 0.03, 1.0 / 128.0); dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + rd), -6.0, 6.0) * r;
    vec4 A = 0.5 * (textureLod(tShade, vUv - dir / 6.0, 0.0) + textureLod(tShade, vUv + dir / 6.0, 0.0)); vec4 B = A * 0.5 + 0.25 * (textureLod(tShade, vUv - dir * 0.5, 0.0) + textureLod(tShade, vUv + dir * 0.5, 0.0));
    float lb = L(B); col = (lb < mn || lb > mx) ? A : B;
  } else { col.rgb += (m.rgb - 0.25 * (nw + ne + sw + se).rgb) * 0.45 * m.a; } // 拡大で失われる細部を少し戻す
  if (col.a < 0.004) discard;
  vec4 P = textureLod(tPos, vUv, 0.0); if (P.w < 0.5) { vec2 o = r; for (int i = 0; i < 4; i++) { vec4 Q = textureLod(tPos, vUv + o * vec2(i < 2 ? (i == 0 ? 1 : -1) : 0, i < 2 ? 0 : (i == 2 ? 1 : -1)), 0.0); if (Q.w > 0.5) P = Q; } }
  vec4 q = uMVP * vec4(P.xyz, 1.0); gl_FragDepth = P.w > 0.5 ? clamp(q.z / q.w * 0.5 + 0.5, 0.0, 1.0) : 1.0;
  outColor = vec4(clamp(col.rgb, uGradeLow * col.a, uGradeHigh * col.a), col.a); // 強調しても階調の範囲を出さない
}`;

// しぶき: 速度方向に伸びた水滴
export const SPRAY_VS = COMMON + /* glsl */`
in vec3 position; in vec2 aId; uniform sampler2D tPos, tVel; uniform mat4 modelViewMatrix, projectionMatrix; uniform vec3 uCam;
out vec2 vQ; out vec3 vP; out float vA;
void main() {
  ivec2 c = ivec2(aId); vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  if (P.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 toC = normalize(uCam - P.xyz); vec3 st = V.xyz * 0.0065; st -= toC * dot(st, toC); float l = length(st);
  vec3 ax = l > 1e-5 ? st / l : normalize(cross(toC, vec3(0, 1, 0.01))); vec3 bx = normalize(cross(ax, toC));
  vec3 w = P.xyz + ax * position.x * (V.w + l) + bx * position.y * V.w;
  vQ = position.xy; vP = w; vA = 1.0 / (1.0 + 0.55 * l / V.w); gl_Position = projectionMatrix * modelViewMatrix * vec4(w, 1.0);
}`;
export const SPRAY_DRAW_FS = COMMON + SCENE_FN + /* glsl */`
in vec2 vQ; in vec3 vP; in float vA; out vec4 outColor;
void main() {
  float r = dot(vQ, vQ); if (r > 1.0) discard;
  // 水滴の中では上下が反転して見える
  vec3 V = normalize(uCam - vP); vec3 up = irradiance(vec3(0, 1, 0)); float t = vQ.y * 0.5 + 0.5;
  vec3 c = mix(up * 0.95, up * vec3(0.42, 0.46, 0.45), smoothstep(0.1, 0.9, t)) + uSunColor * 0.32 * smoothstep(0.35, 0.0, length(vQ - vec2(0.3, 0.35)));
  float f = mix(0.45, 0.9, smoothstep(0.3, 1.0, r));
  outColor = vec4(grade(c), f * vA * smoothstep(1.0, 0.75, r));
}`;
