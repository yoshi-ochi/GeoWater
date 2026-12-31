import { COMMON, NOISE, PLUME_FN } from './common.js';

// 砕けた波の下で、水が縦にかき乱されて空気を巻き込む流れ。浅水計算は水柱ごとの平均の流れしか持たないので、縦の乱れをここで補う。
// 渦を1本ずつ動かし(渦要素法)、その流れで気泡の濃さを3次元に運ぶ。渦の形と並びは実験の知見に合わせる:
//   横向きの渦 … 砕けた前面のすぐ後ろに、波峰と平行な軸で前向きに転がる渦が並ぶ(Nadaoka ほか 1989, Watanabe ほか 2005)
//   斜めに下りる渦 … その後ろで、斜め下へ伸びる逆回転の渦の対ができ、間の水が泡ごと底へ向かって吹き下ろす(Nadaoka ほか 1989, Ting 2008)。直径は水深の半分〜1倍
//   気泡 … 半径約1mmより大きい泡は毎秒約20cmで浮き、渦が強い間だけ深くにとどまる。細かい泡は渦に運ばれて残る(Deane & Stokes 2002)
// 流れは「ベクトルポテンシャルの回転」として作るので、水が湧いたり消えたりしない。水面と底ではポテンシャルを 0 に近づけ、突き抜けない
// 1) VORT_SIM_FS: 渦を動かす 2) PSI_VS/PSI_FS: 渦のポテンシャルを格子へ足し込む 3) PLUME_SIM_FS: 流れを求め、気泡の濃さを運ぶ
export const VORT = 24;
const KIND = /* glsl */ `
#define ROLL 0
#define DOWN 1
#define SMALL 2
int kindOf(float s) { return s < 0.30 ? ROLL : s < 0.78 ? DOWN : SMALL; }
`;
// P = (x, 底から水面までの割合, z, 残り 1→0), V = (乱数, 芯の半径[m], 回る速さ[m/s], 波の進む向き)
export const VORT_SIM_FS =
  COMMON +
  NOISE +
  PLUME_FN +
  KIND +
  /* glsl */ `
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tState, tFoam, tFoamK, tPlA, tPlB;
uniform float uDt;
uniform int uFrame;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  vec3 r = hash3(c + ivec2(uFrame * 7, 3), uFrame + 211), r2 = hash3(c + ivec2(5, uFrame * 5), uFrame + 317), r3 =
      hash3(c + ivec2(uFrame * 3, 11), uFrame + 401);
  if (P.w > 0.0) {
    vec2 uv = toUV(P.xz), u = textureLod(tFoamK, uv, 0.0).zw;
    float h = textureLod(tState, uv, 0.0).x, hm = max(h, 0.01);
    vec4 a = plume(tPlA, uv, P.y);
    float w = plume(tPlB, uv, P.y).x;
    int k = kindOf(V.x);
    // 自分たちの流れにも運ばれながら、少しずつ沈む
    P.xz += (u * (k == ROLL ? 0.92 : 0.84) + 0.45 * vec2(a.z, w)) * uDt;
    P.y += (0.45 * a.w - (k == DOWN ? 0.16 * P.w : 0.035)) * uDt / hm;
    P.y = clamp(P.y, max(0.30, 1.0 - 0.075 / hm), max(0.90, 1.0 - 0.02 / hm));
    P.w -= uDt / (k == ROLL ? mix(0.8, 1.3, fract(V.x * 57.0)) : k == DOWN ? mix(0.9, 1.6, fract(V.x * 57.0)) : 0.5);
    if (h < 0.014 || abs(P.x) > 1.2 || P.x > 1.0) P.w = 0.0;
    P.z = mod(P.z + 1.0, 2.0) - 1.0;
  } else {
    // すでに強く回っている所には重ねない
    float E = 0.0, h = 0.0;
    vec2 uv = r.xy;
    for (int i = 0; i < 5 + uZero; i++) {
      vec2 v = fract(r.xy + vec2(0.7549, 0.5698) * float(i));
      float hh = textureLod(tState, v, 0.0).x, F = textureLod(tFoam, v, 0.0).y * smoothstep(0.018, 0.045, hh) *
          smoothstep(0.34, 0.12, plume(tPlB, v, 0.6).y);
      if (F > E) {
        E = F;
        uv = v;
        h = hh;
      }
    }
    // 深い所でも、渦は波の大きさより大きくはならない
    if (E > 0.10 && r.z < 0.55 * E) {
      vec2 p = toWorld(uv), u = textureLod(tFoamK, uv, 0.0).zw;
      float s = r2.x, H = min(h, 0.10);
      int k = kindOf(s);
      float a = H * (k == ROLL ? mix(0.24, 0.36, r2.y) : k == DOWN ? mix(0.17, 0.26, r2.y) : mix(0.12, 0.18, r2.y));
      a = max(a, 0.0085);
      vec2 e = u / max(length(u), 0.05) + 0.001;
      float th = length(u) > 0.10 ? atan(e.y, e.x) : 0.0;
      P = vec4(p.x, k == ROLL ? 1.0 - (0.95 * a + 0.15 * r2.z * H) / h : 1.0 - H / h *
          (k == DOWN ? mix(0.18, 0.38, r2.z) : mix(0.15, 0.70, r2.z)), p.y, 1.0);
      V = vec4(s, a, sqrt(9.81 * H) * (k == ROLL ? 0.74 : k == DOWN ? 0.74 : 0.34) * mix(0.75, 1.2, r3.x) *
          smoothstep(0.05, 0.55, E), th + (r3.y - 0.5) * (k == SMALL ? 6.28 : k == DOWN ? 1.5 : 0.6));
    }
  }
  outP = P;
  outV = V;
}`;

