import { SwrCache } from './swrCache'

type PlatformDomain = 'vacancies' | 'cv'

const TIMEOUT_MS = 20_000
const RETRY_DELAY_MS = 300
// A cold search costs the platform seconds (totals and statistics over the whole
// table), while listings change over minutes. Repeating a recent search answers
// at once and refreshes behind the answer; the platform's own cache is 60 s.
const FRESH_MS = 30_000
const STALE_MS = 15 * 60_000
const MAX_ENTRIES = 150

interface PlatformAnswer {
  payload: unknown
  cacheControl: string
}

export interface PlatformGetOptions {
  dropParams?: string[]
  /** Shapes the payload once, before it is cached. Must depend only on the query and `locale`. */
  transform?: (payload: unknown) => unknown
  /** UI language for answers the platform localises itself (it reads the i18n_lang cookie). */
  locale?: 'ru' | 'en'
}

/** An upstream answer that is a verdict about the request (bad filter, unknown id), not an outage. */
class PlatformRequestError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`HTTP ${status}`)
    this.status = status
  }
}

const cache = new SwrCache<PlatformAnswer>({
  maxEntries: MAX_ENTRIES,
  freshMs: FRESH_MS,
  staleMs: STALE_MS,
  maxPending: 64,
  cacheable: ({ payload }) => !(payload as { warming?: unknown } | null)?.warming,
})

function platformBaseUrl(domain: PlatformDomain): string {
  const key = domain === 'vacancies' ? 'VACANCIES_API_URL' : 'CV_API_URL'
  return String(process.env[key] || '').trim().replace(/\/$/, '')
}

function cacheKey(domain: PlatformDomain, upstream: URL, locale = ''): string {
  const params = new URLSearchParams(upstream.search)
  params.sort()
  return `${domain}|${upstream.pathname}|${locale}|${params}`
}

async function fetchPlatform(upstream: URL, locale?: string): Promise<Response> {
  const request = () => fetch(upstream, {
    headers: { Accept: 'application/json', ...(locale ? { Cookie: `i18n_lang=${locale}` } : {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  try {
    return await request()
  } catch (error) {
    // `fetch` throws TypeError when no connection was made, e.g. while the
    // platform container restarts during a deploy. A timeout is not retried.
    if (!(error instanceof TypeError)) throw error
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    return await request()
  }
}

/**
 * Forward one public read-only BFF request to the backend platform. Missing
 * configuration fails closed because the legacy domain implementation no
 * longer belongs to the website runtime.
 */
export async function requirePlatformGet(
  event: Parameters<typeof getRequestURL>[0],
  domain: PlatformDomain,
  path: string,
  options: PlatformGetOptions = {},
): Promise<unknown> {
  const baseUrl = platformBaseUrl(domain)
  if (!baseUrl) {
    throw createError({
      statusCode: 503,
      statusMessage: `${domain} backend is not configured`,
    })
  }

  const incoming = getRequestURL(event)
  const upstream = new URL(path, `${baseUrl}/`)
  upstream.search = incoming.search
  for (const name of options.dropParams ?? []) upstream.searchParams.delete(name)

  try {
    const { data, stale } = await cache.get(cacheKey(domain, upstream, options.locale), async () => {
      const response = await fetchPlatform(upstream, options.locale)
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) throw new PlatformRequestError(response.status)
        throw new Error(`${response.status} ${response.statusText}`)
      }
      const payload = await response.json()
      return {
        payload: options.transform ? options.transform(payload) : payload,
        cacheControl: response.headers.get('cache-control') || '',
      }
    })

    // A stale answer must not be pinned in the browser on top of its age here.
    const cacheControl = stale ? 'private, no-cache' : data.cacheControl
    if (cacheControl) setResponseHeader(event, 'Cache-Control', cacheControl)
    setResponseHeader(event, 'X-Backend-Platform', domain)
    return data.payload
  } catch (error) {
    if (error instanceof PlatformRequestError) {
      throw createError({ statusCode: error.status, statusMessage: `${domain} backend rejected the request` })
    }
    console.error(`[backend-platform:${domain}] ${upstream.pathname} failed:`, (error as Error)?.message || error)
    throw createError({
      statusCode: 502,
      statusMessage: `${domain} backend is unavailable`,
    })
  }
}
