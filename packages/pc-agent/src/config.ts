import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  AppAdapterScript,
  AppTaskFlow,
  AuditLogEntry,
  ChannelConfig,
  ChatMessage,
  InboxRule,
  MINIMAX_PRESETS,
  PairedDevice,
  ProviderPreset,
  QuickSkill,
  RelayConfig,
  WebhookConfig,
  WorkspaceConfig,
} from '@bridgedeck/shared';
import {
  createBuiltinAntigravityScript,
  createBuiltinMiniMaxScript,
  createBuiltinMuseScript,
} from './extensions/app-script-runner.js';
import { createBuiltinTaskFlows } from './extensions/task-flow-engine.js';

export interface BridgeDeckConfig {
  version: number;
  port: number;
  host: string;
  deviceId: string;
  deviceName: string;
  adminSecret: string;
  workspaces: WorkspaceConfig[];
  providers: ProviderPreset[];
  channels: ChannelConfig[];
  appScripts: AppAdapterScript[];
  taskFlows: AppTaskFlow[];
  skills: QuickSkill[];
  inboxRules: InboxRule[];
  webhook: WebhookConfig;
  relay: RelayConfig;
  pairedDevices: PairedDevice[];
  wolTargets: Array<{ id: string; name: string; mac: string; broadcastIp?: string }>;
}

