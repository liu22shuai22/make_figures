#!/usr/bin/env bash
# Install free CJK fonts for Semantic Sand on Debian/Ubuntu-like hosts.
# Set FONT_PATH to the same font on local and production hosts for metric parity.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "请用 root 或 sudo 运行：$0"
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y fonts-noto-cjk fonts-arphic-ukai fonts-arphic-uming
fc-cache -fv

echo
echo "已安装系统中文字体。建议再检查："
echo "  curl -s http://127.0.0.1:8000/api/fonts"
echo "若要本地和服务器排版一致，请两边通过 FONT_PATH 指定相同字体文件。"
