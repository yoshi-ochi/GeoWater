import * as THREE from 'three';
import { translate } from './glsl.js';
import * as KERNELS from './kernels.js';

// WebGPU で描く側。GeoWater が使う範囲だけ、three の WebGLRenderer と同じ呼び方で受け取る
// (描画先の切り替え、消去、全画面の計算、点、三角形の網)。シェーダーは GLSL を WGSL に訳して使う

const B = { u8: THREE.UnsignedByteType, f16: THREE.HalfFloatType, f32: THREE.FloatType };
const BYTES = {
  rgba8unorm: 4,
  rg8unorm: 2,
  r8unorm: 1,
  rgba16float: 8,
  rg16float: 4,
  r16float: 2,
  rgba32float: 16,
  rg32float: 8,
  r32float: 4,
};
const format = (t) => {
  const c = t.format === THREE.RedFormat ? 'r' : t.format === THREE.RGFormat ? 'rg' : 'rgba';
  return c + (t.type === B.u8 ? '8unorm' : t.type === B.f16 ? '16float' : '32float');
};
const MIP_FILTERS = [THREE.LinearMipmapLinearFilter, THREE.LinearMipmapNearestFilter];
const WRAP = {
  [THREE.RepeatWrapping]: 'repeat',
  [THREE.ClampToEdgeWrapping]: 'clamp-to-edge',
  [THREE.MirroredRepeatWrapping]: 'mirror-repeat',
};
const FACTOR = {
  [THREE.OneFactor]: 'one',
  [THREE.ZeroFactor]: 'zero',
  [THREE.SrcAlphaFactor]: 'src-alpha',
  [THREE.OneMinusSrcAlphaFactor]: 'one-minus-src-alpha',
};
const EQ = { [THREE.AddEquation]: 'add', [THREE.MaxEquation]: 'max', [THREE.MinEquation]: 'min' };
const ALIGN = 256,
  RING = 1 << 21;
// めったに変わらない値。シェーダーに定数として埋め込み、通らない分岐を消す(値が変わると別のシェーダーになる)
const FIX = ['uScene', 'uDebug', 'uNet', 'uFroth', 'uTurb', 'uUser', 'uRock', 'uWood', 'uWire', 'uZero', 'uZero2', 'uZero3'];
let uid = 1;

