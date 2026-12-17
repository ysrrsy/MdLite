// @vitest-environment jsdom
// 打开文件、不做任何操作，文档必须保持原样（项目的核心承诺）

import { describe, expect, it } from "vitest";
import { openEditor, tick } from "./helpers";

const samples: Record<string, string> = {
  brokenImages: "# 标题\n\n前文 ![图](missing.png) 后文\n\n![[不存在.png]]\n\n![](sub/也没有.jpg)\n",
  table: "| 名称 | 数值 |\n|:---|---:|\n| a | 1 |\n| b | 2 |\n",
  callout: "> [!note] 标题\n> 内容 **加粗**\n",
  frontmatter: "---\ntitle: x\ntags: [a, b]\n---\n\n# 正文\n",
  tasks: "- [ ] 待办\n- [x] 完成\n",
  code: "```python\nprint('hi')\n```\n",
  math: "公式 $a*b*c$ 和 $x_1 + y_2$，价格 $100\n\n$$\n\\frac{1}{2}\n$$\n",
  mixed:"# H\n\n==高亮== [[双链|别名]] [链接](https://example.com) `code`\n\n---\n\n1. 一\n2. 二\n",
};

describe("打开即不改动", () => {
  for (const [name, text] of Object.entries(samples)) {
    it(name, async () => {
      const view = openEditor(text);
      // jsdom 不会真的加载图片，手动触发加载失败
      view.dom.querySelectorAll("img").forEach((img) => img.dispatchEvent(new Event("error")));
      await tick();
      expect(view.state.doc.toString()).toBe(text);
      view.destroy();
    });
  }
});
