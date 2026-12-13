import assert from 'node:assert/strict';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { loadApifox } from './apifox.mjs';
import { viewports } from './page-suite.mjs';

const root = '.page-reports';
const runs = readdirSync(root).filter((name) => /^\d+-/.test(name));
assert.equal(runs.length, 1, 'Expected one isolated page run');
const report = JSON.parse(
  readFileSync(join(root, runs[0], 'run.json'), 'utf8'),
);
const snapshot = loadApifox();
const { results } = report;
const images = results.flatMap((r) => r.images ?? []);
const hits = results.flatMap((r) => r.apifox ?? []);
const unique = new Set(hits.map((hit) => hit.key));
const lines = [
  '### SystemDept',
  '',
  `- Interactions passed: ${results.filter((r) => r.interaction === 'passed').length}/${results.length}`,
  `- Screens matched: ${results.filter((r) => r.visual === 'matched').length}/${results.length}`,
  `- Images matched: ${images.filter((img) => img.status === 'matched').length}/${images.length}`,
  `- Responses: ${hits.length}, bindings: ${unique.size}/${Object.keys(snapshot.bindings).length}, rules: ${new Set(hits.map((hit) => hit.mockId)).size}/${snapshot.mocks.length}`,
  '',
].join('\n');
for (const row of results) {
  for (const img of row.images ?? []) {
    if (img.status !== 'matched')
      process.stdout.write(
        `Image ${row.caseId} ${row.width} ${img.name} · ${img.status} · pixels ${img.pixels ?? 'unknown'}\n`,
      );
  }
}
process.stdout.write(lines);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines);

// A successful HTTP download is insufficient: verify every planned use in the
// browser, including repeated reads after writes. Do not print response data.
assert.deepEqual(report.apifox, snapshot.source);
assert.equal(report.selected.length, 1);
const [page] = report.selected;
assert.equal(page.id, 'SystemDept');
const cases = page.cases.filter((c) => c.kind !== 'defect');
assert.equal(cases.length, 7);
assert.equal(results.length, cases.length * viewports.length);
for (const scenario of cases) {
  const keys = Object.keys(snapshot.bindings).filter((key) =>
    key.startsWith(`bootstrap:SystemDept:${scenario.id}:`),
  );
  assert.equal(keys.length, 4);
  for (const { width, height } of viewports) {
    const row = results.find(
      (r) =>
        r.page === page.id &&
        r.caseId === scenario.id &&
        r.width === width &&
        r.height === height,
    );
    assert.ok(row?.apifox, 'Missing scenario evidence');
    assert.deepEqual(
      row.requests.map((request) => request.id),
      scenario.responses,
    );
    assert.equal(row.images.length, scenario.snapshots.length);
    for (const { id, method, path } of row.requests) {
      const binding = snapshot.bindings[`page:SystemDept:${id}`];
      const rule = snapshot.mocks.find((item) => item.id === binding);
      const operation = snapshot.endpoints.find(
        (item) => item.id === rule.apiDetailId,
      );
      assert.equal(method, operation.method.toUpperCase());
      assert.equal(path, `/api${operation.path}`);
    }
    assert.deepEqual(
      row.apifox
        .filter((hit) => hit.key.startsWith('bootstrap:'))
        .map((hit) => hit.key)
        .toSorted(),
      keys.toSorted(),
    );
    assert.deepEqual(
      row.apifox
        .filter((hit) => hit.key.startsWith('page:'))
        .map((hit) => hit.key),
      scenario.responses.map((id) => `page:SystemDept:${id}`),
    );
    assert.equal(row.apifox.length, keys.length + scenario.responses.length);
  }
}
assert.deepEqual(unique, new Set(Object.keys(snapshot.bindings)));
for (const { key, mockId } of hits)
  assert.equal(mockId, snapshot.bindings[key]);
process.stdout.write(
  'All expected Mock bindings and request sequences verified.\n',
);
assert.equal(report.status, 'passed');
