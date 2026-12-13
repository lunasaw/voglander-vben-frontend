import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';

import { fingerprint } from './page-suite.mjs';

// The app also has a different standalone Playwright. Resolve from the test
// entry point that supplies chromium, never from the application's CLI.
const runner = createRequire(import.meta.resolve('@playwright/test'));
const renderFlags = new Set([
  '--disable-features=PaintHolding',
  '--disable-gpu',
  '--disable-gpu-compositing',
  '--disable-partial-raster',
  '--disable-raster-dynamic-scale',
  '--disable-skia-runtime-opts',
  '--disable-threaded-animation',
  '--disable-threaded-scrolling',
  '--force-color-profile=srgb',
  '--num-raster-threads=1',
  '--run-all-compositor-stages-before-draw',
]);

export function checkRendering(options, shared) {
  const flags = options.args.filter((arg) => renderFlags.has(arg));
  const keys = new Set([...renderFlags].map((arg) => arg.split('=')[0]));
  const conflicts = options.args.some(
    (arg) => keys.has(arg.split('=')[0]) && !renderFlags.has(arg),
  );
  assert.ok(
    options.channel === 'chrome' &&
      options.headless !== false &&
      !conflicts &&
      flags.length === renderFlags.size &&
      new Set(flags).size === renderFlags.size,
    'Review the Chrome rendering configuration',
  );
  assert.ok(
    typeof shared.language === 'string' &&
      /^[a-z]{2}(-[A-Z]{2})?$/.test(shared.language) &&
      (shared.timezone === 'UTC' ||
        Intl.supportedValuesOf('timeZone').includes(shared.timezone)) &&
      typeof shared.now === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(shared.now) &&
      Number.isFinite(Date.parse(shared.now)),
    'Invalid page locale, timezone or clock',
  );
  return flags;
}

export function renderingInfo(browser, options, shared) {
  const args = checkRendering(options, shared);
  const version = browser.version();
  const playwrightVersion = runner('playwright/package.json').version;
  assert.ok(
    typeof version === 'string' &&
      typeof playwrightVersion === 'string' &&
      /^\d+(?:\.\d+){1,3}$/.test(version) &&
      /^\d+\.\d+\.\d+$/.test(playwrightVersion),
    'Unrecognized browser or runner version',
  );
  const info = {
    version,
    playwrightVersion,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    channel: options.channel,
    args,
    theme: 'light',
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    language: shared.language,
    timezone: shared.timezone,
    now: shared.now,
  };
  return { ...info, sha256: fingerprint(info) };
}

export async function bounded(task, ms, message) {
  let timer;
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function closeBrowser(browser) {
  if (browser?.isConnected())
    await bounded(browser.close(), 60_000, 'Browser shutdown timed out');
}

// Retry only before a business case has started. Playwright owns the launch
// timeout and subprocess cleanup. The first renderer needs its own watchdog.
export async function warmBrowser(
  chromium,
  options,
  onFailure,
  cancelled = () => false,
  warmupMs = 30_000,
) {
  for (let attempt = 1; ; attempt++) {
    let browser;
    let phase = 'launch';
    assert.ok(!cancelled(), 'Browser startup interrupted');
    try {
      browser = await chromium.launch({ ...options, timeout: 30_000 });
      phase = 'warmup';
      const warm = async () => {
        const page = await browser.newPage({
          offline: true,
          serviceWorkers: 'block',
        });
        assert.ok(
          await page.evaluate(() =>
            Boolean(document.createElement('canvas').getContext('2d')),
          ),
        );
        return page;
      };
      const diffPage = await bounded(warm(), warmupMs, 'Renderer timed out');
      assert.ok(!cancelled(), 'Browser startup interrupted');
      return { browser, diffPage };
    } catch (error) {
      const reason = /timeout|timed out/i.test(error.message)
        ? 'timeout'
        : 'failed';
      try {
        onFailure({ attempt, phase, reason });
      } finally {
        await closeBrowser(browser);
      }
      if (attempt === 2 || cancelled())
        throw new Error(`Browser startup failed at ${phase}`, { cause: error });
    }
  }
}
