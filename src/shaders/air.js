import { COMMON, NOISE } from './common.js';
import { SCENE_FN } from './render.js';
import { BREAKER_FN, BREAKER_SURF } from './breaker.js';

// 水中に取り込まれた空気。量は tLaceA の yzw に相乗りさせて水の流れで運ぶ(lace.js):
// y = 大きめの気泡(すぐ浮く)の濃さ, z = 細かい気泡(数秒残る)の濃さ, w = 雲の届く深さ[m]。濃さは真上から見た光学的な厚み
// 水の中で白いのは気泡そのものだけ。気泡のない所の濁りは、気泡に散らされた光が水と砂の間を長く通って染まった色(AIR_TINT)で、明るさだけが変わる
// 速さはどれも表面の泡と同じ1つの場(tFoamK.zw: 砕けた前面では波の速さ、ほかは水の速さ)を使い、波と一緒に動かす
// 1) AIR_SIM_FS: 気泡の小さな群れを1つずつ動かす 2) AIR_FS: 屈折した視線に沿って気泡の雲を積み上げる 3) AIR_VS/AIR_DRAW_FS: 群れを気泡の粒として重ねる
export const AIR_FN = /* glsl */`
vec3 smoothQ(vec3 q) { q = q * 48.0 - 0.5; vec3 i = floor(q), f = q - i; return (i + f * f * (3.0 - 2.0 * f) + 0.5) / 48.0; } // 立体模様の画素の角を見せない
vec3 tilt(vec3 q) { return mat3(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60) * q; }
// もやの塊の模様。向きを斜めにして波打たせ、くり返しの並びを見せない
vec3 cloudQ(vec3 q) { q.xz = mat2(0.82, 0.57, -0.57, 0.82) * q.xz + 0.045 * sin(q.zx * vec2(11.0, 13.7) + vec2(0.0, 2.0)) + 0.09 * sin(q.zx * vec2(4.3, 3.1) + 1.0); return vec3(q.x + 0.35 * q.y, q.y * 1.3 + 0.21 * q.x, q.z); }
// 水面から dz 下での濃さ[1/m]。大きい泡は水面近くに集まり、細かい泡は深くまで漂う
float airAt(vec3 A, float dz, float h) { float d = clamp(A.z, 0.006, max(h, 0.006)), z = dz / d, y = dz / max(h, 0.006); return (A.x * 1.45 * exp(-1.4 * z * z) + A.y * 1.25 * exp(-0.7 * z)) / d * smoothstep(1.25, 0.80, y); }
`;
const FLOW = /* glsl */`
vec4 eddy(vec2 p, vec2 uv) { vec4 fu = textureLod(tFlowUV, uv, 0.0); float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0)); return mix(textureLod(tEddy, (p - fu.xy) * 1.7, 0.0), textureLod(tEddy, (p - fu.zw) * 1.7 + vec2(0.37, 0.61), 0.0), k); }
`;
// P = (x, 底から水面までの割合, z, 残り 1→0), V = (速さ, 乱数)。深さは割合で持つので、波の上下や水の伸び縮みに付いていく。乱数が小さいほど細かい気泡で、ゆっくり浮いて長く残る
export const AIR_SIM_FS = COMMON + NOISE + /* glsl */`
layout(location=0) out vec4 outP; layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tSurf, tFoam, tFoamK, tFlowUV, tEddy; uniform float uDt, uTime; uniform int uFrame;
` + FLOW + /* glsl */`
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy); vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0); vec3 r = hash3(c + ivec2(uFrame * 7, 3), uFrame + 71), r2 = hash3(c + ivec2(9, uFrame * 5), uFrame + 97);
  if (P.w > 0.0) {
    vec2 uv = toUV(P.xz); float h = max(textureLod(tSurf, uv, 0.0).z, 0.0), hm = max(h, 0.004), T = textureLod(tFoam, uv, 0.0).x, s = V.w; vec2 u = textureLod(tFoamK, uv, 0.0).zw;
    vec4 e = eddy(P.xz, uv); vec2 w = u * mix(0.82, 1.0, smoothstep(0.0, 0.5, P.y)) + (0.02 + 0.12 * T) * (e.xy + 0.45 * e.zw); float sg = 0.04 + 0.24 * T;
    V.xz = mix(V.xz, w, 1.0 - exp(-uDt * 30.0)) + (r.xy - 0.5) * sg * 0.9;
    float up = mix(0.012, 0.17, s * s); V.y += (up - V.y) * (1.0 - exp(-uDt * 7.0)) + (r.z + r2.x + r2.y - 1.5) * sg * 0.75; // 浮く速さは大きい泡ほど速い
    P.xz += V.xz * uDt; P.y += V.y * uDt / hm; P.w -= uDt / mix(6.0, 1.3, s);
    float t1 = 1.0 - min(0.0025 / hm, 0.5); if (P.y > t1) { P.y = t1; V.y = min(V.y, 0.0); P.w -= uDt * mix(0.5, 4.0, s); } // 水面に着いた泡ははじけるか、表面の泡に加わる
    P.y = max(P.y, 0.002 / hm); if (h < 0.004 || abs(P.x) > 1.2 || P.x > 1.0) P.w = 0.0; P.z = mod(P.z + 1.0, 2.0) - 1.0;
  } else {
    vec2 uv = r.xy; float E = 0.0; for (int i = 0; i < 3 + uZero; i++) { vec2 v = fract(r.xy + vec2(0.7549, 0.5698) * float(i)); float F = textureLod(tFoam, v, 0.0).y * smoothstep(0.008, 0.03, textureLod(tSurf, v, 0.0).z); if (F > E) { E = F; uv = v; } }
    if (r.z < E * 0.45) { vec2 p = toWorld(uv), u = textureLod(tFoamK, uv, 0.0).zw; float h = max(textureLod(tSurf, uv, 0.0).z, 0.004), s = r2.x, d = min((0.012 + 0.17 * r2.y * r2.y) * (0.5 + 0.7 * E), h * 0.92); P = vec4(p.x, 1.0 - 0.3 * d / h, p.y, 1.0); V = vec4(u.x, -4.5 * d, u.y, min(s, 0.999)); } // 落ちてくる水に押し込まれて沈み始める
  }
  outP = P; outV = V;
}`;

