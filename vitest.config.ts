import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = (pkg: string) => fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against the TypeScript sources, no build step needed.
    alias: {
      '@routerpilot/core': src('core'),
      '@routerpilot/scanner': src('scanner'),
      '@routerpilot/driver-tplink': src('driver-tplink'),
      '@routerpilot/driver-openwrt': src('driver-openwrt'),
      '@routerpilot/driver-mikrotik': src('driver-mikrotik'),
      '@routerpilot/driver-keenetic': src('driver-keenetic'),
      '@routerpilot/driver-asus': src('driver-asus'),
      '@routerpilot/driver-huawei': src('driver-huawei'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts'],
    testTimeout: 15_000,
  },
});
