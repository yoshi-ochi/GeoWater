import { COMMON, NOISE } from './common.js';
import { SCENE_FN } from './render.js';

// 岩に根を張る海藻。葉1枚 = 横1列。節を NODES 個つないだひもとして GPU だけで動かす
// tWP = (節の位置 xyz[m], 1 = 生えている), tWV = (節の速さ xyz[m/s], 葉の長さ[m])。節 0 が根元
export const NODES = 9,
  BLADES = 840;
const TUFT = 7; // 1株の葉の数
const DEF = /* glsl */ `
#define NODES ${NODES}
#define TUFT ${TUFT}
// 株ごとの種類: 0 = 褐色の帯状, 1 = 緑の幅広, 2 = 赤紫の細い葉
int kindOf(int blade) {
  float r = hash3(ivec2(blade / TUFT, 5), 401).x;
  return r < 0.60 ? 0 : r < 0.84 ? 1 : 2;
}
`;

export const WEED_SIM_FS =
  COMMON +
  NOISE +
  DEF +
  /* glsl */ `
layout(location=0) out vec4 oP;
layout(location=1) out vec4 oV;
uniform sampler2D tWP, tWV, tState, tBedN, tBedM;
uniform float uDt, uInit;
float bedAt(vec2 p) { return textureLod(tBedN, toUV(p), 1.0).z; }
// いつも水に浸かるか、引き波で少しだけ顔を出す深さ。貝のない、急すぎない岩に付く
vec4 root(int b) {
  int t = b / TUFT;
  vec3 r = hash3(ivec2(b, 9), 402);
  for (int i = 0; i < 14 + uZero; i++) {
    vec2 c = vec2(-0.95, -0.95) + vec2(1.55, 1.90) * hash3(ivec2(t, i), 403).xy, p = c + (r.xy - 0.5) * 0.050;
    vec4 n = textureLod(tBedN, toUV(c), 4.0);
    float g = gnoise((c + 2.0) * 2.6, ivec2(0), 404);
    if (n.z < -0.030 && n.z > -0.24 && length(n.xy) < 1.3 && g > -0.10 && textureLod(tBedM, toUV(p), 2.0).w < 0.3)
        return vec4(p.x, bedAt(p) - 0.003, p.y, 1.0);
  }
  return vec4(0.0);
}
void main() {
  int k = int(gl_FragCoord.x), b = int(gl_FragCoord.y);
  vec3 r = hash3(ivec2(b, 11), 405);
  if (uInit > 0.5) {
    vec4 a = root(b);
    int kd = kindOf(b);
    float L = kd == 0 ? mix(0.060, 0.150, r.x * r.x) : kd == 1 ? mix(0.030, 0.060, r.x) : mix(0.035, 0.075, r.x), s = float(k) /
        float(NODES - 1);
    oP = vec4(a.xyz + vec3((r.y - 0.5) * 0.5, 0.9, (r.z - 0.5) * 0.5) * L * s, a.w);
    oV = vec4(0.0, 0.0, 0.0, L);
    return;
  }
  vec4 P0 = texelFetch(tWP, ivec2(0, b), 0), V0 = texelFetch(tWV, ivec2(0, b), 0);
  oP = P0;
  oV = V0;
  if (P0.w < 0.5 || k == 0) return;
  // 根元から順に、節の間の長さを保ちながら動かす
  float seg = V0.w / float(NODES - 1), a = 6.283 * r.z;
  vec3 q = P0.xyz, T = normalize(vec3(0.35 * cos(a), 1.0, 0.35 * sin(a))), x = q;
  bool rest = false;
  for (int i = 1; i <= k + uZero; i++) {
    x = texelFetch(tWP, ivec2(i, b), 0).xyz;
    vec3 v = texelFetch(tWV, ivec2(i, b), 0).xyz;
    vec4 s = textureLod(tState, toUV(x.xz), 0.0);
    float eta = s.x + s.w, wet = smoothstep(0.004, -0.003, x.y - eta) * smoothstep(0.002, 0.008, s.x), f = float(i) /
        float(NODES - 1);
    vec2 u = s.yz / max(s.x, 4e-3);
    u *= min(1.0, 1.6 / max(length(u), 1e-3)) * mix(0.55, 1.0, f); // 岩のそばほど流れは遅い
    v += (vec3(u.x, 0.0, u.y) * wet - v) * (1.0 - exp(-uDt * mix(2.0, 15.0, wet)));
    v.y += mix(-9.81, 1.5 + 1.2 * r.y, wet) * uDt;
    vec3 n = x + v * uDt;
    n = mix(n, q + T * seg, 0.02 + 0.16 * (1.0 - f) * (1.0 - f)); // 茎のこし。根元ほど曲がりにくい
    vec3 d = n - q;
    n = q + d / max(length(d), 1e-5) * seg;
    float lo = bedAt(n.xz) + 0.0025 + 0.005 * r.x, y = n.y;
    if (s.x > 0.006) y = min(y, eta - 0.0015 - 0.003 * r.x); // 水面より上へは立たず、水面に沿ってなびく
    rest = y < lo;
    y = clamp(max(y, lo), q.y - 0.98 * seg, q.y + 0.98 * seg);
    if (y != n.y) {
      vec2 h = n.xz - q.xz;
      float l = length(h);
      h = l > 1e-5 ? h / l : vec2(cos(a), sin(a));
      n = vec3(q.x + h.x * sqrt(max(seg * seg - sq(y - q.y), 0.0)), y, q.z + h.y * sqrt(max(seg * seg - sq(y - q.y), 0.0)));
    }
    T = (n - q) / seg;
    q = n;
  }
  vec3 v = (q - x) / max(uDt, 1e-4);
  v *= min(1.0, 3.0 / max(length(v), 1e-3)) * (rest ? 0.6 : 0.99);
  oP = vec4(q, 1.0);
  oV = vec4(v, V0.w);
}`;

