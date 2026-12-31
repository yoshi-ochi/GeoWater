import { COMMON, NOISE } from './common.js';
import { SCENE_FN } from './render.js';

// 水に浮かぶ物。1 個 = 1 画素として GPU だけで動かす(CPU へ読み戻さないので、描画が待たされない)
// A = (位置 xyz[m], 向き), B = (速さ xyz[m/s], 回る速さ), C = (傾き xz, 傾きの速さ xz)。傾き g は 上向き = normalize(-g.x, 1, -g.y)
export const DUCKS = 3,
  LEAVES = 21,
  FLOATS = DUCKS + LEAVES;
const DEF = /* glsl */ `
#define DUCKS ${DUCKS}
#define FLOATS ${FLOATS}
#define DRAFT_D 0.013
#define DRAFT_L 0.0012
`;

export const FLOAT_SIM_FS =
  COMMON +
  NOISE +
  DEF +
  /* glsl */ `
layout(location=0) out vec4 oA;
layout(location=1) out vec4 oB;
layout(location=2) out vec4 oC;
uniform sampler2D tA, tB, tC, tState, tFoamK, tVol, tBedN;
uniform float uDt, uInit, uTime;
uniform int uScene;
uniform vec2 uShow;
vec4 st(vec2 p) { return texture(tState, toUV(p)); }
vec2 vl(vec4 s) { return s.yz / max(s.x, 8e-4) * smoothstep(2e-4, 1.5e-3, s.x); }
void main() {
  int id = int(gl_FragCoord.x);
  bool duck = id < DUCKS;
  float r = duck ? 0.032 : 0.020, draft = duck ? DRAFT_D : DRAFT_L;
  vec3 rn = hash3(ivec2(id, 7), 3), r2 = hash3(ivec2(id, 11), 5);
  if (uInit > 0.5) {
    vec2 p = duck ? vec2(-0.50 + 0.16 * float(id), -0.46 + 0.44 * float(id)) :
        vec2(mix(-0.75, uScene == 0 ? 0.45 : 0.10, rn.x), mix(-0.78, 0.78, fract(float(id) * 0.6180340 + 0.1 * rn.y)));
    vec4 s = st(p);
    oA = vec4(p.x, s.x + s.w + 0.01, p.y, duck ? 0.6 + 2.4 * rn.x : 6.283 * rn.z);
    oB = vec4(0.0);
    oC = vec4(0.0);
    return;
  }
  ivec2 c = ivec2(id, 0);
  vec4 A = texelFetch(tA, c, 0), B = texelFetch(tB, c, 0), C = texelFetch(tC, c, 0);
  vec2 p = A.xz, v = B.xz;
  // 物の大きさの範囲で水面をならして受け取る
  vec4 s0 = st(p), sx = st(p + vec2(r, 0.0)), sX = st(p - vec2(r, 0.0)), sz = st(p + vec2(0.0, r)), sZ = st(p - vec2(0.0, r));
  float h = 0.4 * s0.x + 0.15 * (sx.x + sX.x + sz.x + sZ.x), bed = max(s0.w, 0.25 * (sx.w + sX.w + sz.w + sZ.w)), eta = 0.4 *
      (s0.x + s0.w) + 0.15 * (sx.x + sx.w + sX.x + sX.w + sz.x + sz.w + sZ.x + sZ.w);
  vec2 ge = vec2(sx.x + sx.w - sX.x - sX.w, sz.x + sz.w - sZ.x - sZ.w) / (2.0 * r), gb =
      textureLod(tBedN, toUV(p), duck ? 5.0 : 4.0).xy, us = mix(vl(s0), texture(tFoamK, toUV(p)).zw, 0.75);
  // 浮いている割合と、底に載っている割合
  float afl = smoothstep(0.15 * draft, 0.9 * draft, h), sup = 1.0 - smoothstep(0.1 * draft, 1.05 * draft, h);
  float foam = texture(tVol, toUV(p)).x, yT = max(eta + (duck ? 0.12 * foam : 0.55 * foam), bed + draft), wet = afl *
      smoothstep(0.022, 0.002, A.y - yT);
  // 上下: 浮力のばね。水が急に下がれば落ちる
  float w = duck ? 17.0 : 34.0, ay = max((yT - A.y) * w * w - 2.0 * (duck ? 0.34 : 0.8) * w * B.y, -9.81);
  B.y += ay * uDt;
  A.y += B.y * uDt;
  float lo = bed + draft * (duck ? 0.92 : 0.5);
  if (A.y < lo) {
    A.y = lo;
    B.y = max(B.y, -0.25 * B.y);
  }
  if (A.y > yT + 0.06) B.y = min(B.y, 0.0);
  // 水平: 水に引かれ、波の斜面を滑り、浅い所では底にこすれて止まる
  vec2 rel = us - v;
  v += rel * (1.0 - exp(-uDt * wet / (duck ? 0.15 : 0.045)));
  v -= 9.81 * clamp(ge, -0.6, 0.6) * wet * (duck ? 0.32 : 0.10) * uDt;
  // 岩に当たったら登らない
  float sb = length(gb);
  v -= 9.81 * gb / (1.0 + sb * sb) * sup * smoothstep(0.35, 0.8, sb) * uDt;
  float into = dot(v, gb) / max(sb, 1e-3);
  if (into > 0.0) v -= gb / max(sb, 1e-3) * into * sup * smoothstep(0.35, 0.9, sb);
  float sp = length(v), mu = duck ? 0.42 : mix(0.5, 1.5, smoothstep(1.0e-3, 2e-4, h));
  if (sp > 1e-4) v *= max(0.0, 1.0 - mu * 9.81 * sup * uDt / sp);
  for (int j = 0; j < FLOATS; j++) {
    bool dj = j < DUCKS;
    if (j == id || (dj ? uShow.x : uShow.y) < 0.5 || (duck && !dj)) continue;
    vec4 O = texelFetch(tA, ivec2(j, 0), 0);
    vec2 d = p - O.xz;
    float R = duck ? 0.078 : dj ? 0.056 : 0.034, l = length(d);
    if (l < R) v += (l > 1e-4 ? d / l : vec2(1.0, 0.0)) * (R - l) * (duck ? 60.0 : 45.0) * uDt;
  }
  // 見える範囲の外へは出さない
  vec2 lim = vec2(0.86, 0.88), over = max(abs(p) - lim, 0.0) * sign(p);
  v -= over * 90.0 * uDt;
  v *= 1.0 - step(1e-5, over.x * v.x) * vec2(min(6.0 * uDt, 1.0), 0.0);
  p += clamp(v, -2.5, 2.5) * uDt;
  vec2 q = clamp(p, vec2(-0.945), vec2(0.945));
  v *= vec2(q.x == p.x ? 1.0 : 0.0, q.y == p.y ? 1.0 : 0.0);
  p = q;
  // 傾き: 水面(載っていれば砂や岩)の向きへ戻ろうとし、足元を水に押されるとのけぞる
  vec2 gT = mix(clamp(ge, -1.1, 1.1), clamp(gb, -1.0, 1.0), sup), g = C.xy, gv = C.zw;
  float wt = duck ? 12.0 : 26.0;
  gv += ((gT - g) * wt * wt - 2.0 * (duck ? 0.20 : 0.7) * wt * gv) * uDt;
  if (duck) gv += clamp(rel, -1.5, 1.5) * wet * 30.0 * uDt;
  g += gv * uDt;
  float lg = length(g);
  if (lg > 1.3) {
    g *= 1.3 / lg;
    gv *= 0.5;
  }
  // 向き: 渦に合わせて回る
  float curl = (vl(sz).x - vl(sZ).x - vl(sx).y + vl(sX).y) / (2.0 * r), yT2 = clamp(0.5 * curl, -5.0, 5.0) +
      (0.35 * sin(uTime * (0.4 + 0.5 * rn.y) + 6.28 * rn.x)) * wet;
  B.w += (yT2 - B.w) * (1.0 - exp(-uDt * (wet * 4.0 + sup * 12.0 * step(yT2 * 0.0, 1.0))));
  B.w *= 1.0 - sup * min(8.0 * uDt, 1.0);
  A.w = mod(A.w + B.w * uDt, 6.2831853);
  oA = vec4(p.x, A.y, p.y, A.w);
  oB = vec4(v.x, clamp(B.y, -2.0, 2.0), v.y, B.w);
  oC = vec4(g, gv);
}`;

