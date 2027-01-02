import { WATER_FN } from '../turbidity.js';
import { COMMON, NOISE, AIR_FN, BEADS_FN, PLUME_FN } from './common.js';
import { SCENE_FN } from './render.js';
import { BREAKER_FN, BREAKER_SURF } from './breaker.js';

// 水中に取り込まれた空気。量は tLaceA の yzw に相乗りさせて水の流れで運ぶ(lace.js):
// y = 大きめの気泡(すぐ浮く)の濃さ, z = 細かい気泡(数秒残る)の濃さ, w = 雲の届く深さ[m]。濃さは真上から見た光学的な厚み
// 水の中で白いのは気泡そのものだけ。気泡のない所の濁りは、気泡に散らされた光が水と砂の間を長く通って染まった色(AIR_TINT)で、明るさだけが変わる
// 速さはどれも表面の泡と同じ1つの場(tFoamK.zw: 砕けた前面では波の速さ、ほかは水の速さ)を使い、波と一緒に動かす
// 1) AIR_SIM_FS: 気泡の小さな群れを1つずつ動かす 2) AIR_FS: 屈折した視線に沿って気泡の雲を積み上げる 3) AIR_VS/AIR_DRAW_FS: 群れを気泡の粒として重ねる
const FLOW = /* glsl */ `
vec4 eddy(vec2 p, vec2 uv) {
  vec4 fu = textureLod(tFlowUV, uv, 0.0);
  float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0));
  return mix(textureLod(tEddy, (p - fu.xy) * 1.7, 0.0), textureLod(tEddy, (p - fu.zw) * 1.7 + vec2(0.37, 0.61), 0.0), k);
}
`;
// 縦の動きは、砕けた波の下の渦(plume.js)に運ばせる。渦の芯は圧力が低く、水より軽い泡を引き寄せる
// 番号の若い列(左の4割)は、断面のガラスのすぐ内側だけに置く。断面はガラス越しに数cm奥まで見えるので、そこだけ粒を密にする
// P = (x, 底から水面までの割合, z, 残り 1→0), V = (速さ, 乱数)。深さは割合で持つので、波の上下や水の伸び縮みに付いていく。乱数が小さいほど細かい気泡で、ゆっくり浮いて長く残る
export const AIR_SIM_FS =
  COMMON +
  NOISE +
  /* glsl */ `
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tState, tFoam, tFoamK, tFlowUV, tEddy, tLaceA, tPlA, tPlB;
uniform float uDt, uTime;
uniform int uFrame;
` +
  AIR_FN +
  PLUME_FN +
  FLOW +
  /* glsl */ `
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  vec3 r = hash3(c + ivec2(uFrame * 7, 3), uFrame + 71), r2 = hash3(c + ivec2(9, uFrame * 5), uFrame + 97);
  float r3 = fract(r.x * 311.7 + r2.z * 97.3);
  bool wall = c.x * 5 < textureSize(tPos, 0).x * 2;
  if (P.w > 0.0) {
    vec2 uv = toUV(P.xz);
    float h = max(textureLod(tState, uv, 0.0).x, 0.0), hm = max(h, 0.004), T = textureLod(tFoam, uv, 0.0).x, s = V.w;
    vec2 u = textureLod(tFoamK, uv, 0.0).zw;
    vec4 e = eddy(P.xz, uv);
    vec2 w = u * mix(0.82, 1.0, smoothstep(0.0, 0.5, P.y)) + (0.02 + 0.12 * T) * (e.xy + 0.45 * e.zw);
    w.x -= 0.06 * (1.0 - P.y) * smoothstep(0.03, 0.10, h);
    vec4 pa = plume(tPlA, uv, P.y), pb = plume(tPlB, uv, P.y);
    vec3 pv = vec3(pa.zw, pb.x);
    if (pb.y > 0.02) {
      float e = 0.010;
      vec3 g = vec3(plume(tPlB, uv + vec2(e, 0.0) / DOM_SIZE, P.y).y - plume(tPlB, uv - vec2(e, 0.0) / DOM_SIZE, P.y).y,
          plume(tPlB, uv, P.y + e / hm).y - plume(tPlB, uv, P.y - e / hm).y, plume(tPlB, uv + vec2(0.0, e) / DOM_SIZE, P.y).y -
          plume(tPlB, uv - vec2(0.0, e) / DOM_SIZE, P.y).y);
      pv += 0.75 * (0.4 + 0.6 * s) * g / (1.0 + 2.0 * length(g));
    }
    w += pv.xz;
    float sg = 0.02 + 0.06 * T;
    V.xz = mix(V.xz, w, 1.0 - exp(-uDt * 30.0)) + (r.xy - 0.5) * sg * 0.9 * kickOf(uDt, 30.0);
    // 浮く速さは大きい泡ほど速い
    float dep = h * (1.0 - P.y), up = mix(0.004, 0.20, s * s);
    V.y += (up + pv.y - V.y) * (1.0 - exp(-uDt * 16.0)) + (r.z + r2.x + r2.y - 1.5) * sg * 0.75 * kickOf(uDt, 16.0);
    // かき混ぜの弱い所や深い所では、細かい泡しか残らない
    P.xz += V.xz * uDt;
    P.y += V.y * uDt / hm;
    P.w -= uDt / mix(9.0, 1.3, sqrt(s)) + uDt * 3.5 *
        smoothstep(0.0, 0.35, s - 0.20 - 0.85 * max(airBig(textureLod(tLaceA, uv, 0.0).yzw, dep, h),
        smoothstep(1.5, 22.0, pa.y)));

    // 水面に着いた泡ははじけるか、表面の泡に加わる
    float t1 = 1.0 - min(0.0025 / hm, 0.5);
    if (P.y > t1) {
      P.y = t1;
      V.y = min(V.y, 0.0);
      P.w -= uDt * mix(0.5, 4.0, s);
    }
    P.y = max(P.y, 0.002 / hm);
    if (h < 0.004 || abs(P.x) > 1.2 || P.x > 1.0) P.w = 0.0;
    P.z = mod(P.z + 1.0, 2.0) - 1.0;
    if (wall) {
      if (abs(P.z) < 0.88) P.w = 0.0;
      P.w -= uDt * (3.2 * smoothstep(16.0, 3.0, pa.x + pa.y) + 1.5 * smoothstep(0.03, 0.01, h));
    }
  } else {
    vec2 uv = r.xy;
    float E = 0.0;
    for (int i = 0; i < 3 + uZero; i++) {
      vec2 v = fract(r.xy + vec2(0.7549, 0.5698) * float(i));
      if (wall) v.y = fract(0.05 * (v.y - 0.5));
      float F = textureLod(tFoam, v, 0.0).y * smoothstep(0.008, 0.03, textureLod(tState, v, 0.0).x);
      if (F > E) {
        E = F;
        uv = v;
      }
    }
    // 落ちてくる水に押し込まれて沈み始める
    if (r.z < E * (wall ? 0.16 * smoothstep(0.01, 0.05, textureLod(tState, uv, 0.0).x) : 0.45) * STEPS) {
      vec2 p = toWorld(uv), u = textureLod(tFoamK, uv, 0.0).zw;
      float h = max(textureLod(tState, uv, 0.0).x, 0.004), s = pow(r2.x, wall ? 2.0 : 1.5), d =
          min((0.012 + 0.17 * r2.y * r2.y) * (0.5 + 0.7 * E) * mix(1.25, 0.55, s), h * 0.92);
      P = vec4(p.x, 1.0 - 0.3 * d / h, p.y, 1.0);
      V = vec4(u.x, -4.5 * d, u.y, min(s, 0.999));
    }
    // 波から離れて漂う微細な泡。断面では、渦に運ばれた濃さに比べて湧かせる
    else {
      uv = r2.xy;
      if (wall) uv.y = fract(0.05 * (uv.y - 0.5));
      vec3 A = textureLod(tLaceA, uv, 0.0).yzw;
      float h = textureLod(tState, uv, 0.0).x;
      bool pl = wall || r3 < 0.7;
      if (h > 0.012 && (pl || r2.z < 0.025 * min(A.y, 1.0) * STEPS)) {
        vec2 p = toWorld(uv), u = textureLod(tFoamK, uv, 0.0).zw;
        float y = 1.0 - min(-0.045 * log(max(1.0 - r.x, 1e-3)), h * 0.92) / h;
        if (pl) {
          y = r.x;
          vec2 pc = plume(tPlA, uv, y).xy;
          float cn = pc.x + pc.y;
          if (r2.z * 70.0 > STEPS * cn * cn / (cn + 25.0) * min(sq(h / 0.05), 2.0)) {
            outP = P;
            outV = V;
            return;
          }
        }
        P = vec4(p.x, y, p.y, 1.0);
        V = vec4(u.x, 0.0, u.y, (pl ? 0.62 * r.y * r.y + 0.04 : 0.30 * r.y));
      }
    }
  }
  outP = P;
  outV = V;
}`;