export const AIR_FS = COMMON + SCENE_FN + AIR_FN + '\n#define CYCB 0.42\n' + /* glsl */`
out vec4 outColor; uniform sampler2D tPos, tLaceA; uniform highp sampler3D tNoise3; uniform float uPixel;
void main() {
  outColor = vec4(0.0); vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0); if (P.w < 0.5 || P.w > 1.46) return;
  vec2 uv = toUV(P.xz); vec4 s = textureLod(tSurf, uv, 0.0); float h = s.z; if (h < 0.0025) return; vec3 d = P.xyz - uCam; float D = length(d); d /= D; gPx = D * uPixel;
  vec3 R = refract(d, normalize(vec3(-s.x, 1.0, -s.y)), 0.7463); float L = min(h / max(-R.y, 0.30), 0.40); vec2 u1 = toUV(P.xz + R.xz * L); vec4 s1 = textureLod(tSurf, u1, 0.0); L = min(0.5 * (h + max(s1.z, 0.0)) / max(-R.y, 0.30), 0.40);
  vec3 A0 = textureLod(tLaceA, uv, 0.0).yzw, A1 = textureLod(tLaceA, u1, 0.0).yzw; if (max(A0.x + A0.y, A1.x + A1.y) < 0.02) return;
  vec4 fu = textureLod(tFlowUV, uv, 0.0); float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0)), od = textureLod(tSedN, uv, 0.0).w, l0 = max(log2(gPx * 5.0 * 48.0), 0.0), tau = 0.0, fin = smoothstep(0.0016, 0.0007, gPx); vec3 acc = vec3(0.0); const int N = 6;
  vec3 vs = vec3(textureLod(tFoamK, uv, 0.0).z, 0.05, textureLod(tFoamK, uv, 0.0).w) * CYCB; float p1 = fract(uTime / CYCB), p2 = fract(uTime / CYCB + 0.5), wk = smoothstep(0.15, 0.85, 1.0 - abs(2.0 * p1 - 1.0)); vec3 o1 = vs * (p1 - 0.5), o2 = vs * (p2 - 0.5), r1 = fract(vec3(0.31, 0.57, 0.83) * floor(uTime / CYCB)), r2 = fract(vec3(0.43, 0.71, 0.19) * floor(uTime / CYCB + 0.5)); // 粒の模様は短い周期で流れに乗せて湧き替える。長く運ぶと引き伸ばされて筋になる
  for (int i = 0; i < N + uZero2; i++) {
    float a = (float(i) + 0.5) / float(N), t = L * a * (0.45 + 0.55 * a), dt = L / float(N) * (0.45 + 1.1 * a); vec3 q = P.xyz + R * t, A = mix(A0, A1, a); float hh = mix(h, s1.z, a), dz = max(mix(s.w, s1.w, a) - q.y, 0.0); vec3 o = vec3(0.0, -uTime * 0.05, 0.0);
    vec2 n = mix(textureLod(tNoise3, cloudQ(q - vec3(fu.x, 0.0, fu.y)) * 5.0 + o, l0).rg, textureLod(tNoise3, cloudQ(q - vec3(fu.z, 0.0, fu.w)).zyx * 4.1 + o + 0.37, l0).rg, k); float m = 0.80 * n.x + 0.20 * n.y, am = sat(0.55 * (A.x + A.y)), c0 = mix(0.58, 0.0, sqrt(am)); // 薄れるにつれて、もやの塊がちぎれていく
    float gr = 0.0; if (fin > 0.01 && i < 3) { float l2 = max(log2(gPx * 33.0 * 48.0), 0.0); vec3 b3 = q + float(i) * 0.013; float ba = textureLod(tNoise3, smoothQ(tilt(b3 - o1) * 33.0 + r1), l2).g, bb = textureLod(tNoise3, smoothQ(tilt(b3 - o2) * 33.0 + r2), l2).g; gr = fin * smoothstep(0.46, 0.80, ba * wk + bb * (1.0 - wk) + 0.22 * wk * (1.0 - wk)); } // 近くでは、もやの中の気泡が1粒ずつ見える
    float g = (1.0 + 1.6 * gr) * airAt(A, dz, hh) * smoothstep(c0, c0 + 0.42, m) * (1.15 + 0.5 * (1.0 - am)) * dt; vec3 c = mix(AIR_TINT * exp(-uAbsorb * (0.02 + 1.8 * (dz + t))) * mix(1.12, 0.74, 1.0 - exp(-0.45 * (tau + g))) * (0.80 + 0.36 * m), AIR_WHITE * 0.80 * exp(-uAbsorb * (dz + t) * 1.6), gr); acc += c * g * exp(-tau); tau += g;
  }
  vec3 c = acc / max(1.0 - exp(-tau), 1e-4); if (uScene == 0) c = mix(c, vec3(0.545, 0.450, 0.322), 0.50 * (1.0 - exp(-0.35 * od)) * exp(-0.35 * tau)); else c *= 1.12; // 砂の混じった水では砂色を帯びる
  outColor = vec4(c, 1.0) * min(tau, 5.0);
}`;

