# LonaNote 开发指南

当前开发版使用 Rust + NSH 重写。桌面端由 NSH CLI 启动，iOS 和 Android 使用仓库内的原生工程。下文命令默认在 LonaNote 根目录执行。

## 准备环境

1. 通过 [rustup](https://rustup.rs/) 安装 Rust nightly。在项目根目录设置目录级工具链，确保 `sh run lint` 等直接调用 Cargo 的命令也使用 nightly。已默认使用 nightly 时可跳过第二条命令。

   ```bash
   rustup toolchain install nightly --component clippy
   rustup override set nightly
   cargo +nightly --version
   ```

2. 按 [NSH 文档](https://nsh.dev/zh-CN/docs/) 安装官方 `nsh` CLI，运行 `nsh --version` 检查。当前 [应用依赖](../../app/Cargo.toml) 和本项目验证过的 CLI 版本均为 `0.9.0`。
3. 按需准备目标平台环境。iOS 需要 macOS、Xcode 和对应的设备或模拟器。Android 需要 JDK 17、Android SDK、Platform Tools 和 NDK。所需 Rust targets、SDK 版本及签名设置见[移动端指南](../../tools/mobile.md)。只开发桌面端时可跳过移动端配置。

## 安装和更新两个工具

`app_scripts` 读取根目录的 [app_scripts.toml](../../app_scripts.toml)，负责执行命令、生成图标和管理版本。发布需要的提交解析和变更日志功能已内置，无需额外安装 `convco` 或 `cargo-edit`。`nsh_build` 将桌面命令交给 `nsh`，并协调移动端的 Rust、Xcode 和 Gradle 构建。

**首次安装和后续更新使用相同的命令。** 确认对应仓库的默认分支已推送且当前环境可以访问，然后执行需要安装或更新的那一行。

```bash
cargo +nightly install --locked --git https://github.com/luoluoqixi/app_scripts.git
cargo +nightly install --locked --git https://github.com/luoluoqixi/nsh_build.git
```

`--locked` 使用各工具仓库的 `Cargo.lock`。需要固定版本时追加 `--tag <标签>` 或 `--rev <提交哈希>`。需要强制覆盖已安装的二进制时追加 `--force`。更新工具后通常可以继续使用原来的项目命令，无需重新初始化原生工程。

用 `cargo +nightly install --list` 查看已安装的工具、版本和来源。从 GitHub 安装时，仓库地址后的 `#` 短哈希标识实际安装的提交。即使工具的 `--version` 输出没变，也可以据此确认是否已更新。`cargo update` 只更新当前工程的依赖，不能升级这两个全局命令。

如果两个工具的源码目录与 `lonanote/` 同级，可以直接安装本地改动。修改工具源码后重新执行对应命令即可，普通应用开发无需准备这两个源码目录。

```bash
cargo +nightly install --locked --path ../app_scripts
cargo +nightly install --locked --path ../nsh_build
```

确保 Cargo 的二进制目录在 `PATH` 中，默认是 `~/.cargo/bin`，Windows 下是 `%USERPROFILE%\.cargo\bin`。在应用根目录验证安装和配置。

```bash
app_scripts --version
nsh_build --version
app_scripts check
sh run help
sh run doctor
```

`app_scripts check` 只校验配置。`doctor` 会检查两个移动端环境和接入脚本，单独诊断可用 `nsh_build doctor ios` 或 `nsh_build doctor android`。

## 日常开发

`sh run dev` 等价于 `app_scripts run dev`。Windows PowerShell 使用 `.\run.cmd dev`，其他命令同样替换前缀即可。`app_scripts` 从当前目录向上查找配置，默认以配置文件所在目录为项目根。在其他目录可用 `app_scripts --app-scripts /path/to/lonanote/app_scripts.toml run dev`，如需单独指定项目根，在 `run` 前添加 `--project-root <目录>`。

| 命令 | 用途 |
| --- | --- |
| `sh run dev` | 在本机桌面启动 `nsh run` |
| `sh run dev:ios` | 选择 iPhone 或模拟器，构建并启动 Debug 应用 |
| `sh run dev:android` | 从已授权且在线的 adb 设备中选择目标，构建并启动 Debug 应用 |
| `sh run lint` | 对整个 Cargo workspace 运行 Clippy，将警告视为错误 |
| `cargo +nightly test --workspace --locked` | 运行 workspace 测试 |
| `sh run icon` | [更新五个平台和默认工作区的图标](#更新应用图标) |

移动端用 ↑ / ↓ 选择设备，Enter 确认，Esc 取消。iOS 默认列出全部可用设备，长列表可用 Page Up / Page Down 翻页。`dev` 在启动后持续显示应用日志，Ctrl+C 结束会话。可加 `--no-logs` 在启动后退出。Rust 业务日志使用 `log::info!` 等宏，详见[构建输出与 Rust 日志](../../tools/mobile.md#构建输出与-rust-日志)。

移动端沿用 RN 版的[应用标识](../../tools/mobile.md#应用标识与旧版升级)。Debug 使用 `com.luoluoqixi.lonanote.dev`，Release 使用 `com.luoluoqixi.lonanote`。同模式安装时请留意旧版数据与签名兼容性。

要调试断点或查看崩溃日志，可直接用 Xcode 打开 [LonaNote.xcodeproj](../../platform/ios/LonaNote.xcodeproj)，或用 Android Studio 打开 [platform/android](../../platform/android/)。两个工程已接入 Rust 构建，无需执行 `init`。

### 从哪里开始修改

- [app/src/app.rs](../../app/src/app.rs) 定义应用根组件。[nsh.json](../../nsh.json) 指定 NSH 入口和应用元数据。
- [crates/core](../../crates/core/) 和 [crates/utils](../../crates/utils/) 放共享业务逻辑与工具函数。成员列表见 [Cargo.toml](../../Cargo.toml)。
- [platform](../../platform/) 放移动端原生源码、权限、签名和打包配置。`.nsh/` 和 `target/` 是生成目录。
- 修改运行命令、图标输出或版本规则时，分别编辑 `app_scripts.toml` 的 `[scripts]`、`[icon]` 或 `[release]`。

### 更新应用图标

默认只需替换 [icon.png](../../tools/assets/icons/icon.png)，保留 1024 × 1024 的正方形画布和不透明背景。需要改变桌面图标的轮廓时，再更新同尺寸的 [mask.png](../../tools/assets/icons/mask.png)。在项目根目录执行 `sh run icon`，Windows 使用 `.\run.cmd icon`。构建和打包直接使用生成结果，换图后需要主动执行一次。

| 平台 | 生成结果与使用位置 |
| --- | --- |
| Windows、Linux | 使用遮罩，生成 `icon_win.png`、`icon_linux.png`。NSH 按 [nsh.json](../../nsh.json) 中的路径打包为 Windows ICO 和 Linux PNG |
| macOS | 使用遮罩并在每边留出 100 px，生成 `icon_mac.png`，NSH 打包时转换为多尺寸 ICNS |
| iOS | 输出不含 Alpha 通道的 `icon_ios.png`，同步到 [AppIcon.appiconset](../../platform/ios/App/Assets.xcassets/AppIcon.appiconset/)，由 Xcode 生成各尺寸图标 |
| Android | 保留完整的 `icon_android.png`，并向 [res](../../platform/android/app/src/main/res/) 写入五档密度的自适应图层、背景色和普通、圆形入口 XML |
| 默认工作区 | 使用遮罩并写入 [默认工作区资源](../../crates/core/assets/default_workspace/assets/images/icon.png) |

五张平台 PNG 均放在 [tools/assets/icons/](../../tools/assets/icons/)。Android 工程的 `minSdk` 为 26，默认使用 `adaptive`。当前图标可以自动分离纯色背景和单色标志，单色主题图层从前景的 Alpha 生成。更换为渐变背景或复杂标志时，在 [app_scripts.toml](../../app_scripts.toml) 已有的 `[icon.outputs.android]` 中按需启用以下字段。前景和单色图需透明底，背景图需完全不透明，三者均使用正方形 PNG。

```toml
foreground = "tools/assets/icons/android/foreground.png"
background = "tools/assets/icons/android/background.png"  # 纯色也可写成 "#2D2E30"
monochrome = "tools/assets/icons/android/monochrome.png"  # 省略时自动生成，false 关闭
```

`foreground_inset = 0.16` 为前景和单色图的每边留出 16% 的画布。若素材已留好安全边距，可改为 `0.0`。各图层可单独覆盖，未指定的部分仍需符合自动提取条件。自定义图层只影响 Android 自适应资源。

请将生成资源与 [app_scripts.icons.json](../../platform/android/app_scripts.icons.json) 一并纳入版本管理。该清单用于检查 Android 资源是否被手改。遇到冲突时先将自定义素材移到输入目录并配置路径，再重新生成。

## 构建与打包

| 平台 | 构建 | 打包 |
| --- | --- | --- |
| 当前桌面平台 | `sh run build` | `sh run package` |
| iOS | `sh run build:ios` | `sh run package:ios` |
| Android | `sh run build:android` | `sh run package:android` |

桌面的 `build` 和 `package` 都调用 `nsh package`，可加 `:mac`、`:win` 或 `:linux` 指定平台。移动端默认构建 Release，三个移动端命令均可加 `--verbose` 查看详细输出。

- `build` 在交互终端中选择设备并安装，不自动启动。Release 可能更新同包名应用。只需编译时使用 `sh run build:ios --no-install` 或 `sh run build:android --no-install`，非交互环境默认跳过安装。
- `package` 直接编译和导出，始终无需选择设备，也不会安装。

iOS 默认导出到 `dist/ios/debugging/`，Android 默认导出到 `dist/android/local/`。这些本地包用于验收，上架前请按[移动端指南](../../tools/mobile.md)配置分发签名并保留调试符号。

## 版本与变更日志

先用 `sh run release --dry-run` 读取 Git 历史并预览版本和文件变更。确认结果后，按需要选择以下一种方式。`--dry-run`、`--commit`、`--push` 互斥。

- `sh run release` 更新 `CHANGELOG.md`、根目录和 `app/` 的 Cargo 版本以及相关锁文件条目。
- `sh run release --commit` 还会签名提交、创建附注标签并打印手动推送命令。
- `sh run release --push` 完成上述步骤，先打印推送命令，再执行推送。网络中断时只需重试已打印的命令，避免重复升版。

当前 [Release 工作流](../../.github/workflows/release.yml) 仍会响应版本标签推送，其中的 Tauri 命令和 `ui/android` 路径已过时。正式推送发布标签前先迁移并验证该工作流。

提交和推送模式要求工作区干净。发布前还需手动核对 `nsh.json`、Xcode 和 Gradle 中的版本与构建号。发布命令不负责上传商店。其他参数见 `sh run release --help` 和[工具命令速查](../../tools/README.md)。
