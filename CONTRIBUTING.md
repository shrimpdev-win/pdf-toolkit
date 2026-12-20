# Contributing to PDF Toolkit

Thank you for your interest in improving PDF Toolkit.

## Reporting bugs & requesting features

- Use the [issue templates](https://github.com/shrimpdev-win/pdf-toolkit/issues/new/choose) for bug reports and feature suggestions.
- For security vulnerabilities, please report privately following [SECURITY.md](SECURITY.md).
- Include the PDF Toolkit version, Windows version, and minimal reproduction steps. Use synthetic or redacted sample files rather than personal documents.

## Local development setup

Install the prerequisites listed in [README.md](README.md#build-from-source) (Node.js 24+, Rust stable with `rustfmt` and `clippy`, Visual Studio C++ Build Tools, Windows SDK, WebView2).

```powershell
npm ci
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-setup.ps1 -StageCli
```

## Verification checks

Run the same checks enforced by [Checks](.github/workflows/check.yml) before opening a pull request:

```powershell
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
cargo fmt --all -- --check
cargo fmt --manifest-path installer/Cargo.toml -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --locked
cargo clippy --locked --manifest-path installer/Cargo.toml --target-dir installer/target --all-targets -- -D warnings
cargo test --locked --manifest-path installer/Cargo.toml --target-dir installer/target
```

## Project layout

- `crates/pdf-toolkit-core/` — Pure Rust PDF engine (inspection, merge, Keep-Text compression, split, image export, AES encryption, WinRT rendering).
- `crates/pdf-toolkit-cli/` — Standalone CLI and MCP stdio server sharing `pdf-toolkit-core`.
- `src-tauri/` — Thin Tauri 2 desktop shell, `thumb://` protocol, LRU cache, Explorer shell-menu helpers, NSIS/WiX uninstall hooks.
- `src/` — React 19 + TypeScript UI, state store, Bindery design tokens, KO/EN i18n dictionary, and browser mock adapter for E2E testing.
- `e2e/` — Playwright end-to-end tests covering tools, keyboard flows, light/dark themes, and responsive layout geometry.
- `installer/` — Custom Windows WebView2 setup wrapper (`tao` + `wry`) with SHA-256 verified NSIS payload staging.

## Pull request guidelines

1. Keep changes focused and add unit or E2E tests covering new behavior or bug fixes.
2. Update both Korean (`ko`) and English (`en`) strings in `src/i18n/index.ts` whenever user-facing copy changes.
3. Preserve offline-only operation (no outbound network calls) and atomic non-destructive output saving.
4. Do not commit generated build artifacts, binaries, `.vscode/` settings, or private files.

All contributions are licensed under [GNU GPL-3.0-only](LICENSE).
