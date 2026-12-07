export interface LruLimits {
  /** Most entries kept. */
  maxEntries: number
  /** Most bytes kept, the sum of the entries' declared sizes. */
  maxBytes: number
}

/**
 * A least-recently-used cache, bounded by entry count and by declared bytes, per process. A read makes its entry the
 * most recent; a write past either limit drops the least recent entries. An entry bigger than the whole byte budget is
 * never kept.
 */
export class LruCache<V> {
  // Insertion order is recency order: the first key is the least recently used.
  private readonly entries = new Map<string, { value: V; bytes: number }>()
  private totalBytes = 0

  constructor(private readonly limits: LruLimits) {}

  get size(): number {
    return this.entries.size
  }

  get bytes(): number {
    return this.totalBytes
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key)
    if (entry == null) return undefined
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key: string, value: V, bytes: number): void {
    this.remove(key)
    if (bytes > this.limits.maxBytes) return
    this.entries.set(key, { value, bytes })
    this.totalBytes += bytes
    while (this.entries.size > this.limits.maxEntries || this.totalBytes > this.limits.maxBytes) {
      const [oldest] = this.entries.keys()
      if (oldest === undefined) break
      this.remove(oldest)
    }
  }

  clear(): void {
    this.entries.clear()
    this.totalBytes = 0
  }

  private remove(key: string): void {
    const entry = this.entries.get(key)
    if (entry == null) return
    this.entries.delete(key)
    this.totalBytes -= entry.bytes
  }
}
