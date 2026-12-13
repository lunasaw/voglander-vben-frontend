import assert from 'node:assert/strict';
// oxlint-disable-next-line vitest/no-import-node-test -- Standalone Node runner.
import test from 'node:test';

import { cloudPlan } from './apifox-cloud-plan.mjs';
import { checkConsumption, checkCoverage } from './apifox-cloud-report.mjs';
import { scope } from './apifox-cloud-scope.mjs';
import { createReport } from './page-report.mjs';
import { viewports } from './page-suite.mjs';

const pr = (ref, body) =>
  scope('pull_request', '123/merge', { pull_request: { base: { ref }, body } });

test('no marker or manual input can narrow a release', () => {
  for (const ref of ['main', 'master']) {
    const all = { mode: 'release', page: '' };
    assert.deepEqual(pr(ref, 'Page-ID: SystemDept'), all);
    assert.deepEqual(pr(ref, ''), all);
    assert.deepEqual(scope('push', ref, {}), all);
    assert.deepEqual(
      scope('workflow_dispatch', ref, { inputs: { page: 'SystemDept' } }),
      all,
    );
  }
});

test('a development run cannot expand into a release or invoke command options', () => {
  const single = { mode: 'single', page: 'SystemDept' };
  assert.deepEqual(pr('dev', 'Issue 320\r\nPage-ID: SystemDept\r\n'), single);
  assert.deepEqual(
    scope('workflow_dispatch', 'dev', { inputs: { page: 'SystemDept' } }),
    single,
  );
  for (const body of [
    '',
    'Page-ID:',
    'Page-ID: --menu',
    'Page-ID: x ; exit 0',
    'Page-ID: X\nPage-ID: Y',
  ])
    assert.throws(() => pr('dev', body));
  assert.throws(() => scope('workflow_dispatch', 'dev', {}));
  assert.throws(() => scope('push', 'dev', {}));
});

test('the release plan covers all active scenarios on both screens, with no deferred imports', () => {
  const plan = cloudPlan();
  const deferred = new Set(
    plan.deferredCases.map((entry) => entry.deferredPage),
  );
  assert.ok(plan.selected.length > 1);
  assert.equal(plan.jobs.length, plan.scenarios.size * viewports.length);
  for (const { p, scenario } of plan.jobs) {
    assert.ok(!deferred.has(p.route.id));
    assert.ok(!scenario.extraPages?.some((page) => deferred.has(page)));
    assert.notEqual(scenario.kind, 'defect');
  }
  for (const key of plan.targets.keys())
    assert.ok(!deferred.has(key.split(':')[1]));
  for (const page of deferred) assert.throws(() => cloudPlan(page));
});

test('an incomplete run or a missing or substituted Mock cannot pass', () => {
  const plan = cloudPlan('SystemDept');
  const job = plan.jobs.find((j) => j.scenario.id === 'append');
  const bound = plan.scenarios.get(job.scenario);
  const requests = job.scenario.responses.map((id) => {
    const { method, path } = bound.contract.responses[id];
    return { id, method, path };
  });
  const bootstrap = Object.keys(bound.globalResponses);
  const apifox = [
    ...bootstrap.map((key) => bound.globalResponses[key].apifox),
    ...requests.map((req) => bound.contract.responses[req.id].apifox),
  ];
  const row = { bootstrap, requests, apifox };
  checkConsumption(job, bound, row);
  assert.throws(() =>
    checkConsumption(job, bound, { ...row, apifox: apifox.slice(1) }),
  );
  assert.throws(() =>
    checkConsumption(job, bound, { ...row, apifox: apifox.with(0, apifox[1]) }),
  );
  assert.throws(() =>
    checkConsumption(job, bound, { ...row, requests: requests.toReversed() }),
  );
  const report = createReport(
    { inputSha256: plan.inputSha256, pages: plan.selected },
    { deferredCases: [], mode: 'pages' },
    plan.selected,
    plan.jobs,
  );
  report.results.pop();
  assert.throws(() => checkCoverage(plan, report), /Missing results/);
});
