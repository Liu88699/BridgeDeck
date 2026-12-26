import http from 'node:http';
import WebSocket from 'ws';
import { RelayConfig, RelayTunnelMessage } from '@bridgedeck/shared';

interface PendingHttpBody {
  method: string;
  path: string;
  headers: Record<string, string>;
  chunks: Buffer[];
}

export class RelayTunnelClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private connected = false;
  private stopped = false;
  private lastError = '';
  private config: RelayConfig;
  private readonly localPort: number;
  private readonly localSockets = new Map<string, WebSocket>();
  private readonly pendingReqs = new Map<string, PendingHttpBody>();
  private readonly onStatusChange?: (connected: boolean, error?: string) => void;

  constructor(localPort: number, config: RelayConfig, onStatusChange?: (connected: boolean, error?: string) => void) {
    this.localPort = localPort;
    this.config = config;
    this.onStatusChange = onStatusChange;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getLastError(): string {
    return this.lastError;
  }

  updateConfig(config: RelayConfig): void {
    this.config = { ...config };
    this.disconnect();
    this.stopped = false;
    if (this.config.enabled && this.config.serverUrl.trim()) {
      this.connect();
    }
  }

  start(): void {
    this.stopped = false;
    if (this.config.enabled && this.config.serverUrl.trim()) {
      this.connect();
    }
  }

  stop(): void {
    this.stopped = true;
    this.disconnect();
  }

  private disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const sock of this.localSockets.values()) {
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
    this.localSockets.clear();
    this.pendingReqs.clear();
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (this.connected) {
      this.connected = false;
      this.onStatusChange?.(false, this.lastError);
    }
  }

  private buildWsUrl(): string {
    let base = this.config.serverUrl.trim().replace(/\/+$/, '');
    if (base.startsWith('https://')) base = `wss://${base.slice(8)}`;
    else if (base.startsWith('http://')) base = `ws://${base.slice(7)}`;
    else if (!base.startsWith('ws://') && !base.startsWith('wss://')) base = `wss://${base}`;
    const q = new URLSearchParams({
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      secret: this.config.relaySecret || '',
    });
    return `${base}/relay/agent?${q.toString()}`;
  }

  private connect(): void {
    if (this.stopped || !this.config.enabled || !this.config.serverUrl.trim()) return;
    const url = this.buildWsUrl();
    try {
      const ws = new WebSocket(url, { handshakeTimeout: 10000 });
      this.ws = ws;

      ws.on('open', () => {
        this.connected = true;
        this.lastError = '';
        this.onStatusChange?.(true);
        this.pingTimer = setInterval(() => {
          this.send({ kind: 'relay_ping', ts: Date.now() });
        }, 25000);
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as RelayTunnelMessage;
          void this.handleMessage(msg);
        } catch {
          // ignore malformed tunnel frame
        }
      });

      ws.on('error', (err) => {
        this.lastError = err.message;
      });

      ws.on('close', (_code, reasonBuf) => {
        const reason = reasonBuf.toString('utf8');
        if (reason) this.lastError = reason;
        this.connected = false;
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        this.onStatusChange?.(false, this.lastError);
        if (!this.stopped && this.config.enabled) {
          this.reconnectTimer = setTimeout(() => this.connect(), 5000);
        }
      });
    } catch (err) {
      this.lastError = (err as Error).message;
      this.onStatusChange?.(false, this.lastError);
      if (!this.stopped && this.config.enabled) {
        this.reconnectTimer = setTimeout(() => this.connect(), 5000);
      }
    }
  }

  private send(msg: RelayTunnelMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private async handleMessage(msg: RelayTunnelMessage): Promise<void> {
    if (msg.kind === 'relay_ping') {
      this.send({ kind: 'relay_pong', ts: msg.ts });
      return;
    }

    if (msg.kind === 'http_req') {
      const body = msg.bodyBase64 ? Buffer.from(msg.bodyBase64, 'base64') : undefined;
      await this.proxyLocalHttp(msg.reqId, msg.method, msg.path, msg.headers, body);
      return;
    }

    if (msg.kind === 'http_req_start') {
      this.pendingReqs.set(msg.reqId, {
        method: msg.method,
        path: msg.path,
        headers: msg.headers,
        chunks: [],
      });
      return;
    }

    if (msg.kind === 'http_req_chunk') {
      const pending = this.pendingReqs.get(msg.reqId);
      if (pending) {
        pending.chunks.push(Buffer.from(msg.chunkBase64, 'base64'));
      }
      return;
    }

    if (msg.kind === 'http_req_end') {
      const pending = this.pendingReqs.get(msg.reqId);
      this.pendingReqs.delete(msg.reqId);
      if (pending) {
        const body = pending.chunks.length > 0 ? Buffer.concat(pending.chunks) : undefined;
        await this.proxyLocalHttp(msg.reqId, pending.method, pending.path, pending.headers, body);
      }
      return;
    }

    if (msg.kind === 'ws_open') {
      const targetUrl = `ws://127.0.0.1:${this.localPort}${msg.path.startsWith('/') ? msg.path : `/${msg.path}`}`;
      const localWs = new WebSocket(targetUrl, {
        headers: msg.headers.authorization ? { authorization: msg.headers.authorization } : undefined,
      });
      this.localSockets.set(msg.wsId, localWs);

      localWs.on('open', () => {
        this.send({ kind: 'ws_opened', wsId: msg.wsId });
      });
      localWs.on('message', (data, isBinary) => {
        this.send({
          kind: 'ws_frame',
          wsId: msg.wsId,
          data: isBinary ? Buffer.from(data as Buffer).toString('base64') : data.toString('utf8'),
          isBinary,
        });
      });
      localWs.on('close', (code, reason) => {
        this.localSockets.delete(msg.wsId);
        this.send({ kind: 'ws_close', wsId: msg.wsId, code, reason: reason.toString('utf8') });
      });
      localWs.on('error', () => {
        this.localSockets.delete(msg.wsId);
        this.send({ kind: 'ws_close', wsId: msg.wsId, code: 1011, reason: 'local_ws_error' });
      });
      return;
    }

    if (msg.kind === 'ws_frame') {
      const localWs = this.localSockets.get(msg.wsId);
      if (localWs && localWs.readyState === WebSocket.OPEN) {
        if (msg.isBinary) {
          localWs.send(Buffer.from(msg.data, 'base64'));
        } else {
          localWs.send(msg.data);
        }
      }
      return;
    }

    if (msg.kind === 'ws_close') {
      const localWs = this.localSockets.get(msg.wsId);
      if (localWs) {
        this.localSockets.delete(msg.wsId);
        try {
          localWs.close(msg.code || 1000, msg.reason);
        } catch {
          // ignore
        }
      }
    }
  }

  private proxyLocalHttp(
    reqId: string,
    method: string,
    reqPath: string,
    headers: Record<string, string>,
    body?: Buffer,
  ): Promise<void> {
    return new Promise((resolve) => {
      const forwardHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers || {})) {
        const lk = k.toLowerCase();
        if (lk === 'host' || lk === 'connection' || lk === 'transfer-encoding' || lk === 'content-length') continue;
        forwardHeaders[k] = v;
      }
      if (body) {
        forwardHeaders['content-length'] = String(body.length);
      }

      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: this.localPort,
          path: reqPath.startsWith('/') ? reqPath : `/${reqPath}`,
          method,
          headers: forwardHeaders,
        },
        (res) => {
          const resHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined) continue;
            resHeaders[k] = Array.isArray(v) ? v.join(', ') : v;
          }
          this.send({
            kind: 'http_res_start',
            reqId,
            status: res.statusCode || 200,
            headers: resHeaders,
          });
          res.on('data', (chunk: Buffer) => {
            // Send in <= 256KB chunks to keep tunnel responsive
            const step = 256 * 1024;
            for (let off = 0; off < chunk.length; off += step) {
              this.send({
                kind: 'http_res_chunk',
                reqId,
                chunkBase64: chunk.subarray(off, off + step).toString('base64'),
              });
            }
          });
          res.on('end', () => {
            this.send({ kind: 'http_res_end', reqId });
            resolve();
          });
        },
      );

      req.on('error', (err) => {
        this.send({ kind: 'http_res_error', reqId, message: err.message });
        resolve();
      });

      if (body && body.length > 0) {
        req.write(body);
      }
      req.end();
    });
  }
}
