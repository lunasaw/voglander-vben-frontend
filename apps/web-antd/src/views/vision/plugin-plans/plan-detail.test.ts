import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPlanDetailApi } from './plan-detail';

const id = 'vplan_' + 'a'.repeat(32);
const plan = {
  id,
  title: 'Fixture',
  pluginId: 'safe.fixture',
  version: '1.0.0',
  detectorId: 'fixture.shape',
  profileId: 'cpu',
  state: 'WAITING_FOR_RUNTIME',
  deviceEvaluation: 'NOT_STARTED',
};
const assigned = {
  authorizedExecutionTaskId: 'btask_1',
  authorizedExecutionId: 'bexec_1',
  assignmentRevision: '9007199254740993',
};

function setup(response: Response) {
  const controller = new AbortController();
  const session = { token: 'synthetic' };
  vi.stubGlobal('window', { location: { origin: 'https://site.invalid' } });
  const transport = vi.fn(async () => response);
  vi.stubGlobal('fetch', transport);
  const api = createPlanDetailApi('/api', () => session.token);
  return {
    read: () => api.detail(id, controller.signal),
    controller,
    session,
    transport,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('authorized plan detail', () => {
  it('reads an unassigned plan without deriving an event scope', async () => {
    const { read } = setup(Response.json(plan));
    expect(await read()).toMatchObject({
      id,
      title: plan.title,
      assignment: undefined,
    });
  });

  it('reads only the authorized detail route and preserves revision precision', async () => {
    const { read, transport } = setup(Response.json({ ...plan, ...assigned }));
    expect((await read()).assignment).toEqual({
      taskId: 'btask_1',
      executionId: 'bexec_1',
      revision: '9007199254740993',
    });
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      new URL('/api/api/v1/vision/plugins/tasks/' + id, 'https://site.invalid'),
      expect.objectContaining({
        method: 'GET',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: 'Bearer synthetic' }),
      }),
    );
  });

  it.each([
    { authorizedExecutionId: 'bexec_1' },
    { assignmentRevision: '1' },
    { authorizedExecutionTaskId: null },
    { authorizedExecutionTaskId: 'btask_1' },
    { ...assigned, authorizedExecutionTaskId: id },
    { ...assigned, authorizedExecutionId: '' },
    { ...assigned, assignmentRevision: 1 },
    { ...assigned, assignmentRevision: '0' },
    { ...assigned, id: 'vplan_' + 'b'.repeat(32) },
  ])('rejects incomplete, invalid or mismatched detail %j', async (fields) => {
    const { read } = setup(Response.json({ ...plan, ...fields }));
    await expect(read()).rejects.toMatchObject({ status: 502 });
  });

  it('ignores an untrusted assignment outside the three server fields', async () => {
    const { read } = setup(
      Response.json({ ...plan, assignment: { taskId: id } }),
    );
    expect((await read()).assignment).toBeUndefined();
  });

  it('rejects a missing session, external prefix and malformed plan ID before fetching', async () => {
    const { controller, transport } = setup(Response.json(plan));
    await expect(
      createPlanDetailApi('', () => null).detail(id, controller.signal),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      createPlanDetailApi('https://other.invalid', () => 'synthetic').detail(
        id,
        controller.signal,
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createPlanDetailApi('', () => 'synthetic').detail(
        'bad',
        controller.signal,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    'propagates HTTP %i without returning an execution',
    async (status) => {
      const { read } = setup(Response.json(assigned, { status }));
      await expect(read()).rejects.toMatchObject({ status });
    },
  );

  it.each(['abort', 'session change'])(
    'discards an in-flight response after %s',
    async (cause) => {
      const { read, session, controller, transport } = setup(
        Response.json(plan),
      );
      transport.mockImplementationOnce(async () => {
        if (cause === 'abort') controller.abort();
        else session.token = 'different';
        return Response.json({ ...plan, ...assigned });
      });
      await expect(read()).rejects.toThrow();
    },
  );
});
