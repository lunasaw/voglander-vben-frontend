import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line vitest/no-import-node-test
import test from 'node:test';

import { cloudPlan } from '../apps/web-antd/tests/e2e/apifox-cloud-plan.mjs';
import { validate } from '../apps/web-antd/tests/e2e/apifox-cloud.mjs';
import {
  checkMockStatuses,
  checkSpec,
  loadBundledApifox,
} from '../apps/web-antd/tests/e2e/apifox.mjs';
import { freeze, schema, versionOf } from './freeze-apifox.mjs';

const snapshot = loadBundledApifox();
const { endpoints, spec, source } = snapshot;

test('the shared release carries request and response models for each operation', () => {
  const login = endpoints.find(
    (e) => e.path === '/auth/login' && e.method === 'post',
  );
  const op = spec.operations[login.id];
  assert.ok(op.requestBody.schema.properties.username);
  assert.ok(op.responses.some((r) => r.code === 200 && r.schema));
  assert.throws(() => checkSpec(spec, endpoints.slice(1)));
  const missing = structuredClone(spec);
  const id = JSON.stringify(spec.operations).match(/#\/definitions\/(\d+)/)[1];
  Reflect.deleteProperty(missing.definitions, id);
  assert.throws(() => checkSpec(missing, endpoints), /Unresolved/);
  const index = JSON.parse(
    readFileSync(
      new URL(
        '../apps/web-antd/tests/e2e/apifox-cloud-index.json',
        import.meta.url,
      ),
    ),
  );
  validate(index, snapshot);
  assert.equal(index.exportSha256, source.exportSha256);
});

test('a field change changes the release, examples and scripts are excluded', () => {
  const original = spec.operations[468_952_853].requestBody.schema;
  const changed = structuredClone(original);
  Reflect.deleteProperty(changed.properties, 'username');
  assert.notEqual(versionOf(original), versionOf(changed));
  assert.deepEqual(
    schema({ ...original, examples: [], preProcessors: [], data: 'private' }),
    original,
  );
});

test('a wrong project, partial inventory or ambiguous Mock name is rejected', () => {
  const context = { projectId: source.projectId };
  const inventory = { success: true, context, data: [], meta: { total: 1 } };
  assert.throws(() =>
    freeze({}, { ...inventory, context: { projectId: 1 } }, snapshot),
  );
  assert.throws(() => freeze({}, inventory, snapshot));
  const ref = { apiDetailId: endpoints[0].id, name: 'duplicate' };
  assert.throws(
    () =>
      freeze(
        {},
        { ...inventory, data: [ref, ref], meta: { total: 2 } },
        snapshot,
      ),
    /Ambiguous/,
  );
});

// Page replays cover runtime URL builders. Also check direct calls, including
// literal-prefix templates such as /system/dept/${id}, before a page exists.
test('direct requestClient calls target a current Apifox method and path', async (t) => {
  const { default: ts } = await import('typescript');
  const { readdirSync } = await import('node:fs');
  const root = new URL('../apps/web-antd/src/api/', import.meta.url);
  const routes = new Set(
    endpoints
      .filter((e) => spec.operations[e.id].status !== 'obsolete')
      .map(
        (e) =>
          `${e.method.toUpperCase()} ${e.path.replaceAll(/\{[\w-]+\}/g, '{}')}`,
      ),
  );
  const checked = new Set();
  let dynamic = 0;
  for (const file of readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const tree = ts.createSourceFile(
      file,
      readFileSync(new URL(file, root), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    function checkCall(node) {
      if (
        !ts.isCallExpression(node) ||
        !ts.isPropertyAccessExpression(node.expression)
      )
        return;
      const { expression: client, name } = node.expression;
      if (
        !ts.isIdentifier(client) ||
        !['baseRequestClient', 'requestClient'].includes(client.text)
      )
        return;
      if (!['delete', 'get', 'patch', 'post', 'put'].includes(name.text))
        return;
      const [url] = node.arguments;
      let path;
      if (url && ts.isStringLiteralLike(url)) path = url.text;
      else if (
        url &&
        ts.isTemplateExpression(url) &&
        url.head.text.startsWith('/')
      )
        path =
          url.head.text +
          url.templateSpans.map((s) => `{}${s.literal.text}`).join('');
      else {
        dynamic++;
        return;
      }
      const route = `${name.text.toUpperCase()} ${path.split('?')[0]}`;
      assert.ok(
        routes.has(route),
        `${file} needs an Apifox contract for ${route}`,
      );
      checked.add(route);
    }
    function visit(node) {
      checkCall(node);
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  assert.ok(checked.size > 0);
  t.diagnostic(
    `${checked.size} static operations, ${
      dynamic
    } dynamic calls need scenario coverage`,
  );
});

test('GB commands use the acknowledged and rejected responses from the controller', () => {
  const path = '/api/v1/lab/client/platform/command';
  const command = (id) =>
    snapshot.response(`page:ProtocolLabGb28181:${id}`, 'POST', path);
  const rejected = command('reject');
  const accepted = command('retry');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.code, 409);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.body.code, 0);
  assert.equal(accepted.body.data.accepted, true);
  for (const row of [rejected, accepted])
    assert.equal(row.apifox.replayOnly, undefined);
  for (const id of [17_900_063, 17_900_064])
    assert.equal(snapshot.mocks.find((m) => m.id === id).replayOnly, 'history');
});

test('fault injection remains replayable but cannot validate the backend', () => {
  const historical = snapshot.response(
    'page:Analytics:failed',
    'GET',
    '/business-settings/startup-analysis',
  );
  assert.equal(historical.status, 503);
  assert.equal(historical.apifox.replayOnly, 'history');
  const item = snapshot.response(
    'page:Analytics:dashboardFailed',
    'GET',
    '/api/v1/monitoring/dashboard',
  );
  assert.equal(item.status, 503);
  assert.equal(item.apifox.replayOnly, undefined);
  const route = snapshot.response(
    'page:NationalDeviceMap:loaded',
    'GET',
    '/api/v1/device-map',
  );
  assert.equal(route.apifox.replayOnly, undefined);
  assert.ok(route.body.data.devices.length > 0);
  for (const pin of route.body.data.devices) {
    assert.equal(typeof pin.startupExample, 'boolean');
    assert.ok(pin.protocol);
  }
});

test('active pages have a formal response for every endpoint and no historical successes', () => {
  const { targets } = cloudPlan();
  const formal = new Set();
  const active = new Set();
  for (const [key, { method, path }] of targets) {
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(path)
    )
      continue;
    const entry = snapshot.response(key, method, path);
    const route = `${method} ${path}`;
    active.add(route);
    if (!entry.apifox.replayOnly) formal.add(route);
    else if (entry.apifox.replayOnly === 'history') {
      assert.ok(entry.status >= 400 || entry.body?.code > 0, key);
    }
  }
  assert.ok(active.size > 0);
  assert.deepEqual(formal, active);
});

test('undeclared responses cannot be promoted from replay to the contract', () => {
  const id = snapshot.bindings['page:StartupSamples:failed'];
  const original = snapshot.mocks.find((m) => m.id === id);
  assert.equal(original.replayOnly, 'history');
  const promoted = { ...original, replayOnly: undefined };
  assert.throws(
    () => checkMockStatuses(spec, endpoints, [promoted]),
    /Undeclared HTTP status/,
  );
});

test('complete pages are separate from partial backend projections', () => {
  const projection = snapshot.response(
    'pair:role:list',
    'GET',
    '/system/role/list',
  );
  assert.equal(projection.apifox.replayOnly, 'projection');
  const list = snapshot.response(
    'preview:468952829',
    'GET',
    '/system/role/list',
  );
  assert.equal(list.apifox.replayOnly, undefined);
  assert.equal(list.body.data.total, list.body.data.items.length);
  const filtered = snapshot.response(
    'filtered:role:list',
    'GET',
    '/system/role/list',
  );
  assert.equal(filtered.body.data.total, 1);
  assert.deepEqual(filtered.body.data.items, projection.body.data.items);
});

function checkFields(value, schema, path) {
  const model = schema.$ref
    ? spec.definitions[schema.$ref.split('/').at(-1)]
    : schema;
  assert.ok(model, path);
  if (value === null) {
    assert.ok(!model.type || model.nullable, path);
    return;
  }
  if (model.type === 'array') assert.ok(Array.isArray(value), path);
  else if (model.type === 'integer') assert.ok(Number.isInteger(value), path);
  else if (model.type) {
    assert.ok(!Array.isArray(value), path);
    assert.equal(typeof value, model.type, path);
  }
  if (model.enum) assert.ok(model.enum.includes(value), path);
  if (Array.isArray(value) && model.items)
    for (const row of value) checkFields(row, model.items, `${path}[]`);
  if (typeof value === 'object' && !Array.isArray(value)) {
    for (const key of model.required ?? [])
      assert.ok(Object.hasOwn(value, key), `${path}.${key}`);
    for (const [key, child] of Object.entries(model.properties ?? {}))
      if (Object.hasOwn(value, key))
        checkFields(value[key], child, `${path}.${key}`);
  }
}

function pipelineOperation(method, route) {
  const matches = endpoints.filter(
    (e) => e.method === method && e.path === `/api/v1/vision/${route}`,
  );
  assert.equal(matches.length, 1, `${method} ${route}`);
  return { id: matches[0].id, ...spec.operations[matches[0].id] };
}

test('vision template publication rejects an unexpected request body', () => {
  const { id, requestBody, responses } = pipelineOperation(
    'post',
    'pipeline-templates/publish',
  );
  assert.equal(requestBody.type, 'none');
  assert.ok(responses.some((r) => r.code === 400));
  const key = snapshot.bindings['page:VisionPipeline:publish400'];
  const sample = snapshot.mocks.find((m) => m.id === key);
  assert.equal(sample?.apiDetailId, id);
  assert.ok(!sample.replayOnly);
  assert.equal(sample.response.code, 400);
  assert.equal(JSON.parse(sample.response.bodyData).code, 400);
});

test('vision pipeline input identifiers match controller validation', () => {
  const grants = 'pipeline-templates/{releaseId}/grants';
  const camera = ['deviceId', 'channelId'];
  const sourceFields = ['releaseId', ...camera];
  const operations = [
    ['get', grants, ['releaseId'], []],
    ['post', grants, ['releaseId'], camera],
    ['get', 'pipeline-templates/{releaseId}/channels', ['releaseId'], []],
    ['post', 'pipeline-tasks/preview', [], sourceFields],
    ['post', 'pipeline-tasks', [], sourceFields],
    ['post', 'pipeline-tasks/{taskId}/control', ['taskId'], []],
  ];
  for (const [method, route, paths, fields] of operations) {
    const { parameters, requestBody } = pipelineOperation(method, route);
    const check = (name, model) => {
      const label = [method, route, name].join(' ');
      assert.equal(model?.type, 'string', label);
      assert.equal(model.minLength, 1, label);
      assert.equal(model.maxLength, 128, label);
      assert.equal(model.pattern, '^[A-Za-z0-9_-]{1,128}$', label);
    };
    for (const name of paths) {
      const parameter = parameters.path.find((p) => p.name === name);
      assert.ok(parameter?.required);
      check(name, parameter.schema);
    }
    for (const name of fields) {
      assert.ok(requestBody.schema.required.includes(name));
      check(name, requestBody.schema.properties[name]);
    }
  }
});

const templateRoute = 'pipeline-templates';
const draftsRoute = `${templateRoute}/drafts`;
const itemRoute = `${draftsRoute}/{draftId}`;

function versionSample(name, method, route) {
  const response = snapshot.response(
    `page:VisionPipeline:${name}`,
    method,
    `/api/v1/vision/${route}`,
  );
  assert.equal(response.apifox.replayOnly, undefined, name);
  assert.equal(response.status, 200, name);
  assert.equal(response.body.code, 0, name);
  return response.body.data;
}

test('template draft routes restrict writes to author input and an expected version', () => {
  const collection = pipelineOperation('get', draftsRoute);
  assert.deepEqual(
    new Set(collection.parameters.query.map((p) => p.name)),
    new Set(['pageNum', 'pageSize']),
  );
  const detail = pipelineOperation('get', `${itemRoute}/detail`);
  const id = detail.parameters.path[0];
  assert.equal(id.name, 'draftId');
  assert.ok(id.required);
  assert.equal(id.schema.pattern, '^[A-Za-z0-9_-]{1,128}$');
  const codes = (op) => new Set(op.responses.map((r) => r.code));
  assert.deepEqual(codes(collection), new Set([200, 400, 401, 403, 503]));
  assert.deepEqual(codes(detail), new Set([...codes(collection), 404]));
  for (const action of ['create', 'save', 'validate', 'trial', 'publish']) {
    const route = action === 'create' ? draftsRoute : `${itemRoute}/${action}`;
    const op = pipelineOperation('post', route);
    assert.deepEqual(codes(op), new Set([...codes(detail), 409]));
    assert.equal(op.requestBody.type, 'application/json');
    assert.ok(op.requestBody.required);
    const { properties, required, additionalProperties } =
      op.requestBody.schema;
    assert.equal(additionalProperties, false);
    const keys =
      action === 'create'
        ? ['sourceReleaseId', 'mode', 'idempotencyKey']
        : ['expectedVersion'];
    if (action === 'save') keys.push('templateName', 'confidenceMin');
    assert.deepEqual(new Set(Object.keys(properties)), new Set(keys));
    assert.deepEqual(new Set(required), new Set(keys));
    if (action === 'create') {
      assert.deepEqual(
        new Set(properties.mode.enum),
        new Set(['COPY', 'UPGRADE']),
      );
      assert.equal(properties.sourceReleaseId.pattern, id.schema.pattern);
      assert.equal(properties.idempotencyKey.pattern, '^[!-~]{1,128}$');
    } else {
      assert.deepEqual(op.parameters.path, detail.parameters.path);
      assert.equal(properties.expectedVersion.type, 'integer');
      assert.equal(properties.expectedVersion.minimum, 1);
    }
    if (action === 'save') {
      assert.equal(properties.templateName.maxLength, 64);
      assert.equal(properties.confidenceMin.type, 'number');
      assert.equal(properties.confidenceMin.minimum, 0);
      assert.equal(properties.confidenceMin.maximum, 1);
    }
  }
});

test('template examples bind each write to the same draft, trial and published release', () => {
  const write = (key, action, read, version, state) => {
    const item = versionSample(
      key,
      'POST',
      action ? `${itemRoute}/${action}` : draftsRoute,
    );
    assert.deepEqual(item, versionSample(read, 'GET', `${itemRoute}/detail`));
    assert.equal(item.version, version);
    assert.equal(item.state, state);
    assert.equal(
      Object.hasOwn(item, 'publishedReleaseId'),
      state === 'PUBLISHED',
    );
    assert.equal(
      Object.hasOwn(item, 'trial'),
      ['PUBLISHED', 'TESTED', 'TRIAL_FAILED'].includes(state),
    );
    return item;
  };
  const copy = write('copyDraft', '', 'draftCopied', 1, 'DRAFT');
  const upgrade = write('upgradeDraft', '', 'draftUpgrade', 1, 'DRAFT');
  const saved = write('saveDraft', 'save', 'draftSaved', 2, 'DRAFT');
  const valid = write(
    'validateDraft',
    'validate',
    'draftValidated',
    3,
    'VALIDATED',
  );
  const failed = write(
    'trialFailed',
    'trial',
    'draftTrialFailed',
    4,
    'TRIAL_FAILED',
  );
  const tested = write('trialDraft', 'trial', 'draftTested', 4, 'TESTED');
  const published = write(
    'publishDraft',
    'publish',
    'draftPublished',
    5,
    'PUBLISHED',
  );
  assert.equal(copy.mode, 'COPY');
  assert.equal(upgrade.mode, 'UPGRADE');
  assert.notEqual(copy.templateId, upgrade.templateId);
  assert.notEqual(copy.draftId, upgrade.draftId);
  assert.equal(copy.sourceReleaseId, upgrade.sourceReleaseId);
  for (const item of [saved, valid, failed, tested, published]) {
    for (const key of [
      'draftId',
      'templateId',
      'sourceReleaseId',
      'revision',
      'mode',
      'pluginVersion',
    ])
      assert.equal(item[key], upgrade[key], key);
    assert.equal(item.confidenceMin, saved.confidenceMin);
    assert.equal(item.templateName, saved.templateName);
  }
  assert.equal(failed.trial.passed, false);
  assert.equal(tested.trial.passed, true);
  assert.deepEqual(published.trial, tested.trial);
  assert.deepEqual(tested.trial.events, ['APPEARED', 'LEFT']);
  const frames = tested.trial.samples;
  assert.deepEqual(
    frames.map((f) => f.sample),
    ['EMPTY', 'PERSON', 'EMPTY'],
  );
  assert.deepEqual(
    frames.map((f) => f.hasPerson),
    [false, true, false],
  );
  assert.equal(frames[0].sha256, frames[2].sha256);
  assert.notEqual(frames[0].sha256, frames[1].sha256);
  for (const hash of [
    tested.trial.modelSha256,
    tested.trial.graphSha256,
    ...frames.map((f) => f.sha256),
  ])
    assert.match(hash, /^[0-9a-f]{64}$/);
  const list = versionSample('draftsV2', 'GET', draftsRoute);
  assert.deepEqual(list.items, [copy]);
  assert.equal(list.total, 1);
  assert.deepEqual(
    list.versions.map((v) => [v.releaseId, v.current]),
    [
      [published.publishedReleaseId, true],
      [published.sourceReleaseId, false],
    ],
  );
  assert.notEqual(published.publishedReleaseId, published.sourceReleaseId);
});

test('historical releases remain visible without granting new starts', () => {
  const read = (key) => versionSample(key, 'GET', templateRoute).items;
  const [current, previous] = read('templatesAdminV2');
  const { versions } = versionSample('draftsV2', 'GET', draftsRoute);
  assert.equal(current.releaseId, versions[0].releaseId);
  assert.equal(previous.releaseId, versions[1].releaseId);
  assert.equal(previous.canUse, false);
  assert.deepEqual(read('templatesHistoryUse'), [
    { ...previous, canUse: false, canReview: false },
  ]);
  assert.deepEqual(read('templatesHistoryReview'), [
    { ...previous, canUse: false, canReview: true },
  ]);
  assert.deepEqual(read('templatesBothUse'), [
    { ...current, canUse: true },
    previous,
  ]);
});

const canvasRoute = `${itemRoute}/canvas`;
const releasedCanvasRoute = `${templateRoute}/{releaseId}/canvas`;
const organizedRoute = 'pipeline-tasks/organized';
const labelsRoute = 'pipeline-tasks/{taskId}/labels';

test('editable graphs accept only typed editor fields and preserve draft and release graphs', () => {
  const { schema: input } = pipelineOperation('post', canvasRoute).requestBody;
  assert.equal(input.additionalProperties, false);
  assert.deepEqual(
    new Set(input.required),
    new Set(['edges', 'expectedVersion', 'nodes', 'templateName']),
  );
  const { nodes, edges } = input.properties;
  assert.equal(nodes.maxItems, 5);
  assert.equal(edges.maxItems, 4);
  assert.equal(edges.items.additionalProperties, false);
  const variants = nodes.items.oneOf;
  assert.equal(variants.length, 5);
  const read = (key) => versionSample(key, 'GET', canvasRoute);
  const before = read('draftCanvas');
  const after = read('draftCanvasSaved');
  assert.deepEqual(after, versionSample('saveCanvas', 'POST', canvasRoute));
  assert.equal(after.draftId, before.draftId);
  assert.equal(after.version, before.version + 1);
  assert.equal(after.complete, true);
  assert.equal(read('draftCanvasPartial').complete, false);
  assert.equal(read('draftCanvasEmpty').nodes.length, 0);
  assert.equal(read('draftCanvasIsolated').complete, false);
  assert.equal(read('draftCanvasRepaired').complete, true);
  assert.equal(before.nodes.length, 4);
  assert.equal(after.nodes.length, 5);
  for (const node of after.nodes) {
    const matches = variants.filter((v) =>
      v.properties.id.enum.includes(node.id),
    );
    assert.equal(matches.length, 1);
    const [model] = matches;
    assert.equal(model.additionalProperties, false);
    assert.equal(model.properties.config.additionalProperties, false);
    checkFields(node, model, node.id);
  }
  assert.deepEqual(
    after.edges.map((e) => e.from),
    after.nodes.slice(0, -1).map((n) => n.id),
  );
  assert.deepEqual(
    after.edges.map((e) => e.to),
    after.nodes.slice(1).map((n) => n.id),
  );
  assert.ok(after.edges.every((e) => e.fromPort === e.toPort));
  for (const [key, graph] of [
    ['releaseCanvas', before],
    ['releaseCanvasV2', after],
  ]) {
    const view = versionSample(key, 'GET', releasedCanvasRoute);
    assert.deepEqual(view.nodes, graph.nodes);
    assert.deepEqual(view.edges, graph.edges);
  }
});

test('confidence filtering changes presence without losing the source score', () => {
  const low = versionSample('previewLow', 'POST', 'pipeline-tasks/preview');
  const filtered = versionSample(
    'previewFiltered',
    'POST',
    'pipeline-tasks/preview',
  );
  assert.equal(low.hasPerson, true);
  assert.equal(filtered.hasPerson, false);
  assert.equal(filtered.confidence, low.confidence);
  assert.equal(filtered.observedTime, low.observedTime);
  const trial = (key) => versionSample(key, 'POST', `${itemRoute}/trial`);
  const success = trial('trialCanvasPassed');
  const failed = trial('trialCanvasFiltered');
  assert.deepEqual(
    success,
    versionSample('detailCanvasPassed', 'GET', `${itemRoute}/detail`),
  );
  assert.deepEqual(
    failed,
    versionSample('detailCanvasFiltered', 'GET', `${itemRoute}/detail`),
  );
  assert.equal(success.state, 'TESTED');
  assert.equal(failed.state, 'TRIAL_FAILED');
  assert.notEqual(success.trial.graphSha256, failed.trial.graphSha256);
  assert.equal(
    success.trial.samples[1].confidence,
    failed.trial.samples[1].confidence,
  );
  assert.equal(failed.trial.samples[1].hasPerson, false);
  assert.deepEqual(failed.trial.events, []);
  const release = versionSample(
    'publishCanvas',
    'POST',
    `${itemRoute}/publish`,
  );
  assert.deepEqual(release.trial, success.trial);
  assert.equal(
    release.publishedReleaseId,
    versionSample('releaseCanvasV2', 'GET', releasedCanvasRoute).releaseId,
  );
});

test('task organization preserves selection, conditional label updates and review-only visibility', () => {
  const { parameters } = pipelineOperation('get', organizedRoute);
  assert.deepEqual(
    new Set(parameters.query.map((p) => p.name)),
    new Set(['groupName', 'pageNum', 'pageSize', 'releaseId', 'tag', 'taskId']),
  );
  const input = pipelineOperation('post', labelsRoute).requestBody.schema;
  assert.equal(input.additionalProperties, false);
  assert.equal(input.properties.expectedVersion.minimum, 0);
  assert.equal(input.properties.tags.uniqueItems, true);
  assert.equal(input.properties.tags.maxItems, 8);
  const tasks = (key) => versionSample(key, 'GET', organizedRoute).items;
  const [second, first] = tasks('organized');
  assert.notEqual(first.taskId, second.taskId);
  for (const [task, key] of [
    [first, 'start'],
    [second, 'startSecond'],
  ]) {
    assert.equal(
      task.taskId,
      versionSample(key, 'POST', 'pipeline-tasks').taskId,
    );
    assert.equal(task.labelVersion, 0);
  }
  for (const [write, read] of [
    ['saveLabels', 'organizedFirstTagged'],
    ['saveLabelsSecond', 'organizedSecondTagged'],
    ['clearLabels', 'organizedFirstCleared'],
  ]) {
    const expected = versionSample(write, 'POST', labelsRoute);
    const [actual] = tasks(read);
    for (const key of ['taskId', 'groupName', 'tags', 'labelVersion'])
      assert.deepEqual(actual[key], expected[key]);
  }
  const [cleared] = tasks('organizedFirstCleared');
  assert.equal(cleared.tags.length, 0);
  assert.equal(cleared.groupName, '');
  assert.ok(
    cleared.labelVersion > tasks('organizedFirstTagged')[0].labelVersion,
  );
  const [stopped] = tasks('organizedStopped');
  const [review] = tasks('organizedReview');
  assert.equal(stopped.canControl, false);
  assert.equal(stopped.canEditLabels, true);
  assert.equal(stopped.taskId, review.taskId);
  assert.equal(review.canEditLabels, false);
  assert.deepEqual(review.tags, stopped.tags);
});

test('vision pipeline examples retain required response headers', () => {
  for (const { id, path } of endpoints) {
    if (!path.startsWith('/api/v1/vision/pipeline-')) continue;
    const { responses } = spec.operations[id];
    for (const mock of snapshot.mocks) {
      if (mock.apiDetailId !== id || mock.replayOnly) continue;
      const { code, headers } = mock.response;
      const declared = responses.find((row) => row.code === code);
      for (const { name, required, schema } of declared.headers) {
        if (!required) continue;
        const values = headers
          .filter((h) => h.key.toLowerCase() === name.toLowerCase())
          .map((h) => h.value);
        const label = [path, code, name].join(' ');
        assert.equal(values.length, 1, label);
        if (schema.enum) assert.ok(schema.enum.includes(values[0]), label);
      }
    }
  }
});

test('vision pipeline operations have formal examples for every declared status', () => {
  const operations = endpoints.filter(({ path }) =>
    path.startsWith('/api/v1/vision/pipeline-'),
  );
  const orchestration = new Set([
    pipelineOperation('get', canvasRoute).id,
    pipelineOperation('get', organizedRoute).id,
    pipelineOperation('get', releasedCanvasRoute).id,
    pipelineOperation('post', canvasRoute).id,
    pipelineOperation('post', labelsRoute).id,
  ]);
  assert.equal(orchestration.size, 5);
  const legacy = operations.filter(({ id }) => !orchestration.has(id));
  const original = legacy.filter(
    ({ path }) => !path.startsWith('/api/v1/vision/pipeline-templates/drafts'),
  );
  assert.equal(original.length, 11);
  assert.equal(legacy.length - original.length, 7);
  for (const { id, path } of operations) {
    const { auth, responses } = spec.operations[id];
    assert.equal(auth, 'bearer', path);
    const statuses = new Set();
    for (const mock of snapshot.mocks.filter((m) => m.apiDetailId === id)) {
      if (mock.replayOnly) continue;
      const { code, bodyType, bodyData } = mock.response;
      const declared = responses.find((r) => r.code === code);
      assert.ok(declared, `Unexpected HTTP ${code} for ${path}`);
      statuses.add(code);
      if (path.endsWith('/original') && code === 200) {
        assert.equal(declared.contentType, 'binary');
        assert.equal(bodyType, 'raw');
        assert.ok(bodyData.startsWith('/9j/'), 'Missing JPEG signature');
        continue;
      }
      assert.equal(bodyType, 'json', path);
      const body = JSON.parse(bodyData);
      checkFields(body, declared.schema, `Mock ${mock.id}`);
      assert.equal(body.code, code === 200 ? 0 : code, path);
      if (code !== 200) assert.ok(!Object.hasOwn(body, 'data'), path);
    }
    assert.deepEqual(statuses, new Set(responses.map((r) => r.code)), path);
    for (const code of [200, 401, 403, 503])
      assert.ok(statuses.has(code), path);
  }
});

test('formal JSON responses satisfy declared fields, types, enums and nullability', (t) => {
  const active = new Set(
    Object.entries(snapshot.bindings)
      .filter(
        ([key]) =>
          !/^(?:page:(?:SyntheticFaceRoute|Vision\w+|TianyanWorkbench)|legacy:vision-tasks-smoke):/.test(
            key,
          ),
      )
      .map(([, id]) => id),
  );
  const byId = new Map(endpoints.map((e) => [e.id, e]));
  let checked = 0;
  for (const { id, apiDetailId, response, replayOnly } of snapshot.mocks) {
    if (!active.has(id) || replayOnly || response.bodyType !== 'json') continue;
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(
        byId.get(apiDetailId).path,
      )
    )
      continue;
    const { responses } = spec.operations[apiDetailId];
    const { schema: model } = responses.find((r) => r.code === response.code);
    checkFields(JSON.parse(response.bodyData), model, `Mock ${id}`);
    checked++;
  }
  assert.ok(checked > 0);
  t.diagnostic(`${checked} formal JSON responses`);
});

test('successful component and preview bindings use complete contract responses', () => {
  const mocks = new Map(snapshot.mocks.map((m) => [m.id, m]));
  const routes = new Map(endpoints.map((e) => [e.id, e.path]));
  for (const [key, id] of Object.entries(snapshot.bindings)) {
    if (!/^(?:component|preview|sample):/.test(key)) continue;
    const { apiDetailId, response, replayOnly } = mocks.get(id);
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(
        routes.get(apiDetailId),
      )
    )
      continue;
    if (!replayOnly || response.code >= 400) continue;
    assert.ok(
      response.bodyType === 'json' && JSON.parse(response.bodyData).code > 0,
      key,
    );
  }
});
