use crate::{
    checked,
    devices::{self, Device},
    nsh, one_file, output,
};
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

pub(crate) fn adb() -> Command {
    for key in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Some(dir) = env::var_os(key) {
            let exe = PathBuf::from(dir)
                .join("platform-tools")
                .join(if cfg!(windows) { "adb.exe" } else { "adb" });
            if exe.is_file() {
                return Command::new(exe);
            }
        }
    }
    Command::new("adb")
}

pub(crate) fn list() -> Result<Vec<Device>> {
    let data = output(adb().args(["devices", "-l"]))?;
    if data.lines().any(|l| l.contains("unauthorized")) {
        eprintln!("部分设备尚未授权，请在手机上允许 USB 调试。");
    }
    Ok(devices::android(&data))
}

fn gradle(root: &Path) -> Command {
    let project = root.join("platform/android");
    let mut cmd = Command::new(project.join(if cfg!(windows) {
        "gradlew.bat"
    } else {
        "gradlew"
    }));
    cmd.current_dir(project)
        .args(["--console=plain", "--max-workers=4"]);
    cmd
}

fn apk(root: &Path, mode: &str) -> Result<(PathBuf, String)> {
    let dir = root
        .join("platform/android/app/build/outputs/apk")
        .join(mode);
    let meta: Value = serde_json::from_slice(&fs::read(dir.join("output-metadata.json"))?)?;
    let app_id = meta["applicationId"].as_str().context("APK 缺少应用 ID")?;
    let files = meta["elements"].as_array().context("缺少 APK 产物")?;
    ensure!(
        files.len() == 1,
        "请选择单个通用 APK，当前生成了 {} 个产物",
        files.len()
    );
    let file = dir.join(files[0]["outputFile"].as_str().context("APK 缺少文件名")?);
    ensure!(file.is_file(), "{} 不存在", file.display());
    Ok((file, app_id.into()))
}

pub(crate) fn dev(root: &Path, device: &Device) -> Result<()> {
    let target = || {
        let mut cmd = adb();
        cmd.args(["-s", &device.id]);
        cmd
    };
    let abi = output(target().args(["shell", "getprop", "ro.product.cpu.abi"]))?;
    nsh::abi(&abi)?;
    checked(
        gradle(root)
            .arg(":app:assembleDebug")
            .arg(format!("-Pnsh.devAbi={abi}")),
    )?;
    let (file, id) = apk(root, "debug")?;
    checked(target().args(["install", "-r"]).arg(&file))?;
    let component = format!("{id}/com.longbridge.nsh.AppActivity");
    let result = output(target().args(["shell", "am", "start", "-W", "-S", "-n", &component]))?;
    ensure!(
        result.contains("Status: ok") && !result.contains("Error:"),
        "启动失败\n{result}"
    );
    std::thread::sleep(Duration::from_millis(1500));
    let pid =
        output(target().args(["shell", "pidof", &id])).context("应用已退出，请检查 adb logcat")?;
    println!("已启动 {id} · PID {pid} · {}", device.label);
    Ok(())
}

pub(crate) fn release(root: &Path, package: bool) -> Result<()> {
    let local = env::var("NSH_ANDROID_KEYSTORE")
        .unwrap_or_default()
        .trim()
        .is_empty();
    if local {
        ensure!(
            env::var_os("NSH_REQUIRE_DISTRIBUTION").is_none(),
            "要求发布签名，请先配置 NSH_ANDROID_KEYSTORE"
        );
        eprintln!("注意：Release 使用本机开发签名，仅供本地验收，不可上架。");
    }
    let mut cmd = gradle(root);
    cmd.arg(":app:assembleRelease");
    if package {
        cmd.arg(":app:bundleRelease");
    }
    checked(&mut cmd)?;
    let (file, id) = apk(root, "release")?;
    println!("已构建 {id} · {}", file.display());
    if package {
        let outputs = root.join("platform/android/app/build/outputs");
        let bundle = one_file(&outputs.join("bundle/release"), "aab")?;
        let dest = root
            .join("dist/android")
            .join(if local { "local" } else { "distribution" });
        fs::create_dir_all(&dest)?;
        let stage = tempfile::tempdir_in(&dest)?;
        fs::copy(file, stage.path().join("app-release.apk"))?;
        fs::copy(bundle, stage.path().join("app-release.aab"))?;
        let symbols = outputs.join("native-debug-symbols/release/native-debug-symbols.zip");
        fs::copy(&symbols, stage.path().join("native-debug-symbols.zip"))
            .with_context(|| format!("缺少原生符号 {}", symbols.display()))?;
        let jni = root.join("platform/android/app/build/generated/nsh/release/jniLibs");
        crate::artifacts::android(&jni, stage.path(), &id)?;
        crate::publish(stage.path(), &dest)?;
        println!("APK、AAB 和调试符号已导出至 {}", dest.display());
    }
    Ok(())
}
