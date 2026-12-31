// シェーダー(`/* glsl */` の付いた文字列)の整形。長い行を文ごとに分ける。空白以外は変えない
// 使い方: node tools/fmt-glsl.mjs [--check] [ファイル…]
import fs from 'fs';
const MAX = 130,
  check = process.argv.includes('--check');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const files = args.length ? args : fs.readdirSync('src/shaders').map((f) => 'src/shaders/' + f);

// 文字列を、改行・コメント・前処理行・${} を1つのまとまりとして切り出す
function lex(s) {
  const t = [];
  for (let i = 0; i < s.length;) {
    const c = s[i],
      rest = s.slice(i);
    let m;
    if (c === '\n') (t.push({ k: 'nl', v: c }), i++);
    else if (/\s/.test(c)) (t.push({ k: 'sp', v: ' ' }), i++);
    else if ((m = /^#(?:[^\n\\]|\\[\s\S])*/.exec(rest)) && /(^|\n)[ \t]*$/.test(s.slice(0, i)))
      (t.push({ k: 'pp', v: m[0].trimEnd() }), (i += m[0].length));
    else if ((m = /^\/\/[^\n]*/.exec(rest))) (t.push({ k: 'lc', v: m[0].trimEnd() }), (i += m[0].length));
    else if ((m = /^\/\*[\s\S]*?\*\//.exec(rest))) (t.push({ k: 'bc', v: m[0] }), (i += m[0].length));
    else if (rest.startsWith('${')) {
      let d = 0,
        j = i + 1;
      do {
        if (s[j] === '{') d++;
        if (s[j] === '}') d--;
        j++;
      } while (d);
      (t.push({ k: 'w', v: s.slice(i, j) }), (i = j));
    } else if ((m = /^[A-Za-z0-9_.]+/.exec(rest))) (t.push({ k: 'w', v: m[0] }), (i += m[0].length));
    else (t.push({ k: 'p', v: c }), i++);
  }
  return t;
}

// 長い文を、浅いかっこの「, 」や演算子の後で折る
function wrap(text, ind) {
  const out = [];
  let cur = ind + text,
    first = true;
  const pad = ind + '    ';
  while (cur.length > MAX) {
    let d = 0,
      best = -1,
      score = 1e9,
      cm = false;
    const base = first ? ind.length : pad.length;
    for (let i = base; i < cur.length && i < MAX; i++) {
      const c = cur[i];
      if (cur.startsWith('/*', i)) cm = true;
      if (cur.startsWith('*/', i)) cm = false;
      if (cm || cur.startsWith('${', i)) {
        if (!cm) {
          i = cur.indexOf('}', i);
          if (i < 0) break;
        }
        continue;
      }
      if ('([{'.includes(c)) d++;
      if (')]}'.includes(c)) d--;
      const brk =
        c === ' ' &&
        i > base + 20 &&
        (cur[i - 1] === ',' ||
          cur[i - 1] === ';' ||
          /[-+*/?:=|&] $/.test(cur.slice(i - 1, i + 1)) ||
          (cur[i - 1] === ')' && /^if|^else/.test(cur.slice(base))));
      if (brk) {
        const v = d * 30 + (MAX - i) * 0.6;
        if (v < score) {
          score = v;
          best = i;
        }
      }
    }
    if (best < 0) break;
    out.push(cur.slice(0, best));
    cur = pad + cur.slice(best + 1);
    first = false;
  }
  return [...out, cur];
}

export function format(src, startInd = '') {
  const t = lex(src),
    out = [];
  let d0 = 0,
    low = 0,
    p0 = 0,
    lowP = 0; // 途中から始まる断片は、足りない「{」のぶん字下げしておく
  for (const { k, v } of t)
    if (k === 'p') {
      if (v === '{') d0++;
      if (v === '}') low = Math.min(low, --d0);
      if (v === '(' || v === '[') p0++;
      if (v === ')' || v === ']') lowP = Math.min(lowP, --p0);
    }
  let depth = -low,
    par = -lowP,
    cur = '',
    fresh = true,
    multi = 0,
    blank = 0,
    lineStart = 0;
  const ind = () => startInd + '  '.repeat(Math.max(0, depth));
  const flush = () => {
    const s = cur.trim();
    cur = '';
    if (s) {
      out.push(...wrap(s, ind()));
      multi++;
    }
  };
  for (let i = 0; i < t.length; i++) {
    const { k, v } = t[i];
    if (k !== 'nl' && k !== 'sp') blank = 0;
    if (k === 'nl') {
      if (cur.trim()) cur = cur.trimEnd() + ' ';
      else if (++blank === 2 && out.length && out.at(-1) !== '') out.push('');
      multi = 0;
      lineStart = out.length;
    } else if (k === 'sp') {
      if (cur && !cur.endsWith(' ')) cur += ' ';
    } else if (k === 'pp') {
      flush();
      out.push(...v.split('\n'));
    } else if (k === 'lc') {
      const mid = cur.trim() !== '';
      if (mid) {
        out.push(...wrap(cur.trim(), ind()));
        out[out.length - 1] += ' ' + v;
        cur = '';
      } else if (multi === 1 && out.at(-1).length + v.length < MAX) out[out.length - 1] += ' ' + v;
      else if (multi >= 1) out.splice(lineStart, 0, (/^ */.exec(out[lineStart] || '') || [''])[0] + v);
      else out.push(ind() + v);
    } else if (k === 'bc') {
      if (!cur.trim() && multi >= 1 && t[i + 1]?.k === 'nl') out[out.length - 1] += ' ' + v;
      else cur += v;
    } else if (v === '(' || v === '[') {
      par++;
      cur += v;
    } else if (v === ')' || v === ']') {
      par--;
      cur += v;
    } else if (v === ';' && par === 0) {
      cur = cur.trimEnd() + ';';
      flush();
    } else if (v === '{' && par === 0) {
      let j = i + 1,
        d = 1,
        body = ''; // 短い中身は1行のまま
      for (; j < t.length && d; j++) {
        if (t[j].v === '{') d++;
        if (t[j].v === '}') d--;
        if (d) {
          if (t[j].k === 'nl' || t[j].k === 'lc' || t[j].k === 'pp') {
            body = null;
            break;
          }
          body += t[j].v;
        }
      }
      if (
        body !== null &&
        !d &&
        !body.includes('{') &&
        (body.match(/;/g) || []).length <= 1 &&
        (ind() + cur.trimStart() + body).length < 110
      ) {
        cur = cur.trimEnd() + ' { ' + body.trim() + ' }';
        i = j - 1;
        after();
      } else {
        cur = cur.trimEnd() + ' {';
        flush();
        depth++;
      }
    } else if (v === '}' && par === 0) {
      flush();
      depth--;
      cur = '}';
      after();
    } else {
      cur += v;
      if (v === 'CULL' && par === 0) flush(); // 「;」なしで文が終わるマクロ
    }
    function after() {
      // } の後ろに続くもの(else, ;, 変数名)は同じ行に残す
      let j = i + 1;
      while (t[j] && (t[j].k === 'sp' || t[j].k === 'nl')) j++;
      if (t[j]?.v === 'else') {
        cur += ' ';
        while (t[i + 1].k === 'sp' || t[i + 1].k === 'nl') i++;
      } else if (t[j]?.v !== ';' && !/struct/.test(cur)) flush();
    }
  }
  flush();
  return out.join('\n');
}

const squash = (s) => s.replace(/\\\n/g, '').replace(/\s+/g, '');
const code = (s) => squash(s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''));
let bad = 0;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  let out = '',
    i = 0;
  for (;;) {
    const j = src.indexOf('/* glsl */', i);
    if (j < 0) {
      out += src.slice(i);
      break;
    }
    const a = src.indexOf('`', j) + 1;
    let b = a;
    while (src[b] !== '`') {
      if (src.startsWith('${', b)) {
        let d = 0;
        do {
          if (src[b] === '{') d++;
          if (src[b] === '}') d--;
          b++;
        } while (d || src[b - 1] !== '}');
      } else b++;
    }
    const body = src.slice(a, b);
    let n = body;
    if (body.split('\n').some((l) => l.length > MAX)) {
      {
        n = format(body);
        for (let q = 0; q < 4; q++) {
          const m = format(n);
          if (m === n) break;
          n = m;
        }
        n = (body.startsWith('\n') || n.includes('\n') ? '\n' : '') + n.replace(/^\n+/, '') + (/\n\s*$/.test(body) ? '\n' : '');
      }
    }
    if (code(n) !== code(body)) {
      console.error(`${f}: 中身が変わるため中止`);
      process.exit(2);
    }
    out += src.slice(i, a) + n;
    i = b;
  }
  if (out !== src) {
    bad++;
    if (!check) fs.writeFileSync(f, out);
    console.log((check ? '未整形: ' : '整形: ') + f);
  }
}
if (check && bad) process.exit(1);
