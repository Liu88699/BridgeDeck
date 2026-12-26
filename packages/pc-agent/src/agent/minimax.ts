import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { MINIMAX_PRESETS, ToolCallRecord } from '@bridgedeck/shared';
import { FileService } from '../files.js';
import { ScreenshotExtension } from '../extensions/screenshot.js';
import { AgentRunContext } from './types.js';

const execAsync = promisify(exec);

const LOCAL_TOOLS_SPEC = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: '列出电脑绑定工作区中的文件和子目录。',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string', description: '相对于工作区根目录的路径，留空表示根目录。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取工作区中某个文本/代码文件的内容（支持读取手机刚刚上传的文件）。',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string', description: '文件相对于工作区根目录的路径。' },
          maxChars: { type: 'number', description: '最大读取字符数，默认 16000。' },
        },
        required: ['relativePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: '按文件名关键词搜索工作区中的文件。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '要搜索的文件名关键词。' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: '在工作区创建或覆盖写入一个文本/代码文件（受安全权限审批保护）。',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string', description: '相对于工作区根目录的目标文件路径。' },
          content: { type: 'string', description: '要写入的完整文本内容。' },
        },
        required: ['relativePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_shell_command',
      description: '在当前工作区目录执行电脑命令行指令（PowerShell / Shell，受安全权限审批保护）。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的命令文本。' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'capture_pc_screenshot',
      description: '抓取当前电脑屏幕截图并保存到工作区的 .bridgedeck-inbox/screenshots 目录。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
];

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<Record<string, unknown>> | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

export class MiniMaxAgentRunner {
  constructor(
    private readonly files: FileService,
    private readonly screenshot: ScreenshotExtension,
  ) {}

