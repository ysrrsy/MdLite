// 右键菜单：文本格式、段落设置、插入，以及剪切、复制、粘贴。和 Obsidian 一样由页面自己画（popupMenu.ts），
// 浏览器自带的菜单只在查找框这类输入框里出现。

import { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { openSearchPanel } from "@codemirror/search";
import { selectAll } from "@codemirror/commands";
import {
  BlockKind,
  InlineKind,
  InsertKind,
  blockState,
  clearFormat,
  inlineActive,
  insertBlock,
  insertLink,
  setBlock,
  toggleInline,
  toggleQuote,
} from "./format";
import { followLink } from "./links";
import { copyToClipboard } from "./excel";
import { runTableCommand, tableMenuItems } from "./tableWidget";
import { mathBlockField } from "./math";
import { frontmatterEnd } from "./livePreview";
import { MenuItem, openMenu } from "./popupMenu";

export type { MenuItem };

/// 右键点在了哪里
export interface MenuTarget {
  href?: string; // 链接
  cell?: { wrap: HTMLElement; td: HTMLElement; r: number; c: number; hasSelection: boolean }; // 表格格子
}

const INLINE: [InlineKind, string, string][] = [
  ["bold", "加粗", "bold"],
  ["italic", "斜体", "italic"],
  ["strike", "删除线", "strikethrough"],
  ["highlight", "高亮", "highlighter"],
  ["code", "行内代码", "code"],
  ["math", "行内公式", "sigma"],
];
const HEADINGS: [BlockKind, string, string][] = [
  ["body", "正文", "type"],
  ["h1", "标题 1", "heading-1"],
  ["h2", "标题 2", "heading-2"],
  ["h3", "标题 3", "heading-3"],
  ["h4", "标题 4", "heading-4"],
  ["h5", "标题 5", "heading-5"],
  ["h6", "标题 6", "heading-6"],
];
const LISTS: [BlockKind, string, string][] = [
  ["bullet", "无序列表", "list"],
  ["ordered", "有序列表", "list-ordered"],
  ["task", "任务列表", "list-checks"],
];
const CALLOUTS: [string, string, string][] = [
  ["note", "备注（note）", "pencil"],
  ["tip", "提示（tip）", "flame"],
  ["info", "信息（info）", "info"],
  ["warning", "警告（warning）", "triangle-alert"],
  ["danger", "危险（danger）", "zap"],
];

const RAW_BLOCKS = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock"]);

/// 代码块、YAML 头、公式块里：加格式没有意义，不显示格式相关的菜单
function inRawBlock(state: EditorState, pos: number): boolean {
  if (pos < frontmatterEnd(state.doc)) return true;
  if (state.field(mathBlockField, false)?.blocks.some((b) => pos >= b.from && pos <= b.to)) return true;
  const tree = ensureSyntaxTree(state, pos, 200) ?? syntaxTree(state);
  for (const side of [1, -1] as const)
    for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); n; n = n.parent) if (RAW_BLOCKS.has(n.name)) return true;
  return false;
}

// 把几组菜单项用分隔线连起来（空的组跳过）
const groups = (...gs: MenuItem[][]) => gs.filter((g) => g.length).flatMap((g, i) => (i ? [null, ...g] : g));

function clipboardItems(readOnly: boolean, hasSelection: boolean): MenuItem[] {
  if (readOnly)
    return [
      { id: "edit.copy", label: "复制", icon: "copy", enabled: hasSelection },
      { id: "edit.selectAll", label: "全选", icon: "square-dashed" },
    ];
  return [
    { id: "edit.cut", label: "剪切", icon: "scissors", enabled: hasSelection },
    { id: "edit.copy", label: "复制", icon: "copy", enabled: hasSelection },
    { id: "edit.paste", label: "粘贴", icon: "clipboard-check" },
    { id: "edit.pastePlain", label: "以纯文本形式粘贴", icon: "clipboard-type" },
    { id: "edit.selectAll", label: "全选", icon: "square-dashed" },
  ];
}

