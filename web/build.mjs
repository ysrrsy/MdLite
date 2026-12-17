// 构建前端，输出到 dist/。
// 用 ESM + 代码分割：KaTeX、Mermaid 和各种代码语言都打包成单独的文件，用到时才加载。
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

rmSync("dist", { recursive: true, force: true });

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  minify: true,
  format: "esm",
  splitting: true,
  target: "chrome120",
  outdir: "dist",
  entryNames: "app",
  chunkNames: "chunks/[name]-[hash]",
  logLevel: "info",
});

copyFileSync("styles.css", "dist/styles.css");

// 引用 styles.css 和 app.js 时带上按内容算的版本号，升级后 WebView2 不会继续用缓存里的旧文件
const version = (f) => createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 10);
writeFileSync(
  "dist/index.html",
  readFileSync("index.html", "utf8")
    .replace('href="styles.css"', `href="styles.css?v=${version("dist/styles.css")}"`)
    .replace('src="app.js"', `src="app.js?v=${version("dist/app.js")}"`),
);

// KaTeX 的样式表和字体（只要 woff2，浏览器优先用它）
mkdirSync("dist/katex/fonts", { recursive: true });
copyFileSync("node_modules/katex/dist/katex.min.css", "dist/katex/katex.min.css");
for (const f of readdirSync("node_modules/katex/dist/fonts"))
  if (f.endsWith(".woff2")) copyFileSync(`node_modules/katex/dist/fonts/${f}`, `dist/katex/fonts/${f}`);
