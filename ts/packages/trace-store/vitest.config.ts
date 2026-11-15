import {defineConfig} from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@agent/spec': path.resolve(__dirname, '../spec/src/index.ts'),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Snapshot files live next to the test file.
    snapshotOptions: {
      snapshotFormat: {escapeString: false},
    },
  },
});
