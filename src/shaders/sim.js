import { COMMON, NOISE } from './common.js';
import { BREAKER_FN } from './breaker.js';

// ---- 浅水方程式(HLL + 静水圧再構成 + MUSCL)。state = (h, hu, hw, b) ----
export const SWE_FS = COMMON + /* glsl */`
in vec2 vUv; out vec4 outColor;
uniform sampler2D tState; uniform sampler2D tGround; // ground.x = 間隙飽和度
uniform float uDt, uG, uNu, uCf, uKs, uRetain, uEvap, uEddy;
uniform float uTime; uniform vec4 uWave[5]; // (中心時刻, 振幅, 幅, 位相)
uniform vec4 uWaveB[5]; // (遅れ, 斜め, 引き波の深さ, -)
uniform float uSea;
ivec2 N;
vec4 T(ivec2 c) { c.x = clamp(c.x, 0, N.x - 1); c.y = (c.y + N.y) % N.y; return texelFetch(tState, c, 0); }
// (h, eta, u, w)
vec4 prim(vec4 q) {
  float h = q.x; float e = 2e-4; float h4 = h*h*h*h;
  float k = 1.41421356 * h / sqrt(h4 + max(h4, e*e*e*e));
  return vec4(h, h + q.w, q.yz * k);
}
// 勾配制限。なましを弱めて波の角と細かな流れを残す
vec4 mm(vec4 a, vec4 b) { return 0.5 * (sign(a) + sign(b)) * min(1.3 * min(abs(a), abs(b)), 0.5 * abs(a + b)); }
// 面のフラックス。戻り値 (質量, 法線運動量[左], 接線運動量, 法線運動量[右])
vec4 face(vec4 L, vec4 R) {
  float bL = L.y - L.x, bR = R.y - R.x, bs = max(bL, bR);
  float hl = max(0.0, L.y - bs), hr = max(0.0, R.y - bs);
  if (hl + hr < 1e-7) return vec4(0.0, 0.5*uG*(L.x*L.x), 0.0, 0.5*uG*(R.x*R.x));
  float cl = sqrt(uG * hl), cr = sqrt(uG * hr);
  float sl = min(L.z - cl, R.z - cr), sr = max(L.z + cl, R.z + cr);
  if (hl < 1e-6) sl = R.z - 2.0 * cr;
  if (hr < 1e-6) sr = L.z + 2.0 * cl;
  sl = min(sl, 0.0); sr = max(sr, 0.0);
  float inv = 1.0 / max(sr - sl, 1e-6);
  vec2 fl = vec2(hl * L.z, hl * L.z * L.z + 0.5 * uG * hl * hl);
  vec2 fr = vec2(hr * R.z, hr * R.z * R.z + 0.5 * uG * hr * hr);
  vec2 f = (sr * fl - sl * fr + sl * sr * (vec2(hr, hr * R.z) - vec2(hl, hl * L.z))) * inv;
  float ft = f.x * (f.x > 0.0 ? L.w : R.w);
  return vec4(f.x, f.y + 0.5*uG*(L.x*L.x - hl*hl), ft, f.y + 0.5*uG*(R.x*R.x - hr*hr));
}
// 半ステップ先の値を見積もる(MUSCL-Hancock)。粘りで抑えなくても安定する
vec4 half_(vec4 c, vec4 s, float k) { vec4 l = c - s, r = c + s; float dh = -k * (r.x * r.z - l.x * l.z); return vec4(dh, dh, -2.0 * k * (c.z * s.z + uG * s.y), -2.0 * k * c.z * s.w); }
// 1 方向の寄与 (dh, dhn, dht)
vec3 axis(vec4 m2, vec4 m1, vec4 c, vec4 p1, vec4 p2) {
  vec4 s0 = 0.5 * mm(m1 - m2, c - m1), s1 = 0.5 * mm(c - m1, p1 - c), s2 = 0.5 * mm(p1 - c, p2 - p1);
  // ごく薄い膜では 1 次精度に落として正値性を守る
  if (min(m1.x, c.x) < 3e-4) { s0 = vec4(0.0); }
  if (min(c.x, min(m1.x, p1.x)) < 3e-4) { s1 = vec4(0.0); }
  if (min(p1.x, c.x) < 3e-4) { s2 = vec4(0.0); }
  vec4 cl = c - s1, cr = c + s1; float k = 0.5 * uDt * float(N.y) / 2.0; vec4 t0 = half_(m1, s0, k) * step(3e-4, min(m1.x, c.x)), t1 = half_(c, s1, k) * step(3e-4, min(c.x, min(m1.x, p1.x))), t2 = half_(p1, s2, k) * step(3e-4, min(p1.x, c.x));
  t0.xy = max(t0.xy, -0.4 * m1.x); t1.xy = max(t1.xy, -0.4 * c.x); t2.xy = max(t2.xy, -0.4 * p1.x); cl += t1; cr += t1;
  vec4 fw = face(m1 + s0 + t0, cl), fe = face(cr, p1 - s2 + t2);
  float src = -0.5 * uG * (cl.x + cr.x) * ((cr.y - cr.x) - (cl.y - cl.x));
  return vec3(fw.x - fe.x, fw.w - fe.y + src, fw.z - fe.z);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy); N = textureSize(tState, 0);
  float idx = float(N.y) / 2.0;
  vec4 q = T(c);
  vec4 C = prim(q);
  vec4 W = prim(T(c + ivec2(-1,0))), E = prim(T(c + ivec2(1,0)));
  vec4 S = prim(T(c + ivec2(0,-1))), NN = prim(T(c + ivec2(0,1)));
  if (C.x + W.x + E.x + S.x + NN.x < 1e-7) { outColor = vec4(0.0, 0.0, 0.0, q.w); return; }
  vec4 WW = prim(T(c + ivec2(-2,0))), EE = prim(T(c + ivec2(2,0)));
  vec4 SS = prim(T(c + ivec2(0,-2))), N2 = prim(T(c + ivec2(0,2)));
  vec3 dx = axis(WW, W, C, E, EE);
  vec3 dz = axis(SS.xywz, S.xywz, C.xywz, NN.xywz, N2.xywz);
  float k = uDt * idx;
  float h = q.x + k * (dx.x + dz.x);
  vec2 m = q.yz + k * vec2(dx.y + dz.z, dx.z + dz.y);
  h = max(h, 0.0);
  if (h < 1e-6) { outColor = vec4(0.0, 0.0, 0.0, q.w); return; }
  // 渦粘性: 水そのものはさらさらなので、せん断の強い所だけに効かせる(Smagorinsky)
  vec2 lap = W.zw + E.zw + S.zw + NN.zw - 4.0 * C.zw; vec2 sx = (E.zw - W.zw) * 0.5, sz = (NN.zw - S.zw) * 0.5;
  float eddy = uEddy + 0.030 / idx * sqrt(2.0 * (sx.x * sx.x + sz.y * sz.y) + sq(sx.y + sz.x));
  float wetN = step(1e-3, min(min(W.x, E.x), min(S.x, NN.x)));
  // 砕けている急な前面だけは、渦が波の勢いを奪う
  vec2 gr = vec2(E.y - W.y, NN.y - S.y) * 0.5 * idx; float br = smoothstep(0.30, 0.75, length(gr)) * wetN * smoothstep(0.012, 0.035, h);
  m += wetN * uDt * (eddy + 0.0030 * br) * h * lap * idx * idx; m *= 1.0 - br * uDt * 1.2;
  // 底面摩擦(陰的): 層流項 3nu/h^2 と乱流項 Cf|u|/h
  float e = 2e-4; float h4 = h*h*h*h;
  vec2 u = m * 1.41421356 * h / sqrt(h4 + max(h4, e*e*e*e));
  float sp = length(u);
  float fr = 3.0 * uNu / (h * h) + uCf * sp / h;
  u /= 1.0 + uDt * fr;
  // 付着: 保持厚より薄い膜は毛管力で止まる
  u *= smoothstep(uRetain * 0.35, uRetain, h);
  sp = length(u); if (sp > 2.4) u *= 2.4 / sp;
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
      float w = uWave[i].w; float d = uWaveB[i].x * (sin(PI * p.y + w) + 0.55 * sin(2.0 * PI * p.y + 2.3 * w) + 0.35 * sin(3.0 * PI * p.y + 4.1 * w));
      float t = (uTime - uWave[i].x - d) / uWave[i].z;
      // 前面が急で後ろが緩い非対称の波形
      float tt = t < 0.0 ? t * 1.35 : t * 0.72;
      float amp = uWave[i].y * (1.0 + 0.22 * sin(PI * p.y + w * 1.7) + 0.14 * sin(PI * p.y * 3.0 + w * 3.1));
      eta += amp / sq(cosh(clamp(tt, -8.0, 8.0))) - amp * uWaveB[i].z * exp(-sq((t - 3.1) / 1.5));
    }
    float H = max(uSea - q.w, 0.02); float c0 = sqrt(uG * H);
    // 外向き波は eta - ub で判定し、入射分だけを足す
    float etaNow = h + q.w - uSea; float out_ = 0.5 * (etaNow - u.x * H / c0);
    float target = eta + out_ * (1.0 - zone);
    float r = 1.0 - exp(-uDt * 26.0 * zone);
    h = max(0.0, h + (target - etaNow) * r);
    u.x += ((eta - out_ * (1.0 - zone)) * c0 / H - u.x) * r;
    u.y *= 1.0 - r;
  }
  outColor = vec4(h, u * h, q.w);
}`;