export const AIR_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  AIR_FN +
  BEADS_FN +
  PLUME_FN +
  '\n#define CYCB 0.42\n' +
  /* glsl */ `
out vec4 outColor;
uniform sampler2D tPos, tLaceA, tPlA;
uniform highp sampler3D tNoise3;
uniform float uPixel;
void main() {
  outColor = vec4(0.0);
  vec4 P = texelFetch(tPos, ivec2(gl_FragCoord.xy), 0);
  vec2 bf = beadFlow(toUV(P.xz));
  mat2 dP = mat2(dFdx(P.xz), dFdy(P.xz)), Gb = mat2(dFdx(bf), dFdy(bf));
  {
    float dd = determinant(dP);
    Gb = abs(dd) > 1e-12 ? Gb * inverse(dP) : mat2(0.0);
    Gb = mat2(clamp(Gb[0], -9.0, 9.0), clamp(Gb[1], -9.0, 9.0)) * CYCB;
  }
  /* 途中で抜ける前に傾きを取る */ if (P.w < 0.5 || P.w > 1.46) return;
  vec2 uv = toUV(P.xz);
  vec4 s = textureLod(tSurf, uv, 0.0);
  float h = s.z;
  if (h < 0.0025) return;
  vec3 d = P.xyz - uCam;
  float D = length(d);
  d /= D;
  gPx = D * uPixel;
  vec3 R = refract(d, normalize(vec3(-s.x, 1.0, -s.y)), 0.7463);
  float L = min(h / max(-R.y, 0.30), 0.40);
  vec2 u1 = toUV(P.xz + R.xz * L);
  vec4 s1 = textureLod(tSurf, u1, 0.0);
  L = min(0.5 * (h + max(s1.z, 0.0)) / max(-R.y, 0.30), 0.40);
  setWater(textureLod(tGround, uv, 0.0).zw);
  vec3 A0 = textureLod(tLaceA, uv, 0.0).yzw, A1 = textureLod(tLaceA, u1, 0.0).yzw;
  if (max(A0.x + A0.y, A1.x + A1.y) < 0.02) return;
  vec4 fu = textureLod(tFlowUV, uv, 0.0);
  float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0)), od = textureLod(tSedN, uv, 0.0).w, l0 =
      max(log2(gPx * 5.0 * 48.0), 0.0), tau = 0.0, fin = smoothstep(0.0034, 0.0012, gPx);
  vec3 acc = vec3(0.0);
  const int N = 6;
  // 粒の模様は短い周期で流れに乗せて湧き替える。長く運ぶと引き伸ばされて筋になる
  vec3 vs = vec3(bf.x, 0.05, bf.y) * CYCB;
  float p1 = fract(uTime / CYCB), p2 = fract(uTime / CYCB + 0.5), wk = smoothstep(0.15, 0.85, 1.0 - abs(2.0 * p1 - 1.0));
  vec3 o1 = vs * (p1 - 0.5), o2 = vs * (p2 - 0.5);
  mat2 M1 = unbend(Gb * (p1 - 0.5)), M2 = unbend(Gb * (p2 - 0.5));
  int c1 = int(mod(floor(uTime / CYCB), 64.0)) * 7, c2 = int(mod(floor(uTime / CYCB + 0.5), 64.0)) * 7 + 900;
  for (int i = 0; i < N + uZero2; i++) {
    float a = (float(i) + 0.5) / float(N), t = L * a * (0.45 + 0.55 * a), dt = L / float(N) * (0.45 + 1.1 * a);
    vec3 q = P.xyz + R * t, A = mix(A0, A1, a);
    float hh = mix(h, s1.z, a), dz = max(mix(s.w, s1.w, a) - q.y, 0.0);
    vec3 o = vec3(0.0, -uTime * 0.05, 0.0);
    // 薄れるにつれて、もやの塊がちぎれていく
    vec2 n = mix(textureLod(tNoise3, cloudQ(q - vec3(fu.x, 0.0, fu.y)) * 5.0 + o, l0).rg,
        textureLod(tNoise3, cloudQ(q - vec3(fu.z, 0.0, fu.w)).zyx * 4.1 + o + 0.37, l0).rg, k);
    float m = 0.80 * n.x + 0.20 * n.y, am = sat(0.55 * (A.x + A.y)), c0 = mix(0.58, 0.0, sqrt(am));
    vec2 pc = plume(tPlA, toUV(q.xz), 1.0 - dz / max(hh, 0.004)).xy;
    float cn = pc.x + pc.y;
    if (i < 4 && fin > 0.01) { // 気泡を1粒ずつ描く。微細な泡の層を手前に置き(もやに埋もれない)、大きい泡の層は、かき混ぜの強い浅い所にだけ現れる
      float big = max(airBig(A, dz, hh), smoothstep(2.0, 40.0, pc.y)), am2 = 1.0 - exp(-0.030 * cn - 0.25 * A.y * airThin(dz)),
          sz = i == 0 ? 0.0015 : i == 1 ? 0.0074 : i == 2 ? 0.0042 : 0.0021, pr = am2 * smoothstep(c0 - 0.10, c0 + 0.30, m) *
          (i == 0 ? 0.90 : i == 1 ? 0.62 * smoothstep(0.30, 0.85, big) : i == 2 ? 0.75 * smoothstep(0.08, 0.50, big) : 0.85 *
          mix(0.30, 1.0, smoothstep(0.0, 0.30, big)));
      if (pr > 0.01) {
        vec2 b1 = beads(q.xz - o1.xz, sz, c1 + i, pr, M1), b2 = beads(q.xz - o2.xz, sz, c2 + i, pr, M2);
        float x1 = b1.x * smoothstep(0.0, 0.4, wk), x2 = b2.x * smoothstep(1.0, 0.6, wk), x = 0.80 * fin * max(x1, x2) *
            exp(-wVeil * t);
        acc += AIR_WHITE * 0.92 * ((x1 > x2 ? b1.y : b2.y) + 0.42 * sqrt(am) /* 濁った水の中では四方から照らされ、内側も暗くならない */) *
            exp(-wAbs * (dz + t) * 1.6) * x * exp(-tau);
        tau -= log(1.0 - x);
      }
    }
    float g = (0.95 * cn * (0.45 + 0.85 * m) + 0.22 * airAt(A, dz, hh) * smoothstep(c0, c0 + 0.42, m)) * dt * exp(-wVeil * t);
    vec3 c = mix(AIR_TINT, 0.5 * wSca + 0.5 * AIR_TINT * wSca / max(wSca.r, max(wSca.g, wSca.b)), wF) *
        exp(-uAbsorb * (0.02 + 1.8 * (dz + t))) * mix(1.04, 0.72, 1.0 - exp(-0.45 * (tau + g))) * (0.80 + 0.36 * m);
    acc += c * g * exp(-tau);
    tau += g;
  }
  // 砂の混じった水では砂色を帯びる
  vec3 c = acc / max(1.0 - exp(-tau), 1e-4);
  if (uScene == 0) c = mix(c, vec3(0.545, 0.450, 0.322), 0.50 * (1.0 - exp(-0.35 * od)) * exp(-0.35 * tau));
  else c *= 1.12;
  outColor = vec4(c, 1.0) * min(tau, 5.0);
}`;

