import { BoundedTtlCache } from './boundedTtlCache'

export interface SwrCacheOptions<T> {
  maxEntries: number
  /** Younger than this is served as is. */
  freshMs: number
  /** Older than fresh but younger than this is served at once and refreshed behind the answer. */
  staleMs: number
  /** Distinct upstream requests in flight; one more is refused instead of queued. */
  maxPending?: number
  /** Return false for placeholders ("still warming") that must not be stored. */
  cacheable?: (data: T) => boolean
}

export interface SwrResult<T> {
  data: T
  stale: boolean
}

/**
 * Bounded stale-while-revalidate cache for upstream reads.
 *
 * Identical concurrent requests share one upstream call, a visitor never waits
 * for a refresh of an answer the process already has, and an upstream outage
 * keeps the last good answer until the stale window closes.
 */
export class SwrCache<T> {
  private readonly entries: BoundedTtlCache<string, { at: number; data: T }>
  private readonly pending = new Map<string, Promise<T>>()
  private readonly options: SwrCacheOptions<T>

  constructor(options: SwrCacheOptions<T>) {
    this.options = options
    this.entries = new BoundedTtlCache({
      maxEntries: options.maxEntries,
      defaultTtlMs: options.staleMs,
    })
  }

  async get(key: string, load: () => Promise<T>): Promise<SwrResult<T>> {
    const hit = this.entries.get(key)
    if (!hit) return { data: await this.refresh(key, load), stale: false }

    const stale = Date.now() - hit.at >= this.options.freshMs
    // The visitor already has an answer; a failed refresh is retried by the
    // next request and must not surface as an unhandled rejection.
    if (stale) this.refresh(key, load).catch(() => {})
    return { data: hit.data, stale }
  }

  private refresh(key: string, load: () => Promise<T>): Promise<T> {
    const current = this.pending.get(key)
    if (current) return current
    if (this.pending.size >= (this.options.maxPending ?? 64)) {
      return Promise.reject(new Error('Upstream refresh capacity reached'))
    }
    const request = load()
      .then((data) => {
        if (this.options.cacheable?.(data) !== false) this.entries.set(key, { at: Date.now(), data })
        return data
      })
      .finally(() => this.pending.delete(key))
    this.pending.set(key, request)
    return request
  }
}
