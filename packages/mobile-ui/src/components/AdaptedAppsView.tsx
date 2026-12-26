import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Gamepad2 } from 'lucide-react';
import { AppAdapterScript } from '@bridgedeck/shared';
import { api, PublicConfigResponse } from '../api/client';
import { MiniMaxNativeApp } from './MiniMaxNativeApp';

interface AdaptedAppsViewProps {
  config: PublicConfigResponse;
  onBack: () => void;
  onRefreshConfig: () => Promise<void>;
  onToast: (msg: string) => void;
  pendingFile?: { workspaceId: string; relativePath: string; name: string } | null;
  onClearPendingFile?: () => void;
}

export const AdaptedAppsView: React.FC<AdaptedAppsViewProps> = ({
  config,
  onBack,
  onRefreshConfig,
  onToast,
  pendingFile,
  onClearPendingFile,
}) => {
  const appScripts: AppAdapterScript[] = config.appScripts || [];
  const [selectedScriptId, setSelectedScriptId] = useState<string | null>(
    pendingFile && appScripts[0] ? appScripts[0].id : null,
  );
  const importRef = useRef<HTMLInputElement>(null);

  const activeScript = appScripts.find((s) => s.id === selectedScriptId) || null;

  const handleImportScript = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<AppAdapterScript>;
      const imported = await api.importAppScript(parsed);
      await onRefreshConfig();
      onToast(`已导入适配脚本：${imported.name}`);
    } catch (err) {
      onToast(`导入失败：${(err as Error).message}`);
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  if (activeScript) {
    return (
      <MiniMaxNativeApp
        script={activeScript}
        config={config}
        onExit={() => setSelectedScriptId(null)}
        onToast={onToast}
        pendingFile={pendingFile}
        onClearPendingFile={onClearPendingFile}
      />
    );
  }

  return (
    <div className="h-full bg-[#070a10] text-slate-100 flex flex-col safe-top safe-bottom">
      <header className="px-4 pt-3 pb-3 flex items-center justify-between border-b border-white/[0.06]">
        <button
          onClick={onBack}
          className="flex items-center gap-1 pl-2 pr-3 py-1.5 rounded-full glass-subtle text-xs font-medium text-slate-200 active:scale-95"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>返回</span>
        </button>
        <h1 className="text-base font-semibold text-white">适配软件</h1>
        <div>
          <input
            ref={importRef}
            type="file"
            accept=".json,.bridgedeck-script.json"
            className="hidden"
            onChange={(e) => void handleImportScript(e.target.files)}
          />
          <button
            onClick={() => importRef.current?.click()}
            className="flex items-center gap-1 px-3 py-1.5 rounded-full glass-subtle text-xs text-sky-300 active:scale-95"
            title="从手机导入 .bridgedeck-script.json 脚本"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导入脚本</span>
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        <div className="px-1 text-xs text-slate-400 leading-relaxed">
          通过 Windows UI 自动化脚本重构为原生手机排版的电脑软件（可在电脑端使用「🤖 AI 自动适配向导」一键为任意软件生成适配脚本）。
        </div>

        {appScripts.map((sc) => (
          <button
            key={sc.id}
            onClick={() => setSelectedScriptId(sc.id)}
            className="w-full text-left rounded-[24px] p-4 glass-card active:scale-[0.985] transition flex items-center gap-3.5"
          >
            <div className="w-13 h-13 rounded-2xl bg-[#0e1422] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden shadow-lg">
              {sc.iconDataUrl ? (
                <img src={sc.iconDataUrl} alt="" className="w-9 h-9 object-contain" />
              ) : (
                <Gamepad2 className="w-6 h-6 text-emerald-400" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold text-white truncate">{sc.name}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 shrink-0">
                  v{sc.version}
                </span>
              </div>
              <div className="text-xs text-slate-400 mt-1 line-clamp-2">
                {sc.description || '原生手机排版 · 后台 UIA 实时同步'}
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
          </button>
        ))}
      </main>
    </div>
  );
};
