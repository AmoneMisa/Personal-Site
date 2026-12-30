type SafeFetchOptions = {
    params?: Record<string, unknown>;
    timeout?: number;
    signal?: AbortSignal;
    [key: string]: unknown;
};

// Without a limit a request on a dying mobile connection spins forever. Above the
// slowest legitimate answer (a cold search feed), below a visitor's patience.
const DEFAULT_TIMEOUT_MS = 30_000;
// ofetch retries a failed GET once; straight away it usually meets the same gap
// in coverage, so give the connection a moment.
const RETRY_DELAY_MS = 700;

/** ofetch ignores `timeout` once a caller passes its own signal, so join them. */
function withTimeout(signal: AbortSignal | undefined, timeout: number): AbortSignal | undefined {
    if (typeof AbortSignal.timeout !== "function") return signal;
    const limit = AbortSignal.timeout(timeout);
    if (!signal) return limit;
    return typeof AbortSignal.any === "function" ? AbortSignal.any([signal, limit]) : signal;
}

export async function safeFetch<T>(url: string, opts: SafeFetchOptions = {}): Promise<{ data: T | null, error: unknown | null }> {
    try {
        // OLX details must be verified before the popup opens. The backend owns
        // freshness in PostgreSQL and either returns its cached result immediately
        // or performs a bounded live probe. Give that bounded probe enough time to
        // complete instead of cutting it off at the old 3s frontend timeout.
        const isBlockingFlatAvailabilityCheck = url === "/flats-feed"
            && Boolean(opts?.params?.listingId)
            && String(opts?.params?.sources || "").toLowerCase() === "olx"
            && String(opts?.params?.limit || "") === "1";
        const { timeout = isBlockingFlatAvailabilityCheck ? 15_000 : DEFAULT_TIMEOUT_MS, ...rest } = opts;
        const requestOptions = {
            retryDelay: RETRY_DELAY_MS,
            ...rest,
            signal: withTimeout(opts.signal, timeout),
        };

        const data = await $fetch<T>(url, requestOptions as Parameters<typeof $fetch>[1]);
        return { data, error: null };
    } catch (err: unknown) {
        // ofetch rethrows an aborted request as a FetchError whose `cause` is the
        // AbortError, so check the cause and the caller's signal too.
        const cause = (err as { cause?: { name?: string } } | null)?.cause;
        const aborted = (err instanceof Error && err.name === "AbortError")
            || cause?.name === "AbortError"
            || cause?.name === "TimeoutError"
            || Boolean(opts.signal?.aborted);
        if (!aborted) {
            console.error("Fetch error:", err);
        }
        return { data: null, error: err };
    }
}
