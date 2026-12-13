import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { loadApifox } from './apifox.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';

// Only the four scripts using legacyReplay may run here. Smoke tests that
// require a server or admin credentials are intentionally outside this list.
const scripts = [
  'plugin-events-component-browser',
  'plugin-vision-integrated-browser',
  'region-capture-rule-browser',
  'regional-workbench-contract',
];
const flags = process.argv.slice(2);
const promote = flags.includes('--promoted');
assert.deepEqual(flags, promote ? ['--promoted'] : []);
assert.ok(process.env.VOG_APIFOX_SHA256, 'Set VOG_APIFOX_SHA256');
const snapshot = loadApifox(undefined, undefined, { promote });
const { promotions, ...apifox } = snapshot.source;
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const reports = join(root, '.page-reports');
mkdirSync(reports, { recursive: true });
const dir = mkdtempSync(join(reports, 'legacy-'));
console.warn('Report:', dir);
const source = currentSource(root);
const { dist, distSha256 } = prepareBuild(root, reports, source);
const mode = promotions ? 'promoted' : 'historical';
const result = {
  ...source,
  mode,
  apifox,
  distSha256,
  status: 'running',
  results: [],
};
const save = () =>
  writeFileSync(join(dir, 'run.json'), `${JSON.stringify(result, null, 2)}\n`);
save();
const bin = process.env.BROWSER_BIN || process.env.CHROMIUM_EXECUTABLE;
const env = {
  ...process.env,
  ...(bin && { BROWSER_BIN: bin, CHROMIUM_EXECUTABLE: bin }),
  DIST: dist,
  VOG_SMOKE_OUTPUT: dir,
};
delete env.COMPONENT_ONLY;
delete env.SHELL_COMPONENT;
delete env.PLAYWRIGHT_MODULE;
try {
  for (const name of scripts) {
    const script = fileURLToPath(new URL(`../${name}.mjs`, import.meta.url));
    const child = spawnSync(process.execPath, [script, ...flags], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });
    const row = {
      name,
      exit: child.status,
      signal: child.signal,
      status: 'failed',
      calls: [],
    };
    result.results.push(row);
    const logs = (child.stdout ?? '')
      .split('\n')
      .filter((line) => line.startsWith('{"apifox"'));
    if (logs.length === 1) {
      const receipt = JSON.parse(logs[0]);
      assert.deepEqual(receipt.apifox, apifox);
      assert.equal(receipt.mode, mode);
      assert.equal(receipt.script, name);
      for (const call of receipt.calls) {
        assert.equal(snapshot.bindings[call.key], call.mockId);
        if (call.originalKey) {
          assert.equal(promotions[call.originalKey], call.key);
          assert.equal(
            snapshot.bindings[call.originalKey],
            call.originalMockId,
          );
        }
      }
      row.calls = receipt.calls;
      if (
        child.status === 0 &&
        receipt.status === 'passed' &&
        row.calls.length > 0
      )
        row.status = 'passed';
    }
    if (row.status === 'failed') {
      process.exitCode = 1;
      console.error(
        'Reproduce in this isolated checkout with',
        `${name}.mjs`,
        ...flags,
      );
    }
    console.warn(name, row.status, row.calls.length, 'responses');
    save();
  }
  assert.deepEqual(currentSource(root), source, 'Worktree changed during run');
  assert.equal(distHash(dist), distSha256, 'Dist changed during run');
  result.status = result.results.every((row) => row.status === 'passed')
    ? 'passed'
    : 'failed';
} finally {
  if (result.status === 'running') result.status = 'incomplete';
  save();
}
