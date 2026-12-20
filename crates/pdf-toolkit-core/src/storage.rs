use crate::{models::OutputDirPolicy, pdf_engine::Outcome};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

pub fn output_directory(
    source: &str,
    policy: OutputDirPolicy,
    custom: Option<&str>,
) -> Outcome<PathBuf> {
    let path = match policy {
        OutputDirPolicy::SameAsSource => std::path::absolute(source)
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or_else(|| {
                crate::i18n::tr("원본 폴더가 없습니다.", "The source folder does not exist.")
            })?
            .to_path_buf(),
        OutputDirPolicy::CustomFolder => {
            PathBuf::from(custom.filter(|s| !s.trim().is_empty()).ok_or_else(|| {
                crate::i18n::tr(
                    "저장 폴더를 선택해 주세요.",
                    "Please choose an output folder.",
                )
            })?)
        }
    };
    if !path.is_dir() {
        return Err(crate::i18n::tr(
            "저장할 폴더가 없습니다.",
            "The output folder does not exist.",
        )
        .into());
    }
    Ok(path)
}

pub fn safe_component(name: &str) -> Outcome<&str> {
    let device = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_uppercase();
    let reserved = matches!(
        device.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || device
        .strip_prefix("COM")
        .or_else(|| device.strip_prefix("LPT"))
        .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n));
    if name.trim().is_empty()
        || name.ends_with(['.', ' '])
        || name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || reserved
    {
        Err(crate::i18n::tr(
            "저장 이름에 사용할 수 없는 문자 또는 경로가 있습니다.",
            "The output name contains characters or a path that cannot be used.",
        )
        .into())
    } else {
        Ok(name)
    }
}

pub fn unique_directory(dir: &Path, name: &str) -> Outcome<PathBuf> {
    safe_component(name)?;
    for n in 0u64.. {
        let path = dir.join(if n == 0 {
            name.to_owned()
        } else {
            format!("{name}_{n}")
        });
        match fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => {
                return Err(crate::i18n::tr_fmt!(
                    "결과 폴더 생성 실패: {e}",
                    "Failed to create the output folder: {e}"
                ));
            }
        }
    }
    unreachable!()
}

pub struct StagedFile {
    temp: NamedTempFile,
    dir: PathBuf,
    stem: String,
    extension: String,
    pub size: u64,
}
impl StagedFile {
    pub fn new(
        dir: &Path,
        name: &str,
        write: impl FnOnce(&mut fs::File) -> Outcome<()>,
    ) -> Outcome<Self> {
        let path = Path::new(safe_component(name)?);
        let mut temp = NamedTempFile::new_in(dir).map_err(|e| {
            crate::i18n::tr_fmt!(
                "임시 파일 생성 실패: {e}",
                "Failed to create a temporary file: {e}"
            )
        })?;
        write(temp.as_file_mut())?;
        temp.flush()
            .and_then(|()| temp.as_file().sync_all())
            .map_err(|e| {
                crate::i18n::tr_fmt!("파일 기록 실패: {e}", "Failed to write the file: {e}")
            })?;
        let size = temp.as_file().metadata().map_err(|e| e.to_string())?.len();
        Ok(Self {
            temp,
            dir: dir.to_owned(),
            stem: path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            extension: path
                .extension()
                .map(|s| format!(".{}", s.to_string_lossy()))
                .unwrap_or_default(),
            size,
        })
    }
    pub fn bytes(dir: &Path, name: &str, bytes: &[u8]) -> Outcome<Self> {
        Self::new(dir, name, |file| {
            file.write_all(bytes).map_err(|e| {
                crate::i18n::tr_fmt!("파일 기록 실패: {e}", "Failed to write the file: {e}")
            })
        })
    }
    pub fn atomic_unique_save(self) -> Outcome<PathBuf> {
        let mut temp = self.temp;
        for n in 0u64.. {
            let suffix = if n == 0 {
                String::new()
            } else {
                format!(" ({})", n + 1)
            };
            let path = self
                .dir
                .join(format!("{}{suffix}{}", self.stem, self.extension));
            match temp.persist_noclobber(&path) {
                Ok(_) => return Ok(path),
                Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => temp = e.file,
                Err(e) => {
                    return Err(crate::i18n::tr_fmt!(
                        "새 파일 저장 실패: {}",
                        "Failed to save the new file: {}",
                        e.error
                    ));
                }
            }
        }
        unreachable!()
    }
}