export function buildMenu(state: EditorState, target: MenuTarget): MenuItem[] {
  const link: MenuItem[] = target.href
    ? [
        { id: "link.open", label: "打开链接", icon: "external-link" },
        { id: "link.copy", label: "复制链接地址", icon: "link" },
      ]
    : [];
  if (target.cell) {
    const cols = target.cell.wrap.querySelector("tr")?.children.length ?? 1;
    return groups(link, tableMenuItems(state.readOnly, target.cell.r, cols), clipboardItems(state.readOnly, target.cell.hasSelection));
  }
  const sel = state.selection.main;
  const text = state.sliceDoc(sel.from, sel.to);
  const find: MenuItem[] =
    !sel.empty && text.length <= 100 && !text.includes("\n")
      ? [{ id: "find", label: `查找“${text.length > 20 ? text.slice(0, 20) + "…" : text}”`, icon: "search" }]
      : [];
  const clip = clipboardItems(state.readOnly, !sel.empty);
  if (state.readOnly || inRawBlock(state, sel.head)) return groups([...link, ...find], clip);

  const { kind, quote } = blockState(state);
  const check = ([k, label, icon]: [BlockKind, string, string]): MenuItem => ({ id: "para." + k, label, icon, checked: kind === k });
  const format: MenuItem[] = [
    ...INLINE.map(([k, label, icon]): MenuItem => ({ id: "fmt." + k, label, icon, checked: inlineActive(state, k) })),
    null,
    { id: "fmt.clear", label: "清除格式", icon: "eraser" },
  ];
  const paragraph: MenuItem[] = [
    ...HEADINGS.map(check),
    null,
    ...LISTS.map(check),
    null,
    { id: "para.quote", label: "引用", icon: "quote", checked: quote },
  ];
  const insert: MenuItem[] = [
    { id: "ins.link", label: "链接", icon: "link" },
    { id: "ins.table", label: "表格", icon: "table" },
    { id: "ins.code", label: "代码块", icon: "square-code" },
    { id: "ins.math", label: "公式块", icon: "square-sigma" },
    { id: "ins.mermaid", label: "Mermaid 图表", icon: "workflow" },
    { label: "提示块", icon: "message-square-text", children: CALLOUTS.map(([t, label, icon]) => ({ id: "ins.callout." + t, label, icon })) },
    { id: "ins.hr", label: "分隔线", icon: "minus" },
  ];
  return groups(
    [...link, ...find],
    [
      { label: "文本格式", icon: "paintbrush", children: format },
      { label: "段落设置", icon: "pilcrow", children: paragraph },
      { label: "插入", icon: "list-plus", children: insert },
    ],
    clip,
  );
}

function editSpec(state: EditorState, id: string): TransactionSpec | null {
  const [group, arg, sub] = id.split(".");
  if (group === "fmt") {
    if (arg === "clear") return clearFormat(state);
    if (INLINE.some(([k]) => k === arg)) return toggleInline(state, arg as InlineKind);
  } else if (group === "para") {
    if (arg === "quote") return toggleQuote(state);
    if ([...HEADINGS, ...LISTS].some(([k]) => k === arg)) return setBlock(state, arg as BlockKind);
  } else if (group === "ins") {
    if (arg === "link") return insertLink(state);
    if (arg === "callout") return CALLOUTS.some(([t]) => t === sub) ? insertBlock(state, "callout", sub) : null;
    if (["table", "code", "math", "mermaid", "hr"].includes(arg)) return insertBlock(state, arg as InsertKind);
  }
  return null;
}

// ---------- 剪切、复制、粘贴 ----------

