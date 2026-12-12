/** BoundedCache — см. spec.md: LRU-кэш с абсолютным TTL и лимитом размера. */

export interface BoundedCacheOptions {
  readonly capacity: number
  readonly ttlMs: number
  readonly now?: () => number
}

interface Entry<V> {
  value: V
  expiresAt: number
}

export class BoundedCache<K, V> {
  private readonly capacity: number
  private readonly ttlMs: number
  private readonly now: () => number
  private readonly entries = new Map<K, Entry<V>>()

  constructor(options: BoundedCacheOptions) {
    if (options === null || typeof options !== "object") throw new Error("BoundedCache: options are required")
    if (!Number.isInteger(options.capacity) || options.capacity < 1) {
      throw new Error("BoundedCache: capacity must be a positive integer")
    }
    if (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0) {
      throw new Error("BoundedCache: ttlMs must be a positive finite number")
    }
    if (options.now !== undefined && typeof options.now !== "function") {
      throw new Error("BoundedCache: now must be a function")
    }
    this.capacity = options.capacity
    this.ttlMs = options.ttlMs
    this.now = options.now ?? Date.now
  }

  get size(): number {
    return this.entries.size
  }

  set(key: K, value: V): void {
    const now = this.now()
    this.sweepExpired(now)
    this.entries.delete(key)
    this.entries.set(key, { value, expiresAt: now + this.ttlMs })
    this.evictOverflow()
  }

  get(key: K): V | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key)
      return undefined
    }
    this.touch(key)
    return entry.value
  }

  has(key: K): boolean {
    const entry = this.entries.get(key)
    if (entry === undefined) return false
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key)
      return false
    }
    return true
  }

  delete(key: K): boolean {
    return this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }

  private touch(key: K): void {
    const entry = this.entries.get(key)
    if (entry === undefined) return
    this.entries.delete(key)
    this.entries.set(key, entry)
  }

  private sweepExpired(now: number): void {
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt) this.entries.delete(key)
    }
  }

  private evictOverflow(): void {
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next()
      if (oldest.done) return
      this.entries.delete(oldest.value)
    }
  }
}
