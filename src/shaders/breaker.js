import { COMMON } from './common.js';

// 砕波。波の前面を沿岸方向の列ごとに追跡し、水面の断面そのものを前へ巻き込ませる。
// 崩れ波・巻き波・砕け寄せ波は P(飛び出しの強さ)、時間変化は e(0 = 崩れ始め, 1 = 着水)だけで連続的に変わる。
// tFrA = (前面の位置, 波頭の高さ, 前の谷の高さ, 速さ), tFrB = (e, P, 強さ, 段差 J)。横 = 追跡枠 2 本, 縦 = 沿岸方向
export const BREAKER_FN = /* glsl */ `
uniform sampler2D tFrA, tFrB;
#define CURL_BACK 1.7
#define CURL_LEN 4.3
#define WE 5.5
struct Front { float x, yc, yt, v, e, P, w, J; };
Front getFront(int slot, float z) {
  int n = textureSize(tFrA, 0).y;
  float t = (z + 1.0) * 0.5 * float(n) - 0.5;
  float f = fract(t);
  int i = int(floor(t));
  int a = (i + n) % n, b = (i + 1 + n) % n;
  vec4 A0 = texelFetch(tFrA, ivec2(slot, a), 0), A1 = texelFetch(tFrA, ivec2(slot, b), 0), B0 =
      texelFetch(tFrB, ivec2(slot, a), 0), B1 = texelFetch(tFrB, ivec2(slot, b), 0);
  if (A0.x > 1.5) {
    A0 = A1;
    B0 = vec4(B1.xy, 0.0, B1.w);
  }
  if (A1.x > 1.5) {
    A1 = A0;
    B1 = vec4(B0.xy, 0.0, B0.w);
  }
  vec4 A = mix(A0, A1, f), B = mix(B0, B1, f);
  return Front(A.x, A.y, A.z, A.w, B.x, B.y, B.z, B.w);
}
// 事前の流体計算から圧縮した表(src/wave-data.js)。q = 断面に沿った位置, e = 時間, P = 砕け方。どれも連続値で引く
uniform highp sampler3D tCurve, tJet; // tCurve = (x, y, 前面か, 先端か), tJet = (速度 x, y, 水の占める割合)
vec4 curve4(float q, float e, float P) {
  vec3 n = vec3(textureSize(tCurve, 0));
  return textureLod(tCurve, (vec3(sat(q), sat(e / WE), sat(P)) * (n - 1.0) + 0.5) / n, 0.0);
}
vec2 curveAt(float q, float e, float P) {
  return 0.5 * (curve4(q - 0.010, e, P).xy + curve4(q + 0.010, e, P).xy);
}
vec3 jetAt(vec2 r, float e, float P) {
  vec3 n = vec3(textureSize(tJet, 0));
  float gy = n.y / 5.0, p = sat(P) * 4.0, p0 = min(floor(p), 3.0);
  vec2 g = vec2(clamp((r.x + 1.7) / 4.3 * n.x, 0.5, n.x - 0.5), clamp((r.y + 0.1) / 1.6 * gy, 0.5, gy - 0.5));
  float z = (sat(e / WE) * (n.z - 1.0) + 0.5) / n.z;
  return mix(textureLod(tJet, vec3(g.x / n.x, (g.y + p0 * gy) / n.y, z), 0.0).xyz,
      textureLod(tJet, vec3(g.x / n.x, (g.y + (p0 + 1.0) * gy) / n.y, z), 0.0).xyz, p - p0);
}
float curlQ(Front f, float x0) { return ((x0 - f.x) / max(f.J, 0.004) + CURL_BACK) / CURL_LEN; }
float curlW(Front f, float q) { return f.w * smoothstep(0.0, 0.17, q) * smoothstep(1.0, 0.86, q); }
// 白く泡立つ場所: 崩れ波は波頭から前面へ広がり、巻き波は先端から始まって着水後に全体へ広がる
float curlFoam(Front f, float q, float lipOn) {
  float e = max(f.e, 0.0);
  vec4 c = curve4(q, e, f.P);
  float pl = smoothstep(0.15, 0.6, f.P);
  float sp = mix(0.74, 0.88, smoothstep(1.0, 2.4, e)); /* 巻き波: 泡は着水した所で生まれ、そこから先へ広がる */
  return sat(mix(c.z * smoothstep(0.0, 0.7, e), max(c.w * 0.85 * lipOn * smoothstep(0.25, 0.9, e), c.z *
      smoothstep(0.92, 1.25, e) * smoothstep(sp, sp - 0.14, q)), pl)) * smoothstep(9.0, 4.5, e);
}
// 水脈の厚み
float curlThick(Front f, float q) {
  vec4 c = curve4(q, max(f.e, 0.0), f.P);
  return f.J * mix(1.6, 0.09, c.w * smoothstep(0.1, 0.5, f.P) * smoothstep(0.1, 0.5, f.e) * (1.0 - smoothstep(1.2, 1.9, f.e)));
}
`;