const POSE =
  DEF +
  /* glsl */ `
uniform sampler2D tA, tB, tC;
mat3 pose(vec4 A, vec4 C) {
  vec3 u = normalize(vec3(-C.x, 1.0, -C.y)), x = vec3(cos(A.w), 0.0, -sin(A.w));
  x = normalize(x - u * dot(x, u));
  return mat3(x, u, cross(x, u));
}
`;
// 葉の輪郭。q = -1〜1 の四角の中の位置。0 = サクラのような楕円、1 = モミジ。戻り値は輪郭までの余裕(正なら葉の中)
const LEAF = /* glsl */ `
float leafEdge(vec2 q, float kind) {
  float stem = min(0.030 - abs(q.x + 0.05 * sin(q.y * 3.0)), min(-0.45 - q.y, q.y + 0.98));
  if (kind < 0.5) {
    float t = (q.y + 0.62) / 1.58;
    if (t < 0.0 || t > 1.0) return stem;
    float w = 0.56 * pow(sin(PI * pow(t, 0.80)), 0.80) * (1.0 - 0.22 * t) - 0.020 * abs(fract(t * 15.0) - 0.5);
    return max(w - abs(q.x), stem);
  }
  vec2 d = q - vec2(0.0, -0.32);
  float a = atan(d.x, d.y), k = clamp(floor(a / 0.70 + 0.5), -3.0, 3.0), e = abs(a - 0.70 * k), L = mix(1.26, 0.52, abs(k) / 3.0);
  float rr = L * (0.26 + 0.74 * pow(max(1.0 - e / 0.37, 0.0), 1.35)) - 0.018 * abs(fract(length(d) * 13.0) - 0.5);
  return max(rr - length(d), stem);
}
`;
export const DUCK_VS =
  COMMON +
  POSE +
  /* glsl */ `
in vec3 position;
in vec3 normal;
uniform mat4 uMVP;
out vec3 vP;
out vec3 vN;
out vec3 vL;
flat out int vId;
void main() {
  vId = gl_InstanceID;
  vec4 A = texelFetch(tA, ivec2(vId, 0), 0), C = texelFetch(tC, ivec2(vId, 0), 0);
  mat3 R = pose(A, C);
  vL = position;
  vP = A.xyz + R * position;
  vN = R * normal;
  gl_Position = uMVP * vec4(vP, 1.0);
}`;
export const LEAF_VS =
  COMMON +
  NOISE +
  POSE +
  /* glsl */ `
in vec3 position;
uniform mat4 uMVP;
uniform sampler2D tSurf, tVol;
out vec3 vP;
out vec3 vN;
out vec3 vL;
flat out int vId;
void main() {
  vId = gl_InstanceID + DUCKS;
  vec4 A = texelFetch(tA, ivec2(vId, 0), 0), C = texelFetch(tC, ivec2(vId, 0), 0);
  vec3 rn = hash3(ivec2(vId, 21), 3);
  float S = mix(0.026, 0.041, rn.x), cu = mix(-0.12, 0.34, rn.y);
  mat3 R = pose(A, C);
  vec2 q = position.xz;
  float y = cu * (0.55 * q.x * q.x + 0.30 * q.y * q.y) + 0.05 * sin(q.y * 3.0 + rn.z * 6.0) * q.x;
  vec3 n = normalize(vec3(-cu * 1.1 * q.x - 0.05 * sin(q.y * 3.0 + rn.z * 6.0), 1.0, -cu * 0.6 * q.y));
  // しなやかなので水面の形になじむ
  vL = vec3(q, float(vId));
  vec3 P = A.xyz + R * vec3(q.x, y, q.y) * S;
  vec2 uv = toUV(P.xz);
  vec4 s = textureLod(tSurf, uv, 1.0);
  float yw = s.w + 0.0010 + 0.55 * textureLod(tVol, uv, 1.0).x + y * S * 0.7;
  P.y = mix(P.y, yw, 0.85 * smoothstep(0.030, 0.008, abs(yw - P.y)));
  P.y = max(P.y, s.w - max(s.z, 0.0) + 0.0006);
  vP = P;
  vN = R * n;
  gl_Position = uMVP * vec4(P, 1.0);
}`;
// 位置バッファへ: 泡や飛沫との前後関係を正しくする(w = 7 は浮かぶ物)
const CUT = /* glsl */ `if (uLeaf == 1 && leafEdge(vL.xy, step(0.5, hash3(ivec2(vId, 33), 3).x)) < 0.0) discard;`;
export const FLOAT_POS_FS =
  COMMON +
  NOISE +
  LEAF +
  /* glsl */ `
in vec3 vP;
in vec3 vN;
in vec3 vL;
flat in int vId;
uniform int uLeaf;
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outN;
void main() {
  ${CUT} outP = vec4(vP, 7.0);
  outN = vec4(0.0);
}`;

