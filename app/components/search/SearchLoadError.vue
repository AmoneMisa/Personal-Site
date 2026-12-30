<script setup lang="ts">
defineProps<{
  message: string;
  /** Older results are still on screen next to this message. */
  stale?: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
const { online } = useConnection();

// A dropped connection is the usual cause, so recover by itself when it is back.
watch(online, (value) => { if (value) emit("retry"); });
</script>

<template>
  <div class="search-load-error" role="alert">
    <u-icon :name="online ? 'i-lucide-triangle-alert' : 'i-lucide-wifi-off'" class="search-load-error__icon" aria-hidden="true" />
    <span class="search-load-error__text">
      {{ online ? message : t("common.offline") }}
      <template v-if="stale"> {{ t("common.staleResults") }}</template>
    </span>
    <button type="button" class="search-load-error__retry" @click="emit('retry')">{{ t("common.retry") }}</button>
  </div>
</template>

<style scoped>
.search-load-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  color: var(--ui-error, #f87171);
  font-size: 14px;
  line-height: 1.45;
}

.search-load-error__icon {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
}

.search-load-error__text { min-width: 0; }

.search-load-error__retry {
  min-height: 40px;
  padding: 0 16px;
  border: 1px solid currentColor;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary, #fff);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.search-load-error__retry:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.search-load-error__retry:focus-visible { outline: 2px solid var(--accent-pink, #e0679a); outline-offset: 2px; }
</style>
