import {
  AppAdapterScript,
  AppScriptModelConfig,
  AppScriptSnapshot,
  AuditLogEntry,
  ChannelConfig,
  ChatAttachment,
  ChatMessage,
  ClientWsEvent,
  FileEntry,
  GitStatusInfo,
  InboxRule,
  MuseComputerUseSettings,
  ProviderPreset,
  QuickSkill,
  RelayConfig,
  RemoteDesktopState,
  RemoteKeyAction,
  RemoteMouseAction,
  ServerWsEvent,
  SystemDialogInfo,
  SystemStats,
  UiaInspectBundle,
  WebhookConfig,
  WindowInfo,
  WorkspaceConfig,
} from '@bridgedeck/shared';

export type RoutePreference = 'auto' | 'lan' | 'relay';

export interface SavedHostProfile {
  id: string;
  deviceId: string;
  name: string;
  lanUrl: string;
  relayUrl: string;
  token: string;
  routePref: RoutePreference;
  mac?: string;
  lastOnlineAt?: string;
}

export interface HostProbeStatus {
  online: boolean;
  route?: 'lan' | 'relay';
  latencyMs?: number;
}

export async function probeHostProfile(host: SavedHostProfile): Promise<HostProbeStatus> {
  const lan = normalizeBaseUrl(host.lanUrl);
  const relay = normalizeBaseUrl(host.relayUrl);

  const check = async (url: string, timeoutMs: number): Promise<number | null> => {
    if (!url) return null;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
    const start = performance.now();
    try {
      const res = await fetch(`${url}/api/health`, { signal: ctrl.signal });
      if (res.ok) return Math.round(performance.now() - start);
      return null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  };

  if (host.routePref !== 'relay' && lan) {
    const ms = await check(lan, 1500);
    if (ms !== null) return { online: true, route: 'lan', latencyMs: ms };
  }
  if (host.routePref !== 'lan' && relay) {
    const ms = await check(relay, 3200);
    if (ms !== null) return { online: true, route: 'relay', latencyMs: ms };
  }
  return { online: false };
}

export interface PublicConfigResponse {
  deviceId: string;
  deviceName: string;
  port: number;
  workspaces: WorkspaceConfig[];
  providers: Array<Omit<ProviderPreset, 'apiKey'> & { hasApiKey: boolean; apiKeyMasked: string }>;
  channels: ChannelConfig[];
  appScripts: AppAdapterScript[];
  skills: QuickSkill[];
  inboxRules: InboxRule[];
  webhook: WebhookConfig;
  relay: RelayConfig;
  pairedDevices: Array<{ id: string; name: string; platform: string; createdAt: string; lastSeenAt: string; readOnly?: boolean }>;
  wolTargets: Array<{ id: string; name: string; mac: string; broadcastIp?: string }>;
  relayConnected: boolean;
  relayError?: string;
  lanUrls: string[];
  relayPublicUrl: string;
}

const STORAGE_HOSTS = 'bridgedeck_hosts_v1';
const STORAGE_ACTIVE = 'bridgedeck_active_host_v1';

export function loadSavedHosts(): SavedHostProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_HOSTS);
    return raw ? (JSON.parse(raw) as SavedHostProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveHosts(hosts: SavedHostProfile[]): void {
  localStorage.setItem(STORAGE_HOSTS, JSON.stringify(hosts));
}

export function loadActiveHostId(): string | null {
  return localStorage.getItem(STORAGE_ACTIVE);
}

export function saveActiveHostId(id: string | null): void {
  if (id) localStorage.setItem(STORAGE_ACTIVE, id);
  else localStorage.removeItem(STORAGE_ACTIVE);
}

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return `http://${trimmed}`;
}

export class BridgeApiClient {
  private baseUrl = '';
  private token = '';
  private activeRoute: 'lan' | 'relay' | 'same-origin' = 'lan';
  private ws: WebSocket | null = null;
  private wsListeners = new Set<(evt: ServerWsEvent) => void>();
  private wsStatusListeners = new Set<(connected: boolean) => void>();
  private reconnectTimer: number | null = null;
  private closed = false;

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getToken(): string {
    return this.token;
  }

  getActiveRoute(): 'lan' | 'relay' | 'same-origin' {
    return this.activeRoute;
  }

