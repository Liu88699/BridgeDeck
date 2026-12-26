---
name: bridgedeck-script-adapter
description: Inspect any Windows desktop app's UI Automation (UIA) tree and generate or repair a portable `.bridgedeck-script.json` (`generic_uia_v1`) so BridgeDeck can present the app as a clean mobile-native UI on Android/iOS without recompiling BridgeDeck. Use whenever a user asks to adapt a new desktop app (e.g. Cursor, Claude Desktop, Trae, Windsurf, ChatGPT Desktop) or fix an existing BridgeDeck script broken by a theme pack, plugin, or locale change.
---

# BridgeDeck Desktop App Script Adapter Skill

Use this skill to adapt **any Windows desktop AI assistant or software** to BridgeDeck, or to fix an existing `.bridgedeck-script.json` when a user's app has a custom theme/beautification pack, third-party plugin layout, or different display language.

> **Zero Recompile Required**: BridgeDeck includes a built-in declarative UIA engine (`"driver": "generic_uia_v1"`). You only need to produce a `.bridgedeck-script.json` file—never edit or recompile BridgeDeck's TypeScript/C# core unless adding a brand-new native OS capability.

## Step 1: Capture the Target App's Sanitized UIA Control Tree

Ask the user to keep the target desktop app open on Windows, or run the built-in CLI inspector directly from the BridgeDeck repo root:

```powershell
node scripts/inspect-window-uia.mjs "<WindowTitleOrProcessKeyword>" uia-dump.json
```

*(Alternatively, the user may paste a prompt or `uia-inspect-*.json` exported from BridgeDeck Desktop Console → `⚡ 应用适配脚本` → `🤖 AI 自动适配向导`.)*

The inspector automatically redacts `%USERPROFILE%`, local IPs, emails, and chat paragraphs longer than 48 characters while keeping every UI control's `ct` (`ControlType`), `[x, y, w, h]` coordinates, `sel` selection state, and button/placeholder names intact.

## Step 2: Map UIA Coordinates & Control Names to `selectors` + `rules`

Inspect `uia-dump.json` and identify the four layout zones:

1. **Sidebar (`x < sidebarRight`)**:
   - Look for `ct === "Separator"` (e.g. `"Resize sidebar"`). Put its name in `selectors.sidebarSeparator`.
   - If there is no `Separator`, estimate the x-boundary between the left conversation list and main chat area and set `rules.defaultSidebarWidth` (e.g. `280`, or `0` if the app has no sidebar).
   - Identify the `ControlType` used for historical conversations/tasks (`"Button"`, `"Hyperlink"`, `"ListItem"`, or `"TabItem"`) and list them in `rules.taskItemControlTypes`.
   - Put top navigation buttons (e.g. `"New Chat"`, `"新建对话"`) in `selectors.navItems`, and non-conversation buttons (e.g. `"Settings"`, `"设置"`) in `rules.ignoreSidebarNames`.

2. **Composer / Input Bar (`y` in the bottom 35% of the window)**:
   - Find the message input node (`ct` is `"Edit"`, `"ComboBox"`, or `"Group"`). Put 1–3 stable substring keywords (both localized and English if known) into `selectors.inputBoxHints`.
   - Put the send and stop button names into `selectors.sendButtons`.
   - Put model picker button keywords into `selectors.modelButtonHints`, and permission/review mode picker keywords into `selectors.permissionButtonHints`.

3. **Chat Turn Boundaries (`main` column above composer)**:
   - How does the app mark user vs. assistant messages in the UIA tree?
     - Header markers before a turn (e.g. `"您说"`, `"You said"`, `"你："`) → `rules.userTurnStartMarkers` / `rules.assistantTurnStartMarkers`.
     - Footer action buttons after a turn (e.g. `"回退"`, `"复制回复"` after user turns; `"点赞"`, `"答得好"`, `"Regenerate"` after assistant turns) → `rules.userTurnEndButtons` / `rules.assistantTurnEndButtons`.

4. **Thinking & Approval Prompts**:
   - Put stop/generating button or status labels in `rules.thinkingIndicators` (e.g. `["停止", "Stop", "Generating"]`).
   - Put confirmation/approval button labels in `rules.approvalButtonKeywords` (e.g. `["允许", "批准", "同意", "拒绝", "Allow", "Approve", "Deny"]`) so BridgeDeck pushes live approval cards to the user's phone.

## Step 3: Write the `.bridgedeck-script.json` File

Generate a complete UTF-8 JSON file following this exact schema (never include hardcoded personal usernames like `C:\Users\alice\...`—always use `%LOCALAPPDATA%` or `%PROGRAMFILES%`, or leave `launchExeCandidates: []` to let BridgeDeck auto-discover via Windows Start Menu & Registry):

```json
{
  "id": "script-your-app",
  "name": "Your App Name",
  "version": "1.0.0",
  "author": "Local AI Adapter",
  "description": "Mobile-native UIA adaptation for Your App Name",
  "category": "both",
  "driver": "generic_uia_v1",
  "app": {
    "processNames": ["YourAppExeNameWithoutExt"],
    "windowTitleMatch": "YourAppWindowKeyword",
    "launchExeCandidates": [
      "%LOCALAPPDATA%\\Programs\\YourApp\\YourApp.exe",
      "C:\\Program Files\\YourApp\\YourApp.exe"
    ],
    "launchArgs": ["--force-renderer-accessibility"]
  },
  "selectors": {
    "sidebarSeparator": "Resize sidebar",
    "expandSidebar": "",
    "collapseSidebar": "",
    "navItems": ["新建对话", "New Chat"],
    "envTabs": [],
    "inputBoxHints": ["输入消息", "Ask anything", "Message"],
    "sendButtons": ["发送", "Send", "停止", "Stop"],
    "attachButton": "附件",
    "modelButtonHints": ["选择模型", "Select model", "Claude", "GPT", "Gemini"],
    "permissionButtonHints": [],
    "terminalButton": "",
    "workspaceButton": ""
  },
  "rules": {
    "defaultSidebarWidth": 280,
    "taskItemControlTypes": ["Button", "Hyperlink", "ListItem"],
    "ignoreSidebarNames": ["设置", "Settings"],
    "userTurnStartMarkers": ["您说", "You said", "你："],
    "userTurnEndButtons": ["回退", "Edit"],
    "assistantTurnStartMarkers": ["Thinking", "智能体正在工作"],
    "assistantTurnEndButtons": ["点赞", "Like", "Regenerate"],
    "thinkingIndicators": ["停止", "Stop", "Generating"],
    "approvalButtonKeywords": ["允许", "批准", "拒绝", "Allow", "Approve", "Deny"],
    "ignoreChatNames": []
  },
  "uploadFolder": ".bridgedeck-inbox/your-app"
}
```

## Step 4: Import & Verify

1. Tell the user to click **「📥 导入适配脚本」** in BridgeDeck Desktop Console (or **「导入脚本」** in the mobile `适配软件` tab) and select the generated `.bridgedeck-script.json` file.
2. Click **「🧪 测试后台同步」** on the script card in Desktop Console to verify that `pageTitle`, `recentTasks`, `messages`, and `modelLabel` resolve cleanly in `< 300 ms`.
3. Note for Electron / Chromium apps: if the UIA dump has fewer than 10 nodes, ensure `--force-renderer-accessibility` is present in `app.launchArgs` (BridgeDeck also sends `WM_GETOBJECT` automatically to wake Chromium accessibility).
