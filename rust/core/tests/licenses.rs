use lonanote_core::{invoke_command, invoke_command_async, CommandContext, CommandResponse};
use serde_json::{json, Value};
use std::sync::Once;

static INIT: Once = Once::new();

fn response_json(response: CommandResponse) -> Value {
    match response {
        CommandResponse::Json(text) => serde_json::from_str(&text).unwrap(),
        CommandResponse::None => panic!("预期 JSON 响应"),
    }
}

fn begin_request() -> Value {
    INIT.call_once(|| lonanote_core::init().unwrap());
    response_json(
        invoke_command(
            "app.begin_license_request",
            CommandContext::from_string(None),
        )
        .unwrap(),
    )
}

#[test]
fn lists_summaries_and_loads_only_the_requested_text() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let request_id = begin_request();
    let args = json!({ "requestId": request_id }).to_string();
    let entries = response_json(
        runtime
            .block_on(invoke_command_async(
                "app.list_licenses",
                CommandContext::from_string(Some(&args)),
            ))
            .unwrap(),
    );
    let entries = entries.as_array().unwrap();
    let adobe = entries
        .iter()
        .find(|entry| entry["name"] == "adobe")
        .unwrap();
    assert_eq!(
        adobe["members"],
        json!([
            "@adobe/react-spectrum",
            "@adobe/react-spectrum-ui",
            "@adobe/react-spectrum-workflow"
        ])
    );
    assert!(!entries.iter().any(|entry| entry["name"]
        .as_str()
        .is_some_and(|name| name.starts_with("@adobe/"))));
    let entry = entries
        .iter()
        .find(|entry| entry["name"] == "CodeMirror")
        .unwrap();
    assert!(!entries
        .iter()
        .any(|entry| entry["name"] == "@codemirror/view"));
    let members = entry["members"].as_array().unwrap();
    assert!(members.contains(&json!("@codemirror/view")));
    assert!(members.contains(&json!("@codemirror/state")));
    let versions = entry["versions"].as_array().unwrap();
    assert!(!versions.contains(&json!("0.19.48")));
    assert!(versions.contains(&json!("6.38.1")));
    assert!(entry["licenses"]
        .as_array()
        .unwrap()
        .contains(&json!("MIT")));

    let args = json!({ "requestId": begin_request(), "name": "CodeMirror" }).to_string();
    let detail = response_json(
        runtime
            .block_on(invoke_command_async(
                "app.get_license",
                CommandContext::from_string(Some(&args)),
            ))
            .unwrap(),
    );
    assert_eq!(detail["name"], "CodeMirror");
    assert_eq!(detail["members"], entry["members"]);
    let blocks = detail["blocks"].as_array().unwrap();
    for package in ["@codemirror/state", "@codemirror/view"] {
        assert!(blocks
            .iter()
            .any(|block| block.as_str().unwrap().contains(package)));
    }

    let args = json!({ "requestId": begin_request(), "name": "missing-license" }).to_string();
    let missing = runtime
        .block_on(invoke_command_async(
            "app.get_license",
            CommandContext::from_string(Some(&args)),
        ))
        .unwrap();
    assert_eq!(response_json(missing), Value::Null);
}

#[test]
fn cancelled_request_stays_cancelled_if_the_worker_starts_later() {
    let args = json!({ "requestId": begin_request() }).to_string();
    invoke_command(
        "app.cancel_license_request",
        CommandContext::from_string(Some(&args)),
    )
    .unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let result = runtime.block_on(invoke_command_async(
        "app.list_licenses",
        CommandContext::from_string(Some(&args)),
    ));
    assert!(result.unwrap_err().to_string().contains("已取消"));
}
