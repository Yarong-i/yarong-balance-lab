import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * Ships THIRD_PARTY_NOTICES.md with the site, byte for byte (dist/THIRD_PARTY_NOTICES.md), and stops the build
 * if a package that puts code into the bundle is missing from the file's package table, so the notices
 * cannot silently fall behind a dependency update. Packages listed but no longer bundled only warn.
 */
function thirdPartyNotices(): Plugin {
  return {
    name: 'third-party-notices',
    apply: 'build',
    generateBundle(_options, bundle) {
      const source = readFileSync(new URL('./THIRD_PARTY_NOTICES.md', import.meta.url));
      const listed = new Set([...source.toString('utf8').matchAll(/^\| (\S+) \| [^|]+ \| [^|]+ \| https?:\/\/\S+ \|$/gm)].map((m) => m[1]!));
      const bundled = new Set<string>();
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue;
        for (const [id, info] of Object.entries(out.modules)) {
          if (!info.renderedLength) continue;
          const parts = id.split(/[\\/]node_modules[\\/]/);
          if (parts.length < 2) continue;
          const [first, second] = parts[parts.length - 1]!.split(/[\\/]/);
          bundled.add(first!.startsWith('@') ? `${first}/${second}` : first!);
        }
      }
      const missing = [...bundled].filter((n) => !listed.has(n)).sort();
      if (missing.length) this.error(`THIRD_PARTY_NOTICES.md does not list bundled package(s): ${missing.join(', ')}`);
      const unused = [...listed].filter((n) => !bundled.has(n)).sort();
      if (unused.length) this.warn(`THIRD_PARTY_NOTICES.md lists package(s) not in the bundle: ${unused.join(', ')}`);
      this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.md', source });
    },
  };
}

// base './' keeps asset URLs relative so the build can later be served from a
// GitHub Pages sub-path (https://<user>.github.io/yarong-balance-lab/) unchanged.
export default defineConfig({
  base: './',
  plugins: [react(), thirdPartyNotices()],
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
