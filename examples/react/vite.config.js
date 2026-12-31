import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
// リポジトリ内で試すための設定。自分のアプリでは npm の geowater をそのまま読み込めばよい
export default defineConfig({
  root: at('.'),
  base: './',
  resolve: { alias: { geowater: at('../../src/index.js') } },
  build: { outDir: at('../../dist/react'), emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { port: 5189, strictPort: true, hmr: false, fs: { allow: [at('../..')] } },
});