export const WEED_VS =
  COMMON +
  NOISE +
  DEF +
  /* glsl */ `
in vec3 position;
uniform sampler2D tWP, tWV, tSurf;
uniform mat4 uMVP;
uniform vec3 uCam;
out vec3 vP; // 実際の位置
out vec3 vA; // 水面の屈折で見える位置
out vec3 vN;
out vec2 vS; // (根元 0 → 先 1, 幅 -1〜1)
flat out int vB;
vec3 node(int i) { return texelFetch(tWP, ivec2(clamp(i, 0, NODES - 1), gl_InstanceID), 0).xyz; }
// 空気中の目から水中の点を見るとき、視線が水面を横切る点を求め、その先に同じ道のりだけ進めた位置へ描く
vec3 seen(vec3 P) {
  vec4 s = textureLod(tSurf, toUV(P.xz), 1.0);
  float D = s.w - P.y, H = uCam.y - s.w;
  if (D < 0.0005 || H < 0.01) return P;
  vec2 d = P.xz - uCam.xz;
  float X = length(d), x = X * H / (H + D);
  for (int i = 0; i < 4; i++) {
    float a = length(vec2(x, H)), b = length(vec2(X - x, D)), f = x / a - 1.34 * (X - x) / b;
    x = clamp(x - f / (H * H / (a * a * a) + 1.34 * D * D / (b * b * b)), 0.0, X);
  }
  vec3 Q = vec3(uCam.x + d.x / max(X, 1e-4) * x, s.w, uCam.z + d.y / max(X, 1e-4) * x);
  Q.xz -= 0.25 * clamp(s.xy, -0.7, 0.7) * D; // 波の傾きで揺れて見える
  vec3 r = normalize(Q - uCam);
  return mix(P, Q + r * length(P - Q), smoothstep(0.004, 0.020, D));
}
void main() {
  int b = gl_InstanceID, kd = kindOf(b);
  vB = b;
  vec4 P0 = texelFetch(tWP, ivec2(0, b), 0);
  float s = position.y + 0.5, e = position.x, L = texelFetch(tWV, ivec2(0, b), 0).w;
  vS = vec2(s, e);
  if (P0.w < 0.5) {
    vP = vA = vN = vec3(0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float t = s * float(NODES - 1);
  int i = min(int(t), NODES - 2);
  t -= float(i);
  vec3 a = node(i - 1), p = node(i), c = node(i + 1), d = node(i + 2), m0 = (c - a) * 0.5, m1 = (d - p) * 0.5;
  if (i == 0) m0 = c - p;
  if (i == NODES - 2) m1 = c - p;
  float t2 = t * t, t3 = t2 * t;
  vec3 P = (2.0 * t3 - 3.0 * t2 + 1.0) * p + (t3 - 2.0 * t2 + t) * m0 + (3.0 * t2 - 2.0 * t3) * c + (t3 - t2) * m1;
  vec3 T = normalize((6.0 * t2 - 6.0 * t) * (p - c) + (3.0 * t2 - 4.0 * t + 1.0) * m0 + (3.0 * t2 - 2.0 * t) * m1 +
      vec3(0.0, 1e-6, 0.0));
  vec3 r = hash3(ivec2(b, 13), 406);
  float an = 6.283 * r.x + s * (r.y - 0.5) * 3.0;
  // 立っている葉はそれぞれの向き、寝た葉は平たく
  vec3 B = normalize(cross(T, vec3(0.0, 1.0, 0.0)) * 1.4 + cross(T, vec3(cos(an), 0.2, sin(an))) * 0.55 + vec3(1e-5)), N =
      cross(B, T);
  float w = kd == 0 ? mix(0.0032, 0.0062, r.z) * smoothstep(-0.10, 0.25, s) * (1.0 - 0.85 * pow(s, 5.0)) : kd == 1 ?
      mix(0.0065, 0.0120, r.z) * pow(max(sin(PI * min(0.06 + 0.86 * s, 1.0)), 0.0), 0.7) : mix(0.0016, 0.0030, r.z) *
      (1.0 - 0.7 * s * s);
  float ph = s * L * (kd == 1 ? 210.0 : 150.0) + 6.283 * r.y, rf = w * (kd == 2 ? 0.15 : 0.42) * smoothstep(0.05, 0.35, s);
  P += B * e * w + N * rf * sin(ph + 1.3 * e) * abs(e);
  P.y = max(P.y, P0.y);
  vN = normalize(N - T * 0.55 * cos(ph + 1.3 * e) * abs(e) * step(0.5, float(2 - kd)) + B * 0.25 * e);
  vP = P;
  vA = seen(P);
  gl_Position = uMVP * vec4(vA, 1.0);
}`;
export const WEED_POS_FS =
  COMMON +
  /* glsl */ `
in vec3 vP;
in vec3 vA;
in vec3 vN;
in vec2 vS;
flat in int vB;
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outN;
void main() {
  if (max(abs(vP.x), abs(vP.z)) > 0.999) discard;
  outP = vec4(vA, 7.0);
  outN = vec4(0.0);
}`;

