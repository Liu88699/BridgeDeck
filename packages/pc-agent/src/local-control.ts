import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AppAdapterScript,
  AppScriptModelConfig,
  AppScriptSnapshot,
  AppTaskFlow,
  RemoteKeyAction,
  RemoteMouseAction,
  SystemDialogInfo,
  TaskFlowRunResult,
  UiaInspectBundle,
  WindowInfo,
} from '@bridgedeck/shared';
import { ConfigStore, getDataDir } from './config.js';
import { AppScriptRunner, createBuiltinMiniMaxScript } from './extensions/app-script-runner.js';
import { RemoteDesktopExtension } from './extensions/remote-desktop.js';
import { TaskFlowEngine } from './extensions/task-flow-engine.js';
import { VisualBridgeExtension } from './extensions/visual-bridge.js';

/**
 * Dual-Mode Local Execution Client used by both `bridgedeck` CLI and `bridgedeck-mcp` MCP Server:
 * - Fast Warm Daemon Path: If BridgeDeck Desktop / PC Agent is running on 127.0.0.1:<port>, routes over local HTTP
 *   authenticated via ~/.bridgedeck/config.json `adminSecret` (<5ms IPC, live phone & audit sync).
 * - Zero-Dependency Headless Fallback: If the GUI/daemon is not running, executes directly in-process via
 *   AppScriptRunner, TaskFlowEngine, and RemoteDesktopExtension so AI Agents never fail when GUI is closed.
 */
export class BridgeLocalController {
  private readonly store: ConfigStore;
  private readonly dataDir: string;
  private runner: AppScriptRunner | null = null;
  private remote: RemoteDesktopExtension | null = null;
  private visual: VisualBridgeExtension | null = null;
  private flowEngine: TaskFlowEngine | null = null;

  constructor(dataDir = getDataDir()) {
    this.dataDir = dataDir;
    this.store = new ConfigStore(dataDir);
  }

  private getLocalApiInfo(): { baseUrl: string; adminSecret: string; port: number } {
    const cfgPath = path.join(this.dataDir, 'config.json');
    const rtPath = path.join(this.dataDir, 'runtime.json');
    let port = Number(process.env.BRIDGEDECK_PORT || this.store.get().port || 19680);
    let adminSecret = this.store.get().adminSecret;
    if (fs.existsSync(cfgPath)) {
      try {
        const fresh = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (fresh.port) port = Number(fresh.port);
        if (fresh.adminSecret) adminSecret = String(fresh.adminSecret);
      } catch {
        // ignore
      }
    }
    if (fs.existsSync(rtPath)) {
      try {
        const rt = JSON.parse(fs.readFileSync(rtPath, 'utf8'));
        if (rt.port) port = Number(rt.port);
      } catch {
        // ignore
      }
    }
    return {
      port,
      adminSecret,
      baseUrl: `http://127.0.0.1:${port}`,
    };
  }

