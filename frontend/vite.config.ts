import { cp, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const require = createRequire(import.meta.url);
const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm'] as const;

function pdfjsAssetMimeType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case '.wasm':
      return 'application/wasm';
    case '.js':
    case '.mjs':
      return 'application/javascript; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

function pdfjsStaticAssetsPlugin(): Plugin {
  const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
  let outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'dist');

  function attachMiddleware(middlewares: { use(fn: (req: { url?: string }, res: { statusCode: number; setHeader(name: string, value: string): void; end(body: Buffer): void }, next: () => void) => void): void }) {
    middlewares.use((req, res, next) => {
      const pathname = (req.url ?? '').split('?', 1)[0] ?? '';
      if (!pathname.startsWith('/pdfjs/')) {
        next();
        return;
      }
      const relative = pathname.slice('/pdfjs/'.length);
      const segments = relative.split('/').filter(Boolean);
      const top = segments[0];
      if (!top || !PDFJS_ASSET_DIRS.includes(top as (typeof PDFJS_ASSET_DIRS)[number])) {
        next();
        return;
      }
      const rootDir = path.resolve(pdfjsRoot, top);
      const target = path.resolve(pdfjsRoot, ...segments);
      if (target !== rootDir && !target.startsWith(`${rootDir}${path.sep}`)) {
        res.statusCode = 403;
        res.end(Buffer.alloc(0));
        return;
      }
      void stat(target)
        .then((info) => (info.isFile() ? readFile(target) : null))
        .then((content) => {
          if (content === null) {
            next();
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', pdfjsAssetMimeType(target));
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.end(content);
        })
        .catch(() => next());
    });
  }

  return {
    name: 'manao-pdfjs-static-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
    async writeBundle() {
      await Promise.all(
        PDFJS_ASSET_DIRS.map((dir) =>
          cp(path.join(pdfjsRoot, dir), path.join(outDir, 'pdfjs', dir), { recursive: true }),
        ),
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const mockMode = mode === 'mock';
  // 6A/6B: proxy API (HTTP + same-origin WebSocket) to the local backend entry on 18080.
  const backendProxy = {
    '/api': {
      target: 'http://127.0.0.1:18080',
      changeOrigin: false,
      ws: true,
    },
  };
  return {
    server: {
      proxy: backendProxy,
    },
    plugins: [react(), tailwindcss(), pdfjsStaticAssetsPlugin()],
    publicDir: mockMode ? 'public-mock' : 'public',
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    build: {
      target: 'es2022',
      sourcemap: true,
      rollupOptions: {
        input: mockMode
          ? {
              app: fileURLToPath(new URL('./index.html', import.meta.url)),
              stage0: fileURLToPath(new URL('./stage0.html', import.meta.url)),
            }
          : fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  };
});
