import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf-8')
) as { version: string };

function inkfolioSwPrecachePlugin(): Plugin {
  let outDir = resolve(import.meta.dirname, 'dist');
  let precacheUrls: string[] = [];

  return {
    name: 'inkfolio-sw-precache',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      const assets = new Set<string>();
      const visitedChunks = new Set<string>();

      const collectStaticImports = (fileName: string) => {
        if (visitedChunks.has(fileName)) return;
        const item = bundle[fileName];
        if (!item || item.type !== 'chunk') return;
        visitedChunks.add(fileName);
        assets.add(`./${item.fileName.replace(/^\/+/, '')}`);
        for (const imported of item.imports) {
          collectStaticImports(imported);
        }
      };

      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && (item.isEntry || item.name === 'OnboardingTour')) {
          collectStaticImports(item.fileName);
        } else if (
          item.type === 'asset' &&
          (item.fileName.endsWith('.css') || item.fileName.endsWith('.woff2'))
        ) {
          assets.add(`./${item.fileName.replace(/^\/+/, '')}`);
        }
      }

      precacheUrls = Array.from(assets).sort();
    },
    closeBundle() {
      const swPath = resolve(outDir, 'sw.js');
      if (!existsSync(swPath)) return;
      const digest = createHash('sha256')
        .update(pkg.version)
        .update(precacheUrls.join('\n'));
      for (const rel of [
        'index.html',
        'app/index.html',
        'manifest.webmanifest',
        'icon.svg',
        'icon.png',
        'icon-192.png',
      ]) {
        const p = resolve(outDir, rel);
        if (existsSync(p)) {
          digest.update(readFileSync(p));
        }
      }
      const hash = digest.digest('hex').slice(0, 10);
      const source = readFileSync(swPath, 'utf-8');
      const injectedList = precacheUrls.map((u) => JSON.stringify(u)).join(',\n  ');
      const updated = source
        .replace(
          "/* __INKFOLIO_CACHE_NAME__ */ 'inkfolio-static-v6'",
          `'inkfolio-static-${hash}'`
        )
        .replace('/* __INKFOLIO_PRECACHE_ASSETS__ */', injectedList);
      writeFileSync(swPath, updated, 'utf-8');
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [react(), tailwindcss(), inkfolioSwPrecachePlugin()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    // @pdf-lib/fontkit (+ tiny shared wrapper) is ~754 kB of OpenType shaping tables lazy-loaded only when exporting PDFs with text blocks
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'app/index.html'),
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/katex/') || id.includes('\\katex\\')) return 'vendor-katex';
          if (id.includes('/@pdf-lib/fontkit/') || id.includes('\\@pdf-lib\\fontkit\\')) {
            return 'vendor-fontkit';
          }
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
