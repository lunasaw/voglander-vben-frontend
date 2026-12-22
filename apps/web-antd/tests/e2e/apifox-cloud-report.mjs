import assert from 'node:assert/strict';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { cloudPlan } from './apifox-cloud-plan.mjs';
import { loadApifox } from './apifox.mjs';
import { requestEvidence } from './page-evidence.mjs';
import { conclude } from './page-report.mjs';

export function checkConsumption(job, bound, row) {
  const { scenario, p } = job;
  const { globalResponses, contract } = bound;
  assert.equal(requestEvidence(job, row.requests).error, undefined);
  assert.equal(new Set(row.bootstrap).size, row.bootstrap.length);
  if (!(scenario.anonymous ?? p.route.kind === 'auth'))
    assert.deepEqual(
      row.bootstrap.toSorted(),
      Object.keys(globalResponses).toSorted(),
    );

  // A response is recorded on completion. Concurrent requests may finish
  // out of order and repeated reads count individually. Held streams never
  // fulfill, and binary assets do not have a JSON binding.
  const expected = row.bootstrap.map(
    (request) => globalResponses[request].apifox,
  );
  for (const { id } of row.requests) {
    const item = contract.responses[id];
    if (item.apifox && item.hold !== 'stream') expected.push(item.apifox);
  }
  const identities = (hits) =>
    hits.map(({ key, mockId }) => JSON.stringify([key, mockId])).toSorted();
  assert.deepEqual(identities(row.apifox), identities(expected));
  // Preserve the sequential department save/retry assertion from the pilot.
  if (p.route.id === 'SystemDept') {
    assert.deepEqual(
      row.requests.map((r) => r.id),
      scenario.responses,
    );
    assert.deepEqual(
      row.apifox.filter((hit) => hit.key.startsWith('page:')),
      expected.filter((hit) => hit.key.startsWith('page:')),
    );
  }
}

export function checkCoverage(plan, report) {
  const { jobs, selected, inputSha256, deferredCases, scenarios } = plan;
  assert.equal(report.inputSha256, inputSha256);
  assert.deepEqual(report.deferredCases, deferredCases);
  assert.deepEqual(
    report.selected.map((p) => p.id),
    selected.map((p) => p.route.id),
  );
  assert.equal(conclude(report, jobs), 'passed');
  assert.equal(report.status, 'passed');
  for (const [i, job] of jobs.entries())
    checkConsumption(job, scenarios.get(job.scenario), report.results[i]);
}

function summarize(plan, report) {
  const { results } = report;
  const images = results.flatMap((r) => r.images ?? []);
  const hits = results.flatMap((r) => r.apifox ?? []);
  const replay = new Set(
    hits.filter((hit) => hit.replayOnly).map((hit) => hit.mockId),
  );
  const lines = [
    '### Apifox page regression',
    '',
    `- Planned: ${plan.selected.length} pages, ${plan.scenarios.size} scenarios, ${plan.jobs.length} viewport checks`,
    `- Deferred: ${plan.deferredCases.length} scenarios`,
    `- Interactions passed: ${results.filter((r) => r.interaction === 'passed').length}/${plan.jobs.length}`,
    `- Screens matched: ${results.filter((r) => r.visual === 'matched').length}/${plan.jobs.length}`,
    `- Images matched: ${images.filter((img) => img.status === 'matched').length}/${images.length}`,
    `- Replay-only rules excluded from contract evidence: ${replay.size}`,
    `- Responses: ${hits.length}, consumed ${new Set(hits.map((hit) => hit.key)).size} distinct bindings and ${new Set(hits.map((hit) => hit.mockId)).size} rules`,
    '',
  ].join('\n');
  for (const row of results.filter((r) => r.status !== 'passed')) {
    process.stdout.write(
      `${row.page} ${row.caseId} ${row.width} · ${row.status}\n`,
    );
    for (const img of row.images ?? []) {
      if (img.status !== 'matched')
        process.stdout.write(
          `Image ${img.name} · ${img.status} · pixels ${img.pixels ?? 'unknown'}\n`,
        );
    }
  }
  process.stdout.write(lines);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines);
}

if (import.meta.main) {
  const { VOG_APIFOX_CONTRACT, VOG_APIFOX_SHA256, GITHUB_SHA } = process.env;
  assert.ok(
    VOG_APIFOX_CONTRACT && VOG_APIFOX_SHA256,
    'Missing online snapshot',
  );
  const root = '.page-reports';
  const runs = readdirSync(root).filter((name) => /^\d+-/.test(name));
  assert.equal(runs.length, 1, 'Expected one isolated page run');
  const report = JSON.parse(
    readFileSync(join(root, runs[0], 'run.json'), 'utf8'),
  );
  const page = process.argv[2];
  const plan = cloudPlan(page);
  summarize(plan, report);
  const snapshot = loadApifox();
  assert.equal(report.mode, page ? 'pages' : 'all');
  assert.equal(report.dirty, false);
  if (GITHUB_SHA) assert.equal(report.head, GITHUB_SHA);
  assert.equal(report.build.head, report.head);
  assert.deepEqual(report.apifox, snapshot.source);
  assert.equal(snapshot.source.origin, 'external');
  assert.equal(snapshot.source.version, plan.snapshot.source.version);
  assert.equal(Object.keys(snapshot.bindings).length, plan.targets.size);
  for (const key of plan.targets.keys())
    assert.equal(snapshot.bindings[key], plan.snapshot.bindings[key]);
  checkCoverage(plan, report);
  process.stdout.write('All planned page checks and Mock use verified.\n');
}
