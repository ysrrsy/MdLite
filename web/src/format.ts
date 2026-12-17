// 文本格式、段落设置、插入：右键菜单和快捷键共用的编辑命令。
// 都写成纯函数（EditorState → TransactionSpec），方便测试。每个命令单独算一步撤销。

import { ChangeSpec, EditorSelection, EditorState, Line, Prec, SelectionRange, TransactionSpec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { deleteLine, isolateHistory } from "@codemirror/commands";
import { findInlineMath } from "./math";

type Tree = ReturnType<typeof syntaxTree>;
type Node = ReturnType<Tree["resolveInner"]>;

const tree = (state: EditorState, upto: number): Tree => ensureSyntaxTree(state, upto, 200) ?? syntaxTree(state);

const done = (spec: TransactionSpec): TransactionSpec => ({
  ...spec,
  scrollIntoView: true,
  userEvent: "input.format",
  annotations: isolateHistory.of("full"),
});

// ---------- 行首：引用、列表、标题 ----------

export interface LineInfo {
  quote: number; // 引用前缀（"> "，可以多层）结束处，相对行首
  listFrom: number; // 列表标记开始处（引用之后的缩进保留）
  listTo: number; // 列表标记（含任务框）结束处
  list: "" | "bullet" | "ordered" | "task";
  checked: boolean;
  taskBox: number; // 任务框里那个字符的位置，没有任务框时为 -1
  headTo: number; // 标题标记结束处，也就是正文开始的地方
  heading: number;
}

const QUOTE_RE = /^(?:[ \t]*>[ \t]?)*/;
const BULLET_RE = /^[-*+](?:[ \t]+|$)/;
const ORDERED_RE = /^\d{1,9}[.)](?:[ \t]+|$)/;
const TASK_RE = /^\[([ xX])\](?:[ \t]+|$)/;
const HEADING_RE = /^(#{1,6})(?:[ \t]+|$)/;

export function parseLine(text: string): LineInfo {
  const quote = QUOTE_RE.exec(text)![0].length;
  const listFrom = quote + /^[ \t]*/.exec(text.slice(quote))![0].length;
  let i = listFrom;
  let list: LineInfo["list"] = "";
  let m: RegExpExecArray | null;
  if ((m = BULLET_RE.exec(text.slice(i)))) list = "bullet";
  else if ((m = ORDERED_RE.exec(text.slice(i)))) list = "ordered";
  if (m) i += m[0].length;
  let checked = false;
  let taskBox = -1;
  if (list && (m = TASK_RE.exec(text.slice(i)))) {
    list = "task";
    checked = m[1] !== " ";
    taskBox = i + 1;
    i += m[0].length;
  }
  const listTo = i;
  let heading = 0;
  if ((m = HEADING_RE.exec(text.slice(i)))) {
    heading = m[1].length;
    i += m[0].length;
  }
  return { quote, listFrom, listTo, list, checked, taskBox, headTo: i, heading };
}

export type BlockKind = "body" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "bullet" | "ordered" | "task";

export function blockKind(info: LineInfo): BlockKind {
  if (info.heading) return `h${info.heading}` as BlockKind;
  return info.list || "body";
}

const isBlank = (line: Line) => line.text.slice(QUOTE_RE.exec(line.text)![0].length).trim() === "";

/// 选区涉及的行（选区结束在某行行首时不算那一行）
function selectedLines(state: EditorState, ranges: readonly SelectionRange[] = state.selection.ranges): Line[] {
  const seen = new Set<number>();
  const out: Line[] = [];
  for (const r of ranges) {
    const first = state.doc.lineAt(r.from).number;
    let last = state.doc.lineAt(r.to).number;
    if (last > first && state.doc.line(last).from === r.to) last--;
    for (let n = first; n <= last; n++)
      if (!seen.has(n)) {
        seen.add(n);
        out.push(state.doc.line(n));
      }
  }
  return out.sort((a, b) => a.from - b.from);
}

// 修改行首后，光标和选区跟着移到新标记的后面
function lineChanges(state: EditorState, changes: ChangeSpec[]): TransactionSpec {
  const set = state.changes(changes);
  return done({ changes: set, selection: state.selection.map(set, 1) });
}

// 段落格式作用的行：选中的非空行；都是空行时取第一行（设好标记，接着输入）
function blockTargets(lines: Line[]): Line[] {
  const targets = lines.filter((l) => !isBlank(l));
  return targets.length ? targets : lines.slice(0, 1);
}

// 有字的各行（只有 ">" 的也算）是否都在引用里
function allQuoted(lines: Line[]): boolean {
  const filled = lines.filter((l) => l.text.trim() !== "");
  return (filled.length ? filled : lines).every((l) => /^[ \t]*>/.test(l.text));
}

/// 选中各行共同的段落格式（不一致时为 null）和是否都在引用里，用来在菜单里打勾。
/// 和 setBlock、toggleQuote 看的是同样的行，所以打了勾的项再点一次就是去掉。
export function blockState(state: EditorState): { kind: BlockKind | null; quote: boolean } {
  const lines = selectedLines(state);
  const kinds = new Set(blockTargets(lines).map((l) => blockKind(parseLine(l.text))));
  return { kind: kinds.size === 1 ? [...kinds][0] : null, quote: allQuoted(lines) };
}

/// 把选中的各行设成正文、标题、无序/有序/任务列表。各行已经都是这种时，变回正文。
export function setBlock(state: EditorState, kind: BlockKind): TransactionSpec {
  const targets = blockTargets(selectedLines(state));
  const infos = targets.map((l) => parseLine(l.text));
  const target = kind !== "body" && infos.every((info) => blockKind(info) === kind) ? "body" : kind;
  const changes: ChangeSpec[] = [];
  let n = 1;
  targets.forEach((line, i) => {
    const info = infos[i];
    const marker =
      target === "body"
        ? ""
        : target === "bullet"
          ? "- "
          : target === "task"
            ? "- [ ] "
            : target === "ordered"
              ? `${n++}. `
              : "#".repeat(+target.slice(1)) + " ";
    const from = line.from + info.listFrom;
    const to = line.from + info.headTo;
    if (state.sliceDoc(from, to) !== marker) changes.push({ from, to, insert: marker });
  });
  return lineChanges(state, changes);
}

/// 引用：各行都已在引用里时去掉一层 ">"，否则每行加上 "> "（中间的空行也加，引用不断开）
export function toggleQuote(state: EditorState): TransactionSpec {
  const lines = selectedLines(state);
  const all = allQuoted(lines);
  const changes: ChangeSpec[] = [];
  for (const l of lines) {
    if (all) {
      const m = /^[ \t]*>[ \t]?/.exec(l.text);
      if (m) changes.push({ from: l.from, to: l.from + m[0].length });
    } else changes.push({ from: l.from, insert: l.text.trim() === "" ? ">" : "> " });
  }
  return lineChanges(state, changes);
}

/// 和 Obsidian 的 Ctrl+Enter 一样：普通行 → "- [ ] "，列表项加上任务框，任务框在勾选和未勾选之间切换
export function toggleTask(state: EditorState): TransactionSpec {
  const lines = selectedLines(state);
  const changes: ChangeSpec[] = [];
  for (const line of lines) {
    if (lines.length > 1 && isBlank(line)) continue;
    const info = parseLine(line.text);
    if (info.list === "task") {
      const at = line.from + info.taskBox;
      changes.push({ from: at, to: at + 1, insert: info.checked ? " " : "x" });
    } else if (info.list) {
      changes.push({ from: line.from + info.listTo, insert: /\s$/.test(line.text.slice(0, info.listTo)) ? "[ ] " : " [ ] " });
    } else {
      changes.push({ from: line.from + info.listFrom, to: line.from + info.headTo, insert: "- [ ] " });
    }
  }
  return lineChanges(state, changes);
}

// ---------- 行内格式 ----------

export type InlineKind = "bold" | "italic" | "strike" | "highlight" | "code" | "math";

const MARKS: Record<InlineKind, string> = { bold: "**", italic: "*", strike: "~~", highlight: "==", code: "`", math: "$" };
// 由语法树识别的格式：节点名和其中标记的节点名
const NODES: Partial<Record<InlineKind, [string, string]>> = {
  bold: ["StrongEmphasis", "EmphasisMark"],
  italic: ["Emphasis", "EmphasisMark"],
  strike: ["Strikethrough", "StrikethroughMark"],
  code: ["InlineCode", "CodeMark"],
};
const HIGHLIGHT_RE = /==([^=\n]+)==/g;

interface Span {
  from: number;
  to: number;
  open: number; // 开头标记的长度
  close: number; // 结尾标记的长度
}

function nodeSpan(n: Node, mark: string): Span | null {
  const marks = n.getChildren(mark);
  if (marks.length < 2 || marks[0].from !== n.from || marks[marks.length - 1].to !== n.to) return null;
  return { from: n.from, to: n.to, open: marks[0].to - n.from, close: n.to - marks[marks.length - 1].from };
}

/// 包住 from..to 的同类格式（同一行内）。只有光标时，光标要在格式里面，挨着边上不算。
export function findSpan(state: EditorState, kind: InlineKind, from: number, to: number): Span | null {
  const covers = (f: number, t: number) => (from === to ? f < from && t > to : f <= from && t >= to);
  const node = NODES[kind];
  if (node) {
    const t = tree(state, to);
    for (const side of [1, -1] as const)
      for (let n: Node | null = t.resolveInner(from, side); n; n = n.parent) {
        if (n.name !== node[0] || !covers(n.from, n.to)) continue;
        const span = nodeSpan(n, node[1]);
        if (span) return span;
      }
    return null;
  }
  const line = state.doc.lineAt(from);
  if (to > line.to) return null;
  const found =
    kind === "math"
      ? findInlineMath(line.text)
      : Array.from(line.text.matchAll(HIGHLIGHT_RE), (m) => ({ from: m.index!, to: m.index! + m[0].length }));
  const len = MARKS[kind].length;
  for (const r of found) if (covers(line.from + r.from, line.from + r.to)) return { from: line.from + r.from, to: line.from + r.to, open: len, close: len };
  return null;
}

/// 选区按行拆成几段：去掉行首的引用/列表/标题标记和首尾空白（"** 文字**" 在 Markdown 里不算加粗）
function segments(state: EditorState, from: number, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let pos = from; pos <= to; ) {
    const line = state.doc.lineAt(pos);
    let f = Math.max(from, line.from + parseLine(line.text).headTo);
    let t = Math.min(to, line.to);
    while (f < t && /\s/.test(state.sliceDoc(f, f + 1))) f++;
    while (t > f && /\s/.test(state.sliceDoc(t - 1, t))) t--;
    if (f < t) out.push({ from: f, to: t });
    pos = line.to + 1;
  }
  return out;
}

