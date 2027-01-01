import { COMMON, NOISE } from './common.js';

// 砂の巻き上げ・移流・沈殿。
// tSed  S = (粗, 中, 細 の浮遊量[mm: 砂だけを固めた厚み], かき混ぜの速さ u*[m/s])
// tSedB B = (動く砂の高さ[mm]。砂浜では砂れん・流れの跡・堆積・侵食をまとめた凹凸、岩礁では砂の厚み, 表面の細粒の割合, 重い黒い粒の残り, 巻き上げの速さ[mm/s])
// tSedN N = (B.x の傾き xz, B.x, 濁りの光学的な濃さ)
const FLOW = /* glsl */ `
#define RIP_L 0.068 // 砂れんの波長[m]
vec2 vel(vec4 s) { return s.yz / max(s.x, 5e-4); }
vec4 eddy(vec2 p, vec2 uv) {
  vec4 fu = textureLod(tFlowUV, uv, 0.0);
  float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0));
  return mix(textureLod(tEddy, (p - fu.xy) * 1.3, 0.0), textureLod(tEddy, (p - fu.zw) * 1.3 + vec2(0.37, 0.61), 0.0), k);
}
`;
// 砂の増減を水の計算の底に返す。水面の高さは保つ
export const BED_UP_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tState, tBed0, tSedB;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(tState, c, 0);
  float b = texelFetch(tBed0, c, 0).w + texture(tSedB, vUv).x * 1e-3;
  if (s.x > 0.004) s.x = max(s.x + s.w - b, 0.003);
  s.w = b;
  outColor = s;
}`;
export const SED_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
layout(location=0) out vec4 outS;
layout(location=1) out vec4 outB;
layout(location=2) out vec4 outN;
uniform sampler2D tSed, tSedB, tState, tFoam, tFlowUV, tEddy, tBedN, tBedM;
uniform float uDt, uTime, uStir, uCf, uInit;
uniform int uScene;
uniform vec3 uWs, uUc, uPick, uDiam; // 粒径ごとの 沈む速さ[m/s], 動き出す流速[m/s], 巻き上げの係数[mm/s], 粒径[mm]
` +
  FLOW +
  /* glsl */ `
// 岩礁で砂がたまっている窪み[mm]
float pocket(vec2 uv) {
  float z = textureLod(tBedN, uv, 2.0).z, a = textureLod(tBedN, uv, 6.0).z;
  vec2 g = textureLod(tBedN, uv, 4.0).xy;
  return 9.0 * smoothstep(0.004, 0.020, a - z) * smoothstep(0.9, 0.3, length(g)) * smoothstep(0.03, -0.02, z);
}
float Bx(vec2 uv) { return textureLod(tSedB, uv, 0.0).x; }
// 向き d に波長 L で並ぶ凹凸だけを取り出す(長い起伏には 0)
float band(vec2 d, float L, float b) {
  vec2 o = d * 0.5 * L / DOM_SIZE;
  return b - 0.5 * (Bx(vUv + o) + Bx(vUv - o));
}
void main() {
  if (uInit > 0.5) {
    outS = vec4(0.0);
    outB = vec4(uScene == 1 ? pocket(vUv) : textureLod(tBedM, vUv, 2.0).y * 1e3, 0.25, 0.0, 0.0);
    outN = vec4(0.0);
    return;
  }
  vec4 s = texture(tState, vUv);
  float h = s.x;
  vec2 p = toWorld(vUv), u = vel(s);
  u = vel(texture(tState, vUv - 0.5 * uDt * u / DOM_SIZE)) * smoothstep(2e-4, 1.5e-3, h);
  float T = textureLod(tFoam, vUv, 0.0).x, sp = length(u), tb = (uScene == 0 ? 1.35 : 1.05) * T * exp(-h / 0.085), ue =
      sqrt(sp * sp + tb * tb), us = sqrt(uCf) * ue; // 砕波の乱れは浅いほど底まで届く
  vec4 e = eddy(p, vUv);
  vec2 w = u + (0.025 * smoothstep(0.05, 0.4, sp) + 0.20 * T) * (e.xy + 0.35 * e.zw) * smoothstep(0.002, 0.012, h);
  // 濃度を運ぶ
  vec2 bk = vUv - uDt * w / DOM_SIZE;
  vec4 S0 = texture(tSed, bk), B = texture(tSedB, vUv);
  vec3 S = S0.xyz * clamp(h / max(texture(tState, bk).x, 1e-4), 0.6, 1.6);
  // 巻き上げ: van Rijn の形 (θ/θc - 1)^1.5。底近くの渦はかたまりで砂を持ち上げ、砂れんの峰でいちばん強い
  vec4 e2 = eddy(p * 0.55 + 0.31, vUv);
  float lump = 0.12 + 2.6 * sq(smoothstep(-0.5, 1.1, 0.6 * e.x + 0.5 * e.y + 0.7 * e2.x)), hp = 0.0, crest = 1.0;
  vec2 dir = u / max(sp, 1e-3);
  if (uScene == 0) {
    hp = band(sp > 0.02 ? dir : vec2(1.0, 0.0), RIP_L, B.x);
    crest = 1.0 + 1.6 * smoothstep(0.0, 2.8, hp);
  }
  // 強い流れでは元の式が過大になるので頭打ちにする
  vec3 th = max(sq(ue) / (uUc * uUc) - 1.0, 0.0);
  th /= 1.0 + th / 9.0;
  vec3 E = uPick * th * sqrt(th) * lump * crest * uStir * smoothstep(5e-4, 3e-3, h);
  // 波打ち際: 底がまるごと流れ出す(シートフロー)
  float swash = uScene == 0 ? smoothstep(0.075, 0.025, h) * smoothstep(0.22, 0.65, ue) : 0.0;
  E *= 1.0 + 5.5 * swash;
  // 濃くなるほど持ち上がりにくい
  float cap = mix(55.0, 80.0, swash) * h;
  E *= max(0.0, 1.0 - (S.x + S.y + S.z) / (cap + 0.005));
  if (uScene == 1) E *= smoothstep(0.05, 1.2, B.x);
  // 沈殿: 底近くほど濃い分布(Rouse の近似)で沈む。水が引けば残りはすべて落ちる
  vec3 r = min(6.0 * uWs / (0.4 * us + 1e-3), uScene == 0 ? vec3(14.0, 9.0, 2.5) : vec3(14.0)), k = uWs / max(h, 4e-4) * r /
      (1.0 - exp(-r));
  vec3 S1 = (S + E * uDt) / (1.0 + k * uDt), D = S1 * k;
  {
    float m = S1.x + S1.y + S1.z, x = max(m - cap, 0.0) / max(m, 1e-5);
    D += S1 * x / uDt;
    S1 *= 1.0 - x;
  }
  if (h < 5e-5) {
    D = S / uDt;
    S1 = vec3(0.0);
  }
  if (vUv.x < 0.004) S1 *= 0.9;
  float net = dot(D - E, vec3(1.0)) / 0.60, dep = D.x + D.y + D.z, ero = E.x + E.y + E.z;
  vec2 q = 1.0 / vec2(textureSize(tSedB, 0));
  float bl = texture(tSedB, vUv - vec2(q.x, 0.0)).x, br = texture(tSedB, vUv + vec2(q.x, 0.0)).x, bd =
      texture(tSedB, vUv - vec2(0.0, q.y)).x, bu = texture(tSedB, vUv + vec2(0.0, q.y)).x;
  if (uScene == 0) {
    // g [mm/m]
    float thr = sq(ue / uUc.y), mv = smoothstep(0.7, 1.6, thr) * smoothstep(4e-4, 2e-3, h), sheet = smoothstep(9.0, 20.0, thr);
    vec2 g = vec2(br - bl, bu - bd) / (2.0 * q * DOM_SIZE);
    B.x += net * uDt * (1.0 - smoothstep(4.0, 13.0, B.x * sign(net))); // 巻き上げで削れ、沈殿で積もる
    B.x -= uDt * mv * 0.010 * min(thr / 6.0, 1.5) * dot(dir, g) * smoothstep(0.03, 0.06, sp); // 転がる砂: 峰が流れの向きへ動く
    B.x += uDt * 0.85 * mv * (1.0 - sheet) * smoothstep(0.012, 0.035, h) * hp * (1.0 - sq(hp / 5.0)); // 中くらいの流れでは砂れんが育つ
    // 薄い引き波は、斜めに交わる菱形の跡を刻む
    float thin = mv * smoothstep(0.035, 0.012, h) * smoothstep(0.20, 0.55, sp);
    if (thin > 0.01) {
      vec2 t = vec2(-dir.y, dir.x);
      for (int i = 0; i < 2; i++) {
        float k = band(normalize(dir * 0.42 + t * (i == 0 ? 0.91 : -0.91)), 0.036, B.x);
        B.x += uDt * 2.6 * thin * smoothstep(-0.7, 0.9, i == 0 ? e2.x + 0.5 * e.y : e2.y - 0.5 * e.x) * k * (1.0 - sq(k / 1.1));
      }
    }
    // 坂を転がり落ちる動きは、元の地形も合わせた高さの凹凸をならす。強い流れほど平らになる
    float c0 = textureLod(tBedN, vUv, 2.4).z, m = 0.25 *
        (textureLod(tBedN, vUv - vec2(q.x, 0.0), 2.4).z + textureLod(tBedN, vUv + vec2(q.x, 0.0), 2.4).z +
        textureLod(tBedN, vUv - vec2(0.0, q.y), 2.4).z + textureLod(tBedN, vUv + vec2(0.0, q.y), 2.4).z) - c0;
    B.x += (0.25 * (bl + br + bd + bu) - B.x + clamp(m * 1e3, -0.25, 0.25) * 0.6) *
        min(0.5, uDt * mv * (1.0 + 9.0 * sheet * smoothstep(0.012, 0.04, h) + 1.5 * sheet));
    // 転がる砂が凹凸をならす
  } else B.x += net * 0.35 * uDt + (0.25 * (bl + br + bd + bu) - B.x) * min(0.5, uDt * (0.25 + 1.5 * smoothstep(0.2, 1.2, sp)));
  if (uScene == 0) B.x = clamp(B.x * exp(-uDt / 300.0), -15.0, 15.0);
  else B.x = clamp(B.x + (pocket(vUv) - B.x) * uDt / 25.0, 0.0, 14.0);
  B.y = sat(B.y + uDt * (2.2 * (D.z * 1.6 + D.y * 0.25) * (1.0 - B.y) - (1.2 * ero + 0.25 * dep + 0.02) * B.y));
  // 軽い粒だけが運ばれ、重い粒が筋になって残る
  B.z = sat(B.z + uDt * (1.1 * min(ero, 1.5) * (0.35 + 0.65 * min(lump, 1.5)) * (1.0 - B.z) - (1.5 * dep + 0.03) * B.z));
  B.w = ero;
  outS = vec4(max(S1, 0.0), us);
  outB = B;
  outN = vec4(vec2(br - bl, bu - bd) * 1e-3 / (2.0 * q * DOM_SIZE), B.x, 1.5 * dot(S1, 1.0 / uDiam));
}`;

