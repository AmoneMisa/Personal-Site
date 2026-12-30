import { FLAT_API_URL } from '../flats/feedLookup'
import { normalizedSearchKey } from '../flats/feedCache'
import { CURRENT_ALL_SOURCE_TOKENS, shapeMapResponse } from '../flats/feedListingShape'
import { SwrCache } from '../utils/swrCache'

const MAP_TIMEOUT_MS = 55_000
const MAP_CACHE_MS = 30_000
// A country-wide map takes the backend seconds to build. Pins move slowly, so a
// recent answer is shown at once and refreshed behind it.
const MAP_STALE_MS = 10 * 60_000
const MAX_PENDING = 16
const cache = new SwrCache<any>({
  // A country is thousands of points, hence the low cap.
  maxEntries: 32,
  freshMs: MAP_CACHE_MS,
  staleMs: MAP_STALE_MS,
  maxPending: MAX_PENDING,
})

function normalizeUpstreamParams(incoming: URL): URLSearchParams {
  const params = new URLSearchParams(incoming.searchParams)
  params.set('mapOnly', '1')
  // Photos and titles are over half of the answer and most of its query time;
  // the map asks for them per opened cluster (flats-map-cards.get.ts).
  params.set('mapCompact', '1')
  params.delete('includeStats')
  params.delete('statsOnly')
  params.delete('offset')
  params.delete('cursor')
  params.delete('limit')

  const rawSources = [...new Set((params.get('sources') || '')
    .split(',')
    .map((source) => source.trim().toLowerCase())
    .filter((source) => CURRENT_ALL_SOURCE_TOKENS.includes(source as typeof CURRENT_ALL_SOURCE_TOKENS[number])))].sort()
  const legacyAllSources = rawSources.length === 2
    && rawSources.includes('olx')
    && rawSources.includes('telegram')
  const currentAllSources = CURRENT_ALL_SOURCE_TOKENS.every((source) => rawSources.includes(source))
  if (legacyAllSources || currentAllSources || !rawSources.length) params.delete('sources')
  else if (rawSources.length) params.set('sources', rawSources.join(','))

  // Do not canonicalize geography here. The backend owns aliases, canonical
  // station identity, radius/arc membership and map/list consistency.
  return params
}

export default defineEventHandler(async (event) => {
  const params = normalizeUpstreamParams(getRequestURL(event))
  const key = normalizedSearchKey(params)
  const url = `${FLAT_API_URL}/api/listings?${params}`
  try {
    const { data, stale } = await cache.get(key, async () =>
      shapeMapResponse(await $fetch<any>(url, { timeout: MAP_TIMEOUT_MS, retry: 0 })))
    return stale ? { ...data, stale: true } : data
  } catch (error: any) {
    setHeader(event, 'Cache-Control', 'no-store')
    setResponseStatus(event, Number(error?.statusCode || error?.response?.status || 503))
    return {
      count: 0,
      mapPoints: [],
      mapPointsTruncated: false,
      error: 'Map feed temporarily unavailable',
    }
  }
})
