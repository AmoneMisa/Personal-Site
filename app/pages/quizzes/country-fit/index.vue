<script setup lang="ts">
import PageHeader from "~/components/common/PageHeader.vue";
import {countryFitQuestions} from "~/utils/quizzes/country/countryFit";
import {countries, usStates, type CountryEntity} from "~/utils/quizzes/country/countries";
import {placeName} from "~/utils/quizzes/country/countryTraits";
import {
  currentCountryAnswers, matchPlace, rankCountries, rankStates, sanitizeUser, type UserProfile,
} from "~/composables/useCountryQuizEngine";
import {readStored, useQuizAnswers, writeStored} from "~/composables/quizzes/useQuizAnswers";
import CountryFitCard from "~/components/quizzes/CountryFitCard.vue";
import QuizProgress from "~/components/quizzes/QuizProgress.vue";
import CustomInput from "~/components/common/CustomInput.vue";
import CustomCheckbox from "~/components/common/CustomCheckbox.vue";

const TOP_STATES = 3;
const LS_KEYS = {
  selectedUSAStates: "countryFit:selectedUSAStates",
  selectedCountries: "countryFit:selectedCountries",
  user: "countryFit:user",
  answers: "countryFit:answers",
};

const isShowUSA = ref(true);
const isShowCountries = ref(true);
const showedCountriesCount = ref<number | string>(12);
const visibleCountries = computed(() => Math.min(40, Math.max(1, Math.round(Number(showedCountriesCount.value)) || 12)));

const {t, locale} = useI18n();
const route = useRoute();
const router = useRouter();

useSeoMeta({
  title: () => t("seo.pages.countryFit.title"),
  description: () => t("seo.pages.countryFit.description"),
});

function encodeProfileToParam(profile: unknown) {
  const json = JSON.stringify(profile) ?? "null";
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
}

