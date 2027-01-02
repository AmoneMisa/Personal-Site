import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('the activity proxy passes the visitor address, so visitors do not share one budget', async () => {
  const route = await readFile(new URL('../server/routes/flats-activity.get.ts', import.meta.url), 'utf8')
  assert.match(route, /requestClientIp\(event\)/)
  assert.match(route, /'X-Forwarded-For': ip/)
  assert.match(route, /\$fetch\([\s\S]*?\bheaders,/)
})