  async resolveAndConnect(host: SavedHostProfile): Promise<{ baseUrl: string; route: 'lan' | 'relay' }> {
    const lan = normalizeBaseUrl(host.lanUrl);
    const relay = normalizeBaseUrl(host.relayUrl);

    const probe = async (url: string, timeoutMs: number): Promise<boolean> => {
      if (!url) return false;
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await fetch(`${url}/api/health`, { signal: ctrl.signal });
        return r.ok;
      } catch {
        return false;
      } finally {
        window.clearTimeout(timer);
      }
    };

    let chosenUrl = '';
    let route: 'lan' | 'relay' = 'lan';

    if (host.routePref === 'lan') {
      chosenUrl = lan || relay;
      route = lan ? 'lan' : 'relay';
    } else if (host.routePref === 'relay') {
      chosenUrl = relay || lan;
      route = relay ? 'relay' : 'lan';
    } else {
      // Auto: prefer LAN direct if reachable within 1800ms
      if (lan && (await probe(lan, 1800))) {
        chosenUrl = lan;
        route = 'lan';
      } else if (relay && (await probe(relay, 4500))) {
        chosenUrl = relay;
        route = 'relay';
      } else {
        chosenUrl = lan || relay;
        route = lan ? 'lan' : 'relay';
      }
    }

