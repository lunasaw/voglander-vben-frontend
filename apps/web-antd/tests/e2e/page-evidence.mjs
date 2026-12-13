import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { checkPng, digest, fileName } from './page-suite.mjs';

// Decode in a separate offline blank page. No application code or dependencies
// are loaded here. Exact RGBA comparison also handles different PNG encoders.
export async function pixelDiff(page, expected, actual) {
  if (expected.equals(actual)) return { pixels: 0 };
  const result = await page.evaluate(
    async ([before, after]) => {
      const decode = async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        return image;
      };
      const a = await decode(before);
      const b = await decode(after);
      const canvas = document.createElement('canvas');
      const w = (canvas.width = Math.max(a.width, b.width));
      const h = (canvas.height = Math.max(a.height, b.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const rgba = (image) => {
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, w, h);
      };
      const base = new Uint32Array(rgba(a).data.buffer);
      const output = rgba(b);
      const now = new Uint32Array(output.data.buffer);
      let pixels = 0;
      for (let i = 0; i < now.length; i++) {
        const x = i % w;
        const y = Math.floor(i / w);
        if (
          base[i] !== now[i] ||
          (x < a.width && y < a.height) !== (x < b.width && y < b.height)
        ) {
          pixels++;
          output.data.set([230, 20, 65, 255], i * 4);
        } else output.data[i * 4 + 3] = 65;
      }
      if (!pixels) return { pixels };
      ctx.putImageData(output, 0, 0);
      return { pixels, diff: canvas.toDataURL().split(',')[1] };
    },
    [expected.toString('base64'), actual.toString('base64')],
  );
  return result.diff
    ? { pixels: result.pixels, diff: Buffer.from(result.diff, 'base64') }
    : result;
}

function save(dir, file, data) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), data, { flag: 'wx' });
  return file;
}

function evidence(job, dir, row) {
  const { images } = row;
  const { p, scenario, width, height } = job;
  const area = scenario.kind === 'defect' ? 'defects' : 'candidates';
  const target = (name) => p.folder + fileName(scenario, name, width, height);
  let pending;
  return {
    async onFailure(page) {
      if (!scenario.paired) return;
      const buffer = await page.screenshot({
        animations: 'disabled',
        caret: 'hide',
      });
      checkPng(buffer, 'failed viewport');
      row.failureViewport = save(dir, `failed/${target('failure')}`, buffer);
      row.failureViewportSha256 = digest(buffer);
    },
    onViewport({ name, buffer }) {
      assert.ok(
        !pending && scenario.snapshots[images.length] === name,
        'Missing or unordered viewport',
      );
      checkPng(buffer, name);
      assert.ok(
        buffer.readUInt32BE(16) === width && buffer.readUInt32BE(20) === height,
        'Wrong viewport size',
      );
      pending = { name, buffer };
    },
    onCapture({ name, buffer, scope }) {
      assert.ok(
        ['locator', 'viewport'].includes(scope),
        'Unknown capture scope',
      );
      assert.equal(pending?.name, name, 'Missing viewport evidence');
      checkPng(buffer, name);
      if (scope === 'viewport')
        assert.ok(
          buffer.equals(pending.buffer),
          'Viewport capture does not match its evidence',
        );
      const file = target(name);
      const actual = save(dir, `${area}/${file}`, buffer);
      const viewport = pending.buffer.equals(buffer)
        ? actual
        : save(dir, `${area}/viewports/${file}`, pending.buffer);
      images.push({
        name,
        actual,
        viewport,
        scope,
        compared: false,
        viewportCompared: false,
        actualSha256: digest(buffer),
        viewportSha256: digest(pending.buffer),
        status: 'evidence',
      });
      pending = undefined;
    },
  };
}

