# BridgeDeck Agent CLI 与 MCP 极速电脑操控指南

传统的视觉控机工具（如 Skyvern / Computer-Use 截图循环）每一步都要经历 `截屏 → 上传大图给视觉大模型 → 等待数秒思考 → 点击坐标 → 盲等数秒再截屏`，跑一个 5 步桌面任务往往需要 30~60 秒。

**BridgeDeck 提供了完全基于「预定脚本 + Windows 原生 UIA 无障碍树 + 常驻原生键鼠 Worker」的 CLI (`bridgedeck`) 与标准 MCP Server (`bridgedeck-mcp`)**：
- **预定任务动作流 (`.bridgedeck-flow.json`)**：多步操作（拉起软件 → `140ms` UIA 条件轮询 → 精确控件点击 / Unicode 零剪贴板直输 / 跨 AI 委派 → 结果提取）在本地 C#/Node 通道内一次性跑完，**全程仅需几百毫秒**；
- **一次探索、永久极速复用**：遇到全新任务时，Agent 用 `bridgedeck_inspect_uia`（约 `120ms` 拿到纯文本控件坐标树，无需看图）跑通一次后，调用 `bridgedeck_save_flow` 保存为预定脚本，此后每次执行都是毫秒级一键调用！
- **双模无感运行**：电脑开着 BridgeDeck 桌面软件时自动走本地热连接（与手机端实时同步状态）；即便没开桌面软件窗口，CLI 与 MCP 也会自动回退为离线直跑模式，绝不卡壳。

---

## 一、10 秒接入 MCP Server (`bridgedeck-mcp`)

### 最简方法：从桌面控制台一键复制
1. 打开电脑端 **BridgeDeck** → 点击左侧 **「🔌 Agent CLI 与 MCP」**。
2. 点击 **「📋 一键复制 MCP JSON 配置」**（软件已自动定位你电脑上的永久路径 `%USERPROFILE%\.bridgedeck\bin\bridgedeck-mcp.cjs`）。
3. 粘贴到你的 AI Agent 配置文件中：
   - **Antigravity / Claude Desktop / Cursor / Windsurf / MiniMax Code** (`mcp_config.json` 或 `claude_desktop_config.json`)：
     ```json
     {
       "mcpServers": {
         "bridgedeck": {
           "command": "node",
           "args": ["C:\\Users\\<YourName>\\.bridgedeck\\bin\\bridgedeck-mcp.cjs"]
         }
       }
     }
     ```
   - **OpenAI Codex CLI** (`~/.codex/config.toml`)：点击面板上的 **「📋 复制 Codex TOML 配置」** 粘贴即可。

### MCP 提供的 13 个核心极速工具

| MCP 工具名 | 用途说明 | 典型耗时 |
| --- | --- | --- |
| `bridgedeck_list_capabilities` | 列出所有预定任务动作流、已适配软件脚本与当前打开的桌面窗口 | `< 50ms` |
| `bridgedeck_run_flow` | **核心极速工具**：按 `flowId` 传参执行预定动作流，或直接传入 `adhocSteps` 数组一次跑完多步操作 | `300~1200ms` |
| `bridgedeck_save_flow` | 将跑通的多步操作保存为永久预定动作流（支持 `{{参数}}` 占位符） | `< 20ms` |
| `bridgedeck_app_snapshot` | 读取已适配软件（MiniMax / Antigravity / Muse / 自定义脚本）的结构化页面与对话快照 | `~180ms` |
| `bridgedeck_app_send` | 向已适配桌面 AI 发送指令与本机文件，支持自动等待思考完成并返回结构化回复文本 | 按 AI 思考时长 |
| `bridgedeck_app_click` | 按控件名精确点击已适配软件内的按钮、历史任务或审批项 | `~180ms` |
| `bridgedeck_app_model` | 读取或切换已适配桌面 AI 的模型与思考力度 | `~600ms` |
| `bridgedeck_inspect_uia` | 极速抓取**任意** Windows 软件或浏览器的脱敏 UIA 控件树（免截图看清所有按钮与坐标） | `~120ms` |
| `bridgedeck_uia_action` | 对任意未适配窗口直接执行 `focus` / `click` / `send` | `~150ms` |
| `bridgedeck_import_script` | 免编译动态注册新的 `.bridgedeck-script.json` (`generic_uia_v1`) 软件适配脚本 | `< 20ms` |
| `bridgedeck_system_dialogs` | 扫描或一键点击全局 Windows 确认弹窗/安全提示框 | `~120ms` |
| `bridgedeck_desktop_input` | 常驻原生 Worker 执行 `< 5ms` 快捷键组合 (`Ctrl+S` 等)、Unicode 直输与鼠标滚轮点击 | `< 15ms` |
| `bridgedeck_desktop_screenshot` | 按需抓取显示器高清 JPEG 画面（仅在纯画布/游戏等无 UIA 控件场景下作为兜底） | `~90ms` |

---

## 二、使用全局命令行 CLI (`bridgedeck`)

在电脑端 BridgeDeck 的 **「🔌 Agent CLI 与 MCP」** 页点击 **「⚡ 一键注册 bridgedeck 到系统 PATH」**（或执行 `node packages/pc-agent/dist/cli.js install-path`），即可在任意 PowerShell / CMD / Agent 终端中直接使用 `bridgedeck`：

```powershell
# 1. 查看本机状态、已打开窗口、已安装脚本与预定任务流
bridgedeck status
bridgedeck windows

# 2. 极速运行预定任务动作流（传入动态参数，全程 < 1 秒）
bridgedeck flow list
bridgedeck flow run flow-quick-notepad-note --param content="由 Agent 通过预定脚本极速写入！"
bridgedeck flow run flow-open-url-extract --param url="https://example.com" --param browserMatch="Edge"

# 3. 跨 Agent 协同：在命令行里直接指挥本机 MiniMax Code 或 Antigravity 干活并等待返回答案！
bridgedeck app send script-minimax-code "请总结这个文件的核心逻辑" --file "D:\work\README.md"
bridgedeck app snapshot script-antigravity

# 4. 对任意第三方软件极速探查 UIA 控件并点击（无需写适配脚本、无需截图）
bridgedeck uia inspect "Notepad" --max 80
bridgedeck uia click "Notepad" "文件" --exact
bridgedeck dialogs

# 5. 原生快捷键与零剪贴板 Unicode 输入
bridgedeck input hotkey s --mod ctrl
bridgedeck input text "Hello BridgeDeck!" --enter
```

---

## 三、配套 Agent Skill（强烈推荐加载）

本仓库内置了专为 AI Agent 编写的极速控机技能说明：[`skills/bridgedeck-computer-use/SKILL.md`](../skills/bridgedeck-computer-use/SKILL.md)。  
将其复制到你的 Agent Skills 目录后，Agent 会自动遵循 **「优先调预定动作流 → 其次调 UIA 语义脚本 → 新任务跑通后自动保存为预定动作流」** 的极速策略。
