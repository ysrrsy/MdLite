// 表格：光标不在表格里时，把整张表显示成可直接编辑的 HTML 表格。
// 编辑某个格子时只替换源码里这个格子的文字，不重排整张表。

import { ChangeSet, ChangeSpec, EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { undo, redo } from "@codemirror/commands";
import { renderInline } from "./inline";
import { followLink } from "./links";
import { markFocused } from "./focus";
import { blockWidgetField } from "./blockField";
import { cellPasteGrid, copyToClipboard, tableClipboard } from "./excel";
import type { MenuItem } from "./popupMenu";

export type Align = "" | "left" | "center" | "right";

interface Cell {
  from: number; // 格子内容（去掉首尾空格）的范围
  to: number;
  segFrom: number; // 两条竖线之间的整段
  segTo: number;
  openPipe: number | null; // 左侧竖线位置；行首没有竖线时为 null
  closePipe: number | null;
  text: string;
}

interface Row {
  lineFrom: number;
  lineTo: number;
  cells: Cell[];
  lead: boolean;
  trail: boolean;
}

export interface Model {
  from: number;
  to: number;
  rows: Row[]; // rows[0] 是表头
  delim: Row;
  aligns: Align[];
  lead: boolean;
  trail: boolean;
  cols: number;
}

export function parseRow(text: string, base: number): Row {
  const pipes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "|") pipes.push(i);
  }
  let ls = 0;
  while (ls < text.length && /\s/.test(text[ls])) ls++;
  let le = text.length;
  while (le > ls && /\s/.test(text[le - 1])) le--;
  const lead = pipes.length > 0 && pipes[0] === ls;
  const trail = pipes.length > 0 && pipes[pipes.length - 1] === le - 1 && !(lead && pipes.length === 1);

  const bounds: { pos: number; real: boolean }[] = [];
  if (!lead) bounds.push({ pos: ls - 1, real: false });
  for (const p of pipes) bounds.push({ pos: p, real: true });
  if (!trail) bounds.push({ pos: le, real: false });

  const cells: Cell[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const segFrom = bounds[i].pos + 1;
    const segTo = bounds[i + 1].pos;
    let s = segFrom;
    while (s < segTo && /\s/.test(text[s])) s++;
    let e = segTo;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (s >= e) s = e = Math.min(segFrom + 1, segTo);
    cells.push({
      from: base + s,
      to: base + e,
      segFrom: base + segFrom,
      segTo: base + segTo,
      openPipe: bounds[i].real ? base + bounds[i].pos : null,
      closePipe: bounds[i + 1].real ? base + bounds[i + 1].pos : null,
      text: text.slice(s, e),
    });
  }
  return { lineFrom: base, lineTo: base + text.length, cells, lead, trail };
}

export function buildModel(state: EditorState, from: number, to: number): Model | null {
  const doc = state.doc;
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to).number;
  if (last - first < 1) return null;
  const lines: Row[] = [];
  for (let n = first; n <= last; n++) {
    const l = doc.line(n);
    lines.push(parseRow(l.text, l.from));
  }
  const header = lines[0];
  const delim = lines[1];
  const aligns = delim.cells.map((c): Align => {
    const l = c.text.startsWith(":");
    const r = c.text.endsWith(":");
    return l && r ? "center" : r ? "right" : l ? "left" : "";
  });
  return {
    from: doc.line(first).from,
    to: doc.line(last).to,
    rows: [header, ...lines.slice(2)],
    delim,
    aligns,
    lead: header.lead,
    trail: header.trail,
    cols: header.cells.length,
  };
}

const unescapePipe = (s: string) => s.replace(/\\\|/g, "|");
const escapeCell = (s: string) => s.replace(/\r?\n/g, " ").replace(/(?<!\\)\|/g, "\\|");

// ---------- 由表格模型生成源码修改（纯函数，不碰 DOM） ----------

/// 把第 r 行第 c 列的格子改成 value：只替换这个格子的文字，空格和竖线保持原样
export function cellChange(state: EditorState, m: Model, r: number, c: number, value: string): ChangeSpec | null {
  const row = m.rows[r];
  if (!row) return null;
  const esc = escapeCell(value);
  const cell = row.cells[c];
  if (!cell) {
    // 这一行的格子比表头少：在行尾补齐
    const parts = [...Array(c - row.cells.length).fill(""), esc];
    const insert = row.trail ? parts.map((p) => ` ${p} |`).join("") : parts.map((p) => ` | ${p}`).join("");
    return { from: row.lineTo, insert };
  }
  const insert = cell.segFrom === cell.segTo ? ` ${esc} ` : esc;
  if (state.sliceDoc(cell.from, cell.to) === insert) return null;
  return { from: cell.from, to: cell.to, insert };
}

