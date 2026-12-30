import {collectLeafPaths, getByPath, isPlainObject, safeParseJson, sortPaths, splitPath, type JsonValue} from "./json";
import {fixJsonText} from "./jsonFix";

export function toFlatText(root: any, order: "asc" | "desc", keep?: (path: string) => boolean) {
    const paths = collectLeafPaths(root);
    return sortPaths(keep ? paths.filter(keep) : paths, order)
        .map((path) => `${path} = ${JSON.stringify(getByPath(root, path))}`)
        .join("\n");
}

/** JSON when it reads as JSON, otherwise the text as typed. */
export function parseFlatValueSmart(raw: string) {
    const text = raw.trim();
    const parsed = safeParseJson(text);
    if (parsed.ok) return parsed.value;
    const fixed = text ? fixJsonText(text) : null;
    return fixed?.ok ? fixed.value : text;
}

/** Position of the "=" that ends the key; one inside a key is escaped. */
function separatorIndex(line: string): number {
    for (let i = 0; i < line.length; i++) {
        if (line[i] === "\\") i++;
        else if (line[i] === "=") return i;
    }
    return -1;
}

export function flatLineKey(line: string): string {
    const end = separatorIndex(line);
    if (end < 0) return "";
    const raw = line.slice(0, end).trimStart();
    let key = raw.trimEnd();
    // A space after an unpaired backslash belongs to the key.
    if (key.length < raw.length && /\\*$/.exec(key)![0].length % 2) key += raw[key.length];
    return /^".*[^\\]"$/.test(key) ? key.slice(1, -1) : key;
}

type Branch = Map<string, Branch | { value: any }>;

/** Lists and key order are not visible in flat lines, so they come from `reference`. */
function materialize(branch: Branch, reference: any): any {
    const child = (key: string) => {
        const node = branch.get(key)!;
        const own = reference != null && typeof reference === "object" && Object.hasOwn(reference, key)
            ? reference[key]
            : undefined;
        return node instanceof Map ? materialize(node, own) : node.value;
    };
    const keys = [...branch.keys()];
    const indexes = keys.map(Number);
    const allIndexes = keys.every((key, i) => String(indexes[i]) === key && Number.isInteger(indexes[i]) && indexes[i]! >= 0);
    const looksLikeList = keys.length > 0 && allIndexes && Math.max(...indexes) === keys.length - 1;
    if (Array.isArray(reference) ? allIndexes : !isPlainObject(reference) && looksLikeList) {
        return keys.sort((a, b) => Number(a) - Number(b)).map(child);
    }

    const out: Record<string, any> = {};
    const known = isPlainObject(reference) ? Object.keys(reference).filter((key) => branch.has(key)) : [];
    for (const key of new Set([...known, ...keys])) {
        Object.defineProperty(out, key, {value: child(key), writable: true, enumerable: true, configurable: true});
    }
    return out;
}

export function parseFlatTextToTree(text: string, reference?: unknown): { ok: true; value: JsonValue } | { ok: false; error: string } {
    const root: Branch = new Map();
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (!line.trim()) continue;

        const end = separatorIndex(line);
        if (end === -1) return {ok: false, error: `Line ${i + 1}: expected "="`};
        const segments = splitPath(flatLineKey(line));
        const last = segments.pop();
        if (last === undefined) return {ok: false, error: `Line ${i + 1}: empty key`};

        let branch = root;
        for (const segment of segments) {
            let next = branch.get(segment);
            if (next && !(next instanceof Map)) {
                // "a = 1" and "a.b = 2" cannot both be kept.
                return {ok: false, error: `Line ${i + 1}: "${segment}" already has a value`};
            }
            if (!next) branch.set(segment, next = new Map());
            branch = next as Branch;
        }
        if (branch.get(last) instanceof Map) return {ok: false, error: `Line ${i + 1}: "${last}" already has nested keys`};
        branch.set(last, {value: parseFlatValueSmart(line.slice(end + 1))});
    }

    return {ok: true, value: materialize(root, reference) as JsonValue};
}
