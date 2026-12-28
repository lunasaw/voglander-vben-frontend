import { requestWithErrorMeta } from '#/api/request';

const path = '/business-settings/embedded-zlm';
const states = [
  'STOPPED',
  'STARTING',
  'RUNNING',
  'STOPPING',
  'FAILED',
] as const;

export interface EmbeddedZlmSnapshot {
  enabled: boolean;
  version: number;
  platform: string;
  supported: boolean;
  state: (typeof states)[number];
  reason: null | string;
}

function validate(snapshot: EmbeddedZlmSnapshot) {
  if (
    typeof snapshot?.enabled !== 'boolean' ||
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 0 ||
    !snapshot.platform ||
    typeof snapshot.platform !== 'string' ||
    typeof snapshot.supported !== 'boolean' ||
    !states.includes(snapshot.state) ||
    !(snapshot.reason === null || typeof snapshot.reason === 'string')
  ) {
    throw new TypeError('Invalid embedded ZLM status');
  }
  return snapshot;
}

export function readEmbeddedZlm(signal: AbortSignal) {
  return requestWithErrorMeta<EmbeddedZlmSnapshot>(path, {
    method: 'GET',
    signal,
  }).then(validate);
}

export function saveEmbeddedZlm(
  enabled: boolean,
  expectedVersion: number,
  signal: AbortSignal,
) {
  return requestWithErrorMeta<EmbeddedZlmSnapshot>(path, {
    method: 'PUT',
    data: { enabled, expectedVersion },
    signal,
    replayAfterRefresh: false,
  }).then(validate);
}
