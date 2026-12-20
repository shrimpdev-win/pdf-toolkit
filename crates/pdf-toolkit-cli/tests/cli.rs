use lopdf::{Document, Object, Stream, dictionary};
use serde_json::Value;
use std::{
    fs,
    io::Write,
    process::{Command, Output, Stdio},
};
use tempfile::TempDir;

fn fixture() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    let mut doc = Document::with_version("1.7");
    let parent = doc.new_object_id();
    let content = doc.add_object(Stream::new(dictionary! {}, b"0 0 20 20 re f\n".to_vec()));
    let kids: Vec<Object> = (0..3)
        .map(|n| {
            doc.add_object(dictionary! {
        "Type"=>"Page", "Parent"=>parent, "MediaBox"=>vec![0.into(),0.into(),210.into(),300.into()],
        "Resources"=>dictionary!{}, "Contents"=>content, "Rotate"=>n*90,
    }).into()
        })
        .collect();
    doc.objects.insert(
        parent,
        dictionary! {"Type"=>"Pages","Kids"=>kids,"Count"=>3}.into(),
    );
    let root = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>parent});
    doc.trailer.set("Root", root);
    doc.save(dir.path().join("in.pdf")).unwrap();
    dir
}

fn cli(dir: &TempDir, args: &[&str]) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_pdf-toolkit-cli"));
    cmd.current_dir(dir.path())
        .args(args)
        .env_remove("PDF_TOOLKIT_PASSWORD")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

