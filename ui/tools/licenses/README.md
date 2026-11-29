# 第三方许可维护

在 ui 目录安装好应用和编辑器依赖后，运行唯一命令：

```sh
bun run licenses:generate
```

工具使用 Bun 执行 generate.js 和 download.js，不执行 Git 或安装依赖。许可仅通过上述命令手动更新，打包直接使用现有的 ALL_LICENSES.txt。

## 发布文本

每次运行都根据当前输入重新生成整份 ALL_LICENSES.txt，写入临时文件后替换旧清单。收集范围见下文。Android Maven 和 iOS CocoaPods 的原生许可需要另行核对。

## 自动收集规则

- npm：从两个 Bun 锁文件获取版本，收集应用直接依赖、rn-ui-kit 和内嵌编辑器的依赖树，以及运行时 Babel helper。仅使用版本与锁文件相符的本地原文，排除开发依赖、workspace 自有包和明确登记的开发工具。
- Rust：读取 Core、工具库、Tauri 和 RN Rust 绑定的 Cargo.toml / Cargo.lock，包含 target 条件与 workspace 继承，排除 dev/build/path 自有依赖。
- CodeMirror、Babel、HeroUI 等已登记项目按 `ui/src/components/settings/license_groups.json` 合并。其他 npm scope 有多个子包时在列表中按 scope 合并，标题去掉 @，详情保留子包名、版本和正文。
- 字体等非包管理器资源在 generate.js 的 bundledAssets 中登记。目前包含 Fira Code 6.2，正文位于 ui/assets/fonts/fira_code/LICENSE.txt。

本地缺少正文时，通过 HTTPS 获取准确版本材料。Cargo 发布包校验锁文件 checksum，npm 发布包校验 Bun 锁文件中的 SHA-512。仓库回退通过 GitHub 官方 API 读取准确提交。

下载原文缓存到已忽略的 .temp/license_materials/，后续生成时可复用。上游正文无法取得时，保留可核对的许可声明并输出警告。


## 展示与验证

桌面和移动应用将同一份离线 TXT 嵌入 Rust Core。Rust 使用后台线程解析并缓存索引，页面退出时可取消加载。列表读取按名称排序的项目摘要，支持按子包名搜索。详情单独读取对应项目的分段原文，复制全部时才读取完整 TXT。独立浏览器通过静态资源读取 TXT。

在 ui 目录运行前端许可测试，在仓库根目录运行 Rust 许可测试。

```sh
bun test ./tests/third_party.test.tsx
cargo test -p lonanote-core --test licenses
```
