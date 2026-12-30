// GET /flats-rates — proxy the flat-finder backend's /api/rates (FX rates vs USD)
// so the HTTPS site can convert/display prices in the user's chosen currency and
// send price filters in a known currency. See flats-feed for why this is proxied.
import { FLAT_API_URL } from '../flats/feedLookup'
import { SwrCache } from '../utils/swrCache'

const cache = new SwrCache<unknown>({ maxEntries: 1, freshMs: 30 * 60_000, staleMs: 24 * 60 * 60_000 })

export default defineEventHandler(async (event) => {
  try {
    const { data } = await cache.get('rates', () => $fetch<unknown>(`${FLAT_API_URL}/api/rates`, { timeout: 10_000 }))
    setResponseHeader(event, 'Cache-Control', 'private, max-age=3600')
    return data
  } catch {
    // Unconverted prices are a stopgap; do not let the browser keep them.
    setResponseHeader(event, 'Cache-Control', 'no-store')
    return { base: 'USD', rates: { USD: 1 } }
  }
})
