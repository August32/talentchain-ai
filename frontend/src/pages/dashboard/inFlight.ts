/** Cache only in-flight work; identity transitions invalidate it without caching results. */
export function scopedInFlight<T>() {
  let owner: string | null = null;
  let pending: Promise<T> | null = null;
  return {
    clear() { owner = null; pending = null; },
    get(key: string, operation: () => Promise<T>): Promise<T> {
      if (owner === key && pending) return pending;
      owner = key;
      const request = operation();
      pending = request;
      void request.finally(() => { if (pending === request) { pending = null; owner = null; } }).catch(() => {});
      return request;
    },
  };
}
