// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { findHeading, slugify } from "../src/links";
import { resolveDocUrl, unwrapUrl } from "../src/bridge";

const doc = [
  "# 概览", // 1
  "",
  "## Getting Started!", // 3
  "",
  "## 笔记 目录", // 5
  "",
  "## 重复", // 7
  "",
  "## 重复", // 9
  "",
  "Setext 标题", // 11
  "---",
  "",
  "### **加粗** 与 `代码`", // 14
  "",
  "- 列表里的文字 #不是标题",
].join("\n");

const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
const lineOf = (anchor: string) => {
  const pos = findHeading(state, anchor);
  return pos == null ? null : state.doc.lineAt(pos).number;
};

describe("文内锚点", () => {
  it.each([
    ["概览", 1],
    ["getting-started", 3], // GitHub 风格
    ["Getting%20Started!", 3], // Obsidian 风格：标题原文
    ["笔记-目录", 5],
    ["笔记%20目录", 5],
    ["重复", 7],
    ["重复-1", 9], // 重名标题依次加 -1
    ["setext-标题", 11],
    ["加粗-与-代码", 14], // 去掉行内格式符号
  ])("#%s → 第 %i 行", (anchor, line) => expect(lineOf(anchor)).toBe(line));

  it("找不到时不跳转", () => {
    expect(lineOf("不存在")).toBeNull();
    expect(lineOf("不是标题")).toBeNull();
  });

  it("slugify", () => {
    expect(slugify(" Hello, World! ")).toBe("hello-world");
    expect(slugify("snake_case 与 kebab-case")).toBe("snake_case-与-kebab-case");
    expect(slugify("中文：标题（2026）")).toBe("中文标题2026");
  });
});

describe("图片路径解析", () => {
  it("unwrapUrl 去掉尖括号和空白", () => {
    expect(unwrapUrl(" <示例_配图/图 1.png> ")).toBe("示例_配图/图 1.png");
    expect(unwrapUrl("a/b.png")).toBe("a/b.png");
  });

  it("外链与 data URL 保持原样", () => {
    expect(resolveDocUrl("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(resolveDocUrl("http://example.com/a.png")).toBe("http://example.com/a.png");
    expect(resolveDocUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
  });

  it("本地/相对路径编码到 mdlite-doc 自定义协议，保留 ../ 与中文和绝对路径", () => {
    const cases = [
      "示例_配图/第二页_示意图.png",
      "../charts/fig1.png",
      "<带空格 目录/图 1.png>",
      "C:/charts/fig1.png",
      "file:///C:/charts/fig%201.png",
      "01#笔记/图%2B1.png?v=1",
    ];
    for (const raw of cases) {
      const resolved = resolveDocUrl(raw);
      expect(resolved.startsWith("mdlite-doc://doc/__res?p=")).toBe(true);
      expect(decodeURIComponent(resolved.slice("mdlite-doc://doc/__res?p=".length))).toBe(unwrapUrl(raw));
    }
  });
});