function newRow(m: Model) {
  const cells = Array.from({ length: m.cols }, () => "  ");
  return (m.lead ? "|" : "") + cells.join("|") + (m.trail ? "|" : "");
}

/// 插入一行；row 是新行插入后的行号
export function insertRowChange(m: Model, r: number, where: "above" | "below"): { changes: ChangeSpec; row: number } {
  if (where === "above" && r > 0) return { changes: { from: m.rows[r].lineFrom, insert: newRow(m) + "\n" }, row: r };
  const line = r === 0 ? m.delim : m.rows[r];
  return { changes: { from: line.lineTo, insert: "\n" + newRow(m) }, row: r + 1 };
}

export function deleteRowChange(m: Model, r: number): ChangeSpec | null {
  if (r < 1 || !m.rows[r]) return null;
  const row = m.rows[r];
  return { from: row.lineFrom - 1, to: row.lineTo };
}

function allLines(m: Model) {
  return [m.rows[0], m.delim, ...m.rows.slice(1)];
}

export function insertColChanges(m: Model, c: number, side: "left" | "right"): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  for (const row of allLines(m)) {
    const cell = row.cells[c];
    if (!cell) continue;
    const content = row === m.delim ? "---" : "";
    if (side === "right") {
      if (cell.closePipe !== null) changes.push({ from: cell.closePipe, insert: `| ${content} ` });
      else changes.push({ from: cell.segTo, insert: ` | ${content}` });
    } else {
      if (cell.openPipe !== null) changes.push({ from: cell.openPipe + 1, insert: ` ${content} |` });
      else changes.push({ from: cell.segFrom, insert: `${content} | ` });
    }
  }
  return changes;
}

export function deleteColChanges(m: Model, c: number): ChangeSpec[] | null {
  if (m.cols < 2) return null;
  const changes: ChangeSpec[] = [];
  for (const row of allLines(m)) {
    const cell = row.cells[c];
    if (!cell) continue;
    if (cell.closePipe !== null) changes.push({ from: cell.segFrom, to: cell.closePipe + 1 });
    else if (cell.openPipe !== null) changes.push({ from: cell.openPipe, to: cell.segTo });
  }
  return changes;
}

export function alignChange(m: Model, c: number, align: Align): ChangeSpec | null {
  const cell = m.delim.cells[c];
  if (!cell) return null;
  const insert = { "": "---", left: ":---", center: ":---:", right: "---:" }[align];
  return { from: cell.from, to: cell.to, insert: cell.segFrom === cell.segTo ? ` ${insert} ` : insert };
}

// 在表格右侧追加 k 列
function appendColsChanges(m: Model, k: number): ChangeSpec[] {
  return allLines(m).map((row) => {
    const content = row === m.delim ? "---" : "";
    const last = row.cells[row.cells.length - 1];
    if (last && last.closePipe !== null) return { from: last.closePipe + 1, insert: ` ${content} |`.repeat(k) };
    return { from: row.lineTo, insert: ` | ${content}`.repeat(k) };
  });
}

/// 从第 r 行第 c 列开始粘贴一块区域（比如从 Excel 复制的）：行列不够就先补上，
/// 再逐格替换。合成一个修改，一次就能撤销。
export function pasteGridChange(state: EditorState, m: Model, r: number, c: number, grid: string[][]): ChangeSet | null {
  const first = state.doc.lineAt(m.from).number;
  let lines = m.rows.length + 1;
  let s = state;
  let cs = ChangeSet.empty(state.doc.length);
  const model = () => buildModel(s, s.doc.line(first).from, s.doc.line(first + lines - 1).from)!;
  const apply = (spec: ChangeSpec | readonly ChangeSpec[] | null) => {
    if (!spec) return;
    const step = s.changes(spec);
    cs = cs.compose(step);
    s = s.update({ changes: step }).state;
  };
  const needCols = c + Math.max(...grid.map((g) => g.length));
  if (needCols > m.cols) apply(appendColsChanges(m, needCols - m.cols));
  const needRows = r + grid.length;
  if (needRows > m.rows.length) {
    const mm = model();
    const k = needRows - mm.rows.length;
    const last = mm.rows.length > 1 ? mm.rows[mm.rows.length - 1] : mm.delim;
    apply({ from: last.lineTo, insert: ("\n" + newRow(mm)).repeat(k) });
    lines += k;
  }
  for (let i = 0; i < grid.length; i++)
    for (let j = 0; j < grid[i].length; j++) apply(cellChange(s, model(), r + i, c + j, grid[i][j].trim().replace(/\r?\n/g, "<br>")));
  return cs.empty ? null : cs;
}

