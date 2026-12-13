import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';

import { bindPage } from '../apifox.mjs';
import {
  checkPng,
  digest,
  fileName,
  fingerprint,
  identifier,
  viewports,
} from '../page-suite.mjs';
import { fromApifox } from './bindings.mjs';
import * as gb from './gb.mjs';
import * as login from './login.mjs';
import * as role from './role.mjs';
import * as searches from './searches.mjs';
import * as tasks from './tasks.mjs';
import * as tianyan from './tianyan.mjs';
import * as workspace from './workspace.mjs';

function pageBuilder(original, snapshot) {
  const { route } = original;
  const bound = new Map();
  const cases = [];
  const from = (...args) => fromApifox(snapshot, ...args);
  const getCase = (id) => {
    const item = original.cases.find((c) => c.id === id);
    assert.ok(item, `Unknown anchor ${route.id}/${id}`);
    return item;
  };
  function add(scenario, anchor, overrides) {
    assert.ok(
      identifier(scenario.id) && !bound.has(scenario.id),
      'Duplicate or invalid case',
    );
    assert.ok(
      scenario.snapshots.length > 0 && scenario.snapshots.every(identifier),
      'Missing or invalid screenshot',
    );
    const defaults = scenario.responses.filter(
      (id) => !Object.hasOwn(overrides, id),
    );
    const input = bindPage(
      snapshot,
      route.id,
      { id: getCase(anchor).id, responses: defaults },
      original.contract,
    );
    for (const id of new Set(scenario.responses)) {
      const item = overrides[id] ?? input.contract.responses[id];
      assert.ok(item, `Missing response ${id}`);
      assert.ok(!item.body || item.apifox, `Unbound JSON ${id}`);
      Reflect.deleteProperty(
        input.globalResponses,
        `${item.method} ${item.path}`,
      );
      // Local connection holds and the explicit tolerance cases have no
      // exact request in the released contract. Do not report a false match.
      const requireRequest = Boolean(
        item.apifox &&
        Object.hasOwn(overrides, id) &&
        !scenario.compatibility &&
        ![
          'pair:role:menuError',
          'pair:role:missingGrants',
          'pair:vision:recent',
        ].includes(item.apifox.key),
      );
      if (requireRequest)
        assert.ok(
          item.requestCases?.length || item.scenarioSteps?.length,
          `Missing Apifox request definition ${item.apifox.key}`,
        );
      input.contract.responses[id] = { ...item, requireRequest };
    }
    for (const key of Object.keys(overrides))
      assert.ok(scenario.responses.includes(key), `Unused override ${key}`);
    cases.push({ ...scenario, kind: scenario.kind ?? 'main', paired: true });
    bound.set(scenario.id, input);
  }
  return {
    add,
    from,
    getCase,
    original,
    finish(flow) {
      assert.ok(cases.length);
      const snapshots = {};
      const references = {};
      for (const c of cases)
        for (const name of c.snapshots)
          for (const { width, height } of viewports) {
            const file = fileName(c, name, width, height);
            const path = join(
              dirname(c.useOriginalImages ? original.flow : flow),
              'snapshots',
              file,
            );
            if (c.useOriginalImages) references[file] = path;
            if (!existsSync(path)) continue;
            const png = readFileSync(path);
            checkPng(png, file);
            snapshots[file] = digest(png);
          }
      return {
        ...original,
        cases,
        flow,
        bound,
        snapshots,
        references,
        folder: `paired/${route.id}/`,
        contractSha256: snapshot.source.sha256,
        scenarioSha256: digest(JSON.stringify(cases)),
        notes: '独立契约验收 · 页面操作与同版 Apifox 响应',
      };
    },
  };
}

// The original page registry, historical responses and approved images remain
// valid in their own suite. These cases use only explicitly selected bindings.
export function pairedSuite(suite, snapshot, compatibility = false) {
  assert.equal(
    process.env.VOG_APIFOX_SHA256,
    snapshot.source.sha256,
    'Set VOG_APIFOX_SHA256 for paired acceptance',
  );
  const pages = [];
  for (const [id, module] of Object.entries({
    Login: login,
    SystemRole: role,
    ProtocolLabGb28181: gb,
    VisionTasks: tasks,
    SyntheticFaceRoute: searches,
    VisionOnline: searches,
    VisionPlugins: workspace,
    VisionOffline: workspace,
    TianyanWorkbench: tianyan,
  })) {
    const original = suite.pages.find((p) => p.route.id === id);
    assert.ok(original, `Unregistered page ${id}`);
    const builder = pageBuilder(original, snapshot);
    module.register(builder);
    const page = builder.finish(module.flow ?? original.flow);
    page.cases = page.cases.filter(
      (c) => Boolean(c.compatibility) === compatibility,
    );
    if (page.cases.length > 0) pages.push(page);
  }
  const hashes = {
    ...suite.hashes,
    'paired/apifox': snapshot.source.sha256,
    'paired/compatibility': compatibility,
  };
  for (const p of pages) {
    hashes[`${p.folder}cases`] = p.scenarioSha256;
    hashes[`${p.folder}snapshots`] = fingerprint(p.snapshots);
    hashes[`${p.folder}flow`] = digest(readFileSync(p.flow));
  }
  return { ...suite, pages, hashes, inputSha256: fingerprint(hashes) };
}
