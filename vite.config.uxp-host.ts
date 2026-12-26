import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Copies uxp-template/* (manifest.json, index.html, icons/) into dist/uxp-plugin/
 * without wiping dist/uxp-plugin/webview/.
 */
function copyUxpTemplatePlugin(): Plugin {
  return {
    name: 'halide-copy-uxp-template',
    closeBundle() {
      const templateDir = resolve(__dirname, 'uxp-template');
      const outDir = resolve(__dirname, 'dist/uxp-plugin');
      if (!existsSync(templateDir)) {
        return;
      }
      mkdirSync(outDir, { recursive: true });
      cpSync(templateDir, outDir, { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [copyUxpTemplatePlugin()],
  build: {
    outDir: 'dist/uxp-plugin',
    emptyOutDir: false,
    target: 'es2020',
    minify: false,
    sourcemap: false,
    lib: {
      entry: resolve(__dirname, 'src/uxp-host/index.ts'),
      formats: ['cjs'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      external: ['photoshop', 'uxp'],
      output: {
        exports: 'auto',
      },
    },
  },
});
