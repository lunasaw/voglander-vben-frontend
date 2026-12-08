/** Completion-paced polling: one timer and one request per visible session. */
export function createForegroundPoll(
  task: (signal: AbortSignal) => Promise<unknown>,
  delay: number,
) {
  let active = false;
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function refresh() {
    if (!active || controller) return;
    clearTimeout(timer);
    const current = new AbortController();
    controller = current;
    try {
      await task(current.signal);
    } catch {
      // The caller owns the error state. Unsuccessful reads can retry on the cadence.
    } finally {
      if (controller === current) {
        controller = undefined;
        if (active) timer = setTimeout(refresh, delay);
      }
    }
  }
  function setActive(value: boolean) {
    if (value === active) return;
    active = value;
    if (value) void refresh();
    else {
      clearTimeout(timer);
      controller?.abort();
      controller = undefined;
    }
  }
  return { refresh, setActive };
}
