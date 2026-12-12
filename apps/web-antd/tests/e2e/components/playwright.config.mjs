import { isAbsolute, join } from 'node:path';
import process from 'node:process';

import { defineConfig } from '@playwright/test';

const dir = process.env.COMPONENT_REPORT_DIR;
if (!dir || !isAbsolute(dir))
  throw new Error('An absolute COMPONENT_REPORT_DIR is required');
const executablePath = process.env.COMPONENT_CHROME_PATH;

export default defineConfig({
  testMatch: 'components.spec.mjs',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  updateSnapshots: 'none',
  snapshotPathTemplate: '{testDir}/{arg}{ext}',
  reporter: [
    ['line'],
    ['html', { open: 'never', outputFolder: join(dir, 'html') }],
    ['json', { outputFile: join(dir, 'results.json') }],
  ],
  outputDir: join(dir, 'artifacts'),
  use: {
    channel: executablePath ? undefined : 'chrome',
    launchOptions: { executablePath },
    serviceWorkers: 'block',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    colorScheme: 'light',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 5000,
  },
});
