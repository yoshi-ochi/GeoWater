import { COMMON, NOISE, JUMP_FN } from './common.js';
import { BREAKER_FN } from './breaker.js';

// ---- 浅水方程式(HLL + 静水圧再構成 + MUSCL)。state = (h, hu, hw, b) ----
export const SWE_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
// ground.x = 間隙飽和度
uniform sampler2D tState;
uniform sampler2D tGround;
uniform float uDt, uG, uNu, uCf, uKs, uRetain, uEvap, uEddy;
// (中心時刻, 振幅, 幅, 位相)
uniform float uTime;
uniform vec4 uWave[5];
uniform vec4 uWaveB[5]; // (遅れ, 斜め, 引き波の深さ, -)
uniform float uSea;
ivec2 N;
vec4 T(ivec2 c) {
  c.x = clamp(c.x, 0, N.x - 1);
  c.y = (c.y + N.y) % N.y;
  return texelFetch(tState, c, 0);
}
// (h, eta, u, w)
vec4 prim(vec4 q) {
  float h = q.x;
  float e = 2e-4;
  float h4 = h*h*h*h;
  float k = 1.41421356 * h / sqrt(h4 + max(h4, e*e*e*e));
  return vec4(h, h + q.w, q.yz * k);
}
// 勾配制限。なましを弱めて波の角と細かな流れを残す
vec4 mm(vec4 a, vec4 b) {
  return 0.5 * (sign(a) + sign(b)) * min(1.3 * min(abs(a), abs(b)), 0.5 * abs(a + b));
}
// 面のフラックス。戻り値 (質量, 法線運動量[左], 接線運動量, 法線運動量[右])
vec4 face(vec4 L, vec4 R) {
  float bL = L.y - L.x, bR = R.y - R.x, bs = max(bL, bR);
  float hl = max(0.0, L.y - bs), hr = max(0.0, R.y - bs);
  if (hl + hr < 1e-7) return vec4(0.0, 0.5*uG*(L.x*L.x), 0.0, 0.5*uG*(R.x*R.x));
  float cl = sqrt(uG * hl), cr = sqrt(uG * hr);
  float sl = min(L.z - cl, R.z - cr), sr = max(L.z + cl, R.z + cr);
  if (hl < 1e-6) sl = R.z - 2.0 * cr;
  if (hr < 1e-6) sr = L.z + 2.0 * cl;
  sl = min(sl, 0.0);
  sr = max(sr, 0.0);
  float inv = 1.0 / max(sr - sl, 1e-6);
  vec2 fl = vec2(hl * L.z, hl * L.z * L.z + 0.5 * uG * hl * hl);
  vec2 fr = vec2(hr * R.z, hr * R.z * R.z + 0.5 * uG * hr * hr);
  vec2 f = (sr * fl - sl * fr + sl * sr * (vec2(hr, hr * R.z) - vec2(hl, hl * L.z))) * inv;
  float ft = f.x * (f.x > 0.0 ? L.w : R.w);
  return vec4(f.x, f.y + 0.5*uG*(L.x*L.x - hl*hl), ft, f.y + 0.5*uG*(R.x*R.x - hr*hr));
}
// 半ステップ先の値を見積もる(MUSCL-Hancock)。粘りで抑えなくても安定する
vec4 half_(vec4 c, vec4 s, float k) {
  vec4 l = c - s, r = c + s;
  float dh = -k * (r.x * r.z - l.x * l.z);
  return vec4(dh, dh, -2.0 * k * (c.z * s.z + uG * s.y), -2.0 * k * c.z * s.w);
}
// 1 方向の寄与 (dh, dhn, dht)
vec3 axis(vec4 m2, vec4 m1, vec4 c, vec4 p1, vec4 p2) {
  vec4 s0 = 0.5 * mm(m1 - m2, c - m1), s1 = 0.5 * mm(c - m1, p1 - c), s2 = 0.5 * mm(p1 - c, p2 - p1);
  // ごく薄い膜では 1 次精度に落として正値性を守る
  if (min(m1.x, c.x) < 3e-4) { s0 = vec4(0.0); }
  if (min(c.x, min(m1.x, p1.x)) < 3e-4) { s1 = vec4(0.0); }
  if (min(p1.x, c.x) < 3e-4) { s2 = vec4(0.0); }
  vec4 cl = c - s1, cr = c + s1;
  float k = 0.5 * uDt * float(N.y) / 2.0;
  vec4 t0 = half_(m1, s0, k) * step(3e-4, min(m1.x, c.x)), t1 = half_(c, s1, k) * step(3e-4, min(c.x, min(m1.x, p1.x))), t2 =
      half_(p1, s2, k) * step(3e-4, min(p1.x, c.x));
  t0.xy = max(t0.xy, -0.4 * m1.x);
  t1.xy = max(t1.xy, -0.4 * c.x);
  t2.xy = max(t2.xy, -0.4 * p1.x);
  cl += t1;
  cr += t1;
  vec4 fw = face(m1 + s0 + t0, cl), fe = face(cr, p1 - s2 + t2);
  float src = -0.5 * uG * (cl.x + cr.x) * ((cr.y - cr.x) - (cl.y - cl.x));
  return vec3(fw.x - fe.x, fw.w - fe.y + src, fw.z - fe.z);
}
// 両軸の寄与 dx, dz をもとに、1歩先の値を決める(C W E S NN = 自分と四方)
vec4 finish(ivec2 c, vec4 q, vec4 C, vec4 W, vec4 E, vec4 S, vec4 NN, vec3 dx, vec3 dz, float time) {
  float idx = float(N.y) / 2.0;
  float k = uDt * idx;
  float h = q.x + k * (dx.x + dz.x);
  vec2 m = q.yz + k * vec2(dx.y + dz.z, dx.z + dz.y);
  h = max(h, 0.0);
  if (h < 1e-6) {
    return vec4(0.0, 0.0, 0.0, q.w);
  }
  // 渦粘性: 水そのものはさらさらなので、せん断の強い所だけに効かせる(Smagorinsky)
  vec2 lap = W.zw + E.zw + S.zw + NN.zw - 4.0 * C.zw;
  vec2 sx = (E.zw - W.zw) * 0.5, sz = (NN.zw - S.zw) * 0.5;
  float eddy = uEddy + 0.030 / idx * sqrt(2.0 * (sx.x * sx.x + sz.y * sz.y) + sq(sx.y + sz.x));
  float wetN = step(1e-3, min(min(W.x, E.x), min(S.x, NN.x)));
  // 砕けている急な前面だけは、渦が波の勢いを奪う
  vec2 gr = vec2(E.y - W.y, NN.y - S.y) * 0.5 * idx;
  float br = smoothstep(0.30, 0.75, length(gr)) * wetN * smoothstep(0.012, 0.035, h);
  m += wetN * uDt * (eddy + 0.0030 * br) * h * lap * idx * idx;
  m *= 1.0 - br * uDt * 1.2;
  // 底面摩擦(陰的): 層流項 3nu/h^2 と乱流項 Cf|u|/h
  float e = 2e-4;
  float h4 = h*h*h*h;
  vec2 u = m * 1.41421356 * h / sqrt(h4 + max(h4, e*e*e*e));
  float sp = length(u);
  float fr = 3.0 * uNu / (h * h) + uCf * sp / h;
  u /= 1.0 + uDt * fr;
  // 付着: 保持厚より薄い膜は毛管力で止まる
  u *= smoothstep(uRetain * 0.35, uRetain, h);
  if (uKs == 0.0 && h < 0.012) { // 岩: 薄い膜の縁は表面張力で留まる。押す力が弱いうちは岩を登らない(寄せる波の速い水は越えていく)
    vec2 gb = vec2((E.y - E.x) - (W.y - W.x), (NN.y - NN.x) - (S.y - S.x)) * 0.5 * idx;
    float gl = length(gb), up = dot(u, gb) / max(gl, 1e-4);
    if (up > 0.0) u -= gb / max(gl, 1e-4) * up * smoothstep(0.25, 0.60, gl) * smoothstep(0.012, 0.005, h) *
        smoothstep(0.50, 0.25, up);
  }
  sp = length(u);
  if (sp > 2.4) u *= 2.4 / sp;
  // 浸透: 乾いた砂ほど速く吸う
  float s = texelFetch(tGround, c, 0).x;
  float inf = uKs * (1.0 + 5.0 * (1.0 - s)) * smoothstep(1.0, 0.86, s) + uEvap * step(h, 6e-4);
  h = max(0.0, h - inf * uDt);
  // 陸側の端からは流れ出る
  if (uKs == 0.0) h *= 1.0 - uDt * 9.0 * smoothstep(float(N.x) * 0.965, float(N.x), float(c.x)) * step(3e-4, h);
  // 沖側の造波・吸収帯
  vec2 p = toWorld((vec2(c) + 0.5) / vec2(N));
  float zone = smoothstep(-1.05, -1.25, p.x);
  if (zone > 0.0) {
    float eta = 0.0;
    for (int i = 0; i < 5; i++) {
      float w = uWave[i].w;
      float d = uWaveB[i].x * (sin(PI * p.y + w) + 0.55 * sin(2.0 * PI * p.y + 2.3 * w) + 0.35 * sin(3.0 * PI * p.y + 4.1 * w));
      float t = (time - uWave[i].x - d) / uWave[i].z;
      // 前面が急で後ろが緩い非対称の波形
      float tt = t < 0.0 ? t * 1.35 : t * 0.72;
      float amp = uWave[i].y * (1.0 + 0.22 * sin(PI * p.y + w * 1.7) + 0.14 * sin(PI * p.y * 3.0 + w * 3.1));
      eta += amp / sq(cosh(clamp(tt, -8.0, 8.0))) - amp * uWaveB[i].z * exp(-sq((t - 3.1) / 1.5));
    }
    float H = max(uSea - q.w, 0.02);
    float c0 = sqrt(uG * H);
    // 外向き波は eta - ub で判定し、入射分だけを足す
    float etaNow = h + q.w - uSea;
    float out_ = 0.5 * (etaNow - u.x * H / c0);
    float target = eta + out_ * (1.0 - zone);
    float r = 1.0 - exp(-uDt * 26.0 * zone);
    h = max(0.0, h + (target - etaNow) * r);
    u.x += ((eta - out_ * (1.0 - zone)) * c0 / H - u.x) * r;
    u.y *= 1.0 - r;
  }
  return vec4(h, u * h, q.w);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  N = textureSize(tState, 0);
  vec4 q = T(c);
  vec4 C = prim(q);
  vec4 W = prim(T(c + ivec2(-1,0))), E = prim(T(c + ivec2(1,0)));
  vec4 S = prim(T(c + ivec2(0,-1))), NN = prim(T(c + ivec2(0,1)));
  if (C.x + W.x + E.x + S.x + NN.x < 1e-7) {
    outColor = vec4(0.0, 0.0, 0.0, q.w);
    return;
  }
  vec4 WW = prim(T(c + ivec2(-2,0))), EE = prim(T(c + ivec2(2,0)));
  vec4 SS = prim(T(c + ivec2(0,-2))), N2 = prim(T(c + ivec2(0,2)));
  vec3 dx = axis(WW, W, C, E, EE);
  vec3 dz = axis(SS.xywz, S.xywz, C.xywz, NN.xywz, N2.xywz);
  outColor = finish(c, q, C, W, E, S, NN, dx, dz, uTime);
}`;

// 水面を描画解像度に整える。S0 = (傾きx, 傾きz, 水深, 水面高)
export const SURFACE_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tState, tBedN, tRipple, tFlowUV, tFoam, tMap, tRip, tVol, tSedN, tPrev;
// uKeep = 岩の浅い水で、前のコマの水面を残す割合
uniform float uTime, uRipple, uMeniscus, uKeep;
uniform int uScene;
ivec2 N;
vec4 T(ivec2 c) {
  c.x = clamp(c.x, 0, N.x - 1);
  c.y = (c.y + N.y) % N.y;
  return texelFetch(tState, c, 0);
}
vec4 wB(float t) {
  float t2 = t*t, t3 = t2*t;
  return vec4(1.0-3.0*t+3.0*t2-t3, 4.0-6.0*t2+3.0*t3, 1.0+3.0*t+3.0*t2-3.0*t3, t3) / 6.0;
}
vec4 dB(float t) {
  float t2 = t*t;
  return vec4(-1.0+2.0*t-t2, -4.0*t+3.0*t2, 1.0+2.0*t-3.0*t2, t2) * 0.5;
}` +
  JUMP_FN +
  /* glsl */ `
void main() {
  N = textureSize(tState, 0);
  vec2 g = vUv * vec2(N) - 0.5;
  ivec2 b = ivec2(floor(g));
  vec2 f = g - vec2(b);
  vec4 wx = wB(f.x), wy = wB(f.y), dx = dB(f.x), dy = dB(f.y);
  float cs = uScene == 1 ?
      smoothstep(0.30, 0.60, length(textureLod(tBedN, vUv, log2(float(textureSize(tBedN, 0).y) / 256.0)).xy)) : 0.0; // 岩の斜面の度合い
  float W = 0.0, E = 0.0, Hs = 0.0;
  vec2 dW = vec2(0.0), dE = vec2(0.0), dH = vec2(0.0);
  vec2 M = vec2(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec4 s = T(b + ivec2(i - 1, j - 1));
    // 岩の斜面: 残った膜の高さを水位に数えると、水面が膜につられて岩を登る。深さのある水だけから水位を決める
    float wet = mix(smoothstep(2e-5, 1e-3, s.x), smoothstep(4e-3, 2e-2, s.x), cs);
    float w = wx[i] * wy[j];
    vec2 d = vec2(dx[i] * wy[j], wx[i] * dy[j]);
    float eta = s.x + s.w;
    W += w * wet;
    E += w * wet * eta;
    Hs += w * s.x;
    M += w * s.yz;
    dW += d * wet;
    dE += d * wet * eta;
    dH += d * s.x;
  }
  float idx = float(N.y) / 2.0;
  dW *= idx;
  dE *= idx;
  dH *= idx;
  // 積もった砂・削れた砂
  vec4 bed = textureLod(tBedN, vUv, 0.0);
  {
    vec4 sn = texture(tSedN, vUv);
    bed.z += sn.z * 1e-3;
    bed.xy += sn.xy;
  }
  float h = 0.0, thick = 1.0;
  vec2 sl = bed.xy;
  float bs0 = length(bed.xy), jz = jumpAt(vUv).z * smoothstep(0.8, 0.35, bs0);
  if (Hs > 1e-6 || jz > 0.01) {
    // 溜まった水は平らな水面として岩と交差させ、薄い膜は底面に沿わせる
    float pool = smoothstep(0.004, 0.014, Hs) * step(1e-3, W);
    float bs = length(bed.xy);
    // 岩: 境目が狭いと、わずかな水位の上下で膜と水たまりが入れ替わり、水が岩を登り降りして見える
    if (uScene == 1) pool = smoothstep(0.003, 0.024, Hs) * smoothstep(0.0, 0.30, W);
    pool *= mix(1.0, smoothstep(0.010, 0.030, Hs), smoothstep(0.9, 1.8, bs)); // 急斜面を流れる水は面に沿わせる
    float eta = E / max(W, 1e-3);
    vec2 dEta = (dE - eta * dW) / max(W, 1e-3);
    // 急な水面: 格子に斜めの崖が段々にならないよう、広めにならす
    float kw = 1.0 + 1.5 * jz;
    pool = max(pool, smoothstep(0.0, 0.5, jz));
    float stp = max(smoothstep(0.9, 2.2, length(dEta)) * smoothstep(0.012, 0.030, Hs), jz);
    if (stp > 0.01) {
      float w0 = 0.0, e0 = 0.0;
      vec2 dw = vec2(0.0), de = vec2(0.0);
      ivec2 bc = ivec2(floor(g + 0.5));
      for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
        vec2 o = vec2(bc + ivec2(i, j)) - g;
        vec4 s = jz > 0.0 ? textureLod(tState, (g + 0.5 + o * kw) / vec2(N), 0.0) : T(bc + ivec2(i, j));
        float w = exp(-dot(o, o) / 5.0) * mix(smoothstep(1e-3, 8e-3, s.x), 1.0, jz);
        /* 段差の前の薄い水や乾いた砂も同じ重みで含める */ w0 += w;
        e0 += w * (s.x + s.w);
        vec2 d = o * (w / 2.5);
        dw += d;
        de += d * (s.x + s.w);
      }
      if (w0 > 0.5) {
        e0 /= w0;
        if (W < 1e-3) {
          eta = bed.z;
          dEta = bed.xy;
        }
        eta = mix(eta, e0, stp);
        dEta = mix(dEta, (de - e0 * dw) / w0 * idx / kw, stp);
      }
    }
    float hp = eta - bed.z;
    float hf = Hs;
    vec2 sf = bed.xy * 0.9 + dH;
    // 接触線の丸み: 前進する薄い縁に表面張力の厚みを与える
    vec2 u = M / max(Hs, 1e-4);
    float men = uMeniscus * smoothstep(0.03, 0.25, length(u)) * smoothstep(0.0002, 0.0012, Hs);
    float hm = sqrt(hf * (hf + 2.0 * men));
    sf += dH * ((hf + men) / max(hm, 1e-5) - 1.0);
    hf = hm;
    if (hp <= 0.0) {
      hp = min(hf, 3e-4);
      dEta = bed.xy;
    }
    h = mix(hf, hp, pool);
    sl = mix(sf, dEta, pool);
    if (uScene == 1) { // 岩の斜面: 薄い水は面として描かない(ぬれた岩の照りだけで見せる)。水面は、深さのある水が平らに岩へ当たる所で終わる
      thick = mix(1.0, smoothstep(0.01, 0.12, W), cs);
      h = mix(h, hp, cs) * thick;
      h *= mix(1.0, smoothstep(0.003, 0.016, h), cs);
      thick *= mix(1.0, smoothstep(0.003, 0.014, h), cs);
    }
    // 小さなさざ波(流れに乗る)
    vec4 fu = textureLod(tFlowUV, vUv, 0.0);
    vec4 fo = textureLod(tFoam, vUv, 0.0);
    vec2 p = toWorld(vUv);
    float ph = fract(uTime / CYC);
    float k = abs(2.0 * ph - 1.0);
    vec3 r1 = textureLod(tRipple, (p - fu.xy) * 2.0, 0.0).xyz + 0.6 * textureLod(tRipple, (p - fu.xy).yx * 3.0 + 0.37, 0.0).yxz;
    vec3 r2 = textureLod(tRipple, (p - fu.zw) * 2.0 + 0.5, 0.0).xyz + 0.6 *
        textureLod(tRipple, (p - fu.zw).yx * 3.0 + 0.81, 0.0).yxz;
    vec3 r = mix(r1, r2, k) / sqrt(k * k + (1.0 - k) * (1.0 - k));
    // 厚い泡の下ではさざ波が消える
    float vol = smoothstep(0.0010, 0.0050, textureLod(tVol, vUv, 0.0).x);
    float amp = uRipple * smoothstep(0.004, 0.045, h) * (0.55 + 1.6 * fo.x) * (1.0 - 0.85 * vol);
    sl += r.xy * amp;
    h = max(h + r.z * amp * smoothstep(0.02, 0.05, h), h * 0.5);
    // 波紋(跳ね返り・水滴の輪)
    vec2 q = 1.0 / vec2(textureSize(tRip, 0));
    float rx = textureLod(tRip, vUv + vec2(q.x, 0.0), 0.0).x - textureLod(tRip, vUv - vec2(q.x, 0.0), 0.0).x, rz =
        textureLod(tRip, vUv + vec2(0.0, q.y), 0.0).x - textureLod(tRip, vUv - vec2(0.0, q.y), 0.0).x;
    float rk = smoothstep(0.001, 0.006, h) * (1.0 - vol);
    sl += vec2(rx, rz) / (2.0 * q * DOM_SIZE) * rk;
    h = max(h + textureLod(tRip, vUv, 0.0).x * rk, h * 0.5);
    // 泡の層は厚みを持って盛り上がる
    float l = 2.6;
    vec2 m = 5.0 / vec2(textureSize(tMap, 0));
    float t0 = textureLod(tMap, vUv, l).r, tx = textureLod(tMap, vUv + vec2(m.x, 0.0), l).r -
        textureLod(tMap, vUv - vec2(m.x, 0.0), l).r, tz = textureLod(tMap, vUv + vec2(0.0, m.y), l).r -
        textureLod(tMap, vUv - vec2(0.0, m.y), l).r;
    float ft = 0.0085 * (1.0 - vol) * thick;
    sl += ft * vec2(tx, tz) / (2.0 * m * DOM_SIZE);
    h += ft * t0;
  }
  sl = clamp(sl, -3.0, 3.0);
  if (uKeep > 0.0) {
    vec4 q = textureLod(tPrev, vUv, 0.0);
    float fall = cs * step(h, q.z); // 岩の斜面で水が引く途中か
    // 岩の浅い水: 数mmの細かな揺れだけをならし、大きな動きはそのまま通す
    float d = max(h, q.z), k = uKeep * mix(smoothstep(0.030, 0.012, d) * smoothstep(0.0060, 0.0020, abs(h - q.z)),
        smoothstep(0.060, 0.025, d) * smoothstep(0.024, 0.010, abs(h - q.z)), cs);
    h = mix(h, q.z, k);
    sl = mix(sl, q.xy, k);
    h *= mix(1.0, smoothstep(0.0005, 0.003, h), fall);
  }
  if (uScene == 1) sl = mix(bed.xy, sl, smoothstep(0.0, 0.006, h)); // 水のない岩では、面の傾きも岩そのもの
  outColor = vec4(sl, h, bed.z + h);
}`;

