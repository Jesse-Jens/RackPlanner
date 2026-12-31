import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Serves the page for customers at every address, the way the customer listener of the server does. */
const customerPage: Plugin = {
  name: 'customer-page',
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      if (request.headers.accept?.includes('text/html')) request.url = '/customer.html';
      next();
    });
  },
};

/** `vite` serves the application for staff, `vite --mode customer` the one for customers. */
export default defineConfig(({ mode }) => {
  const customer = mode === 'customer';
  const webPort = Number(process.env.WEB_PORT ?? 5173) + (customer ? 1 : 0);
  const apiPort = customer ? (process.env.CUSTOMER_PORT ?? '3001') : (process.env.PORT ?? '3000');
  return {
    plugins: [react(), ...(customer ? [customerPage] : [])],
    // Two development servers must not write the same cache.
    ...(customer && { cacheDir: 'node_modules/.vite-customer' }),
    server: {
      host: '127.0.0.1',
      port: webPort,
      strictPort: true,
      // The object form keeps the Host header, which the server compares with the Origin of a change.
      proxy: { '/api': { target: `http://127.0.0.1:${apiPort}` } },
    },
    build: {
      rolldownOptions: {
        input: ['index.html', 'customer.html'],
        // The 3D library changes far less often than the application, so browsers can keep it longer.
        output: {
          codeSplitting: { groups: [{ name: 'three', test: /node_modules.+(three|camera-controls)/ }] },
        },
      },
      // The content security policy forbids data: scripts and fonts, so everything stays a file.
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 1200,
    },
  };
});
