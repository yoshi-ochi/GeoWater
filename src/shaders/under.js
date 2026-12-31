import { COMMON, NOISE } from './common.js';
import { SCENE_FN } from './render.js';
import { KIND, PT } from './white.js';
import { AIR_FN, PLUME_FN } from './common.js';

// 水の中から見た景色。画素ごとに、視線の始まりが水の中かを調べ、水中なら水面と底の高さ場を視線に沿ってたどる。
// 1) UNDER_POS_FS: 位置を書く(w = 9 水面の裏, 10 底, 11 どこにも当たらない) 2) UNDER_FS: 陰影と、途中の水・気泡・砂・光の筋
const HF = /* glsl */ `
uniform mat4 uInvMVP;
uniform vec2 uGRes;
// 視線の始まり = カメラの近接面。水面のメッシュが切れる位置とぴったり合う
vec3 nearPt() {
  vec4 q = uInvMVP * vec4(gl_FragCoord.xy / uGRes * 2.0 - 1.0, -1.0, 1.0);
  return q.xyz / q.w;
}
#define DEEP (uScene == 0 ? vec3(0.165, 0.215, 0.172) : vec3(0.050, 0.145, 0.150))
vec2 uvx(vec2 p) { return toUV(vec2(max(p.x, -1.245), p.y)); } // 沿岸方向は繰り返し、沖は端の値で延ばす
float etaU(vec2 p) { return textureLod(tSurf, uvx(p), 0.0).w; }
float bedU(vec2 p) {
  vec4 s = textureLod(tSurf, uvx(p), 0.0);
  return (uScene == 1 ? textureLod(tBedN, uvx(p), 0.0).z : s.w - s.z) + min(p.x + 1.245, 0.0) * 0.16;
}
`;
export const UNDER_VS = /* glsl */ `precision highp float; in vec3 position; void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
export const UNDER_POS_FS =
  COMMON +
  /* glsl */ `
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outN;
uniform sampler2D tSurf, tBedN;
uniform vec3 uCam;
uniform int uZero2, uScene;` +
  HF +
  /* glsl */ `
