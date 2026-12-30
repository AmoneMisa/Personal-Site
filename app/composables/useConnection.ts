import { onMounted, readonly, ref } from "vue";

const online = ref(true);
let listening = false;

/** Shared online/offline state; always "online" during SSR and hydration. */
export function useConnection() {
  onMounted(() => {
    if (listening) return;
    listening = true;
    online.value = navigator.onLine !== false;
    window.addEventListener("online", () => { online.value = true; });
    window.addEventListener("offline", () => { online.value = false; });
  });
  return { online: readonly(online) };
}
