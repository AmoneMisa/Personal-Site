import type { H3Event } from 'h3'
import { aiWorkerEnabled, isAiWorkerTransientError, requestAiWorker } from './aiWorker'
import { FixedWindowRateLimiter } from './fixedWindowRateLimiter'
import { readLimitedJson } from './readLimitedJson'
import { requestClientIp } from './requestClientIp'

export const MAX_TRANSLATION_CHARS = 8_000
// 8 000 characters of escaped non-Latin text plus the envelope.
const MAX_BODY_BYTES = 64 * 1024

/** One visitor's budget across every translate button of a section. */
export function translationLimiter() {
  return new FixedWindowRateLimiter({ limit: 10, windowMs: 60_000, maxEntries: 5_000 })
}

function requireWorker() {
  if (!aiWorkerEnabled()) throw createError({ statusCode: 503, statusMessage: 'Translation is unavailable' })
}

/** Validates one translate request and queues it on the AI worker. */
export async function submitTranslation(
  event: H3Event,
  limiter: FixedWindowRateLimiter,
  resolveFeature: (requested: unknown) => string,
) {
  if (!limiter.consume(requestClientIp(event))) {
    throw createError({ statusCode: 429, statusMessage: 'Too many translation requests' })
  }
  requireWorker()

  const body = await readLimitedJson<{ text?: unknown; targetLanguage?: unknown; feature?: unknown }>(event, MAX_BODY_BYTES)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  const targetLanguage = body?.targetLanguage === 'en' ? 'English' : body?.targetLanguage === 'ru' ? 'Russian' : ''
  const feature = resolveFeature(body?.feature)
  if (!text) throw createError({ statusCode: 400, statusMessage: 'Description is required' })
  if (text.length > MAX_TRANSLATION_CHARS) throw createError({ statusCode: 413, statusMessage: 'Description is too long' })
  if (!targetLanguage || !feature) throw createError({ statusCode: 400, statusMessage: 'Unsupported translation request' })

  return await requestAiWorker('/ai/extract', {
    method: 'POST',
    body: JSON.stringify({ kind: 'translation', rawText: text, knownFacts: { targetLanguage }, meta: { feature } }),
  })
}

/** Polls a queued translation. */
export async function readTranslation(event: H3Event) {
  requireWorker()
  const key = String(getQuery(event).key || '')
  if (!/^translation-[a-f0-9]{32}$/.test(key)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid translation key' })
  }

  try {
    return await requestAiWorker(`/ai/result/${encodeURIComponent(key)}`)
  } catch (error) {
    // The browser used to interpret a single 502/504/timeout while polling as a
    // terminal translation failure. The queued inference job can still be running,
    // so keep the UI in its pending state and let the next poll recover.
    if (isAiWorkerTransientError(error)) return { status: 'pending', key }
    throw error
  }
}