// 水面を描画解像度に整える。S0 = (傾きx, 傾きz, 水深, 水面高)
export const SURFACE_FS = COMMON + /* glsl */`
in vec2 vUv; out vec4 outColor;
uniform sampler2D tState, tBedN, tRipple, tFlowUV, tFoamK, tFoam, tFoamTex;
float lump(vec2 p, vec4 fu, float k) { vec4 a = textureLod(tFoamTex, (p - fu.xy) * 2.0, 2.8), b = textureLod(tFoamTex, (p - fu.zw) * 2.0 + vec2(0.37, 0.5), 2.8); return mix(a.w - 0.35 * a.y, b.w - 0.35 * b.y, k); }
uniform float uTime, uRipple, uMeniscus;
ivec2 N;
vec4 T(ivec2 c) { c.x = clamp(c.x, 0, N.x - 1); c.y = (c.y + N.y) % N.y; return texelFetch(tState, c, 0); }
vec4 wB(float t) { float t2 = t*t, t3 = t2*t; return vec4(1.0-3.0*t+3.0*t2-t3, 4.0-6.0*t2+3.0*t3, 1.0+3.0*t+3.0*t2-3.0*t3, t3) / 6.0; }
vec4 dB(float t) { float t2 = t*t; return vec4(-1.0+2.0*t-t2, -4.0*t+3.0*t2, 1.0+2.0*t-3.0*t2, t2) * 0.5; }
void main() {
  N = textureSize(tState, 0);
  vec2 g = vUv * vec2(N) - 0.5; ivec2 b = ivec2(floor(g)); vec2 f = g - vec2(b);
  vec4 wx = wB(f.x), wy = wB(f.y), dx = dB(f.x), dy = dB(f.y);
  float W = 0.0, E = 0.0, Hs = 0.0; vec2 dW = vec2(0.0), dE = vec2(0.0), dH = vec2(0.0); vec2 M = vec2(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec4 s = T(b + ivec2(i - 1, j - 1));
    float wet = smoothstep(2e-5, 1e-3, s.x);
    float w = wx[i] * wy[j]; vec2 d = vec2(dx[i] * wy[j], wx[i] * dy[j]);
    float eta = s.x + s.w;
    W += w * wet; E += w * wet * eta; Hs += w * s.x; M += w * s.yz;
    dW += d * wet; dE += d * wet * eta; dH += d * s.x;
  }
  float idx = float(N.y) / 2.0; dW *= idx; dE *= idx; dH *= idx;
  vec4 bed = textureLod(tBedN, vUv, 0.0);
  float h = 0.0; vec2 sl = bed.xy;
  if (Hs > 1e-6) {
    // 溜まった水は平らな水面として岩と交差させ、薄い膜は底面に沿わせる
    float pool = smoothstep(0.004, 0.014, Hs) * step(1e-3, W); float bs = length(bed.xy);
    pool *= mix(1.0, smoothstep(0.010, 0.030, Hs), smoothstep(0.9, 1.8, bs)); // 急斜面を流れる水は面に沿わせる
    float eta = E / max(W, 1e-3); vec2 dEta = (dE - eta * dW) / max(W, 1e-3);
    float hp = eta - bed.z; float hf = Hs; vec2 sf = bed.xy * 0.9 + dH;
    // 接触線の丸み: 前進する薄い縁に表面張力の厚みを与える
    vec2 u = M / max(Hs, 1e-4);
    float men = uMeniscus * smoothstep(0.03, 0.25, length(u)) * smoothstep(0.0002, 0.0012, Hs);
    float hm = sqrt(hf * (hf + 2.0 * men)); sf += dH * ((hf + men) / max(hm, 1e-5) - 1.0); hf = hm;
    if (hp <= 0.0) { hp = min(hf, 3e-4); dEta = bed.xy; }
    h = mix(hf, hp, pool); sl = mix(sf, dEta, pool);
    // 小さなさざ波(流れに乗る)
    vec4 fu = textureLod(tFlowUV, vUv, 0.0); vec4 fo = textureLod(tFoam, vUv, 0.0);
    vec2 p = toWorld(vUv); float ph = fract(uTime / CYC); float k = abs(2.0 * ph - 1.0);
    vec3 r1 = textureLod(tRipple, (p - fu.xy) * 2.0, 0.0).xyz + 0.6 * textureLod(tRipple, (p - fu.xy).yx * 3.0 + 0.37, 0.0).yxz;
    vec3 r2 = textureLod(tRipple, (p - fu.zw) * 2.0 + 0.5, 0.0).xyz + 0.6 * textureLod(tRipple, (p - fu.zw).yx * 3.0 + 0.81, 0.0).yxz;
    vec3 r = mix(r1, r2, k) / sqrt(k * k + (1.0 - k) * (1.0 - k));
    float amp = uRipple * smoothstep(0.004, 0.045, h) * (1.0 + 2.2 * fo.y);
    sl += r.xy * amp; h = max(h + r.z * amp * smoothstep(0.02, 0.05, h), h * 0.5);
    // 濃い泡は塊として盛り上がる
    float fa = 0.017 * smoothstep(0.30, 1.0, fo.x) * (1.0 - 0.7 * fo.w) * smoothstep(0.006, 0.035, h);
    if (fa > 1e-4) { vec4 ff = fu; float kf = smoothstep(0.0, 1.0, k), e = 0.004, l0 = lump(p, ff, kf); sl += fa * vec2(lump(p + vec2(e, 0.0), ff, kf) - l0, lump(p + vec2(0.0, e), ff, kf) - l0) / e; h += fa * l0; }
  }
  sl = clamp(sl, -3.0, 3.0);
  outColor = vec4(sl, h, bed.z + h);
}`;

