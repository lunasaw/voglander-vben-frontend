import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import process from 'node:process';

import { app, git } from './component-suite.mjs';
import { digest, filesIn, fingerprint } from './page-suite.mjs';

export function currentSource(root) {
  const head = git(root, 'rev-parse', 'HEAD').trim();
  const changed = new Set(
    ['diff', 'ls-files'].flatMap((command) =>
      git(
        root,
        ...(command === 'diff'
          ? ['diff', 'HEAD', '--name-only', '--no-renames', '-z', '--']
          : ['ls-files', '--others', '--exclude-standard', '-z']),
      )
        .split('\0')
        .filter(Boolean),
    ),
  );
  const files = Object.create(null);
  for (const name of changed) {
    const path = join(root, name);
    assert.ok(
      !existsSync(path) || lstatSync(path).isFile(),
      `Source is not a regular file: ${name}`,
    );
    files[name] = existsSync(path) ? digest(readFileSync(path)) : null;
  }
  for (const file of ['.env.local', '.env.production.local']) {
    assert.ok(
      !existsSync(join(root, app, file)),
      `Use an isolated checkout without ${file}`,
    );
  }
  const options = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key.startsWith('VITE_') || key === 'NODE_ENV',
    ),
  );
  const product = Object.entries(files).filter(
    ([key]) => !key.startsWith(`${app}tests/`),
  );
  return {
    head,
    dirty:
      changed.size > 0 ||
      Boolean(git(root, 'status', '--porcelain', '--untracked-files=all')),
    changesSha256: fingerprint(files),
    sourceSha256: fingerprint({
      head,
      node: process.version,
      recipe: digest(readFileSync(import.meta.filename)),
      options: fingerprint(options),
      changes: fingerprint(Object.fromEntries(product)),
    }),
  };
}

export function distHash(dir) {
  const files = filesIn(dir);
  assert.ok(
    files.includes('index.html') && files.some((name) => name.endsWith('.js')),
    'Incomplete web-antd build',
  );
  return fingerprint(
    Object.fromEntries(
      files.map((name) => [name, digest(readFileSync(join(dir, name)))]),
    ),
  );
}

function build(root, dist) {
  execFileSync(
    'pnpm',
    ['--filter', '@vben/web-antd', 'build', '--outDir', dist],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        npm_config_offline: 'true',
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
      },
    },
  );
}

// Isolate the test build from deployment output. Never stamp a pre-existing dist.
export function prepareBuild(
  root,
  reports,
  source,
  force = false,
  compile = build,
  readSource = currentSource,
) {
  const cache = join(reports, 'builds');
  mkdirSync(reports, { recursive: true });
  assert.ok(lstatSync(reports).isDirectory(), 'Use a local reports directory');
  mkdirSync(cache, { recursive: true });
  assert.ok(lstatSync(cache).isDirectory(), 'Use a local build cache');
  const stamp = join(cache, 'current.json');
  if (!force && existsSync(stamp)) {
    assert.ok(lstatSync(stamp).isFile(), 'Use a local build cache');
    const cached = JSON.parse(readFileSync(stamp, 'utf8'));
    if (
      cached.sourceSha256 === source.sourceSha256 &&
      cached.head === source.head
    ) {
      assert.match(cached.id, /^web-[\w-]+$/);
      const dir = join(cache, cached.id);
      const dist = join(dir, 'dist');
      assert.ok(
        lstatSync(dir).isDirectory() && distHash(dist) === cached.distSha256,
        'Dist changed. Run pnpm test:pages:build',
      );
      assert.deepEqual(
        readSource(root),
        source,
        'Sources changed before reuse',
      );
      return { ...cached, dist, reused: true };
    }
  }
  const dist = join(mkdtempSync(join(cache, 'web-')), 'dist');
  compile(root, dist);
  const { head, sourceSha256 } = readSource(root);
  assert.equal(head, source.head, 'Sources changed during build');
  assert.equal(
    sourceSha256,
    source.sourceSha256,
    'Sources changed during build',
  );
  const record = {
    id: basename(dirname(dist)),
    head,
    sourceSha256,
    distSha256: distHash(dist),
    builtAt: new Date().toISOString(),
  };
  const temp = join(dirname(dist), 'build.json');
  writeFileSync(temp, `${JSON.stringify(record)}\n`);
  renameSync(temp, stamp);
  return { ...record, dist, reused: false };
}