export async function compareApproved(job, dir, image, compare) {
  const { p, scenario, width, height } = job;
  assert.notEqual(scenario.kind, 'defect', 'Defects have no approved baseline');
  const file = fileName(scenario, image.name, width, height);
  image.baselineSha256 = p.snapshots[file];
  if (!image.baselineSha256) {
    image.status = 'missing';
    return;
  }
  const baseline = readFileSync(
    p.references?.[file] ?? join(dirname(p.flow), 'snapshots', file),
  );
  assert.equal(
    digest(baseline),
    image.baselineSha256,
    'Baseline changed during run',
  );
  const { pixels, diff } = await compare(
    baseline,
    readFileSync(join(dir, image.actual)),
  );
  assert.ok(Number.isInteger(pixels) && pixels >= 0, 'Invalid comparison');
  image.pixels = pixels;
  image.compared = true;
  image.viewportCompared = image.scope === 'viewport';
  image.status = pixels ? 'different' : 'matched';
  if (pixels) {
    image.diff = save(dir, `diff/${p.folder}${file}`, diff);
    image.expected = save(dir, `expected/${p.folder}${file}`, baseline);
  }
}

function authorizedStream({ scenario, p }, item) {
  return (
    !scenario.denied &&
    p.events?.includes(item?.path) &&
    p.eventTopics?.includes(item.topics) &&
    typeof item.reconnect === 'boolean'
  );
}

// Distinct selectors can share a URL. Their poll counters and clocks are
// independent, keyed by the response IDs from the scenario.
function requestEvidence({ p, scenario }, requests) {
  if (!Array.isArray(requests))
    return { error: 'Unexpected request', evidence: [] };
  const queue = [...scenario.responses];
  const polls = new Map();
  let error;
  const evidence = requests.map((request) => {
    const { id, method, path, pollElapsedMs } = request ?? {};
    const item = (p.bound?.get(scenario.id)?.contract ?? p.contract).responses[
      id
    ];
    if (
      !scenario.responses.includes(id) ||
      item?.method !== method ||
      item?.path !== path
    ) {
      error ??= 'Unexpected request';
      return { id: '[unexpected]' };
    }
    const entry = {
      id,
      method,
      path,
      ...(item.hold === 'stream' && { heldUntilClose: true }),
    };
    const index = queue.indexOf(id);
    if (index !== -1) queue.splice(index, 1);
    else if (item.repeat !== true || method !== 'GET') {
      error ??= 'Repeated request';
      return entry;
    }
    if (index !== -1 || item.pollIntervalMs === undefined) {
      if (Object.hasOwn(request, 'pollElapsedMs'))
        error ??= 'Unexpected poll request';
      return entry;
    }
    const last = polls.get(id) ?? { count: 0, elapsed: 0 };
    const count = last.count + 1;
    if (
      !Number.isSafeInteger(pollElapsedMs) ||
      pollElapsedMs < count * item.pollIntervalMs ||
      pollElapsedMs < last.elapsed
    ) {
      error ??= 'Unexpected poll request';
      polls.set(id, { count, elapsed: Infinity });
      return entry;
    }
    polls.set(id, { count, elapsed: pollElapsedMs });
    return { ...entry, pollElapsedMs };
  });
  if (queue.length > 0) error ??= 'Unused responses';
  if (
    scenario.requirePoll !== undefined &&
    !Number.isSafeInteger(polls.get(scenario.requirePoll)?.elapsed)
  )
    error ??= 'Missing required poll';
  return { evidence, error };
}

