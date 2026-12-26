import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { publishPipelinePlugin } from './server/publishPipelinePlugin';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), publishPipelinePlugin()],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
});
