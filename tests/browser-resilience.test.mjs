import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'
import { withVueSetup } from './helpers/vueSetup.mjs'
import { useJobFeed } from '~/composables/jobs/useJobFeed.ts'
import { useToolDraft } from '~/composables/services/useToolDraft.ts'
import { createFeedSnapshots } from '~/utils/search/feedSnapshot.ts'
import { prefersStillScene } from '~/utils/deviceProfile.ts'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
  }
}

test('a feed snapshot survives a reload and says when it needs a refresh', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 })
  globalThis.sessionStorage = memoryStorage()
  t.after(() => { delete globalThis.sessionStorage })
  const options = { storageKey: 'feed', freshMs: 100, staleMs: 1_000 }
  createFeedSnapshots(options).write({ b: '2', a: '1' }, { jobs: ['x'] })

  const reloaded = createFeedSnapshots(options)
  assert.deepEqual(reloaded.read({ a: '1', b: '2' }), { data: { jobs: ['x'] }, fresh: true })
  assert.equal(reloaded.read({ a: 'other' }), undefined)
  t.mock.timers.tick(500)
  assert.equal(reloaded.read({ a: '1', b: '2' }).fresh, false)
  t.mock.timers.tick(1_000)
  assert.equal(reloaded.read({ a: '1', b: '2' }), undefined)
})

test('blocked or full browser storage does not break the feed', t => {
  globalThis.sessionStorage = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('full') }, removeItem() {} }
  t.after(() => { delete globalThis.sessionStorage })
  const snapshots = createFeedSnapshots({ storageKey: 'feed' })
  assert.equal(snapshots.read({ a: '1' }), undefined)
  snapshots.write({ a: '1' }, { ok: true })
  assert.deepEqual(snapshots.read({ a: '1' }).data, { ok: true })
})

test('the animated scene stays off only when the browser reports a weak setup', () => {
  assert.equal(prefersStillScene({}), false)
  assert.equal(prefersStillScene({ connection: { effectiveType: '4g' }, deviceMemory: 8, hardwareConcurrency: 8 }), false)
  assert.equal(prefersStillScene({ connection: { saveData: true, effectiveType: '4g' } }), true)
  assert.equal(prefersStillScene({ connection: { effectiveType: '3g' } }), true)
  assert.equal(prefersStillScene({ deviceMemory: 2 }), true)
  assert.equal(prefersStillScene({ reducedMotion: true }), true)
})

test('a tool draft is restored on open and flushed when the tab is hidden', async t => {
  const listeners = {}
  globalThis.window = { localStorage: memoryStorage(), sessionStorage: memoryStorage(), addEventListener() {}, removeEventListener() {} }
  globalThis.document = { visibilityState: 'hidden', addEventListener: (name, fn) => { listeners[name] = fn }, removeEventListener() {} }
  window.sessionStorage.setItem('tool', JSON.stringify({ text: 'before reload' }))

  const text = ref('')
  withVueSetup(t, () => useToolDraft({
    storageKey: 'tool',
    scope: 'session',
    maxChars: 100,
    capture: () => ({ text: text.value }),
    restore: draft => { text.value = draft.text ?? '' },
  }))
  t.after(() => { delete globalThis.window; delete globalThis.document })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(text.value, 'before reload')

  text.value = 'edited'
  await nextTick()
  listeners.visibilitychange()
  assert.equal(window.sessionStorage.getItem('tool'), JSON.stringify({ text: 'edited' }))

  text.value = 'x'.repeat(200)
  await nextTick()
  listeners.visibilitychange()
  assert.equal(window.sessionStorage.getItem('tool'), null)
})

const job = id => ({ id, url: id })
const page = (jobs, extra = {}) => ({ jobs, total: jobs.length, page: 1, pageSize: 20, stats: null, ...extra })

test('jobs start as loading, keep older results on failure and repaint from the snapshot', async t => {
  const answers = [page([job('a')]), new Error('offline')]
  let calls = 0
  globalThis.$fetch = async () => {
    calls += 1
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return answer
  }
  t.mock.method(console, 'error', () => {})
  const { value: feed } = withVueSetup(t, () => useJobFeed(ref({})))
  assert.equal(feed.loading.value, true)

  await feed.loadFeed({ q: 'vue' })
  assert.equal(feed.loading.value, false)
  await feed.loadFeed({ q: 'react' })
  assert.equal(feed.failed.value, true)
  assert.deepEqual(feed.jobs.value.map(item => item.id), ['a'])

  await feed.loadFeed({ q: 'vue' })
  assert.equal(feed.failed.value, false)
  assert.equal(calls, 2)
})
