import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const pkg = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf-8')
) as { version: string };

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'app/index.html'),
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/katex/') || id.includes('\\katex\\')) return 'vendor-katex';
          if (id.includes('/pdf-lib/') || id.includes('\\pdf-lib\\')) return 'vendor-pdflib';
          if (id.includes('/@phosphor-icons/') || id.includes('\\@phosphor-icons\\')) {
            return 'vendor-icons';
          }
          if (
            id.includes('/marked/') ||
            id.includes('\\marked\\') ||
            id.includes('/dompurify/') ||
            id.includes('\\dompurify\\')
          ) {
            return 'vendor-markdown';
          }
          if (
            id.includes('/react/') ||
            id.includes('\\react\\') ||
            id.includes('/react-dom/') ||
            id.includes('\\react-dom\\') ||
            id.includes('/zustand/') ||
            id.includes('\\zustand\\')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
});
