import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { requestClientIp } from '../server/utils/requestClientIp.ts'

const event = (headers, remoteAddress = '172.18.0.1') => ({
  context: {},
  headers: new Headers(headers),
  node: { req: { headers, socket: { remoteAddress } } },
})

function withTrust(value, run) {
  const previous = process.env.TRUST_PROXY_IP_HEADERS
  if (value == null) delete process.env.TRUST_PROXY_IP_HEADERS
  else process.env.TRUST_PROXY_IP_HEADERS = value
  try { return run() } finally {
    if (previous == null) delete process.env.TRUST_PROXY_IP_HEADERS
    else process.env.TRUST_PROXY_IP_HEADERS = previous
  }
}

test('proxy headers are ignored unless the deployment opts in', () => {
  withTrust(null, () => {
    assert.equal(requestClientIp(event({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7' })), '172.18.0.1')
  })
})

test('a trusted proxy separates visitors and a client cannot choose its own address', () => {
  withTrust('1', () => {
    assert.equal(requestClientIp(event({ 'x-real-ip': '203.0.113.7' })), '203.0.113.7')
    // nginx appends the real peer to whatever X-Forwarded-For the client sent.
    assert.equal(requestClientIp(event({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9' })), '203.0.113.9')
    assert.equal(requestClientIp(event({ 'x-real-ip': 'not-an-ip' })), '172.18.0.1')
  })
})

test('the public site runs behind nginx on a loopback port, so it opts in', async () => {
  const compose = await readFile(new URL('../docker-compose.yml', import.meta.url), 'utf8')
  assert.match(compose, /TRUST_PROXY_IP_HEADERS: \$\{TRUST_PROXY_IP_HEADERS:-1\}/)
  assert.match(compose, /"127\.0\.0\.1:8080:3000"/)
})
