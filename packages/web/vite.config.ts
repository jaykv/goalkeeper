import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom', '@tanstack/react-query'] },
  build: { outDir: resolve(root, '../../dist'), emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: 5300,
    strictPort: true,
    fs: { allow: [resolve(root, '../..')] },
    proxy: { '/in': { target: `http://127.0.0.1:${process.env.GOALKEEPER_PORT ?? 4300}`, changeOrigin: true }, '/api': { target: `http://127.0.0.1:${process.env.GOALKEEPER_PORT ?? 4300}`, changeOrigin: true } },
  },
});