/// 显示宽度：中日韩文字和全角符号算两个字符宽
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s)
    w += /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ||
    ch.codePointAt(0)! > 0xffff
      ? 2
      : 1;
  return w;
}

/// 整理表格源码：补齐格子、对齐竖线。只在用户明确要求时使用（会改动整张表的写法）
export function formatTableChange(state: EditorState, m: Model): ChangeSpec | null {
  const indent = /^\s*/.exec(state.doc.lineAt(m.from).text)![0];
  const cols = Math.max(m.cols, ...m.rows.map((r) => r.cells.length));
  const rows = m.rows.map((r) => Array.from({ length: cols }, (_, c) => r.cells[c]?.text ?? ""));
  const widths = Array.from({ length: cols }, (_, c) => Math.max(3, ...rows.map((r) => displayWidth(r[c]))));
  const align = (c: number) => m.aligns[c] ?? "";
  const pad = (s: string, c: number) => {
    const n = widths[c] - displayWidth(s);
    if (align(c) === "right") return " ".repeat(n) + s;
    if (align(c) === "center") return " ".repeat(n >> 1) + s + " ".repeat(n - (n >> 1));
    return s + " ".repeat(n);
  };
  const line = (cells: string[]) => indent + "| " + cells.map(pad).join(" | ") + " |";
  const delim = (c: number) => {
    const a = align(c);
    const dashes = "-".repeat(widths[c] - (a === "center" ? 2 : a ? 1 : 0));
    return a === "left" ? ":" + dashes : a === "right" ? dashes + ":" : a === "center" ? ":" + dashes + ":" : dashes;
  };
  const text = [line(rows[0]), indent + "| " + widths.map((_, c) => delim(c)).join(" | ") + " |", ...rows.slice(1).map(line)].join("\n");
  return text === state.sliceDoc(m.from, m.to) ? null : { from: m.from, to: m.to, insert: text };
}

// ---------- 由编辑器状态生成表格装饰 ----------

// 表格只可能出现在这几种块里，别的节点（段落、标题、代码块……）不用往里找
const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

export const tableField = blockWidgetField((state, add) => {
  syntaxTree(state).iterate({
    enter(n) {
      if (n.name !== "Table") return CONTAINERS.has(n.name);
      const from = state.doc.lineAt(n.from).from;
      const to = state.doc.lineAt(Math.max(n.from, n.to - 1)).to;
      // 引用块 / callout 里的表格带 ">" 前缀，暂不做成组件
      if (/^\s*>/.test(state.doc.lineAt(from).text)) return false;
      const m = buildModel(state, from, to);
      if (!m || m.cols === 0) return false;
      add(from, to, () => Decoration.replace({ widget: new TableWidget(state.doc.sliceString(from, to), m, state.readOnly), block: true }));
      return false;
    },
  });
});

// 根据表格 DOM 找到它当前在文档里的位置，并重新解析
function currentModel(view: EditorView, wrap: HTMLElement): Model | null {
  let pos: number;
  try {
    pos = view.posAtDOM(wrap);
  } catch {
    return null;
  }
  let range: [number, number] | null = null;
  view.state.field(tableField).decos.between(pos, pos, (f, t) => {
    if (f === pos) {
      range = [f, t];
      return false;
    }
  });
  if (!range) return null;
  return buildModel(view.state, range[0], range[1]);
}

// ---------- 组件 ----------

const shapeOf = (m: Model, readOnly: boolean) => `${m.rows.length}x${m.cols}|${m.aligns.join(",")}|${readOnly ? "ro" : ""}`;

