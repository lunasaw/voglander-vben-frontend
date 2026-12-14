import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// oxlint-disable-next-line vitest/no-import-node-test -- Run alongside offline fixture checks.
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { loadApifox, loadBundledApifox } from './apifox.mjs';
import { digest } from './page-suite.mjs';

const contract = new URL('apifox/contract.json', import.meta.url);
const bytes = readFileSync(contract);
const lock = JSON.parse(
  readFileSync(new URL('apifox/lock.json', import.meta.url), 'utf8'),
);

await test('bundled and explicit inputs report the digest of the exact file used', () => {
  assert.deepEqual(loadBundledApifox().source, { ...lock, origin: 'bundled' });
  assert.equal(lock.sha256, digest(bytes));
  assert.throws(() => loadBundledApifox(undefined, 'invalid'), /SHA-256/);
  const explicit = loadApifox(contract, lock.sha256);
  assert.equal(explicit.source.origin, 'external');
  assert.equal(explicit.source.sha256, lock.sha256);
  assert.throws(() => loadApifox(new URL('missing.json', contract)), /ENOENT/);
});

await test('missing files, stale metadata and an overridden hash cannot bypass the lock', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'apifox-lock-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const directory = pathToFileURL(`${tmp}/`);
  const writeLock = (fields) =>
    writeFileSync(
      join(tmp, 'lock.json'),
      JSON.stringify({ ...lock, ...fields }),
    );
  const read = () => loadBundledApifox(directory);
  assert.throws(read, /ENOENT/);
  writeLock({});
  assert.throws(read, /ENOENT/);
  writeFileSync(join(tmp, 'contract.json'), bytes);
  assert.equal(read().source.sha256, lock.sha256);
  for (const field of ['projectId', 'branchId', 'version', 'exportSha256']) {
    writeLock({ [field]: 'stale' });
    assert.throws(read, /metadata mismatch/);
  }
  writeLock({ sha256: 'invalid' });
  assert.throws(read, /lock SHA-256 mismatch/);
  writeLock({});
  const changed = `${bytes.toString()}\n`;
  writeFileSync(join(tmp, 'contract.json'), changed);
  assert.throws(
    () => loadBundledApifox(directory, digest(changed)),
    /lock SHA-256 mismatch/,
  );
});
