use super::*;
use std::fs;

#[test]
fn single_device_needs_input_and_eof_cancels() {
    let list = devices::android(
        "List of devices attached\nA device usb:0-1 model:My_Phone\nB unauthorized\nC offline\n",
    );
    assert_eq!(list.len(), 1);
    let mut prompt = Vec::new();
    assert!(devices::choose(&list, &mut "".as_bytes(), &mut prompt).is_err());
    assert!(String::from_utf8(prompt).unwrap().contains("My Phone"));
    let selected = devices::choose(&list, &mut "0\n2\n\n1\n".as_bytes(), &mut Vec::new()).unwrap();
    assert_eq!(selected.id, "A");
    assert!(devices::choose(&list, &mut "q\n".as_bytes(), &mut Vec::new()).is_err());
}

#[test]
fn ios_excludes_unavailable_devices_and_prioritizes_booted_simulators() {
    let list = devices::ios(r#"[{"identifier":"phone","platform":"com.apple.platform.iphoneos","name":"真机","available":true,"simulator":false},{"platform":"com.apple.platform.macosx","available":true,"simulator":false},{"platform":"com.apple.platform.iphoneos","available":false,"simulator":false}]"#,
        r#"{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-4":[{"udid":"off","state":"Shutdown","name":"Phone","isAvailable":true},{"udid":"on","state":"Booted","name":"Phone","isAvailable":true},{"udid":"n","isAvailable":false}],"watchOS":[]}}"#).unwrap();
    assert_eq!(
        list.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(),
        ["phone", "on", "off"]
    );
    assert!(list[1].label.contains("26.4"));
}

#[test]
fn init_never_overwrites_native_files() {
    for os in [Platform::Ios, Platform::Android] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("nsh.json"), r#"{"name":"Example","id":"org.example.notes","version":"2.0.1","build":17,"root":"App","rust":"app"}"#).unwrap();
        let dest = root.join("platform").join(os.name());
        fs::create_dir_all(&dest).unwrap();
        project::init(root, os, "0.9.0").unwrap();
        let index: serde_json::Value =
            serde_json::from_slice(&fs::read(dest.join("nsh/manifest.json")).unwrap()).unwrap();
        assert_eq!(index["templateVersion"], 1);
        assert!(!index["managedFiles"].as_object().unwrap().is_empty());
        let file = dest.join(if os == Platform::Ios {
            "Example.xcodeproj/project.pbxproj"
        } else {
            "app/build.gradle.kts"
        });
        assert!(
            fs::read_to_string(&file)
                .unwrap()
                .contains("org.example.notes")
        );
        fs::write(&file, "用户修改").unwrap();
        assert!(project::init(root, os, "0.9.0").is_err());
        assert_eq!(fs::read_to_string(file).unwrap(), "用户修改");
    }
}