void main() {
  vec3 o = nearPt(), d = o - uCam;
  float t0 = length(d);
  d /= t0;
  float top = etaU(o.xz) - o.y;
  if (top <= -0.0009 || o.y < bedU(o.xz)) discard;
  float t = t0, tp = t, w = 11.0;
  for (int i = 0; i < (uScene == 0 ? 56 : 80) + uZero2; i++) {
    vec3 q = uCam + d * t;
    float a = etaU(q.xz) - q.y, b = q.y - bedU(q.xz);
    if (a <= 0.0) {
      w = 9.0;
      break;
    }
    if (b <= 0.0) {
      w = 10.0;
      break;
    }
    tp = t;
    t += clamp(min(a / (max(d.y, 0.0) + 0.45), b / (max(-d.y, 0.0) + (uScene == 0 ? 0.40 : 1.1))) * 0.85, 0.0030, 0.12);
    if (t > 2.8) break;
  }
  if (w < 10.5) {
    float a = tp, b = t;
    for (int i = 0; i < 9 + uZero2; i++) {
      t = 0.5 * (a + b);
      vec3 q = uCam + d * t;
      if ((w < 9.5 ? etaU(q.xz) - q.y : q.y - bedU(q.xz)) > 0.0) a = t;
      else b = t;
    }
    t = b;
  }
  outP = vec4(uCam + d * t, w);
  outN = vec4(0.0, 0.0, 0.0, top);
}`;
export const UNDER_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  HF +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tPos, tVol, tUA, tUB;
uniform highp sampler3D tNoise3;
uniform float uPixel;
vec3 rs;
vec3 amb0;
vec3 bedCol(vec2 p) { // 底: 揺れる光の網と、泡の落とす影
  vec2 uv = uvx(p);
  Mat m = groundMat(p, uv, 1.0, -1.0);
  vec4 bl = textureLod(tBedL, uv, lodM(512.0));
  float dp = max(textureLod(tSurf, uv, 0.0).z, 0.0), sp = dp / -rs.y;
  vec2 su = uvx(p - rs.xz * sp);
  float sd = 1.0 - 0.62 * max(smoothstep(0.05, 0.85, textureLod(tMap, su, 2.5).g),
      smoothstep(0.002, 0.015, textureLod(tVol, su, 0.0).x)), ca =
      mix(1.0, textureLod(tCaustic, uv, 0.0).x, smoothstep(0.002, 0.02, dp) * exp(-wVeil * sp));
  return m.albedo * (uSunColor * max(dot(m.n, -rs), 0.0) * 0.94 * ca * sd * mix(1.0, bl.x, 0.9) * exp(-wAbs * sp) +
      irradiance(m.n) * mix(bl.y, 1.0, 0.2) * 0.90 * mix(1.0, sd, 0.6) * exp(-wAbs * dp * 1.2));
}
vec3 landThrough(vec3 o, vec3 r, vec3 sky) { // 空の窓の中に見える陸
  float t = 0.02;
  for (int i = 0; i < 18 + uZero2; i++) {
    vec3 q = o + r * t;
    if (q.x > 1.0 || q.x < -1.24 || q.y > 0.5) return sky;
    vec4 b = textureLod(tBedN, uvx(q.xz), 1.0);
    if (b.z > q.y) {
      vec4 l = textureLod(tBedL, uvx(q.xz), 1.0);
      vec3 n = normalize(vec3(-b.x, 1.0, -b.y));
      return (uScene == 0 ? vec3(0.40, 0.335, 0.250) : vec3(0.255, 0.23, 0.195)) *
          (uSunColor * max(dot(n, uSun), 0.0) * l.x + irradiance(n) * l.y);
    }
    t += max(0.014, (q.y - b.z) * 0.6);
  }
  return sky;
}
void main() {
  vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0);
  if (P.w < 8.0) discard;
  vec3 d = P.xyz - uCam;
  float L = length(d);
  d /= L;
  float top;
  {
    vec3 o = nearPt();
    top = etaU(o.xz) - o.y;
  }
  gPx = L * uPixel;
  rs = refract(-uSun, vec3(0.0, 1.0, 0.0), 0.7463);
  amb0 = irradiance(vec3(0.0, 1.0, 0.0)) + uSunColor * uSun.y * 0.42;
  setWater(uMurkC);
  /* テクスチャの数が上限なので、平均の濃さを使う */ vec3 deep = mix(DEEP, wSca, wF);
  vec3 far_ = deep * amb0;
  vec3 col = far_;
  if (P.w < 9.5) {
    vec2 uv = uvx(P.xz);
    vec4 s = textureLod(tSurf, uv, 0.0);
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    float nd = dot(d, n);
    if (nd < 0.02) { n = normalize(n + d * (0.02 - nd)); }
    vec3 T = refract(d, -n, 1.34), R = reflect(d, n);
    R.y = -abs(R.y) - 0.02;
    R = normalize(R);
    float fr = 1.0;
    vec3 tr = vec3(0.0);
    if (dot(T, T) > 0.1) {
      fr = fresnelW(dot(T, n));
      T.y = max(T.y, 0.005);
      T = normalize(T);
      vec3 sky = skyL(T, 0.6);
      float mu = max(dot(T, uSun), 0.0);
      tr = landThrough(P.xyz, T, sky) + uSunColor * (5.0 * pow(mu, 700.0) + 0.45 * pow(mu, 36.0));
    }
    vec3 rf = far_;
    float t = 0.02;
    bool hit = false;
    vec3 q = P.xyz;
    if (fr > 0.03) for (int i = 0; i < 16 + uZero2; i++) {
      q = P.xyz + R * t;
      float b = q.y - bedU(q.xz);
      if (b < 0.0) {
        hit = true;
        break;
      }
      t += clamp(b * 0.9 / (0.25 - R.y), 0.008, 0.30);
    }
    if (hit || t < 2.6) {
      gPx = (L + t) * uPixel * 1.6;
      float e = exp(-t * (1.5 + wVeil));
      rf = mix(far_, bedCol(q.xz), e);
    }
    col = mix(tr, rf, fr);
    // 泡の裏: 光を通す薄い縁は明るく、厚い塊ほど暗い
    vec4 W = textureLod(tVol, uv, 0.0);
    float fm = textureLod(tMap, uv, max(log2(gPx * float(textureSize(tMap, 0).y) * 0.5), 0.0)).g, th =
        max(W.x * (0.3 + 1.4 * W.z), 0.0035 * fm);
    float op = max(fm * 0.92, smoothstep(0.0010, 0.0045, W.x * (-0.10 + 1.6 * W.z)));
    float lum = 0.5 + 0.9 * textureLod(tNoise3, vec3(P.xz * 11.0, uTime * 0.1), max(log2(gPx * 520.0), 0.0)).r;
    vec3 fc = amb0 * vec3(0.90, 1.0, 0.98) * (0.13 + 0.58 * exp(-th * 85.0)) * lum + far_ * 0.35;
    // 1粒ずつの気泡が逆光で光る
    {
      float fin = smoothstep(0.0016, 0.0005, gPx), l = max(log2(gPx * 48.0 * 22.0), 0.0);
      vec3 bq = vec3(P.xz * 22.0, uTime * 0.05);
      float bb = textureLod(tNoise3, bq, l).g, b2 = textureLod(tNoise3, bq + vec3(0.02, 0.0, 0.03), l).g;
      fc *= mix(1.0, 0.45 + 1.0 * bb, fin);
      fc += (uSunColor * 0.55 + amb0 * 0.3) * exp(-th * 120.0) * fin * smoothstep(0.02, 0.14, bb - b2) *
          smoothstep(0.35, 0.7, bb);
    }
    col = mix(col, fc, op);
  } else if (P.w < 10.5) col = bedCol(P.xz);
  {
    vec4 g = texelFetch(tGrain, ivec2(gl_FragCoord.xy), 0);
    if (g.a > 0.004) col = mix(col, g.rgb / g.a * amb0 * 0.85, 1.0 - exp(-g.a));
  }
  // 途中の水(半分の解像度で計算したもの)を、奥行きの近い画素どうしでならして重ねる
  // 線形補間で 4 画素ずつ、合わせて 4×4
  vec3 acc = vec3(0.0), Tr = vec3(0.0);
  float ws = 0.0;
  vec2 c0 = floor(gl_FragCoord.xy / 2.0) - 2.0 + vec2(ivec2(gl_FragCoord.xy) & 1);
  for (int i = 0; i < 4 + uZero2; i++) {
    vec2 q = (c0 + 1.0 + 2.0 * vec2(i & 1, i >> 1)) / vec2(textureSize(tUA, 0));
    vec4 A = textureLod(tUA, q, 0.0);
    if (A.w <= 0.0) continue;
    float w = 1e-3 + exp(-abs(A.w - L) / (0.02 + 0.06 * L));
    acc += A.rgb * w;
    Tr += textureLod(tUB, q, 0.0).rgb * w;
    ws += w;
  }
  if (ws > 0.0) {
    acc /= ws;
    Tr /= ws;
  } else Tr = vec3(1.0);
  // 水ぎわに残る表面張力の縁
  col = col * Tr + acc;
  float me = smoothstep(0.0026, 0.0008, top);
  col = mix(col, far_ * 0.42, me * 0.75);
  outColor = vec4(grade(col), 1.0);
}`;
export const UNDER_VOL_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  HF +
  AIR_FN +
  PLUME_FN +
  /* glsl */ `
layout(location=0) out vec4 outA;
layout(location=1) out vec4 outB;
uniform sampler2D tPos, tVol, tLaceA, tPlA;
uniform highp sampler3D tNoise3;
vec3 rs;
// どの4×4の範囲にも16段が1回ずつ入る
float bayer(ivec2 p) {
  p &= 3;
  int a = p.x ^ p.y;
  return (float(((a & 1) << 3) | ((p.y & 1) << 2) | (a & 2) | ((p.y & 2) >> 1)) + 0.5) / 16.0;
}
float causticAt(vec3 q) {
  float z = max(q.y - bedU(q.xz), 0.0);
  return textureLod(tCaustic, uvx(q.xz + rs.xz * (z / -rs.y)), 0.0).x;
}
void main() {
  vec4 P = texelFetch(tPos, min(ivec2(gl_FragCoord.xy) * 2, textureSize(tPos, 0) - 1), 0);
  if (P.w < 8.0) {
    outA = vec4(0.0);
    outB = vec4(1.0);
    return;
  }
  vec3 d = P.xyz - uCam;
  float L = length(d);
  d /= L;
  rs = refract(-uSun, vec3(0.0, 1.0, 0.0), 0.7463);
  float cl = clamp(uAbsorb.x, 0.34, 1.84);
  setWater(textureLod(tGround, uvx(uCam.xz), 0.0).zw);
  // ---- 途中の水: 吸収、散乱、気泡の雲、舞う砂、波で揺れる光の筋 ----
  float Lm = min(min(L, 2.6), 9.0 / (1.0 + wVeil + wF * wAbs.g));
  vec3 Tr = vec3(1.0), acc = vec3(0.0);
  const int N = 10;
  float j = bayer(ivec2(gl_FragCoord.xy)), tp = 0.0;
  float fw = pow(max(dot(d, -rs), 0.0), 5.0);
  vec3 siltC = uScene == 0 ? vec3(0.455, 0.352, 0.222) : vec3(0.315, 0.275, 0.205);
  for (int i = 0; i < N + uZero2; i++) {
    float u = (float(i) + j) / float(N), t = Lm * u * (0.35 + 0.65 * u), t1 = (float(i) + 1.0) / float(N);
    t1 = Lm * t1 * (0.35 + 0.65 * t1);
    float ds = t1 - tp;
    tp = t1;
    vec3 q = uCam + d * t;
    vec2 uv = uvx(q.xz);
    vec4 s = textureLod(tSurf, uv, 0.0);
    float dz = max(s.w - q.y, 0.0), h = max(s.z, 0.01);
    vec3 A = textureLod(tLaceA, uv, 0.0).yzw;
    float am = sat(0.55 * (A.x + A.y)), c0 = mix(0.60, 0.12, sqrt(am));
    if (uTurb > 0.5) setWater(textureLod(tGround, uv, 0.0).zw);
    float nz = textureLod(tNoise3, smoothQ(tilt(vec3(q.x - uTime * 0.05, q.y - uTime * 0.06, q.z)) * 3.6), 0.0).r, nf =
        textureLod(tNoise3, smoothQ(tilt(vec3(q.x, q.y - uTime * 0.10, q.z)).zxy * 9.7), 0.0).r;
    // 渦に巻かれて沈み込む気泡の雲
    vec2 pc = plume(tPlA, uv, 1.0 - dz / h).xy;
    float dB = (pc.x + pc.y) * (0.10 + 0.42 * smoothstep(0.34, 0.72, 0.35 * nz + 0.65 * nf)) + 0.16 * airAt(A, dz, h) *
        smoothstep(c0, c0 + 0.45, 0.62 * nz + 0.38 * nf);
    float od = textureLod(tSedN, uv, 0.0).w, us = textureLod(tSed, uv, 0.0).w, r = min(0.13 / (0.4 * us + 1e-3), 12.0), dS =
        0.32 * min(od, 5.0) / h * r * exp(-r * sat(1.0 - dz / h)) / (1.0 - exp(-r)) * (0.35 + 1.25 * nz);
    float ca = causticAt(q), sh = 1.0 - 0.7 * smoothstep(0.002, 0.018, textureLod(tVol, uvx(q.xz - rs.xz * (dz / -rs.y)), 0.0).x);
    vec3 lit = irradiance(vec3(0.0, 1.0, 0.0)) * exp(-wAbs * dz * 1.3) + uSunColor * uSun.y * exp(-wAbs * dz * 1.2) * sh *
        mix(1.0, ca, smoothstep(0.0, 0.10, dz) * 0.85 * exp(-wVeil * dz)) * (0.32 + 1.5 * fw);
    float b0 = 0.55 + 0.75 * cl;
    vec3 ex = wAbs + b0 + wVeil + dB + dS;
    vec3 sc = lit * (b0 * DEEP * 1.45 + wF * (wAbs + wVeil) * wSca + dB * AIR_TINT * 1.05 + dS * siltC * 0.80);
    vec3 a = exp(-ex * ds);
    acc += Tr * sc / ex * (1.0 - a);
    Tr *= a;
  }
  outA = vec4(acc, L);
  outB = vec4(Tr, 1.0);
}`;
// ---- 水中の気泡: 泡の粒が生まれたとき引き込まれ、浮き上がって水面の泡になるまで ----
export const BUBBLE_VS =
  COMMON +
  KIND +
  PT +
  /* glsl */ `
uniform sampler2D tSurf;
uniform mat4 uMVP;
uniform vec3 uCam;
uniform float uPixel, uTime;
flat out vec4 vB;
flat out vec2 vD;
void main() {
  ivec2 c = cell();
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  vB = vec4(0.0);
  vD = vec2(0.0);
  if (P.w <= 0.0 || int(V.w) != FOAM) CULL
  float s = fract(V.w) / 0.98, age = max(V.y, 0.0), a = fract(s * 31.73), b = fract(s * 71.31), g = fract(s * 113.7);
  vec4 sf = textureLod(tSurf, toUV(P.xz), 0.0);
  float dep = (0.010 + 0.17 * a * a) * exp(-age * mix(1.4, 3.6, b));
  if (sf.z < 0.012 || dep < 0.0025) CULL
  dep = min(dep, sf.z * 0.92);
  vec3 X = vec3(P.x + 0.012 * sin(age * 9.0 + s * 90.0) * dep * 20.0 * (g - 0.5), sf.w - dep, P.z + 0.010 *
      sin(age * 11.0 + s * 50.0) * dep * 20.0 * (a - 0.5));
  vec4 q = uMVP * vec4(X, 1.0);
  if (q.w < 0.035) CULL
  float dist = length(uCam - X);
  if (dist < 0.075) CULL
  float r = mix(0.00030, 0.0019, b * b * b) * mix(1.0, 0.28, smoothstep(0.015, 0.10, dep)), R = r / (dist * uPixel), sp =
      min((0.004 + 0.010 * g) / (dist * uPixel), 15.0), R1 = clamp(R, 0.55, 14.0);
  vB = vec4(R1, sp, s * 40.0, min(1.0, sq(R / R1)) * smoothstep(0.07, 0.20, dist) * smoothstep(0.0, 0.08, age + 0.03));
  vD = vec2(dist, 0.0);
  gl_Position = q;
  gl_PointSize = 2.0 * (R1 + sp) + 1.0;
}`;
export const BUBBLE_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  /* glsl */ `
flat in vec4 vB;
flat in vec2 vD;
uniform sampler2D tGPos, tUA, tUB;
out vec4 outColor;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  if (g.w < 8.0 || length(uCam - g.xyz) < vD.x) discard;
  vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * (2.0 * (vB.x + vB.y) + 1.0);
  float m = 0.0;
  vec2 e = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    float f = float(i), a = 6.283 * fract(vB.z * (3.17 + f * 1.93)), k = i == 0 ? 1.0 :
        mix(0.35, 0.85, fract(vB.z * (1.7 + f * 0.61))), R = max(vB.x * k, 0.5);
    vec2 o = i == 0 ? vec2(0.0) : vec2(cos(a), sin(a)) * vB.y * sqrt(fract(vB.z * (5.3 + f * 2.71)));
    vec2 dl = q - o;
    float l = length(dl), c = sat(R + 0.5 - l);
    if (c > m) {
      m = c;
      e = dl / R;
    }
  }
  // 縁は全反射で銀色に光り、中は暗く透ける
  if (m < 0.01) discard;
  float r = min(length(e), 1.0);
  vec3 up = irradiance(vec3(0.0, 1.0, 0.0)) + uSunColor * 0.32;
  float rim = smoothstep(0.45, 0.95, r), hi = smoothstep(0.38, 0.08, length(e - vec2(0.25, 0.45)));
  vec3 col = up * mix(vec3(0.20, 0.30, 0.29), vec3(0.72, 0.80, 0.80), mix(0.55, rim, smoothstep(0.9, 2.2, vB.x))) *
      (0.75 + 0.35 * e.y) + uSunColor * 0.6 * hi * smoothstep(1.2, 2.5, vB.x);
  // 手前の濁りに隠れる
  vec2 hu = gl_FragCoord.xy / vec2(textureSize(tGPos, 0));
  vec4 A = textureLod(tUA, hu, 0.0);
  vec3 Tr = pow(max(textureLod(tUB, hu, 0.0).rgb, 1e-3), vec3(clamp(vD.x / max(A.w, 0.05), 0.0, 1.0) * 0.8));
  float a = m * vB.w * dot(Tr, vec3(0.34)) * mix(0.75, 0.35 + 1.1 * max(rim, hi), smoothstep(0.9, 2.2, vB.x)) * 1.3;
  outColor = vec4(col * a, a);
}`;