export const FLOAT_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  LEAF +
  /* glsl */ `
in vec3 vP;
in vec3 vN;
in vec3 vL;
flat in int vId;
out vec4 outColor;
uniform int uLeaf;
uniform sampler2D tGPos;
float el(vec3 p, vec3 c, vec3 r) { return length((p - c) / r); }
void main() {
  ${CUT} vec3 ray = vP - uCam;
  float dist = length(ray);
  vec3 V = -ray / dist, n = normalize(vN);
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  float gd = length(g.xyz - uCam), al = 1.0;
  vec2 uv = toUV(vP.xz);
  vec4 s = textureLod(tSurf, uv, 0.0);
  setWater(textureLod(tGround, uv, 0.0).zw);
  float murk = uScene == 0 ? 34.0 : 9.0, mk = wVeil + wF * wAbs.g;
  if (vP.y < s.w - max(s.z, 0.0) - 0.004) discard; // 砂や岩の中
  // 水中の視点
  if (g.w > 8.0) {
    if (vP.y > s.w + 0.003) discard;
    al = exp(-dist * (murk * 0.16 + mk));
  }
  // 水面の下に沈んだ部分は、濁りを通して見える
  else if (g.w > 6.5) { if (gd < dist - 0.004) discard; } else if (g.w > 0.5 && gd < dist - 0.0012) {
    if (g.w > 2.5) discard;
    al = exp(-(dist - gd) * (murk + mk)) * (1.0 - 0.92 * textureLod(tMap, toUV(g.xz), 1.0).g);
  }
  if (al < 0.02) discard;
  vec3 alb, tr = vec3(0.0);
  float gloss = 90.0, spec = 0.35, f0 = 0.045, wrapK = 0.25;
  if (uLeaf == 1) {
    vec3 r1 = hash3(ivec2(vId, 21), 9);
    float k = step(0.5, hash3(ivec2(vId, 33), 3).x);
    vec2 q = vL.xy;
    float e = leafEdge(q, k), c = r1.x;
    if (dot(n, V) < 0.0) n = -n;
    alb = c < 0.34 ? vec3(0.34, 0.030, 0.014) : c < 0.62 ? vec3(0.42, 0.115, 0.012) : c < 0.84 ? vec3(0.46, 0.270, 0.024) :
        vec3(0.150, 0.066, 0.022);
    alb *= 0.80 + 0.45 * fbm(q * 2.6 + float(vId), ivec2(0), 3, 0.55, 5) + 0.25 * r1.y;
    alb = mix(alb, alb * vec3(1.15, 0.62, 0.45), 0.6 * smoothstep(0.16, 0.0, e));
    float ve;
    if (k < 0.5) {
      float a = abs(q.x);
      ve = min(a * 1.2, abs(fract((q.y - a * 0.75) * 4.6) - 0.5) / 4.6 + 0.010);
    } else {
      vec2 d = q - vec2(0.0, -0.32);
      float a = atan(d.x, d.y);
      ve = abs(a - 0.70 * clamp(floor(a / 0.70 + 0.5), -3.0, 3.0)) * length(d);
    }
    float vw = max(0.016, 0.9 * gPx / 0.03);
    alb = mix(alb, alb * 1.45 + 0.02, 0.55 * smoothstep(vw * 1.6, vw * 0.3, ve));
    alb = mix(alb, vec3(0.19, 0.095, 0.045), step(q.y, -0.62) * (1.0 - k) + step(q.y, -0.52) * step(abs(q.x), 0.07) * k);
    tr = alb * vec3(1.0, 0.70, 0.4) * 0.42;
    spec = 0.22;
    gloss = 60.0;
    wrapK = 0.1;
  } else {
    vec3 L = vL;
    L.z = abs(L.z);
    alb = vec3(0.86, 0.56, 0.035);
    float bk = min(el(L, vec3(0.0455, 0.0475, 0.0), vec3(0.0150, 0.0044, 0.0112)),
        el(L, vec3(0.0440, 0.0430, 0.0), vec3(0.0110, 0.0036, 0.0090)));
    alb = mix(alb, vec3(0.80, 0.215, 0.018), smoothstep(1.14, 1.08, bk));
    vec3 hd = vec3(0.0220, 0.0500, 0.0);
    vec3 ed = normalize(vec3(0.70, 0.30, 0.66)), dd = normalize(L - hd);
    float ea = acos(clamp(dot(dd, ed), -1.0, 1.0)) * step(0.018, length(L - hd)) + 9.0 * step(length(L - hd), 0.018);
    alb = mix(alb, vec3(0.030, 0.027, 0.030), smoothstep(0.215, 0.185, ea));
    alb = mix(alb, vec3(0.62, 0.62, 0.60),
        smoothstep(0.075, 0.050, acos(clamp(dot(dd, normalize(ed + vec3(0.02, 0.10, 0.03))), -1.0, 1.0))) *
        step(0.018, length(L - hd)));
    tr = alb * vec3(1.0, 0.72, 0.30) * 0.10;
  }
  float nv = dot(n, V);
  if (nv < 0.04) {
    n = normalize(n + V * (0.04 - nv));
    nv = 0.04;
  }
  vec4 bl = textureLod(tBedL, uv, 3.0);
  float lit = mix(bl.x, 1.0, 0.3), up = smoothstep(-0.012, 0.030, vP.y - s.w), ao = uLeaf == 1 ? 0.92 : mix(0.55, 1.0, up);
  float nl = dot(n, uSun), dif = max((nl + wrapK) / (1.0 + wrapK), 0.0);
  vec3 bounce = (uScene == 0 ? vec3(0.22, 0.18, 0.13) : vec3(0.09, 0.11, 0.09)) * uSunColor * uSun.y * 0.35 *
      max(0.5 - 0.6 * n.y, 0.0);
  vec3 col = alb * (uSunColor * lit * dif * 0.80 + irradiance(n) * ao * mix(bl.y, 1.0, 0.5) + bounce * ao) + tr * uSunColor *
      lit * (uLeaf == 1 ? max(-nl, 0.0) : 0.6 * pow(max(dot(-V, uSun), 0.0), 2.0) + 0.25 * max(0.3 - nl, 0.0));
  vec3 H = normalize(V + uSun);
  float wetl = uLeaf == 1 ? 1.0 : mix(1.35, 1.0, up);
  col += uSunColor * lit * step(0.0, nl) * spec * wetl * pow(max(dot(n, H), 0.0), gloss) + skyL(reflect(-V, n), 2.6) *
      (f0 + 0.26 * pow(1.0 - nv, 5.0)) * ao * wetl;
  outColor = vec4(grade(col) * al, al);
}`;

