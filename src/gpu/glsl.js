// GLSL ES 3.00(このアセットで使う範囲)を WGSL に訳す。シェーダーの元は GLSL の1本だけにして、WebGL2 と WebGPU の両方で使う
// 訳し方の要点: 3項演算子は軽ければ select、重ければ if。x.yz への代入は分解。out 引数はポインタ。使われない関数と uniform は落とす

const RESERVED = new Set(
  'active actual as asm attribute auto await become cast catch class common compile ctor default delete demote dyn enum explicit export extends extern external fallthrough filter final finally fn friend from fxgroup get goto groupshared handle hash impl implements import inline instanceof interface item iterator let loop macro match meta mod module move mut mutable namespace new nil noexcept noinline nointerpolation null nullptr of operator override package packoffset pass patch pixelfragment precise premerge priv protected ptr pub public readonly ref regardless register reinterpret_cast require resource restrict self set shared sizeof snorm static std subroutine super target template this throw trait try type typedef union unless unorm unsafe unsized use using var varying virtual volatile wgsl where with writeonly yield array atomic sampler select vec2f vec3f vec4f f32 i32 u32 f16 diagnostic alias bitcast'.split(
    ' ',
  ),
);
const SCALAR = { float: 'f32', int: 'i32', uint: 'u32', bool: 'bool' },
  W = {
    ...SCALAR,
    void: '',
    mat2: 'mat2x2f',
    mat3: 'mat3x3f',
    mat4: 'mat4x4f',
    sampler2D: 'texture_2d<f32>',
    sampler3D: 'texture_3d<f32>',
  };
for (const n of [2, 3, 4]) {
  W['vec' + n] = `vec${n}f`;
  W['ivec' + n] = `vec${n}i`;
  W['uvec' + n] = `vec${n}u`;
  W['bvec' + n] = `vec${n}<bool>`;
}
const size = (t) => (/^[iub]?vec[234]$/.test(t) ? +t.at(-1) : 1);
const base = (t) =>
  t in SCALAR
    ? t
    : t.startsWith('vec')
      ? 'float'
      : t.startsWith('ivec')
        ? 'int'
        : t.startsWith('uvec')
          ? 'uint'
          : t.startsWith('bvec')
            ? 'bool'
            : t;
const vecOf = (b, n) => (n === 1 ? b : { float: '', int: 'i', uint: 'u', bool: 'b' }[b] + 'vec' + n);
const isMat = (t) => /^mat[234]$/.test(t);
const isSampler = (t) => t.startsWith('sampler');

// ---- 字句とマクロ ----
const TOK =
  /\s+|[A-Za-z_]\w*|0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[uUfF]?|\+\+|--|<<=|>>=|<<|>>|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|[-+*/%<>=!&|^~?:;,.(){}[\]]/gy;
function lex(s) {
  const out = [];
  TOK.lastIndex = 0;
  let m;
  while (TOK.lastIndex < s.length) {
    const at = TOK.lastIndex;
    m = TOK.exec(s);
    if (!m) throw new Error('GLSL: ' + s.slice(at, at + 60));
    if (m[0].trim()) out.push(m[0]);
  }
  return out;
}
function preprocess(src) {
  const defs = new Map(),
    out = [];
  const expand = (toks, hide) => {
    const r = [];
    for (let i = 0; i < toks.length; i++) {
      const d = defs.get(toks[i]);
      if (!d || hide.has(toks[i]) || (d.args && toks[i + 1] !== '(')) {
        r.push(toks[i]);
        continue;
      }
      let body = d.body;
      const h = new Set(hide).add(toks[i]);
      if (d.args) {
        const args = [[]];
        let depth = 0;
        for (i += 2; depth || toks[i] !== ')'; i++) {
          if (i >= toks.length) throw new Error('GLSL: macro');
          if (toks[i] === '(') depth++;
          if (toks[i] === ')') depth--;
          if (toks[i] === ',' && !depth) args.push([]);
          else args.at(-1).push(toks[i]);
        }
        const A = args.map((a) => expand(a, hide));
        body = body.flatMap((t) => (d.args.includes(t) ? A[d.args.indexOf(t)] : [t]));
      }
      for (const t of expand(body, h)) r.push(t);
    }
    return r;
  };
  let run = '';
  const flush = () => {
    for (const t of expand(lex(run), new Set())) out.push(t);
    run = '';
  };
  for (const line of src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\\\r?\n/g, ' ')
    .split('\n')) {
    const m = /^\s*#\s*(\w+)\s*(.*)$/.exec(line);
    if (!m) {
      run += line + '\n';
      continue;
    }
    flush();
    if (m[1] !== 'define') continue; // #version と #extension だけを想定
    const d = /^(\w+)(\(([^)]*)\))?\s*(.*)$/.exec(m[2].trimEnd());
    defs.set(d[1], { args: d[2] ? d[3].split(',').map((s) => s.trim()) : null, body: lex(d[4]) });
  }
  flush();
  return out;
}

