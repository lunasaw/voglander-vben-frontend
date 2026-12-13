import assert from 'node:assert/strict';
import { log } from 'node:console';
import { realpathSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import process from 'node:process';

import { loadApifox } from './apifox.mjs';
import { receipt } from './request-cases.mjs';

export const origin = 'http://127.0.0.1:39807';

// Legacy browser scripts use a synthetic origin. Even requests for the built
// frontend resolve locally. There is no HTTP listener, proxy or route.continue.
export function legacyReplay(script) {
  const name = basename(new URL(script).pathname, '.mjs');
  const promote = process.argv.slice(2).includes('--promoted');
  const snapshot = loadApifox(undefined, undefined, { promote });
  const { promotions, ...apifox } = snapshot.source;
  const errors = [];
  const calls = [];
  let finished = false;
  const report = (status) =>
    log(
      JSON.stringify({
        apifox,
        script: name,
        mode: promotions ? 'promoted' : 'historical',
        status,
        calls,
      }),
    );
  process.once('exit', () => {
    if (!finished) report('incomplete');
  });
  const bootstrap = new Map([
    ['/auth/codes', 'codes'],
    ['/auth/login', 'login'],
    ['/system/menu/permissions', 'menu'],
    ['/user/info', 'user'],
  ]);
  async function install(page, select, assets) {
    const dist = assets ? undefined : realpathSync(process.env.DIST);
    await page.context().routeWebSocket('**/*', (socket) => {
      errors.push('Unexpected WebSocket');
      return socket.close();
    });
    await page.context().route('**/*', async (route) => {
      const request = route.request();
      const { origin: host, pathname } = new URL(request.url());
      const method = request.method();
      try {
        if (host !== origin) {
          if (pathname.startsWith('/api/'))
            errors.push('Unexpected cross-origin API');
          return route.abort();
        }
        if (!pathname.startsWith('/api/')) {
          assert.equal(method, 'GET');
          if (assets) {
            assert.ok(assets.has(pathname), 'Missing static asset');
            return await route.fulfill(assets.get(pathname));
          }
          const path = realpathSync(
            resolve(
              dist,
              pathname === '/'
                ? 'index.html'
                : decodeURIComponent(pathname.slice(1)),
            ),
          );
          assert.ok(path.startsWith(dist + sep));
          return await route.fulfill({ path });
        }
        const path = pathname.slice(4);
        const selected = await select(path, request, bootstrap.get(path));
        if (selected === null) {
          assert.equal(method, 'GET');
          assert.equal(path, '/api/v1/stream/events');
          return await route.fulfill({
            contentType: 'text/event-stream',
            body: '',
          });
        }
        assert.ok(selected, 'Unregistered API');
        const key = selected.includes(':')
          ? selected
          : `legacy:${name}:${selected}`;
        const item = snapshot.response(key, method, path);
        const { status, body, text, contentType } = item;
        const payload =
          request.postData() === null ? undefined : request.postDataJSON();
        await route.fulfill({
          status,
          contentType,
          ...(text === undefined ? { json: body } : { body: text }),
        });
        calls.push(
          receipt(
            item,
            method,
            new URL(request.url()),
            payload,
            request.headers(),
          ),
        );
        return undefined;
      } catch (error) {
        const message = `${method} ${pathname} ${error.message.split('\n')[0]}`;
        errors.push(message);
        console.error(message);
        return route.abort().catch(() => {});
      }
    });
  }
  function verify() {
    assert.deepEqual(errors, []);
    assert.ok(calls.length, 'No Apifox calls');
    report('passed');
    finished = true;
  }
  return { install, verify };
}
