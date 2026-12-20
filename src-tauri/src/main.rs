#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> std::process::ExitCode {
    let mut args = std::env::args().skip(1);
    if args.any(|arg| arg == "--headless-compress") {
        return if args
            .next()
            .is_some_and(|path| pdf_toolkit_core::jobs::headless_compress(&path).is_ok())
        {
            std::process::ExitCode::SUCCESS
        } else {
            std::process::ExitCode::FAILURE
        };
    }
    pdf_toolkit::run();
    std::process::ExitCode::SUCCESS
}
