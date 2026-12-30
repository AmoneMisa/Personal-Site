import assert from 'node:assert/strict'
import test from 'node:test'
import { withVueSetup } from './helpers/vueSetup.mjs'
import { useFlatMapCards } from '~/composables/flats/useFlatMapCards.ts'
import { clusterMapPoints, drawInFrames } from '~/utils/flats/mapClusters.ts'

globalThis.defineEventHandler = handler => handler
globalThis.getRequestURL = event => event.url
globalThis.setHeader = (event, key, value) => { event.headers[key] = value }
globalThis.setResponseStatus = (event, status) => { event.status = status }

test('clusters keep every located point and come biggest first', () => {
  const at = (x, y) => ({ lat: y, lng: x })
  const points = [at(500, 500), at(0, 0), at(5, 5), at(10, 0), at(200, 200), at(205, 200), { lat: NaN, lng: 1 }]
  const clusters = clusterMapPoints(points, point => ({ x: point.lng, y: point.lat }), 38)
  assert.deepEqual(clusters.map(cluster => cluster.items.length), [3, 2, 1])
  assert.deepEqual([clusters[1].lat, clusters[1].lng], [200, 202.5])
})

test('drawing is split between frames, keeps the order and can be stopped', t => {
  let now = 0
  const frames = []
  t.mock.method(performance, 'now', () => now)
  globalThis.requestAnimationFrame = callback => frames.push(callback)
  globalThis.cancelAnimationFrame = () => {}
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame })
  const drawn = []
  const stop = drawInFrames([1, 2, 3, 4, 5, 6], item => { drawn.push(item); now += 4 })
  assert.deepEqual(drawn, [1, 2], 'the first portion does not wait for a frame')
  frames.shift()()
  assert.deepEqual(drawn, [1, 2, 3, 4])
  stop()
  frames.shift()()
  assert.deepEqual(drawn, [1, 2, 3, 4])
})

test('an opened cluster asks once for the cards it lacks', async t => {
  const urls = []
  globalThis.$fetch = async (url, { query }) => {
    urls.push(`${url}?${query.ids}`)
    if (urls.length === 1) throw new Error('offline')
    return { cards: query.ids.split(',').map(id => ({ publicId: Number(id), title: `t${id}`, photo: null })) }
  }
  const { value } = withVueSetup(t, () => useFlatMapCards())
  const points = [{ publicId: 9 }, { publicId: 7 }, { publicId: 7 }, { publicId: 5, photo: 'x' }, { publicId: null }]
  await value.load(points)
  await Promise.all([value.load(points), value.load(points)])
  await value.load(points)
  assert.deepEqual(urls, ['/flats-map-cards?7,9', '/flats-map-cards?7,9'], 'one failure is retried, a repeat is not sent')
  assert.equal(value.cards.value.get(7).title, 't7')
})

test('the card route passes on clean ids and proxies photos like the feed', async () => {
  const handler = (await import('../server/routes/flats-map-cards.get.ts')).default
  const call = async query => {
    const event = { url: new URL(`https://site.example/flats-map-cards?${query}`), headers: {} }
    return { event, body: await handler(event) }
  }
  let requested
  globalThis.$fetch = async url => {
    requested = new URL(url)
    return { cards: [{ publicId: 7, title: 'Flat', photo: 'https://img.example/7.jpg' }] }
  }
  const { body } = await call('ids=7,7,-1,abc,0,9')
  assert.equal(requested.pathname, '/api/listings/map-cards')
  assert.equal(requested.searchParams.get('ids'), '7,9')
  assert.equal(body.cards[0].title, 'Flat')

  globalThis.$fetch = async () => { throw new Error('must not matter') }
  assert.deepEqual((await call('ids=')).body, { cards: [] })
  const failed = await call('ids=7')
  assert.equal(failed.event.status, 503)
  assert.equal(failed.event.headers['Cache-Control'], 'no-store')
})
