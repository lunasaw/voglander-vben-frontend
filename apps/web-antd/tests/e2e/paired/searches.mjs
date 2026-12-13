import assert from 'node:assert/strict';

// Reuse the approved interaction and image checks. Only the search operation
// and subsequent resource reads move to the routable IDs of this export.
export function register({ from, add, getCase, original }) {
  const face = original.route.id === 'SyntheticFaceRoute';
  const previous = original.contract.responses;
  for (const id of face
    ? ['route', 'recover', 'prepare']
    : ['focus', 'retry', 'disabled', 'evidence-width']) {
    const scenario = getCase(id);
    const overrides = {};
    function chain(start, startKey, reads) {
      const { method, path, exactRequest } = previous[start];
      assert.ok(exactRequest);
      const created = from(startKey, method, path);
      const resource = created.body.data.id;
      assert.match(resource, /^[0-9a-f]{32}$/);
      overrides[start] = { ...created, exactRequest };
      const base = face ? path.slice(0, -'/search'.length) : path;
      for (const [name, key, error] of reads) {
        const old = previous[name];
        const status = 200;
        const bound = from(
          key,
          'GET',
          `${base}/${resource}`,
          status,
          error ? 503 : 0,
        );
        if (!error)
          assert.equal(bound.body.data.id, resource, 'Mismatched readback ID');
        overrides[name] = {
          ...bound,
          repeat: old.repeat,
          hold: old.hold,
          after: old.after ?? start,
        };
      }
    }
    if (face && id === 'prepare') {
      const { method, path, exactRequest } = previous.prepare;
      overrides.prepare = {
        ...from('pair:vision:prepared', method, path),
        exactRequest,
      };
    } else if (face) {
      overrides.actors = from(
        'pair:vision:actors',
        'GET',
        previous.actors.path,
      );
      const reads = [['route', 'preview:547581468']];
      if (id === 'recover')
        reads.unshift(
          ['interrupted', 'pair:vision:workerUnavailable', true],
          ['resume', 'preview:547581468'],
        );
      chain('search', 'preview:547581467', reads);
    } else {
      const workspace = id === 'disabled' ? 'off' : 'ws';
      const { method, path, repeat } = previous[workspace];
      overrides[workspace] = {
        ...from(
          `pair:vision:${id === 'disabled' ? 'workspaceOff' : 'workspace'}`,
          method,
          path,
        ),
        repeat,
      };
      assert.equal(overrides[workspace].body.data.storage, 'LOCAL');
      if (id === 'retry')
        chain('start', 'pair:vision:scanStart', [
          ['fail', 'pair:vision:scanFailed'],
        ]);
      if (id !== 'disabled')
        chain('retry', 'preview:547581472', [['hit', 'preview:547581473']]);
    }
    add(scenario, id, overrides);
  }
}