export class GPURenderer {
  /** 使えない端末では null を返す(呼んだ側が WebGL2 に切り替える) */
  static async create(opts = {}) {
    const gpu = globalThis.navigator?.gpu;
    if (!gpu) return null;
    try {
      const ad = await gpu.requestAdapter({ powerPreference: opts.powerPreference });
      if (!ad || ad.isFallbackAdapter || ad.info?.isFallbackAdapter) return null;
      const L = ad.limits;
      if (!ad.features.has('float32-filterable') || L.maxColorAttachmentBytesPerSample < 48) return null;
      const want = ['float32-filterable', 'timestamp-query', 'shader-f16', 'subgroups'].filter((f) => ad.features.has(f));
      const device = await ad.requestDevice({
        requiredFeatures: want,
        requiredLimits: Object.fromEntries(
          [
            'maxColorAttachmentBytesPerSample',
            'maxSampledTexturesPerShaderStage',
            'maxStorageBufferBindingSize',
            'maxBufferSize',
            'maxStorageTexturesPerShaderStage',
            'maxStorageBuffersPerShaderStage',
            'maxComputeWorkgroupStorageSize',
            'maxComputeInvocationsPerWorkgroup',
            'maxComputeWorkgroupSizeX',
            'maxComputeWorkgroupSizeY',
          ].map((k) => [k, L[k]]),
        ),
      });
      return new GPURenderer(device, ad, opts);
    } catch (e) {
      console.warn('GeoWater: WebGPU is not available, using WebGL2', e);
      return null;
    }
  }
  constructor(device, adapter, { canvas } = {}) {
    this.isGPURenderer = true;
    this.kernels = KERNELS;
    this.device = device;
    this.adapter = adapter;
    this.domElement = canvas;
    this.capabilities = { isWebGL2: true };
    this.extensions = { has: () => true, get: () => null }; // create で確かめてある
    this.xr = { enabled: false };
    this.shadowMap = { autoUpdate: false };
    this.autoClear = true;
    this.info = { programs: 0, draws: 0 };
    this._cc = new THREE.Color(0);
    this._ca = 0;
    this._target = null;
    this._pr = 1;
    this._mats = new Map();
    this._tex = new WeakMap();
    this._geo = new WeakMap();
    this._smp = new Map();
    this._bgl = new Map();
    this._bg = new Map();
    this._pend = new Map();
    this._cpu = new ArrayBuffer(RING);
    this._f = new Float32Array(this._cpu);
    this._i = new Int32Array(this._cpu);
    this._off = 0;
    this._ub = device.createBuffer({ size: RING, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._zero = {
      '2d': this._make('rgba8unorm', 1, 1, 1, 1),
      '3d': this._make('rgba8unorm', 1, 1, 1, 1, '3d'),
    };
    if (canvas) {
      this.format = navigator.gpu.getPreferredCanvasFormat();
      this.ctx = canvas.getContext('webgpu');
      this.ctx.configure({
        device,
        format: this.format,
        alphaMode: 'premultiplied',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
    }
    this.errors = [];
    device.addEventListener?.('uncapturederror', (e) => {
      if (this.errors.push(e.error.message) < 12) console.error('GeoWater WebGPU:', e.error.message);
    });
    device.lost.then((i) => {
      if (this._dead) return;
      this.lost = true;
      canvas?.dispatchEvent(new CustomEvent('geowater-gpu-lost', { detail: i.message }));
    });
  }

  // ---- three の WebGLRenderer と同じ名前の口 ----
  setPixelRatio(v) {
    this._pr = v;
  }
  setSize(w, h) {
    const c = this.domElement,
      a = Math.max(1, Math.floor(w * this._pr)),
      b = Math.max(1, Math.floor(h * this._pr));
    if (c.width !== a) c.width = a;
    if (c.height !== b) c.height = b;
  }
  getDrawingBufferSize(v) {
    return v.set(this.domElement.width, this.domElement.height);
  }
  getContext() {
    return null;
  }
  getRenderTarget() {
    return this._target;
  }
  setRenderTarget(t) {
    this._target = t;
  }
  setClearColor(c, a = 1) {
    this._cc.set(c);
    this._ca = a;
  }
  getClearColor(c) {
    return c.copy(this._cc);
  }
  getClearAlpha() {
    return this._ca;
  }
  clear(color = true, depth = true) {
    const t = this._target,
      p = this._pend.get(t) || {};
    if (this._pass && this._passT === t) this._end();
    if (color) p.c = { r: this._cc.r, g: this._cc.g, b: this._cc.b, a: this._ca };
    if (depth) p.d = true;
    this._pend.set(t, p);
  }
  render(scene, cam) {
    const top = this._target === null && !this._depth;
    this._depth = (this._depth || 0) + 1;
    try {
      if (this.autoClear) this.clear();
      const go = (o) => {
        if (!o.visible) return;
        if (o.isMesh || o.isPoints) {
          if (o.onBeforeRender) {
            const t = this._target;
            o.onBeforeRender(this, scene, cam, o.geometry, o.material, null);
            this._target = t;
          }
          this.draw(o.material, o.geometry, !!o.isPoints);
        }
        for (const c of o.children) go(c);
      };
      go(scene);
    } finally {
      this._depth--;
    }
    if (top) this.flush();
  }
  /** 中で使うシェーダーを、描かずに裏で用意する */
  async collect(fn) {
    const keep = this._want;
    this._want = [];
    const t = this._target;
    try {
      fn();
    } finally {
      this._target = t;
      this._pend.clear();
    }
    const w = this._want;
    this._want = keep;
    await Promise.all(w);
  }
  dispose() {
    this._dead = true;
    this.device.destroy();
  }

  // ---- テクスチャ ----
  _make(fmt, w, h, mips, layers = 1, dim = '2d', rt = false, depth = false) {
    const tex = this.device.createTexture({
      size: [w, h, layers],
      format: fmt,
      mipLevelCount: mips,
      dimension: dim,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        (depth ? 0 : GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC) |
        (rt ? GPUTextureUsage.RENDER_ATTACHMENT : 0) |
        (rt && !depth && /^rgba(16|32)float$|^rgba8unorm$/.test(fmt) ? GPUTextureUsage.STORAGE_BINDING : 0),
    });
    return {
      id: uid++,
      tex,
      view: tex.createView({ dimension: dim }),
      fmt,
      w,
      h,
      d: layers,
      mips,
      bytes: w * h * layers * (BYTES[fmt] ?? 4),
    };
  }
  _rt(t) {
    let r = this._tex.get(t);
    if (r && r.w === t.width && r.h === t.height) return r;
    if (r) this._free(t, r);
    else
      t.addEventListener('dispose', () => {
        const q = this._tex.get(t);
        if (q) this._free(t, q);
      });
    r = { w: t.width, h: t.height, c: [], dirty: false, depth: null };
    for (const x of t.textures) {
      const mip = MIP_FILTERS.includes(x.minFilter),
        g = this._make(
          format(x),
          t.width,
          t.height,
          mip ? 1 + Math.floor(Math.log2(Math.max(t.width, t.height))) : 1,
          1,
          '2d',
          true,
        );
      g.at = g.tex.createView({ baseMipLevel: 0, mipLevelCount: 1 });
      r.c.push(g);
    }
    if (t.depthBuffer) r.depth = this._make('depth24plus', t.width, t.height, 1, 1, '2d', true, true);
    r.sig = r.c.map((g) => g.fmt).join() + (r.depth ? '|d' : '');
    this._tex.set(t, r);
    return r;
  }
  _free(t, r) {
    this.flush();
    for (const g of [...r.c, ...(r.depth ? [r.depth] : [])]) g.tex.destroy();
    this._tex.delete(t);
    this._pend.delete(t);
    this._bg.clear();
  }
  /** シェーダーに渡すテクスチャ。描画先なら、消去と縮小版の作成を先に済ませる */
  _res(x, dim) {
    if (!x) return this._zero[dim];
    const t = x.renderTarget;
    if (t) {
      const r = this._rt(t),
        i = t.textures.indexOf(x),
        g = r.c[i < 0 ? 0 : i];
      if (this._want) return g;
      if (this._pend.has(t)) this._begin(t);
      if (g.stale && g.mips > 1 && x.generateMipmaps) this._mip(g);
      return g;
    }
    let g = this._tex.get(x);
    if (!g || g.v !== x.version) {
      const { data, width, height, depth = 1 } = x.image;
      const d3 = !!x.isData3DTexture,
        fmt = format(x),
        mip = x.generateMipmaps && MIP_FILTERS.includes(x.minFilter) ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;
      if (g) g.tex.destroy();
      g = this._make(fmt, width, height, mip, depth, d3 ? '3d' : '2d');
      const put = (d, l, w, h, z) =>
        this.device.queue.writeTexture({ texture: g.tex, mipLevel: l }, d, { bytesPerRow: w * BYTES[fmt], rowsPerImage: h }, [
          w,
          h,
          z,
        ]);
      put(data, 0, width, height, depth);
      if (mip > 1) {
        // 立体の模様(バイト列)の縮小版
        let p = data,
          n = width;
        const ch = BYTES[fmt];
        for (let l = 1; l < mip; l++) {
          const m = n >> 1,
            q = new Uint8Array(m * m * m * ch);
          for (let z = 0; z < m; z++)
            for (let y = 0; y < m; y++)
              for (let u = 0; u < m; u++)
                for (let c = 0; c < ch; c++) {
                  let s = 0;
                  for (let k = 0; k < 8; k++)
                    s += p[(((z * 2 + (k >> 2)) * n + y * 2 + ((k >> 1) & 1)) * n + u * 2 + (k & 1)) * ch + c];
                  q[((z * m + y) * m + u) * ch + c] = (s + 4) >> 3;
                }
          put(q, l, m, m, m);
          p = q;
          n = m;
        }
      }
      g.v = x.version;
      this._tex.set(x, g);
      x.addEventListener('dispose', () => g.tex.destroy());
      this._bg.clear();
    }
    return g;
  }
  _sampler(x) {
    if (!x) x = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const mip = MIP_FILTERS.includes(x.minFilter),
      lin = x.magFilter === THREE.LinearFilter,
      a = mip && lin ? x.anisotropy || 1 : 1,
      k = [lin, mip, x.wrapS, x.wrapT, x.wrapR, a].join();
    let s = this._smp.get(k);
    if (!s) {
      const f = lin ? 'linear' : 'nearest';
      s = this.device.createSampler({
        magFilter: f,
        minFilter: f,
        mipmapFilter: mip ? 'linear' : 'nearest',
        addressModeU: WRAP[x.wrapS] || 'clamp-to-edge',
        addressModeV: WRAP[x.wrapT] || 'clamp-to-edge',
        addressModeW: WRAP[x.wrapR] || 'clamp-to-edge',
        maxAnisotropy: a,
      });
      s.id = uid++;
      this._smp.set(k, s);
    }
    return s;
  }
  _mip(g) {
    this._end();
    g.stale = false;
    const d = this.device;
    const P = ((this._mipP ||= {})[g.fmt] ||= (() => {
      const m = d.createShaderModule({
        code: `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn v(@builtin(vertex_index) i: u32) -> V { let c = vec2f(f32(i & 1u) * 4.0, f32(i >> 1u) * 4.0); return V(vec4f(c.x - 1.0, 1.0 - c.y, 0.0, 1.0), c * 0.5); }
@fragment fn f(i: V) -> @location(0) vec4f { return textureSampleLevel(t, s, i.uv, 0.0); }`,
      });
      return d.createRenderPipeline({
        layout: 'auto',
        vertex: { module: m },
        fragment: { module: m, targets: [{ format: g.fmt }] },
      });
    })());
    if (!g.mv) {
      const s = (this._mipS ||= d.createSampler({ magFilter: 'linear', minFilter: 'linear' }));
      g.mv = [];
      for (let l = 1; l < g.mips; l++)
        g.mv.push({
          v: g.tex.createView({ baseMipLevel: l, mipLevelCount: 1 }),
          b: d.createBindGroup({
            layout: P.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: g.tex.createView({ baseMipLevel: l - 1, mipLevelCount: 1 }) },
              { binding: 1, resource: s },
            ],
          }),
        });
    }
    const e = this._encoder();
    g.mv.forEach(({ v, b }, i) => {
      const p = e.beginRenderPass({
        label: 'mip',
        colorAttachments: [{ view: v, loadOp: 'clear', storeOp: 'store' }],
        ...this._stamp(i ? null : 'mip ' + g.w, i === 0, i === g.mv.length - 1),
      });
      p.setPipeline(P);
      p.setBindGroup(0, b);
      p.draw(3);
      p.end();
    });
  }

  // ---- 命令 ----
  _encoder() {
    return (this._enc ||= this.device.createCommandEncoder());
  }
  _end() {
    if (this._pass) {
      this._pass.end();
      this._pass = null;
    }
    if (this._cp) {
      this._cp.end();
      this._cp = null;
    }
  }
  /** 全画面の計算を計算シェーダーで行う。続けて呼ぶ間は1つの組にまとめる */
  _dispatch(m, T) {
    const r = this._rt(T),
      [e, t] = this._mat(
        m,
        false,
        false,
        r.c.map((g) => g.fmt),
      );
    let p = e.pipe.get(t.k);
    const desc = { label: m.name, layout: t.lay, compute: { module: t.cm } };
    if (!p) e.pipe.set(t.k, (p = {}));
    if (this._want) {
      this._want.push(
        (p.wait ||= this.device.createComputePipelineAsync(desc).then(
          (x) => (p.pipe ||= x),
          (x) => console.error('GeoWater WebGPU:', m.name, x.message),
        )),
      );
      return;
    }
    p.pipe ||= this.device.createComputePipeline(desc);
    this.info.draws++;
    this._pend.delete(T);
    const [key, ent] = this._bind(t, m.uniforms),
      at = this._write(t, m.uniforms, r.w, r.h),
      bg = this._group(t, key + '>' + r.c[0].id, ent, () =>
        r.c.slice(0, t.outs).map((g, i) => ({ binding: t.store + i, resource: g.at })),
      );
    if (!this._cp || (this.profile && this._cpL !== m.name)) {
      this._end();
      this._cp = this._encoder().beginComputePass(this._stamp(m.name, true, true));
      this._cpL = m.name;
    }
    for (const g of r.c) g.stale = true;
    this._cp.setPipeline(p.pipe);
    this._cp.setBindGroup(0, bg, [at]);
    this._cp.dispatchWorkgroups(Math.ceil(r.w / t.size[0]), Math.ceil(r.h / t.size[1]));
  }
  /** 材質の読むテクスチャを集める */
  _bind(t, U) {
    const ent = [];
    let key = t.id;
    for (const x of t.textures) {
      const v = U[x.name]?.value ?? null,
        g = this._res(v, x.dim);
      key += ',' + g.id;
      ent.push({ binding: x.binding, resource: g.view });
      if (x.sampler) {
        const s = this._sampler(v);
        key += '.' + s.id;
        ent.push({ binding: x.sampler, resource: s });
      }
    }
    return [key, ent];
  }
  _group(t, key, ent, more) {
    let bg = this._bg.get(key);
    if (!bg) {
      if (more) ent.push(...more());
      ent.push({ binding: 0, resource: { buffer: this._ub, size: t.uniformSize } });
      bg = this.device.createBindGroup({ layout: t.bgl, entries: ent });
      this._bg.set(key, bg);
    }
    return bg;
  }
  _begin(t, label) {
    const p = this._pend.get(t);
    if (this._pass && this._passT === t && !p && !this.profile) return this._pass;
    this._end();
    this._pend.delete(t);
    let c,
      depth = null;
    if (t) {
      const r = this._rt(t);
      c = r.c.map((g) => {
        g.stale = true;
        return g.at;
      });
      depth = r.depth;
    } else c = [this.ctx.getCurrentTexture().createView()];
    this._pass = this._encoder().beginRenderPass({
      colorAttachments: c.map((view) => ({ view, loadOp: p?.c ? 'clear' : 'load', clearValue: p?.c, storeOp: 'store' })),
      ...(depth
        ? {
            depthStencilAttachment: {
              view: depth.view,
              depthLoadOp: p?.d ? 'clear' : 'load',
              depthClearValue: 1,
              depthStoreOp: 'store',
            },
          }
        : {}),
      ...this._stamp(label ?? 'clear', true, true),
    });
    this._passT = t;
    this._bound = null;
    return this._pass;
  }
  /** 命令を GPU へ送る */
  flush() {
    this._end();
    if (!this._enc) return;
    const q = this.device.queue;
    let rd = null;
    if (this._qn) {
      const n = this._qn;
      rd = this.device.createBuffer({ size: n * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      this._enc.resolveQuerySet(this._qs, 0, n, this._qb, 0);
      this._enc.copyBufferToBuffer(this._qb, 0, rd, 0, n * 8);
    }
    if (this._off) q.writeBuffer(this._ub, 0, this._cpu, 0, this._off);
    this._off = 0;
    q.submit([this._enc.finish()]);
    this._enc = null;
    if (rd) this._read(rd, this._ql, this._qn);
    this._qn = 0;
    this._ql = [];
    if (this._bg.size > 3000) this._bg.clear();
  }

  // ---- 材質 ----
  _mat(m, pts, screen, formats) {
    let e = this._mats.get(m);
    if (!e || e.v !== m.version) {
      if (!e) m.addEventListener('dispose', () => this._mats.delete(m));
      e = { v: m.version, tr: new Map(), pipe: new Map() };
      this._mats.set(m, e);
    }
    const U = m.uniforms,
      fix = {};
    let k = (pts ? 'p' : '') + (screen ? 's' : '') + (formats ? 'c' + formats : '');
    for (const n of (e.fix ||= FIX.filter((n) =>
      new RegExp(`uniform [^;]*\\b${n}\\b`).test(m.vertexShader + m.fragmentShader),
    ))) {
      fix[n] = U[n]?.value ?? 0;
      k += ',' + fix[n];
    }
    let t = e.tr.get(k);
    if (!t) {
      t = translate(m.vertexShader, m.fragmentShader, {
        points: pts,
        screen,
        noDepth: screen,
        fix,
        compute: formats && { ...(typeof m.kernel === 'object' ? m.kernel : {}), formats },
      });
      t.id = uid++;
      t.k = k;
      const d = this.device;
      if (formats) t.cm = d.createShaderModule({ label: m.name + ' cs', code: t.compute });
      else {
        t.vm = d.createShaderModule({ label: m.name + ' vs', code: t.vertex });
        t.fm = d.createShaderModule({ label: m.name + ' fs', code: t.fragment });
      }
      const ent = [
        { binding: 0, visibility: formats ? 4 : 3, buffer: { hasDynamicOffset: true, minBindingSize: t.uniformSize } },
      ];
      if (formats)
        for (let i = 0; i < t.outs; i++)
          ent.push({ binding: t.store + i, visibility: 4, storageTexture: { access: 'write-only', format: formats[i] } });
      for (const x of t.textures) {
        if (formats) x.vis = 4;
        ent.push({ binding: x.binding, visibility: x.vis, texture: { sampleType: 'float', viewDimension: x.dim } });
        if (x.sampler) ent.push({ binding: x.sampler, visibility: x.vis, sampler: {} });
      }
      if (t.gather) {
        // 粒を集める計算の側
        const G = t.gather,
          rw = { buffer: { type: 'storage' } };
        G.bgl = d.createBindGroupLayout({
          entries: [
            { ...ent[0], visibility: 4 },
            ...t.textures.flatMap((x) =>
              x.vis & 1
                ? [
                    { binding: x.binding, visibility: 4, texture: { sampleType: 'float', viewDimension: x.dim } },
                    ...(x.sampler ? [{ binding: x.sampler, visibility: 4, sampler: {} }] : []),
                  ]
                : [],
            ),
            { binding: G.buf, visibility: 4, ...rw },
            { binding: G.arg, visibility: 4, ...rw },
          ],
        });
        G.desc = {
          label: m.name,
          layout: d.createPipelineLayout({ bindGroupLayouts: [G.bgl] }),
          compute: { module: d.createShaderModule({ label: m.name + ' gather', code: G.compute }) },
        };
        t.vm = d.createShaderModule({ label: m.name + ' vs', code: G.vertex });
        ent.splice(1, ent.length, ...ent.slice(1).filter((x) => x.visibility & 2));
        for (const x of ent.slice(1)) x.visibility = 2;
        ent.push({ binding: G.buf, visibility: 1, buffer: { type: 'read-only-storage' } });
      }
      t.bgl = d.createBindGroupLayout({ entries: ent });
      t.lay = d.createPipelineLayout({ bindGroupLayouts: [t.bgl] });
      e.tr.set(k, t);
      this.info.programs++;
    }
    return [e, t];
  }
  _pipe(m, pts, target, geo) {
    const screen = target === null,
      sig = screen ? this.format : this._rt(target).sig,
      [e, t] = this._mat(m, pts, screen),
      k = `${t.k}/${sig}/${m.side}`;
    let p = e.pipe.get(k);
    if (p && (p.pipe || this._want)) return [t, p];
    if (t.gather && !t.gather.pipe) {
      const G = t.gather;
      if (this._want) this._want.push((G.wait ||= this.device.createComputePipelineAsync(G.desc).then((x) => (G.pipe ||= x))));
      else G.pipe = this.device.createComputePipeline(G.desc);
    }
    const depth = !screen && target.depthBuffer,
      fm = screen ? [this.format] : this._rt(target).c.map((g) => g.fmt);
    const on = m.blending === THREE.CustomBlending || (m.transparent && m.blending !== THREE.NoBlending);
    const c = { srcFactor: FACTOR[m.blendSrc], dstFactor: FACTOR[m.blendDst], operation: EQ[m.blendEquation] };
    const desc = {
      label: m.name,
      layout: t.lay,
      vertex: {
        module: t.vm,
        buffers: t.attrs.map((a) => {
          const g = geo.attributes[a.name];
          return {
            arrayStride: g.itemSize * 4,
            attributes: [{ shaderLocation: a.location, offset: 0, format: g.itemSize > 1 ? 'float32x' + g.itemSize : 'float32' }],
          };
        }),
      },
      fragment: {
        module: t.fm,
        targets: fm.map((format, i) => ({
          format,
          writeMask: i < t.outs ? 15 : 0,
          ...(on && i < t.outs ? { blend: { color: c, alpha: c } } : {}),
        })),
      },
      primitive: {
        topology: pts ? 'triangle-strip' : 'triangle-list',
        frontFace: screen ? 'ccw' : 'cw', // 描画先は上下が逆
        cullMode: pts || m.side === THREE.DoubleSide ? 'none' : m.side === THREE.BackSide ? 'front' : 'back',
      },
      ...(depth
        ? {
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: m.depthTest && m.depthWrite,
              depthCompare: m.depthTest ? 'less-equal' : 'always',
            },
          }
        : {}),
    };
    if (this._want) {
      p = { pipe: null };
      e.pipe.set(k, p);
      this._want.push(
        this.device.createRenderPipelineAsync(desc).then(
          (x) => (p.pipe ||= x),
          (x) => console.error('GeoWater WebGPU:', m.name, x.message),
        ),
      );
    } else {
      p = { pipe: this.device.createRenderPipeline(desc) };
      e.pipe.set(k, p);
    }
    return [t, p];
  }
  _geom(g) {
    let e = this._geo.get(g);
    if (e) return e;
    e = { a: new Map() };
    const up = (d, usage) => {
      const b = this.device.createBuffer({ size: (d.byteLength + 3) & ~3, usage: usage | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(b, 0, d.buffer, d.byteOffset, d.byteLength);
      return b;
    };
    e.attr = (n) => {
      let b = e.a.get(n);
      if (!b) e.a.set(n, (b = up(g.attributes[n].array, GPUBufferUsage.VERTEX)));
      return b;
    };
    if (g.index) {
      const d = g.index.array,
        odd = d instanceof Uint16Array && d.length % 2;
      e.index = up(odd ? Uint16Array.of(...d, 0) : d, GPUBufferUsage.INDEX);
      e.it = d instanceof Uint16Array ? 'uint16' : 'uint32';
    }
    g.addEventListener('dispose', () => {
      for (const b of e.a.values()) b.destroy();
      e.index?.destroy();
      this._geo.delete(g);
    });
    this._geo.set(g, e);
    return e;
  }
  _write(t, U, w, h) {
    if (this._off + t.uniformSize > RING) this.flush();
    const at = this._off,
      F = this._f,
      I = this._i;
    this._off = Math.ceil((at + t.uniformSize) / ALIGN) * ALIGN;
    let o = at >> 2;
    F[o] = w;
    F[o + 1] = h;
    for (const u of t.uniforms) {
      const v = U[u.name]?.value;
      o = (at + u.offset) >> 2;
      if (v == null) F[o] = 0;
      else if (typeof v === 'number' || typeof v === 'boolean') {
        if (u.type === 'float') F[o] = v;
        else I[o] = v;
      } else if (Array.isArray(v) && v[0]?.isVector4) for (const x of v) (x.toArray(F, o), (o += 4));
      else if (v.toArray) v.toArray(F, o);
      else F.set(v, o);
    }
    return at;
  }
  draw(m, geo, pts) {
    const T = this._target;
    if (m.kernel && T) return this._dispatch(m, T);
    const [t, p] = this._pipe(m, pts, T, geo);
    if (this._want) return;
    this.info.draws++;
    const U = m.uniforms,
      [key, ent] = this._bind(t, U);
    const r = T ? this._rt(T) : { w: this.domElement.width, h: this.domElement.height },
      at = this._write(t, U, r.w, r.h);
    if (t.gather) return this._drawPoints(t, p, m, T, geo.attributes.position.count, at, key, ent);
    const bg = this._group(t, key, ent);
    const P = this._begin(T, m.name);
    if (this._bound !== p) {
      P.setPipeline(p.pipe);
      this._bound = p;
    }
    P.setBindGroup(0, bg, [at]);
    const G = t.attrs.length || geo.index ? this._geom(geo) : null;
    t.attrs.forEach((a, i) => P.setVertexBuffer(i, G.attr(a.name)));
    const inst = geo.instanceCount && Number.isFinite(geo.instanceCount) ? geo.instanceCount : 1;
    if (geo.index) {
      P.setIndexBuffer(G.index, G.it);
      P.drawIndexed(Math.min(geo.index.count, geo.drawRange.count), inst);
    } else P.draw(Math.min(geo.attributes.position.count, geo.drawRange.count), inst);
  }

  /** 見える粒だけを計算シェーダーで集め、その数だけ描く */
  _drawPoints(t, p, m, T, n, at, key, ent) {
    const G = t.gather,
      d = this.device,
      size = n * G.stride;
    if (!this._pb || this._pb.size < size) {
      this._pb = d.createBuffer({ size, usage: GPUBufferUsage.STORAGE });
      this._pa ||= d.createBuffer({
        size: 20,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
      });
      this._pi ||= new Map();
      this._bg.clear();
    }
    // 初めの値(四角形の4点、0個、…、粒の総数)
    let init = this._pi.get(n);
    if (!init) {
      init = d.createBuffer({ size: 20, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(init, 0, new Uint32Array([4, 0, 0, 0, n]));
      this._pi.set(n, init);
    }
    const on = (v) =>
        ent.filter((e) => t.textures.some((x) => x.vis & v && (x.binding === e.binding || x.sampler === e.binding))),
      pts = { binding: G.buf, resource: { buffer: this._pb } },
      a = this._group({ uniformSize: t.uniformSize, bgl: G.bgl }, key + 'g', on(1), () => [
        pts,
        { binding: G.arg, resource: { buffer: this._pa } },
      ]),
      b = this._group(t, key, on(2), () => [pts]);
    this._end();
    const e = this._encoder();
    e.copyBufferToBuffer(init, 0, this._pa, 0, 20);
    const c = e.beginComputePass(this._stamp(m.name, true, true));
    c.setPipeline(G.pipe);
    c.setBindGroup(0, a, [at]);
    c.dispatchWorkgroups(Math.ceil(n / 64));
    c.end();
    const P = this._begin(T, m.name);
    P.setPipeline(p.pipe);
    this._bound = null;
    P.setBindGroup(0, b, [at]);
    P.drawIndirect(this._pa, 0);
  }

  // ---- 計測 ----
  _stamp(label, a, b) {
    if (!this.profile) return {};
    const D = this.device;
    this._qs ||= D.createQuerySet({ type: 'timestamp', count: 4096 });
    this._qb ||= D.createBuffer({ size: 4096 * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this._qn ||= 0;
    this._ql ||= [];
    if (this._qn > 4090) return {};
    const t = {};
    if (a) {
      t.beginningOfPassWriteIndex = this._qn;
      this._ql[this._qn >> 1] = label;
      this._qn += 2;
    }
    if (b) t.endOfPassWriteIndex = this._qn - 1;
    return a || b ? { timestampWrites: { querySet: this._qs, ...t } } : {};
  }
  async _read(b, labels, n) {
    await b.mapAsync(GPUMapMode.READ);
    const t = new BigUint64Array(b.getMappedRange()),
      P = (this.times ||= new Map());
    for (let i = 0; i < n; i += 2) {
      const e = P.get(labels[i >> 1]) || [0, 0];
      e[0] += Number(t[i + 1] - t[i]) / 1e6;
      e[1]++;
      P.set(labels[i >> 1], e);
    }
    this.span = [Number(t[0]), Number(t[n - 1])];
    b.destroy();
  }
  /** 描画先や画面の中身を読む(下の行から) */
  async read(target, i = 0) {
    let g;
    if (target) g = this._rt(target).c[i];
    else {
      const t = this.ctx.getCurrentTexture();
      g = { tex: t, w: t.width, h: t.height, fmt: 'rgba8unorm' };
    }
    const row = Math.ceil((g.w * BYTES[g.fmt]) / 256) * 256,
      b = this.device.createBuffer({ size: row * g.h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    this._end();
    this._encoder().copyTextureToBuffer({ texture: g.tex }, { buffer: b, bytesPerRow: row }, [g.w, g.h]);
    this.flush();
    await b.mapAsync(GPUMapMode.READ);
    const s = new Uint8Array(b.getMappedRange()),
      n = g.w * BYTES[g.fmt],
      o = new Uint8Array(n * g.h);
    for (let y = 0; y < g.h; y++) {
      const z = target ? y : g.h - 1 - y; // 描画先は、下の行が先頭に入っている
      o.set(s.subarray(z * row, z * row + n), y * n);
    }
    b.destroy();
    if (!target && this.format === 'bgra8unorm') for (let k = 0; k < o.length; k += 4) [o[k], o[k + 2]] = [o[k + 2], o[k]];
    return g.fmt.endsWith('32float') ? new Float32Array(o.buffer) : g.fmt.endsWith('16float') ? new Uint16Array(o.buffer) : o;
  }
  finish() {
    this.flush();
    return this.device.queue.onSubmittedWorkDone();
  }
}
