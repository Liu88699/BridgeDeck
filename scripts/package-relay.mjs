import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const relaySrc = path.join(root, 'packages/relay-server');
const mobileDist = path.join(root, 'packages/mobile-ui/dist');
const outDir = path.join(root, 'release/relay-linux-deploy');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// Bundle relay-server into a SINGLE zero-dependency JS file so small Linux VPS needs ZERO npm install!
const esbuildCli = path.join(root, 'node_modules/esbuild/bin/esbuild');
execSync(
  `node "${esbuildCli}" "${path.join(relaySrc, 'src/index.ts')}" --bundle --platform=node --target=node22 --format=cjs --outfile="${path.join(outDir, 'relay.cjs')}"`,
  { cwd: root, stdio: 'inherit' },
);

// Ensure relay.cjs always starts when executed directly
fs.appendFileSync(
  path.join(outDir, 'relay.cjs'),
  `\nif (require.main === module) { startRelayServer().catch((e) => { console.error(e); process.exit(1); }); }\n`,
  'utf8',
);

// Copy prebuilt mobile PWA into public/
fs.cpSync(mobileDist, path.join(outDir, 'public'), { recursive: true });

// Ultra-fast Dockerfile (zero npm install on VPS, builds in ~3 seconds even on 512MB RAM!)
fs.writeFileSync(
  path.join(outDir, 'Dockerfile'),
  `FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV RELAY_PORT=8787
ENV RELAY_STATIC_DIR=/app/public
COPY relay.cjs /app/relay.cjs
COPY public /app/public
EXPOSE 8787
CMD ["node", "/app/relay.cjs"]
`,
  'utf8',
);

fs.writeFileSync(
  path.join(outDir, 'docker-compose.yml'),
  `services:
  bridgedeck-relay:
    build: .
    container_name: bridgedeck-relay
    restart: unless-stopped
    environment:
      - RELAY_PORT=8787
      - RELAY_SECRET=\${RELAY_SECRET}
    expose:
      - "8787"

  caddy:
    image: caddy:2-alpine
    container_name: bridgedeck-caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      - DOMAIN=\${DOMAIN}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - bridgedeck-relay

volumes:
  caddy_data:
  caddy_config:
`,
  'utf8',
);

fs.copyFileSync(path.join(relaySrc, 'Caddyfile'), path.join(outDir, 'Caddyfile'));
fs.copyFileSync(path.join(relaySrc, '.env.example'), path.join(outDir, '.env.example'));
fs.copyFileSync(path.join(relaySrc, 'deploy.sh'), path.join(outDir, 'deploy.sh'));

// Also include a standalone systemd/node direct-run script if user doesn't want Docker
fs.writeFileSync(
  path.join(outDir, 'DEPLOY_GUIDE.md'),
  `# BridgeDeck Linux 远程中继服务器一键部署指南

本部署包已预编译打包为单文件 \`relay.cjs\` + 静态前端 \`public/\`，在 1 核 512MB 小型 Linux 服务器上 **无需编译、不吃内存、10 秒即可启动**，并自动为你的域名签发免费 HTTPS 证书（Let's Encrypt）。

## 前置准备（2 分钟）
1. 在你的域名服务商（阿里云 / 腾讯云 / Cloudflare 等）添加一条 **A 记录**：
   - 主机记录：\`bridge\`（最终域名如 \`bridge.yourdomain.com\`）
   - 记录值：你的 Linux 服务器公网 IP
2. 在云服务器安全组/防火墙中放行 **TCP 80** 与 **TCP 443** 端口。

## 方式一：Docker + Caddy 自动 HTTPS 一键部署（最推荐）
将整个 \`relay-linux-deploy\` 文件夹上传到你的 Linux 服务器（如 \`/opt/bridgedeck-relay\`），然后执行：

\`\`\`bash
cd /opt/bridgedeck-relay
chmod +x deploy.sh
bash deploy.sh
\`\`\`

脚本会引导你输入域名与连接密钥（可自动生成随机强密钥），并自动启动服务和签发 HTTPS 证书。

## 方式二：无 Docker 直接运行（若你已有 Nginx/Caddy）
\`\`\`bash
RELAY_PORT=8787 RELAY_SECRET="你的强密钥" RELAY_STATIC_DIR="./public" node relay.cjs
\`\`\`
然后将你的域名反向代理到 \`http://127.0.0.1:8787\`（确保开启 WebSocket 升级头 \`Upgrade\` 与 \`Connection\`）。

## 电脑端与手机端接入方法
1. 打开电脑端 **BridgeDeck** 软件 → 左侧 **「自建远程服务器」**：
   - 勾选「启用出站远程中继连接」
   - 中继服务器域名填入：\`https://bridge.yourdomain.com\`
   - 中继连接密钥填入：部署时设置的 \`RELAY_SECRET\`
   - 点击保存，等待状态变为 **「已安全连接至自建中继」**。
2. 电脑端「手机扫码配对」页会自动展示你的**远程中继入口地址**（如 \`https://bridge.yourdomain.com/d/pc-xxxxxx\`）。
3. 手机端在局域网配对后，会自动保存你的远程地址；外出切 4G/5G 时自动无感切到你的自建域名通道！
`,
  'utf8',
);

console.log(`✅ Pre-built Linux Relay deployment bundle created at: ${outDir}`);
