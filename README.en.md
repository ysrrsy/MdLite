<div align="center">

# MdLite

**A fast, lightweight, lossless single-file Markdown viewer & live-preview editor for Windows**

~0.3s open via pre-warmed WebView2 · Live preview editing · Visual table editing & Excel interop · **Never reformats untouched Markdown**

[简体中文](README.md) | **English**

[![Release](https://img.shields.io/github/v/release/ysrrsy/MdLite?style=flat-square&color=5b5bd6)](https://github.com/ysrrsy/MdLite/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/ysrrsy/MdLite/ci.yml?style=flat-square&label=CI)](https://github.com/ysrrsy/MdLite/actions)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078d4?style=flat-square)](https://github.com/ysrrsy/MdLite/releases)
[![License](https://img.shields.io/github/license/ysrrsy/MdLite?style=flat-square&color=2ea44f)](LICENSE)

<br />

<img src="docs/preview.png" alt="MdLite preview" width="760" />

</div>

> **Note:** The application UI (menus, dialogs, tray icon) is currently in Simplified Chinese (`zh-CN`).

---

## Why MdLite

Opening standalone `.md` files scattered across local folders, Git repositories, or AI-generated outputs on Windows usually forces a trade-off:

- **Vault-based note apps** (like Obsidian) excel at managing a knowledge base, but are awkward for double-clicking an arbitrary standalone `.md` file outside a vault;
- **WYSIWYG editors** typically parse Markdown into a rich-text tree and serialize it back on save, often rewriting list markers, table alignment, or line endings and creating noisy Git diffs;
- **Full IDEs & Electron apps** are slow to cold-start when you only want to read a file or tweak a few lines;
- **Plain-text editors** are fast and lossless, but lack live preview, tables, math, and diagrams.

**MdLite focuses purely on fast, non-destructive single-file viewing and light editing**: CodeMirror 6 always holds your raw Markdown source with live-preview decorations layered on top, while a lightweight C# WinForms + system WebView2 host keeps a pre-warmed window ready so double-clicking a `.md` file opens in ~0.3 seconds.

---

## Key Features

- **Near-instant open (~0.3s)**: Stays resident in the system tray with a hidden pre-warmed window. Reuses the system Microsoft Edge WebView2 runtime instead of bundling Chromium.
- **Lossless live preview**: Reveals raw Markdown syntax on the active line/element and renders everything else. **Only the characters you edit are rewritten** — original encodings (UTF-8, UTF-8 BOM, GBK/GB18030, UTF-16) and line endings (including mixed CRLF/LF) are preserved byte-for-byte. Opening and closing without edits never modifies the file.
- **Visual table editing & Excel interop**:
  - Click any cell to edit in place; right-click to add/remove rows and columns or set alignment without reformatting the rest of the table;
  - Paste tabular ranges from Excel / WPS / Google Sheets directly into body text to create a Markdown table (numeric columns auto right-aligned), or into a table cell to fill a region; right-click any table to copy it back for Excel.
- **Math, diagrams & syntax highlighting**: Built-in KaTeX (`$inline$` and `$$block$$`, ignoring currency like `$100`), Mermaid diagrams, and 140+ code languages — all lazy-loaded on demand so everyday files stay fast.
- **Local images & common note syntax**: Resolves relative paths (including `../`), local absolute paths, and Obsidian vault root / attachment folder / shortest-path images. Supports `> [!note]` callouts, `[[wikilinks]]`, `![[image embeds]]`, `==highlights==`, clickable task checkboxes, and YAML frontmatter.
- **Data safety & link protection**:
  - Crash/power-loss auto-backup and recovery, conflict check before saving, and live reload on external edits while preserving cursor and scroll position;
  - Prompts before opening executables/scripts/macro files, UNC network paths, or unknown URI schemes; KaTeX (`trust: false`) and Mermaid (`securityLevel: "strict"`) run in strict mode.
- **Thoughtful desktop details**: System light/dark theme sync, remembered window geometry and zoom, drag-and-drop `.md` opening, CJK/word counter, and keyboard-accessible context menu.

---

## Download & Install

### Option 1: Prebuilt Releases (Recommended)

Download the latest release from [GitHub Releases](https://github.com/ysrrsy/MdLite/releases):

| Package | Description | Requirements |
|---|---|---|
| **Portable** (`MdLite-*-portable-win-x64.zip`) | Self-contained with .NET runtime — unzip and run `MdLite.exe` directly, no install or admin rights needed | Windows 10 / 11 (x64) + Edge WebView2 Runtime |
| **Standard** (`MdLite-*.zip`) | Smaller archive for machines that already have .NET 10 | Same as above + [.NET 10 Windows Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0) |

> **Notes**
> - Windows 11 includes the Edge WebView2 Runtime out of the box; if missing on Windows 10, MdLite prompts with a direct download link.
> - Release binaries are currently unsigned, so Windows SmartScreen may show a warning on first launch (*More info → Run anyway*). You can also build directly from source below.
> - **Set as default `.md` app**: Right-click any `.md` file → **Open with → Choose another app → Choose an app on your PC**, select `MdLite.exe`, and click **Always**.

### Option 2: Build from Source

Prerequisites: [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) and Node.js (22 / 24 recommended).

```powershell
# 1. Build release output to dist\
.\build.ps1

# 2. Install to %LOCALAPPDATA%\Programs\MdLite and register .md file association (no admin required)
.\install.ps1

# Optional: build a self-contained portable ZIP
.\build.ps1 -Portable
```

- **Update**: Re-run `.\build.ps1` and `.\install.ps1` (gracefully asks any running instance to exit, prompting first if there are unsaved changes).
- **Uninstall**: Run `.\uninstall.ps1` to exit MdLite and remove program files, registry entries, autostart, and local app data.

---

## Usage & Shortcuts

| Action | Shortcut | Action | Shortcut |
|---|---|---|---|
| Save | `Ctrl+S` | Bold / Italic | `Ctrl+B` / `Ctrl+I` |
| Close window | `Ctrl+W` | Insert link | `Ctrl+K` |
| Find / Replace | `Ctrl+F` / `Ctrl+H` | Heading 1–6 | `Ctrl+1` – `Ctrl+6` |
| Toggle source mode | `Ctrl+/` | Cycle task checkbox | `Ctrl+Enter` |
| Follow link / heading anchor | `Ctrl+Click` | Delete line | `Ctrl+D` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` | Indent / Outdent list | `Ctrl+]` / `Ctrl+[` |
| Zoom | `Ctrl+Wheel` | Context menu (keyboard) | `Menu` / `Shift+F10` |

<details>
<summary><strong>More details: Context menu, table editing & tray icon</strong></summary>

- **Context menu**: Context-aware options for body text, selections, links, table cells, and read-only documents; supports full keyboard navigation (`↑`/`↓`/`→`/`←`/`Enter`/`Esc`).
- **Table editing**: Click a cell to edit, `Tab`/`Shift+Tab` to move horizontally, `Enter`/`Shift+Enter` vertically (pressing `Enter` on the last row appends a new row), `Esc` to switch to raw Markdown source. Table source formatting is strictly opt-in via the right-click menu.
- **System tray**: Left-click the tray icon (`M↓`) to open a file; right-click for recent files (last 10), launch-at-login toggle, and exit. Resident memory usage is ~100 MB.

</details>

---

## Scope & Known Limitations

MdLite is intentionally kept small and focused on single-file viewing and light editing rather than growing into a full IDE or knowledge-base suite. Current limitations:

- Tables nested inside blockquotes (`>`) or callouts are edited as raw source rather than interactive table widgets;
- `[[wikilinks]]` are styled visually but do not jump to external notes (local/Obsidian-vault image embeds `![[...]]` and standard Markdown images are supported);
- `$math$` inside table cells displays as source rather than KaTeX;
- Windows 10 / 11 (x64) only; UI is currently Simplified Chinese.

---

## Development & Architecture

Architecture notes (pre-warmed WebView2 lifecycle, lossless encoding/mixed-EOL algorithm, CodeMirror decorations, custom secure scheme image resolver) are documented in [docs/architecture.md](docs/architecture.md) (in Chinese).

```text
MdLite/
├─ host/                 C# WinForms + WebView2 host
│  ├─ Program.cs         Entry point, single-instance forwarding & crash handler
│  ├─ MdLiteApp.cs       Resident process, pre-warmed window, tray & recovery
│  ├─ MainForm.cs        Document window, file watcher, links & local image handler
│  ├─ DocFile.cs         Lossless encoding / BOM / mixed line-ending codec
│  ├─ DocImages.cs       Local & Obsidian-vault image resolver with safety checks
│  ├─ FileSaver.cs       Atomic file replacement with transient-lock retries
│  ├─ Links.cs           Link parsing & risk classification
│  └─ Backup.cs / RecentFiles.cs / WindowPlacement.cs / Instance.cs / Log.cs
├─ host.Tests/           Host unit tests (xUnit)
├─ web/                  Editor frontend (TypeScript + CodeMirror 6 + esbuild)
│  ├─ src/               Live preview, tables, Excel interop, math/mermaid, menus, selection
│  ├─ test/              Frontend unit tests (Vitest + jsdom)
│  └─ styles.css         Light & dark themes
├─ tools/                Icon generator, graceful-exit helper & portable readme
└─ .github/workflows/    GitHub Actions CI & tag-triggered Releases
```

Common commands:

```powershell
dotnet test host.Tests        # Run host unit tests (xUnit)
cd web; npm run typecheck     # TypeScript type check
cd web; npm test              # Run frontend unit tests (Vitest)
.\build.ps1                   # Build release to dist\
.\build.ps1 -Portable         # Build self-contained portable ZIP
```

User data and logs are stored under `%LOCALAPPDATA%\MdLite\`.

---

## Third-Party Components & License

| Component | Purpose | License |
|---|---|---|
| [CodeMirror 6](https://codemirror.net/) & [Lezer](https://lezer.codemirror.net/) | Editor core, Markdown parsing & syntax highlighting | MIT |
| [KaTeX](https://katex.org/) | Math rendering | MIT |
| [Mermaid](https://mermaid.js.org/) | Diagrams & flowcharts | MIT |
| [Lucide](https://lucide.dev/) | Context menu icons (full notice in `web/src/icons.ts`) | ISC (Feather-derived icons: MIT) |
| [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) | Embedded Windows browser control | Microsoft Software License |

- Licensed under the [MIT License](LICENSE).
- Product names and trademarks such as Obsidian, Excel, WPS, and Google Sheets belong to their respective owners. MdLite is an independent project and is not affiliated with or endorsed by them.
