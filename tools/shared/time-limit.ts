// A promise that gives up after `ms` with a fallback value, for reads that may
// never finish (streaming or long-polling responses, stalled media).

export function withTimeLimit<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise.catch(() => fallback), limit]).finally(() => clearTimeout(timer));
}
