// 全シェーダー共通。座標: x = 岸沖方向(+x が陸)、z = 沿岸方向(周期 2m)、y = 上。単位は m。
export const DOMAIN = { minX: -1.25, minZ: -1, sizeX: 2.25, sizeZ: 2 };

export const COMMON = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2D;
#define PI 3.14159265359
#define CYCF 0.80 // 気泡の細部だけ短い周期
#define CYC 1.3 // 泡模様の移流座標を張り替える周期[s]
const vec2 DOM_MIN = vec2(-1.25, -1.0);
const vec2 DOM_SIZE = vec2(2.25, 2.0);
vec2 toUV(vec2 p) { return (p - DOM_MIN) / DOM_SIZE; }
vec2 toWorld(vec2 uv) { return DOM_MIN + uv * DOM_SIZE; }
float sat(float x) { return clamp(x, 0.0, 1.0); }
float sq(float x) { return x * x; }
`;

export const NOISE = /* glsl */`
// 値は常に 0。ループ展開を止めてコンパイルを速くする
uniform int uZero;
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec2 p, int s) { return vec3(pcg3(uvec3(ivec3(p, s) + 32768))) * (1.0 / 4294967295.0); }
int imod(int a, int n) { n = max(n, 1); int r = a % n; return r < 0 ? r + n : r; }
ivec2 wrapCell(ivec2 c, ivec2 per) {
  if (per.x > 0) c.x = imod(c.x, per.x);
  if (per.y > 0) c.y = imod(c.y, per.y);
  return c;
}
// 周期付き勾配ノイズ(per = 0 で非周期)
float gnoise(vec2 p, ivec2 per, int seed) {
  ivec2 i = ivec2(floor(p)); vec2 f = p - vec2(i);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float v[4];
  for (int k = 0; k < 4 + uZero; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    float a = hash3(wrapCell(i + o, per), seed).x * 6.2831853;
    v[k] = dot(vec2(cos(a), sin(a)), f - vec2(o));
  }
  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y) * 1.5;
}
float fbm(vec2 p, ivec2 per, int oct, float gain, int seed) {
  float a = 1.0, s = 0.0;
  for (int i = 0; i < oct + uZero; i++) { s += a * gnoise(p, per, seed + i * 17); p *= 2.0; per *= 2; a *= gain; }
  return s;
}
float ridged(vec2 p, ivec2 per, int oct, float gain, int seed) {
  float a = 1.0, s = 0.0, n = 0.0;
  for (int i = 0; i < oct + uZero; i++) { s += a * (1.0 - abs(gnoise(p, per, seed + i * 31)) * 1.8); n += a; p *= 2.0; per *= 2; a *= gain; }
  return s / n;
}
struct Cell { float f1; float f2; float edge; ivec2 id; vec2 d; };
// 周期付き Worley。edge はセル境界までの正確な距離
Cell worley(vec2 p, ivec2 per, float jit, int seed) {
  ivec2 b = ivec2(floor(p)); vec2 f = p - vec2(b);
  Cell c; c.f1 = 9.0; c.f2 = 9.0; c.edge = 9.0; ivec2 bo = ivec2(0);
  for (int y = -1; y <= 1 + uZero; y++) for (int x = -1; x <= 1 + uZero; x++) {
    ivec2 o = ivec2(x, y); ivec2 id = wrapCell(b + o, per);
    vec2 r = vec2(o) + 0.5 + (hash3(id, seed).xy - 0.5) * jit - f;
    float d = dot(r, r);
    if (d < c.f1) { c.f2 = c.f1; c.f1 = d; c.id = id; c.d = r; bo = o; } else if (d < c.f2) c.f2 = d;
  }
  for (int y = -2; y <= 2 + uZero; y++) for (int x = -2; x <= 2 + uZero; x++) {
    ivec2 o = bo + ivec2(x, y); ivec2 id = wrapCell(b + o, per);
    vec2 r = vec2(o) + 0.5 + (hash3(id, seed).xy - 0.5) * jit - f;
    vec2 e = r - c.d;
    if (dot(e, e) > 1e-5) c.edge = min(c.edge, dot(0.5 * (c.d + r), normalize(e)));
  }
  c.f1 = sqrt(c.f1); c.f2 = sqrt(c.f2);
  return c;
}
`;

export const FULLSCREEN_VS = /* glsl */`
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
