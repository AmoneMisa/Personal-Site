import { collectLeafPaths, getByPath, sameJson } from "./json";
import type { JsonValue } from "./json";

export function makeDiffSet(aRoot: JsonValue, bRoot: JsonValue) {
    const set = new Set<string>();
    for (const path of new Set([...collectLeafPaths(aRoot), ...collectLeafPaths(bRoot)])) {
        if (!sameJson(getByPath(aRoot, path), getByPath(bRoot, path))) set.add(path);
    }
    return set;
}
