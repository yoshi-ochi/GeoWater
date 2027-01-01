import { COMMON } from './common.js';
import { GRADE } from './render.js';

// 間のコマを補う(src/tween.js)。完成した絵を2枚(A = 前, B = 今)残し、画面に出すときに、水の速さとカメラの動きの分だけずらして混ぜる

// 1) 描画結果を1枚にまとめ、位置と一緒に残す
export const KEEP_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
layout(location=0) out vec4 outC;
layout(location=1) out vec4 outP;
uniform sampler2D tShade, tPos, tSpr, tFVol;
uniform vec3 uGradeLow, uGradeHigh;
uniform float uExposure;
` +
  GRADE +
  /* glsl */ `
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 col = texelFetch(tShade, c, 0), fv = textureLod(tFVol, vUv, 0.0), sp = textureLod(tSpr, vUv, 0.0);
  if (fv.a > 0.004) col = mix(col, vec4(grade(fv.rgb / fv.a), 1.0), min(fv.a, 1.0));
  if (sp.a > 0.004) col = mix(col, vec4(grade(sp.rgb / sp.a), 1.0), 1.0 - exp(-sp.a));
  outC = col;
  outP = texelFetch(tPos, c, 0);
}`;

const go = (k) => /* glsl */ `
vec2 go${k}(mat4 M, vec2 d, inout vec4 Q) {
  for (int i = 0; i < 3 + uZero; i++) {
    vec4 P = textureLod(tP${k}, vUv + d, 0.0);
    if (P.w < 0.5) break;
    Q = P;
    d = proj(M, P.xyz) - proj(uNow, P.xyz);
  }
  return d;
}
`;
const LOOK = /* glsl */ `
vec4 look(vec2 uv, vec2 r) {
  vec4 m = textureLod(tC, uv, 0.0);
  vec4 nw = textureLod(tC, uv + r * vec2(-0.5, -0.5), 0.0), ne = textureLod(tC, uv + r * vec2(0.5, -0.5), 0.0), sw =
      textureLod(tC, uv + r * vec2(-0.5, 0.5), 0.0), se = textureLod(tC, uv + r * vec2(0.5, 0.5), 0.0);
  float a = L(nw), b = L(ne), c = L(sw), d = L(se), e = L(m);
  float mn = min(e, min(min(a, b), min(c, d))), mx = max(e, max(max(a, b), max(c, d)));
  vec4 col = m;
  if (mx - mn > max(0.06, mx * 0.14)) {
    vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d));
    float rd = max((a + b + c + d) * 0.03, 1.0 / 128.0);
    dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + rd), -6.0, 6.0) * r;
    vec4 A = 0.5 * (textureLod(tC, uv - dir / 6.0, 0.0) + textureLod(tC, uv + dir / 6.0, 0.0));
    vec4 B = A * 0.5 + 0.25 * (textureLod(tC, uv - dir * 0.5, 0.0) + textureLod(tC, uv + dir * 0.5, 0.0));
    float lb = L(B);
    col = (lb < mn || lb > mx) ? A : B;
  } else { col.rgb += (m.rgb - 0.25 * (nw + ne + sw + se).rgb) * 0.45 * m.a; }
  return col;
}
`;

// 元の画素の間を読んでも、細部がぼけない補間(Catmull-Rom。両脇は2点ずつまとめて読む)
const cubic = (k) => /* glsl */ `
vec4 cubic${k}(vec2 uv) {
  vec2 n = vec2(textureSize(tC${k}, 0)), p = uv * n, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f *
      (-0.5 + 0.5 * f), w = w1 + w2;
  vec2 a = (c - 1.0) / n, b = (c + w2 / w) / n, d = (c + 2.0) / n;
  vec4 m = textureLod(tC${k}, b, 0.0), l = textureLod(tC${k}, vec2(a.x, b.y), 0.0), r = textureLod(tC${k}, vec2(d.x, b.y), 0.0), t =
      textureLod(tC${k}, vec2(b.x, a.y), 0.0), u = textureLod(tC${k}, vec2(b.x, d.y), 0.0);
  vec4 o = m * (w.x * w.y) + l * (w0.x * w.y) + r * (w3.x * w.y) + t * (w.x * w0.y) + u * (w.x * w3.y);
  o /= w.x * w.y + (w0.x + w3.x) * w.y + (w0.y + w3.y) * w.x;
  vec4 lo = min(m, min(min(l, r), min(t, u))), hi = max(m, max(max(l, r), max(t, u)));
  return clamp(o, lo, hi);
}
`;

// 2) 画面の各点が、残した2枚のどこに当たるか(粗い格子で求める)。xy = A でのずれ, zw = B でのずれ
export const MOTION_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
layout(location=0) out vec4 outD;
layout(location=1) out vec4 outL;
uniform sampler2D tCA, tCB, tPA, tPB, tFoamK, tState, tSurf;
uniform mat4 uNow, uInv, uMA, uMB;
uniform int uZero;
uniform vec2 uGo; // 残した絵の時刻から、表示する時刻までの秒数(A は正, B は負)
uniform float uBase;
vec2 proj(mat4 m, vec3 p) {
  vec4 q = m * vec4(p, 1.0);
  return q.xy / max(q.w, 1e-4) * 0.5 + 0.5;
}
// 今の視線が箱に当たる点。絵の外から入ってくる縁の、最初の見当に使う
vec3 box(vec2 uv, out bool on) {
  vec4 a = uInv * vec4(uv * 2.0 - 1.0, -1.0, 1.0), b = uInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  vec3 o = a.xyz / a.w, d = b.xyz / b.w - o, k = 1.0 / (d + vec3(1e-7)), lo = (vec3(-1.0, uBase, -1.0) - o) * k, hi =
      (vec3(1.0, 0.03, 1.0) - o) * k, n = min(lo, hi), f = max(lo, hi);
  float t = max(max(n.x, n.y), n.z);
  on = t < min(min(f.x, f.y), f.z);
  return o + d * max(t, 0.0);
}
` +
  go('A') +
  go('B') +
  /* glsl */ `
vec2 px;
vec4 outd;
vec3 low = vec3(0.0);
float gain = 1.0;
void test(vec2 s, vec2 a, vec2 b, float k, inout float mn) {
  vec2 da = a - s * uGo.x, db = b - s * uGo.y;
  vec3 sa = vec3(0.0), sb = vec3(0.0);
  float ga = 0.0, gb = 0.0, gm = 0.0, e = 0.0;
  for (int i = 0; i < 9 + uZero; i++) {
    vec2 o = vec2(i % 3 - 1, i / 3 - 1) * px * 1.7;
    vec3 qa = textureLod(tCA, vUv + da + o, 0.0).rgb, qb = textureLod(tCB, vUv + db + o, 0.0).rgb;
    e += dot(abs(qa - qb), vec3(1.0));
    sa += qa;
    sb += qb;
    ga += dot(qa, qa);
    gb += dot(qb, qb);
    qa = 0.5 * (qa + qb);
    gm += dot(qa, qa);
  }
  e = e * k + 0.02;
  if (e >= mn) return;
  mn = e;
  outd = vec4(da, db);
  sa /= 9.0;
  sb /= 9.0;
  low = 0.5 * (sa + sb);
  ga = max(ga / 9.0 - dot(sa, sa), 0.0);
  gb = max(gb / 9.0 - dot(sb, sb), 0.0);
  gm = max(gm / 9.0 - dot(low, low), 0.0);
  gain = clamp(0.5 * (sqrt(ga) + sqrt(gb)) / max(sqrt(gm), 2e-3), 1.0, 1.6);
}
void main() {
  bool on;
  vec3 X = box(vUv, on);
  vec2 n = vUv, a = vec2(0.0), b = vec2(0.0);
  if (on) {
    a = proj(uMA, X) - n;
    b = proj(uMB, X) - n;
  }
  vec4 P = vec4(0.0);
  a = goA(uMA, a, P);
  b = goB(uMB, b, P);
  px = 2.0 / vec2(textureSize(tCB, 0));
  // 動きの候補(画面上の速さ): 止まっている(透けて見える水底)、水と一緒に動く、その場で上下する水面、両方
  vec2 v[4];
  v[0] = v[1] = v[2] = v[3] = vec2(0.0);
  if (P.w > 0.5 && (P.w < 1.5 || P.w > 8.5)) {
    vec2 uv = toUV(P.xz), e = 2.0 / vec2(textureSize(tState, 0));
    if (textureLod(tState, uv, 0.0).x > 1e-3) {
      vec2 w = textureLod(tFoamK, uv, 0.0).zw, g = 2.0 * e * DOM_SIZE, sl = textureLod(tSurf, uv, 1.0).xy;
      float up = -(textureLod(tState, uv + vec2(e.x, 0.0), 0.0).y - textureLod(tState, uv - vec2(e.x, 0.0), 0.0).y) / g.x -
          (textureLod(tState, uv + vec2(0.0, e.y), 0.0).z - textureLod(tState, uv - vec2(0.0, e.y), 0.0).z) / g.y;
      up = clamp(up, -1.5, 1.5);
      vec2 o = proj(uNow, P.xyz);
      const float K = 0.005;
      v[1] = (proj(uNow, P.xyz + vec3(w.x, 0.0, w.y) * K) - o) / K;
      v[2] = (proj(uNow, P.xyz + vec3(0.0, up, 0.0) * K) - o) / K;
      v[3] = (proj(uNow, P.xyz + vec3(w.x, clamp(up + dot(w, sl), -2.0, 2.0), w.y) * K) - o) / K;
    }
  }
  float mn = 1e9;
  test(v[0], a, b, 0.95, mn);
  for (int k = 1; k < 4 + uZero; k++) if (dot(v[k], v[k]) > 1e-6) test(v[k], a, b, 1.0, mn);
  outD = outd;
  outL = vec4(low, gain);
}`;

