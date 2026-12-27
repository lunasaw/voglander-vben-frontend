import { readFileSync } from 'node:fs';

import { flushPromises, mount } from '@vue/test-utils';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestClient } from '#/api/request';

import EmbeddedZlmSettings from './EmbeddedZlmSettings.vue';

const { confirm, access } = vi.hoisted(() => ({
  confirm: vi.fn(),
  access: { accessToken: 'token', setAccessToken: vi.fn() },
}));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('@vben/locales', () => ({
  i18n: { global: { locale: { value: 'zh-CN' } } },
  $t: (key: string) => key,
}));
vi.mock('@vben/preferences', () => ({
  preferences: { app: { enableRefreshToken: true } },
}));
vi.mock('@vben/stores', () => ({ useAccessStore: () => access }));
vi.mock('#/store', () => ({ useAuthStore: vi.fn() }));
vi.mock('#/utils/node-state', () => ({ getCurrentNodeKey: vi.fn() }));
vi.mock('#/api/core', () => ({ refreshTokenApi: async () => 'refreshed' }));
vi.mock('ant-design-vue', () => ({
  Alert: { props: ['message'], template: '<div>{{ message }}</div>' },
  Modal: { confirm },
  Button: { props: ['loading'], template: '<button><slot /></button>' },
  Switch: {
    name: 'ASwitch',
    props: ['checked', 'loading'],
    emits: ['change'],
    template:
      '<button role="switch" :aria-checked="checked" @click="$emit(\'change\', !checked)"></button>',
  },
  Tag: { template: '<span><slot /></span>' },
}));

