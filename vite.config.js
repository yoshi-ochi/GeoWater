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
export default defineConfig(({ mode, command }) => {
  if (command === 'serve' || mode === 'site')
    return {
      root: 'preview',
      base: './',
      plugins: [posters('dist/site/assets/posters')],
      build: { outDir: '../dist/site', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
      server: { hmr: false, fs: { allow: ['..'] } },
    };
  const sa = mode === 'standalone';
  return {
    plugins: sa ? [] : [posters('dist/posters')],
    build: {
      outDir: 'dist',
      emptyOutDir: !sa,
      lib: { entry: 'src/index.js', formats: ['es'], fileName: () => (sa ? 'geowater.standalone.js' : 'geowater.js') },
      rollupOptions: { external: sa ? [] : ['three'] },
      chunkSizeWarningLimit: 1200,
    },
  };
});
