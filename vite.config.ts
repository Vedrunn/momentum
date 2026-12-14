import { defineConfig } from 'vite';

export default defineConfig({
  // relative asset paths so the build runs from any folder (itch.io, Newgrounds, Game Jolt, a sub-path of your own site...)
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  server: { host: '127.0.0.1', port: 5173 },
});
