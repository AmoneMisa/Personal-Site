// Vulnerability scanners ask for thousands of missing pages a day. A stack trace
// for each buried the real failures, so client errors are left to the access log.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('error', (error, context) => {
    const status = Number((error as { statusCode?: unknown }).statusCode) || 500
    if (status < 500) return
    const path = context?.event?.path?.split('?')[0] || ''
    console.error(`[NITRO_ERROR] ${context?.event?.method || ''} ${path}`.trim(), error)
  })
})
