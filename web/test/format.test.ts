import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState, TransactionSpec } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { history, undo } from "@codemirror/commands";
import {
  BlockKind,
  InlineKind,
  blockState,
  clearFormat,
  inlineActive,
  insertBlock,
  insertLink,
  parseLine,
  setBlock,
  toggleInline,
  toggleQuote,
  toggleTask,
} from "../src/format";

// 用 ‸ 表示光标，⟨…⟩ 表示选区
function make(src: string) {
  const ranges: ReturnType<typeof EditorSelection.cursor>[] = [];
  let doc = "";
  let anchor = 0;
  for (const ch of src) {
    if (ch === "‸") ranges.push(EditorSelection.cursor(doc.length));
    else if (ch === "⟨") anchor = doc.length;
    else if (ch === "⟩") ranges.push(EditorSelection.range(anchor, doc.length));
    else doc += ch;
  }
  return EditorState.create({
    doc,
    selection: ranges.length ? EditorSelection.create(ranges) : undefined,
    extensions: [markdown({ base: markdownLanguage }), EditorState.allowMultipleSelections.of(true), history()],
  });
}

function show(state: EditorState) {
  const marks: [number, string][] = [];
  for (const r of state.selection.ranges) {
    if (r.empty) marks.push([r.from, "‸"]);
    else marks.push([r.from, "⟨"], [r.to, "⟩"]);
  }
  let s = state.doc.toString();
  for (const [pos, m] of marks.sort((a, b) => b[0] - a[0])) s = s.slice(0, pos) + m + s.slice(pos);
  return s;
}

const run = (src: string, f: (s: EditorState) => TransactionSpec) => {
  const s = make(src);
  return show(s.update(f(s)).state);
};
const inline = (src: string, kind: InlineKind) => run(src, (s) => toggleInline(s, kind));
const block = (src: string, kind: BlockKind) => run(src, (s) => setBlock(s, kind));

describe("行内格式", () => {
  it("加粗选中的文字，再执行一次取消", () => {
    expect(inline("a ⟨bold⟩ c", "bold")).toBe("a **⟨bold⟩** c");
    expect(inline("a **⟨bold⟩** c", "bold")).toBe("a ⟨bold⟩ c");
    expect(inline("a ⟨**bold**⟩ c", "bold")).toBe("a ⟨bold⟩ c");
  });

  it("首尾的空格留在标记外面", () => {
    expect(inline("a⟨ bold ⟩c", "bold")).toBe("a⟨ **bold** ⟩c");
  });

  it("光标在格式里：去掉这层格式", () => {
    expect(inline("x **bo‸ld** y", "bold")).toBe("x bo‸ld y");
    expect(inline("x `co‸de` y", "code")).toBe("x co‸de y");
  });

  it("光标不在格式里：插入一对标记；再执行一次去掉", () => {
    expect(inline("a‸b", "bold")).toBe("a**‸**b");
    expect(inline("a**‸**b", "bold")).toBe("a‸b");
  });

  it("斜体和加粗分得清", () => {
    expect(inline("**⟨x⟩**", "italic")).toBe("***⟨x⟩***");
    expect(inline("***⟨x⟩***", "italic")).toBe("**⟨x⟩**");
    expect(inline("*⟨x⟩*", "bold")).toBe("***⟨x⟩***");
  });

  it("删除线、高亮、行内代码、行内公式", () => {
    expect(inline("⟨x⟩", "strike")).toBe("~~⟨x⟩~~");
    expect(inline("~~⟨x⟩~~", "strike")).toBe("⟨x⟩");
    expect(inline("⟨x⟩", "highlight")).toBe("==⟨x⟩==");
    expect(inline("==⟨x⟩==", "highlight")).toBe("⟨x⟩");
    expect(inline("⟨x⟩", "code")).toBe("`⟨x⟩`");
    expect(inline("⟨E=mc^2⟩", "math")).toBe("$⟨E=mc^2⟩$");
    expect(inline("$⟨E=mc^2⟩$", "math")).toBe("⟨E=mc^2⟩");
  });

  it("跨多行时逐行包，跳过列表标记和空行", () => {
    expect(inline("- ⟨one\n\n- two⟩", "bold")).toBe("- **⟨one**\n\n- **two⟩**");
    expect(inline("⟨## 标题⟩", "bold")).toBe("⟨## **标题⟩**");
    expect(inline("⟨## **标题⟩**", "bold")).toBe("⟨## 标题⟩");
  });

  it("菜单里的打勾状态", () => {
    expect(inlineActive(make("**a‸b**"), "bold")).toBe(true);
    expect(inlineActive(make("**ab**‸"), "bold")).toBe(false);
    expect(inlineActive(make("==⟨ab⟩=="), "highlight")).toBe(true);
    expect(inlineActive(make("a‸b"), "italic")).toBe(false);
  });

  it("清除格式：去掉所有行内标记，文字保留", () => {
    expect(run("⟨**a** *b* ~~c~~ ==d== `e`⟩", clearFormat)).toBe("⟨a b c d e⟩");
    expect(run("**a‸b** *c*", clearFormat)).toBe("a‸b *c*");
    expect(run("```\n**‸x**\n```", clearFormat)).toBe("```\n**‸x**\n```");
  });
});

