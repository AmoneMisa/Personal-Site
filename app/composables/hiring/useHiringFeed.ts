import { ref } from "vue";
import type { HiringCvProfile, HiringFeedResult, HiringStatistics } from "~/types/hiring";
import { safeFetch } from "~/utils/safeFetch";
import { useLatestRequest } from "~/composables/search/useLatestRequest";
import { useFeedPolling } from "~/composables/search/useFeedPolling";
import { createFeedSnapshots } from "~/utils/search/feedSnapshot";

const snapshots = createFeedSnapshots<HiringFeedResult>({ storageKey: "hiring:last-feed:v1" });

export function useHiringFeed() {
  const { locale } = useI18n();
  const profiles = ref<HiringCvProfile[]>([]);
  const total = ref(0);
  const statistics = ref<HiringStatistics | null>(null);
  // Nothing is fetched during SSR, so the honest first state is "loading".
  const loading = ref(true);
  const loadingMore = ref(false);
  const filtersPending = ref(false);
  const warming = ref(false);
  const failed = ref(false);
  const sourceErrors = ref<HiringFeedResult["sourceErrors"]>([]);
  const usdRates = ref<Record<string, number>>({ USD: 1 });
  const requests = useLatestRequest();
  const polling = useFeedPolling<Record<string, string>>({
    onWarmPoll: (params) => { void loadFeed(params, { background: true }); },
  });

  function applyResult(data: HiringFeedResult, append = false) {
    const nextProfiles = data.profiles || [];
    profiles.value = append
      ? [...new Map([...profiles.value, ...nextProfiles].map((item) => [item.id, item])).values()]
      : nextProfiles;
    total.value = data.count ?? profiles.value.length;
    statistics.value = data.statistics || null;
    sourceErrors.value = data.sourceErrors || [];
    if (data.rates && typeof data.rates === "object") usdRates.value = data.rates;
    warming.value = !!data.warming;
  }

  async function loadFeed(params: Record<string, string>, options: { append?: boolean; background?: boolean } = {}): Promise<HiringFeedResult | undefined> {
    const append = !!options.append;
    const background = !!options.background;
    if (!append && !background && !(await polling.debounceFilterRequest())) return undefined;

    const feedParams = { ...params, locale: String(locale.value) };
    const snapshot = !append && !background ? snapshots.read(feedParams) : undefined;
    if (snapshot) {
      requests.cancelPending();
      polling.cancelWarmPoll();
      polling.rememberWarmParams({ ...params });
      applyResult(snapshot.data);
      failed.value = false;
      loading.value = false;
      loadingMore.value = false;
      filtersPending.value = false;
      if (!snapshot.fresh) void loadFeed(params, { background: true });
      return snapshot.data;
    }

    const requestId = requests.next();
    if (!append) polling.rememberWarmParams({ ...params });
    if (!background) {
      polling.cancelWarmPoll();
      if (append) loadingMore.value = true;
      else loading.value = !profiles.value.length;
      failed.value = false;
    }

    const { data, error } = await safeFetch<HiringFeedResult>("/hiring-feed", { params: feedParams, signal: requests.signal() });
    if (!requests.isLatest(requestId)) return undefined;
    if (error || !data || data.error) {
      if (!background) {
        // Said out loud even when older profiles stay on screen: they may not
        // match the filters the visitor has just changed.
        failed.value = true;
        sourceErrors.value = [];
      }
    } else {
      applyResult(data, append);
      failed.value = false;
      if (!append && !data.warming) snapshots.write(feedParams, data);
    }
    if (!background) {
      loading.value = false;
      loadingMore.value = false;
      filtersPending.value = false;
    }
    polling.scheduleWarmPoll(warming.value);
    return !error && data && !data.error ? data : undefined;
  }

  onBeforeUnmount(() => {
    requests.cancelPending();
  });

  return { profiles, total, statistics, loading, loadingMore, filtersPending, warming, failed, sourceErrors, usdRates, loadFeed };
}
