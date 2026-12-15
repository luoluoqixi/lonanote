# NSH 移动端构建

两个原生工程都在 [platform](../../platform) 里，可以直接用 IDE 打开和修改。业务入口是 [app/src/app.rs](../../app/src/app.rs)。Xcode 和 Gradle 在编译时调用同一个 Rust 工具，命令行与 IDE 共用编译步骤。桌面端仍由 NSH CLI 管理。

## 开始开发

在仓库根目录执行以下命令。已有原生工程时无需运行初始化。

~~~bash
sh run doctor
sh run dev:ios
sh run dev:android
~~~

- 每次都要输入编号，只有一台设备时也会等你选择。输入 `q` 或结束输入会取消，命令以非零状态退出，不执行构建和安装。
- iOS 优先显示可用真机和已启动的模拟器。输入 `a` 展开其余模拟器。只有未启动的模拟器时直接显示完整列表。选择模拟器后会自动启动它。
- Android 从 `adb devices -l` 读取在线设备，自动排除离线和未授权设备。授权 USB 调试后，按编号选择目标手机。CLI 只为它的 ABI 构建 Debug 库。
- 两端的 Debug 标识均为 `com.luoluoqixi.lonanote.nshdebug`，与现有正式版和旧开发版隔离。Release 使用 `com.luoluoqixi.lonanote`。
- 命令行的移动端 `dev` 完成构建、安装、启动后退出。改动 Rust 或原生代码后可重新执行命令，也可以从 IDE 运行。当前没有文件监听、自动重启或持续日志跟随。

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

打开 [LonaNote.xcodeproj](../../platform/ios/LonaNote.xcodeproj)，选择 LonaNote Scheme 和设备，直接 Run。新增 Swift 文件时选中应用 Target。Team 可在 Signing & Capabilities 设置，或写入仅限本机的 `platform/ios/Local.xcconfig`，内容为 `DEVELOPMENT_TEAM = 你的团队ID`。该文件已忽略。CLI 可用 `NSH_IOS_TEAM` 覆盖团队。真机运行需配对设备并准备对应 Debug Bundle ID 的描述文件。

[main.swift](../../platform/ios/App/main.swift) 通过 [Bridge.h](../../platform/ios/App/Bridge.h) 进入 Rust 静态库。NSH 的 `nsh_ios_app::run_rust` 负责 standalone 生命周期，[Info.plist](../../platform/ios/App/Info.plist) 声明 UIScene。Rust 中的组件注册、状态栏等配置保留在 NSH 生成的入口中。签名、权限、Framework、部署版本、Bundle ID、版本和构建号在 Xcode 中维护。

Xcode 可以在 Swift 入口直接断点。在调试控制台可用 `breakpoint set --file app.rs --line 12` 给当前 Rust 根组件设断点，行号随源码调整。Rust 根组件运行在 `nsh-engine` 线程。本机 Xcode 的 LLDB 可以按源码行暂停，缺少 Rust 语言插件时，部分局部变量显示会受限。

### Android

用 Android Studio 打开 [platform/android](../../platform/android)。在 [app/build.gradle.kts](../../platform/android/app/build.gradle.kts) 维护应用 ID、版本、ABI、SDK 和签名，在 [AndroidManifest.xml](../../platform/android/app/src/main/AndroidManifest.xml) 配置权限和 Activity。可直接添加 Kotlin 或 Java 源码。默认使用 NSH 的 `com.longbridge.nsh.AppActivity` 和 Rust standalone 入口，Gradle 按构建类型加载生成的 Java、JNI 和资源。

IDE 的 Debug 构建默认包含项目配置的 ABI。CLI 使用选中设备的 ABI 缩短开发构建时间。调试时可在 Android Studio 的 Logcat 中按应用 ID 筛选。未剥离的 Debug 原生库位于 `platform/android/app/build/generated/nsh/debug/jniLibs/<ABI>/libnsh.so`。

## 构建和打包

移动端的 `build` 和 `package` 都默认使用 Release，无需传 `--release`。`package` 会完成所需构建，可以直接执行。两者都不会向设备安装 Release 包，也不会上传到商店。

