import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const root = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const env = loadEnv(mode, root, '');
  const defaultGeminiKey = (env.VITE_GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim();
  return {
    plugins: [react()],
    define: { __MATHTWIN_DEFAULT_GEMINI_KEY__: JSON.stringify(defaultGeminiKey) },
    resolve: { alias: Object.fromEntries(['core', 'reader', 'reader-gemini', 'reader-llamacpp-shared', 'reader-figure', 'reader-ocr-shared', 'work'].map((name) =>
      [`@mathtwin/${name}`, new URL(`../../packages/${name}/src/index.ts`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')])) },
    build: { target: 'es2022' },
    worker: { format: 'es' },
  };
});
