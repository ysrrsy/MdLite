// 和 Excel 等表格软件互通：粘贴表格区域生成 Markdown 表格，表格复制回 Excel。

import { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { renderInline } from "./inline";
import { insertBlockSpec } from "./format";

/// 解析 Excel 复制出来的制表符分隔文本。含制表符、换行或引号的格子会被 Excel 用双引号包起来。
export function parseTsv(text: string): string[][] {
  text = text.replace(/\r\n?/g, "\n");
  if (text.endsWith("\n")) text = text.slice(0, -1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === "\t") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/// 剪贴板里是不是表格软件复制出来的区域（至少两列）。
/// 只认同时带 HTML 表格的内容，避免把普通文本里的制表符误当成表格。
export function spreadsheetGrid(data: DataTransfer | null): string[][] | null {
  if (!data) return null;
  const text = data.getData("text/plain");
  if (!text || !/<table[\s>]/i.test(data.getData("text/html"))) return null;
  const grid = parseTsv(text);
  return Math.max(...grid.map((r) => r.length)) >= 2 ? grid : null;
}

/// 粘贴到表格格子里时，是否要按区域填充（多于一个格子）
export function cellPasteGrid(data: DataTransfer | null): string[][] | null {
  if (!data) return null;
  const text = data.getData("text/plain");
  if (!text || !(/<table[\s>]/i.test(data.getData("text/html")) || text.includes("\t"))) return null;
  const grid = parseTsv(text);
  return grid.length > 1 || grid[0].length > 1 ? grid : null;
}

/// 格子内容转成 Markdown：竖线转义，格子里的换行用 <br>
export const toCellSource = (s: string) => s.trim().replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|");

const isNumeric = (s: string) => /\d/.test(s) && /^[-+(]?[$¥€£]?\s*[\d,]*\.?\d*%?\)?$/.test(s);

/// 第一行作为表头生成 Markdown 表格；整列都是数字的列右对齐
export function gridToMarkdown(grid: string[][]): string {
  const cols = Math.max(...grid.map((r) => r.length));
  const rows = grid.map((r) => Array.from({ length: cols }, (_, c) => toCellSource(r[c] ?? "")));
  const body = rows.slice(1);
  const numeric = (c: number) => body.some((r) => r[c] !== "") && body.every((r) => r[c] === "" || isNumeric(r[c]));
  const line = (cells: string[]) => "| " + cells.join(" | ") + " |";
  const delim = "|" + Array.from({ length: cols }, (_, c) => (numeric(c) ? "---:" : "---")).join("|") + "|";
  return [line(rows[0]), delim, ...body.map(line)].join("\n");
}

const NO_TABLE_HERE = new Set(["Table", "FencedCode", "CodeBlock", "Blockquote", "HTMLBlock"]);

/// 在 from..to 处插入一张表格，前后补上必要的空行
export function insertTableSpec(state: EditorState, from: number, to: number, table: string): TransactionSpec {
  return insertBlockSpec(state, from, to, table, { userEvent: "input.paste" });
}

// 在正文里粘贴表格区域 → Markdown 表格。表格、代码块、引用块里照常粘贴。
export const spreadsheetPaste = EditorView.domEventHandlers({
  paste(e, view) {
    if (view.state.readOnly) return false;
    const grid = spreadsheetGrid(e.clipboardData);
    if (!grid) return false;
    const { from, to } = view.state.selection.main;
    // 电脑忙时语法树可能还没分析到光标这里，先确保分析完，否则会把代码块误当成正文
    const tree = ensureSyntaxTree(view.state, to, 200) ?? syntaxTree(view.state);
    for (let n: any = tree.resolveInner(from, -1); n; n = n.parent) if (NO_TABLE_HERE.has(n.name)) return false;
    e.preventDefault();
    view.dispatch(insertTableSpec(view.state, from, to, gridToMarkdown(grid)));
    return true;
  },
});

// ---------- 复制回 Excel ----------

// 格子源码 → 纯文本（去掉加粗、链接等格式，<br> 变成换行）
function plainText(src: string): string {
  const div = document.createElement("div");
  div.innerHTML = renderInline(src.replace(/\\\|/g, "|"));
  div.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return div.textContent ?? "";
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/// 表格（各格源码）→ 剪贴板内容：制表符分隔的文本 + HTML 表格，Excel 两种都认
export function tableClipboard(rows: string[][]): { text: string; html: string } {
  const plain = rows.map((r) => r.map(plainText));
  const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  const text = plain.map((r) => r.map(tsvCell).join("\t")).join("\r\n") + "\r\n";
  const html =
    "<table>" +
    plain.map((r) => "<tr>" + r.map((s) => "<td>" + escapeHtml(s).replace(/\n/g, "<br>") + "</td>").join("") + "</tr>").join("") +
    "</table>";
  return { text, html };
}

export function copyToClipboard(text: string, html?: string) {
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData!.setData("text/plain", text);
    if (html !== undefined) e.clipboardData!.setData("text/html", html);
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
}
