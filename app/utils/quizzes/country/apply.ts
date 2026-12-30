export function getCategoryScore(tp: any, key: string): number | null {
    const found = tp?.categories?.find((c: any) => c.key === key);
    return typeof found?.score === "number" ? found.score : null;
}
