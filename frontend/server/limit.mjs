// Per-instance fixed-window limit: LIMIT scans per WINDOW_MS for each client key.

export const LIMIT = 8;
export const WINDOW_MS = 60_000;
const MAX_KEYS = 5000;

const hits = new Map();

/** Records a scan for `key`. Returns 0 when allowed, otherwise the seconds to wait. */
export function takeToken(key, now = Date.now()) {
  let entry = hits.get(key);
  if (!entry || now - entry.start >= WINDOW_MS) {
    if (hits.size >= MAX_KEYS) hits.clear();
    entry = { start: now, count: 0 };
    hits.set(key, entry);
  }
  if (entry.count >= LIMIT) return Math.max(1, Math.ceil((entry.start + WINDOW_MS - now) / 1000));
  entry.count += 1;
  return 0;
}

export function resetLimits() {
  hits.clear();
}