export const COPY_FS =
  COMMON +
  /* glsl */ `out vec4 outColor; uniform sampler2D tSrc; void main() { outColor = texelFetch(tSrc, ivec2(gl_FragCoord.xy), 0); }`;

// 泡の地図の大きさを変えるときの写し替え(uK = 縮める段数)
export const MAP_COPY_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv;
layout(location=0) out vec4 outColor;
layout(location=1) out vec4 outAge;
uniform sampler2D tSrc, tAge;
uniform float uK;
void main() {
  outColor = textureLod(tSrc, vUv, uK);
  outAge = textureLod(tAge, vUv, 0.0);
}`;

// さざ波(重力-表面張力波の分散関係)50cm タイル
export const RIPPLE_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv; out vec4 outColor; uniform float uTime;
void main() {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 28; i++) {
    vec3 r = hash3(ivec2(i, 3), 77);
    float n = floor(1.5 + pow(float(i) / 27.0, 1.5) * 17.0);
    float a = (r.x - 0.5) * 3.4; // 岸向きに偏る
    vec2 kv = floor(vec2(cos(a), sin(a)) * n + 0.5); if (dot(kv, kv) < 1.0) kv = vec2(1.0, 0.0);
    vec2 k = kv * 2.0 * PI / 0.5; float kl = length(k);
    float om = sqrt((9.81 * kl + 7.3e-5 * kl * kl * kl) * tanh(kl * 0.08));
    float A = 0.0105 / pow(kl, 1.25) * (0.6 + 0.8 * r.y);
    float ph = dot(kv, vUv) * 2.0 * PI - om * uTime + r.z * 6.283;
    s.xy += -A * k * sin(ph); s.z += A * cos(ph);
  }
  outColor = vec4(s, 1.0);
}`;

