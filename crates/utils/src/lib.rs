//! LonaNote 的平台工具。

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
pub mod shell;
