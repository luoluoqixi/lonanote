use std::process::Command;

#[test]
fn unknown_command_fails() {
    let out = Command::new(env!("CARGO_BIN_EXE_run"))
        .arg("does-not-exist")
        .output()
        .unwrap();
    assert!(!out.status.success());
}

#[test]
fn mobile_cli_help_passes_through_without_running_a_build() {
    let out = Command::new(env!("CARGO_BIN_EXE_run"))
        .args(["dev:ios", "--", "--help"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(String::from_utf8_lossy(&out.stdout).contains("dev"));
}

#[test]
fn options_after_command_are_not_eaten_by_runner() {
    let out = Command::new(env!("CARGO_BIN_EXE_run"))
        .args(["build:android", "--help"])
        .output()
        .unwrap();
    assert!(out.status.success());
    assert!(String::from_utf8_lossy(&out.stdout).contains("build_nsh_mobile build"));
}
