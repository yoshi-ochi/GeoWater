import { defineConfig } from 'vite';
export default defineConfig(({ mode, command }) => {
  if (command === 'serve' || mode === 'site')
    return {
      root: 'preview',
      base: './',
      build: { outDir: '../dist/site', emptyOutDir: true, chunkSizeWarningLimit: 900 },
      server: { hmr: false, fs: { allow: ['..'] } },
    };
  const sa = mode === 'standalone';
  return {
    build: {
      outDir: 'dist',
      emptyOutDir: !sa,
      lib: { entry: 'src/index.js', formats: ['es'], fileName: () => (sa ? 'geowater.standalone.js' : 'geowater.js') },
      rollupOptions: { external: sa ? [] : ['three'] },
      chunkSizeWarningLimit: 900,
    },
  };
});
