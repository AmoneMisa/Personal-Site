import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

for (const name of ['flats-activity', 'flats-contact-listings']) test(`${name} passes the visitor address, so visitors do not share one budget`, async () => {
  const route = await readFile(new URL(`../server/routes/${name}.get.ts`, import.meta.url), 'utf8')
  assert.match(route, /requestClientIp\(event\)/)
  assert.match(route, /'X-Forwarded-For': ip/)
  assert.match(route, /\$fetch[<(][\s\S]*?\bheaders,/)
})
