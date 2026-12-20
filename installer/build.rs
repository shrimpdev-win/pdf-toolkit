use std::{
    env, fs,
    path::{Path, PathBuf},
};

const ICON: &str = "../src-tauri/icons/icon.ico";
const MARK: &str = "../src-tauri/icons/128x128.png";
const TOKENS: &str = "../src/styles/tokens.css";

fn digest(file: &Path) -> String {
    use sha2::{Digest, Sha256};
    format!(
        "{:x}",
        Sha256::digest(fs::read(file).expect("read embedded setup"))
    )
}

fn main() {
    println!("cargo:rerun-if-env-changed=PDF_TOOLKIT_NSIS_PAYLOAD");
    println!("cargo:rerun-if-changed={ICON}");
    println!("cargo:rerun-if-changed={MARK}");
    println!("cargo:rerun-if-changed={TOKENS}");
    println!("cargo:rerun-if-changed=setup.manifest");
    println!("cargo:rerun-if-changed=src/wizard.html");
    println!("cargo:rerun-if-changed=src/wizard.css");
    println!("cargo:rerun-if-changed=src/wizard.js");

    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    use base64::Engine;
    fs::write(
        out.join("mark.txt"),
        base64::engine::general_purpose::STANDARD.encode(fs::read(MARK).expect("read 128px mark")),
    )
    .unwrap();

    let tokens = fs::read_to_string(TOKENS).expect("read shared Bindery tokens.css");
    assert!(
        !tokens.to_ascii_lowercase().contains("</style"),
        "shared tokens.css must not contain a closing style tag"
    );
    for reserved in ["__ICON__", "__TOKENS__", "__CSS__", "__JS__", "__BOOT__"] {
        assert!(
            !tokens.contains(reserved),
            "shared tokens.css must not contain template placeholder {reserved}"
        );
    }
    fs::write(out.join("tokens.css"), tokens).unwrap();

    let dest = out.join("payload.bin");
    let (hash, bytes) = if let Some(path) = env::var_os("PDF_TOOLKIT_NSIS_PAYLOAD") {
        let source = PathBuf::from(path)
            .canonicalize()
            .expect("missing PDF_TOOLKIT_NSIS_PAYLOAD");
        println!("cargo:rerun-if-changed={}", source.display());
        let copied = fs::copy(&source, &dest).expect("copy NSIS payload");
        assert!(copied > 0, "empty NSIS payload");
        (digest(&dest), copied)
    } else {
        fs::write(&dest, []).unwrap();
        (String::new(), 0)
    };

    fs::write(
        out.join("payload.rs"),
        format!(
            "pub const HAS_PAYLOAD: bool = {};\npub const PAYLOAD_SHA256: &str = {hash:?};\npub const PAYLOAD_BYTES: u64 = {bytes};\n",
            !hash.is_empty()
        ),
    )
    .unwrap();

    let mut resource = tauri_winres::WindowsResource::new();
    resource
        .set_icon(ICON)
        .set("ProductName", "PDF Toolkit")
        .set("FileDescription", "PDF Toolkit Setup")
        .set("CompanyName", "shrimpdev")
        .set("LegalCopyright", "Copyright © 2026 shrimpdev")
        .set("OriginalFilename", "pdf-toolkit-setup.exe")
        .set("ProductVersion", env!("CARGO_PKG_VERSION"))
        .set("FileVersion", env!("CARGO_PKG_VERSION"));
    resource
        .set_manifest_file("setup.manifest")
        .compile()
        .expect("embed PDF Toolkit icon, version info and asInvoker manifest");
}
