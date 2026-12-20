# Changelog

All notable changes to PDF Toolkit are documented in this file.

## [0.4.0] - 2026-12-20

### Added
- **Mixed PDF & image merge**: Combine JPG, PNG, WebP, and BMP images directly alongside PDF files with A4 fit or original page size options.
- **Password protect tool**: Add AES-256 open passwords or unlock existing password-protected PDFs into new copies without overwriting originals.
- **Standalone CLI & MCP server (`pdf-toolkit-cli`)**: Run `info`, `merge`, `compress`, `split`, `protect`, and `mcp` (`pdf_info`, `pdf_merge`, `pdf_compress`, `pdf_split`) locally using the shared `pdf-toolkit-core` Rust engine.
- **Custom Windows WebView2 Setup Builder (`installer/`)**: Lightweight Bindery-themed setup wizard (`tao` + `wry`) with SHA-256 payload verification, safe per-user staging, and optional desktop shortcut and Explorer context-menu toggles.
- **Windows Explorer right-click menu**: Optional per-user (`HKCU`) quick compress and open entries for `.pdf` files, automatically cleaned up on uninstall.
- **High-speed page board & composition strip**: Zero-copy `thumb://` custom protocol with LRU handle caching, multi-page drag reordering, and a bottom output composition strip showing page distribution per source document.

### Changed
- **Unified frameless single-row titlebar & Bindery design**: Replaced the double-header window chrome with a clean 42px single-row titlebar (`decorations: false`, native minimize/maximize/close controls) and a cohesive light/dark paper-table theme.
- **Keep-Text default compression & exact candidate save**: Compression keeps text selectable and searchable by default, shows synchronized side-by-side comparisons up to 200%, and saves the exact previewed candidate byte-for-byte.
- **Cargo workspace & PDF engine optimizations**: Migrated to a Cargo workspace (`crates/pdf-toolkit-core`, `crates/pdf-toolkit-cli`, `src-tauri`) with parallel `lopdf` processing, object-stream compression, JBIG2/CCITT/JPEG2000 support, and improved preservation of document outlines and AcroForm fields.

## [0.3.0] - 2026-12-05

### Added
- Five core local PDF tools: Merge, Split & Extract, Organize Pages, Compress, and Export to Images (JPG/PNG).
- Target-size compression presets (5 MB, 10 MB, Balanced, High) with per-file size breakdown and 200% magnifier quality comparison.
- Four split modes (selected pages, scissor cut points, page ranges, every *N* pages), crooked scan rotation, and blank-page filtering.
- Three adaptive views (List, Page Board, Table), filename search (`Ctrl+F`), inline password unlock for locked inputs, and atomic non-destructive output saving.
- Korean and English interface switching with System, Light, and Dark themes.
