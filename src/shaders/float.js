import { COMMON, NOISE } from './common.js';
import { SCENE_FN } from './render.js';

// 水に浮かぶ物。1 個 = 1 画素として GPU だけで動かす(CPU へ読み戻さないので、描画が待たされない)
// A = (位置 xyz[m], 向き), B = (速さ xyz[m/s], 回る速さ), C = (傾き xz, 傾きの速さ xz)。傾き g は 上向き = normalize(-g.x, 1, -g.y)
export const DUCKS = 3,
  WOODS = 3,
  FLOATS = DUCKS + WOODS;
const DEF = /* glsl */ `
#define DUCKS ${DUCKS}
#define FLOATS ${FLOATS}
#define DRAFT_D 0.013
// 流木の長さの半分と太さの半分[m]
float woodL(int id) { return id == DUCKS ? 0.17 : id == DUCKS + 1 ? 0.112 : 0.074; }
#define WOOD_R(hl) ((hl) * 0.112)
vec2 axis(float a) { return vec2(cos(a), -sin(a)); }
vec2 side(float a) { return vec2(-sin(a), -cos(a)); }
// 点 p から、向き a・長さの半分 hl の棒までの最短の差
vec2 toRod(vec2 p, vec4 A, float hl) {
  vec2 d = p - A.xz, x = axis(A.w);
  return d - x * clamp(dot(d, x), -hl, hl);
}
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
vec4 st(vec2 p) { return textureLod(tState, toUV(p), 0.0); }
vec2 vl(vec4 s) { return s.yz / max(s.x, 8e-4) * smoothstep(2e-4, 1.5e-3, s.x); }
// 流木: 長さに沿った5点で水と底を受け取る。浅い側だけ砂につかえれば、そこを軸に向きが変わる
void rod(int id, vec4 A, vec4 B, vec4 C) {
  float hl = woodL(id), r = WOOD_R(hl);
  vec2 p = A.xz, v = B.xz, ax = axis(A.w), sd = side(A.w), q[5], us[5], ge = vec2(0.0);
  float bed[5], y[5], wet[5], sup[5], Y = 0.0, K = 0.0, sl = dot(C.xy, ax), lo = -9.0;
  for (int i = 0; i < 5; i++) {
    float t = float(i) * 0.5 - 1.0;
    q[i] = p + ax * hl * t;
    vec4 s = st(q[i]);
    bed[i] = s.w;
    y[i] = max(s.x + s.w + 0.15 * r, s.w + 0.9 * r);
    us[i] = mix(vl(s), textureLod(tFoamK, toUV(q[i]), 0.0).zw, 0.75);
    float af = smoothstep(0.15 * r, 0.95 * r, s.x);
    wet[i] = af * smoothstep(0.022, 0.002, A.y + sl * t * hl - s.x - s.w);
    sup[i] = (1.0 - af) * smoothstep(0.012, 0.002, A.y + sl * t * hl - s.w - r);
    Y += y[i] / 5.0;
    K += t * y[i] / (2.5 * hl);
    lo = max(lo, s.w + 0.85 * r - sl * t * hl);
  }
  float lift = 0.0, cr = 0.0;
  for (int i = 0; i < 5; i++) lift = max(lift, bed[i] + 0.9 * r - Y - K * (float(i) * 0.5 - 1.0) * hl);
  {
    vec4 a = st(p + sd * 2.0 * r), b = st(p - sd * 2.0 * r);
    cr = (a.x + a.w - b.x - b.w) / (4.0 * r);
  }
  B.y += max((Y + lift - A.y) * 210.0 - 17.0 * B.y, -9.81) * uDt;
  A.y += B.y * uDt;
  if (A.y < lo) {
    A.y = lo;
    B.y = max(B.y, 0.0);
  }
  vec2 dv = vec2(0.0);
  float dw = 0.0;
  for (int i = 0; i < 5; i++) {
    float t = float(i) * 0.5 - 1.0;
    vec2 vi = v + B.w * t * hl * sd, rel = us[i] - vi, f = vec2(0.0);
    f += ax * dot(rel, ax) * (1.0 - exp(-uDt * wet[i] / 0.32)) + sd * dot(rel, sd) * (1.0 - exp(-uDt * wet[i] / 0.13));
    vec2 g = (bed[4] - bed[0]) / (2.0 * hl) * ax; // 砂や岩の傾きを、ゆっくり滑り落ちる
    f -= 9.81 * (ax * clamp(K, -0.5, 0.5) + sd * clamp(cr, -0.5, 0.5)) * wet[i] * 0.28 * uDt;
    f -= 9.81 * g * sup[i] * smoothstep(0.35, 0.7, length(g)) * uDt;
    for (int j = 0; j < FLOATS; j++) { // アヒルやほかの流木とぶつかる
      bool dk = j < DUCKS;
      if (j == id || (dk ? uShow.x : uShow.y) < 0.5) continue;
      vec4 O = texelFetch(tA, ivec2(j, 0), 0);
      vec2 d = dk ? q[i] - O.xz : toRod(q[i], O, woodL(j));
      float R = r + (dk ? 0.040 : WOOD_R(woodL(j)) + 0.004), l = length(d);
      if (l < R) f += (l > 1e-4 ? d / l : sd) * (R - l) * (dk ? 12.0 : 45.0) * uDt;
    }
    vi += f;
    float sp = length(vi);
    f -= vi * min(1.0, 0.62 * 9.81 * sup[i] * uDt / max(sp, 1e-4));
    dv += f / 5.0;
    dw += t * dot(f, sd) / (2.5 * hl);
  }
  v += dv;
  B.w = clamp(B.w + dw, -6.0, 6.0);
  vec2 lim = vec2(0.90) - hl * abs(ax), over = max(abs(p) - lim, 0.0) * sign(p);
  v -= over * 90.0 * uDt;
  v *= 1.0 - step(1e-5, over * v) * min(6.0 * uDt, 1.0);
  p = clamp(p + clamp(v, -2.5, 2.5) * uDt, -lim - 0.06, lim + 0.06);
  vec2 g = C.xy, gv = C.zw;
  gv += ((ax * clamp(K, -0.9, 0.9) + sd * clamp(cr, -0.6, 0.6) * 0.5 - g) * 260.0 - 20.0 * gv) * uDt;
  g += gv * uDt;
  oA = vec4(p.x, A.y, p.y, mod(A.w + B.w * uDt, 6.2831853));
  oB = vec4(v.x, clamp(B.y, -2.0, 2.0), v.y, B.w);
  oC = vec4(clamp(g, -1.2, 1.2), gv);
}
void main() {
  int id = int(gl_FragCoord.x);
  float r = 0.032, draft = DRAFT_D;
  vec3 rn = hash3(ivec2(id, 7), 3);
  if (uInit > 0.5) {
    int w = id - DUCKS;
    vec2 p = w < 0 ? vec2(-0.50 + 0.16 * float(id), -0.46 + 0.44 * float(id)) :
        w == 0 ? vec2(0.02, 0.30) : w == 1 ? vec2(-0.36, -0.20) : vec2(0.10, -0.56);
    vec4 s = st(p);
    oA = vec4(p.x, s.x + s.w + 0.01, p.y, w < 0 ? 0.6 + 2.4 * rn.x : w == 0 ? 1.15 : w == 1 ? 2.3 : 0.5);
    oB = vec4(0.0);
    oC = vec4(0.0);
    return;
  }
  ivec2 c = ivec2(id, 0);
  vec4 A = texelFetch(tA, c, 0), B = texelFetch(tB, c, 0), C = texelFetch(tC, c, 0);
  if (id >= DUCKS) {
    rod(id, A, B, C);
    return;
  }
  vec2 p = A.xz, v = B.xz;
  // 物の大きさの範囲で水面をならして受け取る
  vec4 s0 = st(p), sx = st(p + vec2(r, 0.0)), sX = st(p - vec2(r, 0.0)), sz = st(p + vec2(0.0, r)), sZ = st(p - vec2(0.0, r));
  float h = 0.4 * s0.x + 0.15 * (sx.x + sX.x + sz.x + sZ.x), bed = max(s0.w, 0.25 * (sx.w + sX.w + sz.w + sZ.w)), eta = 0.4 *
      (s0.x + s0.w) + 0.15 * (sx.x + sx.w + sX.x + sX.w + sz.x + sz.w + sZ.x + sZ.w);
  vec2 ge = vec2(sx.x + sx.w - sX.x - sX.w, sz.x + sz.w - sZ.x - sZ.w) / (2.0 * r), gb =
      textureLod(tBedN, toUV(p), 5.0).xy, us = mix(vl(s0), texture(tFoamK, toUV(p)).zw, 0.75);
  // 浮いている割合と、底に載っている割合
  float afl = smoothstep(0.15 * draft, 0.9 * draft, h), sup = 1.0 - smoothstep(0.1 * draft, 1.05 * draft, h);
  float foam = texture(tVol, toUV(p)).x, yT = max(eta + 0.12 * foam, bed + draft), wet = afl *
      smoothstep(0.022, 0.002, A.y - yT);
  // 上下: 浮力のばね。水が急に下がれば落ちる
  float w = 17.0, ay = max((yT - A.y) * w * w - 2.0 * 0.34 * w * B.y, -9.81);
  B.y += ay * uDt;
  A.y += B.y * uDt;
  float lo = bed + draft * 0.92;
  if (A.y < lo) {
    A.y = lo;
    B.y = max(B.y, -0.25 * B.y);
  }
  if (A.y > yT + 0.06) B.y = min(B.y, 0.0);
  // 水平: 水に引かれ、波の斜面を滑り、浅い所では底にこすれて止まる
  vec2 rel = us - v;
  v += rel * (1.0 - exp(-uDt * wet / 0.15));
  v -= 9.81 * clamp(ge, -0.6, 0.6) * wet * 0.32 * uDt;
  // 岩に当たったら登らない
  float sb = length(gb);
  v -= 9.81 * gb / (1.0 + sb * sb) * sup * smoothstep(0.35, 0.8, sb) * uDt;
  float into = dot(v, gb) / max(sb, 1e-3);
  if (into > 0.0) v -= gb / max(sb, 1e-3) * into * sup * smoothstep(0.35, 0.9, sb);
  float sp = length(v), mu = 0.42;
  if (sp > 1e-4) v *= max(0.0, 1.0 - mu * 9.81 * sup * uDt / sp);
  for (int j = 0; j < FLOATS; j++) {
    bool dj = j < DUCKS;
    if (j == id || (dj ? uShow.x : uShow.y) < 0.5) continue;
    vec4 O = texelFetch(tA, ivec2(j, 0), 0);
    vec2 d = dj ? p - O.xz : toRod(p, O, woodL(j));
    float R = dj ? 0.078 : 0.040 + WOOD_R(woodL(j)), l = length(d);
    if (l < R) v += (l > 1e-4 ? d / l : vec2(1.0, 0.0)) * (R - l) * 60.0 * uDt;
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
  float wt = 12.0;
  gv += ((gT - g) * wt * wt - 2.0 * 0.20 * wt * gv) * uDt;
  gv += clamp(rel, -1.5, 1.5) * wet * 30.0 * uDt;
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
// 場所ごとのゆるい曲がり。同じ形でも3本が違って見える
const WOOD_BEND = /* glsl */ `
vec3 woodBend(vec3 p, int w, out float s) {
  s = woodL(DUCKS + w) / 0.17;
  float k = w == 0 ? 0.0 : w == 1 ? 2.2 : -3.4;
  if (w == 1) p.xz = -p.xz; // 向きを半回転して、同じ形に見せない
  p.z += k * p.x * p.x;
  return p * s;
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
export const WOOD_VS =
  COMMON +
  POSE +
  WOOD_BEND +
  /* glsl */ `
in vec3 position;
in vec3 normal;
uniform mat4 uMVP;
out vec3 vP;
out vec3 vN;
out vec3 vL;
flat out int vId;
void main() {
  vId = gl_InstanceID + DUCKS;
  vec4 A = texelFetch(tA, ivec2(vId, 0), 0), C = texelFetch(tC, ivec2(vId, 0), 0);
  mat3 R = pose(A, C);
  float s;
  vL = position;
  vP = A.xyz + R * woodBend(position, gl_InstanceID, s);
  vec3 n = normal;
  float bx = position.x;
  if (gl_InstanceID == 1) {
    n.xz = -n.xz;
    bx = -bx;
  }
  n.x -= n.z * (gl_InstanceID == 0 ? 0.0 : gl_InstanceID == 1 ? 4.4 : -6.8) * bx;
  vN = R * normalize(n);
  gl_Position = uMVP * vec4(vP, 1.0);
}`;
// 位置バッファへ: 泡や飛沫との前後関係を正しくする(w = 7 は浮かぶ物)
export const FLOAT_POS_FS =
  COMMON +
  /* glsl */ `
in vec3 vP;
in vec3 vN;
in vec3 vL;
flat in int vId;
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outN;
void main() {
  outP = vec4(vP, 7.0);
  outN = vec4(0.0);
}`;

export const FLOAT_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  /* glsl */ `
in vec3 vP;
in vec3 vN;
in vec3 vL;
flat in int vId;
out vec4 outColor;
uniform int uWood;
uniform sampler2D tGPos;
float el(vec3 p, vec3 c, vec3 r) { return length((p - c) / r); }
void main() {
  vec3 ray = vP - uCam;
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
  float wd = smoothstep(0.010, -0.002, vP.y - s.w); // 水に浸かって色が濃くなる割合
  if (uWood == 1) { // 日と潮にさらされた銀灰色の木肌。木目とひびは長さの向きに走る
    vec3 L = vL;
    float a = atan(L.y - 0.007 * cos(L.x * 15.0 + 0.6), L.z - 0.011 * sin(L.x * 11.0 - 0.4)), px = gPx / 0.0010, k = float(vId) *
        3.7;
    vec2 q = vec2(L.x * 9.0 + k, a * 1.9 + 0.35 * sin(L.x * 30.0 + k));
    float g1 = fbm(q * vec2(1.0, 3.0), ivec2(0), 4, 0.6, 61), g2 = gnoise(vec2(L.x * 22.0 + k, a * 16.0), ivec2(0), 62);
    float cr = smoothstep(0.10, 0.02, abs(gnoise(q * vec2(0.9, 2.3) + 7.0, ivec2(0), 63))) *
        smoothstep(0.0, 0.35, gnoise(q * 0.8, ivec2(0), 64));
    float kn = length(vec2(L.x - 0.045, (a - 0.75) * 0.014)) / 0.011, fine = smoothstep(2.2, 0.7, px);
    alb = mix(vec3(0.345, 0.310, 0.262), vec3(0.470, 0.430, 0.370), sat(0.5 + 0.7 * g1));
    alb = mix(alb, vec3(0.330, 0.235, 0.150), 0.55 * smoothstep(0.1, 0.6, gnoise(vec2(L.x * 6.0 + k, a * 0.8), ivec2(0), 65)));
    alb *= 1.0 + 0.24 * g2 * fine;
    alb = mix(alb, vec3(0.085, 0.066, 0.050), 0.80 * cr * mix(0.5, 1.0, fine));
    alb *= mix(0.62 + 0.20 * sin(kn * 9.0), 1.0, smoothstep(0.7, 1.5, kn));
    // 折れ口の年輪
    alb = mix(alb, vec3(0.300, 0.215, 0.140) * (0.8 + 0.3 * sin(length(L.yz) * 2600.0)), smoothstep(0.1585, 0.1635, abs(L.x)));
    alb *= mix(vec3(1.0), vec3(0.46, 0.41, 0.36), max(wd, 0.45)); // 波をかぶっているので、水面より上も少し湿っている
    vec3 t = cross(n, vec3(0.0, 1.0, 0.0));
    n = normalize(n + (0.16 * g2 * fine + 0.25 * g1) * t / max(length(t), 0.2));
    gloss = mix(18.0, 70.0, wd);
    spec = mix(0.05, 0.30, wd);
    f0 = mix(0.015, 0.045, wd);
    wrapK = 0.05;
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
  float lit = mix(bl.x, 1.0, 0.3), up = smoothstep(-0.012, 0.030, vP.y - s.w), ao = mix(0.55, 1.0, up);
  float nl = dot(n, uSun), dif = max((nl + wrapK) / (1.0 + wrapK), 0.0);
  vec3 bounce = (uScene == 0 ? vec3(0.22, 0.18, 0.13) : vec3(0.09, 0.11, 0.09)) * uSunColor * uSun.y * 0.35 *
      max(0.5 - 0.6 * n.y, 0.0);
  vec3 col = alb * (uSunColor * lit * dif * 0.80 + irradiance(n) * ao * mix(bl.y, 1.0, 0.5) + bounce * ao) + tr * uSunColor *
      lit * (0.6 * pow(max(dot(-V, uSun), 0.0), 2.0) + 0.25 * max(0.3 - nl, 0.0));
  vec3 H = normalize(V + uSun);
  float wetl = mix(1.35, 1.0, up);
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
uniform int uWood;
flat out vec4 vC;
flat out float vHl;
void main() {
  int id = gl_InstanceID + uWood * DUCKS;
  vec4 A = texelFetch(tA, ivec2(id, 0), 0);
  vHl = uWood == 1 ? woodL(id) : 0.0;
  vec3 b = position * (uWood == 1 ? vec3(2.0 * vHl + 0.10, 0.12, 0.14) : vec3(0.27, 0.135, 0.27));
  vec2 x = axis(A.w), z = side(A.w);
  vC = A;
  gl_Position = uMVP * vec4(A.xyz + (uWood == 1 ? vec3(x.x * b.x + z.x * b.z, b.y, x.y * b.x + z.y * b.z) : b), 1.0);
}`;
export const SHADOW_FS =
  COMMON +
  DEF +
  /* glsl */ `
flat in vec4 vC;
flat in float vHl;
out vec4 outColor;
uniform sampler2D tGPos, tBedL;
uniform vec3 uSun;
uniform int uWood;
void main() {
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy), 0);
  if (g.w < 0.5 || g.w > 2.5) discard;
  vec3 d = g.xyz - vC.xyz;
  vec2 sd = -normalize(uSun.xz), q = vec2(dot(d.xz, sd), dot(d.xz, vec2(-sd.y, sd.x)));
  float a, k = length(uSun.xz) / max(uSun.y, 0.25);
  if (uWood == 1) {
    float r = WOOD_R(vHl);
    a = max(0.42 * textureLod(tBedL, toUV(g.xz), 3.0).x *
        smoothstep(1.5 * r, 0.6 * r, length(toRod(g.xz - sd * r * k * 0.9, vC, vHl))), 0.36 *
        smoothstep(1.9 * r, 0.7 * r, length(toRod(g.xz, vC, vHl)))) * smoothstep(0.07, 0.02, abs(d.y));
  } else {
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
  // 流木は両端と中央の3点
  int v = gl_VertexID - DUCKS, id = v < 0 ? gl_VertexID : DUCKS + v / 3;
  bool duck = v < 0;
  vec4 A = texelFetch(tA, ivec2(id, 0), 0), B = texelFetch(tB, ivec2(id, 0), 0);
  float t = duck ? 0.0 : float(v % 3 - 1) * 0.8 * woodL(id);
  vec2 p = A.xz + axis(A.w) * t;
  float r = length(B.xz + B.w * t * side(A.w) - textureLod(tFoamK, toUV(p), 0.0).zw);
  vI = vec3(clamp(-B.y * (duck ? 6.0 : 4.0) + (duck ? 1.6 : 0.9) * r, -2.5, 2.5), 0.0, 0.0) *
      ((duck ? uShow.x : uShow.y) > 0.5 ? 1.0 : 0.0);
  gl_Position = vec4(toUV(p) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = (duck ? 0.030 : 0.020) * 2.0 * uTexel;
}`;
