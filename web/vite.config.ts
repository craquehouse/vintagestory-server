import { readFileSync } from 'fs';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as {
  version: string;
};

const SRC_DIR = path.resolve(import.meta.dirname, 'src');
const CODE_VIEW_DIR = path.join(SRC_DIR, 'components', 'code-view');

/**
 * Whether a module may join the `shared` chunk: the app's own code and the icons.
 *
 * A group also takes what its modules import, so the code views are left out: they would
 * bring CodeMirror into a chunk every page loads. Libraries keep their own chunks.
 */
function isSharedCandidate(id: string): boolean {
  const file = path.normalize(id);
  return (
    (file.startsWith(SRC_DIR + path.sep) && !file.startsWith(CODE_VIEW_DIR + path.sep)) ||
    /node_modules[\\/]lucide-react[\\/]/.test(file)
  );
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The manager version shown in the UI (Epic 15 ADR-1); src/lib/version.ts exposes it
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              // Packages every page needs: they change less often than the app, so their
              // chunk stays cached across most releases. `$initial` keeps out packages that
              // only a lazy page uses (Recharts, CodeMirror, xterm).
              name: 'vendor',
              test: /node_modules[\\/]/,
              tags: ['$initial'],
              priority: 3,
            },
            {
              // The app's own startup code, claimed here so `shared` below cannot take it and
              // make the first load download that whole chunk
              name: 'app',
              tags: ['$initial'],
              priority: 2,
            },
            {
              // Icons and small modules of two or more lazy chunks: one file instead of a
              // dozen below 1 kB
              name: 'shared',
              test: isSharedCandidate,
              minShareCount: 2,
              maxModuleSize: 8 * 1024,
              priority: 1,
            },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
});