// ---- 構文 ----
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const PREC = {
  '||': 1,
  '^^': 2,
  '&&': 3,
  '|': 4,
  '^': 5,
  '&': 6,
  '==': 7,
  '!=': 7,
  '<': 8,
  '>': 8,
  '<=': 8,
  '>=': 8,
  '<<': 9,
  '>>': 9,
  '+': 10,
  '-': 10,
  '*': 11,
  '/': 11,
  '%': 11,
};
function parse(tk) {
  let i = 0;
  const structs = new Map(),
    globals = new Map(),
    funcs = [];
  const fail = (m) => {
    throw new Error(`GLSL: ${m} … ${tk.slice(Math.max(0, i - 8), i + 8).join(' ')}`);
  };
  const eat = (t) => (tk[i] === t ? (i++, true) : false);
  const need = (t) => eat(t) || fail(`"${t}" expected`);
  const isType = (t) => t in W || structs.has(t);
  const arr = () => {
    if (!eat('[')) return null;
    if (eat(']')) return 0;
    const e = expr();
    need(']');
    return e;
  };
  function prim() {
    const t = tk[i++];
    if (t === '(') {
      const e = expr();
      need(')');
      return e;
    }
    if (/^[\d.]/.test(t)) {
      const c = t.toLowerCase();
      if (c.startsWith('0x')) return { k: 'num', v: t, t: c.endsWith('u') ? 'uint' : 'int' };
      return { k: 'num', v: c.replace(/f$/, ''), t: c.endsWith('u') ? 'uint' : /[.ef]/.test(c) ? 'float' : 'int' };
    }
    if (t === 'true' || t === 'false') return { k: 'num', v: t, t: 'bool' };
    if (isType(t)) {
      if (tk[i] === '[') {
        const n = arr();
        need('(');
        return { k: 'arr', t, n, a: args() };
      }
      need('(');
      return { k: 'ctor', t, a: args() };
    }
    if (!/^[A-Za-z_]/.test(t)) {
      i--;
      fail('expression');
    }
    if (eat('(')) return { k: 'call', f: t, a: args() };
    return { k: 'id', n: t };
  }
  function args() {
    const a = [];
    if (eat(')')) return a;
    if (tk[i] === 'void' && tk[i + 1] === ')') {
      i += 2;
      return a;
    }
    do a.push(assign());
    while (eat(','));
    need(')');
    return a;
  }
  function post() {
    let e = prim();
    for (;;) {
      if (eat('.')) e = { k: 'mem', o: e, m: tk[i++] };
      else if (eat('[')) {
        e = { k: 'idx', o: e, i: expr() };
        need(']');
      } else if (tk[i] === '++' || tk[i] === '--') e = { k: 'inc', o: e, op: tk[i++], post: true };
      else return e;
    }
  }
  function unary() {
    const t = tk[i];
    if (t === '-' || t === '!' || t === '~' || t === '+') {
      i++;
      const e = unary();
      return t === '+' ? e : { k: 'un', op: t, e };
    }
    if (t === '++' || t === '--') {
      i++;
      return { k: 'inc', o: unary(), op: t };
    }
    return post();
  }
  function binary(p) {
    let l = unary();
    while (PREC[tk[i]] >= p) {
      const op = tk[i++];
      l = { k: 'bin', op, l, r: binary(PREC[op] + 1) };
    }
    return l;
  }
  function assign() {
    const l = binary(1);
    if (eat('?')) {
      const a = assign();
      need(':');
      return { k: 'sel', c: l, a, b: assign() };
    }
    if (ASSIGN.has(tk[i])) return { k: 'set', op: tk[i++], l, r: assign() };
    return l;
  }
  function expr() {
    const e = assign();
    if (tk[i] !== ',') return e;
    const list = [e];
    while (eat(',')) list.push(assign());
    return { k: 'seq', list };
  }
  function decls(t, konst) {
    const out = [];
    let at = null;
    if (tk[i] === '[') at = arr();
    do {
      const n = tk[i++],
        a = tk[i] === '[' ? arr() : at;
      out.push({ n, t, a, init: eat('=') ? assign() : null, konst });
    } while (eat(','));
    return { k: 'decl', list: out };
  }
  function stmt() {
    const t = tk[i];
    if (eat('{')) {
      const b = [];
      while (!eat('}')) b.push(stmt());
      return { k: 'block', b };
    }
    if (eat(';')) return { k: 'block', b: [] };
    if (eat('if')) {
      need('(');
      const c = expr();
      need(')');
      const a = stmt();
      return { k: 'if', c, a, b: eat('else') ? stmt() : null };
    }
    if (eat('for')) {
      need('(');
      const init = tk[i] === ';' ? (i++, null) : simple(),
        c = tk[i] === ';' ? null : expr();
      need(';');
      const u = tk[i] === ')' ? null : expr();
      need(')');
      return { k: 'for', init, c, u, b: stmt() };
    }
    if (eat('while')) {
      need('(');
      const c = expr();
      need(')');
      return { k: 'for', init: null, c, u: null, b: stmt() };
    }
    if (eat('return')) {
      const e = tk[i] === ';' ? null : expr();
      need(';');
      return { k: 'return', e };
    }
    if (t === 'break' || t === 'continue' || t === 'discard') {
      i++;
      need(';');
      return { k: t };
    }
    return simple();
  }
  function simple() {
    while (/^(highp|mediump|lowp)$/.test(tk[i])) i++;
    const konst = eat('const');
    while (/^(highp|mediump|lowp)$/.test(tk[i])) i++;
    let s;
    if (
      konst ||
      (isType(tk[i]) && /^[A-Za-z_]/.test(tk[i + 1])) ||
      (isType(tk[i]) && tk[i + 1] === '[' && /^[A-Za-z_]/.test(tk[i + 4] ?? ''))
    ) {
      const t = tk[i++];
      s = decls(t, konst);
    } else s = { k: 'expr', e: expr() };
    need(';');
    return s;
  }
  const order = [];
  while (i < tk.length) {
    if (eat(';')) continue;
    if (eat('precision')) {
      i += 2;
      need(';');
      continue;
    }
    if (eat('struct')) {
      const n = tk[i++],
        f = [];
      need('{');
      while (!eat('}')) {
        const t = tk[i++];
        do {
          const name = tk[i++];
          f.push({ n: name, t, a: tk[i] === '[' ? arr() : null });
        } while (eat(','));
        need(';');
      }
      need(';');
      structs.set(n, f);
      continue;
    }
    const q = new Set();
    let loc = null;
    for (;;) {
      if (eat('layout')) {
        need('(');
        while (!eat(')')) {
          if (tk[i] === 'location') {
            i += 2;
            loc = +tk[i];
          }
          i++;
        }
      } else if (/^(uniform|in|out|flat|smooth|const|highp|mediump|lowp)$/.test(tk[i])) q.add(tk[i++]);
      else break;
    }
    const t = tk[i++];
    if (!isType(t)) {
      i--;
      fail('type');
    }
    if (tk[i + 1] === '(' && !q.size) {
      const n = tk[i++];
      i++;
      const ps = [];
      if (tk[i] === 'void') i++;
      while (!eat(')')) {
        let io = 'in';
        while (/^(in|out|inout|const|highp|mediump|lowp)$/.test(tk[i])) {
          if (tk[i] === 'out' || tk[i] === 'inout') io = tk[i];
          i++;
        }
        const pt = tk[i++],
          name = tk[i++];
        ps.push({ n: name, t: pt, io, a: tk[i] === '[' ? arr() : null });
        eat(',');
      }
      if (eat(';')) continue;
      funcs.push({ n, t, ps, body: stmt() });
      continue;
    }
    const d = decls(t, q.has('const'));
    need(';');
    for (const g of d.list) {
      g.q = q.has('uniform') ? 'uniform' : q.has('in') ? 'in' : q.has('out') ? 'out' : q.has('const') ? 'const' : 'private';
      g.flat = q.has('flat');
      g.loc = loc;
      globals.set(g.n, g);
      order.push(g.n);
    }
  }
  return { structs, globals, funcs, order };
}

