#!/bin/sh
set -eu
cd "$SRCROOT/../.."
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
case "$CONFIGURATION" in
    Debug) mode=debug ;;
    Release) mode=release ;;
    *) echo "error: 未识别的 Xcode 配置 $CONFIGURATION"; exit 1 ;;
esac
# 清除 Xcode 注入的交叉编译环境，保证命令行工具和描述程序使用 macOS SDK。
# Rust 库按 Xcode 的实际 SDK 与架构单独交叉编译。
/usr/bin/env -i HOME="$HOME" USER="$USER" TMPDIR="$TMPDIR" PATH="$PATH" \
    RUSTUP_TOOLCHAIN=nightly CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" \
    DEVELOPER_DIR="$DEVELOPER_DIR" IPHONEOS_DEPLOYMENT_TARGET="$IPHONEOS_DEPLOYMENT_TARGET" \
    cargo run --quiet --manifest-path tools/Cargo.toml -p build_nsh_mobile -- \
    native ios --mode "$mode" --sdk "$PLATFORM_NAME" --arch "$(echo "$ARCHS" | tr ' ' ',')" \
    --id "$PRODUCT_BUNDLE_IDENTIFIER" --version-name "$MARKETING_VERSION" --build-number "$CURRENT_PROJECT_VERSION" \
    --output-dir "$DERIVED_FILE_DIR/NshMobile"
resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/nsh"
mkdir -p "$resources"
/usr/bin/rsync -a --delete "$DERIVED_FILE_DIR/NshMobile/assets/nsh/" "$resources/"
