//! 原生工程调用同一个 Rust 构建入口，避免命令行和 IDE 产生两套产物。
mod android;
mod artifacts;
mod devices;
mod ios;
mod nsh;
mod project;
#[cfg(test)]
mod tests;

use anyhow::{Context, Result, ensure};
use clap::{Parser, Subcommand, ValueEnum};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, ValueEnum)]
pub enum Platform {
    Ios,
    Android,
}

impl Platform {
    fn name(self) -> &'static str {
        match self {
            Self::Ios => "ios",
            Self::Android => "android",
        }
    }
}

#[derive(Parser)]
#[command(version, about = "构建和运行 NSH 独立移动应用")]
struct Cli {
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    /// 仅在空目录初始化原生工程
    Init { platform: Platform },
    /// 选择设备、编译 Debug 版本并启动
    #[command(alias = "run")]
    Dev { platform: Platform },
    /// 编译 Release 版本
    Build { platform: Platform },
    /// 导出签名安装包和调试符号
    Package { platform: Platform },
    /// 检查构建工具和移动端环境
    Doctor,
    /// 由 Xcode Build Phase 或 Gradle Task 调用
    #[command(hide = true)]
    Native(nsh::Native),
}

pub fn run() -> Result<()> {
    let args = Cli::parse();
    let root = env::current_dir()?;
    ensure!(
        root.join("nsh.json").is_file(),
        "请在包含 nsh.json 的应用根目录运行"
    );
    match args.action {
        Action::Init { platform } => project::init(&root, platform, &nsh_version()?),
        Action::Dev { platform } => dev(&root, platform),
        Action::Build { platform } => build(&root, platform, false),
        Action::Package { platform } => build(&root, platform, true),
        Action::Native(settings) => nsh::compile(&root, &settings),
        Action::Doctor => {
            let version = nsh_version()?;
            println!("NSH {version}");
            checked(Command::new("rustup").args([
                "target",
                "list",
                "--installed",
                "--toolchain",
                "nightly",
            ]))?;
            if cfg!(target_os = "macos") {
                checked(Command::new("xcodebuild").arg("-version"))?;
            }
            checked(Command::new("java").arg("-version"))?;
            checked(android::adb().arg("version"))?;
            for os in [Platform::Ios, Platform::Android] {
                project::check(&root, os, &version)?;
            }
            Ok(())
        }
    }
}

fn nsh_version() -> Result<String> {
    let line = output(Command::new("nsh").arg("--version"))?;
    Ok(line
        .split_whitespace()
        .nth(1)
        .context("无法识别 NSH 版本")?
        .to_owned())
}

// 同一平台的两个 CLI 不应同时更新原生构建目录或替换同一组导出文件。
// IDE 回调使用独立的编译锁，不能重复获取这里的锁。
fn platform_lock(root: &Path, platform: Platform) -> Result<fs::File> {
    let dir = root.join(".nsh/mobile").join(platform.name());
    fs::create_dir_all(&dir)?;
    nsh::exclusive(&dir.join("cli.lock"))
}

pub fn dev(root: &Path, platform: Platform) -> Result<()> {
    let devices = match platform {
        Platform::Ios => ios::list()?,
        Platform::Android => android::list()?,
    };
    let device = devices::choose(
        &devices,
        &mut std::io::stdin().lock(),
        &mut std::io::stdout().lock(),
    )?;
    let _lock = platform_lock(root, platform)?;
    println!(
        "正在为 {} 构建 Debug，首次编译 Rust 依赖可能需要几分钟。",
        device.label
    );
    match platform {
        Platform::Ios => ios::dev(root, device),
        Platform::Android => android::dev(root, device),
    }
}

pub fn build(root: &Path, platform: Platform, package: bool) -> Result<()> {
    let _lock = platform_lock(root, platform)?;
    match platform {
        Platform::Ios => ios::release(root, package),
        Platform::Android => android::release(root, package),
    }
}

fn checked(cmd: &mut Command) -> Result<()> {
    let tool = cmd.get_program().to_string_lossy().into_owned();
    let status = cmd.status().with_context(|| format!("无法运行 {tool}"))?;
    ensure!(status.success(), "{tool} 执行失败 ({status})");
    Ok(())
}

fn output(cmd: &mut Command) -> Result<String> {
    let tool = cmd.get_program().to_string_lossy().into_owned();
    let out = cmd.output().with_context(|| format!("无法运行 {tool}"))?;
    ensure!(
        out.status.success(),
        "{tool} 执行失败 ({})\n{}{}",
        out.status,
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    Ok(String::from_utf8(out.stdout)?.trim().to_owned())
}

fn write_changed(path: &Path, data: impl AsRef<[u8]>) -> Result<()> {
    if fs::read(path).ok().as_deref() != Some(data.as_ref()) {
        fs::create_dir_all(path.parent().context("缺少父目录")?)?;
        fs::write(path, data)?;
    }
    Ok(())
}

fn copy_dir(src: &Path, dst: &Path) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let dest = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else if entry.file_type()?.is_file() {
            fs::copy(entry.path(), dest)?;
        }
    }
    Ok(())
}

// 只切换本轮生成的条目。构建或校验失败时不触碰上一套可用的安装包和符号。
fn publish(stage: &Path, dest: &Path) -> Result<()> {
    let backup = tempfile::Builder::new()
        .prefix(".nsh-previous-")
        .tempdir_in(dest)?;
    let mut moved = Vec::new();
    let result = (|| -> Result<()> {
        for entry in fs::read_dir(stage)? {
            let entry = entry?;
            let target = dest.join(entry.file_name());
            let old = backup.path().join(entry.file_name());
            ensure!(
                !target.is_symlink(),
                "拒绝替换符号链接 {}",
                target.display()
            );
            if target.try_exists()? {
                fs::rename(&target, &old)?;
            }
            moved.push((entry.path(), target.clone(), old));
            fs::rename(entry.path(), target)?;
        }
        Ok(())
    })();
    if let Err(error) = result {
        let previous = backup.keep();
        for (src, target, old) in moved.into_iter().rev() {
            if target.try_exists()? {
                fs::rename(&target, src)?;
            }
            if old.try_exists()? {
                fs::rename(old, target)
                    .with_context(|| format!("原产物保留在 {}", previous.display()))?;
            }
        }
        fs::remove_dir(previous)?;
        return Err(error);
    }
    Ok(())
}

fn one_file(dir: &Path, extension: &str) -> Result<PathBuf> {
    let files = fs::read_dir(dir)
        .with_context(|| format!("无法读取 {}", dir.display()))?
        .map(|f| f.map(|e| e.path()))
        .collect::<std::io::Result<Vec<_>>>()?;
    let mut matching = files
        .into_iter()
        .filter(|f| f.extension().is_some_and(|v| v == extension));
    let file = matching
        .next()
        .with_context(|| format!("{} 中缺少 .{extension} 产物", dir.display()))?;
    ensure!(
        matching.next().is_none(),
        "{} 中存在多个 .{extension}，无法确定产物",
        dir.display()
    );
    Ok(file)
}