/// 菜单里的“粘贴”：读剪贴板（外壳对本页面自动允许读取），再当成一次普通的粘贴交给编辑器或格子处理，
/// 所以从 Excel 复制的区域照样会变成表格。
async function paste(view: EditorView, plain: boolean, cell?: HTMLElement) {
  let text = "";
  let html = "";
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes("text/plain")) text = await (await item.getType("text/plain")).text();
      if (!plain && item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
    }
  } catch {
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return;
    }
  }
  if (!text && !html) return;
  const data = new DataTransfer();
  data.setData("text/plain", text);
  if (html) data.setData("text/html", html);
  const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
  (cell ?? view.contentDOM).dispatchEvent(event);
  if (event.defaultPrevented) return;
  // 没有人处理这次粘贴（比如格子里粘贴普通文字）：直接插入文字
  if (cell) document.execCommand("insertText", false, text);
  else view.dispatch(view.state.replaceSelection(text));
}

function clipboardCommand(view: EditorView, id: string, cell?: HTMLElement) {
  if (id === "edit.cut" || id === "edit.copy") {
    if (!cell) view.focus();
    document.execCommand(id === "edit.cut" ? "cut" : "copy");
  } else if (id === "edit.paste" || id === "edit.pastePlain") {
    if (!view.state.readOnly) void paste(view, id === "edit.pastePlain", cell);
  } else if (id === "edit.selectAll") {
    if (cell) {
      const range = document.createRange();
      range.selectNodeContents(cell);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    } else {
      view.focus();
      selectAll(view);
    }
  }
}

// ---------- 和页面的连接 ----------

let target: MenuTarget = {};

function targetOf(view: EditorView, el: HTMLElement | null): MenuTarget | null {
  // 查找框之类：用浏览器自带的菜单
  if (!el || !view.contentDOM.contains(el)) return null;
  const href = el.closest<HTMLElement>("[data-href]")?.dataset.href;
  const td = el.closest<HTMLElement>("[data-r]");
  const wrap = td?.closest<HTMLElement>(".cm-md-table-wrap");
  const sel = getSelection();
  const cell =
    td && wrap ? { wrap, td, r: +td.dataset.r!, c: +td.dataset.c!, hasSelection: !!sel && !sel.isCollapsed && td.contains(sel.anchorNode) } : undefined;
  return { href, cell };
}

export function trackContextMenu(getView: () => EditorView | undefined) {
  // 右键按在选区外面时，先把光标移过去，菜单命令就作用在点的地方（和浏览器的默认行为一致）
  window.addEventListener(
    "mousedown",
    (e) => {
      const view = getView();
      const el = e.target as HTMLElement;
      if (e.button !== 2 || !view || !view.contentDOM.contains(el) || !el.closest(".cm-line")) return;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null || view.state.selection.ranges.some((r) => r.from <= pos && pos <= r.to)) return;
      view.dispatch({ selection: { anchor: pos } });
    },
    true,
  );
  window.addEventListener(
    "contextmenu",
    (e) => {
      const view = getView();
      const t = view && targetOf(view, e.target as HTMLElement);
      if (!view || !t) return;
      e.preventDefault();
      target = t;
      let { clientX: x, clientY: y } = e;
      if (!x && !y) {
        // 用键盘（菜单键、Shift+F10）打开的：放在光标处
        const c = view.coordsAtPos(view.state.selection.main.head);
        if (c) [x, y] = [c.left, c.bottom];
      }
      openMenu(buildMenu(view.state, t), x, y, (id) => runCommand(view, id));
    },
    true,
  );
}

/// 执行菜单命令（用户点了菜单项，带着用户手势，所以复制到剪贴板能生效）
export function runCommand(view: EditorView, id: string) {
  const t = target;
  if (id.startsWith("edit.")) {
    clipboardCommand(view, id, t.cell?.td);
  } else if (id.startsWith("table.")) {
    if (t.cell) runTableCommand(view, t.cell.wrap, t.cell.r, t.cell.c, id);
  } else if (id === "link.open") {
    if (t.href) followLink(view, t.href);
  } else if (id === "link.copy") {
    if (t.href) copyToClipboard(t.href);
  } else if (id === "find") {
    openSearchPanel(view);
  } else if (!view.state.readOnly) {
    const spec = editSpec(view.state, id);
    if (spec) {
      view.dispatch(spec);
      view.focus();
    }
  }
}
