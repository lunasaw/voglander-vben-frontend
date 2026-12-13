import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

import { chromium } from 'playwright';

import { digest } from '../page-suite.mjs';
import { launchOptions } from '../pages/runtime.mjs';
import { bundle } from './bundle.mjs';
import {
  origin,
  responseBytes,
  verifyRequest,
  verifyResponseSchema,
  verifyResult,
} from './check.mjs';
import { catalog, promoted, snapshot } from './input.mjs';
import { returnTypes } from './returns.mjs';

const [report, suite = 'all', ...selected] = process.argv.slice(2);
assert.ok(
  ['all', 'preview', 'promotions', 'requestCases'].includes(suite),
  'Expected preview, requestCases, promotions or all',
);
assert.ok(
  suite !== 'all' || selected.length === 0,
  'Choose a suite before selecting IDs',
);
assert.ok(report, 'Pass a fresh private JSON output path');
const source = snapshot();
const inventory = catalog(source);
const requested = new Set(selected.map(Number));
const candidates =
  suite === 'promotions' ||
  (suite === 'all' && Object.keys(source.promotions).length > 0)
    ? promoted(source, inventory)
    : [];
const rows = [...inventory, ...candidates].filter((r) => {
  if (suite === 'promotions' && !r.promotionSuite) return false;
  if (suite === 'all') return true;
  if (suite === 'preview' && r.caseId) return false;
  if (suite === 'requestCases' && !r.caseId) return false;
  return requested.size === 0 || requested.has(r.caseId ?? r.id);
});
assert.ok(
  rows.length > 0 && (requested.size === 0 || rows.length === requested.size),
  'Unregistered endpoint or request case ID',
);
const directory = new URL('.', import.meta.url);
const testsSha256 = digest(
  readdirSync(directory)
    .filter((name) => name.endsWith('.mjs'))
    .toSorted()
    .map((name) => `${name} ${digest(readFileSync(new URL(name, directory)))}`)
    .join('\n'),
);
const compareReturn = returnTypes();
const script = await bundle();
const browser = await chromium.launch(launchOptions);
const results = [];
let current;
let blocked = 0;

function level(row) {
  if (row.fn === 'projectReplayLocator' && !row.input.grant) return 'static';
  if (row.fn === 'evidenceMediaUrl' || row.id === 547_581_539)
    return 'url-transport';
  if (row.fn === 'buildMediaPreviewUrls' && row.method === 'POST')
    return 'expression';
  if (row.fn === 'buildMediaPreviewUrls' || row.id === 547_557_941)
    return 'url-transport';
  if (row.kind === 'sse') return 'sse';
  return row.file.endsWith('.vue') ? 'expression' : 'export';
}

function missingInput(row) {
  if (row.input.pathname.includes('{')) return 'path';
  if (
    row.endpoint.parameters.header.some(
      (h) => h.required && h.name === 'Idempotency-Key',
    ) &&
    !row.input.key
  )
    return 'idempotency';
  if (
    row.input.body === undefined &&
    row.endpoint.requestBody.required &&
    row.endpoint.requestBody.type === 'application/json' &&
    !(
      row.input.kind ||
      row.input.action ||
      row.input.subject ||
      row.input.enabled !== undefined
    )
  )
    return 'body';
  return undefined;
}

async function replay(page, row) {
  const {
    id,
    entry,
    file,
    fn,
    path,
    method,
    input,
    response,
    args,
    kind,
    provenance,
  } = row;
  const record = {
    id,
    caseId: row.caseId,
    method,
    path,
    file,
    entry,
    kind,
    level: level(row),
    provenance,
    ...response.apifox,
    status: response.status,
    code: response.body?.code,
    ref: input.ref,
    caseSource: input.caseSource,
    phase: row.promotionSuite ? 'promotions' : 'baseline',
    promotedFrom: row.promotedFrom,
    injected: input.injected,
    variables: input.variables,
    openCase: input.openCase,
    adaptation: input.adaptation,
    projections: input.refs,
    symbolic: input.symbolic,
    calls: [],
    schema: verifyResponseSchema(row),
    issues: [],
  };
  if (response.sha256) {
    record.mediaSha256 = digest(responseBytes(row));
    assert.equal(
      record.mediaSha256,
      response.sha256,
      `Wrong media SHA-256 for ${id}`,
    );
  }
  const missing = missingInput(row);
  if (record.level === 'static' || missing) {
    record.omitted = missing ?? 'no-real-url-sample';
    return record;
  }
  current = { row, record };
  try {
    const result = await page.evaluate((probe) => globalThis.probe(probe), {
      id,
      entry,
      file,
      fn,
      path,
      method,
      input,
      args,
      kind,
    });
    if (result.componentLimit !== undefined) {
      record.componentLimit = result.componentLimit;
      record.requestLimit = Number(input.query.size);
      record.cursor = Boolean(input.query.before);
      if (record.requestLimit !== record.componentLimit)
        record.level = 'expression-parameterized';
    }
    if (record.calls.length !== 1) record.issues.push('request-count');
    for (const call of record.calls) record.issues.push(...call.issues);
    record.issues.push(...verifyResult(row, result));
    if (record.level === 'export') record.declared = compareReturn(row, result);
    record.outcome = 'resolved';
    if (result.rejected) {
      record.outcome = 'rejected';
      const statusChecked = result.status !== undefined;
      const codeChecked =
        result.code !== undefined && record.code !== undefined;
      record.rejection = {
        statusChecked,
        codeChecked,
        ...(statusChecked && {
          statusMatched: result.status === response.status,
        }),
        ...(codeChecked && {
          codeMatched: String(result.code) === String(record.code),
        }),
      };
    }
    if (
      result.rejected &&
      result.category &&
      [
        'AbortError',
        'ApiRequestError',
        'Error',
        'ReferenceError',
        'SyntaxError',
        'TypeError',
      ].includes(result.category)
    )
      record.category = result.category;
    return record;
  } finally {
    current = undefined;
  }
}

