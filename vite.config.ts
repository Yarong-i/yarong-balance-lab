import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// base './' keeps asset URLs relative so the build can later be served from a
// GitHub Pages sub-path (https://<user>.github.io/yarong-balance-lab/) unchanged.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: false },
  build: {
    rollupOptions: {
      output: {
        // third-party libraries in their own long-cacheable chunks
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('recharts') || id.includes('d3-') || id.includes('victory')) return 'vendor-charts';
          if (id.includes('@xyflow')) return 'vendor-flow';
          if (id.includes('react')) return 'vendor-react';
          return 'vendor';
        },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
