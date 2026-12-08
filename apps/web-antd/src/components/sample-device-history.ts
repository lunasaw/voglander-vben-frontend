export type SampleProtocol = 'GB28181' | 'ONVIF';

const eventLabels = {
  CATALOG: '目录上报',
  DISCOVERY: '发现设备',
  HEARTBEAT: '心跳',
  OFFLINE: '设备离线',
  REGISTER: '设备注册',
} as const;

type EventKind = keyof typeof eventLabels;

export interface SampleHistoryEvent {
  at: string;
  kind: EventKind;
  summary: string;
}

export interface SampleDeviceDetails {
  deviceId: string;
  history: SampleHistoryEvent[];
  name: string;
  protocol: SampleProtocol;
}

export function sampleEventLabel(kind: EventKind): string {
  return eventLabels[kind];
}

/** Never infer events from a sample's name, status or coordinates. */
export function readSampleHistory(value: unknown): SampleHistoryEvent[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((event: unknown) => {
      if (!event || typeof event !== 'object') return [];
      const { at, kind, summary } = event as Partial<SampleHistoryEvent>;
      if (
        typeof kind !== 'string' ||
        !Object.hasOwn(eventLabels, kind) ||
        typeof at !== 'string' ||
        !Number.isFinite(Date.parse(at)) ||
        typeof summary !== 'string' ||
        !summary.trim()
      ) {
        return [];
      }
      return [{ at, kind, summary: summary.trim() }];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
