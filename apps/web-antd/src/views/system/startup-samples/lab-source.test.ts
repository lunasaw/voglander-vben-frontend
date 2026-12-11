import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Startup from './index.vue';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('#/api/request', () => ({ requestClient: { get } }));
vi.mock('vue-router', () => ({ useRouter: () => ({ hasRoute: () => false }) }));
vi.mock('ant-design-vue', () => ({
  Alert: { template: '<div />' },
  Button: { template: '<button><slot /></button>' },
  Skeleton: { template: '<div />' },
}));

const time = '2026-12-08T02:00:00Z';
const original = {
  observedAt: time,
  items: [
    { id: 'database', status: 'UP', reason: 'PROBE_OK', observedAt: time },
    { id: 'protocolLab', status: 'NOT_CONFIGURED', reason: 'NOT_CONFIGURED', observedAt: null },
  ],
};

afterEach(() => get.mockReset());

describe('startup protocol lab deployment source', () => {
  it('renders core immediately, then shows managed lab enabled without calling it healthy', async () => {
    let resolveLab!: (value: unknown) => void;
    get.mockResolvedValueOnce(original).mockImplementationOnce(() => new Promise(resolve => { resolveLab = resolve; }));
    const page = mount(Startup);
    try {
      await flushPromises();
      expect(page.get('[data-testid="startup-status-database"]').text()).toContain('就绪');
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).toContain('待配置');
      expect(get).toHaveBeenNthCalledWith(2, '/business-settings/protocol-lab', expect.objectContaining({
        signal: expect.any(AbortSignal),
        suppressGlobalError: true,
      }));
      resolveLab({ available: true, enabled: true });
      await flushPromises();
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).toContain('已配置');
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).not.toContain('就绪');
      expect(page.get('[data-testid="startup-status-database"]').text()).toContain('就绪');
    } finally { page.unmount(); }
  });

  it('uses the effective operator-disabled value when the lab is available', async () => {
    get.mockResolvedValueOnce(original).mockResolvedValueOnce({ available: true, enabled: false });
    const page = mount(Startup);
    try {
      await flushPromises();
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).toContain('未启用');
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).toContain('业务开关处于关闭状态');
    } finally { page.unmount(); }
  });

  it.each([403, 404, 503])('keeps the primary reading when the optional route returns %s', async (status) => {
    get.mockResolvedValueOnce(original).mockRejectedValueOnce({ response: { status } });
    const page = mount(Startup);
    try {
      await flushPromises();
      expect(page.get('[data-testid="startup-status-database"]').text()).toContain('就绪');
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).toContain('待配置');
    } finally { page.unmount(); }
  });

  it('does not let an older routed reading overwrite the latest refresh', async () => {
    let oldLab!: (value: unknown) => void;
    get.mockResolvedValueOnce(original)
      .mockImplementationOnce(() => new Promise(resolve => { oldLab = resolve; }))
      .mockResolvedValueOnce(undefined) // Optional startup-samples request.
      .mockResolvedValueOnce(original)
      .mockResolvedValueOnce({ available: true, enabled: false });
    const page = mount(Startup);
    try {
      await flushPromises();
      await page.get('[data-testid="startup-analysis-refresh"]').trigger('click');
      await flushPromises();
      oldLab({ available: true, enabled: true });
      await flushPromises();
      expect(page.get('[data-testid="startup-status-protocolLab"]').text()).toContain('未启用');
    } finally { page.unmount(); }
  });
});
