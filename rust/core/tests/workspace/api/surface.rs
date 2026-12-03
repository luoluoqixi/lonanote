use std::collections::BTreeSet;

use lonanote_core::{get_command_async_keys, invoke_command_async, CommandContext};
use serde_json::json;

use super::fixture::{locked_app, run};

#[test]
fn command_keys() {
    let (_app, _guard) = locked_app();
    let actual = get_command_async_keys()
        .unwrap()
        .into_iter()
        .filter(|key| key.starts_with("workspace."))
        .collect::<BTreeSet<_>>();

    assert_eq!(actual, expected_keys());
    assert!(actual.iter().all(|key| {
        !key.contains(".registry.")
            && !key.contains(".runtime.")
            && !key.contains(".storage.")
            && !key.contains("_by_path")
    }));
}

#[test]
fn invalid_arguments() {
    let (_app, _guard) = locked_app();
    run(async {
        let args = json!({"providerId": 7, "displayName": "Invalid"});
        assert!(
            invoke_command_async("workspace.create_managed", CommandContext::Value(&args))
                .await
                .is_err()
        );
    });
}

fn expected_keys() -> BTreeSet<String> {
    [
        "workspace.attach",
        "workspace.close",
        "workspace.clear_history",
        "workspace.create_external",
        "workspace.create_managed",
        "workspace.discard_scan_id_conflict",
        "workspace.ensure_external",
        "workspace.resolve_external_id_conflict",
        "workspace.file.capabilities",
        "workspace.file.create_directory",
        "workspace.file.exists",
        "workspace.file.list",
        "workspace.file.metadata",
        "workspace.file.native_path",
        "workspace.file.read_bytes",
        "workspace.file.read_text",
        "workspace.file.remove",
        "workspace.file.rename",
        "workspace.file.transfer",
        "workspace.file.write_bytes",
        "workspace.file.write_text",
        "workspace.history.list",
        "workspace.history.read",
        "workspace.history.restore",
        "workspace.get",
        "workspace.get_default_settings",
        "workspace.get_last_workspace_id",
        "workspace.get_local_setting",
        "workspace.get_settings",
        "workspace.get_state",
        "workspace.reload_state",
        "workspace.flush_state",
        "workspace.index.get_directory",
        "workspace.index.refresh",
        "workspace.is_open",
        "workspace.list",
        "workspace.list_managed_storage_provider_ids",
        "workspace.list_storage_provider_ids",
        "workspace.native_root_path",
        "workspace.open",
        "workspace.open_with_diagnostics",
        "workspace.relocate",
        "workspace.rebind",
        "workspace.remove",
        "workspace.resolve_id_mismatch",
        "workspace.resolve_scan_id_conflict",
        "workspace.reset_settings",
        "workspace.resource.acquire_scope",
        "workspace.search.start",
        "workspace.search.next",
        "workspace.search.cancel",
        "workspace.search.replace.start",
        "workspace.search.replace.next",
        "workspace.search.replace.document",
        "workspace.search.replace.apply",
        "workspace.search.replace.cancel",
        "workspace.set_last_open_file",
        "workspace.set_settings",
        "workspace.scan_managed",
        "workspace.update_display_name",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}
