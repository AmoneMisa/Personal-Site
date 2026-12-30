import assert from 'node:assert/strict'
import test from 'node:test'

process.env.CV_API_URL = 'http://cv.test'
globalThis.getRequestURL = (event) => event.url
globalThis.setResponseHeader = (event, name, value) => { event.headers[name] = value }
globalThis.createError = (input) => Object.assign(new Error(input.statusMessage), input)

const { requirePlatformGet } = await import('../server/utils/backendPlatformProxy.ts')
const { decorateHiringFeed, trimHiringFeed } = await import('../server/utils/hiringLabels.ts')
const { slimFeedPayload, shapeListing } = await import('../server/flats/feedListingShape.ts')

const event = (query = '') => ({ url: new URL(`https://site.example/hiring-feed?${query}`), headers: {} })
const answer = (body, init) => new Response(JSON.stringify(body), init)

test('the UI language reaches the platform and separates cached answers', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push([String(url), init.headers.Cookie])
    return answer({ profiles: [] }, { headers: { 'cache-control': 'private, max-age=30' } })
  })
  const read = (locale, query) => requirePlatformGet(event(query), 'cv', '/lang', { dropParams: ['locale'], locale })
  await read('ru', 'b=2&a=1&locale=ru')
  await read('ru', 'a=1&b=2&locale=ru')
  await read('en', 'a=1&b=2&locale=en')
  assert.deepEqual(seen.map(([, cookie]) => cookie), ['i18n_lang=ru', 'i18n_lang=en'])
  assert.doesNotMatch(seen[0][0], /locale/)
})

test('a rejected request keeps its status, an outage becomes 502', async (t) => {
  t.mock.method(console, 'error', () => {})
  const mock = t.mock.method(globalThis, 'fetch', async () => answer({}, { status: 404 }))
  await assert.rejects(requirePlatformGet(event(), 'cv', '/missing'), (error) => error.statusCode === 404)
  mock.mock.mockImplementation(async () => answer({}, { status: 500 }))
  await assert.rejects(requirePlatformGet(event(), 'cv', '/broken'), (error) => error.statusCode === 502)
})

test('a refused connection is retried once, as during a platform deploy', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    if (calls === 1) throw new TypeError('fetch failed')
    return answer({ ok: true })
  })
  assert.deepEqual(await requirePlatformGet(event(), 'cv', '/restart'), { ok: true })
})

test('hiring answers lose diagnostics and the invisible tail, not visible data', () => {
  const professions = Array.from({ length: 400 }, (_, index) => ({ label: `p${index}`, value: 400 - index }))
  const source = { profiles: [{ id: '1' }], count: 9, funnel: {}, webSourceStatuses: [1], statistics: { total: 9, professions, locations: [] } }
  const result = decorateHiringFeed(trimHiringFeed(source), 'ru')
  assert.equal(result.statistics.professions.length, 50)
  assert.equal(result.statistics.professions[0].label, 'p0')
  assert.equal(result.count, 9)
  assert.equal('funnel' in result, false)
  assert.equal(source.statistics.professions.length, 400, 'the source payload is not mutated')
})

test('flat listings are sent without backend evidence', () => {
  const listing = { id: '1', price: 5, antiFake: { a: 1 }, photoFingerprints: ['x'], nearbyTransport: [{ id: 't' }], photos: [] }
  const [slim] = slimFeedPayload({ listings: [listing] }).listings
  assert.deepEqual(slim, { id: '1', price: 5, nearbyTransport: [{ id: 't' }], photos: [] })
  assert.equal('antiFake' in shapeListing(listing), false)
  assert.deepEqual(slimFeedPayload({ priceRange: null }), { priceRange: null })
})
