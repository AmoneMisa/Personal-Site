import {LIFE_VALUES, lifeValuesQuestions, type LifeValueKey} from "~/utils/quizzes/values/lifeValues";
import {buildAxisProfile, type AnswerMap} from "~/utils/quizzes/shared/vectorMatch";

export type LifeValueResult = {
    key: LifeValueKey;
    score: number;
    /** 0..100 between this person's own weakest and strongest value: an order, not a measurement. */
    percent: number;
};

export function scoreLifeValues(answers: AnswerMap): LifeValueResult[] {
    const profile = buildAxisProfile<LifeValueKey>(LIFE_VALUES, lifeValuesQuestions, answers);
    const scores = Object.values(profile);
    const lowest = Math.min(...scores);
    const range = Math.max(...scores) - lowest;

    return LIFE_VALUES
        .map((key) => ({
            key,
            score: profile[key],
            percent: range ? Math.round(((profile[key] - lowest) / range) * 100) : 0,
        }))
        .sort((a, b) => b.score - a.score);
}