// 3) 2枚をずらして混ぜる(内部の解像度のまま)。uMix = B の割合
export const WARP_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
layout(location=0) out vec4 outC;
layout(location=1) out vec4 outP;
uniform sampler2D tCA, tCB, tPA, tPB, tMotion, tLow;
uniform float uMix;
` +
  cubic('A') +
  cubic('B') +
  /* glsl */ `
void main() {
  vec4 d = textureLod(tMotion, vUv, 0.0);
  outC = cubicB(vUv + d.zw);
  if (uMix < 0.999) {
    outC = mix(cubicA(vUv + d.xy), outC, uMix);
    vec4 l = textureLod(tLow, vUv, 0.0);
    outC.rgb = clamp(l.rgb + (outC.rgb - l.rgb) * mix(1.0, l.a, 4.0 * uMix * (1.0 - uMix)), 0.0, outC.a); // 重ねて弱まった細部を、元の強さへ戻す
  }
  outP = textureLod(tPB, vUv + d.zw, 0.0);
  if (outP.w < 0.5) outP = textureLod(tPA, vUv + d.xy, 0.0);
}`;

// 4) 画面へ
export const SHOW_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tC, tP;
uniform mat4 uNow;
uniform vec3 uGradeLow, uGradeHigh;
float L(vec4 c) { return dot(c.rgb, vec3(0.299, 0.587, 0.114)) + c.a * 0.4; }
// 輪郭をなめらかにし、拡大で失われる細部を少し戻す(COMPOSE_FS と同じ)
` +
  LOOK +
  /* glsl */ `
void main() {
  vec4 col = look(vUv, 1.0 / vec2(textureSize(tC, 0)));
  if (col.a < 0.004) discard;
  vec4 P = textureLod(tP, vUv, 0.0), q = uNow * vec4(P.xyz, 1.0);
  gl_FragDepth = P.w > 0.5 ? clamp(q.z / q.w * 0.5 + 0.5, 0.0, 1.0) : 1.0;
  outColor = vec4(clamp(col.rgb, uGradeLow * col.a, uGradeHigh * col.a), col.a);
}`;
