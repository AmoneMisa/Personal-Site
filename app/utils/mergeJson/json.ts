export type JsonPrimitive = null | boolean | number | string;

export interface JsonObject {
    [key: string]: JsonValue
}

export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;

export function isPlainObject(v: any): v is Record<string, any> {
    return v != null && typeof v === "object" && !Array.isArray(v);
}

function isContainer(v: any): v is Record<string, any> | any[] {
    return v != null && typeof v === "object";
}

export function safeParseJson(text: string): { ok: true; value: any } | { ok: false; error: string } {
    try {
        return {ok: true, value: JSON.parse(text)};
    } catch (e: any) {
        return {ok: false, error: e?.message || "Invalid JSON"};
    }
}

export function cloneDeep<T>(v: T): T {
    return JSON.parse(JSON.stringify(v));
}

// ---- paths ----
// A path is the keys joined with dots. A key may itself hold a dot ("v1.0"), an
// equals sign or a line break, so those are escaped with a backslash. Without
// it such keys could not be found again and silently dropped out of the result.

const EMPTY_KEY = "\\_";

function encodeSegment(segment: string): string {
    if (segment === "") return EMPTY_KEY;
    return segment
        .replace(/[\\.="]/g, "\\$&")
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/^\s|\s$/g, "\\$&");
}

function decodeSegment(raw: string): string {
    if (raw === EMPTY_KEY) return "";
    return raw.replace(/\\([\s\S])/g, (_, char: string) => char === "n" ? "\n" : char === "r" ? "\r" : char);
}

export function joinPath(segments: readonly (string | number)[]): string {
    return segments.map((segment) => encodeSegment(String(segment))).join(".");
}

export function splitPath(path: string): string[] {
    if (!path) return [];
    if (!path.includes("\\")) return path.split(".").filter(Boolean);
    return (path.match(/(?:\\[\s\S]|[^\\.])+/g) ?? []).map(decodeSegment);
}

/** Array position named by a path segment, or -1. */
function arrayIndex(segment: string): number {
    return /^(?:0|[1-9]\d*)$/.test(segment) ? Number(segment) : -1;
}

function getOwn(node: any, segment: string): any {
    if (Array.isArray(node)) {
        const index = arrayIndex(segment);
        return index < 0 ? undefined : node[index];
    }
    // Own keys only: "constructor" and "toString" are ordinary JSON keys.
    return isPlainObject(node) && Object.hasOwn(node, segment) ? node[segment] : undefined;
}

/** Plain assignment of "__proto__" would change the prototype instead of the data. */
function setOwn(node: any, segment: string, value: any) {
    if (Array.isArray(node)) {
        const index = arrayIndex(segment);
        // Past the end means "append": a gap would be saved as null.
        if (index >= 0) node[Math.min(index, node.length)] = value;
        return;
    }
    if (segment === "__proto__") {
        Object.defineProperty(node, segment, {value, writable: true, enumerable: true, configurable: true});
    } else node[segment] = value;
}

export function getBySegments(root: any, segments: readonly string[]): any {
    let cur = root;
    for (const segment of segments) {
        cur = getOwn(cur, segment);
        if (cur === undefined) return undefined;
    }
    return cur;
}

export function getByPath(root: any, path: string): any {
    return getBySegments(root, splitPath(path));
}

export function setByPath(root: any, path: string, value: any) {
    const segments = splitPath(path);
    let cur = root;
    segments.forEach((segment, i) => {
        if (i === segments.length - 1) {
            setOwn(cur, segment, value);
            return;
        }
        let next = getOwn(cur, segment);
        if (!isContainer(next)) {
            next = {};
            setOwn(cur, segment, next);
        }
        cur = next;
    });
}

export function removeByPath(root: any, path: string): boolean {
    const segments = splitPath(path);
    const last = segments.pop();
    if (last === undefined) return false;
    const parent = getBySegments(root, segments);
    if (getOwn(parent, last) === undefined) return false;
    if (Array.isArray(parent)) parent.splice(arrayIndex(last), 1);
    else Reflect.deleteProperty(parent, last);
    return true;
}

export type PathConflict =
    | { ok: true }
    | { ok: false; reason: "empty" | "exists" }
    | { ok: false; reason: "prefixIsValue"; at: string };

export function keyExistsOrConflicts(root: any, path: string): PathConflict {
    const segments = splitPath(path.trim());
    if (!segments.length) return {ok: false, reason: "empty"};
    if (getBySegments(root, segments) !== undefined) return {ok: false, reason: "exists"};

    let cur = root;
    for (const [i, segment] of segments.entries()) {
        if (Array.isArray(cur) ? arrayIndex(segment) !== cur.length : !isPlainObject(cur)) {
            return {ok: false, reason: "prefixIsValue", at: joinPath(segments.slice(0, i))};
        }
        cur = getOwn(cur, segment);
        if (cur === undefined) break;
    }
    return {ok: true};
}

/** Moves a value or a whole block; a rename inside one object keeps its place. */
export function renameByPath(root: any, from: string, to: string): PathConflict {
    const source = splitPath(from);
    const target = splitPath(to);
    const value = getBySegments(root, source);
    if (!source.length || !target.length || value === undefined) return {ok: false, reason: "empty"};

    const parentPath = source.slice(0, -1);
    const parent = getBySegments(root, parentPath);
    const sameParent = isPlainObject(parent) && joinPath(target.slice(0, -1)) === joinPath(parentPath);
    if (sameParent) {
        const oldKey = source[source.length - 1]!;
        const newKey = target[target.length - 1]!;
        if (oldKey === newKey) return {ok: true};
        if (Object.hasOwn(parent, newKey)) return {ok: false, reason: "exists"};
        const entries = Object.entries(parent);
        for (const [key] of entries) Reflect.deleteProperty(parent, key);
        for (const [key, item] of entries) setOwn(parent, key === oldKey ? newKey : key, item);
        return {ok: true};
    }

    // Checked on a copy, so a refused move leaves the document as it was.
    const probe = cloneDeep(root);
    removeByPath(probe, from);
    const conflict = keyExistsOrConflicts(probe, to);
    if (!conflict.ok) return conflict;
    removeByPath(root, from);
    setByPath(root, to, value);
    return {ok: true};
}

/** Paths of every value. An empty object or list counts: it is data too. */
export function collectLeafPaths(root: any, prefix = "", out: string[] = []) {
    if (isContainer(root)) {
        const entries = Object.entries(root);
        if (!entries.length && prefix) out.push(prefix);
        for (const [k, v] of entries) {
            const segment = encodeSegment(k);
            collectLeafPaths(v, prefix ? `${prefix}.${segment}` : segment, out);
        }
        return out;
    }
    if (prefix) out.push(prefix);
    return out;
}

export function sameJson(a: any, b: any): boolean {
    if (a === b) return true;
    if (!isContainer(a) || !isContainer(b)) return false;
    return JSON.stringify(a) === JSON.stringify(b);
}

const collator = new Intl.Collator(undefined, {numeric: true});

/** Alphabetical, with list.2 before list.10. */
export function sortPaths(paths: string[], order: "asc" | "desc"): string[] {
    paths.sort(collator.compare);
    return order === "desc" ? paths.reverse() : paths;
}

// ---- loading ----

const PATH_LIKE_KEY = /^[\p{L}\p{N}_$-]+(?:\.[\p{L}\p{N}_$-]+)+$/u;

/**
 * Translation files come flat ("common.save") or nested. A flat one is unfolded
 * so the two can be compared, but only when it really is one: a dot also occurs
 * in sentences, versions and domains, and unfolding those would break the keys.
 */
function isFlatTranslationFile(obj: any, other: any): obj is Record<string, any> {
    if (!isPlainObject(obj)) return false;
    const keys = Object.keys(obj);
    const dotted = keys.filter((key) => key.includes("."));
    if (!dotted.length || !dotted.every((key) => PATH_LIKE_KEY.test(key))) return false;
    if (Object.values(obj).some(isPlainObject)) return false;

    const known = new Set(keys);
    const groups = new Map<string, number>();
    for (const key of dotted) {
        const parts = key.split(".");
        // "a" and "a.b" together cannot both survive in a nested file.
        for (let i = 1; i < parts.length; i++) if (known.has(parts.slice(0, i).join("."))) return false;
        groups.set(parts[0]!, (groups.get(parts[0]!) ?? 0) + 1);
    }
    return [...groups].some(([group, count]) => count > 1 || isPlainObject(getOwn(other, group)));
}

export function buildTreeFromFlat(obj: Record<string, any>) {
    const root: any = {};
    for (const [key, value] of Object.entries(obj)) {
        setByPath(root, joinPath(key.split(".")), value);
    }
    return root;
}

/** `other` is the second file: its nesting shows how to read a flat one. */
export function normalizeLoadedJson(obj: any, other?: any): JsonValue {
    let cur: any = obj;

    // A document that was saved as a JSON string of JSON.
    for (let i = 0; i < 2 && typeof cur === "string"; i++) {
        if (!/^\s*[[{]/.test(cur)) break;
        const p = safeParseJson(cur);
        if (!p.ok) break;
        cur = p.value;
    }

    return isFlatTranslationFile(cur, other) ? buildTreeFromFlat(cur) : cur as JsonValue;
}

/**
 * Numbers the browser cannot hold exactly, such as 19-digit ids: they come back
 * rounded, so the visitor has to be told.
 */
export function findInexactNumbers(text: string, limit = 3): string[] {
    if (!/\d{16}/.test(text)) return [];
    const found = new Set<string>();
    for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
        if (token.startsWith("\"") || !/^-?\d{16,}$/.test(token)) continue;
        if (String(Number(token)) !== token) found.add(token);
        if (found.size >= limit) break;
    }
    return [...found];
}

export async function loadJsonFromFile(file: File) {
    const text = await file.text();
    const parsed = safeParseJson(text);
    if (!parsed.ok) throw new Error(parsed.error);
    return {text, obj: parsed.value};
}

export function sortJsonDeep(v: any, order: "asc" | "desc"): any {
    if (Array.isArray(v)) return v.map((x) => sortJsonDeep(x, order));
    if (!isPlainObject(v)) return v;

    const out: Record<string, any> = {};
    for (const k of sortPaths(Object.keys(v), order)) setOwn(out, k, sortJsonDeep(v[k], order));
    return out;
}

/** The part of a document that holds the given values; a list is kept whole. */
export function pickLeaves(root: any, keep: ReadonlySet<string>): any {
    const walk = (node: any, prefix: string): any => {
        if (Array.isArray(node) || !isPlainObject(node) || !Object.keys(node).length) {
            return collectLeafPaths(node, prefix).some((path) => keep.has(path)) ? node : undefined;
        }
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(node)) {
            const segment = encodeSegment(k);
            const child = walk(v, prefix ? `${prefix}.${segment}` : segment);
            if (child !== undefined) setOwn(out, k, child);
        }
        return Object.keys(out).length ? out : undefined;
    };
    return walk(root, "") ?? (Array.isArray(root) ? [] : {});
}