export function checkOutcome(job, result, images) {
  const { scenario, width } = job;
  assert.ok(
    Array.isArray(scenario.steps) &&
      scenario.steps.length > 0 &&
      scenario.steps.every((s) => typeof s === 'string' && s.trim()) &&
      new Set(scenario.steps.map((s) => s.trim())).size ===
        scenario.steps.length,
    'Missing or duplicate steps',
  );
  assert.deepEqual(
    result.steps,
    scenario.steps,
    'Incomplete or reordered steps',
  );
  assert.ok(
    Array.isArray(result.assertions) &&
      result.assertions.some((a) => scenario.steps.includes(a.step)) &&
      result.assertions.every(
        (a) =>
          a.status === 'passed' &&
          (a.step === null || scenario.steps.includes(a.step)) &&
          /^to[A-Z]\w*$/.test(a.matcher),
      ),
    'Missing, failed or pending business assertion',
  );
  assert.deepEqual(result.errors, [], 'Execution errors');
  assert.ok(
    (result.subscriptions ?? []).every((item) => authorizedStream(job, item)),
    'Unauthorized event subscription',
  );
  assert.deepEqual(
    result.snapshots,
    scenario.snapshots,
    'Incomplete snapshot sequence',
  );
  assert.deepEqual(
    images.map((image) => image.name),
    scenario.snapshots,
    'Missing screenshot evidence',
  );
  const { error } = requestEvidence(job, result.requests);
  if (error) assert.fail(error);
  if (scenario.kind !== 'defect') {
    assert.equal(result.status, 'passed', 'Regular case did not pass');
    assert.ok(!result.checkpoint, 'Unexpected defect checkpoint');
    return;
  }
  const c = result.checkpoint;
  assert.ok(
    c &&
      c.step === scenario.step &&
      c.step === result.steps.at(-1) &&
      c.id === scenario.checkpoint &&
      c.subject === scenario.subject &&
      c.expected === scenario.expected,
    'Defect checkpoint mismatch',
  );
  if (!scenario.widths.includes(width)) {
    assert.ok(
      result.status === 'control' && c.actual === c.expected,
      'New failure on control viewport',
    );
  } else if (scenario.manual)
    assert.equal(result.status, 'pending-review', 'Needs manual review');
  else if (c.actual === c.expected)
    assert.equal(result.status, 'unexpected-recovery', 'Recovery needs review');
  else
    assert.ok(
      result.status === 'reproduced' && c.actual === scenario.observed,
      'Different defect',
    );
}

