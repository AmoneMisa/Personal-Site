import { onScopeDispose, shallowRef } from "vue";
import type { FlatMapCard } from "~/types/flats";

interface CardOwner { publicId?: number | null; photo?: string }

/**
 * Titles and photos for map points. The map itself loads without them, because
 * they are most of its weight and only an opened cluster shows any.
 */
export function useFlatMapCards() {
  const cards = shallowRef<ReadonlyMap<number, FlatMapCard>>(new Map());
  const pending = new Set<number>();
  const controller = new AbortController();

  async function load(points: readonly CardOwner[]) {
    const ids = [...new Set(points
      .filter((point) => !point.photo && point.publicId)
      .map((point) => point.publicId!)
      .filter((id) => !cards.value.has(id) && !pending.has(id)))];
    if (!ids.length) return;
    ids.forEach((id) => pending.add(id));
    try {
      // Sorted, so the same cluster gives the same cacheable address.
      const data = await $fetch<{ cards: FlatMapCard[] }>("/flats-map-cards", {
        query: { ids: ids.sort((a, b) => a - b).join(",") },
        signal: controller.signal,
      });
      cards.value = new Map([...cards.value, ...data.cards.map((card) => [card.publicId, card] as const)]);
    } catch {
      // The menu already works with prices; opening it again retries.
    } finally {
      ids.forEach((id) => pending.delete(id));
    }
  }

  onScopeDispose(() => controller.abort());
  return { cards, load };
}
