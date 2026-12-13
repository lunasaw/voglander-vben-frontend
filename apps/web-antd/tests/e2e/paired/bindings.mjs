import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

import { digest } from '../page-suite.mjs';

export function fromApifox(
  snapshot,
  key,
  method,
  path,
  status = 200,
  code = 0,
) {
  const record = snapshot.response(key, method, path.slice(4));
  assert.equal(record.status, status, `HTTP status mismatch ${key}`);
  const binary = {
    'pair:plugin:clip': 'video/mp4',
    'pair:tianyan:png': 'image/png',
    'pair:tianyan:pngB': 'image/png',
    'pair:tianyan:pngC': 'image/png',
    'pair:vision:jpeg': 'image/jpeg',
  };
  if (Object.hasOwn(binary, key)) {
    assert.equal(record.contentType, binary[key]);
    const headers = snapshot.mocks.find((m) => m.id === record.apifox.mockId)
      .response.headers;
    const header = (name) =>
      headers.find((h) => h.key.toLowerCase() === name)?.value;
    assert.equal(header('content-transfer-encoding'), 'base64');
    assert.equal(
      digest(Buffer.from(record.text, 'base64')),
      header('x-fixture-sha256'),
    );
    record.base64 = record.text;
    delete record.text;
  } else if (key === 'pair:plugin:streamIdle') {
    assert.ok(record.contentType.startsWith('text/event-stream'));
    assert.ok(
      record.text.trim().length > 0 &&
        !record.text.includes('event: vision-detected'),
    );
  } else if (
    key.startsWith('pair:plugin:') &&
    !['pair:plugin:province', 'pair:plugin:regions'].includes(key)
  ) {
    assert.ok(
      record.body && !Object.hasOwn(record.body, 'code'),
      `Expected raw plugin response ${key}`,
    );
  } else assert.equal(record.body?.code, code, `Business code mismatch ${key}`);
  const request = {};
  if (key.startsWith('pair:')) {
    const rule = snapshot.mocks.find((m) => m.id === record.apifox.mockId);
    const enabled = rule.conditions.filter((c) => c.enable);
    const headers = enabled.filter((c) => c.location === 'header');
    assert.equal(headers.length, 1, `Missing selector ${key}`);
    const selector = headers[0];
    assert.ok(
      selector.name.toLowerCase() === 'x-voglander-scenario' &&
        selector.comparison === 'equal' &&
        selector.value === `v287:${key}`,
      `Incorrect selector ${key}`,
    );
    for (const condition of enabled) {
      if (condition === selector) continue;
      assert.ok(
        condition.location === 'body' &&
          condition.comparison === 'equal' &&
          !Object.hasOwn(request, condition.name),
        `Unsupported condition ${key}`,
      );
      request[condition.name] = condition.value;
    }
  }
  return {
    method,
    path,
    ...record,
    ...(Object.keys(request).length > 0 && { exactRequest: request }),
  };
}
