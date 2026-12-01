#!/usr/bin/env bash
# Install free CJK fonts for Semantic Sand on Debian/Ubuntu-like hosts.
# Prefer copying Windows fonts into ../fonts/ for metric parity with local Windows.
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
echo "若要与 Windows 拖拽结果一致，请把 simsun.ttc / simkai.ttf 等拷到仓库 fonts/ 后重启后端。"
