import {ref, shallowRef, reactive, computed, nextTick, watch, type Component, type ShallowUnwrapRef} from "vue";
import {useToolDraft} from "~/composables/services/useToolDraft";
import type {Truth} from "~/utils/mergeJson/pick";
import {
    safeParseJson,
    cloneDeep,
    collectLeafPaths,
    getByPath,
    setByPath,
    removeByPath,
    renameByPath,
    pickLeaves,
    sameJson,
    sortPaths,
    findInexactNumbers,
    type JsonValue,
    type PathConflict,
    sortJsonDeep,
    loadJsonFromFile,
    normalizeLoadedJson,
    keyExistsOrConflicts,
} from "~/utils/mergeJson/json";
import {makeDiffSet} from "~/utils/mergeJson/diff";
import {matchesInPane} from "~/utils/mergeJson/search";
import {buildAutoResultTree} from "~/utils/mergeJson/autoResult";
import {fixJsonText} from "~/utils/mergeJson/jsonFix";
import {parseFlatTextToTree, parseFlatValueSmart, toFlatText} from "~/utils/mergeJson/flat";
import RenameModal from "~/components/mergeJson/RenameModal.vue";
import DeleteBlockModal from "~/components/mergeJson/DeleteBlockModal.vue";
import {downloadBlob} from "~/utils/files";
import type {MergeJsonDecoration} from "~/types/mergeJson";

export type SortMode = "asc" | "desc";
export type ViewMode = "json" | "tree" | "flat";
export type Pane = "A" | "B" | "R";
export type Pick = "A" | "B" | "ADDED";
export type MergeJsonUi = ShallowUnwrapRef<ReturnType<typeof useMergeJsonState>>;

