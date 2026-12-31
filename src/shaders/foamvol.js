import { COMMON, NOISE } from './common.js';
import { BREAKER_FN, BREAKER_SURF } from './breaker.js';
import { SCENE_FN } from './render.js';

// 厚みのある泡。tVol.x = 泡の層の厚み[m](FOAM_FS で計算), y = 新しさ, z = 泡の乱れ。
// 水面(巻き込みを含む)に厚みぶんの殻をかぶせ、殻の中を視線に沿って進んで泡の塊の表面を探す
const SHELL = /* glsl */ `uniform sampler2D tVol; 
float cutZ(vec2 p) { return smoothstep(1.0, 0.985, abs(p.y)) * smoothstep(1.0, 0.985, abs(p.x)); }
#define SHELL_K 1.35
`;
export const FOAMVOL_VS =
  COMMON +
  BREAKER_FN +
  /* glsl */ `
in vec3 position; uniform int uZero3; uniform mat4 uMVP; uniform sampler2D tSurf, tFoamTex; uniform float uTime;
out vec3 vP; out vec3 vN; out vec3 vU; out vec3 vV; out vec4 vE;` +
  SHELL +
  BREAKER_SURF +
  /* glsl */ `
void main() {
  vec2 a = position.xz, uv = toUV(a), o = vec2(0.0095) / DOM_SIZE;
  float m = 0.0;
  for (int i = 0; i < 9; i++) m = max(m, textureLod(tVol, uv + o * vec2(i % 3 - 1, i / 3 - 1), 0.0).x);
  {
    vec2 g = textureLod(tSurf, uv, 1.0).xy;
    m *= SHELL_K * min(sqrt(1.0 + dot(g, g)), 2.4);
  }
  vec3 f, t, S = curlPos(a, etaAt(a), f), N = vec3(0.0, 1.0, 0.0), U = vec3(1.0, 0.0, 0.0), V = vec3(0.0, 0.0, 1.0);
  float cw = 0.0;
  if (m > 0.0015 && f.x > 0.002) {
    float h = 0.0045;
    U = V = vec3(0.0);
    for (int i = 0; i < 4 + uZero3; i++) {
      float sg = (i & 1) == 0 ? 1.0 : -1.0;
      vec2 b = a + (i < 2 ? vec2(h, 0.0) : vec2(0.0, h)) * sg;
      vec3 q = curlPos(b, etaAt(b), t) * sg / (2.0 * h);
      if (i < 2) U += q;
      else V += q;
    }
    cw = smoothstep(0.002, 0.25, f.x);
    m /= mix(1.0, min(length(textureLod(tSurf, uv, 1.0).xy) + 1.0, 2.4), cw);
    N = normalize(mix(N, normalize(cross(V, U) + 1e-9), cw));
  }
  vP = S + N * m;
  vN = N;
  vU = U;
  vV = V;
  vE = vec4(m, cw, a);
  gl_Position = m > 0.0022 ? uMVP * vec4(vP, 1.0) : uMVP * vec4(S - vec3(0.0, 0.002, 0.0), 1.0);
}`;
export const FOAMVOL_FS =
  COMMON +
  NOISE +
  SCENE_FN +
  SHELL +
  /* glsl */ `
// uVK = 位置バッファの画素 / 泡の画素
in vec3 vP;
in vec3 vN;
in vec3 vU;
in vec3 vV;
in vec4 vE;
out vec4 outColor;
uniform sampler2D tGPos;
uniform highp sampler3D tNoise3;
uniform float uPixel;
uniform vec2 uVK;
// ex = 高さ場として厳密に進む(巻き込みのない所)
vec4 fu;
vec2 sd2, ag2, us3, ph3, sd3;
float kk, nrm, lodN;
vec3 dq;
vec2 P0;
float H0;
bool ex;
vec3 Xw = vec3(0.0);
vec2 um = vec2(0.0);
vec4 cyA = vec4(0.0);
/* Xw = 実際の位置, um = まわりの平均の流れ, cyA = 短い周期の2相 */ float ys = 0.0, stz = 1.0;
vec2 n3(vec3 q, float l) { return textureLod(tNoise3, q, max(lodN + l, 0.0)).rg; }
// 接写の気泡。流れに乗る 3D の気泡の断面を、乱れの強さに応じた速さで動かす: 泡が膨らみ、しぼみ、入れ替わる。x = 高さ(0〜1), y = 1cmほどの乱れ
vec2 froth(vec2 p, float y, float act, float old, vec4 w) {
  vec2 r = vec2(0.0);
  float l = lodN - 0.2;
  for (int i = 0; i < 4 + uZero2; i++) {
    float wi = w[i];
    if (wi < 0.05) continue;
    vec2 d = i == 0 ? fu.xy : i == 1 ? fu.zw : us3 * (i == 2 ? ph3.x : ph3.y);
    float a = i == 0 ? ag2.x : ag2.y, s = i == 0 ? sd2.x : i == 1 ? sd2.y : i == 2 ? sd3.x : sd3.y;
    vec3 q = vec3(p.x - d.x, y, p.y - d.y);
    vec3 qa = q * 21.0, qb = q.zyx * 57.0;
    float e = i > 1 ? s + 0.4 * uTime : s * act + a * mix(0.05, 0.40, act);
    /* i = 2, 3: 長く運ぶと伸びてしまう所の代わり。今の速さで短く運び、早めに替える */ qa.y -= e;
    qb.y -= e * 1.7 + 0.31;
    vec2 A = textureLod(tNoise3, qa, max(lodN + 1.3 - 1.0 * uFroth, 0.0)).rg, B =
        textureLod(tNoise3, qb, max(lodN + 2.6 - 1.4 * uFroth, 0.0)).rg;
    r.x = max(r.x, wi * mix(B.g * 0.62, max(A.g, B.g * 0.55), old));
    r.y += wi * (A.r - 0.5);
  }
  return r;
}
// 泡の塊: 表面までの高さの差(正なら泡の中)。模様は流れに乗り、立体なので張り出しや穴もできる
float field(vec2 p, float h, float y) {
  vec4 W = textureLod(tVol, toUV(p), 0.0);
  float D = W.x * cutZ(p);
  if (D < 4e-4) return -h - 0.002;
  float n = W.z, st = smoothstep(1.06, 1.45, stz); // 縦にも変わる模様で張り出しをつくる。切り立つ前面では波と一緒に進む塊
  // 面を転がり落ちながら、次々に別の塊へ替わる
  if (st > 0.02) {
    float b = y * 1.25;
    vec3 q0 = vec3(p.x - fu.x, b + 0.20 * ag2.x, p.y - fu.y) * 10.5, q1 = vec3(p.x - fu.z, b + 0.20 * ag2.y, p.y - fu.w) * 10.5;
    q0.y += sd2.x;
    q1.y += sd2.y;
    vec2 l0 = n3(q0, 0.3), l1 = n3(q1, 0.3);
    n = mix(n, 0.25 * n + 0.75 * (0.5 + 1.15 * nrm * ((1.0 - kk) * (l0.x - 0.52) + kk * (l1.x - 0.52))) + uFroth * 0.34 *
        ((1.0 - kk) * l0.y + kk * l1.y - 0.42), st * 0.92);
  }
  // 巻き込む面も小さな塊に砕く
  else if (!ex && uFroth > 0.0) {
    vec3 v = vec3(um.x, -0.15, um.y);
    vec2 l = mix(n3((Xw - v * cyA.x) * 8.0 + 9.0 * cyA.z, 0.3), n3((Xw - v * cyA.y) * 8.0 + 9.0 * cyA.w, 0.3),
        smoothstep(0.2, 0.8, abs(cyA.x) / (0.5 * CYC2)));
    n += uFroth * (0.30 * (l.y - 0.42) + 0.35 * (l.x - 0.52));
  }
  n = max(n, 0.29 * st);
  return D * stz * (-0.31 + 2.00 * n) - 0.0012 - h;
}
void at(vec3 X, vec3 d, float t, out vec2 p, out float h) {
  Xw = X + d * t;
  ys = Xw.y;
  if (ex) {
    vec3 q = X + d * t;
    p = q.xz;
    vec4 s = textureLod(tSurf, toUV(p), 1.0);
    h = q.y - s.w;
    stz = min(sqrt(1.0 + dot(s.xy, s.xy)), 2.4);
  } else {
    p = P0 + dq.xz * t;
    h = H0 + dq.y * t;
  }
}
void main() {
  if (vE.x < 0.0028) discard;
  vec3 ray = vP - uCam;
  float dist = length(ray);
  vec3 d = ray / dist;
  P0 = vE.zw;
  H0 = vE.x;
  ex = vE.y < 0.04;
  vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy * uVK), 0);
  float Tm = 0.22;
  if (g.w > 0.5) {
    float gd = length(g.xyz - uCam);
    if (gd < dist - 0.001 || g.w > 8.0) discard;
    Tm = min(Tm, gd - dist + 0.003);
  }
  gPx = dist * uPixel;
  mat3 B = mat3(vU, vN, vV);
  dq = ex ? d : inverse(B) * d;
  if (!ex) dq.xz = clamp(dq.xz, -3.0, 3.0);
  fu = textureLod(tFlowUV, toUV(P0), 0.0);
  kk = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0));
  nrm = 1.0 / sqrt(kk * kk + (1.0 - kk) * (1.0 - kk));
  lodN = log2(max(gPx * 48.0 * 7.0, 1e-3));
  sd2 = cycSeed(uTime);
  ag2 = cycAge(uTime);
  if (uFroth > 0.0) {
    cyA = cyc2(uTime);
    for (int i = 0; i < 4 + uZero2; i++) um += 0.25 * textureLod(tFoamK, toUV(P0) + vec2(i % 2 * 2 - 1, i / 2 * 2 - 1) * 0.17 /
        DOM_SIZE, 1.0).zw;
  }
  float t = 0.0, tp = 0.0, best = -1.0, mn = max(gPx * 1.5, 0.0016), h, f = -1.0;
  vec2 p;
  bool hit = false;
  for (int i = 0; i < 15 + uZero2; i++) {
    at(vP, d, t, p, h);
    if (h < -0.003 || h > vE.x * 1.6 + 0.02) break;
    f = field(p, h, ys);
    if (f > 0.0) {
      hit = true;
      break;
    }
    best = max(best, f);
    tp = t;
    t += max(-f * 0.95 / (stz * stz * 0.55 + 0.45), mn) * (1.0 + 0.05 * float(i));
    if (t > Tm) break;
  }
  if (!hit && best < -gPx * 0.8) discard;
  if (hit) {
    float a = tp, b = t;
    for (int i = 0; i < 4 + uZero2; i++) {
      t = 0.5 * (a + b);
      at(vP, d, t, p, h);
      if (field(p, h, ys) > 0.0) b = t;
      else a = t;
    }
    t = b;
  } else t = tp;
  at(vP, d, t, p, h);
  vec2 uv = toUV(p);
  vec4 W = textureLod(tVol, uv, 0.0);
  float D = W.x;
  // 面の向き: 塊の丸みを差分で求める
  float e = max(0.0042, gPx * 1.6);
  vec2 es = ex ? textureLod(tSurf, uv, 1.5).xy : vec2(0.0);
  float fs[4];
  vec3 X0 = Xw;
  fs[0] = field(p, h, ys);
  for (int i = 1; i < 4 + uZero2; i++) {
    vec3 o = i == 1 ? vec3(e, 0.0, 0.0) : i == 2 ? vec3(0.0, e, 0.0) : vec3(0.0, 0.0, e);
    Xw = X0 + (ex ? o : B * o);
    fs[i] = field(p + o.xz, h + o.y - dot(es, o.xz), ys + o.y);
  }
  vec3 gr = (vec3(fs[1], fs[2], fs[3]) - fs[0]) / e;
  vec3 n;
  if (ex) { n = normalize(-gr); } else n = normalize(-gr.x * normalize(vU) - gr.y * vN - gr.z * normalize(vV));
  vec3 V = -d;
  float nv = dot(n, V);
  if (nv < 0.05) n = normalize(n + V * (0.05 - nv));
  // 接写では気泡の粒
  vec4 fx = dFdx(fu), fy = dFdy(fu);
  vec2 str = vec2(length(vec4(fx.xy, fy.xy)), length(vec4(fx.zw, fy.zw))) / max(length(vec4(dFdx(P0), dFdy(P0))), 1e-6), w2 =
      clamp(4.0 * vec2(1.0 - kk, kk) - 1.0, 0.0, 1.0) * smoothstep(vec2(mix(1.25, 0.80, uFroth)), vec2(mix(0.40, 0.25, uFroth)),
      str);
  vec4 c2 = cyc2(uTime);
  ph3 = c2.xy;
  sd3 = c2.zw * 9.0;
  us3 = textureLod(tFoamK, toUV(P0), 0.0).zw;
  float k3 = abs(ph3.x) / (0.5 * CYC2);
  vec4 w3 = vec4(w2, clamp(3.0 * vec2(1.0 - k3, k3) - 0.5, 0.0, 1.0) * smoothstep(0.75, 0.25, max(w2.x, w2.y)));
  float cavF = 1.0, fin = smoothstep(0.0030, 0.0011, gPx) * (1.0 - 0.8 * uFroth * smoothstep(1.2, 1.6, stz)), bub = 0.5, act =
      sat(0.75 * W.y + 0.9 * textureLod(tFoam, uv, 0.0).x), old = smoothstep(0.75, 0.15, W.y + 0.5 * (W.w - 0.5));
  if (fin > 0.0) {
    float y = h * 1.1 + 0.8 * ys * smoothstep(1.06, 1.45, stz), o = max(0.0016, gPx);
    vec2 c = froth(p, y, act, old, w3), cx = froth(p + vec2(o, 0.0), y, act, old, w3), cz =
        froth(p + vec2(0.0, o), y, act, old, w3);
    bub = c.x;
    cavF = 1.0 + fin * (0.34 * (bub - 0.62) + mix(0.55, 0.16, uFroth) * c.y);
    vec2 g = (vec2(cx.x, cz.x) - c.x) * mix(0.0011, 0.0030, old) + (vec2(cx.y, cz.y) - c.y) * mix(0.0065, 0.0025, old) *
        (1.0 - 0.65 * uFroth);
    n = normalize(n - vec3(g.x, 0.0, g.y) / o * fin * (1.0 + uFroth * mix(0.9, -0.25, smoothstep(0.45, 0.95, act))));
  }
  // 粒と穴のある泡: 大きな気泡がはじけた跡の穴と、気泡の間のくぼみ。勢いが残る所ほど細かく詰まっている
  float open = 0.0, gap = 0.0, grn = 1.0, calm = 1.0 - 0.72 * smoothstep(0.45, 0.95, act) * smoothstep(0.006, 0.024, D);
  if (uFroth > 0.0) {
    float ew = min(w2.x + w2.y, 1.0) * smoothstep(1.7, 1.2, stz), lf = lodM(2.4 * float(textureSize(tFoamTex, 0).x));
    vec2 cs = cycSeed(uTime);
    vec4 T = mix(textureLod(tFoamTex, (p - fu.xy) * 2.4 + cs.x * vec2(1.0, 2.7), lf),
        textureLod(tFoamTex, (p - fu.zw) * 2.4 + cs.y * vec2(2.3, 1.0), lf), smoothstep(0.35, 0.65, kk));
    float loose = smoothstep(1.05, 0.45, W.y) * smoothstep(0.045, 0.010, D);
    open = ew * max(smoothstep(0.66, 0.86, T.x * (0.55 + 0.75 * T.w)) * loose,
        smoothstep(0.86, 0.99, T.y * (0.62 + 0.62 * T.w)) * (0.25 + 0.75 * loose)) * mix(smoothstep(0.54, 0.76, T.w), 1.0, uNet);
    /* まだら: 穴は所々にかたまって開く */ gap = fin * smoothstep(0.40, 0.08, bub);
    cavF -= uFroth * calm * (0.34 * gap + 0.22 * mix(0.30, 1.0, uNet) * ew * smoothstep(0.45, 0.85, T.y) + 0.16 * ew *
        (0.55 - T.w));
    {
      float c = pow(1.0 - uFroth, 1.6);
      open = sat((open - c) / (1.0 - c));
    }
    // 砕けている所は大きめの粒を混ぜて荒くする
    float fg = max(sqrt(uFroth), (1.0 - uNet) * smoothstep(0.012, 0.004, D)) * smoothstep(0.0026, 0.0010, gPx);
    vec3 Q = vP + d * t, an = abs(n);
    int ax = an.y > 0.62 ? 1 : an.x > an.z ? 0 : 2;
    float ro = 1.0 - calm;
    if (fg > 0.0) {
      float lg = lodM(3.0 * float(textureSize(tFoamTex, 0).x)) * 0.8, ka = smoothstep(0.25, 0.75, 1.0 - k3);
      vec2 ug = mix(us3, um, smoothstep(0.1, 0.5, ro));
      vec2 gp = ax == 1 ? Q.xz : ax == 0 ? Q.zy : Q.xy, gu = ax == 1 ? ug : ax == 0 ? vec2(ug.y, -0.30) : vec2(ug.x, -0.30), qa =
          (gp - gu * ph3.x) * 3.0 + sd3.x * vec2(0.33, 0.77), qb = (gp - gu * ph3.y) * 3.0 + sd3.y * vec2(0.55, 0.22), oo =
          vec2(0.0045, 0.0);
      float s2 = ro > 0.35 ? 0.21 : 0.43, so = 1.0;
#define GRN(o) mix(mix(textureLod(tFoamTex, qb + (o), lg).z, textureLod(tFoamTex, qa + (o), lg).z, ka), mix(textureLod(tFoamTex, qb * s2 + (o) * so, lg).z, textureLod(tFoamTex, qa * s2 + (o) * so, lg).z, ka), 0.45 + 0.15 * ro)
      float b0 = GRN(vec2(0.0));
      vec2 gn = vec2(GRN(oo) - b0, GRN(oo.yx) - b0) * 0.75 * fg;
      n = normalize(n - (ax == 1 ? vec3(gn.x, 0.0, gn.y) : ax == 0 ? vec3(0.0, gn.y, gn.x) : vec3(gn.x, gn.y, 0.0)));
      gap = max(gap * 0.5, fg * smoothstep(0.34, 0.04, b0));
      float gk = mix(1.0, mix(0.52, 1.10, smoothstep(0.04, 0.55, b0)), fg);
      cavF *= gk;
      grn = mix(1.0, gk, 0.55);
    }
  }
  // 日なたへ向かって進み、ほかの塊の陰を求める
  vec3 L = ex ? uSun : inverse(B) * uSun;
  float oc = 0.0;
  for (int i = 1; i <= 3 + uZero2; i++) {
    float s = 0.0028 * float(i * i) * 0.85 + 0.0015;
    vec2 ps = p + L.xz * s;
    float hs = ex ? h + (uSun.y - dot(es, uSun.xz)) * s : h + L.y * s;
    Xw = X0 + uSun * s;
    oc += max(field(ps, hs, ys + uSun.y * s), 0.0);
  }
  float sh = exp(-oc * 76.0);
  float rel = sat(h / max(D * 1.15, 1e-3)), ao = mix(0.40, 1.0, smoothstep(0.0, 0.80, rel)) *
      clamp(cavF, 0.62 - 0.20 * uFroth * calm, 1.06) * mix(0.80, 1.06, smoothstep(0.30, 0.75, W.w));
  vec4 bl = textureLod(tBedL, uv, 4.0);
  float wk = 0.85 - 0.40 * uFroth * calm, wrap = max((dot(n, uSun) + wk) / (1.0 + wk), 0.0), back =
      pow(max(dot(-V, uSun), 0.0), 2.0), thin = smoothstep(0.012, 0.002, D * (1.0 - rel) + 0.002);
  setWater(textureLod(tGround, uv, 0.0).zw);
  vec3 alb = foamStain(mix(vec3(0.470, 0.500, 0.505), vec3(0.625, 0.634, 0.624), sat(0.10 + 0.50 * W.y + 0.45 * rel)));
  float od = textureLod(tSedN, uv, 0.0).w;
  alb = mix(alb, alb * (uScene == 0 ? vec3(1.0, 0.93, 0.82) : vec3(0.98, 0.96, 0.90)), 0.55 * (1.0 - exp(-0.35 * od)) *
      (1.0 - 0.6 * rel));
  alb *= mix(1.0, clamp(cavF, 0.70 - 0.22 * uFroth * calm, 1.04), 0.6 + 0.3 * uFroth * calm);
  alb = mix(alb, alb * vec3(0.945, 0.995, 1.030), uFroth);
  alb = mix(alb, mix(AIR_TINT * 0.86, wSca, wF), 0.45 * uFroth * gap * mix(0.5, 1.0, calm)) * grn;
  vec3 col = alb * (uSunColor * mix(bl.x, 1.0, 0.35) * (0.80 * wrap * mix(0.36, 1.0, sh) + 0.15) +
      irradiance(normalize(n + vec3(0.0, 0.25, 0.0))) * ao * mix(bl.y, 1.0, 0.5) + uSunColor * back * (0.10 + 0.26 * thin) *
      vec3(0.95, 1.0, 0.98));
  vec3 H = normalize(V + uSun);
  col += uSunColor * sh * (0.05 * pow(max(dot(n, H), 0.0), 36.0) + 0.30 * fin * smoothstep(0.70, 0.95, bub) *
      pow(max(dot(n, H), 0.0), 90.0)) + skyL(reflect(-V, n), 4.0) * 0.045 * ao;
  float ed = smoothstep(0.0010, 0.0060, D + 0.35 * h);
  ed = mix(smoothstep(0.0, 0.7, ed), smoothstep(-0.10, 0.16, bub + 1.35 * ed - 0.80), fin);
  /* 薄い所は霧のようにぼかさず、気泡のすき間からほどける */ float al = (hit ? 1.0 : smoothstep(-gPx * 0.8, 0.0, best)) * ed *
      mix(0.90, 1.0, smoothstep(0.003, 0.010, D)) * (1.0 - 0.92 * open);
  if (al < 0.03) discard;
  if (uDebug == 8) {
    outColor = vec4(ex ? 0.8 : 0.1, hit ? 0.7 : 0.0, t < 1e-4 ? 0.9 : 0.05, 1.0);
    return;
  }
  if (uDebug == 9) {
    outColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }
  if (uDebug == 7) {
    col = mix(vec3(0.10, 0.16, 0.24), vec3(0.95, 0.80, 0.45), sat(D / 0.04));
    al = 1.0;
  } else if (uDebug != 0 && uDebug != 5) discard;
  outColor = vec4(col * al, al);
}`;
