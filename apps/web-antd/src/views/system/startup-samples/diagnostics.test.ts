import { describe, expect, it } from 'vitest';

import { diagnosticsView, statusLabel } from './diagnostics';

describe('startup diagnostics display', () => {
  it('does not turn unknown or omitted observations into healthy components', () => {
    const report = diagnosticsView({
      items: [
        {
          id: 'database',
          status: 'UP',
          reason: 'HEALTHY',
          observedAt: '2026-12-08T03:00:00Z',
        },
        {
          id: 'redis',
          status: 'UNTRUSTED',
          reason: 'redis://password@example.com',
          observedAt: null,
        },
        { id: 'future', status: 'UP', reason: '', observedAt: null },
      ],
      observedAt: '2026-12-08T03:00:00Z',
    });
    expect(report.rows.find((row) => row.id === 'database')).toMatchObject({
      status: 'UP',
    });
    expect(report.rows.find((row) => row.id === 'redis')).toMatchObject({
      status: 'UNKNOWN',
    });
    expect(report.rows.find((row) => row.id === 'zlm')).toMatchObject({
      status: 'UNKNOWN',
    });
    expect(report.rows.map<string>((row) => row.id)).not.toContain(
      'protocolLab',
    );
    expect(report.rows.map<string>((row) => row.id)).not.toContain('future');
    expect(JSON.stringify(report)).not.toContain('password');
    expect(report.counts.UP).toBe(1);
    expect(statusLabel.DOWN).toBe('不可用');
  });
  it('separates credential presence from health and shows safe ZLM counts', () => {
    const report = diagnosticsView({
      observedAt: null,
      items: [
        {
          id: 'zlm',
          status: 'DOWN',
          reason: 'HEARTBEAT_PARTIAL',
          observedAt: null,
          configuredCount: 2,
          healthyCount: 1,
        },
        {
          id: 'amapRouting',
          status: 'CONFIGURED',
          reason: 'CREDENTIALS_PRESENT',
          observedAt: null,
        },
      ],
    });
    expect(report.rows.find((row) => row.id === 'zlm')?.media).toStrictEqual({
      configured: 2,
      healthy: 1,
    });
    expect(
      report.rows.find((row) => row.id === 'amapRouting')?.reason,
    ).toContain('未调用外部接口');
    expect(report.counts.UP).toBe(0);
    expect(report.counts.CONFIGURED).toBe(1);
  });
});
