// 数学公式：$行内公式$ 和 $$公式块$$，用 KaTeX 显示。
// KaTeX 打包成单独的文件，文档里第一次出现公式时才加载，平时打开文件不受影响。

import { EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { blockWidgetField, revealOnClick } from "./blockField";

type Katex = typeof import("katex").default;
let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;

export function loadKatex(): Promise<Katex> {
  return (loading ??= import("katex").then((m) => {
    // 字体和样式表随程序一起放在 katex/ 目录下
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "katex/katex.min.css";
    document.head.appendChild(link);
    return (katex = m.default);
  }));
}

function render(el: HTMLElement, tex: string, display: boolean) {
  // 公式写错时显示红色的出错位置，不抛异常；不允许 \href 等可能访问外部的命令
  katex!.render(tex, el, { displayMode: display, throwOnError: false, trust: false, strict: "ignore" });
}

export class MathWidget extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean) {
    super();
  }

  eq(o: MathWidget) {
    return o.tex === this.tex && o.display === this.display;
  }

  get estimatedHeight() {
    return this.display ? 60 : -1;
  }

  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? "div" : "span");
    el.className = this.display ? "cm-math cm-math-display" : "cm-math";
    if (katex) render(el, this.tex, this.display);
    else {
      // 第一次用到时先显示源码，KaTeX 加载完再换成公式（只改组件内部，不影响文档）
      el.textContent = this.display ? `$$${this.tex}$$` : `$${this.tex}$`;
      el.classList.add("cm-math-loading");
      loadKatex().then(() => {
        el.classList.remove("cm-math-loading");
        el.textContent = "";
        render(el, this.tex, this.display);
        view.requestMeasure();
      });
    }
    if (this.display) revealOnClick(view, el, 2);
    return el;
  }

  ignoreEvent() {
    return false;
  }
}

/// 一行里的 $行内公式$。规则和 Obsidian、Pandoc 一样：开头的 $ 后面不能是空格，
/// 结尾的 $ 前面不能是空格、后面不能紧跟数字，所以“$100 到 $200”这样的价格不会被当成公式。
export function findInlineMath(text: string): { from: number; to: number; tex: string }[] {
  const out: { from: number; to: number; tex: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch !== "$") continue;
    if (text[i + 1] === "$") {
      // $$ 是公式块的写法，跳过
      while (text[i + 1] === "$") i++;
      continue;
    }
    if (i + 1 >= text.length || /\s/.test(text[i + 1])) continue;
    let j = i + 1;
    while (j < text.length && text[j] !== "$") j += text[j] === "\\" ? 2 : 1;
    if (j >= text.length) break;
    if (/\s/.test(text[j - 1]) || /\d/.test(text[j + 1] ?? "") || text[j + 1] === "$") continue;
    out.push({ from: i, to: j + 1, tex: text.slice(i + 1, j) });
    i = j;
  }
  return out;
}

const CODE = new Set(["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "CommentBlock"]);

function inCode(state: EditorState, pos: number) {
  for (let n: any = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) if (CODE.has(n.name)) return true;
  return false;
}

/// 文档里的 $$公式块$$：以 $$ 开头的行，到以 $$ 结尾的行为止（也可以写在同一行）
export function findMathBlocks(state: EditorState): { from: number; to: number; tex: string }[] {
  const doc = state.doc;
  const out: { from: number; to: number; tex: string }[] = [];
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const t = line.text.trim();
    if (!t.startsWith("$$")) continue;
    if (inCode(state, line.from + line.text.indexOf("$$"))) continue;
    if (t.length >= 4 && t.endsWith("$$")) {
      out.push({ from: line.from, to: line.to, tex: t.slice(2, -2) });
      continue;
    }
    // 跨行：往下找结尾的 $$（最多找 500 行，找不到就不当成公式）
    for (let m = n + 1; m <= Math.min(doc.lines, n + 500); m++) {
      const end = doc.line(m).text.trim();
      if (!end.endsWith("$$")) continue;
      const body = [t.slice(2), ...Array.from({ length: m - n - 1 }, (_, k) => doc.line(n + 1 + k).text), end.slice(0, -2)];
      out.push({ from: line.from, to: doc.line(m).to, tex: body.join("\n").trim() });
      n = m;
      break;
    }
  }
  return out;
}

export const mathBlockField = blockWidgetField((state, add) => {
  if (!state.doc.sliceString(0, state.doc.length).includes("$$")) return;
  for (const b of findMathBlocks(state))
    add(b.from, b.to, () => Decoration.replace({ widget: new MathWidget(b.tex, true), block: true }));
});
