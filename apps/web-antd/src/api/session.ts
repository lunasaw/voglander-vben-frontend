import { shallowRef } from 'vue';

// A login boundary invalidates both the original requests and their queued retries,
// even if the server issues the same token again.
const generation = shallowRef(0);
let refreshing: Promise<string> | undefined;

export function currentSession() {
  return generation.value;
}

export function changeSession() {
  refreshing = undefined;
  return ++generation.value;
}

export function refreshOnce(refresh: () => Promise<string>) {
  const session = generation.value;
  refreshing ??= refresh().finally(() => {
    if (generation.value === session) refreshing = undefined;
  });
  return refreshing;
}
