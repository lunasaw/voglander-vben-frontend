import type { LabEvent } from '#/composables/useSseEvents';

import { onBeforeUnmount, ref, watch } from 'vue';

import { downloadConfig, getDevicePage } from '#/api/device';

const sections = {
  AUDIO: {
    key: 'audioParam',
    fields: ['audioEnable', 'audioFormat', 'sampleRate', 'channels'],
  },
  BASIC: {
    key: 'basicParam',
    fields: ['name', 'expiration', 'heartBeatInterval', 'heartBeatCount'],
  },
  VIDEO: {
    key: 'videoParamAttribute',
    fields: [
      'videoFormat',
      'resolution',
      'frameRate',
      'videoBitRate',
      'streamNumber',
    ],
  },
} as const;

export function configSnapshot(
  raw: string,
  id: string,
  type: string,
  sn: string,
) {
  const data = JSON.parse(raw);
  if (
    !Object.hasOwn(sections, type) ||
    data?.deviceId !== id ||
    data.result !== 'OK' ||
    !sn ||
    String(data.sn) !== sn
  )
    return undefined;

  // Export only the requested, explicitly named device settings. Never copy extendInfo.
  const { key, fields } = sections[type as keyof typeof sections];
  const source = data[key]?.[key] ?? data[key];
  if (!source) return undefined;
  const values: Record<string, number | string> = {};
  for (const field of fields) {
    const value = source[field];
    if (typeof value === 'number' || typeof value === 'string')
      values[field] = value;
  }
  if (Object.keys(values).length === 0) return undefined;

  const json = JSON.stringify(
    { deviceId: id, configType: type, sn, [key]: values },
    null,
    2,
  );
  return {
    href: `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
    filename: `${id}-${type}-${sn}.json`,
    values,
    type,
  };
}

/** The HTTP response confirms dispatch only. Correlate a new SIP receipt with the stored snapshot. */
export function useDeviceConfig(
  device: () => string,
  events: () => LabEvent[],
) {
  const config = ref<ReturnType<typeof configSnapshot>>();
  const configStatus = ref<'' | 'configUnavailable' | 'waitingConfig'>('');
  let pending: AbortController | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let unwatch: (() => void) | undefined;

  function cancel() {
    pending?.abort();
    pending = undefined;
    clearTimeout(timeout);
    unwatch?.();
    unwatch = undefined;
  }

  function reset() {
    cancel();
    configStatus.value = '';
    config.value = undefined;
  }

  async function requestConfig(type: string) {
    reset();
    const id = device();
    const request = new AbortController();
    pending = request;
    configStatus.value = 'waitingConfig';
    // useSseEvents numbers the first event zero. Only an empty history precedes it.
    const baseline = events().at(-1)?.seq ?? -1;
    function unavailable() {
      if (request.signal.aborted) return;
      configStatus.value = 'configUnavailable';
      cancel();
    }
    timeout = setTimeout(unavailable, 10_000);
    // The device can reply before the command HTTP request returns.
    const receipt = new Promise<LabEvent>((resolve) => {
      unwatch = watch(
        () =>
          events().findLast(
            ({ data, seq, topic }) =>
              seq > baseline &&
              topic === 'device.config_download' &&
              data.deviceId === id &&
              (data.configType === type ||
                (!data.configType && data.result === 'ERROR')),
          ),
        (ev) => {
          if (ev) resolve(ev);
        },
      );
    });
    try {
      const sent = await downloadConfig(id, type);
      if (!sent) throw new Error('ConfigDownload');
      void receipt.then(async ({ data }) => {
        if (request.signal.aborted) return;
        if (data.result !== 'OK' || !data.sn) return unavailable();
        try {
          const page = await getDevicePage(
            { page: 1, size: 1 },
            { deviceId: id },
            request.signal,
          );
          if (request.signal.aborted) return;
          const raw = page.items.find((row) => row.deviceId === id)?.extendInfo
            ?.configDownload;
          const value = raw && configSnapshot(raw, id, type, String(data.sn));
          if (!value) return unavailable();
          config.value = value;
          configStatus.value = '';
          cancel();
        } catch {
          unavailable();
        }
      });
    } catch (error) {
      if (!request.signal.aborted) reset();
      throw error;
    }
  }

  watch(device, reset);
  onBeforeUnmount(reset);
  return { config, configStatus, requestConfig };
}