// 乱れ・水中の気泡の移流。F = (乱れの強さ, 気泡, 砂の細粒, 砂の重い粒), U = さざ波の移流座標 2 相, K = (泡の粒の発生率, 飛沫の発生率, 表面の泡が進む速さ xz)
export const FOAM_FS =
  COMMON +
  BREAKER_FN +
  /* glsl */ `
in vec2 vUv;
layout(location=0) out vec4 outF;
layout(location=1) out vec4 outU;
layout(location=2) out vec4 outK;
layout(location=3) out vec4 outW;
uniform sampler2D tState, tFoam, tFlowUV, tFoamTex, tBedN, tSedB, tVol, tEddy;
uniform highp sampler3D tNoise3;
uniform float uDt, uTime;
uniform int uScene;
vec2 vel(vec4 s) { return s.yz / max(s.x, 5e-4); }` +
  JUMP_FN +
  /* glsl */ `
void main() {
  vec4 s = texture(tState, vUv);
  vec2 u = vel(s);
  vec2 wp = toWorld(vUv);
  u = vel(texture(tState, vUv - 0.5 * uDt * u / DOM_SIZE));
  u *= smoothstep(2e-4, 1.5e-3, s.x);
  vec4 jp = jumpAt(vUv);
  jp.z *= smoothstep(0.8, 0.35, length(textureLod(tBedN, vUv, 3.0).xy));
  float rol = jp.z;
  vec2 uf = mix(u * 1.05, jp.xy, 0.95 * rol);
  float rw = 0.0;
  Front f0 = getFront(0, wp.y), f1 = getFront(1, wp.y);
  for (int i = 0; i < 2; i++) {
    Front f = f0;
    if (i == 1) f = f1;
    if (f.x > 1.2 || f.J < 0.008) continue;
    float q = curlQ(f, wp.x), qe = mix(mix(0.50, 0.74, smoothstep(0.3, 1.0, f.e)), 0.88, smoothstep(1.0, 2.4, f.e)), a = f.w *
        smoothstep(0.05, 0.30, q) * smoothstep(qe + 0.04, qe - 0.10, q) * smoothstep(0.02, 0.30, f.e) * smoothstep(6.0, 3.5, f.e);
    a = max(a, 0.92 * f.w * smoothstep(0.0, 0.2, q) * smoothstep(1.04, 0.92, q) * smoothstep(1.3, 2.6, f.e) * float(1 - uScene));
    /* 落ちて広がる足元の泡も波と一緒に前へ */ if (a > rw) { rw = a; }
    uf = mix(uf, vec2(f.v, u.y), a);
  }
  /* 巻く波の面では、泡は波と一緒に進む */ // 表面の泡の速さ: 段差の上では水の平均の流れでなく、段差と一緒に進む
  // 取り残された泡は動かない。薄い引き波の上では、地面に触れて水より遅れる
  float stk = stickOf(s.x, vel(s)) * (1.0 - max(rol, rw)) * float(1 - uScene);
  uf *= (1.0 - stk) * mix(1.0, 0.45, smoothstep(9.0e-3, 3.0e-3, s.x) * smoothstep(0.05, -0.10, u.x) * (1.0 - max(rol, rw)));
  // 岩: 泡は水に浮いている間だけ残る。float_ = 浮いていられる度合い(水深8mm以下で0、28mm以上で1。水たまりでは8mmあれば1), pool = 水たまりの度合い
  float float_ = 1.0, pool = 0.0;
  if (uScene == 1) {
    vec2 pz = texture(tSedB, vUv).yz;
    pool = smoothstep(0.006, 0.016, pz.x) * smoothstep(-0.07, -0.03, pz.y);
    float_ = max(smoothstep(0.008, 0.028, s.x), pool * smoothstep(0.003, 0.008, s.x));
    // 迂回: 浅い岩へ乗り上げる向きの速さを消し、深い方へ滑らせる。岩に沿う向きの速さは残るので、泡は岩を回り込む。ゆるい流れでは、3.5cm 手前から向きを変える
    vec2 o = vec2(0.022) / DOM_SIZE, g = vec2(texture(tState, vUv + vec2(o.x, 0.0)).x - texture(tState, vUv - vec2(o.x, 0.0)).x,
        texture(tState, vUv + vec2(0.0, o.y)).x - texture(tState, vUv - vec2(0.0, o.y)).x) / 0.044;
    float gl = length(g), sf = length(uf);
    vec2 n = g / max(gl, 1e-4);
    float gk = smoothstep(0.03, 0.20, gl);
    float ha = texture(tState, vUv + uf / max(sf, 1e-3) * 0.035 / DOM_SIZE).x, turn =
        max(1.0 - float_, 0.85 * smoothstep(0.024, 0.008, ha) * smoothstep(0.80, 0.40, sf)) * gk;
    uf -= n * min(dot(uf, n), 0.0) * turn;
    uf += n * 0.20 * turn * smoothstep(3e-4, 2e-3, s.x);
  }
  vec2 back = vUv - uDt * uf / DOM_SIZE;
  vec4 F = texture(tFoam, back);
  vec4 U = texture(tFlowUV, back) + vec4(uf, uf) * uDt;
  if (fract(uTime / CYC) < fract((uTime - uDt) / CYC)) U.xy = vec2(0.0);
  if (fract((uTime - uDt) / CYC + 0.5) > fract(uTime / CYC + 0.5)) U.zw = vec2(0.0);
  vec2 e = 1.5 / vec2(textureSize(tState, 0));
  vec4 w = texture(tState, vUv - vec2(e.x,0)), ea = texture(tState, vUv + vec2(e.x,0)), so = texture(tState, vUv - vec2(0,e.y)),
      no = texture(tState, vUv + vec2(0,e.y));
  vec2 d = 2.0 * e * DOM_SIZE;
  float div = (vel(ea).x - vel(w).x) / d.x + (vel(no).y - vel(so).y) / d.y, curl = (vel(ea).y - vel(w).y) / d.x -
      (vel(no).x - vel(so).x) / d.y;
  vec2 ge = vec2(ea.x + ea.w - w.x - w.w, no.x + no.w - so.x - so.w) / d;
  float sp = length(u), steep = length(ge), deep = smoothstep(0.004, 0.018, s.x);
  float brk = max(smoothstep(2.0, 9.0, -div) * smoothstep(0.12, 0.32, steep) * smoothstep(0.10, 0.4, sp), 0.8 *
      smoothstep(0.32, 0.65, steep) * smoothstep(0.3, 0.8, sp)) * deep;
  if (uScene == 0) brk *= mix(0.10, 1.0, smoothstep(0.012, 0.042, s.x));
  float cf = 0.0, cj = 0.0, cl = 0.0;
  for (int i = 0; i < 2; i++) {
    Front f = f0;
    if (i == 1) f = f1;
    if (f.x > 1.2 || f.J < 0.008) continue;
    float q = curlQ(f, wp.x), nr = smoothstep(-0.15, 0.1, q) * smoothstep(1.2, 0.95, q);
    brk *= mix(1.0, 0.3 * smoothstep(1.0, 1.6, f.e), nr * f.w);
    if (q > 0.0 && q < 1.0) {
      float c = curlFoam(f, q, 0.0) * f.w;
      cf = max(cf, c * smoothstep(0.018, 0.055, f.J));
      cl = max(cl, c * smoothstep(0.008, 0.025, f.J) * smoothstep(1.3, 2.6, f.e));
      cj = max(cj, c * f.J * smoothstep(5.5, 2.0, f.e) * smoothstep(0.05, 0.9, f.e));
    }
  }
  float shear = smoothstep(14.0, 45.0, abs(curl)) * smoothstep(0.25, 0.8, sp) * deep;
  // 斜面へ突き当たる速さ
  vec4 b = textureLod(tBedN, vUv, 3.0);
  float sb = length(b.xy), un = dot(u, b.xy) / max(sb, 0.35);
  float imp = uScene == 1 ? smoothstep(0.16, 0.60, un) * smoothstep(0.35, 1.0, sb) * smoothstep(0.003, 0.016, s.x) *
      smoothstep(0.2, 4.0, -div) : 0.0;
  float fall = uScene == 1 ? smoothstep(0.5, 1.3, sp) * smoothstep(0.35, 1.0, steep) * smoothstep(0.002, 0.008, s.x) *
      step(0.0, -un) : 0.0;
  float dryN = 1.0 - smoothstep(0.0, 8e-4, min(min(w.x, ea.x), min(so.x, no.x))), edge = dryN *
      smoothstep(0.05, 0.30, dot(u, -normalize(vec2(ea.x - w.x, no.x - so.x) + 1e-6))) * smoothstep(3e-4, 2e-3, s.x);
  // 岩をかぶっただけの薄い水では、泡は生まれても残らない
  imp *= mix(0.25, 1.0, float_);
  fall *= float_;
  edge *= float_;
  // 進む水の先端: 数cm先の水が自分より浅く遅い所。ぬれた砂や薄い水の上を進むときも、先端は空気を巻き込んで白く縁取られる
  float tip = 0.0;
  if (uScene == 0 && sp > 0.14 && s.x > 3e-4) {
    vec2 dn = u / sp;
    for (int i = 1; i <= 3; i++) {
      vec4 a = texture(tState, vUv + dn * 0.017 * float(i) / DOM_SIZE);
      tip = max(tip, smoothstep(0.62, 0.25, a.x / s.x) * smoothstep(0.05, 0.22, sp - dot(vel(a), dn)) * (1.15 - 0.15 * float(i)));
    }
    tip *= smoothstep(0.14, 0.42, sp) * smoothstep(3e-4, 1.6e-3, s.x);
  }
  // 前の波が残した浅い水へ乗り上げる所では、転がる泡が前面から足元の先へこぼれ落ちる
  float toe = 0.0;
  if (uScene == 0 && s.x > 2e-4 && u.x < 1.2) for (int i = 0; i < 5; i++) {
    vec2 o = i < 3 ? vec2(-0.015 * float(i + 1), 0.0) : vec2(-0.022, i == 3 ? 0.022 : -0.022);
    vec4 a = texture(tState, vUv + o / DOM_SIZE);
    float hi = smoothstep(0.004, 0.014, a.x + a.w - s.x - s.w) * smoothstep(0.12, 0.35, vel(a).x) * smoothstep(0.010, 0.022, a.x);
    if (hi > 0.0) toe = max(toe, hi * texture(tVol, vUv + o / DOM_SIZE).x * (i < 3 ? 1.0 - 0.22 * float(i) : 0.8));
  }
  float tw = smoothstep(0.002, 0.008, toe);
  tip = max(tip, max(0.8 * tw, uScene == 0 ? 0.95 * smoothstep(0.03, 0.30, cl) * smoothstep(2e-4, 1e-3, s.x) : 0.0));
  F.x = F.x * exp(-uDt / 0.95);
  F.x += (1.0 - F.x) * (1.0 - exp(-uDt * (cf * 14.0 + brk * 10.0 + imp * 14.0 + fall * 5.0 + shear * 3.0 + tip * 12.0)));
  F.y = min(F.y * exp(-uDt / 0.80) + (cf * 9.0 + brk * 5.0 + imp * 7.0 + fall * 2.0 + shear * 0.5 + tip * 5.0) * uDt *
      (1.0 - F.y), 1.0);
  // 岩では (浮いていられる度合い, 水たまりの度合い)。砂では 描画で使うテクスチャの数を抑えるため、砂の表面の状態を相乗りさせる
  if (s.x < 2e-5) F.xy = vec2(0.0);
  F.zw = uScene == 1 ? vec2(float_, pool) : texture(tSedB, vUv).yz;
  float var = textureLod(tFoamTex, wp * 0.5 + vec2(0.07, 0.0) * floor(uTime * 0.5), 5.0).w;
  var = 0.25 + 1.5 * var * smoothstep(0.35, 0.6, var);
  // 泡の層の厚み[m]: 砕波・衝突・遡上の先端で生まれ、表面の流れに運ばれる。流れの集まる先端では押し寄せて盛り上がり、つぶれながら減る
  vec4 fu = texture(tFlowUV, vUv);
  float ph = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0));
  vec4 ed = mix(textureLod(tEddy, (wp - fu.xy) * 2.0, 0.0), textureLod(tEddy, (wp - fu.zw) * 2.0 + vec2(0.37, 0.61), 0.0), ph);
  float mob = smoothstep(1.5e-4, 2.2e-3, s.x) * (1.0 - stk) * float_, tb = sqrt(sat(F.x));
  vec2 us = uf + mob * (1.0 - 0.6 * max(rol, rw)) * ((0.015 + 0.12 * tb) * ed.xy + (0.022 + 0.10 * tb) * ed.zw);
  vec4 W = texture(tVol, vUv - uDt * us / DOM_SIZE);
  vec2 te = 2.2 / vec2(textureSize(tVol, 0));
  float a0 = texture(tVol, vUv + vec2(te.x, 0.0)).x, a1 = texture(tVol, vUv - vec2(te.x, 0.0)).x, a2 =
      texture(tVol, vUv + vec2(0.0, te.y)).x, a3 = texture(tVol, vUv - vec2(0.0, te.y)).x;
  float gs = length(vec2((a0 - a1) * float(textureSize(tVol, 0).x) / (4.4 * DOM_SIZE.x), (a2 - a3) *
      float(textureSize(tVol, 0).y) / (4.4 * DOM_SIZE.y)));
  W.x *= 1.0 + uDt * clamp(-div, -5.0, 9.0) * (1.0 - rol) * smoothstep(0.045, 0.015, W.x);
  W.x += (0.25 * (a0 + a1 + a2 + a3) - W.x) * (0.008 + 0.40 * smoothstep(0.45, 1.3, gs));
  // 前面の足元まで覆う
  float ripe = smoothstep(0.06, 0.46, F.y);
  /* 砕け始めは細かな気泡だけ。空気が混ざるにつれて厚い泡に育つ */ float lum = textureLod(tEddy, (wp - fu.xy) * 0.9 + 0.3, 3.0).x, patch_ =
      clamp(0.75 + 1.1 * lum, 0.25, 1.35);
  float tg = max(max(0.50 * cj * mix(0.30, 1.0, ripe), mix(0.08, 1.0, ripe) * brk * brk *
      (0.004 + 0.09 * min(s.x, 0.12) + 0.010 * steep)), max(edge * (uScene == 0 ? 0.017 : 0.008) * smoothstep(0.12, 0.9, sp) *
      (0.35 + 1.3 * W.z), max(imp * 0.022, fall * 0.007))) * patch_;
  tg = max(tg, mix(0.08, 1.0, ripe) * rol * min(0.24 * jp.w, 0.017) * (0.80 + 0.20 * patch_));
  // 乾いた砂へ乗り上げる先端にも、後ろの泡がかぶさる
  if (uScene == 0 && sp > 0.1) {
    vec2 fw = u / sp * 0.030 / DOM_SIZE;
    float cv = texture(tVol, vUv - fw).x * (1.0 - smoothstep(2e-4, 1.5e-3, texture(tState, vUv + fw).x));
    tg = max(tg, smoothstep(0.12, 0.35, sp) * smoothstep(3e-4, 1.5e-3, s.x) * min(0.75 * cv, 0.014));
  }
  tg = max(tg, min(0.85 * toe, 0.015) * (0.75 + 0.25 * patch_));
  tg = max(tg, tip * mix(0.0065, 0.0135, smoothstep(0.25, 1.1, sp)) * (0.55 + 0.45 * patch_));
  tg *= float_;
  float made = max(tg - W.x, 0.0) * (1.0 - exp(-uDt * (16.0 + 26.0 * tip)));
  W.y = mix(W.y * exp(-uDt / 1.1), 1.0, sat(made / max(tg, 1e-3) * 4.0));
  W.y = max(W.y, 0.95 * sat(1.3 * tip));
  W.x += made; /* 先端の泡は湧き続けているので、古い泡のような穴は開かない */
  float keep = pool * float_ * smoothstep(0.60, 0.22, sp);
  W.x = max(W.x * exp(-uDt * (0.55 * (1.0 - 0.75 * keep) + 9.0 * (1.0 - float_) + 0.9 * smoothstep(0.010, 0.040, W.x) + 1.3 *
      (1.0 - mob) * (1.0 - stk) + 0.35 * stk + (uScene == 1 ? 14.0 * smoothstep(0.45, 1.2, max(sb * (1.0 - pool), steep)) *
      smoothstep(0.110, 0.040, s.x) : 0.0))) - 0.0009 * uDt * (1.0 - 0.7 * keep), 0.0);
  /* 切り立つ岩を流れ落ちる所では厚みを保てない */ if (wp.x < -1.2) W.x = 0.0;
  // 泡の塊の凹凸も流れに乗せて運び、湧き上がる所で新しい塊に入れ替える(z = 数cmの塊, w = 1cmほどの塊)
  float n1 = mix(textureLod(tNoise3, vec3(wp * 5.2, uTime * 0.10), 0.0).r,
      textureLod(tNoise3, vec3(wp.yx * 3.3 + 0.4, uTime * 0.08), 0.0).r, smoothstep(0.012, 0.035, W.x)), n2 =
      textureLod(tNoise3, vec3(wp * 10.8 + 0.2, uTime * 0.2), 0.0).r;
  float nw = 1.0 - exp(-uDt * (0.8 + 2.4 * tb + 5.0 * smoothstep(3.0, 12.0, abs(div) + 0.5 * abs(curl)) + 9.0 *
      sat(made / max(tg, 1e-3) * 6.0)));
  W.zw = mix(W.zw, clamp((vec2(n1, n2) - 0.52) * vec2(1.9, 1.3) + 0.54, 0.0, 1.0), W.x < 6e-4 ? 1.0 : nw);
  outW = vec4(min(W.x, 0.09), sat(W.y), W.zw);
  outF = F;
  outU = clamp(U, -4.0, 4.0);
  outK = vec4((brk * 16.0 + shear * 1.5 + fall * 6.0 + imp * 26.0) * var + edge * (uScene == 0 ? 13.0 : 3.0) + F.y * F.y *
      (uScene == 1 ? 5.5 : 1.6) * deep, imp * 60.0 + fall * 2.0 + brk * (uScene == 1 ? 5.0 : 2.0), uf);
}`;

