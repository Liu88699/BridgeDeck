import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, Laptop, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { ChatAttachment, SystemDialogInfo } from '@bridgedeck/shared';
import {
  api,
  BridgeApiClient,
  HostProbeStatus,
  loadActiveHostId,
  loadSavedHosts,
  normalizeBaseUrl,
  probeHostProfile,
  PublicConfigResponse,
  saveActiveHostId,
  SavedHostProfile,
  saveHosts,
} from './api/client';
import { DevicesHome } from './components/DevicesHome';
import { DeviceHub } from './components/DeviceHub';
import { RemoteScreenView } from './components/RemoteScreenView';
import { FilesTab } from './components/FilesTab';
import { AdaptedAppsView } from './components/AdaptedAppsView';
import { MyAiView } from './components/MyAiView';
import { ToolsTab } from './components/ToolsTab';
import { SettingsTab } from './components/SettingsTab';

type ScreenView = 'home' | 'hub' | 'remote' | 'files' | 'apps' | 'ai' | 'more';

export default function App() {
  const [hosts, setHosts] = useState<SavedHostProfile[]>(() => loadSavedHosts());
  const [activeHostId, setActiveHostId] = useState<string | null>(() => loadActiveHostId());
  const [statuses, setStatuses] = useState<Record<string, HostProbeStatus>>({});
  const [probing, setProbing] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);

  const [screen, setScreen] = useState<ScreenView>('home');
  const [moreTab, setMoreTab] = useState<'tools' | 'settings'>('tools');
  const [config, setConfig] = useState<PublicConfigResponse | null>(null);
  const [activeRoute, setActiveRoute] = useState<'lan' | 'relay' | 'same-origin'>('lan');
  const [wsConnected, setWsConnected] = useState(false);
  const [toast, setToast] = useState('');

  // Add Device / Pairing Sheet
  const [showAddModal, setShowAddModal] = useState(false);
  const [pairServerUrl, setPairServerUrl] = useState(() => {
    if (window.location.protocol.startsWith('http') && !window.location.hostname.includes('localhost')) {
      return window.location.origin;
    }
    return '';
  });
  const [pairRelayUrl, setPairRelayUrl] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [phoneName, setPhoneName] = useState('我的 Android 手机');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairError, setPairError] = useState('');

  // Cross-view handoffs
  const [pendingVisualFile, setPendingVisualFile] = useState<{ workspaceId: string; relativePath: string; name: string } | null>(null);
  const [pendingChatAtt, setPendingChatAtt] = useState<ChatAttachment | null>(null);

  // Global PC System Dialogs & UAC Alert Overlay (visible on EVERY mobile screen!)
  const [systemDialogs, setSystemDialogs] = useState<SystemDialogInfo[]>([]);
  const [dismissedDialogIds, setDismissedDialogIds] = useState<string[]>([]);
  const [dialogBusy, setDialogBusy] = useState(false);

  const activeHost = hosts.find((h) => h.id === activeHostId) || null;

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3000);
  };

  const probeAllHosts = async (list = hosts) => {
    if (list.length === 0) {
      setStatuses({});
      return;
    }
    setProbing(true);
    try {
      const entries = await Promise.all(list.map(async (h) => [h.id, await probeHostProfile(h)] as const));
      setStatuses(Object.fromEntries(entries));
    } finally {
      setProbing(false);
    }
  };

  const refreshConfig = async () => {
    const cfg = await api.getConfig();
    setConfig(cfg);
  };

  const openHost = async (host: SavedHostProfile) => {
    setConnectingId(host.id);
    try {
      const res = await api.resolveAndConnect(host);
      setActiveRoute(res.route);
      const cfg = await api.getConfig();
      setConfig(cfg);
      setActiveHostId(host.id);
      saveActiveHostId(host.id);
      setStatuses((prev) => ({ ...prev, [host.id]: { online: true, route: res.route } }));
      setScreen('hub');
      api.getSystemDialogs().then((d) => setSystemDialogs(d.dialogs || [])).catch(() => {});
    } catch (err) {
      setStatuses((prev) => ({ ...prev, [host.id]: { online: false } }));
      showToast(`设备当前休眠或无法连接：${(err as Error).message}`);
    } finally {
      setConnectingId(null);
    }
  };

  useEffect(() => {
    const unsubStatus = api.onWsStatus((ok) => setWsConnected(ok));
    const unsubEvt = api.onWsEvent((evt) => {
      if (evt.type === 'approval_required') {
        showToast(`⚠️ AI 请求批准：${evt.toolCall.name}`);
      } else if (evt.type === 'inbox_triggered') {
        showToast(`📥 自动收件箱触发「${evt.ruleName}」`);
      } else if (evt.type === 'system_dialogs') {
        const nextList = evt.dialogs || [];
        setSystemDialogs(nextList);
        // Clean up dismissed IDs once those dialogs actually closed on PC
        const activeIds = new Set(nextList.map((d) => d.id));
        setDismissedDialogIds((prev) => prev.filter((id) => activeIds.has(id)));
      }
    });
    const activeGlobalDialogs = systemDialogs.filter((d) => !dismissedDialogIds.includes(d.id));
  const currentGlobalDialog = activeGlobalDialogs[0] || null;

  const handleGlobalDialogAction = async (dlg: SystemDialogInfo, clickName: string) => {
    setDialogBusy(true);
    try {
      const res = await api.clickSystemDialog(dlg.hwnd, clickName);
      setSystemDialogs(res.dialogs || []);
      if (res.ok) {
        showToast(`已在电脑端点击「${clickName}」`);
      } else {
        showToast(res.error || '操作失败，请检查电脑端窗口');
      }
    } catch (err) {
      showToast(`操作失败：${(err as Error).message}`);
    } finally {
      setDialogBusy(false);
    }
  };

  return () => {
      unsubStatus();
      unsubEvt();
    };
  }, []);

  // On mount: check QR query params or probe all saved devices cleanly on Home screen
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qrPair = params.get('pair');
    const qrRelay = params.get('relay');
    if (qrPair) {
      setPairCode(qrPair);
      if (window.location.protocol.startsWith('http')) {
        setPairServerUrl(window.location.origin);
      }
      if (qrRelay) setPairRelayUrl(qrRelay);
      setShowAddModal(true);
    }
    void probeAllHosts(hosts);
  }, []);

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairError('');
    setPairingBusy(true);
    try {
      const primary = normalizeBaseUrl(pairServerUrl);
      const res = await BridgeApiClient.pairWithServer(primary, pairCode, phoneName, 'android');
      const lanUrl = res.pc.lanUrls[0] || primary;
      const relayUrl = normalizeBaseUrl(pairRelayUrl || res.pc.relayPublicUrl || '');
      const newHost: SavedHostProfile = {
        id: `host-${res.pc.deviceId}`,
        deviceId: res.pc.deviceId,
        name: res.pc.deviceName,
        lanUrl: primary.includes('/d/') ? lanUrl : primary,
        relayUrl: primary.includes('/d/') ? primary : relayUrl,
        token: res.token,
        routePref: 'auto',
        lastOnlineAt: new Date().toISOString(),
      };
      const nextHosts = [...hosts.filter((h) => h.id !== newHost.id), newHost];
      setHosts(nextHosts);
      saveHosts(nextHosts);
      setShowAddModal(false);
      setPairCode('');
      if (window.location.search) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      await probeAllHosts(nextHosts);
      showToast(`已成功添加设备：${newHost.name}`);
    } catch (err) {
      setPairError((err as Error).message);
    } finally {
      setPairingBusy(false);
    }
  };

  const handleDeleteHost = (host: SavedHostProfile) => {
    if (!window.confirm(`确定移除已配对设备「${host.name}」吗？`)) return;
    const next = hosts.filter((h) => h.id !== host.id);
    setHosts(next);
    saveHosts(next);
    if (activeHostId === host.id) {
      setActiveHostId(null);
      saveActiveHostId(null);
      setConfig(null);
      setScreen('home');
    }
    showToast(`已移除设备 ${host.name}`);
  };

  const activeGlobalDialogs = systemDialogs.filter((d) => !dismissedDialogIds.includes(d.id));
  const currentGlobalDialog = activeGlobalDialogs[0] || null;

  const handleGlobalDialogAction = async (dlg: SystemDialogInfo, clickName: string) => {
    setDialogBusy(true);
    try {
      const res = await api.clickSystemDialog(dlg.hwnd, clickName);
      setSystemDialogs(res.dialogs || []);
      if (res.ok) {
        showToast(`已在电脑端点击「${clickName}」`);
      } else {
        showToast(res.error || '操作失败，请检查电脑端窗口');
      }
    } catch (err) {
      showToast(`操作失败：${(err as Error).message}`);
    } finally {
      setDialogBusy(false);
    }
  };

  return (
    <div className="h-full w-full bg-[#070a10] overflow-hidden">
      {/* Level 1: 主界面 — 只有「我的设备」（当前连接设备 / 休眠设备 / 添加设备） */}
      {screen === 'home' && (
        <DevicesHome
          hosts={hosts}
          statuses={statuses}
          probing={probing}
          connectingId={connectingId}
          onRefreshStatus={() => probeAllHosts(hosts)}
          onOpenHost={openHost}
          onAddDevice={() => {
            setPairError('');
            setShowAddModal(true);
          }}
          onDeleteHost={handleDeleteHost}
        />
      )}

      {/* Level 2: 进入设备后 — 四大入口：远程桌面 · 电脑文件 · 适配软件 · 我的 AI */}
      {screen === 'hub' && config && (
        <DeviceHub
          config={config}
          activeRoute={activeRoute}
          wsConnected={wsConnected}
          onBack={() => {
            setScreen('home');
            void probeAllHosts(hosts);
          }}
          onEnterRemoteDesktop={() => setScreen('remote')}
          onEnterFiles={() => setScreen('files')}
          onEnterAdaptedApps={() => setScreen('apps')}
          onEnterMyAi={() => setScreen('ai')}
          onEnterMore={() => setScreen('more')}
        />
      )}

      {/* Level 3-0: 远程桌面（屏幕放大平移 + 虚拟鼠标 + 电脑虚拟键盘） */}
      {screen === 'remote' && config && (
        <RemoteScreenView
          deviceName={config.deviceName}
          onBack={() => setScreen('hub')}
          onToast={showToast}
        />
      )}

      {/* Level 3A: 电脑文件 */}
      {screen === 'files' && config && (
        <FilesTab
          config={config}
          onBack={() => setScreen('hub')}
          onToast={showToast}
          onSendFileToVisual={(file) => {
            setPendingVisualFile(file);
            setScreen('apps');
            showToast(`已带入文件 ${file.name} 到适配软件`);
          }}
          onSendFileToChat={(file) => {
            setPendingChatAtt({
              id: `pc-${Date.now()}`,
              name: file.name,
              workspaceId: file.workspaceId,
              relativePath: file.relativePath,
              mimeType: file.mimeType,
              size: file.size,
              isImage: file.mimeType.startsWith('image/'),
            });
            setScreen('ai');
            showToast(`已带入文件 ${file.name} 到我的 AI`);
          }}
        />
      )}

      {/* Level 3B: 适配软件（已适配软件列表 + 脚本导入） */}
      {screen === 'apps' && config && (
        <AdaptedAppsView
          config={config}
          onBack={() => setScreen('hub')}
          onRefreshConfig={refreshConfig}
          onToast={showToast}
          pendingFile={pendingVisualFile}
          onClearPendingFile={() => setPendingVisualFile(null)}
        />
      )}

      {/* Level 3C: 我的 AI（适配好的 AI 列表 + 主流 AI 对话框） */}
      {screen === 'ai' && config && (
        <MyAiView
          config={config}
          onBack={() => setScreen('hub')}
          onRefreshConfig={refreshConfig}
          onToast={showToast}
          incomingAttachment={pendingChatAtt}
          onClearIncomingAttachment={() => setPendingChatAtt(null)}
        />
      )}

      {/* Secondary Device Utilities & Network Settings (Accessible from Device Hub top-right icon) */}
      {screen === 'more' && config && (
        <div className="h-full flex flex-col bg-[#070a10] safe-top safe-bottom">
          <header className="px-4 pt-3 pb-2.5 flex items-center justify-between border-b border-white/[0.06] shrink-0">
            <button
              onClick={() => setScreen('hub')}
              className="flex items-center gap-1 pl-2 pr-3 py-1.5 rounded-full glass-subtle text-xs font-medium text-slate-200 active:scale-95"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>返回</span>
            </button>
            <div className="flex p-1 rounded-full bg-white/[0.05] border border-white/[0.07] text-xs">
              <button
                onClick={() => setMoreTab('tools')}
                className={`px-3.5 py-1 rounded-full font-medium transition ${moreTab === 'tools' ? 'bg-white text-slate-950' : 'text-slate-300'}`}
              >
                快捷工具
              </button>
              <button
                onClick={() => setMoreTab('settings')}
                className={`px-3.5 py-1 rounded-full font-medium transition ${moreTab === 'settings' ? 'bg-white text-slate-950' : 'text-slate-300'}`}
              >
                网络与设置
              </button>
            </div>
            <div className="w-12" />
          </header>
          <div className="flex-1 overflow-hidden">
            {moreTab === 'tools' ? (
              <ToolsTab
                config={config}
                onRefreshConfig={refreshConfig}
                onToast={showToast}
                onJumpToChat={() => setScreen('ai')}
                onSendFileToVisual={(file) => {
                  setPendingVisualFile(file);
                  setScreen('apps');
                }}
              />
            ) : (
              <SettingsTab
                config={config}
                hosts={hosts}
                activeHost={activeHost}
                activeRoute={activeRoute}
                onSwitchHost={openHost}
                onUpdateHost={async (updated) => {
                  const next = hosts.map((h) => (h.id === updated.id ? updated : h));
                  setHosts(next);
                  saveHosts(next);
                }}
                onDeleteHost={(id) => {
                  const target = hosts.find((h) => h.id === id);
                  if (target) handleDeleteHost(target);
                }}
                onOpenPairNew={() => setShowAddModal(true)}
                onRefreshConfig={refreshConfig}
                onToast={showToast}
              />
            )}
          </div>
        </div>
      )}

      {/* Add Device Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-[#101624] border border-white/10 rounded-[28px] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center">
                  <Laptop className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">添加电脑设备</h2>
                  <p className="text-[11px] text-slate-400">输入电脑端显示的局域网地址或自建域名</p>
                </div>
              </div>
              <button onClick={() => setShowAddModal(false)} className="w-8 h-8 rounded-full bg-white/[0.06] flex items-center justify-center text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handlePairSubmit(e)} className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">电脑局域网地址 / 自建中继地址</span>
                <input
                  value={pairServerUrl}
                  onChange={(e) => setPairServerUrl(e.target.value)}
                  placeholder="http://192.168.x.x:19680"
                  required
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#090d16] border border-white/10 text-white text-sm focus:outline-none focus:border-indigo-400"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">6 位安全配对码</span>
                <input
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value)}
                  placeholder="输入电脑 BridgeDeck 显示的 6 位数字"
                  required
                  inputMode="numeric"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#090d16] border border-white/10 text-white text-center text-lg font-mono tracking-[0.35em] focus:outline-none focus:border-indigo-400"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">可选：远程域名中继备用地址（外出自动切换）</span>
                <input
                  value={pairRelayUrl}
                  onChange={(e) => setPairRelayUrl(e.target.value)}
                  placeholder="https://bridge.yourdomain.com/d/pc-xxxx"
                  className="w-full px-3.5 py-2 rounded-2xl bg-[#090d16] border border-white/[0.07] text-slate-200"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-slate-400">本机名称</span>
                <input
                  value={phoneName}
                  onChange={(e) => setPhoneName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-2xl bg-[#090d16] border border-white/[0.07] text-slate-200"
                />
              </label>

              {pairError && <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-300">{pairError}</div>}

              <button
                type="submit"
                disabled={pairingBusy}
                className="w-full py-3 rounded-2xl bg-white text-slate-950 font-semibold text-sm active:scale-[0.985] disabled:opacity-50"
              >
                {pairingBusy ? '正在安全配对…' : '确认添加设备'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Global PC System Popup & UAC Alert Modal (Appears on EVERY Screen!) */}
      {currentGlobalDialog && screen !== 'home' && (
        <div className="fixed inset-0 z-[90] bg-black/78 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-w-sm rounded-[26px] border p-5 shadow-2xl space-y-4 ${
              currentGlobalDialog.kind === 'uac'
                ? 'bg-[#171625] border-amber-400/50'
                : 'bg-[#12192b] border-sky-400/45'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 mt-0.5 ${
                  currentGlobalDialog.kind === 'uac'
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-300'
                    : 'bg-sky-500/20 border-sky-400/40 text-sky-300'
                }`}
              >
                {currentGlobalDialog.kind === 'uac' ? (
                  <ShieldAlert className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[11px] font-bold ${
                      currentGlobalDialog.kind === 'uac' ? 'text-amber-300' : 'text-sky-300'
                    }`}
                  >
                    全局电脑弹窗 · {currentGlobalDialog.appName}
                  </span>
                  {activeGlobalDialogs.length > 1 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-slate-300 shrink-0">
                      1 / {activeGlobalDialogs.length}
                    </span>
                  )}
                </div>
                <h3 className="text-[15px] font-bold text-white mt-1 leading-snug">
                  {currentGlobalDialog.title}
                </h3>
              </div>
            </div>

            {currentGlobalDialog.detail && (
              <div className="rounded-2xl bg-black/30 border border-white/[0.07] px-3.5 py-2.5 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed max-h-44 overflow-y-auto">
                {currentGlobalDialog.detail}
              </div>
            )}

            {currentGlobalDialog.canRemoteClick && currentGlobalDialog.actions.length > 0 ? (
              <div className="flex items-center gap-2 flex-wrap">
                {currentGlobalDialog.actions.map((act) => (
                  <button
                    key={act.clickName}
                    disabled={dialogBusy}
                    onClick={() => void handleGlobalDialogAction(currentGlobalDialog, act.clickName)}
                    className={`flex-1 min-w-[84px] py-2.5 px-3 rounded-2xl text-xs font-bold active:scale-95 transition disabled:opacity-50 ${
                      act.primary
                        ? 'bg-sky-400 text-slate-950 shadow-lg shadow-sky-900/40'
                        : act.danger
                          ? 'bg-rose-500/20 border border-rose-400/45 text-rose-200'
                          : 'bg-white/10 border border-white/15 text-white'
                    }`}
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
                Windows UAC 运行在隔离的安全桌面中，受系统权限保护，无法由便携软件远程代点「是 / 否」。在电脑前处理完毕后，本提示会自动消失。
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                disabled={dialogBusy}
                onClick={async () => {
                  setDialogBusy(true);
                  try {
                    const res = await api.getSystemDialogs();
                    setSystemDialogs(res.dialogs || []);
                  } finally {
                    setDialogBusy(false);
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-white/[0.06] text-[11px] text-slate-300 flex items-center gap-1 active:scale-95"
              >
                <RefreshCw className={`w-3 h-3 ${dialogBusy ? 'animate-spin' : ''}`} />
                <span>重新检测</span>
              </button>
              <button
                onClick={() =>
                  setDismissedDialogIds((prev) =>
                    prev.includes(currentGlobalDialog.id) ? prev : [...prev, currentGlobalDialog.id],
                  )
                }
                className="px-3.5 py-1.5 rounded-xl bg-white/[0.08] text-[11px] text-slate-200 font-medium active:scale-95"
              >
                {currentGlobalDialog.kind === 'uac' ? '我知道了（暂缓提示）' : '暂缓本地提示'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed top-12 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#151c2c]/95 border border-white/15 text-xs text-white shadow-2xl max-w-[88vw] text-center backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  );
}
