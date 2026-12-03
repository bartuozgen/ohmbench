import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const backend = new URL(process.env.OHMBENCH_SERVER_URL || 'http://127.0.0.1:3001');
const proxy = {target:backend.origin,changeOrigin:true,headers:{origin:backend.origin}};
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  build: { outDir: 'build', target: 'es2020' },
  server: { host: '127.0.0.1', proxy: { '/api': proxy, '/ws': { ...proxy, ws: true } } },
});