// ---- 目に見える大きさの砂粒。P = (x, y, z, 寿命: 1 より上は水中、1 以下は底で止まっている), V = (速度, 乱数) ----
const GRAIN = /* glsl */ `
float grainD(float s) { return 0.00024 + 0.00062 * s * s * s; } // 粒径[m]
`;
export const GRAIN_FS =
  COMMON +
  NOISE +
  GRAIN +
  /* glsl */ `
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tSed, tSedB, tState, tSurf, tFoam, tFlowUV, tEddy, tBedN;
uniform float uDt, uTime, uStir, uNu;
uniform int uFrame, uScene;
` +
  FLOW +
  /* glsl */ `
// Ferguson & Church (2004)
float fallV(float d) { return 1.65 * 9.81 * d * d / (18.0 * uNu + sqrt(0.75 * 1.65 * 9.81 * d * d * d)); }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  vec3 r = hash3(c + ivec2(uFrame * 7, 0), uFrame + 5), r2 = hash3(c + ivec2(0, uFrame * 5), uFrame + 41);
  if (P.w > 0.0) {
    vec2 uv = toUV(P.xz);
    vec4 q = textureLod(tState, uv, 0.0), S = textureLod(tSed, uv, 0.0);
    float b = textureLod(tBedN, uv, 0.0).z + textureLod(tSedB, uv, 0.0).x * 1e-3, d = grainD(V.w), top =
        textureLod(tSurf, uv, 0.0).w, h = max(top - b, 0.0);
    vec2 u = vel(q) * smoothstep(3e-4, 2e-3, q.x);
    if (P.w > 1.0) {
      float z = sat((P.y - b) / max(h, 1e-3));
      vec4 e = eddy(P.xz, uv);
      float T = textureLod(tFoam, uv, 0.0).x, sg = 1.25 * S.w * sqrt(max(1.0 - 0.7 * z, 0.0)), TL =
          clamp(0.4 * h / (S.w + 0.01), 0.03, 0.22);
      vec2 w = u * mix(0.40, 1.08, sqrt(z)) + (0.03 + 0.22 * T) * (e.xy + 0.35 * e.zw);
      V.xz = mix(V.xz, w, 1.0 - exp(-uDt * 22.0)) + (r.xy - 0.5) * sg * 0.9 * kickOf(uDt, 22.0);
      V.y += (-fallV(d) - V.y) * min(uDt / TL, 0.5) + sg * sqrt(2.0 * uDt / TL) * (r.z + r2.x + r2.y - 1.5) * 2.0;
      P.xyz += V.xyz * uDt;
      P.w -= uDt * 0.35;
      if (P.y > top - 6e-4) {
        P.y = top - 6e-4;
        V.y = -abs(V.y) * 0.3;
      }
      // 底ではねるか、止まる
      if (P.y < b + d * 0.4) {
        P.y = b + d * 0.4;
        if (r2.z < 0.75 * smoothstep(0.018, 0.055, S.w)) V.y = S.w * (0.8 + 2.4 * r.x);
        else P.w = 1.0;
      }
      if (h < 6e-4) {
        P.y = b + d * 0.4;
        P.w = min(P.w, 1.0);
      }
      if (P.w <= 1.0) { P.w = 1.0; }
      // 沈んだ粒はしばらく見えて、底の砂に紛れる
    } else {
      P.w -= uDt * (1.0 + 0.8 * fract(V.w * 31.7));
      P.xz += u * 0.05 * uDt * smoothstep(0.012, 0.03, S.w);
      P.y = b + d * 0.4;
    }
    P.z = mod(P.z + 1.0, 2.0) - 1.0;
    if (P.x > 1.0 || P.x < -1.2) P.w = 0.0;
  } else {
    vec2 uv = vec2(mix(0.08, 1.0, r.x), r.y);
    float E = textureLod(tSedB, uv, 0.0).w;
    for (int i = 0; i < 5; i++) {
      vec2 v = fract(uv + vec2(0.7549, 0.5698) * float(i + 1));
      v.x = mix(0.08, 1.0, v.x);
      float F = textureLod(tSedB, v, 0.0).w;
      if (F > E) {
        E = F;
        uv = v;
      }
    }
    if (r.z < sat(E * 1.1) * 0.16 * STEPS && E > 0.004) {
      vec2 p = toWorld(uv);
      vec4 q = textureLod(tState, uv, 0.0);
      float us = textureLod(tSed, uv, 0.0).w;
      P = vec4(p.x, textureLod(tBedN, uv, 0.0).z + textureLod(tSedB, uv, 0.0).x * 1e-3 + 6e-4, p.y, 1.7 + 1.6 * r2.x);
      vec2 u = vel(q);
      V = vec4(u.x * 0.45, us * (1.0 + 3.2 * r2.y), u.y * 0.45, min(r2.z, 0.999));
    }
  }
  outP = P;
  outV = V;
}`;

