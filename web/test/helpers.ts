import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { editorExtensions } from "../src/setup";

// jsdom 没有实现 Range 的布局接口，CodeMirror 测量时会用到
function polyfillLayout() {
  const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON() {} } as DOMRect;
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => rect;
}

export function openEditor(text: string, opts: { readOnly?: boolean } = {}) {
  polyfillLayout();
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  return new EditorView({ parent, state: EditorState.create({ doc: text, extensions: editorExtensions(opts) }) });
}

export const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
