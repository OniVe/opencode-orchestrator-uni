/**
 * Process-wide per-key serialization for read-merge-write storage documents.
 *
 * `ctx.storage` exposes only `get`/`set`/`remove`: there is no compare-and-swap.
 * Two plugin instances in one process (a double load, a config reload that
 * overlaps the previous instance) can still read the same document and write
 * back stale snapshots, unless their read-merge-write cycles are serialized.
 * This helper chains operations on one storage key: the next operation starts
 * only after the previous one settles. The lock is in-memory and process-wide;
 * a second OS process is a documented limitation (see the docs: cross-process
 * writes are merged best-effort and a conflict marks the counters `partial`).
 *
 * The map is bounded by the number of keys with an operation in flight: a
 * settled tail is removed, so it does not grow with sessions.
 */
const locks = new Map<string, Promise<void>>()

/** Run `operation` while holding the process-wide lock for `key`. */
export async function withStorageLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  // The tail resolves when this operation released the lock, whatever its
  // outcome; a failing operation must not poison later waiters.
  const tail = previous.catch(() => undefined).then(() => gate)
  locks.set(key, tail)
  try {
    await previous.catch(() => undefined)
    return await operation()
  } finally {
    release()
    if (locks.get(key) === tail) locks.delete(key)
  }
}