// 頂点 6 つで渦1本の1層ぶん。z の端をまたぐ渦は反対側にも描く
export const PSI_VS =
  COMMON +
  PLUME_FN +
  KIND +
  /* glsl */ `
uniform sampler2D tPos, tVel, tState;
out vec3 vD;
flat out vec4 vT;
flat out vec4 vA;
flat out vec3 vC;
void main() {
  int q = gl_VertexID % 6, i = gl_VertexID / 6, L = i % PN.z;
  i /= PN.z;
  float cp = float(i % 2);
  i /= 2;
  ivec2 c = ivec2(i % ${VORT}, i / ${VORT});
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vD = vec3(0.0);
  vT = vec4(0.0);
  vA = vec4(1.0);
  vC = vec3(0.0);
  vec4 P = texelFetch(tPos, c, 0);
  if (P.w <= 0.0) return;
  vec4 V = texelFetch(tVel, c, 0);
  int k = kindOf(V.x);
  float h = textureLod(tState, toUV(P.xz), 0.0).x, age = 1.0 - P.w, a = V.y * (1.0 + 0.45 * age), rs = fract(V.x * 91.3), l;
  vec2 e = vec2(cos(V.w), sin(V.w));
  vec3 t, cr = vec3(-e.y, 0.0, e.x), D;
  float sp = V.z * smoothstep(0.0, 0.12, age) * smoothstep(0.0, 0.55, P.w);
  if (sp < 0.004 || h < 0.012) return;
  // 上の水が前へ進む向きに回る
  if (k == ROLL) {
    t = normalize(vec3(e.y, 0.30 * (rs - 0.5), -e.x));
    l = a * mix(2.2, 4.5, rs);
    cr = vec3(e.x, 0.0, e.y);
    D = vec3(0.0);
  }
  // 上端は波の側、下端は後ろへ下がる
  else if (k == DOWN) {
    float tl = mix(0.62, 0.95, rs);
    t = normalize(vec3(-e.x * cos(tl), -sin(tl), -e.y * cos(tl)));
    l = max(min(h, 0.11) * mix(0.30, 0.62, smoothstep(0.0, 0.5, age)), a);
    D = cr * a * 1.02;
  } else {
    t = normalize(vec3(e.x, 1.4 * (rs - 0.5), e.y));
    l = a * 1.6;
    D = vec3(0.0);
  }
  float dy = ((float(L) + 0.5) / float(PN.z) - P.y) * h;
  vec3 ex = 2.3 * a + 1.5 * l * abs(t) + abs(D);
  if (abs(dy) > ex.y) return;
  vec2 z = P.xz;
  if (cp > 0.5) {
    if (abs(z.y) + ex.z + 0.04 < 1.0) return;
    z.y -= sign(z.y) * 2.0;
  }
  vec2 g = vec2(q == 1 || q == 2 || q == 4 ? 1.0 : -1.0, q == 2 || q == 4 || q == 5 ? 1.0 : -1.0), w =
      clamp(toUV(z + g * ex.xz) * vec2(PN.xy), vec2(-2.0), vec2(PN.xy) + 2.0);
  vD = vec3(0.0);
  vD.xz = toWorld(w / vec2(PN.xy)) - z;
  vD.y = dy;
  vT = vec4(t, 1.166 * a * sp);
  vA = vec4(1.0 / a, 1.0 / l, V.x * 40.0, sp);
  vC = k == DOWN ? D : k == ROLL ? cr * 1e3 : vec3(0.0);
  gl_Position = vec4((w + 2.0 + vec2(L % 4, L / 4) * PT) / PS * 2.0 - 1.0, 0.0, 1.0);
}`;
export const PSI_FS =
  COMMON +
  /* glsl */ `
in vec3 vD;
flat in vec4 vT;
flat in vec4 vA;
flat in vec3 vC;
out vec4 outColor;
float tube(vec3 d) {
  float p = dot(d, vT.xyz);
  return exp(-(dot(d, d) - p * p) * vA.x * vA.x - sq(p * vA.y));
}
void main() {
  // 渦の軸は波打つ
  float f, m;
  if (length(vC) > 100.0) {
    float p = dot(vD, vT.xyz) * vA.y;
    f = tube(vD - (vC * 1e-3 * sin(p * 2.6 + vA.z) + vec3(0.0, 0.7 * sin(p * 3.7 + vA.z * 1.7), 0.0)) * 0.55 / vA.x);
    m = f;
  } else if (dot(vC, vC) > 0.0) {
    float a = tube(vD - vC), b = tube(vD + vC);
    f = b - a;
    m = a + b;
  } else {
    f = tube(vD);
    m = f;
  }
  outColor = vec4(vT.xyz * vT.w * f, m * vA.w);
}`;

