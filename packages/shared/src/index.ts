// BridgeDeck Shared Protocol & Domain Types

export type AgentEngineType =
  | 'minimax'
  | 'antigravity'
  | 'codex'
  | 'cli'
  | 'openai-compatible';

export type PermissionMode = 'readonly' | 'confirm' | 'auto';

export interface WorkspaceConfig {
  id: string;
  name: string;
  path: string;
  readOnly?: boolean;
  favorite?: boolean;
}

export interface ProviderPreset {
  id: string;
  engine: AgentEngineType;
  label: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  cliCommand?: string;
  cliArgs?: string[];
  extraHeaders?: Record<string, string>;
}

export interface ChannelConfig {
  id: string;
  name: string;
  icon: string;
  engine: AgentEngineType;
  providerId?: string;
  workspaceId: string;
  model: string;
  baseUrl?: string;
  systemPrompt: string;
  permissionMode: PermissionMode;
  createdAt: string;
  updatedAt: string;
  pinned?: boolean;
}

export interface ChatAttachment {
  id: string;
  name: string;
  workspaceId: string;
  relativePath: string;
  absolutePath?: string;
  mimeType: string;
  size: number;
  isImage?: boolean;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'pending_approval' | 'approved' | 'rejected' | 'running' | 'completed' | 'error';
  result?: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string;
  attachments?: ChatAttachment[];
  toolCalls?: ToolCallRecord[];
  createdAt: string;
  status?: 'streaming' | 'done' | 'cancelled' | 'error';
  error?: string;
}

export interface QuickSkill {
  id: string;
  name: string;
  description: string;
  icon: string;
  type: 'ai_prompt' | 'shell_command';
  channelId?: string;
  workspaceId?: string;
  prompt?: string;
  command?: string;
  requireConfirm?: boolean;
}

export interface InboxRule {
  id: string;
  name: string;
  workspaceId: string;
  folderRelativePath: string;
  enabled: boolean;
  filePattern: string;
  actionType: 'ai_prompt' | 'shell_command';
  channelId?: string;
  promptTemplate?: string;
  commandTemplate?: string;
}

export interface WebhookConfig {
  enabled: boolean;
  type: 'generic' | 'bark' | 'ntfy' | 'feishu' | 'telegram';
  url: string;
  token?: string;
  notifyOnComplete: boolean;
  notifyOnApproval: boolean;
  notifyOnUpload: boolean;
}

export interface RelayConfig {
  enabled: boolean;
  serverUrl: string; // e.g. wss://bridge.example.com or https://bridge.example.com
  relaySecret: string;
  deviceId: string;
  deviceName: string;
}

export interface PairedDevice {
  id: string;
  name: string;
  platform: string;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  readOnly?: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  deviceId?: string;
  action: string;
  detail: string;
  status: 'ok' | 'denied' | 'error';
}

export interface FileEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: string;
  extension: string;
  mimeType: string;
}

export interface SystemStats {
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpuUsagePercent: number;
  cpuModel: string;
  cpuCores: number;
  memoryTotalBytes: number;
  memoryUsedBytes: number;
  memoryPercent: number;
  disks: Array<{
    mount: string;
    totalBytes: number;
    freeBytes: number;
    usedPercent: number;
  }>;
  gpu?: {
    name: string;
    utilizationPercent?: number;
    memoryUsedMB?: number;
    memoryTotalMB?: number;
    temperatureC?: number;
  };
  antiSleepEnabled: boolean;
  relayConnected: boolean;
  lanUrls: string[];
  activeAgents: number;
}

export interface GitStatusInfo {
  isRepo: boolean;
  branch: string;
  ahead: number;
  behind: number;
  files: Array<{
    path: string;
    status: string;
    staged: boolean;
  }>;
}

export interface SystemDialogAction {
  label: string;
  clickName: string;
  primary?: boolean;
  danger?: boolean;
}

export interface SystemDialogInfo {
  id: string;
  hwnd: string;
  kind: 'uac' | 'security' | 'confirm' | 'dialog';
  appName: string;
  title: string;
  detail: string;
  canRemoteClick: boolean;
  actions: SystemDialogAction[];
  detectedAt: string;
}

