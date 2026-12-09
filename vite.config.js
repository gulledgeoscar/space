import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Relative base so the build works from any GitHub Pages sub-path
// (https://<user>.github.io/<repo>/) without hardcoding the repo name.
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      // MERIDIAN at the root, the LIMITLESS sandbox at /sandbox/, and the Valley Yards client map at /yards/.
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        sandbox: resolve(import.meta.dirname, 'sandbox/index.html'),
        yards: resolve(import.meta.dirname, 'yards/index.html'),
      },
      output: {
        manualChunks: { three: ['three'] },
      },
    },
  },
  server: { host: true },
});
