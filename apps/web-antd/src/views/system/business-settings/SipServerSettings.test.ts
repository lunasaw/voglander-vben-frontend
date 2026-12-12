import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SipServerSettings from './SipServerSettings.vue';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('#/api/request', () => ({ requestClient: { get, put } }));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('@vben/common-ui', () => ({
  useVbenDrawer(options: {
    onBeforeClose: () => boolean;
    onClosed: () => void;
    onConfirm: () => void;
  }) {
    const open = ref(false);
    function close() {
      if (!options.onBeforeClose()) return;
      open.value = false;
      options.onClosed();
    }
    return [
      {
        setup: () => ({ close, open, save: options.onConfirm }),
        template:
          '<div v-if="open"><slot/><button id="save" @click="save"/><button id="cancel" @click="close"/></div>',
      },
      {
        close,
        lock: vi.fn(),
        open: () => (open.value = true),
        unlock: vi.fn(),
      },
    ];
  },
}));

const endpoint = '/business-settings/gb28181-sip';
const sample = {
  serverHost: '127.0.0.1',
  serverPort: 5060,
  serverId: '34020000002000000001',
  deviceId: '34020000001320000321',
  passwordConfigured: true,
  revision: '1',
  state: 'active',
};

let view: ReturnType<typeof mount>;
beforeEach(() => get.mockReset().mockResolvedValue({ ...sample }));
afterEach(() => {
  view.unmount();
  vi.resetAllMocks();
});

async function render() {
  view = mount(SipServerSettings, { attachTo: document.body });
  await flushPromises();
}

describe('GB28181 SIP settings', () => {
  it('only requests a password on deliberate reveal and hides it again', async () => {
    await render();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(endpoint, { suppressGlobalError: true });
    get.mockResolvedValueOnce({ password: 'fixture-only-phrase' });
    await view.get('[data-testid=sip-password-reveal]').trigger('click');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith(endpoint + '/password', {
      suppressGlobalError: true,
    });
    expect(view.text()).toContain('fixture-only-phrase');
    await view.get('[data-testid=sip-password-reveal]').trigger('click');
    expect(view.text()).not.toContain('fixture-only-phrase');
  });

  it('has no controls to read or edit credentials without permission', async () => {
    get.mockRejectedValueOnce({ response: { status: 403 } });
    await render();
    expect(view.text()).toContain('system.sip.forbidden');
    expect(view.find('[data-testid=sip-edit]').exists()).toBe(false);
    expect(view.find('[data-testid=sip-password-reveal]').exists()).toBe(false);
  });

  it('never resubmits a revealed password and shows the saved, pending revision', async () => {
    await render();
    get.mockResolvedValueOnce({ password: 'fixture-only-phrase' });
    put.mockResolvedValueOnce({
      ...sample,
      serverHost: 'example.test',
      state: 'pending',
      revision: '2',
    });
    await view.get('[data-testid=sip-password-reveal]').trigger('click');
    await flushPromises();
    await view.get('[data-testid=sip-edit]').trigger('click');
    expect(view.text()).not.toContain('fixture-only-phrase');
    await view.get('[name=serverHost]').setValue('example.test');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(put).toHaveBeenCalledWith(
      endpoint,
      {
        serverHost: 'example.test',
        serverPort: 5060,
        serverId: sample.serverId,
        deviceId: sample.deviceId,
        expectedRevision: '1',
      },
      { suppressGlobalError: true },
    );
    expect(view.find('form').exists()).toBe(false);
    expect(view.text()).toContain('example.test');
    expect(view.text()).toContain('system.sip.pending');
  });

  it('focuses the invalid ID, resets draft on cancel and never saves invalid fields', async () => {
    await render();
    await view.get('[data-testid=sip-edit]').trigger('click');
    await view.get('[name=deviceId]').setValue('123');
    await view.get('#save').trigger('click');
    await flushPromises();
    expect(view.text()).toContain('system.sip.invalidDevice');
    expect(document.activeElement).toBe(view.get('[name=deviceId]').element);
    await view.get('#cancel').trigger('click');
    await view.get('[data-testid=sip-edit]').trigger('click');
    expect(view.get<HTMLInputElement>('[name=deviceId]').element.value).toBe(
      sample.deviceId,
    );
    expect(put).not.toHaveBeenCalled();
  });

  it('locks during save and retains the draft after a revision conflict', async () => {
    await render();
    let fail!: (e: unknown) => void;
    put.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await view.get('[data-testid=sip-edit]').trigger('click');
    await view.get('[name=replacementPassword]').setValue('test-replacement');
    await view.get('#save').trigger('click');
    await view.get('#cancel').trigger('click');
    await view.get('#save').trigger('click');
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[1].password).toBe('test-replacement');
    fail({ response: { status: 409 } });
    await flushPromises();
    expect(view.text()).toContain('system.sip.conflict');
    expect(
      view.get<HTMLInputElement>('[name=replacementPassword]').element.value,
    ).toBe('test-replacement');
    await view.get('#cancel').trigger('click');
    expect(view.find('form').exists()).toBe(false);
  });
});
