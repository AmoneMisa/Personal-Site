// Same-origin BFF for CV filter metadata in backend-platform.
import { requirePlatformGet } from '../utils/backendPlatformProxy'
import { decorateHiringMeta, hiringUiLocale } from '../utils/hiringLabels'

export default defineEventHandler((event) => {
  const locale = hiringUiLocale(getQuery(event).locale)
  return requirePlatformGet(event, 'cv', '/hiring-meta', {
    dropParams: ['locale'],
    locale,
    transform: (payload) => decorateHiringMeta(payload, locale),
  })
})
