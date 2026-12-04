/** Coalesces concurrent SDK startup; a transient error must never poison a later retry. */
export function createSdkLoader<T>(start: (key: string) => Promise<T>,
  pause = () => new Promise<void>(resolve => setTimeout(resolve, 450))) {
  let pending: { key: string; promise: Promise<T> } | undefined;
  return (key: string): Promise<T> => {
    if (!key.trim()) return Promise.reject(new Error('缺少高德地图 JS Key'));
    if (pending?.key === key) return pending.promise;
    if (pending) return Promise.reject(new Error('页面中的地图 Key 已变更，需要刷新'));
    const promise = Promise.resolve().then(() => start(key)).catch(async () => {
      await pause();
      return start(key);
    }).catch((error: unknown) => {
      if (pending?.promise === promise) pending = undefined;
      throw error;
    });
    pending = { key, promise };
    return promise;
  };
}
