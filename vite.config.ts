import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: '/study-flow-prime/',

  plugins: [
    react(),
    tailwindcss(),

    {
      name: 'copy-unbundled-src-assets',
      apply: 'build',

      closeBundle() {
        const srcAssets = path.resolve(projectDir, 'src/assets');
        const distAssets = path.resolve(projectDir, 'dist/src/assets');

        if (fs.existsSync(srcAssets)) {
          fs.cpSync(srcAssets, distAssets, {
            recursive: true,
            force: true
          });
        }
      }
    }
  ],

  resolve: {
    alias: {
      '@': path.resolve(projectDir, '.')
    }
  }
});
