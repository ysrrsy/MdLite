import { StateEffect, StateField } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

// 源码模式：关闭所有渲染，直接看/改原文（Ctrl+/ 切换）
export const toggleSourceMode = StateEffect.define<null>();

export const sourceMode = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(toggleSourceMode)) value = !value;
    return value;
  },
});

export function toggleSource(view: EditorView) {
  view.dispatch({ effects: toggleSourceMode.of(null) });
  return true;
}
