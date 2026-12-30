import type { Catalog, Draft, Grant, Trial } from '#/api/vision/pipeline';

import { createRequire } from 'node:module';

import { createApp, nextTick, reactive } from 'vue';

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { getDeviceChannelPage, getDevicePage } from '#/api/device';
import { ApiRequestError } from '#/api/request';
import { changeSession } from '#/api/session';
import { getUserList } from '#/api/system/user';
import { getDraft, updateDraft } from '#/api/vision/pipeline';

import { canReadTasks } from './presentation';
import { usePipeline } from './use-pipeline';
import {
  passedTrial,
  useTemplateDrafts,
  validDraftName,
} from './use-template-drafts';

const snapshot = createRequire(import.meta.url)(
  '../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();
const root = '/api/v1/vision/pipeline-templates';
function record(key: string, path = root): unknown {
  return snapshot.response(`page:VisionPipeline:${key}`, 'GET', path).body.data;
}

describe('release access and task access', () => {
  it('allows administrator review of both releases and creation on the current one only', () => {
    const { canManage, items } = record('templatesAdminFullV2') as Catalog;
    expect(canManage).toBe(true);
    expect(items.map(({ canUse, canReview }) => [canUse, canReview])).toEqual([
      [true, true],
      [false, true],
    ]);
  });

  it.each([
    ['templatesAdminEmpty', false],
    ['templatesAdmin', false],
    ['templatesAdminFull', true],
    ['templatesAdminFullV2', true],
    ['templatesEmpty', false],
    ['templatesAdminV2', true],
    ['templatesHistoryUse', true],
    ['templatesHistoryReview', true],
    ['templatesBothUse', true],
  ] as const)(
    'decides task access independently of the first release for %s',
    (key, visible) => {
      expect(canReadTasks(record(key) as Catalog)).toBe(visible);
    },
  );
});

const request = vi.hoisted(() => vi.fn());
const auth = reactive({ accessToken: 'synthetic-session' });
vi.mock('#/api/request', () => ({
  requestWithErrorMeta: request,
  ApiRequestError: class extends Error {
    constructor(readonly meta: unknown) {
      super('Request failed');
    }
  },
}));
const admin = snapshot.response(
  'bootstrap:VisionPipeline:admin:GET /api/user/info',
  'GET',
  '/user/info',
).body.data;
const user = { userInfo: admin };
vi.mock('@vben/stores', () => ({
  useAccessStore: () => auth,
  useUserStore: () => user,
}));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('#/api/device', () => ({
  getDeviceChannelPage: vi.fn(),
  getDevicePage: vi.fn(),
}));
vi.mock('#/api/system/user', () => ({ getUserList: vi.fn() }));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('@vben/common-ui', () => ({
  useVbenDrawer: (options: { onOpenChange: (open: boolean) => void }) => [
    {},
    {
      open() {
        options.onOpenChange(true);
      },
      close() {
        options.onOpenChange(false);
      },
      lock: vi.fn(),
      unlock: vi.fn(),
    },
  ],
}));

const draftPath = `${root}/drafts`;
const { items, versions } = record('drafts', draftPath) as {
  items: Draft[];
  versions: { releaseId: string }[];
};
const saved = items[0] as Draft;
const sibling = items[1] as Draft;
const detail = (key: string, id = saved.draftId) =>
  record(key, `${draftPath}/${id}/detail`) as Draft;
const validated = detail('draftValidated');
const tested = detail('draftTested');
const published = detail('draftPublished');
const failed = detail('draftTrialFailed');
const signal = new AbortController().signal;
const reload = vi.fn().mockResolvedValue(undefined);
async function editor(current: Draft) {
  const state = useTemplateDrafts(reload);
  request.mockResolvedValueOnce(current);
  await state.open(current.draftId, signal);
  request.mockClear();
  return state;
}
afterEach(() => {
  request.mockReset();
  user.userInfo = admin;
  reload.mockClear();
  auth.accessToken = 'synthetic-session';
});

describe('template drafts', () => {
  it('counts Unicode code points and rejects control characters or surrounding spaces', () => {
    expect(validDraftName('𠮷'.repeat(64))).toBe(true);
    for (const name of [
      '',
      '𠮷'.repeat(65),
      ' name',
      'name ',
      '\u00A0name',
      'a\u0085b',
      'a\nb',
    ])
      expect(validDraftName(name)).toBe(false);
  });
  it('keeps the trial tied to a validated revision and allows a number including either endpoint', async () => {
    const state = await editor(tested);
    expect(state.canPublish).toBe(true);
    state.name += ' changed';
    expect(state.canPublish).toBe(false);
    for (const action of ['validate', 'trial', 'publish'] as const)
      await state.commit(action, signal);
    for (const n of [null, -1, 1.01, Number.NaN, Infinity]) {
      state.threshold = n;
      expect(state.validateFields()).toBe('threshold');
      await state.commit('save', signal);
    }
    for (const n of [0, 1]) {
      state.threshold = n;
      expect(state.validateFields()).toBeUndefined();
    }
    expect(request).not.toHaveBeenCalled();
  });
  it('requires all three observations and both events for publishing', async () => {
    expect(passedTrial(tested.trial)).toBe(true);
    expect(passedTrial(failed.trial)).toBe(false);
    const state = await editor(failed);
    await state.commit('publish', signal);
    expect(request).not.toHaveBeenCalled();
    const valid = tested.trial as Trial;
    expect(passedTrial({ ...valid, events: [] })).toBe(false);
    expect(passedTrial({ ...valid, samples: valid.samples.slice(1) })).toBe(
      false,
    );
    expect(
      passedTrial({ ...valid, samples: failed.trial?.samples ?? [] }),
    ).toBe(false);
  });
  it.each(['publish', 'trial', 'save', 'validate'] as const)(
    'sends only the allowed fields for %s',
    async (action) => {
      const current = {
        publish: tested,
        trial: validated,
        save: saved,
        validate: saved,
      }[action];
      await updateDraft(current, action, signal);
      const data =
        action === 'save'
          ? {
              expectedVersion: current.version,
              templateName: current.templateName,
              confidenceMin: current.confidenceMin,
            }
          : { expectedVersion: current.version };
      expect(request).toHaveBeenCalledWith(
        `${draftPath}/${current.draftId}/${action}`,
        {
          method: 'POST',
          signal,
          data,
          replayAfterRefresh: false,
          ...(action === 'trial' ? { timeout: 210_000 } : {}),
        },
      );
    },
  );
  it('does not issue requests for invalid draft segments', () => {
    for (const id of ['', 'a.b', 'a/'.repeat(3), 'x'.repeat(129)])
      expect(() => getDraft(id, signal)).toThrow('Invalid pipeline resource');
    expect(request).not.toHaveBeenCalled();
  });
  it('does not publish using a different draft response after a write', async () => {
    const state = await editor(validated);
    request.mockResolvedValueOnce(tested).mockResolvedValueOnce(sibling);
    await expect(state.commit('trial', signal)).rejects.toThrow(
      'Unexpected draft',
    );
    expect(state.canPublish).toBe(false);
    expect(state.pendingId).toBe(validated.draftId);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('keeps a saved server revision distinct from local edits after a conflict', async () => {
    const state = await editor(detail('draftUpgrade'));
    state.name = 'unsaved';
    const error = new ApiRequestError({
      httpStatus: 409,
      transport: 'response',
      businessCode: '409',
      message: 'conflict',
    });
    request.mockRejectedValueOnce(error).mockResolvedValueOnce(saved);
    await expect(state.commit('save', signal)).rejects.toBe(error);
    expect(state.name).toBe('unsaved');
    expect(state.draft).toEqual(saved);
    expect(state.conflict).toBe(true);
    state.restore();
    expect(state.name).toBe(saved.templateName);
    expect(state.dirty).toBe(false);
  });
  it('keeps unsaved name and threshold after a conflict and an interrupted read', async () => {
    const state = await editor(detail('draftUpgrade'));
    state.name = 'unsaved';
    state.threshold = saved.confidenceMin === 0.8 ? 0.7 : 0.8;
    const threshold = state.threshold;
    const conflict = new ApiRequestError({
      httpStatus: 409,
      transport: 'response',
      businessCode: '409',
      message: 'conflict',
    });
    const interrupted = new Error('detail unavailable');
    request
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(interrupted)
      .mockResolvedValueOnce(saved);
    await expect(state.commit('save', signal)).rejects.toBe(interrupted);
    expect(state.pendingId).toBe(saved.draftId);
    await state.open(state.pendingId, signal);
    expect(state.pendingId).toBe('');
    expect(state.name).toBe('unsaved');
    expect(state.threshold).toBe(threshold);
    expect(state.draft).toEqual(saved);
    expect(state.dirty).toBe(true);
    expect(state.conflict).toBe(true);
    state.restore();
    expect(state.name).toBe(saved.templateName);
    expect(state.threshold).toBe(saved.confidenceMin);
    expect(state.dirty).toBe(false);
    expect(request.mock.calls.map(([, config]) => config.method)).toEqual([
      'POST',
      'GET',
      'GET',
    ]);
  });
  it.each(['detail', 'grants'])(
    'blocks the previous trial when a publish conflict interrupts %s readback',
    async (stage) => {
      const state = await editor(tested);
      const conflict = new ApiRequestError({
        httpStatus: 409,
        transport: 'response',
        businessCode: '409',
        message: 'conflict',
      });
      const interrupted = new Error('read unavailable');
      request.mockRejectedValueOnce(conflict);
      if (stage === 'detail') request.mockRejectedValueOnce(interrupted);
      else {
        request.mockResolvedValueOnce(tested);
        reload.mockRejectedValueOnce(interrupted);
      }
      await expect(state.commit('publish', signal)).rejects.toBe(interrupted);
      expect(state.canPublish).toBe(false);
      expect(state.pendingId).toBe(tested.draftId);
      request.mockResolvedValueOnce(tested);
      await state.open(state.pendingId, signal);
      expect(state.pendingId).toBe('');
      expect(state.conflict).toBe(true);
      expect(state.canPublish).toBe(false);
      await state.commit('publish', signal);
      expect(request.mock.calls.map(([, config]) => config.method)).toEqual([
        'POST',
        'GET',
        'GET',
      ]);
    },
  );
  it('recovers a timed-out publication by ID without repeating the write', async () => {
    const state = await editor(tested);
    const error = new ApiRequestError({
      transport: 'timeout',
      message: 'timeout',
    });
    request.mockRejectedValueOnce(error).mockResolvedValueOnce(published);
    await state.commit('publish', signal);
    expect(request.mock.calls.map(([, config]) => config.method)).toEqual([
      'POST',
      'GET',
    ]);
    expect(state.draft).toEqual(published);
    expect(reload).toHaveBeenCalledWith(signal, published.publishedReleaseId);
    for (const action of ['save', 'validate', 'trial', 'publish'] as const)
      await state.commit(action, signal);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('retries interrupted catalog readback without sending a second publish', async () => {
    const state = await editor(tested);
    const timeout = new ApiRequestError({
      transport: 'timeout',
      message: 'timeout',
    });
    reload.mockRejectedValueOnce(timeout);
    request.mockResolvedValueOnce(published).mockResolvedValueOnce(published);
    await expect(state.commit('publish', signal)).rejects.toBe(timeout);
    expect(state.pendingId).toBe(published.draftId);
    expect(state.canPublish).toBe(false);
    request.mockResolvedValueOnce(published);
    await state.open(state.pendingId, signal);
    expect(state.pendingId).toBe('');
    expect(state.draft?.state).toBe('PUBLISHED');
    expect(reload).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenLastCalledWith(
      signal,
      published.publishedReleaseId,
    );
    expect(request.mock.calls.map(([, config]) => config.method)).toEqual([
      'POST',
      'GET',
      'GET',
    ]);
  });
  it('never submits a new draft from an old release when the selection is historical', async () => {
    const state = useTemplateDrafts(reload);
    request.mockResolvedValueOnce(record('draftsV2', draftPath));
    await state.list(1, saved.sourceReleaseId, signal);
    expect(state.sourceId).toBe(published.publishedReleaseId);
    state.sourceId = versions[0]?.releaseId;
    await state.create('COPY', signal);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('rejects a late trial after leaving the editor, before reading any result', async () => {
    const state = await editor(validated);
    const abort = new AbortController();
    request.mockResolvedValueOnce(tested);
    const finish = state.commit('trial', abort.signal);
    abort.abort();
    state.clear();
    await expect(finish).rejects.toMatchObject({ name: 'AbortError' });
    expect(state.draft).toBeUndefined();
    expect(state.canPublish).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

function mountPipeline() {
  let page!: ReturnType<typeof usePipeline>;
  const app = createApp({
    setup() {
      page = usePipeline();
      return () => null;
    },
  });
  app.mount(document.createElement('div'));
  return { app, page };
}

describe('pipeline session changes', () => {
  it('drops privileged drafts and ignores a pending detail after a session change', async () => {
    const first = record('templatesAdmin') as Catalog;
    const release = first.items[0]?.releaseId;
    request
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(record('grantsEmpty', `${root}/${release}/grants`))
      .mockResolvedValueOnce(record('drafts', draftPath));
    const { app, page } = mountPipeline();
    try {
      await vi.waitFor(() => expect(page.busy.value).toBe(false));
      await page.openPanel('versions', new Event('click'));
      expect(page.drafts.items).toHaveLength(2);
      let complete!: (draft: Draft) => void;
      request
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              complete = resolve;
            }),
        )
        .mockResolvedValueOnce(record('templatesEmpty'));
      const pending = page.openDraft(saved.draftId);
      changeSession();
      await nextTick();
      complete(saved);
      await pending;
      expect(page.mode.value).toBeUndefined();
      expect(page.drafts.items).toHaveLength(0);
      expect(page.drafts.draft).toBeUndefined();
      expect(page.grants.value).toHaveLength(0);
      expect(page.canList.value).toBe(false);
      await page.openPanel('versions', new Event('click'));
      expect(request).toHaveBeenCalledTimes(5);
    } finally {
      app.unmount();
    }
  });

  it('clears the selected release on navigation and ignores a late grant list', async () => {
    const first = record('templatesAdminV2') as Catalog;
    const [next, previous] = first.items;
    if (!next || !previous) throw new Error('Missing catalog releases');
    request
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(
        record('grantsEmpty', `${root}/${next.releaseId}/grants`),
      )
      .mockResolvedValueOnce(
        record('tasksEmpty', '/api/v1/vision/pipeline-tasks'),
      );
    const { app, page } = mountPipeline();
    try {
      await vi.waitFor(() => expect(page.busy.value).toBe(false));
      expect(page.template.value?.releaseId).toBe(next.releaseId);
      let complete!: (rows: unknown) => void;
      request.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      );
      page.selectRelease(previous.releaseId);
      expect(page.template.value?.releaseId).toBe(previous.releaseId);
      expect(page.grants.value).toHaveLength(0);
      // A second selection cannot race the active operation.
      page.selectRelease(next.releaseId);
      expect(request).toHaveBeenCalledTimes(4);
      const active = request.mock.calls.at(-1)?.[1].signal as AbortSignal;
      app.unmount();
      expect(active.aborted).toBe(true);
      complete(record('grantsBoth', `${root}/${previous.releaseId}/grants`));
      await nextTick();
      expect(page.template.value).toBeUndefined();
      expect(page.grants.value).toHaveLength(0);
      expect(page.tasks.value).toHaveLength(0);
      expect(page.drafts.versions).toHaveLength(0);
    } finally {
      if (page.catalog.value) app.unmount();
    }
  });
});

describe('version grant safety', () => {
  const catalog = record('templatesAdminV2') as Catalog;
  const [next, previous] = catalog.items;
  if (!next || !previous) throw new Error('Missing releases');
  const selected = previous.releaseId;
  const latest = next.releaseId;
  const path = `${root}/${selected}/grants`;
  const taskPath = '/api/v1/vision/pipeline-tasks';
  const both = record('grantsBoth', path);
  const reviewed = record('tasksReview', taskPath);
  const empty = record('tasksEmpty', taskPath);
  const post = (key: string, url = path) =>
    snapshot.response(`page:VisionPipeline:${key}`, 'POST', url).body.data;
  const use = post('grant') as Grant;
  const revoke = post('revokeReview') as Grant;
  const unavailable = new ApiRequestError({
    httpStatus: 503,
    message: 'Unavailable',
    transport: 'response',
  });
  const calls = () =>
    request.mock.calls.map(([url, config]) => [config.method, url]);

  async function history(
    state: 'failed' | 'granted' | 'ungranted' = 'granted',
  ) {
    request
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(record('grantsEmpty', `${root}/${latest}/grants`))
      .mockResolvedValueOnce(state === 'ungranted' ? empty : reviewed);
    const { app, page } = mountPipeline();
    onTestFinished(() => app.unmount());
    await vi.waitFor(() => expect(page.busy.value).toBe(false));
    expect(!!page.tasks.value[0]?.latestEvent).toBe(state !== 'ungranted');
    if (state === 'failed') request.mockRejectedValueOnce(unavailable);
    else
      request.mockResolvedValueOnce(
        state === 'ungranted' ? record('grants', path) : both,
      );
    page.selectRelease(selected);
    await vi.waitFor(() => expect(page.busy.value).toBe(false));
    expect(calls().at(-1)).toEqual(['GET', path]);
    request.mockClear();
    return page;
  }

  async function selectUser(page: ReturnType<typeof usePipeline>) {
    vi.mocked(getUserList).mockResolvedValue(
      record('users', '/user/list') as Awaited<ReturnType<typeof getUserList>>,
    );
    vi.mocked(getDevicePage).mockResolvedValue(
      post('devices', '/api/v1/device/getPage'),
    );
    vi.mocked(getDeviceChannelPage).mockResolvedValue(
      post('deviceChannels', '/api/v1/deviceChannel/getPage'),
    );
    await page.openPanel('grant', new Event('click'));
    page.choose('userId', use.userId);
    page.choose('deviceId', use.deviceId);
    await vi.waitFor(() => expect(page.busy.value).toBe(false));
    page.choose('channelId', use.channelId);
  }

  it('blocks editing after a failed release switch until refresh restores existing use rights', async () => {
    const page = await history('failed');
    expect(page.error.value).toBeTruthy();
    await page.openPanel('grant', new Event('click'));
    expect(page.mode.value).toBeUndefined();
    await page.updateGrant({ ...use, canUse: false, canReview: true });
    expect(request).not.toHaveBeenCalled();
    request
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(both)
      .mockResolvedValueOnce(reviewed);
    await page.refresh();
    await selectUser(page);
    expect(page.mode.value).toBe('grant');
    expect(page.picker.draft).toEqual(use);
  });

  it('never replaces existing use with review after a failed grant read', async () => {
    const page = await history('failed');
    await selectUser(page);
    page.picker.draft.canReview = true;
    await page.saveGrant();
    expect(calls()).toEqual([]);
  });

  it('discards old grant readiness when a catalog refresh fails', async () => {
    const page = await history();
    request.mockRejectedValueOnce(unavailable);
    await page.refresh();
    await page.openPanel('grant', new Event('click'));
    expect(page.mode.value).toBeUndefined();
    expect(page.grants.value).toEqual([]);
  });

  it('prevents another write from the drawer when grant readback fails', async () => {
    const page = await history();
    await selectUser(page);
    expect(page.picker.draft).toEqual(use);
    request.mockResolvedValueOnce(use).mockRejectedValueOnce(unavailable);
    await page.saveGrant();
    expect(page.error.value).toBeTruthy();
    await page.saveGrant();
    await page.updateGrant(use);
    expect(calls()).toEqual([
      ['POST', path],
      ['GET', path],
    ]);
    expect(page.mode.value).toBeUndefined();
    expect(page.grants.value).toEqual([]);
  });

  it('reconciles a self-revocation against the selected historical release and discards old review access', async () => {
    user.userInfo = { id: Number(revoke.userId) };
    const page = await history();
    const old = page.tasks.value[0];
    request
      .mockResolvedValueOnce(revoke)
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(record('grants', path))
      .mockResolvedValueOnce(empty);
    await page.updateGrant(revoke);
    expect(calls()).toEqual([
      ['POST', path],
      ['GET', root],
      ['GET', path],
      ['GET', taskPath],
    ]);
    expect(page.template.value?.releaseId).toBe(selected);
    expect(page.error.value).toBe('');
    expect(page.tasks.value).toEqual([]);
    expect(page.taskTotal.value).toBe(0);
    await page.openPanel('review', new Event('click'), old);
    expect(page.mode.value).toBeUndefined();
  });

  it.each(['catalog', 'grants', 'tasks'])(
    'clears old review rows before self-grant readback even if %s fails',
    async (failure) => {
      user.userInfo = { id: Number(revoke.userId) };
      const page = await history();
      request.mockResolvedValueOnce(revoke);
      if (failure !== 'catalog') request.mockResolvedValueOnce(catalog);
      if (failure === 'tasks')
        request.mockResolvedValueOnce(record('grants', path));
      let rowsAtRead = -1;
      request.mockImplementationOnce(async () => {
        rowsAtRead = page.tasks.value.length;
        throw unavailable;
      });
      await page.updateGrant(revoke);
      expect(rowsAtRead).toBe(0);
      expect(page.tasks.value).toEqual([]);
      expect(page.taskTotal.value).toBe(0);
      expect(page.error.value).toBeTruthy();
      expect(page.selectedTask.value).toBeUndefined();
      expect(page.changes.value).toEqual([]);
      expect(page.image.value).toBe('');
      expect(page.template.value?.releaseId).toBe(
        failure === 'catalog' ? undefined : selected,
      );
    },
  );

  it('refreshes review access after granting it to the signed-in user', async () => {
    user.userInfo = { userId: revoke.userId };
    const page = await history('ungranted');
    const review = post('grantReview') as Grant;
    request
      .mockResolvedValueOnce(review)
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(both)
      .mockResolvedValueOnce(reviewed);
    await page.updateGrant(review);
    expect(calls()).toEqual([
      ['POST', path],
      ['GET', root],
      ['GET', path],
      ['GET', taskPath],
    ]);
    expect(page.error.value).toBe('');
    expect(page.tasks.value[0]?.latestEvent).toBeDefined();
  });

  it('keeps another user’s grant write scoped to the selected release', async () => {
    const page = await history();
    request
      .mockResolvedValueOnce(revoke)
      .mockResolvedValueOnce(record('grants', path));
    await page.updateGrant(revoke);
    expect(calls()).toEqual([
      ['POST', path],
      ['GET', path],
    ]);
    expect(page.error.value).toBe('');
    expect(page.tasks.value[0]?.latestEvent).toBeDefined();
  });
});
