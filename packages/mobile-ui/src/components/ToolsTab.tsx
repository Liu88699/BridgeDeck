import React, { useEffect, useState } from 'react';
import {
  Camera,
  ClipboardCopy,
  ClipboardPaste,
  Cpu,
  HardDrive,
  Lock,
  Moon,
  Power,
  RefreshCw,
  Send,
  Sun,
} from 'lucide-react';
import { SystemStats } from '@bridgedeck/shared';
import { api, PublicConfigResponse } from '../api/client';

interface ToolsTabProps {
  config: PublicConfigResponse;
  onRefreshConfig: () => Promise<void>;
  onToast: (msg: string) => void;
  onJumpToChat: () => void;
  onSendFileToVisual: (file: { workspaceId: string; relativePath: string; name: string }) => void;
}

export const ToolsTab: React.FC<ToolsTabProps> = ({
  config,
  onToast,
  onSendFileToVisual,
}) => {
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [clipText, setClipText] = useState('');
  const [shotUrl, setShotUrl] = useState('');
  const [wolMac, setWolMac] = useState('');

  const loadStats = async () => {
    try {
      setStats(await api.getStats());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadStats();
    const id = window.setInterval(() => void loadStats(), 6000);
    return () => window.clearInterval(id);
  }, []);

  const handleReadClip = async () => {
    try {
      const res = await api.readClipboard();
      setClipText(res.text);
      try {
        await navigator.clipboard.writeText(res.text);
      } catch {
        // ignore
      }
      onToast(res.text ? '已读取电脑剪贴板' : '电脑剪贴板为空');
    } catch (err) {
      onToast(`读取失败: ${(err as Error).message}`);
    }
  };

  const handlePushClip = async () => {
    if (!clipText.trim()) return onToast('请先输入文字');
    try {
      await api.writeClipboard(clipText);
      onToast('已推送到电脑剪贴板');
    } catch (err) {
      onToast(`推送失败: ${(err as Error).message}`);
    }
  };

  const handleScreenshot = async (sendToAi = false) => {
    try {
      if (sendToAi) {
        const saved = await api.saveScreenshotToWorkspace(config.workspaces[0].id);
        onSendFileToVisual({ workspaceId: saved.workspaceId, relativePath: saved.relativePath, name: saved.fileName });
        onToast('已保存截屏并带入适配软件');
        return;
      }
      const res = await fetch(api.buildAuthedUrl(`/api/screenshot?t=${Date.now()}`));
      if (!res.ok) throw new Error('截屏失败');
      const obj = URL.createObjectURL(await res.blob());
      setShotUrl((prev) => {
        if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return obj;
      });
    } catch (err) {
      onToast(`截屏失败: ${(err as Error).message}`);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-4 space-y-4 bg-[#070a10] text-xs">
      {/* 1. 电脑状态监控 */}
      <div className="p-4 rounded-[22px] glass-card space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Cpu className="w-4 h-4 text-sky-400" />
            <span>电脑状态</span>
          </div>
          <button onClick={() => void loadStats()} className="text-slate-400">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {stats ? (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-2xl bg-[#090d16] border border-white/[0.06]">
                <div className="flex justify-between text-slate-400">
                  <span>CPU</span>
                  <span className="text-sky-300 font-semibold">{stats.cpuUsagePercent}%</span>
                </div>
                <div className="mt-2 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-sky-400" style={{ width: `${stats.cpuUsagePercent}%` }} />
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-[#090d16] border border-white/[0.06]">
                <div className="flex justify-between text-slate-400">
                  <span>内存</span>
                  <span className="text-indigo-300 font-semibold">{stats.memoryPercent}%</span>
                </div>
                <div className="mt-2 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-indigo-400" style={{ width: `${stats.memoryPercent}%` }} />
                </div>
              </div>
            </div>
            {stats.disks.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {stats.disks.map((d) => (
                  <div key={d.mount} className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] text-slate-300">
                    <HardDrive className="w-3 h-3 text-slate-400" />
                    <span>{d.mount} 剩 {(d.freeBytes / 1024 / 1024 / 1024).toFixed(1)}G</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="text-slate-500">加载中…</div>
        )}
      </div>

      {/* 2. 双向剪贴板 */}
      <div className="p-4 rounded-[22px] glass-card space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <ClipboardCopy className="w-4 h-4 text-emerald-400" />
          <span>双向剪贴板</span>
        </div>
        <textarea
          rows={2}
          value={clipText}
          onChange={(e) => setClipText(e.target.value)}
          placeholder="输入文字推给电脑，或点下方读取电脑剪贴板…"
          className="w-full p-3 rounded-2xl bg-[#090d16] border border-white/[0.08] text-slate-100 resize-none"
        />
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => void handleReadClip()} className="py-2.5 rounded-xl glass-subtle text-slate-200 font-medium flex items-center justify-center gap-1.5 active:scale-95">
            <ClipboardCopy className="w-3.5 h-3.5" />
            <span>读电脑剪贴板</span>
          </button>
          <button onClick={() => void handlePushClip()} className="py-2.5 rounded-xl bg-white text-slate-950 font-semibold flex items-center justify-center gap-1.5 active:scale-95">
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>推到电脑</span>
          </button>
        </div>
      </div>

      {/* 3. 全屏截屏验视 */}
      <div className="p-4 rounded-[22px] glass-card space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Camera className="w-4 h-4 text-sky-400" />
          <span>截取电脑全屏</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => void handleScreenshot(false)} className="py-2.5 rounded-xl glass-subtle text-slate-200 font-medium flex items-center justify-center gap-1.5 active:scale-95">
            <Camera className="w-3.5 h-3.5" />
            <span>查看当前屏幕</span>
          </button>
          <button onClick={() => void handleScreenshot(true)} className="py-2.5 rounded-xl glass-subtle text-indigo-300 font-medium flex items-center justify-center gap-1.5 active:scale-95">
            <Send className="w-3.5 h-3.5" />
            <span>截屏传给软件</span>
          </button>
        </div>
        {shotUrl && <img src={shotUrl} alt="屏幕截图" className="w-full rounded-2xl border border-white/10" />}
      </div>

      {/* 4. 电源与远程控制 */}
      <div className="p-4 rounded-[22px] glass-card space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Power className="w-4 h-4 text-amber-400" />
          <span>电源与锁屏</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={async () => {
              const res = await api.setAntiSleep(!stats?.antiSleepEnabled);
              setStats((s) => (s ? { ...s, antiSleepEnabled: res.antiSleepEnabled } : s));
              onToast(res.antiSleepEnabled ? '已开启防休眠' : '已关闭防休眠');
            }}
            className={`py-2.5 rounded-xl border font-medium flex items-center justify-center gap-1.5 active:scale-95 ${
              stats?.antiSleepEnabled ? 'bg-amber-400/20 border-amber-400/50 text-amber-200' : 'glass-subtle text-slate-200'
            }`}
          >
            {stats?.antiSleepEnabled ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{stats?.antiSleepEnabled ? '防休眠已开' : '开启防休眠'}</span>
          </button>
          <button
            onClick={async () => {
              if (!window.confirm('确定立即锁定电脑屏幕吗？')) return;
              await api.lockScreen();
              onToast('已锁屏');
            }}
            className="py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 font-medium flex items-center justify-center gap-1.5 active:scale-95"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>远程锁屏</span>
          </button>
        </div>
        <div className="flex gap-1.5 pt-1">
          <input
            value={wolMac}
            onChange={(e) => setWolMac(e.target.value)}
            placeholder="局域网唤醒 MAC（如 AA:BB:CC:DD:EE:FF）"
            className="flex-1 px-3 py-2 rounded-xl bg-[#090d16] border border-white/10 text-white"
          />
          <button
            onClick={async () => {
              try {
                await api.sendWol(wolMac);
                onToast('已发送局域网唤醒包');
              } catch (err) {
                onToast(`唤醒失败: ${(err as Error).message}`);
              }
            }}
            className="px-3 py-2 rounded-xl glass-subtle text-sky-300 shrink-0"
          >
            唤醒
          </button>
        </div>
      </div>
    </div>
  );
};
