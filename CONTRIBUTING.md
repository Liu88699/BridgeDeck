# 参与贡献 BridgeDeck (Contributing Guide)

非常欢迎为 BridgeDeck 贡献代码、改进远程桌面体验，或提交新的桌面软件 `.bridgedeck-script.json` 适配脚本！

## 1. 贡献新的软件适配脚本（无需改核心代码）

如果你想分享自己为某款桌面软件（例如 Cursor、Claude Desktop、Trae、Windsurf、Obsidian 等）适配好的 `.bridgedeck-script.json`：

1. 使用桌面控制台的 **「🤖 AI 自动适配向导」** 或运行 `node scripts/inspect-window-uia.mjs "<窗口关键字>"` 生成基于 `"driver": "generic_uia_v1"` 的脚本。
2. **隐私自查**：
   - `app.launchExeCandidates` 中请使用 `%LOCALAPPDATA%`、`%PROGRAMFILES%`、`%APPDATA%` 等通用环境变量，**绝对不要**包含你个人的电脑用户名路径（如 `C:\Users\<YourName>\...`）、内网 IP、主机名或私人任务名。
   - 不要携带 `workspaceId` 字段（使用桌面端「📤 导出跨电脑脚本」会自动剥离本机字段）。
3. 将文件放入 `scripts-catalog/<app-slug>.bridgedeck-script.json`。
4. 运行 `node scripts/verify-cross-pc.mjs` 确保跨电脑校验与零隐私扫描全部通过，然后提交 Pull Request！

## 2. 本地开发与测试规范

提交核心代码（`packages/*`）变更前，请在仓库根目录执行以下验证：

```powershell
npm run build:all
node scripts/verify-cross-pc.mjs
node scripts/e2e-test.mjs
```

确保：
- 5 个 Workspace 子包全部零 TypeScript 编译报错；
- `verify-cross-pc.mjs` 的纯净新机器配置模拟、多语言/美化主题 UIA 回放及零隐私正则扫描 100% 通过；
- `e2e-test.mjs` 的局域网直连 + 自建 Relay 中继全链路测试 100% 通过。

## 3. 合规与安全红线

BridgeDeck 坚持**纯本机操作系统级合法交互**：
- 严禁提交任何抓包逆向第三方软件私有 API、提取本地登录 Cookie/Token 或绕过操作系统权限边界（如伪造绕过 Windows UAC 安全桌面）的代码。
