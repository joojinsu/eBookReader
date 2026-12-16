import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

/**
 * Builds a single self-contained offline HTML file at dist-standalone/ebook-reader.html
 * with all JS, CSS, cover images, and PDF worker bundled inline so it can be opened
 * directly on a local computer (even via double-click / file://) without any external server.
 */
export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'inline-standalone-html',
      apply: 'build',
      closeBundle(error?: Error): void {
        if (error) return;
        const outDir = path.resolve(import.meta.dirname, 'dist-standalone');
        const indexHtmlPath = path.join(outDir, 'index.html');
        if (!fs.existsSync(indexHtmlPath)) return;

        let html = fs.readFileSync(indexHtmlPath, 'utf8');

        // Inline built stylesheets
        html = html.replace(
          /<link\s+[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*\/?>/gi,
          (match, href: string) => {
            const cleanHref = href.replace(/^\.\//, '');
            const cssPath = path.join(outDir, cleanHref);
            if (!fs.existsSync(cssPath)) return match;
            const css = fs.readFileSync(cssPath, 'utf8');
            return `<style>${css}</style>`;
          }
        );

        // Inline built module scripts
        html = html.replace(
          /<script\s+[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/gi,
          (match, src: string) => {
            const cleanSrc = src.replace(/^\.\//, '');
            const jsPath = path.join(outDir, cleanSrc);
            if (!fs.existsSync(jsPath)) return match;
            const js = fs.readFileSync(jsPath, 'utf8').replace(/<\/script/gi, '<\\/script');
            return `<script type="module">${js}</script>`;
          }
        );

        // Remove modulepreload hints that are no longer needed once inlined
        html = html.replace(/<link\s+[^>]*rel="modulepreload"[^>]*\/?>/gi, '');

        const standaloneFile = path.join(outDir, 'ebook-reader.html');
        fs.writeFileSync(standaloneFile, html, 'utf8');
        fs.rmSync(indexHtmlPath, { force: true });

        // Clean up intermediate assets directory so dist-standalone contains only ebook-reader.html
        const assetsDir = path.join(outDir, 'assets');
        if (fs.existsSync(assetsDir)) {
          fs.rmSync(assetsDir, { recursive: true, force: true });
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  build: {
    outDir: 'dist-standalone',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 12000,
    rolldownOptions: {
      output: {
        codeSplitting: false,
      },
    },
  },
});
