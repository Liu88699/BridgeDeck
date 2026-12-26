import React from 'react';
import {
  ChevronRight,
  Globe,
  Laptop,
  Moon,
  Plus,
  RefreshCw,
  Trash2,
  Wifi,
  Zap,
} from 'lucide-react';
import { HostProbeStatus, SavedHostProfile } from '../api/client';

interface DevicesHomeProps {
  hosts: SavedHostProfile[];
  statuses: Record<string, HostProbeStatus>;
  probing: boolean;
  connectingId: string | null;
  onRefreshStatus: () => Promise<void>;
  onOpenHost: (host: SavedHostProfile) => Promise<void>;
  onAddDevice: () => void;
  onDeleteHost: (host: SavedHostProfile) => void;
}

export const DevicesHome: React.FC<DevicesHomeProps> = ({
  hosts,
  statuses,
  probing,
  connectingId,
  onRefreshStatus,
  onOpenHost,
  onAddDevice,
  onDeleteHost,
}) => {
  const onlineHosts = hosts.filter((h) => statuses[h.id]?.online);
  const sleepingHosts = hosts.filter((h) => !statuses[h.id]?.online);

  return (
    <div className="min-h-full bg-[#070a10] text-slate-100 flex flex-col safe-top safe-bottom">
      {/* Minimal Header */}
      <header className="px-5 pt-4 pb-3 flex items-center justify-between">
        <div>
          <p className="text-[11px] font-medium tracking-[0.16em] uppercase text-indigo-400/90">BridgeDeck</p>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-0.5">我的设备</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void onRefreshStatus()}
            disabled={probing}
            className="w-10 h-10 rounded-full glass-subtle flex items-center justify-center text-slate-300 active:scale-95 transition"
            title="刷新设备状态"
          >
            <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin text-indigo-400' : ''}`} />
          </button>
          <button
            onClick={onAddDevice}
            className="w-10 h-10 rounded-full bg-white text-slate-950 flex items-center justify-center shadow-lg shadow-white/10 active:scale-95 transition"
            title="添加设备"
          >
            <Plus className="w-5 h-5 stroke-[2.5]" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 py-3 space-y-7">
        {/* Section 1: Currently Connected / Online Devices */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
              <h2 className="text-xs font-semibold tracking-wide text-slate-300">当前连接的设备</h2>
            </div>
            <span className="text-[11px] text-slate-500">{onlineHosts.length} 台在线</span>
          </div>

          {onlineHosts.length > 0 ? (
            <div className="space-y-3">
              {onlineHosts.map((host) => {
                const st = statuses[host.id];
                const isConnecting = connectingId === host.id;
                return (
                  <div
                    key={host.id}
                    onClick={() => void onOpenHost(host)}
                    className="group relative rounded-[24px] p-4 glass-card cursor-pointer active:scale-[0.985] transition overflow-hidden"
                  >
                    {/* Subtle ambient glow */}
                    <div className="pointer-events-none absolute -right-10 -top-10 w-36 h-36 rounded-full bg-indigo-500/15 blur-2xl" />

                    <div className="relative flex items-center gap-3.5">
                      <div className="w-13 h-13 rounded-2xl bg-gradient-to-br from-indigo-500/90 via-indigo-600 to-cyan-500 flex items-center justify-center shadow-lg shadow-indigo-950/60 shrink-0">
                        <Laptop className="w-6 h-6 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-white truncate">{host.name}</h3>
                        </div>
                        <div className="flex items-center gap-2 mt-1.5 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                              st?.route === 'relay'
                                ? 'bg-sky-500/15 text-sky-300 border border-sky-400/25'
                                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'
                            }`}
                          >
                            {st?.route === 'relay' ? <Globe className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
                            <span>{st?.route === 'relay' ? '远程服务器已连' : '局域网高速直连'}</span>
                          </span>
                          {st?.latencyMs !== undefined && (
                            <span className="text-slate-500 font-mono">{st.latencyMs}ms</span>
                          )}
                        </div>
                      </div>
                      <div className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center text-slate-300 shrink-0">
                        {isConnecting ? (
                          <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
                        ) : (
                          <ChevronRight className="w-5 h-5" />
                        )}
                      </div>
                    </div>

                    <div className="relative mt-3.5 pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-slate-400">
                      <span>远程桌面 · 文件管理 · 适配软件 · 我的 AI</span>
                      <span className="text-indigo-300 font-medium">点击进入</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[24px] p-6 glass-subtle text-center space-y-2">
              <div className="w-11 h-11 mx-auto rounded-2xl bg-slate-800/70 flex items-center justify-center text-slate-400">
                <Laptop className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-200">
                {probing ? '正在搜索已连接的电脑...' : '当前暂无在线设备'}
              </p>
              <p className="text-xs text-slate-500">请确认电脑已打开 BridgeDeck，或点击下方添加设备</p>
            </div>
          )}
        </section>

        {/* Section 2: Sleeping / Offline Devices */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Moon className="w-3.5 h-3.5 text-slate-500" />
              <h2 className="text-xs font-semibold tracking-wide text-slate-400">休眠设备</h2>
            </div>
            <span className="text-[11px] text-slate-600">{sleepingHosts.length} 台</span>
          </div>

          {sleepingHosts.length > 0 ? (
            <div className="space-y-2.5">
              {sleepingHosts.map((host) => (
                <div
                  key={host.id}
                  className="rounded-[22px] p-4 bg-[#0d111a] border border-white/[0.06] flex items-center gap-3.5"
                >
                  <div className="w-11 h-11 rounded-2xl bg-slate-800/80 border border-white/[0.05] flex items-center justify-center text-slate-500 shrink-0">
                    <Laptop className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-slate-300 truncate">{host.name}</div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      休眠或离线 · {host.lanUrl || host.relayUrl}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => void onOpenHost(host)}
                      className="px-3 py-1.5 rounded-full bg-white/[0.06] text-slate-200 text-xs font-medium active:scale-95 transition flex items-center gap-1"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>重连</span>
                    </button>
                    <button
                      onClick={() => onDeleteHost(host)}
                      className="w-8 h-8 rounded-full bg-white/[0.04] text-slate-500 hover:text-rose-400 flex items-center justify-center active:scale-95"
                      title="移除设备"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[20px] px-4 py-3.5 bg-[#0c1018] border border-white/[0.04] flex items-center gap-3 text-xs text-slate-500">
              <Moon className="w-4 h-4 text-slate-600 shrink-0" />
              <span>暂无休眠设备，离线或锁屏休眠的已绑定电脑会自动归类到这里</span>
            </div>
          )}
        </section>

        {/* Section 3: Add Device Card */}
        <section className="pt-1 pb-4">
          <button
            onClick={onAddDevice}
            className="w-full rounded-[24px] p-4 border border-dashed border-slate-700/90 bg-white/[0.02] hover:bg-white/[0.04] active:scale-[0.985] transition flex items-center justify-center gap-2.5 text-slate-200"
          >
            <div className="w-8 h-8 rounded-full bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
              <Plus className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div className="text-left">
              <div className="text-sm font-semibold">添加设备</div>
              <div className="text-[11px] text-slate-500">输入电脑局域网地址或自建域名 + 6 位配对码</div>
            </div>
          </button>
        </section>
      </main>
    </div>
  );
};
