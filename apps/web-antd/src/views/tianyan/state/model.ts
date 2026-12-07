import type { Observation } from '../api/types';

export function revisionStore<T extends { revision: number }>() {
  const revisions = new Map<string, number>();
  const rows = new Map<string, T>();
  function accept(id: string, revision: number) {
    if (
      !id ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision <= (revisions.get(id) ?? -1)
    )
      return false;
    revisions.set(id, revision);
    return true;
  }
  return {
    clear() {
      revisions.clear();
      rows.clear();
    },
    remove(id: string, revision: number) {
      if (!accept(id, revision)) return false;
      rows.delete(id);
      return true;
    },
    upsert(id: string, row: T) {
      if (!accept(id, row.revision)) return false;
      rows.set(id, row);
      return true;
    },
    values: () => [...rows.values()],
  };
}

export function orderObservations(rows: Observation[]) {
  return [...rows].sort(
    (a, b) =>
      Date.parse(a.observedAt) - Date.parse(b.observedAt) ||
      (a.observationId < b.observationId
        ? -1
        : a.observationId > b.observationId
          ? 1
          : 0),
  );
}
export interface TimelineNode {
  count: number;
  first: Observation;
  id: string;
  observationIds: string[];
  last: Observation;
}
export function compactObservations(rows: Observation[]) {
  const nodes: TimelineNode[] = [];
  for (const row of orderObservations(rows)) {
    const previous = nodes.at(-1);
    if (
      previous &&
      previous.last.kind === row.kind &&
      previous.last.cameraId === row.cameraId
    ) {
      previous.last = row;
      previous.count++;
      previous.observationIds.push(row.observationId);
    } else
      nodes.push({
        count: 1,
        first: row,
        id: row.observationId,
        last: row,
        observationIds: [row.observationId],
      });
  }
  return nodes;
}

export function activeRouteLegs(rows: Observation[]) {
  const hits = orderObservations(rows).filter((row) => row.kind === 'HIT');
  return hits.slice(1).flatMap((to, i) => {
    const from = hits[i]!;
    if (
      !from.position ||
      !to.position ||
      !from.cameraId ||
      !to.cameraId ||
      from.cameraId === to.cameraId
    )
      return [];
    return [{ from, key: from.observationId + ':' + to.observationId, to }];
  });
}

export function canFollowNeighbor(input: {
  block: boolean;
  candidateRegion: string;
  city: boolean;
  connected: boolean;
  isNew: boolean;
  neighbors: Set<string>;
  now: number;
  quietSince: number;
}) {
  return (
    input.city &&
    input.connected &&
    !input.block &&
    input.isNew &&
    input.now - input.quietSince >= 60_000 &&
    input.neighbors.has(input.candidateRegion)
  );
}

export const observationLabel = {
  ERROR: '采集出错',
  HIT: '匹配命中',
  NO_MATCH: '已采样，无匹配',
  PENDING_VERIFICATION: '待确认',
  SOURCE_GAP: '采集空档或断流',
};