// WebSocket Events (PC Agent <-> Mobile UI)
export type ServerWsEvent =
  | { type: 'hello'; deviceId: string; deviceName: string; version: string }
  | { type: 'chat_start'; channelId: string; messageId: string }
  | { type: 'chat_delta'; channelId: string; messageId: string; delta: string }
  | { type: 'chat_thinking_delta'; channelId: string; messageId: string; delta: string }
  | { type: 'tool_call_update'; channelId: string; messageId: string; toolCall: ToolCallRecord }
  | { type: 'approval_required'; channelId: string; messageId: string; toolCall: ToolCallRecord }
  | { type: 'chat_done'; channelId: string; messageId: string; message: ChatMessage }
  | { type: 'chat_error'; channelId: string; messageId: string; error: string }
  | { type: 'system_stats'; stats: SystemStats }
  | { type: 'system_dialogs'; dialogs: SystemDialogInfo[] }
  | { type: 'inbox_triggered'; ruleName: string; fileName: string; channelId?: string; output?: string }
  | { type: 'pong'; ts: number };

export type ClientWsEvent =
  | { type: 'ping'; ts: number }
  | { type: 'subscribe_stats'; enabled: boolean }
  | { type: 'approve_tool'; channelId: string; messageId: string; toolCallId: string; approved: boolean; note?: string }
  | { type: 'cancel_chat'; channelId: string };

// Relay Reverse Tunnel Multiplexing Protocol (PC Agent <-> Self-Hosted Relay)
export type RelayTunnelMessage =
  | {
      kind: 'http_req';
      reqId: string;
      method: string;
      path: string;
      headers: Record<string, string>;
      bodyBase64?: string;
    }
  | {
      kind: 'http_req_start';
      reqId: string;
      method: string;
      path: string;
      headers: Record<string, string>;
    }
  | {
      kind: 'http_req_chunk';
      reqId: string;
      chunkBase64: string;
    }
  | {
      kind: 'http_req_end';
      reqId: string;
    }
  | {
      kind: 'http_res_start';
      reqId: string;
      status: number;
      headers: Record<string, string>;
    }
  | {
      kind: 'http_res_chunk';
      reqId: string;
      chunkBase64: string;
    }
  | {
      kind: 'http_res_end';
      reqId: string;
    }
  | {
      kind: 'http_res_error';
      reqId: string;
      message: string;
    }
  | {
      kind: 'ws_open';
      wsId: string;
      path: string;
      headers: Record<string, string>;
    }
  | {
      kind: 'ws_opened';
      wsId: string;
    }
  | {
      kind: 'ws_frame';
      wsId: string;
      data: string;
      isBinary?: boolean;
    }
  | {
      kind: 'ws_close';
      wsId: string;
      code?: number;
      reason?: string;
    }
  | {
      kind: 'relay_ping';
      ts: number;
    }
  | {
      kind: 'relay_pong';
      ts: number;
    };

