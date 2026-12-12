import { expect, it } from 'vitest';
import { language, render } from './amap-test-helper';

it.each([
  [503, 'ADMIN_REQUIRED', 'response', '暂不可用', 'unavailable'],
  [503, 'AMAP_SETTINGS_UNREADABLE', 'response', '存储读取失败', 'storage'],
  [403, undefined, 'response', '站点管理员', 'administrator'],
  [409, undefined, 'response', '冲突', 'conflict'],
  [409, 'SERVER_SECRET_MISSING', 'response', '加密配置', 'encryption'],
  [400, undefined, 'response', '输入', 'input'],
  [404, undefined, 'response', '版本', 'version'],
  [405, undefined, 'response', '版本', 'version'],
  [500, undefined, 'response', '服务异常', 'Service error'],
  [undefined, undefined, 'network', '网络', 'Network'],
  [undefined, undefined, 'timeout', '超时', 'timed out'],
  [undefined, undefined, 'abort', '', ''],
] as const)(
  'safe single feedback %s %s %s',
  async (httpStatus, businessCode, transport, zh, en) => {
    for (const english of [false, true]) {
      language.english = english;
      const page = await render({
        meta: { httpStatus, businessCode, transport, message: 'raw sentinel' },
      });
      try {
        expect(page.text()).not.toContain(
          '读取配置失败，请确认使用站点管理员账号。',
        );
        expect(page.text()).not.toContain('raw sentinel');
        expect(page.text()).toContain(english ? en : zh);
        expect(page.findAll('[role=alert]')).toHaveLength(
          transport === 'abort' ? 0 : 1,
        );
        expect(page.find('#amap-edit').exists()).toBe(false);
        expect(page.find('#amap-retry').exists()).toBe(true);
        expect(page.find('#amap-route-edit').exists()).toBe(true);
      } finally {
        page.unmount();
      }
    }
  },
);
