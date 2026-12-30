// Same-origin BFF for the isolated CV API in backend-platform.
import { requirePlatformGet } from '../utils/backendPlatformProxy'
import { decorateHiringFeed, hiringUiLocale, trimHiringFeed } from '../utils/hiringLabels'

export default defineEventHandler((event) => {
  const locale = hiringUiLocale(getQuery(event).locale)
  return requirePlatformGet(event, 'cv', '/hiring-feed', {
    dropParams: ['locale'],
    locale,
    transform: (payload) => decorateHiringFeed(trimHiringFeed(payload), locale),
  })
})
