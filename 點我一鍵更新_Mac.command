#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

ZIP_URL="https://github.com/workmao888-boop/wallpaper-replacer-extension/archive/refs/heads/main.zip"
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
echo "最後一步：請切回 Google Chrome 的 chrome://extensions 頁面，"
echo "點一下「網頁背景一鍵替換工具」右下角的「重新載入（旋轉箭頭）」即可生效！"
echo "=================================================="
read -r -p "按 Enter 鍵關閉此視窗..." _