export interface WindowInfo {
  hwnd: string;
  title: string;
  processName: string;
  processPath?: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

// ==================== REMOTE DESKTOP (SCREEN ZOOM + VIRTUAL MOUSE & KEYBOARD) ====================

export interface RemoteMonitorInfo {
  index: number;
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  primary: boolean;
}

export interface RemoteDesktopState {
  monitors: RemoteMonitorInfo[];
  cursorXRatio: number;
  cursorYRatio: number;
}

export type RemoteMouseAction =
  | { kind: 'move_abs'; monitor?: number; xRatio: number; yRatio: number }
  | { kind: 'move_rel'; monitor?: number; dx: number; dy: number }
  | { kind: 'click'; monitor?: number; button: 'left' | 'right' | 'middle'; double?: boolean; xRatio?: number; yRatio?: number }
  | { kind: 'button_state'; monitor?: number; button: 'left' | 'right'; down: boolean; xRatio?: number; yRatio?: number }
  | { kind: 'wheel'; monitor?: number; deltaY: number; deltaX?: number };

export interface RemoteKeyAction {
  key?: string;
  modifiers?: Array<'ctrl' | 'alt' | 'shift' | 'win'>;
  text?: string;
  pressEnter?: boolean;
}

// ==================== PORTABLE APP ADAPTER SCRIPTS (UI AUTOMATION DRIVEN) ====================

export interface GenericUiaRules {
  defaultSidebarWidth?: number;
  taskItemControlTypes?: string[];
  ignoreSidebarNames?: string[];
  userTurnStartMarkers?: string[];
  userTurnEndButtons?: string[];
  assistantTurnStartMarkers?: string[];
  assistantTurnEndButtons?: string[];
  thinkingIndicators?: string[];
  approvalButtonKeywords?: string[];
  ignoreChatNames?: string[];
}

export interface UiaInspectNode {
  ct: string;
  nm: string;
  x: number;
  y: number;
  w: number;
  h: number;
  sel?: boolean;
}

export interface UiaInspectBundle {
  capturedAt: string;
  windowMatch: string;
  windowTitle: string;
  processName?: string;
  winW: number;
  winH: number;
  nodeCount: number;
  nodes: UiaInspectNode[];
}

export interface AppAdapterScript {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: 'ai' | 'app' | 'both';
  iconDataUrl?: string;
  driver: 'minimax_uia_v1' | 'antigravity_uia_v1' | 'muse_uia_v1' | 'generic_uia_v1';
  app: {
    processNames: string[];
    windowTitleMatch: string;
    /** Optional separate UIA DOM window title (e.g. WebView2 host 'Hatch' for UWP Muse) */
    uiaWindowMatch?: string;
    /** Optional Windows Store AppUserModelId for UWP launch */
    appUserModelId?: string;
    launchExeCandidates: string[];
    launchArgs?: string[];
  };
  selectors: {
    sidebarSeparator: string;
    expandSidebar: string;
    collapseSidebar: string;
    navItems: string[];
    envTabs: string[];
    inputBoxHints: string[];
    sendButtons: string[];
    attachButton: string;
    modelButtonHints: string[];
    permissionButtonHints: string[];
    terminalButton: string;
    workspaceButton: string;
  };
  /** Optional declarative parsing rules (powers generic_uia_v1 & custom theme/locale overrides without recompiling!) */
  rules?: GenericUiaRules;
  workspaceId?: string;
  uploadFolder?: string;
  builtIn?: boolean;
  updatedAt: string;
}

export type ChatBlockItem =
  | { kind: 'text'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'code'; text: string; lang?: string }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'thinking'; text: string; buttonName: string }
  | { kind: 'link'; text: string; url: string }
  | { kind: 'choices'; items: Array<{ label: string; clickName: string }> };

export interface AppScriptModalPrompt {
  kind: 'vip_required' | 'approval_request' | 'dialog';
  title: string;
  detail?: string;
  detailButtonName?: string;
  actions: Array<{
    label: string;
    clickName: string;
    primary?: boolean;
    danger?: boolean;
    closeModal?: boolean;
  }>;
}

export interface ScriptChatTurn {
  id: string;
  role: 'user' | 'assistant';
  timestamp?: string;
  duration?: string;
  speed?: string;
  blocks: ChatBlockItem[];
  actions: string[];
}

export interface AppScriptSnapshot {
  scriptId: string;
  appName: string;
  appRunning: boolean;
  windowTitle: string;
  pageType: 'home' | 'chat' | 'bunny' | 'apps' | 'plugins' | 'cron' | 'space' | 'sites' | 'remote' | 'unknown';
  pageTitle: string;
  capturedAt: string;
  sidebar: {
    expanded: boolean;
    envMode: '本地' | '云端';
    navItems: Array<{ label: string; active: boolean }>;
    projects: Array<{ name: string; path?: string; clickName: string }>;
    recentTasks: Array<{ title: string; clickName: string; active: boolean }>;
    userName?: string;
    creditsText?: string;
    unreadText?: string;
  };
  chat: {
    greeting?: string;
    isThinking?: boolean;
    statusText?: string;
    activePrompt?: AppScriptModalPrompt | null;
    messages: ScriptChatTurn[];
    progressSteps: Array<{ num: string; text: string }>;
    suggestions: string[];
    categories: string[];
    templates: Array<{ title: string; previewButton: string }>;
    composer: {
      placeholder: string;
      modelLabel: string;
      effortLabel?: string;
      modelButtonName: string;
      permissionLabel: string;
      permissionButtonName: string;
      permissionDisabled?: boolean;
      contextUsage: string;
      statsText: string;
      primaryAction: 'send' | 'continue' | 'stop';
      primaryButtonName: string;
      hasTerminal: boolean;
      hasWorkspace: boolean;
      hasFolderPicker: boolean;
    };
  };
  subpage?: {
    title: string;
    subtitle?: string;
    tabs: Array<{ label: string; selected?: boolean }>;
    categories: string[];
    toolbarButtons: string[];
    searchPlaceholder?: string;
    cards: Array<{ title: string; subtitle?: string; actionLabel?: string; clickName: string; actionIndex?: number }>;
    emptyText?: string;
  };
}

