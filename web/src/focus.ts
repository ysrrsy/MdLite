import { StateEffect, StateField, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { searchPanelOpen } from "@codemirror/search";

// 编辑器没有焦点时（刚打开、在表格格子里编辑、切到别的窗口）全部按渲染效果显示，
// 不让光标所在行露出源码。
const setFocus = StateEffect.define<boolean>();

export const editorFocused = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFocus)) value = e.value;
    return value;
  },
});

export const focusTracking = [
  editorFocused,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing)),
];

// 程序主动把焦点交给编辑器时（如表格里按 Esc），不等浏览器的 focus 事件，直接标记为有焦点
export const markFocused = () => setFocus.of(true);

export function isFocusEffect(e: StateEffect<unknown>) {
  return e.is(setFocus);
}

// 参与“光标在哪里就显示源码”判断的选区；没焦点时视为没有光标。
// 例外：焦点在查找框里时，当前命中处也要显示源码，否则表格里、链接地址里的命中看不见。
export function activeRanges(state: EditorState): readonly { from: number; to: number; empty: boolean }[] {
  if (state.field(editorFocused)) return state.selection.ranges;
  if (searchPanelOpen(state)) return [state.selection.main];
  return [];
}
