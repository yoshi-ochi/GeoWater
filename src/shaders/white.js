import { COMMON, NOISE } from './common.js';
import { BREAKER_FN } from './breaker.js';

// 泡と飛沫。どちらも 1 粒ずつ位置と速度を持ち、水の流れに運ばれる。
// P = (x, y, z, 残り寿命), V = (速度 xyz, 種類 + 乱数)。種類 1 = 空中の飛沫, 2 = 水面の泡(V.y は経過時間), 4 = 岩や砂に落ちた瞬間
const KIND = /* glsl */ `
#define SPRAY 1
#define FOAM 2
#define WET 4
float dropR(float s) { return 0.00046 * pow(1.0 - 0.985 * s, -0.40); } // 粒径はべき則。小さいほど多い
float raftR(float s) { return mix(0.0034, 0.0072, s * s); }
`;

// 小さな渦の速度場(50cm タイル)。RG = 回る流れ, BA = 湧き出しから縁へ寄せる流れ(泡が網目になる原因)
export const EDDY_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
float ps(vec2 u) {
  return gnoise(u * 6.0, ivec2(6), 5) / 6.0 + 0.55 * gnoise(u * 13.0, ivec2(13), 6) / 13.0 + 0.30 *
      gnoise(u * 27.0, ivec2(27), 7) / 27.0;
}
vec2 cv(vec2 u, float n, int sd) {
  Cell c = worley(u * n, ivec2(int(n)), 0.95, sd);
  vec2 d = -c.d;
  float l = length(d);
  return d / max(l, 1e-3) * smoothstep(0.0, 0.18, l) * smoothstep(0.02, 0.16, c.edge);
}
void main() {
  float e = 0.002;
  vec2 g = vec2(ps(vUv + vec2(e, 0.0)) - ps(vUv - vec2(e, 0.0)), ps(vUv + vec2(0.0, e)) - ps(vUv - vec2(0.0, e))) / (2.0 * e);
  vec2 w = vUv + 0.035 * vec2(gnoise(vUv * 7.0, ivec2(7), 21), gnoise(vUv * 7.0, ivec2(7), 22));
  outColor = vec4(g.y, -g.x, cv(w, 7.0, 11) + 0.8 * cv(w, 15.0, 12));
}`;

// 気泡の塊の型(8 x 8 通り)。R = 泡の丸み, G = 覆う範囲
export const RAFT_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 g = vUv * 8.0;
  ivec2 id = ivec2(floor(g));
  vec2 p = (fract(g) - 0.5) * 2.0;
  float h = 0.0, c = 0.0;
  for (int i = 0; i < 26 + uZero; i++) {
    vec3 r = hash3(id * 64 + ivec2(i, 0), 3), r2 = hash3(id * 64 + ivec2(i, 1), 4);
    float a = r.x * 6.283, d = sqrt(r.y) * 0.74, R = mix(0.10, 0.33, r.z * r.z * r.z);
    vec2 q = vec2(cos(a), sin(a)) * d - p;
    float l = length(q) / R;
    if (l < 1.0) {
      float dome = sqrt(1.0 - l * l);
      h = max(h, dome * (0.45 + 0.55 * R / 0.33) * (0.75 + 0.25 * r2.x));
    }
    c = max(c, smoothstep(1.02, 0.80, l));
  }
  outColor = vec4(h * c, c, 0.0, 1.0);
}`;

