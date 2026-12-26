# AI Agent 自动适配与跨电脑脚本修复指南

在不同电脑上运行同一款软件（如 MiniMax Code、Antigravity、Muse，或 Cursor、Claude Desktop、Trae 等）时，有时会遇到以下情况：
- 软件安装了**第三方主题美化包 / 插件**，导致侧边栏位置或部分按钮文案发生了变化；
- 电脑系统或软件切换到了**其他语言界面**；
- 软件重大版本更新改了输入框提示词；
- 你想把自己日常使用的**另一款桌面软件**也接入 BridgeDeck 的「我的 AI / 适配软件」，在手机上获得原生重排对话框。

BridgeDeck 专门为此内置了 **免编译声明式引擎 (`generic_uia_v1`)** + **隐私脱敏控件树抓取器** + **AI Agent Skill**。你不需要懂 C# 或重新编译 BridgeDeck，只需让电脑上的 AI 助手帮你生成一份 `.bridgedeck-script.json` 即可！

---

## 方法一：使用电脑端「🤖 AI 自动适配向导」（图形界面 30 秒搞定）

1. 在电脑上打开你要适配或修复的目标软件（让它停留在主对话界面）。
2. 打开 BridgeDeck 电脑控制台 → 切换到左侧 **「⚡ 应用适配脚本」**。
3. 点击右上角 **「🤖 AI 自动适配向导」**（如果是已有脚本微调，也可以直接点该脚本卡片上的 **「🤖 AI 修复/微调」**）。
4. 在弹窗列表中点击你的目标软件窗口，然后点击 **「🔍 抓取脱敏控件树」**：
   - BridgeDeck 会静默提取该窗口的所有无障碍控件坐标与按钮名；
   - **自动隐私脱敏**：所有 `C:\Users\<你的用户名>` 自动替换为 `%USERPROFILE%`，超过 48 个字的私人聊天内容自动截断脱敏，只保留界面结构与按键名。
5. 点击 **「📋 一键复制完整 AI 提示词」**，直接粘贴发给你电脑上的任意 AI（Antigravity、MiniMax Code、Claude、ChatGPT、Cursor 等）。
6. 把 AI 回复给你的 JSON 保存为 `my-app.bridgedeck-script.json`，回到 BridgeDeck 点击 **「📥 导入适配脚本」**（手机端「适配软件 → 导入脚本」同样支持），点击 **「🧪 测试后台同步」** 显示绿色成功即大功告成！

---

## 方法二：让本机终端 AI Agent 全自动抓取并生成（加载内置 Skill）

如果你正在使用支持 Agent Skills / 本地命令执行的 AI 编程助手（如 **Google Antigravity**、**Claude Code**、**OpenAI Codex CLI**、**MiniMax Code**）：

### 1. 安装仓库自带的适配 Skill（可选，一次安装永久会用）
把本仓库的 [`skills/bridgedeck-script-adapter`](./../skills/bridgedeck-script-adapter) 复制到你的 AI Agent Skills 目录中，例如：

```powershell
# 复制到通用 .agents/skills 目录
New-Item -ItemType Directory -Force "$HOME\.agents\skills" | Out-Null
Copy-Item -Recurse -Force ".\skills\bridgedeck-script-adapter" "$HOME\.agents\skills\bridgedeck-script-adapter"
```

### 2. 直接对你的 AI Agent 发一句话指令
你只需要在电脑的 AI Agent 对话框里发送下面这句话（把 `Cursor` 换成你要适配的软件名）：

> 请读取 BridgeDeck 仓库里的 `skills/bridgedeck-script-adapter/SKILL.md`，运行 `node scripts/inspect-window-uia.mjs "Cursor"` 抓取我当前打开的软件控件树，帮我生成一个免编译的 `cursor.bridgedeck-script.json` 适配脚本并告诉我导入位置。

Agent 会自己在后台执行 `inspect-window-uia.mjs`、分析侧边栏分隔条与底部输入框坐标，并直接把现成的 `.bridgedeck-script.json` 写好放在你的桌面上！

---

## 附：`generic_uia_v1` 字段速查表

| 字段路径 | 作用说明 | 示例 |
| --- | --- | --- |
| `driver` | 固定填 `"generic_uia_v1"`（无需重编译 BridgeDeck） | `"generic_uia_v1"` |
| `app.processNames` | 目标进程名（不含 `.exe`），用于自动发现开始菜单与注册表路径 | `["Cursor"]` |
| `app.windowTitleMatch` | 窗口标题或进程匹配子串（不区分大小写） | `"Cursor"` |
| `selectors.sidebarSeparator` | 侧边栏分隔条 `Separator` 名称（自动适配用户拖拽侧边栏宽度） | `"Resize sidebar"` |
| `selectors.inputBoxHints` | 底部输入框名称包含的关键字（建议同时填中英文） | `["输入消息", "Ask anything"]` |
| `selectors.sendButtons` | 发送、继续、停止按钮名称 | `["发送", "Send", "Stop"]` |
| `selectors.modelButtonHints` | 模型选择器按钮关键字（支持点击自动对比弹出菜单项） | `["Select model", "Claude"]` |
| `rules.defaultSidebarWidth` | 找不到 `Separator` 时的默认侧边栏像素宽度（无侧边栏填 `0`） | `280` |
| `rules.userTurnStartMarkers` | 用户发言起始标记文本 | `["您说", "You said", "你："]` |
| `rules.userTurnEndButtons` | 用户发言气泡尾部的操作按钮（遇到即切分用户回合） | `["回退", "Edit"]` |
| `rules.assistantTurnEndButtons` | AI 回复尾部的操作按钮（遇到即切分 AI 回合） | `["点赞", "Like", "Regenerate"]` |
| `rules.approvalButtonKeywords` | 电脑端弹出确认/授权按钮关键字（自动推送到手机让你点允许/拒绝） | `["允许", "拒绝", "Allow", "Deny"]` |
