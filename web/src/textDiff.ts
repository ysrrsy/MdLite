// 两段文本之间的最小替换：前后相同的部分不动，只替换中间不同的那一段。
// 用于外部修改后重新载入，这样光标、滚动位置和其他位置的状态都不受影响。
export function minimalChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  if (start === a.length && start === b.length) return null;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}