export const WHITE_FS =
  COMMON +
  NOISE +
  BREAKER_FN +
  KIND +
  /* glsl */ `
layout(location=0) out vec4 outP;
layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tState, tSurf, tFoam, tFoamK, tFlowUV, tMap, tEddy, tBedN;
uniform float uDt, uTime, uSpray, uFoamGain, uFoamLife;
uniform int uFrame, uScene;
vec2 vel(vec4 s) { return s.yz / max(s.x, 1e-3); }
float M(vec2 uv, float l) { return textureLod(tMap, uv, l).g; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  int kind = P.w > 0.0 ? int(V.w) : 0;
  float s = fract(V.w) / 0.98;
  if (kind == WET) {
    P.w = 0.0;
    kind = 0;
  }
  if (kind == SPRAY) {
    float r = dropR(s);
    vec2 uv0 = toUV(P.xz);
    V.y -= 9.81 * uDt;
    V.xyz *= exp(-uDt * (0.18 / (r * 1000.0) + 0.15));
    P.xyz += V.xyz * uDt;
    P.w -= uDt;
    P.z = mod(P.z + 1.0, 2.0) - 1.0;
    vec2 uv = toUV(P.xz);
    vec4 q = textureLod(tState, uv, 0.0), sf = textureLod(tSurf, uv, 0.0);
    if (P.x > 1.0 || P.x < -1.2) P.w = 0.0;
    else if (P.y < sf.w) {
      vec3 h = hash3(c + ivec2(uFrame * 3, 0), uFrame + 77);
      // 水に落ちた粒は波紋を立て、一部が泡になる
      if (q.x > 0.003) {
        if (h.x < 0.30) {
          P.w = 0.35 + 1.5 * h.y * h.y;
          V = vec4(V.x * 0.3, -1.0, V.z * 0.3, float(FOAM) + 0.98 * h.z * h.z * 0.6);
        } else {
          V.w = float(WET) + fract(V.w);
          P.w = 1.0;
        }
      }
      // 岩で跳ね返るか、ぬらす
      else {
        vec4 b = textureLod(tBedN, uv, 0.0);
        vec3 n = normalize(vec3(-b.x, 1.0, -b.y));
        float vn = dot(V.xyz, n);
        if (n.y < 0.75 && vn < -0.5 && h.x < 0.45) {
          V.xyz = (V.xyz - 1.35 * vn * n) * 0.45;
          P.xyz += n * 0.004;
          P.y = max(P.y, sf.w + 0.003);
        } else {
          V.w = float(WET) + fract(V.w);
          P.w = 1.0;
        }
      }
    }
  } else if (kind == FOAM) {
    vec2 uv = toUV(P.xz);
    vec4 q = textureLod(tState, uv, 0.0), F = textureLod(tFoam, uv, 0.0);
    float age = max(V.y, 0.0) + uDt;
    // 厚い泡や模様と同じ表面の速さで進む
    float mob = smoothstep(1.5e-4, 2.2e-3, q.x) * (uScene == 1 ? F.z : 1.0);
    vec4 Kf = textureLod(tFoamK, uv, 0.0);
    vec2 u = Kf.zw * smoothstep(1.5e-4, 2.2e-3, q.x) * (1.0 + 0.06 * (s - 0.5));
    // 計算格子より小さい渦。湧き出しで押しのけられ、縁に集まって網目になる
    vec4 fu = textureLod(tFlowUV, uv, 0.0);
    float k = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0));
    vec4 e = mix(textureLod(tEddy, (P.xz - fu.xy) * 2.0, 0.0), textureLod(tEddy, (P.xz - fu.zw) * 2.0 + vec2(0.37, 0.61), 0.0),
        k), e2 = textureLod(tEddy, P.xz * 0.9 + vec2(uTime * 0.05, 0.3 * sin(uTime * 0.4)), 0.0);
    float tb = sqrt(sat(F.x));
    vec2 w = u + mob * ((0.018 + 0.20 * tb) * (e.xy + 0.7 * e2.xy) + (0.020 + 0.095 * tb) * smoothstep(0.10, 0.5, age) * e.zw);
    // 泡どうしは表面張力で寄り集まり、詰まりすぎると押し合う
    vec2 px = 1.0 / vec2(textureSize(tMap, 0));
    vec2 o3 = px * 9.0, o5 = px * 26.0;
    vec2 g3 = vec2(M(uv + vec2(o3.x, 0.0), 3.0) - M(uv - vec2(o3.x, 0.0), 3.0), M(uv + vec2(0.0, o3.y), 3.0) -
        M(uv - vec2(0.0, o3.y), 3.0)), g5 = vec2(M(uv + vec2(o5.x, 0.0), 4.5) - M(uv - vec2(o5.x, 0.0), 4.5),
        M(uv + vec2(0.0, o5.y), 4.5) - M(uv - vec2(0.0, o5.y), 4.5));
    float den = M(uv, 3.0);
    w += mob * (g3 * mix(0.085, -0.030, smoothstep(0.55, 0.92, den)) + g5 * 0.030);
    V.xz = mix(V.xz, w, 1.0 - exp(-uDt * mix(8.0, 40.0, mob)));
    P.xz += V.xz * uDt;
    P.z = mod(P.z + 1.0, 2.0) - 1.0;
    V.y = age;
    float fl = 1.0, keep = 0.0;
    if (uScene == 1) {
      fl = F.z;
      keep = F.z * F.w * smoothstep(0.60, 0.22, length(Kf.zw));
    }
    P.w -= uDt * (6.0 * (1.0 - fl) + (0.75 + 0.9 * (1.0 - smoothstep(0.1, 0.6, den))) * (1.0 - 0.8 * keep) + 1.6 * (1.0 - mob) +
        0.10 * min(length(textureLod(tFoamK, uv + vec2(0.006, 0.0), 0.0).zw -
        textureLod(tFoamK, uv - vec2(0.006, 0.0), 0.0).zw) / 0.027, 60.0));
    P.y = textureLod(tSurf, toUV(P.xz), 0.0).w;
    if (P.x < -1.22 || P.x > 1.0) P.w = 0.0;
  } else {
    vec3 r = hash3(c + ivec2(uFrame * 7, 0), uFrame), r2 = hash3(c + ivec2(0, uFrame * 5), uFrame + 9), r3 =
        hash3(c + ivec2(uFrame * 3, uFrame), uFrame + 21);
    int m = (c.x + c.y * 3 + uFrame) & 3;
    if (m < 2) { // 砕ける波の面から
      float z = r.x * 2.0 - 1.0;
      Front f = getFront(m, z);
      if (f.w > 0.06 && f.e > 0.05 && f.e < 9.0 && f.x < 1.2) {
        // 水はかたまりごとに千切れる
        float q = mix(0.12, 0.97, r.y), wh = curlFoam(f, q, 1.0) * f.w * smoothstep(0.012, 0.05, f.J), sg = sqrt(9.81 * f.J);
        vec4 n = textureLod(tEddy, vec2(q * 0.35, z * 0.9 + uTime * 0.2), 2.0);
        float lump = smoothstep(-0.5, 0.9, n.x + n.y);
        vec2 a = curveAt(q, f.e, f.P);
        vec3 jt = jetAt(a, f.e, f.P);
        float ps = wh * uSpray * 0.42 * (0.25 + 1.3 * lump) * smoothstep(7.0, 1.2, f.e), pf = wh * uFoamGain * 0.75;
        if (r.z < ps) {
          vec2 a2 = curveAt(q + 0.01, f.e, f.P);
          vec2 tg = a2 - a, nn = normalize(vec2(-tg.y, tg.x) + 1e-5);
          float k = r2.x * r2.x;
          P = vec4(f.x + a.x * f.J, f.yt + a.y * (f.yc - f.yt), z, 2.0);
          P.xy += nn * 0.004;
          V.xyz = vec3(f.v + jt.x * sg, jt.y * sg, 0.0);
          V.xy += nn * sg * (0.10 + 0.85 * k * (0.4 + lump));
          vec3 jt2 = hash3(ivec2(floor(vec2(q * 26.0, z * 30.0))), int(floor(uTime * 16.0 + r3.z * 0.3))) - 0.5;
          V.xyz += (jt2 * vec3(0.55, 0.60, 0.85) * (0.3 + 0.7 * r3.x) + (r3 - 0.5) * 0.16) * sg;
          V.y += sg * 0.25 * lump * r2.z;
          V.w = float(SPRAY) + 0.98 * r2.y;
        } else if (r.z < ps + pf) {
          float x0 = f.x + (q * CURL_LEN - CURL_BACK) * f.J;
          P = vec4(x0, 0.0, z, uFoamLife * (0.16 + 0.55 * r2.x + 2.3 * pow(r2.x, 7.0)));
          V = vec4(f.v, 0.001, 0.0, float(FOAM) + 0.98 * r2.y);
        }
      }
    } else { // 岩への衝突、段波、遡上の先端、浮いてきた気泡
      vec2 uv = r.xy;
      uv.x = mix(0.06, 1.0, uv.x);
      vec4 K = textureLod(tFoamK, uv, 0.0);
      for (int i = 0; i < 7 && r.z >= K.y * uSpray * uDt; i++) {
        vec2 u2 = fract(uv + vec2(0.7549, 0.5698) * float(i + 1));
        u2.x = mix(0.06, 1.0, u2.x);
        vec4 K2 = textureLod(tFoamK, u2, 0.0);
        if (K2.y > K.y) {
          K = K2;
          uv = u2;
        }
      }
      vec2 p = toWorld(uv);
      if (r.z < K.y * uSpray * uDt) {
        vec4 q = textureLod(tState, uv, 0.0), b = textureLod(tBedN, uv, 1.0);
        vec2 u = vel(q), b3 = textureLod(tBedN, uv, 3.0).xy;
        K.z = min(0.50 + 2.30 * max(dot(u, b3) / max(length(b3), 0.35), 0.0) + 0.25 * length(u), 3.1);
        /* 噴き上がる速さ */ vec3 n = normalize(vec3(-b.x, 1.0, -b.y));
        vec4 ed = textureLod(tEddy, p * 2.2 + uTime * 0.12, 1.5);
        float fin = pow(sat(0.55 + 0.75 * ed.x), 2.0), k = r2.x;
        P = vec4(p.x, textureLod(tSurf, uv, 0.0).w + 0.004, p.y, 2.0); // 水の筋ごとに向きと勢いをそろえる。筋の中は速さだけが違うので、根元から先へ連なって伸びてからちぎれる
        ivec2 id = ivec2(floor(p * 34.0));
        int tk = int(floor(uTime * 14.0 + hash3(id, 5).x));
        vec3 j1 = hash3(id, tk), j2 = hash3(id + 911, tk);
        float pw = pow(j1.x, 1.4) * (0.50 + 0.75 * fin), al = 0.12 + 0.88 * pow(k, 1.6);
        if (j2.y < 0.30) {
          outP = vec4(0.0);
          outV = vec4(0.0);
          return;
        }
        V.xyz = vec3(u.x, 0.0, u.y) * 0.42 + (n * 0.30 * j2.x + vec3(j1.y - 0.5, 0.0, j1.z - 0.5) * 0.62) * K.z * al *
            (0.4 + pw) + vec3(0.0, K.z * (0.22 + 0.95 * pw) * al, 0.0) + (r3 - 0.5) * 0.07 * K.z;
        V.w = float(SPRAY) + 0.98 * r2.y;
      } else if (r2.z < K.x * uFoamGain * uDt) {
        P = vec4(p.x, 0.0, p.y, uFoamLife * (0.14 + 0.55 * r2.x + 2.1 * pow(r2.x, 7.0)));
        V = vec4(K.z, 0.001, K.w, float(FOAM) + 0.98 * r2.y);
      }
    }
  }
  outP = P;
  outV = V;
}`;

