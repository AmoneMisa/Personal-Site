import { onBeforeUnmount, onMounted, watch } from "vue";

type ToolDraftOptions<T> = {
  storageKey: string;
  /** Read synchronously, so every reactive value it touches is tracked. */
  capture: () => T;
  restore: (draft: Partial<T>) => void | Promise<void>;
  /**
   * "session" survives a reload but not closing the tab: use it for tools whose
   * input often carries secrets (CI workflows, config JSON).
   */
  scope?: "local" | "session";
  maxChars?: number;
};

const SAVE_DELAY_MS = 400;
const DEFAULT_MAX_CHARS = 1_000_000;

/** Keeps a tool's work across reloads, crashes and discarded mobile tabs. */
export function useToolDraft<T extends object>(options: ToolDraftOptions<T>) {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function storage(): Storage | undefined {
    try {
      return options.scope === "session" ? window.sessionStorage : window.localStorage;
    } catch {
      return undefined;
    }
  }

  function save() {
    timer = undefined;
    try {
      const serialized = JSON.stringify(options.capture());
      // An outdated draft is worse than none: drop it when the new one is too big.
      if (serialized.length > maxChars) storage()?.removeItem(options.storageKey);
      else storage()?.setItem(options.storageKey, serialized);
    } catch {
      // Storage is full or blocked; the tool itself must keep working.
    }
  }

  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    save();
  }

  function flushWhenHidden() {
    if (document.visibilityState === "hidden") flush();
  }

  onMounted(async () => {
    try {
      const stored = JSON.parse(storage()?.getItem(options.storageKey) || "null") as Partial<T> | null;
      if (stored && typeof stored === "object") await options.restore(stored);
    } catch {
      // A damaged draft must not stop the tool from opening.
    }

    watch(options.capture, () => {
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    });
    // Mobile browsers discard background tabs without firing unload.
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flushWhenHidden);
  });

  onBeforeUnmount(() => {
    flush();
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", flushWhenHidden);
  });
}
