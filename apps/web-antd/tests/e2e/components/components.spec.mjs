import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';

import { expect, test } from '@playwright/test';

import { bindComponent, loadApifox } from '../apifox.mjs';
import { buildFixture } from './bundle.mjs';
import { createReplay, origin } from './replay.mjs';

const readJson = (name) =>
  JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="UTF-8"><link rel="stylesheet" href="/fixture.css">
<style>main { max-width: 1024px; padding: 16px; margin: auto; }</style>
</head><body><main id="app"></main><script type="module" src="/fixture.js"></script></body></html>`;
const snapshot = loadApifox();
const reproduce = process.env.COMPONENT_REPRODUCE_DEFECTS === '1';
let bundle;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  assert.equal(
    test.info().config.updateSnapshots,
    'none',
    'Review the actual PNG before adopting a baseline',
  );
  bundle = await buildFixture();
});

async function mount(page, scenario, replay, holds) {
  const errors = [];
  const assets = new Map([
    [`${origin}/`, ['document', 'text/html; charset=utf-8', html]],
    [`${origin}/fixture.css`, ['stylesheet', 'text/css', bundle.css]],
    [`${origin}/fixture.js`, ['script', 'application/javascript', bundle.js]],
  ]);
  const context = page.context();
  await context.routeWebSocket('**/*', async (socket) => {
    errors.push('Unexpected WebSocket');
    await socket.close();
  });
  await context.route('**/*', async (route) => {
    try {
      const request = route.request();
      const url = request.url();
      const method = request.method();
      const type = request.resourceType();
      const asset = assets.get(url);
      if (asset) {
        assert.equal(method, 'GET');
        assert.equal(type, asset[0]);
        await route.fulfill({ contentType: asset[1], body: asset[2] });
        return;
      }
      assert.ok(
        type === 'xhr' || type === 'fetch',
        `Unexpected ${type} ${url}`,
      );
      const body =
        request.postData() === null ? undefined : request.postDataJSON();
      const response = replay.consume({ method, url, body });
      const hold = holds.get(replay.calls.at(-1).id);
      if (hold) {
        hold.pending = true;
        await hold.promise;
      }
      await route.fulfill({
        status: response.status,
        json: response.body,
        contentType: response.contentType,
      });
    } catch (error) {
      errors.push(error.message);
      await route.abort();
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((value) => {
    window.scenario = value;
  }, scenario);
  await page.goto(origin);
  assert.deepEqual(errors, []);
  return errors;
}

function target(page, step) {
  if (step.role)
    return page.getByRole(step.role, { name: step.name, exact: true });
  if (step.selector) return page.locator(step.selector);
  if (step.text) return page.getByText(step.text, { exact: true });
  throw new Error(`Missing locator for ${step.action}`);
}

async function perform({ page, step, info, component, size, holds }) {
  const locator = () => target(page, step);
  switch (step.action) {
    case 'release': {
      assert.ok(holds.has(step.id), `No pending hold: ${step.id}`);
      await expect.poll(() => holds.get(step.id).pending).toBe(true);
      holds.get(step.id).resolve();
      return holds.delete(step.id);
    }
    case 'click': {
      return locator().click();
    }
    case 'press': {
      return page.keyboard.press(step.key);
    }
    case 'fill': {
      return locator().fill(step.value);
    }
    case 'below': {
      const reference = page.locator(step.reference);
      await expect(reference).toBeVisible();
      await expect(locator()).toBeVisible();
      const top = await locator().boundingBox();
      const above = await reference.boundingBox();
      expect(top.y).toBeGreaterThanOrEqual(above.y + above.height);
      return top.y;
    }
    case 'visible': {
      return expect(locator()).toBeVisible();
    }
    case 'hidden': {
      return expect(locator()).toBeHidden();
    }
    case 'value': {
      return expect(locator()).toHaveValue(step.value);
    }
    case 'focused': {
      return expect(locator()).toBeFocused();
    }
    case 'count': {
      return expect(locator()).toHaveCount(step.count);
    }
    case 'disabled': {
      return expect(locator()).toBeDisabled();
    }
    case 'commands': {
      return expect(
        await page.evaluate(() => JSON.parse(JSON.stringify(window.commands))),
      ).toEqual(step.expected);
    }
    case 'snapshot': {
      const name = `${step.name}-${size}.png`;
      const path = info.outputPath(name);
      await page.mouse.move(0, 0);
      const image = await page.screenshot({
        path,
        animations: 'disabled',
        caret: 'hide',
      });
      await info.attach(name, { path, contentType: 'image/png' });
      if (reproduce || process.env.COMPONENT_VISUAL !== '1') return path;
      return expect.soft(image).toMatchSnapshot([component, 'snapshots', name]);
    }
    default: {
      throw new Error(`Unknown action ${step.action}`);
    }
  }
}

for (const component of process.env.COMPONENT_IDS.split(',')) {
  assert.match(component, /^[A-Z]\w+$/);
  const suite = readJson(
    `./${component}/${reproduce ? 'known-defects' : 'scenarios'}.json`,
  );
  const contract = suite.contract
    ? bindComponent(
        snapshot,
        component,
        readJson(`./${component}/${suite.contract}`),
      )
    : null;
  for (const scenario of suite.cases) {
    for (const viewport of suite.viewports) {
      const size = `${viewport.width}x${viewport.height}`;
      test(
        [component, scenario.id, size].join(' '),
        async ({ page, browser }, info) => {
          info.annotations.push({
            type: 'rendering',
            description: `Chrome ${browser.version()} · ${process.platform} ${process.arch} · ${size} @1x · zh-CN`,
          });
          const replay = createReplay(contract, scenario.responses ?? []);
          const holds = new Map(
            (scenario.hold ?? []).map((id) => [id, Promise.withResolvers()]),
          );
          await page.setViewportSize(viewport);
          try {
            // The event drawer is presentational. Supply the same confirmed
            // prop as its parent from the locked page binding, without an API.
            const props = { ...scenario.props };
            if (component === 'EventDetailDrawer' && scenario.confirmed) {
              const original = readJson(
                '../pages/device/DeviceEventList/contract.json',
              );
              const { method, path } = original.responses.detail;
              const record = snapshot.response(
                'page:DeviceEventList:detail',
                method,
                path.slice(4),
              );
              assert.equal(record.status, 200);
              props.confirmedEvent = record.body.data;
              info.annotations.push({
                type: 'confirmedEvent',
                description: JSON.stringify(record.apifox),
              });
            }
            const errors = await mount(
              page,
              { component, props },
              replay,
              holds,
            );
            for (const step of scenario.steps) {
              await test.step(JSON.stringify(step), async () => {
                await perform({ page, step, info, component, size, holds });
                assert.deepEqual(errors, []);
              });
            }
            await expect
              .poll(() =>
                page.evaluate(() => document.documentElement.scrollWidth),
              )
              .toBeLessThanOrEqual(viewport.width);
            assert.equal(holds.size, 0);
            replay.verify();
            await page.close();
            assert.deepEqual(errors, []);
          } finally {
            for (const hold of holds.values()) hold.resolve();
            await info.attach('replay.json', {
              body: JSON.stringify(replay.calls),
              contentType: 'application/json',
            });
          }
        },
      );
    }
  }
}
