<div align="center">

# MdLite

**轻量的 Windows 单文件 Markdown 查看与编辑器**

双击 `.md` 文件约 0.3 秒打开 · 实时预览编辑 · 表格可视化与 Excel 互通 · **绝不擅自改写原文格式**

*A fast, lightweight, lossless single-file Markdown viewer & live-preview editor for Windows.*

**简体中文** | [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/ysrrsy/MdLite?style=flat-square&color=5b5bd6)](https://github.com/ysrrsy/MdLite/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/ysrrsy/MdLite/ci.yml?style=flat-square&label=CI)](https://github.com/ysrrsy/MdLite/actions)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078d4?style=flat-square)](https://github.com/ysrrsy/MdLite/releases)
[![License](https://img.shields.io/github/license/ysrrsy/MdLite?style=flat-square&color=2ea44f)](LICENSE)

<br />

<img src="docs/preview.png" alt="MdLite 界面预览" width="760" />

</div>

---

## 为什么做 MdLite

日常处理散落在本地目录、Git 仓库或 AI 生成的单篇 Markdown 文件时，常见工具往往需要在几个维度之间做取舍：

- **知识库软件**（如 Obsidian）适合管理整个笔记库，但不太方便直接双击打开库外任意单个 `.md` 文件；
- **富文本转写式编辑器**通常先将 Markdown 解析为富文本树再写回源码，容易无意改写原有的列表符号、表格对齐或换行符，产生多余的 Git Diff；
- **重型 IDE / 完整 Electron 应用**冷启动偏慢，只是想顺手看一眼、改几个字时显得过重；
- **纯文本编辑器**虽快且无损，但缺少实时渲染、表格编辑、公式和图表预览。

**MdLite 专注把“单文件双击查看与轻量编辑”这件事做好**：底层直接编辑原始 Markdown 文本（CodeMirror 6），通过叠加装饰实现实时预览，并借助系统自带 WebView2 与预热窗口把打开速度压到约 0.3 秒。

---

## 核心特性

- **极速打开**：常驻系统托盘并预先维护一个隐藏的预热窗口，双击 `.md` 文件约 **0.3 秒**即可显示（复用系统 WebView2，不捆绑独立 Chromium）。
- **无损实时预览**：光标移入某行或元素时展开 Markdown 源码，移出后显示渲染效果。**只写回你真正改动过的字符**，完整保留原文件编码（UTF-8、UTF-8 BOM、GBK/GB18030、UTF-16）与换行符（含混合 CRLF/LF）；未做修改关闭时绝不改动文件。
- **可视化表格 & Excel 互通**：
  - 单击单元格原地编辑，右键增删行列、调整对齐，只修改对应单元格源码，不重排整张表；
  - 从 Excel / WPS / Google Sheets 复制区域，粘贴到正文自动生成 Markdown 表格（数字列自动右对齐），粘贴到表格单元格按区域填充；支持右键“复制为 Excel 表格”。
- **公式、图表与代码高亮**：内置 KaTeX（`$行内公式$` 与 `$$公式块$$`，自动避开 `$100` 等价格文本）、Mermaid 图表与 140+ 种语言代码高亮；全部按需加载，不拖慢普通文档启动速度。
- **本地图片与常见笔记语法**：支持相对路径（含 `../`）、本地绝对路径、Obsidian 仓库根目录/附件目录/最短路径图片加载，并支持 `> [!note]` 提示块（callout）、`[[双链]]`、`![[图片嵌入]]`、`==高亮==`、任务列表勾选框与 YAML Frontmatter。
- **数据安全与链接防护**：
  - 崩溃/断电自动备份恢复、保存前冲突检测、自动跟随外部程序修改（保留光标与滚动位置）；
  - 可执行文件/脚本/宏文档、UNC 网络路径与未知协议链接打开前主动弹窗确认；KaTeX 与 Mermaid 均运行在严格安全模式下。
- **顺手的桌面细节**：浅色/深色主题跟随系统、记住窗口位置与缩放、拖入 `.md` 文件打开、右下角中英文混排字数统计、键盘与鼠标双支持的右键格式菜单。

---

## 下载与安装

### 方式一：直接下载预编译包（推荐）

前往 [GitHub Releases](https://github.com/ysrrsy/MdLite/releases) 下载最新版本，提供两种压缩包：

| 版本 | 说明 | 环境要求 |
|---|---|---|
| **便携版**（`MdLite-*-portable-win-x64.zip`） | 自带 .NET 运行时，解压双击 `MdLite.exe` 即用，免安装、免管理员权限 | Windows 10 / 11 (x64) + Edge WebView2 运行时 |
| **标准版**（`MdLite-*.zip`） | 体积更小，适合已安装 .NET 10 环境的机器 | 上述环境 + [.NET 10 Windows Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0) |

> **提示**
> - Windows 11 默认自带 Microsoft Edge WebView2 运行时；若系统缺失，MdLite 启动时会提示并引导下载。
> - 预编译程序目前未做商业代码签名，首次下载运行可能触发 Windows SmartScreen 提示，点击“更多信息 → 仍要运行”即可；如介意也可选择下方“从源码构建”。
> - **设为 `.md` 默认程序**：在任意 `.md` 文件上右键 → **打开方式 → 选择其他应用 → 在电脑上选择应用**，选中 `MdLite.exe` 并选择“始终”。

### 方式二：从源码构建与安装

前置环境：[.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) 与 Node.js（推荐 22 / 24）。

```powershell
# 1. 构建发布版到 dist\
.\build.ps1

# 2. 安装到 %LOCALAPPDATA%\Programs\MdLite 并登记 .md 打开方式（无需管理员权限）
.\install.ps1

# 如需打包自带 .NET 运行时的便携版：
.\build.ps1 -Portable
```

- **更新**：拉取最新代码后重新执行 `.\build.ps1` 与 `.\install.ps1`（会自动通知常驻进程安全退出，有未保存修改会先询问）。
- **卸载**：运行 `.\uninstall.ps1`，会退出程序并清理程序文件、注册表项、开机自启与本地数据。

---

## 使用指南

### 常用快捷键

| 功能 | 快捷键 | 功能 | 快捷键 |
|---|---|---|---|
| 保存 | `Ctrl+S` | 加粗 / 斜体 | `Ctrl+B` / `Ctrl+I` |
| 关闭窗口 | `Ctrl+W` | 插入链接 | `Ctrl+K` |
| 查找 / 替换 | `Ctrl+F` / `Ctrl+H` | 标题 1～6 | `Ctrl+1` ～ `Ctrl+6` |
| 整篇切换源码模式 | `Ctrl+/` | 切换任务框 | `Ctrl+Enter` |
| 打开链接 / 文内锚点 | `Ctrl+单击` | 删除当前行 | `Ctrl+D` |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Y` | 列表缩进 / 反缩进 | `Ctrl+]` / `Ctrl+[` |
| 界面缩放 | `Ctrl+滚轮` | 键盘呼出右键菜单 | `Menu` / `Shift+F10` |

<details>
<summary><strong>展开查看：右键菜单、表格编辑与托盘图标说明</strong></summary>

#### 右键菜单
菜单项会根据点击位置动态切换（支持方向键、`Enter`、`Esc` 全键盘操作）：
- **正文**：文本格式、段落设置（当前标题/列表级别自动打勾）、插入元素、剪切/复制/粘贴/纯文本粘贴/全选；
- **选中文字**：顶部提供“查找选中内容”；
- **链接**：顶部提供“打开链接”与“复制链接地址”；
- **表格格子**：增删行列、设置对齐、复制为 Excel 表格、整理表格源码、编辑源码；
- **只读文件**：自动精简为链接、查找、复制与全选。

#### 表格编辑
- **单击格子**直接编辑，按 `Tab` / `Shift+Tab` 左右切换，`Enter` / `Shift+Enter` 上下切换（末行按 `Enter` 自动新增一行）；
- **从 Excel 粘贴**：正文粘贴生成新表格；格子里粘贴按区域覆盖并自动补足行列；
- **整理表格源码**：默认编辑不改整表排版，仅在右键明确点击“整理表格源码”时按中日韩字符宽度对齐竖线；
- **切回源码**：在格子里按 `Esc`，或悬停表格右上角点击“源码”。

#### 托盘图标
首次打开文件后，MdLite 会驻留在系统托盘（紫色 `M↓` 图标，常驻约占 100 MB 内存）：
- **左键单击**：弹出文件选择框；
- **右键菜单**：打开文件、最近打开（最近 10 个）、开机后台启动、退出 MdLite。

</details>

---

## 设计边界与已知限制

MdLite 的目标是保持轻量克制，专注单文件快速查看与轻量编辑，不打算演变为全功能多标签 IDE 或重型知识库管理软件。当前版本已知限制：

- 位于引用块（`>`）或 callout 内部的表格暂不做成交互式表格组件，以源码方式编辑；
- `[[双链]]` 仅做样式渲染，暂不支持跨文件点击跳转（图片嵌入 `![[...]]` 与标准图片语法已支持 Obsidian 仓库路径解析）；
- 表格单元格内的 `$公式$` 当前显示源码，不经过 KaTeX 渲染；
- 仅面向 Windows 10 / 11（x64），界面语言为简体中文。

---

## 开发与架构

详细设计原理（预热窗口、无损编码/换行算法、CodeMirror 装饰与选区处理、自定义安全协议加载本地图片等）见 [docs/architecture.md](docs/architecture.md)。

```text
MdLite/
├─ host/                 C# WinForms + WebView2 宿主外壳
│  ├─ Program.cs         入口、单实例转发与全局异常处理
│  ├─ MdLiteApp.cs       常驻进程、预热窗口、托盘管理与崩溃恢复
│  ├─ MainForm.cs        单文档窗口、文件监视、外部链接与本地图片响应
│  ├─ DocFile.cs         编码 / BOM / 混合换行符无损识别与写回
│  ├─ DocImages.cs       本地与 Obsidian 仓库图片路径解析与安全过滤
│  ├─ FileSaver.cs       原子替换保存与短暂占用重试
│  ├─ Links.cs           链接解析与风险分级
│  └─ Backup.cs / RecentFiles.cs / WindowPlacement.cs / Instance.cs / Log.cs
├─ host.Tests/           宿主单元测试（xUnit）
├─ web/                  编辑器前端（TypeScript + CodeMirror 6 + esbuild）
│  ├─ src/               实时预览、表格组件、Excel 互通、公式/图表、右键菜单与选区
│  ├─ test/              前端单元测试（Vitest + jsdom）
│  └─ styles.css         浅色 / 深色主题样式
├─ tools/                图标生成脚本、退出辅助脚本与便携版说明
└─ .github/workflows/    GitHub Actions（自动测试、构建与 Tag Release）
```

常用开发命令：

```powershell
dotnet test host.Tests        # 运行宿主端单元测试（xUnit）
cd web; npm run typecheck     # 前端 TypeScript 类型检查
cd web; npm test              # 运行前端单元测试（Vitest）
.\build.ps1                   # 完整构建到 dist\
.\build.ps1 -Portable         # 打包自带 .NET 运行时的便携版
```

本地用户数据与日志位于 `%LOCALAPPDATA%\MdLite\`（包含 `startup.log`、`error.log`、`window.json`、`recent.json`、`backup\` 与 `WebView2\`）。

---

## 致谢与许可

本项目基于以下优秀开源项目与组件构建：

| 组件 | 用途 | 许可协议 |
|---|---|---|
| [CodeMirror 6](https://codemirror.net/) & [Lezer](https://lezer.codemirror.net/) | 编辑器内核、Markdown 解析与语法高亮 | MIT |
| [KaTeX](https://katex.org/) | 数学公式渲染 | MIT |
| [Mermaid](https://mermaid.js.org/) | 流程图与图表渲染 | MIT |
| [Lucide](https://lucide.dev/) | 右键菜单图标（许可全文见 `web/src/icons.ts`） | ISC（源自 Feather 的图标为 MIT） |
| [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) | Windows 嵌入式浏览器控件 | Microsoft Software License |

- 本项目采用 [MIT License](LICENSE) 开源。
- 文中提及的 Obsidian、Excel、WPS、Google Sheets 等产品名称与商标均归各自权利人所有，本项目与上述产品无官方隶属或合作关系。
