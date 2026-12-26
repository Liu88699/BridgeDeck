import os from 'node:os';
import dgram from 'node:dgram';
import { execFile, spawn, ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { SystemStats } from '@bridgedeck/shared';

const execFileAsync = promisify(execFile);

export class SystemExtension {
  private lastCpuInfo = os.cpus();
  private lastCpuPercent = 0;
  private antiSleepProc: ChildProcess | null = null;

  getLanUrls(port: number): string[] {
    const ifaces = os.networkInterfaces();
    const urls: string[] = [];
    for (const [name, addrs] of Object.entries(ifaces)) {
      if (!addrs) continue;
      for (const addr of addrs) {
        if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
          // Prefer LAN interfaces over virtual adapters
          const url = `http://${addr.address}:${port}`;
          if (name.toLowerCase().includes('tun') || name.toLowerCase().includes('vethernet')) {
            urls.push(url);
          } else {
            urls.unshift(url);
          }
        }
      }
    }
    return urls.length > 0 ? urls : [`http://127.0.0.1:${port}`];
  }

  private sampleCpuPercent(): number {
    const current = os.cpus();
    let idleDiff = 0;
    let totalDiff = 0;
    for (let i = 0; i < current.length; i++) {
      const prev = this.lastCpuInfo[i] || current[i];
      const cur = current[i];
      const prevTotal = prev.times.user + prev.times.nice + prev.times.sys + prev.times.idle + prev.times.irq;
      const curTotal = cur.times.user + cur.times.nice + cur.times.sys + cur.times.idle + cur.times.irq;
      totalDiff += curTotal - prevTotal;
      idleDiff += cur.times.idle - prev.times.idle;
    }
    this.lastCpuInfo = current;
    if (totalDiff > 0) {
      this.lastCpuPercent = Math.max(0, Math.min(100, Math.round(((totalDiff - idleDiff) / totalDiff) * 100)));
    }
    return this.lastCpuPercent;
  }

  private async getDisks(): Promise<SystemStats['disks']> {
    try {
      if (process.platform === 'win32') {
        const ps =
          'Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null -and ($_.Used + $_.Free) -gt 0 } | ForEach-Object { "$($_.Name):|$($_.Used + $_.Free)|$($_.Free)" }';
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
          timeout: 5000,
        });
        return stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => {
            const [mount, totalStr, freeStr] = line.split('|');
            const totalBytes = Number(totalStr) || 0;
            const freeBytes = Number(freeStr) || 0;
            const usedPercent = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0;
            return { mount, totalBytes, freeBytes, usedPercent };
          });
      }
      const { stdout } = await execFileAsync('df', ['-kP'], { timeout: 5000 });
      return stdout
        .split(/\r?\n/)
        .slice(1)
        .filter(Boolean)
        .slice(0, 6)
        .map((line) => {
          const parts = line.trim().split(/\s+/);
          const totalBytes = (Number(parts[1]) || 0) * 1024;
          const freeBytes = (Number(parts[3]) || 0) * 1024;
          const mount = parts[5] || '/';
          const usedPercent = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0;
          return { mount, totalBytes, freeBytes, usedPercent };
        });
    } catch {
      return [];
    }
  }

  private async getGpu(): Promise<SystemStats['gpu'] | undefined> {
    try {
      const { stdout } = await execFileAsync(
        'nvidia-smi',
        ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'],
        { timeout: 3000 },
      );
      const first = stdout.trim().split(/\r?\n/)[0];
      if (!first) return undefined;
      const [name, util, memUsed, memTotal, temp] = first.split(',').map((s) => s.trim());
      return {
        name,
        utilizationPercent: Number(util) || 0,
        memoryUsedMB: Number(memUsed) || 0,
        memoryTotalMB: Number(memTotal) || 0,
        temperatureC: Number(temp) || 0,
      };
    } catch {
      return undefined;
    }
  }

  async getStats(port: number, relayConnected: boolean, activeAgents: number): Promise<SystemStats> {
    const cpus = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const [disks, gpu] = await Promise.all([this.getDisks(), this.getGpu()]);
    return {
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      uptimeSeconds: Math.round(os.uptime()),
      cpuUsagePercent: this.sampleCpuPercent(),
      cpuModel: cpus[0]?.model || 'Unknown CPU',
      cpuCores: cpus.length,
      memoryTotalBytes: totalMem,
      memoryUsedBytes: usedMem,
      memoryPercent: Math.round((usedMem / totalMem) * 100),
      disks,
      gpu,
      antiSleepEnabled: this.antiSleepProc !== null,
      relayConnected,
      lanUrls: this.getLanUrls(port),
      activeAgents,
    };
  }

  setAntiSleep(enabled: boolean): boolean {
    if (!enabled) {
      if (this.antiSleepProc) {
        this.antiSleepProc.kill();
        this.antiSleepProc = null;
      }
      return false;
    }
    if (this.antiSleepProc) return true;
    if (process.platform === 'win32') {
      const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SleepControl {
  [DllImport("kernel32.dll")]
  public static extern uint SetThreadExecutionState(uint esFlags);
}
"@
while ($true) {
  [SleepControl]::SetThreadExecutionState(0x80000001 -bor 0x00000002) | Out-Null
  Start-Sleep -Seconds 30
}
`;
      this.antiSleepProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        stdio: 'ignore',
        windowsHide: true,
      });
      this.antiSleepProc.on('exit', () => {
        this.antiSleepProc = null;
      });
      return true;
    }
    return false;
  }

  async lockScreen(): Promise<void> {
    if (process.platform === 'win32') {
      await execFileAsync('rundll32.exe', ['user32.dll,LockWorkStation'], { timeout: 5000 });
    } else if (process.platform === 'darwin') {
      await execFileAsync('pmset', ['displaysleepnow'], { timeout: 5000 });
    } else {
      await execFileAsync('loginctl', ['lock-session'], { timeout: 5000 });
    }
  }

  async sendWakeOnLan(macAddress: string, broadcastIp = '255.255.255.255'): Promise<void> {
    const hex = macAddress.replace(/[^a-fA-F0-9]/g, '');
    if (hex.length !== 12) {
      throw new Error('MAC 地址格式不正确（应为 12 位十六进制，如 AA:BB:CC:DD:EE:FF）');
    }
    const macBuf = Buffer.from(hex, 'hex');
    const packet = Buffer.alloc(6 + 16 * 6, 0xff);
    for (let i = 0; i < 16; i++) {
      macBuf.copy(packet, 6 + i * 6);
    }
    await new Promise<void>((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      socket.once('error', (err) => {
        socket.close();
        reject(err);
      });
      socket.bind(() => {
        socket.setBroadcast(true);
        socket.send(packet, 0, packet.length, 9, broadcastIp, (err) => {
          socket.close();
          if (err) reject(err);
          else resolve();
        });
      });
    });
  }

  cleanup(): void {
    this.setAntiSleep(false);
  }
}