/** The answers carried by a shared link, or null when there is none or it is damaged. */
function profileFromLink(): { user?: unknown; answers?: unknown } | null {
  const raw = Array.isArray(route.query.profile) ? route.query.profile[0] : route.query.profile;
  if (!raw) return null;
  try {
    const binary = atob(raw.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const decoded = JSON.parse(new TextDecoder().decode(bytes));
    return typeof decoded === "object" ? decoded : null;
  } catch {
    return null;
  }
}

const user = ref<UserProfile>(sanitizeUser(null));
const {answers, answeredCount, total, reset} = useQuizAnswers(LS_KEYS.answers, countryFitQuestions, () => {
  const saved = profileFromLink()?.answers ?? readStored(LS_KEYS.answers);
  return typeof saved === "object" && saved ? currentCountryAnswers(saved as Record<string, string>) : null;
});

const selectedUSAStates = ref<string[]>([]);
const selectedCountries = ref<string[]>([]);

/** Known places only: a link or an old visit may name one that is gone. */
function selection(fromLink: unknown, storageKey: string, places: CountryEntity[]) {
  const link = String((Array.isArray(fromLink) ? fromLink[0] : fromLink) ?? "").split(",").filter(Boolean);
  const stored = readStored(storageKey);
  const keys = new Set<unknown>(link.length ? link : Array.isArray(stored) ? stored : []);
  return places.filter((place) => keys.has(place.key)).map((place) => place.key);
}

const restored = ref(false);
onMounted(() => {
  user.value = sanitizeUser(profileFromLink()?.user ?? readStored(LS_KEYS.user));
  selectedUSAStates.value = selection(route.query.selectedUSAStates, LS_KEYS.selectedUSAStates, usStates);
  selectedCountries.value = selection(route.query.selectedCountries, LS_KEYS.selectedCountries, countries);
  nextTick(() => { restored.value = true; });
});

// The address bar always holds a link that opens the same answers.
let linkTimer: ReturnType<typeof setTimeout> | undefined;
watch([user, answers, selectedUSAStates, selectedCountries], () => {
  if (!restored.value) return;
  clearTimeout(linkTimer);
  linkTimer = setTimeout(() => {
    router.replace({
      query: {
        ...route.query,
        selectedUSAStates: selectedUSAStates.value.join(",") || undefined,
        selectedCountries: selectedCountries.value.join(",") || undefined,
        profile: encodeProfileToParam({user: user.value, answers: answers.value}),
      },
    });
  }, 250);
}, {deep: true});
onBeforeUnmount(() => clearTimeout(linkTimer));

watch(user, (value) => writeStored(LS_KEYS.user, value), {deep: true});
watch(selectedUSAStates, (value) => writeStored(LS_KEYS.selectedUSAStates, value), {deep: true});
watch(selectedCountries, (value) => writeStored(LS_KEYS.selectedCountries, value), {deep: true});

const hasAnswers = computed(() => answeredCount.value > 0);
const countryResults = computed(() => (hasAnswers.value ? rankCountries(answers.value, user.value).slice(0, visibleCountries.value) : []));
const topUsaStates = computed(() => (hasAnswers.value ? rankStates(answers.value, user.value).slice(0, TOP_STATES) : []));

// Places picked by hand are shown whatever they cost, best match first.
const compare = (places: CountryEntity[], keys: string[]) => places
    .filter((place) => keys.includes(place.key))
    .map((place) => matchPlace(place, answers.value, user.value))
    .sort((a, b) => b.score - a.score);
const comparedCountries = computed(() => compare(countries, selectedCountries.value));
const comparedStates = computed(() => compare(usStates, selectedUSAStates.value));

// Entries already compared leave the list, so they cannot be picked twice.
const optionsFor = (places: CountryEntity[], taken: string[]) => places
    .filter((place) => !taken.includes(place.key))
    .map((place) => ({label: placeName(place, locale.value), value: place.key}))
    .sort((a, b) => a.label.localeCompare(b.label, locale.value));
const usaStateItemsAvailable = computed(() => optionsFor(usStates, selectedUSAStates.value));
const countryItemsAvailable = computed(() => optionsFor(countries, selectedCountries.value));

const addUsaState = ref<string>("");
const addCountry = ref<string>("");

function addUsaStateToCompare() {
  if (addUsaState.value) selectedUSAStates.value = [...selectedUSAStates.value, addUsaState.value];
  addUsaState.value = "";
}

function addCountryToCompare() {
  if (addCountry.value) selectedCountries.value = [...selectedCountries.value, addCountry.value];
  addCountry.value = "";
}

function removeUsaState(key: string) {
  selectedUSAStates.value = selectedUSAStates.value.filter((selected) => selected !== key);
}

function removeCountry(key: string) {
  selectedCountries.value = selectedCountries.value.filter((selected) => selected !== key);
}
</script>

<template>
  <u-container class="country-fit py-8">
    <ocean-page-backdrop />
    <page-header
        title="quizzes.countryFit.title"
        headline="quizzes.countryFit.headline"
        :is-main-header="true"
        class="mb-4"
    />

    <div class="mb-4 text-muted">
      {{ t("quizzes.countryFit.description") }}
    </div>

    <div class="quiz-form-surface">
    <div class="quiz-card quiz-card_situation">
      <div class="quiz-card__title">{{ t("quizzes.countryFit.constraintsTitle") }}</div>
      <div class="quiz-fields grid grid-cols-1 md:grid-cols-3">
        <div class="field">
          <custom-checkbox id="cf_isShowUSA" v-model="isShowUSA" label-key="quizzes.countryFit.constraints.isShowUSA.label"/>
        </div>
        <div class="field">
          <custom-checkbox id="cf_isShowCountries" v-model="isShowCountries" label-key="quizzes.countryFit.constraints.isShowCountries.label"
          />
        </div>
        <div class="field">
          <custom-input id="cf_showedCountriesCount" v-model.number="showedCountriesCount"
                        type="number"
                        :min="1"
                        :max="40"
                        label-key="quizzes.countryFit.constraints.showedCountriesCount.label"/>
        </div>
        <!-- Job -->
        <div class="field">
          <u-select
              :label='t("quizzes.countryFit.constraints.job.label")'
              id="cf_job"
              v-model="user.job.type"
              :items="[
              { label: t('quizzes.countryFit.constraints.job.remote'), value: 'remote' },
              { label: t('quizzes.countryFit.constraints.job.local'), value: 'local' },
              { label: t('quizzes.countryFit.constraints.job.mixed'), value: 'mixed' }
            ]"
          />
          <div class="field__hint text-muted">
            {{ t('quizzes.countryFit.constraints.job.hint') }}
          </div>
        </div>

        <!-- Budget -->
        <div class="field">
          <custom-input id="cf_budget" v-model.number="user.budget.monthlyUSD"
                        type="number"
                        :min="1"
                        label-key="quizzes.countryFit.constraints.budget.label"
                        placeholder-key="quizzes.countryFit.constraints.budget.placeholder"/>
          <div class="field__hint text-muted">
            {{ t('quizzes.countryFit.constraints.budget.hint') }}
          </div>
        </div>

        <!-- RU level -->
        <div class="field">
          <u-select
              :label='t("quizzes.countryFit.constraints.languageRu.label")'
              id="cf_ru"
              v-model="user.languages.ru"
              :items="[
              { label: t('quizzes.countryFit.langLevels.native'), value: 'native' },
              { label: t('quizzes.countryFit.langLevels.fluent'), value: 'fluent' },
              { label: t('quizzes.countryFit.langLevels.intermediate'), value: 'intermediate' },
              { label: t('quizzes.countryFit.langLevels.basic'), value: 'basic' },
              { label: t('quizzes.countryFit.langLevels.none'), value: 'none' }
            ]"
          />
          <div class="field__hint text-muted">
            {{ t('quizzes.countryFit.constraints.languageRu.hint') }}
          </div>
        </div>

        <!-- EN level -->
        <div class="field">
          <u-select
              :label='t("quizzes.countryFit.constraints.languageEn.label")'
              id="cf_en"
              v-model="user.languages.en"
              :items="[
              { label: t('quizzes.countryFit.langLevels.fluent'), value: 'fluent' },
              { label: t('quizzes.countryFit.langLevels.intermediate'), value: 'intermediate' },
              { label: t('quizzes.countryFit.langLevels.basic'), value: 'basic' },
              { label: t('quizzes.countryFit.langLevels.none'), value: 'none' }
            ]"
          />
          <div class="field__hint text-muted">
            {{ t('quizzes.countryFit.constraints.languageEn.hint') }}
          </div>
        </div>

        <!-- Family -->
        <div class="field">
          <u-select
              :label='t("quizzes.countryFit.constraints.family.label")'
              id="cf_family"
              v-model="user.family.status"
              :items="[
              { label: t('quizzes.countryFit.constraints.family.single'), value: 'single' },
              { label: t('quizzes.countryFit.constraints.family.couple'), value: 'couple' },
              { label: t('quizzes.countryFit.constraints.family.coupleWithKids'), value: 'couple_with_kids' },
              { label: t('quizzes.countryFit.constraints.family.singleParent'), value: 'single_parent' }
            ]"
          />
          <div class="field__hint text-muted">
            {{ t('quizzes.countryFit.constraints.family.hint') }}
          </div>
        </div>

        <!-- Kids -->
        <div class="field">
          <custom-input id="cf_kids" v-model.number="user.family.kidsCount"
                        type="number"
                        :min="0"
                        placeholder-key="quizzes.countryFit.constraints.kids.placeholder"
                        label-key="quizzes.countryFit.constraints.kids.label"/>
          <div class="field__hint text-muted">
            {{ t('quizzes.countryFit.constraints.kids.hint') }}
          </div>
        </div>
      </div>
    </div>

    <quiz-progress :answered="answeredCount" :total="total" @reset="reset"/>

    <!-- Questions -->
    <div class="quiz-questions grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
      <div
          v-for="q in countryFitQuestions"
          :key="q.id"
          class="quiz-card"
      >
        <div :id="`${q.id}-title`" class="quiz-card__title">{{ t(q.titleKey) }}</div>
        <div class="quiz-card__desc text-muted">{{ t(q.descriptionKey) }}</div>

        <!-- One answer per question, so these are a radio group rather than a
             row of buttons: arrow keys move between them, a screen reader
             announces which is chosen, and the whole group is one tab stop. -->
        <div class="quiz-options" role="radiogroup" :aria-labelledby="`${q.id}-title`">
          <label
              v-for="opt in q.options"
              :key="opt.id"
              class="quiz-option"
              :class="{ 'quiz-option_selected': answers[q.id] === opt.id }"
          >
            <input
                type="radio"
                class="quiz-option__input"
                :name="q.id"
                :value="opt.id"
                :checked="answers[q.id] === opt.id"
                @change="answers[q.id] = opt.id"
            />
            <span class="quiz-option__dot" aria-hidden="true" />
            <span class="quiz-option__text">{{ t(opt.textKey) }}</span>
          </label>
        </div>
      </div>
    </div>
    </div>

    <!-- Results -->
    <div class="mt-10">
      <div class="flex items-center justify-between gap-3 mb-4">
        <div class="text-2xl font-black">{{ t("quizzes.countryFit.resultsTitle") }}</div>
      </div>

      <!-- Compare block -->
      <div class="country-compare-panel p-4 rounded-xl border border-[var(--line)] mb-8">
        <div class="font-black mb-3">
          {{ t("quizzes.countryFit.compareTitle") }}
        </div>

        <!-- USA: add + selected cards -->
        <div class="mb-8">
          <div class="font-black text-lg mb-3 flex items-center gap-2">
            <Icon name="i-lucide-flag" class="i-icon"/>
            {{ t("quizzes.countryFit.manualUsaCompareTitle") }}
          </div>

          <!-- add USA state -->
          <div class="flex flex-col md:flex-row gap-2">
            <u-select-menu
                v-model="addUsaState"
                :items="usaStateItemsAvailable"
                value-key="value"
                label-key="label"
                class="flex-1"
                :placeholder="t('quizzes.countryFit.addUsaStatePlaceholder')"
                :search-input="{ placeholder: t('quizzes.countryFit.addUsaStatePlaceholder') }"
            />
            <u-button :disabled="!addUsaState" @click="addUsaStateToCompare">
              {{ t("common.add") }}
            </u-button>
          </div>

          <div v-if="comparedStates.length" class="mt-4 country-results-grid">
            <country-fit-card
                v-for="s in comparedStates"
                :key="s.key"
                :item="s"
                :removable="true"
                @remove="removeUsaState"
            />
          </div>

          <div v-else class="text-muted mt-3">
            {{ t("quizzes.countryFit.manualUsaEmpty") }}
          </div>
        </div>

        <!-- Countries: add + selected cards -->
        <div>
          <div class="font-black text-lg mb-3 flex items-center gap-2">
            <Icon name="i-lucide-globe" class="i-icon"/>
            {{ t("quizzes.countryFit.manualCountriesCompareTitle") }}
          </div>

          <!-- add country -->
          <div class="flex flex-col md:flex-row gap-2">
            <u-select-menu
                v-model="addCountry"
                :items="countryItemsAvailable"
                value-key="value"
                label-key="label"
                class="flex-1"
                :placeholder="t('quizzes.countryFit.addCountryPlaceholder')"
                :search-input="{ placeholder: t('quizzes.countryFit.addCountryPlaceholder') }"
            />
            <u-button :disabled="!addCountry" @click="addCountryToCompare">
              {{ t("common.add") }}
            </u-button>
          </div>

          <div v-if="comparedCountries.length" class="mt-4 country-results-grid">
            <country-fit-card
                v-for="c in comparedCountries"
                :key="c.key"
                :item="c"
                :removable="true"
                :show-why="true"
                @remove="removeCountry"
            />
          </div>

          <div v-else class="text-muted mt-3">
            {{ t("quizzes.countryFit.manualCountriesEmpty") }}
          </div>
        </div>
      </div>

      <div v-if="topUsaStates.length && isShowUSA" class="mb-6">
        <div class="font-black text-lg mb-3 flex items-center gap-2">
          <Icon name="i-lucide-flag" class="i-icon"/>
          {{ t("quizzes.countryFit.usaCompareTitle") }}
        </div>

        <div class="country-results-grid">
          <country-fit-card
              v-for="s in topUsaStates"
              :key="s.key"
              :item="s"
              :show-ratings="true"
              :show-why="false"
              :removable="false"
          />
        </div>
      </div>

      <!-- Countries -->
      <p v-if="!hasAnswers" class="text-muted">{{ t("quizzes.countryFit.noAnswersYet") }}</p>
      <template v-else-if="isShowCountries">
        <div class="font-black text-lg mb-3 flex items-center gap-2">
          <Icon name="i-lucide-globe" class="i-icon"/>
          {{ t("quizzes.countryFit.countriesTitle") }}
        </div>
        <p v-if="answeredCount < total" class="text-muted mb-3">{{ t("quizzes.progress.partial") }}</p>
        <div v-if="countryResults.length" class="country-results-grid">
          <country-fit-card v-for="place in countryResults" :key="place.key" :item="place" :show-why="true"/>
        </div>
        <p v-else class="text-muted">{{ t("quizzes.countryFit.noResults") }}</p>
      </template>
    </div>
  </u-container>
