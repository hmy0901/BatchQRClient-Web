import { defineConfig } from 'vite';

export default defineConfig({
  base: '/BatchQRClient-Web/',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2020'
  },
  server: {
    port: 5173,
    host: true
  }
});
