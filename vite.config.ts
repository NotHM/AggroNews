import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      'kokoro-js': fileURLToPath(new URL('./node_modules/kokoro-js/dist/kokoro.web.js', import.meta.url)),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/trystero') ||
            id.includes('node_modules/@trystero-p2p') ||
            id.includes('node_modules/@noble/')
          ) {
            return 'p2p';
          }
          return undefined;
        },
      },
    },
  },
});