// 岩の水たまり: 水が引いても残る深さを、地形だけから求める。どの縁から水がこぼれるかを隣から隣へ伝える(くぼみを水で満たす計算)。r = 水がこぼれる高さ, g = 残る深さ, b = r と同じ
export const POOL_FS =
  COMMON +
  /* glsl */ `
out vec4 outColor;
uniform sampler2D tState, tPool;
uniform int uFirst;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), N = textureSize(tState, 0);
  float b = texelFetch(tState, c, 0).w, z = 9.0;
  if (c.x == 0 || c.x == N.x - 1) z = b;
  else if (uFirst == 0) for (int i = 0; i < 4; i++) {
    ivec2 o = i < 2 ? ivec2(i * 2 - 1, 0) : ivec2(0, i * 2 - 5), q = c + o;
    q.y = (q.y + N.y) % N.y;
    z = min(z, texelFetch(tPool, q, 0).x);
  }
  z = max(z, b);
  outColor = vec4(z, z - b, z, b);
}`;

// 基質の含水と水の濁り。G = (間隙飽和度, 表面のぬれ, プランクトン, 河川水)。濁りは turbidity.js の単位の何倍か
export const GROUND_FS =
  COMMON +
  NOISE +
  /* glsl */ `
in vec2 vUv;
out vec4 outColor;
// uMurk = 沖から入ってくる濁りの濃さ
uniform sampler2D tState, tGround, tImpact;
uniform float uDt, uKs, uDrain, uDry, uSea, uInit, uTime;
uniform int uScene;
uniform vec2 uMurk;
// 入ってくる水のむら。プランクトンは筋状に集まり、河川水は境目のはっきりした塊で来る
vec2 inflow(vec2 p) {
  vec2 q = vec2(p.x - 0.045 * uTime, p.y + 1.0);
  vec2 w = vec2(fbm(q * 1.5 + 0.3, ivec2(0, 3), 3, 0.5, 71), fbm(q * 1.5 + vec2(5.2, 0.0), ivec2(0, 3), 3, 0.5, 72)) - 0.5;
  float a = fbm(vec2(q.x * 2.0, q.y) * vec2(1.0, 2.0) + 1.3 * w, ivec2(0, 4), 4, 0.55, 73), b =
      fbm(q * 1.5 + 1.6 * w.yx, ivec2(0, 3), 4, 0.5, 74);
  return vec2(mix(0.70, 1.30, smoothstep(0.30, 0.70, a)), mix(0.62, 1.22, smoothstep(0.40, 0.58, b)));
}
ivec2 N;
vec4 G(ivec2 c) {
  c.x = clamp(c.x, 0, N.x-1);
  c.y = (c.y + N.y) % N.y;
  return texelFetch(tGround, c, 0);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  N = textureSize(tGround, 0);
  vec4 s = texelFetch(tState, c, 0);
  float z = s.w - uSea;
  // 毛管帯: 地下水面からの高さで決まる平衡飽和度
  float eq = uScene == 0 ? 0.20 + 0.80 * smoothstep(0.085, 0.012, z) : smoothstep(0.03, -0.01, z);
  if (uInit > 0.5) {
    outColor = vec4(eq, step(z, 0.0), uMurk * inflow(toWorld(vUv)));
    return;
  }
  vec4 g = G(c);
  float nb = 0.25 * (G(c+ivec2(1,0)).x + G(c-ivec2(1,0)).x + G(c+ivec2(0,1)).x + G(c-ivec2(0,1)).x);
  float wet = smoothstep(2e-5, 3e-4, s.x);
  // 1cm の表層を満たす速さ
  float fill = uScene == 0 ? uKs * (1.0 + 5.0 * (1.0 - g.x)) / (0.38 * 0.004) : 7.0;
  g.x += wet * fill * (1.0 - g.x) * uDt;
  // 引いた後の照りは水が抜けるだけなので数秒で落ちる。その先は蒸発でしか乾かず、2時間ほどかかる(波の合間には乾かない)
  float held = max(eq, uScene == 0 ? 0.74 : 0.92);
  g.x += (1.0 - wet) * (g.x > held ? (held - g.x) * (1.0 - exp(-uDt / (uDrain * 0.6))) : (eq - g.x) * (1.0 - exp(-uDt / uDry)));
  // しみは数cmで止まる(乾かないので、止めないと全体に広がる)
  g.x += max(nb - g.x - (uScene == 0 ? 0.02 : 0.06), 0.0) * min(uDt * (uScene == 0 ? 1.1 : 0.25), 0.2);
  g.y += (wet - g.y) * (1.0 - exp(-uDt / (wet > g.y ? 0.05 : 1.3)));
  // 飛沫が落ちた所はしみになる
  float hit = sat(textureLod(tImpact, (vec2(c) + 0.5) / vec2(N), 0.0).g) * (1.0 - wet);
  g.x += hit * 0.45 * (1.0 - g.x);
  g.y += hit * 0.5 * (1.0 - g.y);
  // 流れに乗せて運び、沖と底のかき混ぜで少しずつ入れ替える
  vec2 m = g.zw;
  if (s.x > 3e-4 && uMurk.x + uMurk.y + m.x + m.y > 1e-5) {
    vec2 u = s.yz / max(s.x, 1e-3);
    vec4 b = textureLod(tGround, vUv - uDt * u / DOM_SIZE, 0.0);
    m = b.zw;
    vec2 p = toWorld(vUv);
    m += (uMurk * inflow(p) - m) * (1.0 - exp(-uDt * (0.22 + 2.5 * smoothstep(-0.85, -1.0, p.x))));
  }
  outColor = vec4(sat(g.x), sat(g.y), max(m, 0.0));
}`;

