# LonaNote 工具

在仓库根目录执行 `sh run help` 查看命令。Windows 可使用 `run.cmd`。应用和工具使用两个独立的 Cargo workspace。

| 命令 | 用途 |
| --- | --- |
| `sh run dev` | 调用 `nsh run` 启动当前桌面平台 |
| `sh run dev:ios`、`sh run dev:android` | 每次选择设备，构建并安装 Debug 应用 |
| `sh run build:ios`、`sh run build:android` | 构建 Release 应用，不安装 |
| `sh run package:ios`、`sh run package:android` | 导出移动端安装包并核对调试符号 |
| `sh run doctor` | 列出移动端工具版本、Rust targets 和原生工程模板信息 |
| `sh run icon` | 从 `tools/assets/icons/icon.png` 生成原生工程和默认工作区图标 |
| `sh run lint` | 对应用和工具两个 workspace 执行 Clippy |

[run/config/run_config.toml](run/config/run_config.toml) 管理命令分发。运行器支持平台覆写，配置命令后面的参数原样追加到最后一条子命令。例如 `sh run dev --help` 和 `sh run dev -- --help` 都可以查看 NSH 的帮助。

移动端的环境、签名、调试、产物路径以及初始化规则见 [build_nsh_mobile](build_nsh_mobile/README.md)。桌面平台继续使用 NSH CLI。图标输出路径在 [icon_config.toml](icon_gen/config/icon_config.toml) 中维护。
