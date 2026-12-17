// 编辑器的扩展配置（main.ts 和测试共用，保证测试的就是实际运行的配置）

import { Compartment, EditorState, Extension } from "@codemirror/state";
import { EditorView, drawSelection, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { languages } from "@codemirror/language-data";

import { livePreview } from "./livePreview";
import { tableField } from "./tableWidget";
import { sourceMode } from "./sourceMode";
import { focusTracking } from "./focus";
import { spreadsheetPaste } from "./excel";
import { wordCount } from "./wordCount";
import { mathBlockField } from "./math";
import { mermaidField } from "./mermaid";
import { formatKeymap } from "./format";
import { selectionTweaks } from "./selection";

// 代码块高亮：官方语言包里的 140 多种语言，用到哪种才加载哪种（打包成单独的文件）。
// 再补几个常见、但语言包里没有的写法。
const byName = (name: string) => languages.find((l) => l.name === name)!;
const extraAliases: [string, string[]][] = [
  ["Python", ["py"]],
  ["PowerShell", ["ps1", "pwsh", "ps"]],
  ["VB.NET", ["vb", "vba", "vbnet"]],
  ["Octave", ["matlab"]],
];
export const codeLanguages = [
  ...extraAliases.map(([name, [first, ...rest]]) => LanguageDescription.of({ name: first, alias: rest, load: () => byName(name).load() })),
  ...languages,
];

const highlight = HighlightStyle.define([
  { tag: t.processingInstruction, class: "tok-mark" },
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], class: "tok-keyword" },
  { tag: [t.string, t.special(t.string), t.regexp], class: "tok-string" },
  { tag: [t.number, t.bool, t.null, t.atom], class: "tok-number" },
  { tag: [t.comment, t.lineComment, t.blockComment], class: "tok-comment" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.standard(t.variableName), t.macroName], class: "tok-fn" },
  { tag: [t.special(t.variableName), t.self, t.labelName], class: "tok-type" },
  { tag: [t.tagName, t.definitionKeyword, t.moduleKeyword], class: "tok-keyword" },
  { tag: [t.attributeName, t.definition(t.variableName)], class: "tok-prop" },
  { tag: [t.meta, t.annotation], class: "tok-mark" },
  { tag: [t.typeName, t.className], class: "tok-type" },
  { tag: t.propertyName, class: "tok-prop" },
  { tag: t.url, class: "tok-url" },
]);

// 只读打开（编码无法无损保存、只读文件）；外部修改重新载入时可能切换
const readOnlyConf = new Compartment();

export function setReadOnly(view: EditorView, readOnly: boolean) {
  if (view.state.readOnly !== readOnly) view.dispatch({ effects: readOnlyConf.reconfigure(EditorState.readOnly.of(readOnly)) });
}

export function editorExtensions(opts: { readOnly?: boolean } = {}): Extension[] {
  return [
    history(),
    drawSelection(),
    selectionTweaks,
    EditorView.lineWrapping,
    placeholder("空文档"),
    markdown({ base: markdownLanguage, codeLanguages }),
    syntaxHighlighting(highlight),
    search({ top: true }),
    formatKeymap,
    keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    sourceMode,
    focusTracking,
    tableField,
    mathBlockField,
    mermaidField,
    livePreview,
    spreadsheetPaste,
    wordCount,
    EditorView.contentAttributes.of({ spellcheck: "false", lang: "zh-CN" }),
    readOnlyConf.of(EditorState.readOnly.of(!!opts.readOnly)),
  ];
}
