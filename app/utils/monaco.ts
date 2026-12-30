import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";

/**
 * Monaco's own worker lookup breaks in a Vite build: the worker script keeps
 * relative imports that do not resolve from a blob URL. The editor then fell back
 * to running validation and diffing on the main thread, freezing typing on slow
 * devices. Workers bundled by Vite are self-contained.
 */
export async function loadMonaco(): Promise<typeof import("monaco-editor")> {
  globalThis.MonacoEnvironment ??= {
    getWorker: (_moduleId: string, label: string) => {
      if (label === "json") return new JsonWorker();
      if (label === "html") return new HtmlWorker();
      return new EditorWorker();
    },
  };
  return import("monaco-editor");
}
