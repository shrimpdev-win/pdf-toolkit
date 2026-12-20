mod mcp;

use clap::{Args, Parser, Subcommand};
use pdf_toolkit_core::{
    jobs,
    models::*,
    pdf_engine::{Outcome, inspect_pdf},
};
use serde::Deserialize;
use std::{env, fs, io, path::Path, process::ExitCode};

#[derive(Parser)]
#[command(version, about = "Inspect and process PDFs locally")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Inspect PDFs and images, including page dimensions and lock status.
    Info {
        #[arg(required = true)]
        files: Vec<String>,
        #[arg(long)]
        json: bool,
    },
    /// Combine PDFs and images in the supplied order.
    Merge(Merge),
    /// Reduce file size. By default keep text and save beside the source.
    Compress(Compress),
    /// Extract a page selection or split into consecutive groups.
    Split(Split),
    /// Read one password from stdin or PDF_TOOLKIT_PASSWORD.
    Protect {
        input: String,
        #[arg(long, required_unless_present = "unlock", conflicts_with = "unlock")]
        lock: bool,
        #[arg(long)]
        unlock: bool,
        #[arg(long)]
        password_stdin: bool,
        #[arg(short, long)]
        output: String,
    },
    /// Serve MCP tools over line-delimited JSON-RPC on stdin/stdout.
    Mcp,
}

#[derive(Args, Deserialize)]
#[serde(deny_unknown_fields)]
struct Merge {
    #[arg(required = true)]
    inputs: Vec<String>,
    #[arg(short, long)]
    output: String,
    #[arg(long, value_parser = ["a4", "original"])]
    fit: Option<String>,
    #[arg(long, value_parser = ["5mb", "10mb", "balanced", "high"])]
    compress: Option<String>,
}

#[derive(Args, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Compress {
    input: String,
    #[arg(short, long)]
    output: Option<String>,
    #[arg(long, value_parser = ["5mb", "10mb", "balanced", "high", "custom"])]
    preset: Option<String>,
    /// Custom target, in decimal megabytes.
    #[arg(long)]
    target_mb: Option<f64>,
    #[arg(long, conflicts_with = "allow_raster")]
    #[serde(default)]
    preserve_text: bool,
    /// Permit conversion to images if the size target is missed.
    #[arg(long)]
    #[serde(default)]
    allow_raster: bool,
}

#[derive(Args, Deserialize)]
#[serde(deny_unknown_fields)]
struct Split {
    input: String,
    /// One-based inclusive page ranges, for example 1-3,7.
    #[arg(long, required_unless_present = "every", conflicts_with = "every")]
    range: Option<String>,
    #[arg(long)]
    every: Option<usize>,
    /// Output PDF or directory for numbered PDFs.
    #[arg(short, long)]
    output: String,
}

fn info(files: Vec<String>) -> Outcome<Vec<InspectPdfResult>> {
    if files.is_empty() {
        return Err("Specify at least one input file.".into());
    }
    Ok(files
        .into_iter()
        .map(|path| inspect_pdf(path, None))
        .collect())
}

