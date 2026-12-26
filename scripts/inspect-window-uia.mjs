#!/usr/bin/env node
/**
 * BridgeDeck CLI UIA Inspector (Privacy-Sanitized)
 * Usage:
 *   node scripts/inspect-window-uia.mjs "<WindowTitleOrProcessMatch>" [output.json]
 *
 * Allows any local AI Agent (Antigravity, Claude Code, Codex, MiniMax Code, Cursor)
 * to inspect a desktop window's Windows UI Automation tree and write or repair a
 * `.bridgedeck-script.json` adapter without exposing private chat content or user paths.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  const match = (process.argv[2] || '').trim();
  const outFile = (process.argv[3] || '').trim();

  if (!match) {
    console.error('用法: node scripts/inspect-window-uia.mjs "<窗口标题或进程关键字>" [可选输出文件路径.json]');
    process.exit(1);
  }

  const runnerModPath = path.join(rootDir, 'packages', 'pc-agent', 'dist', 'extensions', 'app-script-runner.js');
  if (!fs.existsSync(runnerModPath)) {
    console.error('请先在项目根目录运行 `npm run build:all` 编译 pc-agent 模块。');
    process.exit(1);
  }

  const { AppScriptRunner } = await import(`file:///${runnerModPath.replace(/\\/g, '/')}`);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgedeck-inspect-'));
  try {
    const runner = new AppScriptRunner(tempDir);
    const bundle = await runner.inspectWindowUia(match);
    const json = JSON.stringify(bundle, null, 2);
    if (outFile) {
      fs.writeFileSync(path.resolve(outFile), json, 'utf8');
      console.log(`✅ 已导出脱敏 UIA 控件树 (${bundle.nodeCount} 个节点) -> ${path.resolve(outFile)}`);
    } else {
      console.log(json);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error(`抓取失败: ${err.message}`);
  process.exit(1);
});
