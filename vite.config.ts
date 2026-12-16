import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Serves & bundles pdfjs-dist CMap and standard font tables for accurate Korean/CJK PDF extraction
      {
        name: 'pdfjs-cmaps-and-fonts',
        configureServer(server) {
          const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          server.middlewares.use('/pdfjs', (req, res, next) => {
            const rawUrl = (req.url || '').split('?')[0];
            if (!rawUrl.startsWith('/cmaps/') && !rawUrl.startsWith('/standard_fonts/')) {
              next();
              return;
            }
            const rel = rawUrl.replace(/^\/+/, '');
            const fullPath = path.resolve(pdfjsRoot, rel);
            if (!fullPath.startsWith(pdfjsRoot) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
              next();
              return;
            }
            const ext = path.extname(fullPath).toLowerCase();
            res.setHeader(
              'Content-Type',
              ext === '.bcmap' || ext === '.pfb'
                ? 'application/octet-stream'
                : ext === '.ttf'
                  ? 'font/ttf'
                  : 'application/octet-stream'
            );
            fs.createReadStream(fullPath).pipe(res);
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          if (!fs.existsSync(distDir) || !fs.existsSync(pdfjsRoot)) return;
          for (const folder of ['cmaps', 'standard_fonts']) {
            const src = path.join(pdfjsRoot, folder);
            const dest = path.join(distDir, 'pdfjs', folder);
            if (fs.existsSync(src)) {
              fs.cpSync(src, dest, {recursive: true, force: true});
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
