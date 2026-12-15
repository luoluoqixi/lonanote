use crate::Platform;
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path};

const FILES: &[(&str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/templates.rs"));

#[derive(Deserialize)]
struct Config {
    name: String,
    id: String,
    version: String,
    build: u64,
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(crate) fn init(root: &Path, platform: Platform, version: &str) -> Result<()> {
    let os = platform.name();
    let parent = root.join("platform");
    let dest = parent.join(os);
    fs::create_dir_all(&parent)?;
    if dest.symlink_metadata().is_ok() {
        ensure!(
            !dest.is_symlink() && dest.is_dir() && fs::read_dir(&dest)?.next().is_none(),
            "{} 已存在且非空或是符号链接，已保留原工程",
            dest.display()
        );
    }
    let config: Config = serde_json::from_slice(&fs::read(root.join("nsh.json"))?)?;
    ensure!(
        !config.name.is_empty()
            && config
                .name
                .chars()
                .all(|c| c.is_alphanumeric() || c == '_' || c == '-'),
        "应用名称只支持文字、数字、下划线和短横线"
    );
    ensure!(
        config.id.contains('.')
            && config
                .id
                .split('.')
                .all(|s| s.starts_with(|c: char| c.is_ascii_alphabetic())
                    && s.bytes().all(|c| c.is_ascii_alphanumeric()
                        || (platform == Platform::Android && c == b'_')
                        || (platform == Platform::Ios && c == b'-'))),
        "无效的 {os} 应用 ID"
    );
    ensure!(
        config.version.split('.').all(|s| s.parse::<u32>().is_ok())
            && (1..=2_100_000_000).contains(&config.build),
        "版本或构建号无效"
    );
    let stage = tempfile::Builder::new()
        .prefix(".nsh-init-")
        .tempdir_in(&parent)?;
    let mut managed = BTreeMap::new();
    let prefix = format!("{os}/");
    for &(file, bytes) in FILES {
        let Some(relative) = file.strip_prefix(&prefix) else {
            continue;
        };
        let rel = relative.replace("NshTemplate", &config.name);
        let path = stage.path().join(&rel);
        fs::create_dir_all(path.parent().unwrap())?;
        let data = if rel.ends_with(".jar") || rel.ends_with(".png") {
            bytes.to_vec()
        } else {
            std::str::from_utf8(bytes)?
                .replace("NshTemplate", &config.name)
                .replace("org.nsh.template", &config.id)
                .replace("__VERSION__", &config.version)
                .replace("__BUILD__", &config.build.to_string())
                .into_bytes()
        };
        fs::write(&path, &data)?;
        #[cfg(unix)]
        if rel.ends_with(".sh") || rel == "gradlew" {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
        }
        if rel.starts_with("nsh/") {
            managed.insert(rel, hash(&data));
        }
    }
    ensure!(!managed.is_empty(), "缺少 {os} 模板");
    seed_icon(root, stage.path(), platform)?;
    let manifest = json!({"templateVersion":1,"nshVersion":version,"managedFiles":managed});
    fs::write(
        stage.path().join("nsh/manifest.json"),
        serde_json::to_vec_pretty(&manifest)?,
    )?;
    // remove_dir 只接受空目录，用户在生成期间添加了文件也不会被覆盖。
    if dest.exists() {
        fs::remove_dir(&dest)?;
    }
    fs::rename(stage.path(), &dest)?;
    println!("已初始化 {}", dest.display());
    Ok(())
}

// 新工程可直接沿用仓库中已有的图标。只操作尚未发布的模板副本。
fn seed_icon(root: &Path, stage: &Path, platform: Platform) -> Result<()> {
    let source = root
        .join("tools/assets/icons")
        .join(format!("icon_{}.png", platform.name()));
    if !source.is_file() {
        return Ok(());
    }
    match platform {
        Platform::Ios => {
            let dir = stage.join("App/Assets.xcassets/AppIcon.appiconset");
            let contents = dir.join("Contents.json");
            let mut catalog: Value = serde_json::from_slice(&fs::read(&contents)?)?;
            catalog["images"][0]["filename"] = json!("AppIcon.png");
            fs::copy(source, dir.join("AppIcon.png"))?;
            fs::write(contents, serde_json::to_vec_pretty(&catalog)?)?;
        }
        Platform::Android => {
            let dir = stage.join("app/src/main/res");
            fs::create_dir_all(dir.join("drawable-nodpi"))?;
            fs::copy(source, dir.join("drawable-nodpi/ic_launcher.png"))?;
            fs::remove_file(dir.join("drawable/ic_launcher.xml"))?;
        }
    }
    Ok(())
}

pub(crate) fn check(root: &Path, platform: Platform, version: &str) -> Result<()> {
    let dir = root.join("platform").join(platform.name());
    let data: Value = serde_json::from_slice(
        &fs::read(dir.join("nsh/manifest.json"))
            .with_context(|| format!("{} 缺少初始化记录", dir.display()))?,
    )?;
    for (rel, sum) in data["managedFiles"]
        .as_object()
        .context("缺少管理文件列表")?
    {
        ensure!(
            rel.starts_with("nsh/")
                && Path::new(rel)
                    .components()
                    .all(|c| matches!(c, std::path::Component::Normal(_))),
            "无效的管理文件路径"
        );
        if hash(&fs::read(dir.join(rel))?) != *sum {
            eprintln!("{} 已由用户修改，会保留该文件。", dir.join(rel).display());
        }
    }
    let original = data["nshVersion"].as_str().context("缺少初始 NSH 版本")?;
    if original != version {
        eprintln!("NSH 已从 {original} 变为 {version}，请核对原生接入脚本。现有工程会保留。");
    }
    println!(
        "{} · 模板 {} · 初始化时 NSH {}",
        dir.display(),
        data["templateVersion"],
        original
    );
    Ok(())
}
