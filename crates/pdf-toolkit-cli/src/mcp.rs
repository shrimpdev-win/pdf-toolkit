use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};

const VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

fn tools() -> Value {
    let path = json!({"type":"string", "minLength":1});
    let paths = json!({"type":"array", "items":path, "minItems":1});
    let tool = |name: &str, description: &str, properties: Value, required: &[&str]| {
        json!({
            "name":name, "description":description,
            "inputSchema":{"type":"object", "properties":properties, "required":required, "additionalProperties":false}
        })
    };
    json!([
        tool(
            "pdf_info",
            "Inspect local PDFs and images, including lock status and page dimensions.",
            json!({"paths": paths}),
            &["paths"]
        ),
        tool(
            "pdf_merge",
            "Combine local PDFs and images in order into a new PDF.",
            json!({
                "inputs":paths, "output":path,
                "fit":{"type":"string","enum":["a4","original"]},
                "compress":{"type":"string","enum":["5mb","10mb","balanced","high"]}
            }),
            &["inputs", "output"]
        ),
        tool(
            "pdf_compress",
            "Write a smaller PDF. Keep text by default. Use targetMb with the custom preset.",
            json!({
                "input":path, "output":path,
                "preset":{"type":"string","enum":["5mb","10mb","balanced","high","custom"]},
                "targetMb":{"type":"number","exclusiveMinimum":0},
                "preserveText":{"type":"boolean"},
                "allowRaster":{"type":"boolean","description":"Permit conversion to images when the target cannot be met."}
            }),
            &["input"]
        ),
        tool(
            "pdf_split",
            "Extract a range (e.g. 1-3,7) or split every N pages. Supply exactly one of range and every.",
            json!({
                "input":path, "output":path, "range":{"type":"string"},
                "every":{"type":"integer","minimum":1}
            }),
            &["input", "output"]
        )
    ])
}

type RpcResult = Result<Value, (i32, &'static str)>;
const INVALID: (i32, &str) = (-32602, "Invalid params");

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Info {
    #[serde(alias = "files")]
    paths: Vec<String>,
}

fn arguments<T: DeserializeOwned>(params: &Value) -> Result<T, (i32, &'static str)> {
    serde_json::from_value(params["arguments"].clone()).map_err(|_| INVALID)
}

fn call(params: &Value) -> RpcResult {
    let result = match params["name"].as_str() {
        Some("pdf_info") => {
            super::info(arguments::<Info>(params)?.paths).map(|docs| json!({"documents":docs}))
        }
        Some("pdf_merge") => super::merge(arguments(params)?).map(|out| json!(out)),
        Some("pdf_compress") => super::compress(arguments(params)?).map(|out| json!(out)),
        Some("pdf_split") => super::split(arguments(params)?).map(|out| json!(out)),
        _ => return Err((-32602, "Unknown tool")),
    };
    Ok(match result {
        Ok(data) => json!({
            "content":[{"type":"text","text":data.to_string()}],
            "structuredContent":data, "isError":false
        }),
        Err(message) => json!({"content":[{"type":"text","text":message}],"isError":true}),
    })
}

fn dispatch(method: &str, params: &Value) -> RpcResult {
    match method {
        "initialize" => {
            let version = params["protocolVersion"]
                .as_str()
                .filter(|version| VERSIONS.contains(version))
                .unwrap_or(VERSIONS[0]);
            Ok(json!({
                "protocolVersion":version,
                "capabilities":{"tools":{}},
                "serverInfo":{"name":env!("CARGO_PKG_NAME"),"version":env!("CARGO_PKG_VERSION")}
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools":tools()})),
        "tools/call" => call(params),
        _ => Err((-32601, "Method not found")),
    }
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

fn handle(line: &str) -> Option<Value> {
    let Ok(request) = serde_json::from_str::<Value>(line) else {
        return Some(rpc_error(&Value::Null, -32700, "Parse error"));
    };
    let id = &request["id"];
    let method = request["method"].as_str();
    if request["jsonrpc"] != "2.0"
        || method.is_none()
        || !(id.is_string() || id.is_number() || id.is_null())
    {
        return Some(rpc_error(&Value::Null, -32600, "Invalid Request"));
    }
    // Notifications, including notifications/initialized, produce no response.
    // Never let a notification trigger a filesystem operation.
    request.get("id")?;
    let params = &request["params"];
    if !params.is_null() && !params.is_object() {
        return Some(rpc_error(id, INVALID.0, INVALID.1));
    }
    Some(match dispatch(method?, params) {
        Ok(result) => json!({"jsonrpc":"2.0","id":id,"result":result}),
        Err((code, message)) => rpc_error(id, code, message),
    })
}

pub(super) fn serve() -> io::Result<()> {
    let mut output = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        if let Some(reply) = handle(&line?) {
            writeln!(output, "{reply}")?;
            output.flush()?;
        }
    }
    Ok(())
}
