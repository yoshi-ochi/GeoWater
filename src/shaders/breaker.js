import { COMMON } from './common.js';

// 砕波。波の前面を沿岸方向の列ごとに追跡し、水面の断面そのものを前へ巻き込ませる。
// 崩れ波・巻き波・砕け寄せ波は P(飛び出しの強さ)、時間変化は e(0 = 崩れ始め, 1 = 着水)だけで連続的に変わる。
// tFrA = (前面の位置, 波頭の高さ, 前の谷の高さ, 速さ), tFrB = (e, P, 強さ, 段差 J)。横 = 追跡枠 2 本, 縦 = 沿岸方向
export const BREAKER_FN = /* glsl */`
uniform sampler2D tFrA, tFrB;
#define CURL_BACK 1.7
#define CURL_LEN 4.3
#define CN 13
struct Front { float x, yc, yt, v, e, P, w, J; };
Front getFront(int slot, float z) {
  int n = textureSize(tFrA, 0).y; float t = (z + 1.0) * 0.5 * float(n) - 0.5; float f = fract(t); int i = int(floor(t)); int a = (i + n) % n, b = (i + 1 + n) % n;
  vec4 A0 = texelFetch(tFrA, ivec2(slot, a), 0), A1 = texelFetch(tFrA, ivec2(slot, b), 0), B0 = texelFetch(tFrB, ivec2(slot, a), 0), B1 = texelFetch(tFrB, ivec2(slot, b), 0);
  if (A0.x > 1.5) { A0 = A1; B0 = vec4(B1.xy, 0.0, B1.w); } if (A1.x > 1.5) { A1 = A0; B1 = vec4(B0.xy, 0.0, B0.w); }
  vec4 A = mix(A0, A1, f), B = mix(B0, B1, f);
  return Front(A.x, A.y, A.z, A.w, B.x, B.y, B.z, B.w);
}
// 断面の制御点。単位は段差 J、原点は前面の足元、y = 1 が波頭
vec2 curlCP(int i, float e, float P) {
  float g = smoothstep(0.0, 2.4, e), k = smoothstep(1.05, 2.1, e), pl = P * (1.0 - k), a = min(e, 1.0), t = a + 0.22 * max(min(e, 2.0) - 1.0, 0.0);
  if (i <= 2) return vec2(i == 0 ? -1.7 : i == 1 ? -1.05 : -0.60, 1.0 + 0.01 * float(i));
  if (i == 3) return vec2(-0.26 - 0.10 * g * (1.0 - pl), 1.03 - 0.05 * g * (1.0 - pl));
  vec2 tip = vec2(-0.12 + 1.62 * t, max(1.03 + 0.10 * t - 1.10 * t * t, 0.02)); // 飛び出した先端は放物線を描く
  if (i == 4) return mix(mix(vec2(-0.02, 0.95), vec2(-0.10, 0.90), g), vec2(-0.12 + 0.81 * t, 1.03 + 0.05 * t - 0.275 * t * t), pl);
  if (i == 5) return mix(mix(vec2(0.04, 0.82), vec2(0.14, 0.72), g), tip, pl);
  if (i == 6) return mix(mix(vec2(0.08, 0.68), vec2(0.30, 0.56), g), tip - vec2(0.02, 0.035), pl);
  if (i == 7) return mix(mix(vec2(0.13, 0.52), vec2(0.44, 0.41), g), vec2(-0.16 + 0.74 * t, 0.96 - 0.25 * t * t - 0.16 * smoothstep(0.0, 0.4, t)), pl);
  if (i == 8) return mix(mix(vec2(0.19, 0.34), vec2(0.60, 0.27), g), vec2(-0.26 - 0.20 * a, 0.68), pl);
  if (i == 9) return mix(mix(vec2(0.28, 0.16), vec2(0.78, 0.14), g), vec2(-0.24 - 0.16 * a, 0.24), pl);
  if (i == 10) return mix(mix(vec2(0.50, 0.04), vec2(1.02, 0.03), g), vec2(0.20, 0.02), pl);
  float up = P * sin(PI * sat((e - 1.0) / 1.25)); // 着水後の跳ね上がり
  if (i == 11) return vec2(mix(1.15, 1.80, sat(e - 1.0)), 0.62 * up);
  return vec2(2.6, 0.0);
}
void curlCPs(Front f, out vec2 c[CN]) { for (int i = 0; i < CN; i++) c[i] = curlCP(i, max(f.e, 0.0), f.P); }
vec2 curlEval(vec2 c[CN], float q) {
  float t = sat(q) * float(CN - 1); int i = min(int(floor(t)), CN - 2); float u = t - float(i), u2 = u * u, u3 = u2 * u;
  vec4 w = vec4(1.0 - 3.0 * u + 3.0 * u2 - u3, 4.0 - 6.0 * u2 + 3.0 * u3, 1.0 + 3.0 * u + 3.0 * u2 - 3.0 * u3, u3) / 6.0;
  vec2 p0 = i == 0 ? 2.0 * c[0] - c[1] : c[i - 1], p3 = i == CN - 2 ? 2.0 * c[CN - 1] - c[CN - 2] : c[i + 2];
  return p0 * w.x + c[i] * w.y + c[i + 1] * w.z + p3 * w.w;
}
float curlQ(Front f, float x0) { return ((x0 - f.x) / max(f.J, 0.004) + CURL_BACK) / CURL_LEN; }
float curlW(Front f, float q) { return f.w * smoothstep(0.0, 0.17, q) * smoothstep(1.0, 0.86, q); }
// 白く泡立つ場所: 崩れ波は波頭から前面へ広がり、巻き波は着水点から広がる
float curlFoam(Front f, float q, float lipOn) {
  float e = max(f.e, 0.0), g = smoothstep(0.0, 1.6, e), k = smoothstep(0.95, 1.7, e);
  float b0 = 0.25 - 0.20 * smoothstep(0.6, 2.2, e), sp = smoothstep(b0, b0 + 0.08, q) * smoothstep(0.34 + 0.52 * g, 0.26 + 0.46 * g, q) * smoothstep(0.0, 0.25, e);
  float lip = lipOn * 0.55 * smoothstep(0.075, 0.0, abs(q - 0.455)) * smoothstep(0.15, 0.8, e);
  float land = smoothstep(0.92, 1.10, e) * smoothstep(0.76, 0.84, q) * smoothstep(1.0, 0.95, q);
  float s = mix(sp, max(max(lip, land), sp * k), f.P); return sat(s) * smoothstep(9.0, 4.0, e);
}
float curlThick(Front f, float q) { // 水脈の厚み
  float jet = smoothstep(0.27, 0.36, q) * smoothstep(0.62, 0.54, q) * f.P * smoothstep(0.1, 0.5, f.e) * (1.0 - smoothstep(1.1, 1.8, f.e));
  return f.J * mix(1.6, 0.05 + 0.24 * sat(abs(q - 0.455) / 0.12), jet);
}
`;

