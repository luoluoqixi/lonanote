# NSH 移动端构建实现计划

> 2026 年 12 月 15 日已完成本地验收。日常命令、签名配置和工程维护方式见[移动端使用说明](../../../tools/build_nsh_mobile/README.md)。

**目标**　用统一入口构建、调试并导出两个平台的 standalone 应用。

**架构**　TOML 配置调用独立 Rust CLI。原生工程回调 CLI 的 Rust 编译子命令，复用 NSH 生成的组件注册和启动入口。

**技术栈**　Rust nightly、NSH 0.9、Xcode、Gradle、Android NDK。

**规格**　[移动端工程与构建约定](../specs/2026-12-15-nsh-mobile-design.md)

## 全局约束与审查重点

保护现有应用和工程，测试拒绝覆盖、单设备等待与取消、错误退出码、Debug 与 Release 身份隔离、缺少签名时禁止伪装分发包。所有外部命令按参数数组执行。

## 任务

- [x] 在 `tools/run` 测试命令解析、透传和失败路径，更新根脚本与配置。在 `tools/build_nsh_mobile` 测试设备与模板契约。运行 `cargo test --manifest-path tools/Cargo.toml`。
- [x] 在 `src/nsh.rs` 测试原生元数据、生成文件格式变更和 Cargo 构建参数，隔离平台产物。检查 Debug 和 Release 入口。
- [x] 在 `templates/android` 与 `src/android.rs` 接入 Gradle、AppActivity 和多架构 Rust 库，执行 `sh run dev:android`、`build:android`、`package:android`，检查 UI、APK、AAB 与符号。
- [x] 在 `templates/ios` 与 `src/ios.rs` 接入 Xcode、Swift 和 Rust，执行 `sh run dev:ios`、`build:ios`、`package:ios`，检查 UI、归档、IPA 与符号。
- [x] 复查移动端主动选择、IDE 入口、重复构建和原生修改保护，运行工作区回归测试、格式检查和 Clippy，写入使用说明。
