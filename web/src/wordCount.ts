// 右下角的字数统计：中日韩文字每个字算一个，英文和数字按词算。有选中内容时同时显示选中的字数。

import { Text } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힣豈-﫿]/g;
const WORD = /[A-Za-z0-9]+(?:[.,'’-][A-Za-z0-9]+)*/g; // 1,234.5、it's、e-mail 都算一个词

export function countWords(text: string): number {
  // 链接和图片只算显示的文字，HTML 标签不算
  const t = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, " ");
  const cjk = t.match(CJK)?.length ?? 0;
  const words = t.replace(CJK, " ").match(WORD)?.length ?? 0;
  return cjk + words;
}

const fmt = (n: number) => n.toLocaleString("zh-CN");

export const wordCount = ViewPlugin.fromClass(
  class {
    dom: HTMLElement;
    timer = 0;
    countedDoc: Text | null = null;
    total = 0;

    constructor(readonly view: EditorView) {
      this.dom = document.createElement("div");
      this.dom.className = "cm-wordcount";
      view.dom.appendChild(this.dom);
      this.render();
    }

    update(u: ViewUpdate) {
      if (!u.docChanged && !u.selectionSet) return;
      // 打字时不每个键都数一遍
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.render(), 250);
    }

    render() {
      const state = this.view.state;
      if (state.doc !== this.countedDoc) {
        this.total = countWords(state.doc.toString());
        this.countedDoc = state.doc;
      }
      const sel = state.selection.main;
      this.dom.textContent = sel.empty
        ? `${fmt(this.total)} 字`
        : `选中 ${fmt(countWords(state.sliceDoc(sel.from, sel.to)))} / ${fmt(this.total)} 字`;
    }

    destroy() {
      clearTimeout(this.timer);
      this.dom.remove();
    }
  },
);
