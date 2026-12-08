import { describe, expect, it } from 'vitest';

import { readSampleHistory } from './sample-device-history';

describe('readSampleHistory', () => {
  it('shows only valid synthetic history events, newest first, without changing server fields', () => {
    const first = {kind:'REGISTER',at:'2026-12-08T06:00:00Z',summary:'模拟注册'};
    const last = {kind:'OFFLINE',at:'2026-12-08T07:00:00Z',summary:'模拟离线'};
    expect(readSampleHistory([
      first, null, 12, {kind:'PLAY',at:last.at,summary:'不支持'},
      {kind:'HEARTBEAT',at:'not-a-date',summary:'不支持'},last,
      {kind:'CATALOG',at:last.at,summary:' '},
    ])).toEqual([last,first]);
  });

  it('supports older backends without history and does not manufacture any records', () => {
    expect(readSampleHistory(undefined)).toEqual([]);
    expect(readSampleHistory([])).toEqual([]);
    expect(readSampleHistory({})).toEqual([]);
  });
});
