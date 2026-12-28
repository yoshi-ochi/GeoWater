import { COMMON, NOISE } from './common.js';
import { BREAKER_FN, BREAKER_SURF } from './breaker.js';
import { SCENE_FN } from './render.js';

// 厚みのある泡。tVol.x = 泡の層の厚み[m](FOAM_FS で計算), y = 新しさ, z = 泡の乱れ。
// 水面(巻き込みを含む)に厚みぶんの殻をかぶせ、殻の中を視線に沿って進んで泡の塊の表面を探す
const SHELL = /* glsl */`uniform sampler2D tVol; 
float cutZ(vec2 p) { return smoothstep(1.0, 0.985, abs(p.y)) * smoothstep(1.0, 0.985, abs(p.x)); }
#define SHELL_K 1.35
`;
export const FOAMVOL_VS = COMMON + BREAKER_FN + /* glsl */`
in vec3 position; uniform int uZero3; uniform mat4 uMVP; uniform sampler2D tSurf, tFoamTex; uniform float uTime;
out vec3 vP; out vec3 vN; out vec3 vU; out vec3 vV; out vec4 vE;` + SHELL + BREAKER_SURF + /* glsl */`
void main() {
  vec2 a = position.xz, uv = toUV(a), o = vec2(0.0095) / DOM_SIZE; float m = 0.0; for (int i = 0; i < 9; i++) m = max(m, textureLod(tVol, uv + o * vec2(i % 3 - 1, i / 3 - 1), 0.0).x); { vec2 g = textureLod(tSurf, uv, 1.0).xy; m *= SHELL_K * min(sqrt(1.0 + dot(g, g)), 2.4); }
  vec3 f, t, S = curlPos(a, etaAt(a), f), N = vec3(0.0, 1.0, 0.0), U = vec3(1.0, 0.0, 0.0), V = vec3(0.0, 0.0, 1.0); float cw = 0.0;
  if (m > 0.0015 && f.x > 0.002) { float h = 0.0045; U = V = vec3(0.0); for (int i = 0; i < 4 + uZero3; i++) { float sg = (i & 1) == 0 ? 1.0 : -1.0; vec2 b = a + (i < 2 ? vec2(h, 0.0) : vec2(0.0, h)) * sg; vec3 q = curlPos(b, etaAt(b), t) * sg / (2.0 * h); if (i < 2) U += q; else V += q; } cw = smoothstep(0.002, 0.25, f.x); m /= mix(1.0, min(length(textureLod(tSurf, uv, 1.0).xy) + 1.0, 2.4), cw); N = normalize(mix(N, normalize(cross(V, U) + 1e-9), cw)); }
  vP = S + N * m; vN = N; vU = U; vV = V; vE = vec4(m, cw, a); gl_Position = m > 0.0022 ? uMVP * vec4(vP, 1.0) : uMVP * vec4(S - vec3(0.0, 0.002, 0.0), 1.0);
}`;
export const FOAMVOL_FS = COMMON + NOISE + SCENE_FN + SHELL + /* glsl */`
in vec3 vP; in vec3 vN; in vec3 vU; in vec3 vV; in vec4 vE; out vec4 outColor; uniform sampler2D tGPos; uniform highp sampler3D tNoise3; uniform float uPixel; uniform vec2 uVK; // uVK = 位置バッファの画素 / 泡の画素
vec4 fu; float kk, nrm, lodN; vec3 dq; vec2 P0; float H0; bool ex; float ys = 0.0, stz = 1.0; // ex = 高さ場として厳密に進む(巻き込みのない所)
vec2 n3(vec3 q, float l) { return textureLod(tNoise3, q, max(lodN + l, 0.0)).rg; }
// 泡の塊: 表面までの高さの差(正なら泡の中)。模様は流れに乗り、立体なので張り出しや穴もできる
float field(vec2 p, float h, float y) {
  vec4 W = textureLod(tVol, toUV(p), 0.0); float D = W.x * cutZ(p); if (D < 4e-4) return -h - 0.002;
  float n = W.z, st = smoothstep(1.06, 1.45, stz); vec3 q = vec3(p.x - 0.55 * uTime * st, y * 1.25 - uTime * 0.05, p.y) * 9.0; // 縦にも変わる模様で張り出しをつくる。切り立つ前面では波と一緒に進む塊
  if (st > 0.02) n = mix(n, 0.25 * n + 0.75 * (0.5 + 1.25 * (0.62 * n3(q, 0.3).x + 0.38 * n3(q.yzx * 2.1, 0.3).x - 0.52)), st * 0.92); n = max(n, 0.29 * st);
  return D * stz * (-0.31 + 2.00 * n) - 0.0012 - h;
}
void at(vec3 X, vec3 d, float t, out vec2 p, out float h) { ys = X.y + d.y * t; if (ex) { vec3 q = X + d * t; p = q.xz; vec4 s = textureLod(tSurf, toUV(p), 1.0); h = q.y - s.w; stz = min(sqrt(1.0 + dot(s.xy, s.xy)), 2.4); } else { p = P0 + dq.xz * t; h = H0 + dq.y * t; } }
void main() {
  if (vE.x < 0.0028) discard; vec3 ray = vP - uCam; float dist = length(ray); vec3 d = ray / dist; P0 = vE.zw; H0 = vE.x; ex = vE.y < 0.04; vec4 g = texelFetch(tGPos, ivec2(gl_FragCoord.xy * uVK), 0); float Tm = 0.22; if (g.w > 0.5) { float gd = length(g.xyz - uCam); if (gd < dist - 0.001 || g.w > 8.0) discard; Tm = min(Tm, gd - dist + 0.003); }
  gPx = dist * uPixel; mat3 B = mat3(vU, vN, vV); dq = ex ? d : inverse(B) * d; if (!ex) dq.xz = clamp(dq.xz, -3.0, 3.0);
  fu = textureLod(tFlowUV, toUV(P0), 0.0); kk = smoothstep(0.0, 1.0, abs(2.0 * fract(uTime / CYC) - 1.0)); nrm = 1.0 / sqrt(kk * kk + (1.0 - kk) * (1.0 - kk)); lodN = log2(max(gPx * 48.0 * 7.0, 1e-3));
  float t = 0.0, tp = 0.0, best = -1.0, mn = max(gPx * 1.5, 0.0016), h, f = -1.0; vec2 p; bool hit = false;
  for (int i = 0; i < 15 + uZero2; i++) { at(vP, d, t, p, h); if (h < -0.003 || h > vE.x * 1.6 + 0.02) break; f = field(p, h, ys); if (f > 0.0) { hit = true; break; } best = max(best, f); tp = t; t += max(-f * 0.95 / (stz * stz * 0.55 + 0.45), mn) * (1.0 + 0.05 * float(i)); if (t > Tm) break; }
  if (!hit && best < -gPx * 0.8) discard;
  if (hit) { float a = tp, b = t; for (int i = 0; i < 4 + uZero2; i++) { t = 0.5 * (a + b); at(vP, d, t, p, h); if (field(p, h, ys) > 0.0) b = t; else a = t; } t = b; } else t = tp;
  at(vP, d, t, p, h); vec2 uv = toUV(p); vec4 W = textureLod(tVol, uv, 0.0); float D = W.x;
  // 面の向き: 塊の丸みを差分で求める
  float e = max(0.0042, gPx * 1.6); vec2 es = ex ? textureLod(tSurf, uv, 1.5).xy : vec2(0.0); float fs[4]; fs[0] = field(p, h, ys); for (int i = 1; i < 4 + uZero2; i++) { vec3 o = i == 1 ? vec3(e, 0.0, 0.0) : i == 2 ? vec3(0.0, e, 0.0) : vec3(0.0, 0.0, e); fs[i] = field(p + o.xz, h + o.y - dot(es, o.xz), ys + o.y); } vec3 gr = (vec3(fs[1], fs[2], fs[3]) - fs[0]) / e; vec3 n;
  if (ex) { n = normalize(-gr); } else n = normalize(-gr.x * normalize(vU) - gr.y * vN - gr.z * normalize(vV));
  vec3 V = -d; float nv = dot(n, V); if (nv < 0.05) n = normalize(n + V * (0.05 - nv));
  // 接写では気泡の粒
  vec4 fw = fwidth(fu); float fin = smoothstep(0.0012, 0.0004, gPx) * smoothstep(3.0, 1.0, max(max(fw.x, fw.y), max(fw.z, fw.w)) / gPx), bub = 0.5; if (fin > 0.0) { vec3 q = vec3(p.x - mix(fu.x, fu.z, step(0.5, kk)), h * 1.2, p.y - mix(fu.y, fu.w, step(0.5, kk))) * 26.0; float l = 0.6; bub = n3(q, l).y; n = normalize(n - vec3(n3(q + vec3(0.03, 0.0, 0.0), l).y - bub, 0.0, n3(q + vec3(0.0, 0.0, 0.03), l).y - bub) * 1.6 * fin); }
  // 日なたへ向かって進み、ほかの塊の陰を求める
  vec3 L = ex ? uSun : inverse(B) * uSun; float oc = 0.0; for (int i = 1; i <= 3 + uZero2; i++) { float s = 0.0028 * float(i * i) * 0.85 + 0.0015; vec2 ps = p + L.xz * s; float hs = ex ? h + (uSun.y - dot(es, uSun.xz)) * s : h + L.y * s; oc += max(field(ps, hs, ys + uSun.y * s), 0.0); } float sh = exp(-oc * 76.0);
  float rel = sat(h / max(D * 1.15, 1e-3)), ao = mix(0.40, 1.0, smoothstep(0.0, 0.80, rel)) * mix(0.90, 1.0, bub) * mix(0.80, 1.06, smoothstep(0.30, 0.75, W.w)); vec4 bl = textureLod(tBedL, uv, 4.0);
  float wrap = max((dot(n, uSun) + 0.85) / 1.85, 0.0), back = pow(max(dot(-V, uSun), 0.0), 2.0), thin = smoothstep(0.012, 0.002, D * (1.0 - rel) + 0.002);
  vec3 alb = mix(vec3(0.470, 0.500, 0.505), vec3(0.625, 0.634, 0.624), sat(0.10 + 0.50 * W.y + 0.45 * rel)); float od = textureLod(tSedN, uv, 0.0).w; alb = mix(alb, alb * (uScene == 0 ? vec3(1.0, 0.93, 0.82) : vec3(0.98, 0.96, 0.90)), 0.55 * (1.0 - exp(-0.35 * od)) * (1.0 - 0.6 * rel));
  vec3 col = alb * (uSunColor * mix(bl.x, 1.0, 0.35) * (0.80 * wrap * mix(0.36, 1.0, sh) + 0.15) + irradiance(normalize(n + vec3(0.0, 0.25, 0.0))) * ao * mix(bl.y, 1.0, 0.5) + uSunColor * back * (0.10 + 0.26 * thin) * vec3(0.95, 1.0, 0.98));
  vec3 H = normalize(V + uSun); col += uSunColor * sh * (0.05 * pow(max(dot(n, H), 0.0), 36.0) + 0.30 * fin * smoothstep(0.70, 0.95, bub) * pow(max(dot(n, H), 0.0), 90.0)) + skyL(reflect(-V, n), 4.0) * 0.045 * ao;
  float al = (hit ? 1.0 : smoothstep(-gPx * 0.8, 0.0, best)) * smoothstep(0.0012, 0.0045, D + 0.35 * h) * mix(0.90, 1.0, smoothstep(0.003, 0.010, D)); if (al < 0.03) discard;
  if (uDebug == 8) { outColor = vec4(ex ? 0.8 : 0.1, hit ? 0.7 : 0.0, t < 1e-4 ? 0.9 : 0.05, 1.0); return; }
  if (uDebug == 9) { outColor = vec4(n * 0.5 + 0.5, 1.0); return; }
  if (uDebug == 7) { col = mix(vec3(0.10, 0.16, 0.24), vec3(0.95, 0.80, 0.45), sat(D / 0.04)); al = 1.0; } else if (uDebug != 0 && uDebug != 5) discard;
  outColor = vec4(col * al, al);
}`;