// Keep only static route words. Unknown IDs, query values and raw errors may contain secrets.
function requestFailure(text) {
  const match = text.match(
    /^Unexpected request (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) [^/\s]*(\/[^?#\s]*)/,
  );
  if (!match) return null;
  const path = match[2]
    .split('/')
    .map((part) =>
      !part ||
      /^(?:api|v\d+|auth|login|user|info|list|system|menu|permissions|stream|events|device|settings|image|media)$/.test(
        part,
      )
        ? part
        : ':value',
    )
    .join('/');
  return `Unexpected request ${match[1]} ${path}`;
}

function errorCategory(message) {
  const text = String(message);
  const request = requestFailure(text);
  if (request) return request;
  const reason = text.match(
    /^(?:Page error|Missing or incorrect Apifox binding|Unexpected session authorization|Reset did not restore the initial request|Unauthorized event subscription|Unexpected Apifox request variant|Unexpected (?:WebSocket|request|poll request)|Repeated request|Missing required poll|Unused responses|Unreleased responses|Route handler failed|Different (?:defect|assertion|checkpoint|failure)|New failure on control viewport|Missing (?:screenshots|captures|evidence)|No business steps executed|Missing login request|Incorrect synthetic login payload|Unexpected event stream parameters|Rejected or pending assertion|Executed steps differ from the scenario|Duplicate business step|Incomplete or reordered steps|Missing, failed or pending business assertion|Missing or duplicate steps|Incomplete snapshot sequence|Missing screenshot evidence|Locator capture hidden or outside viewport|Unexpected step|Unfinished step|No business matcher|Browser session timed out|Unexpected (?:login|bootstrap|SSE)|Unfinished assertion)/i,
  );
  if (reason) return reason[0];
  const matcher = text.match(/\bto[A-Z]\w+\b/);
  if (matcher) return `Assertion ${matcher[0]}`;
  if (/assertion|expect\(/i.test(text)) return 'Assertion failed';
  if (/timeout|timed out|exceeded 90 seconds/i.test(text)) return 'Timeout';
  return 'Scenario assertion or execution failed';
}

export function jobDescription({ p, scenario, width, height }) {
  return {
    page: p.route.id,
    path: p.route.path,
    caseId: scenario.id,
    ...(scenario.paired && {
      scope:
        scenario.scope ?? (scenario.compatibility ? 'compatibility' : 'paired'),
    }),
    title: scenario.title,
    kind: scenario.kind,
    width,
    height,
    issue: scenario.issue,
    owner: scenario.kind === 'defect' ? 'frontend' : undefined,
    status: 'not-run',
    interaction: 'not-run',
    visual: 'not-run',
    images: [],
    unreachedSteps: scenario.steps,
    unreachedSnapshots: scenario.snapshots,
  };
}

export async function executeJob(job, dir, play, compare) {
  const { scenario } = job;
  const row = jobDescription(job);
  const started = Date.now();
  let result;
  let phase = 'interaction';
  try {
    result = await play(evidence(job, dir, row));
    phase = 'verification';
    checkOutcome(job, result, row.images);
    row.interaction = result.status;
    row.status = result.status;
    if (scenario.kind === 'defect') row.visual = 'evidence';
    else {
      phase = 'visual';
      for (const image of row.images)
        await compareApproved(job, dir, image, compare);
      row.visual = row.images.every((image) => image.status === 'matched')
        ? 'matched'
        : 'failed';
      if (row.visual === 'failed') {
        row.status = 'failed';
        row.failedStep = 'visual';
        row.errors = row.images
          .filter((img) => img.status !== 'matched')
          .map((img) => `${img.name} · ${img.status}`);
      }
    }
  } catch (error) {
    if (error.message === 'Browser session timed out') row.disconnected = true;
    result = error.result ?? result;
    row.status = 'failed';
    if (phase === 'visual') row.visual = 'failed';
    else row.interaction = 'failed';
    const mismatch = scenario.steps.find(
      (step, index) => result?.steps?.[index] !== step,
    );
    const matcher = result?.assertions?.find((a) => a.status !== 'passed');
    const activeStep = result?.failedStep ?? matcher?.step;
    row.failedStep = scenario.steps.includes(activeStep) ? activeStep : phase;
    if (mismatch) row.nextExpectedStep = mismatch;
    const errors = result?.errors?.length ? result.errors : [error.message];
    row.errors = errors.map((message) => errorCategory(message));
  }
  if (result) {
    const stepLabel = (step) =>
      scenario.steps.includes(step) ? step : '未登记步骤';
    row.steps = result.steps?.map((step) => stepLabel(step)) ?? [];
    row.unreachedSteps = scenario.steps.filter(
      (step) => !row.steps.includes(step),
    );
    row.requests = requestEvidence(job, result.requests ?? []).evidence;
    row.blocked = result.blocked;
    row.rejections = result.rejections;
    row.bootstrap = result.bootstrap;
    row.apifox = result.apifox;
    row.subscriptions = (result.subscriptions ?? [])
      .filter((item) => authorizedStream(job, item))
      .map(({ path, topics, reconnect }) => ({ path, topics, reconnect }));
    row.measurements = result.measurements
      ?.filter(
        ({ value }) => Number.isFinite(value) || typeof value === 'boolean',
      )
      .map(({ step, name, value }) => ({ step: stepLabel(step), name, value }));
    row.assertions = result.assertions?.map(({ step, matcher, status }) => ({
      step: step === null ? null : stepLabel(step),
      matcher: /^to[A-Z]\w*$/.test(matcher) ? matcher : 'unknown',
      status: ['failed', 'passed', 'pending', 'rejected'].includes(status)
        ? status
        : 'unknown',
    }));
    if (result.checkpoint && scenario.kind === 'defect') {
      const { id, subject, step, actual, expected } = result.checkpoint;
      // A failing assertion may contain raw DOM text. Only approved labels and
      // non-sensitive scalar measurements belong in a reusable report.
      const safe = (value) =>
        typeof value === 'boolean' ||
        Number.isFinite(value) ||
        value === scenario.observed ||
        value === scenario.expected
          ? value
          : '[redacted]';
      row.checkpoint = {
        id: id === scenario.checkpoint ? id : '[unexpected]',
        step: stepLabel(step),
        subject: subject === scenario.subject ? subject : '[unexpected]',
        expected: safe(expected),
        actual: safe(actual),
      };
    }
  }
  row.unreachedSnapshots = scenario.snapshots.filter(
    (name) => !row.images.some((img) => img.name === name),
  );
  row.durationMs = Date.now() - started;
  return row;
}
