// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { countWords } from "../src/wordCount";
import { openEditor, tick } from "./helpers";

describe("字数统计", () => {
  it("中文按字、英文和数字按词算", () => {
    expect(countWords("中文标题一")).toBe(5);
    expect(countWords("Hello world, it's 2026.")).toBe(4);
    expect(countWords("完成度 12.5% 和 1,234 个")).toBe(7); // 完成度、和、个 5 个字 + 12.5、1,234 两个数
  });

  it("链接只算显示的文字，不算地址和 HTML 标签", () => {
    expect(countWords("[文档](https://example.com/a/b) <br> 正文")).toBe(4);
  });

  it("右下角显示总字数，选中时显示选中的字数", async () => {
    const view = openEditor("# 标题\n\n正文内容");
    const el = view.dom.querySelector(".cm-wordcount")!;
    expect(el.textContent).toBe("6 字");
    view.dispatch({ selection: { anchor: 6, head: 10 } });
    await tick(400);
    expect(el.textContent).toBe("选中 4 / 6 字");
    view.destroy();
  });
});
