import {countries, usStates, type CountryEntity, type LangLevel} from "~/utils/quizzes/country/countries";
import {countryFitQuestions, type QuizQuestion} from "~/utils/quizzes/country/countryFit";
import {profileFor, type Indices, type Traits, type TraitKey} from "~/utils/quizzes/country/countryTraits";
import type {AnswerMap} from "~/utils/quizzes/shared/vectorMatch";

const LANGUAGE_LEVELS = {none: 0, basic: 1, intermediate: 2, fluent: 3, native: 3} as const;
const JOB_TYPES = ["remote", "local", "mixed"] as const;
const FAMILY_STATUSES = ["single", "couple", "couple_with_kids", "single_parent"] as const;

export type LanguageLevel = keyof typeof LANGUAGE_LEVELS;
export type JobType = typeof JOB_TYPES[number];
export type FamilyStatus = typeof FAMILY_STATUSES[number];

export type UserProfile = {
    job: { type: JobType };
    languages: { ru: LanguageLevel; en: LanguageLevel };
    family: { status: FamilyStatus; kidsCount: number };
    /** 0 = not given: nothing is filtered out by price. */
    budget: { monthlyUSD: number };
};

export const DEFAULT_USER: UserProfile = {
    job: {type: "remote"},
    languages: {ru: "native", en: "intermediate"},
    family: {status: "single", kidsCount: 0},
    budget: {monthlyUSD: 2500},
};

export type PlaceMatch = {
    key: string;
    fallbackName: string;
    /** 0..100, null until a question that matters is answered. */
    match100: number | null;
    /** 0..100 overall living conditions, the same for everyone; null = too few published figures. */
    live100: number | null;
    estimatedMonthlyUSD: number;
    why: string[];
    /** Titles of the answered questions this place suits best / worst. */
    suits: string[];
    conflicts: string[];
    indices: Indices;
    prices?: Record<string, number>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
    return allowed.includes(value as T) ? value as T : fallback;
}

function amount(value: unknown, fallback: number, max: number) {
    const number = typeof value === "string" && !value.trim() ? NaN : Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.min(number, max) : fallback;
}

/** A profile from a link or from storage may be partial, outdated or damaged. */
export function sanitizeUser(value: unknown): UserProfile {
    const source = isRecord(value) ? value : {};
    const part = (name: string) => (isRecord(source[name]) ? source[name] as Record<string, unknown> : {});
    const levels = Object.keys(LANGUAGE_LEVELS) as LanguageLevel[];
    return {
        job: {type: oneOf(part("job").type, JOB_TYPES, DEFAULT_USER.job.type)},
        languages: {
            ru: oneOf(part("languages").ru, levels, DEFAULT_USER.languages.ru),
            en: oneOf(part("languages").en, levels, DEFAULT_USER.languages.en),
        },
        family: {
            status: oneOf(part("family").status, FAMILY_STATUSES, DEFAULT_USER.family.status),
            kidsCount: Math.round(amount(part("family").kidsCount, 0, 20)),
        },
        budget: {monthlyUSD: "monthlyUSD" in part("budget") ? amount(part("budget").monthlyUSD, 0, 1e7) : DEFAULT_USER.budget.monthlyUSD},
    };
}

/** Question ids were renamed; the number and the options stayed, so earlier answers and shared links keep working. */
export function currentCountryAnswers(answers: AnswerMap): AnswerMap {
    const byNumber = new Map(countryFitQuestions.map((question) => [question.id.split("_")[0], question.id]));
    return Object.fromEntries(Object.entries(answers).map(([id, option]) => [byNumber.get(id.split("_")[0]!) ?? id, option]));
}

function monthlyCost(entity: CountryEntity, user: UserProfile) {
    const {status, kidsCount} = user.family;
    const adults = status === "single" || status === "single_parent" ? entity.costUSD.single : entity.costUSD.couple;
    const withKids = status === "couple_with_kids" || status === "single_parent";
    const kids = Math.max(Number(kidsCount) || 0, withKids ? 1 : 0);
    return adults + kids * entity.costUSD.perKid;
}

