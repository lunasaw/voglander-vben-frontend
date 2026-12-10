import type { SampleHistoryEvent } from '#/components/sample-device-history';

import { requestClient } from '#/api/request';

const root = '/api/v1/onvif';

export interface OnvifCamera {
  address: string;
  id: string;
  name: string;
  node: string;
  startupExample?: boolean;
  startupHistory?: SampleHistoryEvent[];
  status?: 'offline';
}

export interface OnvifDiscovery {
  address: string;
  hardware: string;
  name: string;
}

export interface OnvifProfile {
  codec: string;
  fps: string;
  height: string;
  name: string;
  token: string;
  width: string;
}

export interface OnvifInformation {
  firmware: string;
  manufacturer: string;
  model: string;
  profiles: OnvifProfile[];
  serial: string;
}

export interface OnvifPreview {
  app: string;
  expiresAt: number;
  node: string;
  stream: string;
  vhost: string;
}

export interface OnvifCredentials {
  password: string;
  username: string;
}

export function loadOnvifState() {
  return requestClient.get<{
    credentialManagement: boolean;
    discovery: boolean;
    enabled: boolean;
    nativeUri: boolean;
  }>(`${root}/state`);
}

export function loadOnvifDevices() {
  return requestClient.get<OnvifCamera[]>(`${root}/devices`);
}

export function loadOnvifNodes() {
  return requestClient.get<{ id: string; name: string }[]>(`${root}/nodes`);
}

export function discoverOnvif(node: string) {
  return requestClient.post<OnvifDiscovery[]>(`${root}/discovery`, undefined, {
    params: { node },
  });
}

function camera(id: string) {
  return `${root}/devices/${encodeURIComponent(id)}`;
}

export function getOnvifDevice(id: string) {
  return requestClient.get<OnvifCamera>(camera(id));
}

export function saveOnvif(target: Omit<OnvifCamera, 'id'>, id?: string) {
  return id
    ? requestClient.put<OnvifCamera>(camera(id), target)
    : requestClient.post<OnvifCamera>(`${root}/devices`, target);
}

export function deleteOnvif(id: string) {
  return requestClient.delete(camera(id));
}

export function inspectOnvif(id: string, credentials: OnvifCredentials) {
  return requestClient.post<OnvifInformation>(
    `${camera(id)}/information`,
    credentials,
  );
}

export function resolveOnvif(
  id: string,
  profile: string,
  credentials: OnvifCredentials,
) {
  return requestClient.post<{ address: string; parametersHidden: boolean }>(
    `${camera(id)}/stream-uri`,
    { credentials, profile },
  );
}

export function previewOnvif(
  id: string,
  profile: string,
  credentials: OnvifCredentials,
) {
  return requestClient.post<OnvifPreview>(`${camera(id)}/preview`, {
    credentials,
    profile,
  }, { suppressGlobalError: true });
}

export function stopOnvif(id: string, stream: string) {
  return requestClient.delete(
    `${camera(id)}/preview/${encodeURIComponent(stream)}`,
    { suppressGlobalError: true },
  );
}

export interface OnvifLabServer {
  configured: boolean;
  endpoint?: string;
  owned: boolean;
  running: boolean;
}

export function loadOnvifLabServer() {
  return requestClient.get<OnvifLabServer>(`${root}/lab/server`);
}

export function startOnvifLabServer() {
  return requestClient.post<OnvifLabServer>(`${root}/lab/server`);
}

export function stopOnvifLabServer() {
  return requestClient.delete(`${root}/lab/server`);
}

export function runOnvifLabClient(
  address: string,
  credentials: OnvifCredentials,
) {
  return requestClient.post<{
    model: string;
    profiles: number;
    selected: string;
    streamResolved: boolean;
  }>(`${root}/lab/client`, { address, credentials });
}

export interface OnvifCredentialRule {
  id: string;
  label: string;
  node: string;
  cidr: string;
  manufacturer: string;
}

export interface OnvifCredentialCandidate extends OnvifDiscovery {
  state: 'deferred' | 'identity-changed' | 'no-rule' | 'pending' | 'verified' | 'verify-failed';
  rule?: string;
  info?: OnvifInformation;
}

const credentialApi = `${root}/credential-discovery`;

export function getOnvifCredentialRules() {
  return requestClient.get<{ available: boolean; items: OnvifCredentialRule[] }>(`${credentialApi}/rules`);
}

export function saveOnvifCredentialRule(input: Omit<OnvifCredentialRule, 'id'> & OnvifCredentials, id?: string) {
  return id ? requestClient.put<OnvifCredentialRule>(`${credentialApi}/rules/${encodeURIComponent(id)}`, input)
    : requestClient.post<OnvifCredentialRule>(`${credentialApi}/rules`, input);
}

export function removeOnvifCredentialRule(id: string) {
  return requestClient.delete(`${credentialApi}/rules/${encodeURIComponent(id)}`);
}

export function scanOnvifWithRules(node: string) {
  return requestClient.post<OnvifCredentialCandidate[]>(`${credentialApi}/scan`, undefined, { params: { node }, timeout: 45000 });
}

export function confirmOnvifCandidate(input: { node: string; address: string; name: string; manufacturer: string; ruleId: string }) {
  return requestClient.post<{ camera: OnvifCamera; info: OnvifInformation }>(`${credentialApi}/confirm`, input, { timeout: 20000 });
}
