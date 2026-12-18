#!/usr/bin/env bash
set -euo pipefail

REPO="${TINYDISK_REPO:-a8655099449/TinyDisk}"
APP_NAME="TinyDisk.app"
INSTALL_DIR="/Applications"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/tinydisk-install.XXXXXX")"
MOUNT_DIR="${TMP_DIR}/mnt"
DMG_PATH="${TMP_DIR}/TinyDisk.dmg"
MOUNTED=0

cleanup() {
  if [[ "$MOUNTED" -eq 1 ]]; then
    hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || hdiutil detach "$MOUNT_DIR" -force -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "==> 正在获取 ${REPO} 最新 macOS 正式版本信息..."
RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL")"

DMG_URL="$(python3 -c '
import json, sys, urllib.parse
data = json.load(sys.stdin)
assets = data.get("assets") or []
picked = None
for a in assets:
    name = (a.get("name") or "").lower()
    if name.endswith(".dmg") and ("aarch64" in name or "arm64" in name):
        picked = a
        break
if not picked:
    for a in assets:
        if (a.get("name") or "").lower().endswith(".dmg"):
            picked = a
            break
if not picked:
    sys.exit(1)
url = picked.get("browser_download_url", "")
host = (urllib.parse.urlparse(url).hostname or "").lower()
if not url.startswith("https://") or host not in ("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com", "github-releases.githubusercontent.com"):
    sys.exit(2)
print(url)
' <<< "$RELEASE_JSON")"

if [[ -z "$DMG_URL" ]]; then
  echo "错误：未在最新 Release 中找到 macOS (.dmg) 安装包。" >&2
  exit 1
fi

DMG_NAME="$(basename "$DMG_URL")"
echo "==> 正在下载 ${DMG_NAME} ..."
curl -fL --progress-bar "$DMG_URL" -o "$DMG_PATH"

# Optional SHA256 verification via SHA256SUMS.txt if present in the same Release
SUMS_URL="$(python3 -c '
import json, sys
data = json.load(sys.stdin)
for a in data.get("assets") or []:
    if (a.get("name") or "").upper() == "SHA256SUMS.TXT":
        print(a.get("browser_download_url", ""))
        break
' <<< "$RELEASE_JSON" || true)"

if [[ -n "$SUMS_URL" ]]; then
  SUMS_FILE="${TMP_DIR}/SHA256SUMS.txt"
  if curl -fsSL "$SUMS_URL" -o "$SUMS_FILE"; then
    EXPECTED_SHA="$(awk -v name="$DMG_NAME" '{f=$2; sub(/^\*/, "", f); if (f == name) {print tolower($1); exit}}' "$SUMS_FILE" || true)"
    if [[ -n "$EXPECTED_SHA" ]]; then
      ACTUAL_SHA="$(shasum -a 256 "$DMG_PATH" | awk '{print tolower($1)}')"
      if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
        echo "错误：安装包 SHA-256 校验失败！" >&2
        echo "  期望: $EXPECTED_SHA" >&2
        echo "  实际: $ACTUAL_SHA" >&2
        exit 1
      fi
      echo "==> SHA-256 完整性校验通过 (${ACTUAL_SHA:0:12}...)"
    fi
  fi
fi

echo "==> 正在挂载磁盘镜像..."
mkdir -p "$MOUNT_DIR"
hdiutil attach "$DMG_PATH" -nobrowse -readonly -mountpoint "$MOUNT_DIR" -quiet
MOUNTED=1

SRC_APP="${MOUNT_DIR}/${APP_NAME}"
if [[ ! -d "$SRC_APP" ]]; then
  echo "错误：镜像中未找到 ${APP_NAME}。" >&2
  exit 1
fi

echo "==> 正在安装到 ${INSTALL_DIR}/${APP_NAME} ..."
pkill -x TinyDisk >/dev/null 2>&1 || true
rm -rf "${INSTALL_DIR}/${APP_NAME}"
ditto "$SRC_APP" "${INSTALL_DIR}/${APP_NAME}"

echo "==> 正在清除 macOS 隔离属性 (xattr -cr)..."
xattr -cr "${INSTALL_DIR}/${APP_NAME}"

echo "==> 正在卸载镜像并清理临时文件..."
hdiutil detach "$MOUNT_DIR" -quiet
MOUNTED=0

echo "==> 安装完成，正在启动 TinyDisk..."
open "${INSTALL_DIR}/${APP_NAME}"