/** Points off the match for what the person's languages and work make harder there. */
function situation(user: UserProfile, entity: CountryEntity) {
    const english = LANGUAGE_LEVELS[user.languages.en];
    const russian = LANGUAGE_LEVELS[user.languages.ru];
    const {languages, work} = entity;
    const notes: string[] = [];
    let penalty = 0;

    const speak = (level: number, spoken: LangLevel) => Math.min(level, spoken);
    const reach = Math.max(speak(english, languages.english), speak(russian, languages.russian));
    if (reach <= 1) {
        penalty += languages.noLocalLanguagePenalty <= 1 ? 8 : 5;
        notes.push(english <= 1 && languages.english >= 2 ? "englishNotEnough" : "languagesHard");
    }
    if (russian >= 2 && languages.russian >= 2) notes.push("russianCommon");

    if (user.job.type === "remote") {
        if (work.remoteFriendly <= 1) penalty += 5;
        notes.push(work.remoteFriendly <= 1 ? "remoteAwkward" : "remoteFine");
    } else if (work.localWithoutLocalLanguage <= 1 && reach <= 2) {
        penalty += user.job.type === "local" ? 6 : 3;
        notes.push("localWorkHard");
    }
    return {penalty, notes};
}

type Fit = { question: QuizQuestion; weight: number; value: number };

/** How well a place answers each question that matters to the person, 0..1. */
function fits(answers: AnswerMap, traits: Traits): Fit[] {
    return countryFitQuestions.flatMap((question) => {
        const wants = Object.entries(question.options.find((option) => option.id === answers[question.id])?.wants ?? {}) as Array<[TraitKey, number]>;
        if (!wants.length) return [];
        const total = wants.reduce((sum, [, weight]) => sum + Math.abs(weight), 0);
        const value = wants.reduce((sum, [trait, weight]) => {
            // Nobody publishes this figure for the place: neither a plus nor a minus.
            const level = traits[trait] ?? 0.5;
            return sum + Math.abs(weight) * (weight > 0 ? level : 1 - level);
        }, 0) / total;
        return [{question, value, weight: Math.max(...wants.map(([, weight]) => Math.abs(weight)))}];
    });
}

export function matchPlace(entity: CountryEntity, answers: AnswerMap, user: UserProfile): PlaceMatch & { score: number } {
    const profile = profileFor(entity.key);
    const answered = fits(answers, profile?.traits ?? {});
    const {penalty, notes} = situation(user, entity);
    const weight = answered.reduce((sum, fit) => sum + fit.weight, 0);
    const score = weight ? 100 * answered.reduce((sum, fit) => sum + fit.weight * fit.value, 0) / weight - penalty : -penalty;
    const strong = answered.filter((fit) => fit.weight > 1);
    const titles = (list: Fit[], limit: number) => list.slice(0, limit).map((fit) => fit.question.titleKey);

    return {
        key: entity.key,
        fallbackName: entity.fallbackName,
        score,
        match100: weight ? Math.round(Math.max(0, score)) : null,
        live100: profile?.live100 ?? null,
        estimatedMonthlyUSD: monthlyCost(entity, user),
        why: notes,
        suits: titles(strong.filter((fit) => fit.value >= 0.75).sort((a, b) => b.value - a.value), 4),
        conflicts: titles(strong.filter((fit) => fit.value <= 0.3).sort((a, b) => a.value - b.value), 3),
        indices: profile?.indices ?? {},
        prices: entity.prices,
    };
}

/** Best match first; places above the budget are left out, no budget keeps them all. */
export function rankPlaces(places: CountryEntity[], answers: AnswerMap, user: UserProfile): PlaceMatch[] {
    const budget = Number(user.budget.monthlyUSD) || 0;
    return places
        .map((entity) => matchPlace(entity, answers, user))
        .filter((place) => !budget || place.estimatedMonthlyUSD <= budget)
        .sort((a, b) => b.score - a.score || (b.live100 ?? 0) - (a.live100 ?? 0));
}

export const rankCountries = (answers: AnswerMap, user: UserProfile) => rankPlaces(countries, answers, user);
export const rankStates = (answers: AnswerMap, user: UserProfile) => rankPlaces(usStates, answers, user);
