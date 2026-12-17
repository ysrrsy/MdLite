import { WidgetType } from "@codemirror/view";

// Obsidian callout：> [!note] 标题
export const CALLOUT_RE = /^(\s*>\s?)\[!([\w-]+)\]([+-]?)[ \t]?(.*)$/;

const ALIASES: Record<string, string> = {
  summary: "abstract", tldr: "abstract",
  hint: "tip", important: "tip",
  check: "success", done: "success",
  help: "question", faq: "question",
  caution: "warning", attention: "warning",
  fail: "failure", missing: "failure",
  error: "danger",
  cite: "quote",
};

const ICONS: Record<string, string> = {
  note: "✎", abstract: "☰", info: "ℹ", todo: "☑", tip: "✦", success: "✔",
  question: "?", warning: "!", failure: "✖", danger: "⚡", bug: "✱", example: "≡", quote: "❝",
};

export function calloutKind(type: string): string {
  const t = type.toLowerCase();
  const k = ALIASES[t] ?? t;
  return k in ICONS ? k : "note";
}

export class CalloutTitleWidget extends WidgetType {
  constructor(readonly type: string, readonly showName: boolean) {
    super();
  }

  eq(o: CalloutTitleWidget) {
    return o.type === this.type && o.showName === this.showName;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-callout-head";
    const icon = document.createElement("span");
    icon.className = "cm-callout-icon";
    icon.textContent = ICONS[calloutKind(this.type)];
    span.appendChild(icon);
    if (this.showName) {
      const name = document.createElement("span");
      name.textContent = this.type.charAt(0).toUpperCase() + this.type.slice(1).toLowerCase();
      span.appendChild(name);
    }
    return span;
  }

  ignoreEvent() {
    return false;
  }
}
