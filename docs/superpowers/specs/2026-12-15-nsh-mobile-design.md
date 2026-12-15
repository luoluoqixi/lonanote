# NSH 移动端工程与构建约定

在根目录运行 `sh run dev` 启动桌面。`dev:ios`、`dev:android` 每次交互选设备，然后构建并启动 Debug 版。即使只有一台也要输入编号，取消或输入结束时不得安装。Android 验收使用 USB 真机，iOS 使用已启动的模拟器。调试应用使用独立的标识以保护已有数据。

`build:ios` 和 `build:android` 默认生成 Release 应用。`package:ios` 归档导出 IPA 和 dSYM，`package:android` 生成 APK、AAB 和原生符号。区分本地签名与商店分发，验证签名和包内容，不上传。原生 IDE 和命令行复用相同的 Rust 编译步骤。

`tools/run` 只通过 TOML 分发命令和通用参数。`tools/build_nsh_mobile` 提供 CLI 和库，负责初始化、设备选择、构建、安装及打包。NSH 0.9 的适配集中管理，沿用 standalone 入口，按原生工程实际 ID、版本和构建模式生成元数据。调试无需执行发布打包。Xcode、Gradle 负责平台配置、原生代码和签名。

`init` 只初始化空目录，记录版本和接入脚本摘要。初始化后 `platform/ios` 与 `platform/android` 由项目维护，正常构建不覆盖原生源码。推迟工程自动升级、外部 target 和仓库拆分。