function mapRange(range: SelectionRange, set: ReturnType<EditorState["changes"]>) {
  const from = set.mapPos(range.from, 1);
  const to = Math.max(from, set.mapPos(range.to, -1));
  return range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
}

function removeSpans(state: EditorState, spans: Span[], range: SelectionRange) {
  const seen = new Set<number>();
  const changes: ChangeSpec[] = [];
  for (const s of spans)
    if (!seen.has(s.from)) {
      seen.add(s.from);
      changes.push({ from: s.from, to: s.from + s.open }, { from: s.to - s.close, to: s.to });
    }
  const set = state.changes(changes);
  return { changes: set, range: mapRange(range, set) };
}

/// 加上或去掉一种行内格式：已经在这种格式里就去掉，否则用标记包起来；跨多行时逐行包
export function toggleInline(state: EditorState, kind: InlineKind): TransactionSpec {
  const mark = MARKS[kind];
  return done(
    state.changeByRange((range) => {
      const segs = range.empty ? [] : segments(state, range.from, range.to);
      if (!segs.length) {
        const pos = range.head;
        const span = findSpan(state, kind, pos, pos);
        if (span) return removeSpans(state, [span], range);
        // 刚插入的一对空标记，再执行一次就去掉
        if (state.sliceDoc(pos - mark.length, pos + mark.length) === mark + mark)
          return { changes: { from: pos - mark.length, to: pos + mark.length }, range: EditorSelection.cursor(pos - mark.length) };
        return { changes: { from: pos, insert: mark + mark }, range: EditorSelection.cursor(pos + mark.length) };
      }
      const spans = segs.map((s) => findSpan(state, kind, s.from, s.to));
      if (spans.every((s) => s)) return removeSpans(state, spans as Span[], range);
      const changes: ChangeSpec[] = [];
      segs.forEach((s, i) => {
        if (!spans[i]) changes.push({ from: s.from, insert: mark }, { from: s.to, insert: mark });
      });
      const set = state.changes(changes);
      return { changes: set, range: mapRange(range, set) };
    }),
  );
}

