# LonaNote 工具链

项目根目录的 [app_scripts.toml](../app_scripts.toml) 管理脚本、图标和发布规则。首次安装、更新全局工具和从本地源码安装的步骤见[开发指南](../docs/dev/dev.md)。

`sh run` 与 Windows 的 `run.cmd` 直接转交 `app_scripts run`，例如 `sh run dev:ios`。也可在任意子目录执行 `app_scripts run dev:ios`。

| 命令 | 用途 |
| --- | --- |
| `sh run help`、`sh run doctor` | 命令清单和工具链诊断 |
| `sh run dev` | 本机桌面开发，转发 nsh run |
| `sh run dev:ios`、`sh run dev:android` | 选择设备并启动 Debug，持续输出日志，加 `--no-logs` 可在启动后退出 |
| `sh run build:ios`、`sh run build:android` | 选择设备并安装 Release，加 `--no-install` 或在非交互环境下仅编译 |
| `sh run package:ios`、`sh run package:android` | 无需设备，本地导出 IPA、APK、AAB 和符号并校验 |
| `sh run build`、`sh run package:mac` | 调用官方桌面打包，支持 mac、win、linux 后缀 |
| `sh run icon` | [生成五个平台和默认工作区的图标](../docs/dev/dev.md#更新应用图标)，同步移动端原生资源 |
| `sh run lint` | 检查应用 Cargo workspace |
| `sh run release --dry-run` | 只读预览版本、文件和变更日志 |
| `sh run release` | 更新 CHANGELOG、根和 app Cargo 版本、相关 Cargo.lock 条目 |
| `sh run release --commit` | 更新文件、签名提交、创建附注标签并打印推送命令 |
| `sh run release --push` | 完成本地提交和标签，先打印命令再推送 |

发布前请核对 `nsh.json`、Xcode 和 Gradle 的版本和构建号，这些仍由应用手动管理。先预览，再选择一种写入方式，可加 `--major`、`--minor` 或 `--patch`。提交和推送模式要求工作区干净。网络失败后在本仓库直接重试输出的推送命令，无需重新执行 release。旧 CI 的打包脚本仍针对之前的工程结构，本次没有启用商店发布。

Xcode 打开 `platform/ios/LonaNote.xcodeproj`，Android Studio 打开 `platform/android`。IDE 回调通过 `NSH_BUILD_BIN`、Cargo 安装目录或 PATH 查找 nsh_build，命令行构建自动传入当前程序。使用 `nsh_build doctor ios` 或 `nsh_build doctor android` 单独诊断。签名、调试和导出说明见 [移动端指南](mobile.md)。
