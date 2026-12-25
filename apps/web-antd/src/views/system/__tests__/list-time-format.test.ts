import { formatDateTime, setCurrentTimezone } from '@vben/utils';

import { describe, expect, it, vi } from 'vitest';

import { useColumns as useDeptColumns } from '../dept/data';
import { useColumns as useRoleColumns } from '../role/data';
import { useColumns as useUserColumns } from '../user/data';

vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));

vi.mock('#/locales', () => ({
  $t: (key: string) => key,
}));

vi.mock('#/api/system/dept', () => ({
  getDeptList: vi.fn(),
}));

describe('system management list createTime formatting (#298)', () => {
  it('configures formatDateTime formatter on createTime for dept, role, and user tables', () => {
    const noop = () => {};
    const deptCol = useDeptColumns(noop, true)?.find(
      (col) => col.field === 'createTime',
    );
    const deptUnpinnedCol = useDeptColumns(noop, false)?.find(
      (col) => col.field === 'createTime',
    );
    const roleCol = useRoleColumns(noop)?.find(
      (col) => col.field === 'createTime',
    );
    const userCol = useUserColumns(noop)?.find(
      (col) => col.field === 'createTime',
    );

    expect(deptCol?.formatter).toBe('formatDateTime');
    expect(deptUnpinnedCol?.formatter).toBe('formatDateTime');
    expect(roleCol?.formatter).toBe('formatDateTime');
    expect(userCol?.formatter).toBe('formatDateTime');
  });

  it('formats contract millisecond timestamps consistently into readable datetime', () => {
    setCurrentTimezone('Asia/Shanghai');
    expect(formatDateTime(1_767_319_200_000)).toBe('2026-01-02 10:00:00');
    expect(formatDateTime('2026-01-02T10:00:00+08:00')).toBe(
      '2026-01-02 10:00:00',
    );
    expect(formatDateTime(undefined)).toBe('');
  });
});
