#!/bin/sh
set -eu
host_root="$(cd "$SRCROOT/../.." && pwd -P)"
app_root="${NSH_APP_ROOT:-$host_root}"
cd "$app_root"
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ -n "${NSH_BUILD_BIN:-}" ]; then
    tool="$NSH_BUILD_BIN"
elif [ -n "${CARGO_INSTALL_ROOT:-}" ] && [ -x "$CARGO_INSTALL_ROOT/bin/nsh_build" ]; then
    tool="$CARGO_INSTALL_ROOT/bin/nsh_build"
elif [ -x "${CARGO_HOME:-$HOME/.cargo}/bin/nsh_build" ]; then
    tool="${CARGO_HOME:-$HOME/.cargo}/bin/nsh_build"
elif [ -x "$HOME/.cargo/bin/nsh_build" ]; then
    tool="$HOME/.cargo/bin/nsh_build"
else
    tool="$(command -v nsh_build || true)"
fi
if [ ! -x "$tool" ] || [ ! -f "$tool" ]; then
    echo "error: 未找到 nsh_build，请安装或设置 NSH_BUILD_BIN ($tool)" >&2
    exit 1
fi
case "$CONFIGURATION" in
    Debug) mode=debug ;;
    Release) mode=release ;;
    *) echo "error: 未识别的 Xcode 配置 $CONFIGURATION"; exit 1 ;;
esac
generated="$DERIVED_FILE_DIR/NshMobile"
if [ -n "${XCODE_VERSION_ACTUAL:-}" ]; then
    if [ "$INFOPLIST_FILE" != "$generated/Info.plist" ] || [ "$CODE_SIGN_ENTITLEMENTS" != "$generated/App.entitlements" ]; then
        echo "error: Xcode 必须使用 NSH 生成的 Info.plist 与 App.entitlements，请核对协议 2 迁移步骤" >&2
        exit 1
    fi
    case "$OTHER_LDFLAGS" in
        *"@$generated/link.rsp"*) ;;
        *) echo "error: OTHER_LDFLAGS 缺少 NSH 的 @link.rsp 输入" >&2; exit 1 ;;
    esac
fi
# 清除 Xcode 注入的交叉编译环境，保证命令行工具和描述程序使用 macOS SDK。
# Rust 库按 Xcode 的实际 SDK 与架构单独交叉编译。
/usr/bin/env -i HOME="$HOME" USER="$USER" TMPDIR="$TMPDIR" PATH="$PATH" \
    RUSTUP_TOOLCHAIN=nightly CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" \
    DEVELOPER_DIR="$DEVELOPER_DIR" IPHONEOS_DEPLOYMENT_TARGET="$IPHONEOS_DEPLOYMENT_TARGET" \
    "$tool" --project-root "$app_root" \
    native ios --protocol 2 --host-root "$host_root" --mode "$mode" --sdk "$PLATFORM_NAME" --arch "$(echo "$ARCHS" | tr ' ' ',')" \
    --id "$PRODUCT_BUNDLE_IDENTIFIER" --version-name "$MARKETING_VERSION" --build-number "$CURRENT_PROJECT_VERSION" \
    --output-dir "$generated" "$@"
if [ "${1:-}" = "--prepare-only" ]; then
    exit 0
fi
resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/nsh"
mkdir -p "$resources"
/usr/bin/rsync -a --delete "$DERIVED_FILE_DIR/NshMobile/assets/nsh/" "$resources/"

# 仅同步 NSH 自己写出的 InfoPlist.strings。上次生成的副本用于识别所有权，
# 已有或被宿主修改过的翻译必须由开发者显式合并，不能覆盖。
bundle="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
previous="$DERIVED_FILE_DIR/NshPreviousLocalizations"
for file in "$previous"/*.lproj/InfoPlist.strings; do
    [ -f "$file" ] || continue
    rel="${file#"$previous"/}"
    if [ ! -L "$(dirname "$bundle/$rel")" ] && [ ! -L "$bundle/$rel" ] && [ -f "$bundle/$rel" ] && cmp -s "$file" "$bundle/$rel"; then
        rm "$bundle/$rel"
        rmdir "$(dirname "$bundle/$rel")" 2>/dev/null || true
    fi
done
for file in "$generated/localized"/*.lproj/InfoPlist.strings; do
    [ -f "$file" ] || continue
    rel="${file#"$generated/localized"/}"
    if [ -L "$(dirname "$bundle/$rel")" ] || [ -L "$bundle/$rel" ] || [ -e "$bundle/$rel" ]; then
        echo "error: 宿主已提供 ${rel}，请合并 ios.infoPlistStrings" >&2
        exit 1
    fi
    mkdir -p "$(dirname "$bundle/$rel")"
    cp "$file" "$bundle/$rel"
done
mkdir -p "$previous"
/usr/bin/rsync -a --delete "$generated/localized/" "$previous/"