export function getDataDir(): string {
  const custom = process.env.BRIDGEDECK_DATA_DIR;
  const dir = custom ? path.resolve(custom) : path.join(os.homedir(), '.bridgedeck');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function defaultWorkspaces(): WorkspaceConfig[] {
  const home = os.homedir();
  const candidates: Array<{ id: string; name: string; dir: string; favorite?: boolean }> = [
    { id: 'ws-desktop', name: '桌面 (Desktop)', dir: path.join(home, 'Desktop'), favorite: true },
    { id: 'ws-documents', name: '文档 (Documents)', dir: path.join(home, 'Documents'), favorite: true },
    { id: 'ws-downloads', name: '下载 (Downloads)', dir: path.join(home, 'Downloads') },
  ];
  const result: WorkspaceConfig[] = [];
  for (const c of candidates) {
    if (fs.existsSync(c.dir)) {
      result.push({
        id: c.id,
        name: c.name,
        path: c.dir,
        readOnly: false,
        favorite: c.favorite,
      });
    }
  }
  if (result.length === 0) {
    result.push({
      id: 'ws-home',
      name: '用户目录',
      path: home,
      readOnly: false,
      favorite: true,
    });
  }
  return result;
}

function createDefaultConfig(): BridgeDeckConfig {
  const deviceId = `pc-${crypto.randomBytes(5).toString('hex')}`;
  const deviceName = os.hostname() || 'My-PC';
  const workspaces = defaultWorkspaces();
  const primaryWsId = workspaces[0].id;
  const now = new Date().toISOString();

  const providers: ProviderPreset[] = [
    {
      id: 'minimax-cn',
      engine: 'minimax',
      label: 'MiniMax 国内开放平台 (推荐)',
      baseUrl: MINIMAX_PRESETS.chinaBaseUrl,
      apiKey: process.env.MINIMAX_API_KEY || '',
      model: 'MiniMax-M4',
    },
    {
      id: 'minimax-global',
      engine: 'minimax',
      label: 'MiniMax 国际版 (minimax.io)',
      baseUrl: MINIMAX_PRESETS.globalBaseUrl,
      apiKey: '',
      model: 'MiniMax-M4',
    },
    {
      id: 'antigravity-local',
      engine: 'antigravity',
      label: 'Google Antigravity (反重力 CLI / SDK)',
      cliCommand: 'agy',
      model: 'gemini-4-neon',
    },
    {
      id: 'codex-local',
      engine: 'codex',
      label: 'OpenAI Codex (Codex CLI / API)',
      baseUrl: 'https://api.openai.com/v1',
      cliCommand: 'codex',
      model: 'o4-mini',
    },
    {
      id: 'local-shell',
      engine: 'cli',
      label: '电脑本地终端 (PowerShell / Bash)',
      cliCommand: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
    },
    {
      id: 'openai-custom',
      engine: 'openai-compatible',
      label: '自定义 OpenAI 兼容接口 (DeepSeek / Ollama 等)',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen2.5-coder',
    },
  ];

  const channels: ChannelConfig[] = [
    {
      id: 'ch-minimax-main',
      name: 'MiniMax 智能助手',
      icon: 'sparkles',
      engine: 'minimax',
      providerId: 'minimax-cn',
      workspaceId: primaryWsId,
      model: 'MiniMax-M4',
      baseUrl: MINIMAX_PRESETS.chinaBaseUrl,
      systemPrompt:
        '你是运行在用户个人电脑上的 BridgeDeck MiniMax 智能助手。你可以直接查看、搜索、读写用户授权工作区中的文件，处理用户从手机上传的图片与文档，并在用户批准后执行电脑命令。回答要简洁高效，适合手机屏幕阅读。',
      permissionMode: 'confirm',
      createdAt: now,
      updatedAt: now,
      pinned: true,
    },
    {
      id: 'ch-antigravity',
      name: 'Antigravity 反重力',
      icon: 'orbit',
      engine: 'antigravity',
      providerId: 'antigravity-local',
      workspaceId: primaryWsId,
      model: 'gemini-4-neon',
      systemPrompt: '通过本地 Antigravity (反重力) 助手协助处理工程与文件任务。',
      permissionMode: 'confirm',
      createdAt: now,
      updatedAt: now,
      pinned: true,
    },
    {
      id: 'ch-codex',
      name: 'Codex 编程窗',
      icon: 'code',
      engine: 'codex',
      providerId: 'codex-local',
      workspaceId: primaryWsId,
      model: 'o4-mini',
      systemPrompt: '通过本地 Codex 编程助手协助分析代码、生成补丁和运行测试。',
      permissionMode: 'confirm',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ch-local-cli',
      name: '电脑快捷终端',
      icon: 'terminal',
      engine: 'cli',
      providerId: 'local-shell',
      workspaceId: primaryWsId,
      model: 'local-shell',
      systemPrompt: '直接在绑定工作区执行本机命令（支持手机端审批确认）。',
      permissionMode: 'confirm',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const skills: QuickSkill[] = [
    {
      id: 'skill-workspace-summary',
      name: '工作区概览',
      description: '让 MiniMax 扫描当前工作区并汇报最新文件结构',
      icon: 'folder-search',
      type: 'ai_prompt',
      channelId: 'ch-minimax-main',
      prompt: '请列出当前工作区根目录的文件与文件夹，简要总结有哪些重点内容和最近修改的文件。',
    },
    {
      id: 'skill-git-daily',
      name: 'Git 今日总结',
      description: '分析当前项目 Git 状态并生成工作日报',
      icon: 'git-branch',
      type: 'ai_prompt',
      channelId: 'ch-minimax-main',
      prompt: '请检查当前工作区的 git 状态和最近提交记录，帮我整理一份简明扼要的今日代码变更总结。',
    },
    {
      id: 'skill-inbox-review',
      name: '整理手机传来的文件',
      description: '查看 .bridgedeck-inbox 中的最新文件并分类整理',
      icon: 'inbox',
      type: 'ai_prompt',
      channelId: 'ch-minimax-main',
      prompt: '请检查 .bridgedeck-inbox 目录中最近从手机上传的文件，总结它们的内容并给出归档建议。',
    },
    {
      id: 'skill-sys-check',
      name: '检测本机 AI 工具',
      description: '检查电脑上 MiniMax / Antigravity / Codex / Git / Python 状态',
      icon: 'cpu',
      type: 'shell_command',
      workspaceId: primaryWsId,
      command:
        process.platform === 'win32'
          ? 'foreach ($t in @("node","npm","git","python","codex","agy","claude")) { $c = Get-Command $t -EA SilentlyContinue; if ($c) { "$t : OK ($($c.Source))" } else { "$t : 未安装" } }'
          : 'for t in node npm git python3 codex agy claude; do command -v $t && echo "$t: OK" || echo "$t: 未安装"; done',
      requireConfirm: false,
    },
    {
      id: 'skill-net-ports',
      name: '查看本地开发端口',
      description: '查看电脑当前监听的常用本地服务端口',
      icon: 'network',
      type: 'shell_command',
      workspaceId: primaryWsId,
      command:
        process.platform === 'win32'
          ? 'Get-NetTCPConnection -State Listen -EA SilentlyContinue | Select-Object -First 20 LocalAddress,LocalPort,OwningProcess | Format-Table -AutoSize'
          : 'ss -tlnp | head -n 20',
      requireConfirm: false,
    },
  ];

  const inboxRules: InboxRule[] = [
    {
      id: 'rule-auto-summary',
      name: '自动分析上传文件',
      workspaceId: primaryWsId,
      folderRelativePath: '.bridgedeck-inbox/auto-analyze',
      enabled: true,
      filePattern: '*',
      actionType: 'ai_prompt',
      channelId: 'ch-minimax-main',
      promptTemplate:
        '用户刚刚从手机上传了文件 {{fileName}}（路径：{{relativePath}}）。请读取并分析该文件，提炼核心摘要和下一步可执行建议。',
    },
  ];

  const appScripts: AppAdapterScript[] = [
    createBuiltinMiniMaxScript(primaryWsId),
    createBuiltinAntigravityScript(primaryWsId),
    createBuiltinMuseScript(primaryWsId),
  ];

  const taskFlows: AppTaskFlow[] = createBuiltinTaskFlows();

  return {
    version: 1,
    port: Number(process.env.BRIDGEDECK_PORT || 19680),
    host: '0.0.0.0',
    deviceId,
    deviceName,
    adminSecret: crypto.randomBytes(24).toString('hex'),
    workspaces,
    providers,
    channels,
    appScripts,
    taskFlows,
    skills,
    inboxRules,
    webhook: {
      enabled: false,
      type: 'generic',
      url: '',
      notifyOnComplete: true,
      notifyOnApproval: true,
      notifyOnUpload: false,
    },
    relay: {
      enabled: false,
      serverUrl: '',
      relaySecret: '',
      deviceId,
      deviceName,
    },
    pairedDevices: [],
    wolTargets: [],
  };
}

export class ConfigStore {
  private readonly dataDir: string;
  private readonly configPath: string;
  private readonly messagesDir: string;
  private readonly auditPath: string;
  private config: BridgeDeckConfig;

  constructor(dataDir = getDataDir()) {
    this.dataDir = dataDir;
    this.configPath = path.join(this.dataDir, 'config.json');
    this.messagesDir = path.join(this.dataDir, 'messages');
    this.auditPath = path.join(this.dataDir, 'audit.json');
    fs.mkdirSync(this.messagesDir, { recursive: true });
    this.config = this.load();
  }

  private load(): BridgeDeckConfig {
    if (fs.existsSync(this.configPath)) {
      try {
        const raw = fs.readFileSync(this.configPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<BridgeDeckConfig>;
        const defaults = createDefaultConfig();
        const mergedScripts: AppAdapterScript[] = [...(parsed.appScripts || [])];
        for (const defSc of defaults.appScripts) {
          const existingIdx = mergedScripts.findIndex((s) => s.id === defSc.id);
          if (existingIdx < 0) {
            mergedScripts.push(defSc);
          } else if (mergedScripts[existingIdx].builtIn) {
            mergedScripts[existingIdx] = {
              ...defSc,
              iconDataUrl: mergedScripts[existingIdx].iconDataUrl || defSc.iconDataUrl,
              workspaceId: mergedScripts[existingIdx].workspaceId || defSc.workspaceId,
            };
          }
        }
        const mergedFlows: AppTaskFlow[] = [...(parsed.taskFlows || [])];
        for (const defFl of defaults.taskFlows) {
          const existingIdx = mergedFlows.findIndex((f) => f.id === defFl.id);
          if (existingIdx < 0) {
            mergedFlows.push(defFl);
          } else if (mergedFlows[existingIdx].builtIn) {
            mergedFlows[existingIdx] = defFl;
          }
        }
        return {
          ...defaults,
          ...parsed,
          appScripts: mergedScripts,
          taskFlows: mergedFlows,
          relay: {
            ...defaults.relay,
            ...(parsed.relay || {}),
            deviceId: parsed.deviceId || defaults.deviceId,
            deviceName: parsed.deviceName || defaults.deviceName,
          },
          webhook: {
            ...defaults.webhook,
            ...(parsed.webhook || {}),
          },
        };
      } catch {
        const backup = `${this.configPath}.corrupt.${Date.now()}`;
        fs.copyFileSync(this.configPath, backup);
      }
    }
    const created = createDefaultConfig();
    this.saveSync(created);
    return created;
  }

  private saveSync(cfg: BridgeDeckConfig): void {
    const tmp = `${this.configPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
    fs.renameSync(tmp, this.configPath);
  }

  get(): BridgeDeckConfig {
    return this.config;
  }

  getDataDir(): string {
    return this.dataDir;
  }

  update(mutator: (cfg: BridgeDeckConfig) => void): BridgeDeckConfig {
    mutator(this.config);
    this.config.relay.deviceId = this.config.deviceId;
    this.config.relay.deviceName = this.config.deviceName;
    this.saveSync(this.config);
    return this.config;
  }

  getPublicConfig(): Omit<BridgeDeckConfig, 'adminSecret' | 'pairedDevices' | 'providers'> & {
    providers: Array<Omit<ProviderPreset, 'apiKey'> & { hasApiKey: boolean; apiKeyMasked: string }>;
    pairedDevices: Array<Omit<PairedDevice, 'tokenHash'>>;
  } {
    const { adminSecret: _a, pairedDevices, providers, ...rest } = this.config;
    return {
      ...rest,
      providers: providers.map(({ apiKey, ...p }) => ({
        ...p,
        hasApiKey: Boolean(apiKey && apiKey.trim().length > 0),
        apiKeyMasked: apiKey ? `${apiKey.slice(0, 4)}****${apiKey.slice(-4)}` : '',
      })),
      pairedDevices: pairedDevices.map(({ tokenHash: _t, ...d }) => d),
    };
  }

  // Message persistence per channel
  getMessages(channelId: string): ChatMessage[] {
    const file = path.join(this.messagesDir, `${channelId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
    if (!fs.existsSync(file)) return [];
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as ChatMessage[];
    } catch {
      return [];
    }
  }

  saveMessages(channelId: string, messages: ChatMessage[]): void {
    const file = path.join(this.messagesDir, `${channelId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
    const trimmed = messages.slice(-200);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  clearMessages(channelId: string): void {
    this.saveMessages(channelId, []);
  }

  // Audit logs
  getAuditLogs(limit = 100): AuditLogEntry[] {
    if (!fs.existsSync(this.auditPath)) return [];
    try {
      const list = JSON.parse(fs.readFileSync(this.auditPath, 'utf8')) as AuditLogEntry[];
      return list.slice(-limit).reverse();
    } catch {
      return [];
    }
  }

  appendAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const full: AuditLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...entry,
    };
    let existing: AuditLogEntry[] = [];
    if (fs.existsSync(this.auditPath)) {
      try {
        existing = JSON.parse(fs.readFileSync(this.auditPath, 'utf8')) as AuditLogEntry[];
      } catch {
        existing = [];
      }
    }
    existing.push(full);
    if (existing.length > 500) {
      existing = existing.slice(-500);
    }
    fs.writeFileSync(this.auditPath, JSON.stringify(existing, null, 2), 'utf8');
    return full;
  }
}
