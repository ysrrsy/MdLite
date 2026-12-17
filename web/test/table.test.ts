// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ChangeSpec, EditorState } from "@codemirror/state";
import {
  alignChange,
  buildModel,
  cellChange,
  deleteColChanges,
  deleteRowChange,
  insertColChanges,
  insertRowChange,
  parseRow,
} from "../src/tableWidget";
import { openEditor } from "./helpers";

function table(src: string) {
  const state = EditorState.create({ doc: src });
  const m = buildModel(state, 0, state.doc.length)!;
  const apply = (changes: ChangeSpec | readonly ChangeSpec[]) => state.update({ changes }).state.doc.toString();
  return { state, m, apply };
}

describe("解析", () => {
  it("两侧有竖线", () => {
    const row = parseRow("| a | b |", 0);
    expect(row.cells.map((c) => c.text)).toEqual(["a", "b"]);
    expect([row.lead, row.trail]).toEqual([true, true]);
  });

  it("两侧没有竖线", () => {
    const row = parseRow("a | b", 0);
    expect(row.cells.map((c) => c.text)).toEqual(["a", "b"]);
    expect([row.lead, row.trail]).toEqual([false, false]);
  });

  it("转义的竖线不算分隔，空格子也是一格", () => {
    expect(parseRow("| a \\| b | c |", 0).cells.map((c) => c.text)).toEqual(["a \\| b", "c"]);
    expect(parseRow("| a |  | c |", 0).cells.map((c) => c.text)).toEqual(["a", "", "c"]);
  });

  it("对齐方式", () => {
    const { m } = table("| a | b | c | d |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |");
    expect(m.aligns).toEqual(["left", "center", "right", ""]);
    expect([m.rows.length, m.cols]).toEqual([2, 4]);
  });
});

const T = "| 名称 | 数值 |\n|:---|---:|\n| a    |   1 |\n| b    |   2 |";

describe("编辑只改动预期的字符", () => {
  it("改一个格子：别的格子和原有空格都不动", () => {
    const { state, m, apply } = table(T);
    expect(apply(cellChange(state, m, 1, 1, "1.5")!)).toBe("| 名称 | 数值 |\n|:---|---:|\n| a    |   1.5 |\n| b    |   2 |");
  });

  it("竖线自动转义，换行变成空格", () => {
    const { state, m, apply } = table(T);
    expect(apply(cellChange(state, m, 2, 0, "x|y\nz")!)).toBe("| 名称 | 数值 |\n|:---|---:|\n| a    |   1 |\n| x\\|y z    |   2 |");
  });

  it("内容没变时不产生修改", () => {
    const { state, m } = table(T);
    expect(cellChange(state, m, 1, 0, "a")).toBeNull();
  });

  it("格子比表头少：在行尾补齐", () => {
    const { state, m, apply } = table("| a | b | c |\n|---|---|---|\n| 1 |");
    expect(apply(cellChange(state, m, 1, 2, "3")!)).toBe("| a | b | c |\n|---|---|---|\n| 1 |  | 3 |");
  });

  it("插入列", () => {
    const src = "| a | b |\n|---|---|\n| 1 | 2 |";
    expect(table(src).apply(insertColChanges(table(src).m, 0, "right"))).toBe("| a |  | b |\n|---| --- |---|\n| 1 |  | 2 |");
    expect(table(src).apply(insertColChanges(table(src).m, 0, "left"))).toBe("|  | a | b |\n| --- |---|---|\n|  | 1 | 2 |");
  });

  it("删除列", () => {
    const { m, apply } = table("| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |");
    expect(apply(deleteColChanges(m, 1)!)).toBe("| a | c |\n|---|---|\n| 1 | 3 |");
    expect(deleteColChanges(table("| a |\n|---|").m, 0)).toBeNull(); // 只剩一列时不能删
  });

  it("两侧没有竖线的表格", () => {
    const { m, apply } = table("a | b\n--|--\n1 | 2");
    expect(apply(insertColChanges(m, 1, "right"))).toBe("a | b | \n--|-- | ---\n1 | 2 | ");
    expect(apply(deleteColChanges(m, 1)!)).toBe("a \n--\n1 "); // 竖线前的空格保留（原有行为）
  });

  it("设置对齐只改分隔行的那一格", () => {
    const { m, apply } = table(T);
    expect(apply(alignChange(m, 1, "center")!)).toBe("| 名称 | 数值 |\n|:---|:---:|\n| a    |   1 |\n| b    |   2 |");
  });

  it("插入行、删除行", () => {
    const { m, apply } = table("| a | b |\n|---|---|\n| 1 | 2 |");
    const { changes, row } = insertRowChange(m, 1, "below");
    expect(apply(changes)).toBe("| a | b |\n|---|---|\n| 1 | 2 |\n|  |  |");
    expect(row).toBe(2);
    expect(apply(insertRowChange(m, 0, "below").changes)).toBe("| a | b |\n|---|---|\n|  |  |\n| 1 | 2 |");
    expect(apply(deleteRowChange(m, 1)!)).toBe("| a | b |\n|---|---|");
    expect(deleteRowChange(m, 0)).toBeNull(); // 表头不能删
  });
});

describe("表格组件", () => {
  const cell = (view: ReturnType<typeof openEditor>, r: number, c: number) =>
    view.dom.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`)!;

  it("在格子里输入只改这个格子，别的格子不重新渲染", () => {
    const view = openEditor("| a | b |\n|---|---|\n| **1** | 2 |\n");
    const other = cell(view, 1, 0);
    const rendered = other.firstChild;
    const td = cell(view, 1, 1);
    td.textContent = "20";
    td.dispatchEvent(new Event("input"));
    expect(view.state.doc.toString()).toBe("| a | b |\n|---|---|\n| **1** | 20 |\n");
    expect(other.isConnected).toBe(true);
    expect(other.firstChild).toBe(rendered);
    view.destroy();
  });

  it("只读时格子不可编辑，勾选框也不能点", () => {
    const text = "| a |\n|---|\n| 1 |\n\n- [ ] 待办\n";
    const view = openEditor(text, { readOnly: true });
    const td = cell(view, 1, 0);
    expect(td.contentEditable).toBe("false");
    td.textContent = "2";
    td.dispatchEvent(new Event("input"));
    view.dom.querySelector(".cm-task-box")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(view.state.doc.toString()).toBe(text);
    view.destroy();
  });

  it("可编辑时勾选框只改方括号里的字符", () => {
    const view = openEditor("- [ ] 待办\n");
    view.dom.querySelector(".cm-task-box")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(view.state.doc.toString()).toBe("- [x] 待办\n");
    view.destroy();
  });
});
