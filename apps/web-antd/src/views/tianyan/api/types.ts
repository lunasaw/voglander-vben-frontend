export type TargetType = 'PERSON_DEMO' | 'VEHICLE_DEMO';
export type RouteMode = 'DRIVING' | 'WALKING';
export type ObservationKind =
  | 'ERROR'
  | 'HIT'
  | 'NO_MATCH'
  | 'PENDING_VERIFICATION'
  | 'SOURCE_GAP';
export type EvidenceKind = 'IMAGE' | 'RECORDING';

export interface Capabilities {
  enabled: boolean;
  evidenceKinds: EvidenceKind[];
  limits: Record<string, number>;
  reason?: string;
  regionVersion: string;
  routeModes: RouteMode[];
  schemaVersion: string;
  serverTime: string;
}

export interface Position {
  crs: 'GCJ02' | 'UNKNOWN' | 'WGS84';
  latitude: number;
  longitude: number;
}
export interface Region {
  code: string;
  hasChildren: boolean;
  label: string;
  level: string;
  parentCode?: null | string;
}
export interface Page<T> {
  items: T[];
  nextCursor?: null | string;
}
export interface EventQuery {
  bbox?: string;
  from: string;
  kind?: string;
  q?: string;
  regionCode?: string;
  regionVersion: string;
  to: string;
}
export interface EventRow {
  cameraId: string;
  cameraName?: string;
  eventId: string;
  evidenceId?: null | string;
  kind?: string;
  occurredAt: string;
  position?: null | Position;
  receivedAt: string;
  regionCode: string;
  revision: number;
  title: string;
}
export interface EventBucket {
  count: number;
  label: string;
  regionCode: string;
}
export interface Aggregates {
  asOf: string;
  items: EventBucket[];
}
export type RecentEvidence = EventRow & { evidenceId: string };
export interface Observation {
  cameraId?: null | string;
  cameraName?: null | string;
  evidenceId?: null | string;
  kind: ObservationKind;
  observationId: string;
  observedAt: string;
  position?: null | Position;
  receivedAt: string;
  revision: number;
  taskId: string;
}
export interface ObservationPage {
  items: Observation[];
  nextBefore?: null | string;
}
export interface TaskCreate {
  regionCode: string;
  regionVersion: string;
  targetRef: string;
  targetType: TargetType;
}
export interface Task extends TaskCreate {
  cleanupState?: string;
  collectionHealth?: string;
  createdAt?: string;
  lastEvidenceByCamera?: Record<string, Observation>;
  observedLatest?: null | Observation;
  revision: number;
  snapshotCursor?: null | string;
  state: string;
  taskId: string;
  updatedAt?: string;
}
export interface EvidenceOpen {
  availableFrom?: null | string;
  availableTo?: null | string;
  captureAt?: null | string;
  expiresAt?: null | string;
  mediaUrl?: null | string;
  openStatus: string;
}
export interface ReferenceRoute {
  path?: null | Position[];
  mode?: RouteMode;
  routeKey?: string;
  referenceOnly: true;
  status: 'PENDING' | 'READY' | 'UNAVAILABLE';
}
/** Domain payload fields are deliberately partial until an entity update is dispatched. */
export interface FeedFrame {
  entityId?: string;
  evidence?: EvidenceOpen;
  event?: EventRow;
  fresh?: boolean;
  kind?: ObservationKind;
  live?: boolean;
  observation?: Observation;
  payload?: EventRow | Observation | Task;
  reason?: string;
  resumeCursor?: null | string;
  revision?: number;
  task?: Task;
  taskId?: string;
  type: string;
}