fn pipe(cmd: &mut Command, input: &str) -> Output {
    let mut child = cmd.stdin(Stdio::piped()).spawn().unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn success(output: Output) -> String {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

#[test]
fn info_merge_split_preserve_rotations_and_reject_bad_ranges() {
    let dir = fixture();
    let run = |args: &[&str]| success(cli(&dir, args).output().unwrap());
    run(&[
        "merge",
        "in.pdf",
        "in.pdf",
        "--fit",
        "original",
        "--compress",
        "balanced",
        "-o",
        "all.pdf",
    ]);
    run(&["split", "all.pdf", "--range", "1-2,2,6", "-o", "pick.pdf"]);
    let docs: Value =
        serde_json::from_str(&run(&["info", "all.pdf", "pick.pdf", "--json"])).unwrap();
    assert_eq!(docs[0]["pages"], 6);
    assert_eq!(docs[1]["pages"], 3);
    assert_eq!(docs[1]["pageMeta"][2]["rotation"], 180);
    let parts = run(&["split", "in.pdf", "--every", "2", "-o", "parts"]);
    assert_eq!(parts.lines().count(), 2);
    assert_eq!(fs::read_dir(dir.path().join("parts")).unwrap().count(), 2);
    for range in ["0", "3-1", "1,,2", "1-4"] {
        assert!(
            !cli(
                &dir,
                &["split", "in.pdf", "--range", range, "-o", "bad.pdf"]
            )
            .output()
            .unwrap()
            .status
            .success()
        );
    }
    assert!(!dir.path().join("bad.pdf").exists());
}

#[test]
fn mixed_inputs_use_oriented_a4_or_original_page_size() {
    let dir = fixture();
    // Two RGB pixels and two bytes of row padding in a 24-bit Windows BMP.
    let mut bmp = vec![0_u8; 62];
    bmp[..2].copy_from_slice(b"BM");
    for (offset, value) in [
        (2, 62),
        (10, 54),
        (14, 40),
        (18, 2),
        (22, 1),
        (26, 1),
        (28, 24),
        (34, 8),
    ] {
        bmp[offset] = value;
    }
    bmp[56] = 255;
    fs::write(dir.path().join("photo.bmp"), bmp).unwrap();
    for fit in ["a4", "original"] {
        let name = format!("{fit}.pdf");
        success(
            cli(
                &dir,
                &["merge", "in.pdf", "photo.bmp", "--fit", fit, "-o", &name],
            )
            .output()
            .unwrap(),
        );
        let json = success(
            cli(&dir, &["info", "--json", "photo.bmp", &name])
                .output()
                .unwrap(),
        );
        let docs: Value = serde_json::from_str(&json).unwrap();
        assert_eq!(docs[0]["sourceType"], "image");
        assert_eq!(docs[1]["pages"], 4);
        let page = &docs[1]["pageMeta"][3];
        let width = page["widthPt"].as_f64().unwrap();
        let height = page["heightPt"].as_f64().unwrap();
        assert!(width > height);
        if fit == "a4" {
            assert!((width - 841.89).abs() < 0.01 && (height - 595.28).abs() < 0.01);
        } else {
            assert!(width <= 2.0 && (width - 2.0 * height).abs() < 0.01);
        }
    }
}

#[test]
fn explorer_command_keeps_existing_files() {
    let dir = fixture();
    let source = dir.path().join("in.pdf");
    let original = fs::read(&source).unwrap();
    let args = ["compress", "--preserve-text", "in.pdf"];
    success(cli(&dir, &args).output().unwrap());
    let compressed = dir.path().join("in_압축.pdf");
    let saved = fs::read(&compressed).unwrap();
    let second = success(cli(&dir, &args).output().unwrap());
    assert!(second.trim().ends_with("(2).pdf"));
    assert_eq!(fs::read(compressed).unwrap(), saved);
    assert_eq!(fs::read(source).unwrap(), original);
}

#[test]
fn passwords_only_from_stdin_or_environment() {
    let dir = fixture();
    let lock = [
        "protect",
        "in.pdf",
        "--lock",
        "--password-stdin",
        "-o",
        "locked.pdf",
    ];
    let unlock = ["protect", "locked.pdf", "--unlock", "-o", "opened.pdf"];
    let secret = " test password ";
    let protected = pipe(&mut cli(&dir, &lock), &format!("{secret}\r\n"));
    assert!(!success(protected).contains(secret));
    let info = success(
        cli(&dir, &["info", "locked.pdf", "--json"])
            .output()
            .unwrap(),
    );
    assert_eq!(
        serde_json::from_str::<Value>(&info).unwrap()[0]["status"],
        "locked"
    );
    for result in [
        cli(&dir, &unlock)
            .env("PDF_TOOLKIT_PASSWORD", "incorrect-secret")
            .output()
            .unwrap(),
        cli(&dir, &unlock)
            .arg("--password=incorrect-secret")
            .output()
            .unwrap(),
    ] {
        assert!(!result.status.success());
        assert!(!String::from_utf8_lossy(&result.stdout).contains("incorrect-secret"));
        assert!(!String::from_utf8_lossy(&result.stderr).contains("incorrect-secret"));
    }
    assert!(!dir.path().join("opened.pdf").exists());
    success(
        cli(&dir, &unlock)
            .env("PDF_TOOLKIT_PASSWORD", secret)
            .output()
            .unwrap(),
    );
    let doc = Document::load(dir.path().join("opened.pdf")).unwrap();
    assert!(!doc.is_encrypted());
    assert_eq!(doc.get_pages().len(), 3);
}

#[test]
fn mcp_recovers_after_invalid_json_and_runs_all_tools() {
    let dir = fixture();
    let input = r#"invalid
{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":"i","method":"tools/call","params":{"name":"pdf_info","arguments":{"paths":["in.pdf"]}}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"pdf_merge","arguments":{"inputs":["in.pdf","in.pdf"],"output":"all.pdf"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"pdf_compress","arguments":{"input":"all.pdf","preset":"custom","targetMb":0.000001,"output":"small.pdf"}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"pdf_split","arguments":{"input":"small.pdf","every":3,"output":"parts"}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"unknown","arguments":{}}}
"#;
    let output = success(pipe(&mut cli(&dir, &["mcp"]), input));
    let replies: Vec<Value> = output
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(replies.len(), 8);
    assert_eq!(replies[0]["error"]["code"], -32700);
    assert_eq!(replies[1]["result"]["protocolVersion"], "2024-11-05");
    assert_eq!(replies[2]["result"]["tools"].as_array().unwrap().len(), 4);
    assert_eq!(replies[3]["id"], "i");
    assert_eq!(
        replies[3]["result"]["structuredContent"]["documents"][0]["pages"],
        3
    );
    assert_eq!(replies[4]["result"]["structuredContent"]["pageCount"], 6);
    let compressed = &replies[5]["result"]["structuredContent"];
    assert_eq!(compressed["targetMissed"], true);
    assert_eq!(compressed["rasterized"], false);
    assert_eq!(compressed["preservedText"], true);
    assert_eq!(replies[6]["result"]["structuredContent"]["fileCount"], 2);
    assert_eq!(replies[7]["error"]["code"], -32602);
}
