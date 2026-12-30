// GET /flats-sync-state — this browser's synced favourites and collections.
//
// A browser that has never saved anything has no installation yet. Answer "nothing
// saved" without minting one: identifying cookies appear only once the visitor
// actually saves something or signs in, which is what the cookie policy promises.
import { existingInstallation, savedStateFetch, savedStateHeaders } from '../flats/savedState'

export default defineEventHandler(async (event) => {
  // Never cache: this is per-installation state.
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const credentials = existingInstallation(event)
  if (!credentials) return { ok: true, state: { favorites: [], sorted: [], presets: [] } }

  try {
    const data = await savedStateFetch<{ favorites?: unknown[]; sorted?: unknown[]; presets?: unknown[] }>(
      '',
      { headers: savedStateHeaders(credentials, event), timeout: 15_000 },
    )
    return { ok: true, state: data }
  } catch (error) {
    // Sync is an enhancement over local storage, so a backend that is down or
    // rate-limiting must not break the page. The client keeps working locally.
    console.error('[flats-sync] read failed:', (error as Error)?.message)
    return { ok: false, state: null }
  }
})
