// A login boundary invalidates both the original requests and their queued retries,
// even if the server issues the same token again.
let generation = 0;
let refreshing: Promise<string> | undefined;

export function currentSession() {
  return generation;
}

export function changeSession() {
  refreshing = undefined;
  return ++generation;
}

export function refreshOnce(refresh: () => Promise<string>) {
  const session = generation;
  refreshing ??= refresh().finally(() => {
    if (generation === session) refreshing = undefined;
  });
  return refreshing;
}
