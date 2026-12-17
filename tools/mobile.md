# NSH 移动端构建

两个原生工程都在 [platform](../platform) 里，可以直接用 IDE 打开和修改。业务入口是 [app/src/app.rs](../app/src/app.rs)。Xcode 和 Gradle 在编译时调用同一个 Rust 工具，命令行与 IDE 共用编译步骤。桌面端仍由 NSH CLI 管理。

两个工程使用模板 3、native 协议 2。请使用支持该协议的 nsh_build，运行 `sh run doctor` 确认两端均识别为自有工程。Xcode 使用共享 LonaNote Scheme，构建前准备权限输入，资源复制后再合并 NSH 配置和链接参数。Gradle 按变体准备依赖并在编译前核对指纹。升级时保留 Debug 的 `.dev` 标识和本地化资源。

## 开始开发

在仓库根目录执行以下命令。已有原生工程时无需运行初始化。

~~~bash
sh run doctor
sh run dev:ios
sh run dev:android
~~~

- 在终端用 ↑ / ↓ 移动，Enter 确认，Esc 或 `q` 取消。即使只有一台设备，也要确认后才会安装。长列表可用 Page Up / Page Down 翻页。管道输入或简易终端下，`dev` 保留编号选择，输入结束时取消。
- iOS 默认列出全部可用设备，依次为真机、已启动的模拟器和未启动的模拟器。列表超过终端高度时可滚动。选中未启动的模拟器后会自动开机并等待系统就绪，构建时只编译所选模拟器的当前架构。
- Android 只展示 `adb devices -l` 中已授权且在线的设备。Debug 构建只编译所选设备的 ABI。

### 应用显示名

| 模式 | 中文（简体和繁体） | 其他语言默认名称 |
| --- | --- | --- |
| Debug | 露娜笔记-开发 | `lonanote-dev` |
| Release | 露娜笔记 | `lonanote` |

系统按语言偏好选择图标名称。iOS 从 [App/Names](../platform/ios/App/Names/) 按构建配置选取 `InfoPlist.strings`，英文回退值由 Xcode 的 `APP_DISPLAY_NAME` 提供。Android 使用 [main](../platform/android/app/src/main/res/) 的 `app_name` 和 [debug](../platform/android/app/src/debug/res/) 的覆盖资源。改名时同步更新 [Rust 标题](../app/src/app.rs) 及其测试。显示名独立于工程名、产物文件名和包名。

### 应用标识与旧版升级

LonaNote 沿用 RN 版的移动端标识。Xcode 和 Gradle 将当前构建的实际标识传给 Rust，`nsh.json` 保持基础 ID。

| 构建模式 | iOS Bundle ID 与 Android applicationId | 对应旧版 |
| --- | --- | --- |
| Debug（`dev`） | `com.luoluoqixi.lonanote.dev` | RN 开发版 |
| Release（`build`、`package`） | `com.luoluoqixi.lonanote` | RN 正式版 |

两个模式可以共存。满足签名和版本要求时，同模式安装可能更新旧 RN 应用。早期 NSH 测试包的 `.nshdebug` 标识独立，换包名不会迁移其数据。Android 出现 `INSTALL_FAILED_UPDATE_INCOMPATIBLE` 时先检查新旧签名，优先使用匹配的签名。卸载会删除应用私有数据，安装包备份不包含笔记或设置。iOS 真机需为对应 Bundle ID 配置签名。

### 构建输出与 Rust 日志

移动端 `dev`、`build` 和 `package` 都会显示当前阶段、耗时和编译输出。交互终端在等待时显示动态省略号，并保留 Cargo 的状态和诊断颜色。重定向时 Cargo 默认输出纯文本。可用 `CARGO_TERM_COLOR=never` 或 `CARGO_TERM_COLOR=always` 手动控制。默认折叠 Xcode 的环境设置、临时路径和 Gradle 跳过的任务。需要排查完整命令时追加 `--verbose`。详细输出可能包含本机路径、签名信息和环境变量，请检查后再分享。

