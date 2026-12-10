import { onBeforeUnmount, ref, shallowRef } from 'vue';

export interface PickerPage<T> {
  hasMore: boolean;
  items: T[];
}

export function useMappingPicker<T>(
  fetchPage: (
    page: number,
    keyword: string,
    signal: AbortSignal,
  ) => Promise<PickerPage<T>>,
  keyOf: (item: T) => string,
) {
  const items = shallowRef<T[]>([]);
  const loading = ref(false);
  const failed = ref(false);
  const hasMore = ref(false);
  let page = 0;
  let keyword = '';
  let revision = 0;
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    ++revision;
    controller?.abort();
    clearTimeout(timer);
    loading.value = false;
  }

  async function load(reset: boolean) {
    stop();
    const token = revision;
    const request = new AbortController();
    controller = request;
    const next = reset ? 1 : page + 1;
    loading.value = true;
    failed.value = false;
    try {
      const result = await fetchPage(next, keyword, request.signal);
      if (token !== revision) return;
      const merged = new Map<string, T>();
      if (!reset) for (const item of items.value) merged.set(keyOf(item), item);
      for (const item of result.items) merged.set(keyOf(item), item);
      items.value = [...merged.values()];
      page = next;
      hasMore.value = result.hasMore;
    } catch {
      if (token === revision) failed.value = true;
    } finally {
      if (token === revision) loading.value = false;
    }
  }

  function restart(term = '') {
    keyword = term.trim();
    page = 0;
    items.value = [];
    hasMore.value = false;
    void load(true);
  }

  function search(term: string) {
    stop();
    items.value = [];
    hasMore.value = false;
    loading.value = true;
    timer = setTimeout(() => restart(term), 230);
  }

  function more() {
    if (hasMore.value && !loading.value) void load(false);
  }

  function retry() {
    if (!loading.value) void load(page === 0);
  }

  function clear() {
    stop();
    items.value = [];
    hasMore.value = false;
    failed.value = false;
    page = 0;
  }

  onBeforeUnmount(stop);
  return {
    clear,
    failed,
    hasMore,
    items,
    loading,
    more,
    restart,
    retry,
    search,
  };
}
