import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import QRCode from 'qrcode';
import { WebSocketServer, WebSocket } from 'ws';
import { fileURLToPath } from 'node:url';
import {
  AppAdapterScript,
  AppTaskFlow,
  ChannelConfig,
  ChatAttachment,
  ClientWsEvent,
  InboxRule,
  MINIMAX_PRESETS,
  ProviderPreset,
  QuickSkill,
  RemoteKeyAction,
  RemoteMouseAction,
  ServerWsEvent,
  WorkspaceConfig,
} from '@bridgedeck/shared';
import { ConfigStore } from './config.js';
import { AuthManager } from './auth.js';
import { FileService } from './files.js';
import { SystemExtension } from './extensions/system.js';
import { ClipboardExtension } from './extensions/clipboard.js';
import { ScreenshotExtension } from './extensions/screenshot.js';
import { GitExtension } from './extensions/git.js';
import { WebhookExtension } from './extensions/webhook.js';
import { InboxEngine } from './extensions/inbox.js';
import { VisualBridgeExtension } from './extensions/visual-bridge.js';
import { RemoteDesktopExtension } from './extensions/remote-desktop.js';
import { AppScriptRunner, createBuiltinMiniMaxScript } from './extensions/app-script-runner.js';
import { TaskFlowEngine } from './extensions/task-flow-engine.js';
import {
  ensureAgentBinShims,
  getAgentIntegrationInfo,
  installAgentBinToUserPath,
} from './extensions/agent-bin.js';
import { AgentManager } from './agent/manager.js';
import { RelayTunnelClient } from './relay-client.js';

const execAsync = promisify(exec);

export interface BridgeDeckServerOptions {
  port?: number;
  dataDir?: string;
  mobileDistDir?: string;
  desktopRendererDir?: string;
  bundledAgentBinDir?: string;
  electronExePath?: string;
}

export interface BridgeDeckRuntime {
  port: number;
  adminSecret: string;
  store: ConfigStore;
  auth: AuthManager;
  relay: RelayTunnelClient;
  getPairingBundle: () => Promise<{
    pairCode: string;
    expiresAt: number;
    deviceId: string;
    deviceName: string;
    lanUrls: string[];
    relayPublicUrl: string;
    qrPayload: string;
    qrDataUrl: string;
  }>;
  close: () => Promise<void>;
}

