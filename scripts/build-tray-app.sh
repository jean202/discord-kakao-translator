#!/bin/zsh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="DiscordKakaoTray"
BUILD_DIR="$ROOT_DIR/build"
APP_DIR="$BUILD_DIR/$APP_NAME.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"
NODE_PATH="${NODE_PATH_OVERRIDE:-$(command -v node)}"

if [[ -z "$NODE_PATH" ]]; then
  echo "Could not resolve node. Set NODE_PATH_OVERRIDE and retry." >&2
  exit 1
fi

rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR"
mkdir -p "$BUILD_DIR/swift-module-cache"

swiftc \
  -O \
  -parse-as-library \
  -target arm64-apple-macos13.0 \
  -sdk /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk \
  -module-cache-path "$BUILD_DIR/swift-module-cache" \
  -framework AppKit \
  "$ROOT_DIR/tray/DiscordKakaoTray.swift" \
  -o "$MACOS_DIR/$APP_NAME"

cp "$ROOT_DIR/tray/Info.plist" "$CONTENTS_DIR/Info.plist"
sed \
  -e "s|__PROJECT_ROOT__|$ROOT_DIR|g" \
  -e "s|__NODE_PATH__|$NODE_PATH|g" \
  "$ROOT_DIR/tray/TrayConfig.plist.template" > "$RESOURCES_DIR/TrayConfig.plist"

chmod +x "$MACOS_DIR/$APP_NAME"

echo "Built $APP_DIR"
