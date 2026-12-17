// 与 C# 外壳之间的消息通道（WebView2 的 chrome.webview）。
// 在普通浏览器里调试时没有外壳，post 为空操作。

export type HostMessage =
  | { type: "open"; text: string; name: string; readOnly?: boolean }
  | { type: "reload"; text: string; readOnly?: boolean }
  | { type: "restore"; text: string }
  | { type: "saved" }
  | { type: "saveFailed" };

export interface InitData {
  text: string;
  name: string;
  readOnly?: boolean;
}

const webview = (window as any).chrome?.webview;

export const hasHost = !!webview;

export function post(msg: Record<string, unknown>) {
  webview?.postMessage(msg);
}

export function onHostMessage(cb: (msg: HostMessage) => void) {
  webview?.addEventListener("message", (e: MessageEvent) => cb(e.data as HostMessage));
}

export function initData(): InitData | null {
  return (window as any).__MDLITE_INIT__ ?? null;
}

// 拖进窗口的文件：把 File 对象一起发给外壳，外壳能拿到它们的完整路径
export function sendFiles(files: FileList) {
  webview?.postMessageWithAdditionalObjects?.({ type: "openFiles" }, files);
}

// 去掉 Markdown 链接/图片地址外层的尖括号（如 ![alt](<带空格 路径.png>)）
export function unwrapUrl(url: string): string {
  const s = url.trim();
  return s.startsWith("<") && s.endsWith(">") ? s.slice(1, -1).trim() : s;
}

// 本地/相对路径图片通过自定义安全协议交给外壳的 WebResourceRequested 解析
export function resolveDocUrl(url: string): string {
  const raw = unwrapUrl(url);
  if (!raw) return raw;
  if (/^(?:https?|data|blob):/i.test(raw)) return raw;
  return "mdlite-doc://doc/__res?p=" + encodeURIComponent(raw);
}

export function openLink(url: string) {
  post({ type: "open", url });
}