| 命令 | 默认产物 |
| --- | --- |
| `sh run build:ios` | `target/mobile/ios/Build/Products/Release-iphoneos/LonaNote.app` |
| `sh run build:android` | `platform/android/app/build/outputs/apk/release/app-release.apk` |
| `sh run package:ios` | `dist/ios/debugging/LonaNote.ipa` 和 `App.xcarchive`，dSYM 位于归档中的 `dSYMs/` |
| `sh run package:android` | `dist/android/local/` 中的 `app-release.apk`、`app-release.aab` 和 `native-debug-symbols.zip` |

**签名和编译模式分别控制。** 默认本地包适合验收，不能直接用来上架。Android 的本地 Release 包和正式应用共用包名，若设备已安装不同签名的正式应用，请用独立 Debug 版测试，避免卸载或覆盖已有数据。

- iOS 使用 [ExportOptions.plist](../../platform/ios/ExportOptions.plist) 的 `debugging` 导出方式，IPA 只能安装到描述文件允许的设备。通过 `NSH_IOS_EXPORT_OPTIONS` 指定自己的导出 plist，可选择 `app-store-connect`、`release-testing`、`enterprise` 等方式。只允许本地导出，输出目录为 `dist/ios/<method>/`。请预先在 Xcode 配好对应的证书和描述文件。
- Android 本地 Release 用开发 keystore 签名。发布时通过环境变量设置 `NSH_ANDROID_KEYSTORE`（建议使用绝对路径）、`NSH_ANDROID_STORE_PASSWORD`、`NSH_ANDROID_KEY_ALIAS` 和 `NSH_ANDROID_KEY_PASSWORD`。使用独立签名配置时输出到 `dist/android/distribution/`。请在 CI 密钥管理中配置凭据。
- 在分发流程中设置 `NSH_REQUIRE_DISTRIBUTION=1`，可以拒绝 Android 默认开发密钥及 iOS 的 `debugging` 导出。该检查只约束签名配置，不能替代商店的证书和上架校验。本地开发时取消设置该变量。

打包先在临时目录里生成文件。iOS 校验 IPA 签名、应用标识及 IPA、归档、dSYM 的 UUID。Android 核对 DEX、应用标识及各 ABI 从 Rust 库到 APK、AAB、调试符号的 ELF Build ID。校验成功后才替换对应产物。保留每次分发的整套符号文件，下次成功打包会刷新同名文件。

## 工程初始化与升级

`sh run init:ios` 和 `sh run init:android` 仅用于新工程。工具读取 `nsh.json` 的应用名称、ID、版本和构建号，把 [templates](templates) 写入不存在或为空的 `platform/<平台>`。已有内容和符号链接会被拒绝。初始化后以原生工程的 ID、版本号和构建号为准，应用名称及 Rust 根组件仍从 NSH 配置读取。

`platform/<平台>/nsh/manifest.json` 记录初始化时的 NSH 版本、模板版本和接入脚本摘要。当前未实现自动合并升级。升级 NSH 时可在隔离的空目录生成新模板，对照本地改动手工迁移。不要在现有工程中删除 `platform/` 后重建。

## 实现边界

1. [tools/run](../run) 从 [run_config.toml](../run/config/run_config.toml) 分发命令。它不依赖移动端 crate。也可在根目录直接运行 `cargo run --manifest-path tools/Cargo.toml -p build_nsh_mobile -- dev ios`。
2. [Xcode Build Phase](../../platform/ios/nsh/build.sh) 和 [Gradle Task](../../platform/android/nsh/mobile.gradle) 调用内部 `native` 子命令。它先执行 `nsh build`，取得 NSH 生成的组件入口和资源。移动端不依赖 NSH 自定义 target，也不会在 Debug 时执行 `nsh package`。
3. [nsh.rs](src/nsh.rs) 从 `.nsh/rust-describe` 读取 NSH 0.9 的入口，写到 `.nsh/mobile/<平台>/<模式>`，再按原生工程的实际身份构建。iOS 链接 `staticlib`，Android 使用 `cdylib` 和 Cargo 解析出的同版本 Java 宿主。生成目录与 Cargo 的 `target/` 都可以重新构建，不需要手工编辑。
4. 适配依赖 NSH 生成工程的内部结构。升级时重点检查入口格式、原生链接项、Java 宿主和资源布局。模板和正式工程分开维护，日常构建不会用模板替换原生源码。
