import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { bindPage, loadBundledApifox } from './apifox.mjs';
import { inspectPages, selectJobs, selectPages } from './page-suite.mjs';
import { accessCases } from './pages/access.mjs';

// Use the runner's own scenario selection and binding rules. In particular,
// exclude deferred cross-page flows and keep static assets out of Apifox.
export function cloudPlan(pageId) {
  const web = fileURLToPath(new URL('../../', import.meta.url));
  const suite = inspectPages(web, accessCases, { readImages: false });
  const { selected } = selectPages(
    suite.pages,
    pageId === undefined ? [] : [pageId],
  );
  const plan = selectJobs(
    selected,
    false,
    undefined,
    suite.registry.deferredPages,
  );
  assert.ok(plan.jobs.length, 'No active page scenarios');
  const snapshot = loadBundledApifox();
  const targets = new Map();
  const scenarios = new Map();
  function collect(item, method, path) {
    if (!item.apifox) return;
    const { key } = item.apifox;
    assert.ok(path.startsWith('/api/'));
    const target = { method, path: path.slice(4) };
    if (targets.has(key)) assert.deepEqual(targets.get(key), target);
    targets.set(key, target);
  }
  for (const { p, scenario } of plan.jobs) {
    if (scenarios.has(scenario)) continue;
    const bound = bindPage(snapshot, p.route.id, scenario, p.contract);
    scenarios.set(scenario, bound);
    for (const item of Object.values(bound.contract.responses))
      collect(item, item.method, item.path);
    for (const [request, item] of Object.entries(bound.globalResponses)) {
      const [method, path] = request.split(' ');
      collect(item, method, path);
    }
  }
  assert.ok(targets.size, 'No cloud bindings');
  return {
    ...plan,
    inputSha256: suite.inputSha256,
    snapshot,
    targets,
    scenarios,
  };
}