/// 选区（或光标处）是否已经是这种格式，用来在菜单里打勾
export function inlineActive(state: EditorState, kind: InlineKind): boolean {
  const r = state.selection.main;
  const segs = r.empty ? [] : segments(state, r.from, r.to);
  if (!segs.length) return !!findSpan(state, kind, r.head, r.head);
  return segs.every((s) => findSpan(state, kind, s.from, s.to));
}

const CLEARABLE: Record<string, string> = { StrongEmphasis: "EmphasisMark", Emphasis: "EmphasisMark", Strikethrough: "StrikethroughMark", InlineCode: "CodeMark" };

/// 清除格式：去掉选区里（只有光标时是光标所在处）的加粗、斜体、删除线、行内代码和高亮标记，文字保留
export function clearFormat(state: EditorState): TransactionSpec {
  return done(
    state.changeByRange((range) => {
      const hits = (f: number, t: number) => (range.empty ? f < range.from && t > range.to : f < range.to && t > range.from);
      const spans: Span[] = [];
      tree(state, range.to).iterate({
        from: range.from,
        to: range.to,
        enter(n) {
          if (n.name === "FencedCode" || n.name === "CodeBlock") return false;
          const mark = CLEARABLE[n.name];
          const span = mark && hits(n.from, n.to) && nodeSpan(n.node, mark);
          if (span) spans.push(span);
        },
      });
      for (let pos = range.from; pos <= range.to; ) {
        const line = state.doc.lineAt(pos);
        for (const m of line.text.matchAll(HIGHLIGHT_RE)) {
          const f = line.from + m.index!;
          if (hits(f, f + m[0].length)) spans.push({ from: f, to: f + m[0].length, open: 2, close: 2 });
        }
        pos = line.to + 1;
      }
      if (!spans.length) return { range };
      return removeSpans(state, spans, range);
    }),
  );
}

