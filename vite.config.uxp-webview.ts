import { copyFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Renames dist/uxp-plugin/webview/webview.html -> index.html so the UXP panel's
 * <webview src="webview/index.html"> loads cleanly offline with relative assets.
 */
function renameWebViewIndexPlugin(): Plugin {
  return {
    name: 'halide-uxp-webview-index',
    closeBundle() {
      const srcHtml = resolve(__dirname, 'dist/uxp-plugin/webview/webview.html');
      const dstHtml = resolve(__dirname, 'dist/uxp-plugin/webview/index.html');
      if (existsSync(srcHtml)) {
        copyFileSync(srcHtml, dstHtml);
        unlinkSync(srcHtml);
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [renameWebViewIndexPlugin()],
  build: {
    outDir: 'dist/uxp-plugin/webview',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: resolve(__dirname, 'webview.html'),
    },
  },
});
