import crypto from 'node:crypto';
import { ChatAttachment, ChatMessage, ServerWsEvent, ToolCallRecord } from '@bridgedeck/shared';
import { ConfigStore } from '../config.js';
import { FileService } from '../files.js';
import { ScreenshotExtension } from '../extensions/screenshot.js';
import { WebhookExtension } from '../extensions/webhook.js';
import { MiniMaxAgentRunner } from './minimax.js';
import { CliBridgeRunner } from './cli-bridge.js';
import { ApprovalDecision } from './types.js';

export class AgentManager {
  private readonly minimax: MiniMaxAgentRunner;
  private readonly cliBridge: CliBridgeRunner;
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly pendingApprovals = new Map<string, (decision: ApprovalDecision) => void>();

  constructor(
    private readonly store: ConfigStore,
    private readonly files: FileService,
    private readonly screenshot: ScreenshotExtension,
    private readonly webhook: WebhookExtension,
    private readonly broadcast: (evt: ServerWsEvent) => void,
  ) {
    this.minimax = new MiniMaxAgentRunner(files, screenshot);
    this.cliBridge = new CliBridgeRunner();
  }

  getActiveCount(): number {
    return this.activeControllers.size;
  }

  detectLocalClis() {
    return this.cliBridge.detectLocalClis();
  }

  testProvider(providerId: string) {
    const provider = this.store.get().providers.find((p) => p.id === providerId);
    if (!provider) {
      return Promise.resolve({ ok: false, latencyMs: 0, message: '未找到提供商配置' });
    }
    if (!provider.apiKey || !provider.baseUrl) {
      return Promise.resolve({ ok: false, latencyMs: 0, message: '请先填写 Base URL 与 API Key' });
    }
    return this.minimax.testConnection(provider.baseUrl, provider.apiKey, provider.model || 'MiniMax-M4');
  }

  cancelChannel(channelId: string): boolean {
    const ctrl = this.activeControllers.get(channelId);
    if (!ctrl) return false;
    ctrl.abort();
    this.activeControllers.delete(channelId);
    return true;
  }

  resolveApproval(toolCallId: string, approved: boolean, note?: string): boolean {
    const resolver = this.pendingApprovals.get(toolCallId);
    if (!resolver) return false;
    this.pendingApprovals.delete(toolCallId);
    resolver({ approved, note });
    return true;
  }

  async sendMessage(channelId: string, userText: string, attachments: ChatAttachment[] = []): Promise<ChatMessage> {
    const cfg = this.store.get();
    const channel = cfg.channels.find((c) => c.id === channelId);
    if (!channel) {
      throw Object.assign(new Error(`对话通道不存在: ${channelId}`), { statusCode: 404 });
    }
    const workspace = this.files.getWorkspace(channel.workspaceId);
    const provider = cfg.providers.find((p) => p.id === channel.providerId) || cfg.providers.find((p) => p.engine === channel.engine);

    // Abort previous run in same channel if still running
    this.cancelChannel(channelId);

    const history = this.store.getMessages(channelId);
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      channelId,
      role: 'user',
      content: userText,
      attachments,
      createdAt: new Date().toISOString(),
      status: 'done',
    };
    const assistantMsgId = crypto.randomUUID();
    const assistantMsg: ChatMessage = {
      id: assistantMsgId,
      channelId,
      role: 'assistant',
      content: '',
      thinking: '',
      toolCalls: [],
      createdAt: new Date().toISOString(),
      status: 'streaming',
    };

    const nextHistory = [...history, userMsg, assistantMsg];
    this.store.saveMessages(channelId, nextHistory);
    this.store.appendAudit({
      action: 'chat.send',
      detail: `通道 [${channel.name}] 发送消息（附件 ${attachments.length} 个）`,
      status: 'ok',
    });

    const controller = new AbortController();
    this.activeControllers.set(channelId, controller);
    this.broadcast({ type: 'chat_start', channelId, messageId: assistantMsgId });

    // Run asynchronously so HTTP request returns immediately with messageId while WS streams updates
    void (async () => {
      const toolCallsMap = new Map<string, ToolCallRecord>();
      try {
        const useApiRunner =
          channel.engine === 'minimax' ||
          channel.engine === 'openai-compatible' ||
          (channel.engine === 'codex' && Boolean(provider?.apiKey));

        const runner = useApiRunner ? this.minimax : this.cliBridge;

        const result = await runner.run({
          channel,
          provider,
          workspace,
          history,
          userText,
          attachments,
          signal: controller.signal,
          callbacks: {
            onDelta: (delta) => {
              assistantMsg.content += delta;
              this.broadcast({ type: 'chat_delta', channelId, messageId: assistantMsgId, delta });
            },
            onThinkingDelta: (delta) => {
              assistantMsg.thinking = (assistantMsg.thinking || '') + delta;
              this.broadcast({ type: 'chat_thinking_delta', channelId, messageId: assistantMsgId, delta });
            },
            onToolCallUpdate: (tc) => {
              toolCallsMap.set(tc.id, tc);
              assistantMsg.toolCalls = Array.from(toolCallsMap.values());
              this.broadcast({ type: 'tool_call_update', channelId, messageId: assistantMsgId, toolCall: tc });
            },
            requestApproval: (tc) => {
              toolCallsMap.set(tc.id, tc);
              assistantMsg.toolCalls = Array.from(toolCallsMap.values());
              this.broadcast({ type: 'approval_required', channelId, messageId: assistantMsgId, toolCall: tc });
              void this.webhook.notify(
                'approval',
                `需要手机端审批 (${channel.name})`,
                `操作：${tc.name}\n参数：${JSON.stringify(tc.args).slice(0, 180)}`,
              );
              return new Promise<ApprovalDecision>((resolve) => {
                this.pendingApprovals.set(tc.id, resolve);
                const onAbort = () => {
                  if (this.pendingApprovals.delete(tc.id)) {
                    resolve({ approved: false, note: '会话已中止' });
                  }
                };
                controller.signal.addEventListener('abort', onAbort, { once: true });
              });
            },
          },
        });

        assistantMsg.content = result.content || assistantMsg.content;
        assistantMsg.thinking = result.thinking || assistantMsg.thinking;
        if (result.toolCalls.length > 0) {
          assistantMsg.toolCalls = result.toolCalls;
        }
        assistantMsg.status = controller.signal.aborted ? 'cancelled' : 'done';
        this.persistAssistantUpdate(channelId, assistantMsg);
        this.broadcast({ type: 'chat_done', channelId, messageId: assistantMsgId, message: assistantMsg });
        void this.webhook.notify('complete', `${channel.name} 回复完成`, assistantMsg.content.slice(0, 160));
      } catch (err) {
        const message = controller.signal.aborted ? '任务已被用户手动中止' : (err as Error).message;
        assistantMsg.status = controller.signal.aborted ? 'cancelled' : 'error';
        assistantMsg.error = message;
        if (!assistantMsg.content) {
          assistantMsg.content = `**执行中断**：${message}`;
        }
        this.persistAssistantUpdate(channelId, assistantMsg);
        this.broadcast({ type: 'chat_error', channelId, messageId: assistantMsgId, error: message });
      } finally {
        this.activeControllers.delete(channelId);
      }
    })();

    return assistantMsg;
  }

  private persistAssistantUpdate(channelId: string, updated: ChatMessage): void {
    const list = this.store.getMessages(channelId);
    const idx = list.findIndex((m) => m.id === updated.id);
    if (idx >= 0) {
      list[idx] = updated;
    } else {
      list.push(updated);
    }
    this.store.saveMessages(channelId, list);
  }
}
