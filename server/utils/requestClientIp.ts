import { isIP } from 'node:net'
import { getRequestHeader, getRequestIP, type H3Event } from 'h3'

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on'])

export function trustedProxyIpHeadersEnabled(): boolean {
  return TRUE_VALUES.has(String(process.env.TRUST_PROXY_IP_HEADERS || '').trim().toLowerCase())
}

/**
 * The visitor's address, used as the rate-limit key.
 *
 * Behind the reverse proxy every connection comes from the proxy itself, so
 * without its headers all visitors share one limit. Only values the proxy
 * writes are read: X-Real-IP, or the last X-Forwarded-For hop. Earlier hops are
 * whatever the client sent and would let anyone pick a fresh limit per request.
 */
export function requestClientIp(event: H3Event): string {
  if (trustedProxyIpHeadersEnabled()) {
    const realIp = String(getRequestHeader(event, 'x-real-ip') || '').trim()
    if (isIP(realIp)) return realIp
    const lastHop = String(getRequestHeader(event, 'x-forwarded-for') || '').split(',').pop()?.trim() || ''
    if (isIP(lastHop)) return lastHop
  }
  return getRequestIP(event) || 'unknown'
}