// 砂粒を、水面で屈折して見える位置に点で置く
export const GRAIN_VS =
  COMMON +
  GRAIN +
  /* glsl */ `
uniform sampler2D tPos, tVel, tSurf, tSedN;
uniform mat4 uMVP;
uniform vec3 uCam;
uniform float uPixel;
uniform int uScene;
flat out vec4 vC;
flat out vec2 vD;
#define CULL { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
void main() {
  int n = textureSize(tPos, 0).x;
  ivec2 c = ivec2(gl_VertexID % n, gl_VertexID / n);
  vec4 P = texelFetch(tPos, c, 0);
  float s = texelFetch(tVel, c, 0).w;
  vC = vec4(0.0);
  vD = vec2(0.0);
  if (P.w <= 0.0) CULL
  vec3 X = P.xyz;
  vec4 sf = textureLod(tSurf, toUV(X.xz), 0.0);
  float dep = sf.w - P.y;
  bool sub = uCam.y < textureLod(tSurf, toUV(uCam.xz), 0.0).w && max(abs(uCam.x), abs(uCam.z)) < 1.0; // 水中のカメラには屈折なしで見える
  if (dep > 8e-4 && sf.z > 1e-3 && !sub) for (int i = 0; i < 3; i++) {
    vec3 V = normalize(vec3(X.x, sf.w, X.z) - uCam), R = refract(V, normalize(vec3(-sf.x, 1.0, -sf.y)), 0.7463);
    vec2 o = R.xz * min(dep / max(-R.y, 0.35), 0.25);
    X = vec3(P.x - o.x, sf.w, P.z - o.y);
    sf = textureLod(tSurf, toUV(X.xz), 0.0);
    dep = max(sf.w - P.y, 0.0);
    X.y = sf.w;
  }
  if (abs(X.x) > 1.0 || abs(X.z) > 1.0) CULL
  vec4 a = uMVP * vec4(X, 1.0);
  if (a.w < 0.02) CULL
  float dist = length(uCam - X), R = grainD(s) * 0.5 / (dist * uPixel), R1 = max(R, 0.62);
  float od = textureLod(tSedN, toUV(P.xz), 0.0).w, z = sat((P.y - (sf.w - max(sf.z, 1e-3))) / max(sf.z, 1e-3)); // 濁りの奥にある粒ほど見えにくい
  float k = fract(s * 53.7);
  vec3 col = k < 0.50 ? mix(vec3(0.50, 0.42, 0.31), vec3(0.62, 0.54, 0.42), fract(s * 211.0)) : k < 0.72 ?
      vec3(0.70, 0.64, 0.53) : k < 0.86 ? vec3(0.44, 0.26, 0.15) : vec3(0.115, 0.095, 0.082);
  vC = vec4(col, min(0.9, sq(R / R1) * (uScene == 0 ? 7.0 : 3.0)) * exp(-0.35 * od * (1.0 - z)) * smoothstep(0.0, 0.5, P.w));
  vD = vec2(dist, R1);
  gl_Position = a;
  gl_PointSize = 2.0 * R1 + 1.0;
}`;
export const GRAIN_DRAW_FS =
  COMMON +
  /* glsl */ `
flat in vec4 vC;
flat in vec2 vD;
uniform sampler2D tGPos;
uniform vec3 uCam, uSun;
out vec4 outColor;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  if (g.w > 0.5 && length(uCam - g.xyz) < vD.x - 0.012) discard;
  vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * (2.0 * vD.y + 1.0);
  float l = length(q), m = sat(vD.y + 0.5 - l) * vC.w;
  if (m < 0.004) discard;
  float sh = mix(1.0, 0.62 + 0.62 * sat(0.5 + 0.5 * dot(q / vD.y, vec2(0.35, 0.8))), smoothstep(0.9, 2.2, vD.y));
  outColor = vec4(vC.rgb * sh * m, m);
}`;
