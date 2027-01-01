import { COMMON, NOISE, POP_FN } from './common.js';

// 引き波のあとに残るレース状の泡。網の切れ端(直径 20〜34cm)を1枚ずつ水の流れに乗せて動かし、量に応じて穴を広げ、壁を細らせる。
// 寿命も模様も1枚ごとに違い、重なりの薄い所にだけ足すので、面全体の模様が同時に張り替わることはない。
// 1) LACE_SIM_FS: 泡の量と水中の空気を流れで運ぶ 2) PATCH_SIM_FS: 切れ端を動かす 3) PATCH_VS + PATCH_DENS_FS: 重なり具合を測る
// 4) PATCH_PICK_FS: 粗い格子で、場所ごとに上位3枚を選ぶ 5) LACE_MAP_FS: 上位2枚の網だけを泡の地図へ描く(3枚目との差で重みを付けるので、入れ替わっても継ぎ目が出ない)
export const LACE_SIM_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outA;
uniform sampler2D tLaceA, tFoamK, tVol, tState, tBedN, tFoam;
uniform float uDt, uTime;
uniform int uScene;
void main() {
  vec2 us = texture(tFoamK, vUv).zw, back = vUv - uDt * us / DOM_SIZE;
  float h = texture(tState, vUv).x;
  float dry = 1.0 - smoothstep(1.5e-4, 1.5e-3, h), st = uScene == 1 ?
      smoothstep(0.6, 1.4, length(textureLod(tBedN, vUv, 3.0).xy)) * smoothstep(0.05, 0.02, h) : 0.0;
  // 岩: 浅い所では残らず、静かな水たまりでは長く残る
  float fl = 1.0, keep = 0.0;
  if (uScene == 1) {
    vec2 q = texture(tFoam, vUv).zw;
    fl = q.x;
    st *= 1.0 - q.y;
    keep = q.x * q.y * smoothstep(0.60, 0.22, length(us));
  }
  // 水たまりでは、厚い泡がつぶれたあとも水面に広がって残る
  float A = texture(tLaceA, back).x;
  A = max(A * exp(-uDt * (0.21 * (1.0 - 0.85 * keep) + 0.40 * dry + 5.0 * st + 7.0 * (1.0 - fl))) - 0.014 * (1.0 - 0.9 * keep) *
      uDt, 0.0);
  {
    float w = texture(tVol, vUv).x;
    A = max(A, max(0.62 * smoothstep(0.0015, 0.0080, w), 0.66 * keep * smoothstep(0.0006, 0.0040, w)));
  }
  // 水中に取り込まれた空気: 表面の泡ではなく、表面の泡や波の前面と同じ速さで運ぶ。大きい泡は1秒ほどで浮き、細かい泡は何秒も漂って次の波に重なる
  vec4 s = texture(tState, vUv), F = texture(tFoam, vUv);
  vec2 bw = back + vec2(uDt * 0.035 * smoothstep(0.03, 0.10, h), 0.0) / DOM_SIZE, bd = vec2(0.016) / DOM_SIZE;
  vec3 B = texture(tLaceA, bw).yzw, Bn = 0.25 *
      (texture(tLaceA, bw + vec2(bd.x, 0.0)).yzw + texture(tLaceA, bw - vec2(bd.x, 0.0)).yzw +
      texture(tLaceA, bw + vec2(0.0, bd.y)).yzw + texture(tLaceA, bw - vec2(0.0, bd.y)).yzw);
  // 細かい泡は水の乱れと、底近くを沖へ戻る流れ(秒速3.5cm)で沖へも広がる。拡散係数は約0.003 m²/s
  B.yz = mix(B.yz, Bn.yz, min(uDt * 45.0, 0.8) * smoothstep(0.03, 0.10, h));
  B.xy *= clamp(h / max(texture(tState, bw).x, 1e-3), 0.9, 1.10);
  // 何歩かまとめて進めると、運ぶときのぼやけが減って濃い所が鋭く残り、入る空気が増える。1歩ずつのときの量にそろえる(tools/stats.mjs)
  float in_ = F.y * F.y * smoothstep(0.004, 0.022, h) / (1.0 + (uScene == 1 ? 0.18 : 0.045) * (uDt * 60.0 - 1.0)), room =
      smoothstep(0.0, uScene == 0 ? 0.036 : 0.055, h);
  B.x = B.x * exp(-uDt / (0.30 + 9.0 * min(h, 0.09))) + 9.0 * uDt * in_ * max((uScene == 0 ? 4.6 : 3.4) * room - B.x, 0.0);
  B.y = B.y * exp(-uDt * 0.10 * smoothstep(0.05, 0.15, h) - uDt / (1.6 + (uScene == 0 ? 170.0 : 85.0) * min(h, 0.06) *
      (0.7 + 0.6 * F.x))) + (uScene == 0 ? 4.0 : 2.2) * uDt * in_ *
      max((uScene == 0 ? 3.4 : 2.5) * room * smoothstep(0.03, 0.55, F.y) - B.y, 0.0);
  float dp = min(h, 0.015 + 0.16 * F.x * sqrt(in_));
  B.z = max(B.z - uDt * 0.012, min(h, 0.02));
  B.z += max(dp - B.z, 0.0) * (1.0 - exp(-uDt * 7.0));
  B.z = min(B.z, max(h, 0.004));
  if (h < 1e-3 || toWorld(vUv).x < -1.2) B = vec3(0.0);
  outA = vec4(A, clamp(B, 0.0, 6.0));
}`;

const RAFT_FN = /* glsl */ `
// まだら: 穴は場所ごとに違う時期に開き、かたまりが島にちぎれて消える(壁だけが網の形で残らない)。dry = 砂の上に取り残された度合い
// ここでは大まかな濃さだけを描く。気泡の一粒ずつは地図の1マス(約1.6mm)では潰れるので、SHADE_FS が濃さに応じた数だけ描く
vec2 laceRaft(vec2 q, float t, float dry, float lod) {
  vec4 a = textureLod(tFoamTex, q * 1.15, lod + 0.8), b = textureLod(tFoamTex, q.yx * 2.5 + 0.37, lod + 1.6);
  float n = 0.62 * textureLod(tFoamTex, q * 0.9 + 0.13, 2.0).w + 0.38 * textureLod(tFoamTex, q.yx * 2.9 + 0.71, lod + 1.8).w;
  float tl = mix(-0.40, 1.20, t) + 1.7 * (n - 0.5), e = b.w - 0.5; // tl = その場所の泡の残り。低い所は壁も残さず消える
  float c = smoothstep(tl + 0.20, tl - 0.14, a.x * 0.9 + 0.35 * e) *
      (1.0 - 0.9 * smoothstep(tl + 0.10, tl + 0.45, b.x * (0.45 + 1.1 * b.w) + 0.5 * (a.w - 0.5)) *
      smoothstep(0.50, 0.68, a.w)) * smoothstep(0.0, 0.36, tl + 0.6 * e);
  // 島のまわりに散る粒
  c = max(c, 0.36 * smoothstep(-0.50, 0.10, tl + 1.2 * e) * smoothstep(0.40, 0.62, a.w + 0.4 * e) * smoothstep(0.03, 0.12, t));
  // 砂の上: 気泡が割れて数が減る
  c *= 1.0 - 0.86 * dry * smoothstep(0.62, 0.16, t + 0.7 * (n - 0.5) + 0.5 * e);
  return vec2(c, c * (0.30 + 0.40 * b.w));
}
`;
const NET_FN = /* glsl */ `
vec2 laceNet(vec2 q, float t, float lod) {
  vec4 a = textureLod(tFoamTex, q * 1.15, lod), b = textureLod(tFoamTex, q.yx * 2.5 + 0.37, lod + 1.1);
  float tb = mix(0.02, 0.98, t), ts = mix(0.05, 0.95, t * t * 0.7 + 0.3 * t), tf = mix(0.30, 1.05, t);
  float bub = textureLod(tFoamTex, q * 3.3, max(lod, 0.6)).z, c = smoothstep(tb + 0.07, tb - 0.05, a.x) *
      (1.0 - smoothstep(ts, ts + 0.14, b.x)) * (1.0 - 0.75 * smoothstep(tf, tf + 0.2, b.y)); // bub = 壁を作る細かな気泡
  c = smoothstep(0.30, 0.62, c + 0.32 * (bub - 0.42)) * step(0.02, c);
  return vec2(c, c * (0.18 + 0.62 * bub));
}
`;
// 取り残された泡: 水に乗った泡(tLive)を写し続け、水が引いた所では写すのをやめて地面に留める。留めた泡は動かず、薄くもならず、数mmの泡ごとに弾けて消える。a = 取り残された度合い
// 減り方: 前半は緩やかで、後半に一気に減る。1割ほどの場所は倍の時間残る。そのために、取り残された瞬間の量と、寿命のどこまで来たか(outAge)を覚えておく
export const STAY_FS =
  COMMON +
  NOISE +
  /* glsl */ `
