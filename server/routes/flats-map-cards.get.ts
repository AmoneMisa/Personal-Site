// GET /flats-map-cards?ids=1,2 - titles and photos for an opened map cluster.
// The map feed itself comes without them; see flats-map.get.ts.
import { FLAT_API_URL } from '../flats/feedLookup'
import { shapeMapCards } from '../flats/feedListingShape'

const MAX_IDS = 60

export default defineEventHandler(async (event) => {
  const raw = getRequestURL(event).searchParams.get('ids') || ''
  const ids = [...new Set(raw.split(',').filter((id) => /^[1-9]\d{0,14}$/.test(id)))].slice(0, MAX_IDS)
  if (!ids.length) return { cards: [] }
  try {
    const data = await $fetch<any>(`${FLAT_API_URL}/api/listings/map-cards?ids=${ids.join(',')}`, { timeout: 10_000, retry: 0 })
    setHeader(event, 'Cache-Control', 'public, max-age=600')
    return { cards: shapeMapCards(data) }
  } catch {
    setHeader(event, 'Cache-Control', 'no-store')
    setResponseStatus(event, 503)
    return { cards: [] }
  }
})
