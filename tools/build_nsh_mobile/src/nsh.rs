//! NSH 0.9 的移动端适配。只读 CLI 的生成目录，原生工程使用自己独立的入口副本。
use crate::{Platform, checked, copy_dir, output, write_changed};
use anyhow::{Context, Result, bail, ensure};
use clap::{Args, ValueEnum};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Clone, Copy, Debug, ValueEnum, PartialEq, Eq)]
pub(crate) enum Mode {
    Debug,
    Release,
}

#[derive(Args)]
pub(crate) struct Native {
    platform: Platform,
    #[arg(long)]
    mode: Mode,
    #[arg(long)]
    id: String,
    #[arg(long)]
    version_name: String,
    #[arg(long)]
    build_number: u64,
    #[arg(long)]
    output_dir: PathBuf,
    #[arg(long, value_delimiter = ',', required = true)]
    arch: Vec<String>,
    #[arg(long)]
    sdk: Option<String>,
    #[arg(long)]
    ndk: Option<PathBuf>,
    #[arg(long, default_value_t = 26)]
    min_sdk: u32,
}

#[derive(Serialize)]
pub(crate) struct Identity {
    pub id: String,
    pub name: String,
    pub version: String,
    pub build: u64,
    pub development: bool,
}

// 只替换 NSH 生成的两个构造调用，保留组件、主题和能力注册。格式变化时禁止静默使用错误身份。
pub(crate) fn root_source(input: &str, identity: &Identity) -> Result<String> {
    let json = serde_json::to_string(identity)?;
    let mut code = String::new();
    let mut replaced = [0, 0];
    for line in input.lines() {
        if line.trim_start().starts_with(".app_id(") && line.trim_end().ends_with(')') {
            code.push_str(&format!("        .app_id({:?})", identity.id));
            replaced[0] += 1;
        } else if line.trim_start().starts_with(".app_info_json(") && line.trim_end().ends_with(')')
        {
            code.push_str(&format!("        .app_info_json({json:?})"));
            replaced[1] += 1;
        } else {
            code.push_str(line);
        }
        code.push('\n');
    }
    ensure!(
        replaced == [1, 1],
        "NSH 入口格式已变化，无法设置原生应用身份，请检查 NSH 版本"
    );
    Ok(code)
}

pub(crate) fn abi(name: &str) -> Result<(&'static str, &'static str)> {
    match name {
        "arm64-v8a" => Ok(("aarch64-linux-android", "aarch64-linux-android")),
        "armeabi-v7a" => Ok(("armv7-linux-androideabi", "armv7a-linux-androideabi")),
        "x86_64" => Ok(("x86_64-linux-android", "x86_64-linux-android")),
        _ => bail!("不支持的 Android ABI {name}"),
    }
}

pub(crate) fn ios_target(sdk: &str, arch: &str) -> Result<&'static str> {
    match (sdk, arch) {
        ("iphoneos", "arm64") => Ok("aarch64-apple-ios"),
        ("iphonesimulator", "arm64") => Ok("aarch64-apple-ios-sim"),
        ("iphonesimulator", "x86_64") => Ok("x86_64-apple-ios"),
        _ => bail!("不支持的 iOS 架构 {sdk}/{arch}"),
    }
}

fn ndk_bin(ndk: &Path) -> Result<PathBuf> {
    let host = match env::consts::OS {
        "macos" => "darwin-x86_64",
        "linux" => "linux-x86_64",
        "windows" => "windows-x86_64",
        other => bail!("不支持的 Android 构建主机 {other}"),
    };
    let dir = ndk.join("toolchains/llvm/prebuilt").join(host).join("bin");
    ensure!(dir.is_dir(), "找不到 NDK 工具链 {}", dir.display());
    Ok(dir)
}

