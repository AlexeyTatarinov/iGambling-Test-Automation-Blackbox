import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The web app lives in web/ and is built into ui/dist, which the Express server serves.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../ui/dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8090', '/files': 'http://127.0.0.1:8090' },
  },
});
