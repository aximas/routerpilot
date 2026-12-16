import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // `pnpm dev:server` runs the API on 8787. Rewrite Host so the API's anti-rebinding check accepts it.
      '/api': { target: 'http://localhost:8787', changeOrigin: true },
    },
  },
});