export const WEED_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  DEF +
  /* glsl */ `
in vec3 vP;
in vec3 vA;
in vec3 vN;
in vec2 vS;
flat in int vB;
out vec4 outColor;
uniform sampler2D tGPos;
void main() {
  if (max(abs(vP.x), abs(vP.z)) > 0.999) discard;
  vec3 ray = vA - uCam;
  float dist = length(ray), path = 0.0, al = 1.0;
  vec3 V = -ray / dist, n = normalize(vN);
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0), s = textureLod(tSurf, toUV(vP.xz), 0.0);
  float gd = length(g.xyz - uCam), dep = s.w - vP.y;
  bool sub = g.w > 8.0, top = false;
  setWater(textureLod(tGround, toUV(vP.xz), 0.0).zw);
  if (sub) { // 水中の視点
    if (dep < -0.003 || gd < dist - 0.004) discard;
    path = dist;
  } else if (g.w > 6.5) {
    if (gd < dist - 0.004) discard;
  } else if (g.w > 0.5 && gd < dist - 0.0012) {
    if (dep < 0.0) discard; // 手前の岩や波に隠れている
    vec4 f = textureLod(tSurf, toUV(g.xz), 0.0);
    if (g.w > 1.5) {
      if (g.y < f.w - f.z + 0.001) discard; // 断面の岩
    } else {
      if (f.z < 0.0025) discard;
      top = true;
      al = 1.0 - smoothstep(0.05, 0.75, textureLod(tMap, toUV(g.xz), 1.0).g);
    }
    path = dist - gd;
    // 巻き込まれた気泡の雲に隠れる。雲の濃さは底までの分なので、葉までの深さの割合だけ
    if (top) al *= exp(-1.6 * texelFetch(tGrain, ivec2(gl_FragCoord.xy), 0).a *
        clamp(1.5 * path / max(1.15 * textureLod(tSurf, toUV(g.xz), 0.0).z, 0.004), 0.25, 1.0));
    // 水面との間にある岩
    for (int i = 1; i < 5; i++) {
      vec3 q = mix(vP, g.xyz, float(i) * 0.2);
      if (textureLod(tBedN, toUV(q.xz), 1.0).z > q.y + 0.005) discard;
    }
  }
  if (al < 0.02) discard;
  int kd = kindOf(vB);
  vec3 r = hash3(ivec2(vB, 15), 407), alb;
  float vein = smoothstep(0.30, 0.05, abs(vS.y)), sp = gnoise(vec2(vS.y * 1.5, vS.x * 14.0) + r.xy * 40.0, ivec2(0), 408);
  if (kd == 0) alb = mix(vec3(0.105, 0.072, 0.020), vec3(0.205, 0.140, 0.036), r.x * 0.5 + 0.5 * vS.x) * (1.0 - 0.30 * vein);
  else if (kd == 1) alb = mix(vec3(0.068, 0.108, 0.026), vec3(0.125, 0.175, 0.048), r.x * 0.6 + 0.4 * vS.x);
  else alb = mix(vec3(0.120, 0.030, 0.040), vec3(0.190, 0.062, 0.060), r.x);
  alb *= (0.88 + 0.30 * sp) * mix(0.45, 1.0, smoothstep(0.0, 0.45, vS.x)); // 株の根元は葉の陰で暗い
  if (dot(n, V) < 0.0) n = -n;
  vec4 bl = textureLod(tBedL, toUV(vP.xz), 2.0);
  vec3 L = uSun, sun = uSunColor * mix(bl.x, 1.0, 0.25), amb = irradiance(vec3(0.0, 1.0, 0.0)) * mix(bl.y, 1.0, 0.5) + sun *
      uSun.y * 0.42;
  if (dep > 0.0) {
    L = -refract(-uSun, vec3(0.0, 1.0, 0.0), 0.7463);
    sun *= exp(-(wAbs + 0.3 * wVeil) * dep * 1.2) * mix(1.0, textureLod(tCaustic, toUV(vP.xz), 0.0).x, 0.75 *
        smoothstep(0.004, 0.030, dep) * exp(-wVeil * dep));
  }
  float nl = dot(n, L);
  vec3 col = alb * (sun * max((nl + 0.15) / 1.15, 0.0) * 0.95 + irradiance(n) * mix(bl.y, 1.0, 0.4)) + alb * alb *
      vec3(3.4, 3.1, 1.8) * sun * max(-nl, 0.0); // 逆光では葉が透ける
  float wetL = smoothstep(0.004, -0.002, dep);
  col += wetL * (sun * 0.45 * step(0.0, nl) * pow(max(dot(n, normalize(V + uSun)), 0.0), 70.0) + skyL(reflect(-V, n), 3.0) *
      (0.03 + 0.5 * pow(1.0 - max(dot(n, V), 0.0), 5.0)));
  if (path > 0.0) {
    vec3 T = exp(-(wAbs + wVeil + (sub ? 0.9 : 0.0)) * path);
    col = col * T + wSca * amb * (1.0 - T);
    if (sub) al *= exp(-path * 0.55);
  }
  if (top) { // 水面の反射は、葉の手前に残す
    vec4 f = textureLod(tSurf, toUV(g.xz), 0.0);
    vec3 nw = normalize(vec3(-f.x, 1.0, -f.y));
    float nv = max(dot(nw, V), 0.03), fr = fresnelW(nv);
    vec3 rr = reflect(-V, nw);
    rr.y = abs(rr.y) + 0.01;
    float a2 = 0.0055, spc = ggx(max(dot(nw, normalize(V + uSun)), 0.0), a2) * smithV(max(dot(nw, uSun), 0.0), nv, a2) *
        max(dot(nw, uSun), 0.0) * fr;
    col = col * (1.0 - fr) + skyL(rr, 1.7) * fr + uSunColor * spc / (1.0 + spc / 1.6) * PI * 0.55 * bl.x;
  }
  outColor = vec4(grade(col) * al, al);
}`;
