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

const recordings = (device: string, lab: boolean) =>
  lab
    ? '/api/v1/onvif/lab/device-recording'
    : `/api/v1/onvif/devices/${encodeURIComponent(device)}/recordings`;

export function deviceRecordingCapabilities(
  device: string,
  credentials: OnvifCredentials,
  lab = false,
) {
  return requestClient.post<{ recording: boolean; replay: boolean; search: boolean }>(
    `${recordings(device, lab)}/capabilities`,
    credentials,
  );
}

export function searchDeviceArchives(
  device: string,
  credentials: OnvifCredentials,
  window: DeviceArchiveWindow,
  lab = false,
) {
  return requestClient.post<DeviceArchive[]>(`${recordings(device, lab)}/search`, {
    ...window,
    credentials,
  });
}

export function playDeviceArchive(
  device: string,
  credentials: OnvifCredentials,
  window: DeviceArchiveWindow,
  recordingToken: string,
  lab = false,
) {
  return requestClient.post<OnvifPreview>(`${recordings(device, lab)}/playback`, {
    ...window,
    credentials,
    recordingToken,
  });
}

export function stopDeviceArchive(device: string, stream: string, lab = false) {
  return requestClient.delete(`${recordings(device, lab)}/playback/${encodeURIComponent(stream)}`);
}

export function deviceRecordingJobs(device: string, credentials: OnvifCredentials, lab = false) {
  return requestClient.post<DeviceRecordingJob[]>(`${recordings(device, lab)}/jobs`, credentials);
}

export function setDeviceRecordingJobMode(
  device: string,
  credentials: OnvifCredentials,
  job: string,
  mode: 'Active' | 'Idle',
  lab = false,
) {
  return requestClient.put<{ recordingToken: string; state: string }>(
    `${recordings(device, lab)}/jobs/mode`,
    { credentials, job, mode },
  );
}