export async function startBridgeDeckServer(options: BridgeDeckServerOptions = {}): Promise<BridgeDeckRuntime> {
  const store = new ConfigStore(options.dataDir);
  const cfg = store.get();
  const port = options.port ?? cfg.port ?? 19680;

  const auth = new AuthManager(store);
  const files = new FileService(store);
  const system = new SystemExtension();
  const clipboard = new ClipboardExtension();
  const screenshot = new ScreenshotExtension();
  const git = new GitExtension();
  const webhook = new WebhookExtension(store);
  const inbox = new InboxEngine(store, files);
  const visual = new VisualBridgeExtension(store.getDataDir());
  const remoteDesktop = new RemoteDesktopExtension(store.getDataDir());
  const scriptRunner = new AppScriptRunner(store.getDataDir());
  const taskFlowEngine = new TaskFlowEngine(scriptRunner, remoteDesktop, () => store.get().appScripts || []);

  const currentModuleDir = (() => {
    try {
      return path.dirname(fileURLToPath(import.meta.url));
    } catch {
      return process.cwd();
    }
  })();
  ensureAgentBinShims(store.getDataDir(), {
    bundledBinDir: options.bundledAgentBinDir,
    distDir: currentModuleDir,
    electronExePath: options.electronExePath,
  });

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  const wsClients = new Set<{ ws: WebSocket; subscribeStats: boolean }>();
  const broadcast = (evt: ServerWsEvent) => {
    const payload = JSON.stringify(evt);
    for (const c of wsClients) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(payload);
      }
    }
  };

  const agents = new AgentManager(store, files, screenshot, webhook, broadcast);

  const relay = new RelayTunnelClient(port, store.get().relay, (connected, err) => {
    store.appendAudit({
      action: 'relay.status',
      detail: connected ? `已连接自建远程中继服务器：${store.get().relay.serverUrl}` : `中继连接断开${err ? `: ${err}` : ''}`,
      status: connected ? 'ok' : 'error',
    });
  });

  const getRelayPublicBase = (): string => {
    const r = store.get().relay;
    if (!r.enabled || !r.serverUrl.trim()) return '';
    let base = r.serverUrl.trim().replace(/\/+$/, '');
    if (base.startsWith('wss://')) base = `https://${base.slice(6)}`;
    else if (base.startsWith('ws://')) base = `http://${base.slice(5)}`;
    else if (!base.startsWith('http://') && !base.startsWith('https://')) base = `https://${base}`;
    return `${base}/d/${encodeURIComponent(store.get().deviceId)}`;
  };

  const getPairingBundle = async () => {
    const pair = auth.getPairingCode();
    const cur = store.get();
    const lanUrls = system.getLanUrls(port);
    const relayPublicUrl = getRelayPublicBase();
    const qrObj = {
      type: 'bridgedeck-pair',
      v: 1,
      deviceId: cur.deviceId,
      deviceName: cur.deviceName,
      pairCode: pair.code,
      lanUrls,
      relayUrl: relayPublicUrl,
    };
    const qrPayload = JSON.stringify(qrObj);
    // Also encode as URL so normal phone camera can open PWA directly with pair params
    const primaryUrl = lanUrls[0] || `http://127.0.0.1:${port}`;
    const webPairUrl = `${primaryUrl}/?pair=${encodeURIComponent(pair.code)}&device=${encodeURIComponent(cur.deviceName)}&deviceId=${encodeURIComponent(cur.deviceId)}${relayPublicUrl ? `&relay=${encodeURIComponent(relayPublicUrl)}` : ''}`;
    const qrDataUrl = await QRCode.toDataURL(webPairUrl, { width: 280, margin: 1 });
    return {
      pairCode: pair.code,
      expiresAt: pair.expiresAt,
      deviceId: cur.deviceId,
      deviceName: cur.deviceName,
      lanUrls,
      relayPublicUrl,
      qrPayload,
      qrDataUrl,
    };
  };

  // ==================== PUBLIC ENDPOINTS ====================
  app.get('/api/health', (_req, res) => {
    const cur = store.get();
    res.json({
      ok: true,
      name: 'BridgeDeck PC Agent',
      version: '1.0.0',
      deviceId: cur.deviceId,
      deviceName: cur.deviceName,
      relayConnected: relay.isConnected(),
    });
  });

  app.get('/api/public/info', (_req, res) => {
    const cur = store.get();
    res.json({
      deviceId: cur.deviceId,
      deviceName: cur.deviceName,
      version: '1.0.0',
      lanUrls: system.getLanUrls(port),
      relayPublicUrl: getRelayPublicBase(),
      minimaxPresets: MINIMAX_PRESETS,
    });
  });

  app.post('/api/public/pair', (req, res) => {
    const { pairCode, deviceName, platform } = req.body as { pairCode?: string; deviceName?: string; platform?: string };
    const paired = auth.pairDevice(String(pairCode || ''), String(deviceName || 'Mobile'), String(platform || 'android'));
    if (!paired) {
      res.status(401).json({ error: '配对码不正确或已过期，请在电脑端查看最新 6 位配对码。' });
      return;
    }
    const cur = store.get();
    res.json({
      token: paired.token,
      device: paired.device,
      pc: {
        deviceId: cur.deviceId,
        deviceName: cur.deviceName,
        lanUrls: system.getLanUrls(port),
        relayPublicUrl: getRelayPublicBase(),
      },
    });
  });

  // ==================== PROTECTED API ====================
  app.use('/api', auth.middleware);

  app.get('/api/auth/me', (req, res) => {
    const cur = store.get();
    res.json({
      auth: req.auth,
      pc: {
        deviceId: cur.deviceId,
        deviceName: cur.deviceName,
        lanUrls: system.getLanUrls(port),
        relayPublicUrl: getRelayPublicBase(),
        relayConnected: relay.isConnected(),
        relayError: relay.getLastError(),
      },
    });
  });

  app.get('/api/pairing', async (_req, res, next) => {
    try {
      res.json(await getPairingBundle());
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/pairing/rotate', async (_req, res, next) => {
    try {
      auth.rotatePairingCode();
      res.json(await getPairingBundle());
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      ...store.getPublicConfig(),
      relayConnected: relay.isConnected(),
      relayError: relay.getLastError(),
      lanUrls: system.getLanUrls(port),
      relayPublicUrl: getRelayPublicBase(),
      minimaxPresets: MINIMAX_PRESETS,
    });
  });

  app.patch('/api/config/device', (req, res) => {
    const { deviceName } = req.body as { deviceName?: string };
    if (deviceName && deviceName.trim()) {
      store.update((c) => {
        c.deviceName = deviceName.trim();
      });
    }
    res.json(store.getPublicConfig());
  });

  // Devices management
  app.delete('/api/devices/:id', (req, res) => {
    const ok = auth.revokeDevice(req.params.id);
    res.json({ ok });
  });

  app.get('/api/audit', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 80, 300);
    res.json({ logs: store.getAuditLogs(limit) });
  });

  // Workspaces CRUD
  app.post('/api/workspaces', (req, res) => {
    const { name, path: wsPath, readOnly } = req.body as Partial<WorkspaceConfig>;
    if (!wsPath || !fs.existsSync(wsPath)) {
      res.status(400).json({ error: '电脑端路径不存在，请检查路径是否正确。' });
      return;
    }
    const created: WorkspaceConfig = {
      id: `ws-${crypto.randomBytes(4).toString('hex')}`,
      name: (name || path.basename(wsPath) || wsPath).trim(),
      path: path.resolve(wsPath),
      readOnly: Boolean(readOnly),
    };
    store.update((c) => {
      c.workspaces.push(created);
    });
    store.appendAudit({ action: 'workspace.add', detail: `添加工作区 ${created.name} (${created.path})`, status: 'ok' });
    res.json(created);
  });

  app.delete('/api/workspaces/:id', (req, res) => {
    store.update((c) => {
      if (c.workspaces.length <= 1) return;
      c.workspaces = c.workspaces.filter((w) => w.id !== req.params.id);
    });
    res.json({ ok: true, workspaces: store.get().workspaces });
  });

  // Providers CRUD
  app.put('/api/providers/:id', (req, res) => {
    const patch = req.body as Partial<ProviderPreset>;
    let updated: ProviderPreset | undefined;
    store.update((c) => {
      const idx = c.providers.findIndex((p) => p.id === req.params.id);
      if (idx >= 0) {
        const cur = c.providers[idx];
        c.providers[idx] = {
          ...cur,
          ...patch,
          // Keep old apiKey if not explicitly provided
          apiKey: patch.apiKey !== undefined ? patch.apiKey : cur.apiKey,
        };
        updated = c.providers[idx];
      }
    });
    if (!updated) {
      res.status(404).json({ error: '提供商不存在' });
      return;
    }
    res.json({ ok: true, config: store.getPublicConfig() });
  });

  app.post('/api/providers/:id/test', async (req, res) => {
    const result = await agents.testProvider(req.params.id);
    res.json(result);
  });

  // Relay & Webhook config
  app.put('/api/relay', (req, res) => {
    const { enabled, serverUrl, relaySecret } = req.body as { enabled?: boolean; serverUrl?: string; relaySecret?: string };
    store.update((c) => {
      if (enabled !== undefined) c.relay.enabled = Boolean(enabled);
      if (serverUrl !== undefined) c.relay.serverUrl = serverUrl.trim();
      if (relaySecret !== undefined) c.relay.relaySecret = relaySecret.trim();
    });
    relay.updateConfig(store.get().relay);
    res.json({
      relay: store.get().relay,
      relayConnected: relay.isConnected(),
      relayPublicUrl: getRelayPublicBase(),
    });
  });

  app.put('/api/webhook', (req, res) => {
    store.update((c) => {
      c.webhook = { ...c.webhook, ...req.body };
    });
    res.json(store.get().webhook);
  });

  app.post('/api/webhook/test', async (_req, res) => {
    await webhook.notify('complete', 'BridgeDeck 测试通知', '来自电脑端 BridgeDeck 的测试推送，连接配置正常！');
    res.json({ ok: true });
  });

  // ==================== FILE MANAGER API ====================
  app.get('/api/files/list', (req, res, next) => {
    try {
      const workspaceId = String(req.query.workspaceId || store.get().workspaces[0]?.id || '');
      const relPath = String(req.query.path || '');
      res.json(files.listDirectory(workspaceId, relPath));
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/files/search', (req, res, next) => {
    try {
      const workspaceId = String(req.query.workspaceId || store.get().workspaces[0]?.id || '');
      const q = String(req.query.q || '');
      const relPath = String(req.query.path || '');
      res.json({ entries: files.searchFiles(workspaceId, q, relPath) });
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/files/preview', (req, res, next) => {
    try {
      const workspaceId = String(req.query.workspaceId || '');
      const relPath = String(req.query.path || '');
      res.json(files.readFilePreview(workspaceId, relPath));
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/files/download', (req, res, next) => {
    try {
      const workspaceId = String(req.query.workspaceId || '');
      const relPath = String(req.query.path || '');
      const inline = req.query.inline === '1';
      const { absPath } = files.resolveSafePath(workspaceId, relPath);
      if (!fs.existsSync(absPath)) {
        res.status(404).json({ error: '文件不存在' });
        return;
      }
      if (inline) {
        res.sendFile(absPath);
      } else {
        res.download(absPath, path.basename(absPath));
      }
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/files/mkdir', (req, res, next) => {
    try {
      const { workspaceId, path: relPath } = req.body as { workspaceId: string; path: string };
      res.json(files.createDirectory(workspaceId, relPath));
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/files/rename', (req, res, next) => {
    try {
      const { workspaceId, from, to } = req.body as { workspaceId: string; from: string; to: string };
      res.json(files.renameOrMove(workspaceId, from, to));
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/files/write', (req, res, next) => {
    try {
      const { workspaceId, path: relPath, content } = req.body as { workspaceId: string; path: string; content: string };
      res.json(files.writeTextFile(workspaceId, relPath, content));
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/files/delete', async (req, res, next) => {
    try {
      const { workspaceId, path: relPath, permanent } = req.body as { workspaceId: string; path: string; permanent?: boolean };
      const out = await files.deletePath(workspaceId, relPath, Boolean(permanent));
      store.appendAudit({ deviceId: req.auth?.deviceId, action: 'file.delete', detail: `${workspaceId}/${relPath}`, status: 'ok' });
      res.json(out);
    } catch (e) {
      next(e);
    }
  });

  // Direct base64/binary upload (fast for small/medium files & camera photos)
  app.post(
    '/api/files/upload/raw',
    express.raw({ type: '*/*', limit: '64mb' }),
    async (req, res, next) => {
      try {
        const workspaceId = String(req.query.workspaceId || store.get().workspaces[0]?.id || '');
        const folder = String(req.query.folder || '');
        const fileName = String(req.query.fileName || `upload-${Date.now()}.bin`);
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const saved = files.saveBuffer(workspaceId, folder, fileName, buf);
        store.appendAudit({
          deviceId: req.auth?.deviceId,
          action: 'file.upload',
          detail: `上传 ${saved.relativePath} (${saved.size} bytes)`,
          status: 'ok',
        });
        void webhook.notify('upload', '收到手机上传文件', `${fileName} (${Math.round(saved.size / 1024)} KB)`);
        void inbox.handleUploadedFile(
          { workspaceId, ...saved, fileName },
          async (chId, prompt, atts) => {
            await agents.sendMessage(chId, prompt, atts);
          },
          (ruleName, fName, chId, output) => {
            broadcast({ type: 'inbox_triggered', ruleName, fileName: fName, channelId: chId, output });
          },
        );
        res.json({ workspaceId, fileName, ...saved });
      } catch (e) {
        next(e);
      }
    },
  );

  // Chunked resumable upload (ideal for large videos/archives over LAN or Relay)
  app.post('/api/files/upload/init', (req, res, next) => {
    try {
      res.json(files.initChunkUpload(req.body));
    } catch (e) {
      next(e);
    }
  });

  app.put(
    '/api/files/upload/chunk/:uploadId/:index',
    express.raw({ type: '*/*', limit: '16mb' }),
    (req, res, next) => {
      try {
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        res.json(files.writeChunk(req.params.uploadId, Number(req.params.index), buf));
      } catch (e) {
        next(e);
      }
    },
  );

  app.post('/api/files/upload/complete/:uploadId', (req, res, next) => {
    try {
      const { sha256 } = (req.body || {}) as { sha256?: string };
      const done = files.completeChunkUpload(req.params.uploadId, sha256);
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'file.upload.chunked',
        detail: `分片上传完成 ${done.relativePath} (${done.size} bytes)`,
        status: 'ok',
      });
      void webhook.notify('upload', '大文件上传完成', `${done.fileName} (${(done.size / 1024 / 1024).toFixed(2)} MB)`);
      void inbox.handleUploadedFile(
        done,
        async (chId, prompt, atts) => {
          await agents.sendMessage(chId, prompt, atts);
        },
        (ruleName, fName, chId, output) => {
          broadcast({ type: 'inbox_triggered', ruleName, fileName: fName, channelId: chId, output });
        },
      );
      res.json(done);
    } catch (e) {
      next(e);
    }
  });

  // ==================== WINDOWS ENUMERATION & REMOTE DESKTOP CONTROL ====================
  app.get('/api/windows', async (_req, res, next) => {
    try {
      res.json({ windows: await visual.listWindows() });
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/remote-desktop/state', async (req, res, next) => {
    try {
      const monitor = Number(req.query.monitor ?? 0);
      res.json(await remoteDesktop.getState(Number.isNaN(monitor) ? 0 : monitor));
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/remote-desktop/frame', async (req, res, next) => {
    try {
      const monitor = Number(req.query.monitor ?? 0);
      const quality = Math.max(30, Math.min(95, Number(req.query.q ?? 68)));
      const maxWidth = Math.max(480, Math.min(3840, Number(req.query.maxWidth ?? 1440)));
      const drawCursor = req.query.cursor !== '0';
      const frame = await remoteDesktop.captureFrame({
        monitor: Number.isNaN(monitor) ? 0 : monitor,
        quality,
        maxWidth,
        drawCursor,
      });
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Expose-Headers', 'X-Cursor-X, X-Cursor-Y, X-Screen-W, X-Screen-H');
      res.setHeader('X-Cursor-X', frame.cursorXRatio.toFixed(4));
      res.setHeader('X-Cursor-Y', frame.cursorYRatio.toFixed(4));
      res.setHeader('X-Screen-W', String(frame.width));
      res.setHeader('X-Screen-H', String(frame.height));
      res.send(frame.buffer);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/remote-desktop/mouse', async (req, res, next) => {
    try {
      const body = req.body as RemoteMouseAction;
      const out = await remoteDesktop.sendMouse(body);
      res.json({ ok: true, ...out });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/remote-desktop/key', async (req, res, next) => {
    try {
      const body = req.body as RemoteKeyAction;
      res.json(await remoteDesktop.sendKey(body));
    } catch (e) {
      next(e);
    }
  });

  // ==================== AGENT CLI & MCP INTEGRATION + FAST PREDEFINED TASK FLOWS ====================
  app.get('/api/agent-integration', (_req, res) => {
    const info = getAgentIntegrationInfo(store.getDataDir(), {
      cliScriptPath: fs.existsSync(path.join(store.getDataDir(), 'bin', 'bridgedeck-cli.cjs'))
        ? undefined
        : path.join(currentModuleDir, 'cli.js'),
      mcpScriptPath: fs.existsSync(path.join(store.getDataDir(), 'bin', 'bridgedeck-mcp.cjs'))
        ? undefined
        : path.join(currentModuleDir, 'mcp.js'),
    });
    res.json({
      ...info,
      port,
      scriptCount: (store.get().appScripts || []).length,
      flowCount: (store.get().taskFlows || []).length,
    });
  });

  app.post('/api/agent-integration/install-path', async (_req, res, next) => {
    try {
      const out = await installAgentBinToUserPath(store.getDataDir());
      store.appendAudit({
        action: 'agent_cli.install_path',
        detail: `已配置全局终端 CLI 目录到用户 PATH: ${out.binDir}`,
        status: 'ok',
      });
      res.json(out);
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/task-flows', (_req, res) => {
    res.json({ flows: store.get().taskFlows || [] });
  });

  app.post('/api/task-flows', (req, res) => {
    const body = req.body as Partial<AppTaskFlow>;
    if (!body || !body.name || !Array.isArray(body.steps)) {
      res.status(400).json({ error: '无效的任务动作流格式：需要 name 与 steps 数组' });
      return;
    }
    const flow: AppTaskFlow = {
      id: body.id || `flow-${crypto.randomBytes(4).toString('hex')}`,
      name: body.name.trim(),
      version: body.version || '1.0.0',
      description: body.description || '',
      author: body.author || 'Local Agent',
      tags: body.tags || [],
      params: body.params || [],
      steps: body.steps,
      builtIn: false,
      updatedAt: new Date().toISOString(),
    };
    store.update((c) => {
      if (!c.taskFlows) c.taskFlows = [];
      const idx = c.taskFlows.findIndex((f) => f.id === flow.id);
      if (idx >= 0) c.taskFlows[idx] = flow;
      else c.taskFlows.push(flow);
    });
    store.appendAudit({
      action: 'task_flow.save',
      detail: `保存预定任务动作流脚本: ${flow.name} (${flow.steps.length} 步)`,
      status: 'ok',
    });
    res.json(flow);
  });

  app.get('/api/task-flows/:id/export', (req, res) => {
    const flow = (store.get().taskFlows || []).find((f) => f.id === req.params.id);
    if (!flow) {
      res.status(404).json({ error: `未找到任务动作流: ${req.params.id}` });
      return;
    }
    const { builtIn: _b, ...portable } = flow;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(flow.id)}.bridgedeck-flow.json"`);
    res.send(JSON.stringify(portable, null, 2));
  });

  app.delete('/api/task-flows/:id', (req, res) => {
    store.update((c) => {
      c.taskFlows = (c.taskFlows || []).filter((f) => f.id !== req.params.id || f.builtIn);
    });
    res.json({ ok: true });
  });

  app.post('/api/task-flows/run-adhoc', async (req, res, next) => {
    try {
      const { flow, params } = req.body as { flow: AppTaskFlow; params?: Record<string, string> };
      if (!flow || !Array.isArray(flow.steps)) {
        res.status(400).json({ error: '需要提供合法的 flow 对象与 steps 数组' });
        return;
      }
      const result = await taskFlowEngine.runFlow(flow, params || {});
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'task_flow.run_adhoc',
        detail: `执行临时任务动作流「${flow.name || 'adhoc'}」(${result.totalDurationMs}ms) -> ${result.ok ? '成功' : result.error}`,
        status: result.ok ? 'ok' : 'error',
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/task-flows/:id/run', async (req, res, next) => {
    try {
      const flow = (store.get().taskFlows || []).find((f) => f.id === req.params.id);
      if (!flow) {
        res.status(404).json({ error: `未找到任务动作流: ${req.params.id}` });
        return;
      }
      const { params } = (req.body || {}) as { params?: Record<string, string> };
      const result = await taskFlowEngine.runFlow(flow, params || {});
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'task_flow.run',
        detail: `执行预定动作流「${flow.name}」(${result.totalDurationMs}ms) -> ${result.ok ? '成功' : result.error}`,
        status: result.ok ? 'ok' : 'error',
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  // Raw UIA endpoints for arbitrary unadapted desktop windows (used by CLI & MCP)
  app.post('/api/uia/focus', async (req, res, next) => {
    try {
      const { windowMatch, maximize } = req.body as { windowMatch: string; maximize?: boolean };
      res.json(await scriptRunner.focusWindow(String(windowMatch || ''), Boolean(maximize)));
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/uia/click', async (req, res, next) => {
    try {
      const { windowMatch, name, exact, region, occ, ct, waitMs, forceClick } = req.body as {
        windowMatch: string;
        name: string;
        exact?: boolean;
        region?: string;
        occ?: number;
        ct?: string;
        waitMs?: number;
        forceClick?: boolean;
      };
      res.json(
        await scriptRunner.clickRawWindowControl(String(windowMatch || ''), {
          name: String(name || ''),
          exact,
          region,
          occ,
          ct,
          waitMs,
          forceClick,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/uia/send', async (req, res, next) => {
    try {
      const { windowMatch, text, files: rawFiles, inputHints, sendButtons } = req.body as {
        windowMatch: string;
        text?: string;
        files?: string[];
        inputHints?: string[];
        sendButtons?: string[];
      };
      res.json(
        await scriptRunner.sendRawWindowInput(String(windowMatch || ''), {
          text,
          files: rawFiles,
          inputHints,
          sendButtons,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/send-and-wait', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { text, absFiles, waitForCompletion, timeoutMs } = req.body as {
        text?: string;
        absFiles?: string[];
        waitForCompletion?: boolean;
        timeoutMs?: number;
      };
      const validFiles = (absFiles || []).filter((f) => f && fs.existsSync(f));
      const out = await scriptRunner.sendAndWaitForReply(sc, text || '', validFiles, {
        waitForCompletion: waitForCompletion !== false,
        timeoutMs,
      });
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'script.send_wait',
        detail: `Agent 调用 ${sc.name} 执行任务 (${out.completed ? '已完成' : '进行中/待确认'})`,
        status: 'ok',
      });
      res.json(out);
    } catch (e) {
      next(e);
    }
  });

  // ==================== PORTABLE APP ADAPTER SCRIPTS (MINIMAX CODE & CROSS-PC SCRIPTS) ====================
  app.get('/api/app-scripts/inspect-uia', async (req, res, next) => {
    try {
      const match = String(req.query.match || '').trim();
      if (!match) {
        res.status(400).json({ error: '请提供目标窗口匹配关键字 match' });
        return;
      }
      const bundle = await scriptRunner.inspectWindowUia(match);
      res.json(bundle);
    } catch (e) {
      next(e);
    }
  });
  const getScriptById = (id: string): AppAdapterScript => {
    const found = (store.get().appScripts || []).find((s) => s.id === id);
    if (!found) throw Object.assign(new Error(`应用适配脚本不存在: ${id}`), { statusCode: 404 });
    return found;
  };

  app.get('/api/app-scripts', async (_req, res) => {
    const scripts = store.get().appScripts || [];
    // Lazily populate real .exe app icon on first fetch if missing
    for (const sc of scripts) {
      if (!sc.iconDataUrl) {
        try {
          const icon = await visual.extractWindowIconDataUrl(
            sc.app.windowTitleMatch,
            (sc.app.launchExeCandidates?.[0] || '').replace(/%([^%]+)%/g, (_, k) => process.env[k] || ''),
          );
          if (icon) {
            store.update((c) => {
              const target = (c.appScripts || []).find((x) => x.id === sc.id);
              if (target) target.iconDataUrl = icon;
            });
          }
        } catch {
          // optional
        }
      }
    }
    res.json({ scripts: store.get().appScripts || [] });
  });

  app.post('/api/app-scripts/import', (req, res) => {
    const body = req.body as Partial<AppAdapterScript>;
    if (!body || !body.name || !body.app?.windowTitleMatch || !body.selectors) {
      res.status(400).json({ error: '无效的适配脚本格式：缺少 name / app / selectors 字段' });
      return;
    }
    const primaryWs = store.get().workspaces[0]?.id || '';
    const imported: AppAdapterScript = {
      ...createBuiltinMiniMaxScript(primaryWs),
      ...body,
      id: body.id || `script-${crypto.randomBytes(4).toString('hex')}`,
      workspaceId: primaryWs,
      builtIn: false,
      updatedAt: new Date().toISOString(),
    };
    store.update((c) => {
      if (!c.appScripts) c.appScripts = [];
      const idx = c.appScripts.findIndex((s) => s.id === imported.id);
      if (idx >= 0) c.appScripts[idx] = imported;
      else c.appScripts.push(imported);
    });
    store.appendAudit({ action: 'script.import', detail: `导入跨电脑应用适配脚本：${imported.name} (v${imported.version})`, status: 'ok' });
    res.json(imported);
  });

  app.get('/api/app-scripts/:id/export', (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      // Strip PC-specific workspaceId before exporting so it imports cleanly on ANY other computer!
      const { workspaceId: _ws, ...portable } = sc;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(sc.id)}.bridgedeck-script.json"`);
      res.send(JSON.stringify(portable, null, 2));
    } catch (e) {
      next(e);
    }
  });

  app.delete('/api/app-scripts/:id', (req, res) => {
    store.update((c) => {
      c.appScripts = (c.appScripts || []).filter((s) => s.id !== req.params.id || s.builtIn);
    });
    res.json({ ok: true });
  });

  app.post('/api/app-scripts/:id/launch', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const status = await scriptRunner.ensureAppRunning(sc);
      res.json(status);
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/app-scripts/:id/snapshot', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const ensureSidebar = req.query.sidebar === '1';
      const snap = await scriptRunner.getSnapshot(sc, ensureSidebar);
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/click', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { name, exact, region, occ, ct, waitMs, maxH, forceClick } = req.body as {
        name: string;
        exact?: boolean;
        region?: string;
        occ?: number;
        ct?: string;
        waitMs?: number;
        maxH?: number;
        forceClick?: boolean;
      };
      const snap = await scriptRunner.clickControl(sc, { name, exact, region, occ, ct, waitMs, maxH, forceClick });
      store.appendAudit({ deviceId: req.auth?.deviceId, action: 'script.click', detail: `${sc.name} → ${name}`, status: 'ok' });
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/send', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { text, file, files: fileRefs } = req.body as {
        text?: string;
        file?: { workspaceId: string; relativePath: string };
        files?: Array<{ workspaceId: string; relativePath: string }>;
      };
      const allRefs = [...(fileRefs || []), ...(file ? [file] : [])];
      const absPaths: string[] = [];
      for (const ref of allRefs) {
        const resolved = files.resolveSafePath(ref.workspaceId || sc.workspaceId || store.get().workspaces[0].id, ref.relativePath).absPath;
        if (!absPaths.includes(resolved)) absPaths.push(resolved);
      }
      const snap = await scriptRunner.sendMessage(sc, text || '', absPaths);
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'script.send',
        detail: `${sc.name} 发送消息${absPaths.length > 0 ? `（含 ${absPaths.length} 个电脑文件）` : ''}`,
        status: 'ok',
      });
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/app-scripts/:id/model-config', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const info = await scriptRunner.getModelConfig(sc);
      res.json(info);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/model-config', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { model, effort } = req.body as { model?: string; effort?: string };
      const snap = await scriptRunner.setModelConfig(sc, { model, effort });
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'script.model',
        detail: `${sc.name} 切换模型/思考强度：${model || '保持'} / ${effort || '保持'}`,
        status: 'ok',
      });
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/popup-options', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { trigger } = req.body as { trigger: string };
      const options = await scriptRunner.getPopupOptions(sc, trigger);
      res.json({ options });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/popup-select', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { trigger, option } = req.body as { trigger: string; option: string };
      const snap = await scriptRunner.selectPopupOption(sc, trigger, option);
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/scroll', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { delta } = req.body as { delta: number };
      const snap = await scriptRunner.scrollMain(sc, delta || -480);
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/app-scripts/:id/muse-settings', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const settings = await scriptRunner.getMuseSettings(sc);
      res.json(settings);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/app-scripts/:id/muse-settings', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const { enabled, permissionMode } = req.body as { enabled?: boolean; permissionMode?: string };
      const result = await scriptRunner.setMuseSettings(sc, { enabled, permissionMode });
      store.appendAudit({
        deviceId: req.auth?.deviceId,
        action: 'script.muse_settings',
        detail: `${sc.name} 电脑控制设置：${result.settings.enabled ? '已开启' : '已关闭'} / ${result.settings.permissionMode}`,
        status: 'ok',
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/app-scripts/:id/preview', async (req, res, next) => {
    try {
      const sc = getScriptById(req.params.id);
      const mode = String(req.query.mode || 'right');
      const crop =
        mode === 'full'
          ? { x: 0, y: 0, w: 1, h: 1 }
          : mode === 'right'
            ? { x: 0.45, y: 0.04, w: 0.55, h: 0.96, snapSplitters: true }
            : { x: 0.12, y: 0.04, w: 0.88, h: 0.96 };
      const { buffer } = await visual.captureCropJpeg(sc.app.windowTitleMatch, crop, 80, req.query.focus === '1');
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (e) {
      next(e);
    }
  });

  // ==================== AI CHANNELS & CHAT API ====================
  app.get('/api/agents/detect', async (_req, res) => {
    res.json(await agents.detectLocalClis());
  });

  app.post('/api/channels', (req, res) => {
    const body = req.body as Partial<ChannelConfig>;
    const now = new Date().toISOString();
    const ch: ChannelConfig = {
      id: `ch-${crypto.randomBytes(4).toString('hex')}`,
      name: (body.name || '新 AI 对话框').trim(),
      icon: body.icon || 'sparkles',
      engine: body.engine || 'minimax',
      providerId: body.providerId || 'minimax-cn',
      workspaceId: body.workspaceId || store.get().workspaces[0]?.id || '',
      model: body.model || 'MiniMax-M4',
      baseUrl: body.baseUrl,
      systemPrompt: body.systemPrompt || '你是运行在用户电脑上的本地智能助手。',
      permissionMode: body.permissionMode || 'confirm',
      createdAt: now,
      updatedAt: now,
      pinned: Boolean(body.pinned),
    };
    store.update((c) => {
      c.channels.push(ch);
    });
    res.json(ch);
  });

  app.put('/api/channels/:id', (req, res) => {
    const patch = req.body as Partial<ChannelConfig>;
    let updated: ChannelConfig | undefined;
    store.update((c) => {
      const idx = c.channels.findIndex((ch) => ch.id === req.params.id);
      if (idx >= 0) {
        c.channels[idx] = { ...c.channels[idx], ...patch, id: req.params.id, updatedAt: new Date().toISOString() };
        updated = c.channels[idx];
      }
    });
    if (!updated) {
      res.status(404).json({ error: '通道不存在' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/channels/:id', (req, res) => {
    store.update((c) => {
      c.channels = c.channels.filter((ch) => ch.id !== req.params.id);
    });
    store.clearMessages(req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/channels/:id/messages', (req, res) => {
    res.json({ messages: store.getMessages(req.params.id) });
  });

  app.delete('/api/channels/:id/messages', (req, res) => {
    store.clearMessages(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/channels/:id/send', async (req, res, next) => {
    try {
      const { text, attachments } = req.body as { text: string; attachments?: ChatAttachment[] };
      const msg = await agents.sendMessage(req.params.id, text || '', attachments || []);
      res.json({ message: msg });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/channels/:id/cancel', (req, res) => {
    res.json({ ok: agents.cancelChannel(req.params.id) });
  });

  app.post('/api/approvals/:toolCallId', (req, res) => {
    const { approved, note } = req.body as { approved: boolean; note?: string };
    const ok = agents.resolveApproval(req.params.toolCallId, Boolean(approved), note);
    res.json({ ok });
  });

  // ==================== EXTENSIONS & MOBILE ACTION BUTTONS ====================
  app.get('/api/system/dialogs', async (_req, res) => {
    const dialogs = await scriptRunner.scanSystemDialogs();
    res.json({ dialogs });
  });

  app.post('/api/system/dialogs/click', async (req, res) => {
    const { hwnd, buttonName } = req.body as { hwnd?: string; buttonName?: string };
    const result = await scriptRunner.clickSystemDialog(String(hwnd || '0'), String(buttonName || ''));
    store.appendAudit({
      deviceId: req.auth?.deviceId,
      action: 'system.dialog_click',
      detail: `远程操作全局弹窗 (${hwnd}) → ${buttonName}${result.ok ? '' : ` [失败: ${result.error}]`}`,
      status: result.ok ? 'ok' : 'error',
    });
    broadcast({ type: 'system_dialogs', dialogs: result.dialogs });
    res.json(result);
  });

  app.get('/api/system/stats', async (_req, res) => {
    res.json(await system.getStats(port, relay.isConnected(), agents.getActiveCount()));
  });

  app.post('/api/system/anti-sleep', (req, res) => {
    const { enabled } = req.body as { enabled: boolean };
    const state = system.setAntiSleep(Boolean(enabled));
    store.appendAudit({ deviceId: req.auth?.deviceId, action: 'system.anti_sleep', detail: state ? '开启防休眠' : '关闭防休眠', status: 'ok' });
    res.json({ antiSleepEnabled: state });
  });

  app.post('/api/system/lock', async (req, res, next) => {
    try {
      await system.lockScreen();
      store.appendAudit({ deviceId: req.auth?.deviceId, action: 'system.lock', detail: '远程锁屏', status: 'ok' });
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/system/wol', async (req, res, next) => {
    try {
      const { mac, broadcastIp } = req.body as { mac: string; broadcastIp?: string };
      await system.sendWakeOnLan(mac, broadcastIp);
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/clipboard', async (_req, res, next) => {
    try {
      res.json({ text: await clipboard.readText() });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/clipboard', async (req, res, next) => {
    try {
      const { text } = req.body as { text: string };
      await clipboard.writeText(String(text || ''));
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/screenshot', async (req, res, next) => {
    try {
      const buf = await screenshot.capturePngBuffer();
      if (req.query.save === '1') {
        const wsId = String(req.query.workspaceId || store.get().workspaces[0]?.id || '');
        const fileName = `pc-screen-${Date.now()}.png`;
        const saved = files.saveBuffer(wsId, '.bridgedeck-inbox/screenshots', fileName, buf);
        res.json({ workspaceId: wsId, fileName, ...saved });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
    } catch (e) {
      next(e);
    }
  });

  // Git panel
  app.get('/api/git/status', async (req, res, next) => {
    try {
      const wsId = String(req.query.workspaceId || store.get().workspaces[0]?.id || '');
      const ws = files.getWorkspace(wsId);
      res.json(await git.getStatus(ws.path));
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/git/diff', async (req, res, next) => {
    try {
      const wsId = String(req.query.workspaceId || store.get().workspaces[0]?.id || '');
      const filePath = req.query.file ? String(req.query.file) : undefined;
      const ws = files.getWorkspace(wsId);
      res.json({ diff: await git.getDiff(ws.path, filePath) });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/git/commit', async (req, res, next) => {
    try {
      const { workspaceId, message } = req.body as { workspaceId: string; message: string };
      const ws = files.getWorkspace(workspaceId);
      const output = await git.commitAll(ws.path, message);
      res.json({ ok: true, output });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/git/revert', async (req, res, next) => {
    try {
      const { workspaceId, filePath } = req.body as { workspaceId: string; filePath: string };
      const ws = files.getWorkspace(workspaceId);
      const output = await git.revertFile(ws.path, filePath);
      res.json({ ok: true, output });
    } catch (e) {
      next(e);
    }
  });

  // Quick Skills & Inbox Rules
  app.post('/api/skills', (req, res) => {
    const body = req.body as Partial<QuickSkill>;
    const skill: QuickSkill = {
      id: body.id || `skill-${crypto.randomBytes(4).toString('hex')}`,
      name: body.name || '新快捷技能',
      description: body.description || '',
      icon: body.icon || 'zap',
      type: body.type || 'ai_prompt',
      channelId: body.channelId,
      workspaceId: body.workspaceId,
      prompt: body.prompt,
      command: body.command,
      requireConfirm: body.requireConfirm,
    };
    store.update((c) => {
      const idx = c.skills.findIndex((s) => s.id === skill.id);
      if (idx >= 0) c.skills[idx] = skill;
      else c.skills.push(skill);
    });
    res.json(skill);
  });

  app.delete('/api/skills/:id', (req, res) => {
    store.update((c) => {
      c.skills = c.skills.filter((s) => s.id !== req.params.id);
    });
    res.json({ ok: true });
  });

  app.post('/api/skills/:id/run', async (req, res, next) => {
    try {
      const skill = store.get().skills.find((s) => s.id === req.params.id);
      if (!skill) {
        res.status(404).json({ error: '技能不存在' });
        return;
      }
      if (skill.type === 'ai_prompt' && skill.channelId && skill.prompt) {
        const msg = await agents.sendMessage(skill.channelId, skill.prompt, []);
        res.json({ ok: true, type: 'ai_prompt', channelId: skill.channelId, message: msg });
        return;
      }
      if (skill.type === 'shell_command' && skill.command) {
        const ws = files.getWorkspace(skill.workspaceId || store.get().workspaces[0].id);
        const { stdout, stderr } = await execAsync(skill.command, {
          cwd: ws.path,
          timeout: 30000,
          windowsHide: true,
          shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash',
        });
        res.json({ ok: true, type: 'shell_command', output: (stdout || stderr || '执行成功').trim() });
        return;
      }
      res.status(400).json({ error: '技能配置不完整' });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/inbox-rules', (req, res) => {
    const body = req.body as Partial<InboxRule>;
    const rule: InboxRule = {
      id: body.id || `rule-${crypto.randomBytes(4).toString('hex')}`,
      name: body.name || '新自动处理规则',
      workspaceId: body.workspaceId || store.get().workspaces[0]?.id || '',
      folderRelativePath: body.folderRelativePath || '.bridgedeck-inbox/auto-analyze',
      enabled: body.enabled !== false,
      filePattern: body.filePattern || '*',
      actionType: body.actionType || 'ai_prompt',
      channelId: body.channelId,
      promptTemplate: body.promptTemplate,
      commandTemplate: body.commandTemplate,
    };
    store.update((c) => {
      const idx = c.inboxRules.findIndex((r) => r.id === rule.id);
      if (idx >= 0) c.inboxRules[idx] = rule;
      else c.inboxRules.push(rule);
    });
    res.json(rule);
  });

  app.delete('/api/inbox-rules/:id', (req, res) => {
    store.update((c) => {
      c.inboxRules = c.inboxRules.filter((r) => r.id !== req.params.id);
    });
    res.json({ ok: true });
  });

  // Serve Electron Desktop Console over local HTTP (loopback-only) to avoid file:///app.asar MIME/rendering bugs
  if (options.desktopRendererDir && fs.existsSync(options.desktopRendererDir)) {
    const desktopDir = options.desktopRendererDir;
    app.use('/__desktop', (req, res, next) => {
      const addr = req.socket.remoteAddress || req.ip || '';
      const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
      if (!isLoopback) {
        res.status(403).end('Forbidden');
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      next();
    }, express.static(desktopDir, { index: 'index.html' }));
  }

  // Serve built Mobile PWA static UI if available
  const mobileDist = options.mobileDistDir || path.resolve(process.cwd(), 'packages/mobile-ui/dist');
  if (fs.existsSync(mobileDist)) {
    app.use(express.static(mobileDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws') || req.path.startsWith('/__desktop')) return next();
      res.sendFile(path.join(mobileDist, 'index.html'));
    });
  }

  // Error handler
  app.use((err: Error & { statusCode?: number }, _req: Request, res: Response, _next: NextFunction) => {
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || '服务器内部错误' });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const u = new URL(req.url || '/ws', `http://127.0.0.1:${port}`);
    const token =
      u.searchParams.get('token') ||
      (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : undefined);
    const verified = auth.verifyToken(token || undefined);
    if (!verified) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const clientEntry = { ws, subscribeStats: false };
    wsClients.add(clientEntry);
    const cur = store.get();
    ws.send(JSON.stringify({ type: 'hello', deviceId: cur.deviceId, deviceName: cur.deviceName, version: '1.0.0' } satisfies ServerWsEvent));
    if (lastDialogs.length > 0) {
      ws.send(JSON.stringify({ type: 'system_dialogs', dialogs: lastDialogs } satisfies ServerWsEvent));
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as ClientWsEvent;
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: msg.ts } satisfies ServerWsEvent));
        } else if (msg.type === 'subscribe_stats') {
          clientEntry.subscribeStats = Boolean(msg.enabled);
        } else if (msg.type === 'approve_tool') {
          agents.resolveApproval(msg.toolCallId, msg.approved, msg.note);
        } else if (msg.type === 'cancel_chat') {
          agents.cancelChannel(msg.channelId);
        }
      } catch {
        // ignore invalid WS frame
      }
    });

    ws.on('close', () => {
      wsClients.delete(clientEntry);
    });
  });

  let lastDialogsSig = '';
  let lastDialogs: Awaited<ReturnType<typeof scriptRunner.scanSystemDialogs>> = [];

  const dialogTimer = setInterval(async () => {
    if (wsClients.size === 0) return;
    try {
      const dialogs = await scriptRunner.scanSystemDialogs();
      const sig = dialogs.map((d) => `${d.id}:${d.title}:${d.actions.map((a) => a.label).join(',')}`).join('|');
      if (sig !== lastDialogsSig) {
        lastDialogsSig = sig;
        lastDialogs = dialogs;
        broadcast({ type: 'system_dialogs', dialogs });
      }
    } catch {
      // ignore
    }
  }, 2600);

  const statsTimer = setInterval(async () => {
    const anySub = Array.from(wsClients).some((c) => c.subscribeStats && c.ws.readyState === WebSocket.OPEN);
    if (!anySub) return;
    try {
      const stats = await system.getStats(port, relay.isConnected(), agents.getActiveCount());
      const payload = JSON.stringify({ type: 'system_stats', stats } satisfies ServerWsEvent);
      for (const c of wsClients) {
        if (c.subscribeStats && c.ws.readyState === WebSocket.OPEN) {
          c.ws.send(payload);
        }
      }
    } catch {
      // ignore
    }
  }, 4000);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, cfg.host || '0.0.0.0', () => resolve());
  });

  const runtimeInfoPath = path.join(store.getDataDir(), 'runtime.json');
  try {
    fs.writeFileSync(
      runtimeInfoPath,
      JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString() }, null, 2),
      'utf8',
    );
  } catch {
    // ignore
  }

  relay.start();

  return {
    port,
    adminSecret: store.get().adminSecret,
    store,
    auth,
    relay,
    getPairingBundle,
    close: async () => {
      clearInterval(dialogTimer);
      clearInterval(statsTimer);
      relay.stop();
      system.cleanup();
      remoteDesktop.cleanup();
      try {
        if (fs.existsSync(runtimeInfoPath)) fs.rmSync(runtimeInfoPath, { force: true });
      } catch {
        // ignore
      }
      for (const c of wsClients) {
        try {
          c.ws.close();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}