class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly model: Model, readonly readOnly: boolean) {
    super();
  }

  eq(other: TableWidget) {
    return other.source === this.source && other.readOnly === this.readOnly;
  }

  get estimatedHeight() {
    return this.model.rows.length * 34 + 16;
  }

  ignoreEvent() {
    return true;
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table-wrap";
    (wrap as any).mdShape = shapeOf(this.model, this.readOnly);

    const btn = document.createElement("button");
    btn.className = "cm-md-table-src";
    btn.textContent = "源码";
    btn.title = this.readOnly ? "查看这张表格的 Markdown 源码" : "编辑这张表格的 Markdown 源码（也可在格子里按 Esc）";
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => revealSource(view, wrap, 0, 0));

    const table = document.createElement("table");
    table.className = "cm-md-table";
    const m = this.model;
    for (let r = 0; r < m.rows.length; r++) {
      const tr = document.createElement("tr");
      for (let c = 0; c < m.cols; c++) {
        const td = document.createElement(r === 0 ? "th" : "td");
        td.dataset.r = String(r);
        td.dataset.c = String(c);
        td.contentEditable = this.readOnly ? "false" : "plaintext-only";
        td.spellcheck = false;
        bindCell(view, wrap, td, r, c);
        tr.appendChild(td);
      }
      if (r === 0) {
        const thead = document.createElement("thead");
        thead.appendChild(tr);
        table.appendChild(thead);
      } else {
        let tbody = table.tBodies[0];
        if (!tbody) tbody = table.appendChild(document.createElement("tbody"));
        tbody.appendChild(tr);
      }
    }
    wrap.append(btn, table);
    fillCells(wrap, m);
    return wrap;
  }

  updateDOM(dom: HTMLElement) {
    if ((dom as any).mdShape !== shapeOf(this.model, this.readOnly)) return false;
    fillCells(dom, this.model);
    return true;
  }
}

function fillCells(wrap: HTMLElement, m: Model) {
  wrap.querySelectorAll<HTMLElement>("[data-r]").forEach((td) => {
    const r = +td.dataset.r!;
    const c = +td.dataset.c!;
    const src = m.rows[r]?.cells[c]?.text ?? "";
    const align = m.aligns[c] || "";
    if (td.style.textAlign !== align) td.style.textAlign = align;
    if (td === document.activeElement) {
      td.dataset.src = src;
      // 正在编辑的格子：只有内容真的不同（比如撤销）时才覆盖
      if (td.textContent!.trim() !== unescapePipe(src)) {
        td.textContent = unescapePipe(src);
        caretToEnd(td);
      }
    } else if (td.dataset.src !== src) {
      // 其他格子只在内容变了时才重新渲染，在大表格里打字也不卡
      td.dataset.src = src;
      td.innerHTML = renderInline(unescapePipe(src));
    }
  });
}

function bindCell(view: EditorView, wrap: HTMLElement, td: HTMLElement, r: number, c: number) {
  td.addEventListener("mousedown", (e) => {
    const link = (e.target as HTMLElement).closest<HTMLElement>("[data-href]");
    if (link && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      followLink(view, link.dataset.href!);
    }
  });
  td.addEventListener("focus", () => {
    const raw = unescapePipe(td.dataset.src ?? "");
    if (td.textContent !== raw) {
      td.textContent = raw;
      caretToEnd(td);
    }
    td.classList.add("editing");
  });
  td.addEventListener("blur", () => {
    td.classList.remove("editing");
    td.innerHTML = renderInline(unescapePipe(td.dataset.src ?? ""));
  });
  td.addEventListener("input", () => commitCell(view, wrap, r, c, td.textContent ?? ""));
  td.addEventListener("paste", (e) => {
    // 粘贴一块区域（比如从 Excel 复制的）：从这一格开始逐格填入；单个格子的内容照常粘贴
    const grid = !view.state.readOnly && cellPasteGrid(e.clipboardData);
    if (!grid) return;
    e.preventDefault();
    const m = currentModel(view, wrap);
    const changes = m && pasteGridChange(view.state, m, r, c, grid);
    if (!m || !changes) return;
    view.dispatch({ changes, userEvent: "input.paste" });
    focusAfter(view, m.from, r, c);
  });
  td.addEventListener("keydown", (e) => onCellKey(e, view, wrap, td, r, c));
}