pub(crate) fn validate_output(
    root: &Path,
    platform: Platform,
    profile: &str,
    dir: &Path,
) -> Result<()> {
    // 构建会清理过期的 ABI、Java 文件和资源，只允许写原生工具的专属生成目录。
    let valid = match platform {
        Platform::Android => {
            dir == root
                .join("platform/android/app/build/generated/nsh")
                .join(profile)
        }
        Platform::Ios => dir.is_absolute() && dir.ends_with("DerivedSources/NshMobile"),
    };
    ensure!(
        valid
            && !dir.is_symlink()
            && !dir
                .components()
                .any(|c| c == std::path::Component::ParentDir),
        "拒绝替换非 NSH 构建目录 {}",
        dir.display()
    );
    if let Ok(rel) = dir.strip_prefix(root) {
        for parent in rel.ancestors() {
            ensure!(
                !root.join(parent).is_symlink(),
                "构建目录包含符号链接 {}",
                dir.display()
            );
        }
    }
    Ok(())
}

pub(crate) fn exclusive(path: &Path) -> Result<fs::File> {
    let file = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    file.lock()
        .with_context(|| format!("无法锁定 {}", path.display()))?;
    Ok(file)
}

// 延续 NSH 开发模式对第三方依赖的优化，同时给本地业务 crate 保留完整的调试信息。
pub(crate) fn dev_packages(local: &[&str], lock: &str) -> Result<toml::Table> {
    let mut packages = toml::Table::new();
    packages.insert(
        "*".into(),
        toml::Value::try_from(json!({"opt-level": 3, "debug": "line-tables-only"}))?,
    );
    let deps: toml::Table = lock.parse()?;
    for package in deps
        .get("package")
        .and_then(toml::Value::as_array)
        .context("Cargo.lock 缺少 package")?
    {
        if let Some(name) = package.get("name").and_then(toml::Value::as_str)
            && package.get("source").is_none()
            && local.contains(&name)
        {
            packages.insert(
                name.into(),
                toml::Value::try_from(json!({"opt-level": 0, "debug": true}))?,
            );
        }
    }
    Ok(packages)
}

