// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { cellPasteGrid, gridToMarkdown, insertTableSpec, parseTsv, spreadsheetGrid, tableClipboard } from "../src/excel";
import { buildModel, displayWidth, formatTableChange, pasteGridChange } from "../src/tableWidget";
import { openEditor, tick } from "./helpers";

// 模拟剪贴板内容
function clip(text: string, html = "") {
  return { getData: (t: string) => (t === "text/plain" ? text : t === "text/html" ? html : "") } as unknown as DataTransfer;
}
const TABLE_HTML = "<table><tr><td>x</td></tr></table>";

describe("解析 Excel 复制的内容", () => {
  it("制表符分隔，去掉末尾换行", () => {
    expect(parseTsv("名称\t数值\r\n项目A\t101.5\r\n")).toEqual([
      ["名称", "数值"],
      ["项目A", "101.5"],
    ]);
  });

  it("带引号的格子里可以有换行、制表符和引号", () => {
    expect(parseTsv('a\t"多\n行"\n"有""引号"""\t"x\ty"')).toEqual([
      ["a", "多\n行"],
      ['有"引号"', "x\ty"],
    ]);
  });

  it("只有带 HTML 表格且至少两列时才当作表格区域", () => {
    expect(spreadsheetGrid(clip("a\tb\n1\t2", TABLE_HTML))).toEqual([["a", "b"], ["1", "2"]]);
    expect(spreadsheetGrid(clip("a\tb\n1\t2"))).toBeNull(); // 普通文本里的制表符
    expect(spreadsheetGrid(clip("a\nb", TABLE_HTML))).toBeNull(); // 只有一列
  });

  it("粘贴到格子里：多于一个格子才按区域填", () => {
    expect(cellPasteGrid(clip("1\t2"))).toEqual([["1", "2"]]);
    expect(cellPasteGrid(clip("x", TABLE_HTML))).toBeNull();
    expect(cellPasteGrid(clip("两行\n文字"))).toBeNull(); // 普通多行文字照常粘贴
  });
});

describe("生成 Markdown 表格", () => {
  it("第一行做表头，数字列右对齐，竖线转义", () => {
    expect(gridToMarkdown([["名称", "数量", "占比"], ["项目A", "1,234.5", "12.5%"], ["B|C", "", "(3.2)"]])).toBe(
      "| 名称 | 数量 | 占比 |\n|---|---:|---:|\n| 项目A | 1,234.5 | 12.5% |\n| B\\|C |  | (3.2) |",
    );
  });

  it("行长短不一时补齐", () => {
    expect(gridToMarkdown([["a", "b"], ["x"]])).toBe("| a | b |\n|---|---|\n| x |  |");
  });

  const insert = (doc: string, pos: number) => {
    const state = EditorState.create({ doc });
    return state.update(insertTableSpec(state, pos, pos, "| a |\n|---|")).state.doc.toString();
  };

  it("插入时前后补空行", () => {
    expect(insert("前文\n", 2)).toBe("前文\n\n| a |\n|---|\n");
    expect(insert("段落\n\n后文", 3)).toBe("段落\n\n| a |\n|---|\n\n后文");
    expect(insert("段落\n后文", 3)).toBe("段落\n| a |\n|---|\n后文".replace("段落\n|", "段落\n\n|").replace("---|\n后文", "---|\n\n后文"));
  });
});

const T = "| 名称 | 价格 |\n|---|---:|\n| A | 1 |";
const model = (doc: string) => {
  const state = EditorState.create({ doc });
  return { state, m: buildModel(state, 0, doc.length)! };
};

describe("粘贴区域到表格格子里", () => {
  it("在已有范围内只改对应的格子", () => {
    const { state, m } = model(T);
    const cs = pasteGridChange(state, m, 1, 0, [["B", "2"]])!;
    expect(cs.apply(state.doc).toString()).toBe("| 名称 | 价格 |\n|---|---:|\n| B | 2 |");
  });

  it("行列不够时自动补上", () => {
    const { state, m } = model(T);
    const cs = pasteGridChange(state, m, 1, 1, [["1", "x"], ["2", "y"]])!;
    expect(cs.apply(state.doc).toString()).toBe("| 名称 | 价格 |  |\n|---|---:| --- |\n| A | 1 | x |\n|  | 2 | y |");
  });

  it("只有表头的表格也能往下补行", () => {
    const { state, m } = model("| a | b |\n|---|---|");
    const cs = pasteGridChange(state, m, 1, 0, [["1", "2"]])!;
    expect(cs.apply(state.doc).toString()).toBe("| a | b |\n|---|---|\n| 1 | 2 |");
  });
});

describe("整理表格源码", () => {
  it("中文算两个字符宽，按对齐方式补空格", () => {
    expect(displayWidth("项目A")).toBe(5);
    const { state, m } = model("|名称|数值|\n|:-:|--:|\n|中文项A|1.5|\n|B|12.25|");
    const c = formatTableChange(state, m) as { insert: string };
    expect(c.insert).toBe("|  名称   |  数值 |\n| :-----: | ----: |\n| 中文项A |   1.5 |\n|    B    | 12.25 |");
  });

  it("已经整齐时不产生修改；保留缩进", () => {
    const { state, m } = model("  | a   |\n  | --- |\n  | b   |");
    expect(formatTableChange(state, m)).toBeNull();
  });
});

describe("复制回 Excel", () => {
  it("去掉格式，换行和制表符按 Excel 的规则加引号", () => {
    const { text, html } = tableClipboard([["**名称**", "价格"], ["a\\|b", "x<br>y"]]);
    expect(text).toBe('名称\t价格\r\na|b\t"x\ny"\r\n');
    expect(html).toBe("<table><tr><td>名称</td><td>价格</td></tr><tr><td>a|b</td><td>x<br>y</td></tr></table>");
  });
});

describe("在编辑器里粘贴", () => {
  it("正文里粘贴表格区域生成表格；代码块里照常粘贴", async () => {
    const view = openEditor("前文\n\n```\n\n```\n");
    const paste = (pos: number) => {
      view.dispatch({ selection: { anchor: pos } });
      const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(e, "clipboardData", { value: clip("a\tb\n1\t2", TABLE_HTML) });
      view.contentDOM.dispatchEvent(e);
    };
    paste(8); // 代码块里的空行：按普通文本粘贴
    expect(view.state.doc.toString()).toBe("前文\n\n```\na\tb\n1\t2\n```\n");
    paste(2); // 正文
    await tick();
    expect(view.state.doc.toString()).toBe("前文\n\n| a | b |\n|---:|---:|\n| 1 | 2 |\n\n```\na\tb\n1\t2\n```\n");
    view.destroy();
  });
});
