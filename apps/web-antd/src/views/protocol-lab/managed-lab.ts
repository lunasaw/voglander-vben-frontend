export interface ManagedSipEvent {
  at: number | string;
  direction: 'DEVICE_TO_PLATFORM' | 'PLATFORM_TO_DEVICE';
  fields: Record<string, unknown>;
  seq: number;
  topic: string;
}

export function managedEventTime(at: ManagedSipEvent['at']) {
  return typeof at === 'number' ? at : Date.parse(at);
}

export function mergeManagedTimeline(
  current: ManagedSipEvent[],
  incoming: ManagedSipEvent[],
  reset: boolean,
) {
  const events = new Map<number, ManagedSipEvent>(
    reset ? [] : current.map((event) => [event.seq, event]),
  );
  for (const row of incoming) {
    if (
      !Number.isSafeInteger(row?.seq) ||
      row.seq < 1 ||
      typeof row.topic !== 'string' ||
      !Number.isFinite(managedEventTime(row.at)) ||
      managedEventTime(row.at) < 1 ||
      !['DEVICE_TO_PLATFORM', 'PLATFORM_TO_DEVICE'].includes(row.direction)
    )
      continue;
    events.set(row.seq, row);
  }
  return [...events.values()].sort((a, b) => a.seq - b.seq).slice(-200);
}
