import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiPort = process.env.PORT ?? '3000';
const webPort = Number(process.env.WEB_PORT ?? 5173);

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: webPort,
    strictPort: true,
    // The object form keeps the Host header, which the server compares with the Origin of a change.
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}` } },
  },
  build: {
    // The content security policy forbids data: scripts and fonts, so everything stays a file.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
  },
});