fn prepare(root: &Path, options: &Native, runner: &Path, assets: &Path) -> Result<()> {
    let config: Value = serde_json::from_slice(&fs::read(root.join("nsh.json"))?)?;
    let identity = Identity {
        id: options.id.clone(),
        name: config["name"]
            .as_str()
            .context("nsh.json 缺少 name")?
            .into(),
        version: options.version_name.clone(),
        build: options.build_number,
        development: options.mode == Mode::Debug,
    };
    // 两个 IDE 可能同时启动，避免同时写 .nsh/rust-describe。
    let _prepare = exclusive(&root.join(".nsh/mobile/prepare.lock"))?;
    let mut nsh = Command::new("nsh");
    nsh.current_dir(root)
        .arg("build")
        .arg("--out")
        .arg(assets)
        .env("RUSTUP_TOOLCHAIN", "nightly")
        .env("CARGO_TARGET_DIR", root.join("target"));
    if options.mode == Mode::Release {
        nsh.arg("--release");
    }
    if cfg!(target_os = "macos") {
        // 两个平台都要先编译 macOS 描述程序。保持 Xcode 和 Gradle 的工具链路径一致，
        // 避免 cc 等构建脚本因 DEVELOPER_DIR 在有值和无值之间切换而失效。
        nsh.env(
            "DEVELOPER_DIR",
            output(Command::new("xcode-select").arg("-p"))?,
        )
        .env(
            "SDKROOT",
            output(Command::new("xcrun").args(["--sdk", "macosx", "--show-sdk-path"]))?,
        )
        .env_remove("IPHONEOS_DEPLOYMENT_TARGET");
    }
    checked(&mut nsh)?;
    let workspace = root.join(".nsh/rust-describe");
    let source = workspace.join(format!("rust-{}", options.platform.name()));
    let mut manifest: toml::Table = fs::read_to_string(source.join("Cargo.toml"))
        .context("找不到 NSH 0.9 生成的移动端入口，请检查 CLI 和 rust/root 配置")?
        .parse()?;
    let ios = options.platform == Platform::Ios;
    let name = if ios {
        "nsh_mobile_ios"
    } else {
        "nsh_mobile_android"
    };
    manifest.remove("bin");
    manifest.insert("workspace".into(), toml::Value::Table(toml::Table::new()));
    let mut lib = toml::Table::new();
    lib.insert("name".into(), name.into());
    lib.insert("path".into(), "lib.rs".into());
    lib.insert(
        "crate-type".into(),
        toml::Value::Array(vec![if ios { "staticlib" } else { "cdylib" }.into()]),
    );
    manifest.insert("lib".into(), lib.into());
    let lockfile = fs::read(workspace.join("Cargo.lock"))?;
    if options.mode == Mode::Debug {
        let metadata: Value =
            serde_json::from_str(&output(Command::new("cargo").current_dir(root).args([
                "metadata",
                "--format-version=1",
                "--no-deps",
            ]))?)?;
        let local = metadata["packages"]
            .as_array()
            .context("无法读取工作区包名")?
            .iter()
            .filter_map(|p| p["name"].as_str())
            .collect::<Vec<_>>();
        let packages = dev_packages(&local, std::str::from_utf8(&lockfile)?)?;
        manifest.insert(
            "profile".into(),
            toml::Value::try_from(json!({"dev":{"package":packages}}))?,
        );
    }
    let mut code = root_source(
        &fs::read_to_string(source.join(if ios { "main.rs" } else { "lib.rs" }))?,
        &identity,
    )?;
    if ios {
        ensure!(
            code.contains("nsh_ios_app::run_rust("),
            "NSH 已更改 iOS standalone 启动入口"
        );
        code.push_str(
            "\n#[unsafe(no_mangle)]\npub extern \"C\" fn nsh_mobile_start() { main(); }\n",
        );
    } else {
        ensure!(
            code.contains("nsh::main!("),
            "NSH 已更改 Android standalone 启动入口"
        );
    }
    let build_script = fs::read_to_string(source.join("build.rs"))?;
    ensure!(
        !ios || !build_script.contains("println!(\"cargo:rustc-link-arg-bins="),
        "请在 Xcode 工程中配置 iOS 原生链接参数"
    );
    write_changed(&runner.join("Cargo.toml"), toml::to_string(&manifest)?)?;
    write_changed(&runner.join("lib.rs"), code)?;
    write_changed(&runner.join("build.rs"), build_script)?;
    // 以 CLI 解析的依赖为准，Cargo 会裁剪未用的主机包。
    if fs::read(runner.join("source.lock")).ok().as_deref() != Some(&lockfile)
        || !runner.join("Cargo.lock").exists()
    {
        write_changed(&runner.join("Cargo.lock"), &lockfile)?;
        write_changed(&runner.join("source.lock"), lockfile)?;
    }
    let metadata = assets.join("app.json");
    let mut app: Value = serde_json::from_slice(&fs::read(&metadata)?)?;
    app["id"] = json!(identity.id);
    write_changed(&metadata, serde_json::to_vec(&app)?)?;
    write_changed(
        &runner.join("identity.json"),
        serde_json::to_vec_pretty(&identity)?,
    )?;
    Ok(())
}

pub(crate) fn java_manifest(metadata: &Value) -> Result<&str> {
    // 决议图中可能同时出现旧版传递依赖，必须选择 runner 直接链接的 Android crate。
    let graph = &metadata["resolve"];
    let direct = graph["nodes"]
        .as_array()
        .context("Cargo 缺少依赖图")?
        .iter()
        .find(|node| node["id"] == graph["root"])
        .and_then(|node| node["dependencies"].as_array())
        .context("Cargo 缺少入口依赖")?;
    metadata["packages"]
        .as_array()
        .context("Cargo 缺少依赖列表")?
        .iter()
        .find(|p| p["name"] == "nsh-platform-android" && direct.contains(&p["id"]))
        .and_then(|p| p["manifest_path"].as_str())
        .context("找不到入口直接依赖的 nsh-platform-android")
}

fn android_java(runner: &Path, triple: &str, dest: &Path) -> Result<()> {
    let data = output(Command::new("cargo").current_dir(runner).args([
        "metadata",
        "--format-version=1",
        "--filter-platform",
        triple,
        "--locked",
    ]))?;
    let metadata: Value = serde_json::from_str(&data)?;
    let path = java_manifest(&metadata)?;
    let source = Path::new(path)
        .parent()
        .context("无效的 Cargo manifest")?
        .join("java");
    ensure!(
        source.join("com/longbridge/nsh/AppActivity.java").is_file(),
        "当前 NSH 缺少 AppActivity.java"
    );
    copy_dir(&source, dest)
}

