import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { makeIndex } from '../apps/web-antd/tests/e2e/apifox-cloud.mjs';
import {
  loadApifox,
  loadBundledApifox,
} from '../apps/web-antd/tests/e2e/apifox.mjs';
import { digest } from '../apps/web-antd/tests/e2e/page-suite.mjs';
import { versionOf } from './freeze-apifox.mjs';

const [file, expected, output] = process.argv.slice(2);
assert.ok(
  file && /^[a-f0-9]{64}$/.test(expected),
  'Usage: pnpm apifox:import <reviewed-export.json> <sha256> [new-bundle-directory]',
);
const { source, endpoints, mocks, bindings, preview, spec } = loadApifox(
  file,
  expected,
);
const { projectId, branchId, version, sha256: exportSha256 } = source;
const metadata = { projectId, branchId, version, exportSha256 };
const login = endpoints.find(
  (op) => op.path === '/auth/login' && op.method.toUpperCase() === 'POST',
);
assert.ok(login, 'Missing Apifox login endpoint');

// Only accept the reviewed structural projection and fixed responses.
assert.equal(
  version,
  versionOf({ projectId, branchId, endpoints, mocks, bindings, preview, spec }),
  'Review a new freeze after modifying any input',
);
assert.ok(
  spec?.operations && spec.definitions,
  'Expected the shared Apifox schema',
);
const contract = {
  ...metadata,
  endpoints: endpoints.map(({ id, method, path, parameters }) => ({
    id,
    method,
    path,
    parameters: {
      path: parameters.path.map(({ name, schema }) => ({
        name,
        schema: { pattern: schema?.pattern },
      })),
    },
  })),
  mocks: mocks.map(({ id, apiDetailId, conditions, response, replayOnly }) => {
    const {
      code,
      bodyType,
      bodyData,
      headers,
      disableMockJs,
      disableTemplating,
    } = response;
    assert.ok(
      disableMockJs === true && disableTemplating === true,
      `Expected fixed Apifox response ${id}`,
    );
    return {
      id,
      apiDetailId,
      replayOnly,
      conditions: conditions
        .filter(
          (c) => apiDetailId === login.id && c.enable && c.location === 'body',
        )
        .map(({ location, enable, comparison, name, value }) => ({
          location,
          enable,
          comparison,
          name,
          value,
        })),
      response: {
        code,
        bodyType,
        bodyData,
        headers: headers
          .filter(
            (h) =>
              /^(?:content-type|content-transfer-encoding|content-disposition|cache-control|x-fixture-sha256)$/i.test(
                h.key,
              ) ||
              (/^x-content-type-options$/i.test(h.key) &&
                h.value === 'nosniff'),
          )
          .map(({ key, value }) => ({ key, value })),
      },
    };
  }),
  bindings,
  preview: {
    login: preview.login,
    routes: preview.routes.map(({ method, path, id, key }) => ({
      method,
      path,
      id,
      key,
    })),
    transitions: preview.transitions.map(([write, read]) => [write, read]),
  },
  spec,
};

const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;
const json = serialize(contract);
const sha256 = digest(json);
const directory = join(
  import.meta.dirname,
  '../apps/web-antd/tests/e2e/apifox',
);
mkdirSync(directory, { recursive: true });
const stage = mkdtempSync(join(directory, '.import-'));
try {
  const candidate = join(stage, 'contract.json');
  writeFileSync(candidate, json);
  writeFileSync(join(stage, 'lock.json'), serialize({ ...metadata, sha256 }));
  const locked = loadBundledApifox(pathToFileURL(`${stage}/`));
  const index = 'apifox-cloud-index.json';
  writeFileSync(
    join(stage, index),
    serialize(makeIndex(readFileSync(file), locked)),
  );
  // Check all registered bindings and offline routes before replacing the reviewed set.
  execFileSync(
    process.execPath,
    [
      '--test',
      'scripts/check-offline.mjs',
      'apps/web-antd/tests/e2e/apifox.test.mjs',
    ],
    {
      cwd: join(import.meta.dirname, '..'),
      env: {
        ...process.env,
        VOG_APIFOX_CONTRACT: candidate,
        VOG_APIFOX_SHA256: sha256,
      },
      stdio: 'inherit',
    },
  );
  if (output) {
    mkdirSync(output, { mode: 0o700 });
    for (const name of ['contract.json', 'lock.json'])
      writeFileSync(join(output, name), readFileSync(join(stage, name)), {
        flag: 'wx',
      });
  }
  for (const name of ['contract.json', 'lock.json'])
    renameSync(join(stage, name), join(directory, name));
  renameSync(join(stage, index), join(directory, '..', index));
  console.log({ ...metadata, sha256 });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