// 巻き込みを含む水面の位置。x0 は巻き込む前の(計算格子上の)岸沖位置
export const BREAKER_SURF = /* glsl */`
float etaAt(vec2 p) { return textureLod(tSurf, toUV(p), 0.0).w; }
vec3 curlPos(vec2 p0, float eta, out vec3 info) { // info = (巻き込みの割合, 白さ, 厚み)
  vec3 P = vec3(p0.x, eta, p0.y); info = vec3(0.0, 0.0, 1.0);
  for (int s = 0; s < 2; s++) {
    Front f = getFront(s, p0.y); if (f.w < 0.01) continue; float q = curlQ(f, p0.x); if (q <= 0.0 || q >= 1.0) continue;
    vec2 c[CN]; curlCPs(f, c); vec2 r = curlEval(c, q); float W = curlW(f, q), fo = curlFoam(f, q, 1.0);
    vec3 C = vec3(f.x + r.x * f.J, f.yt + r.y * (f.yc - f.yt), p0.y);
    float ah = smoothstep(0.76, 0.90, q); if (ah > 0.0) C.y = mix(C.y, etaAt(vec2(C.x, p0.y)) + r.y * f.J, ah);
    if (fo > 0.01) { // 渦で盛り上がる塊
      vec2 a = vec2(q * CURL_LEN * f.J - uTime * 0.30, p0.y); float n = 1.1 * textureLod(tFoamTex, a * 1.1, 5.0).w + 0.75 * textureLod(tFoamTex, a * 2.1 + vec2(0.4 + uTime * 0.13, 0.4), 4.3).w + 0.35 * textureLod(tFoamTex, a * 3.7 + 0.1, 3.4).w - 1.05; vec2 nn = q < 0.30 ? vec2(0.15, 1.0) : normalize(vec2(1.0, 0.75)); C.xy += nn * n * fo * f.J * 0.36;
    }
    P = mix(P, C, W); info = vec3(max(info.x, W * smoothstep(0.17, 0.30, q) * smoothstep(0.86, 0.72, q)), max(info.y, fo * W), min(info.z, mix(1.0, curlThick(f, q), W)));
  }
  return P;
}
`;

