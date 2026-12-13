import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import process from 'node:process';

// PR descriptions are untrusted input. A release cannot be narrowed by a
// page marker or manual parameter. Missing dev input never means "all".
export function scope(event, ref, payload) {
  const pr = event === 'pull_request';
  assert.ok(pr || event === 'push' || event === 'workflow_dispatch');
  const branch = pr ? payload.pull_request.base.ref : ref;
  if (branch === 'main' || branch === 'master')
    return { mode: 'release', page: '' };
  assert.ok(event === 'workflow_dispatch' || (pr && branch === 'dev'));
  let page = payload.inputs?.page;
  if (pr) {
    const markers = (payload.pull_request.body ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^Page-ID:/i.test(line));
    assert.equal(markers.length, 1, 'Specify exactly one Page-ID in the PR');
    page = markers[0].slice('Page-ID:'.length).trim();
  }
  assert.ok(
    typeof page === 'string' && /^[A-Za-z][A-Za-z0-9-]*$/.test(page),
    'Invalid single-page ID',
  );
  return { mode: 'single', page };
}

if (import.meta.main) {
  const env = process.env;
  const { mode, page } = scope(
    env.GITHUB_EVENT_NAME,
    env.GITHUB_REF_NAME,
    JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')),
  );
  appendFileSync(env.GITHUB_ENV, `PAGE_SCOPE=${mode}\nPAGE_ID=${page}\n`);
  process.stdout.write(`Page scope: ${mode} ${page}\n`);
}