// 群れを、水面で屈折して見える位置に置く
const airVS = (under) =>
  COMMON +
  AIR_FN +
  BREAKER_FN +
  /* glsl */ `
uniform sampler2D tPos, tVel, tSurf, tLaceA, tSedN, tFoamTex, tGround;
uniform mat4 uMVP;
uniform vec3 uCam, uAbsorb, uScatter;
uniform float uPixel, uTime;` +
  WATER_FN +
  BREAKER_SURF +
  /* glsl */ `
flat out vec4 vC;
flat out vec4 vD;
#define CULL { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
void main() {
  int n = textureSize(tPos, 0).x;
  ivec2 c = ivec2(gl_VertexID % n, gl_VertexID / n);
  vec4 P = texelFetch(tPos, c, 0);
  float s = texelFetch(tVel, c, 0).w;
  vC = vec4(0.0);
  vD = vec4(0.0);
  if (P.w <= 0.0 || c.x * 5 < n * 2) CULL
  // cd = 巻き込む波による動き。水面近くの気泡ほど波と一緒に巻かれる
  vec4 sf = textureLod(tSurf, toUV(P.xz), 0.0);
  float h = sf.z, zr = sat(P.y), dep = max(h, 0.0) * (1.0 - zr), d0 = dep;
  setWater(textureLod(tGround, toUV(P.xz), 0.0).zw);
  vec3 ci, cd = curlPos(P.xz, sf.w, ci) - vec3(P.x, sf.w, P.z);
  P.y = sf.w - dep;
  vec3 X = P.xyz;
  bool sub = uCam.y < textureLod(tSurf, toUV(uCam.xz), 0.0).w && max(abs(uCam.x), abs(uCam.z)) < 1.0;
  if (h < 0.004 || sub !=` +
  under +
  /* glsl */ `
  ) CULL
  if (!sub) for (int i = 0; i < 2; i++) {
    vec3 V = normalize(vec3(X.x, sf.w, X.z) - uCam), R = refract(V, normalize(vec3(-sf.x, 1.0, -sf.y)), 0.7463);
    vec2 o = R.xz * min(dep / max(-R.y, 0.35), 0.25);
    X = vec3(P.x - o.x, sf.w, P.z - o.y);
    sf = textureLod(tSurf, toUV(X.xz), 0.0);
    dep = max(sf.w - P.y, 0.0);
    X.y = sf.w;
  }
  X += cd * zr;
  if (abs(X.x) > 1.0 || abs(X.z) > 1.0) CULL
  vec4 a = uMVP * vec4(X, 1.0);
  if (a.w < 0.02) CULL
  float dist = length(uCam - X);
  if (sub && dist < 0.08) CULL
  // 手前の気泡に隠れる
  float b = fract(s * 91.7), R = mix(0.0030, 0.0080, b * b) * (1.0 + 0.7 * (1.0 - P.w)) * mix(1.35, 0.90, sqrt(s)) /
      (dist * uPixel), R1 = clamp(R, 1.0, 15.0);
  vec3 A = textureLod(tLaceA, toUV(P.xz), 0.0).yzw;
  float hid = sub ? 1.0 : exp(-0.55 * airAt(A, 0.5 * d0, h) * d0 - wVeil * d0);
  // 濁りに隠れて見えない群れは描かない
  vC = vec4((uScene == 0 ?
      mix(AIR_WHITE, vec3(0.62, 0.53, 0.40), 0.40 *
      (1.0 - exp(-0.35 * textureLod(tSedN, toUV(P.xz), 0.0).w * sat(d0 / max(h, 0.004))))) : AIR_WHITE) * exp(-wAbs * d0 * 2.0) *
      mix(1.06, 0.80, sat(d0 / 0.10)) * (uScene == 0 ? 1.0 : 1.45), 0.85 * min(sq(R / R1), 1.0) * hid * airThin(d0) *
      smoothstep(0.0, 0.25, P.w) * smoothstep(1.0, 0.97, P.w));
  vD = vec4(dist, R1, s * 40.0 + 1.0, mix(0.00012, 0.00230, s * s) / (dist * uPixel));
  if (vC.w < 0.03) CULL
  gl_Position = a;
  gl_PointSize = 2.0 * R1 + 1.0;
}`;
export const AIR_VS = airVS('false'),
  AIR_SUB_VS = airVS('true');