// ---- 前面の追跡 ----
export const FRONT_FS = COMMON + /* glsl */`
layout(location=0) out vec4 outA; layout(location=1) out vec4 outB;
uniform sampler2D tFrA, tFrB, tState; uniform float uDt, uPlunge, uOnset, uTime; uniform int uDead, uFrame, uRock; uniform vec4 uW[2]; uniform vec4 uSeedW; // uW = 枠ごとの波(中心時刻, 遅れ, 位相, 幅)
float late(vec4 w, float z) { return w.y * (sin(PI * z + w.z) + 0.55 * sin(2.0 * PI * z + 2.3 * w.z) + 0.35 * sin(3.0 * PI * z + 4.1 * w.z)); } // 沖での到着の遅れ(造波と同じ式)
vec4 S(float x, float z) { return textureLod(tState, toUV(vec2(x, z)), 0.0); }
float E(float x, float z) { vec4 s = S(x, z); return s.x + s.w; }
void main() {
  if (uDead == 1) { outA = vec4(2.0, 0.0, 0.0, 0.0); outB = vec4(-1.0, 0.0, 0.0, 0.0); return; }
  ivec2 c = ivec2(gl_FragCoord.xy); int n = textureSize(tFrA, 0).y; float z = (float(c.y) + 0.5) / float(n) * 2.0 - 1.0; int o_ = (uFrame % 3 == 0) ? 13 : (uFrame % 3 == 1) ? 5 : 2; ivec2 up = ivec2(c.x, (c.y + o_) % n), dn = ivec2(c.x, (c.y - o_ + n) % n);
  vec4 A = texelFetch(tFrA, c, 0), B = texelFetch(tFrB, c, 0), Au = texelFetch(tFrA, up, 0), Ad = texelFetch(tFrA, dn, 0), Bu = texelFetch(tFrB, up, 0), Bd = texelFetch(tFrB, dn, 0);
  vec4 W0 = c.x == 0 ? uW[0] : uW[1]; float ta = W0.x + late(W0, z) - 0.55 * W0.w; if (uTime >= ta && uTime - uDt < ta) { outA = vec4(-1.02, 0.0, 0.0, 1.3); outB = vec4(-1.0, 0.0, 0.0, 0.0); return; }
  if (A.x > 1.5) { outA = vec4(2.0, 0.0, 0.0, 0.0); outB = vec4(-1.0, 0.0, 0.0, 0.0); return; }
  float dx = DOM_SIZE.x / float(textureSize(tState, 0).x);
  // 隣の列とそろえてから 1 コマ進め、近くでいちばん急な所へ寄せる
  bool pre = B.x < 0.0; bool nb = Au.x < 1.5 && Ad.x < 1.5;
  float x = mix(A.x, 0.5 * (Au.x + Ad.x), nb ? (pre ? 0.25 : 0.22) : 0.0) + A.w * uDt; vec4 N1 = texelFetch(tFrA, ivec2(c.x, (c.y + 1) % n), 0), N2 = texelFetch(tFrA, ivec2(c.x, (c.y - 1 + n) % n), 0); if (N1.x < 1.5 && N2.x < 1.5) x = mix(x, 0.5 * (N1.x + N2.x) + A.w * uDt, 0.45);
  bool nbr = max(Bu.x, Bd.x) > 0.12 && nb; if (nbr && pre) x = mix(x, 0.5 * (Au.x + Ad.x), 0.5); // 隣が崩れていれば、その前面につながる
  if (B.x < 1.0 && A.x < 0.3) { float m = 0.0, k = 0.0; for (int i = 0; i < 12; i++) { float v_ = texelFetch(tFrA, ivec2(c.x, (c.y + (i * n) / 12) % n), 0).x; if (v_ < 1.5) { m += v_ + 1.45 * late(W0, (float((c.y + (i * n) / 12) % n) + 0.5) / float(n) * 2.0 - 1.0); k += 1.0; } } m = m / max(k, 1.0) + A.w * uDt - 1.45 * late(W0, z); x = clamp(x, m - 0.17, m + 0.17); } // 列ごとに別の波を追わない
  if (uRock == 0) { // 近くの列の中央値から大きく外れた列は、隣と同じ前面へ戻す
    float v[7]; int k = 0; for (int i = -3; i <= 3; i++) { float q = texelFetch(tFrA, ivec2(c.x, (c.y + i * 11 + n) % n), 0).x; if (q < 1.5) { int j = k; while (j > 0 && v[j - 1] > q) { v[j] = v[j - 1]; j--; } v[j] = q; k++; } }
    if (k > 2) { float md = v[k / 2] + A.w * uDt; x = clamp(x, md - 0.07, md + 0.07); }
  }
  float xm = nb ? 0.5 * (Au.x + Ad.x) + A.w * uDt : x, kp = pre ? 0.8 : 0.7;
  float best = -1e3, bx = x, st = 0.0, pv = 0.0, bp = 0.0, bn = 0.0; int bi = -99; float wd = pre ? 0.26 : 0.13; // 崩れる前は広く探す
  for (int i = -14; i <= 14; i++) { float r = float(i) / 14.0, xi = max(x + r * wd, -1.2); float sl = (E(xi - dx * 1.5, z) - E(xi + dx * 1.5, z)) / (3.0 * dx) * step(1e-3, S(xi - dx * 1.5, z).x); float sc = sl * (1.0 - 0.35 * r * r) - kp * abs(xi - xm); if (i == bi + 1) bn = sc; if (sc > best) { best = sc; bx = xi; bi = i; bp = pv; bn = sc; } pv = sc; st = max(st, sl); }
  if (bi > -14 && bi < 14) { float dd = bp - 2.0 * best + bn; if (dd < -1e-5) bx += clamp(0.5 * (bp - bn) / dd, -0.5, 0.5) * wd / 14.0; } // 刻みの間を補う
  float xn = mix(x, bx, pre ? 0.35 : 0.60); float v = clamp(mix(A.w, (xn - A.x) / max(uDt, 1e-4), 0.22), -0.3, 2.4); // 引き波に押されて止まる波にも付いていく
  float yc = -9.0, yt = 9.0; for (int i = 0; i < 12; i++) yc = max(yc, E(xn - 0.018 * float(i), z)); for (int i = 1; i < 12; i++) { vec4 s = S(xn + 0.014 * float(i), z); yt = min(yt, s.x + s.w); }
  float J = max(yc - yt, 0.0), bed = S(xn, z).w, hf = max(yt - S(xn + 0.05, z).w, 0.0);
  J = mix(B.w, J, B.x < 0.0 ? 0.35 : 0.12); J = mix(J, 0.5 * (Bu.w + Bd.w), 0.25);
  yc = mix(A.y == 0.0 ? yc : A.y, yc, 0.4); yt = mix(A.z == 0.0 ? yt : A.z, yt, 0.4);
  float e = B.x, P = B.y, Tf = 1.30 * sqrt(2.0 * max(J, 0.008) / 9.81);
  if (e < 0.0) {
    // 崩れ始め: 前面が立ち、段差が水深に対して大きくなった所。隣が崩れると誘われる
    float th = uOnset - 0.16 * step(0.0, max(Bu.x, Bd.x)); P = uPlunge * smoothstep(0.022, 0.058, J) * (0.80 + 0.28 * sin(z * PI * 2.0 + uSeedW.x) + 0.16 * sin(z * PI * 5.0 + uSeedW.y)); P = sat(P);
    if ((st > th && J > 0.012 && J > 0.28 * hf) || (nbr && J > 0.010 && uOnset < 3.0)) e = 0.0;
  } else {
    Tf *= mix(2.4, 1.0, smoothstep(0.0, 0.5, P)); e += uDt / Tf; if (e < 3.0) { if (Bu.x >= 0.0 && Bd.x >= 0.0) e = mix(e, 0.5 * (Bu.x + Bd.x) + uDt / Tf, 0.30); P = mix(P, 0.5 * (Bu.y + Bd.y), 0.15); }
  }
  // 岩で列が乱れた所、陸の段差、弱い段差では普通の水面に戻す
  float ragged = abs(Au.x - Ad.x) * float(n) / (4.0 * float(o_)); float rise = S(xn + J * 1.2, z).w - yt;
  float tgt = e < 0.0 ? 0.0 : smoothstep(-0.05, 0.30, e) * smoothstep(0.12, 0.30, st) * smoothstep(0.011, 0.026, J) * (uRock == 1 ? smoothstep(1.5, 0.7, ragged) : smoothstep(4.0, 2.0, ragged)) * smoothstep(0.75, 0.30, rise / max(J, 0.01)) * step(-1.0, xn) * smoothstep(0.35 * J, 0.75 * J, S(xn - J * 0.8, z).x) * smoothstep(0.030, -0.005, bed); // 汀線を越えたら薄い打ち上げに戻す
  float w = mix(B.z, 0.5 * (Bu.z + Bd.z), uRock == 1 ? 0.40 : 0.62); w += (tgt - w) * (1.0 - exp(-uDt * (tgt > w ? 18.0 : 9.0)));
  if (xn > 0.97 || (e > 1.0 && J < 0.006)) xn = 2.0;
  outA = vec4(xn, yc, yt, v); outB = vec4(e, P, xn > 1.5 ? 0.0 : w, J);
}`;
