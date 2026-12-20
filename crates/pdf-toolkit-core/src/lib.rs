pub mod adaptive;
pub mod compression;
pub mod i18n;
pub mod jobs;
pub mod models;
pub mod pdf_engine;
pub mod renderer;
pub mod storage;
#[cfg(test)]
mod tests;

mod candidate;
pub mod picture;
mod protect;
use pdf_engine::Outcome;
use std::sync::atomic::{AtomicU64, Ordering};
pub fn next_estimate_guard(generation: &AtomicU64) -> impl Fn() -> Outcome<()> + '_ {
    let current = generation.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
    move || {
        if generation.load(Ordering::Relaxed) == current {
            Ok(())
        } else {
            Err(crate::i18n::tr(
                "새 압축 추정 요청이 이전 요청을 대체했습니다.",
                "A newer compression estimate replaced this request.",
            )
            .into())
        }
    }
}
