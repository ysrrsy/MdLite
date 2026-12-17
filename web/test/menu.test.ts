// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { buildMenu, MenuItem, MenuTarget, runCommand } from "../src/menu";
import { closeMenu, menuOpen, openMenu } from "../src/popupMenu";
import { editorExtensions } from "../src/setup";
import { openEditor } from "./helpers";

function state(doc: string, pos: number | [number, number], readOnly = false) {
  const selection = typeof pos === "number" ? EditorSelection.cursor(pos) : EditorSelection.range(pos[0], pos[1]);
  return EditorState.create({ doc, selection: EditorSelection.create([selection]), extensions: editorExtensions({ readOnly }) });
}

const labels = (items: MenuItem[]) => items.map((i) => (i ? i.label : "─"));
const sub = (items: MenuItem[], label: string) => items.find((i) => i?.label === label)!.children!;
const item = (items: MenuItem[], id: string) => items.find((i) => i?.id === id)!;
const CLIP = ["剪切", "复制", "粘贴", "以纯文本形式粘贴", "全选"];

describe("右键菜单的内容", () => {
  it("正文：文本格式、段落设置、插入，下面是剪切复制粘贴", () => {
    expect(labels(buildMenu(state("hello", 2), {}))).toEqual(["文本格式", "段落设置", "插入", "─", ...CLIP]);
  });

  it("每一项都有图标", () => {
    const all = (items: MenuItem[]): MenuItem[] => items.flatMap((i) => (i ? [i, ...all(i.children ?? [])] : []));
    expect(all(buildMenu(state("[a](b)", 1), { href: "b" })).filter((i) => !i!.icon)).toEqual([]);
  });

  it("没选中文字时不能剪切、复制", () => {
    const menu = buildMenu(state("hello", 2), {});
    expect(item(menu, "edit.cut")?.enabled).toBe(false);
    expect(item(menu, "edit.copy")?.enabled).toBe(false);
    expect(item(buildMenu(state("hello", [0, 2]), {}), "edit.copy")?.enabled).toBe(true);
  });

  it("链接上多出打开、复制链接", () => {
    expect(labels(buildMenu(state("[a](b.md)", 1), { href: "b.md" })).slice(0, 4)).toEqual(["打开链接", "复制链接地址", "─", "文本格式"]);
  });

  it("有选中文字时可以查找，标题里带上选中的文字（太长时截断）", () => {
    expect(labels(buildMenu(state("hello world", [0, 5]), {}))[0]).toBe("查找“hello”");
    expect(labels(buildMenu(state("一二三四五六七八九十一二三四五六七八九十多出来的", [0, 24]), {}))[0]).toBe("查找“一二三四五六七八九十一二三四五六七八九十…”");
    expect(labels(buildMenu(state("a\nb", [0, 3]), {}))[0]).toBe("文本格式");
  });

  it("代码块、YAML 头、公式块里只有剪切复制粘贴", () => {
    expect(labels(buildMenu(state("```js\nlet a\n```", 8), {}))).toEqual(CLIP);
    expect(labels(buildMenu(state("---\ntitle: x\n---\n\n正文", 6), {}))).toEqual(CLIP);
    expect(labels(buildMenu(state("$$\nx^2\n$$", 4), {}))).toEqual(CLIP);
  });

  it("只读文件只剩链接、查找、复制和全选", () => {
    expect(labels(buildMenu(state("hello", 2, true), {}))).toEqual(["复制", "全选"]);
    expect(labels(buildMenu(state("[a](b)", 1, true), { href: "b" }))).toEqual(["打开链接", "复制链接地址", "─", "复制", "全选"]);
  });

  it("当前的标题级别、列表类型、格式打勾", () => {
    const menu = buildMenu(state("> ## **ti**tle", 8), {});
    const para = sub(menu, "段落设置");
    expect(item(para, "para.h2")?.checked).toBe(true);
    expect(item(para, "para.body")?.checked).toBe(false);
    expect(item(para, "para.quote")?.checked).toBe(true);
    expect(item(sub(menu, "文本格式"), "fmt.bold")?.checked).toBe(true);
    expect(item(sub(menu, "文本格式"), "fmt.italic")?.checked).toBe(false);
  });

  it("段落设置按选中的行打勾：选区结束在下一行行首时不看那一行，格式不一致时都不打勾", () => {
    const para = (doc: string, sel: [number, number]) => sub(buildMenu(state(doc, sel), {}), "段落设置");
    const checked = (items: MenuItem[]) => items.filter((i) => i?.checked).map((i) => i!.id);
    expect(checked(para("## 标题\n\n正文", [0, 6]))).toEqual(["para.h2"]);
    expect(checked(para("正文\n- 列表", [0, 3]))).toEqual(["para.body"]);
    expect(checked(para("> 引用\n\n正文", [0, 5]))).toEqual(["para.body", "para.quote"]);
    expect(checked(para("# 标题\n- 列表", [0, 9]))).toEqual([]);
  });

  it("表格格子：表格操作和剪切复制粘贴；只读时只能复制和查看源码", () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = "<table><tr><th></th><th></th></tr></table>";
    const cell: MenuTarget["cell"] = { wrap, td: wrap.querySelector("th")!, r: 1, c: 0, hasSelection: false };
    const menu = buildMenu(state("x", 0), { cell });
    expect(menu[0]?.id).toBe("table.rowAbove");
    expect(labels(menu).slice(-5)).toEqual(CLIP);
    const ro = buildMenu(state("x", 0, true), { cell: { ...cell, hasSelection: true } });
    expect(ro.filter((i) => i && i.enabled !== false).map((i) => i!.label)).toEqual(["复制为 Excel 表格", "查看源码", "复制", "全选"]);
  });
});

