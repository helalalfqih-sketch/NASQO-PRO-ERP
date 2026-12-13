import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import original from '../../../../playwright.config.ts';

// Environment-only execution harness. The stock tsx CLI requires an optional
// Unix IPC socket unavailable here. Run the same application with its supported
// import loader, retaining both predev guards and every original test assertion.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const port = Number(process.env.MOBILE_RUNTIME_TEST_PORT ?? 4191);
export default defineConfig({
  ...original,
  testDir: path.join(root, 'tests'),
  use: { ...original.use, screenshot: 'only-on-failure' },
  webServer: {
    ...original.webServer,
    cwd: root,
    command: `npm run check:runtime && node scripts/guard-public-backups.mjs && node --import tsx server.ts --port ${port}`,
  },
});
