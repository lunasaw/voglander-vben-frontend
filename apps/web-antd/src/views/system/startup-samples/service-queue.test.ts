import { describe, expect, it } from 'vitest';

import { diagnosticsView } from './diagnostics';
import { serviceQueue } from './service-queue';

describe('startup service priorities', () => {
  it('moves unavailable and degraded ahead of configuration and readiness without calling unprobed credentials healthy', () => {
    const report = diagnosticsView({
      observedAt: '2026-12-08T03:00:00Z',
      items: [
        {
          id: 'database',
          status: 'UP',
          reason: 'PROBE_OK',
          observedAt: '2026-12-08T03:00:00Z',
        },
        {
          id: 'redis',
          status: 'DOWN',
          reason: 'PROBE_FAILED',
          observedAt: null,
        },
        {
          id: 'zlm',
          status: 'DOWN',
          reason: 'HEARTBEAT_PARTIAL',
          observedAt: null,
          configuredCount: 3,
          healthyCount: 2,
        },
        {
          id: 'amapBasemap',
          status: 'NOT_CONFIGURED',
          reason: 'CREDENTIALS_MISSING',
          observedAt: null,
        },
        {
          id: 'amapRouting',
          status: 'CONFIGURED',
          reason: 'CREDENTIALS_PRESENT',
          observedAt: null,
        },
      ],
    });
    const queue = serviceQueue(report.rows);
    expect(queue.attention.map(({ id }) => id)).toStrictEqual(['redis', 'zlm']);
    expect(queue.core.map(({ status }) => status)).toStrictEqual([
      'DOWN',
      'DEGRADED',
      'UP',
    ]);
    expect(queue.business.map(({ status }) => status)).toStrictEqual([
      'NOT_CONFIGURED',
      'UNKNOWN',
      'CONFIGURED',
    ]);
    expect(queue.counts).toStrictEqual({
      attention: 2,
      pending: 2,
      ready: 1,
      configured: 1,
      disabled: 0,
    });
  });
  it('does not infer degradation from counters when a different outage is reported', () => {
    const report = diagnosticsView({
      observedAt: null,
      items: [
        {
          id: 'zlm',
          status: 'DOWN',
          reason: 'PROBE_FAILED',
          observedAt: null,
          configuredCount: 3,
          healthyCount: 2,
        },
      ],
    });
    expect(serviceQueue(report.rows).attention[0]?.status).toBe('DOWN');
  });
});
