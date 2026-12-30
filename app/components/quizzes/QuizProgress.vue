<script setup lang="ts">
const props = defineProps<{ answered: number; total: number }>();
const emit = defineEmits<{ (e: "reset"): void }>();
const {t} = useI18n();

const percent = computed(() => Math.round((props.answered / props.total) * 100));
</script>

<template>
  <div class="quiz-progress">
    <div class="quiz-progress__info">
      <div class="quiz-progress__count" role="status">
        {{ t("quizzes.progress.answered", { answered, total }) }}
      </div>
      <div class="quiz-progress__track" aria-hidden="true">
        <div class="quiz-progress__fill" :style="{ width: `${percent}%` }"/>
      </div>
    </div>
    <button type="button" class="quiz-progress__reset" :disabled="!answered" @click="emit('reset')">
      <Icon name="i-lucide-rotate-ccw" class="quiz-progress__icon"/>
      {{ t("quizzes.progress.reset") }}
    </button>
  </div>
</template>

<style scoped>
.quiz-progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
}
.quiz-progress__info { flex: 1 1 200px; min-width: 0; }
.quiz-progress__count {
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.quiz-progress__track {
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
}
.quiz-progress__fill {
  height: 100%;
  border-radius: inherit;
  background: var(--accent-pink, #e0679a);
  transition: width var(--ui-transition);
}
.quiz-progress__reset {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--text-white);
  background: transparent;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.quiz-progress__reset:hover:not(:disabled) { border-color: var(--accent-pink, #e0679a); }
.quiz-progress__reset:focus-visible { outline: none; box-shadow: var(--ui-focus-ring); }
.quiz-progress__reset:disabled { opacity: 0.45; cursor: default; }
.quiz-progress__icon { width: 14px; height: 14px; }
</style>