#define STAY_T 1.8 // 大半が消えるまで[秒]
in vec2 vUv;
layout(location=0) out vec4 outColor;
layout(location=1) out vec4 outAge;
uniform sampler2D tLive, tStay, tAge, tState, tFoamTex, tBedN, tGround;
uniform float uDt, uNet;
uniform int uFrame, uScene;` +
  RAFT_FN +
  NET_FN +
  /* glsl */ `
` +
  POP_FN +
  /* glsl */ `
// 弾けた泡から飛び散る点
float specks(vec2 p, float u, float life) {
  vec2 q = p / POP_C;
  ivec2 c = ivec2(floor(q));
  vec2 f = q - vec2(c);
  float m = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 o = ivec2(i, j);
    vec3 h = hash3(c + o, 23);
    if (h.y < 0.45) continue;
    float e = (u - popAt(c + o, h.z)) * life / 0.16;
    if (e <= 0.0 || e >= 1.0) continue;
    float a = 6.2832 * fract(h.x * 7.13 + h.y * 3.7);
    vec2 v = vec2(o) + 0.5 + (h.xy - 0.5) * 0.8 - f + vec2(cos(a), sin(a)) * (0.35 + 0.65 * sqrt(e));
    m = max(m, smoothstep(0.42, 0.18, length(v)) * (1.0 - e * e));
  }
  return m;
}
void main() {
  vec4 s = texture(tState, vUv), N = texelFetch(tLive, ivec2(gl_FragCoord.xy), 0), S =
      texelFetch(tStay, ivec2(gl_FragCoord.xy), 0);
  float k = stickOf(s.x, s.yz / max(s.x, 5e-4));
  if (k <= 0.0 || S.g + N.g < 0.004) {
    outColor = vec4(N.rgb, k);
    outAge = vec4(N.g, 0.0, 0.0, 1.0);
    return;
  }
  // 動く泡を後退する水際で1列ずつ写すと、模様が沖の向きへ引き伸ばされる。写すのは大まかな量だけにし、模様は地面に固定したものから作る
  vec2 p = toWorld(vUv);
  if (k < 1.0) { // 完全に取り残された所では、今の泡は混ざらないので作らない
    float lo = textureLod(tLive, vUv, 3.6).g;
    float t = min(lo * 0.92, 0.85);
    vec2 c = uNet > 0.5 ? laceNet(p + 7.3, t, 0.7) : laceRaft(p + 7.3, t, 0.0, 0.7);
    c *= smoothstep(0.02, 0.25, lo);
    N.rgb = mix(N.rgb, vec3(c.y, c.x, c.x * 0.3), smoothstep(0.0, 0.5, k));
  }
  float n = 0.45 * textureLod(tFoamTex, p * 0.8 + 0.3, 3.0).w + 0.55 * textureLod(tFoamTex, p.yx * 2.7 + 0.1, 2.0).w, n2 = 0.5 *
      textureLod(tFoamTex, p * 1.3 + 0.7, 2.5).w + 0.5 * textureLod(tFoamTex, p.yx * 3.1 + 0.4, 2.0).w;
  // 下の面による違い。斜面: 約30度から残りにくくなり、約48度より急なら水と一緒に流れ落ちる(段や割れ目の底は緩いので残る)
  float bl = log2(float(textureSize(tBedN, 0).y) / 256.0);
  vec4 B = textureLod(tBedN, vUv, bl);
  float cling = 1.0 - smoothstep(0.58, 1.10, length(B.xy));
  // 砂: 泡の膜の水を吸う。水で満ちた砂では変わらず、乾いた砂ほど早く弾ける
  float sub = uScene == 0 ? mix(0.50, 1.05, smoothstep(0.70, 0.98, textureLod(tGround, vUv, 0.0).x)) : 1.0;
  float life = STAY_T * mix(0.80, 1.02, smoothstep(0.30, 0.70, n)) * (1.0 + smoothstep(0.655, 0.69, n2)) * sub;
  life = uScene == 1 ? 0.25 : mix(0.28, life, cling * cling);
  /* 岩には定着しない: 水が引いたらすぐ弾ける */ // 寿命は場所ごとに少し違い、1割ほどは倍
  // 水に浸かっている間は今の泡に合わせ続け、時計も進めない
  float w = sq(1.0 - k);
  vec2 A = texelFetch(tAge, ivec2(gl_FragCoord.xy), 0).xy;
  A = vec2(mix(A.x, N.g * mix(0.25, 1.0, cling), w), A.y * (1.0 - w) + uDt * k / life);
  // しぶきの点が飛ぶ
  vec4 c;
  bool gone = A.y > 1.15, on = A.x > 0.02 && w < 0.99 && !gone;
  float al = on ? popCell(p, A.y, life, c) : gone ? 0.0 : 1.0, g = A.x * al, hue = S.g > 0.0 ? S.r / S.g : 0.0;
  vec3 D = S.g > 0.02 ? vec3(hue * g, g, S.b / S.g * g) : vec3(g * 0.6, g, g * 0.3);
  if (on) D = max(D, vec3(0.7, 0.85, 0.25) * specks(p, A.y, life) * smoothstep(0.15, 0.5, A.x));
  outColor = vec4(mix(D, N.rgb, w), k);
  outColor.b = mix(outColor.b, min(A.y, 1.0), smoothstep(0.1, 0.5, k));
  /* 取り残された所の b は、寿命のどこまで来たか */ outAge = vec4(A, 0.0, 1.0);
}`;

// P = (x, z, 向き, 残り 1→0), V = (乱数, 半径, 経過[秒], 現れるのにかける時間[秒])
export const PATCH_SIM_FS =
  COMMON +
  NOISE +
  /* glsl */ `
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tLaceA, tFoamK, tVol, tDens;
uniform float uDt;
uniform int uFrame;
vec2 U(vec2 p) { return textureLod(tFoamK, toUV(p), 0.0).zw; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  vec3 r = hash3(c + ivec2(uFrame * 7, 5), uFrame + 31), r2 = hash3(c + ivec2(3, uFrame * 5), uFrame + 57);
  if (P.w > 0.0) {
    vec2 p = P.xy;
    float R = V.y * 0.5, A = textureLod(tLaceA, toUV(p), 0.0).x, d = textureLod(tDens, toUV(p), 0.0).x;
    vec2 a = U(p + vec2(R, 0.0)), b = U(p - vec2(R, 0.0)), e = U(p + vec2(0.0, R)), g = U(p - vec2(0.0, R));
    P.xy += (0.5 * U(p) + 0.125 * (a + b + e + g)) * uDt;
    P.z += clamp(((a.y - b.y) - (e.x - g.x)) / (4.0 * R), -2.0, 2.0) * uDt;
    V.z += uDt;
    // 重なりすぎた所と、泡の消えた所では早く退く
    P.w -= uDt * (1.0 / mix(6.0, 14.0, V.x) + 0.15 * smoothstep(2.0, 4.0, d) + 1.2 * smoothstep(0.06, 0.02, A));
    if (abs(P.x) > 1.4) P.w = 0.0;
    P.y = mod(P.y + 1.0, 2.0) - 1.0;
  } else if (r.z < uDt * 4.0) {
    float S = 0.0;
    vec2 uv = r.xy;
    for (int i = 0; i < 6 + uZero; i++) {
      vec2 v = fract(r.xy + vec2(0.7549, 0.5698) * float(i));
      float q = textureLod(tLaceA, v, 0.0).x * smoothstep(1.20, 0.40, textureLod(tDens, v, 0.0).x);
      if (q > S) {
        S = q;
        uv = v;
      }
    }
    // 厚い泡の下では早く、開けた所ではゆっくり現れる
    if (S > 0.06) {
      P = vec4(toWorld(uv), r2.x * 6.283, 1.0);
      V = vec4(r2.y, mix(0.10, 0.17, r2.z), 0.0, mix(1.5, 0.25, smoothstep(0.002, 0.006, textureLod(tVol, uv, 0.0).x)));
    }
  }
  outP = P;
  outV = V;
}`;
export const PATCH_VS =
  COMMON +
  /* glsl */ `
