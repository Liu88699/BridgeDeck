# BridgeDeck 开源建库、发布安装包与自建服务器完整教程

本仓库已经在本地完成了**零私人数据清洗、Git 仓库初始化（`main` 分支）以及三大成品安装包编译**。你只需要按照下面 4 步操作，5 分钟即可正式发布到 GitHub 并连上你的域名与小型服务器！

---

## 第一步：在 GitHub 网页创建空仓库

1. 打开浏览器登录 GitHub，进入新建仓库页面：<https://github.com/new>
2. 按以下推荐填写：
   - **Repository name**：`BridgeDeck`
   - **Description**：`手机直连管理电脑文件、远程桌面（屏幕缩放+虚拟键鼠）与本地桌面 AI 原生遥控平台（零 API 反代 · 支持局域网直连与自建中继）`
   - **Visibility**：选择 **Public**（公开开源）
   - ⚠️ **重要**：**不要勾选** `Add a README file`、`Add .gitignore` 和 `Choose a license`（因为本地仓库里已经为你准备好了完整的 `README.md`、`.gitignore` 和 `MIT LICENSE`，保持空仓库可直接无冲突推送）。
3. 点击 **Create repository**，复制页面上显示的仓库地址（例如 `https://github.com/<你的GitHub用户名>/BridgeDeck.git`）。

---

## 第二步：将本地代码推送到 GitHub

在电脑上打开 PowerShell，进入项目根目录执行以下 2 条命令（将 `<你的GitHub用户名>` 替换为你自己的 GitHub 账号名）：

```powershell
cd "<BridgeDeck项目所在目录>"

# 关联你的 GitHub 远程仓库并推送 main 分支
git remote add origin https://github.com/<你的GitHub用户名>/BridgeDeck.git
git push -u origin main
```

> 💡 **安全放心保证**：
> - 所有重型编译产物（`release/`、`.toolchains/`、`node_modules/`、`android/local.properties`）均已被 `.gitignore` 严格排除，不会撑爆仓库也不会上传任何本机环境路径；
> - 代码已通过 `node scripts/verify-cross-pc.mjs` 全库正则隐私扫描，**不含任何本机用户名、主机名、内网 IP 或私人测试记录**。

---

## 第三步：在 GitHub Releases 发布现成电脑软件与手机 APK

为了让其他开源用户点进仓库就能直接下载现成的 Windows 软件和 Android 手机安装包（无需自己配环境编译）：

1. 打开你的 GitHub 仓库主页 → 点击右侧栏 **Releases** → **Create a new release**（或 **Draft a new release**）。
2. **Choose a tag**：输入 `v1.0.0` 并点击 **Create new tag: v1.0.0 on publish**。
3. **Release title**：填写 `BridgeDeck v1.0.0 — 远程桌面 + 电脑文件直传 + 本地 AI 原生遥控`。
4. 将本地 `release/` 目录里已经为你打包好的成品拖入下方的 **Attach binaries** 框中：
   - `release/BridgeDeck-Windows-Portable.exe`（Windows 电脑端免安装便携版软件）
   - `release/BridgeDeck-Android.apk`（Android 手机端安装包）
   - `scripts-catalog/minimax-code.bridgedeck-script.json`、`antigravity.bridgedeck-script.json`、`muse.bridgedeck-script.json`（可选，方便用户单独下载脚本）
5. 点击绿色的 **Publish release** 即可正式发布！

*(注：本仓库已内置 `.github/workflows/ci.yml` 与 `.github/workflows/release.yml`，后续每次你推送代码或打新 `v*` 标签，GitHub Actions 也会在云端全新 Windows 虚拟机上自动编译、跑跨机测试并构建发布包！)*

---

## 第四步：连接你自己的域名与小型 Linux 服务器（外出跨网远程控制）

你手头已有的**域名**和**小型服务器**可以用来部署 BridgeDeck 的自建加密中继，实现在外面用 4G/5G 流量也能随时连回家里/宿舍/办公室的电脑（电脑无需公网 IP）：

### 1. 解析域名与放行防火墙端口
1. 到你的域名 DNS 服务商后台，添加一条 **A 记录**：
   - 主机记录：例如 `bridge`（对应完整域名 `bridge.你的域名.com`）
   - 记录值：填写你那台小型服务器的**公网 IPv4 地址**
2. 到你的云服务器控制台安全组（以及服务器内 `ufw` / `firewalld`），放行 **TCP `80` 端口**与 **TCP `443` 端口**（Caddy 自动申请免费 HTTPS 证书需要这两个端口）。

### 2. 上传并一键启动 Linux 中继服务
1. 确保你的 Linux 服务器已安装 Docker（若未安装，SSH 登录后执行 `curl -fsSL https://get.docker.com | sh` 即可一键装好）。
2. 将本地 `release/relay-linux-deploy` 文件夹上传到服务器的 `/opt/bridgedeck-relay` 目录。
3. SSH 登录服务器执行：
   ```bash
   cd /opt/bridgedeck-relay
   cp .env.example .env
   nano .env
   ```
   在 `.env` 中填入你的域名与自定义连接密码：
   ```ini
   DOMAIN=bridge.你的域名.com
   RELAY_SECRET=设置一串你自己的复杂随机密码_例如_BdRelay_9f8a7c6e5d
   ```
   保存退出（`Ctrl+O` 回车，`Ctrl+X`），然后启动：
   ```bash
   chmod +x deploy.sh
   ./deploy.sh
   ```
4. 约 15 秒后，在浏览器访问 `https://bridge.你的域名.com/health`，看到 `{"ok":true,"name":"BridgeDeck Self-Hosted Relay",...}` 即代表服务器与 HTTPS 证书全部就绪！

### 3. 电脑端与手机端填入一次即可永久自动切换
1. 打开电脑上的 `BridgeDeck-Windows-Portable.exe` → 点击左侧 **「🌐 自建远程服务器」**：
   - 勾选 **「启用出站远程中继连接」**；
   - 域名地址填：`https://bridge.你的域名.com`
   - 连接密钥填：刚才 `.env` 里设的 `RELAY_SECRET`
   - 点击 **「保存并连接中继服务器」**，左下角状态会立刻变成绿色的 **「远程中继：已连通」**！
2. 此时回到电脑端 **「📱 手机扫码配对」**，二维码里已经自动附带了你的局域网地址和远程域名地址：
   - 手机配对一次后，**在家连同 Wi-Fi 自动走局域网毫秒级直连**；
   - **出门断开 Wi-Fi 自动无缝切到你的专属域名服务器**，远程桌面缩放键鼠、电脑文件上传下载和本地 AI 对话随时随地可用！