const { bindings, mocks } = JSON.parse(
  readFileSync('apps/web-antd/tests/e2e/apifox/contract.json', 'utf8'),
);
const path = '/business-settings/embedded-zlm';
const originalAdapter = requestClient.instance.defaults.adapter;
const exchanges = vi.fn();
let view: ReturnType<typeof mount>;
const control = () => view.get('[role=switch]');
const click = async (selector = '[role=switch]') => {
  await view.get(selector).trigger('click');
  await flushPromises();
};
async function render(...ids: string[]) {
  for (const id of ids) exchanges.mockResolvedValueOnce(id);
  view = mount(EmbeddedZlmSettings);
  await flushPromises();
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  confirm.mockReturnValue({ destroy: vi.fn() });
  requestClient.instance.defaults.adapter = async (config) => {
    const id = await exchanges(
      config.method,
      config.url,
      config.data && JSON.parse(config.data),
    );
    const rule = mocks.find(
      (m: { id: number }) => m.id === bindings[`page:BusinessSettings:${id}`],
    );
    if (!rule) throw new Error(`Unknown response ${id}`);
    const response = {
      config,
      status: rule.response.code,
      statusText: '',
      headers: {},
      data: JSON.parse(rule.response.bodyData),
    };
    if (response.status >= 400)
      throw Object.assign(new Error('HTTP failure'), { config, response });
    return response;
  };
});
afterEach(() => {
  view?.unmount();
  requestClient.instance.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.resetAllMocks();
});
describe('embedded ZLM settings', () => {
  it('reads the saved value, writes only once and polls the actual state after readback', async () => {
    await render('zlmDefault', 'zlmEnable', 'zlmStarting', 'zlmRunning');
    expect(control().attributes('aria-checked')).toBe('false');
    await Promise.all([control().trigger('click'), control().trigger('click')]);
    await flushPromises();
    expect(control().attributes('aria-checked')).toBe('true');
    expect(view.get('[role=status]').text()).toContain('STARTING');
    await vi.advanceTimersByTimeAsync(999);
    expect(exchanges).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(view.get('[role=status]').text()).toContain('RUNNING');
    expect(exchanges.mock.calls).toEqual([
      ['get', path, undefined],
      ['put', path, { enabled: true, expectedVersion: 0 }],
      ['get', path, undefined],
      ['get', path, undefined],
    ]);
  });
  it.each(['zlmDefault', 'zlmRunning'])(
    'does not invert %s when the keyboard requests its current value',
    async (id) => {
      await render(id);
      view
        .getComponent({ name: 'ASwitch' })
        .vm.$emit('change', id === 'zlmRunning');
      await flushPromises();
      expect(confirm).not.toHaveBeenCalled();
      expect(exchanges).toHaveBeenCalledTimes(1);
    },
  );
  it('defaults to cancel and only stops after explicit confirmation', async () => {
    await render('zlmRunning', 'zlmDisable', 'zlmStopped');
    await click();
    expect(confirm.mock.calls[0]?.[0].autoFocusButton).toBe('cancel');
    confirm.mock.calls[0]?.[0].onCancel();
    expect(exchanges).toHaveBeenCalledTimes(1);
    await click();
    confirm.mock.calls[1]?.[0].onOk();
    await flushPromises();
    expect(exchanges).toHaveBeenNthCalledWith(2, 'put', path, {
      enabled: false,
      expectedVersion: 1,
    });
    expect(control().attributes('aria-checked')).toBe('false');
    expect(view.get('[role=status]').text()).toContain('STOPPED');
  });
  it('shows a runtime failure after a successful write and retries with the unchanged intent', async () => {
    await render(
      'zlmDefault',
      'zlmEnable',
      'zlmPortInUse',
      'zlmAlreadyRunning',
      'zlmRunning',
    );
    await click();
    expect(view.text()).toContain('PORT_IN_USE');
    expect(control().attributes('aria-checked')).toBe('true');
    await click('[data-testid=zlm-retry]');
    expect(exchanges).toHaveBeenNthCalledWith(4, 'put', path, {
      enabled: true,
      expectedVersion: 1,
    });
    expect(view.get('[role=status]').text()).toContain('RUNNING');
  });
  it('allows cancelling autostart after a failed launch', async () => {
    await render('zlmProcessExited', 'zlmDisable', 'zlmStopped');
    await click();
    confirm.mock.calls[0]?.[0].onOk();
    await flushPromises();
    expect(exchanges).toHaveBeenNthCalledWith(2, 'put', path, {
      enabled: false,
      expectedVersion: 1,
    });
    expect(control().attributes('aria-checked')).toBe('false');
  });
  it('prevents re-enabling a process that failed to stop and confirms stop retries', async () => {
    await render('zlmStopFailed', 'zlmAlreadyStopped', 'zlmStopped');
    expect(control().attributes('disabled')).toBeDefined();
    await click('[data-testid=zlm-retry]');
    expect(exchanges).toHaveBeenCalledTimes(1);
    confirm.mock.calls[0]?.[0].onOk();
    await flushPromises();
    expect(exchanges).toHaveBeenNthCalledWith(2, 'put', path, {
      enabled: false,
      expectedVersion: 2,
    });
    expect(view.get('[role=status]').text()).toContain('STOPPED');
  });
  it.each([
    ['zlmUnsupported', 'UNSUPPORTED_PLATFORM'],
    ['zlmOldMac', 'MACOS_TOO_OLD'],
    ['zlmMissing', 'BINARY_MISSING'],
    ['zlmInvalid', 'BINARY_INVALID'],
  ])('prevents enabling on %s', async (id, reason) => {
    await render(id);
    expect(view.text()).toContain(reason);
    expect(control().attributes('disabled')).toBeDefined();
    expect(exchanges).toHaveBeenCalledTimes(1);
  });
  it.each(['zlmReadForbidden', 'zlmReadUnavailable'])(
    'does not default to off on %s',
    async (id) => {
      await render(id, 'zlmRunning');
      expect(view.find('[role=switch]').exists()).toBe(false);
      await click('[data-testid=zlm-refresh]');
      expect(control().attributes('aria-checked')).toBe('true');
    },
  );
  it.each(['zlmWriteForbidden', 'zlmWriteUnauthorized'])(
    'locks the switch without replaying %s',
    async (id) => {
      await render('zlmDefault', id);
      await click();
      expect(exchanges).toHaveBeenCalledTimes(2);
      expect(view.find('[role=switch]').exists()).toBe(false);
      expect(view.text()).toContain('forbidden');
    },
  );
  it('reads back instead of re-sending a timed out write', async () => {
    await render('zlmDefault');
    exchanges
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce('zlmRunning');
    await click();
    expect(exchanges.mock.calls.map((c) => c[0])).toEqual([
      'get',
      'put',
      'get',
    ]);
    expect(control().attributes('aria-checked')).toBe('true');
  });
  it('keeps a rejected write distinct from a failed launch', async () => {
    await render('zlmDefault', 'zlmWriteUnavailable');
    await click();
    expect(control().attributes('aria-checked')).toBe('false');
    expect(view.text()).toContain('saveError');
    expect(exchanges).toHaveBeenCalledTimes(2);
  });
  it('keeps the confirmed saved intent when readback is unavailable and waits for refresh', async () => {
    await render('zlmDefault', 'zlmEnable', 'zlmReadUnavailable', 'zlmRunning');
    await click();
    expect(control().attributes('aria-checked')).toBe('true');
    expect(control().attributes('disabled')).toBeDefined();
    expect(view.text()).toContain('unconfirmed');
    await click('[data-testid=zlm-refresh]');
    expect(view.get('[role=status]').text()).toContain('RUNNING');
    expect(exchanges.mock.calls.map((c) => c[0])).toEqual([
      'get',
      'put',
      'get',
      'get',
    ]);
  });
  it('ignores a late response from a poll interrupted by a stop', async () => {
    let resolve: (id: string) => void = () => {};
    await render('zlmStarting');
    exchanges
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValueOnce('zlmDisable')
      .mockResolvedValueOnce('zlmStopped');
    await vi.advanceTimersByTimeAsync(1000);
    await click();
    confirm.mock.calls[0]?.[0].onOk();
    await flushPromises();
    resolve('zlmRunning');
    await vi.advanceTimersByTimeAsync(2000);
    expect(control().attributes('aria-checked')).toBe('false');
    expect(view.get('[role=status]').text()).toContain('STOPPED');
    expect(exchanges.mock.calls.map((c) => c[0])).toEqual([
      'get',
      'get',
      'put',
      'get',
    ]);
  });
  it.each([
    ['zlmUnsupportedWrite', 'UNSUPPORTED_PLATFORM'],
    ['zlmPortConflict', 'PORT_IN_USE'],
    ['zlmMissingWrite', 'BINARY_MISSING'],
    ['zlmDependencies', 'dependencies'],
  ])(
    'explains a rejected precondition from %s without changing the switch',
    async (id, reason) => {
      await render('zlmDefault', id);
      await click();
      expect(view.text()).toContain(reason);
      expect(control().attributes('aria-checked')).toBe('false');
      expect(exchanges).toHaveBeenCalledTimes(2);
    },
  );
  it('requires a fresh version after a conflict', async () => {
    await render('zlmDefault', 'zlmVersionConflict', 'zlmRunning');
    await click();
    expect(view.text()).toContain('conflict');
    expect(control().attributes('disabled')).toBeDefined();
    await click('[data-testid=zlm-refresh]');
    expect(control().attributes('aria-checked')).toBe('true');
    expect(exchanges).toHaveBeenCalledTimes(3);
  });
  it('stops polling after 25 seconds, then allows a manual refresh', async () => {
    exchanges.mockResolvedValue('zlmStarting');
    await render();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(view.text()).toContain('unconfirmed');
    const count = exchanges.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(exchanges).toHaveBeenCalledTimes(count);
    exchanges.mockResolvedValueOnce('zlmRunning');
    await click('[data-testid=zlm-refresh]');
    expect(view.get('[role=status]').text()).toContain('RUNNING');
  });
  it('ignores an in-flight read when the panel leaves', async () => {
    let resolve: (id: string) => void = () => {};
    await render('zlmStarting');
    exchanges.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    view.unmount();
    resolve('zlmStarting');
    await vi.advanceTimersByTimeAsync(2000);
    expect(exchanges).toHaveBeenCalledTimes(2);
  });
});
