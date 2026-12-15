use crate::{
    checked,
    devices::{self, Device},
    one_file, output,
};
use anyhow::{Context, Result, ensure};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

pub(crate) fn list() -> Result<Vec<Device>> {
    let sims =
        output(Command::new("xcrun").args(["simctl", "list", "devices", "available", "--json"]))?;
    let phones = output(Command::new("xcrun").args(["xcdevice", "list", "--timeout", "2"]))
        .unwrap_or_else(|err| {
            eprintln!("无法列出真机：{err}");
            "[]".into()
        });
    devices::ios(&phones, &sims)
}

fn xcode(root: &Path, configuration: &str, destination: &str) -> Result<Command> {
    let project = one_file(&root.join("platform/ios"), "xcodeproj")?;
    let scheme = project.file_stem().context("找不到共享方案")?;
    let mut cmd = Command::new("xcodebuild");
    cmd.current_dir(root)
        .arg("-project")
        .arg(&project)
        .arg("-scheme")
        .arg(scheme)
        .args([
            "-configuration",
            configuration,
            "-destination",
            destination,
            "-derivedDataPath",
        ])
        .arg(root.join("target/mobile/ios"))
        .args(["-quiet", "-disableAutomaticPackageResolution"]);
    if let Ok(team) = env::var("NSH_IOS_TEAM") {
        cmd.arg(format!("DEVELOPMENT_TEAM={team}"));
    }
    Ok(cmd)
}

fn app(root: &Path, configuration: &str, sdk: &str) -> Result<PathBuf> {
    one_file(
        &root.join(format!(
            "target/mobile/ios/Build/Products/{configuration}-{sdk}"
        )),
        "app",
    )
}

pub(crate) fn dev(root: &Path, device: &Device) -> Result<()> {
    if device.simulator {
        checked(Command::new("xcrun").args(["simctl", "bootstatus", &device.id, "-b"]))?;
        // Xcode 27 使用 DeviceHub，模拟器也可以在没有图形会话的环境中运行。
        let developer = output(Command::new("xcode-select").arg("-p"))?;
        let dir = Path::new(&developer);
        if let Some(gui) = [
            dir.join("Applications/Simulator.app"),
            dir.join("../Applications/DeviceHub.app"),
        ]
        .iter()
        .find(|p| p.exists())
        {
            let _ = Command::new("open")
                .arg(gui)
                .args(["--args", "-CurrentDeviceUDID", &device.id])
                .status();
        }
    }
    checked(xcode(root, "Debug", &format!("id={}", device.id))?.arg("build"))?;
    let path = app(
        root,
        "Debug",
        if device.simulator {
            "iphonesimulator"
        } else {
            "iphoneos"
        },
    )?;
    let id = output(
        Command::new("plutil")
            .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
            .arg(path.join("Info.plist")),
    )?;
    if device.simulator {
        checked(
            Command::new("xcrun")
                .args(["simctl", "install", &device.id])
                .arg(path),
        )?;
        let launch = output(
            Command::new("xcrun")
                .env("SIMCTL_CHILD_NSH_DEVELOPMENT", "1")
                .args([
                    "simctl",
                    "launch",
                    "--terminate-running-process",
                    &device.id,
                    &id,
                ]),
        )?;
        // simctl 返回进程号时 UIKit 可能还没完成启动，不能把随即退出当作启动成功。
        let pid = launch
            .split_whitespace()
            .last()
            .and_then(|v| v.parse::<u32>().ok())
            .filter(|pid| *pid > 0)
            .with_context(|| format!("无法读取模拟器应用 PID，{launch}"))?;
        std::thread::sleep(std::time::Duration::from_secs(1));
        checked(Command::new("/bin/kill").arg("-0").arg(pid.to_string()))
            .context("应用在启动时退出，请用 Xcode 查看启动日志")?;
        println!("{launch}");
    } else {
        checked(
            Command::new("xcrun")
                .args([
                    "devicectl",
                    "device",
                    "install",
                    "app",
                    "--device",
                    &device.id,
                ])
                .arg(path),
        )?;
        checked(Command::new("xcrun").args([
            "devicectl",
            "device",
            "process",
            "launch",
            "--device",
            &device.id,
            "--terminate-existing",
            "--environment-variables",
            r#"{"NSH_DEVELOPMENT":"1"}"#,
            &id,
        ]))?;
    }
    println!("已启动 {id} · {}", device.label);
    Ok(())
}

pub(crate) fn export_method(
    options: &serde_json::Value,
    require_distribution: bool,
) -> Result<&str> {
    ensure!(
        options
            .get("destination")
            .is_none_or(|dest| dest == "export"),
        "package 仅支持导出本地 IPA，请将 destination 设置为 export"
    );
    let method = options["method"]
        .as_str()
        .context("ExportOptions.plist 缺少 method")?;
    ensure!(
        matches!(
            method,
            "debugging" | "release-testing" | "app-store-connect" | "enterprise"
        ),
        "不支持的 IPA 导出方式 {method}"
    );
    ensure!(
        method != "debugging" || !require_distribution,
        "要求发布签名，请指定 NSH_IOS_EXPORT_OPTIONS"
    );
    Ok(method)
}

pub(crate) fn release(root: &Path, package: bool) -> Result<()> {
    let mut cmd = xcode(root, "Release", "generic/platform=iOS")?;
    if !package {
        println!("正在构建 iOS Release 应用…");
        checked(cmd.arg("build"))?;
        println!("已构建 {}", app(root, "Release", "iphoneos")?.display());
        return Ok(());
    }
    let plist = env::var_os("NSH_IOS_EXPORT_OPTIONS")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join("platform/ios/ExportOptions.plist"));
    let options = serde_json::from_str(&output(
        Command::new("plutil")
            .args(["-convert", "json", "-o", "-"])
            .arg(&plist),
    )?)?;
    let method = export_method(&options, env::var_os("NSH_REQUIRE_DISTRIBUTION").is_some())?;
    if method == "debugging" {
        eprintln!("Release 使用 Apple 开发签名，只供描述文件允许的设备安装。");
    }
    let dest = root.join("dist/ios").join(method);
    fs::create_dir_all(&dest)?;
    let stage = tempfile::tempdir_in(&dest)?;
    let archive = stage.path().join("App.xcarchive");
    println!("正在归档 iOS Release 应用…");
    checked(cmd.arg("-archivePath").arg(&archive).arg("archive"))?;
    let export = tempfile::tempdir_in(&dest)?;
    println!("正在导出 IPA（{method}）…");
    checked(
        Command::new("xcodebuild")
            .args(["-exportArchive", "-archivePath"])
            .arg(&archive)
            .arg("-exportPath")
            .arg(export.path())
            .arg("-exportOptionsPlist")
            .arg(plist),
    )?;
    let file = one_file(export.path(), "ipa")?;
    crate::artifacts::ios(&archive, &file)?;
    let name = file.file_name().context("缺少 IPA 文件名")?;
    fs::rename(&file, stage.path().join(name))?;
    crate::publish(stage.path(), &dest)?;
    println!(
        "已导出 {method} 签名的 {}，符号保存在 {}",
        dest.join(name).display(),
        dest.join("App.xcarchive/dSYMs").display()
    );
    Ok(())
}
