# BridgeDeck — 手机直连管理电脑文件、远程桌面与本地 AI 原生遥控台

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20%7C%20Android%20%7C%20PWA%20%7C%20Linux%20Relay-sky.svg)](#架构一览)
[![Zero API Reverse Proxy](https://img.shields.io/badge/Compliance-100%25%20Native%20OS%20UIA%20%28Zero%20API%20Proxy%29-indigo.svg)](#零反代合规设计)

**BridgeDeck** 是一个完全开源（MIT）、可自托管的**手机控制个人电脑 + 电脑文件管理 + 本地桌面 AI 语义化遥控平台**。

它不仅提供主流远程控制软件的**实时远程桌面（双指 1x~4x 屏幕无级放大、虚拟鼠标触控板、全功能电脑虚拟键盘）**和**大文件分片直传**，还能通过 Windows 官方无障碍接口（**UI Automation**）将电脑上的 **MiniMax Code、Antigravity（反重力）、Muse（暮色）** 等桌面 AI 软件重构为**符合手机单手阅读与操作习惯的原生移动对话框**——**零 API 抓包、零 Cookie 提取、零反向代理**，100% 运行在你自己的电脑原生客户端上。

---

## 📸 实机展示

<p align="center">
  <img src="./docs/screenshots/01-pc-console.png" alt="BridgeDeck 电脑端控制台" width="880" />
  <br />
  <sub>💻 <strong>电脑端控制台</strong>：管理应用适配脚本、AI 自动适配向导、Agent CLI/MCP 接入与手机扫码配对</sub>
</p>

| 主页四模块 | 文件管理 | 适配软件列表 | 历史对话 | 原生对话框 |
| :---: | :---: | :---: | :---: | :---: |
| <img src="./docs/screenshots/03-phone-home.png" alt="手机主页四模块" width="180" /> | <img src="./docs/screenshots/04-phone-files.png" alt="手机电脑文件管理" width="180" /> | <img src="./docs/screenshots/02-adapted-apps.png" alt="手机适配软件列表" width="180" /> | <img src="./docs/screenshots/05-phone-history.png" alt="手机历史对话列表" width="180" /> | <img src="./docs/screenshots/06-phone-chat.png" alt="手机原生对话框" width="180" /> |
| 远程桌面、电脑文件、适配软件与我的 AI 四大模块一目了然 | 浏览白名单目录，在线预览编辑、拍照及大文件分片直传 | 查看已适配桌面软件，支持手机端一键导入跨电脑脚本 | 实时同步电脑侧边栏项目与最近历史对话，随手切换 | 原生竖屏对话排版，直接发消息、传文件与切换模型 |

### ⚡ 脚本让操作更便捷
电脑端运行 BridgeDeck 的应用适配脚本（`.bridgedeck-script.json`）后，目标软件的**按键、项目/对话列表、聊天流与模型参数**会被后台自动对齐并重排为手机原生界面——**不用再在远程桌面里放大画面逐个找小按钮点，点开就是顺手的原生对话框**。遇到新软件或装了主题美化包/插件的界面，只需点击电脑端 **「🤖 AI 自动适配向导」** 即可为任意桌面软件快速生成适配脚本，导出的轻量脚本文件可直接**跨电脑导入复用**。

---

## ✨ 核心特性一览

### 1. 🖥️ 远程桌面（屏幕无级放大 + 虚拟鼠标 + 电脑虚拟键盘）
点击进入「我的设备 → **远程桌面**」即可像主流远控软件一样直接掌控整台电脑：
- **实时画面与多屏切换**：自动识别单屏 / 多显示器，支持「流畅 / 高清 HD」一键切换与请求响应式防堆积帧率自适应（局域网与 5G 远程中继均不卡顿）。
- **双指无级缩放 (`1x ~ 4x`) 与平移**：手机小屏看代码或点精细按钮时，双指捏合放大并拖动画面，放大倍数越高指针移动精度自动越细腻。
- **双模式虚拟鼠标**：
  - **触控板模式**：全屏任意滑动驱动电脑光标，单指轻点左键、双指滑动滚轮，底部配备 `左键 / 双击 / 右键 / 拖拽锁定 / 滚轮上下` 实体按键条；
  - **直触模式**：指哪点哪，支持一键切换下一次点击为右键。
- **全功能电脑虚拟键盘**：
  - 支持手机输入法**中英文/表情 Unicode 直输**（不污染电脑剪贴板）；
  - 支持 `Ctrl / Alt / Shift / Win` 粘滞组合键、`Ctrl+C / V / Z / A / S / Alt+Tab / Win+D / 任务管理器` 一键快捷键，以及 `Esc / Tab / Backspace / Del / 方向键 / PgUp / PgDn / F1~F12`。

### 2. 🤖 本地桌面 AI 原生手机化（零反代 · 后台 UIA 语义重构）
告别在 6 寸手机屏上眯着眼点桌面小字！BridgeDeck 从后台读取桌面软件的控件树，在手机上重绘为原生高颜值 AI 对话框：
- **内置三大官方适配脚本**（位于 [`scripts-catalog/`](./scripts-catalog)）：
  - **MiniMax Code** (`minimax_uia_v1`)：同步本地/云端模式、项目列表、最近任务切换、聊天流、思考折叠块、表格代码块、模型与思考强度切换（未开会员模型自动同步提示并可远程关窗）、电脑本地文件与手机拍照直投。
  - **Antigravity 反重力** (`antigravity_uia_v1`)：同步历史对话、任务进度清单、**二级联动模型与思考力度切换**（自动过滤用量/升级干扰项）、**审查与权限预设切换**（请求审查 / 自动 / 极速，任务运行锁定时智能提示）。
  - **Muse 暮色** (`muse_uia_v1`)：同步聊天与文件直传、思考等待动画，提供**「在此电脑上操控计算机」可视开关**与**「每次询问 / 始终允许 / 始终拒绝」**权限切换，弹出批准卡片时手机一键允许/拒绝。
- **全局电脑弹窗实时推送**：电脑端任意软件弹出确认框、安全提示框或 Windows UAC 提示时，手机端在任何页面都会实时弹出全局提醒卡片并支持远程点击处理（UAC 安全桌面按系统规范只读提醒）。

### 3. 🧬 跨电脑自适应 + 本地 AI Agent 自愈脚本引擎 (`generic_uia_v1`)
不同电脑上同一个软件可能装在 D 盘/E 盘、使用了英文界面，或安装了第三方主题美化包/插件：
- **自动寻路与中英双语回退**：内置脚本同时包含中英文控件选择器，自动扫描 Windows 开始菜单 `.lnk` 与注册表 `Uninstall` 安装路径。
- **免编译 `generic_uia_v1` 声明式引擎 + 🤖 AI 自动适配向导**：
  - 电脑端控制台内置 **「🤖 AI 自动适配向导」**，一键抓取目标窗口的**隐私脱敏 UIA 控件树**（长聊天文本与本机路径自动脱敏）并生成完整 AI 提示词；
  - 把提示词发给你电脑上的任意 AI Agent（或直接给 Agent 加载仓库内置的 [`skills/bridgedeck-script-adapter/SKILL.md`](./skills/bridgedeck-script-adapter/SKILL.md)），几秒钟即可生成 `.bridgedeck-script.json`，导入后**无需重新编译 BridgeDeck** 立即生效！

### 4. 🔌 Agent CLI 与标准 MCP Server（预定脚本极速控机 · 比视觉截图快 10~50 倍）
传统视觉控机（如 Skyvern / Computer-Use 截图循环）每一步都要截屏等视觉大模型思考数秒；BridgeDeck 内置 **`bridgedeck` CLI** 与 **`bridgedeck-mcp` 标准 MCP Server**，让任意 AI Agent（Antigravity、Claude Code、Codex、Cursor、MiniMax Code）通过**预定任务动作流 (`.bridgedeck-flow.json`)** 与 Windows 原生 UIA 极速完成电脑任务：
- **一键接入 MCP 与系统 PATH**：电脑控制台新增 **「🔌 Agent CLI 与 MCP」** 面板，一键复制 `mcpServers` 配置或一键注册 `bridgedeck` 全局终端命令（即使只装了便携版 `.exe` 未装 Node.js 也能自动兼容运行，且支持桌面端未启动时离线直跑）。
- **毫秒级预定动作流 (`bridgedeck_run_flow` / `bridgedeck flow run`)**：支持参数化 `{{变量}}` 的多步桌面操作（`launch_app` → `wait_uia` 140ms 原生条件轮询 → `uia_click` / `type_text` / `uia_send` 跨 AI 委派 → `handle_dialog` → `extract_uia`），5 步桌面操作 `< 1 秒` 跑完！
- **跑通一次、永久沉淀**：Agent 遇到新任务可先用 `bridgedeck_inspect_uia`（`~120ms` 获取精确按钮名与坐标，无需看图），完成后调用 `bridgedeck_save_flow` 自动保存为预定脚本供后续极速复用。详见 👉 **[《Agent CLI 与 MCP 极速电脑操控指南》](./docs/AGENT_CLI_AND_MCP_GUIDE.md)**。

### 5. 📁 电脑文件白名单管理与分片直传
- 严格限制在电脑端显式授权的白名单目录内浏览、搜索、在线预览图片/代码、在线编辑文本及安全移入回收站。
- 支持手机相册、拍照及任意大文件 `2MB` 分片断点上传，并可一键把**电脑已有文件**或**手机刚传的文件**直接投递进桌面 AI 输入框。

### 6. 🌐 局域网直连 + 自建 Linux 远程中继双模网络
- **在家/办公室同 Wi-Fi**：手机与电脑局域网毫秒级直连，零流量开销。
- **外出 4G/5G 跨网连接**：附带轻量级开源 [`packages/relay-server`](./packages/relay-server)（Docker + Caddy 自动 HTTPS 证书），部署在你自己的小型云服务器与域名上，电脑开机主动发起加密反向隧道，无需公网 IP 与路由器端口映射，手机自动优选最快链路。

---

## 🏛️ 架构一览

```mermaid
flowchart LR
  Phone["📱 手机端 App / PWA\n(Android APK / 浏览器)"]
  Relay["☁️ 自建 Linux 中继 (可选)\n(Docker + Caddy 自动 HTTPS)"]
  PC["💻 BridgeDeck 电脑端\n(Electron 控制台 + PC Agent)"]
  RD["🖥️ 远程桌面引擎\n(多屏抓帧 + Win32 虚拟键鼠)"]
  UIA["⚡ UIA 脚本引擎\n(MiniMax / Antigravity / Muse / generic_uia_v1)"]
  FS["📁 白名单文件服务\n(分片直传 / 预览 / 编辑)"]

  Phone <-->|"同 Wi-Fi 毫秒级直连"| PC
  Phone <-->|"外出 5G HTTPS/WSS"| Relay
  Relay <-->|"出站加密反向隧道"| PC
  PC --> RD
  PC --> UIA
  PC --> FS
```

### 零反代合规设计
- **不拦截任何网络请求、不读取任何本地 Token/Cookie、不拼接伪造任何厂商私有 API**。
- 所有交互均通过操作系统官方公开的 `System.Windows.Automation`（无障碍自动化）与 `SendInput`（物理键鼠输入）在本机真实软件窗口上完成，账号安全零风控风险。

---

## 🚀 快速开始

### 方式一：直接下载成品安装包（普通用户推荐）
前往本仓库的 **GitHub Releases** 页面下载：
1. **电脑端**：双击运行 `BridgeDeck-Windows-Portable.exe`（Windows 10 / 11 x64 免安装便携版，托盘常驻），界面会自动显示局域网二维码与 **6 位一次性配对码**。
2. **手机端**：在 Android 手机安装 `BridgeDeck-Android.apk`（或直接用手机浏览器扫码打开 PWA 网页并添加到主屏幕），输入电脑端地址与 6 位配对码即可完成绑定！

### 方式二：从源码克隆与本地构建（开发者）

**环境要求**：Windows 10/11（自带 .NET Framework 4.x `csc.exe`）、Node.js `>= 20`、npm `>= 10`。

```powershell
# 1. 克隆仓库并安装依赖
git clone https://github.com/<your-username>/BridgeDeck.git
cd BridgeDeck
npm install

# 2. 编译全部 5 个子包 (shared / pc-agent / mobile-ui / relay-server / desktop-app)
npm run build:all

# 3. 运行跨电脑兼容性测试 + 隐私扫描 + 全链路端到端验证
node scripts/verify-cross-pc.mjs
node scripts/e2e-test.mjs

# 4. 启动电脑端桌面软件（开发模式）
npm run start -w @bridgedeck/desktop-app
```

**打包发布产物（输出至 `release/` 目录）**：
```powershell
# 打包 Windows 免安装便携版 EXE
node scripts/package-desktop.mjs

# 打包 Linux 自建远程中继一键部署包
node scripts/package-relay.mjs

# (可选) 自动配置便携 JDK/Android SDK 并编译 Android APK
powershell -ExecutionPolicy Bypass -File scripts/setup-android-and-build-apk.ps1
```

---

## ☁️ 自建 Linux 远程中继服务器（1 分钟上线）

如果你有一台带公网 IP 的小型 Linux 服务器和一个域名（例如将 `bridge.example.com` A 记录解析到服务器 IP，并放行 `80` / `443` 端口）：

1. 将打包生成的 `release/relay-linux-deploy`（或源码 [`packages/relay-server`](./packages/relay-server)）上传到服务器目录（如 `/opt/bridgedeck-relay`）。
2. SSH 登录服务器执行一键启动脚本：
   ```bash
   cd /opt/bridgedeck-relay
   cp .env.example .env
   nano .env   # 修改 DOMAIN=bridge.example.com 与强随机密码 RELAY_SECRET
   chmod +x deploy.sh
   ./deploy.sh
   ```
3. Caddy 会自动申请并续期 Let's Encrypt HTTPS 证书。
4. 打开电脑端 BridgeDeck → **「🌐 自建远程服务器」**，勾选启用，填入 `https://bridge.example.com` 和你的 `RELAY_SECRET` 并保存。当状态变为 **「已连通」** 后，你在全球任何有手机信号的地方都能远程操控自己的电脑！

---

## 🤖 用本机 AI Agent 自动适配新软件或修复美化包差异

如果某款软件在你的电脑上使用了特殊美化包/插件，或你想把 **Cursor、Claude Desktop、Trae、ChatGPT Desktop** 等任意软件也变成手机原生对话框：

1. 打开电脑端 BridgeDeck → **「⚡ 应用适配脚本」** → 点击右上角 **「🤖 AI 自动适配向导」**。
2. 点选目标运行窗口 → 点击 **「🔍 抓取脱敏控件树」** → 点击 **「📋 一键复制完整 AI 提示词」**。
3. 把提示词发给你电脑上的 AI 编程助手（你也可以直接把 [`skills/bridgedeck-script-adapter`](./skills/bridgedeck-script-adapter) 放入你的 Agent Skills 目录）。
4. 将 AI 生成的 `.bridgedeck-script.json` 导入 BridgeDeck，零编译秒级生效！

详细图文与命令行用法请参阅 👉 **[《AI Agent 自动适配与跨电脑脚本修复指南》](./docs/AI_AGENT_ADAPTER_GUIDE.md)**。  
如果你准备将自己的修改发布到 GitHub，请参阅 👉 **[《GitHub 建库、开源发布与服务器接入完整教程》](./docs/GITHUB_OPEN_SOURCE_TUTORIAL.md)**。

---

## 📂 仓库目录结构

```text
BridgeDeck/
├── packages/
│   ├── shared/           # 前后端与中继共享 TypeScript 协议与类型定义
│   ├── pc-agent/         # 电脑端核心服务：白名单文件、远程桌面引擎、UIA 脚本引擎、全局弹窗监听、反向隧道客户端
│   ├── desktop-app/      # Windows Electron 桌面控制台（扫码配对、脚本管理、AI 自动适配向导、目录授权）
│   ├── mobile-ui/        # 手机端 React + Tailwind + Capacitor 应用（我的设备、远程桌面、电脑文件、适配软件、我的 AI）
│   └── relay-server/     # 自建 Linux 云服务器反向 WebSocket/HTTP 流式中继（含 Docker + Caddy 自动 HTTPS）
├── scripts-catalog/      # 官方跨电脑可导入应用适配脚本库 (.bridgedeck-script.json)
├── flows-catalog/        # 官方极速预定任务动作流脚本库 (.bridgedeck-flow.json)
├── skills/
│   ├── bridgedeck-computer-use/    # 供 AI Agent 通过 MCP/CLI 极速操控电脑与沉淀动作流的 Skill
│   └── bridgedeck-script-adapter/  # 供 AI Agent 自动生成跨电脑应用适配脚本的 Skill
├── scripts/              # 构建打包、CLI 脱敏控件树抓取 (inspect-window-uia.mjs)、跨电脑验证与 E2E 测试脚本
└── docs/                 # Agent CLI/MCP 指南、AI 适配指南与 GitHub 开源发布教程
```

---

## 🗺️ 路线图

- [ ] **手机端开放 API 接口（Mobile AI 极速接管）**：后续为手机端增加标准化 API 接口，让手机上的 AI 助手能够通过 API 更快接管电脑操作（直接读取电脑界面状态、下发指令、触发预定脚本），而不只是由人手动点按操作。

---

## 📜 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎自由使用、自建部署以及提交新的 `.bridgedeck-script.json` 软件适配脚本 PR！

---

## ⚖️ 合规与免责声明 (Disclaimer)

1. **独立开源工具与非官方声明**：BridgeDeck 是一款基于操作系统公开无障碍接口（Windows UI Automation）与标准输入接口实现的通用远程桌面及个人效率辅助工具。文档中所提及的任何第三方桌面软件名称（如 MiniMax Code、Antigravity、Muse、Cursor、Claude 等）仅用于客观说明脚本兼容性，本项目与上述第三方厂商**不存在任何官方隶属、合作、授权或背书关系**。
2. **零逆向与个人自有设备原则**：本项目不拦截或破解任何第三方网络通信协议、不提取本地登录凭证/Cookie、不修改任何第三方客户端文件，亦不绕过任何付费鉴权或系统安全边界。
3. **合法合规使用范围**：本工具**仅供用户在本人拥有合法控制权的自有设备上个人远程办公与无障碍辅助使用**。严禁将本项目用于多租户商业账号共享/额度拆卖分销、自动化刷量滥用、未经授权控制他人计算机，或任何违反第三方软件服务条款（ToS）及当地法律法规的用途；因使用者违规使用产生的一切责任由使用者自行承担。

---

## 🔗 友情链接

- [LINUX DO](https://linux.do/) — 新的理想型社区，本项目认可并感谢 LINUX DO 社区的开源分享氛围
