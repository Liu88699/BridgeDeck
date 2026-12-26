#!/usr/bin/env bash
set -euo pipefail

echo "========================================================"
echo "  BridgeDeck 自建远程中继服务器一键部署脚本 (Linux)"
echo "========================================================"

if ! command -v docker >/dev/null 2>&1; then
  echo "[1/4] 未检测到 Docker，正在自动安装 Docker..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker || true
fi

read -rp "请输入你要绑定的域名（如 bridge.yourdomain.com，请先做好 A 记录解析）: " INPUT_DOMAIN
if [ -z "${INPUT_DOMAIN}" ]; then
  echo "域名不能为空！"
  exit 1
fi

DEFAULT_SECRET=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 28)
read -rp "请输入中继连接密钥 RELAY_SECRET [回车自动生成随机密钥]: " INPUT_SECRET
RELAY_SECRET="${INPUT_SECRET:-$DEFAULT_SECRET}"

cat > .env <<EOF
DOMAIN=${INPUT_DOMAIN}
RELAY_SECRET=${RELAY_SECRET}
EOF

echo "[2/4] 已生成 .env 配置文件"
echo "[3/4] 正在构建并启动 BridgeDeck Relay + Caddy 自动 HTTPS..."
docker compose up -d --build

echo ""
echo "========================================================"
echo "  部署完成！请将以下信息填入电脑端 BridgeDeck 软件："
echo "  中继服务器地址: https://${INPUT_DOMAIN}"
echo "  中继连接密钥  : ${RELAY_SECRET}"
echo "  健康检查地址  : https://${INPUT_DOMAIN}/relay/health"
echo "  手机网页端入口: https://${INPUT_DOMAIN}"
echo "========================================================"
