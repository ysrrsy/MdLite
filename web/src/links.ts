// Ctrl+单击链接：#锚点 在文档里跳到对应标题，其他链接交给外壳处理

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { openLink } from "./bridge";

export function followLink(view: EditorView, href: string) {
  if (!href.startsWith("#")) {
    openLink(href);
    return;
  }
  const pos = findHeading(view.state, href.slice(1));
  if (pos != null) view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }) });
}

// 和 GitHub 一样由标题生成锚点：转小写，去掉标点，空格换成 -
export function slugify(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

// 标题的纯文本：去掉 # 标记、链接地址和常见的行内格式符号
function headingText(src: string, setext: boolean): string {
  const s = setext ? src.split("\n")[0] : src.replace(/^\s{0,3}#{1,6}[ \t]*/, "").replace(/[ \t]+#+[ \t]*$/, "");
  return s
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b || a)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|~~|==|[*`]/g, "")
    .trim();
}

const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

/// 找到锚点对应的标题位置。同时认标题原文（Obsidian 的写法，如 #我的%20标题）和 GitHub 风格的锚点
/// （重名标题依次加 -1、-2）。
export function findHeading(state: EditorState, anchor: string): number | null {
  let target = anchor;
  try {
    target = decodeURIComponent(anchor);
  } catch {}
  const wanted = target.trim().toLowerCase();
  const wantedSlug = slugify(target);
  const tree = ensureSyntaxTree(state, state.doc.length, 500) ?? syntaxTree(state);
  const seen = new Map<string, number>();
  let found: number | null = null;
  tree.iterate({
    enter(n) {
      if (found != null) return false;
      const setext = n.name.startsWith("SetextHeading");
      if (!setext && !n.name.startsWith("ATXHeading")) return CONTAINERS.has(n.name);
      const text = headingText(state.sliceDoc(n.from, n.to), setext);
      let slug = slugify(text);
      const count = seen.get(slug) ?? 0;
      seen.set(slug, count + 1);
      if (count > 0) slug += "-" + count;
      if (text.toLowerCase() === wanted || slug === wantedSlug) found = n.from;
      return false;
    },
  });
  return found;
}