  async isDaemonRunning(): Promise<boolean> {
    const { baseUrl } = this.getLocalApiInfo();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 420);
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: ctrl.signal });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async daemonJson<T>(apiPath: string, init: RequestInit = {}, timeoutMs = 120000): Promise<T> {
    const { baseUrl, adminSecret } = this.getLocalApiInfo();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers = new Headers(init.headers || {});
      headers.set('x-bridgedeck-admin', adminSecret);
      if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(`${baseUrl}${apiPath}`, { ...init, headers, signal: ctrl.signal });
      if (!res.ok) {
        const errObj = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error((errObj as { error?: string }).error || `HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private getRunner(): AppScriptRunner {
    if (!this.runner) this.runner = new AppScriptRunner(this.dataDir);
    return this.runner;
  }

  private getRemote(): RemoteDesktopExtension {
    if (!this.remote) this.remote = new RemoteDesktopExtension(this.dataDir);
    return this.remote;
  }

  private getVisual(): VisualBridgeExtension {
    if (!this.visual) this.visual = new VisualBridgeExtension(this.dataDir);
    return this.visual;
  }

  private getFlowEngine(): TaskFlowEngine {
    if (!this.flowEngine) {
      this.flowEngine = new TaskFlowEngine(this.getRunner(), this.getRemote(), () => this.store.get().appScripts || []);
    }
    return this.flowEngine;
  }

  async getStatus() {
    const daemonRunning = await this.isDaemonRunning();
    const windows = await this.listWindows();
    const scripts = await this.listScripts();
    const flows = await this.listFlows();
    const { port } = this.getLocalApiInfo();
    return {
      daemonRunning,
      executionMode: daemonRunning ? 'warm-daemon' : 'direct-headless',
      port,
      deviceName: this.store.get().deviceName,
      windowsCount: windows.length,
      scripts: scripts.map((s) => ({ id: s.id, name: s.name, driver: s.driver, windowTitleMatch: s.app.windowTitleMatch })),
      flows: flows.map((f) => ({ id: f.id, name: f.name, description: f.description, params: f.params || [], stepCount: f.steps.length })),
    };
  }

  async listWindows(): Promise<WindowInfo[]> {
    if (await this.isDaemonRunning()) {
      const r = await this.daemonJson<{ windows: WindowInfo[] }>('/api/windows');
      return r.windows || [];
    }
    return this.getVisual().listWindows();
  }

  async listScripts(): Promise<AppAdapterScript[]> {
    if (await this.isDaemonRunning()) {
      const r = await this.daemonJson<{ scripts: AppAdapterScript[] }>('/api/app-scripts');
      return r.scripts || [];
    }
    return this.store.get().appScripts || [];
  }

  async importScript(script: Partial<AppAdapterScript>): Promise<AppAdapterScript> {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<AppAdapterScript>('/api/app-scripts/import', {
        method: 'POST',
        body: JSON.stringify(script),
      });
    }
    if (!script.name || !script.app?.windowTitleMatch || !script.selectors) {
      throw new Error('无效的适配脚本格式：缺少 name / app.windowTitleMatch / selectors');
    }
    const primaryWs = this.store.get().workspaces[0]?.id || '';
    const imported: AppAdapterScript = {
      ...createBuiltinMiniMaxScript(primaryWs),
      ...script,
      id: script.id || `script-${crypto.randomBytes(4).toString('hex')}`,
      workspaceId: primaryWs,
      builtIn: false,
      updatedAt: new Date().toISOString(),
    };
    this.store.update((c) => {
      const idx = c.appScripts.findIndex((s) => s.id === imported.id);
      if (idx >= 0) c.appScripts[idx] = imported;
      else c.appScripts.push(imported);
    });
    return imported;
  }

  private async mustGetScript(scriptId: string): Promise<AppAdapterScript> {
    const list = await this.listScripts();
    const found = list.find((s) => s.id === scriptId || s.name.toLowerCase() === scriptId.toLowerCase());
    if (!found) throw new Error(`未找到应用适配脚本: ${scriptId}`);
    return found;
  }

  async appLaunch(scriptId: string): Promise<{ launched: boolean; running: boolean; exePath?: string }> {
    const sc = await this.mustGetScript(scriptId);
    if (await this.isDaemonRunning()) {
      return this.daemonJson(`/api/app-scripts/${encodeURIComponent(sc.id)}/launch`, { method: 'POST' });
    }
    return this.getRunner().ensureAppRunning(sc);
  }

  async appSnapshot(scriptId: string, ensureSidebar = false): Promise<AppScriptSnapshot> {
    const sc = await this.mustGetScript(scriptId);
    if (await this.isDaemonRunning()) {
      return this.daemonJson(`/api/app-scripts/${encodeURIComponent(sc.id)}/snapshot?sidebar=${ensureSidebar ? '1' : '0'}`);
    }
    return this.getRunner().getSnapshot(sc, ensureSidebar);
  }

  async appClick(
    scriptId: string,
    params: { name: string; exact?: boolean; region?: string; occ?: number; ct?: string; waitMs?: number; forceClick?: boolean },
  ): Promise<AppScriptSnapshot> {
    const sc = await this.mustGetScript(scriptId);
    if (await this.isDaemonRunning()) {
      return this.daemonJson(`/api/app-scripts/${encodeURIComponent(sc.id)}/click`, {
        method: 'POST',
        body: JSON.stringify(params),
      });
    }
    return this.getRunner().clickControl(sc, params);
  }

  async appSend(
    scriptId: string,
    params: { text?: string; absFiles?: string[]; waitForCompletion?: boolean; timeoutMs?: number },
  ): Promise<{ snapshot: AppScriptSnapshot; assistantReply: string; completed: boolean }> {
    const sc = await this.mustGetScript(scriptId);
    const absFiles = (params.absFiles || []).map((f) => path.resolve(f)).filter((f) => fs.existsSync(f));
    if (await this.isDaemonRunning()) {
      return this.daemonJson(
        `/api/app-scripts/${encodeURIComponent(sc.id)}/send-and-wait`,
        {
          method: 'POST',
          body: JSON.stringify({
            text: params.text || '',
            absFiles,
            waitForCompletion: params.waitForCompletion !== false,
            timeoutMs: params.timeoutMs,
          }),
        },
        Math.max(30000, (params.timeoutMs || 90000) + 10000),
      );
    }
    return this.getRunner().sendAndWaitForReply(sc, params.text || '', absFiles, {
      waitForCompletion: params.waitForCompletion !== false,
      timeoutMs: params.timeoutMs,
    });
  }

  async appModelGet(scriptId: string): Promise<AppScriptModelConfig> {
    const sc = await this.mustGetScript(scriptId);
    if (await this.isDaemonRunning()) {
      return this.daemonJson(`/api/app-scripts/${encodeURIComponent(sc.id)}/model-config`);
    }
    return this.getRunner().getModelConfig(sc);
  }

  async appModelSet(scriptId: string, params: { model?: string; effort?: string }): Promise<AppScriptSnapshot> {
    const sc = await this.mustGetScript(scriptId);
    if (await this.isDaemonRunning()) {
      return this.daemonJson(`/api/app-scripts/${encodeURIComponent(sc.id)}/model-config`, {
        method: 'POST',
        body: JSON.stringify(params),
      });
    }
    return this.getRunner().setModelConfig(sc, params);
  }

  async inspectUia(windowMatch: string): Promise<UiaInspectBundle> {
    if (await this.isDaemonRunning()) {
      return this.daemonJson(`/api/app-scripts/inspect-uia?match=${encodeURIComponent(windowMatch)}`);
    }
    return this.getRunner().inspectWindowUia(windowMatch);
  }

  async uiaFocus(windowMatch: string, maximize = false) {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<{ ok: boolean; running: boolean; title?: string }>('/api/uia/focus', {
        method: 'POST',
        body: JSON.stringify({ windowMatch, maximize }),
      });
    }
    return this.getRunner().focusWindow(windowMatch, maximize);
  }

  async uiaClick(
    windowMatch: string,
    params: { name: string; exact?: boolean; region?: string; occ?: number; ct?: string; waitMs?: number; forceClick?: boolean },
  ) {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<{ ok: boolean; running: boolean; error?: string; title?: string; nodeCount: number }>('/api/uia/click', {
        method: 'POST',
        body: JSON.stringify({ windowMatch, ...params }),
      });
    }
    return this.getRunner().clickRawWindowControl(windowMatch, params);
  }

  async uiaSend(
    windowMatch: string,
    params: { text?: string; files?: string[]; inputHints?: string[]; sendButtons?: string[] },
  ) {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<{ ok: boolean; running: boolean; title?: string }>('/api/uia/send', {
        method: 'POST',
        body: JSON.stringify({ windowMatch, ...params }),
      });
    }
    return this.getRunner().sendRawWindowInput(windowMatch, params);
  }

  async listFlows(): Promise<AppTaskFlow[]> {
    if (await this.isDaemonRunning()) {
      const r = await this.daemonJson<{ flows: AppTaskFlow[] }>('/api/task-flows');
      return r.flows || [];
    }
    return this.store.get().taskFlows || [];
  }

  async saveFlow(flow: Partial<AppTaskFlow>): Promise<AppTaskFlow> {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<AppTaskFlow>('/api/task-flows', {
        method: 'POST',
        body: JSON.stringify(flow),
      });
    }
    if (!flow.name || !Array.isArray(flow.steps)) {
      throw new Error('无效的任务动作流格式：缺少 name 或 steps');
    }
    const saved: AppTaskFlow = {
      id: flow.id || `flow-${crypto.randomBytes(4).toString('hex')}`,
      name: flow.name.trim(),
      version: flow.version || '1.0.0',
      description: flow.description || '',
      author: flow.author || 'Local Agent',
      tags: flow.tags || [],
      params: flow.params || [],
      steps: flow.steps,
      builtIn: false,
      updatedAt: new Date().toISOString(),
    };
    this.store.update((c) => {
      if (!c.taskFlows) c.taskFlows = [];
      const idx = c.taskFlows.findIndex((f) => f.id === saved.id);
      if (idx >= 0) c.taskFlows[idx] = saved;
      else c.taskFlows.push(saved);
    });
    return saved;
  }

  async runFlow(flowId: string, params: Record<string, string> = {}): Promise<TaskFlowRunResult> {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<TaskFlowRunResult>(
        `/api/task-flows/${encodeURIComponent(flowId)}/run`,
        {
          method: 'POST',
          body: JSON.stringify({ params }),
        },
        180000,
      );
    }
    const flows = await this.listFlows();
    const flow = flows.find((f) => f.id === flowId || f.name === flowId);
    if (!flow) throw new Error(`未找到预定任务动作流: ${flowId}`);
    return this.getFlowEngine().runFlow(flow, params);
  }

  async runAdhocFlow(flow: AppTaskFlow, params: Record<string, string> = {}): Promise<TaskFlowRunResult> {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<TaskFlowRunResult>(
        '/api/task-flows/run-adhoc',
        {
          method: 'POST',
          body: JSON.stringify({ flow, params }),
        },
        180000,
      );
    }
    return this.getFlowEngine().runFlow(flow, params);
  }

  async scanDialogs(): Promise<SystemDialogInfo[]> {
    if (await this.isDaemonRunning()) {
      const r = await this.daemonJson<{ dialogs: SystemDialogInfo[] }>('/api/system/dialogs');
      return r.dialogs || [];
    }
    return this.getRunner().scanSystemDialogs();
  }

  async clickDialog(hwnd: string, buttonName: string) {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<{ ok: boolean; error?: string; dialogs: SystemDialogInfo[] }>('/api/system/dialogs/click', {
        method: 'POST',
        body: JSON.stringify({ hwnd, buttonName }),
      });
    }
    return this.getRunner().clickSystemDialog(hwnd, buttonName);
  }

  async desktopMouse(action: RemoteMouseAction) {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<{ ok: boolean; cursorXRatio: number; cursorYRatio: number }>('/api/remote-desktop/mouse', {
        method: 'POST',
        body: JSON.stringify(action),
      });
    }
    return { ok: true, ...(await this.getRemote().sendMouse(action)) };
  }

  async desktopKey(action: RemoteKeyAction) {
    if (await this.isDaemonRunning()) {
      return this.daemonJson<{ ok: boolean }>('/api/remote-desktop/key', {
        method: 'POST',
        body: JSON.stringify(action),
      });
    }
    return this.getRemote().sendKey(action);
  }

  async desktopScreenshot(options: { monitor?: number; quality?: number; maxWidth?: number; drawCursor?: boolean } = {}) {
    if (await this.isDaemonRunning()) {
      const { baseUrl, adminSecret } = this.getLocalApiInfo();
      const q = new URLSearchParams({
        monitor: String(options.monitor ?? 0),
        q: String(options.quality ?? 72),
        maxWidth: String(options.maxWidth ?? 1600),
        cursor: options.drawCursor === false ? '0' : '1',
      });
      const res = await fetch(`${baseUrl}/api/remote-desktop/frame?${q.toString()}`, {
        headers: { 'x-bridgedeck-admin': adminSecret },
      });
      if (!res.ok) throw new Error(`截屏请求失败 (${res.status})`);
      const buffer = Buffer.from(await res.arrayBuffer());
      return {
        buffer,
        width: Number(res.headers.get('X-Screen-W')) || 1920,
        height: Number(res.headers.get('X-Screen-H')) || 1080,
        cursorXRatio: Number(res.headers.get('X-Cursor-X')) || 0.5,
        cursorYRatio: Number(res.headers.get('X-Cursor-Y')) || 0.5,
      };
    }
    return this.getRemote().captureFrame(options);
  }

  close(): void {
    this.remote?.cleanup();
  }
}
