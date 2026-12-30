import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')

function hasKey(messages, key) {
  return key.split('.').reduce((node, part) => node?.[part], messages) !== undefined
}

// A missing key is shown to the visitor as "services.mergeJson.titles.search".
test('every literal translation key used in the app exists in both languages', () => {
  const missing = []
  const sources = readdirSync(new URL('app/', root), { recursive: true })
    .map(path => String(path).replaceAll('\\', '/'))
    .filter(path => /\.(?:vue|ts)$/u.test(path))
  for (const locale of ['ru', 'en']) {
    const messages = { ...JSON.parse(read(`i18n/locales/${locale}.json`)), ...JSON.parse(read(`i18n/locales/errors.${locale}.json`)) }
    for (const path of sources) {
      const source = read(`app/${path}`)
      const calls = source.matchAll(/(?:\bt|\$t)\(\s*["']([a-zA-Z]\w*(?:\.\w+)+)["']\s*[,)]/gu)
      const declared = source.matchAll(/\b\w*[kK]ey["']?\s*[:=]\s*["']((?:services|quizzes|common|jobs|hiring|flats|home|seo|errors|form)(?:\.\w+)+)["']/gu)
      for (const [, key] of [...calls, ...declared]) {
        // The CV page wraps t() to prefix its own namespace.
        if (path === 'pages/cv/index.vue' && hasKey(messages, `cv.${key}`)) continue
        if (!hasKey(messages, key)) missing.push(`${locale} ${path}: ${key}`)
      }
    }
  }
  assert.deepEqual([...new Set(missing)], [])
})
