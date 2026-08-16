import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import wasm from 'vite-plugin-wasm';
import topLevelAwait from 'vite-plugin-top-level-await';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));

// Bundles the Compact-compiled contract (managed/notary) so the app can map
// raw on-chain state into the contract's ledger types in the browser.
export default defineConfig({
  root: dir,
  plugins: [react(), wasm(), topLevelAwait()],
  resolve: {
    alias: {
      '@contract': path.resolve(dir, '..', 'managed', 'notary', 'contract', 'index.js'),
    },
  },
  server: {
    fs: {
      allow: [path.resolve(dir, '..')],
    },
  },
  build: {
    outDir: path.resolve(dir, 'dist'),
    emptyOutDir: true,
    sourcemap: true,
  },
});
