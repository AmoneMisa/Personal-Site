<script setup lang="ts">
import type {editor as E} from "monaco-editor";
import {loadMonaco} from "~/utils/monaco";
import {findNodeAtOffset, getNodePath, parseTree} from "jsonc-parser";
import {buildJsonIndex} from "~/utils/mergeJson/monacoIndex";
import {flatLineKey} from "~/utils/mergeJson/flat";
import {joinPath} from "~/utils/mergeJson/json";
import type {MergeJsonDecoration, MergeJsonDecorationKind, MergeJsonEditorMode} from "~/types/mergeJson";

type Props = {
  modelValue?: string;
  text?: string;
  mode: MergeJsonEditorMode;
  selectedKey?: string;
  decorations?: MergeJsonDecoration[];
  revealPath?: string | null;
  readonly?: boolean;
};

const props = withDefaults(defineProps<Props>(), {
  modelValue: undefined,
  text: "",
  selectedKey: "",
  readonly: true,
  decorations: () => [],
  revealPath: null
});
let index = buildIndex(currentText());

function buildIndex(text: string) {
  return buildJsonIndex(props.mode === "json" ? text || "{}" : "{}");
}

function classFor(k: MergeJsonDecorationKind) {
  if (k === "new") return "jm__hl_new";
  if (k === "conflict") return "jm__hl_conflict";
  if (k === "added") return "jm__hl_added";
  if (k === "edited") return "jm__hl_edited";
  return "jm__findRing";
}

function rgForPath(path: string) {
  if (!editor || !monaco) return null;

  if (props.mode === "flat") return getFlatRangeByPath(path);

  const m = editor.getModel();
  if (!m) return null;

  const r = index.leaf.get(path) ?? index.node.get(path);
  if (!r) return null;

  const a = m.getPositionAt(r.start);
  const b = m.getPositionAt(r.end);
  return new monaco.Range(a.lineNumber, 1, b.lineNumber, 1);
}

function applyDecorations() {
  if (!editor || !monaco) return;
  ensureDecs();

  const list = (props.decorations ?? [])
      .map((d) => {
        const range = rgForPath(d.path);
        if (!range) return null;
        return { range, options: { isWholeLine: true, className: classFor(d.kind) } };
      })
      .filter(Boolean) as any[];

  decMarks!.set(list);
}

watch(() => props.decorations, applyDecorations);

watch(() => props.revealPath, (p) => {
  if (!p || !editor) return;
  const r = rgForPath(p);
  if (r) editor.revealRangeInCenter(r);
});
const emit = defineEmits<{
  "update:modelValue": [value: string];
  select: [key: string];
  ready: [api: { openFind: () => void; revealKey: (key: string) => void }];
  nav: [direction: 1 | -1];
}>();

const el = ref<HTMLDivElement | null>(null);

let monaco: typeof import("monaco-editor") | null = null;
let editor: E.IStandaloneCodeEditor | null = null;

let isProgrammatic = false;

let decSel: E.IEditorDecorationsCollection | null = null;
let decMarks: E.IEditorDecorationsCollection | null = null;

function ensureDecs() {
  if (!editor) return;
  if (!decSel) decSel = editor.createDecorationsCollection();
  if (!decMarks) decMarks = editor.createDecorationsCollection();
}

function model() {
  return editor?.getModel() ?? null;
}

function currentText(): string {
  return props.modelValue ?? props.text ?? "";
}

function getFlatRangeByPath(path: string) {
  const m = model();
  if (!m || !monaco) return null;
  // Whole keys only: "title" must not light up "page.title".
  const line = m.getLinesContent().findIndex((text) => flatLineKey(text) === path) + 1;
  return line ? new monaco.Range(line, 1, line, 1) : null;
}

function getJsonPathAtOffset(offset: number): string | null {
  const m = model();
  const tree = m && parseTree(m.getValue());
  const node = tree && findNodeAtOffset(tree, offset, true);
  return node ? joinPath(getNodePath(node)) || null : null;
}

function applySelected(reveal = true) {
  if (!editor || !monaco) return;
  ensureDecs();

  const key = props.selectedKey?.trim();
  if (!key) {
    decSel!.clear();
    return;
  }

  const rg = rgForPath(key);
  if (!rg) {
    decSel!.clear();
    return;
  }

  decSel!.set([
    {
      range: rg,
      options: { isWholeLine: true, className: "jm__hlLine" },
    },
  ]);

  if (reveal) editor.revealRangeInCenterIfOutsideViewport(rg);
}

onMounted(async () => {
  if (!el.value) return;

  monaco = await loadMonaco();
  // The page may have been left while the editor was downloading.
  if (!el.value) return;

  editor = monaco.editor.create(el.value, {
    value: currentText(),
    language: props.mode === "json" ? "json" : "plaintext",
    readOnly: props.readonly,
    minimap: {enabled: false},
    scrollBeyondLastLine: false,
    automaticLayout: true,
    wordWrap: "on",
    folding: true,
    renderLineHighlight: "none",
    fontSize: 12,
    lineNumbersMinChars: 3,
    padding: {top: 10, bottom: 10},
  });

  editor.onDidChangeModelContent((e) => {
    if (!editor || props.readonly) return;
    if (e.isFlush || isProgrammatic) return;
    emit("update:modelValue", editor.getValue());
  });

  editor.onMouseDown((e) => {
    if (!editor) return;
    const pos = e.target.position;
    if (!pos) return;

    const m = model();
    if (!m) return;

    if (props.mode === "flat") {
      const line = m.getLineContent(pos.lineNumber);
      const key = flatLineKey(line);
      if (key) emit("select", key);
      return;
    }

    const offset = m.getOffsetAt(pos);
    const path = getJsonPathAtOffset(offset);
    if (path) emit("select", path);
  });

  emit("ready", {
    openFind: () => { void editor?.getAction("actions.find")?.run(); },
    revealKey: (key: string) => emit("select", key),
  });
  // Enter walks through the search matches, but only where nothing can be typed:
  // in the result it has to start a new line.
  editor.onKeyDown((e) => {
    if (!props.readonly || e.keyCode !== monaco?.KeyCode.Enter) return;
    e.preventDefault();
    e.stopPropagation();
    emit("nav", e.shiftKey ? -1 : 1);
  });
  applySelected();
  applyDecorations();
});

watch(
    () => props.readonly,
    (ro) => editor?.updateOptions({readOnly: ro})
);

watch(
    () => props.mode,
    (mode) => {
      const m = model();
      if (m) monaco?.editor.setModelLanguage(m, mode === "json" ? "json" : "plaintext");
    },
    {flush: "sync"}
);

watch(
    () => currentText(),
    (v) => {
      index = buildIndex(v);
      if (!editor) return;
      const typed = editor.getValue() === v;
      if (!typed) {
        isProgrammatic = true;
        editor.setValue(v);
        isProgrammatic = false;
      }
      applyDecorations();
      // Scrolling to the selected key would pull the text away while typing.
      applySelected(!typed);
    }
);

watch(
    () => [props.selectedKey, props.mode],
    () => applySelected()
);

onBeforeUnmount(() => {
  editor?.dispose();
  editor = null;
  monaco = null;
  decSel?.clear();
  decMarks?.clear();
  decSel = null;
  decMarks = null;
});
</script>

<template>
  <div class="jm" ref="el"/>
</template>

<style scoped>
.jm {
  width: 100%;
  height: 100%;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--line);
  background: rgba(0, 0, 0, 0.12);
}
</style>