    this.baseUrl = chosenUrl;
    this.token = host.token;
    this.activeRoute = route;
    this.connectWs();
    return { baseUrl: chosenUrl, route };
  }

  setDirectConnection(baseUrl: string, token: string, route: 'lan' | 'relay' | 'same-origin' = 'lan'): void {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = token;
    this.activeRoute = route;
    this.connectWs();
  }

  disconnect(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  onWsEvent(cb: (evt: ServerWsEvent) => void): () => void {
    this.wsListeners.add(cb);
    return () => this.wsListeners.delete(cb);
  }

  onWsStatus(cb: (connected: boolean) => void): () => void {
    this.wsStatusListeners.add(cb);
    return () => this.wsStatusListeners.delete(cb);
  }

  sendWs(evt: ClientWsEvent): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(evt));
    }
  }

  private connectWs(): void {
    this.closed = false;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (!this.baseUrl || !this.token) return;

    const wsBase = this.baseUrl.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    const url = `${wsBase}/ws?token=${encodeURIComponent(this.token)}`;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        for (const cb of this.wsStatusListeners) cb(true);
      };
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as ServerWsEvent;
          for (const cb of this.wsListeners) cb(parsed);
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        for (const cb of this.wsStatusListeners) cb(false);
        if (!this.closed) {
          this.reconnectTimer = window.setTimeout(() => this.connectWs(), 3500);
        }
      };
      ws.onerror = () => {
        // onclose will trigger reconnect
      };
    } catch {
      for (const cb of this.wsStatusListeners) cb(false);
    }
  }

  buildAuthedUrl(apiPath: string): string {
    const sep = apiPath.includes('?') ? '&' : '?';
    return `${this.baseUrl}${apiPath}${sep}token=${encodeURIComponent(this.token)}`;
  }

  async request<T>(apiPath: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers || {});
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(`${this.baseUrl}${apiPath}`, { ...init, headers });
    if (!res.ok) {
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
    }
    return (await res.json()) as T;
  }

  static async pairWithServer(
    serverUrl: string,
    pairCode: string,
    deviceName: string,
    platform = 'android',
  ): Promise<{
    token: string;
    pc: { deviceId: string; deviceName: string; lanUrls: string[]; relayPublicUrl: string };
  }> {
    const base = normalizeBaseUrl(serverUrl);
    const res = await fetch(`${base}/api/public/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairCode: pairCode.trim(), deviceName, platform }),
    });
    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || '配对失败');
    }
    return data as {
      token: string;
      pc: { deviceId: string; deviceName: string; lanUrls: string[]; relayPublicUrl: string };
    };
  }

  // Config & System
  getConfig() {
    return this.request<PublicConfigResponse>('/api/config');
  }
  getAudit(limit = 80) {
    return this.request<{ logs: AuditLogEntry[] }>(`/api/audit?limit=${limit}`);
  }
  revokeDevice(id: string) {
    return this.request<{ ok: boolean }>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  updateProvider(id: string, patch: Partial<ProviderPreset>) {
    return this.request<{ ok: boolean }>(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }
  testProvider(id: string) {
    return this.request<{ ok: boolean; latencyMs: number; message: string }>(`/api/providers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    });
  }
  updateRelay(patch: Partial<RelayConfig>) {
    return this.request<{ relay: RelayConfig; relayConnected: boolean; relayPublicUrl: string }>('/api/relay', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }
  updateWebhook(patch: Partial<WebhookConfig>) {
    return this.request<WebhookConfig>('/api/webhook', { method: 'PUT', body: JSON.stringify(patch) });
  }
  testWebhook() {
    return this.request<{ ok: boolean }>('/api/webhook/test', { method: 'POST' });
  }

  // Files
  listFiles(workspaceId: string, relPath = '') {
    return this.request<{ currentPath: string; entries: FileEntry[] }>(
      `/api/files/list?workspaceId=${encodeURIComponent(workspaceId)}&path=${encodeURIComponent(relPath)}`,
    );
  }
  searchFiles(workspaceId: string, q: string) {
    return this.request<{ entries: FileEntry[] }>(
      `/api/files/search?workspaceId=${encodeURIComponent(workspaceId)}&q=${encodeURIComponent(q)}`,
    );
  }
  previewFile(workspaceId: string, relPath: string) {
    return this.request<{
      name: string;
      relativePath: string;
      size: number;
      mimeType: string;
      kind: 'text' | 'image' | 'pdf' | 'media' | 'binary';
      content?: string;
      truncated?: boolean;
    }>(`/api/files/preview?workspaceId=${encodeURIComponent(workspaceId)}&path=${encodeURIComponent(relPath)}`);
  }
  writeFile(workspaceId: string, relPath: string, content: string) {
    return this.request('/api/files/write', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, path: relPath, content }),
    });
  }
  mkdir(workspaceId: string, relPath: string) {
    return this.request('/api/files/mkdir', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, path: relPath }),
    });
  }
  renameFile(workspaceId: string, from: string, to: string) {
    return this.request('/api/files/rename', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, from, to }),
    });
  }
  deleteFile(workspaceId: string, relPath: string, permanent = false) {
    return this.request<{ deleted: string; recycled: boolean }>('/api/files/delete', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, path: relPath, permanent }),
    });
  }

  async uploadFileSmart(
    workspaceId: string,
    folderRelativePath: string,
    file: File,
    onProgress?: (pct: number) => void,
  ): Promise<{ workspaceId: string; relativePath: string; absolutePath: string; fileName: string; size: number; mimeType: string }> {
    const CHUNK_SIZE = 2 * 1024 * 1024; // 2MB chunks
    if (file.size <= 3 * 1024 * 1024) {
      onProgress?.(20);
      const buf = await file.arrayBuffer();
      const res = await fetch(
        `${this.baseUrl}/api/files/upload/raw?workspaceId=${encodeURIComponent(workspaceId)}&folder=${encodeURIComponent(folderRelativePath)}&fileName=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.token}`,
            'Content-Type': 'application/octet-stream',
          },
          body: buf,
        },
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({ error: '上传失败' }));
        throw new Error((d as { error?: string }).error || '上传失败');
      }
      onProgress?.(100);
      return (await res.json()) as {
        workspaceId: string;
        relativePath: string;
        absolutePath: string;
        fileName: string;
        size: number;
        mimeType: string;
      };
    }

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const { uploadId } = await this.request<{ uploadId: string }>('/api/files/upload/init', {
      method: 'POST',
      body: JSON.stringify({
        workspaceId,
        folderRelativePath,
        fileName: file.name,
        totalSize: file.size,
        totalChunks,
      }),
    });

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunkBuf = await file.slice(start, end).arrayBuffer();
      const res = await fetch(`${this.baseUrl}/api/files/upload/chunk/${encodeURIComponent(uploadId)}/${i}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/octet-stream',
        },
        body: chunkBuf,
      });
      if (!res.ok) throw new Error(`分片 ${i + 1}/${totalChunks} 上传失败`);
      onProgress?.(Math.round(((i + 1) / totalChunks) * 95));
    }

    const done = await this.request<{
      workspaceId: string;
      relativePath: string;
      absolutePath: string;
      fileName: string;
      size: number;
      mimeType: string;
    }>(`/api/files/upload/complete/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    onProgress?.(100);
    return done;
  }

  // Windows & Remote Desktop Control
  listWindows() {
    return this.request<{ windows: WindowInfo[] }>('/api/windows');
  }
  getRemoteDesktopState(monitor = 0) {
    return this.request<RemoteDesktopState>(`/api/remote-desktop/state?monitor=${monitor}`);
  }
  sendRemoteMouse(action: RemoteMouseAction) {
    return this.request<{ ok: boolean; cursorXRatio: number; cursorYRatio: number }>('/api/remote-desktop/mouse', {
      method: 'POST',
      body: JSON.stringify(action),
    });
  }
  sendRemoteKey(action: RemoteKeyAction) {
    return this.request<{ ok: boolean }>('/api/remote-desktop/key', {
      method: 'POST',
      body: JSON.stringify(action),
    });
  }

  // Portable App Adapter Scripts (MiniMax Code & Cross-PC UIA Scripts)
  getAppScripts() {
    return this.request<{ scripts: AppAdapterScript[] }>('/api/app-scripts');
  }
  importAppScript(script: Partial<AppAdapterScript>) {
    return this.request<AppAdapterScript>('/api/app-scripts/import', {
      method: 'POST',
      body: JSON.stringify(script),
    });
  }
  inspectWindowUia(match: string) {
    return this.request<UiaInspectBundle>(`/api/app-scripts/inspect-uia?match=${encodeURIComponent(match)}`);
  }
  launchAppScript(scriptId: string) {
    return this.request<{ launched: boolean; running: boolean }>(`/api/app-scripts/${encodeURIComponent(scriptId)}/launch`, {
      method: 'POST',
    });
  }
  getAppScriptSnapshot(scriptId: string, ensureSidebar = false) {
    return this.request<AppScriptSnapshot>(
      `/api/app-scripts/${encodeURIComponent(scriptId)}/snapshot?sidebar=${ensureSidebar ? '1' : '0'}`,
    );
  }
  clickAppScriptControl(
    scriptId: string,
    payload: {
      name: string;
      exact?: boolean;
      region?: string;
      occ?: number;
      ct?: string;
      waitMs?: number;
      maxH?: number;
      forceClick?: boolean;
    },
  ) {
    return this.request<AppScriptSnapshot>(`/api/app-scripts/${encodeURIComponent(scriptId)}/click`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  sendAppScriptMessage(
    scriptId: string,
    payload: {
      text?: string;
      file?: { workspaceId: string; relativePath: string };
      files?: Array<{ workspaceId: string; relativePath: string }>;
    },
  ) {
    return this.request<AppScriptSnapshot>(`/api/app-scripts/${encodeURIComponent(scriptId)}/send`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  getAppScriptModelConfig(scriptId: string) {
    return this.request<AppScriptModelConfig>(`/api/app-scripts/${encodeURIComponent(scriptId)}/model-config`);
  }
  setAppScriptModelConfig(scriptId: string, payload: { model?: string; effort?: string }) {
    return this.request<AppScriptSnapshot>(`/api/app-scripts/${encodeURIComponent(scriptId)}/model-config`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  getAppScriptPopupOptions(scriptId: string, trigger: string) {
    return this.request<{ options: string[] }>(`/api/app-scripts/${encodeURIComponent(scriptId)}/popup-options`, {
      method: 'POST',
      body: JSON.stringify({ trigger }),
    });
  }
  selectAppScriptPopupOption(scriptId: string, trigger: string, option: string) {
    return this.request<AppScriptSnapshot>(`/api/app-scripts/${encodeURIComponent(scriptId)}/popup-select`, {
      method: 'POST',
      body: JSON.stringify({ trigger, option }),
    });
  }
  scrollAppScript(scriptId: string, delta: number) {
    return this.request<AppScriptSnapshot>(`/api/app-scripts/${encodeURIComponent(scriptId)}/scroll`, {
      method: 'POST',
      body: JSON.stringify({ delta }),
    });
  }
  getMuseSettings(scriptId: string) {
    return this.request<MuseComputerUseSettings>(`/api/app-scripts/${encodeURIComponent(scriptId)}/muse-settings`);
  }
  setMuseSettings(scriptId: string, payload: { enabled?: boolean; permissionMode?: string }) {
    return this.request<{ settings: MuseComputerUseSettings; snapshot: AppScriptSnapshot }>(
      `/api/app-scripts/${encodeURIComponent(scriptId)}/muse-settings`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  // AI Channels
  createChannel(body: Partial<ChannelConfig>) {
    return this.request<ChannelConfig>('/api/channels', { method: 'POST', body: JSON.stringify(body) });
  }
  updateChannel(id: string, patch: Partial<ChannelConfig>) {
    return this.request<ChannelConfig>(`/api/channels/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(patch) });
  }
  deleteChannel(id: string) {
    return this.request<{ ok: boolean }>(`/api/channels/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  getMessages(channelId: string) {
    return this.request<{ messages: ChatMessage[] }>(`/api/channels/${encodeURIComponent(channelId)}/messages`);
  }
  clearMessages(channelId: string) {
    return this.request<{ ok: boolean }>(`/api/channels/${encodeURIComponent(channelId)}/messages`, { method: 'DELETE' });
  }
  sendChat(channelId: string, text: string, attachments: ChatAttachment[] = []) {
    return this.request<{ message: ChatMessage }>(`/api/channels/${encodeURIComponent(channelId)}/send`, {
      method: 'POST',
      body: JSON.stringify({ text, attachments }),
    });
  }
  cancelChat(channelId: string) {
    return this.request<{ ok: boolean }>(`/api/channels/${encodeURIComponent(channelId)}/cancel`, { method: 'POST' });
  }
  approveTool(toolCallId: string, approved: boolean, note?: string) {
    return this.request<{ ok: boolean }>(`/api/approvals/${encodeURIComponent(toolCallId)}`, {
      method: 'POST',
      body: JSON.stringify({ approved, note }),
    });
  }
  detectAgents() {
    return this.request<{ agy: boolean; codex: boolean; claude: boolean; git: boolean; python: boolean }>('/api/agents/detect');
  }

  // Extensions
  getSystemDialogs() {
    return this.request<{ dialogs: SystemDialogInfo[] }>('/api/system/dialogs');
  }
  clickSystemDialog(hwnd: string, buttonName: string) {
    return this.request<{ ok: boolean; error?: string; dialogs: SystemDialogInfo[] }>('/api/system/dialogs/click', {
      method: 'POST',
      body: JSON.stringify({ hwnd, buttonName }),
    });
  }
  getStats() {
    return this.request<SystemStats>('/api/system/stats');
  }
  setAntiSleep(enabled: boolean) {
    return this.request<{ antiSleepEnabled: boolean }>('/api/system/anti-sleep', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  }
  lockScreen() {
    return this.request<{ ok: boolean }>('/api/system/lock', { method: 'POST' });
  }
  sendWol(mac: string, broadcastIp?: string) {
    return this.request<{ ok: boolean }>('/api/system/wol', { method: 'POST', body: JSON.stringify({ mac, broadcastIp }) });
  }
  readClipboard() {
    return this.request<{ text: string }>('/api/clipboard');
  }
  writeClipboard(text: string) {
    return this.request<{ ok: boolean }>('/api/clipboard', { method: 'POST', body: JSON.stringify({ text }) });
  }
  saveScreenshotToWorkspace(workspaceId: string) {
    return this.request<{ workspaceId: string; relativePath: string; fileName: string; size: number; mimeType: string }>(
      `/api/screenshot?save=1&workspaceId=${encodeURIComponent(workspaceId)}`,
    );
  }
  getGitStatus(workspaceId: string) {
    return this.request<GitStatusInfo>(`/api/git/status?workspaceId=${encodeURIComponent(workspaceId)}`);
  }
  getGitDiff(workspaceId: string, file?: string) {
    return this.request<{ diff: string }>(
      `/api/git/diff?workspaceId=${encodeURIComponent(workspaceId)}${file ? `&file=${encodeURIComponent(file)}` : ''}`,
    );
  }
  gitCommit(workspaceId: string, message: string) {
    return this.request<{ ok: boolean; output: string }>('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, message }),
    });
  }
  gitRevert(workspaceId: string, filePath: string) {
    return this.request<{ ok: boolean; output: string }>('/api/git/revert', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, filePath }),
    });
  }
  runSkill(skillId: string) {
    return this.request<{ ok: boolean; type: string; channelId?: string; output?: string }>(
      `/api/skills/${encodeURIComponent(skillId)}/run`,
      { method: 'POST' },
    );
  }
  saveSkill(skill: Partial<QuickSkill>) {
    return this.request<QuickSkill>('/api/skills', { method: 'POST', body: JSON.stringify(skill) });
  }
  deleteSkill(id: string) {
    return this.request<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  saveInboxRule(rule: Partial<InboxRule>) {
    return this.request<InboxRule>('/api/inbox-rules', { method: 'POST', body: JSON.stringify(rule) });
  }
  deleteInboxRule(id: string) {
    return this.request<{ ok: boolean }>(`/api/inbox-rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}

export const api = new BridgeApiClient();
