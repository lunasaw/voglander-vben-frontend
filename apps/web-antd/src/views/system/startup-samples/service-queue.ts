import type { diagnosticsView } from './diagnostics';

import { statusLabel } from './diagnostics';

type Diagnostic = ReturnType<typeof diagnosticsView>['rows'][number];
export const serviceStatusLabel = { ...statusLabel, DEGRADED: '部分异常' };
type ServiceStatus = keyof typeof serviceStatusLabel;
export type ServiceRow = Omit<Diagnostic, 'status'> & { status: ServiceStatus };

const priority: Record<ServiceStatus, number> = {
  DOWN: 0,
  DEGRADED: 1,
  NOT_CONFIGURED: 2,
  STARTING: 3,
  UNKNOWN: 4,
  CONFIGURED: 5,
  UP: 6,
  DISABLED: 7,
};

export function serviceQueue(diagnostics: Diagnostic[]) {
  const rows = diagnostics
    .map((row): ServiceRow => ({
      ...row,
      status:
        row.status === 'DOWN' && row.partialHeartbeat ? 'DEGRADED' : row.status,
    }))
    .sort((a, b) => priority[a.status] - priority[b.status]);
  const attention = rows.filter(
    ({ status }) => status === 'DOWN' || status === 'DEGRADED',
  );
  return {
    attention,
    core: rows.filter(({ group }) => group === '核心服务'),
    business: rows.filter(({ group }) => group === '业务能力'),
    counts: {
      attention: attention.length,
      pending: rows.filter(({ status }) =>
        ['NOT_CONFIGURED', 'STARTING', 'UNKNOWN'].includes(status),
      ).length,
      ready: rows.filter(({ status }) => status === 'UP').length,
      configured: rows.filter(({ status }) => status === 'CONFIGURED').length,
      disabled: rows.filter(({ status }) => status === 'DISABLED').length,
    },
  };
}