export const COPY_BED_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv; out vec4 outColor; uniform sampler2D tHeight; uniform float uSea; uniform int uScene;
void main() {
  // 計算格子 1 マスぶんを平均した地形
  vec2 s = vec2(textureSize(tHeight, 0)); ivec2 n = ivec2(DOM_SIZE.x / DOM_SIZE.y * 0.0) ; float b = 0.0;
  vec2 cell = fwidth(vUv);
  for (int j = 0; j < 6; j++) for (int i = 0; i < 6; i++)
    b += texelFetch(tHeight, ivec2((vUv + ((vec2(i, j) + 0.5) / 6.0 - 0.5) * cell) * s), 0).x;
  b /= 36.0;
  outColor = vec4(max(uSea - b, 0.0) * step(b, uSea), 0.0, 0.0, b);
}`;

// 集光模様: 水面で屈折した光線の束を底面に落とし、面積比で明るさを出す
export const CAUSTIC_VS =
  COMMON +
  /* glsl */ `
in vec3 position;
uniform sampler2D tSurf;
uniform vec3 uSun;
uniform vec2 uCell;
out float vI;
// 光が底に届く位置
vec2 land(vec2 uv) {
  vec4 s = textureLod(tSurf, uv, 0.0);
  {
    float k = smoothstep(0.12, 0.45, length(s.xy));
    if (k > 0.0) {
      vec2 o = uCell * 1.5;
      s = mix(s, 0.25 * (textureLod(tSurf, uv + o, 0.0) + textureLod(tSurf, uv - o, 0.0) +
          textureLod(tSurf, uv + vec2(o.x, -o.y), 0.0) + textureLod(tSurf, uv + vec2(-o.x, o.y), 0.0)), k);
    }
  }
  /* 急な波面は計算の格子で段になるので、ならしてから */ vec3 r = refract(-uSun, normalize(vec3(-s.x, 1.0, -s.y)), 1.0 / 1.34);
  return toWorld(uv) + r.xz / max(-r.y, 0.3) * min(s.z, 0.4);
}
void main() { // 集まり具合(面積の縮み)を頂点で求め、面の中は滑らかにつなぐ
  vec2 uv = position.xy, q = land(uv), a = land(uv + vec2(uCell.x, 0.0)) - land(uv - vec2(uCell.x, 0.0)), b =
      land(uv + vec2(0.0, uCell.y)) - land(uv - vec2(0.0, uCell.y));
  vec2 c = 2.0 * uCell * DOM_SIZE;
  vI = min(c.x * c.y / max(abs(a.x * b.y - a.y * b.x), 1e-9), 5.0);
  gl_Position = vec4(toUV(q) * 2.0 - 1.0, 0.0, 1.0);
}`;
export const CAUSTIC_FS =
  COMMON + /* glsl */ `in float vI; out vec4 outColor; void main() { outColor = vec4(vI, 0.0, 0.0, 1.0); }`;

// 泡の層を滑らかに拡大し(3次のB-スプライン)、流れに乗る中くらい・小さい塊を足す。x = 厚み, y = 新しさ, z = 塊の盛り上がり(0〜1), w = 細かな塊だけ
export const VOL_FS =
  COMMON +
  /* glsl */ `
