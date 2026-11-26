import { defineConfig } from 'vite';

// One file for node: dist/cli.js. The SDK, zod and playwright-core stay as dependencies.
// The few constants it takes from pageink-core (the name and the brief's fixed text) are bundled in.
export default defineConfig({
  build: {
    ssr: 'src/cli.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      output: { entryFileNames: 'cli.js', banner: '#!/usr/bin/env node' },
    },
  },
  ssr: {
    noExternal: ['pageink-core'],
  },
});
