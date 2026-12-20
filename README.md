<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="84" alt="PDF Toolkit" />

# PDF Toolkit

Merge PDFs and images, compress with text preserved, organize pages, split, export images, and manage PDF passwords — 100% offline on Windows.

[![Download — shrimpdev.win](https://img.shields.io/badge/Download-shrimpdev.win-087f75)](https://shrimpdev.win/en/programs/pdf-toolkit/)
[![Checks](https://github.com/shrimpdev-win/pdf-toolkit/actions/workflows/check.yml/badge.svg)](https://github.com/shrimpdev-win/pdf-toolkit/actions/workflows/check.yml)
[![License — GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-365a92)](LICENSE)
[![Version — 0.4.0](https://img.shields.io/badge/Version-0.4.0-365a92)](https://shrimpdev.win/en/programs/pdf-toolkit/)
![Stack — Tauri 2 · Rust · React 19](https://img.shields.io/badge/Stack-Tauri_2_%C2%B7_Rust_%C2%B7_React_19-485260)
![Platform — Windows 10/11 x64](https://img.shields.io/badge/Platform-Windows_10%2F11_x64-485260)
![Languages — KO · EN](https://img.shields.io/badge/Languages-KO_%C2%B7_EN-485260)

**[Official Website & Windows Download (shrimpdev.win)](https://shrimpdev.win/en/programs/pdf-toolkit/)**

**English** | [한국어](README.ko.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/protect-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/home-light.png" />
  <img src="docs/screenshots/home-light.png" alt="PDF Toolkit home screen with unified single-row titlebar and six local PDF tools" />
</picture>

</div>

## What's new in 0.4.0

- **Bindery design & single-row frameless window.** Redesigned the entire interface, app icon, and custom Windows WebView2 setup wizard around a warm, crisp desktop paper-table layout with a unified 42px single-row titlebar.
- **Pure Rust Cargo workspace engine.** Split the PDF engine into `pdf-toolkit-core` and a standalone `pdf-toolkit-cli` (with built-in MCP stdio server) powered by parallel `lopdf` processing, object-stream compression, and JBIG2/CCITT/JPEG2000 image decoding while preserving document outlines, bookmarks, and AcroForm fields.
- **Mixed PDF + image merge & Password tool.** Drop JPG, PNG, WebP, or BMP photos alongside PDFs with A4 fit or original-size page placement, and lock or unlock PDFs with AES-128/256 open passwords.
- **Keep-Text default compression & What-You-See-Is-What-You-Save.** Compression preserves selectable and searchable text by default, previews original vs. compressed pages side by side at Fit / 100% / 200%, and saves the exact previewed candidate byte-for-byte.
- **High-speed page board & Windows Explorer right-click menu.** Zero-copy `thumb://` protocol with an LRU render cache, multi-page drag reordering, a bottom output composition strip, and optional per-user (`HKCU`) Explorer right-click quick compress and open actions.

## Download and install

Get the Windows 10/11 x64 installer from the official site in your language:

[English](https://shrimpdev.win/en/programs/pdf-toolkit/) · [한국어](https://shrimpdev.win/ko/programs/pdf-toolkit/) · [简体中文](https://shrimpdev.win/zh/programs/pdf-toolkit/) · [日本語](https://shrimpdev.win/ja/programs/pdf-toolkit/)

- **Per-user installation**: Installs to `%LOCALAPPDATA%\PDF Toolkit` without administrator privileges.
- **Clean uninstall**: Uninstall anytime from Windows Settings → Apps; optional Explorer context-menu entries are removed automatically while your PDF files stay untouched.
- **Requirements**: Windows 10 or 11 (x64) and Microsoft Edge WebView2 Runtime (pre-installed on Windows 11).

## Core tools

| Tool | What it does |
| --- | --- |
| **Merge** | Combine PDFs and JPG/PNG/WebP/BMP images in any order, choose A4 fit or original size, auto-fix rotated pages, and optionally compress in one pass. |
| **Compress** | Target 5 MB, 10 MB, balanced, high-quality, or a custom MB limit. Keeps text selectable and searchable by default, compares before/after side by side up to 200%, and saves the exact previewed file. |
| **Organize pages** | Reorder single or multiple pages by drag-and-drop across a virtualized page board, rotate crooked scans, filter suspected blank pages, and undo/redo (`Ctrl+Z` / `Ctrl+Y`). |
| **Split & extract** | Split by selected pages, scissor cut points between pages, page-range expressions (e.g. `1-3, 5, 8-10`), or every *N* pages. |
| **Export to images** | Export all pages, selected pages, or a single zoomed page to JPG or PNG at 150 DPI (Standard) or 300 DPI (Print). |
| **Password protect** | Add an open password (AES-256) or unlock password-protected PDFs into new copies without overwriting originals. |

### Page board & mixed PDF + image organizing

![Page board displaying mixed PDF and image pages with source color bands and output composition strip](docs/screenshots/board-light.png)

### Keep-Text compression & synchronized side-by-side preview

![Side-by-side compression preview comparing original and reduced output with size breakdown](docs/screenshots/compress-light.png)

### Password protection & dark mode

![Password protection tool in dark mode keeping document previews bright on paper](docs/screenshots/protect-dark.png)

## CLI & MCP server

Every build bundles `pdf-toolkit-cli`, which shares the exact same Rust core engine as the desktop app and runs headlessly from a terminal or AI agent via Model Context Protocol (MCP):

```powershell
# Inspect PDFs or images (JSON output optional)
pdf-toolkit-cli info report.pdf scan.jpg --json

# Merge PDFs and images into one PDF
pdf-toolkit-cli merge cover.pdf receipt.png appendix.pdf -o bundle.pdf --fit a4 --compress balanced

# Compress while keeping selectable text (default)
pdf-toolkit-cli compress large.pdf -o small.pdf --preset 5mb

# Extract page ranges or split every N pages
pdf-toolkit-cli split handbook.pdf --range 1-3,7 -o excerpt.pdf
pdf-toolkit-cli split handbook.pdf --every 5 -o chunks\

# Lock or unlock a PDF (password via stdin or PDF_TOOLKIT_PASSWORD; never on CLI args)
"my-secret" | pdf-toolkit-cli protect draft.pdf --lock --password-stdin -o locked.pdf

# Start the local MCP JSON-RPC stdio server (tools: pdf_info, pdf_merge, pdf_compress, pdf_split)
pdf-toolkit-cli mcp
```

## Privacy & offline architecture

- **Zero network requests.** The desktop app enforces a strict CSP (`default-src 'self'`) and performs every parse, render, compression, and encryption locally on your PC.
- **Originals are never overwritten.** Outputs are written atomically to temporary files and moved to a unique filename beside the source (or a chosen folder) so existing files are preserved.
- **No secret retention.** Passwords entered for locked files or protection jobs are held only in memory for the active operation and never written to disk or passed as process arguments.
- See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [SECURITY.md](SECURITY.md) for technical details.

## Build from source

Prerequisites on Windows 10/11 x64:

- **Node.js 24+** and npm
- **Rust stable** (MSVC toolchain, edition 2024) with `rustfmt` and `clippy`
- **Visual Studio C++ Build Tools**, Windows SDK, and WebView2 Runtime

```powershell
# 1. Install frontend dependencies
npm ci

# 2. Stage the CLI sidecar binary required by Tauri's externalBin
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-setup.ps1 -StageCli

# 3. Run frontend and Rust verification checks
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --locked
cargo test --locked --manifest-path installer/Cargo.toml --target-dir installer/target

# 4. Run the desktop app in development mode
npm run tauri dev

# 5. Build release installers (NSIS + MSI) and wrap with the custom WebView2 setup
npm run tauri build
npm run build:setup
```

## License

Copyright © 2026 shrimpdev.

PDF Toolkit is free software licensed under the [GNU General Public License v3.0 only (GPL-3.0-only)](LICENSE).