uniform float uTime, uFroth;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tMap, tVol, tFlowUV, tFoamK;
uniform highp sampler3D tNoise3;
vec4 cubic(vec2 uv) {
  vec2 sz = vec2(textureSize(tVol, 0)), p = uv * sz - 0.5, f = fract(p);
  p -= f;
  vec2 f2 = f * f, f3 = f2 * f, w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w3 = f3 / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) /
      6.0, w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3, h0 = (p - 0.5 + w1 / g0) / sz, h1 = (p + 1.5 + w3 / g1) / sz;
  return g0.y * (g0.x * texture(tVol, h0) + g1.x * texture(tVol, vec2(h1.x, h0.y))) + g1.y *
      (g0.x * texture(tVol, vec2(h0.x, h1.y)) + g1.x * texture(tVol, h1));
}
vec2 lumps(vec2 q, float o, float e) {
  q += 0.016 * (vec2(textureLod(tNoise3, vec3(q * 2.1, o), 1.0).r, textureLod(tNoise3, vec3(q.yx * 2.1, o + 0.5), 1.0).r) - 0.5);
  float t = uTime * 0.06 + e;
  return vec2(textureLod(tNoise3, vec3(q * 7.3, t + o), 0.5).r, textureLod(tNoise3, vec3(q.yx * 16.0, t * 1.7 + o), 0.5).r);
}
void main() {
  vec4 W = cubic(vUv);
  if (W.x < 3e-4) {
    outColor = vec4(W.xy, 0.5, 0.5);
    return;
  }
  vec2 p = toWorld(vUv);
  if (uFroth > 0.0) W.x *= mix(1.0, mix(0.26, 0.92, smoothstep(0.45, 0.95, W.y)), uFroth * uFroth);
  /* 半々では盛り上がりを多めに残す。 勢いが収まった泡は早く平らになり、下の網目が見える */ float hole = smoothstep(mix(0.0075, 0.0130, uFroth), 0.0025, W.x) *
      smoothstep(mix(0.75, 0.95, uFroth), 0.35, W.y);
  if (hole > 0.01) W.x *= mix(1.0, textureLod(tMap, vUv, 1.0).g, hole);
  /* 古く薄い層から穴が開く */ float sk = smoothstep(0.4, 0.9, textureLod(tMap, vUv, 1.0).a);
  W.x *= mix(1.0, smoothstep(0.12, 0.50, textureLod(tMap, vUv, 0.0).g), sk * smoothstep(0.026, 0.010, W.x));
  /* 取り残された泡は、弾けた所から厚みも無くなる */ /* 取り残された泡では模様も動かさない */ vec4 fu = texture(tFlowUV, vUv) * (1.0 - sk);
  float k = mix(smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0)), 0.5, sk);
  vec2 ev = (1.0 - sk) * (cycSeed(uTime) + 0.20 * cycAge(uTime)) * smoothstep(0.15, 0.8, W.y);
  /* 新しい泡ほど、張り替えのたびに別の塊へ替わる */ vec2 l = mix(lumps(p - fu.xy, 0.0, ev.x), lumps(p - fu.zw, 0.37, ev.y), k);
  {
    vec4 gx = dFdx(fu), gy = dFdy(fu);
    vec2 c = fwidth(p);
    float g = mix(length(vec4(gx.xy / c.x, gy.xy / c.y)), length(vec4(gx.zw / c.x, gy.zw / c.y)), k), a =
        smoothstep(0.40, 1.1, g);
    if (a > 0.0) {
      vec2 us = texture(tFoamK, vUv).zw, d;
      vec4 c2 = cyc2(uTime);
      d = c2.xy;
      float kc = abs(d.x) / (0.5 * CYC2);
      vec2 lc = mix(lumps(p - us * d.x, 0.71, 9.0 * c2.z), lumps(p - us * d.y, 0.23, 9.0 * c2.w), kc);
      l = mix(l, (lc - 0.52) / sqrt(kc * kc + (1.0 - kc) * (1.0 - kc)) + 0.52, a);
    }
  }
  /* 流れに強く引き伸ばされた所は、伸びていない模様へ替える */ l = (l - 0.52) / sqrt(k * k + (1.0 - k) * (1.0 - k)) + 0.52;
  float ms = smoothstep(0.30, 0.75, W.w), big = smoothstep(0.006, 0.026, W.x);
  outColor = vec4(W.xy, sat(0.52 + (W.z - 0.52) * mix(0.75, 1.15, big) + (l.x - 0.52) * mix(0.60, 0.42, big) *
      (1.0 - 0.25 * uFroth) + (l.y - 0.52) * mix(mix(0.17, 0.42, ms), 0.50, uFroth)), l.y);
}`;
