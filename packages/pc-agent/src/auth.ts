import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { ConfigStore } from './config.js';
import { PairedDevice } from '@bridgedeck/shared';

export interface ActivePairingCode {
  code: string;
  expiresAt: number;
}

export interface AuthContext {
  isAdmin: boolean;
  deviceId: string;
  deviceName: string;
  readOnly: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export class AuthManager {
  private pairing: ActivePairingCode;

  constructor(private readonly store: ConfigStore) {
    this.pairing = this.rotatePairingCode();
  }

  rotatePairingCode(): ActivePairingCode {
    const code = String(crypto.randomInt(100000, 999999));
    this.pairing = {
      code,
      expiresAt: Date.now() + 15 * 60 * 1000, // 15 minutes
    };
    return this.pairing;
  }

  getPairingCode(): ActivePairingCode {
    if (Date.now() > this.pairing.expiresAt - 60_000) {
      return this.rotatePairingCode();
    }
    return this.pairing;
  }

  pairDevice(code: string, deviceName: string, platform: string): { token: string; device: Omit<PairedDevice, 'tokenHash'> } | null {
    const current = this.pairing;
    if (!code || code.trim() !== current.code || Date.now() > current.expiresAt) {
      this.store.appendAudit({
        action: 'device.pair',
        detail: `配对失败（配对码无效或已过期）：${deviceName}`,
        status: 'denied',
      });
      return null;
    }

    const token = `bd_${crypto.randomBytes(32).toString('hex')}`;
    const now = new Date().toISOString();
    const device: PairedDevice = {
      id: `mob-${crypto.randomBytes(4).toString('hex')}`,
      name: deviceName.trim() || 'Mobile Device',
      platform: platform.trim() || 'android',
      tokenHash: hashToken(token),
      createdAt: now,
      lastSeenAt: now,
      readOnly: false,
    };

    this.store.update((cfg) => {
      cfg.pairedDevices.push(device);
    });
    // Rotate pairing code after successful binding
    this.rotatePairingCode();

    this.store.appendAudit({
      deviceId: device.id,
      action: 'device.pair',
      detail: `新设备配对成功：${device.name} (${device.platform})`,
      status: 'ok',
    });

    const { tokenHash: _h, ...publicDevice } = device;
    return { token, device: publicDevice };
  }

  verifyToken(token: string | undefined): AuthContext | null {
    if (!token) return null;
    const cfg = this.store.get();
    if (token === cfg.adminSecret) {
      return {
        isAdmin: true,
        deviceId: 'desktop-admin',
        deviceName: `${cfg.deviceName} (本机桌面端)`,
        readOnly: false,
      };
    }
    const h = hashToken(token);
    const found = cfg.pairedDevices.find((d) => d.tokenHash === h);
    if (!found) return null;
    found.lastSeenAt = new Date().toISOString();
    return {
      isAdmin: false,
      deviceId: found.id,
      deviceName: found.name,
      readOnly: Boolean(found.readOnly),
    };
  }

  extractTokenFromRequest(req: Request): string | undefined {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      return header.slice(7).trim();
    }
    const q = req.query.token;
    if (typeof q === 'string' && q.trim()) {
      return q.trim();
    }
    const xAdmin = req.headers['x-bridgedeck-admin'];
    if (typeof xAdmin === 'string' && xAdmin.trim()) {
      return xAdmin.trim();
    }
    return undefined;
  }

  middleware = (req: Request, res: Response, next: NextFunction): void => {
    const token = this.extractTokenFromRequest(req);
    const auth = this.verifyToken(token);
    if (!auth) {
      res.status(401).json({ error: '未授权访问，请先通过手机扫码或配对码连接电脑。' });
      return;
    }
    req.auth = auth;
    next();
  };

  revokeDevice(deviceId: string): boolean {
    let removed = false;
    this.store.update((cfg) => {
      const before = cfg.pairedDevices.length;
      cfg.pairedDevices = cfg.pairedDevices.filter((d) => d.id !== deviceId);
      removed = cfg.pairedDevices.length !== before;
    });
    if (removed) {
      this.store.appendAudit({
        deviceId,
        action: 'device.revoke',
        detail: `已吊销设备授权：${deviceId}`,
        status: 'ok',
      });
    }
    return removed;
  }
}
