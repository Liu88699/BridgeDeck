import {
  ChannelConfig,
  ChatAttachment,
  ChatMessage,
  ProviderPreset,
  ToolCallRecord,
  WorkspaceConfig,
} from '@bridgedeck/shared';

export interface ApprovalDecision {
  approved: boolean;
  note?: string;
}

export interface AgentRunCallbacks {
  onDelta: (delta: string) => void;
  onThinkingDelta: (delta: string) => void;
  onToolCallUpdate: (toolCall: ToolCallRecord) => void;
  requestApproval: (toolCall: ToolCallRecord) => Promise<ApprovalDecision>;
}

export interface AgentRunContext {
  channel: ChannelConfig;
  provider: ProviderPreset | undefined;
  workspace: WorkspaceConfig;
  history: ChatMessage[];
  userText: string;
  attachments: ChatAttachment[];
  signal: AbortSignal;
  callbacks: AgentRunCallbacks;
}
