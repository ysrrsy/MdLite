import { describe, expect, it } from "vitest";
import { minimalChange } from "../src/textDiff";

const apply = (a: string, b: string) => {
  const c = minimalChange(a, b);
  return c ? a.slice(0, c.from) + c.insert + a.slice(c.to) : a;
};

describe("minimalChange", () => {
  it("内容相同时不产生修改", () => expect(minimalChange("abc", "abc")).toBeNull());

  it("只替换中间变化的部分", () => {
    expect(minimalChange("hello world", "hello brave world")).toEqual({ from: 6, to: 6, insert: "brave " });
    expect(minimalChange("第一行\n第二行\n第三行", "第一行\n改过的\n第三行")).toEqual({ from: 4, to: 7, insert: "改过的" });
  });

  it("开头、结尾、整篇的改动", () => {
    expect(minimalChange("abc", "xabc")).toEqual({ from: 0, to: 0, insert: "x" });
    expect(minimalChange("abc", "ab")).toEqual({ from: 2, to: 3, insert: "" });
    expect(minimalChange("", "new")).toEqual({ from: 0, to: 0, insert: "new" });
    expect(minimalChange("old", "")).toEqual({ from: 0, to: 3, insert: "" });
  });

  it("重复字符时前后缀不重叠", () => {
    expect(apply("aaa", "aa")).toBe("aa");
    expect(apply("abab", "ab")).toBe("ab");
    expect(apply("a\n\nb", "a\n\n\nb")).toBe("a\n\n\nb");
  });
});