const PT = /* glsl */ `uniform sampler2D tPos, tVel; ivec2 cell() { int n = textureSize(tPos, 0).x; return ivec2(gl_VertexID % n, gl_VertexID / n); }
#define CULL { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
`;
// ---- 泡の地図: 気泡の塊を水面の座標に置く(重なりは高い方を残すので、泡どうしの境目が出る) ----
export const MAP_VS =
  COMMON +
  KIND +
  PT +
  /* glsl */ `
uniform float uTexel;
uniform sampler2D tSurf;
flat out vec4 vR;
flat out vec3 vI;
flat out vec3 vL;
void main() {
  ivec2 c = cell();
  vec4 P = texelFetch(tPos, c, 0);
  vec4 V = texelFetch(tVel, c, 0);
  vR = vec4(0.0);
  vI = vec3(0.0);
  vL = vec3(0.0);
  if (P.w <= 0.0 || int(V.w) != FOAM) CULL
  // 斜面に貼ったとき丸く見えるよう、傾きの分だけ縮めて描く
  vec2 g = textureLod(tSurf, toUV(P.xz), 0.0).xy;
  float gl = length(g);
  vL = vec3(g * vec2(1.0, -1.0) / max(gl, 1e-3), pow(1.0 + gl * gl, 0.42) - 1.0);
  float s = fract(V.w) / 0.98, age = max(V.y, 0.0), a = fract(s * 57.31) * 6.283;
  float f = smoothstep(0.0, 0.7, P.w);
  vR = vec4(cos(a), sin(a), floor(vec2(fract(s * 91.7), fract(s * 37.3)) * 8.0));
  vI = vec3(f, exp(-age * 0.9), s);
  gl_Position = vec4(toUV(P.xz) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = max(raftR(s) * mix(0.72, 1.0, f) * smoothstep(0.0, 0.05, age + 0.02) * 2.0 * uTexel, 1.5);
}`;
export const MAP_FS =
  COMMON +
  /* glsl */ `
uniform sampler2D tRaft;
flat in vec4 vR;
flat in vec3 vI;
flat in vec3 vL;
out vec4 outColor;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  q += vL.xy * dot(q, vL.xy) * vL.z;
  q = mat2(vR.x, vR.y, -vR.y, vR.x) * q;
  if (dot(q, q) > 0.25) discard;
  vec4 t = textureLod(tRaft, (vR.zw + clamp(q + 0.5, 0.02, 0.98)) / 8.0, 2.0);
  // 古い塊は小さな泡から消える
  float th = 1.0 - vI.x;
  float c = smoothstep(th * 0.9, th * 0.9 + 0.35, t.r + 0.25 * t.g) * t.g;
  if (c < 0.01) discard;
  outColor = vec4(t.r * c, c, c * vI.y, 1.0);
}`;

