import type {TraitKey} from "./countryTraits";

/** What an answer asks for: a positive weight wants more of the trait, a negative one less. */
export type Wants = Partial<Record<TraitKey, number>>;

export type QuizOption = { id: string; textKey: string; wants: Wants };
export type QuizQuestion = { id: string; titleKey: string; descriptionKey: string; options: QuizOption[] };

const question = (number: number, name: string, ...wants: Wants[]): QuizQuestion => ({
    id: `q${number}_${name}`,
    titleKey: `quizzes.countryFit.q${number}.title`,
    descriptionKey: `quizzes.countryFit.q${number}.desc`,
    options: wants.map((option, index) => ({
        id: `q${number}_o${index + 1}`,
        textKey: `quizzes.countryFit.q${number}.o${index + 1}`,
        wants: option,
    })),
});

// The number ties a question to its text in i18n (quizzes.countryFit.qN), and the
// options go in the order of o1, o2, o3. The comment repeats that text on
// purpose: these two once drifted apart, and "warm climate" counted as "Russian
// is spoken". Change them together; country-quiz-engine.test.mjs checks the pairs.
// {} is "does not matter": the question then takes no part in the result.
export const countryFitQuestions: QuizQuestion[] = [
    // Climate: Warm / mild winter / Clear seasons / Cold / I like winter
    question(1, "climate", {warmWinter: 3}, {seasons: 3}, {coldWinter: 3}),
    // Heat and humidity: Heat is fine, humidity is fine / Moderate tolerance / Hard to tolerate
    question(2, "heat", {}, {heat: -1}, {heat: -3}),
    // Safety: Very important / Somewhat important / Not critical
    question(3, "safety", {safe: 3}, {safe: 1}, {}),
    // Cost of living: Cheaper / Balance / Comfort, even if expensive
    question(4, "cost", {cheap: 3}, {cheap: 1, comfort: 1}, {comfort: 3}),
    // Size of the place: Large / Doesn’t matter / Compact
    question(5, "size", {large: 3}, {}, {large: -3}),
    // Water nearby: Very important / Nice to have / Not important
    question(6, "water", {water: 3}, {water: 1}, {}),
    // Mountains and forests: Very important / Somewhat important / Not important
    question(7, "nature", {nature: 3}, {nature: 1}, {}),
    // Transportation style: Walk / public transport / Mixed / Car-focused
    question(8, "transport", {transit: 3}, {transit: 1, car: 1}, {car: 3}),
    // Cities: Tall megacities / Mid-sized cities / Small towns / suburbs
    question(9, "cities", {megacity: 3}, {midCity: 3}, {smallTown: 3}),
    // Rules and bureaucracy: I like order / Neutral / Prefer simpler
    question(10, "rules", {orderly: 3}, {}, {simpleRules: 3}),
    // Social support: Very important / Somewhat important / Not important
    question(11, "support", {support: 3}, {support: 1}, {}),
    // International environment: Yes, very much / Not critical / Prefer less
    question(12, "international", {international: 3}, {}, {international: -2}),
    // Taxes: Very important / Somewhat important / Not important
    question(13, "taxes", {lowTax: 3}, {lowTax: 1}, {}),
    // Income growth: Very important / Somewhat important / Not important
    question(14, "career", {career: 3}, {career: 1}, {}),
    // Openness and freedom: Very important / Somewhat important / Not important
    question(15, "freedom", {open: 3}, {open: 1}, {}),
    // Cultural change: Easy / Moderate / Hard
    question(16, "culture", {}, {familiar: 1}, {familiar: 3}),
    // Travel convenience: Very important / Nice sometimes / Not important
    question(17, "travel", {travel: 3}, {travel: 1}, {}),
    // Healthcare quality: Very important / Somewhat important / Not important
    question(18, "health", {health: 3}, {health: 1}, {}),
    // Russian language around you: Important / Nice to have / Not important
    question(19, "russian", {russian: 3}, {russian: 1}, {}),
    // English language around you: Very important / Somewhat important / Not important
    question(20, "english", {english: 3}, {english: 1}, {}),
    // Surroundings: Sea/ocean/rivers / Forests/mountains/nature / Urban environment
    question(21, "surroundings", {water: 3}, {nature: 3}, {urban: 3}),
    // Natural disaster risk: I want to avoid areas prone to earthquakes or volcanic activity / It is a minor factor, not decisive / Doesn't bother me — I am comfortable with that risk
    question(22, "ground", {calmGround: 3}, {calmGround: 1}, {}),
];
