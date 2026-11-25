import { cpSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** Copies Blockly's cursor and sprite images into public/ so they are served from our own origin. */
function blocklyMedia(): Plugin {
  return {
    name: 'fabric-blockly-media',
    buildStart() {
      const source = join(dirname(require.resolve('blockly')), 'media');
      const target = join(here, 'public', 'blockly-media');
      if (!existsSync(join(target, 'sprites.png'))) cpSync(source, target, { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), blocklyMedia()],
  server: {
    port: 5173,
    // Keep the browser's Host header so the API's same-origin check sees localhost:5173.
    // (Vite's string shorthand would rewrite it to localhost:3000 and every login would get 403.)
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: (id: string) => (id.includes('node_modules/blockly') ? 'blockly' : undefined),
      },
    },
  },
});
