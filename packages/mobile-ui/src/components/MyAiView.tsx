import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { AppAdapterScript, ChatAttachment } from '@bridgedeck/shared';
import { PublicConfigResponse } from '../api/client';
import { MiniMaxNativeApp } from './MiniMaxNativeApp';

interface MyAiViewProps {
  config: PublicConfigResponse;
  onBack: () => void;
  onRefreshConfig: () => Promise<void>;
  onToast: (msg: string) => void;
  incomingAttachment?: ChatAttachment | null;
  onClearIncomingAttachment?: () => void;
}

export const MyAiView: React.FC<MyAiViewProps> = ({
  config,
  onBack,
  onToast,
  incomingAttachment,
  onClearIncomingAttachment,
}) => {
  const aiScripts: AppAdapterScript[] = (config.appScripts || []).filter(
    (s) => s.category === 'ai' || s.category === 'both',
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<{ workspaceId: string; relativePath: string; name: string } | null>(null);

  useEffect(() => {
    if (incomingAttachment) {
      setPendingFile({
        workspaceId: incomingAttachment.workspaceId,
        relativePath: incomingAttachment.relativePath,
        name: incomingAttachment.name,
      });
      onClearIncomingAttachment?.();
      if (!selectedId && aiScripts[0]) {
        setSelectedId(aiScripts[0].id);
      }
    }
  }, [incomingAttachment]);

  const activeScript = aiScripts.find((s) => s.id === selectedId) || null;

  if (activeScript) {
    return (
      <MiniMaxNativeApp
        script={activeScript}
        config={config}
        onExit={() => setSelectedId(null)}
        onToast={onToast}
        pendingFile={pendingFile}
        onClearPendingFile={() => setPendingFile(null)}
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
        <h1 className="text-base font-semibold text-white">我的 AI</h1>
        <div className="w-12" />
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        <p className="text-xs text-slate-400 px-1">
          已通过脚本完成自动适配的电脑 AI 软件，点开即为原生手机体验（支持在电脑端导入更多适配脚本）。
        </p>

        {aiScripts.map((sc) => (
          <button
            key={sc.id}
            onClick={() => setSelectedId(sc.id)}
            className="w-full text-left rounded-[24px] p-4 glass-card active:scale-[0.985] transition flex items-center gap-3.5"
          >
            <div className="w-13 h-13 rounded-2xl bg-[#0e1422] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden shadow-lg">
              {sc.iconDataUrl ? (
                <img src={sc.iconDataUrl} alt="" className="w-9 h-9 object-contain" />
              ) : (
                <Sparkles className="w-6 h-6 text-emerald-400" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold text-white truncate">{sc.name}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 shrink-0">
                  已适配 · 后台直连
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 line-clamp-1">
                {sc.description || '原生手机对话框 · 文件直传与实时同步'}
              </p>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-500 shrink-0" />
          </button>
        ))}
      </main>
    </div>
  );
};
