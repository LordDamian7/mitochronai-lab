/**
 * Small in-memory rate limits for the public demo (one server process, so memory is enough). Each bucket keeps the
 * recent request times per visitor address; old entries are dropped as they're read, and a bucket that grows past
 * MAX_KEYS is cleared, so typing random addresses can't fill memory.
 */
const MAX_KEYS = 20_000;

declare global {
  // eslint-disable-next-line no-var
  var __mclRate: Map<string, Map<string, number[]>> | undefined;
}

function bucket(name: string) {
  const all = (globalThis.__mclRate ??= new Map());
  let b: Map<string, number[]> | undefined = all.get(name);
  if (!b) all.set(name, (b = new Map()));
  if (b.size > MAX_KEYS) b.clear();
  return b;
}

/** How many times `key` was counted in `name` during the last `windowMs`. */
export function recent(name: string, key: string, windowMs: number, now = Date.now()): number {
  const b = bucket(name), times = (b.get(key) ?? []).filter((t: number) => t > now - windowMs);
  if (times.length) b.set(key, times); else b.delete(key);
  return times.length;
}

export function count(name: string, key: string, now = Date.now()) {
  const b = bucket(name);
  b.set(key, [...(b.get(key) ?? []), now]);
}

/** Counts this request and says whether it's within `limit` per `windowMs`. */
export function allow(name: string, key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (recent(name, key, windowMs, now) >= limit) return false;
  count(name, key, now);
  return true;
}
