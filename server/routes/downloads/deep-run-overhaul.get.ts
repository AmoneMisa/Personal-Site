// GET /downloads/deep-run-overhaul — 302 to the .zip of the mod's latest
// GitHub release. Asset names carry the version
// (WhitesLove-DeepRunOverhaul-0.10.20.zip), so GitHub's
// /releases/latest/download/<name> cannot be used as a stable link. The
// resolved URL is memoised briefly to stay well under the unauthenticated
// GitHub API rate limit; on any failure we fall back to the releases page.
const REPO = 'AmoneMisa/Repo-Increase-Difficulty-Mod'
const FALLBACK = `https://github.com/${REPO}/releases/latest`
const TTL_MS = 10 * 60_000

let cached: { url: string, at: number } | null = null

type Release = { assets?: { name: string, browser_download_url: string }[] }

export default defineEventHandler(async (event) => {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    try {
      const release = await $fetch<Release>(`https://api.github.com/repos/${REPO}/releases/latest`, {
        timeout: 8_000,
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'whiteslove.me' },
      })
      const zip = release.assets?.find(a => a.name.toLowerCase().endsWith('.zip'))
      if (zip) cached = { url: zip.browser_download_url, at: Date.now() }
    } catch {
      // keep the previous URL (if any) rather than failing the download
    }
  }
  setResponseHeader(event, 'Cache-Control', 'public, max-age=600')
  return sendRedirect(event, cached?.url ?? FALLBACK, 302)
})
