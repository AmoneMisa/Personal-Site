// GET /flats-geo-city — same-origin BFF over Flat Finder's canonical map-zone
// contract. The group fields are consumed by useGeoCityCatalog and by the map's
// own overlays (app/utils/flats/geoEntities.ts), so each zone is sent once.
import type { FlatGeoZonesResponse } from '~~/shared/contracts/flatGeo'
import { FLAT_API_URL } from '../flats/feedLookup'
import { SwrCache } from '../utils/swrCache'

const GEO_TIMEOUT_MS = 15_000

const EMPTY_RESPONSE: FlatGeoZonesResponse = {
  districtZones: [],
  regionZones: [],
  microdistrictMarkers: [],
  mahallaMarkers: [],
  quarterMarkers: [],
  quartalMarkers: [],
  areaZones: [],
  zoneMarkers: [],
  metroStations: [],
  parks: [],
  shoppingMalls: [],
  universities: [],
  schools: [],
  residentialComplexes: [],
  airports: [],
  railwayStations: [],
  busStations: [],
  transportStops: [],
  parkings: [],
  cityZone: null,
}

// Boundaries change with a geo-catalog release, not with a visit. A city is a
// few MB of coordinates in memory, hence the low cap.
const cache = new SwrCache<FlatGeoZonesResponse>({
  maxEntries: 12,
  freshMs: 10 * 60_000,
  staleMs: 6 * 60 * 60_000,
  maxPending: 16,
})

const ZONE_GROUPS = Object.keys(EMPTY_RESPONSE)
  .filter((key): key is Exclude<keyof FlatGeoZonesResponse, 'cityZone'> => key !== 'cityZone')

async function loadZones(params: URLSearchParams): Promise<FlatGeoZonesResponse> {
  const raw = await $fetch<Partial<FlatGeoZonesResponse>>(
    `${FLAT_API_URL}/api/district-zones?${params}`,
    { timeout: GEO_TIMEOUT_MS },
  )
  const zones: FlatGeoZonesResponse = { ...EMPTY_RESPONSE, cityZone: raw?.cityZone || null }
  for (const group of ZONE_GROUPS) {
    const value = raw?.[group]
    if (Array.isArray(value)) zones[group] = value
  }
  return zones
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const country = String(query.country || '').trim().toUpperCase()
  const city = String(query.city || '').trim()
  const locale = String(query.locale || '').trim().slice(0, 16)

  if (!country || !city) return EMPTY_RESPONSE

  if (!/^[A-Z]{2}$/.test(country) || !/^[\p{L}\p{N} .,'’'&()/-]{1,120}$/u.test(city)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid geo request' })
  }

  const params = new URLSearchParams({ country, city })
  if (/^[A-Za-z_-]+$/.test(locale)) params.set('locale', locale)

  try {
    const { data } = await cache.get(params.toString(), () => loadZones(params))
    setResponseHeader(event, 'Cache-Control', 'private, max-age=300')
    return data
  } catch (error) {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    throw createError({
      statusCode: 502,
      statusMessage: 'Flat Finder geo data is unavailable',
      cause: error,
    })
  }
})