export function useMergeJsonState(options: {
    /** Warning for numbers the browser rounds; gets their list. */
    inexactNumbers: (numbers: string) => string;
}) {
    const viewMode = ref<ViewMode>("json");
    const minify = ref(false);
    const showAddKey = ref(false);

    const truth = ref<Truth>("A");
    const sortMode = ref<SortMode>("asc");

    const onlyDiff = ref(false);
    const query = ref("");

    const selectedKey = ref("");

    const errorA = ref<string | null>(null);
    const errorB = ref<string | null>(null);
    const errorR = ref<string | null>(null);

    const jsonA = shallowRef<JsonValue>({});
    const jsonB = shallowRef<JsonValue>({});

    const resultTextJson = ref<string>("{}");
    const resultObj = shallowRef<JsonValue>({});
    const isDirty = ref(false);

    const pickByKey = reactive<Partial<Record<string, Pick>>>({});
    const addedKeys = reactive(new Set<string>());

    type ModalState = {
        open: boolean;
        component: Component | null;
        props: Record<string, any>;
        onConfirm: (payload?: any) => void;
    };

    const modal = reactive<ModalState>({
        open: false,
        component: null,
        props: {},
        onConfirm: () => {
        },
    });

    function closeModal() {
        modal.open = false;
        modal.component = null;
        modal.props = {};
        modal.onConfirm = () => {
        };
    }

    const accept = ".json,application/json";

    function jsonStringify(v: any) {
        return minify.value ? JSON.stringify(v) : JSON.stringify(v, null, 2);
    }

    const autoResultTree = computed<JsonValue>(() =>
        buildAutoResultTree(jsonA.value, jsonB.value, truth.value)
    );

    // What is being typed in the flat view. The text is kept as typed: rebuilding
    // it from the parsed result would re-sort lines and re-quote half-typed
    // values under the cursor. `hidden` holds the lines the view does not show.
    const flatDraft = shallowRef<{text: string; hidden: string; base: JsonValue} | null>(null);
    const flatInvalid = ref(false);

    function dropFlatDraft() {
        flatDraft.value = null;
        flatInvalid.value = false;
    }

    /** Every change of the result except typing goes through here. */
    function commitResult(value: JsonValue, dirty = true) {
        dropFlatDraft();
        resultObj.value = value;
        resultTextJson.value = jsonStringify(value);
        errorR.value = null;
        isDirty.value = dirty;
    }

    function setResultFromAuto() {
        commitResult(cloneDeep(autoResultTree.value), false);
    }

    const diffSet = computed(() => makeDiffSet(jsonA.value, jsonB.value));

    const allLeafKeys = computed(() => sortPaths([...new Set([
        ...collectLeafPaths(jsonA.value),
        ...collectLeafPaths(jsonB.value),
        ...collectLeafPaths(resultObj.value),
    ])], sortMode.value));

    function match(pane: Pane, path: string) {
        return matchesInPane({
            aRoot: jsonA.value,
            bRoot: jsonB.value,
            rRoot: resultObj.value,
            pane,
            path,
            query: query.value
        });
    }

    function getMatches(pane: Pane) {
        const q = query.value.trim();
        if (!q) return [];

        return allLeafKeys.value.filter((k) =>
            matchesInPane({
                aRoot: jsonA.value,
                bRoot: jsonB.value,
                rRoot: resultObj.value,
                pane,
                path: k,
                query: q
            })
        );
    }

    const matchesA = computed(() => getMatches("A"));
    const matchesB = computed(() => getMatches("B"));
    const matchesR = computed(() => getMatches("R"));

    const matchesCount = computed(() => matchesR.value.length);

    const matchIndex = ref(0);
    function validateResult() {
        const raw = (resultTextJson.value || "").trim() || "{}";
        const p = safeParseJson(raw);
        if (!p.ok) {
            errorR.value = p.error;
            return false;
        }

        resultObj.value = p.value as JsonValue;
        errorR.value = null;
        return true;
    }

    watch(query, () => {
        matchIndex.value = 0;
    });

    function jumpToMatch(dir: 1 | -1) {
        const list = matchesR.value;
        if (!list.length) return;

        const n = list.length;
        matchIndex.value = (matchIndex.value + dir + n) % n;

        const k = list[matchIndex.value];
        if (k === undefined) return;
        selectedKey.value = k;
        revealKey.value = k;
    }

    function openRename() {
        const from = selectedKey.value?.trim();
        if (!from) return;

        modal.open = true;
        modal.component = RenameModal;
        modal.props = { from };

        modal.onConfirm = (payload?: any) => {
            const to = String(payload?.to ?? "").trim();
            if (!to) return;
            applyRename(from, to);
        };
    }

    function openDeleteBlock() {
        const p = selectedKey.value?.trim();
        if (!p) return;

        modal.open = true;
        modal.component = DeleteBlockModal;
        modal.props = { path: p };

        modal.onConfirm = () => {
            deleteBlock(p);
        };
    }

    const revealKey = ref<string | null>(null);

    watch(query, (v) => {
        const q = v.trim();
        if (!q) {
            revealKey.value = null;
            return;
        }
        const found = allLeafKeys.value.find((k) => match("R", k));
        if (found) {
            selectedKey.value = found;
            revealKey.value = found;
        }
    });

    const editedKeys = computed(() => new Set(allLeafKeys.value.filter((k) =>
        !sameJson(getByPath(resultObj.value, k), getByPath(autoResultTree.value, k)))));

    function patchResultValue(path: string, value: any) {
        const base = cloneDeep(resultObj.value);
        setByPath(base, path, cloneDeep(value));
        commitResult(base);
    }

    function useA() {
        if (!selectedKey.value) return;
        const v = getByPath(jsonA.value as any, selectedKey.value);
        if (v === undefined) return;
        pickByKey[selectedKey.value] = "A";
        patchResultValue(selectedKey.value, v);
    }

    function useB() {
        if (!selectedKey.value) return;
        const v = getByPath(jsonB.value as any, selectedKey.value);
        if (v === undefined) return;
        pickByKey[selectedKey.value] = "B";
        patchResultValue(selectedKey.value, v);
    }

    function resetSelected() {
        if (!selectedKey.value) return;
        const v = getByPath(autoResultTree.value as any, selectedKey.value);
        if (v === undefined) return;
        Reflect.deleteProperty(pickByKey, selectedKey.value);
        patchResultValue(selectedKey.value, v);
    }

    function takeAllFrom(which: Truth) {
        truth.value = which;
        for (const k of Object.keys(pickByKey)) Reflect.deleteProperty(pickByKey, k);
        addedKeys.clear();
        setResultFromAuto();
    }

    function onFixJson() {
        const r = fixJsonText(resultTextJson.value);
        if (r.ok) commitResult(r.value);
        else errorR.value = r.error;
    }

    function sortResultNow() {
        const p = safeParseJson(resultTextJson.value.trim() || "{}");
        if (p.ok) commitResult(sortJsonDeep(p.value, sortMode.value));
        else errorR.value = p.error;
    }

    const isShown = (path: string) => !onlyDiff.value || diffSet.value.has(path);

    function viewText(root: JsonValue) {
        if (viewMode.value === "flat") return toFlatText(root, sortMode.value, isShown);
        return jsonStringify(onlyDiff.value ? pickLeaves(root, diffSet.value) : root);
    }

    const viewTextA = computed(() => viewText(jsonA.value));
    const viewTextB = computed(() => viewText(jsonB.value));
    const resultTextFlat = computed(() =>
        flatDraft.value?.text ?? toFlatText(resultObj.value, sortMode.value, isShown));

    watch([viewMode, sortMode, onlyDiff], () => {
        if (flatInvalid.value) errorR.value = null;
        dropFlatDraft();
    }, {flush: "sync"});

    function onResultJsonChange(v: string) {
        dropFlatDraft();
        resultTextJson.value = v;
        isDirty.value = true;
        const parsed = safeParseJson(v.trim() || "{}");
        if (!parsed.ok) {
            errorR.value = parsed.error;
            return;
        }
        resultObj.value = parsed.value as JsonValue;
        errorR.value = null;
    }

    function onResultFlatChange(v: string) {
        // Taken once per editing session: later the half-typed keys are part of
        // the result and would be mistaken for hidden lines.
        const {hidden, base} = flatDraft.value ?? {
            hidden: toFlatText(resultObj.value, "asc", (path) => !isShown(path)),
            base: resultObj.value,
        };
        flatDraft.value = {text: v, hidden, base};
        isDirty.value = true;
        // The typed lines go first so an error names the line the visitor sees.
        const parsed = parseFlatTextToTree(hidden ? `${v}\n${hidden}` : v, base);
        flatInvalid.value = !parsed.ok;
        if (!parsed.ok) {
            errorR.value = parsed.error;
            return;
        }
        resultTextJson.value = jsonStringify(parsed.value);
        resultObj.value = parsed.value;
        errorR.value = null;
    }

    function onMinifyToggle(v: boolean) {
        minify.value = v;
        const p = safeParseJson(resultTextJson.value.trim() || "{}");
        if (p.ok) commitResult(p.value, isDirty.value);
    }

    function setSort(mode: SortMode) {
        sortMode.value = mode;
        sortResultNow();
    }

    function decoForPane(pane: Pane): MergeJsonDecoration[] {
        const out: MergeJsonDecoration[] = [];
        const keys = allLeafKeys.value;

        const q = query.value.trim();
        const found = new Set(q ? getMatches(pane) : []);

        for (const k of keys) {
            if (found.has(k)) out.push({ path: k, kind: "find" });

            if (addedKeys.has(k) || pickByKey[k] === "ADDED") {
                if (pane === "R") out.push({path: k, kind: "added"});
                continue;
            }

            const valueA = getByPath(jsonA.value, k);
            const valueB = getByPath(jsonB.value, k);
            const pick = pickByKey[k];

            // Resolved by hand, and not changed again since.
            if ((pick === "A" || pick === "B") && diffSet.value.has(k)
                && sameJson(getByPath(resultObj.value, k), pick === "A" ? valueA : valueB)) {
                out.push({path: k, kind: "conflict"});
                continue;
            }

            if (editedKeys.value.has(k)) {
                if (pane === "R") out.push({path: k, kind: "edited"});
                continue;
            }

            const hasA = valueA !== undefined;
            const hasB = valueB !== undefined;

            const onlyAKey = hasA && !hasB;
            const onlyBKey = hasB && !hasA;

            const picked = pickByKey[k] === "A" ? "A" : pickByKey[k] === "B" ? "B" : truth.value;

            if (picked === "A" && onlyAKey) {
                if (pane !== "B") out.push({path: k, kind: "new"});
            }
            if (picked === "B" && onlyBKey) {
                if (pane !== "A") out.push({path: k, kind: "new"});
            }
        }

        return out;
    }

    const decorationsA = computed(() => decoForPane("A"));
    const decorationsB = computed(() => decoForPane("B"));
    const decorationsR = computed(() => decoForPane("R"));

    function selectKey(k: string) {
        selectedKey.value = (k || "").trim();
    }

    function conflictMessage(conflict: Exclude<PathConflict, {ok: true}>, key: string) {
        if (conflict.reason === "exists") return `Key already exists: ${key}`;
        if (conflict.reason === "prefixIsValue") return `Cannot create "${key}": "${conflict.at}" is a value`;
        return "Invalid key";
    }

    function onAddKey(payload: { key: string; value: string }) {
        const key = payload.key.trim();
        if (!key) return;

        const conflict = keyExistsOrConflicts(resultObj.value, key);
        if (!conflict.ok) {
            errorR.value = conflictMessage(conflict, key);
            return;
        }

        addedKeys.add(key);
        pickByKey[key] = "ADDED";
        patchResultValue(key, payload.value.trim() ? parseFlatValueSmart(payload.value) : null);
        selectedKey.value = key;
    }

    /** Marks belong to a path, so they go when the path does. */
    function forgetMarks(path: string) {
        const gone = (key: string) => key === path || key.startsWith(`${path}.`);
        for (const key of Object.keys(pickByKey)) if (gone(key)) Reflect.deleteProperty(pickByKey, key);
        for (const key of [...addedKeys]) if (gone(key)) addedKeys.delete(key);
    }

    function applyRename(fromPrefix: string, toPrefix: string) {
        const from = fromPrefix.trim();
        const to = toPrefix.trim();
        const base = cloneDeep(resultObj.value);
        const result = renameByPath(base, from, to);
        if (!result.ok) {
            errorR.value = conflictMessage(result, to);
            return;
        }
        forgetMarks(from);
        commitResult(base);
        selectedKey.value = to;
    }

    function deleteBlock(path: string) {
        const base = cloneDeep(resultObj.value);
        if (!removeByPath(base, path.trim())) return;
        forgetMarks(path.trim());
        commitResult(base);
    }

    const canRename = computed(() => !!selectedKey.value);
    const canDeleteBlock = computed(() => !!selectedKey.value);

    // An unfinished flat line leaves the last valid JSON behind; do not offer it.
    const canDownload = computed(() =>
        !flatInvalid.value && safeParseJson(resultTextJson.value.trim() || "{}").ok);

    function download(opts: { filename: string }) {
        const blob = new Blob([resultTextJson.value.trim() || "{}"], {type: "application/json;charset=utf-8"});
        downloadBlob(blob, opts.filename || "merged.json");
    }

    const canFix = computed(() => (resultTextJson.value || "").trim().length > 0);

    function fixCurrent() {
        onFixJson();
    }

    // Files as loaded. How a flat file is read depends on the other one, so both
    // are looked at again whenever either changes.
    let rawA: JsonValue = {};
    let rawB: JsonValue = {};

    async function loadInto(side: Truth, files: File[]) {
        const error = side === "A" ? errorA : errorB;
        error.value = null;
        const file = files[0];
        if (!file) return;
        try {
            const {obj, text} = await loadJsonFromFile(file);
            if (side === "A") rawA = obj;
            else rawB = obj;
            jsonA.value = normalizeLoadedJson(rawA, rawB);
            jsonB.value = normalizeLoadedJson(rawB, rawA);
            const inexact = findInexactNumbers(text);
            if (inexact.length) error.value = options.inexactNumbers(inexact.join(", "));
        } catch (e: any) {
            error.value = e?.message || "Invalid file";
        }
    }

    const onFilesA = (files: File[]) => loadInto("A", files);
    const onFilesB = (files: File[]) => loadInto("B", files);

    watch([jsonA, jsonB], () => {
        for (const k of Object.keys(pickByKey)) Reflect.deleteProperty(pickByKey, k);
        addedKeys.clear();
    });
    watch([jsonA, jsonB, truth], () => setResultFromAuto(), {immediate: true});

    useToolDraft({
        storageKey: "services:merge-json:v1",
        scope: "session",
        maxChars: 2_000_000,
        capture: () => ({
            jsonA: jsonA.value,
            jsonB: jsonB.value,
            truth: truth.value,
            viewMode: viewMode.value,
            sortMode: sortMode.value,
            minify: minify.value,
            onlyDiff: onlyDiff.value,
            // Only a hand-edited result is worth keeping: the rest is recomputed.
            editedResult: isDirty.value ? resultTextJson.value : null,
            picks: {...pickByKey},
            added: [...addedKeys],
        }),
        restore: async (draft) => {
            jsonA.value = rawA = draft.jsonA ?? {};
            jsonB.value = rawB = draft.jsonB ?? {};
            if (draft.truth) truth.value = draft.truth;
            if (draft.viewMode) viewMode.value = draft.viewMode;
            if (draft.sortMode) sortMode.value = draft.sortMode;
            minify.value = Boolean(draft.minify);
            onlyDiff.value = Boolean(draft.onlyDiff);
            // The watcher above rebuilds the result from both inputs; the edited
            // text has to land after it.
            await nextTick();
            if (typeof draft.editedResult === "string") {
                resultTextJson.value = draft.editedResult;
                isDirty.value = true;
                validateResult();
            }
            Object.assign(pickByKey, draft.picks);
            for (const key of draft.added ?? []) addedKeys.add(key);
        },
    });

    return {
        viewMode,
        minify,
        showAddKey,
        truth,
        sortMode,
        onlyDiff,
        query,
        selectedKey,
        errorA,
        errorB,
        errorR,
        jsonA,
        jsonB,
        resultTextJson,
        resultObj,
        isDirty,
        pickByKey,
        addedKeys,
        editedKeys,
        autoResultTree,
        diffSet,
        allLeafKeys,
        viewTextA,
        viewTextB,
        resultTextFlat,
        decorationsA,
        decorationsB,
        decorationsR,
        revealKey,
        modal,
        closeModal,
        accept,
        selectKey,
        useA,
        useB,
        resetSelected,
        takeAllFrom,
        fixCurrent,
        canFix,
        setSort,
        onResultJsonChange,
        onResultFlatChange,
        onMinifyToggle,
        onAddKey,
        canRename,
        openRename,
        canDeleteBlock,
        openDeleteBlock,
        canDownload,
        download,
        onFilesA,
        onFilesB,
        match,
        matchesA,
        matchesB,
        matchesR,
        matchesCount,
        matchIndex,
        jumpToMatch,
        validateResult
    };
}