#[test]
fn runner_changes_native_identity_and_fails_on_unrecognized_format() {
    let input = r#"fn app_root() -> Root {
        Root::new()
            .app_id("com.old")
            .app_info_json("{}")
    }"#;
    let info = nsh::Identity {
        id: "com.native".into(),
        version: "2.0".into(),
        build: 42,
        name: "Example".into(),
        development: false,
    };
    let code = nsh::root_source(input, &info).unwrap();
    assert!(!code.contains("com.old"));
    assert!(code.contains(r#".app_id("com.native")"#));
    assert!(code.contains(r#"\"development\":false"#));
    assert!(code.contains(r#"\"build\":42"#));
    assert!(nsh::root_source("fn app_root() { todo!() }", &info).is_err());
}

#[test]
fn ndk_names_match_android_abis_and_invalid_abis_fail() {
    assert_eq!(
        nsh::abi("arm64-v8a").unwrap(),
        ("aarch64-linux-android", "aarch64-linux-android")
    );
    assert_eq!(
        nsh::abi("armeabi-v7a").unwrap(),
        ("armv7-linux-androideabi", "armv7a-linux-androideabi")
    );
    assert!(nsh::abi("../x86").is_err());
}

#[test]
fn ios_simulator_does_not_use_device_triple() {
    assert_eq!(
        nsh::ios_target("iphonesimulator", "arm64").unwrap(),
        "aarch64-apple-ios-sim"
    );
    assert_eq!(
        nsh::ios_target("iphoneos", "arm64").unwrap(),
        "aarch64-apple-ios"
    );
    assert!(nsh::ios_target("iphoneos", "x86_64").is_err());
}

#[test]
fn native_output_rejects_source_directories_and_symlinks() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let src = root.join("platform/android/app/src/main");
    let android = root.join("platform/android/app/build/generated/nsh/debug");
    let ios = root.join("DerivedData/DerivedSources/NshMobile");
    fs::create_dir_all(&src).unwrap();
    fs::write(src.join("keep"), b"test").unwrap();
    assert!(nsh::validate_output(root, Platform::Android, "debug", &android).is_ok());
    assert!(nsh::validate_output(root, Platform::Ios, "debug", &ios).is_ok());
    assert!(nsh::validate_output(root, Platform::Android, "release", &android).is_err());
    assert!(nsh::validate_output(root, Platform::Ios, "debug", &src).is_err());
    assert!(nsh::validate_output(root, Platform::Android, "debug", &src).is_err());
    #[cfg(unix)]
    {
        fs::create_dir_all(android.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&src, &android).unwrap();
        assert!(nsh::validate_output(root, Platform::Android, "debug", &android).is_err());
    }
    assert_eq!(fs::read(src.join("keep")).unwrap(), b"test");
}

#[test]
fn mobile_dev_optimizes_dependencies_and_keeps_workspace_breakpoints() {
    let lock = r#"[[package]]
name = "my-core"
[[package]]
name = "my-app"
"#;
    let packages = nsh::dev_packages(&["my-app", "my-core", "unused"], lock).unwrap();
    assert_eq!(packages["*"]["debug"].as_str(), Some("line-tables-only"));
    assert_eq!(packages["my-app"]["debug"].as_bool(), Some(true));
    assert_eq!(packages["my-core"]["opt-level"].as_integer(), Some(0));
    assert!(!packages.contains_key("unused"));
}

#[test]
fn picker_can_expand_stopped_simulators_without_auto_selecting() {
    let row = |name: &str, booted| devices::Device {
        id: name.into(),
        label: name.into(),
        simulator: true,
        booted,
    };
    let list = [row("Booted", true), row("Stopped", false)];
    let mut prompt = Vec::new();
    assert!(devices::choose(&list, &mut "2\nq\n".as_bytes(), &mut prompt).is_err());
    let prompt = String::from_utf8(prompt).unwrap();
    assert!(prompt.contains("a 展开") && !prompt.contains("Stopped"));
    let selected = devices::choose(&list, &mut "a\n2\n".as_bytes(), &mut Vec::new()).unwrap();
    assert_eq!(selected.id, "Stopped");
    assert_eq!(
        devices::choose(&list[1..], &mut "1\n".as_bytes(), &mut Vec::new())
            .unwrap()
            .id,
        "Stopped"
    );
}

#[test]
fn package_rejects_mismatched_symbols_or_missing_build_id() {
    assert!(artifacts::check_ids("arm64-v8a", &[b"a", b"a", b"a", b"a"]).is_ok());
    assert!(artifacts::check_ids("arm64-v8a", &[b"b", b"a", b"a", b"a"]).is_err());
    assert!(artifacts::check_ids("arm64-v8a", &[b"a", b"a", b"a", b"b"]).is_err());
    assert!(artifacts::check_ids("arm64-v8a", &[b"", b"", b"", b""]).is_err());
}

#[test]
fn ios_package_only_exports_locally_and_respects_distribution_requirement() {
    let export = serde_json::json!({"method":"debugging","destination":"export"});
    assert_eq!(ios::export_method(&export, false).unwrap(), "debugging");
    assert!(ios::export_method(&export, true).is_err());
    assert!(
        ios::export_method(
            &serde_json::json!({"method":"app-store-connect", "destination":"upload"}),
            true
        )
        .is_err()
    );
    assert!(ios::export_method(&serde_json::json!({"method":"../tmp"}), false).is_err());
    assert!(ios::export_method(&serde_json::json!({"method":"app-store-connect"}), true).is_ok());
}

#[test]
fn published_outputs_replace_generated_content_and_keep_unrelated_files() {
    let temp = tempfile::tempdir().unwrap();
    let dest = temp.path();
    let stage = tempfile::tempdir_in(dest).unwrap();
    fs::create_dir(dest.join("assets")).unwrap();
    fs::write(dest.join("assets/stale"), b"old").unwrap();
    fs::write(dest.join("custom"), b"user file").unwrap();
    fs::create_dir(stage.path().join("assets")).unwrap();
    fs::write(stage.path().join("assets/new"), b"new").unwrap();
    publish(stage.path(), dest).unwrap();
    assert!(!dest.join("assets/stale").exists());
    assert_eq!(fs::read(dest.join("assets/new")).unwrap(), b"new");
    assert_eq!(fs::read(dest.join("custom")).unwrap(), b"user file");
}

#[test]
fn java_host_uses_the_runner_direct_dependency() {
    let mut meta = serde_json::json!({
        "packages": [
            {"id":"old", "name":"nsh-platform-android", "manifest_path":"old/Cargo.toml"},
            {"id":"current", "name":"nsh-platform-android", "manifest_path":"current/Cargo.toml"}
        ],
        "resolve":{"root":"app", "nodes":[{"id":"app", "dependencies":["current"]}]}
    });
    assert_eq!(nsh::java_manifest(&meta).unwrap(), "current/Cargo.toml");
    meta["resolve"]["nodes"][0]["dependencies"] = serde_json::json!([]);
    assert!(nsh::java_manifest(&meta).is_err());
}

#[test]
fn init_can_use_existing_mobile_icons_without_touching_user_files() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::write(
        root.join("nsh.json"),
        r#"{"name":"Example","id":"org.example.app","version":"2.0.1","build":17}"#,
    )
    .unwrap();
    let icons = root.join("tools/assets/icons");
    fs::create_dir_all(&icons).unwrap();
    for os in [Platform::Ios, Platform::Android] {
        let source = icons.join(format!("icon_{}.png", os.name()));
        fs::write(&source, b"user icon").unwrap();
        project::init(root, os, "0.9.0").unwrap();
        assert_eq!(fs::read(source).unwrap(), b"user icon");
        project::check(root, os, "0.9.0").unwrap();
    }
    let ios = root.join("platform/ios/App/Assets.xcassets/AppIcon.appiconset");
    assert_eq!(fs::read(ios.join("AppIcon.png")).unwrap(), b"user icon");
    assert!(
        fs::read_to_string(ios.join("Contents.json"))
            .unwrap()
            .contains("AppIcon.png")
    );
    let res = root.join("platform/android/app/src/main/res");
    assert_eq!(
        fs::read(res.join("drawable-nodpi/ic_launcher.png")).unwrap(),
        b"user icon"
    );
    assert!(!res.join("drawable/ic_launcher.xml").exists());
}

#[cfg(unix)]
#[test]
fn an_output_symlink_never_replaces_its_target_or_other_artifacts() {
    let tmp = tempfile::tempdir().unwrap();
    let stage = tempfile::tempdir_in(tmp.path()).unwrap();
    fs::write(tmp.path().join("file"), b"old").unwrap();
    fs::write(stage.path().join("file"), b"new").unwrap();
    fs::write(stage.path().join("link"), b"other").unwrap();
    std::os::unix::fs::symlink("file", tmp.path().join("link")).unwrap();
    assert!(publish(stage.path(), tmp.path()).is_err());
    assert_eq!(fs::read(tmp.path().join("link")).unwrap(), b"old");
    assert!(tmp.path().join("link").is_symlink());
}
