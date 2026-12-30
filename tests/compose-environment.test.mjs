import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const compose = (await readFile(path.join(root, 'docker-compose.yml'), 'utf8')).replace(/\r\n/g, '\n')

async function sources(dir) {
  const entries = await readdir(path.join(root, dir), { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile() && /\.(ts|mjs|js|vue)$/.test(entry.name))
  return Promise.all(files.map((entry) => readFile(path.join(entry.parentPath, entry.name), 'utf8')))
}

function serviceEnvironment(service) {
  const start = compose.indexOf(`\n  ${service}:\n`)
  const body = compose.slice(start + 1).split(/\n {2}[a-z][\w-]*:\n/)[0]
  const block = body.slice(body.indexOf('    environment:\n')).split(/\n {4}[a-z_]+:/)[0]
  return new Set([...block.matchAll(/^ {6}([A-Z][A-Z0-9_]*):/gm)].map((match) => match[1]))
}

// Set by the image, an alternative name the site also accepts, or a constant in code.
const NOT_CONFIGURED_HERE = new Set(['NODE_ENV', 'PUBLIC_SITE_URL', 'LEGAL_UPDATED_AT'])

test('no container receives the whole secrets file', () => {
  assert.doesNotMatch(compose, /^\s*env_file:/m)
})

test('every setting the site reads is passed to its container', async () => {
  const passed = serviceEnvironment('frontend')
  const text = (await Promise.all(['server', 'shared', 'app'].map(sources))).flat().join('\n')
  const read = new Set([
    ...[...text.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)].map((match) => match[1]),
    ...[...text.matchAll(/['"]((?:[A-Z]+_)*(?:API|WORKER|UMAMI)_URL|(?:PRIVACY|LEGAL)_[A-Z_]+)['"]/g)].map((match) => match[1]),
  ])
  const missing = [...read].filter((name) => !passed.has(name) && !NOT_CONFIGURED_HERE.has(name))
  assert.deepEqual(missing, [])
})

test('every setting the daily digest reads is passed to its container', async () => {
  const passed = serviceEnvironment('metrics-digest')
  const digest = await readFile(path.join(root, 'monitoring/digest.mjs'), 'utf8')
  const missing = [...digest.matchAll(/env\('([A-Z][A-Z0-9_]+)'/g)].map((match) => match[1]).filter((name) => !passed.has(name))
  assert.deepEqual(missing, [])
})
