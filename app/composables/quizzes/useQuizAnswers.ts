import {computed, onMounted, ref, watch, type Ref} from "vue";
import {validAnswers, type AnswerMap} from "~/utils/quizzes/shared/vectorMatch";

/** Optional storage: private windows and full disks must not break a quiz. */
export function readStored(key: string): unknown {
    try {
        return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
        return null;
    }
}

export function writeStored(key: string, value: unknown) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // The answers still work until the page is closed.
    }
}

type Questions = ReadonlyArray<{ id: string; options: ReadonlyArray<{ id: string }> }>;

/**
 * Answers of one quiz, kept in the browser between visits. `restore` lets a page
 * start from something else first, such as a shared link.
 */
export function useQuizAnswers(storageKey: string, questions: Questions, restore: () => unknown = () => readStored(storageKey)) {
    const answers: Ref<AnswerMap> = ref({});
    onMounted(() => {
        answers.value = validAnswers(restore(), questions);
    });
    watch(answers, (value) => writeStored(storageKey, value), {deep: true});

    return {
        answers,
        answeredCount: computed(() => Object.keys(answers.value).length),
        total: questions.length,
        reset: () => { answers.value = {}; },
    };
}
