// Shared scoring for the profession and life-values quizzes: every answer adds
// weighted "effects" to axes, and the totals are read back as a profile.

export type Effects<A extends string> = Partial<Record<A, number>>;

export type SimpleQuizOption<A extends string> = {
    id: string;
    textKey: string;
    effects: Effects<A>;
};

export type SimpleQuizQuestion<A extends string> = {
    id: string;
    order: number;
    titleKey: string;
    options: SimpleQuizOption<A>[];
};

export type AnswerMap = Record<string, string>;

/** Keeps only answers that still exist, whatever a link or storage held. */
export function validAnswers(value: unknown, questions: ReadonlyArray<{ id: string; options: ReadonlyArray<{ id: string }> }>): AnswerMap {
    if (typeof value !== "object" || value === null) return {};
    const source = value as Record<string, unknown>;
    return Object.fromEntries(questions
        .filter((question) => question.options.some((option) => option.id === source[question.id]))
        .map((question) => [question.id, source[question.id] as string]));
}

/**
 * How far the answers lean towards each axis compared with answering at random,
 * in standard deviations. Raw sums cannot be compared: an axis mentioned in five
 * questions reaches 10 points and one mentioned once stops at 3, so the axis with
 * more questions used to win whatever the person answered.
 */
export function buildAxisProfile<A extends string>(
    axes: readonly A[],
    questions: SimpleQuizQuestion<A>[],
    answers: AnswerMap,
): Record<A, number> {
    return Object.fromEntries(axes.map((axis) => {
        let lean = 0;
        let variance = 0;
        for (const question of questions) {
            const effects = question.options.map((option) => option.effects[axis] ?? 0);
            const average = effects.reduce((sum, effect) => sum + effect, 0) / effects.length;
            variance += effects.reduce((sum, effect) => sum + (effect - average) ** 2, 0) / effects.length;
            const chosen = question.options.findIndex((option) => option.id === answers[question.id]);
            if (chosen >= 0) lean += effects[chosen]! - average;
        }
        return [axis, variance ? lean / Math.sqrt(variance) : 0];
    })) as Record<A, number>;
}

/**
 * 0..100 agreement between a profile and a target; 50 is "nothing in common".
 * The whole profile counts, not only the axes the target names: a one-axis
 * target used to match any positive answer on that axis at exactly 100.
 */
export function cosineMatch01to100<A extends string>(profile: Record<A, number>, target: Effects<A>): number {
    let dot = 0;
    let profileSquare = 0;
    let targetSquare = 0;
    for (const axis of Object.keys(profile) as A[]) {
        const own = profile[axis];
        const wanted = target[axis] ?? 0;
        dot += own * wanted;
        profileSquare += own * own;
        targetSquare += wanted * wanted;
    }
    if (!profileSquare || !targetSquare) return 50;
    return Math.round(50 + (50 * dot) / Math.sqrt(profileSquare * targetSquare));
}