`dev` 默认在启动后持续输出应用日志。Rust 业务代码可以用 `log::info!`、`log::warn!` 和 `log::error!`。Android 请优先使用 `log`，不要依赖 `println!`。

- iOS 模拟器通过 `simctl`、真机通过 `devicectl` 连接标准输出和标准错误。Ctrl+C 会结束控制台会话，信号可能一并终止应用。
- Android 根据本次启动的进程号过滤 `adb logcat`，默认展示 NSH 日志、AndroidRuntime 错误和 libc 致命错误。`--verbose` 可显示此进程的其他日志。Ctrl+C 停止监听，应用可继续运行。
- 只需安装并启动时，使用 `sh run dev:ios --no-logs` 或 `sh run dev:android --no-logs`。改动源码后重新执行 `dev` 或使用 IDE 构建，日志跟随不会自动重新编译。

## 工具与原生配置

| 范围 | 本项目验证的配置 |
| --- | --- |
| 通用 | 已安装的 Rust nightly、NSH CLI 0.9.0、仓库根目录的 `nsh.json` |
| iOS | macOS、Xcode 27.0、iOS Simulator 运行时。最低部署版本为 iOS 15，签名由 Xcode 管理 |
| Android | JDK 17、Android SDK 36、Platform Tools、NDK 27.0.12077973。最低 API 26，使用工程内的 Gradle Wrapper |

`sh run doctor` 会打印环境信息并核对接入脚本的 SHA-256。它不会安装工具、修改工程或代替签名验证。可用 `rustup target list --installed --toolchain nightly` 检查本机目标。仅在缺少目标时添加所需项。

~~~bash
# Apple Silicon 模拟器和 iPhone
rustup target add --toolchain nightly aarch64-apple-ios-sim aarch64-apple-ios
# Intel 模拟器另需 x86_64-apple-ios
rustup target add --toolchain nightly aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
~~~

Android SDK 可通过 `ANDROID_HOME` 配置，工具也识别 `ANDROID_SDK_ROOT` 和 PATH 中的 `adb`。Android Studio 可使用本机 `local.properties` 指定 SDK。IDE 启动的构建需要能找到 `cargo` 和 `nsh`。

### iOS

打开 [LonaNote.xcodeproj](../platform/ios/LonaNote.xcodeproj)，选择 LonaNote Scheme 和设备，直接 Run。新增 Swift 文件时选中应用 Target。Team 可在 Signing & Capabilities 设置，或写入仅限本机的 `platform/ios/Local.xcconfig`，内容为 `DEVELOPMENT_TEAM = 你的团队ID`。该文件已忽略。CLI 可用 `NSH_IOS_TEAM` 覆盖团队。真机运行需配对设备并准备对应 Debug Bundle ID 的描述文件。

[main.swift](../platform/ios/App/main.swift) 通过 [Bridge.h](../platform/ios/App/Bridge.h) 进入 Rust 静态库。NSH 的 `nsh_ios_app::run_rust` 负责 standalone 生命周期，[Info.plist](../platform/ios/App/Info.plist) 声明 UIScene。Rust 中的组件注册、状态栏等配置保留在 NSH 生成的入口中。签名、权限、Framework、部署版本、Bundle ID、版本和构建号在 Xcode 中维护。

Xcode 可以在 Swift 入口直接断点。在调试控制台可用 `breakpoint set --file app.rs --line 12` 给当前 Rust 根组件设断点，行号随源码调整。Rust 根组件运行在 `nsh-engine` 线程。本机 Xcode 的 LLDB 可以按源码行暂停，缺少 Rust 语言插件时，部分局部变量显示会受限。

### Android

