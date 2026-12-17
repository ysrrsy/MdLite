// 整块替换成组件的内容（表格、公式块、Mermaid 图表）共用的逻辑：
// 光标不在块里时显示组件，光标进到块里就显示源码。
// 跨行的替换装饰只能由 StateField 提供，不能放在 ViewPlugin 里。

import { EditorState, Range, StateField, Transaction } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { sourceMode, toggleSourceMode } from "./sourceMode";
import { activeRanges, isFocusEffect, markFocused } from "./focus";

export interface BlockState {
  decos: DecorationSet;
  blocks: { from: number; to: number }[]; // 所有块的位置（包括光标在里面、正显示源码的）
}

/// 光标（或选区）是否在 from..to 这个块里面
export const cursorInside = (ranges: ReturnType<typeof activeRanges>, from: number, to: number) =>
  ranges.some((r) => (r.from > from && r.from < to) || (r.to > from && r.to < to) || (!r.empty && r.from <= from && r.to >= to));

/// find 找出所有块，每个块调用一次 add(from, to, 生成组件装饰的函数)
export function blockWidgetField(
  find: (state: EditorState, add: (from: number, to: number, deco: () => Decoration) => void) => void,
  extraUpdate?: (tr: Transaction) => boolean,
) {
  const compute = (state: EditorState): BlockState => {
    if (state.field(sourceMode)) return { decos: Decoration.none, blocks: [] };
    const out: Range<Decoration>[] = [];
    const blocks: BlockState["blocks"] = [];
    const ranges = activeRanges(state);
    find(state, (from, to, deco) => {
      blocks.push({ from, to });
      if (!cursorInside(ranges, from, to)) out.push(deco().range(from, to));
    });
    return { decos: Decoration.set(out, true), blocks };
  };
  return StateField.define<BlockState>({
    create: compute,
    update(value, tr) {
      if (
        tr.docChanged ||
        syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
        tr.startState.readOnly !== tr.state.readOnly ||
        tr.effects.some((e) => e.is(toggleSourceMode) || isFocusEffect(e)) ||
        extraUpdate?.(tr)
      )
        return compute(tr.state);
      if (tr.selection) {
        // 只是移动了光标：只有光标进出某个块时才需要重新生成
        const before = activeRanges(tr.startState);
        const after = activeRanges(tr.state);
        if (value.blocks.some((b) => cursorInside(before, b.from, b.to) !== cursorInside(after, b.from, b.to)))
          return compute(tr.state);
      }
      return value;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
  });
}

/// 点击块组件时把光标放进块里，显示源码以便编辑
export function revealOnClick(view: EditorView, dom: HTMLElement, offset: number) {
  dom.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    let pos: number;
    try {
      pos = view.posAtDOM(dom);
    } catch {
      return;
    }
    e.preventDefault();
    view.focus();
    view.dispatch({ selection: { anchor: Math.min(pos + offset, view.state.doc.length) }, effects: markFocused() });
  });
}