  async run(ctx: AgentRunContext): Promise<{ content: string; thinking: string; toolCalls: ToolCallRecord[] }> {
    const baseUrl = (ctx.channel.baseUrl || ctx.provider?.baseUrl || MINIMAX_PRESETS.chinaBaseUrl).replace(/\/+$/, '');
    const apiKey = (ctx.provider?.apiKey || process.env.MINIMAX_API_KEY || '').trim();
    const model = ctx.channel.model || ctx.provider?.model || 'MiniMax-M4';

    if (!apiKey) {
      const tip = [
        '### 尚未配置 MiniMax API Key',
        '',
        '你已成功连上电脑端 **BridgeDeck** 服务，但当前通道的 MiniMax 提供商还没有填写 API Key。',
        '',
        '**快速开启步骤（任选其一）：**',
        '1. 在**电脑端 BridgeDeck 软件** → 左侧「AI 引擎配置」→ 粘贴你的 MiniMax API Key 并保存；',
        '2. 或直接在本手机端点击底部 **「设置」** → 展开「MiniMax 国内/国际平台」填写 API Key；',
        '3. 也可切换到 **「电脑快捷终端」** 通道，无需 API Key 即可直接执行本机命令与管理文件。',
        '',
        ctx.attachments.length > 0
          ? `> 已成功将你上传的 ${ctx.attachments.length} 个文件保存到电脑目录：\`${ctx.attachments.map((a) => a.relativePath).join('`, `')}\``
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      ctx.callbacks.onDelta(tip);
      return { content: tip, thinking: '', toolCalls: [] };
    }

    // Build conversation messages
    const messages: OpenAiMessage[] = [];
    const workspaceHint = `\n\n[电脑当前绑定工作区]\n- 工作区名称：${ctx.workspace.name}\n- 本地路径：${ctx.workspace.path}\n- 权限模式：${ctx.channel.permissionMode} (readonly=仅读, confirm=写入/命令需手机确认, auto=自动放行)\n你可以使用提供的本地工具直接查看、搜索或编辑文件，也可以处理用户刚刚从手机上传的附件。`;
    messages.push({
      role: 'system',
      content: (ctx.channel.systemPrompt || '你是运行在用户电脑上的智能助手。') + workspaceHint,
    });

    // Include recent history (last 16 messages)
    const recentHistory = ctx.history.slice(-16);
    for (const msg of recentHistory) {
      if (msg.role === 'user' || msg.role === 'assistant') {
        let text = msg.content || '';
        if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
          const attDesc = msg.attachments.map((a) => `- ${a.name} (相对路径: ${a.relativePath})`).join('\n');
          text = `${text}\n\n[附带文件]\n${attDesc}`;
        }
        messages.push({ role: msg.role, content: text });
      }
    }

    // Build latest user message with multimodal images & uploaded file metadata
    const userContentParts: Array<Record<string, unknown>> = [];
    let enrichedUserText = ctx.userText;
    if (ctx.attachments.length > 0) {
      const lines: string[] = ['[用户通过手机附带的文件（已落盘至电脑当前工作区）]'];
      for (const att of ctx.attachments) {
        lines.push(`- 文件名: ${att.name} | 相对路径: ${att.relativePath} | 类型: ${att.mimeType} | 大小: ${att.size} bytes`);
        // Inline preview for small text attachments
        if (!att.isImage && att.size <= 32 * 1024) {
          try {
            const preview = this.files.readFilePreview(att.workspaceId, att.relativePath, 16 * 1024);
            if (preview.kind === 'text' && preview.content) {
              lines.push(`\`\`\`\n${preview.content.slice(0, 6000)}\n\`\`\``);
            }
          } catch {
            // ignore
          }
        }
        // Attach multimodal image payload for MiniMax-M4 / multimodal models
        if (att.isImage && att.size <= 8 * 1024 * 1024) {
          try {
            const { absPath } = this.files.resolveSafePath(att.workspaceId, att.relativePath);
            if (fs.existsSync(absPath)) {
              const b64 = fs.readFileSync(absPath).toString('base64');
              userContentParts.push({
                type: 'image_url',
                image_url: { url: `data:${att.mimeType};base64,${b64}` },
              });
            }
          } catch {
            // ignore image read error
          }
        }
      }
      enrichedUserText = `${ctx.userText}\n\n${lines.join('\n')}`;
    }

    if (userContentParts.length > 0) {
      userContentParts.unshift({ type: 'text', text: enrichedUserText });
      messages.push({ role: 'user', content: userContentParts });
    } else {
      messages.push({ role: 'user', content: enrichedUserText });
    }

    let fullContent = '';
    let fullThinking = '';
    const allToolCalls: ToolCallRecord[] = [];

    // Multi-turn agentic tool calling loop (max 8 rounds)
    for (let round = 0; round < 8; round++) {
      if (ctx.signal.aborted) break;

      const stepResult = await this.streamChatCompletion({
        baseUrl,
        apiKey,
        model,
        messages,
        extraHeaders: ctx.provider?.extraHeaders,
        signal: ctx.signal,
        onDelta: (d) => {
          fullContent += d;
          ctx.callbacks.onDelta(d);
        },
        onThinkingDelta: (t) => {
          fullThinking += t;
          ctx.callbacks.onThinkingDelta(t);
        },
      });

      if (!stepResult.toolCalls || stepResult.toolCalls.length === 0) {
        break;
      }

      // Append assistant message with tool_calls
      messages.push({
        role: 'assistant',
        content: stepResult.content || null,
        tool_calls: stepResult.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.rawArgs },
        })),
      });

      // Execute each requested tool call (with approval if required)
      for (const tc of stepResult.toolCalls) {
        if (ctx.signal.aborted) break;
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.rawArgs ? (JSON.parse(tc.rawArgs) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = { raw: tc.rawArgs };
        }

        const record: ToolCallRecord = {
          id: tc.id || crypto.randomUUID(),
          name: tc.name,
          args: parsedArgs,
          status: 'running',
          startedAt: new Date().toISOString(),
        };
        allToolCalls.push(record);

        const isWriteOrShell = tc.name === 'write_file' || tc.name === 'run_shell_command';
        if (isWriteOrShell && ctx.channel.permissionMode === 'readonly') {
          record.status = 'rejected';
          record.error = '当前对话框处于只读权限模式，已拦截写入或命令执行。';
          record.finishedAt = new Date().toISOString();
          ctx.callbacks.onToolCallUpdate({ ...record });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content: `ERROR: ${record.error}`,
          });
          continue;
        }

        if (isWriteOrShell && ctx.channel.permissionMode === 'confirm') {
          record.status = 'pending_approval';
          ctx.callbacks.onToolCallUpdate({ ...record });
          const decision = await ctx.callbacks.requestApproval({ ...record });
          if (!decision.approved) {
            record.status = 'rejected';
            record.error = decision.note ? `用户拒绝：${decision.note}` : '用户已在手机端拒绝此操作';
            record.finishedAt = new Date().toISOString();
            ctx.callbacks.onToolCallUpdate({ ...record });
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: `REJECTED_BY_USER: ${record.error}`,
            });
            continue;
          }
          record.status = 'approved';
          ctx.callbacks.onToolCallUpdate({ ...record });
        }

        record.status = 'running';
        ctx.callbacks.onToolCallUpdate({ ...record });

        try {
          const toolOutput = await this.executeLocalTool(ctx.workspace.id, ctx.workspace.path, tc.name, parsedArgs);
          record.status = 'completed';
          record.result = toolOutput.slice(0, 4000);
          record.finishedAt = new Date().toISOString();
          ctx.callbacks.onToolCallUpdate({ ...record });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content: toolOutput.slice(0, 12000),
          });
        } catch (err) {
          record.status = 'error';
          record.error = (err as Error).message;
          record.finishedAt = new Date().toISOString();
          ctx.callbacks.onToolCallUpdate({ ...record });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content: `TOOL_ERROR: ${record.error}`,
          });
        }
      }

      // Add a small separator if assistant continues speaking after tools
      if (fullContent && !fullContent.endsWith('\n')) {
        fullContent += '\n\n';
        ctx.callbacks.onDelta('\n\n');
      }
    }

    return { content: fullContent, thinking: fullThinking, toolCalls: allToolCalls };
  }

  private async executeLocalTool(
    workspaceId: string,
    workspacePath: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    if (name === 'list_files') {
      const rel = String(args.relativePath || '');
      const listing = this.files.listDirectory(workspaceId, rel);
      return JSON.stringify(
        {
          currentPath: listing.currentPath,
          total: listing.entries.length,
          entries: listing.entries.slice(0, 120).map((e) => ({
            name: e.name,
            type: e.isDirectory ? 'dir' : 'file',
            size: e.size,
            relativePath: e.relativePath,
          })),
        },
        null,
        2,
      );
    }

    if (name === 'read_file') {
      const rel = String(args.relativePath || '');
      const maxChars = Math.min(Number(args.maxChars) || 16000, 64000);
      const preview = this.files.readFilePreview(workspaceId, rel, maxChars * 2);
      if (preview.kind === 'text') {
        return (preview.content || '').slice(0, maxChars);
      }
      return `文件 ${preview.name} 类型为 ${preview.kind} (${preview.mimeType}), 大小 ${preview.size} bytes，不支持纯文本读取。`;
    }

    if (name === 'search_files') {
      const q = String(args.query || '');
      const hits = this.files.searchFiles(workspaceId, q);
      return JSON.stringify(hits.map((h) => ({ name: h.name, relativePath: h.relativePath, isDirectory: h.isDirectory })), null, 2);
    }

    if (name === 'write_file') {
      const rel = String(args.relativePath || '');
      const content = String(args.content ?? '');
      const res = this.files.writeTextFile(workspaceId, rel, content);
      return `已成功写入文件 ${res.relativePath}（${res.size} bytes）`;
    }

    if (name === 'run_shell_command') {
      const command = String(args.command || '').trim();
      if (!command) throw new Error('命令不能为空');
      const { stdout, stderr } = await execAsync(command, {
        cwd: workspacePath,
        timeout: 60000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
      });
      return [stdout ? `STDOUT:\n${stdout}` : '', stderr ? `STDERR:\n${stderr}` : ''].filter(Boolean).join('\n\n') || '(命令执行成功，无输出)';
    }

    if (name === 'capture_pc_screenshot') {
      const buf = await this.screenshot.capturePngBuffer();
      const fileName = `screenshot-${Date.now()}.png`;
      const saved = this.files.saveBuffer(workspaceId, '.bridgedeck-inbox/screenshots', fileName, buf);
      return `已截取电脑屏幕并保存至：${saved.relativePath}（${saved.size} bytes）`;
    }

    throw new Error(`未知工具: ${name}`);
  }

  private async streamChatCompletion(params: {
    baseUrl: string;
    apiKey: string;
    model: string;
    messages: OpenAiMessage[];
    extraHeaders?: Record<string, string>;
    signal: AbortSignal;
    onDelta: (delta: string) => void;
    onThinkingDelta: (delta: string) => void;
  }): Promise<{
    content: string;
    toolCalls: Array<{ id: string; name: string; rawArgs: string }>;
  }> {
    const url = `${params.baseUrl}/chat/completions`;
    const body = {
      model: params.model,
      messages: params.messages,
      tools: LOCAL_TOOLS_SPEC,
      tool_choice: 'auto',
      stream: true,
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
        ...(params.extraHeaders || {}),
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`AI 接口请求失败 (HTTP ${res.status}): ${errText.slice(0, 400)}`);
    }

    const contentType = res.headers.get('content-type') || '';
    // Non-streaming JSON fallback
    if (!contentType.includes('text/event-stream') || !res.body) {
      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string;
            reasoning_content?: string;
            tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
          };
        }>;
      };
      const msg = json.choices?.[0]?.message;
      const content = msg?.content || '';
      if (msg?.reasoning_content) params.onThinkingDelta(msg.reasoning_content);
      if (content) params.onDelta(content);
      return {
        content,
        toolCalls: (msg?.tool_calls || []).map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          rawArgs: tc.function.arguments || '{}',
        })),
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let content = '';
    let inThinkTag = false;
    const toolMap = new Map<number, { id: string; name: string; rawArgs: string }>();

    const emitParsedText = (chunk: string) => {
      // Split out inline <think>...</think> tags used by MiniMax reasoning models
      let rest = chunk;
      while (rest.length > 0) {
        if (!inThinkTag) {
          const openIdx = rest.indexOf('<think>');
          if (openIdx === -1) {
            content += rest;
            params.onDelta(rest);
            return;
          }
          if (openIdx > 0) {
            const before = rest.slice(0, openIdx);
            content += before;
            params.onDelta(before);
          }
          inThinkTag = true;
          rest = rest.slice(openIdx + 7);
        } else {
          const closeIdx = rest.indexOf('</think>');
          if (closeIdx === -1) {
            params.onThinkingDelta(rest);
            return;
          }
          if (closeIdx > 0) {
            params.onThinkingDelta(rest.slice(0, closeIdx));
          }
          inThinkTag = false;
          rest = rest.slice(closeIdx + 8);
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const evt = JSON.parse(payload) as {
            choices?: Array<{
              delta?: {
                content?: string;
                reasoning_content?: string;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };
          const delta = evt.choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.reasoning_content) {
            params.onThinkingDelta(delta.reasoning_content);
          }
          if (delta.content) {
            emitParsedText(delta.content);
          }
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              const existing = toolMap.get(idx) || { id: tc.id || `call_${idx}`, name: '', rawArgs: '' };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.rawArgs += tc.function.arguments;
              toolMap.set(idx, existing);
            }
          }
        } catch {
          // ignore malformed SSE fragment
        }
      }
    }

    return {
      content,
      toolCalls: Array.from(toolMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, v]) => v),
    };
  }

  async testConnection(baseUrl: string, apiKey: string, model: string): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const started = Date.now();
    const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Reply with OK only.' }],
          max_tokens: 16,
          stream: false,
        }),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        return { ok: false, latencyMs, message: `HTTP ${res.status}: ${text.slice(0, 200)}` };
      }
      return { ok: true, latencyMs, message: `连接成功 (${latencyMs}ms)，模型 ${model} 响应正常` };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, message: (err as Error).message };
    }
  }
}
