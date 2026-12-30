import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchGeoCity } from '../app/composables/flats/useGeoCityCatalog.ts'
import { flatGeoEntities } from '../app/utils/flats/geoEntities.ts'

test('map overlays read every zone group and skip unplaceable zones', () => {
  const zone = { id: 'z', name: 'Zone', type: 'poi.school', lat: 41, lng: 69, radiusM: 200, color: '#ec4899' }
  const entities = flatGeoEntities({ schools: [zone], parks: [{ ...zone, id: 'bad', lat: null }], cityZone: { ...zone, id: 'city' } })
  assert.deepEqual(entities.map((entity) => [entity.id, entity.type, entity.label]), [['z', 'poi.school', 'Zone']])
  assert.deepEqual(flatGeoEntities(null), [])
})

test('filters and the map share one city request, and a failure is not remembered', async (t) => {
  const previous = globalThis.$fetch
  t.after(() => { globalThis.$fetch = previous })
  let calls = 0
  globalThis.$fetch = async () => { calls += 1; if (calls === 1) throw new Error('offline'); return { schools: [] } }
  await assert.rejects(fetchGeoCity('UZ', 'Shared', 'ru'))
  await Promise.all([fetchGeoCity('UZ', 'Shared', 'ru'), fetchGeoCity('UZ', 'Shared', 'ru')])
  assert.equal(calls, 2)
})
