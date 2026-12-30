import type { H3Event } from 'h3'

/**
 * Reads a small JSON body. The edge accepts 20 MB for file tools, so a route
 * that expects a few fields must refuse more before it is parsed.
 */
export async function readLimitedJson<T>(event: H3Event, maxBytes: number): Promise<T | undefined> {
  const tooLarge = () => createError({ statusCode: 413, statusMessage: 'Request body is too large' })
  if (Number(getRequestHeader(event, 'content-length') || 0) > maxBytes) throw tooLarge()

  const raw = await readRawBody(event, 'utf8')
  if (!raw) return undefined
  if (Buffer.byteLength(raw) > maxBytes) throw tooLarge()
  try {
    return JSON.parse(raw) as T
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON' })
  }
}