// ---- 書き出し ----
const SAME =
  'floor ceil fract abs sign sqrt exp log exp2 log2 sin cos tan asin acos sinh cosh tanh normalize round trunc radians degrees'.split(
    ' ',
  );
const WIDE = new Set(['min', 'max', 'clamp', 'step', 'pow']);
const HELP = {
  ss: (t) =>
    `fn ss_${t}(a: ${W[t]}, b: ${W[t]}, x: ${W[t]}) -> ${W[t]} { let t = saturate((x - a) / (b - a)); return t * t * (3.0 - 2.0 * t); }`,
  mod: (t) => `fn mod_${t}(x: ${W[t]}, y: ${W[t]}) -> ${W[t]} { return x - y * floor(x / y); }`,
  inv: (t) =>
    t === 'mat2'
      ? `fn inv_mat2(m: mat2x2f) -> mat2x2f { return mat2x2f(m[1].y, -m[0].y, -m[1].x, m[0].x) * (1.0 / determinant(m)); }`
      : `fn inv_mat3(m: mat3x3f) -> mat3x3f { let a = cross(m[1], m[2]); let b = cross(m[2], m[0]); let c = cross(m[0], m[1]); return transpose(mat3x3f(a, b, c)) * (1.0 / dot(m[0], a)); }`,
};

/** 埋め込む定数 */
const lit = (v, t) => (t === 'float' ? (Number.isInteger(+v) ? (+v).toFixed(1) : String(+v)) : String(Math.trunc(+v)));

