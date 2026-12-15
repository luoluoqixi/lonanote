//! 对照本次编译结果检查安装包，防止增量构建复用旧库或错配崩溃符号。
use crate::{checked, one_file, output};
use anyhow::{Context, Result, ensure};
use object::{Object, read::ReadCache};
use serde_json::Value;
use std::{
    fs::{self, File},
    io,
    path::Path,
    process::Command,
};
use zip::ZipArchive;

pub(crate) fn check_ids(label: &str, ids: &[&[u8]]) -> Result<()> {
    ensure!(
        ids.first().is_some_and(|id| !id.is_empty()) && ids.iter().all(|id| id == &ids[0]),
        "{label} 的原生库与调试符号标识缺失或不一致，请检查增量构建缓存"
    );
    Ok(())
}

fn elf_id(file: File, symbols: bool) -> Result<Vec<u8>> {
    let cache = ReadCache::new(file);
    let elf = object::File::parse(&cache)?;
    if symbols {
        ensure!(elf.has_debug_symbols(), "原生符号文件缺少调试信息");
    }
    Ok(elf.build_id()?.context("ELF 缺少 Build ID")?.to_vec())
}

fn packed_id(archive: &mut ZipArchive<File>, path: &str, symbols: bool) -> Result<Vec<u8>> {
    let mut entry = archive
        .by_name(path)
        .with_context(|| format!("安装包缺少 {path}"))?;
    // FULL 符号可以达到数百 MB，逐个展开至临时文件，不需要整份常驻内存。
    let mut temp = tempfile::tempfile()?;
    io::copy(&mut entry, &mut temp)?;
    elf_id(temp, symbols).with_context(|| format!("读取 {path} 失败"))
}

pub(crate) fn android(jni: &Path, package: &Path, id: &str) -> Result<()> {
    let open = |name: &str| -> Result<_> { Ok(ZipArchive::new(File::open(package.join(name))?)?) };
    let mut apk = open("app-release.apk")?;
    let mut aab = open("app-release.aab")?;
    let mut symbols = open("native-debug-symbols.zip")?;
    for (archive, base, dex) in [
        (&mut apk, "", "classes.dex"),
        (&mut aab, "base/", "base/dex/classes.dex"),
    ] {
        let metadata: Value =
            serde_json::from_reader(archive.by_name(&format!("{base}assets/nsh/app.json"))?)?;
        ensure!(
            metadata["id"] == id && archive.by_name(dex)?.size() > 0,
            "安装包中的 NSH 身份或 DEX 异常"
        );
    }
    let mut count = 0;
    for entry in fs::read_dir(jni)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let abi = entry
            .file_name()
            .into_string()
            .map_err(|_| anyhow::anyhow!("无效的 ABI 目录名"))?;
        let lib = format!("{abi}/libnsh.so");
        let source = elf_id(File::open(jni.join(&lib))?, false)?;
        let from_apk = packed_id(&mut apk, &format!("lib/{lib}"), false)?;
        let from_aab = packed_id(&mut aab, &format!("base/lib/{lib}"), false)?;
        let debug = packed_id(&mut symbols, &format!("{lib}.dbg"), true)?;
        check_ids(&abi, &[&source, &from_apk, &from_aab, &debug])?;
        println!("{abi} 原生库、APK、AAB 和符号的 Build ID 一致");
        count += 1;
    }
    ensure!(count > 0, "没有可验证的 Android 原生库");
    Ok(())
}

fn uuid(path: &Path) -> Result<String> {
    let info = output(
        Command::new("xcrun")
            .args(["dwarfdump", "--uuid"])
            .arg(path),
    )?;
    let mut ids = info
        .lines()
        .filter_map(|line| line.strip_prefix("UUID: "))
        .filter_map(|s| s.split_whitespace().next())
        .collect::<Vec<_>>();
    ids.sort_unstable();
    ensure!(!ids.is_empty(), "{} 没有 UUID", path.display());
    Ok(ids.join(","))
}

pub(crate) fn ios(archive: &Path, ipa: &Path) -> Result<()> {
    let dir = tempfile::tempdir()?;
    checked(
        Command::new("ditto")
            .args(["-x", "-k"])
            .arg(ipa)
            .arg(dir.path()),
    )?;
    let app = one_file(&dir.path().join("Payload"), "app")?;
    checked(
        Command::new("codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(&app),
    )?;
    let info = |key| {
        output(
            Command::new("plutil")
                .args(["-extract", key, "raw", "-o", "-"])
                .arg(app.join("Info.plist")),
        )
    };
    let executable = info("CFBundleExecutable")?;
    let metadata: Value = serde_json::from_slice(&fs::read(app.join("nsh/app.json"))?)?;
    ensure!(
        metadata["id"] == info("CFBundleIdentifier")?,
        "IPA 中的 NSH 身份与 Bundle ID 不一致"
    );
    let name = app.file_name().context("找不到 IPA 内的应用名")?;
    let packaged = uuid(&app.join(&executable))?;
    let archived = uuid(
        &archive
            .join("Products/Applications")
            .join(name)
            .join(&executable),
    )?;
    let dsym = uuid(
        &archive
            .join("dSYMs")
            .join(format!("{}.dSYM", name.to_string_lossy())),
    )?;
    check_ids(
        "iOS",
        &[packaged.as_bytes(), archived.as_bytes(), dsym.as_bytes()],
    )?;
    println!("IPA 签名验证通过，IPA、归档和 dSYM 的 UUID 一致（{packaged}）");
    Ok(())
}
