import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // ORDLEK_WEB_PORT / ORDLEK_API let a second, isolated dev server (test DB) run beside the main one.
  server: { port: Number(process.env.ORDLEK_WEB_PORT ?? 5173), strictPort: true, proxy: { '/api': { target: process.env.ORDLEK_API ?? 'http://localhost:8790', xfwd: true } } },
  // The framework changes far less often than the app: its own chunk stays cached across app updates.
  build: { rolldownOptions: { output: { advancedChunks: { groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ }] } } } },
  test: { include: ['tests/unit/**/*.test.ts'], fileParallelism: false },
} as never);
