import { ref } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { vi } from 'vitest';
import Settings from './index.vue';
import zh from '../../../locales/langs/zh-CN/amap.json';
import en from '../../../locales/langs/en-US/amap.json';
const { request, language } = vi.hoisted(() => ({
  request: vi.fn(),
  language: { english: false },
}));
vi.mock('#/api/request', () => ({
  requestClient: { get: request, put: request, delete: request },
  requestWithErrorMeta: request,
  ApiRequestError: class extends Error {},
  toApiRequestErrorMeta: (e: any) => e.meta,
}));
vi.mock('@vben/locales', () => ({
  $t: (key: string) =>
    (language.english ? en : zh)[key.slice(5) as keyof typeof zh] ?? key,
}));
vi.mock('@vben/common-ui', () => ({
  Page: {
    props: ['contentClass'],
    template: '<div :class="contentClass"><slot /></div>',
  },
  useVbenDrawer: (options: any) => {
    const open = ref(false);
    const api = {
      open() {
        open.value = true;
        options.onOpenChange?.(true);
      },
      close() {
        if (options.onBeforeClose?.() === false) return;
        open.value = false;
        options.onOpenChange?.(false);
        options.onClosed?.();
      },
      lock: vi.fn(),
      unlock: vi.fn(),
    };
    return [
      {
        setup: () => ({ open, save: options.onConfirm, close: api.close }),
        template:
          '<div v-if="open"><slot/><button class="confirm" @click="save()">Save</button><button class="cancel" @click="close">Cancel</button></div>',
      },
      api,
    ];
  },
}));
vi.mock('ant-design-vue', () => ({
  Alert: {
    props: ['message'],
    template: '<div role="alert">{{message}}</div>',
  },
  Button: { template: '<button type="button"><slot/></button>' },
  Skeleton: { template: '<span/>' },
  Tag: { template: '<span><slot/></span>' },
  Space: { template: '<div><slot/></div>' },
  Popconfirm: { template: '<div @click="$emit(\'confirm\')"><slot/></div>' },
}));
vi.mock('./SipServerSettings.vue', () => ({
  default: { template: '<div>GB28181 SIP Server</div>' },
}));
vi.mock('./OnvifNetworkSettings.vue', () => ({
  default: { template: '<div/>' },
}));
vi.mock('./ProtocolLabSwitch.vue', () => ({ default: { template: '<div/>' } }));
export const good = {
  webKey: 'fixture_public',
  mapEnabled: true,
  ready: true,
  securityCodeConfigured: true,
};
export async function render(map: any = good) {
  request.mockReset().mockImplementation(async (url: string) => {
    if (url.endsWith('/route')) return { configured: true };
    if (map.meta) throw map;
    return map;
  });
  const page = mount(Settings, { attachTo: document.body });
  await flushPromises();
  return page;
}
export { request, language };
vi.mock(
  '../../image/collection/components/CollectionRegionAssignments.vue',
  () => ({ default: { template: '<div/>' } }),
);