uniform sampler2D tPos, tVel;
out vec2 vQ;
flat out vec4 vI;
void main() {
  int n = textureSize(tPos, 0).x, k = gl_VertexID / 6, m = k % (n * n), j = gl_VertexID % 6;
  ivec2 c = ivec2(m % n, m / n);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  vQ = vec2(j == 1 || j == 2 || j == 4 ? 1.0 : -1.0, j == 2 || j == 4 || j == 5 ? 1.0 : -1.0);
  vI = vec4(0.0);
  // 沿岸方向の端をまたぐ切れ端は、反対側にも描く
  if (k >= n * n) {
    if (abs(P.y) + V.y > 1.0) P.y -= 2.0 * sign(P.y);
    else P.w = 0.0;
  }
  if (P.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vI = vec4(smoothstep(0.0, V.w, V.z) * smoothstep(0.0, 0.35, P.w), float(k + 1), 0.25 + 0.75 * fract(V.x * 37.7), 0.0);
  gl_Position = vec4(toUV(P.xy + vQ * V.y) * 2.0 - 1.0, 0.0, 1.0);
}`;
export const PATCH_DENS_FS =
  COMMON +
  /* glsl */ `
in vec2 vQ;
flat in vec4 vI;
out vec4 outColor;
void main() {
  float d = dot(vQ, vQ);
  if (d > 1.0) discard;
  outColor = vec4(smoothstep(1.0, 0.25, d) * smoothstep(0.0, 0.5, vI.x));
}`;
// 占める強さ = (現れ具合 - 中心からの距離) × 1枚ごとに決まった優先度。優先度の差があるので、動いても上下が入れ替わりにくい。uK 枚目を選ぶときは、それより上位の切れ端を除く
export const PATCH_PICK_FS =
  COMMON +
  /* glsl */ `
in vec2 vQ;
flat in vec4 vI;
out vec4 outColor;
uniform sampler2D tP0, tP1;
uniform int uK;
void main() {
  float s = (vI.x - length(vQ)) * vI.z;
  if (s <= 0.0) discard;
  ivec2 c = ivec2(gl_FragCoord.xy);
  if (uK > 0 && abs(texelFetch(tP0, c, 0).x - vI.y) < 0.5) discard;
  if (uK > 1 && abs(texelFetch(tP1, c, 0).x - vI.y) < 0.5) discard;
  gl_FragDepth = 1.0 - s;
  outColor = vec4(vI.y, s, 0.0, 1.0);
}`;
// 網目。t = 泡の量(1 = 一面の泡, 0 = なし)。大きな穴の壁の中に、小さな穴が開く
export const LACE_MAP_FS =
  COMMON +
  /* glsl */ `in vec2 vUv; out vec4 outColor; uniform sampler2D tPos, tVel, tP0, tP1, tP2, tLaceA, tFoamTex, tVol, tState; uniform float uNet;
` +
  RAFT_FN +
  NET_FN +
  /* glsl */ `
vec4 patchAt(sampler2D t) { // (模様の座標, 縁までの近さ, 占める強さ)
  int n = textureSize(tPos, 0).x, k = int(texelFetch(t, ivec2(vUv * vec2(textureSize(t, 0))), 0).x + 0.5) - 1;
  if (k < 0) return vec4(0.0);
  int m = k % (n * n);
  ivec2 c = ivec2(m % n, m / n);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  if (k >= n * n) P.y -= 2.0 * sign(P.y);
  vec2 d = toWorld(vUv) - P.xy;
  float s = sin(P.z), g = cos(P.z);
  float w = smoothstep(0.0, V.w, V.z) * smoothstep(0.0, 0.35, P.w) - length(d) / V.y;
  return vec4(mat2(g, -s, s, g) * d + vec2(fract(V.x * 57.3), fract(V.x * 91.7)) * 5.0, w, w * (0.25 + 0.75 * fract(V.x * 37.7)));
}
void main() {
  outColor = vec4(0.0, 0.0, 0.0, 1.0);
  float A = textureLod(tLaceA, vUv, 0.0).x;
  if (A < 0.03) return;
  vec2 vo = textureLod(tVol, vUv, 0.0).xy;
  if (vo.x > 0.016) {
    outColor = vec4(0.62, 1.0, 0.5 * vo.y, 1.0);
    return;
  }
  /* 厚い泡の殻に隠れる所は網を計算しない */ vec4 a = patchAt(tP0);
  if (a.z <= 0.0) return;
  vec4 b = patchAt(tP1);
  float s3 = textureLod(tP2, vUv, 0.0).y, n = 0.42 * (textureLod(tFoamTex, toWorld(vUv) * 0.9, 4.5).w - 0.5);
  // 縁は濃さを下げて消すのでなく、壁を細らせてちぎる
  vec2 t = A * smoothstep(vec2(0.0), vec2(0.34), vec2(a.z, b.z) - n) * smoothstep(vec2(0.0), vec2(0.035), vec2(a.w, b.w) - s3) *
      smoothstep(vec2(0.0), vec2(0.05), vec2(a.z, b.z)), g = smoothstep(vec2(0.02), vec2(0.09), t), l = vec2(0.0);
  float dry = smoothstep(2.0e-3, 2.0e-4, textureLod(tState, vUv, 0.0).x);
  if (g.x > 0.0) l = (uNet > 0.5 ? laceNet(a.xy, t.x, 0.7) : laceRaft(a.xy, t.x, dry, 0.7)) * g.x;
  if (g.y > 0.0) l = max(l, (uNet > 0.5 ? laceNet(b.xy, t.y, 0.7) : laceRaft(b.xy, t.y, dry, 0.7)) * g.y);
  if (l.x < 0.01) return;
  outColor = vec4(l.y, l.x, l.x * 0.5 * vo.y, 1.0);
}`;