// ---- 落ちた粒: 波紋・ぬれ・水量として面に返す ----
export const IMPACT_VS =
  COMMON +
  KIND +
  PT +
  /* glsl */ `
uniform float uTexel;
flat out vec3 vI;
void main() {
  ivec2 c = cell();
  vec4 P = texelFetch(tPos, c, 0);
  vec4 V = texelFetch(tVel, c, 0);
  vI = vec3(0.0);
  int k = int(V.w);
  if (P.w <= 0.0 || !(k == WET || (k == FOAM && V.y < -0.5))) CULL
  float r = k == WET ? dropR(fract(V.w) / 0.98) : 0.0015;
  vI = vec3(r * 1000.0, 1.0, r * r * r * 4.19 * 2.5e4);
  gl_Position = vec4(toUV(P.xz) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = max(r * 5.0 * uTexel, 2.5);
}`;
export const IMPACT_FS =
  COMMON +
  /* glsl */ `
flat in vec3 vI;
out vec4 outColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d = dot(q, q);
  if (d > 1.0) discard;
  float w = 1.0 - d;
  outColor = vec4(vI.x * w, vI.y * w, vI.z * w, 1.0);
}`;

// ---- 細かな波紋: 流れに運ばれ、岩や汀線で跳ね返る波動方程式。R = 高さ, G = 上下の速さ ----
export const WAVELET_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tRip, tState, tImpact, tFoam, tEddy;
uniform float uDt, uTime, uFirst;
void main() {
  vec4 s = textureLod(tState, vUv, 0.0);
  if (s.x < 0.0012) {
    outColor = vec4(0.0);
    return;
  }
  vec2 u = s.yz / max(s.x, 1e-3), e = 1.0 / vec2(textureSize(tRip, 0)), b = vUv - uDt * u / DOM_SIZE;
  vec2 c = textureLod(tRip, b, 0.0).xy;
  float l = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = (i < 2 ? vec2(i == 0 ? 1.0 : -1.0, 0.0) : vec2(0.0, i == 2 ? 1.0 : -1.0)) * e;
    float wet = step(0.0012, textureLod(tState, b + o * 1.5, 0.0).x);
    l += (textureLod(tRip, b + o, 0.0).x - c.x) * wet;
  }
  float dx = DOM_SIZE.y / float(textureSize(tRip, 0).y), cc = min(9.81 * s.x, 0.085);
  float v = c.y + uDt * cc * l / (dx * dx);
  float T = textureLod(tFoam, vUv, 0.0).x;
  if (uFirst > 0.5) {
    v -= textureLod(tImpact, vUv, 0.0).r * 0.016;
    vec4 n = textureLod(tEddy, toWorld(vUv) * 2.0 + fract(floor(uTime * 60.0) * vec2(0.754, 0.569)), 0.0);
    v += n.x * 0.05 * smoothstep(0.02, 0.5, T) * smoothstep(0.003, 0.012, s.x);
  }
  v *= exp(-uDt * (1.3 + 0.004 / max(s.x, 0.002)));
  float h = (c.x + uDt * v) * exp(-uDt * 0.25);
  h += 0.02 * l * 0.25;
  h = clamp(h, -0.3 * s.x, 0.3 * s.x);
  outColor = vec4(clamp(h, -0.012, 0.012), clamp(v, -0.5, 0.5), 0.0, 1.0);
}`;
export { KIND, PT };
