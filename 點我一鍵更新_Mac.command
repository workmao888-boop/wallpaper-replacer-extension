#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

ZIP_URL="https://github.com/workmao888-boop/wallpaper-replacer-extension/archive/refs/heads/main.zip"
AUTO_RELOAD_URL="https://github.com/workmao888-boop/wallpaper-replacer-extension?wp_updated=1"
OLD_VER="未知"
if [ -f "manifest.json" ]; then
  OLD_VER=$(/usr/bin/sed -n 's/.*"version":[[:space:]]*"\([^"]*\)".*/\1/p' manifest.json | /usr/bin/head -n 1)
fi

echo "=================================================="
echo "  網頁背景一鍵替換工具 — 自動更新程式 (macOS)"
echo "=================================================="
echo "目前本機版本：v${OLD_VER}"
echo "正在連線下載最新版本壓縮包，請稍候..."

TMP_DIR=$(/usr/bin/mktemp -d)
cleanup() {
  /bin/rm -rf "$TMP_DIR"
}
trap cleanup EXIT

if ! /usr/bin/curl -fsSL "$ZIP_URL" -o "$TMP_DIR/latest.zip"; then
  echo ""
  echo "[錯誤] 無法下載更新檔，請確認網路連線是否正常。"
  read -r -p "按 Enter 鍵關閉視窗..." _
  exit 1
fi

/usr/bin/unzip -q "$TMP_DIR/latest.zip" -d "$TMP_DIR/extracted"
SRC_DIR=$(/usr/bin/find "$TMP_DIR/extracted" -mindepth 1 -maxdepth 1 -type d | /usr/bin/head -n 1)

if [ -z "$SRC_DIR" ] || [ ! -f "$SRC_DIR/manifest.json" ]; then
  echo ""
  echo "[錯誤] 更新包解壓縮結構異常，已取消覆蓋。"
  read -r -p "按 Enter 鍵關閉視窗..." _
  exit 1
fi

/usr/bin/rsync -a --exclude='.git' "$SRC_DIR/" "./"
/bin/chmod +x "./點我一鍵更新_Mac.command" 2>/dev/null || true
/usr/bin/xattr -dr com.apple.quarantine "." 2>/dev/null || true

NEW_VER=$(/usr/bin/sed -n 's/.*"version":[[:space:]]*"\([^"]*\)".*/\1/p' manifest.json | /usr/bin/head -n 1)

echo ""
echo "更新完成！版本：v${OLD_VER} -> v${NEW_VER}"
echo "（您原本儲存在 Chrome 內的候選圖片與網站設定皆完整保留）"
echo ""
echo "正在自動開啟 Google Chrome 跳轉至擴充功能頁面並自動重載套用..."

if ! /usr/bin/open -a "Google Chrome" "$AUTO_RELOAD_URL" 2>/dev/null; then
  /usr/bin/open "$AUTO_RELOAD_URL" 2>/dev/null || true
fi

echo "（若您是由 v2.1.0 以前舊版首次升級，請在 Chrome 的 chrome://extensions 點一下重新載入即可）"
echo "=================================================="
read -r -p "按 Enter 鍵關閉此視窗..." _
