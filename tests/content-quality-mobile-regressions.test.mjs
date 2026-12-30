import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')

const [
  jobCard,
  pills,
  flatCard,
  flatPresentation,
  flatTypes,
  flatMap,
  detailsModal,
  translateGet,
  translationProxy,
  jobsPage,
  ruLocale,
] = await Promise.all([
  read('../app/components/jobs/JobCard.vue'),
  read('../app/components/ui/DraggablePills.vue'),
  read('../app/components/flats/FlatCard.vue'),
  read('../app/composables/flats/useFlatPresentation.ts'),
  read('../app/types/flats.ts'),
  read('../app/components/flats/FlatMap.client.vue'),
  read('../app/components/search/SearchDetailsModal.vue'),
  read('../server/routes/flats-translate.get.ts'),
  read('../server/utils/translationProxy.ts'),
  read('../app/pages/jobs/index.vue'),
  read('../i18n/locales/ru.json'),
])

test('company names are removed from vacancy tags at the card boundary', () => {
  assert.match(jobCard, /pillKey\(tag\) !== company/u)
})

test('all draggable pills capitalize their visible first character', () => {
  assert.match(pills, /function displayLabel\(value: string\)/u)
  assert.match(pills, /toLocaleUpperCase/u)
  assert.match(pills, /\{\{ displayLabel\(item\.label\) \}\}/u)
})

test('vacancy modal no longer visually duplicates disclosed salary above the spec table', () => {
  assert.match(jobCard, /job-modal__badges > \.job-card__salary/u)
  assert.match(jobCard, /display: none/u)
})

test('vacancy modal localizes company sources, styles skill pills, and keeps apply last', () => {
  const ru = JSON.parse(ruLocale)
  assert.equal(ru.jobs.sourceCompanies, 'Сайт компании')
  assert.match(jobsPage, /jobSourceLabel\(j\.source\)/u)
  assert.match(jobsPage, /class="job-modal__tag job-modal__tag_skill"/u)
  assert.ok(jobsPage.indexOf('shareActiveJob') < jobsPage.lastIndexOf('class="modal-footer__primary"'))
})

test('flat cards surface AI vision provenance and stay compact on phones', () => {
  assert.match(flatTypes, /vision\?: FlatVisionResult/u)
  assert.match(flatTypes, /visionBadgeLabels: string\[\]/u)
  assert.match(flatPresentation, /listing\.vision\?\.derivedFields/u)
  assert.match(flatPresentation, /visionBadgeLabels/u)
  assert.match(flatCard, /flat-card__badge_vision/u)
  assert.match(flatCard, /grid-template-columns: minmax\(112px, 42%\)/u)
  assert.match(flatCard, /height: 148px/u)
})

test('map cluster browser clamps into the viewport and detail modal wins the z-index stack', () => {
  assert.match(flatMap, /clampRadialCoordinate/u)
  assert.match(flatMap, /window\.innerWidth/u)
  assert.match(flatMap, /window\.innerHeight/u)
  assert.match(flatMap, /if \(mobile\) return count <= 4 \? 72 : 94/u)
  assert.match(detailsModal, /:z-index="isFlatFinder \? 12000 : undefined"/u)
  assert.doesNotMatch(detailsModal, /z-\[1200[01]\]/u)
})

test('translation pending jobs have a GET proxy to the AI worker result endpoint', () => {
  assert.match(translateGet, /defineEventHandler\(readTranslation\)/u)
  assert.match(translationProxy, /translation-\[a-f0-9\]\{32\}/u)
  assert.match(translationProxy, /\/ai\/result\//u)
  assert.match(translationProxy, /isAiWorkerTransientError/u)
  assert.match(translationProxy, /status: 'pending'/u)
})

test('vacancy and candidate dialogs translate through the private AI worker proxy', async () => {
  const [jobs, hiring, translation, postRoute, getRoute] = await Promise.all([
    read('../app/pages/jobs/index.vue'),
    read('../app/pages/hiring/index.vue'),
    read('../app/composables/search/useTextTranslation.ts'),
    read('../server/routes/content-translate.post.ts'),
    read('../server/routes/content-translate.get.ts'),
  ])
  assert.match(jobs, /useTextTranslation\(activeJob/)
  assert.match(hiring, /useTextTranslation\(active,/)
  assert.match(translation, /safeFetch<TranslationResult>\('\/content-translate'/)
  assert.match(postRoute, /submitTranslation\(event, limiter/)
  assert.match(translationProxy, /kind: 'translation'/)
  assert.match(postRoute, /vacancy-description/)
  assert.match(postRoute, /candidate-description/)
  assert.match(getRoute, /defineEventHandler\(readTranslation\)/)
})
