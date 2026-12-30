<script setup lang="ts">
const { t } = useI18n();
const { online } = useConnection();
</script>

<template>
  <div class="connection-notice" role="status" aria-live="polite">
    <p v-if="!online" class="connection-notice__text">
      <u-icon name="i-lucide-wifi-off" class="connection-notice__icon" aria-hidden="true" />
      {{ t("common.offlineNotice") }}
    </p>
  </div>
</template>

<style scoped>
.connection-notice {
  position: fixed;
  left: 50%;
  bottom: max(18px, env(safe-area-inset-bottom));
  z-index: 4100;
  transform: translateX(-50%);
  pointer-events: none;
}

.connection-notice__text {
  display: flex;
  align-items: center;
  gap: 10px;
  width: max-content;
  max-width: calc(100vw - 32px);
  margin: 0;
  padding: 10px 16px;
  border: 1px solid var(--line, #252a4a);
  border-radius: 10px;
  background: var(--bg-panel, #11162f);
  color: var(--text-primary, #fff);
  font-size: 14px;
  line-height: 1.4;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .4);
}

.connection-notice__icon { flex: 0 0 auto; width: 18px; height: 18px; }
</style>
