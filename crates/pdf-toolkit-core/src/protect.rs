use crate::{
    i18n::tr,
    models::*,
    pdf_engine::{Outcome, read_document},
    storage::StagedFile,
};
use lopdf::{
    EncryptionState, EncryptionVersion, Object, Permissions,
    encryption::crypt_filters::{Aes128CryptFilter, Aes256CryptFilter, CryptFilter},
};
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
    sync::Arc,
};

pub fn stage(
    req: &ExecuteJobRequest,
    dir: &Path,
    stem: &str,
    check: &dyn Fn() -> Outcome<()>,
) -> Outcome<(Vec<StagedFile>, usize)> {
    let options = req.protect.as_ref().ok_or(tr(
        "비밀번호 옵션을 확인해 주세요.",
        "Missing password options.",
    ))?;
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    let mut pages = 0;
    for page in &req.pages {
        if !seen.insert(&page.doc_path) {
            continue;
        }
        check()?;
        let mut doc = read_document(&page.doc_path, page.password.as_deref())?;
        pages += doc.get_pages().len();
        doc.prune_objects();
        match options.mode {
            ProtectMode::Lock => {
                let password = options
                    .new_password
                    .as_deref()
                    .filter(|s| !s.is_empty() && s.len() <= 127)
                    .ok_or(tr(
                        "비밀번호는 1~127바이트로 입력해 주세요.",
                        "The password must contain 1–127 bytes.",
                    ))?;
                let mut key = [0u8; 32];
                let failure = tr(
                    "PDF 비밀번호를 설정할 수 없습니다.",
                    "Could not set the PDF password.",
                );
                if doc.version.as_str() < "1.7" {
                    doc.version = "1.7".into();
                }
                if !doc.trailer.has(b"ID") {
                    let id = Object::string_literal(uuid::Uuid::new_v4().as_bytes().to_vec());
                    doc.trailer.set("ID", vec![id.clone(), id]);
                }
                // Older Windows.Data.Pdf readers reject revision 6. Use AES-128
                // for passwords that fit R4 without transcoding or truncation.
                let owner = uuid::Uuid::new_v4().simple().to_string();
                let version = if password.is_ascii()
                    && password.len() <= 32
                    && !password.chars().any(char::is_control)
                {
                    let filter: Arc<dyn CryptFilter> = Arc::new(Aes128CryptFilter);
                    EncryptionVersion::V4 {
                        document: &doc,
                        encrypt_metadata: true,
                        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
                        stream_filter: b"StdCF".to_vec(),
                        string_filter: b"StdCF".to_vec(),
                        owner_password: &owner,
                        user_password: password,
                        permissions: Permissions::all(),
                    }
                } else {
                    let normalized = stringprep::saslprep(password).map_err(|_| failure)?;
                    if normalized.is_empty() || normalized.len() > 127 {
                        return Err(failure.into());
                    }
                    getrandom::fill(&mut key).map_err(|_| failure)?;
                    let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
                    EncryptionVersion::V5 {
                        encrypt_metadata: true,
                        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
                        file_encryption_key: &key,
                        stream_filter: b"StdCF".to_vec(),
                        string_filter: b"StdCF".to_vec(),
                        owner_password: &owner,
                        user_password: password,
                        permissions: Permissions::all(),
                    }
                };
                let state = EncryptionState::try_from(version).map_err(|_| failure)?;
                doc.encrypt(&state).map_err(|_| failure)?;
            }
            ProtectMode::Unlock => {
                if !doc.was_encrypted() || doc.is_encrypted() {
                    return Err(tr("잠긴 PDF를 선택해 주세요.", "Select a locked PDF.").into());
                }
                doc.encryption_state = None;
                doc.trailer.remove(b"Encrypt");
            }
        }
        check()?;
        let name = if files.is_empty() {
            format!("{stem}.pdf")
        } else {
            format!("{stem}_{:02}.pdf", files.len() + 1)
        };
        doc.reference_table.cross_reference_type = lopdf::xref::XrefType::CrossReferenceTable;
        files.push(StagedFile::new(dir, &name, |file| {
            doc.save_to(file)
                .map_err(|_| tr("PDF 저장 실패", "Failed to save PDF.").into())
        })?);
    }
    Ok((files, pages))
}
