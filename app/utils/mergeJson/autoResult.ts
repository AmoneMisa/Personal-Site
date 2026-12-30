import { cloneDeep, isPlainObject, type JsonValue } from "./json";
import type { Truth } from "./pick";

const ID_KEYS = ["id", "_id", "uuid", "key"];

/** The field that tells the records of both lists apart, if there is one. */
function recordIdKey(lists: any[][]): string | undefined {
    if (lists.some((list) => !list.length || !list.every(isPlainObject))) return undefined;
    return ID_KEYS.find((key) => lists.every((list) => {
        const ids = list.map((item) => Object.hasOwn(item, key) ? item[key] : undefined);
        return ids.every((id) => typeof id === "string" || typeof id === "number") && new Set(ids).size === ids.length;
    }));
}

/** Adds to `base` what only `other` has; a value `base` already holds is never replaced. */
function fillMissing(base: any, other: any): any {
    if (Array.isArray(base) && Array.isArray(other)) {
        const idKey = recordIdKey([base, other]);
        if (idKey) {
            // Lists of records are matched by id: by position, fields of two
            // different records would end up in one.
            const byId = new Map(base.map((item) => [item[idKey], item]));
            for (const item of other) {
                const own = byId.get(item[idKey]);
                if (own) fillMissing(own, item);
                else base.push(item);
            }
            return base;
        }
        other.forEach((item, i) => {
            if (i < base.length) fillMissing(base[i], item);
            else base.push(item);
        });
        return base;
    }
    if (isPlainObject(base) && isPlainObject(other)) {
        for (const [key, value] of Object.entries(other)) {
            if (Object.hasOwn(base, key)) fillMissing(base[key], value);
            else Object.defineProperty(base, key, {value, writable: true, enumerable: true, configurable: true});
        }
    }
    return base;
}

export function buildAutoResultTree(jsonA: JsonValue, jsonB: JsonValue, truth: Truth): JsonValue {
    const base = cloneDeep(truth === "A" ? jsonA : jsonB);
    const other = cloneDeep(truth === "A" ? jsonB : jsonA);
    // The side that is not loaded yet is an empty object, whatever the other one is.
    if (isPlainObject(base) && !Object.keys(base).length) return other;
    return fillMissing(base, other);
}
