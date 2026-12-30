import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { nextTick } from 'vue'
import { withVueSetup } from './helpers/vueSetup.mjs'
import { useFlatFilters } from '~/composables/flats/useFlatFilters.ts'
import { useFlatRouteState } from '~/composables/flats/useFlatRouteState.ts'

globalThis.$fetch ??= async () => ({ entities: [] })

function setup(t) {
  return withVueSetup(t, () => {
    const filters = useFlatFilters({ locale: 'ru' })
    const state = useFlatRouteState({ router: { replace: async () => {} }, route: { query: {} }, filters, sources: ['olx'] })
    return { filters, state }
  }).value
}

const saved = {
  countries: 'UZ', city: 'Tashkent', region: 'Tashkent region', district: 'Chilanzar', metro: 'Novza', metroMaxM: '800',
  query: 'балкон', customSites: 'uybor.uz', centerLat: '41.3', centerLng: '69.2', radiusM: '1500',
}

test('a saved search for another country restores its city and places', async t => {
  const { filters, state } = setup(t)
  state.deserialize({ countries: 'UA', city: 'Kyiv', district: 'Podil' })
  await nextTick()
  state.deserialize(saved)
  assert.deepEqual(state.serialize(), saved)
  await nextTick()
  await nextTick()
  assert.deepEqual(state.serialize(), saved, 'no delayed reset wipes the restored values')

  state.deserialize({ ...saved, city: 'Samarkand', district: 'Registan' })
  await nextTick()
  assert.equal(filters.city.value, 'Samarkand')
  assert.equal(filters.district.value, 'Registan')
})

test('picking another country by hand still clears the old city', async t => {
  const { filters, state } = setup(t)
  state.deserialize(saved)
  filters.countries.value = ['UZ', 'KZ']
  assert.deepEqual(state.serialize(), { countries: 'KZ' })
})

test('neither the page nor the map resets the chosen city on its own', async () => {
  const page = await readFile(new URL('../app/pages/flat-finder/[...slug].vue', import.meta.url), 'utf8')
  const map = await readFile(new URL('../app/components/flats/FlatMap.client.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(page, /watch\((?:city|countries), /)
  assert.doesNotMatch(`${page}${map}`, /city-select/)
})