// さざ波(重力-表面張力波の分散関係)50cm タイル
export const RIPPLE_FS = COMMON + NOISE + /* glsl */`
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

// 泡・気泡混入・濁りの移流。F = (表面の泡, 水中の気泡, 濁り, 泡の古さ), U = 細部模様の移流座標 2 相
// K.x = 泡の有無。近くは寄り集まり少し離れると反発する規則で、量に応じて 一面→穴→網目→切れ端→点 と自然に形が変わる。
// 流れで引き伸ばされても常に元の太さへ戻り、急な岩では岩肌に沿った距離で測る
export const FOAM_FS = COMMON + BREAKER_FN + /* glsl */`
in vec2 vUv; layout(location=0) out vec4 outF; layout(location=1) out vec4 outU; layout(location=2) out vec4 outK;
uniform sampler2D tState, tFoam, tFlowUV, tFoamK, tFoamTex;
uniform float uDt, uTime, uFoamGain, uFoamLife, uSilt; uniform int uScene;
vec2 vel(vec4 s) { return s.yz / max(s.x, 5e-4); }
float K(vec2 uv) { return textureLod(tFoamK, uv, 0.0).x; }
void main() {
  vec4 s = texture(tState, vUv); vec2 u = vel(s); vec2 wp = toWorld(vUv);
  vec2 mid = vUv - 0.5 * uDt * u / DOM_SIZE; u = vel(texture(tState, mid));
  float moving = smoothstep(2e-4, 1.5e-3, s.x); u *= moving;
  vec4 F0 = texture(tFoam, vUv);
  // 計算格子より小さい渦が泡をちぎる
  float tb = (0.03 + 0.20 * F0.y) * smoothstep(0.02, 0.35, length(u)) * smoothstep(0.003, 0.02, s.x); float tt = uTime * 1.7;
  vec2 sw = vec2(sin(wp.y * PI * 14.0 + 1.9 * sin(wp.x * 23.0 + tt) + tt), sin(wp.x * 41.0 + 2.1 * sin(wp.y * PI * 9.0 - tt) - tt * 1.3)) + 0.7 * vec2(sin(wp.y * PI * 31.0 - 2.0 * sin(wp.x * 57.0 - tt * 1.4)), sin(wp.x * 88.0 + 1.8 * sin(wp.y * PI * 22.0 + tt * 1.6)));
  float lag = 1.0 - 0.32 * smoothstep(0.05, 0.5, F0.y) * smoothstep(0.006, 0.02, s.x); // 沈んだ気泡は遅れて浮き、波の後ろに泡を残す
  vec2 back = vUv - uDt * (u * lag + sw * tb) / DOM_SIZE;
  vec4 F = texture(tFoam, back); vec4 U = texture(tFlowUV, vUv - uDt * u * lag / DOM_SIZE) + vec4(u, u) * uDt * lag;
  // 2 相を交互にリセット(重みが 0 のとき)
  float p0 = fract((uTime - uDt) / CYC), p1 = fract(uTime / CYC);
  if (p1 < p0) U.xy = vec2(0.0);
  if (fract((uTime - uDt) / CYC + 0.5) > fract(uTime / CYC + 0.5)) U.zw = vec2(0.0);

  vec2 e = 1.5 / vec2(textureSize(tState, 0));
  vec4 w = texture(tState, vUv - vec2(e.x,0)), ea = texture(tState, vUv + vec2(e.x,0));
  vec4 so = texture(tState, vUv - vec2(0,e.y)), no = texture(tState, vUv + vec2(0,e.y));
  vec2 d = 2.0 * e * DOM_SIZE;
  float div = (vel(ea).x - vel(w).x) / d.x + (vel(no).y - vel(so).y) / d.y;
  float curl = (vel(ea).y - vel(w).y) / d.x - (vel(no).x - vel(so).x) / d.y;
  vec2 ge = vec2(ea.x + ea.w - w.x - w.w, no.x + no.w - so.x - so.w) / d;
  float sp = length(u); float steep = length(ge);
  float deep = smoothstep(0.004, 0.018, s.x);
  // 砕波: 収束しながら前面が切り立つところ。岩では衝突とせん断も効く
  float brk = smoothstep(2.0, 9.0, -div) * smoothstep(0.12, 0.32, steep) * deep * smoothstep(0.10, 0.4, sp); brk = max(brk, 0.8 * smoothstep(0.32, 0.65, steep) * deep * smoothstep(0.3, 0.8, sp) * float(uScene == 0));
  if (uScene == 0) brk *= mix(0.12, 1.0, smoothstep(0.012, 0.042, s.x)); // 小さな波は空気をほとんど巻き込まない
  float cf = 0.0; for (int i = 0; i < 2; i++) { Front f = getFront(i, wp.y); if (f.x > 1.2 || f.J < 0.008) continue; float q = curlQ(f, wp.x), nr = smoothstep(-0.15, 0.1, q) * smoothstep(1.2, 0.95, q); brk *= mix(1.0, 0.25 * smoothstep(1.0, 1.6, f.e), nr); if (q > 0.0 && q < 1.0) cf = max(cf, curlFoam(f, q, 0.0) * f.w * smoothstep(0.018, 0.055, f.J) * smoothstep(0.0, 0.7, f.e)); } // 砕ける波の泡は前面の追跡から
  float shear = smoothstep(14.0, 45.0, abs(curl)) * smoothstep(0.25, 0.8, sp) * deep;
  float fall = uScene == 1 ? smoothstep(0.55, 1.4, sp) * smoothstep(0.35, 1.0, steep) * smoothstep(0.002, 0.008, s.x) : 0.0;
  // 遡上先端の細い泡の縁
  float dryN = 1.0 - smoothstep(0.0, 8e-4, min(min(w.x, ea.x), min(so.x, no.x)));
  float edge = dryN * smoothstep(0.04, 0.28, dot(u, -normalize(vec2(ea.x - w.x, no.x - so.x) + 1e-6))) * smoothstep(3e-4, 2e-3, s.x);
  vec4 n0 = textureLod(tFoamTex, wp * 0.5 + vec2(0.07, 0.0) * floor(uTime * 0.5), 5.0); float var = 0.35 + 1.1 * n0.w;
  float src = smoothstep(0.10, 0.75, cf + (n0.w - 0.5) * 1.1 * step(0.01, cf)) * 10.0 + (brk * (uScene == 0 ? 17.0 : 8.0) + shear * 0.5 + fall * 0.9) * var + edge * (uScene == 0 ? 6.0 : 1.7);
  float fresh = src * uFoamGain * uDt;
  float life = uFoamLife * mix(0.40, 1.0, smoothstep(4e-4, 3e-3, s.x)) * (0.50 + 0.65 * F.x);
  // 収束で寄り集まり、引き波のように広がる流れでは薄まってちぎれる
  F.x *= 1.0 + uDt * (0.6 * clamp(-div, 0.0, 10.0) - 0.42 * clamp(div, 0.0, 10.0));
  F.x = min(F.x * exp(-uDt / life) + fresh * (1.15 - min(F.x, 1.15)), 1.15);
  F.y = min(F.y * exp(-uDt / 0.75) + (cf * 9.0 + brk * 5.0 + fall * 2.0 + shear * 0.5) * uFoamGain * uDt * (1.0 - F.y), 1.0);
  // 巻き上がった砂。底面せん断で供給し沈降で減る
  float stir = smoothstep(0.35, 1.1, sp) * smoothstep(0.0015, 0.006, s.x) + 2.5 * brk + 1.5 * cf;
  F.z = min(F.z * exp(-uDt / 1.6) + stir * uSilt * uDt * (1.0 - F.z), 1.0);
  F.w = mix(min(F.w + uDt * 1.0, 1.0), 0.0, sat(fresh / (F.x + 0.02) * 1.6));
  if (s.x < 2e-5) { F.yz = vec2(0.0); }

  // ---- 泡のまとまり ----
  float k = textureLod(tFoamK, back, 0.0).x;
  if (F.x > 0.004 || k > 0.004) {
    vec4 n1 = textureLod(tFoamTex, wp * 0.5 + 0.31, 4.0), n2 = textureLod(tFoamTex, wp * 1.5 + vec2(0.0, 0.5) + fract(floor(uTime * 60.0) * vec2(0.754, 0.569)) , 2.5);
    float lam = mix(0.0075, 0.0230, sq(smoothstep(0.25, 0.80, n1.w))) * mix(1.2, 0.9, F.w); // 塊の太さ[m]
    vec2 gm = steep > 0.3 ? ge * (1.0 - 1.0 / sqrt(1.0 + steep * steep)) / (steep * steep) : vec2(0.0);
    float a1 = 0.0, a2 = 0.0, j = fract(uTime * 7.3) * 6.283;
    for (int i = 0; i < 6; i++) { float an = float(i) * PI / 3.0 + j; vec2 o = vec2(cos(an), sin(an)) * lam * 0.52; o -= ge * dot(gm, o); a1 += K(back + o / DOM_SIZE); }
    for (int i = 0; i < 9; i++) { float an = float(i) * PI / 4.5 - j; vec2 o = vec2(cos(an), sin(an)) * lam * 1.55; o -= ge * dot(gm, o); a2 += K(back + o / DOM_SIZE); }
    a1 = (a1 + k) / 7.0; a2 /= 9.0;
    vec4 n3 = textureLod(tFoamTex, wp * 0.5 + vec2(0.13, 0.5), 6.0); float dn = pow(sat(F.x), 1.25) * 1.12 + ((n1.w - 0.5) * 0.42 + (n3.w - 0.5) * 1.1 * sat(F.w * 1.6)) * (1.0 - 0.45 * F.x) - 0.46 * F.w * (1.15 - 0.6 * F.x);
    float drive = (a1 - a2) * 2.1 + (dn - 0.45) * 2.5 + (n2.w - 0.5) * mix(0.9, 2.2, sat(fresh * 12.0));
    float target = smoothstep(-0.42, 0.42, drive) * smoothstep(0.03, 0.12, F.x);
    float rate = 1.5 + 0.55 * min(abs(div) + abs(curl) * 0.4, 18.0) + 60.0 * sat(fresh * 3.0); rate *= mix(0.35, 1.0, moving);
    k += (target - k) * (1.0 - exp(-uDt * rate));
  } else k = 0.0;
  if (vUv.x < 0.02) { F = vec4(0.0); k = 0.0; }
  outF = F; outU = clamp(U, -4.0, 4.0); float str = textureLod(tFoamK, back, 0.0).y; str += (min((abs(div) + abs(curl) + abs(vel(ea).x - vel(w).x) / d.x) * 0.06, 1.0) - str) * (1.0 - exp(-uDt * 9.0)); str = max(str, textureLod(tFoamK, back, 0.0).y * exp(-uDt * 1.3)); str = max(str, smoothstep(0.08, 0.40, F.y)); // かき混ぜの名残はゆっくり消える
  outK = vec4(k, str, 0.0, 1.0);
}`;

// 基質の含水。G = (間隙飽和度, 表面のぬれ, -, -)
export const GROUND_FS = COMMON + /* glsl */`
in vec2 vUv; out vec4 outColor;
uniform sampler2D tState, tGround; uniform float uDt, uKs, uDrain, uDry, uSea, uInit; uniform int uScene;
ivec2 N; vec4 G(ivec2 c) { c.x = clamp(c.x, 0, N.x-1); c.y = (c.y + N.y) % N.y; return texelFetch(tGround, c, 0); }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy); N = textureSize(tGround, 0);
  vec4 s = texelFetch(tState, c, 0); float z = s.w - uSea;
  // 毛管帯: 地下水面からの高さで決まる平衡飽和度
  float eq = uScene == 0 ? 0.20 + 0.80 * smoothstep(0.085, 0.012, z) : smoothstep(0.03, -0.01, z);
  if (uInit > 0.5) { outColor = vec4(eq, step(z, 0.0), 0.0, 1.0); return; }
  vec4 g = G(c);
  float nb = 0.25 * (G(c+ivec2(1,0)).x + G(c-ivec2(1,0)).x + G(c+ivec2(0,1)).x + G(c-ivec2(0,1)).x);
  float wet = smoothstep(2e-5, 3e-4, s.x);
  // 1cm の表層を満たす速さ
  float fill = uScene == 0 ? uKs * (1.0 + 5.0 * (1.0 - g.x)) / (0.38 * 0.004) : 7.0;
  g.x += wet * fill * (1.0 - g.x) * uDt;
  g.x += (1.0 - wet) * (eq - g.x) * (1.0 - exp(-uDt / (g.x > 0.8 ? uDrain * 0.6 : uDry)));
  g.x += (nb - g.x) * min(uDt * (uScene == 0 ? 1.1 : 0.25), 0.2) * step(g.x, nb);
  g.y += (wet - g.y) * (1.0 - exp(-uDt / (wet > g.y ? 0.05 : 1.3)));
  outColor = vec4(sat(g.x), sat(g.y), 0.0, 1.0);
}`;

export const COPY_BED_FS = COMMON + /* glsl */`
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
export const CAUSTIC_VS = COMMON + /* glsl */`
in vec3 position; uniform sampler2D tSurf; uniform vec3 uSun;
out vec2 vA; out vec2 vB; out float vH;
void main() {
  vec2 uv = position.xy; vec4 s = textureLod(tSurf, uv, 0.0);
  vec2 p = toWorld(uv); vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
  vec3 r = refract(-uSun, n, 1.0 / 1.34); vec3 r0 = refract(-uSun, vec3(0,1,0), 1.0 / 1.34);
  float h = min(s.z, 0.4);
  vec2 q = p + r.xz / max(-r.y, 0.3) * h;
  vA = p; vB = q; vH = h;
  gl_Position = vec4(toUV(q) * 2.0 - 1.0, 0.0, 1.0);
}`;
export const CAUSTIC_FS = COMMON + /* glsl */`
in vec2 vA; in vec2 vB; in float vH; out vec4 outColor;
void main() {
  vec2 ax = dFdx(vA), ay = dFdy(vA), bx = dFdx(vB), by = dFdy(vB);
  float a = abs(ax.x * ay.y - ax.y * ay.x), b = abs(bx.x * by.y - bx.y * by.x);
  outColor = vec4(min(a / max(b, 1e-12), 9.0), 0.0, 0.0, 1.0);
}`;

