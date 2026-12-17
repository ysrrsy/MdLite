// 选区的两处调整，让三击选段和 Obsidian 一样精确：
// - 三击只选中这一行的文字。CodeMirror 默认连行尾的换行一起选上，选区结束在下一行的行首，
//   看起来多选了一行，右键菜单的“段落设置”也会按下一行来判断。
// - 跨行选区的高亮不伸进左右页边。CodeMirror 画“整行”那几块时从 .cm-content 的边框算起，
//   不管它的内边距，而页边正是 .cm-content 的内边距（styles.css），所以自己画选区这一层，
//   把高亮夹在正文栏里；CodeMirror 自带的那层用 CSS 隐藏。

import { EditorSelection, SelectionRange } from "@codemirror/state";
import { EditorView, RectangleMarker, layer } from "@codemirror/view";

const tripleClickLine = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.button !== 0 || event.detail < 3) return null;
  const posAt = (e: MouseEvent) => view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
  let start = posAt(event);
  let startSel = view.state.selection;
  return {
    update(update) {
      if (update.docChanged) {
        start = update.changes.mapPos(start);
        startSel = startSel.map(update.changes);
      }
    },
    get(e, extend, multiple) {
      // 按显示的一行算（被组件替换、跨了几行的也是一行），三击后拖动按整行扩展
      const first = view.lineBlockAt(start);
      const cur = view.lineBlockAt(posAt(e));
      const from = Math.min(first.from, cur.from);
      const to = Math.max(first.to, cur.to);
      const range: SelectionRange = cur.from < first.from ? EditorSelection.range(to, from) : EditorSelection.range(from, to);
      if (extend) return startSel.replaceRange(startSel.main.extend(range.from, range.to));
      if (multiple) return startSel.addRange(range);
      return EditorSelection.create([range]);
    },
  };
});

const px = (v: string) => parseInt(v) || 0;

const selectionLayer = layer({
  above: false,
  class: "md-selectionLayer",
  markers(view) {
    const ranges = view.state.selection.ranges.filter((r) => !r.empty);
    if (!ranges.length) return [];
    // 和 CodeMirror 一样按第一行的内边距算左右边界，只是再加上 .cm-content 的内边距；坐标以滚动区域的左上角为准
    const content = view.contentDOM;
    const rect = content.getBoundingClientRect();
    const style = getComputedStyle(content);
    const line = content.querySelector(".cm-line:not(.cm-codeblock):not(.cm-quote):not(.cm-callout)");
    const lineStyle = line && getComputedStyle(line);
    const padLeft = lineStyle ? px(lineStyle.paddingLeft) : 2;
    const padRight = lineStyle ? px(lineStyle.paddingRight) : 2;
    const base = view.scrollDOM.getBoundingClientRect().left - view.scrollDOM.scrollLeft * view.scaleX;
    const min = rect.left + px(style.paddingLeft) + padLeft - base;
    const max = rect.right - px(style.paddingRight) - padRight - base;
    const out: RectangleMarker[] = [];
    for (const r of ranges)
      for (const m of RectangleMarker.forRange(view, "cm-selectionBackground", r)) {
        const left = Math.max(m.left, min);
        const right = Math.min(m.left + (m.width ?? 0), max);
        if (right > left) out.push(new RectangleMarker("cm-selectionBackground", left, m.top, right - left, m.height));
      }
    return out;
  },
  update: (update) => update.docChanged || update.selectionSet || update.viewportChanged,
});

export const selectionTweaks = [tripleClickLine, selectionLayer];
