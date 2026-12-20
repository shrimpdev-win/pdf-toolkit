<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="84" alt="PDF Toolkit" />

# PDF Toolkit (PDF 툴킷)

내 컴퓨터에서 인터넷 연결 없이 PDF와 사진을 합치고, 글자를 유지하며 용량을 줄이고, 쪽 정리·나누기·이미지 저장·비밀번호 보호까지 처리하는 Windows용 로컬 PDF 도구입니다.

[![Download — shrimpdev.win](https://img.shields.io/badge/Download-shrimpdev.win-087f75)](https://shrimpdev.win/ko/programs/pdf-toolkit/)
[![Checks](https://github.com/shrimpdev-win/pdf-toolkit/actions/workflows/check.yml/badge.svg)](https://github.com/shrimpdev-win/pdf-toolkit/actions/workflows/check.yml)
[![License — GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-365a92)](LICENSE)
[![Version — 0.4.0](https://img.shields.io/badge/Version-0.4.0-365a92)](https://shrimpdev.win/ko/programs/pdf-toolkit/)
![Stack — Tauri 2 · Rust · React 19](https://img.shields.io/badge/Stack-Tauri_2_%C2%B7_Rust_%C2%B7_React_19-485260)
![Platform — Windows 10/11 x64](https://img.shields.io/badge/Platform-Windows_10%2F11_x64-485260)
![Languages — KO · EN](https://img.shields.io/badge/Languages-KO_%C2%B7_EN-485260)

**[공식 사이트 및 Windows 다운로드 (shrimpdev.win)](https://shrimpdev.win/ko/programs/pdf-toolkit/)**

[English](README.md) | **한국어**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/protect-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/home-light.png" />
  <img src="docs/screenshots/home-light.png" alt="한 줄 상단바와 여섯 가지 로컬 PDF 도구를 담은 PDF Toolkit 첫 화면" />
</picture>

</div>

## 0.4.0 주요 변경 사항

- **제본대(Bindery) 디자인 전면 개편 & 한 줄 상단바.** 불필요한 이중 창 틀을 없앤 42px 통합 상단바와 따뜻한 종이 작업대 톤으로 앱 화면, 커스텀 아이콘, WebView2 설치 마법사를 전면 개편했습니다.
- **순수 Rust Cargo 워크스페이스 엔진.** PDF 처리 코어(`pdf-toolkit-core`)와 단독 CLI·MCP 서버(`pdf-toolkit-cli`)를 분리하고, 병렬 `lopdf` 처리·객체 스트림 압축·JBIG2/CCITT/JPEG2000 디코딩을 도입했습니다. 합치기·정리·압축 시 문서 목차와 입력 양식(AcroForm)도 보존합니다.
- **PDF + 사진 합치기 및 비밀번호 보호 도구.** JPG·PNG·WebP·BMP 사진을 PDF와 함께 합치며(A4 맞춤 / 원본 크기), 여러 PDF에 열기 비밀번호(AES-256)를 걸거나 잠금을 해제해 새 사본으로 저장할 수 있습니다.
- **글자 유지 기본 압축 & 미리본 그대로 저장.** 기본 설정에서 글자 선택과 검색을 유지하며 용량을 줄이고, 원본과 압축 결과를 맞춤·100%·200%로 나란히 확대 비교한 바로 그 파일을 바이트 단위로 그대로 저장합니다.
- **고속 페이지 보드 & Windows 탐색기 우클릭 메뉴.** 제로카피 `thumb://` 썸네일 프로토콜과 LRU 캐시, 다중 쪽 드래그 이동, 하단 결과 구성 띠, 사용자 계정 전용(`HKCU`) 탐색기 우클릭 빠른 압축·열기 메뉴를 지원합니다.

## 다운로드 및 설치

공식 사이트에서 원하는 언어로 Windows 10/11 x64 설치 파일을 받을 수 있습니다.

[한국어](https://shrimpdev.win/ko/programs/pdf-toolkit/) · [English](https://shrimpdev.win/en/programs/pdf-toolkit/) · [简体中文](https://shrimpdev.win/zh/programs/pdf-toolkit/) · [日本語](https://shrimpdev.win/ja/programs/pdf-toolkit/)

- **관리자 권한 불필요**: 현재 Windows 사용자 계정(`%LOCALAPPDATA%\PDF Toolkit`)에만 깔끔하게 설치됩니다.
- **깨끗한 제거**: Windows 설정 → 앱에서 언제든 제거할 수 있으며, 켜 두었던 탐색기 우클릭 메뉴도 함께 정리되고 저장해 둔 PDF 파일은 그대로 유지됩니다.
- **요구 사항**: Windows 10 또는 11 (x64), Microsoft Edge WebView2 런타임(Windows 11 기본 포함).

## 여섯 가지 핵심 도구

| 도구 | 주요 기능 |
| --- | --- |
| **합치기** | PDF와 JPG·PNG·WebP·BMP 사진을 원하는 순서대로 묶고 A4 맞춤·원본 크기 선택, 기울어진 쪽 자동 보정, 합치며 용량 줄이기를 한 번에 처리합니다. |
| **용량 줄이기** | 5MB·10MB·균형·고화질 또는 직접 입력한 목표 용량(MB)에 맞춰 줄입니다. 글자 선택과 검색을 기본으로 유지하며 원본과 결과를 나란히 200%까지 비교해 미리본 파일 그대로 저장합니다. |
| **페이지 정리** | 대용량 문서도 부드럽게 펼쳐지는 페이지 보드에서 여러 쪽을 드래그해 순서를 바꾸고, 90° 회전·빈 쪽 제외·되돌리기(`Ctrl+Z` / `Ctrl+Y`)를 지원합니다. |
| **나누기 · 추출** | 선택한 쪽 추출, 쪽 사이 가위 선 분할, 쪽 범위 입력(`1-3, 5, 8-10`), N쪽마다 분할 4가지 방식을 지원합니다. |
| **이미지로 저장** | 전체 쪽, 선택한 쪽, 또는 크게 보기에서 보고 있는 한 쪽만 일반 선명(150 DPI) 또는 인쇄 고화질(300 DPI)의 JPG·PNG 그림으로 저장합니다. |
| **비밀번호** | 여러 PDF에 새 열기 비밀번호(AES-256)를 걸거나, 알고 있는 비밀번호를 풀어 원본을 유지한 채 새 사본으로 저장합니다. |

### PDF와 사진을 함께 펼치는 페이지 정리 보드

![PDF와 사진을 함께 펼치고 문서별 색 띠와 하단 결과 막대를 보여 주는 페이지 정리 보드](docs/screenshots/board-light.png)

### 글자 유지 기본 압축과 나란히 화질 비교

![원본과 압축 결과를 나란히 놓고 크기 분석과 화질을 비교하는 화면](docs/screenshots/compress-light.png)

### 비밀번호 보호 도구와 어두운 화면

![어두운 화면에서도 문서 종이를 밝게 유지하는 비밀번호 보호 화면](docs/screenshots/protect-dark.png)

## CLI 및 MCP 서버

설치 시 함께 포함되는 `pdf-toolkit-cli`는 데스크톱 앱과 동일한 순수 Rust 엔진을 공유하며, 터미널 자동화나 AI 에이전트용 MCP(Model Context Protocol) 표준 입출력 서버로 바로 사용할 수 있습니다.

```powershell
# PDF·사진 정보 조회 (JSON 출력 선택 가능)
pdf-toolkit-cli info report.pdf scan.jpg --json

# PDF와 사진 합치기
pdf-toolkit-cli merge cover.pdf receipt.png appendix.pdf -o bundle.pdf --fit a4 --compress balanced

# 글자 유지 기본 압축
pdf-toolkit-cli compress large.pdf -o small.pdf --preset 5mb

# 쪽 범위 추출 또는 N쪽마다 분할
pdf-toolkit-cli split handbook.pdf --range 1-3,7 -o excerpt.pdf
pdf-toolkit-cli split handbook.pdf --every 5 -o chunks\

# PDF 비밀번호 잠금/해제 (비밀번호는 표준 입력 또는 PDF_TOOLKIT_PASSWORD 환경 변수로만 전달)
"my-secret" | pdf-toolkit-cli protect draft.pdf --lock --password-stdin -o locked.pdf

# 로컬 MCP JSON-RPC 서버 실행 (제공 도구: pdf_info, pdf_merge, pdf_compress, pdf_split)
pdf-toolkit-cli mcp
```

## 개인정보 보호 및 오프라인 구조

- **외부 네트워크 통신 0건.** 엄격한 CSP(`default-src 'self'`)를 적용하며 모든 문서 파싱·렌더링·압축·암호화를 사용자 PC 내부에서만 실행합니다.
- **원본 파일 보호 저장.** 작업 결과는 임시 파일에 원자적으로 기록한 뒤 겹치지 않는 새 이름으로 저장하므로 원본 PDF나 사진을 덮어쓰지 않습니다.
- **비밀번호 미보관.** 잠긴 문서 열기나 보호 작업에 입력한 비밀번호는 메모리에서만 처리되고 디스크나 명령줄 인자에 남기지 않습니다.
- 자세한 구조와 보안 정책은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 및 [SECURITY.md](SECURITY.md)를 참고하세요.

## 소스에서 빌드하기

Windows 10/11 x64 필수 환경:

- **Node.js 24 이상** 및 npm
- **Rust stable** (MSVC 툴체인, edition 2024), `rustfmt`, `clippy`
- **Visual Studio C++ 빌드 도구**, Windows SDK, WebView2 런타임

```powershell
# 1. 프론트엔드 의존성 설치
npm ci

# 2. Tauri externalBin에 필요한 CLI 사이드카 바이너리 스테이징
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-setup.ps1 -StageCli

# 3. 프론트엔드 및 Rust 전체 검증
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --locked
cargo test --locked --manifest-path installer/Cargo.toml --target-dir installer/target

# 4. 개발 모드로 앱 실행
npm run tauri dev

# 5. 릴리스 설치 파일(NSIS + MSI) 빌드 및 커스텀 WebView2 설치 마법사 래핑
npm run tauri build
npm run build:setup
```

## 라이선스

Copyright © 2026 shrimpdev.

PDF Toolkit은 [GNU General Public License v3.0 only (GPL-3.0-only)](LICENSE) 라이선스에 따라 자유롭게 사용하고 수정·배포할 수 있습니다.
