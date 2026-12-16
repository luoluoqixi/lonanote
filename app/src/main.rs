//! 在当前机器的桌面 NSH host 中运行 LonaNote。

#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
use nsh_platform_linux as platform;
#[cfg(target_os = "macos")]
use nsh_platform_macos as platform;
#[cfg(target_os = "windows")]
use nsh_platform_windows as platform;

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
fn main() -> impl std::process::Termination {
    env_logger::init();
    platform::run_app(
        platform::AppSource::Rust(platform::Root::of::<nsh_app_lonanote::App>()),
        platform::AppOptions {
            title: if cfg!(debug_assertions) {
                "lonanote-dev"
            } else {
                "lonanote"
            }
            .to_owned(),
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            app_id: "com.luoluoqixi.lonanote".to_owned(),
            size: (1024, 768),
            ..Default::default()
        },
    )
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
compile_error!("桌面 cargo run 仅支持 macOS、Windows 和 Linux。iOS/Android 请使用 nsh run。");
