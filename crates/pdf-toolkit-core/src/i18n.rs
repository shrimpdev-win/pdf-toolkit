//! Tiny, dependency-free UI locale for user-facing strings produced in Rust.
//!
//! Korean is the default so behaviour is unchanged until the frontend calls
//! the `set_locale` command. Messages read the locale when they are created,
//! which also holds for strings built on background job threads.

const KO: u8 = 0;
const EN: u8 = 1;

// Production: one process-wide locale shared by every thread.
#[cfg(not(test))]
mod store {
    use std::sync::atomic::{AtomicU8, Ordering};
    static LOCALE: AtomicU8 = AtomicU8::new(super::KO);
    pub fn get() -> u8 {
        LOCALE.load(Ordering::Relaxed)
    }
    pub fn set(value: u8) {
        LOCALE.store(value, Ordering::Relaxed);
    }
}

// Tests run in parallel threads and many assert Korean messages, so each test
// thread keeps its own locale (default Korean) and cannot leak English into
// another test.
#[cfg(test)]
mod store {
    use std::cell::Cell;
    thread_local! {
        static LOCALE: Cell<u8> = const { Cell::new(super::KO) };
    }
    pub fn get() -> u8 {
        LOCALE.with(Cell::get)
    }
    pub fn set(value: u8) {
        LOCALE.with(|l| l.set(value));
    }
}

/// Accepts "ko" or "en" (case-insensitive, "en-US" style tags allowed);
/// anything else falls back to Korean.
pub fn set_locale(code: &str) {
    let code = code.trim().to_ascii_lowercase();
    let en = code == "en" || code.starts_with("en-") || code.starts_with("en_");
    store::set(if en { EN } else { KO });
}

pub fn is_en() -> bool {
    store::get() == EN
}

/// Picks the static message for the current locale.
pub fn tr(ko: &'static str, en: &'static str) -> &'static str {
    if is_en() { en } else { ko }
}

pub fn window_title() -> &'static str {
    tr(
        "PDF 툴킷 — 로컬 PDF 간편 도구",
        "PDF Toolkit — Local PDF tools",
    )
}

/// `format!` with a Korean and an English template sharing the same arguments.
/// Inline captures such as `{e}` work in both templates.
#[macro_export]
macro_rules! tr_fmt {
    ($ko:literal, $en:literal $(, $arg:expr)* $(,)?) => {
        if $crate::i18n::is_en() {
            format!($en $(, $arg)*)
        } else {
            format!($ko $(, $arg)*)
        }
    };
}
pub use tr_fmt;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{models::ImageDpi, pdf_engine::rotation, storage::safe_component};

    // Restores Korean even if an assertion fails.
    struct ResetKo;
    impl Drop for ResetKo {
        fn drop(&mut self) {
            set_locale("ko");
        }
    }

    #[test]
    fn set_locale_switches_messages_and_falls_back_to_korean() {
        let _reset = ResetKo;
        assert!(!is_en());
        assert_eq!(
            rotation(45).unwrap_err(),
            "회전각은 90도의 배수여야 합니다."
        );

        set_locale("en");
        assert!(is_en());
        assert_eq!(
            rotation(45).unwrap_err(),
            "Rotation must be a multiple of 90 degrees."
        );
        assert_eq!(
            safe_component("a:b").unwrap_err(),
            "The output name contains characters or a path that cannot be used."
        );
        assert_eq!(
            ImageDpi::try_from(72).err(),
            Some("Resolution must be 150 or 300 DPI.")
        );
        let e = "boom";
        assert_eq!(tr_fmt!("실패: {e}", "Failed: {e}"), "Failed: boom");
        assert_eq!(window_title(), "PDF Toolkit — Local PDF tools");

        set_locale("fr");
        assert!(!is_en());
        assert_eq!(window_title(), "PDF 툴킷 — 로컬 PDF 간편 도구");
        set_locale("EN-us");
        assert!(is_en());
    }
}