// ---------- 插入 ----------

/// 在 from..to 处插入独占几行的内容，前后按需补空行。
/// cursor 是插入后光标在 block 里的位置，默认放在末尾（表格、公式等会立即显示成渲染后的样子）。
export function insertBlockSpec(
  state: EditorState,
  from: number,
  to: number,
  block: string,
  opts: { cursor?: number; userEvent?: string } = {},
): TransactionSpec {
  const doc = state.doc;
  const first = doc.lineAt(from);
  const last = doc.lineAt(to);
  const before = doc.sliceString(first.from, from);
  const after = doc.sliceString(to, last.to);
  let lead = "";
  if (before.trim()) lead = "\n\n";
  else if (first.number > 1 && doc.line(first.number - 1).text.trim()) lead = "\n";
  let trail = "";
  if (after.trim()) trail = "\n\n";
  else if (last.number < doc.lines && doc.line(last.number + 1).text.trim()) trail = "\n";
  return {
    changes: { from, to, insert: lead + block + trail },
    selection: { anchor: from + lead.length + (opts.cursor ?? block.length) },
    scrollIntoView: true,
    userEvent: opts.userEvent ?? "input",
  };
}

const TABLE = "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |";
const MERMAID = "```mermaid\nflowchart TD\n    A[开始] --> B[结束]\n```";

