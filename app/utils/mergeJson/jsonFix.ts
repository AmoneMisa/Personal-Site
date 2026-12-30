import {safeParseJson} from "./json";

const DOUBLE = "“”„‟";
const SINGLE = "'‘’‚‛";

/**
 * Turns typographic and single quotes that delimit a string into plain double
 * ones. Text inside a string is left alone: “Hello” there is content.
 */
function normalizeDelimiters(raw: string): string {
    let out = "";
    let i = 0;
    while (i < raw.length) {
        const char = raw[i]!;
        if (char === "\"") {
            const start = i++;
            while (i < raw.length && raw[i] !== "\"") i += raw[i] === "\\" ? 2 : 1;
            out += raw.slice(start, ++i);
            continue;
        }
        const closers = DOUBLE.includes(char) ? `${DOUBLE}"` : SINGLE.includes(char) ? SINGLE : "";
        if (!closers) {
            out += char === "\u00A0" ? " " : char;
            i++;
            continue;
        }
        let inner = "";
        for (i++; i < raw.length; i++) {
            const current = raw[i]!;
            if (current === "\\" && i + 1 < raw.length) {
                const next = raw[++i]!;
                inner += next === "'" ? next : current + next;
                continue;
            }
            // An apostrophe inside a word is not the end of the string.
            if (closers.includes(current) && /^\s*(?:[,:}\]]|$)/.test(raw.slice(i + 1, i + 200))) break;
            inner += current === "\"" ? "\\\"" : current;
        }
        i++;
        out += `"${inner}"`;
    }
    return out;
}

export function fixJsonText(raw: string) {
    const asIs = safeParseJson(raw.trim() || "{}");
    if (asIs.ok) return {ok: true as const, value: asIs.value};
    const fixed = safeParseJson(normalizeDelimiters(raw).trim());
    return fixed.ok
        ? {ok: true as const, value: fixed.value}
        : {ok: false as const, error: fixed.error};
}
