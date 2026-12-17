// 实时预览：光标所在的行/元素显示源码，其余部分显示渲染效果。
// 只加装饰，不改文档，所以不会改变原文格式。

import { Range, Text } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNodeRef } from "@lezer/common";
import { sourceMode, toggleSourceMode } from "./sourceMode";
import { CALLOUT_RE, CalloutTitleWidget, calloutKind } from "./callout";
import { resolveDocUrl, unwrapUrl } from "./bridge";
import { followLink } from "./links";
import { activeRanges } from "./focus";
import { MathWidget, findInlineMath } from "./math";

// ---------- 小组件 ----------

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-bullet";
    s.textContent = "•";
    return s;
  }
  ignoreEvent() {
    return false;
  }
}

class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-hr";
    return s;
  }
  ignoreEvent() {
    return false;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-task-box";
    box.checked = this.checked;
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      const pos = view.posAtDOM(box);
      const marker = view.state.sliceDoc(pos, pos + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      // 只改方括号里的那一个字符
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: this.checked ? " " : "x" }, userEvent: "input" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly rawSrc = "") {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt && o.rawSrc === this.rawSrc;
  }
  toDOM(view: EditorView) {
    // 外层 span 是组件的根节点，加载失败时只换掉它里面的内容。
    // 如果直接替换根节点，CodeMirror 会把占位文字当成用户输入读回文档，悄悄改掉原文。
    const wrap = document.createElement("span");
    wrap.className = "cm-image-wrap";
    const img = document.createElement("img");
    img.className = "cm-image";
    img.src = this.src;
    img.alt = this.alt;
    img.onload = () => view.requestMeasure();
    img.onerror = () => {
      const s = document.createElement("span");
      s.className = "cm-image-missing";
      s.textContent = `🖼 ${this.alt || this.rawSrc || this.src}`;
      if (this.rawSrc || this.src) s.title = this.rawSrc || this.src;
      img.replaceWith(s);
      view.requestMeasure();
    };
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

class CodeLangWidget extends WidgetType {
  constructor(readonly lang: string) {
    super();
  }
  eq(o: CodeLangWidget) {
    return o.lang === this.lang;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-code-lang";
    s.textContent = this.lang;
    return s;
  }
  ignoreEvent() {
    return false;
  }
}

const bullet = new BulletWidget();
const hr = new HrWidget();

const FRONTMATTER_RE = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const CODE_NODES = new Set(["InlineCode", "CodeText", "FencedCode", "CodeBlock", "CodeMark"]);

// YAML 头信息的结束位置。只和文档内容有关，每次移动光标都重新扫一遍没有必要
const frontmatterCache = new WeakMap<Text, number>();
export function frontmatterEnd(doc: Text): number {
  let end = frontmatterCache.get(doc);
  if (end === undefined) {
    const fm = FRONTMATTER_RE.exec(doc.sliceString(0, Math.min(doc.length, 20000)));
    end = fm ? fm[0].length : 0;
    frontmatterCache.set(doc, end);
  }
  return end;
}

// ---------- 生成装饰 ----------

function build(view: EditorView): DecorationSet {
  const state = view.state;
  if (state.field(sourceMode)) return Decoration.none;
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const ranges = activeRanges(state);

  const cursorLines = new Set<number>();
  for (const r of ranges) {
    const a = doc.lineAt(r.from).number;
    const b = doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) cursorLines.add(n);
  }
  const onLine = (pos: number) => cursorLines.has(doc.lineAt(pos).number);
  const touches = (f: number, t: number) => ranges.some((r) => r.from <= t && r.to >= f);
  const sameLine = (f: number, t: number) => doc.lineAt(f).number === doc.lineAt(t).number;

  const hide = (f: number, t: number) => {
    if (t > f && sameLine(f, t)) out.push(Decoration.replace({}).range(f, t));
  };
  const widget = (f: number, t: number, w: WidgetType) => {
    if (sameLine(f, t)) out.push(Decoration.replace({ widget: w }).range(f, t));
  };
  const mark = (f: number, t: number, cls: string, attributes?: Record<string, string>) => {
    if (t > f) out.push(Decoration.mark({ class: cls, attributes }).range(f, t));
  };
  const lineCls = (pos: number, cls: string) => out.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from));
  const spaceAfter = (pos: number) => (doc.sliceString(pos, pos + 1) === " " ? 1 : 0);

  const { from: vpFrom, to: vpTo } = view.viewport;

  // YAML 头信息
  const fmEnd = frontmatterEnd(doc);
  if (fmEnd) {
    for (let pos = vpFrom; pos < Math.min(fmEnd, vpTo + 1); ) {
      const line = doc.lineAt(pos);
      lineCls(line.from, "cm-frontmatter");
      pos = line.to + 1;
    }
  }

  const tree = syntaxTree(state);
  tree.iterate({
    from: vpFrom,
    to: vpTo,
    enter(n: SyntaxNodeRef) {
      if (n.from < fmEnd) return n.to <= fmEnd ? false : undefined;
      const name = n.name;

      const h = /^ATXHeading(\d)$/.exec(name);
      if (h) {
        lineCls(n.from, `cm-h cm-h${h[1]}`);
        if (!onLine(n.from)) {
          for (let c = n.node.firstChild; c; c = c.nextSibling) {
            if (c.name !== "HeaderMark") continue;
            if (c.from === n.from) hide(c.from, c.to + spaceAfter(c.to));
            else hide(c.from - 1 >= n.from && doc.sliceString(c.from - 1, c.from) === " " ? c.from - 1 : c.from, c.to);
          }
        }
        return;
      }

      switch (name) {
        case "SetextHeading1":
        case "SetextHeading2": {
          lineCls(n.from, `cm-h cm-h${name.endsWith("1") ? 1 : 2}`);
          const m = n.node.getChild("HeaderMark");
          if (m && !touches(n.from, n.to)) {
            lineCls(m.from, "cm-setext-mark");
            hide(m.from, m.to);
          }
          return;
        }
        case "Emphasis":
        case "StrongEmphasis":
        case "Strikethrough":
        case "InlineCode": {
          const cls = { Emphasis: "cm-em", StrongEmphasis: "cm-strong", Strikethrough: "cm-strike", InlineCode: "cm-inline-code" }[name]!;
          mark(n.from, n.to, cls);
          if (!touches(n.from, n.to)) {
            for (let c = n.node.firstChild; c; c = c.nextSibling)
              if (c.name === "EmphasisMark" || c.name === "StrikethroughMark" || c.name === "CodeMark") hide(c.from, c.to);
          }
          return name === "InlineCode" ? false : undefined;
        }
        case "Link": {
          const marks = n.node.getChildren("LinkMark");
          const urlNode = n.node.getChild("URL");
          const url = urlNode ? unwrapUrl(doc.sliceString(urlNode.from, urlNode.to)) : "";
          // 只有 [文字](地址) 和 [文字][引用] 才算链接；单独的 [文字]（包括 [[双链]] 内部）不处理
          if (!urlNode && !n.node.getChild("LinkLabel")) return;
          if (marks.length >= 2 && marks[0].from === n.from) {
            const textFrom = marks[0].to;
            const textTo = marks[1].from;
            mark(textFrom, textTo, "cm-link", url ? { "data-href": url, title: `${url}\nCtrl+单击打开` } : undefined);
            if (!touches(n.from, n.to)) {
              hide(n.from, textFrom);
              hide(textTo, n.to);
            }
          }
          return;
        }
        case "Image": {
          if (!touches(n.from, n.to)) {
            const urlNode = n.node.getChild("URL");
            const marks = n.node.getChildren("LinkMark");
            const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : "";
            if (urlNode) {
              const rawUrl = unwrapUrl(doc.sliceString(urlNode.from, urlNode.to));
              widget(n.from, n.to, new ImageWidget(resolveDocUrl(rawUrl), alt, rawUrl));
            }
          }
          return false;
        }
        case "Autolink": {
          const urlNode = n.node.getChild("URL");
          if (urlNode) {
            const url = doc.sliceString(urlNode.from, urlNode.to);
            mark(urlNode.from, urlNode.to, "cm-link", { "data-href": url, title: `${url}\nCtrl+单击打开` });
            if (!touches(n.from, n.to)) {
              hide(n.from, urlNode.from);
              hide(urlNode.to, n.to);
            }
          }
          return false;
        }
        case "URL": {
          const parent = n.node.parent?.name;
          if (parent !== "Link" && parent !== "Image" && parent !== "Autolink" && parent !== "LinkReference") {
            const url = doc.sliceString(n.from, n.to);
            mark(n.from, n.to, "cm-link", { "data-href": url, title: `${url}\nCtrl+单击打开` });
          }
          return;
        }
        case "Escape":
          if (!touches(n.from, n.to)) hide(n.from, n.from + 1);
          return;
        case "Blockquote":
          if (n.node.parent?.name !== "Blockquote") blockquote(n);
          return;
        case "HorizontalRule":
          lineCls(n.from, "cm-hr-line");
          if (!onLine(n.from)) widget(n.from, n.to, hr);
          return;
        case "ListMark": {
          const item = n.node.parent;
          const list = item?.parent?.name;
          if (onLine(n.from)) return;
          if (item?.getChild("Task")) hide(n.from, n.to + spaceAfter(n.to));
          else if (list === "BulletList") widget(n.from, n.to, bullet);
          return;
        }
        case "TaskMarker": {
          const checked = /x/i.test(doc.sliceString(n.from, n.to));
          if (!touches(n.from, n.to)) widget(n.from, n.to, new CheckboxWidget(checked));
          if (checked) mark(n.to, doc.lineAt(n.to).to, "cm-task-done");
          return;
        }
        case "FencedCode":
          codeBlock(n, true);
          return false;
        case "CodeBlock":
          codeBlock(n, false);
          return false;
        case "Table":
          // 表格被展开成源码时（光标在表格里），用等宽字体方便对齐
          for (let pos = n.from; pos <= n.to; ) {
            const line = doc.lineAt(pos);
            lineCls(line.from, "cm-table-src");
            pos = line.to + 1;
          }
          return false;
      }
    },
  });

  function blockquote(n: SyntaxNodeRef) {
    const first = doc.lineAt(n.from);
    const last = doc.lineAt(Math.max(n.from, n.to - 1));
    const inside = touches(n.from, n.to);
    const cm = CALLOUT_RE.exec(first.text);
    const base = cm ? `cm-callout cm-callout-${calloutKind(cm[2])}` : "cm-quote";
    for (let ln = first.number; ln <= last.number; ln++) {
      let cls = base;
      if (ln === first.number) cls += cm ? " cm-callout-first cm-callout-title" : " cm-quote-first";
      if (ln === last.number) cls += cm ? " cm-callout-last" : " cm-quote-last";
      lineCls(doc.line(ln).from, cls);
    }
    if (inside) return;
    if (cm) {
      // callout 首行的 "> [!type]" 整段换成图标（和类型名）
      const headEnd = first.from + cm[1].length + cm[2].length + 3 + cm[3].length;
      const end = Math.min(first.to, headEnd + (doc.sliceString(headEnd, headEnd + 1) === " " ? 1 : 0));
      widget(first.from, end, new CalloutTitleWidget(cm[2], cm[4].trim() === ""));
    }
    n.node.cursor().iterate((c) => {
      if (c.name !== "QuoteMark") return;
      if (cm && c.from <= first.to) return;
      hide(c.from, c.to + spaceAfter(c.to));
    });
  }

  function codeBlock(n: SyntaxNodeRef, fenced: boolean) {
    const first = doc.lineAt(n.from);
    const last = doc.lineAt(Math.max(n.from, n.to - 1));
    for (let ln = first.number; ln <= last.number; ln++) {
      let cls = "cm-codeblock";
      if (ln === first.number) cls += " cm-codeblock-begin";
      if (ln === last.number) cls += " cm-codeblock-end";
      lineCls(doc.line(ln).from, cls);
    }
    if (!fenced || touches(n.from, n.to)) return;
    const info = n.node.getChild("CodeInfo");
    const lang = info ? doc.sliceString(info.from, info.to) : "";
    widget(first.from, first.to, new CodeLangWidget(lang));
    if (last.number > first.number && /^\s*(`{3,}|~{3,})\s*$/.test(last.text)) hide(last.from, last.to);
  }

  // Obsidian 双链 [[...]] / 嵌入 ![[...]] 和高亮 ==...==（Lezer 不认识，按行扫描）
  const inCode = (pos: number) => {
    for (let node: any = tree.resolveInner(pos, 1); node; node = node.parent) if (CODE_NODES.has(node.name)) return true;
    return false;
  };
  for (let pos = vpFrom; pos <= vpTo; ) {
    const line = doc.lineAt(pos);
    pos = line.to + 1;
    if (line.from < fmEnd || line.text.length === 0) continue;
    if (line.text.includes("[[")) {
      for (const m of line.text.matchAll(/(!?)\[\[([^\[\]\n]+?)\]\]/g)) {
        const from = line.from + m.index!;
        const to = from + m[0].length;
        if (inCode(from)) continue;
        const embed = m[1] === "!";
        const inner = m[2];
        const bar = inner.indexOf("|");
        const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
        const alias = bar >= 0 ? inner.slice(bar + 1).trim() : "";
        const targetPath = target.split("#", 1)[0];
        const innerFrom = from + m[1].length + 2;
        if (touches(from, to)) {
          mark(from, to, "cm-wikilink-src");
        } else if (embed && IMAGE_EXT_RE.test(targetPath)) {
          const alt = alias && !/^\d+(?:x\d+)?$/i.test(alias) ? alias : target;
          widget(from, to, new ImageWidget(resolveDocUrl(target), alt, target));
        } else {
          const showFrom = bar >= 0 ? innerFrom + bar + 1 : innerFrom;
          hide(from, showFrom);
          mark(showFrom, to - 2, embed ? "cm-wikilink cm-embed" : "cm-wikilink", { title: target });
          hide(to - 2, to);
        }
      }
    }
    if (line.text.includes("==")) {
      for (const m of line.text.matchAll(/==([^=\n]+)==/g)) {
        const from = line.from + m.index!;
        const to = from + m[0].length;
        if (inCode(from)) continue;
        mark(from, to, "cm-highlight");
        if (!touches(from, to)) {
          hide(from, from + 2);
          hide(to - 2, to);
        }
      }
    }
    // $行内公式$（$$公式块$$ 由 math.ts 的 mathBlockField 处理）
    if (line.text.includes("$") && !line.text.trimStart().startsWith("$$")) {
      for (const m of findInlineMath(line.text)) {
        const from = line.from + m.from;
        const to = line.from + m.to;
        if (inCode(from)) continue;
        if (touches(from, to)) mark(from, to, "cm-math-src");
        else widget(from, to, new MathWidget(m.tex, false));
      }
    }
  }

  return Decoration.set(out, true);
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        u.focusChanged ||
        syntaxTree(u.state) !== syntaxTree(u.startState) ||
        u.transactions.some((t) => t.effects.some((e) => e.is(toggleSourceMode)))
      )
        this.decorations = build(u.view);
    }
  },
  {
    decorations: (v) => v.decorations,
    eventHandlers: {
      mousedown(e, view) {
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-href]");
        if (el && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          followLink(view, el.dataset.href!);
          return true;
        }
        return false;
      },
    },
  },
);