describe("执行菜单命令", () => {
  it("修改文档，未知的命令不做任何事", () => {
    const view = openEditor("hello");
    view.dispatch({ selection: { anchor: 2 } });
    runCommand(view, "para.h1");
    expect(view.state.doc.toString()).toBe("# hello");
    runCommand(view, "fmt.nope");
    runCommand(view, "ins.callout.<script>");
    expect(view.state.doc.toString()).toBe("# hello");
    view.destroy();
  });

  it("只读时不修改", () => {
    const view = openEditor("hello", { readOnly: true });
    runCommand(view, "para.h1");
    expect(view.state.doc.toString()).toBe("hello");
    view.destroy();
  });
});

describe("弹出菜单", () => {
  const items: MenuItem[] = [
    { id: "a", label: "甲", icon: "bold", checked: true },
    { id: "b", label: "乙", icon: "italic", enabled: false },
    null,
    { label: "子菜单", icon: "list-plus", children: [{ id: "c", label: "丙", icon: "table" }] },
  ];
  const key = (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const rows = () => Array.from(document.querySelectorAll(".md-menu-item"));

  it("左边是图标，右边是打勾或子菜单箭头，没打勾的右边不留空", () => {
    openMenu(items, 10, 10, () => {});
    const [a, b, s] = rows();
    expect(a.querySelector(".md-menu-icon svg")).not.toBeNull();
    expect(a.querySelector(".md-menu-aside svg")).not.toBeNull();
    expect(b.querySelector(".md-menu-aside")!.childNodes.length).toBe(0);
    expect(b.classList.contains("disabled")).toBe(true);
    expect(s.getAttribute("aria-haspopup")).toBe("menu");
    expect(document.querySelectorAll(".md-menu-sep").length).toBe(1);
    closeMenu();
    expect(menuOpen()).toBe(false);
    expect(document.querySelector(".md-menu")).toBeNull();
  });

  it("点击菜单项：关闭菜单并执行；不能用的项点了没反应", () => {
    let got = "";
    openMenu(items, 10, 10, (id) => (got = id));
    (rows()[1] as HTMLElement).click();
    expect([got, menuOpen()]).toEqual(["", true]);
    (rows()[0] as HTMLElement).click();
    expect([got, menuOpen()]).toEqual(["a", false]);
  });

  it("键盘：↓ 跳过不能用的项和分隔线，→ 打开子菜单，Enter 执行，Esc 逐级关闭", () => {
    let got = "";
    openMenu(items, 10, 10, (id) => (got = id));
    key("ArrowDown");
    key("ArrowDown");
    expect(rows()[2].classList.contains("active")).toBe(true);
    key("ArrowRight");
    expect(document.querySelectorAll(".md-menu").length).toBe(2);
    key("Escape");
    expect(document.querySelectorAll(".md-menu").length).toBe(1);
    key("ArrowRight");
    key("Enter");
    expect([got, menuOpen()]).toEqual(["c", false]);
  });

  it("按其他键关闭菜单，按键照常生效", () => {
    openMenu(items, 10, 10, () => {});
    const e = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
    window.dispatchEvent(e);
    expect([menuOpen(), e.defaultPrevented]).toEqual([false, false]);
  });
});
