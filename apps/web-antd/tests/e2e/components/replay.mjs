import assert from 'node:assert/strict';

export const origin = 'https://component.invalid';

// The synthetic origin is never contacted. Every request must match either an
// exact fixture asset or the next declared HTTP exchange, including its body.
export function createReplay(contract, ids) {
  const queue = ids.map((id) => {
    const matches = contract?.cases.filter((entry) => entry.id === id);
    assert.equal(matches?.length, 1, `Unknown or duplicate response ${id}`);
    const { request = contract.request, response } = matches[0];
    return { id, request, response };
  });
  const calls = [];
  return {
    calls,
    consume({ method, url, body }) {
      const next = queue[0];
      assert.ok(next, `Unexpected request: ${method} ${url}`);
      assert.equal(url, origin + next.request.path);
      assert.equal(method, next.request.method);
      assert.deepEqual(body, next.request.body);
      queue.shift();
      calls.push({
        id: next.id,
        method,
        path: next.request.path,
        status: next.response.status,
        ...next.response.apifox,
      });
      return next.response;
    },
    verify() {
      assert.deepEqual(
        queue.map(({ id }) => id),
        [],
        'Unused responses',
      );
    },
  };
}
