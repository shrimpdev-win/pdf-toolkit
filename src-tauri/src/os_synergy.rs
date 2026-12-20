use crate::pdf_engine::Outcome;
use std::{path::PathBuf, process::Command};

fn explorer() -> PathBuf {
    PathBuf::from(std::env::var_os("WINDIR").unwrap_or_else(|| "C:/Windows".into()))
        .join("explorer.exe")
}
pub fn open_folder(path: &str) -> Outcome<()> {
    let path = std::path::absolute(path).map_err(|e| e.to_string())?;
    let metadata = std::fs::metadata(&path).map_err(|e| {
        crate::i18n::tr_fmt!("경로를 열 수 없습니다: {e}", "Could not open the path: {e}")
    })?;
    let mut cmd = Command::new(explorer());
    if metadata.is_file() {
        // Explorer parses the comma itself; quote only the absolute path.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.raw_arg(format!("/select,\"{}\"", path.display()));
        }
        #[cfg(not(windows))]
        cmd.arg(format!("/select,{}", path.display()));
    } else {
        cmd.arg(&path);
    }
    cmd.spawn().map(|_| ()).map_err(|e| {
        crate::i18n::tr_fmt!(
            "탐색기를 열 수 없습니다: {e}",
            "Could not open File Explorer: {e}"
        )
    })
}
pub fn open_file(path: &str) -> Outcome<()> {
    let path = std::path::absolute(path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    if !path.is_file()
        || !matches!(
            ext.as_str(),
            "pdf" | "jpg" | "jpeg" | "png" | "webp" | "bmp"
        )
    {
        return Err(crate::i18n::tr(
            "열 수 있는 PDF 또는 이미지 파일을 선택해 주세요.",
            "Please choose a PDF or image file that can be opened.",
        )
        .into());
    }
    Command::new(explorer())
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| {
            crate::i18n::tr_fmt!(
                "기본 앱으로 열 수 없습니다: {e}",
                "Could not open it with the default app: {e}"
            )
        })
}

#[cfg(test)]
mod tests {
    use super::open_file;

    #[test]
    fn open_file_rejects_missing_files_unsupported_types_and_directories() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing.pdf");
        let unsupported = dir.path().join("document.pdf.txt");
        let directory = dir.path().join("folder.png");
        std::fs::write(&unsupported, b"text").unwrap();
        std::fs::create_dir(&directory).unwrap();
        for path in [missing, unsupported, directory] {
            assert_eq!(
                open_file(path.to_str().unwrap()).unwrap_err(),
                "열 수 있는 PDF 또는 이미지 파일을 선택해 주세요."
            );
        }
    }
}

use crate::models::ExplorerMenuStatus;

#[tauri::command]
pub fn get_launch_args() -> Vec<String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.iter().any(|s| s == "--headless-compress") {
        return Vec::new();
    }
    args.into_iter()
        .filter(|s| {
            let path = std::path::Path::new(s);
            path.is_file()
                && path.extension().is_some_and(|ext| {
                    matches!(
                        ext.to_string_lossy().to_ascii_lowercase().as_str(),
                        "pdf" | "jpg" | "jpeg" | "png" | "webp" | "bmp"
                    )
                })
        })
        .collect()
}

#[cfg(windows)]
mod menus {
    use super::*;
    use crate::i18n::tr;
    use std::io::{self, ErrorKind};
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};

    const KEYS: [&str; 2] = [
        r"Software\Classes\SystemFileAssociations\.pdf\shell\PDFToolkitCompress",
        r"Software\Classes\SystemFileAssociations\.pdf\shell\PDFToolkitOpen",
    ];

    fn commands(app: &str, cli: Option<&str>) -> [String; 2] {
        [
            match cli {
                Some(cli) => format!(r#""{cli}" compress --preserve-text "%1""#),
                None => format!(r#""{app}" --headless-compress "%1""#),
            },
            format!(r#""{app}" "%1""#),
        ]
    }

    pub fn update(change: Option<bool>) -> io::Result<ExplorerMenuStatus> {
        let exe = std::env::current_exe()?;
        let cli = exe.with_file_name("pdf-toolkit-cli.exe");
        let cli_path = cli.is_file().then(|| cli.to_string_lossy().into_owned());
        let expected = commands(&exe.to_string_lossy(), cli_path.as_deref());
        let labels = [
            tr(
                "PDF 툴킷: 용량 줄이기 (글자 유지)",
                "PDF Toolkit: Reduce Size (Keep Text)",
            ),
            tr("PDF 툴킷으로 열기", "Open with PDF Toolkit"),
        ];
        let icon = format!(r#""{}",0"#, exe.display());
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let mut registered_commands = Vec::new();
        let mut present = false;
        let mut damaged = false;
        for (i, key) in KEYS.iter().enumerate() {
            match change {
                Some(true) => {
                    let (menu, _) = hkcu.create_subkey(key)?;
                    menu.set_value("", &labels[i])?;
                    menu.set_value("Icon", &icon)?;
                    menu.create_subkey("command")?
                        .0
                        .set_value("", &expected[i])?;
                }
                Some(false) => {
                    if let Err(e) = hkcu.delete_subkey_all(key)
                        && e.kind() != ErrorKind::NotFound
                    {
                        return Err(e);
                    }
                }
                None => {}
            }
            let menu = match hkcu.open_subkey(key) {
                Ok(menu) => menu,
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            present = true;
            damaged |= menu.get_value::<String, _>("Icon").ok().as_ref() != Some(&icon);
            if let Ok(cmd) = menu
                .open_subkey("command")
                .and_then(|sub| sub.get_value::<String, _>(""))
            {
                damaged |= cmd != expected[i];
                registered_commands.push(cmd);
            }
        }
        let enabled = registered_commands.len() == 2;
        let needs_repair = present && (!enabled || damaged || !exe.is_file());
        Ok(ExplorerMenuStatus {
            enabled,
            needs_repair,
            cli_path,
            registered_commands,
        })
    }

    #[test]
    fn quoted_commands() {
        let app = r"C:\App Dir\pdf-toolkit.exe";
        let cli = r"C:\App Dir\pdf-toolkit-cli.exe";
        assert_eq!(
            commands(app, Some(cli))[0],
            r#""C:\App Dir\pdf-toolkit-cli.exe" compress --preserve-text "%1""#
        );
        assert_eq!(
            commands(app, None),
            [
                r#""C:\App Dir\pdf-toolkit.exe" --headless-compress "%1""#,
                r#""C:\App Dir\pdf-toolkit.exe" "%1""#
            ]
        );
    }
}

fn explorer_menu(change: Option<bool>) -> Outcome<ExplorerMenuStatus> {
    #[cfg(windows)]
    {
        menus::update(change).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = change;
        Err("File Explorer requires Windows".into())
    }
}

#[tauri::command]
pub fn get_explorer_menu_status() -> Outcome<ExplorerMenuStatus> {
    explorer_menu(None)
}

#[tauri::command]
pub fn set_explorer_menu_enabled(enabled: bool) -> Outcome<ExplorerMenuStatus> {
    explorer_menu(Some(enabled))
}