fn request(tool: ToolMode, inputs: Vec<String>, output: &Path) -> Outcome<ExecuteJobRequest> {
    let mut pages = Vec::new();
    for path in inputs {
        // Protection always handles a whole file. Only the engine needs the password.
        if tool == ToolMode::Protect {
            pages.push(PageSpecInput {
                doc_path: path,
                page_number: 1,
                rotation: 0,
                password: None,
            });
            continue;
        }
        let doc = inspect_pdf(path, None);
        if doc.status != DocStatus::Ok {
            return Err(doc
                .error_message
                .unwrap_or_else(|| "Could not open input.".into()));
        }
        pages.extend(doc.page_meta.into_iter().map(|page| PageSpecInput {
            doc_path: doc.path.clone(),
            page_number: page.page_number,
            rotation: page.rotation,
            password: None,
        }));
    }
    if pages.is_empty() {
        return Err("Specify at least one input file.".into());
    }
    let output = std::path::absolute(output).map_err(|e| e.to_string())?;
    let name = output
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Missing output filename.")?;
    let dir = output
        .parent()
        .and_then(|s| s.to_str())
        .ok_or("Missing output folder.")?;
    Ok(ExecuteJobRequest {
        job_id: "cli".into(),
        tool,
        pages,
        output_dir_policy: OutputDirPolicy::CustomFolder,
        custom_output_dir: Some(dir.into()),
        output_file_name: name.into(),
        merge_also_compress: false,
        merge_auto_fix_rot: false,
        compress_preset: CompressPreset::Balanced,
        text_policy: TextPolicy::Preserve,
        target_bytes: None,
        candidate_id: None,
        image_page_fit: ImagePageFit::A4,
        protect: None,
        split_mode: SplitMode::Range,
        split_cut_after_indices: vec![],
        split_every: 1,
        image_format: ImageFormat::Jpg,
        image_dpi: ImageDpi::Standard,
        auto_open_folder: false,
    })
}

fn execute(req: ExecuteJobRequest) -> Outcome<ExecuteJobResult> {
    if let Some(dir) = &req.custom_output_dir {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let result = jobs::execute(req, &|| Ok(()), &|| Ok(()), &|_, _| {});
    if result.ok {
        Ok(result)
    } else {
        Err(result
            .error_message
            .unwrap_or_else(|| "PDF operation failed.".into()))
    }
}

fn preset(name: &str) -> Outcome<CompressPreset> {
    match name {
        "5mb" => Ok(CompressPreset::FiveMb),
        "10mb" => Ok(CompressPreset::TenMb),
        "balanced" => Ok(CompressPreset::Balanced),
        "high" => Ok(CompressPreset::High),
        _ => Err("Unknown compression preset.".into()),
    }
}

fn merge(args: Merge) -> Outcome<ExecuteJobResult> {
    let mut req = request(ToolMode::Merge, args.inputs, Path::new(&args.output))?;
    req.image_page_fit = match args.fit.as_deref() {
        None | Some("a4") => ImagePageFit::A4,
        Some("original") => ImagePageFit::Original,
        _ => return Err("Expected a4 or original.".into()),
    };
    if let Some(name) = args.compress {
        req.merge_also_compress = true;
        req.compress_preset = preset(&name)?;
    }
    execute(req)
}

fn compress(args: Compress) -> Outcome<ExecuteJobResult> {
    let source = Path::new(&args.input);
    let stem = source
        .file_stem()
        .ok_or("Missing input filename.")?
        .to_string_lossy();
    let output = args.output.map_or_else(
        || source.with_file_name(format!("{stem}_압축.pdf")),
        Into::into,
    );
    let mut req = request(ToolMode::Compress, vec![args.input], &output)?;
    if args.allow_raster && args.preserve_text {
        return Err("Choose one text policy.".into());
    }
    if args.allow_raster {
        req.text_policy = TextPolicy::AllowRaster;
    }
    req.compress_preset = match (args.preset.as_deref(), args.target_mb) {
        (None | Some("custom"), Some(mb)) => {
            let bytes = (mb * 1_000_000.0).round();
            if !(1.0..u64::MAX as f64).contains(&bytes) {
                return Err("The custom target must be a positive, finite number of MB.".into());
            }
            req.target_bytes = Some(bytes as u64);
            CompressPreset::Custom
        }
        (Some("custom"), None) => return Err("A custom preset requires --target-mb.".into()),
        (Some(_), Some(_)) => return Err("--target-mb requires the custom preset.".into()),
        (name, None) => preset(name.unwrap_or("balanced"))?,
    };
    execute(req)
}

fn selection(spec: &str, count: usize) -> Outcome<Vec<bool>> {
    let mut selected = vec![false; count];
    let index = |s: &str| {
        s.trim()
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=count).contains(n) && !s.trim().starts_with('+'))
            .ok_or_else(|| format!("Expected page numbers from 1 to {count}."))
    };
    for part in spec.split(',') {
        let (a, b) = part.split_once('-').unwrap_or((part, part));
        let (first, last) = (index(a)?, index(b)?);
        if first > last {
            return Err("Descending page range.".into());
        }
        selected[first - 1..last].fill(true);
    }
    Ok(selected)
}

