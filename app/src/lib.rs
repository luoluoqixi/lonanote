//! LonaNote 的 NSH Rust UI 入口。

mod app;

use nsh_core::prelude::*;

/// 向 NSH 注册应用根组件。
#[native_module("lonanote/native")]
fn native(registry: &mut Registry) {
    registry.register::<app::App>();
}

pub use app::App;