class Emit {
  constructor(ast, stage, opt) {
    Object.assign(this, { ast, stage, opt });
    this.used = new Set(); // 使う大域変数
    this.sampled = new Set(); // サンプラーの要るテクスチャ
    this.help = new Map();
    this.fns = new Map();
    this.builtin = new Set();
    this.code = [];
    this.tmp = 0;
    const by = new Map();
    for (const f of ast.funcs) {
      const l = by.get(f.n) || by.set(f.n, []).get(f.n);
      f.w = this.name(f.n) + (l.length ? '_' + l.length : '') + (f.n === 'main' ? '_' : '');
      l.push(f);
    }
    this.by = by;
  }
  name(n) {
    return RESERVED.has(n) || n.startsWith('__') ? n + '_' : n;
  }
  err(m) {
    throw new Error(`GLSL→WGSL (${this.fn?.n ?? 'global'}): ${m}`);
  }
  type(t, a) {
    const b = W[t] ?? this.name(t);
    return a != null && a !== undefined ? `array<${b}, ${this.konst(a)}>` : b;
  }
  tstr(d) {
    return d.a != null ? `${d.t}[${this.konst(d.a)}]` : d.t;
  }
  konst(e) {
    if (e.k === 'num') return +e.v.replace('u', '');
    if (e.k === 'id') return this.konst(this.ast.globals.get(e.n)?.init ?? this.err('array size'));
    if (e.k === 'bin') {
      const a = this.konst(e.l),
        b = this.konst(e.r);
      return { '+': a + b, '-': a - b, '*': a * b, '/': Math.trunc(a / b) }[e.op];
    }
    this.err('constant');
  }
  find(n) {
    for (let i = this.sc.length - 1; i >= 0; i--) if (this.sc[i].has(n)) return this.sc[i].get(n);
    const g = this.ast.globals.get(n);
    if (g) {
      this.useGlobal(n, g);
      const s = this.name(n);
      if (g.q === 'uniform' && this.opt.fix && n in this.opt.fix) return { t: g.t, s: lit(this.opt.fix[n], g.t), g };
      return { t: this.tstr(g), s: g.q === 'uniform' && !isSampler(g.t) ? 'u_.' + s : s, g };
    }
    const B = {
      gl_FragCoord: 'vec4',
      gl_PointCoord: 'vec2',
      gl_VertexID: 'int',
      gl_InstanceID: 'int',
      gl_Position: 'vec4',
      gl_PointSize: 'float',
      gl_FragDepth: 'float',
      gl_FrontFacing: 'bool',
    }[n];
    if (!B) this.err('unknown name ' + n);
    this.builtin.add(n);
    return { t: B, s: n };
  }
  useGlobal(n, g) {
    if (this.used.has(n)) return;
    this.used.add(n);
    if (g.init && g.q !== 'uniform') {
      const save = [this.sc, this.fn, this.pre];
      this.sc = [];
      this.pre = null;
      g.code = this.ex(g.init).s;
      [this.sc, this.fn, this.pre] = save;
    }
  }
  widen(e, t) {
    return e.t === t ? e.s : size(t) > 1 && size(e.t) === 1 ? `${W[t]}(${e.s})` : e.s;
  }
  temp(t, init) {
    const n = 't_' + ++this.tmp;
    if (!this.pre) this.err('temporary outside a function');
    this.pre.push(init == null ? `var ${n}: ${t};` : `let ${n} = ${init};`);
    return n;
  }
  helper(k, t) {
    const id = k + '_' + t;
    if (!this.help.has(id)) this.help.set(id, HELP[k](t));
    return id;
  }
  /** 式。s = WGSL, t = GLSL の型, h = 重さの目安 */
  ex(e) {
    switch (e.k) {
      case 'num':
        return { s: e.v, t: e.t, h: 0 };
      case 'id': {
        const v = this.find(e.n);
        return { s: v.p ? `(*${v.s})` : v.s, t: v.t, h: 0, v };
      }
      case 'mem': {
        const o = this.ex(e.o);
        if (size(o.t) > 1 || o.t in SCALAR) {
          const m = e.m
            .replace(/[rstp]/g, (c) => ({ r: 'x', s: 'x', t: 'y', p: 'z' })[c])
            .replace(/[gba]/g, (c) => ({ g: 'y', b: 'z', a: 'w' })[c]);
          return { s: `${o.s}.${m}`, t: vecOf(base(o.t), m.length), h: o.h, sw: m, o };
        }
        const f = this.ast.structs.get(o.t)?.find((x) => x.n === e.m);
        if (!f) this.err(`member ${e.m} of ${o.t}`);
        return { s: `${o.s}.${this.name(e.m)}`, t: this.tstr(f), h: o.h };
      }
      case 'idx': {
        const o = this.ex(e.o),
          i = this.ex(e.i),
          m = /^(\w+)\[/.exec(o.t);
        const t = m ? m[1] : isMat(o.t) ? 'vec' + o.t.at(-1) : vecOf(base(o.t), 1);
        return { s: `${o.s}[${i.s}]`, t, h: o.h + i.h };
      }
      case 'un': {
        const a = this.ex(e.e);
        if (e.op === '-' && isMat(a.t)) return { s: `(${a.s} * -1.0)`, t: a.t, h: a.h + 1 };
        return { s: `${e.op}(${a.s})`, t: a.t, h: a.h };
      }
      case 'bin':
        return this.bin(e.op, this.ex(e.l), e.r);
      case 'sel':
        return this.sel(e);
      case 'ctor':
        return this.ctor(e);
      case 'arr': {
        const a = e.a.map((x) => this.ex(x));
        return { s: `array<${W[e.t]}, ${a.length}>(${a.map((x) => x.s).join(', ')})`, t: `${e.t}[${a.length}]`, h: a.length };
      }
      case 'call':
        return this.call(e);
      case 'set':
      case 'inc': {
        // 式の中の代入は先に文として出す
        this.st({ k: 'expr', e });
        return this.ex(e.k === 'set' ? e.l : e.o);
      }
    }
    this.err('expression ' + e.k);
  }
  bin(op, l, rn) {
    if (op === '&&' || op === '||') {
      const keep = this.pre,
        own = [];
      this.pre = own;
      const r = this.ex(rn);
      this.pre = keep;
      if (!own.length) return { s: `(${l.s} ${op} ${r.s})`, t: 'bool', h: l.h + r.h };
      const t = this.temp('bool');
      this.pre.push(`${t} = ${l.s};`, `if (${op === '&&' ? t : '!' + t}) {`, ...own, `${t} = ${r.s};`, '}');
      return { s: t, t: 'bool', h: 1 };
    }
    return this.arith(op, l, this.ex(rn));
  }
  arith(op, l, r) {
    const h = l.h + r.h + 1;
    if (op === '^^') return { s: `(${l.s} != ${r.s})`, t: 'bool', h };
    if (op === '==' || op === '!=') {
      const v = size(l.t) > 1;
      return { s: v ? `${op === '==' ? 'all' : 'any'}(${l.s} ${op} ${r.s})` : `(${l.s} ${op} ${r.s})`, t: 'bool', h };
    }
    if ('<>=<='.includes(op) && op !== '<<' && op !== '>>') return { s: `(${l.s} ${op} ${r.s})`, t: 'bool', h };
    if (op === '<<' || op === '>>') {
      const n = size(l.t),
        u = n > 1 ? `vec${n}u` : 'u32';
      return { s: `(${l.s} ${op} ${u}(${r.s}))`, t: l.t, h };
    }
    const lm = isMat(l.t),
      rm = isMat(r.t);
    if (op === '/' && lm) return { s: `(${l.s} * (1.0 / ${r.s}))`, t: l.t, h };
    let t;
    if (op === '*' && lm && size(r.t) > 1) t = r.t;
    else if (op === '*' && rm && size(l.t) > 1) t = l.t;
    else if (lm || rm) t = lm ? l.t : r.t;
    else {
      if (base(l.t) !== base(r.t)) this.err(`types ${l.t} ${op} ${r.t}: ${l.s} ${op} ${r.s}`);
      t = size(l.t) >= size(r.t) ? l.t : r.t;
    }
    if ('&|^'.includes(op)) return { s: `(${this.widen(l, t)} ${op} ${this.widen(r, t)})`, t, h };
    return { s: `(${l.s} ${op} ${r.s})`, t, h };
  }
  sel(e) {
    const c = this.ex(e.c),
      keep = this.pre,
      A = [],
      B = [];
    if (keep) this.pre = A;
    const a = this.ex(e.a);
    if (keep) this.pre = B;
    const b = this.ex(e.b);
    this.pre = keep;
    if (!keep || (!A.length && !B.length && a.h < 12 && b.h < 12)) {
      const s = size(a.t) > 1 ? `vec${size(a.t)}<bool>(${c.s})` : c.s;
      if (!isMat(a.t) && !this.ast.structs.has(a.t)) return { s: `select(${b.s}, ${a.s}, ${s})`, t: a.t, h: a.h + b.h + c.h + 1 };
    }
    const t = this.temp(this.type(a.t));
    keep.push(`if (${c.s}) {`, ...A, `${t} = ${a.s};`, '} else {', ...B, `${t} = ${b.s};`, '}');
    return { s: t, t: a.t, h: 1 };
  }
  ctor(e) {
    const a = e.a.map((x) => this.ex(x)),
      t = e.t,
      w = W[t] ?? this.name(t),
      h = a.reduce((s, x) => s + x.h, 0);
    if (this.ast.structs.has(t)) return { s: `${w}(${a.map((x) => x.s).join(', ')})`, t, h };
    if (isMat(t)) {
      const n = +t.at(-1);
      if (a.length === 1) {
        if (isMat(a[0].t)) {
          if (a[0].t === t) return a[0];
          const m = this.temp(null, a[0].s),
            s = 'xyzw'.slice(0, n);
          return { s: `${w}(${[...Array(n).keys()].map((i) => `${m}[${i}].${s}`).join(', ')})`, t, h };
        }
        return { s: `${w}(${[...Array(n * n).keys()].map((i) => (i % (n + 1) ? '0.0' : a[0].s)).join(', ')})`, t, h };
      }
      return { s: `${w}(${a.map((x) => (base(x.t) === 'float' ? x.s : `f32(${x.s})`)).join(', ')})`, t, h };
    }
    const n = size(t),
      b = base(t);
    if (a.length === 1) {
      const m = size(a[0].t);
      if (m > n) return { s: n === 1 ? `${w}(${a[0].s}.x)` : `${w}(${a[0].s}.${'xyzw'.slice(0, n)})`, t, h };
      if (a[0].t === t) return a[0];
      if (m === 1 && n > 1 && base(a[0].t) !== b) return { s: `${w}(${SCALAR[b]}(${a[0].s}))`, t, h };
      return { s: `${w}(${a[0].s})`, t, h };
    }
    return { s: `${w}(${a.map((x) => (base(x.t) === b ? x.s : `${W[vecOf(b, size(x.t))]}(${x.s})`)).join(', ')})`, t, h };
  }
  call(e) {
    const user = this.by.get(e.f);
    if (user) return this.user(e, user);
    const f = e.f;
    if (/^texture|^texelFetch/.test(f)) {
      const n = this.ex(e.a[0]),
        a = e.a.slice(1).map((x) => this.ex(x)),
        s = a.map((x) => x.s),
        dim = n.t === 'sampler3D' ? 3 : 2;
      const smp = () => {
        if (n.v.g) this.sampled.add(e.a[0].n);
        return n.s + '_s';
      };
      const hh = 20;
      if (f === 'textureSize') return { s: `vec${dim}i(textureDimensions(${n.s}, ${s[0]}))`, t: 'ivec' + dim, h: 1 };
      if (f === 'texelFetch') return { s: `textureLoad(${n.s}, ${s[0]}, ${s[1]})`, t: 'vec4', h: 8 };
      if (f === 'textureLod') return { s: `textureSampleLevel(${n.s}, ${smp()}, ${s[0]}, ${s[1]})`, t: 'vec4', h: hh };
      if (f === 'textureGrad') return { s: `textureSampleGrad(${n.s}, ${smp()}, ${s.join(', ')})`, t: 'vec4', h: hh };
      if (this.stage !== 'fragment') return { s: `textureSampleLevel(${n.s}, ${smp()}, ${s[0]}, 0.0)`, t: 'vec4', h: hh };
      return s.length > 1
        ? { s: `textureSampleBias(${n.s}, ${smp()}, ${s.join(', ')})`, t: 'vec4', h: hh }
        : { s: `textureSample(${n.s}, ${smp()}, ${s[0]})`, t: 'vec4', h: hh };
    }
    const a = e.a.map((x) => this.ex(x)),
      s = a.map((x) => x.s),
      h = a.reduce((q, x) => q + x.h, 0) + 2,
      big = a.reduce((t, x) => (size(x.t) > size(t) ? x.t : t), a[0]?.t ?? 'float');
    const R = (str, t) => ({ s: str, t, h });
    if (SAME.includes(f)) return R(`${f}(${s[0]})`, a[0].t);
    if (WIDE.has(f)) return R(`${f}(${a.map((x) => this.widen(x, big)).join(', ')})`, big);
    switch (f) {
      case 'mix':
        if (base(a[2].t) === 'bool') return R(`select(${s.join(', ')})`, a[0].t);
        return R(`mix(${this.widen(a[0], big)}, ${this.widen(a[1], big)}, ${s[2]})`, big);
      case 'smoothstep':
        return R(`${this.helper('ss', big)}(${a.map((x) => this.widen(x, big)).join(', ')})`, big);
      case 'mod':
        return R(`${this.helper('mod', big)}(${a.map((x) => this.widen(x, big)).join(', ')})`, big);
      case 'atan':
        return R(a.length > 1 ? `atan2(${s.join(', ')})` : `atan(${s[0]})`, a[0].t);
      case 'length':
      case 'dot':
      case 'distance':
      case 'determinant':
        return R(f === 'length' && size(a[0].t) === 1 ? `abs(${s[0]})` : `${f}(${s.join(', ')})`, 'float');
      case 'cross':
      case 'reflect':
      case 'refract':
      case 'transpose':
        return R(`${f}(${s.join(', ')})`, a[0].t);
      case 'inversesqrt':
        return R(`inverseSqrt(${s[0]})`, a[0].t);
      case 'inverse':
        return R(`${this.helper('inv', a[0].t)}(${s[0]})`, a[0].t);
      case 'dFdx':
        return { s: `dpdx(${s[0]})`, t: a[0].t, h: 20 };
      case 'dFdy':
        return { s: this.opt.screen ? `-dpdy(${s[0]})` : `dpdy(${s[0]})`, t: a[0].t, h: 20 };
      case 'fwidth':
        return { s: `fwidth(${s[0]})`, t: a[0].t, h: 20 };
      case 'any':
      case 'all':
        return R(`${f}(${s[0]})`, 'bool');
      case 'not':
        return R(`!(${s[0]})`, a[0].t);
    }
    const cmp = { lessThan: '<', lessThanEqual: '<=', greaterThan: '>', greaterThanEqual: '>=', equal: '==', notEqual: '!=' }[f];
    if (cmp) return R(`(${s[0]} ${cmp} ${s[1]})`, 'bvec' + size(a[0].t));
    this.err('function ' + f);
  }
  user(e, list) {
    const a = e.a.map((x) => this.ex(x));
    const f =
      list.length === 1 ? list[0] : list.find((g) => g.ps.length === a.length && g.ps.every((p, i) => this.tstr(p) === a[i].t));
    if (!f) this.err(`overload ${e.f}(${a.map((x) => x.t)})`);
    this.fns.has(f) || this.func(f);
    const after = [],
      s = a.flatMap((x, i) => {
        const p = f.ps[i];
        if (isSampler(p.t)) {
          if (x.v.g) this.sampled.add(e.a[i].n);
          return [x.s, x.s + '_s'];
        }
        if (p.io === 'in') return [x.s];
        if (x.v?.p) return [x.v.s];
        if (x.v && !x.v.g && x.v.loc) return ['&' + x.s];
        const t = this.temp(this.type(p.t, p.a));
        if (p.io === 'inout') this.pre.push(`${t} = ${x.s};`);
        after.push([e.a[i], t, p.t]);
        return ['&' + t];
      });
    const c = `${f.w}(${s.join(', ')})`;
    if (!after.length) return { s: c, t: f.t, h: 30 };
    let r = '';
    if (f.t === 'void') this.pre.push(c + ';');
    else r = this.temp(null, c);
    for (const [l, t, ty] of after) this.assign(l, { s: t, t: ty, h: 0 });
    return { s: r, t: f.t, h: 1 };
  }
  assign(ln, r) {
    const l = this.ex(ln);
    if (l.sw && l.sw.length > 1) {
      const t = r.s.match(/^t_\d+$/) ? r.s : this.temp(null, r.s);
      [...l.sw].forEach((c, i) => this.pre.push(`${l.o.s}.${c} = ${size(r.t) > 1 ? `${t}.${'xyzw'[i]}` : t};`));
    } else this.pre.push(`${l.s} = ${this.widen(r, l.t)};`);
  }
  func(f) {
    this.fns.set(f, null);
    const save = [this.sc, this.fn, this.pre];
    this.fn = f;
    const top = new Map(),
      head = [],
      wr = written(f.body);
    this.sc = [top];
    const ps = f.ps.flatMap((p) => {
      const n = this.name(p.n),
        t = this.type(p.t, p.a);
      if (isSampler(p.t)) {
        top.set(p.n, { t: p.t, s: n });
        return [`${n}: ${t}`, `${n}_s: sampler`];
      }
      if (p.io !== 'in') {
        top.set(p.n, { t: this.tstr(p), s: n, p: true });
        return [`${n}: ptr<function, ${t}>`];
      }
      top.set(p.n, { t: this.tstr(p), s: n, loc: wr.has(p.n) });
      if (!wr.has(p.n)) return [`${n}: ${t}`];
      head.push(`var ${n} = ${n}_p;`);
      return [`${n}_p: ${t}`];
    });
    this.pre = head;
    this.block(f.body.b);
    const ret = f.t === 'void' ? '' : ` -> ${this.type(f.t)}`;
    this.code.push(`fn ${f.w}(${ps.join(', ')})${ret} {\n${head.join('\n')}\n}`);
    [this.sc, this.fn, this.pre] = save;
  }
  block(list) {
    this.sc.push(new Map());
    for (const s of list) this.st(s);
    this.sc.pop();
  }
  sub(s) {
    const keep = this.pre;
    this.pre = [];
    if (s.k === 'block') this.block(s.b);
    else this.block([s]);
    const r = this.pre;
    this.pre = keep;
    return r;
  }
  st(s) {
    const P = this.pre;
    switch (s.k) {
      case 'block':
        if (s.b.length) P.push('{', ...this.sub(s), '}');
        return;
      case 'decl':
        for (const d of s.list) {
          const n = this.name(d.n),
            i = d.init ? this.ex(d.init) : null,
            a = d.a === 0 ? { k: 'num', v: String(/\[(\d+)\]/.exec(i.t)[1]) } : d.a;
          d.a = a;
          const ty = this.type(d.t, a);
          P.push(d.konst && i ? `let ${n}: ${ty} = ${i.s};` : i ? `var ${n}: ${ty} = ${i.s};` : `var ${n}: ${ty};`);
          this.sc.at(-1).set(d.n, { t: this.tstr(d), s: n, loc: !d.konst });
        }
        return;
      case 'expr':
        return this.exprSt(s.e);
      case 'if': {
        const c = this.ex(s.c);
        P.push(`if (${c.s}) {`, ...this.sub(s.a));
        if (s.b) P.push('} else {', ...this.sub(s.b));
        P.push('}');
        return;
      }
      case 'for': {
        this.sc.push(new Map());
        P.push('{');
        if (s.init) this.st(s.init);
        const keep = this.pre;
        this.pre = [];
        const c = s.c ? this.ex(s.c) : null,
          cp = this.pre;
        this.pre = [];
        if (s.u) this.exprSt(s.u);
        const up = this.pre;
        this.pre = keep;
        P.push('loop {', ...cp);
        if (c) P.push(`if (!(${c.s})) { break; }`);
        P.push(...this.sub(s.b));
        if (up.length) P.push('continuing {', ...up, '}');
        P.push('}', '}');
        this.sc.pop();
        return;
      }
      case 'return': {
        if (!s.e) P.push('return;');
        else {
          const r = this.ex(s.e);
          P.push(`return ${r.s};`);
        }
        return;
      }
      case 'discard':
        P.push('discard;', this.fn.t === 'void' ? 'return;' : `return ${this.type(this.fn.t)}();`);
        return;
      default:
        P.push(s.k + ';');
    }
  }
  exprSt(e) {
    const P = this.pre;
    if (e.k === 'seq') return e.list.forEach((x) => this.exprSt(x));
    if (e.k === 'inc') {
      const o = this.ex(e.o);
      P.push(`${o.s} ${e.op[0]}= 1;`);
      return;
    }
    if (e.k === 'set') {
      const r = this.ex(e.r);
      if (e.op === '=') return this.assign(e.l, r);
      const l = this.ex(e.l);
      if (l.sw?.length > 1 || e.op === '<<=' || e.op === '>>=' || isMat(l.t) || '&=|=^='.includes(e.op))
        return this.assign(e.l, this.arith(e.op.slice(0, -1), l, r));
      P.push(`${l.s} ${e.op} ${r.s};`);
      return;
    }
    const r = this.ex(e);
    if (!r.s) return;
    P.push(r.t === 'void' ? r.s + ';' : `_ = ${r.s};`);
  }
}
/** 関数の中で書き換えられる名前 */
function written(b) {
  const w = new Set();
  const root = (e) => {
    while (e.k === 'mem' || e.k === 'idx') e = e.o;
    if (e.k === 'id') w.add(e.n);
  };
  const go = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(go);
    if (x.k === 'set') root(x.l);
    if (x.k === 'inc') root(x.o);
    if (x.k === 'call') x.a.forEach((a) => (a.k === 'id' ? w.add(a.n) : root(a))); // out 引数かもしれない
    for (const k in x) if (k !== 'k') go(x[k]);
  };
  go(b);
  return w;
}