export interface AppScriptModelOption {
  name: string;
  clickName: string;
  badge?: string;
  requiresVip?: boolean;
  selected?: boolean;
  /** Per-model Level-2 thinking efforts or sub-options (e.g. Antigravity 低/中/高/极高) */
  efforts?: string[];
  currentEffort?: string;
  effortGroupLabel?: string;
}

export interface AppScriptModelConfig {
  currentModel: string;
  currentEffort: string;
  models: string[];
  modelOptions?: AppScriptModelOption[];
  efforts: Array<{ id: string; label: string }>;
}

export interface MuseComputerUseSettings {
  enabled: boolean;
  permissionMode: '每次询问' | '始终允许' | '始终拒绝' | string;
  options: string[];
}

// ==================== FAST PREDEFINED TASK FLOWS (DETERMINISTIC AGENT PLAYBOOKS) ====================

export interface TaskFlowParamDef {
  name: string;
  description: string;
  required?: boolean;
  defaultValue?: string;
}

export type TaskFlowStep =
  | {
      type: 'launch_app';
      label?: string;
      /** Adapted AppAdapterScript id (e.g. 'script-minimax-code') */
      scriptId?: string;
      /** Or executable / command / URL (e.g. 'notepad.exe' or 'https://example.com') */
      target?: string;
      args?: string[];
      waitWindowMatch?: string;
      timeoutMs?: number;
    }
  | {
      type: 'focus_window';
      label?: string;
      windowMatch: string;
      maximize?: boolean;
    }
  | {
      type: 'uia_click';
      label?: string;
      scriptId?: string;
      windowMatch?: string;
      name: string;
      controlType?: string;
      region?: 'sidebar' | 'main' | '';
      exact?: boolean;
      occurrence?: number;
      forceClick?: boolean;
      waitMs?: number;
    }
  | {
      type: 'uia_send';
      label?: string;
      scriptId?: string;
      windowMatch?: string;
      inputHints?: string[];
      sendButtons?: string[];
      text?: string;
      files?: string[];
      /** Wait until target AI/app finishes thinking and capture latest reply */
      waitForCompletion?: boolean;
      timeoutMs?: number;
    }
  | {
      type: 'wait_uia';
      label?: string;
      scriptId?: string;
      windowMatch?: string;
      containsName: string;
      controlType?: string;
      state?: 'appear' | 'disappear';
      timeoutMs?: number;
    }
  | {
      type: 'hotkey';
      label?: string;
      windowMatch?: string;
      key: string;
      modifiers?: Array<'ctrl' | 'alt' | 'shift' | 'win'>;
      waitMs?: number;
    }
  | {
      type: 'type_text';
      label?: string;
      windowMatch?: string;
      text: string;
      pressEnter?: boolean;
      waitMs?: number;
    }
  | {
      type: 'mouse';
      label?: string;
      action: RemoteMouseAction;
      waitMs?: number;
    }
  | {
      type: 'handle_dialog';
      label?: string;
      buttonKeywords?: string[];
      optional?: boolean;
    }
  | {
      type: 'extract_uia';
      label?: string;
      scriptId?: string;
      windowMatch?: string;
      maxNodes?: number;
    }
  | {
      type: 'sleep';
      label?: string;
      ms: number;
    };

export interface AppTaskFlow {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  params?: TaskFlowParamDef[];
  steps: TaskFlowStep[];
  builtIn?: boolean;
  updatedAt: string;
}

export interface TaskFlowStepResult {
  index: number;
  type: TaskFlowStep['type'];
  label: string;
  ok: boolean;
  durationMs: number;
  detail?: string;
  output?: unknown;
}

export interface TaskFlowRunResult {
  ok: boolean;
  flowId: string;
  flowName: string;
  totalDurationMs: number;
  steps: TaskFlowStepResult[];
  finalOutput?: unknown;
  error?: string;
}

export const MINIMAX_PRESETS = {
  chinaBaseUrl: 'https://api.minimaxi.com/v1',
  globalBaseUrl: 'https://api.minimax.io/v1',
  models: [
    'MiniMax-M4',
    'MiniMax-M4-Highspeed',
    'MiniMax-M3.1-Flash',
    'MiniMax-M3',
    'MiniMax-M2.5',
    'MiniMax-Text-01'
  ]
} as const;
