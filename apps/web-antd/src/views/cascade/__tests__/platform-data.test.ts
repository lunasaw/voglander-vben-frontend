import { describe, expect, it, vi } from 'vitest';

import {
  usePlatformActions,
  usePlatformColumns,
  usePlatformDrawerSchema,
  usePlatformFormSchema,
  usePlatformGridFormSchema,
} from '../platform/data';

// $t 桩：回显 key，便于断言 i18n 命名空间
vi.mock('#/locales', () => ({
  $t: (key: string) => key,
}));

// useAccess 桩：放行全部权限（操作列 show 回调依赖）
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));

/**
 * cascade/platform/data.ts —— 表单/表格/筛选 Schema。
 *
 * 字段以后端 CascadePlatformVO（tb_cascade_platform）为唯一事实来源：
 * platformIp/platformPort/platformDomain/localIp/localPort/charset/registerStatus，
 * **不得**出现旧错误字段 serverIp/serverPort/serverDomain/localClientIp/localClientPort/platformName。
 */
describe('cascade/platform/data', () => {
  describe('usePlatformFormSchema —— 新增/编辑表单字段', () => {
    it('包含后端真实字段，不含臆造字段', () => {
      const fields = usePlatformFormSchema(false).map((s) => s.fieldName);
      // 真实字段
      for (const f of [
        'platformId',
        'platformIp',
        'platformPort',
        'platformDomain',
        'localClientId',
        'localIp',
        'localPort',
        'charset',
        'transport',
      ]) {
        expect(fields).toContain(f);
      }
      // 臆造字段必须不存在
      for (const bad of [
        'serverIp',
        'serverPort',
        'serverDomain',
        'localClientIp',
        'localClientPort',
        'platformName',
      ]) {
        expect(fields).not.toContain(bad);
      }
    });

    it('编辑模式下 platformId 只读', () => {
      const schema = usePlatformFormSchema(true);
      const platformIdField = schema
        .filter(
          (s): s is Extract<typeof s, { fieldName: string }> =>
            s.fieldName !== undefined,
        )
        .find((s) => s.fieldName === 'platformId');
      expect((platformIdField?.componentProps as any)?.disabled).toBe(true);
    });

    it('treats both GB IDs as 20-digit strings instead of credential fields', () => {
      for (const isEdit of [false, true]) {
        for (const name of ['platformId', 'localClientId']) {
          const field = usePlatformFormSchema(isEdit).find(
            (candidate) => candidate.fieldName === name,
          );
          expect(field?.componentProps).toMatchObject({
            autocomplete: 'off',
            inputmode: 'numeric',
          });
          const rule = field?.rules;
          if (!rule || typeof rule === 'string' || !('safeParse' in rule)) {
            throw new Error('Expected schema-level GB ID validation');
          }
          expect(rule.safeParse('04020000002000000001').success).toBe(true);
          for (const invalid of [
            '',
            undefined,
            'x'.repeat(32),
            '1'.repeat(32),
            '1'.repeat(19),
          ]) {
            expect(rule.safeParse(invalid).success).toBe(false);
          }
        }
      }
    });

    it('必填字段带 required 规则', () => {
      const schema = usePlatformFormSchema(false);
      for (const f of [
        'platformId',
        'platformIp',
        'platformPort',
        'localClientId',
      ]) {
        expect(
          schema
            .filter(
              (s): s is Extract<typeof s, { fieldName: string }> =>
                s.fieldName !== undefined,
            )
            .find((s) => s.fieldName === f)?.rules,
        ).toBeTruthy();
      }
    });
  });

  describe('usePlatformDrawerSchema', () => {
    type DrawerItem = ReturnType<
      typeof usePlatformDrawerSchema
    >[number][number];
    function isGroup(
      field: DrawerItem,
    ): field is Extract<DrawerItem, { type: 'group' }> {
      return 'type' in field && field.type === 'group';
    }

    it('separates the two identities and keeps authentication collapsed', () => {
      const [remote, identity, protocol] = usePlatformDrawerSchema();
      expect(remote.filter((f) => !isGroup(f)).map((f) => f.fieldName)).toEqual(
        ['id', 'platformId', 'platformIp', 'platformPort', 'platformDomain'],
      );
      const auth = remote.find((item) => isGroup(item));
      expect(auth?.defaultCollapsed).toBe(true);
      expect(auth?.children.map((f) => f.fieldName)).toEqual([
        'username',
        'password',
      ]);
      expect(identity.map((f) => f.fieldName)).toEqual([
        'localClientId',
        'localIp',
        'localPort',
      ]);
      expect(protocol.map((f) => f.fieldName)).toEqual([
        'transport',
        'registerExpires',
        'keepaliveInterval',
        'charset',
      ]);
      for (const [name, min, max] of [
        ['keepaliveInterval', 10, 300],
        ['registerExpires', 60, 7200],
      ] as const) {
        const rule = usePlatformFormSchema().find(
          (f) => f.fieldName === name,
        )?.rules;
        if (!rule || typeof rule === 'string' || !('safeParse' in rule))
          throw new Error('Missing numeric rule');
        for (const value of [min - 1, max + 1, min + 0.5])
          expect(rule.safeParse(value).success).toBe(false);
        for (const value of [min, max, undefined])
          expect(rule.safeParse(value).success).toBe(true);
      }
    });

    it('preserves every request field and its create/edit rules and defaults', () => {
      for (const isEdit of [false, true]) {
        const fields = usePlatformDrawerSchema(isEdit)
          .flat()
          .flatMap((field) => (isGroup(field) ? field.children : [field]));
        const ordered = fields.toSorted((a, b) =>
          a.fieldName.localeCompare(b.fieldName),
        );
        const flat = usePlatformFormSchema(isEdit).toSorted((a, b) =>
          (a.fieldName ?? '').localeCompare(b.fieldName ?? ''),
        );
        expect(JSON.stringify(ordered)).toBe(JSON.stringify(flat));
      }
    });
  });

  describe('usePlatformColumns —— 表格列', () => {
    it('含 registerStatus 列且用 CellTag 渲染', () => {
      const cols = usePlatformColumns(vi.fn()) ?? [];
      const statusCol = cols.find((c: any) => c.field === 'registerStatus');
      expect(statusCol).toBeDefined();
      expect((statusCol as any).cellRender?.name).toBe('CellTag');
    });

    it('操作列含 subscribe（订阅详情）操作', () => {
      const cols = usePlatformColumns(vi.fn()) ?? [];
      const opCol = cols.find((c: any) => c.field === 'operation');
      expect(opCol?.slots?.default).toBe('actions');
      expect(usePlatformActions().map((o) => o.code)).toEqual([
        'edit',
        'heartbeat',
        'subscribe',
        'delete',
      ]);
    });
  });

  describe('usePlatformGridFormSchema —— 筛选条件', () => {
    it('含 platformIp 与 registerStatus 筛选，不含臆造 serverIp', () => {
      const fields = usePlatformGridFormSchema().map((s) => s.fieldName);
      expect(fields).toContain('platformIp');
      expect(fields).toContain('registerStatus');
      expect(fields).not.toContain('serverIp');
    });
  });
});
