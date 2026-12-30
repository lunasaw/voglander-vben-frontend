import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTask, getChanges, getOriginal } from '#/api/vision/pipeline';

import { responses } from '../../../../tests/e2e/pages/vision/VisionPipeline/contract.json';
import {
  actionsFor,
  analysisOf,
  latestChange,
  matchingGrant,
} from './presentation';
import { useGrantPicker } from './use-grant-picker';

const { session, request, channelPage } = vi.hoisted(() => ({
  channelPage: vi.fn(),
  session: { accessToken: 'fixture-only' },
  request: vi.fn(),
}));
vi.mock('@vben/stores', () => ({ useAccessStore: () => session }));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('#/api/device', () => ({ getDeviceChannelPage: channelPage }));
vi.mock('#/api/system/user', () => ({ getUserList: vi.fn() }));
vi.mock('#/api/request', () => ({ requestWithErrorMeta: request }));

function first<T>(items: T[]) {
  const row = items[0];
  if (!row) throw new Error('Missing frozen sample');
  return row;
}
const task = first(responses.tasksReview.body.data.items);
const event = first(responses.events.body.data.items);
const source = responses.preview.exactRequest;
const signal = new AbortController().signal;
afterEach(() => {
  session.accessToken = 'fixture-only';
  vi.unstubAllGlobals();
  request.mockReset();
  channelPage.mockReset();
});

describe('personnel detection actions and results', () => {
  it.each([
    [responses.tasksAccepted, ['STOP']],
    [responses.tasks, ['PAUSE', 'STOP']],
    [responses.tasksPaused, ['RESUME', 'STOP']],
    [responses.tasksStopping, []],
    [responses.tasksStopped, []],
    [responses.tasksReview, []],
  ] as const)('uses only granted transitions for %o', (item, actions) => {
    expect(actionsFor(first(item.body.data.items))).toEqual(actions);
  });
  it('keeps the last valid negative reading during degradation and distinguishes waiting', () => {
    expect(
      analysisOf(first(responses.tasksWaiting.body.data.items)),
    ).toBeUndefined();
    expect(analysisOf(first(responses.tasksDegraded.body.data.items))).toBe(
      false,
    );
    expect(
      analysisOf({ ...task, lastAnalysisTime: undefined }),
    ).toBeUndefined();
  });
  it('never reveals another task summary or a change without review rights', () => {
    expect(latestChange(task)).toEqual(event);
    expect(latestChange({ ...task, canReview: false })).toBeUndefined();
    expect(latestChange({ ...task, taskId: 'other' })).toBeUndefined();
  });
  it('distinguishes account, device and channel when editing grants', () => {
    const rows = responses.grantsBoth.body.data;
    const grant = responses.grant.body.data;
    expect(matchingGrant(rows, grant)).toEqual(grant);
    expect(matchingGrant(rows, responses.grantReview.body.data)).toEqual(
      responses.grantReview.body.data,
    );
    expect(
      matchingGrant(rows, { ...grant, deviceId: 'other' }),
    ).toBeUndefined();
    expect(
      matchingGrant(rows, { ...grant, channelId: 'other' }),
    ).toBeUndefined();
  });
});

describe('grant form', () => {
  it('restores only the current account and channel permissions and discards the previous device', async () => {
    const picker = useGrantPicker();
    const grants = responses.grantsBoth.body.data;
    const grant = responses.grant.body.data;
    picker.choose('userId', grant.userId, grants);
    picker.choose('deviceId', grant.deviceId, grants);
    channelPage.mockResolvedValueOnce(responses.deviceChannels.body.data);
    await picker.load('channelId', signal);
    expect(channelPage).toHaveBeenCalledWith(
      { page: 1, size: 50 },
      { deviceId: grant.deviceId },
      signal,
    );
    expect(picker.options.channelId.rows.map((row) => row.value)).toContain(
      grant.channelId,
    );
    picker.choose('channelId', grant.channelId, grants);
    expect(picker.draft).toEqual(grant);
    const reviewer = responses.grantReview.body.data;
    picker.choose('userId', reviewer.userId, grants);
    expect(picker.draft).toEqual(reviewer);
    picker.choose('deviceId', 'other', grants);
    expect(picker.draft).toMatchObject({
      channelId: '',
      canReview: false,
      canUse: false,
    });
    expect(picker.options.channelId.rows).toEqual([]);
    picker.clear();
    expect(picker.draft.userId).toBe('');
  });

  it('ignores late channel results after the drawer closes', async () => {
    const picker = useGrantPicker();
    const requestController = new AbortController();
    picker.choose('deviceId', source.deviceId, []);
    channelPage.mockResolvedValueOnce(responses.deviceChannels.body.data);
    const loading = picker.load('channelId', requestController.signal);
    requestController.abort();
    picker.clear();
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(picker.options.channelId.rows).toEqual([]);
  });
});

