import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Gamepad2,
  Globe,
  Monitor,
  SlidersHorizontal,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { PublicConfigResponse } from '../api/client';

interface DeviceHubProps {
  config: PublicConfigResponse;
  activeRoute: 'lan' | 'relay' | 'same-origin';
  wsConnected: boolean;
  onBack: () => void;
  onEnterRemoteDesktop: () => void;
  onEnterFiles: () => void;
  onEnterAdaptedApps: () => void;
  onEnterMyAi: () => void;
  onEnterMore: () => void;
}

export const DeviceHub: React.FC<DeviceHubProps> = ({
  config,
  activeRoute,
  wsConnected,
  onBack,
  onEnterRemoteDesktop,
  onEnterFiles,
  onEnterAdaptedApps,
  onEnterMyAi,
  onEnterMore,
}) => {
  const workspaceCount = config.workspaces?.length || 0;
  const scriptList = config.appScripts || [];
  const adaptedCount = scriptList.length;
  const aiCount = scriptList.filter((s) => s.category === 'ai' || s.category === 'both').length || 1;

  return (
    <div className="min-h-full bg-[#070a10] text-slate-100 flex flex-col safe-top safe-bottom">
      {/* Clean Top Bar */}
      <header className="px-4 pt-3 pb-3 flex items-center justify-between">
        <button
          onClick={onBack}
          className="flex items-center gap-1 pl-2 pr-3 py-2 rounded-full glass-subtle text-xs font-medium text-slate-200 active:scale-95 transition"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>我的设备</span>
        </button>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
              wsConnected
                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/12 border-rose-500/30 text-rose-300'
            }`}
          >
            {wsConnected ? (
              activeRoute === 'relay' ? <Globe className="w-3 h-3" /> : <Wifi className="w-3 h-3" />
            ) : (
              <WifiOff className="w-3 h-3" />
            )}
            <span>{wsConnected ? (activeRoute === 'relay' ? '远程中继' : '局域网直连') : '重连中'}</span>
          </span>

          <button
            onClick={onEnterMore}
            className="w-9 h-9 rounded-full glass-subtle flex items-center justify-center text-slate-300 active:scale-95 transition"
            title="工具与网络设置"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Device Hero Title */}
      <div className="px-5 pt-2 pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-white truncate">{config.deviceName}</h1>
        <p className="text-xs text-slate-400 mt-1">选择你要管理或操控的模块</p>
      </div>

      {/* Four Primary Modules: 远程桌面 · 电脑文件 · 适配软件 · 我的 AI */}
      <main className="flex-1 overflow-y-auto px-5 pb-6 space-y-3.5">
        {/* 0. 远程桌面 */}
        <button
          onClick={onEnterRemoteDesktop}
          className="w-full text-left relative rounded-[26px] p-5 glass-card active:scale-[0.985] transition overflow-hidden"
        >
          <div className="pointer-events-none absolute -right-8 -top-8 w-36 h-36 rounded-full bg-amber-500/15 blur-2xl" />
          <div className="relative flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 flex items-center justify-center shadow-lg shadow-orange-950/60 shrink-0">
              <Monitor className="w-7 h-7 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">远程桌面</h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-medium">
                  屏幕缩放 · 虚拟键鼠
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                实时查看电脑屏幕并双指无级放大（1x~4x），支持触控板虚拟鼠标与全功能电脑键盘
              </p>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </div>
        </button>

        {/* 1. 电脑文件 */}
        <button
          onClick={onEnterFiles}
          className="w-full text-left relative rounded-[26px] p-5 glass-card active:scale-[0.985] transition overflow-hidden"
        >
          <div className="pointer-events-none absolute -right-8 -top-8 w-36 h-36 rounded-full bg-sky-500/15 blur-2xl" />
          <div className="relative flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-lg shadow-sky-950/60 shrink-0">
              <FolderOpen className="w-7 h-7 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">电脑文件</h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 font-medium">
                  {workspaceCount} 个目录
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                浏览、预览、编辑与下载电脑文件，支持拍照与大文件分片直传
              </p>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </div>
        </button>

        {/* 2. 适配软件 */}
        <button
          onClick={onEnterAdaptedApps}
          className="w-full text-left relative rounded-[26px] p-5 glass-card active:scale-[0.985] transition overflow-hidden"
        >
          <div className="pointer-events-none absolute -right-8 -top-8 w-36 h-36 rounded-full bg-violet-500/15 blur-2xl" />
          <div className="relative flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-950/60 shrink-0">
              <Gamepad2 className="w-7 h-7 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">适配软件</h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 font-medium">
                  {adaptedCount} 个已适配
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                通过后台 UIA 脚本自动对齐按键与界面的电脑软件，支持跨电脑导入与 AI 自动适配
              </p>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </div>
        </button>

        {/* 3. 我的 AI */}
        <button
          onClick={onEnterMyAi}
          className="w-full text-left relative rounded-[26px] p-5 glass-card active:scale-[0.985] transition overflow-hidden"
        >
          <div className="pointer-events-none absolute -right-8 -top-8 w-36 h-36 rounded-full bg-emerald-500/15 blur-2xl" />
          <div className="relative flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-400 via-teal-500 to-cyan-600 flex items-center justify-center shadow-lg shadow-teal-950/60 shrink-0">
              <Sparkles className="w-7 h-7 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">我的 AI</h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-medium">
                  {aiCount} 个助手就绪
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                查看电脑上已适配好的原生 AI（MiniMax Code / Antigravity），点开直接进入主流对话框
              </p>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </div>
        </button>
      </main>
    </div>
  );
};