用 Android Studio 打开 [platform/android](../platform/android)。在 [app/build.gradle.kts](../platform/android/app/build.gradle.kts) 维护应用 ID、版本、ABI、SDK 和签名，在 [AndroidManifest.xml](../platform/android/app/src/main/AndroidManifest.xml) 配置权限和 Activity。可直接添加 Kotlin 或 Java 源码。默认使用 NSH 的 `com.longbridge.nsh.AppActivity` 和 Rust standalone 入口，Gradle 按构建类型加载生成的 Java、JNI 和资源。

IDE 的 Debug 构建默认包含项目配置的 ABI。CLI 使用选中设备的 ABI 缩短开发构建时间。调试时可在 Android Studio 的 Logcat 中按应用 ID 筛选。未剥离的 Debug 原生库位于 `platform/android/app/build/generated/nsh/debug/jniLibs/<ABI>/libnsh.so`。

## 构建和打包

移动端 `build` 和 `package` 默认使用 Release。两者都不会上传到商店。

- 交互终端执行 `build` 时先选设备，编译后安装到该设备，不自动启动。**Release 可能更新同包名的已安装应用**。开发调试请使用 `dev`。
- 只编译时运行 `sh run build:ios --no-install` 或 `sh run build:android --no-install`。标准输入或输出重定向时，`build` 自动跳过选择和安装。建议 CI 显式加 `--no-install`，即使分配了终端也不会等待输入。
- `package` 始终不选设备、不安装。命令会完成构建、导出和符号校验，无需先执行 `build`。

| 命令 | 默认产物 |
| --- | --- |
| `sh run build:ios` | `target/mobile/ios/Build/Products/Release-<sdk>/LonaNote.app` |
| `sh run build:android` | `platform/android/app/build/outputs/apk/release/app-release.apk` |
| `sh run package:ios` | `dist/ios/debugging/LonaNote.ipa` 和 `App.xcarchive`，dSYM 位于归档中的 `dSYMs/` |
| `sh run package:android` | `dist/android/local/` 中的 `app-release.apk`、`app-release.aab` 和 `native-debug-symbols.zip` |

iOS 选择模拟器时 `<sdk>` 为 `iphonesimulator`，真机和纯构建时为 `iphoneos`。

**签名和编译模式分别控制。** 默认本地包适合验收，不能直接用来上架。Android 的本地 Release 包和正式应用共用包名，若设备已安装不同签名的正式应用，请用独立 Debug 版测试，避免卸载或覆盖已有数据。

- iOS 使用 [ExportOptions.plist](../platform/ios/ExportOptions.plist) 的 `debugging` 导出方式，IPA 只能安装到描述文件允许的设备。通过 `NSH_IOS_EXPORT_OPTIONS` 指定自己的导出 plist，可选择 `app-store-connect`、`release-testing`、`enterprise` 等方式。只允许本地导出，输出目录为 `dist/ios/<method>/`。请预先在 Xcode 配好对应的证书和描述文件。
- Android 本地 Release 用开发 keystore 签名。发布时通过环境变量设置 `NSH_ANDROID_KEYSTORE`（建议使用绝对路径）、`NSH_ANDROID_STORE_PASSWORD`、`NSH_ANDROID_KEY_ALIAS` 和 `NSH_ANDROID_KEY_PASSWORD`。使用独立签名配置时输出到 `dist/android/distribution/`。请在 CI 密钥管理中配置凭据。
- 在分发流程中设置 `NSH_REQUIRE_DISTRIBUTION=1`，可以拒绝 Android 默认开发密钥及 iOS 的 `debugging` 导出。该检查只约束签名配置，不能替代商店的证书和上架校验。本地开发时取消设置该变量。

打包先在临时目录里生成文件。iOS 校验 IPA 签名、应用标识及 IPA、归档、dSYM 的 UUID。Android 核对 DEX、应用标识及各 ABI 从 Rust 库到 APK、AAB、调试符号的 ELF Build ID。校验成功后才替换对应产物。保留每次分发的整套符号文件，下次成功打包会刷新同名文件。