</template>

<style scoped>
.country-fit {
  position: relative;
  isolation: isolate;
  padding-bottom: 96px;
}

.field {
  display: grid;
  gap: 5px;
  align-content: start;
}

/* ---- density and alignment ------------------------------------------------
   The form and the question cards are one grid each, so every row lines up on
   its own without margins fighting the grid. */

.quiz-form-surface {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: grid;
  gap: 14px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--ocean-form-surface);
  box-shadow: 0 14px 34px rgba(2, 5, 18, 0.18);
}

.country-results-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: stretch;
}
@media (min-width: 700px) {
  .country-results-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (min-width: 1180px) {
  .country-results-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

.quiz-form-surface::before,
.quiz-form-surface::after {
  content: "";
  position: absolute;
  z-index: 0;
  border: 1px solid rgba(75, 145, 255, 0.1);
  border-radius: 999px;
  pointer-events: none;
}

.quiz-form-surface::before {
  width: 8px;
  height: 8px;
  left: 32%;
  top: 25%;
}

.quiz-form-surface::after {
  width: 6px;
  height: 6px;
  right: 2%;
  top: 58%;
  border-color: rgba(207, 92, 220, 0.1);
}

.quiz-form-surface > * {
  position: relative;
  z-index: 1;
}

.quiz-card {
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--ocean-form-surface-soft);
}
.quiz-card_situation { margin-bottom: 0; }

.country-compare-panel {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: var(--ocean-form-surface);
  box-shadow: 0 14px 34px rgba(2, 5, 18, 0.18);
}

.quiz-card__title {
  margin-bottom: 10px;
  font-weight: 800;
  font-size: 14px;
  line-height: 1.25;
}
.quiz-card__desc {
  margin-bottom: 10px;
  font-size: 13px;
  line-height: 1.35;
}

/* Question cards stretch to the tallest in their row, so a card whose question
   wraps does not leave its neighbour floating. */
.quiz-questions { align-items: stretch; }
.quiz-questions > * { display: flex; flex-direction: column; }
/* Options sit at the bottom, so cards in a row line their answers up even when
   one title runs to two lines. */
.quiz-options { margin-top: auto; }

/* Stacked, not a three-across grid: with three or four cards per row there is
   no width for side-by-side answers, and a vertical list is what a radio group
   is meant to look like anyway. */
.quiz-options { display: grid; gap: 6px; }

.quiz-option {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--ocean-form-surface-soft);
  font-size: 12.5px;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--ui-transition), border-color var(--ui-transition);
}
.quiz-option:hover { background: rgba(255, 255, 255, 0.05); }
.quiz-option_selected {
  border-color: rgba(224, 103, 154, 0.35);
  background: rgba(224, 103, 154, 0.18);
}

/* The native input stays in the accessibility tree and keeps arrow-key
   behaviour; only its appearance is replaced by the dot beside it. */
.quiz-option__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.quiz-option__dot {
  flex: none;
  width: 14px;
  height: 14px;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.03);
  transition: border-color var(--ui-transition), box-shadow var(--ui-transition);
}
.quiz-option_selected .quiz-option__dot {
  border-color: var(--accent-pink, #e0679a);
  /* The filled centre is an inset ring, so it scales with the dot. */
  box-shadow: inset 0 0 0 3px var(--accent-pink, #e0679a);
}
.quiz-option__text { min-width: 0; }
/* Focus has to show on the label, since the input itself is not visible. */
.quiz-option:has(.quiz-option__input:focus-visible) {
  outline: none;
  box-shadow: var(--ui-focus-ring);
  border-color: var(--accent-pink, #e0679a);
}

/* One row-gap for the whole form. The hint under a field is part of that
   field's cell, so a longer hint no longer shifts the field beside it. */
.quiz-fields {
  column-gap: 16px;
  row-gap: 14px;
  align-items: start;
}


.field__hint {
  font-size: 11.5px;
  line-height: 1.3;
}

.i-icon {
  width: 16px;
  height: 16px;
}
</style>
