use std::{collections::HashMap, fs};

use lonanote_core::{
    config::{
        app_path::{init_paths, resolve_default_paths},
        config_sync::{config_sync_hub, ConfigChangedEvent},
    },
    store,
};
use serde_json::json;

// 独立的测试进程隔离应用目录和全局配置，避免读取用户数据。
#[test]
fn common_store_persists_and_publishes_changes() {
    let temp = tempfile::tempdir().unwrap();
    init_paths(resolve_default_paths(temp.path()));
    let mut changes = config_sync_hub().subscribe_config_changes();
    let path = temp.path().join("store_common.json");

    let saved =
        store::common_patch_and_save(HashMap::from([("theme".to_owned(), json!("dark"))]), vec![])
            .unwrap();
    let disk: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(disk, json!({"theme": "dark"}));
    assert!(
        matches!(changes.try_recv(), Ok(ConfigChangedEvent::CommonStore(event))
        if event.revision == saved.revision && event.values == saved.values)
    );

    fs::write(&path, r#"{"theme":"light"}"#).unwrap();
    let loaded = store::common_reload().unwrap();
    assert!(loaded.is_newer_than(&saved));
    assert_eq!(store::common().unwrap().get("theme"), Some(json!("light")));
    assert!(
        matches!(changes.try_recv(), Ok(ConfigChangedEvent::CommonStore(event))
        if event.revision == loaded.revision && event.values == loaded.values)
    );
}