// 足元の影。位置バッファの水面・砂に、日差しの向きへ伸ばした楕円を落とす
export const SHADOW_VS =
  COMMON +
  POSE +
  /* glsl */ `
in vec3 position;
uniform mat4 uMVP;
uniform vec3 uSun;
uniform int uLeaf;
flat out vec4 vC;
void main() {
  int id = gl_InstanceID + uLeaf * DUCKS;
  vec4 A = texelFetch(tA, ivec2(id, 0), 0);
  float R = uLeaf == 1 ? 0.045 : 0.135;
  vC = A;
  gl_Position = uMVP * vec4(A.xyz + vec3(position.x, position.y * 0.5, position.z) * R * 2.0, 1.0);
}`;
export const SHADOW_FS =
  COMMON +
  /* glsl */ `
flat in vec4 vC;
out vec4 outColor;
uniform sampler2D tGPos, tBedL;
uniform vec3 uSun;
uniform int uLeaf;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  if (g.w < 0.5 || g.w > 2.5) discard;
  vec3 d = g.xyz - vC.xyz;
  vec2 sd = -normalize(uSun.xz), q = vec2(dot(d.xz, sd), dot(d.xz, vec2(-sd.y, sd.x)));
  float a, k = length(uSun.xz) / max(uSun.y, 0.25);
  if (uLeaf == 1) a = 0.30 * smoothstep(0.036, 0.010, length(d.xz)) * smoothstep(0.03, 0.006, abs(d.y));
  else {
    float len = 0.030 + 0.030 * k, c = 0.026 * k;
    a = max(0.40 * textureLod(tBedL, toUV(g.xz), 3.0).x * smoothstep(1.12, 0.55, length((q - vec2(c, 0.0)) / vec2(len, 0.031))),
        0.34 * smoothstep(1.35, 0.6, length(q) / 0.036)) * smoothstep(0.09, 0.02, abs(d.y));
  }
  if (a < 0.01) discard;
  outColor = vec4(vec3(0.075, 0.085, 0.10) * a, a);
}`;
// 物が上下・前後に動いて立てる波紋。細かな波の計算へ押し下げる量として渡す
export const FLOAT_IMP_VS =
  COMMON +
  POSE +
  /* glsl */ `
uniform sampler2D tFoamK;
uniform float uTexel;
uniform vec2 uShow;
flat out vec3 vI;
void main() {
  int id = gl_VertexID;
  vec4 A = texelFetch(tA, ivec2(id, 0), 0), B = texelFetch(tB, ivec2(id, 0), 0);
  bool duck = id < DUCKS;
  float r = length(B.xz - textureLod(tFoamK, toUV(A.xz), 0.0).zw);
  vI = vec3((duck ? clamp(-B.y * 6.0 + 1.6 * r, -2.5, 2.5) : 0.35 * min(r, 1.0)), 0.0, 0.0) *
      ((duck ? uShow.x : uShow.y) > 0.5 && id < FLOATS ? 1.0 : 0.0);
  gl_Position = vec4(toUV(A.xz) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = (duck ? 0.030 : 0.016) * 2.0 * uTexel;
}`;
