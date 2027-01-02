import { shapeListing } from '../flats/feedListingShape'
import { FLAT_API_URL } from '../flats/feedLookup'
import { requestClientIp } from '../utils/requestClientIp'

// The same contact's other listings, for the popup's "more from this contact"
// tab. Shaped like feed listings so photos go through the same proxy rewrite.
export default defineEventHandler(async (event) => {
  const publicId = Number(getQuery(event).publicId)
  if (!Number.isSafeInteger(publicId) || publicId <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid public id' })
  }

  // The backend rate-limits this per client IP; without the browser's address
  // every visitor arrives from this server and they share one budget.
  const ip = requestClientIp(event)
  const headers: Record<string, string> = ip !== 'unknown' ? { 'X-Forwarded-For': ip } : {}
  try {
    const data = await $fetch<{ listings?: unknown[] }>(
      `${FLAT_API_URL}/api/listing/by-public-id/${publicId}/contact-listings`,
      { headers, timeout: 10_000, retry: 0 },
    )
    setResponseHeader(event, 'Cache-Control', 'public, max-age=60')
    return { listings: Array.isArray(data?.listings) ? data.listings.map(shapeListing) : [] }
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Contact listings unavailable' })
  }
})
