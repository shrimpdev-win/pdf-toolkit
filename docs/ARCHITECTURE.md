# Architecture — PDF Toolkit v0.4.0

## 1. System overview

PDF Toolkit is an offline-first Windows desktop application, CLI, and MCP server structured as a Rust Cargo workspace paired with a React 19 + TypeScript frontend.

```text
pdf-toolkit/
├─ crates/
│  ├─ pdf-toolkit-core/   Pure Rust PDF & image engine (lopdf, rayon, hayro-*, AES encryption, WinRT preview)
│  └─ pdf-toolkit-cli/    Headless CLI & JSON-RPC stdio MCP server (pdf_info, pdf_merge, pdf_compress, pdf_split)
├─ src-tauri/             Thin Tauri 2 desktop shell, thumb:// protocol, LRU cache, HKCU shell menu, NSIS/WiX hooks
├─ src/                   React 19 + TypeScript Bindery UI, unified frameless titlebar, state store, KO/EN i18n
├─ e2e/                   Playwright browser & layout regression suite
├─ installer/             Standalone Custom WebView2 Setup Builder (tao + wry + SHA-256 verified NSIS payload)
└─ scripts/               Sidecar staging & custom setup wrapping automation
```

## 2. Core engineering guarantees

- **Offline-only execution**: Zero outbound HTTP calls. Tauri CSP restricts loading to `'self'`, local `thumb://` page previews, and local Tauri IPC.
- **Atomic non-destructive saves**: Every job writes to a temporary file in the destination folder and commits atomically to a non-colliding filename so original PDFs and images are never overwritten.
- **Keep-Text compression & exact candidate preservation**: Compression strips redundant streams, uses object streams (`ObjStm`/`XRef`), and re-encodes embedded raster images while keeping vector text selectable and searchable by default. When a user inspects a previewed candidate (`candidateId`), saving writes that exact verified candidate byte-for-byte.
- **Catalog & metadata preservation**: Merge, organize, and compress pipelines retain document outlines/bookmarks and AcroForm metadata wherever structurally valid.
- **Zero-copy thumbnails**: The Tauri backend serves rendered page thumbnails via a custom `thumb://` protocol backed by a bounded LRU cache instead of shipping oversized Base64 strings across IPC.

## 3. Desktop IPC contract (`src-tauri` ↔ `src/types/pdf.ts`)

All IPC DTOs serialize with `#[serde(rename_all = "camelCase")]` matching `src/types/pdf.ts`.

| Command | Purpose |
| --- | --- |
| `inspect_pdfs` | Inspect PDF and image inputs (page count, dimensions, rotation, lock/corrupt status, suspected blank pages) |
| `unlock_pdf` | Verify an open password for a locked PDF and return unlocked page metadata |
| `render_page_preview` | Render a single page preview via WinRT `Windows.Data.Pdf` (with safe fallback) |
| `render_compress_compare` | Generate synchronized before/after preview images, predicted size breakdown, and a cached `candidateId` |
| `execute_job` | Run merge, compress, organize, split, image export, or password lock/unlock with `job-progress` events and cooperative cancellation |
| `export_single_page` | Export one page directly to JPG or PNG |
| `cancel_job` | Signal cooperative cancellation for an active local job |
| `open_folder` / `open_file` | Reveal the output file in Windows Explorer or open it in the default PDF viewer |
| `get_explorer_menu_status` / `set_explorer_menu_enabled` | Query or toggle per-user (`HKCU`) Windows Explorer `.pdf` context-menu actions |
| `take_pending_launch_files` / `get_app_info` | Consume Explorer/CLI launch arguments and return app metadata |

## 4. Dual desktop & browser test adapter

`src/lib/backend.ts` dispatches to real Tauri `invoke` commands and native dialogs when `window.__TAURI_INTERNALS__` is present, and falls back to a deterministic in-memory simulator in browser/Playwright runs so the full React UI, keyboard workflows, and responsive layout geometry can be tested without native shell dependencies.
