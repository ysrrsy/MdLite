// 表格格子里的行内 Markdown → HTML（只读展示用，编辑时显示源码）

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderInline(src: string): string {
  // 先把行内代码抽出来，避免里面的符号被当成格式
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = escapeHtml(s);
  s = s
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`)
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/==(.+?)==/g, '<mark class="cm-highlight">$1</mark>')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => `<span class="cm-wikilink">${a ?? t}</span>`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, t, u) => `<span class="cm-link" data-href="${u}">${t}</span>`)
    .replace(/&lt;br\s*\/?&gt;/gi, "<br>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code class="cm-inline-code">${escapeHtml(codes[+i])}</code>`);
}
