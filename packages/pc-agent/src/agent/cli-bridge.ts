import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import { ToolCallRecord } from '@bridgedeck/shared';
import { AgentRunContext } from './types.js';

const execFileAsync = promisify(execFile);

async function commandExists(cmd: string): Promise<boolean> {
  try {
    const checker = process.platform === 'win32' ? 'where.exe' : 'which';
    await execFileAsync(checker, [cmd], { timeout: 3000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export class CliBridgeRunner {
  async detectLocalClis(): Promise<{ agy: boolean; codex: boolean; claude: boolean; git: boolean; python: boolean }> {
    const [agy, codex, claude, git, python] = await Promise.all([
      commandExists('agy'),
      commandExists('codex'),
      commandExists('claude'),
      commandExists('git'),
      commandExists(process.platform === 'win32' ? 'python' : 'python3'),
    ]);
    return { agy, codex, claude, git, python };
  }

  async run(ctx: AgentRunContext): Promise<{ content: string; thinking: string; toolCalls: ToolCallRecord[] }> {
    const engine = ctx.channel.engine;
    const attachmentHint =
      ctx.attachments.length > 0
        ? `\n\n[手机附带文件已保存在工作区]\n${ctx.attachments.map((a) => `- ${a.relativePath}`).join('\n')}`
        : '';

    if (engine === 'antigravity') {
      const hasAgy = await commandExists('agy');
      if (!hasAgy) {
        const msg = [
          '### Antigravity (反重力) CLI 适配就绪',
          '',
          '当前电脑 PATH 中尚未检测到 `agy` 命令行工具。你有两种方式启用本对话框：',
          '1. 在电脑端安装 **Antigravity CLI (`agy`)** 并登录 Google 账号后，手机端指令将自动透传至本机 `agy`；',
          '2. 或将本对话框的提供商切换为 **MiniMax / 自定义 OpenAI 兼容接口** 立即使用。',
          attachmentHint,
        ].join('\n');
        ctx.callbacks.onDelta(msg);
        return { content: msg, thinking: '', toolCalls: [] };
      }
      return await this.runSubprocess(ctx, 'agy', ['-p', `${ctx.userText}${attachmentHint}`], 'antigravity_cli');
    }

    if (engine === 'codex') {
      const hasCodex = await commandExists('codex');
      if (!hasCodex) {
        const msg = [
          '### OpenAI Codex CLI 适配就绪',
          '',
          '当前电脑尚未检测到全局 `codex` CLI（可通过 `npm install -g @openai/codex` 安装）。',
          '- 安装并登录后，本对话框即可在电脑绑定工作区直接运行 `codex exec`；',
          '- 如果你有 OpenAI / 兼容中转 API Key，也可以在设置中为 Codex 提供商填入 API Key，系统将自动启用完整的本地文件工具代理模式。',
          attachmentHint,
        ].join('\n');
        ctx.callbacks.onDelta(msg);
        return { content: msg, thinking: '', toolCalls: [] };
      }
      return await this.runSubprocess(ctx, 'codex', ['exec', `${ctx.userText}${attachmentHint}`], 'codex_cli');
    }

    // Generic local terminal / CLI channel
    const command = ctx.userText.trim();
    const record: ToolCallRecord = {
      id: crypto.randomUUID(),
      name: 'local_terminal',
      args: { command, cwd: ctx.workspace.path },
      status: 'running',
      startedAt: new Date().toISOString(),
    };

    if (ctx.channel.permissionMode === 'readonly') {
      const msg = '当前终端通道处于只读模式，请在通道设置中改为「需手机确认」或「自动放行」后再执行命令。';
      ctx.callbacks.onDelta(msg);
      return { content: msg, thinking: '', toolCalls: [] };
    }

    if (ctx.channel.permissionMode === 'confirm') {
      record.status = 'pending_approval';
      ctx.callbacks.onToolCallUpdate({ ...record });
      const decision = await ctx.callbacks.requestApproval({ ...record });
      if (!decision.approved) {
        record.status = 'rejected';
        record.error = decision.note || '用户取消执行命令';
        record.finishedAt = new Date().toISOString();
        ctx.callbacks.onToolCallUpdate({ ...record });
        const msg = `已拒绝执行命令：\`${command}\``;
        ctx.callbacks.onDelta(msg);
        return { content: msg, thinking: '', toolCalls: [record] };
      }
    }

    record.status = 'running';
    ctx.callbacks.onToolCallUpdate({ ...record });

    const shellExe = process.platform === 'win32' ? 'powershell.exe' : '/bin/bash';
    const shellArgs = process.platform === 'win32' ? ['-NoProfile', '-Command', command] : ['-lc', command];
    const header = `\`\`\`bash\n$ ${command}\n\`\`\`\n\n\`\`\`text\n`;
    ctx.callbacks.onDelta(header);
    let output = header;

    const exitCode = await new Promise<number>((resolve) => {
      const child = spawn(shellExe, shellArgs, {
        cwd: ctx.workspace.path,
        windowsHide: true,
      });

      const onAbort = () => child.kill();
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      const pushChunk = (buf: Buffer) => {
        const text = buf.toString('utf8');
        output += text;
        ctx.callbacks.onDelta(text);
      };

      child.stdout.on('data', pushChunk);
      child.stderr.on('data', pushChunk);
      child.on('error', (err) => {
        const errLine = `\n[执行异常] ${err.message}\n`;
        output += errLine;
        ctx.callbacks.onDelta(errLine);
        resolve(1);
      });
      child.on('close', (code) => {
        ctx.signal.removeEventListener('abort', onAbort);
        resolve(code ?? 0);
      });
    });

    const footer = `\n\`\`\`\n\n> 退出码：\`${exitCode}\``;
    output += footer;
    ctx.callbacks.onDelta(footer);

    record.status = exitCode === 0 ? 'completed' : 'error';
    record.result = `Exit code: ${exitCode}`;
    record.finishedAt = new Date().toISOString();
    ctx.callbacks.onToolCallUpdate({ ...record });

    return { content: output, thinking: '', toolCalls: [record] };
  }

  private async runSubprocess(
    ctx: AgentRunContext,
    command: string,
    args: string[],
    toolName: string,
  ): Promise<{ content: string; thinking: string; toolCalls: ToolCallRecord[] }> {
    const record: ToolCallRecord = {
      id: crypto.randomUUID(),
      name: toolName,
      args: { command, cwd: ctx.workspace.path },
      status: 'running',
      startedAt: new Date().toISOString(),
    };
    ctx.callbacks.onToolCallUpdate({ ...record });

    let content = '';
    const exitCode = await new Promise<number>((resolve) => {
      const child = spawn(command, args, {
        cwd: ctx.workspace.path,
        windowsHide: true,
        shell: process.platform === 'win32',
      });
      const onAbort = () => child.kill();
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      child.stdout.on('data', (buf: Buffer) => {
        const text = buf.toString('utf8');
        content += text;
        ctx.callbacks.onDelta(text);
      });
      child.stderr.on('data', (buf: Buffer) => {
        const text = buf.toString('utf8');
        ctx.callbacks.onThinkingDelta(text);
      });
      child.on('error', (err) => {
        const msg = `\n[启动 ${command} 失败] ${err.message}`;
        content += msg;
        ctx.callbacks.onDelta(msg);
        resolve(1);
      });
      child.on('close', (code) => {
        ctx.signal.removeEventListener('abort', onAbort);
        resolve(code ?? 0);
      });
    });

    record.status = exitCode === 0 ? 'completed' : 'error';
    record.finishedAt = new Date().toISOString();
    ctx.callbacks.onToolCallUpdate({ ...record });

    return { content: content || '(已执行完成，无文本输出)', thinking: '', toolCalls: [record] };
  }
}
