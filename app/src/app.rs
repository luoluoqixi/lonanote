//! LonaNote 的首个跨平台界面入口。

use lonanote_core::config::{app_path, system_locale};
use nsh_base::theme;
use nsh_core::element::desktop::window as app_window;
use nsh_core::prelude::*;

fn app_name(language: &str, dev: bool) -> &'static str {
    let primary = language.split(['-', '_']).next().unwrap_or_default();
    match (primary.eq_ignore_ascii_case("zh"), dev) {
        (true, true) => "露娜笔记-开发",
        (true, false) => "露娜笔记",
        (false, true) => "lonanote-dev",
        (false, false) => "lonanote",
    }
}

/// 应用根组件。
#[component]
pub fn App() -> impl IntoElement {
    #[cfg(all(debug_assertions, any(target_os = "ios", target_os = "android")))]
    log::info!("LonaNote Rust UI 已启动");
    // 只传递宿主环境，工作区和设置在需要时再加载。
    system_locale::init_system_locale(locale().as_str());
    if let Some(data_dir) = data_dir() {
        let mut paths = app_path::resolve_default_paths(data_dir);
        if let Some(cache_dir) = nsh_core::cache_dir() {
            paths.cache_dir = cache_dir.to_string_lossy().into_owned();
        }
        app_path::init_paths(paths);
    }

    // 显示名跟随首选界面语言，避免受日期、数字等地区格式影响。
    let dev = app_info().map_or(cfg!(debug_assertions), |info| info.development);
    let name = app_name(locale_settings().languages.first().as_str(), dev);
    let count = signal(0_u32);
    let content = move || {
        view()
            .flex_1()
            .bg(move || theme().background)
            .text_color(move || theme().foreground)
            .child(
                view().flex_1().p_safe_area().child(
                    view()
                        .flex_1()
                        .items_center()
                        .justify_center()
                        .gap_4()
                        .child(
                            text(name)
                                .text_size(px(30.0))
                                .text_color(move || theme().foreground),
                        )
                        .child(
                            text(move || format!("NSH Rust app · Count: {}", count.get()))
                                .text_size(px(17.0)),
                        )
                        .child(
                            view()
                                .px_5()
                                .py_3()
                                .rounded(px(10.0))
                                .bg(move || theme().primary)
                                .active(|style| style.opacity(0.6))
                                .on_press(move || count.update(|value| *value += 1))
                                .child(
                                    text("Tap")
                                        .text_size(px(17.0))
                                        .text_color(move || theme().primary_foreground),
                                ),
                        ),
                ),
            )
    };

    // 桌面端创建窗口，移动端复用同一个根内容。
    app_window()
        .id("main")
        .title(name.to_owned())
        .content(content)
}

#[cfg(test)]
#[test]
fn localized_app_names() {
    for lang in ["zh", "zh-CN", "zh-Hant-TW", "zh_HK", "ZH-hans"] {
        assert_eq!(app_name(lang, true), "露娜笔记-开发");
        assert_eq!(app_name(lang, false), "露娜笔记");
    }
    for lang in ["en", "ja-JP", "fr", "zhx", ""] {
        assert_eq!(app_name(lang, true), "lonanote-dev");
        assert_eq!(app_name(lang, false), "lonanote");
    }
}
