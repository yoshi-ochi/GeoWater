import { defineConfig } from 'vite';
import fs from 'node:fs';

// 描けない端末で見せる静止画を、読み込むスクリプトの隣へ置く
const posters = (to) => ({
  name: 'geowater-posters',
  apply: 'build',
  closeBundle() {
    fs.cpSync('src/posters', to, { recursive: true });
  },
});
// 著作権表示は圧縮で消えるので、書き出した後に先頭へ付ける。「/*!」は、利用者が再圧縮しても残る印
const notice = (three) => ({
  name: 'geowater-notice',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const own = fs.readFileSync('LICENSE', 'utf8').replace(/\r\n/g, '\n').trim().split('\n').slice(2),
      others = fs.readFileSync('THIRD_PARTY_NOTICES.md', 'utf8').match(/^Copyright .*$/gm),
      lines = [
        '@license MIT',
        `GeoWater: ${own[0]}`,
        ...(three ? [`three.js: ${others.find((l) => /three\.js/.test(l))}`] : []),
        `PCG3D hash: ${others.find((l) => /Jarzynski/.test(l))}`,
        ...own.slice(1),
      ];
    for (const c of Object.values(bundle))
      if (c.type === 'chunk') c.code = `/*!\n${lines.map((l) => (' * ' + l).trimEnd()).join('\n')}\n */\n${c.code}`;
  },
});
export default defineConfig(({ mode, command }) => {
  if (command === 'serve' || mode === 'site')
    return {
      root: 'preview',
      base: './',
      plugins: [posters('dist/site/assets/posters'), notice(true)],
      build: { outDir: '../dist/site', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
      server: { hmr: false, fs: { allow: ['..'] } },
    };
  const sa = mode === 'standalone';
  return {
    plugins: sa ? [notice(true)] : [posters('dist/posters'), notice(false)],
    build: {
      outDir: 'dist',
      emptyOutDir: !sa,
      lib: { entry: 'src/index.js', formats: ['es'], fileName: () => (sa ? 'geowater.standalone.js' : 'geowater.js') },
      rollupOptions: { external: sa ? [] : ['three'] },
      chunkSizeWarningLimit: 1200,
    },
  };
});