describe("段落设置", () => {
  it("标题：设成指定级别，再执行一次变回正文", () => {
    expect(block("foo‸", "h2")).toBe("## foo‸");
    expect(block("## foo‸", "h2")).toBe("foo‸");
    expect(block("## foo‸", "h3")).toBe("### foo‸");
    expect(block("- item‸", "h1")).toBe("# item‸");
    expect(block("‸", "h1")).toBe("# ‸");
  });

  it("列表：多行一起设，空行跳过；有序列表依次编号", () => {
    expect(block("⟨a\n\nb⟩", "bullet")).toBe("- ⟨a\n\n- b⟩");
    expect(block("⟨a\nb\nc⟩", "ordered")).toBe("1. ⟨a\n2. b\n3. c⟩");
    expect(block("1. ⟨a\n2. b\n3. c⟩", "ordered")).toBe("⟨a\nb\nc⟩");
    expect(block("- ⟨a\n- b⟩", "ordered")).toBe("1. ⟨a\n2. b⟩");
    expect(block("a‸", "task")).toBe("- [ ] a‸");
    expect(block("## a‸", "bullet")).toBe("- a‸");
  });

  it("正文：去掉标题和列表标记", () => {
    expect(block("- [x] a‸", "body")).toBe("a‸");
    expect(block("### a‸", "body")).toBe("a‸");
  });

  it("引用前缀和缩进保留", () => {
    expect(block("> - a‸", "ordered")).toBe("> 1. a‸");
    expect(block("> foo‸", "h2")).toBe("> ## foo‸");
    expect(block("  - a‸", "task")).toBe("  - [ ] a‸");
  });

  it("引用：加上和去掉一层，中间的空行也加", () => {
    expect(run("⟨a\n\nb⟩", toggleQuote)).toBe("> ⟨a\n>\n> b⟩");
    expect(run("> ⟨a\n>\n> b⟩", toggleQuote)).toBe("⟨a\n\nb⟩");
    expect(run("> > a‸", toggleQuote)).toBe("> a‸");
  });

  it("选区结束在下一行行首时，不算那一行", () => {
    expect(block("⟨a\n⟩b", "bullet")).toBe("- ⟨a\n⟩b");
  });

  it("菜单里的打勾状态：看选中的各行，和命令作用的行一致", () => {
    expect(blockState(make("## ⟨标题\n⟩\n正文"))).toEqual({ kind: "h2", quote: false });
    expect(blockState(make("⟨正文\n⟩- 列表"))).toEqual({ kind: "body", quote: false });
    expect(blockState(make("- ⟨a\n\n- b⟩"))).toEqual({ kind: "bullet", quote: false });
    expect(blockState(make("# ⟨a\n- b⟩")).kind).toBe(null);
    expect(blockState(make("> ⟨a\n>\n> b⟩")).quote).toBe(true);
    expect(blockState(make("> ⟨a\n⟩b")).quote).toBe(true);
    expect(blockState(make("> ⟨a\nb⟩")).quote).toBe(false);
  });

  it("解析行首", () => {
    expect(parseLine("> - [x] ## t")).toMatchObject({ quote: 2, list: "task", checked: true, heading: 2, headTo: 11 });
    expect(parseLine("---").list).toBe("");
    expect(parseLine("**b**").list).toBe("");
    expect(parseLine("3.14 是圆周率").list).toBe("");
  });
});

describe("Ctrl+Enter 切换任务框", () => {
  const task = (src: string) => run(src, toggleTask);
  it("和 Obsidian 一样循环", () => {
    expect(task("a‸")).toBe("- [ ] a‸");
    expect(task("- a‸")).toBe("- [ ] a‸");
    expect(task("- [ ] a‸")).toBe("- [x] a‸");
    expect(task("- [x] a‸")).toBe("- [ ] a‸");
    expect(task("1. a‸")).toBe("1. [ ] a‸");
    expect(task("‸")).toBe("- [ ] ‸");
  });

  it("多行时逐行切换，空行跳过", () => {
    expect(task("⟨- [ ] a\n\n- [x] b⟩")).toBe("⟨- [x] a\n\n- [ ] b⟩");
  });
});

describe("插入", () => {
  it("链接", () => {
    expect(run("see ⟨docs⟩", insertLink)).toBe("see [docs](‸)");
    expect(run("⟨https://x.com⟩", insertLink)).toBe("[‸](https://x.com)");
    expect(run("a‸", insertLink)).toBe("a[‸]()");
  });

  it("表格插在当前行后面，前后补空行", () => {
    expect(run("ab‸c\nnext", (s) => insertBlock(s, "table"))).toBe(
      "abc\n\n| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |‸\n\nnext",
    );
  });

  it("分隔线前一定有空行，不会把上一行变成标题", () => {
    expect(run("para‸", (s) => insertBlock(s, "hr"))).toBe("para\n\n---‸");
    expect(run("para\n‸", (s) => insertBlock(s, "hr"))).toBe("para\n\n---‸");
  });

  it("代码块、公式块、提示块把选中的行包进去", () => {
    expect(run("⟨x = 1\ny = 2⟩", (s) => insertBlock(s, "code"))).toBe("```‸\nx = 1\ny = 2\n```");
    expect(run("‸", (s) => insertBlock(s, "code"))).toBe("```\n‸\n```");
    expect(run("⟨a+b⟩", (s) => insertBlock(s, "math"))).toBe("$$\na+b\n$$‸");
    expect(run("⟨a\n\nb⟩", (s) => insertBlock(s, "callout", "warning"))).toBe("> [!warning]\n> a\n>\n> b‸");
    expect(run("‸", (s) => insertBlock(s, "callout"))).toBe("> [!note]\n> ‸");
  });
});

describe("撤销", () => {
  it("每个命令单独算一步撤销", () => {
    let s = make("⟨a⟩");
    s = s.update(toggleInline(s, "bold")).state;
    s = s.update(setBlock(s, "h1")).state;
    expect(s.doc.toString()).toBe("# **a**");
    const dispatch = (tr: { state: EditorState }) => (s = tr.state);
    undo({ state: s, dispatch });
    expect(s.doc.toString()).toBe("**a**");
    undo({ state: s, dispatch });
    expect(s.doc.toString()).toBe("a");
  });
});