function commitCell(view: EditorView, wrap: HTMLElement, r: number, c: number, value: string) {
  if (view.state.readOnly) return;
  const m = currentModel(view, wrap);
  const change = m && cellChange(view.state, m, r, c, value);
  if (change) view.dispatch({ changes: change, userEvent: "input.type" });
}

function onCellKey(e: KeyboardEvent, view: EditorView, wrap: HTMLElement, td: HTMLElement, r: number, c: number) {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key;
  const rows = wrap.querySelectorAll("tr").length;
  const cols = wrap.querySelector("tr")!.children.length;
  const go = (nr: number, nc: number, atEnd = true) => {
    const t = cellEl(wrap, nr, nc);
    if (t) {
      e.preventDefault();
      t.focus();
      atEnd ? caretToEnd(t) : caretToStart(t);
    }
  };

  if (mod && (key === "z" || key === "Z")) {
    e.preventDefault();
    (e.shiftKey ? redo : undo)(view);
  } else if (mod && (key === "y" || key === "Y")) {
    e.preventDefault();
    redo(view);
  } else if (key === "Tab") {
    e.preventDefault();
    if (e.shiftKey) {
      if (c > 0) go(r, c - 1);
      else if (r > 0) go(r - 1, cols - 1);
    } else {
      if (c < cols - 1) go(r, c + 1);
      else if (r < rows - 1) go(r + 1, 0);
    }
  } else if (key === "Enter") {
    e.preventDefault();
    if (e.shiftKey) {
      if (r > 0) go(r - 1, c);
    } else if (r < rows - 1) go(r + 1, c);
    else insertRow(view, wrap, r, "below", c);
  } else if (key === "ArrowUp" && !e.shiftKey) {
    if (r > 0) go(r - 1, c);
  } else if (key === "ArrowDown" && !e.shiftKey) {
    if (r < rows - 1) go(r + 1, c);
  } else if (key === "ArrowLeft" && !e.shiftKey && caretOffset(td) === 0) {
    if (c > 0) go(r, c - 1);
  } else if (key === "ArrowRight" && !e.shiftKey && caretOffset(td) === (td.textContent ?? "").length) {
    if (c < cols - 1) go(r, c + 1, false);
  } else if (key === "Escape") {
    e.preventDefault();
    revealSource(view, wrap, r, c);
  }
}

function cellEl(wrap: HTMLElement, r: number, c: number) {
  return wrap.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
}

function caretOffset(el: HTMLElement): number {
  const sel = getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return -1;
  const range = sel.getRangeAt(0).cloneRange();
  range.selectNodeContents(el);
  range.setEnd(sel.focusNode!, sel.focusOffset);
  return range.toString().length;
}