// しぶき
export const SPRAY_FS = COMMON + NOISE + BREAKER_FN + /* glsl */`
layout(location=0) out vec4 outP; layout(location=1) out vec4 outV;
uniform sampler2D tPos, tVel, tState, tSurf; uniform float uDt, uSpray; uniform int uFrame;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy); vec4 P = texelFetch(tPos, c, 0), V = texelFetch(tVel, c, 0);
  if (P.w > 0.0) {
    V.y -= 9.81 * uDt; V.xyz *= exp(-uDt * 0.35 / max(V.w * 400.0, 0.2)); P.xyz += V.xyz * uDt; P.w -= uDt;
    float g = textureLod(tSurf, toUV(P.xz), 0.0).w;
    if (P.y < g || abs(P.z) > 1.0 || P.x > 1.0 || P.x < -1.0) P.w = 0.0;
  } else if ((c.x + c.y) % 5 < 3) { // 砕ける波頭と着水点から
    vec3 r = hash3(c + ivec2(uFrame * 7, 0), uFrame), r2 = hash3(c + ivec2(0, uFrame * 5), uFrame + 9), r3 = hash3(c + ivec2(uFrame * 3, uFrame), uFrame + 21); float z = r.x * 2.0 - 1.0; Front f = getFront(uFrame % 2, z);
    if (f.w > 0.2 && f.e > 0.1 && f.e < 6.0) {
      float ld = f.P * smoothstep(0.85, 1.05, f.e) * smoothstep(2.4, 1.2, f.e), cr = mix(1.0, 0.25, f.P) * smoothstep(0.1, 0.8, f.e) * smoothstep(6.0, 2.0, f.e); float big = smoothstep(0.02, 0.09, f.J), sg = sqrt(9.81 * f.J);
      if (r.y < (ld * 0.55 + cr * 0.10) * big * uSpray * 2.0) {
        bool L = r.z < ld * 0.55 / max(ld * 0.55 + cr * 0.10, 1e-3); vec2 a = L ? vec2(1.35 + 0.5 * r2.x, 0.12) : vec2(-0.1 + 0.5 * r2.x, 0.95 - 0.5 * r2.x);
        P = vec4(f.x + a.x * f.J, f.yt + a.y * f.J + 0.004, z, 0.9); float up = L ? 0.35 + 1.15 * r2.y * r2.y : 0.15 + 0.65 * r2.y * r2.y; V.xyz = vec3(f.v * 0.75 + (L ? 0.9 * r2.z : 0.5 * r2.z - 0.1) * sg, up * sg, (r3.x - 0.5) * 0.9 * sg); V.w = mix(0.0005, 0.0024, pow(r3.y, 3.5));
      }
    }
  } else {
    vec3 r = hash3(c + ivec2(uFrame * 7, 0), uFrame), r2 = hash3(c + ivec2(0, uFrame * 5), uFrame + 9);
    vec2 uv = vec2(mix(0.115, 1.0, r.x), r.y); vec4 s = textureLod(tState, uv, 0.0);
    vec2 u = s.yz / max(s.x, 1e-3); float sp = length(u);
    vec2 e = 1.5 / vec2(textureSize(tState, 0));
    vec4 a = textureLod(tState, uv + vec2(e.x, 0), 0.0), b = textureLod(tState, uv - vec2(e.x, 0), 0.0);
    vec4 d = textureLod(tState, uv + vec2(0, e.y), 0.0), f = textureLod(tState, uv - vec2(0, e.y), 0.0);
    vec2 dd = 2.0 * e * DOM_SIZE;
    float div = (a.y/max(a.x,1e-3) - b.y/max(b.x,1e-3)) / dd.x + (d.z/max(d.x,1e-3) - f.z/max(f.x,1e-3)) / dd.y;
    float en = smoothstep(9.0, 32.0, -div) * smoothstep(0.45, 1.2, sp) * step(0.006, s.x);
    if (r.z < en * uSpray) {
      float g = textureLod(tSurf, uv, 0.0).w; vec2 p = toWorld(uv);
      float up = (0.25 + 0.95 * r2.x * r2.x) * sp; float an = r2.y * 6.283;
      V.xyz = vec3(u.x * 0.55 + cos(an) * 0.22 * sp, up, u.y * 0.55 + sin(an) * 0.22 * sp);
      V.w = mix(0.0006, 0.0026, pow(r2.z, 3.0)); P = vec4(p.x, g + 0.003, p.y, 1.2);
    }
  }
  outP = P; outV = V;
}`;
