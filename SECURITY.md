# Security Policy

## Supported versions

| Version | Security updates |
| --- | --- |
| 0.4.x | Supported |
| Earlier versions | Unsupported |

Download the latest Windows installer from the [official site](https://shrimpdev.win/en/programs/pdf-toolkit/).

## Reporting a vulnerability privately

Email **[shrimpdev001@gmail.com](mailto:shrimpdev001@gmail.com)** with the subject **PDF Toolkit security report**. Please keep suspected vulnerabilities out of public issues and pull requests until a fix is released.

Include the affected PDF Toolkit and Windows versions, reproduction steps, expected vs. actual behavior, and impact. Redact personal files, passwords, and local usernames before sharing any sample input.

## Security & privacy model

- **100% offline processing.** PDF Toolkit makes zero outbound network calls. The desktop WebView enforces a restrictive CSP (`default-src 'self'`) and processes all PDF and image operations locally inside the Rust core engine.
- **Non-destructive atomic output.** Input PDFs and images are never modified in place. Results are written to temporary files and moved to non-colliding filenames.
- **Password handling.** PDF open passwords are never written to disk, logged, or accepted as plaintext command-line arguments in `pdf-toolkit-cli protect` (stdin or environment variable only).
- **Safe Windows installation.** The custom setup wizard runs per-user without elevation, refuses elevated execution to prevent mismatched user-profile installs, verifies the embedded NSIS payload SHA-256 digest before staging, and rejects reparse points and unsafe paths.
- **Bounded thumbnail & cache handling.** Page previews use an authenticated in-memory LRU cache served over the custom `thumb://` protocol with strict bounds and cleanup on job completion.