export type InsertKind = "table" | "code" | "math" | "mermaid" | "hr" | "callout";

/// 插入块级内容。代码块、公式块、提示块会把选中的行包进去；其他的插在当前行后面，不拆开正在写的段落。
export function insertBlock(state: EditorState, kind: InsertKind, calloutType = "note"): TransactionSpec {
  const r = state.selection.main;
  if (kind === "code" || kind === "math" || kind === "callout") {
    const fence = kind === "code" ? "```" : "$$";
    if (!r.empty) {
      const lines = selectedLines(state, [r]);
      const text = lines.map((l) => l.text);
      const block =
        kind === "callout"
          ? `> [!${calloutType}]\n` + text.map((l) => (l.trim() ? "> " + l : ">")).join("\n")
          : `${fence}\n${text.join("\n")}\n${fence}`;
      // 代码块：光标停在开头的 ``` 后面，可以接着写语言名
      return done(insertBlockSpec(state, lines[0].from, lines[lines.length - 1].to, block, { cursor: kind === "code" ? 3 : undefined }));
    }
    const block = kind === "callout" ? `> [!${calloutType}]\n> ` : `${fence}\n\n${fence}`;
    const at = blockPos(state, r);
    return done(insertBlockSpec(state, at, at, block, { cursor: kind === "callout" ? block.length : fence.length + 1 }));
  }
  const block = kind === "table" ? TABLE : kind === "mermaid" ? MERMAID : "---";
  const at = blockPos(state, r);
  return done(insertBlockSpec(state, at, at, block));
}

const isBlankAt = (state: EditorState, pos: number) => state.doc.lineAt(pos).text.trim() === "";

// 块插在哪里：空行上就插在光标处，否则插在当前行（或选区最后一行）的末尾
function blockPos(state: EditorState, r: SelectionRange) {
  return r.empty && isBlankAt(state, r.head) ? r.head : state.doc.lineAt(r.to).to;
}

/// 插入链接：选中的文字作为链接文字 [文字](|)；选中的是网址时生成 [|](网址)；什么都没选时生成 [|]()
export function insertLink(state: EditorState): TransactionSpec {
  const r = state.selection.main;
  const text = state.sliceDoc(r.from, r.to);
  if (/^(https?:\/\/|mailto:|www\.)\S+$/i.test(text.trim()))
    return done({ changes: { from: r.from, to: r.to, insert: `[](${text.trim()})` }, selection: { anchor: r.from + 1 } });
  return done({ changes: { from: r.from, to: r.to, insert: `[${text}]()` }, selection: { anchor: r.from + (text ? text.length + 3 : 1) } });
}

// ---------- 快捷键（和 Obsidian 的默认快捷键一致；标题用 Ctrl+1～6，和 Typora 一样） ----------

const edit = (f: (s: EditorState) => TransactionSpec) => (view: EditorView) => {
  if (view.state.readOnly) return false;
  view.dispatch(f(view.state));
  return true;
};

export const formatKeymap = Prec.high(
  keymap.of([
    { key: "Mod-b", run: edit((s) => toggleInline(s, "bold")) },
    { key: "Mod-i", run: edit((s) => toggleInline(s, "italic")) },
    { key: "Mod-k", run: edit(insertLink) },
    { key: "Mod-Enter", run: edit(toggleTask) },
    { key: "Mod-d", run: deleteLine },
    ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: `Mod-${n}`, run: edit((s) => setBlock(s, `h${n}` as BlockKind)) })),
  ]),
);