// 巻き込みを含む水面の位置。x0 は巻き込む前の(計算格子上の)岸沖位置
export const BREAKER_SURF = /* glsl */ `
uniform int uScene;
float etaAt(vec2 p) { return textureLod(tSurf, toUV(p), 0.0).w; }
vec3 curlPos(vec2 p0, float eta, out vec3 info) { // info = (巻き込みの割合, 白さ, 厚み)
  vec3 P = vec3(p0.x, eta, p0.y);
  info = vec3(0.0, 0.0, 1.0);
  // 水のない岩には砕ける波の形を掛けない(弱く掛かるだけでも、乾いた岩が揺れる水面として塗られる)
  float on = uScene == 1 ? smoothstep(0.006, 0.024, textureLod(tSurf, toUV(p0), 0.0).z) : 1.0;
  if (on <= 0.0) return P;
  for (int s = 0; s < 2; s++) {
    Front f = getFront(s, p0.y);
    if (f.w < 0.01) continue;
    float q = curlQ(f, p0.x);
    if (q <= 0.0 || q >= 1.0) continue;
    vec2 r = curveAt(q, max(f.e, 0.0), f.P);
    float W = curlW(f, q) * on, fo = curlFoam(f, q, 1.0);
    vec3 C = vec3(f.x + r.x * f.J, f.yt + r.y * (f.yc - f.yt), p0.y);
    float ah = smoothstep(0.76, 0.90, q);
    if (ah > 0.0) C.y = mix(C.y, etaAt(vec2(C.x, p0.y)) + r.y * f.J, ah);
    if (fo > 0.01) { // 渦で盛り上がる塊
      // 岩の上では横へ押し出さず、面どうしの突き抜けを防ぐ
      vec2 a = vec2(q * CURL_LEN * f.J - uTime * 0.10, p0.y);
      float n = 1.1 * textureLod(tFoamTex, a * 1.1, 5.0).w + 0.75 * textureLod(tFoamTex, a * 2.1 + vec2(0.4 + uTime * 0.13, 0.4),
          4.3).w + 0.35 * textureLod(tFoamTex, a * 3.7 + 0.1, 3.4).w - 1.05;
      vec2 nn = q < 0.30 ? vec2(0.15, 1.0) : normalize(vec2(1.0, 0.75));
      C.xy += (uScene == 1 ? vec2(0.0, 1.0) : nn) * n * fo * f.J * (uScene == 1 ? 0.24 : 0.36);
    }
    P = mix(P, C, W);
    info = vec3(max(info.x, W * smoothstep(0.17, 0.30, q) * smoothstep(0.86, 0.72, q)), max(info.y, fo * W),
        min(info.z, mix(1.0, curlThick(f, q), W)));
  }
  return P;
}
`;