const ALIGN = {
  float: [4, 4],
  int: [4, 4],
  uint: [4, 4],
  vec2: [8, 8],
  ivec2: [8, 8],
  vec3: [16, 12],
  ivec3: [16, 12],
  vec4: [16, 16],
  ivec4: [16, 16],
  mat2: [8, 16],
  mat3: [16, 48],
  mat4: [16, 64],
};

/**
 * 頂点とフラグメントの GLSL を、1つの束縛の組で使える WGSL にする
 * opt.fix = 定数として埋め込む uniform の値
 * opt.compute = { formats: 出力の形式, size: 1組の大きさ, roots/globals/code: 手書きの入口と、そこで使う GLSL の名前 }
 * opt.points = 点を四角形として描く, opt.screen = 画面へ直接描く(上下が逆), opt.noDepth = gl_FragDepth を捨てる
 */
export function translate(vs, fs, opt = {}) {
  const S = opt.compute ? { compute: fs } : { vertex: vs, fragment: fs },
    E = {},
    K = opt.compute;
  for (const k in S) {
    const e = (E[k] = new Emit(parse(preprocess(S[k])), k, opt));
    for (const n of K?.roots || ['main']) e.func(e.by.get(n)[0]);
    for (const n of K?.globals || []) ((e.sc = []), e.find(n), K.sampled?.includes(n) && e.sampled.add(n));
  }
  const V = E.vertex,
    F = E.fragment || E.compute,
    uni = new Map(),
    tex = new Map();
  for (const e of Object.values(E))
    for (const n of e.ast.order)
      if (e.used.has(n)) {
        const g = e.ast.globals.get(n);
        if (g.q !== 'uniform' || (opt.fix && n in opt.fix)) continue;
        if (isSampler(g.t)) {
          const t = tex.get(n) || tex.set(n, { name: n, dim: g.t === 'sampler3D' ? '3d' : '2d', sampled: false, vis: 0 }).get(n);
          t.sampled ||= e.sampled.has(n);
          t.vis |= e === V ? 1 : 2;
        } else uni.set(n, { name: n, type: g.t, len: g.a == null ? 0 : e.konst(g.a) });
      }
  // uniform の並び。先頭は描く先の大きさ
  let off = 16;
  for (const u of uni.values()) {
    const [al, sz] = u.len ? [16, 16 * u.len] : ALIGN[u.type];
    if (u.len && ALIGN[u.type][1] !== 16) throw new Error('GLSL→WGSL: uniform array of ' + u.type);
    off = Math.ceil(off / al) * al;
    u.offset = off;
    off += sz;
  }
  const textures = [...tex.values()];
  let b = 1;
  for (const t of textures) {
    t.binding = b++;
    if (t.sampled) t.sampler = b++;
  }
  const nm = (n) => F.name(n);
  const common = [
    'diagnostic(off, derivative_uniformity);',
    `struct U_ { tgt_: vec4f, ${[...uni.values()].map((u) => `${nm(u.name)}: ${u.len ? `array<${W[u.type]}, ${u.len}>` : W[u.type]},`).join(' ')} }`,
    '@group(0) @binding(0) var<uniform> u_: U_;',
    ...textures.flatMap((t) => [
      `@group(0) @binding(${t.binding}) var ${nm(t.name)}: texture_${t.dim}<f32>;`,
      ...(t.sampler ? [`@group(0) @binding(${t.sampler}) var ${nm(t.name)}_s: sampler;`] : []),
    ]),
  ];
  const decl = (e) => {
    const o = [];
    for (const [n, f] of e.ast.structs)
      o.push(`struct ${nm(n)} { ${f.map((x) => `${nm(x.n)}: ${e.type(x.t, x.a)},`).join(' ')} }`);
    for (const n of e.ast.order) {
      const g = e.ast.globals.get(n);
      if (g.q === 'uniform' || !e.used.has(n)) continue;
      if (g.q === 'const') o.push(`const ${nm(n)}: ${e.type(g.t, g.a)} = ${g.code};`);
      else o.push(`var<private> ${nm(n)}: ${e.type(g.t, g.a)}${g.code ? ' = ' + g.code : ''};`);
    }
    for (const n of e.builtin)
      o.push(
        `var<private> ${n}: ${{ gl_FragCoord: 'vec4f', gl_PointCoord: 'vec2f', gl_VertexID: 'i32', gl_InstanceID: 'i32', gl_Position: 'vec4f', gl_PointSize: 'f32', gl_FragDepth: 'f32', gl_FrontFacing: 'bool' }[n]};`,
      );
    return [...o, ...e.help.values(), ...e.code];
  };
  const outs = F.ast.order
    .filter((n) => F.ast.globals.get(n).q === 'out')
    .map((n, i) => ({ n, loc: F.ast.globals.get(n).loc ?? i }))
    .sort((a, c) => a.loc - c.loc);
  if (K) {
    // 全画面の計算を、計算シェーダーとして出す。K.code があれば入口はそちら(共有メモリを使う手書きの部分)
    const at = b;
    if (!K.code) for (const o of outs) F.used.add(o.n);
    const store = outs.map(
        (o) => `@group(0) @binding(${at + o.loc}) var o${o.loc}_: texture_storage_2d<${K.formats[o.loc]}, write>;`,
      ),
      [x, y] = K.size || [8, 8],
      main = K.code || [
        `@compute @workgroup_size(${x}, ${y}) fn cs_(@builtin(global_invocation_id) g: vec3u) {`,
        'if (any(g.xy >= vec2u(u_.tgt_.xy))) { return; }',
        F.builtin.has('gl_FragCoord') ? 'gl_FragCoord = vec4f(vec2f(g.xy) + 0.5, 0.0, 1.0);' : '',
        F.used.has('vUv') ? 'vUv = (vec2f(g.xy) + 0.5) / u_.tgt_.xy;' : '',
        'main_();',
        ...outs.map((o) => `textureStore(o${o.loc}_, g.xy, ${nm(o.n)});`),
        '}',
      ];
    return {
      compute: [...common, ...store, ...decl(F), ...[main].flat()].join('\n'),
      uniforms: [...uni.values()],
      uniformSize: Math.ceil(off / 16) * 16,
      textures,
      outs: outs.length,
      store: at,
      size: [x, y],
    };
  }
  // フラグメント側が読む受け渡しだけを通す
  const vary = F.ast.order.filter((n) => F.ast.globals.get(n).q === 'in' && F.used.has(n)).map((n) => F.ast.globals.get(n));
  const pc = F.builtin.has('gl_PointCoord');
  const io = (g, i) => {
    const flat = g.flat || V.ast.globals.get(g.n)?.flat || base(g.t) !== 'float';
    return `@location(${i}) ${flat ? '@interpolate(flat) ' : ''}v_${g.n}: ${W[g.t]},`;
  };
  const link = `struct V_ { @builtin(position) pos: vec4f, ${vary.map(io).join(' ')} ${pc ? `@location(${vary.length}) pc: vec2f,` : ''} }`;
  for (const g of vary) V.used.has(g.n) || (V.ast.globals.has(g.n) && V.used.add(g.n));
  const attrs = V.ast.order
    .filter((n) => V.ast.globals.get(n).q === 'in' && V.used.has(n))
    .map((n, i) => ({ name: n, type: V.ast.globals.get(n).t, location: i }));
  // 点: 頂点の計算を1粒1回だけ計算シェーダーで済ませ、見える粒の結果だけを詰めて並べる(pts_)。描画はそれを四角形に広げるだけ
  const gather = opt.points && {
    stride: 16 * (1 + vary.length),
    buf: b,
    arg: b + 1,
    compute: [
      ...common,
      ...decl(V),
      `@group(0) @binding(${b}) var<storage, read_write> pts_: array<vec4f>;`,
      `@group(0) @binding(${b + 1}) var<storage, read_write> arg_: array<atomic<u32>, 5>;`,
      '@compute @workgroup_size(64) fn cs_(@builtin(global_invocation_id) g: vec3u) {',
      'if (g.x >= atomicLoad(&arg_[4])) { return; }',
      'gl_VertexID = i32(g.x);',
      'main_();',
      'let p = gl_Position; let s = gl_PointSize;',
      'if (s <= 0.0 || any(abs(p.xy) > p.w * (1.0 + s / u_.tgt_.xy))) { return; }',
      `let k = atomicAdd(&arg_[1], 1u) * ${1 + vary.length}u;`,
      'pts_[k] = vec4f(p.xy, s, p.w);',
      ...vary.map((g, i) => {
        const n = size(g.t),
          v = nm(g.n);
        return `pts_[k + ${i + 1}u] = ${n === 4 ? v : `vec4f(${v}${', 0.0'.repeat(4 - n)})`};`;
      }),
      '}',
    ].join('\n'),
    vertex: [
      ...common,
      `@group(0) @binding(${b}) var<storage, read> pts_: array<vec4f>;`,
      link,
      '@vertex fn vs_(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V_ {',
      `let k = ii * ${1 + vary.length}u; let p = pts_[k]; var o: V_;`,
      'let c = vec2f(f32(vi & 1u), f32(vi >> 1u));',
      'let q = p.xy + (c * 2.0 - 1.0) * p.z / u_.tgt_.xy * p.w;',
      pc ? 'o.pc = vec2f(c.x, 1.0 - c.y);' : '',
      `o.pos = vec4f(q.x, ${opt.screen ? 'q.y' : '-q.y'}, 0.5 * p.w, p.w);`,
      ...vary.map((g, i) => `o.v_${g.n} = pts_[k + ${i + 1}u]${['.x', '.xy', '.xyz', ''][size(g.t) - 1]};`),
      'return o; }',
    ].join('\n'),
  };
  const ids = V.builtin.has('gl_VertexID') || opt.points,
    iid = V.builtin.has('gl_InstanceID') || opt.points;
  const ve = [
    link,
    `@vertex fn vs_(${[
      ...attrs.map((a) => `@location(${a.location}) a_${a.name}: ${W[a.type]}`),
      ...(ids ? ['@builtin(vertex_index) vi: u32'] : []),
      ...(iid ? ['@builtin(instance_index) ii: u32'] : []),
    ].join(', ')}) -> V_ {`,
    ...attrs.map((a) => `${nm(a.name)} = a_${a.name};`),
    V.builtin.has('gl_VertexID') ? `gl_VertexID = i32(${opt.points ? 'ii' : 'vi'});` : '',
    !opt.points && V.builtin.has('gl_InstanceID') ? 'gl_InstanceID = i32(ii);' : '',
    'main_();',
    'var o: V_; var p = gl_Position;',
    ...(opt.points
      ? [
          'let c = vec2f(f32(vi & 1u), f32(vi >> 1u));',
          'p = vec4f(p.xy + (c * 2.0 - 1.0) * gl_PointSize / u_.tgt_.xy * p.w, p.zw);',
          pc ? 'o.pc = vec2f(c.x, 1.0 - c.y);' : '',
        ]
      : []),
    `o.pos = vec4f(p.x, ${opt.screen ? 'p.y' : '-p.y'}, (p.z + p.w) * 0.5, p.w);`,
    ...vary.map((g) => `o.v_${g.n} = ${nm(g.n)};`),
    'return o; }',
  ];
  for (const o of outs) F.used.add(o.n);
  const depth = F.builtin.has('gl_FragDepth') && !opt.noDepth;
  const fe = [
    link,
    `struct F_ { ${outs.map((o) => `@location(${o.loc}) o${o.loc}: vec4f,`).join(' ')} ${depth ? '@builtin(frag_depth) d: f32,' : ''} }`,
    `@fragment fn fs_(i: V_${F.builtin.has('gl_FrontFacing') ? ', @builtin(front_facing) ff: bool' : ''}) -> F_ {`,
    ...vary.map((g) => `${nm(g.n)} = i.v_${g.n};`),
    F.builtin.has('gl_FragCoord')
      ? `gl_FragCoord = ${opt.screen ? 'vec4f(i.pos.x, u_.tgt_.y - i.pos.y, i.pos.zw)' : 'i.pos'};`
      : '',
    F.builtin.has('gl_FrontFacing') ? `gl_FrontFacing = ff;` : '',
    pc ? 'gl_PointCoord = i.pc;' : '',
    'main_();',
    `return F_(${[...outs.map((o) => nm(o.n)), ...(depth ? ['gl_FragDepth'] : [])].join(', ')}); }`,
  ];
  return {
    vertex: [...common, ...decl(V), ...ve].join('\n'),
    fragment: [...common, ...decl(F), ...fe].join('\n'),
    uniforms: [...uni.values()],
    uniformSize: Math.ceil(off / 16) * 16,
    textures,
    attrs,
    outs: outs.length,
    gather,
  };
}
export { preprocess, parse };