function caretToEnd(el: HTMLElement) {
  const sel = getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function caretToStart(el: HTMLElement) {
  const sel = getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

// 结构变化（增删行列）后 DOM 会重建，按位置找回表格并聚焦
// （dispatch 之后 DOM 已同步更新，直接聚焦即可；不用 requestAnimationFrame，窗口不可见时它会被推迟）
function focusAfter(view: EditorView, tablePos: number, r: number, c: number) {
  for (const el of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-md-table-wrap"))) {
    try {
      if (view.posAtDOM(el) !== tablePos) continue;
    } catch {
      continue;
    }
    const t = cellEl(el, r, c) ?? cellEl(el, 0, 0);
    if (t) {
      t.focus();
      caretToEnd(t);
    }
    return;
  }
}

function revealSource(view: EditorView, wrap: HTMLElement, r: number, c: number) {
  const m = currentModel(view, wrap);
  if (!m) return;
  const cell = m.rows[r]?.cells[c];
  const anchor = Math.min(Math.max(cell ? cell.to : m.from + 1, m.from + 1), m.to - 1);
  view.focus();
  view.dispatch({ selection: { anchor }, scrollIntoView: true, effects: markFocused() });
}

// ---------- 增删行列、对齐 ----------

function insertRow(view: EditorView, wrap: HTMLElement, r: number, where: "above" | "below", focusCol = 0) {
  const m = !view.state.readOnly && currentModel(view, wrap);
  if (!m) return;
  const { changes, row } = insertRowChange(m, r, where);
  view.dispatch({ changes, userEvent: "input" });
  focusAfter(view, m.from, row, focusCol);
}

function deleteRow(view: EditorView, wrap: HTMLElement, r: number) {
  const m = !view.state.readOnly && currentModel(view, wrap);
  const changes = m && deleteRowChange(m, r);
  if (!m || !changes) return;
  view.dispatch({ changes, userEvent: "delete" });
  focusAfter(view, m.from, Math.min(r, m.rows.length - 2), 0);
}

function insertCol(view: EditorView, wrap: HTMLElement, c: number, side: "left" | "right") {
  const m = !view.state.readOnly && currentModel(view, wrap);
  if (!m) return;
  view.dispatch({ changes: insertColChanges(m, c, side), userEvent: "input" });
  focusAfter(view, m.from, 0, side === "right" ? c + 1 : c);
}

function deleteCol(view: EditorView, wrap: HTMLElement, c: number) {
  const m = !view.state.readOnly && currentModel(view, wrap);
  const changes = m && deleteColChanges(m, c);
  if (!m || !changes) return;
  view.dispatch({ changes, userEvent: "delete" });
  focusAfter(view, m.from, 0, Math.min(c, m.cols - 2));
}

function copyForExcel(view: EditorView, wrap: HTMLElement) {
  const m = currentModel(view, wrap);
  if (!m) return;
  const { text, html } = tableClipboard(m.rows.map((r) => Array.from({ length: m.cols }, (_, c) => r.cells[c]?.text ?? "")));
  copyToClipboard(text, html);
}

function formatTable(view: EditorView, wrap: HTMLElement) {
  const m = !view.state.readOnly && currentModel(view, wrap);
  const changes = m && formatTableChange(view.state, m);
  if (changes) view.dispatch({ changes, userEvent: "input.format" });
}

function setAlign(view: EditorView, wrap: HTMLElement, c: number, align: Align) {
  const m = !view.state.readOnly && currentModel(view, wrap);
  const changes = m && alignChange(m, c, align);
  if (changes) view.dispatch({ changes, userEvent: "input" });
}

// ---------- 右键菜单（见 menu.ts） ----------

export function tableMenuItems(readOnly: boolean, r: number, cols: number): MenuItem[] {
  const rw = !readOnly;
  return [
    { id: "table.rowAbove", label: "在上方插入行", icon: "between-horizontal-start", enabled: rw && r > 0 },
    { id: "table.rowBelow", label: "在下方插入行", icon: "between-horizontal-end", enabled: rw },
    { id: "table.deleteRow", label: "删除行", icon: "trash-2", enabled: rw && r > 0 },
    null,
    { id: "table.colLeft", label: "在左侧插入列", icon: "between-vertical-start", enabled: rw },
    { id: "table.colRight", label: "在右侧插入列", icon: "between-vertical-end", enabled: rw },
    { id: "table.deleteCol", label: "删除列", icon: "trash-2", enabled: rw && cols > 1 },
    null,
    { id: "table.alignLeft", label: "左对齐", icon: "text-align-start", enabled: rw },
    { id: "table.alignCenter", label: "居中", icon: "text-align-center", enabled: rw },
    { id: "table.alignRight", label: "右对齐", icon: "text-align-end", enabled: rw },
    null,
    { id: "table.copyExcel", label: "复制为 Excel 表格", icon: "sheet" },
    { id: "table.format", label: "整理表格源码（对齐竖线）", icon: "wand-sparkles", enabled: rw },
    { id: "table.source", label: rw ? "编辑源码" : "查看源码", icon: "code-xml" },
  ];
}

export function runTableCommand(view: EditorView, wrap: HTMLElement, r: number, c: number, id: string) {
  switch (id) {
    case "table.rowAbove": return insertRow(view, wrap, r, "above", c);
    case "table.rowBelow": return insertRow(view, wrap, r, "below", c);
    case "table.deleteRow": return deleteRow(view, wrap, r);
    case "table.colLeft": return insertCol(view, wrap, c, "left");
    case "table.colRight": return insertCol(view, wrap, c, "right");
    case "table.deleteCol": return deleteCol(view, wrap, c);
    case "table.alignLeft": return setAlign(view, wrap, c, "left");
    case "table.alignCenter": return setAlign(view, wrap, c, "center");
    case "table.alignRight": return setAlign(view, wrap, c, "right");
    case "table.copyExcel": return copyForExcel(view, wrap);
    case "table.format": return formatTable(view, wrap);
    case "table.source": return revealSource(view, wrap, r, c);
  }
}
