import React, { useEffect, useState } from 'react';
import { Globe, Laptop, Plus, Shield, Trash2, Wifi } from 'lucide-react';
import { AuditLogEntry } from '@bridgedeck/shared';
import { api, PublicConfigResponse, RoutePreference, SavedHostProfile } from '../api/client';

interface SettingsTabProps {
  config: PublicConfigResponse;
  hosts: SavedHostProfile[];
  activeHost: SavedHostProfile | null;
  activeRoute: 'lan' | 'relay' | 'same-origin';
  onSwitchHost: (host: SavedHostProfile) => Promise<void>;
  onUpdateHost: (host: SavedHostProfile) => Promise<void>;
  onDeleteHost: (hostId: string) => void;
  onOpenPairNew: () => void;
  onRefreshConfig: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  config,
  hosts,
  activeHost,
  activeRoute,
  onSwitchHost,
  onUpdateHost,
  onDeleteHost,
  onOpenPairNew,
  onRefreshConfig,
  onToast,
}) => {
  const [relayUrl, setRelayUrl] = useState(config.relay.serverUrl || '');
  const [relaySecret, setRelaySecret] = useState(config.relay.relaySecret || '');
  const [relayEnabled, setRelayEnabled] = useState(config.relay.enabled);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);

  useEffect(() => {
    setRelayUrl(config.relay.serverUrl || '');
    setRelaySecret(config.relay.relaySecret || '');
    setRelayEnabled(config.relay.enabled);
  }, [config]);

  useEffect(() => {
    void api.getAudit(30).then((r) => setLogs(r.logs)).catch(() => {});
  }, []);

  const handleSaveRelay = async () => {
    try {
      const res = await api.updateRelay({ enabled: relayEnabled, serverUrl: relayUrl, relaySecret });
      if (activeHost && res.relayPublicUrl) {
        await onUpdateHost({ ...activeHost, relayUrl: res.relayPublicUrl });
      }
      await onRefreshConfig();
      onToast('远程中继服务器配置已保存');
    } catch (err) {
      onToast(`保存失败: ${(err as Error).message}`);
    }
  };

  const handleRoutePrefChange = async (pref: RoutePreference) => {
    if (!activeHost) return;
    const next = { ...activeHost, routePref: pref };
    await onUpdateHost(next);
    await onSwitchHost(next);
    onToast(`连接方式已切换为：${pref === 'auto' ? '自动优选局域网' : pref === 'lan' ? '仅局域网直连' : '强制远程服务器'}`);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-4 space-y-4 bg-[#070a10] text-xs">
      {/* 1. 双模网络切换 */}
      <div className="p-4 rounded-[22px] glass-card space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Wifi className="w-4 h-4 text-emerald-400" />
            <span>连接方式与设备管理</span>
          </div>
          <button onClick={onOpenPairNew} className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-slate-950 font-semibold">
            <Plus className="w-3.5 h-3.5" />
            <span>添加电脑</span>
          </button>
        </div>

        <div className="p-3 rounded-2xl bg-[#090d16] border border-white/[0.06] space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">当前活跃链路</span>
            <span className="text-emerald-300 font-medium">
              {activeRoute === 'relay' ? '🌐 自建远程服务器' : '⚡ 本地局域网直连'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 break-all">{api.getBaseUrl()}</div>
        </div>

        {activeHost && (
          <div className="grid grid-cols-3 gap-1.5">
            {(['auto', 'lan', 'relay'] as RoutePreference[]).map((pref) => (
              <button
                key={pref}
                onClick={() => void handleRoutePrefChange(pref)}
                className={`py-2 rounded-xl border font-medium transition ${
                  activeHost.routePref === pref
                    ? 'bg-white text-slate-950 border-white'
                    : 'bg-white/[0.03] text-slate-300 border-white/[0.07]'
                }`}
              >
                {pref === 'auto' ? '自动优选' : pref === 'lan' ? '局域网' : '远程服务器'}
              </button>
            ))}
          </div>
        )}

        {hosts.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {hosts.map((h) => (
              <div
                key={h.id}
                className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                  h.id === activeHost?.id ? 'bg-indigo-500/12 border-indigo-400/40' : 'bg-white/[0.02] border-white/[0.06]'
                }`}
              >
                <button onClick={() => void onSwitchHost(h)} className="flex-1 text-left min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-white">
                    <Laptop className="w-3.5 h-3.5 text-sky-400" />
                    <span className="truncate">{h.name}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 truncate mt-0.5">{h.lanUrl || h.relayUrl}</div>
                </button>
                <button onClick={() => onDeleteHost(h.id)} className="text-slate-500 hover:text-rose-400 p-1">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. 自建远程中继服务器（域名） */}
      <div className="p-4 rounded-[22px] glass-card space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Globe className="w-4 h-4 text-sky-400" />
            <span>自建远程中继服务器</span>
          </div>
          <span className={config.relayConnected ? 'text-emerald-400' : 'text-slate-500'}>
            {config.relayConnected ? '已连通' : '未连接'}
          </span>
        </div>
        <label className="flex items-center gap-2 text-slate-300">
          <input type="checkbox" checked={relayEnabled} onChange={(e) => setRelayEnabled(e.target.checked)} />
          <span>启用出站中继（外出时用自己的域名连电脑）</span>
        </label>
        <input
          value={relayUrl}
          onChange={(e) => setRelayUrl(e.target.value)}
          placeholder="中继域名，如 https://bridge.yourdomain.com"
          className="w-full px-3 py-2.5 rounded-xl bg-[#090d16] border border-white/10 text-white"
        />
        <input
          value={relaySecret}
          onChange={(e) => setRelaySecret(e.target.value)}
          placeholder="服务器 .env 中设置的 RELAY_SECRET"
          type="password"
          className="w-full px-3 py-2.5 rounded-xl bg-[#090d16] border border-white/10 text-white"
        />
        <button onClick={() => void handleSaveRelay()} className="w-full py-2.5 rounded-xl bg-white text-slate-950 font-semibold">
          保存并连接
        </button>
      </div>

      {/* 3. 操作记录 */}
      <div className="p-4 rounded-[22px] glass-card space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Shield className="w-4 h-4 text-emerald-400" />
          <span>操作记录</span>
        </div>
        <div className="max-h-44 overflow-y-auto space-y-1.5">
          {logs.map((l) => (
            <div key={l.id} className="p-2.5 rounded-xl bg-[#090d16] border border-white/[0.05] text-[11px] flex justify-between gap-2">
              <span className="text-slate-300 break-all">{l.detail}</span>
              <span className="text-slate-500 shrink-0">{new Date(l.timestamp).toLocaleTimeString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
