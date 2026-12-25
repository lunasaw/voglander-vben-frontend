import type { OnvifCredentials, OnvifPreview } from './onvif';

import { requestClient } from '#/api/request';

export interface DeviceArchiveWindow {
  from: string;
  to: string;
}

export interface DeviceArchive {
  content: string;
  earliest: string;
  latest: string;
  status: string;
  token: string;
}

export interface DeviceRecordingJob {
  mode: string;
  recordingToken: string;
  token: string;
}

const recordings = (device: string) =>
  `/api/v1/onvif/devices/${encodeURIComponent(device)}/recordings`;

export function deviceRecordingCapabilities(
  device: string,
  credentials: OnvifCredentials,
) {
  return requestClient.post<{
    recording: boolean;
    replay: boolean;
    search: boolean;
  }>(`${recordings(device)}/capabilities`, credentials);
}

export function searchDeviceArchives(
  device: string,
  credentials: OnvifCredentials,
  window: DeviceArchiveWindow,
) {
  return requestClient.post<DeviceArchive[]>(`${recordings(device)}/search`, {
    ...window,
    credentials,
  });
}

export function playDeviceArchive(
  device: string,
  credentials: OnvifCredentials,
  window: DeviceArchiveWindow,
  recordingToken: string,
) {
  return requestClient.post<OnvifPreview>(`${recordings(device)}/playback`, {
    ...window,
    credentials,
    recordingToken,
  });
}

export function stopDeviceArchive(device: string, stream: string) {
  return requestClient.delete(
    `${recordings(device)}/playback/${encodeURIComponent(stream)}`,
  );
}

export function deviceRecordingJobs(
  device: string,
  credentials: OnvifCredentials,
) {
  return requestClient.post<DeviceRecordingJob[]>(
    `${recordings(device)}/jobs`,
    credentials,
  );
}

export function setDeviceRecordingJobMode(
  device: string,
  credentials: OnvifCredentials,
  job: string,
  mode: 'Active' | 'Idle',
) {
  return requestClient.put<{ recordingToken: string; state: string }>(
    `${recordings(device)}/jobs/mode`,
    { credentials, job, mode },
  );
}