describe('pipeline API', () => {
  it('sends the exact preview source and idempotency key without replaying writes on refresh', async () => {
    request.mockResolvedValueOnce(responses.start.body.data);
    await createTask(source, 'retry-key', signal);
    expect(request).toHaveBeenCalledWith(
      responses.start.path.slice(4),
      expect.objectContaining({
        data: { ...source, idempotencyKey: 'retry-key' },
        method: 'POST',
        replayAfterRefresh: false,
        signal,
      }),
    );
  });
  it('pages only the selected task and rejects records outside that task', async () => {
    request.mockResolvedValueOnce(responses.events.body.data);
    await expect(getChanges(task.taskId, 2, signal)).resolves.toEqual(
      responses.events.body.data,
    );
    expect(request).toHaveBeenCalledWith(
      responses.events.path.slice(4),
      expect.objectContaining({
        method: 'GET',
        params: { pageNum: 2, pageSize: 20 },
        signal,
      }),
    );
    request.mockResolvedValueOnce(responses.events.body.data);
    await expect(getChanges('btask_other', 1, signal)).rejects.toThrow(
      'Unexpected task in changes',
    );
  });
  it.each(['vplan_example', '../escape', 'a/b', 'task?key=x', ''])(
    'rejects non-execution or unsafe IDs %s before fetching',
    async (id) => {
      const fetcher = vi.fn();
      vi.stubGlobal('fetch', fetcher);
      await expect(getOriginal(id, event.eventId, signal)).rejects.toThrow(
        'Invalid pipeline resource',
      );
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it('revalidates original bytes on every open, sends credentials only in headers and rejects revocation', async () => {
    const binary = Uint8Array.from(
      atob(responses.original.base64),
      (c) => c.codePointAt(0) ?? 0,
    );
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(binary, {
          headers: { 'Content-Type': responses.original.contentType },
        }),
      )
      .mockResolvedValueOnce(
        Response.json(responses.original403.body, {
          status: 403,
        }),
      );
    vi.stubGlobal('fetch', fetcher);
    const blob = await getOriginal(task.taskId, event.eventId, signal);
    expect(blob.size).toBe(binary.length);
    expect(fetcher).toHaveBeenCalledWith(
      new URL(responses.original.path, window.location.origin),
      expect.objectContaining({
        cache: 'no-store',
        mode: 'same-origin',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: expect.objectContaining({
          Accept: 'image/jpeg, application/json',
          Authorization: 'Bearer fixture-only',
        }),
      }),
    );
    await expect(
      getOriginal(task.taskId, event.eventId, signal),
    ).rejects.toMatchObject({ status: 403 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('discards an in-flight image after a session switch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        session.accessToken = 'other';
        return new Response(new Uint8Array([255, 216, 255]), {
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }),
    );
    await expect(
      getOriginal(task.taskId, event.eventId, signal),
    ).rejects.toThrow('Cannot open original');
  });
  it('does not request an original after logout', async () => {
    session.accessToken = '';
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(
      getOriginal(task.taskId, event.eventId, signal),
    ).rejects.toMatchObject({ status: 401 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects non-image responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json(responses.events.body)),
    );
    await expect(
      getOriginal(task.taskId, event.eventId, signal),
    ).rejects.toThrow('Cannot open original');
  });
});