// 断面のガラス越しに見える群れ。奥行きは水の屈折で 3/4 に縮んで見える。奥の粒ほど、手前の気泡と濁りに隠れる
export const AIR_WALL_VS =
  COMMON +
  PLUME_FN +
  /* glsl */ `
uniform sampler2D tPos, tVel, tSurf, tPlA, tSedN, tGround;
uniform mat4 uMVP;
uniform vec3 uCam, uAbsorb, uScatter;
uniform float uPixel;
uniform int uScene;` +
  WATER_FN +
  /* glsl */ `
flat out vec4 vC;
flat out vec4 vD;
flat out float vB;
#define CULL { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
void main() {
  int n = textureSize(tPos, 0).x;
  ivec2 c = ivec2(gl_VertexID % n, gl_VertexID / n);
  vec4 P = texelFetch(tPos, c, 0);
  float s = texelFetch(tVel, c, 0).w;
  vC = vec4(0.0);
  vD = vec4(0.0);
  vB = 0.0;
  if (P.w <= 0.0) CULL
  bool zw = abs(uCam.z) > 1.0;
  float sg = sign(uCam.z), dw = zw ? 1.0 - sg * P.z : P.x + 1.0;
  if (dw < 0.0 || dw > 0.12 || (zw && abs(P.x) > 1.0)) CULL
  vec2 uv = toUV(P.xz);
  vec4 sf = textureLod(tSurf, uv, 0.0);
  float h = sf.z, zr = sat(P.y), d0 = max(h, 0.0) * (1.0 - zr);
  if (h < 0.004) CULL
  vec3 X = vec3(P.x, sf.w - d0, P.z);
  if (zw) X.z = sg * (1.0 - 0.75 * dw);
  else X.x = -1.0 + 0.75 * dw;
  vB = sf.w - h;
  vec4 a = uMVP * vec4(X, 1.0);
  if (a.w < 0.02) CULL
  float dist = length(uCam - X), b = fract(s * 91.7), R = mix(0.0026, 0.0066, b * b) * (1.0 + 0.7 * (1.0 - P.w)) *
      mix(1.35, 0.90, sqrt(s)) / (dist * uPixel), R1 = clamp(R, 1.0, 22.0);
  vec2 pc = plume(tPlA, uv, zr).xy;
  setWater(textureLod(tGround, uv, 0.0).zw);
  float hid = exp(-dw * (5.0 + wVeil + 0.30 * (pc.x + pc.y) + min(0.10 * textureLod(tSedN, uv, 0.0).w / max(h, 0.02), 16.0)));
  vC = vec4((uScene == 0 ? AIR_WHITE : AIR_WHITE * 1.18) * exp(-wAbs * (d0 * 1.3 + dw)) * mix(1.06, 0.84, sat(d0 / 0.10)), 0.95 *
      min(sq(R / R1), 1.0) * hid * smoothstep(0.0, 0.25, P.w) * smoothstep(1.0, 0.97, P.w));
  vD = vec4(dist, R1, s * 40.0 + 1.0, mix(0.00012, 0.00230, s * s) / (dist * uPixel));
  if (vC.w < 0.03) CULL
  gl_Position = a;
  gl_PointSize = 2.0 * R1 + 1.0;
}`;
// 群れ1つを気泡の粒として描く。w = 覆う割合, sh = 粒の中の明暗
// FINE = 1画素より小さい気泡の見え方。水中と断面では、光を強く散らす細かい泡も粒として残す
const AIR_BODY = /* glsl */ `
vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * (2.0 * vD.y + 1.0);
float l = length(q) / vD.y;
if (l > 1.0) discard;
float near = smoothstep(1.4, 2.6, vD.y), soft = sq(1.0 - l * l), m = 0.0, sh = 1.0;
if (near > 0.01) { // 近くでは、群れの中の気泡を1粒ずつ描く。大きい1粒のまわりに、大きさのまちまちな泡と、霧のような微細な泡
  // 縁は銀色、光の点が1つ
  if (vD.w > 0.9) for (int i = 0; i < 4; i++) {
    float f = float(i), a = 6.283 * fract(vD.z * (3.17 + f * 1.93)), z = fract(vD.z * (1.7 + f * 0.61)), k = i == 0 ? 1.0 :
        mix(0.16, 0.85, z * z), r = max(vD.w * k, 0.6);
    vec2 o = vec2(cos(a), sin(a)) * max(vD.y - r, 0.0) * sqrt(fract(vD.z * (5.3 + f * 2.71))), e = (q - o) / r;
    float d = length(e), c = sat((1.0 - d) * r + 0.5) * min(1.0, sq(vD.w * k / 0.6) * 1.5 + 0.07);
    if (c > m) {
      m = c;
      sh = mix(1.0, 0.58 + 0.50 * smoothstep(0.40, 0.92, d) + 0.80 * smoothstep(0.42, 0.10, length(e - vec2(0.28, 0.42))),
          smoothstep(1.2, 2.6, r));
    }
  }
  float cs = max(vD.y * 0.30, 2.2), an = vD.z * 1.7;
  vec2 g = mat2(cos(an), sin(an), -sin(an), cos(an)) * q / cs + 9.0;
  vec2 id = floor(g), h = fract(sin(id * mat2(127.1, 311.7, 269.5, 183.3) + vD.z) * 4375.85);
  float hz = fract((h.x + h.y) * 7.13 + vD.z), hr = fract(hz * 17.3), rt = vD.w * mix(0.25, 0.80, hr * hr), r = max(rt, 0.6), d =
      length((fract(g) - 0.5 - (h - 0.5) * 0.6) * cs), c = sat(r - d + 0.5) * min(1.0, sq(rt / 0.6) + FINE) *
      step(hz * 0.95 + 0.05, 0.85 *
      sq(1.0 - sat(length((id + 0.5 + (h - 0.5) * 0.6 - 9.0) * cs * vec2(1.0, 1.0 + 0.8 * fract(vD.z * 2.3))) /
      vD.y))) /* 外ほどまばらにして、群れの丸い輪郭を見せない */;
  if (c > m) {
    m = c;
    sh = 1.0;
  }
}
float w = mix(soft * mix(0.14, 0.34, vD.w / max(vD.y, 1e-3) * 5.0 > 1.0 ? 1.0 : vD.w / max(vD.y, 1e-3) * 5.0), m * 1.9, near) *
    vC.w;
`;
export const AIR_DRAW_FS =
  COMMON +
  '\n#define FINE 0.12\n' +
  /* glsl */ `
flat in vec4 vC;
flat in vec4 vD;
uniform sampler2D tGPos;
uniform vec3 uCam, uSun;
out vec4 outColor;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  if (g.w < 0.5 || (g.w > 1.46 && g.w < 8.0) || length(uCam - g.xyz) < vD.x - 0.012) discard;
` +
  AIR_BODY +
  /* glsl */ `  if (w < 0.004) discard; outColor = vec4(vC.rgb * mix(1.0, sh, near) * w, w);
}`;
export const AIR_WALL_FS =
  COMMON +
  '\n#define FINE 0.26\n' +
  /* glsl */ `flat in vec4 vC; flat in vec4 vD; flat in float vB; uniform sampler2D tGPos; out vec4 outColor;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0); if (g.w < 1.5 || g.w > 6.5 || g.y < vB) discard;
` +
  AIR_BODY +
  /* glsl */ `  if (w < 0.004) discard; outColor = vec4(vC.rgb * mix(1.0, sh, near) * w, w);
}`;
// カメラが水の中にあるとき。水中の絵の上に、途中の濁り(tUB)を通した明るさで重ねる
export const AIR_SUB_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  '\n#define FINE 0.58\n' +
  /* glsl */ `flat in vec4 vC; flat in vec4 vD; uniform sampler2D tGPos, tUA, tUB; out vec4 outColor;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0); if (g.w < 8.0 || length(uCam - g.xyz) < vD.x) discard;
` +
  AIR_BODY +
  /* glsl */ `
  if (w < 0.004) discard;
  vec2 hu = gl_FragCoord.xy / vec2(textureSize(tGPos, 0));
  vec4 A = textureLod(tUA, hu, 0.0);
  w *= dot(pow(max(textureLod(tUB, hu, 0.0).rgb, 1e-3), vec3(clamp(vD.x / max(A.w, 0.05), 0.0, 1.0) * 0.4)), vec3(0.34)) *
      smoothstep(0.08, 0.16, vD.x);
  outColor = vec4(vC.rgb * (irradiance(vec3(0.0, 1.0, 0.0)) + uSunColor * 0.32) * 1.18 * mix(1.0, sh, near) * w, w);
}`;