// 群れを、水面で屈折して見える位置に置く
export const AIR_VS = COMMON + AIR_FN + BREAKER_FN + /* glsl */`uniform sampler2D tPos, tVel, tSurf, tLaceA, tSedN, tFoamTex; uniform mat4 uMVP; uniform vec3 uCam, uAbsorb; uniform float uPixel, uTime;` + BREAKER_SURF + /* glsl */`flat out vec4 vC; flat out vec4 vD;
#define CULL { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
void main() {
  int n = textureSize(tPos, 0).x; ivec2 c = ivec2(gl_VertexID % n, gl_VertexID / n); vec4 P = texelFetch(tPos, c, 0); float s = texelFetch(tVel, c, 0).w; vC = vec4(0.0); vD = vec4(0.0); if (P.w <= 0.0) CULL
  vec4 sf = textureLod(tSurf, toUV(P.xz), 0.0); float h = sf.z, zr = sat(P.y), dep = max(h, 0.0) * (1.0 - zr), d0 = dep; vec3 ci, cd = curlPos(P.xz, sf.w, ci) - vec3(P.x, sf.w, P.z); P.y = sf.w - dep; vec3 X = P.xyz; // cd = 巻き込む波による動き。水面近くの気泡ほど波と一緒に巻かれる
  bool sub = uCam.y < textureLod(tSurf, toUV(uCam.xz), 0.0).w && max(abs(uCam.x), abs(uCam.z)) < 1.0; if (h < 0.004) CULL
  if (!sub) for (int i = 0; i < 2; i++) { vec3 V = normalize(vec3(X.x, sf.w, X.z) - uCam), R = refract(V, normalize(vec3(-sf.x, 1.0, -sf.y)), 0.7463); vec2 o = R.xz * min(dep / max(-R.y, 0.35), 0.25); X = vec3(P.x - o.x, sf.w, P.z - o.y); sf = textureLod(tSurf, toUV(X.xz), 0.0); dep = max(sf.w - P.y, 0.0); X.y = sf.w; }
  X += cd * zr; if (abs(X.x) > 1.0 || abs(X.z) > 1.0) CULL vec4 a = uMVP * vec4(X, 1.0); if (a.w < 0.02) CULL float dist = length(uCam - X); if (sub && dist < 0.08) CULL
  float b = fract(s * 91.7), R = mix(0.0030, 0.0080, b * b) * (1.0 + 0.7 * (1.0 - P.w)) / (dist * uPixel), R1 = clamp(R, 1.0, 15.0); vec3 A = textureLod(tLaceA, toUV(P.xz), 0.0).yzw; float hid = exp(-0.55 * airAt(A, 0.5 * d0, h) * d0); // 手前の気泡に隠れる
  vC = vec4((uScene == 0 ? mix(AIR_WHITE, vec3(0.62, 0.53, 0.40), 0.40 * (1.0 - exp(-0.35 * textureLod(tSedN, toUV(P.xz), 0.0).w * sat(d0 / max(h, 0.004))))) : AIR_WHITE) * exp(-uAbsorb * d0 * 2.0) * mix(1.06, 0.80, sat(d0 / 0.10)) * (uScene == 0 ? 1.0 : 1.45), 0.85 * sq(R / R1) * hid * smoothstep(0.0, 0.25, P.w) * smoothstep(1.0, 0.97, P.w)); vD = vec4(dist, R1, s * 40.0, mix(0.00035, 0.00150, s * s) / (dist * uPixel)); gl_Position = a; gl_PointSize = 2.0 * R1 + 1.0;
}`;
export const AIR_DRAW_FS = COMMON + /* glsl */`flat in vec4 vC; flat in vec4 vD; uniform sampler2D tGPos; uniform vec3 uCam, uSun; out vec4 outColor;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0); if (g.w < 0.5 || (g.w > 1.46 && g.w < 8.0) || length(uCam - g.xyz) < vD.x - 0.012) discard;
  vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * (2.0 * vD.y + 1.0); float l = length(q) / vD.y; if (l > 1.0) discard; float near = smoothstep(1.4, 2.6, vD.y), soft = sq(1.0 - l * l), m = 0.0, sh = 1.0;
  if (near > 0.01) for (int i = 0; i < 8; i++) { // 近くでは、群れの中の気泡を1粒ずつ描く
    float f = float(i), a = 6.283 * fract(vD.z * (3.17 + f * 1.93)), k = mix(0.45, 1.25, fract(vD.z * (1.7 + f * 0.61))), r = max(vD.w * k, 0.6); vec2 o = vec2(cos(a), sin(a)) * (vD.y - r) * sqrt(fract(vD.z * (5.3 + f * 2.71))), e = (q - o) / r; float d = length(e), c = sat((1.0 - d) * r + 0.5) * min(1.0, sq(vD.w * k / 0.6) * 1.5 + 0.07); if (c > m) { m = c; sh = mix(1.0, 0.62 + 0.46 * smoothstep(0.40, 0.92, d) + 0.75 * smoothstep(0.42, 0.10, length(e - vec2(0.28, 0.42))), smoothstep(1.2, 2.6, r)); } } // 縁は銀色、光の点が1つ
  float w = mix(soft * 0.34, m * 1.9, near) * vC.w; if (w < 0.004) discard; outColor = vec4(vC.rgb * mix(1.0, sh, near) * w, w);
}`;