try {
  for (const cases of [
    rows.filter((r) => !r.caseId && !r.promotionSuite),
    rows.filter((r) => r.promotionSuite),
    rows.filter((r) => r.caseId),
  ]) {
    if (cases.length === 0) continue;
    const context = await browser.newContext({
      serviceWorkers: 'block',
      locale: 'zh-CN',
    });
    await context.routeWebSocket('**/*', (ws) => {
      blocked++;
      return ws.close();
    });
    let bootstrap = true;
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (
        bootstrap &&
        request.url() === `${origin}/` &&
        request.isNavigationRequest()
      ) {
        bootstrap = false;
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8">',
        });
      }
      if (!current) {
        blocked++;
        return route.abort();
      }
      const { row, record } = current;
      const call = verifyRequest(row, request);
      record.calls.push(call);
      if (
        record.calls.length !== 1 ||
        call.issues.some((e) => ['method', 'origin', 'path'].includes(e))
      ) {
        blocked++;
        return route.abort();
      }
      const { status, contentType } = row.response;
      return route.fulfill({
        status,
        contentType,
        body: responseBytes(row),
        headers: { 'Cache-Control': 'no-store' },
      });
    });
    const page = await context.newPage();
    page.on('pageerror', () => {
      blocked++;
    });
    const instant = inventory.find(
      (r) => r.fn === 'getReplayLocator' && r.caseId,
    )?.input.event?.acceptedAtMs;
    if (instant) await page.clock.setFixedTime(new Date(instant));
    await page.goto(origin);
    await page.addScriptTag({ content: script });
    assert.equal(
      await page.evaluate(() => typeof globalThis.probe),
      'function',
      'Client bundle did not start',
    );
    for (const row of cases) {
      const key = row.caseId ?? row.id;
      if (process.env.VOG_CLIENT_TRACE === '1')
        process.stderr.write(`client ${key}\n`);
      const timeout = setTimeout(() => {
        process.stderr.write(`Client timeout for ${key}\n`);
        void page.close();
      }, 15_000);
      try {
        results.push(await replay(page, row));
      } finally {
        clearTimeout(timeout);
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}

function summarize(results) {
  const tally = (key) =>
    Object.fromEntries(
      Object.entries(Object.groupBy(results, (r) => r[key])).map(([k, v]) => [
        k,
        v.length,
      ]),
    );
  return {
    total: results.length,
    endpoints: new Set(results.map((r) => r.id)).size,
    requests: results.reduce((count, r) => count + r.calls.length, 0),
    symbolic: results.filter((r) => r.symbolic).length,
    injected: results.filter((r) => r.injected).length,
    variables: results.filter((r) => r.variables).length,
    variableNames: new Set(results.flatMap((r) => r.variables ?? [])).size,
    mediaHashes: results.filter((r) => r.mediaSha256).length,
    levels: tally('level'),
    source: tally('provenance'),
    omitted: results.filter((r) => r.omitted).length,
    issues: results.filter((r) => r.issues.length).length,
    schema: results.filter((r) => r.schema.length).length,
    returnTypes: results.filter((r) => r.declared?.issues?.length).length,
    directConflicts: results.filter((r) => r.declared?.direct?.length).length,
    checkedTypes: results.filter((r) => r.declared?.checked).length,
    untyped: results.filter((r) => r.declared?.checked === false).length,
  };
}
const summary = {
  blocked,
  preview: summarize(
    results.filter((r) => !r.caseId && r.phase === 'baseline'),
  ),
  promotions: summarize(results.filter((r) => r.phase === 'promotions')),
  candidates: summarize(results.filter((r) => r.promotedFrom)),
  requestCases: summarize(results.filter((r) => r.caseId)),
};
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
  cwd: new URL('.', import.meta.url),
}).trim();
writeFileSync(
  report,
  `${JSON.stringify({ source: source.source, commit, testsSha256, suite, summary, results }, null, 2)}\n`,
  { mode: 0o600, flag: 'wx' },
);
process.stdout.write(`${JSON.stringify(summary)}\n`);
if (
  blocked ||
  results.some(
    (r) =>
      r.omitted ||
      r.symbolic ||
      r.issues.length > 0 ||
      r.schema.length > 0 ||
      (r.declared?.issues?.length ?? 0) > 0 ||
      (r.declared?.direct?.length ?? 0) > 0,
  )
)
  process.exitCode = 1;
