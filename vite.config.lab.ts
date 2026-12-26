import { copyFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Serves lab.html at "/" in dev mode and also mirrors dist/lab/lab.html -> dist/lab/index.html
 * after build so static previews work cleanly at both "/" and "/lab.html".
 */
function labEntryPlugin(): Plugin {
  return {
    name: 'halide-lab-entry',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/' || req.url?.startsWith('/?')) {
          const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
          req.url = `/lab.html${query}`;
        }
        next();
      });
    },
    closeBundle() {
      const builtLab = resolve(__dirname, 'dist/lab/lab.html');
      const builtIndex = resolve(__dirname, 'dist/lab/index.html');
      if (existsSync(builtLab)) {
        copyFileSync(builtLab, builtIndex);
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [labEntryPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist/lab',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: resolve(__dirname, 'lab.html'),
    },
  },
});
