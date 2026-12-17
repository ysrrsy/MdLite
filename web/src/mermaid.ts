// ```mermaid 代码块显示成图表。Mermaid 很大，打包成单独的文件，文档里有图表时才加载。

import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { blockWidgetField, revealOnClick } from "./blockField";

type Mermaid = typeof import("mermaid").default;
let loading: Promise<Mermaid> | null = null;

function loadMermaid(): Promise<Mermaid> {
  return (loading ??= import("mermaid").then((m) => {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    // strict：不执行图表里的脚本和点击事件（文档可能来路不明）
    m.default.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
    return m.default;
  }));
}

// 同样的图表只画一次（组件重建时直接用画好的结果，不闪烁）
const rendered = new Map<string, { svg?: string; error?: string }>();
let seq = 0;

export class MermaidWidget extends WidgetType {
  constructor(readonly code: string) {
    super();
  }

  eq(o: MermaidWidget) {
    return o.code === this.code;
  }

  get estimatedHeight() {
    return 240;
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-mermaid";
    const show = (r: { svg?: string; error?: string }) => {
      if (r.svg) wrap.innerHTML = r.svg;
      else {
        wrap.classList.add("cm-mermaid-error");
        wrap.textContent = "图表语法有误：" + r.error;
      }
      view.requestMeasure();
    };
    const done = rendered.get(this.code);
    if (done) show(done);
    else {
      wrap.textContent = "正在绘制图表…";
      loadMermaid()
        .then((m) => m.render(`mdlite-mermaid-${++seq}`, this.code))
        .then(({ svg }) => ({ svg }), (e) => ({ error: String(e?.message ?? e).split("\n")[0] }))
        .then((r) => {
          rendered.set(this.code, r);
          show(r);
        });
    }
    revealOnClick(view, wrap, 4);
    return wrap;
  }

  ignoreEvent() {
    return false;
  }
}

const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

export const mermaidField = blockWidgetField((state, add) => {
  syntaxTree(state).iterate({
    enter(n) {
      if (n.name !== "FencedCode") return CONTAINERS.has(n.name);
      const info = n.node.getChild("CodeInfo");
      if (!info || state.sliceDoc(info.from, info.to).trim().toLowerCase() !== "mermaid") return false;
      const first = state.doc.lineAt(n.from);
      const last = state.doc.lineAt(Math.max(n.from, n.to - 1));
      if (last.number === first.number || /^\s*>/.test(first.text)) return false;
      // 没写结尾的 ``` 时代码块一直延伸到文末，最后一行也算内容
      const closed = /^\s*(`{3,}|~{3,})\s*$/.test(last.text);
      const endLine = closed ? last.number - 1 : last.number;
      const code = endLine > first.number ? state.sliceDoc(first.to + 1, state.doc.line(endLine).to) : "";
      add(first.from, last.to, () => Decoration.replace({ widget: new MermaidWidget(code), block: true }));
      return false;
    },
  });
});
