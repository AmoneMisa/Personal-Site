import { onMounted, readonly, ref } from "vue";
import { prefersStillScene, readDeviceHints } from "~/utils/deviceProfile";
import { readStoredValue, writeStoredValue } from "~/utils/browserStorage";

const STORAGE_KEY = "site:scene-motion";

// Both stay false through SSR and hydration: the scene is decided in the browser.
const resolved = ref(false);
const enabled = ref(false);

/**
 * Whether the animated ocean may run. It is off by default on weak devices, slow
 * or metered connections and with reduced motion; the footer switch overrides it.
 */
export function useSceneMotion() {
  onMounted(() => {
    if (resolved.value) return;
    const stored = readStoredValue<boolean>(STORAGE_KEY);
    enabled.value = typeof stored === "boolean" ? stored : !prefersStillScene(readDeviceHints());
    resolved.value = true;
  });

  function setEnabled(value: boolean) {
    enabled.value = value;
    writeStoredValue(STORAGE_KEY, value);
  }

  return { resolved: readonly(resolved), enabled: readonly(enabled), setEnabled };
}
