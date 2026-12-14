import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { loadApifox } from '../apps/web-antd/tests/e2e/apifox.mjs';
import {
  currentSource,
  prepareBuild,
} from '../apps/web-antd/tests/e2e/page-build.mjs';

const mime = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function pathPattern(path, parameters) {
  let weight = 0;
  const parts = path.split(/(\{[\w-]+\})/).map((part) => {
    if (part.startsWith('{')) {
      const name = part.slice(1, -1);
      const pattern = parameters.find((p) => p.name === name)?.schema?.pattern;
      return pattern ? `(?:${pattern.replaceAll(/^\^|\$$/g, '')})` : '[^/]+';
    }
    weight += part.length;
    return part.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  });
  return { weight, regex: new RegExp(`^${parts.join('')}$`) };
}

// Only declared client operations are routable. Never infer a response from a
// schema at runtime. Prefer literal operations over a parameter in that position.
export function offlineRouter(file, expected) {
  const snapshot = loadApifox(file, expected);
  const { preview, endpoints, mocks, bindings } = snapshot;
  assert.ok(preview?.routes?.length, 'This export has no offline preview');
  const byId = new Map(endpoints.map((op) => [op.id, op]));
  const rules = new Map(mocks.map((m) => [m.id, m]));
  const operation = (key) => byId.get(rules.get(bindings[key])?.apiDetailId);
  const seen = new Set();
  const routes = preview.routes
    .map(({ key, id, method, path }) => {
      const op = operation(key);
      assert.ok(
        op &&
          op.id === id &&
          op.method.toUpperCase() === method &&
          op.path === path,
        key,
      );
      assert.ok(!seen.has(`${method} ${path}`), 'Duplicate offline operation');
      seen.add(`${method} ${path}`);
      return {
        key,
        id,
        method,
        ...pathPattern(path, op.parameters.path ?? []),
      };
    })
    .toSorted((a, b) => b.weight - a.weight);
  const transitions = new Map();
  for (const [write, read] of preview.transitions) {
    const from = operation(write);
    const to = operation(read);
    assert.ok(
      from &&
        to &&
        routes.some((r) => r.id === from.id) &&
        routes.some((r) => r.id === to.id),
    );
    transitions.set(from.id, [to.id, read]);
  }
  const state = new Map();
  const checks = rules
    .get(bindings[preview.login])
    .conditions.filter((c) => c.enable && c.location === 'body');
  assert.ok(checks.length > 0 && checks.every((c) => c.comparison === 'equal'));
  const tokens = new Set();
  const { response } = snapshot;
  function dispatch(method, path, headers = {}, input) {
    const candidates = routes.filter(
      (r) => r.method === method && r.regex.test(path),
    );
    const route = candidates[0];
    if (!route || route.weight === candidates[1]?.weight) return undefined;
    const key = state.get(route.id) ?? route.key;
    const bearer = headers.authorization;
    if (path === '/auth/login' && method === 'POST') {
      if (!checks.every((c) => input?.[c.name] === c.value))
        return response('auth:login:denied', method, path);
      state.clear();
      tokens.clear();
      const result = response(key, method, path);
      tokens.add(`Bearer ${result.body.data.accessToken}`);
      return result;
    }
    if (path === '/auth/refresh') {
      if (!tokens.has(bearer))
        return response('auth:refresh:revoked', method, path);
      const result = response(key, method, path);
      tokens.add(`Bearer ${result.body.data.data}`);
      return result;
    }
    if (path === '/user/info' && !tokens.has(bearer))
      return response('auth:info:expired', method, path);
    if (path === '/auth/logout') {
      if (!tokens.has(bearer))
        return response('auth:logout:denied', method, path);
      state.clear();
      tokens.clear();
    }
    const result = response(key, method, path);
    if (
      transitions.has(route.id) &&
      result.status < 300 &&
      result.body?.code === 0
    ) {
      const [target, next] = transitions.get(route.id);
      state.set(target, next);
    }
    const encoded = rules
      .get(result.apifox.mockId)
      .response.headers.some(
        ({ key, value }) =>
          key.toLowerCase() === 'content-transfer-encoding' &&
          value === 'base64',
      );
    if (encoded) {
      assert.equal(typeof result.text, 'string');
      const binary = Buffer.from(result.text, 'base64');
      assert.ok(
        binary.length > 0 && binary.toString('base64') === result.text,
        'Invalid binary fixture',
      );
      return { ...result, binary };
    }
    return result;
  }
  return { dispatch, source: snapshot.source };
}

export function offlineServer(router, dist) {
  const root = realpathSync(dist);
  return createServer(async (req, res) => {
    const end = (code) => res.writeHead(code).end();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' blob: data:; connect-src 'self' blob: data:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    );
    try {
      if (
        req.headers.host !== `127.0.0.1:${req.socket.localPort}` ||
        (req.headers.origin &&
          req.headers.origin !== `http://${req.headers.host}`)
      )
        return end(403);
      const path = new URL(req.url, 'http://127.0.0.1').pathname;
      if (path.startsWith('/api/')) {
        let data;
        if (path === '/api/auth/login' && req.method === 'POST') {
          let raw = '';
          for await (const chunk of req) {
            raw += chunk;
            if (raw.length > 8192) return end(413);
          }
          try {
            data = JSON.parse(raw);
          } catch {
            return end(400);
          }
        } else req.resume();
        const hit = router.dispatch(
          req.method,
          path.slice(4),
          req.headers,
          data,
        );
        if (!hit) {
          console.error('Unmapped offline request', req.method, path);
          return end(404);
        }
        res.setHeader('X-Voglander-Mock', hit.apifox.mockId);
        res.setHeader('Content-Type', hit.contentType);
        if (hit.binary) res.setHeader('Content-Length', hit.binary.length);
        res.writeHead(hit.status);
        if (hit.contentType.startsWith('text/event-stream')) {
          return res.write(hit.text);
        }
        return res.end(hit.binary ?? hit.text ?? JSON.stringify(hit.body));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
      const asset = realpathSync(
        join(root, path === '/' ? 'index.html' : decodeURIComponent(path)),
      );
      if (!asset.startsWith(root + sep) || !statSync(asset).isFile())
        return end(404);
      res.setHeader(
        'Content-Type',
        mime[extname(asset)] ?? 'application/octet-stream',
      );
      return createReadStream(asset)
        .on('error', () => res.destroy())
        .pipe(res);
    } catch (error) {
      if (error.code === 'ENOENT') return end(404);
      console.error(error.message);
      return res.headersSent ? res.destroy() : end(500);
    }
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const file = process.env.VOG_APIFOX_CONTRACT;
  assert.ok(
    file === undefined || (file && process.env.VOG_APIFOX_SHA256),
    'Set VOG_APIFOX_CONTRACT and VOG_APIFOX_SHA256',
  );
  const router = offlineRouter(file, process.env.VOG_APIFOX_SHA256);
  const root = resolve(import.meta.dirname, '..');
  const { dist } = prepareBuild(
    root,
    join(root, '.page-reports'),
    currentSource(root),
  );
  const server = offlineServer(router, dist);
  server.listen(
    Number(process.env.VOG_OFFLINE_PORT ?? 15_666),
    '127.0.0.1',
    () => {
      console.log(
        router.source.version,
        `http://127.0.0.1:${server.address().port}/`,
      );
    },
  );
}
