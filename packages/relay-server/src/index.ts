import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express, { Request, Response } from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import { RelayTunnelMessage } from '@bridgedeck/shared';

interface ConnectedAgent {
  deviceId: string;
  deviceName: string;
  ws: WebSocket;
  connectedAt: string;
  pendingHttp: Map<string, { res: Response; started: boolean; timer: NodeJS.Timeout }>;
  mobileSockets: Map<string, WebSocket>;
}

export interface RelayServerOptions {
  port?: number;
  relaySecret?: string;
  staticDir?: string;
}

export async function startRelayServer(options: RelayServerOptions = {}): Promise<{ port: number; close: () => Promise<void> }> {
  const port = options.port ?? Number(process.env.RELAY_PORT || process.env.PORT || 8787);
  const relaySecret = (options.relaySecret ?? process.env.RELAY_SECRET ?? '').trim();
  const staticDir = options.staticDir ?? process.env.RELAY_STATIC_DIR ?? '';

  const agents = new Map<string, ConnectedAgent>();
  const app = express();
  app.use(cors());

  app.get('/relay/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'BridgeDeck Self-Hosted Relay',
      version: '1.0.0',
      onlineAgents: agents.size,
      requireSecret: Boolean(relaySecret),
    });
  });

  // Forward ALL HTTP traffic for /d/:deviceId/* through the PC Agent's reverse WS tunnel
  app.all('/d/:deviceId/*', (req: Request, res: Response) => {
    const deviceId = String(req.params.deviceId || '');
    const agent = agents.get(deviceId);
    if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
      res.status(503).json({ error: `目标电脑 (${deviceId}) 当前未连接到中继服务器，请确认电脑已开机并开启远程中继。` });
      return;
    }

    const prefix = `/d/${encodeURIComponent(deviceId)}`;
    const rawPrefix = `/d/${deviceId}`;
    let targetPath = req.originalUrl;
    if (targetPath.startsWith(prefix)) targetPath = targetPath.slice(prefix.length);
    else if (targetPath.startsWith(rawPrefix)) targetPath = targetPath.slice(rawPrefix.length);
    if (!targetPath.startsWith('/')) targetPath = `/${targetPath}`;

    const reqId = crypto.randomUUID();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      headers[k] = Array.isArray(v) ? v.join(', ') : v;
    }

    const timer = setTimeout(() => {
      const pending = agent.pendingHttp.get(reqId);
      if (pending) {
        agent.pendingHttp.delete(reqId);
        if (!pending.res.headersSent) {
          pending.res.status(504).json({ error: '电脑端响应超时' });
        } else {
          pending.res.end();
        }
      }
    }, 120_000);

    agent.pendingHttp.set(reqId, { res, started: false, timer });

    const sendFrame = (msg: RelayTunnelMessage) => {
      if (agent.ws.readyState === WebSocket.OPEN) {
        agent.ws.send(JSON.stringify(msg));
      }
    };

    if (req.method === 'GET' || req.method === 'HEAD') {
      sendFrame({ kind: 'http_req', reqId, method: req.method, path: targetPath, headers });
      return;
    }

    sendFrame({ kind: 'http_req_start', reqId, method: req.method, path: targetPath, headers });
    req.on('data', (chunk: Buffer) => {
      const step = 256 * 1024;
      for (let off = 0; off < chunk.length; off += step) {
        sendFrame({
          kind: 'http_req_chunk',
          reqId,
          chunkBase64: chunk.subarray(off, off + step).toString('base64'),
        });
      }
    });
    req.on('end', () => {
      sendFrame({ kind: 'http_req_end', reqId });
    });
    req.on('aborted', () => {
      const pending = agent.pendingHttp.get(reqId);
      if (pending) {
        clearTimeout(pending.timer);
        agent.pendingHttp.delete(reqId);
      }
    });
  });

  // Optionally serve the built Mobile PWA so users can open https://your-domain directly
  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/d/') || req.path.startsWith('/relay/')) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text/plain').send('BridgeDeck Relay Server is running. Connect your PC Agent & Mobile App.');
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url || '/', `http://127.0.0.1:${port}`);

    // 1. PC Agent connecting outbound to register tunnel
    if (u.pathname === '/relay/agent') {
      const deviceId = (u.searchParams.get('deviceId') || '').trim();
      const deviceName = (u.searchParams.get('deviceName') || deviceId).trim();
      const secret = (u.searchParams.get('secret') || '').trim();

      if (!deviceId) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }
      if (relaySecret && secret !== relaySecret) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        // Close existing connection for same deviceId if reconnecting
        const old = agents.get(deviceId);
        if (old) {
          try {
            old.ws.close(4000, 'replaced');
          } catch {
            // ignore
          }
        }

        const agent: ConnectedAgent = {
          deviceId,
          deviceName,
          ws,
          connectedAt: new Date().toISOString(),
          pendingHttp: new Map(),
          mobileSockets: new Map(),
        };
        agents.set(deviceId, agent);
        console.log(`[Relay] PC Agent connected: ${deviceName} (${deviceId})`);

        ws.on('message', (raw) => {
          let msg: RelayTunnelMessage;
          try {
            msg = JSON.parse(raw.toString('utf8')) as RelayTunnelMessage;
          } catch {
            return;
          }

          if (msg.kind === 'relay_ping') {
            ws.send(JSON.stringify({ kind: 'relay_pong', ts: msg.ts } satisfies RelayTunnelMessage));
            return;
          }

          if (msg.kind === 'http_res_start') {
            const p = agent.pendingHttp.get(msg.reqId);
            if (!p) return;
            p.started = true;
            for (const [k, v] of Object.entries(msg.headers || {})) {
              const lk = k.toLowerCase();
              if (lk === 'transfer-encoding' || lk === 'connection') continue;
              try {
                p.res.setHeader(k, v);
              } catch {
                // ignore invalid header
              }
            }
            p.res.status(msg.status || 200);
            return;
          }

          if (msg.kind === 'http_res_chunk') {
            const p = agent.pendingHttp.get(msg.reqId);
            if (!p) return;
            p.res.write(Buffer.from(msg.chunkBase64, 'base64'));
            return;
          }

          if (msg.kind === 'http_res_end') {
            const p = agent.pendingHttp.get(msg.reqId);
            if (!p) return;
            clearTimeout(p.timer);
            agent.pendingHttp.delete(msg.reqId);
            p.res.end();
            return;
          }

          if (msg.kind === 'http_res_error') {
            const p = agent.pendingHttp.get(msg.reqId);
            if (!p) return;
            clearTimeout(p.timer);
            agent.pendingHttp.delete(msg.reqId);
            if (!p.res.headersSent) {
              p.res.status(502).json({ error: `电脑端代理错误: ${msg.message}` });
            } else {
              p.res.end();
            }
            return;
          }

          if (msg.kind === 'ws_frame') {
            const mws = agent.mobileSockets.get(msg.wsId);
            if (mws && mws.readyState === WebSocket.OPEN) {
              if (msg.isBinary) mws.send(Buffer.from(msg.data, 'base64'));
              else mws.send(msg.data);
            }
            return;
          }

          if (msg.kind === 'ws_close') {
            const mws = agent.mobileSockets.get(msg.wsId);
            if (mws) {
              agent.mobileSockets.delete(msg.wsId);
              try {
                mws.close(msg.code || 1000, msg.reason);
              } catch {
                // ignore
              }
            }
          }
        });

        ws.on('close', () => {
          if (agents.get(deviceId) === agent) {
            agents.delete(deviceId);
          }
          for (const [, p] of agent.pendingHttp) {
            clearTimeout(p.timer);
            if (!p.res.headersSent) p.res.status(503).json({ error: '电脑中继连接已断开' });
            else p.res.end();
          }
          for (const [, mws] of agent.mobileSockets) {
            try {
              mws.close(1012, 'agent_disconnected');
            } catch {
              // ignore
            }
          }
          console.log(`[Relay] PC Agent disconnected: ${deviceName} (${deviceId})`);
        });
      });
      return;
    }

    // 2. Mobile client opening WebSocket to /d/:deviceId/ws?...
    const match = u.pathname.match(/^\/d\/([^/]+)(\/.*)$/);
    if (match) {
      const deviceId = decodeURIComponent(match[1]);
      const innerPath = `${match[2]}${u.search}`;
      const agent = agents.get(deviceId);
      if (!agent || agent.ws.readyState !== WebSocket.OPEN) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (mobileWs) => {
        const wsId = crypto.randomUUID();
        agent.mobileSockets.set(wsId, mobileWs);

        const fwdHeaders: Record<string, string> = {};
        if (req.headers.authorization) fwdHeaders.authorization = String(req.headers.authorization);

        agent.ws.send(JSON.stringify({ kind: 'ws_open', wsId, path: innerPath, headers: fwdHeaders } satisfies RelayTunnelMessage));

        mobileWs.on('message', (data, isBinary) => {
          if (agent.ws.readyState === WebSocket.OPEN) {
            agent.ws.send(
              JSON.stringify({
                kind: 'ws_frame',
                wsId,
                data: isBinary ? Buffer.from(data as Buffer).toString('base64') : data.toString('utf8'),
                isBinary,
              } satisfies RelayTunnelMessage),
            );
          }
        });

        mobileWs.on('close', (code, reason) => {
          agent.mobileSockets.delete(wsId);
          if (agent.ws.readyState === WebSocket.OPEN) {
            agent.ws.send(
              JSON.stringify({ kind: 'ws_close', wsId, code, reason: reason.toString('utf8') } satisfies RelayTunnelMessage),
            );
          }
        });
      });
      return;
    }

    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => resolve());
  });

  console.log(`[BridgeDeck Relay] Listening on http://0.0.0.0:${port}`);

  return {
    port,
    close: async () => {
      for (const a of agents.values()) {
        try {
          a.ws.close();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// Direct CLI execution
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('relay-server/dist/index.js') || process.argv[1]?.endsWith('relay-server\\dist\\index.js')) {
  startRelayServer().catch((err) => {
    console.error('[BridgeDeck Relay] Failed to start:', err);
    process.exit(1);
  });
}