fn split(args: Split) -> Outcome<ExecuteJobResult> {
    let mut output = Path::new(&args.output).to_path_buf();
    if output.is_dir()
        || !output
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        let stem = Path::new(&args.input)
            .file_stem()
            .ok_or("Missing input filename.")?;
        output.push(format!("{}_분할.pdf", stem.to_string_lossy()));
    }
    let mut req = request(ToolMode::Split, vec![args.input], &output)?;
    match (args.range, args.every) {
        (Some(spec), None) => {
            let selected = selection(&spec, req.pages.len())?;
            req.pages.retain(|p| selected[p.page_number as usize - 1]);
        }
        (None, Some(n)) if n > 0 => {
            req.split_mode = SplitMode::Every;
            req.split_every = n;
        }
        _ => return Err("Specify either --range or a positive --every.".into()),
    }
    execute(req)
}

fn password(stdin: bool) -> Outcome<String> {
    let value = if stdin {
        let mut line = String::new();
        io::stdin()
            .read_line(&mut line)
            .map_err(|_| "Cannot read password from stdin.")?;
        line.truncate(line.trim_end_matches(['\r', '\n']).len());
        line
    } else {
        env::var("PDF_TOOLKIT_PASSWORD")
            .map_err(|_| "Use --password-stdin or PDF_TOOLKIT_PASSWORD.")?
    };
    if value.is_empty() {
        return Err("Password cannot be empty.".into());
    }
    Ok(value)
}

fn run(command: Command) -> Outcome<()> {
    let result = match command {
        Command::Mcp => return mcp::serve().map_err(|e| e.to_string()),
        Command::Info { files, json } => {
            let docs = info(files)?;
            if json {
                println!(
                    "{}",
                    serde_json::to_string(&docs).map_err(|e| e.to_string())?
                );
            } else {
                for doc in docs {
                    println!(
                        "{}\t{:?}\t{} pages\t{} bytes",
                        doc.path, doc.status, doc.pages, doc.size_bytes
                    );
                }
            }
            return Ok(());
        }
        Command::Merge(args) => merge(args)?,
        Command::Compress(args) => compress(args)?,
        Command::Split(args) => split(args)?,
        Command::Protect {
            input,
            output,
            lock,
            password_stdin,
            ..
        } => {
            let mut req = request(ToolMode::Protect, vec![input], Path::new(&output))?;
            let secret = password(password_stdin)?;
            req.protect = Some(if lock {
                ProtectOptions {
                    mode: ProtectMode::Lock,
                    new_password: Some(secret),
                }
            } else {
                req.pages[0].password = Some(secret);
                ProtectOptions {
                    mode: ProtectMode::Unlock,
                    new_password: None,
                }
            });
            execute(req)?
        }
    };
    for path in result.output_paths {
        println!("{path}");
    }
    if result.target_missed {
        eprintln!("Target size missed. Saved {} bytes.", result.after_bytes);
    }
    Ok(())
}

fn main() -> ExitCode {
    let cli = Cli::try_parse().unwrap_or_else(|err| {
        // Never echo a rejected positional password or a --password=value typo.
        if env::args_os().nth(1).as_deref() == Some("protect".as_ref()) && err.use_stderr() {
            eprintln!("Invalid protect arguments. See pdf-toolkit-cli protect --help.");
            std::process::exit(2);
        }
        err.exit()
    });
    match run(cli.command) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
