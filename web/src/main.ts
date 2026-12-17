import { EditorState, Text, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";

import { hasHost, initData, onHostMessage, post, sendFiles } from "./bridge";
import { editorExtensions, setReadOnly } from "./setup";
import { sourceMode, toggleSource } from "./sourceMode";
import { minimalChange } from "./textDiff";
import { trackContextMenu } from "./menu";

let view!: EditorView;
let original: Text; // 最近一次载入/保存时的内容，用来判断有没有改动
let pendingSave: Text | null = null;
let dirty = false;

function setDirty(d: boolean) {
  if (d === dirty) return;
  dirty = d;
  post({ type: "dirty", dirty });
}

// 有未保存的修改时，停下输入一会儿就把全文发给外壳备份，崩溃或断电后可以恢复
let backupTimer = 0;
function scheduleBackup() {
  clearTimeout(backupTimer);
  backupTimer = window.setTimeout(() => {
    if (dirty) post({ type: "backup", text: view.state.doc.toString() });
  }, 1500);
}

function save() {
  if (!dirty) return; // 没有改动就不写文件
  pendingSave = view.state.doc;
  post({ type: "save", text: pendingSave.toString() });
}

function createEditor(text: string, readOnly = false) {
  original = Text.of(text.split("\n"));
  view = new EditorView({
    parent: document.getElementById("app")!,
    state: EditorState.create({
      doc: original,
      extensions: [
        editorExtensions({ readOnly }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            setDirty(!u.state.doc.eq(original));
            scheduleBackup();
          }
          if (u.transactions.some((tr) => tr.effects.length) || u.startState.field(sourceMode) !== u.state.field(sourceMode))
            document.body.classList.toggle("source-mode", u.state.field(sourceMode));
        }),
      ],
    }),
  });
  // 窗口此时可能还没显示，requestAnimationFrame 会被推迟，所以用 setTimeout
  setTimeout(() => post({ type: "ready" }), 0);
}

onHostMessage((msg) => {
  if (msg.type === "open") {
    // 预热好的窗口收到要打开的文件
    if (!view) createEditor(msg.text, msg.readOnly);
    return;
  }
  if (!view) return;
  switch (msg.type) {
    case "saved":
      if (pendingSave) original = pendingSave;
      pendingSave = null;
      setDirty(!view.state.doc.eq(original));
      break;
    case "saveFailed":
      pendingSave = null;
      break;
    case "reload": {
      // 文件被外部程序修改（这里没有未保存的改动，或用户同意丢弃）。
      // 只替换变化的部分，光标和滚动位置保持不变。
      original = Text.of(msg.text.split("\n"));
      const change = minimalChange(view.state.doc.toString(), msg.text);
      if (change) view.dispatch({ changes: change, annotations: Transaction.addToHistory.of(false) });
      setReadOnly(view, !!msg.readOnly);
      setDirty(!view.state.doc.eq(original));
      break;
    }
    case "restore": {
      // 恢复上次没保存的修改（来自自动备份）。记入撤销历史，Ctrl+Z 可以撤回恢复
      const change = minimalChange(view.state.doc.toString(), msg.text);
      if (change) view.dispatch({ changes: change, userEvent: "input.restore" });
      break;
    }
  }
});

window.addEventListener(
  "keydown",
  (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey || !view) return;
    const k = e.key.toLowerCase();
    if (k === "s") {
      e.preventDefault();
      save();
    } else if (k === "/") {
      e.preventDefault();
      toggleSource(view);
    } else if (k === "w") {
      e.preventDefault();
      post({ type: "close" });
    } else if (((k === "f" && !view.hasFocus) || k === "h") && !(e.target as HTMLElement).closest("[data-r]")) {
      // Ctrl+H 和 Obsidian 一样打开查找替换（CodeMirror 的查找面板本来就带替换）
      e.preventDefault();
      openSearchPanel(view);
    }
  },
  true,
);

// 拖进窗口的文件交给外壳打开。CodeMirror 默认会读出文件内容插进文档，所以在捕获阶段先拦下来。
window.addEventListener(
  "dragover",
  (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  },
  true,
);
window.addEventListener(
  "drop",
  (e) => {
    const files = e.dataTransfer?.files;
    if (!files || !files.length) return;
    e.preventDefault();
    e.stopPropagation();
    sendFiles(files);
  },
  true,
);

trackContextMenu(() => view);

(window as any).mdlite = {
  getText: () => view.state.doc.toString(),
  isDirty: () => dirty,
};

const init = initData();
if (init) createEditor(init.text, init.readOnly);
else if (hasHost) post({ type: "loaded" }); // 告诉外壳：网页已就绪，可以发文件过来
else {
  // 在普通浏览器里调试
  fetch("sample.md")
    .then((r) => (r.ok ? r.text() : "# MdLite\n\n没有传入文件。"))
    .then((s) => createEditor(s.replace(/\r\n?/g, "\n")));
}