pub(crate) fn compile(root: &Path, options: &Native) -> Result<()> {
    let ios = options.platform == Platform::Ios;
    let profile = if options.mode == Mode::Debug {
        "debug"
    } else {
        "release"
    };
    let runner = root
        .join(".nsh/mobile")
        .join(options.platform.name())
        .join(profile);
    let target = root.join("target");
    let output_dir = &options.output_dir;
    validate_output(root, options.platform, profile, output_dir)?;
    fs::create_dir_all(&runner)?;
    // 同平台同模式共用 runner 和最终库，复制完成后才允许下一次构建更换身份或架构。
    let _compile = exclusive(&runner.join("compile.lock"))?;
    fs::create_dir_all(output_dir)?;
    let scratch = tempfile::Builder::new()
        .prefix(".nsh-stage-")
        .tempdir_in(output_dir)?;
    let stage = scratch.path();
    prepare(root, options, &runner, &stage.join("assets/nsh"))?;
    let mut libs = vec![];
    for arch in &options.arch {
        let mut cargo = Command::new("cargo");
        cargo
            .current_dir(&runner)
            .env("RUSTUP_TOOLCHAIN", "nightly")
            .arg(if ios { "build" } else { "rustc" })
            .arg("--target-dir")
            .arg(&target);
        if options.mode == Mode::Release {
            cargo
                .arg("--release")
                .env("CARGO_PROFILE_RELEASE_DEBUG", "1")
                .env("CARGO_PROFILE_RELEASE_STRIP", "none");
        }
        if ios {
            let sdk = options.sdk.as_deref().context("缺少 Xcode SDK")?;
            let triple = ios_target(sdk, arch)?;
            let sdkroot = output(Command::new("xcrun").args(["--sdk", sdk, "--show-sdk-path"]))?;
            checked(cargo.args(["--target", triple]).env("SDKROOT", sdkroot))?;
            libs.push(
                target
                    .join(triple)
                    .join(profile)
                    .join("libnsh_mobile_ios.a"),
            );
        } else {
            let bin = ndk_bin(options.ndk.as_deref().context("缺少 Android NDK")?)?;
            let (triple, clang) = abi(arch)?;
            let suffix = if cfg!(windows) { ".cmd" } else { "" };
            let prefix = format!("{clang}{}", options.min_sdk);
            let cc = bin.join(format!("{prefix}-clang{suffix}"));
            let var = triple.replace('-', "_");
            cargo
                .args(["--target", triple])
                .env(format!("CARGO_TARGET_{}_LINKER", var.to_uppercase()), &cc)
                .env(format!("CC_{var}"), &cc)
                .env(
                    format!("CXX_{var}"),
                    bin.join(format!("{prefix}-clang++{suffix}")),
                )
                .env(format!("AR_{var}"), bin.join("llvm-ar"));
            // 保证应用、崩溃堆栈及 Gradle 导出的原生符号能按 ELF Build ID 精确对应。
            checked(cargo.args(["--lib", "--", "-Clink-arg=-Wl,--build-id=sha1"]))?;
            if !stage.join("java").exists() {
                android_java(&runner, triple, &stage.join("java"))?;
            }
            let library = target
                .join(triple)
                .join(profile)
                .join("libnsh_mobile_android.so");
            let dir = stage.join("jniLibs").join(arch);
            fs::create_dir_all(&dir)?;
            fs::copy(&library, dir.join("libnsh.so"))?;
        }
    }
    if ios {
        let dest = stage.join("libNshMobile.a");
        if libs.len() == 1 {
            fs::copy(&libs[0], dest)?;
        } else {
            checked(
                Command::new("xcrun")
                    .args(["lipo", "-create"])
                    .args(libs)
                    .arg("-output")
                    .arg(dest),
            )?;
        }
    }
    crate::publish(stage, output_dir)
}