// ---- 前面の追跡 ----
export const FRONT_FS =
  COMMON +
  /* glsl */ `
layout(location=0) out vec4 outA;
layout(location=1) out vec4 outB;
// uW = 枠ごとの波(中心時刻, 遅れ, 位相, 幅)
uniform sampler2D tFrA, tFrB, tState;
uniform float uDt, uPlunge, uOnset, uTime;
uniform int uDead, uFrame, uRock;
uniform vec4 uW[2];
uniform vec4 uSeedW;
// 沖での到着の遅れ(造波と同じ式)
float late(vec4 w, float z) {
  return w.y * (sin(PI * z + w.z) + 0.55 * sin(2.0 * PI * z + 2.3 * w.z) + 0.35 * sin(3.0 * PI * z + 4.1 * w.z));
}
vec4 S(float x, float z) { return textureLod(tState, toUV(vec2(x, z)), 0.0); }
float E(float x, float z) {
  vec4 s = S(x, z);
  return s.x + s.w;
}
void main() {
  if (uDead == 1) {
    outA = vec4(2.0, 0.0, 0.0, 0.0);
    outB = vec4(-1.0, 0.0, 0.0, 0.0);
    return;
  }
  ivec2 c = ivec2(gl_FragCoord.xy);
  int n = textureSize(tFrA, 0).y;
  float z = (float(c.y) + 0.5) / float(n) * 2.0 - 1.0;
  int o_ = (uFrame % 3 == 0) ? 13 : (uFrame % 3 == 1) ? 5 : 2;
  ivec2 up = ivec2(c.x, (c.y + o_) % n), dn = ivec2(c.x, (c.y - o_ + n) % n);
  vec4 A = texelFetch(tFrA, c, 0), B = texelFetch(tFrB, c, 0), Au = texelFetch(tFrA, up, 0), Ad = texelFetch(tFrA, dn, 0), Bu =
      texelFetch(tFrB, up, 0), Bd = texelFetch(tFrB, dn, 0);
  vec4 W0 = c.x == 0 ? uW[0] : uW[1];
  float ta = W0.x + late(W0, z) - 0.55 * W0.w;
  if (uTime >= ta && uTime - uDt < ta) {
    outA = vec4(-1.02, 0.0, 0.0, 1.3);
    outB = vec4(-1.0, 0.0, 0.0, 0.0);
    return;
  }
  if (A.x > 1.5) {
    outA = vec4(2.0, 0.0, 0.0, 0.0);
    outB = vec4(-1.0, 0.0, 0.0, 0.0);
    return;
  }
  float dx = DOM_SIZE.x / float(textureSize(tState, 0).x);
  // 隣の列とそろえてから 1 コマ進め、近くでいちばん急な所へ寄せる
  bool pre = B.x < 0.0;
  bool nb = Au.x < 1.5 && Ad.x < 1.5;
  float x = mix(A.x, 0.5 * (Au.x + Ad.x), nb ? (pre ? 0.25 : 0.22) : 0.0) + A.w * uDt;
  vec4 N1 = texelFetch(tFrA, ivec2(c.x, (c.y + 1) % n), 0), N2 = texelFetch(tFrA, ivec2(c.x, (c.y - 1 + n) % n), 0);
  if (N1.x < 1.5 && N2.x < 1.5) x = mix(x, 0.5 * (N1.x + N2.x) + A.w * uDt, 0.45);
  // 隣が崩れていれば、その前面につながる
  bool nbr = max(Bu.x, Bd.x) > 0.12 && nb;
  if (nbr && pre) x = mix(x, 0.5 * (Au.x + Ad.x), 0.5);
  // 列ごとに別の波を追わない
  if (B.x < 1.0 && A.x < 0.3) {
    float m = 0.0, k = 0.0;
    for (int i = 0; i < 12; i++) {
      float v_ = texelFetch(tFrA, ivec2(c.x, (c.y + (i * n) / 12) % n), 0).x;
      if (v_ < 1.5) {
        m += v_ + 1.45 * late(W0, (float((c.y + (i * n) / 12) % n) + 0.5) / float(n) * 2.0 - 1.0);
        k += 1.0;
      }
    }
    m = m / max(k, 1.0) + A.w * uDt - 1.45 * late(W0, z);
    x = clamp(x, m - 0.17, m + 0.17);
  }
  if (uRock == 0) { // 近くの列の中央値から大きく外れた列は、隣と同じ前面へ戻す
    float v[7];
    int k = 0;
    for (int i = -3; i <= 3; i++) {
      float q = texelFetch(tFrA, ivec2(c.x, (c.y + i * 11 + n) % n), 0).x;
      if (q < 1.5) {
        int j = k;
        while (j > 0 && v[j - 1] > q) {
          v[j] = v[j - 1];
          j--;
        }
        v[j] = q;
        k++;
      }
    }
    if (k > 2) {
      float md = v[k / 2] + A.w * uDt;
      x = clamp(x, md - 0.07, md + 0.07);
    }
  }
  float xm = nb ? 0.5 * (Au.x + Ad.x) + A.w * uDt : x, kp = pre ? 0.8 : 0.7;
  // 崩れる前は広く探す
  float best = -1e3, bx = x, st = 0.0, pv = 0.0, bp = 0.0, bn = 0.0;
  int bi = -99;
  float wd = pre ? 0.26 : 0.13;
  for (int i = -14; i <= 14; i++) {
    float r = float(i) / 14.0, xi = max(x + r * wd, -1.2);
    float sl = (E(xi - dx * 1.5, z) - E(xi + dx * 1.5, z)) / (3.0 * dx) * step(1e-3, S(xi - dx * 1.5, z).x);
    float sc = sl * (1.0 - 0.35 * r * r) - kp * abs(xi - xm);
    if (i == bi + 1) bn = sc;
    if (sc > best) {
      best = sc;
      bx = xi;
      bi = i;
      bp = pv;
      bn = sc;
    }
    pv = sc;
    st = max(st, sl);
  }
  // 刻みの間を補う
  if (bi > -14 && bi < 14) {
    float dd = bp - 2.0 * best + bn;
    if (dd < -1e-5) bx += clamp(0.5 * (bp - bn) / dd, -0.5, 0.5) * wd / 14.0;
  }
  float xn = mix(x, bx, pre ? 0.35 : 0.60);
  // 追跡の位置が波に合うまでは巻き込む形を出さず、見えている間は波より速く動かさない(1 コマで跳ぶと、波が急に折れて見える)
  float cw_ = sqrt(9.81 * clamp(S(xn - 0.02, z).x, 0.012, 0.35)), seen = smoothstep(0.015, 0.06, B.z), gap =
      abs(xn - A.x - A.w * uDt), lock = 1.0 - smoothstep(0.010, 0.030, gap);
  {
    float lim = A.x + clamp(xn - A.x, -0.45 * uDt, (0.35 + 1.35 * cw_) * uDt);
    xn = mix(xn, lim, seen);
  }
  float off = abs(bx - xn);
  float v = clamp(mix(A.w, (xn - A.x) / max(uDt, 1e-4), 0.22), -0.3, 2.4); // 引き波に押されて止まる波にも付いていく
  float yc = -9.0, yt = 9.0;
  for (int i = 0; i < 12; i++) yc = max(yc, E(xn - 0.018 * float(i), z));
  for (int i = 1; i < 12; i++) {
    vec4 s = S(xn + 0.014 * float(i), z);
    yt = min(yt, s.x + s.w);
  }
  float J = max(yc - yt, 0.0), bed = S(xn, z).w, hf = max(yt - S(xn + 0.05, z).w, 0.0);
  J = mix(B.w, J, B.x < 0.0 ? 0.35 : 0.12);
  J = mix(J, 0.5 * (Bu.w + Bd.w), 0.25);
  yc = mix(A.y == 0.0 ? yc : A.y, yc, 0.4);
  yt = mix(A.z == 0.0 ? yt : A.z, yt, 0.4);
  float e = B.x, P = B.y, Tf = 0.85 * sqrt(2.0 * max(J, 0.008) / 9.81);
  if (e < 0.0) {
    // 崩れ始め: 前面が立ち、段差が水深に対して大きくなった所。隣が崩れると誘われる
    float th = uOnset - 0.16 * step(0.0, max(Bu.x, Bd.x));
    P = uPlunge * smoothstep(0.022, 0.058, J) * (0.80 + 0.28 * sin(z * PI * 2.0 + uSeedW.x) + 0.16 *
        sin(z * PI * 5.0 + uSeedW.y));
    P = sat(P);
    if ((st > th && J > 0.012 && J > 0.28 * hf) || (nbr && J > 0.010 && uOnset < 3.0)) e = 0.0;
  } else {
    Tf *= mix(2.4, 1.0, smoothstep(0.0, 0.5, P));
    e += uDt / Tf * mix(lock, 1.0, max(seen, smoothstep(0.3, 0.6, e)));
    if (e < 3.0) {
      if (Bu.x >= 0.0 && Bd.x >= 0.0) e = mix(e, 0.5 * (Bu.x + Bd.x) + uDt / Tf, 0.30);
      P = mix(P, 0.5 * (Bu.y + Bd.y), 0.15);
    }
  }
  // 岩で列が乱れた所、陸の段差、弱い段差では普通の水面に戻す
  float ragged = max(abs(Au.x - Ad.x) * float(n) / (4.0 * float(o_)), uRock == 1 && N1.x < 1.5 && N2.x < 1.5 ?
      max(abs(N1.x - N2.x), max(abs(N1.x - A.x), abs(N2.x - A.x)) * 1.5) * float(n) / 4.0 : 0.0);
  if (uRock == 1) ragged = max(ragged, 0.55 * abs(N1.y - N2.y) * float(n) / 4.0);
  float rise = S(xn + J * 1.2, z).w - yt;
  float tgt = e < 0.0 ? 0.0 : smoothstep(-0.05, mix(0.85, 0.40, smoothstep(0.15, 0.6, P)), e) * mix(lock, 1.0, seen) *
      smoothstep(0.10, 0.045, off) * smoothstep(0.12, 0.30, st) * smoothstep(0.011, 0.026, J) *
      (uRock == 1 ? smoothstep(1.5, 0.7, ragged) : smoothstep(4.0, 2.0, ragged)) * smoothstep(0.75, 0.30, rise / max(J, 0.01)) *
      step(-1.0, xn) * smoothstep(0.35 * J, 0.75 * J, S(xn - J * 0.8, z).x) * smoothstep(0.030, -0.005, bed); // 汀線を越えたら薄い打ち上げに戻す
  float w = mix(B.z, 0.5 * (Bu.z + Bd.z), uRock == 1 ? 0.40 : 0.62);
  w += (tgt - w) * (1.0 - exp(-uDt * (tgt > w ? 14.0 : 7.0)));
  if (uRock == 1) w = min(w, min(texelFetch(tFrB, ivec2(c.x, (c.y + 1) % n), 0).z,
      texelFetch(tFrB, ivec2(c.x, (c.y - 1 + n) % n), 0).z) + 0.07); // 1 列だけ飛び出さないよう、強さの変わり方に上限を置く
  if (xn > 0.97 || (e > 1.0 && J < 0.006)) xn = 2.0;
  // 砕け始めの両端が四角く切れないよう、強さを沿岸方向になだらかにする
  else if (uRock == 0) w =
      min(w, min(texelFetch(tFrB, ivec2(c.x, (c.y + 2) % n), 0).z, texelFetch(tFrB, ivec2(c.x, (c.y - 2 + n) % n), 0).z) + 0.075);
  outA = vec4(xn, yc, yt, v);
  outB = vec4(e, P, xn > 1.5 ? 0.0 : w, J);
}`;