// A = (細かい気泡, 大きい気泡[1/m: 光をさえぎる強さ], 乱れの速さ x, y), B = (乱れの速さ z, 渦の強さ, -, -)
export const PLUME_SIM_FS =
  COMMON +
  PLUME_FN +
  /* glsl */ `
layout(location=0) out vec4 outA;
layout(location=1) out vec4 outB;
uniform sampler2D tPlA, tPsi, tState, tFoam, tFoamK, tLaceA;
uniform highp sampler3D tNoise3;
uniform float uDt, uTime;
uniform int uScene;
ivec2 at(ivec2 c, int l) { return c + 2 + ivec2(l % 4, l / 4) * ivec2(PT); }
// 横方向は 3 次補間(5 点)で読み、運ぶうちに模様がぼけるのを防ぐ
vec2 cr1(vec2 p, float l) {
  vec2 b = floor(p - 0.5) + 0.5, f = p - b, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f *
      (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w = w1 + w2, m = b + w2 / w;
  vec3 s = vec3(plSlice(tPlA, m, l).xy, 1.0) * w.x * w.y;
  s += vec3(plSlice(tPlA, vec2(b.x - 1.0, m.y), l).xy, 1.0) * w0.x * w.y;
  s += vec3(plSlice(tPlA, vec2(b.x + 2.0, m.y), l).xy, 1.0) * w3.x * w.y;
  s += vec3(plSlice(tPlA, vec2(m.x, b.y - 1.0), l).xy, 1.0) * w.x * w0.y;
  s += vec3(plSlice(tPlA, vec2(m.x, b.y + 2.0), l).xy, 1.0) * w.x * w3.y;
  return max(s.xy / s.z, 0.0);
}
vec2 cr2(vec2 uv, float s) {
  float l = clamp(s * float(PN.z) - 0.5, 0.0, float(PN.z - 1)), l0 = min(floor(l), float(PN.z - 2));
  vec2 p = plXY(uv);
  return mix(cr1(p, l0), cr1(p, l0 + 1.0), l - l0);
}
void main() {
  ivec2 fc = ivec2(gl_FragCoord.xy), tl = fc / ivec2(PT), c = fc - tl * ivec2(PT) - 2;
  int L = tl.x + tl.y * 4;
  c.x = clamp(c.x, 0, PN.x - 1);
  c.y = (c.y + PN.y) % PN.y;
  outA = vec4(0.0);
  outB = vec4(0.0);
  vec2 uv = (vec2(c) + 0.5) / vec2(PN.xy);
  float h = textureLod(tState, uv, 0.0).x;
  if (h < 0.006 || uv.x < 0.012) return;
  vec2 F = textureLod(tFoam, uv, 0.0).xy, u = textureLod(tFoamK, uv, 0.0).zw;
  vec4 o = texelFetch(tPlA, at(c, L), 0);
  vec3 A = textureLod(tLaceA, uv, 0.0).yzw;
  if (F.y < 0.02 && A.x + A.y < 0.012 && o.x + o.y < 0.05) return; // 空気のない水は計算しない
  float s = (float(L) + 0.5) / float(PN.z), dy = h / float(PN.z), dx = DOM_SIZE.x / float(PN.x), dz = DOM_SIZE.y / float(PN.y);
  vec4 pc = texelFetch(tPsi, at(c, L), 0);
  vec3 x1 = texelFetch(tPsi, at(c + ivec2(1, 0), L), 0).xyz, x0 = texelFetch(tPsi, at(c - ivec2(1, 0), L), 0).xyz, z1 =
      texelFetch(tPsi, at(c + ivec2(0, 1), L), 0).xyz, z0 = texelFetch(tPsi, at(c - ivec2(0, 1), L), 0).xyz, y1 = L < PN.z - 1 ?
      texelFetch(tPsi, at(c, L + 1), 0).xyz : vec3(0.0), y0 = L > 0 ? texelFetch(tPsi, at(c, L - 1), 0).xyz : vec3(0.0);
#define WB(q) (1.0 - exp(-max(min(q, 1.0 - (q)), 0.0) * h / 0.0045)) // 水面と底で 0 になる重み
  float w = WB(s), wu = WB(s + 1.0 / float(PN.z)), wd = WB(s - 1.0 / float(PN.z));
  vec3 dX = (x1 - x0) * w / (2.0 * dx), dZ = (z1 - z0) * w / (2.0 * dz), dY = (y1 * wu - y0 * wd) / (2.0 * dy);
  vec3 v = vec3(dY.z - dZ.y, dZ.x - dX.z, dX.y - dY.x);
  v *= min(1.0, 0.75 / max(length(v), 1e-4));
  vec2 um = u * mix(0.82, 1.0, smoothstep(0.0, 0.5, s));
  um.x -= 0.05 * (1.0 - s) * smoothstep(0.03, 0.10, h);
  vec2 bk = uv - uDt * (um + v.xz) / DOM_SIZE;
  bk.x = max(bk.x, 0.0);
  float rf = 0.010, rb = 0.16;
  vec2 a = vec2(cr2(bk, s - uDt * (v.y + rf) / h).x, cr2(bk, s - uDt * (v.y + rb) / h).y);
  // 水面に着いた泡は水から抜ける
  float top = 1.0 - s, d = top * h, nt = smoothstep(2.0 / float(PN.z), 0.0, top);
  float deep = smoothstep(0.07, 0.17, d);
  a.x *= exp(-uDt * (0.38 + 2.2 * deep + nt * rf / dy));
  a.y *= exp(-uDt * (0.9 + 5.0 * deep + 0.7 * nt * rb / dy));
  // 空気は面で一様にではなく、水の落ち込む斑点から入る
  vec2 wp = toWorld(uv);
  float in_ = smoothstep(0.10, 0.62, F.y) * smoothstep(0.006, 0.024, h), n =
      textureLod(tNoise3, vec3((wp - u * uTime * 0.0) * vec2(8.0, 11.0), uTime * 0.9), 0.0).r, spot = smoothstep(0.46, 0.66, n),
      src = in_ * exp(-d / (0.0050 + 0.16 * min(h, 0.10)));
  a += uDt * vec2(13.0, 17.0) * src * max(vec2(uScene == 0 ? 120.0 : 95.0, 165.0) * (0.04 + 1.15 * spot) - a, 0.0);
  outA = vec4(min(a, 180.0), v.xy);
  outB = vec4(v.z, pc.w, 0.0, 0.0);
}`;
