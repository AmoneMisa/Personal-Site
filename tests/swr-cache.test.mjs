import assert from 'node:assert/strict'
import test from 'node:test'

import { SwrCache } from '../server/utils/swrCache.ts'

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('a stale answer is served at once and refreshed behind the visitor', async (t) => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const cache = new SwrCache({ maxEntries: 4, freshMs: 100, staleMs: 1_000 })
  let version = 1
  let calls = 0
  const load = async () => { calls += 1; return version }

  assert.deepEqual(await cache.get('k', load), { data: 1, stale: false })
  assert.deepEqual(await cache.get('k', load), { data: 1, stale: false })
  assert.equal(calls, 1)

  version = 2
  now += 200
  assert.deepEqual(await cache.get('k', load), { data: 1, stale: true })
  await tick()
  assert.deepEqual(await cache.get('k', load), { data: 2, stale: false })
  assert.equal(calls, 2)
})

test('an outage keeps the last answer until the stale window closes', async (t) => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const cache = new SwrCache({ maxEntries: 4, freshMs: 100, staleMs: 1_000 })
  await cache.get('k', async () => 'good')
  const down = async () => { throw new Error('down') }
  now += 500
  assert.deepEqual(await cache.get('k', down), { data: 'good', stale: true })
  await tick()
  now += 600
  await assert.rejects(cache.get('k', down), /down/)
})

test('concurrent identical reads share one call; placeholders and overflow are refused', async () => {
  const cache = new SwrCache({ maxEntries: 4, freshMs: 100, staleMs: 1_000, maxPending: 1, cacheable: (data) => !data.warming })
  let calls = 0
  let finish
  const slow = () => { calls += 1; return new Promise((resolve) => { finish = resolve }) }
  const first = cache.get('k', slow)
  const second = cache.get('k', slow)
  await assert.rejects(cache.get('other', slow), /capacity/)
  finish({ warming: true })
  assert.equal((await first).data, (await second).data)
  assert.equal(calls, 1)

  await cache.get('k', async () => { calls += 1; return { warming: false } })
  assert.equal(calls, 2, 'a warming placeholder was not stored')
})
