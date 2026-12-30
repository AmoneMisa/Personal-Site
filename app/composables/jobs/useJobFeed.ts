import { ref } from "vue";
import type { Ref } from "vue";
import type { Job, JobResult, JobStats } from "~/types/jobs";
import { safeFetch } from "~/utils/safeFetch";
import { useLatestRequest } from "~/composables/search/useLatestRequest";
import { useFeedPolling } from "~/composables/search/useFeedPolling";
import { createFeedSnapshots } from "~/utils/search/feedSnapshot";

const snapshots = createFeedSnapshots<JobResult>({ storageKey: "jobs:last-feed:v1" });

export function useJobFeed(usdRates: Ref<Record<string, number>>) {
  const jobs = ref<Job[]>([]);
  const total = ref(0);
  const page = ref(1);
  const pageSize = ref(20);
  const stats = ref<JobStats | null>(null);
  // Nothing is fetched during SSR, so the honest first state is "loading": false
  // rendered "nothing found" and then swapped it for a spinner and cards.
  const loading = ref(true);
  const loadingMore = ref(false);
  const failed = ref(false);
  const warming = ref(false);
  const loadedSourceCount = ref(0);
  const pendingSourceCount = ref(0);
  const loadMoreSentinel = ref<HTMLElement | null>(null);
  const requests = useLatestRequest();
  const polling = useFeedPolling<Record<string, string>>({
    onWarmPoll: (params) => { void loadFeed(params, { background: true }); },
  });

  function applyResult(data: JobResult, append = false) {
    if (data.rates && data.rates.USD) usdRates.value = data.rates;
    if (append) {
      const known = new Set(jobs.value.map((job) => job.url || job.id));
      jobs.value = [...jobs.value, ...data.jobs.filter((job) => !known.has(job.url || job.id))];
    } else {
      jobs.value = data.jobs;
    }
    total.value = data.total;
    page.value = data.page;
    pageSize.value = data.pageSize;
    stats.value = data.stats;
    warming.value = !!data.warming;
    loadedSourceCount.value = data.loadedSources?.length ?? 0;
    pendingSourceCount.value = data.pendingSources?.length ?? 0;
  }

  async function loadFeed(params: Record<string, string>, options: { append?: boolean; background?: boolean } = {}): Promise<JobResult | undefined> {
    const append = !!options.append;
    const background = !!options.background;
    if (!append && !background && !(await polling.debounceFilterRequest())) return undefined;

    const snapshot = !append && !background ? snapshots.read(params) : undefined;
    if (snapshot) {
      requests.cancelPending();
      polling.cancelWarmPoll();
      polling.rememberWarmParams({ ...params });
      applyResult(snapshot.data);
      failed.value = false;
      loading.value = false;
      loadingMore.value = false;
      if (!snapshot.fresh) void loadFeed(params, { background: true });
      return snapshot.data;
    }

    const requestId = requests.next();
    if (!append) polling.rememberWarmParams({ ...params });
    if (!background) {
      polling.cancelWarmPoll();
      if (append) loadingMore.value = true;
      else loading.value = true;
      failed.value = false;
    }

    const { data, error } = await safeFetch<JobResult>("/jobs-feed", { params, signal: requests.signal() });
    if (!requests.isLatest(requestId)) return undefined;
    if (error || !data) {
      if (!background) {
        // The previous results stay on screen next to the error: losing them to
        // one dropped request is worse than showing them slightly out of date.
        failed.value = true;
      }
    } else {
      applyResult(data, append);
      failed.value = false;
      if (!append && !data.warming) snapshots.write(params, data);
    }
    if (!background) {
      loading.value = false;
      loadingMore.value = false;
    }
    polling.scheduleWarmPoll(warming.value);
    return !error ? data ?? undefined : undefined;
  }

  onBeforeUnmount(() => {
    requests.cancelPending();
  });

  return { jobs, total, page, pageSize, stats, loading, loadingMore, failed, warming, loadedSourceCount, pendingSourceCount, loadMoreSentinel, usdRates, loadFeed };
}
