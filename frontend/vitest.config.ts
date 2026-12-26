import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    'import.meta.env.VITE_ENABLE_EXPERIMENTAL_TERMINAL': JSON.stringify('true'),
    'import.meta.env.VITE_ENABLE_AI': JSON.stringify('true'),
  },
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: './vitest-environment-jsdom-node-abort.ts',
    environmentOptions: {
      jsdom: {
        url: 'http://localhost/',
      },
    },
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    exclude: [...configDefaults.exclude, 'scripts/**', 'tests/e2e/**', 'tests/tools/**', 'tests/ui/**', 'tests/visual/**', 'test-results/**'],
  },
});
