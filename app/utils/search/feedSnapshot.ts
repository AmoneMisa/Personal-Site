import { stableQueryKey } from "~/utils/stableQueryKey";

type Entry<T> = { key: string; at: number; data: T };

type FeedSnapshotOptions = {
  storageKey: string;
  /** Within this age an answer is reused without asking the server again. */
  freshMs?: number;
  /** Within this age it is still painted at once, then refreshed behind it. */
  staleMs?: number;
  maxEntries?: number;
  maxStoredChars?: number;
};

/**
 * First pages the browser already has: every recent filter combination in memory,
 * and the latest one in sessionStorage so a reload paints results immediately
 * instead of an empty page behind a spinner. Tab-scoped on purpose: feeds carry
 * public listings only, but nobody needs last week's page back.
 */
export function createFeedSnapshots<T>(options: FeedSnapshotOptions) {
  const freshMs = options.freshMs ?? 60_000;
  const staleMs = options.staleMs ?? 30 * 60_000;
  const maxEntries = options.maxEntries ?? 20;
  const maxStoredChars = options.maxStoredChars ?? 1_500_000;
  const memory = new Map<string, Entry<T>>();

  function readStored(key: string): Entry<T> | undefined {
    if (typeof sessionStorage === "undefined") return undefined;
    try {
      const entry = JSON.parse(sessionStorage.getItem(options.storageKey) || "null") as Entry<T> | null;
      return entry?.key === key ? entry : undefined;
    } catch {
      return undefined;
    }
  }

  function read(params: Record<string, string>): { data: T; fresh: boolean } | undefined {
    const key = stableQueryKey(params);
    const entry = memory.get(key) ?? readStored(key);
    if (!entry) return undefined;
    const age = Date.now() - entry.at;
    if (age > staleMs) {
      memory.delete(key);
      return undefined;
    }
    memory.delete(key);
    memory.set(key, entry);
    return { data: entry.data, fresh: age <= freshMs };
  }

  function write(params: Record<string, string>, data: T) {
    const entry: Entry<T> = { key: stableQueryKey(params), at: Date.now(), data };
    memory.delete(entry.key);
    memory.set(entry.key, entry);
    while (memory.size > maxEntries) memory.delete(memory.keys().next().value!);

    if (typeof sessionStorage === "undefined") return;
    try {
      const serialized = JSON.stringify(entry);
      if (serialized.length <= maxStoredChars) sessionStorage.setItem(options.storageKey, serialized);
      else sessionStorage.removeItem(options.storageKey);
    } catch {
      // Storage may be full or blocked; the in-memory copy still works.
    }
  }

  return { read, write };
}
