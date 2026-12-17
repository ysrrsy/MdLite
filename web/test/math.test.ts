// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { LanguageDescription } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { findInlineMath, findMathBlocks, loadKatex, mathBlockField } from "../src/math";
import { mermaidField } from "../src/mermaid";
import { codeLanguages } from "../src/setup";
import { sourceMode } from "../src/sourceMode";
import { focusTracking } from "../src/focus";
import { openEditor, tick } from "./helpers";

const texOf = (s: string) => findInlineMath(s).map((m) => m.tex);

describe("行内公式", () => {
  it("$...$ 是公式", () => {
    expect(texOf("半径 $r$，面积 $S_1$。")).toEqual(["r", "S_1"]);
    expect(findInlineMath("a $x^2$ b")).toEqual([{ from: 2, to: 7, tex: "x^2" }]);
  });

  it("价格不会被当成公式", () => {
    expect(texOf("从 $100 涨到 $120")).toEqual([]);
    expect(texOf("价格 $5 到 $10")).toEqual([]);
    expect(texOf("$ x$")).toEqual([]); // 开头的 $ 后面是空格
    expect(texOf("$x $")).toEqual([]); // 结尾的 $ 前面是空格
  });

  it("转义的 \\$ 和公式块写法不算", () => {
    expect(texOf("售价 \\$5，成本 \\$3")).toEqual([]);
    expect(texOf("$$x$$")).toEqual([]);
    expect(texOf("$a\\$b$")).toEqual(["a\\$b"]);
  });
});

const md = (doc: string) => EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), sourceMode, focusTracking] });

describe("公式块", () => {
  it("单行和多行", () => {
    const state = md("前文\n\n$$E=mc^2$$\n\n$$\n\\frac{a}{b}\n+ c\n$$\n后文");
    expect(findMathBlocks(state).map((b) => b.tex)).toEqual(["E=mc^2", "\\frac{a}{b}\n+ c"]);
  });

  it("代码块里的、没有结尾的不算", () => {
    expect(findMathBlocks(md("```\n$$x$$\n```\n"))).toEqual([]);
    expect(findMathBlocks(md("$$\n没有结尾"))).toEqual([]);
  });

  it("光标不在块里时显示成组件", () => {
    const state = EditorState.create({ doc: "$$\nx\n$$\n", extensions: [markdown({ base: markdownLanguage }), sourceMode, focusTracking, mathBlockField] });
    expect(state.field(mathBlockField).decos.size).toBe(1);
  });
});

describe("Mermaid", () => {
  it("```mermaid 代码块显示成图表，其他代码块不变", () => {
    const state = EditorState.create({
      doc: "```mermaid\ngraph TD\nA-->B\n```\n\n```python\nprint(1)\n```\n",
      extensions: [markdown({ base: markdownLanguage }), sourceMode, focusTracking, mermaidField],
    });
    const blocks = state.field(mermaidField).blocks;
    expect(blocks).toEqual([{ from: 0, to: 29 }]);
  });
});

describe("在编辑器里显示", () => {
  it("行内公式用 KaTeX 显示，文档内容不变", async () => {
    await loadKatex();
    const text = "比值 $y=\\frac{a}{b}$ 与价格 $100 无关\n\n$$\n\\sum_{t=1}^{n} x_t\n$$\n";
    const view = openEditor(text);
    await tick();
    expect(view.dom.querySelectorAll(".cm-math .katex").length).toBe(2);
    expect(view.state.doc.toString()).toBe(text);
    view.destroy();
  });
});

describe("代码高亮语言", () => {
  it.each([
    ["python", "Python"],
    ["py", "py"],
    ["ts", "TypeScript"],
    ["c#", "C#"],
    ["powershell", "PowerShell"],
    ["ps1", "ps1"],
    ["vba", "vb"],
    ["yaml", "YAML"],
    ["bash", "Shell"],
    ["r", "R"],
    ["matlab", "matlab"],
  ])("%s", (name, expected) => {
    expect(LanguageDescription.matchLanguageName(codeLanguages, name, true)?.name).toBe(expected);
  });

  it("用到时才加载", async () => {
    const d = LanguageDescription.matchLanguageName(codeLanguages, "ps1", true)!;
    expect(d.support).toBeUndefined();
    await d.load();
    expect(d.support).toBeDefined();
  });
});

describe("代码块高亮", () => {
  it("按需加载的语言加载后会高亮（PowerShell 的命令名也有颜色）", async () => {
    const view = openEditor("```powershell\nGet-ChildItem $env:TEMP # 注释\n```\n");
    await LanguageDescription.matchLanguageName(codeLanguages, "powershell", true)!.load();
    await tick(300);
    const line = [...view.dom.querySelectorAll(".cm-line")].find((l) => l.textContent!.includes("Get-ChildItem"))!;
    const classes = [...line.querySelectorAll("[class*=tok-]")].map((s) => s.className);
    expect(classes).toEqual(expect.arrayContaining(["tok-fn", "tok-comment"]));
    view.destroy();
  });
});
