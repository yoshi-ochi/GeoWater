import { COMMON } from './common.js';

// 引き波に残るレース状の泡。厚い泡が薄くなると、穴が開いて広がり、壁が細って切れる。
// 網目は水と同じ速さで長く運ぶ(泡の層の 0.9 秒より長い 2 相)。量は最後に厚かった泡から減っていく。
const CYC3 = '\n#define CYC3 2.2\n';

export const LACE_SIM_FS = COMMON + CYC3 + /* glsl */`
in vec2 vUv; layout(location=0) out vec4 outD; layout(location=1) out vec4 outA;
uniform sampler2D tLaceD, tLaceA, tFoamK, tVol, tState, tBedN; uniform float uDt, uTime; uniform int uScene;
void main() {
  vec2 us = texture(tFoamK, vUv).zw, back = vUv - uDt * us / DOM_SIZE; vec4 D = texture(tLaceD, back) + us.xyxy * uDt; float h = texture(tState, vUv).x;
  if (fract(uTime / CYC3) < fract((uTime - uDt) / CYC3)) D.xy = vec2(0.0); if (fract(uTime / CYC3 + 0.5) < fract((uTime - uDt) / CYC3 + 0.5)) D.zw = vec2(0.0);
  float dry = 1.0 - smoothstep(1.5e-4, 1.5e-3, h), st = uScene == 1 ? smoothstep(0.6, 1.4, length(textureLod(tBedN, vUv, 3.0).xy)) * smoothstep(0.05, 0.02, h) : 0.0;
  float A = texture(tLaceA, back).x; A = max(A * exp(-uDt * (0.55 + 0.9 * dry + 5.0 * st)) - 0.050 * uDt, 0.0); A = max(A, 0.62 * smoothstep(0.0015, 0.0080, texture(tVol, vUv).x));
  outD = clamp(D, -4.0, 4.0); outA = vec4(A, 0.0, 0.0, 1.0);
}`;

// 網目。t = 泡の量(1 = 一面の泡, 0 = なし)。大きな穴の壁の中に、小さな穴が開く
export const LACE_FN = CYC3 + /* glsl */`
uniform sampler2D tLaceD, tLaceA, tFoamTex;
vec2 laceNet(vec2 q, float t, float lod) {
  vec4 a = textureLod(tFoamTex, q * 1.15, lod), b = textureLod(tFoamTex, q.yx * 2.5 + 0.37, lod + 1.1); float tb = mix(0.02, 0.98, t), ts = mix(0.05, 0.95, t * t * 0.7 + 0.3 * t), tf = mix(0.30, 1.05, t);
  float bub = textureLod(tFoamTex, q * 3.3, max(lod, 0.6)).z, c = smoothstep(tb + 0.07, tb - 0.05, a.x) * (1.0 - smoothstep(ts, ts + 0.14, b.x)) * (1.0 - 0.75 * smoothstep(tf, tf + 0.2, b.y)); // bub = 壁を作る細かな気泡
  c = smoothstep(0.30, 0.62, c + 0.32 * (bub - 0.42)) * step(0.02, c); return vec2(c, c * (0.18 + 0.62 * bub));
}
vec2 lace(vec2 uv, vec2 p, float lod) {
  float A = textureLod(tLaceA, uv, 0.0).x; if (A < 0.015) return vec2(0.0); vec4 D = textureLod(tLaceD, uv, 0.0);
  float k = abs(2.0 * fract(uTime / CYC3) - 1.0); vec2 e = 1.0 / vec2(textureSize(tLaceD, 0)); vec4 dx = (textureLod(tLaceD, uv + vec2(e.x, 0.0), 0.0) - textureLod(tLaceD, uv - vec2(e.x, 0.0), 0.0)) / (2.0 * e.x * DOM_SIZE.x), dy = (textureLod(tLaceD, uv + vec2(0.0, e.y), 0.0) - textureLod(tLaceD, uv - vec2(0.0, e.y), 0.0)) / (2.0 * e.y * DOM_SIZE.y);
  vec2 g = vec2(length(vec4(dx.xy, dy.xy)), length(vec4(dx.zw, dy.zw))), w = smoothstep(vec2(0.10), vec2(0.62), vec2(1.0 - k, k)) * smoothstep(vec2(1.35), vec2(0.60), g); // 引き伸ばされすぎた網は切れて消える
  float n = floor(uTime / CYC3), m = floor(uTime / CYC3 + 0.5); vec2 r = vec2(0.0); if (w.x > 0.01) r = laceNet(p - D.xy + 0.173 * mod(n, 11.0), A * w.x, lod); if (w.y > 0.01) r = max(r, laceNet((p - D.zw) * vec2(1.0, -1.0) + 0.291 * mod(m, 11.0), A * w.y, lod)); return r;
}`;

// 泡の地図の下地として描く。この上に気泡の粒が最大値で重なる
export const LACE_MAP_FS = COMMON + /* glsl */`
in vec2 vUv; out vec4 outColor; uniform float uTime; uniform sampler2D tVol;` + LACE_FN + /* glsl */`
void main() {
  vec2 l = lace(vUv, toWorld(vUv), 0.7); float c = l.x; if (c < 0.01) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  outColor = vec4(l.y, c, c * 0.5 * texture(tVol, vUv).y, 1.0);
}`;
