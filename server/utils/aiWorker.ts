type AiWorkerRequestError = Error & { status?: number }

const workerUrl = (process.env.AI_WORKER_URL || '').replace(/\/$/, '')
const workerKey = process.env.AI_WORKER_KEY || ''
// Translation is interactive and a single 3s control-plane timeout used to make
// the browser abandon an otherwise healthy queued inference job. Keep at least 10s
// even when an older production .env still contains AI_WORKER_REQUEST_TIMEOUT_MS=3000.
const requestTimeoutMs = Math.max(10_000, Number(process.env.AI_WORKER_REQUEST_TIMEOUT_MS) || 0)
const proxyRequestRetries = Math.max(0, Number(process.env.AI_WORKER_PROXY_RETRIES) || 1)

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function aiWorkerEnabled(): boolean {
  return Boolean(workerUrl)
}

export function isAiWorkerTransientError(error: unknown): boolean {
  const requestError = error as AiWorkerRequestError
  if (typeof requestError?.status === 'number') {
    return requestError.status === 408 || requestError.status === 429 || requestError.status >= 500
  }
  return requestError?.name === 'TimeoutError'
    || requestError?.name === 'AbortError'
    || requestError?.name === 'TypeError'
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set('accept', 'application/json')
  if (init?.body) headers.set('content-type', 'application/json')
  if (workerKey) headers.set('x-ai-key', workerKey)

  const response = await fetch(`${workerUrl}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(requestTimeoutMs),
  })
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`) as AiWorkerRequestError
    error.status = response.status
    throw error
  }
  return await response.json() as T
}

// Server routes proxy an on-demand job without exposing the private worker URL
// or X-AI-Key to the browser, with one quick retry on transport/5xx failures.
// Background enrichment belongs to the backend platform, not to this runtime.
export async function requestAiWorker<T>(path: string, init?: RequestInit): Promise<T> {
  if (!workerUrl) throw new Error('AI worker is not configured')

  let lastError: unknown
  for (let attempt = 0; attempt <= proxyRequestRetries; attempt += 1) {
    try {
      return await request<T>(path, init)
    } catch (error) {
      lastError = error
      if (!isAiWorkerTransientError(error) || attempt >= proxyRequestRetries) throw error
      await sleep(250 * (attempt + 1))
    }
  }
  throw lastError
}
