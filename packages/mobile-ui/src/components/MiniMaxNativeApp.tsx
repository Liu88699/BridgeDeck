import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Bell,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  Laptop,
  LayoutGrid,
  ListChecks,
  Menu,
  MessageSquare,
  Mic,
  Paperclip,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Upload,
  X,
} from 'lucide-react';
import {
  AppAdapterScript,
  AppScriptModelConfig,
  AppScriptSnapshot,
  ChatBlockItem,
  FileEntry,
  MuseComputerUseSettings,
  ScriptChatTurn,
} from '@bridgedeck/shared';
import { api, PublicConfigResponse } from '../api/client';

const EFFORT_LABELS: Record<string, string> = {
  default: '默认',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '极限',
};

function formatEffort(e?: string): string {
  if (!e) return '';
  return EFFORT_LABELS[e.toLowerCase()] || e;
}

interface AttachedFileItem {
  workspaceId: string;
  relativePath: string;
  name: string;
  source: 'pc' | 'phone';
}

interface MiniMaxNativeAppProps {
  script: AppAdapterScript;
  config: PublicConfigResponse;
  onExit: () => void;
  onToast: (msg: string) => void;
  pendingFile?: { workspaceId: string; relativePath: string; name: string } | null;
  onClearPendingFile?: () => void;
}

function getNavIcon(label: string) {
  const cls = 'w-4 h-4 shrink-0';
  if (label.includes('新建')) return <Plus className={cls} />;
  if (label.includes('Bunny')) return <Bot className={cls} />;
  if (label.includes('轻应用')) return <LayoutGrid className={cls} />;
  if (label.includes('插件')) return <Puzzle className={cls} />;
  if (label.includes('定时')) return <Clock className={cls} />;
  if (label.includes('资料')) return <HardDrive className={cls} />;
  if (label.includes('网站')) return <Globe className={cls} />;
  if (label.includes('远程')) return <Laptop className={cls} />;
  return <Sparkles className={cls} />;
}

export const MiniMaxNativeApp: React.FC<MiniMaxNativeAppProps> = ({
  script,
  config,
  onExit,
  onToast,
  pendingFile,
  onClearPendingFile,
}) => {
  const [snap, setSnap] = useState<AppScriptSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyText, setBusyText] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);

  // Composer state
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFileItem[]>(
    pendingFile ? [{ ...pendingFile, source: 'pc' }] : [],
  );

  // PC Local File Picker Modal
  const [pcPickerOpen, setPcPickerOpen] = useState(false);
  const [pcWsId, setPcWsId] = useState(config.workspaces[0]?.id || '');
  const [pcPath, setPcPath] = useState('');
  const [pcEntries, setPcEntries] = useState<FileEntry[]>([]);
  const [pcSearch, setPcSearch] = useState('');
  const [pcLoading, setPcLoading] = useState(false);
  const [pcDraftSelected, setPcDraftSelected] = useState<AttachedFileItem[]>([]);

  // Model & Thinking Effort Sheet
  const [modelSheet, setModelSheet] = useState<AppScriptModelConfig | null>(null);
  const [selectedModelDraft, setSelectedModelDraft] = useState<string>('');

  // Popup option selector sheet (for Permission mode selector)
  const [popupSheet, setPopupSheet] = useState<{ title: string; trigger: string; options: string[] } | null>(null);

  // Muse Computer Use visible controls state ('设置 → 电脑使用')
  const [museSettings, setMuseSettings] = useState<MuseComputerUseSettings | null>(null);
  const [musePanelOpen, setMusePanelOpen] = useState(false);
  const [museSettingsBusy, setMuseSettingsBusy] = useState(false);

  // Live Desktop Preview modal (for Workspace / Terminal / 3D / Game preview!)
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'right' | 'full'>('right');
  const [previewImg, setPreviewImg] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const camInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pendingFile) {
      setAttachedFiles((prev) => {
        if (prev.some((x) => x.workspaceId === pendingFile.workspaceId && x.relativePath === pendingFile.relativePath)) return prev;
        return [...prev, { ...pendingFile, source: 'pc' }];
      });
    }
  }, [pendingFile]);

  const loadPcFiles = async (wsId: string, relPath: string, query = '') => {
    if (!wsId) return;
    setPcLoading(true);
    try {
      if (query.trim()) {
        const res = await api.searchFiles(wsId, query.trim());
        setPcEntries(res.entries);
      } else {
        const res = await api.listFiles(wsId, relPath);
        setPcEntries(res.entries);
      }
    } catch (err) {
      onToast(`读取电脑文件失败: ${(err as Error).message}`);
    } finally {
      setPcLoading(false);
    }
  };

  const openPcFilePicker = () => {
    const firstWs = pcWsId || config.workspaces[0]?.id || '';
    if (!firstWs) {
      onToast('电脑端尚未授权可访问文件夹，请先在电脑端添加目录');
      return;
    }
    setPcWsId(firstWs);
    setPcPath('');
    setPcSearch('');
    setPcDraftSelected([]);
    setPcPickerOpen(true);
    void loadPcFiles(firstWs, '');
  };

  const togglePcDraftFile = (entry: FileEntry) => {
    const key = `${pcWsId}:${entry.relativePath}`;
    setPcDraftSelected((prev) =>
      prev.some((f) => `${f.workspaceId}:${f.relativePath}` === key)
        ? prev.filter((f) => `${f.workspaceId}:${f.relativePath}` !== key)
        : [...prev, { workspaceId: pcWsId, relativePath: entry.relativePath, name: entry.name, source: 'pc' }],
    );
  };

  const confirmPcFiles = () => {
    if (pcDraftSelected.length > 0) {
      setAttachedFiles((prev) => {
        const next = [...prev];
        for (const item of pcDraftSelected) {
          if (!next.some((x) => x.workspaceId === item.workspaceId && x.relativePath === item.relativePath)) {
            next.push(item);
          }
        }
        return next;
      });
      onToast(`已选择 ${pcDraftSelected.length} 个电脑文件，点发送即可直投 MiniMax`);
    }
    setPcPickerOpen(false);
  };

  const syncSnapshot = async (ensureSidebar = false, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.getAppScriptSnapshot(script.id, ensureSidebar);
      setSnap(data);
    } catch (err) {
      if (!silent) onToast(`同步失败: ${(err as Error).message}`);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const isMuse = script.driver === 'muse_uia_v1';
  const isAntigravity = script.driver === 'antigravity_uia_v1';
  const hasSidebar = !isMuse;

  useEffect(() => {
    void syncSnapshot(hasSidebar, false);
  }, [script.id]);

  const loadMuseSettings = async () => {
    if (!isMuse || museSettingsBusy) return;
    setMuseSettingsBusy(true);
    setBusyText('正在读取 Muse「设置 → 电脑使用」状态…');
    try {
      const s = await api.getMuseSettings(script.id);
      setMuseSettings(s);
    } catch (err) {
      onToast(`读取 Muse 电脑使用设置失败: ${(err as Error).message}`);
    } finally {
      setMuseSettingsBusy(false);
      setBusyText('');
    }
  };

  const applyMuseSettings = async (patch: { enabled?: boolean; permissionMode?: string }) => {
    if (!isMuse || museSettingsBusy) return;
    if (patch.permissionMode && patch.enabled === undefined && museSettings && !museSettings.enabled) {
      onToast('电脑操控当前已关闭，请先点「开启操控」后再切换权限模式');
      return;
    }
    setMuseSettingsBusy(true);
    setBusyText(
      patch.enabled !== undefined
        ? patch.enabled
          ? '正在开启 Muse「在此电脑上操控计算机」…'
          : '正在关闭 Muse「在此电脑上操控计算机」…'
        : `正在切换 Muse 电脑控制权限为「${patch.permissionMode}」…`,
    );
    try {
      const res = await api.setMuseSettings(script.id, patch);
      setMuseSettings(res.settings);
      if (res.snapshot) setSnap(res.snapshot);
      onToast(
        patch.enabled !== undefined
          ? `电脑操控已${res.settings.enabled ? '开启' : '关闭'}`
          : `电脑控制权限已设为：${res.settings.permissionMode}`,
      );
    } catch (err) {
      onToast(`设置失败: ${(err as Error).message}`);
    } finally {
      setMuseSettingsBusy(false);
      setBusyText('');
    }
  };

  // Smart auto-refresh: fast 1.8s polling while AI is thinking/waiting, gentle 4.5s polling when idle!
  useEffect(() => {
    if (!snap || (snap.pageType !== 'chat' && !isMuse)) return;
    const intervalMs = snap.chat.isThinking ? 1800 : 4500;
    const id = window.setInterval(() => {
      if (!sending && !drawerOpen && !popupSheet && !modelSheet && !pcPickerOpen && !previewOpen && !museSettingsBusy) {
        void syncSnapshot(false, true);
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [snap?.pageType, snap?.chat.isThinking, sending, drawerOpen, popupSheet, modelSheet, pcPickerOpen, previewOpen, museSettingsBusy, isMuse]);

  const runClick = async (
    name: string,
    opts: {
      exact?: boolean;
      region?: string;
      occ?: number;
      ct?: string;
      waitMs?: number;
      maxH?: number;
      forceClick?: boolean;
      closeDrawer?: boolean;
      label?: string;
    } = {},
  ) => {
    setBusyText(opts.label || `正在切换到「${name}」…`);
    if (opts.closeDrawer) setDrawerOpen(false);
    try {
      const updated = await api.clickAppScriptControl(script.id, {
        name,
        exact: opts.exact,
        region: opts.region,
        occ: opts.occ,
        ct: opts.ct,
        maxH: opts.maxH,
        forceClick: opts.forceClick,
        waitMs: opts.waitMs ?? (opts.region === 'sidebar' ? 1050 : 700),
      });
      setSnap(updated);
      if (
        (updated.pageType === 'plugins' || updated.pageType === 'apps' || updated.pageType === 'sites') &&
        (updated.subpage?.cards?.length || 0) === 0
      ) {
        window.setTimeout(() => void syncSnapshot(false, true), 900);
      }
    } catch (err) {
      onToast(`操作失败: ${(err as Error).message}`);
    } finally {
      setBusyText('');
    }
  };

  const handleSend = async (overrideText?: string) => {
    const txt = (overrideText ?? inputText).trim();
    if (!txt && attachedFiles.length === 0) return;
    setSending(true);
    setBusyText(
      attachedFiles.length > 0
        ? `正在将 ${attachedFiles.length} 个文件直投电脑端 ${script.name}…`
        : `正在发送到电脑端 ${script.name}…`,
    );
    try {
      const updated = await api.sendAppScriptMessage(script.id, {
        text: txt,
        files: attachedFiles.map((f) => ({ workspaceId: f.workspaceId, relativePath: f.relativePath })),
      });
      setSnap(updated);
      setInputText('');
      if (attachedFiles.length > 0) {
        setAttachedFiles([]);
        onClearPendingFile?.();
      }
      window.setTimeout(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        void syncSnapshot(false, true);
      }, 1500);
    } catch (err) {
      onToast(`发送失败: ${(err as Error).message}`);
    } finally {
      setSending(false);
      setBusyText('');
    }
  };

  const handleFilePicked = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const f = files[0];
    setBusyText(`正在上传 ${f.name} 到电脑…`);
    try {
      const wsId = script.workspaceId || config.workspaces[0]?.id;
      const folder = script.uploadFolder || '.bridgedeck-inbox/minimax';
      const saved = await api.uploadFileSmart(wsId, folder, f);
      setAttachedFiles((prev) => [
        ...prev,
        { workspaceId: saved.workspaceId, relativePath: saved.relativePath, name: saved.fileName, source: 'phone' },
      ]);
      onToast(`已传至电脑：${saved.fileName}，点发送即可直投对话框`);
    } catch (err) {
      onToast(`上传失败: ${(err as Error).message}`);
    } finally {
      setBusyText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (camInputRef.current) camInputRef.current.value = '';
    }
  };

  const openModelEffortSheet = async () => {
    setBusyText('正在读取电脑端模型与思考强度…');
    try {
      const info = await api.getAppScriptModelConfig(script.id);
      setModelSheet(info);
      setSelectedModelDraft(info.currentModel || info.modelOptions?.[0]?.name || info.models[0] || '');
    } catch (err) {
      onToast(`读取模型设置失败: ${(err as Error).message}`);
    } finally {
      setBusyText('');
    }
  };

  const applyModelOrEffort = async (patch: { model?: string; effort?: string; requiresVip?: boolean; closeOnDone?: boolean }) => {
    const nextModel = patch.model ?? (isAntigravity ? selectedModelDraft : undefined) ?? modelSheet?.currentModel;
    const nextEffort = patch.effort ?? modelSheet?.currentEffort;
    if (patch.requiresVip || patch.closeOnDone) {
      setModelSheet(null);
    } else {
      setModelSheet((prev) =>
        prev
          ? {
              ...prev,
              currentModel: nextModel || prev.currentModel,
              currentEffort: nextEffort || prev.currentEffort,
              modelOptions: prev.modelOptions?.map((o) => ({
                ...o,
                selected: o.name.toLowerCase() === (nextModel || prev.currentModel).toLowerCase(),
                currentEffort:
                  o.name.toLowerCase() === (nextModel || prev.currentModel).toLowerCase() && patch.effort
                    ? patch.effort
                    : o.currentEffort,
              })),
            }
          : null,
      );
    }
    setBusyText(
      patch.model && patch.effort
        ? `正在切换为 ${patch.model}（${formatEffort(patch.effort)}）…`
        : patch.effort
          ? `正在将思考强度设为「${formatEffort(patch.effort)}」…`
          : `正在切换模型为 ${patch.model}…`,
    );
    try {
      const updated = await api.setAppScriptModelConfig(script.id, {
        model: isAntigravity ? nextModel : patch.model,
        effort: patch.effort,
      });
      setSnap(updated);
      if (updated.chat.activePrompt?.kind === 'vip_required') {
        setModelSheet(null);
        onToast('该模型需要开通会员，已同步弹出提醒');
      } else {
        onToast(
          patch.model && patch.effort
            ? `已切换：${patch.model} · ${formatEffort(patch.effort)}`
            : patch.effort
              ? `思考强度已设为：${formatEffort(patch.effort)}`
              : `已切换模型：${patch.model}`,
        );
      }
    } catch (err) {
      onToast(`设置失败: ${(err as Error).message}`);
    } finally {
      setBusyText('');
    }
  };

  const openDropdownPicker = async (title: string, triggerName: string) => {
    setBusyText(`正在读取电脑端${title}选项…`);
    try {
      const { options } = await api.getAppScriptPopupOptions(script.id, triggerName);
      if (options.length === 0) {
        onToast(`未检测到${title}选项`);
      } else {
        setPopupSheet({ title, trigger: triggerName, options });
      }
    } catch (err) {
      onToast(`读取失败: ${(err as Error).message}`);
    } finally {
      setBusyText('');
    }
  };

  const pickDropdownOption = async (option: string) => {
    if (!popupSheet) return;
    const { trigger } = popupSheet;
    setPopupSheet(null);
    setBusyText(`正在切换为 ${option}…`);
    try {
      const updated = await api.selectAppScriptPopupOption(script.id, trigger, option);
      setSnap(updated);
      onToast(`已切换：${option}`);
    } catch (err) {
      onToast(`切换失败: ${(err as Error).message}`);
    } finally {
      setBusyText('');
    }
  };

  const loadPreviewImage = async (mode = previewMode, focus = false) => {
    setPreviewLoading(true);
    try {
      const res = await fetch(
        api.buildAuthedUrl(`/api/app-scripts/${encodeURIComponent(script.id)}/preview?mode=${mode}&focus=${focus ? '1' : '0'}&t=${Date.now()}`),
      );
      if (!res.ok) throw new Error('预览获取失败');
      const url = URL.createObjectURL(await res.blob());
      setPreviewImg((prev) => {
        if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const openPreview = (mode: 'right' | 'full' = 'right') => {
    setPreviewMode(mode);
    setPreviewOpen(true);
    void loadPreviewImage(mode, true);
  };

  const startVoice = () => {
    const SR =
      (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;
    if (!SR) return onToast('请使用手机输入法自带语音按钮');
    const rec = new SR();
    rec.lang = 'zh-CN';
    rec.onresult = (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const t = e.results?.[0]?.[0]?.transcript || '';
      if (t) setInputText((p) => (p ? `${p} ${t}` : t));
    };
    rec.start();
  };

  const copyTurnText = (turn: ScriptChatTurn) => {
    const txt = turn.blocks
      .map((b) => {
        if (b.kind === 'list') return b.items.map((x) => `• ${x}`).join('\n');
        if (b.kind === 'table') return b.rows.map((r) => r.join(' | ')).join('\n');
        return 'text' in b ? b.text : '';
      })
      .filter(Boolean)
      .join('\n\n');
    void navigator.clipboard.writeText(txt).catch(() => {});
    onToast('已复制该条回复到手机剪贴板');
  };

  // ==================== LOADING / NOT RUNNING STATE ====================
  if (loading && !snap) {
    return (
      <div className="h-full bg-[#0b0d12] flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="w-16 h-16 rounded-3xl bg-[#141925] border border-white/10 flex items-center justify-center shadow-2xl">
          {script.iconDataUrl ? (
            <img src={script.iconDataUrl} alt="" className="w-10 h-10 object-contain" />
          ) : (
            <Sparkles className="w-8 h-8 text-sky-400 animate-pulse" />
          )}
        </div>
        <div className="space-y-1">
          <div className="text-base font-semibold text-white">正在连接电脑端 {script.name}…</div>
          <div className="text-xs text-slate-400">正在通过自动适配脚本同步侧边栏、项目与对话内容</div>
        </div>
      </div>
    );
  }

  if (snap && !snap.appRunning) {
    return (
      <div className="h-full bg-[#0b0d12] flex flex-col safe-top safe-bottom">
        <header className="px-4 py-3 flex items-center border-b border-white/[0.06]">
          <button onClick={onExit} className="flex items-center gap-1 text-xs text-slate-300 glass-subtle px-3 py-1.5 rounded-full">
            <ChevronLeft className="w-4 h-4" />
            <span>返回</span>
          </button>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
          <div className="w-16 h-16 rounded-3xl bg-slate-800/80 flex items-center justify-center">
            <Sparkles className="w-8 h-8 text-slate-400" />
          </div>
          <h2 className="text-lg font-bold text-white">电脑端尚未启动 {script.name}</h2>
          <p className="text-xs text-slate-400 max-w-xs">点击下方按钮自动在电脑上拉起 {script.name} 并建立脚本同步</p>
          <button
            onClick={async () => {
              setLoading(true);
              await api.launchAppScript(script.id);
              await syncSnapshot(true, false);
            }}
            className="px-6 py-3 rounded-2xl bg-white text-slate-950 font-semibold text-sm active:scale-95"
          >
            自动启动电脑端 {script.name}
          </button>
        </div>
      </div>
    );
  }

  const pageType = snap?.pageType || 'chat';
  const showComposer = pageType === 'chat' || pageType === 'home' || pageType === 'bunny';

  return (
    <div className="h-full bg-[#0b0d12] text-slate-100 flex flex-col safe-top safe-bottom relative overflow-hidden">
      {/* ==================== TOP HEADER ==================== */}
      <header className="px-3 pt-2.5 pb-2.5 bg-[#0e1118] border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={onExit}
            className="w-9 h-9 rounded-full glass-subtle flex items-center justify-center text-slate-300 active:scale-95"
            title={`退出 ${script.name}`}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          {hasSidebar && (
            <button
              onClick={() => setDrawerOpen(true)}
              className="w-9 h-9 rounded-full glass-subtle flex items-center justify-center text-white active:scale-95"
              title={`打开 ${script.name} 菜单与历史对话`}
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
        </div>

        <button
          onClick={() => hasSidebar && setDrawerOpen(true)}
          className="flex-1 min-w-0 text-center"
        >
          <div className="text-[14px] font-semibold text-white truncate">{snap?.pageTitle || script.name}</div>
          <div className="text-[10px] text-slate-400 flex items-center justify-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <span className={`w-1.5 h-1.5 rounded-full ${snap?.chat.isThinking ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`} />
              {snap?.chat.isThinking ? '思考中' : snap?.chat.statusText || snap?.sidebar.envMode || '在线'}
            </span>
            {snap?.chat.composer.modelLabel && (
              <>
                <span>·</span>
                <span className="truncate max-w-[140px]">
                  {snap.chat.composer.modelLabel}
                  {snap.chat.composer.effortLabel ? ` · ${formatEffort(snap.chat.composer.effortLabel)}` : ''}
                </span>
              </>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => openPreview('right')}
            className="h-9 px-2.5 rounded-full glass-subtle text-sky-300 text-xs font-medium flex items-center gap-1 active:scale-95"
            title="查看电脑实时工作区/预览画面"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>预览</span>
          </button>
          <button
            onClick={() => void syncSnapshot(false, false)}
            className="w-9 h-9 rounded-full glass-subtle flex items-center justify-center text-slate-300 active:scale-95"
            title="同步电脑最新内容"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>
      </header>

      {/* Live Action Status Strip */}
      {busyText && (
        <div className="px-4 py-1.5 bg-indigo-500/15 border-b border-indigo-400/25 text-[11px] text-indigo-200 flex items-center gap-2 shrink-0">
          <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
          <span className="truncate">{busyText}</span>
        </div>
      )}

      {/* ==================== MAIN CONTENT AREA BY PAGE TYPE ==================== */}
      <main className="flex-1 min-h-0 overflow-y-auto">
        {/* 1. HOME / NEW TASK PAGE */}
        {pageType === 'home' && snap && (
          <div className="px-4 py-6 space-y-6 max-w-xl mx-auto">
            <div className="text-center space-y-2.5 pt-2">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#141a26] border border-white/10 flex items-center justify-center shadow-xl">
                {script.iconDataUrl ? (
                  <img src={script.iconDataUrl} alt="" className="w-9 h-9 object-contain" />
                ) : (
                  <Sparkles className="w-7 h-7 text-sky-400" />
                )}
              </div>
              <h2 className="text-xl font-bold text-white">{snap.chat.greeting || 'MiniMax，让工作更简单'}</h2>
              <p className="text-xs text-slate-400">输入问题、上传文件，或点选下方案例直接做同款</p>
            </div>

            {snap.chat.categories.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {snap.chat.categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => void runClick(cat, { exact: true, region: 'main' })}
                    className="px-3.5 py-1.5 rounded-full bg-[#151a25] border border-white/[0.08] text-xs text-slate-200 whitespace-nowrap active:scale-95"
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {snap.chat.templates.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5">
                {snap.chat.templates.slice(0, 8).map((tpl, idx) => (
                  <div key={tpl.title} className="rounded-2xl p-3.5 bg-[#131823] border border-white/[0.07] space-y-2.5">
                    <div className="text-[13px] font-semibold text-white line-clamp-2 min-h-[36px]">{tpl.title}</div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => void runClick('做同款', { exact: true, region: 'main', occ: idx, label: `正在使用「${tpl.title}」做同款…` })}
                        className="flex-1 py-1.5 rounded-xl bg-white text-slate-950 text-[11px] font-semibold active:scale-95"
                      >
                        做同款
                      </button>
                      <button
                        onClick={async () => {
                          await runClick(tpl.previewButton, { exact: true, region: 'main' });
                          openPreview('full');
                        }}
                        className="px-2.5 py-1.5 rounded-xl glass-subtle text-[11px] text-slate-300 active:scale-95"
                      >
                        预览
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 2. ACTIVE CHAT VIEW (NATIVE MOBILE TYPOGRAPHY!) */}
        {pageType === 'chat' && snap && (
          <div className="px-4 py-3.5 space-y-5 max-w-2xl mx-auto">
            {/* Progress Checklist Accordion (from desktop right-side 进度 card) */}
            {snap.chat.progressSteps.length > 0 && (
              <div className="rounded-2xl bg-[#131824] border border-white/[0.08] overflow-hidden">
                <button
                  onClick={() => setProgressOpen((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-slate-200"
                >
                  <span className="flex items-center gap-2">
                    <ListChecks className="w-4 h-4 text-emerald-400" />
                    <span>任务进度（{snap.chat.progressSteps.length} 项）</span>
                  </span>
                  {progressOpen ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                </button>
                {progressOpen && (
                  <div className="px-3.5 pb-3 pt-1 border-t border-white/[0.06] space-y-2">
                    {snap.chat.progressSteps.map((st) => (
                      <div key={st.num} className="flex items-start gap-2 text-xs text-slate-300 leading-relaxed">
                        <span className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-300 flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">
                          {st.num}
                        </span>
                        <span>{st.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Chat Turns — Properly Ordered, Clean 15px Mobile Typography */}
            {snap.chat.messages.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <MessageSquare className="w-8 h-8 mx-auto text-slate-600" />
                <div className="text-sm text-slate-400">当前对话暂无可见消息，可直接输入指令开始</div>
              </div>
            ) : (
              snap.chat.messages.map((turn) => (
                <div key={turn.id} className={turn.role === 'user' ? 'flex flex-col items-end space-y-1.5' : 'space-y-2.5'}>
                  {turn.role === 'user' ? (
                    <>
                      <div className="max-w-[88%] rounded-[22px] rounded-br-md bg-[#1f293d] border border-white/[0.06] px-4 py-3 text-[15px] leading-[1.65] text-slate-50 space-y-2">
                        {turn.blocks.map((b, bi) => (
                          <RenderChatBlock key={bi} block={b} onClickThinking={(name) => void runClick(name, { region: 'main' })} onToast={onToast} />
                        ))}
                      </div>
                      <div className="flex items-center gap-3 px-1 text-[11px] text-slate-500">
                        {turn.timestamp && <span>{turn.timestamp}</span>}
                        <button onClick={() => copyTurnText(turn)} className="hover:text-slate-300 flex items-center gap-1">
                          <Copy className="w-3 h-3" />
                          <span>复制</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-2.5">
                      {/* Assistant Turn Header */}
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-gradient-to-br from-sky-400 to-indigo-500 flex items-center justify-center shrink-0">
                          <Sparkles className="w-3.5 h-3.5 text-white" />
                        </div>
                        <span className="text-xs font-semibold text-slate-200">{isMuse ? 'Muse' : isAntigravity ? 'Antigravity' : 'MiniMax'}</span>
                        {turn.duration && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.05] text-slate-400">
                            {turn.duration}
                          </span>
                        )}
                        {turn.speed && <span className="text-[11px] text-slate-500 font-mono">{turn.speed}</span>}
                      </div>

                      {/* Assistant Structured Mobile Blocks */}
                      <div className="pl-1 space-y-3 text-[15px] leading-[1.7] text-slate-100">
                        {turn.blocks.map((b, bi) => (
                          <RenderChatBlock
                            key={bi}
                            block={b}
                            onClickThinking={(name) => void runClick(name, { exact: false, region: 'main', label: '展开/收起思考过程…' })}
                            onClickChoice={(name) => void runClick(name, { exact: true, region: '', forceClick: true, label: `正在选择「${name.slice(0, 14)}」…` })}
                            onToast={onToast}
                          />
                        ))}
                      </div>

                      {/* Assistant Original Action Buttons */}
                      <div className="flex items-center gap-2 pt-1 text-[11px] text-slate-400">
                        <button
                          onClick={() => copyTurnText(turn)}
                          className="px-2.5 py-1 rounded-full glass-subtle flex items-center gap-1 active:scale-95"
                        >
                          <Copy className="w-3 h-3" />
                          <span>复制</span>
                        </button>
                        <button
                          onClick={() => void runClick('点赞', { exact: true, region: 'main', label: '已点赞' })}
                          className="p-1.5 rounded-full glass-subtle active:scale-95"
                          title="点赞"
                        >
                          <ThumbsUp className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => void runClick('点踩', { exact: true, region: 'main', label: '已点踩' })}
                          className="p-1.5 rounded-full glass-subtle active:scale-95"
                          title="点踩"
                        >
                          <ThumbsDown className="w-3 h-3" />
                        </button>
                        {turn.timestamp && <span className="ml-auto text-slate-500">{turn.timestamp}</span>}
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
            {/* Live Thinking / Waiting Indicator Bubble (Muse / Antigravity / MiniMax) */}
            {snap.chat.isThinking && (
              <div className="rounded-2xl bg-[#141a28] border border-sky-400/25 px-4 py-3 flex items-center gap-3 shadow-lg">
                <div className="flex items-center gap-1 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-sky-400 animate-bounce [animation-delay:-0.3s]" />
                  <span className="w-2 h-2 rounded-full bg-indigo-400 animate-bounce [animation-delay:-0.15s]" />
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-bounce" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-sky-200 truncate">
                    {snap.chat.statusText || `${script.name} 正在思考等待中…`}
                  </div>
                  <div className="text-[10px] text-slate-400">正在实时同步电脑端状态与弹出请求</div>
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>
        )}

        {/* 3. BUNNY AI 管家 PAGE */}
        {pageType === 'bunny' && snap && (
          <div className="px-4 py-5 space-y-5 max-w-xl mx-auto">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-pink-500 to-indigo-500 flex items-center justify-center shrink-0 shadow-lg">
                <Bot className="w-6 h-6 text-white" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Bunny · AI 管家</h2>
                <p className="text-xs text-slate-400">交代给 Bunny 的事项会同步在电脑工作台推进</p>
              </div>
            </div>

            {snap.chat.messages.map((m) => (
              <div key={m.id} className="space-y-2.5">
                {m.blocks.map((b, i) => (
                  <div key={i} className="rounded-2xl rounded-tl-md bg-[#151a26] border border-white/[0.07] px-4 py-3 text-[15px] leading-relaxed text-slate-100">
                    {'text' in b ? b.text : ''}
                  </div>
                ))}
              </div>
            ))}

            {snap.chat.suggestions.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs text-slate-500 px-1">快捷指令</div>
                {snap.chat.suggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => void runClick(s, { exact: true, region: 'main' })}
                    className="w-full text-left px-4 py-3 rounded-2xl bg-[#121723] border border-white/[0.07] text-sm text-slate-200 flex items-center justify-between gap-2 active:scale-[0.985]"
                  >
                    <span>{s}</span>
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. ALL SUBPAGES (轻应用 / 插件・技能 / 定时 / 资料空间 / 网站 / 远程) */}
        {snap?.subpage && !showComposer && (
          <div className="px-4 py-4 space-y-4 max-w-xl mx-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-white">{snap.subpage.title}</h2>
                {snap.subpage.subtitle && <p className="text-xs text-slate-400 mt-0.5">{snap.subpage.subtitle}</p>}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {snap.subpage.toolbarButtons.slice(0, 3).map((tb) => (
                  <button
                    key={tb}
                    onClick={() => void runClick(tb, { exact: true, region: 'main' })}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium active:scale-95 ${
                      tb === '创建' || tb === '添加文件' || tb === '创建新网站'
                        ? 'bg-white text-slate-950 font-semibold'
                        : 'glass-subtle text-slate-200'
                    }`}
                  >
                    {tb}
                  </button>
                ))}
              </div>
            </div>

            {/* Subpage Tabs */}
            {snap.subpage.tabs.length > 0 && (
              <div className="flex gap-1.5 p-1 rounded-2xl bg-[#131824] border border-white/[0.07]">
                {snap.subpage.tabs.map((t) => (
                  <button
                    key={t.label}
                    onClick={() => void runClick(t.label, { exact: true, region: 'main' })}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold transition ${
                      t.selected ? 'bg-white text-slate-950' : 'text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {/* Category Chips */}
            {snap.subpage.categories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {snap.subpage.categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => void runClick(cat, { exact: true, region: 'main' })}
                    className="px-3 py-1.5 rounded-full bg-[#141926] border border-white/[0.07] text-xs text-slate-200 whitespace-nowrap active:scale-95"
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {/* Cards List */}
            {snap.subpage.cards.length > 0 ? (
              <div className="space-y-2.5">
                {snap.subpage.cards.map((c, idx) => (
                  <div
                    key={`${c.title}-${idx}`}
                    className="rounded-2xl p-4 bg-[#131824] border border-white/[0.07] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{c.title}</div>
                      {c.subtitle && <div className="text-xs text-slate-400 mt-0.5 line-clamp-2">{c.subtitle}</div>}
                    </div>
                    <button
                      onClick={() =>
                        void runClick(c.actionLabel && (c.actionLabel === '使用' || c.actionLabel === '安装') ? c.actionLabel : c.clickName, {
                          exact: true,
                          region: 'main',
                          occ: c.actionLabel === '使用' || c.actionLabel === '安装' ? c.actionIndex || 0 : 0,
                        })
                      }
                      className="px-3.5 py-1.5 rounded-full bg-white text-slate-950 text-xs font-semibold shrink-0 active:scale-95"
                    >
                      {c.actionLabel || '打开'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-14 text-center space-y-3">
                <p className="text-sm text-slate-400">{snap.subpage.emptyText || '当前列表为空'}</p>
                <button
                  onClick={() => openPreview('full')}
                  className="px-4 py-2 rounded-full glass-subtle text-xs text-sky-300"
                >
                  查看电脑原始页面画面
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ==================== DYNAMIC APPROVAL / REQUEST CARD (MUSE / ANTIGRAVITY) ==================== */}
      {snap?.chat.activePrompt && snap.chat.activePrompt.kind === 'approval_request' && (
        <div className="mx-3 mb-2 rounded-2xl bg-[#182034] border border-amber-400/40 p-3.5 shadow-2xl space-y-2.5 shrink-0">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400/35 flex items-center justify-center shrink-0 mt-0.5">
              <Bell className="w-4 h-4 text-amber-300" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold text-amber-200">操作请求 · 等待你的确认</div>
              <div className="text-[13px] font-semibold text-white mt-0.5 leading-snug">{snap.chat.activePrompt.title}</div>
              {snap.chat.activePrompt.detail && (
                <p className="text-[11px] text-slate-300 mt-1 whitespace-pre-wrap leading-relaxed">{snap.chat.activePrompt.detail}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {snap.chat.activePrompt.detailButtonName && (
              <button
                onClick={() =>
                  void runClick(snap.chat.activePrompt!.detailButtonName!, {
                    exact: true,
                    region: '',
                    forceClick: true,
                    waitMs: 550,
                    label: '正在展开请求详情…',
                  })
                }
                className="px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-xs text-slate-200 active:scale-95"
              >
                查看详情
              </button>
            )}
            {snap.chat.activePrompt.actions.map((act) => (
              <button
                key={act.clickName}
                onClick={() =>
                  void runClick(act.clickName, {
                    exact: true,
                    region: '',
                    forceClick: true,
                    waitMs: 900,
                    label: `正在执行「${act.label}」…`,
                  })
                }
                className={`flex-1 min-w-[92px] py-2 px-3 rounded-xl text-xs font-semibold active:scale-95 transition ${
                  act.primary
                    ? 'bg-sky-500 text-slate-950 shadow-lg shadow-sky-900/40'
                    : act.danger
                      ? 'bg-rose-500/20 border border-rose-400/40 text-rose-200'
                      : 'bg-white/[0.08] border border-white/10 text-white'
                }`}
              >
                {act.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ==================== MOBILE NATIVE COMPOSER + ORIGINAL CONTROLS ==================== */}
      {showComposer && snap && (
        <div className="px-3 pt-2 pb-2 bg-[#0b0d12] border-t border-white/[0.06] shrink-0 space-y-2">
          {/* Muse Visible Computer Use Controls Bar (设置 → 电脑使用 · 手机决定开不开 + 每次询问/始终允许/始终拒绝) */}
          {isMuse && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px]">
                <button
                  disabled={museSettingsBusy}
                  onClick={() => {
                    const nextOpen = !musePanelOpen;
                    setMusePanelOpen(nextOpen);
                    if (nextOpen && !museSettings) void loadMuseSettings();
                  }}
                  className={`px-2.5 py-1 rounded-full border flex items-center gap-1 whitespace-nowrap active:scale-95 transition ${
                    museSettings?.enabled
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                      : 'bg-[#151b29] border-sky-400/30 text-sky-200'
                  }`}
                >
                  <Laptop className="w-3 h-3" />
                  <span>
                    电脑操控：
                    {museSettings ? (museSettings.enabled ? '已开启' : '已关闭') : '点击设置'}
                  </span>
                  <ChevronDown className={`w-3 h-3 transition-transform ${musePanelOpen ? 'rotate-180' : ''}`} />
                </button>

                <button
                  disabled={museSettingsBusy}
                  onClick={() => void applyMuseSettings({ enabled: true })}
                  className={`px-2.5 py-1 rounded-full border whitespace-nowrap active:scale-95 transition ${
                    museSettings?.enabled === true
                      ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold'
                      : 'bg-[#151b29] border-white/[0.08] text-slate-200'
                  }`}
                >
                  开启操控
                </button>
                <button
                  disabled={museSettingsBusy}
                  onClick={() => void applyMuseSettings({ enabled: false })}
                  className={`px-2.5 py-1 rounded-full border whitespace-nowrap active:scale-95 transition ${
                    museSettings?.enabled === false
                      ? 'bg-rose-500/25 border-rose-400/50 text-rose-200 font-bold'
                      : 'bg-[#151b29] border-white/[0.08] text-slate-300'
                  }`}
                >
                  关闭操控
                </button>

                {(['每次询问', '始终允许', '始终拒绝'] as const).map((mode) => {
                  const active = museSettings?.permissionMode === mode;
                  return (
                    <button
                      key={mode}
                      disabled={museSettingsBusy}
                      onClick={() => void applyMuseSettings({ permissionMode: mode })}
                      className={`px-2.5 py-1 rounded-full border whitespace-nowrap active:scale-95 transition ${
                        active
                          ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
                          : 'bg-[#151b29] border-white/[0.08] text-slate-300'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>

              {musePanelOpen && (
                <div className="rounded-2xl bg-[#121826] border border-white/[0.09] p-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-white">
                      <ShieldCheck className="w-4 h-4 text-sky-400" />
                      <span>Muse 设置 · 电脑使用</span>
                    </div>
                    <button
                      disabled={museSettingsBusy}
                      onClick={() => void loadMuseSettings()}
                      className="px-2 py-1 rounded-lg bg-white/[0.06] text-[11px] text-sky-300 flex items-center gap-1 active:scale-95"
                    >
                      <RefreshCw className={`w-3 h-3 ${museSettingsBusy ? 'animate-spin' : ''}`} />
                      <span>读取当前状态</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 bg-white/[0.03] rounded-xl px-3 py-2 border border-white/[0.06]">
                    <div>
                      <div className="text-slate-100 font-medium">在此电脑上操控计算机</div>
                      <div className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">
                        注：Muse 电脑端蓝字是操作按钮（已开启时电脑端显示「关闭」且下方管理权限亮起；已关闭时显示「开启」且管理权限变灰，保留批准按键）
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        disabled={museSettingsBusy}
                        onClick={() => void applyMuseSettings({ enabled: true })}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold active:scale-95 ${
                          museSettings?.enabled === true
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-white/[0.06] text-slate-300'
                        }`}
                      >
                        开启
                      </button>
                      <button
                        disabled={museSettingsBusy}
                        onClick={() => void applyMuseSettings({ enabled: false })}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold active:scale-95 ${
                          museSettings?.enabled === false
                            ? 'bg-rose-500/30 border border-rose-400/50 text-rose-100'
                            : 'bg-white/[0.06] text-slate-300'
                        }`}
                      >
                        关闭
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
                      <span>电脑控制权限</span>
                      <span className="text-sky-300">{museSettings?.permissionMode || '未读取'}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['每次询问', '始终允许', '始终拒绝'] as const).map((mode) => {
                        const active = museSettings?.permissionMode === mode;
                        return (
                          <button
                            key={mode}
                            disabled={museSettingsBusy}
                            onClick={() => void applyMuseSettings({ permissionMode: mode })}
                            className={`py-2 rounded-xl border text-[11.5px] font-semibold active:scale-95 transition ${
                              active
                                ? 'bg-white text-slate-950 border-white'
                                : 'bg-white/[0.04] border-white/[0.08] text-slate-200'
                            }`}
                          >
                            {mode}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Original Desktop Feature Chips (Hidden on pure-chat Muse!) */}
          {!isMuse && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px]">
            <button
              onClick={() => void openModelEffortSheet()}
              className="px-2.5 py-1 rounded-full bg-[#151b29] border border-sky-400/25 text-sky-300 flex items-center gap-1 whitespace-nowrap active:scale-95"
            >
              <Cpu className="w-3 h-3" />
              <span>
                {snap.chat.composer.modelLabel || '模型'}
                {snap.chat.composer.effortLabel ? ` · 思考:${formatEffort(snap.chat.composer.effortLabel)}` : ' · 思考强度'}
              </span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>
            {(snap.chat.composer.permissionLabel || isAntigravity) && (
              <button
                onClick={() => {
                  if (snap.chat.composer.permissionDisabled) {
                    onToast('智能体正在运行时无法更改审查权限，请等待当前任务完成后切换');
                    return;
                  }
                  void openDropdownPicker(
                    isAntigravity ? '审查与权限预设' : '授权模式',
                    snap.chat.composer.permissionButtonName || (isAntigravity ? '智能体权限预设' : '始终授权'),
                  );
                }}
                className={`px-2.5 py-1 rounded-full bg-[#151b29] border flex items-center gap-1 whitespace-nowrap active:scale-95 ${
                  snap.chat.composer.permissionDisabled
                    ? 'border-white/[0.06] text-slate-400 opacity-75'
                    : 'border-white/[0.08] text-emerald-300'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>
                  {isAntigravity ? `审查:${snap.chat.composer.permissionLabel || '权限预设'}` : snap.chat.composer.permissionLabel}
                  {snap.chat.composer.permissionDisabled ? ' (运行中锁定)' : ''}
                </span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>
            )}
            {snap.chat.composer.hasTerminal && (
              <button
                onClick={async () => {
                  await runClick(script.selectors.terminalButton, { exact: false, region: 'main', label: '正在打开终端…' });
                  openPreview('full');
                }}
                className="px-2.5 py-1 rounded-full bg-[#151b29] border border-white/[0.08] text-slate-300 flex items-center gap-1 whitespace-nowrap active:scale-95"
              >
                <Terminal className="w-3 h-3" />
                <span>终端</span>
              </button>
            )}
            {snap.chat.composer.hasWorkspace && (
              <button
                onClick={async () => {
                  await runClick(script.selectors.workspaceButton, { exact: false, region: 'main', label: '正在切换工作区面板…' });
                  openPreview('right');
                }}
                className="px-2.5 py-1 rounded-full bg-[#151b29] border border-white/[0.08] text-slate-300 flex items-center gap-1 whitespace-nowrap active:scale-95"
              >
                <Folder className="w-3 h-3" />
                <span>工作区</span>
              </button>
            )}
            {snap.chat.composer.contextUsage && (
              <span className="px-2.5 py-1 rounded-full bg-white/[0.04] text-slate-400 whitespace-nowrap">
                {snap.chat.composer.contextUsage}
              </span>
            )}
          </div>
          )}

          {attachedFiles.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {attachedFiles.map((af, idx) => (
                <div
                  key={`${af.workspaceId}:${af.relativePath}:${idx}`}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-500/15 border border-indigo-400/30 text-xs text-indigo-200 shrink-0 max-w-[220px]"
                >
                  <span className="truncate">
                    {af.source === 'pc' ? '🖥️' : '📱'} {af.name}
                  </span>
                  <button
                    onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-indigo-300 hover:text-white shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Mainstream Mobile Input Pill */}
          <div className="rounded-[26px] bg-[#151a26] border border-white/[0.09] px-3.5 pt-2.5 pb-2 shadow-xl space-y-2">
            <textarea
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={snap.chat.composer.placeholder || `发消息给电脑上的 ${script.name}…`}
              className="w-full bg-transparent text-[15px] leading-6 text-white placeholder-slate-500 resize-none focus:outline-none max-h-28"
            />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <input ref={fileInputRef} type="file" className="hidden" onChange={(e) => void handleFilePicked(e.target.files)} />
                <input ref={camInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void handleFilePicked(e.target.files)} />
                <button
                  onClick={openPcFilePicker}
                  className="h-8 px-2.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 text-xs font-medium flex items-center gap-1 active:scale-95"
                  title="直接选择电脑本地文件发给 MiniMax"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>电脑文件</span>
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-8 h-8 rounded-full bg-white/[0.06] text-slate-300 flex items-center justify-center active:scale-95"
                  title="上传手机文件直投 MiniMax"
                >
                  <Paperclip className="w-4 h-4" />
                </button>
                <button
                  onClick={() => camInputRef.current?.click()}
                  className="w-8 h-8 rounded-full bg-white/[0.06] text-slate-300 flex items-center justify-center active:scale-95"
                  title="拍照直传"
                >
                  <Camera className="w-4 h-4" />
                </button>
                <button
                  onClick={startVoice}
                  className="w-8 h-8 rounded-full bg-white/[0.06] text-slate-300 flex items-center justify-center active:scale-95"
                  title="语音输入"
                >
                  <Mic className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {snap.chat.composer.primaryAction === 'continue' && !inputText.trim() && attachedFiles.length === 0 && (
                  <button
                    onClick={() => void runClick('继续执行', { exact: true, region: 'main', label: '正在继续执行…' })}
                    className="px-3 h-9 rounded-full bg-emerald-500 text-slate-950 text-xs font-semibold flex items-center gap-1 active:scale-95"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>继续</span>
                  </button>
                )}
                {snap.chat.composer.primaryAction === 'stop' ? (
                  <button
                    onClick={() => void runClick(snap.chat.composer.primaryButtonName, { exact: false, region: 'main', label: '正在停止生成…' })}
                    className="w-9 h-9 rounded-full bg-rose-500 text-white flex items-center justify-center active:scale-95"
                  >
                    <Square className="w-4 h-4 fill-current" />
                  </button>
                ) : (
                  <button
                    onClick={() => void handleSend()}
                    disabled={sending || (!inputText.trim() && attachedFiles.length === 0)}
                    className="w-9 h-9 rounded-full bg-white text-slate-950 disabled:opacity-25 flex items-center justify-center active:scale-95 transition"
                  >
                    {sending ? <Upload className="w-4 h-4 animate-bounce" /> : <ArrowUp className="w-4 h-4 stroke-[2.5]" />}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SLIDE-OUT MINIMAX SIDEBAR DRAWER ==================== */}
      {drawerOpen && snap && (
        <div className="fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs" onClick={() => setDrawerOpen(false)} />
          <aside className="relative w-[82vw] max-w-[320px] h-full bg-[#0e121b] border-r border-white/[0.08] flex flex-col safe-top safe-bottom shadow-2xl z-10">
            {/* Drawer Header */}
            <div className="px-4 py-3.5 border-b border-white/[0.06] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#171d2c] border border-white/10 flex items-center justify-center overflow-hidden">
                  {script.iconDataUrl ? (
                    <img src={script.iconDataUrl} alt="" className="w-6 h-6 object-contain" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-sky-400" />
                  )}
                </div>
                <span className="font-bold text-sm text-white">{script.name}</span>
              </div>
              <button onClick={() => setDrawerOpen(false)} className="w-8 h-8 rounded-full glass-subtle flex items-center justify-center text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
              {/* Primary New Task Buttons */}
              {!isAntigravity ? (
                <div className="flex gap-2">
                  <button
                    onClick={() => void runClick('新建任务', { exact: true, region: 'sidebar', closeDrawer: true })}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-white text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>新建任务</span>
                  </button>
                  <button
                    onClick={() => void runClick('新建云端任务', { exact: true, region: 'sidebar', closeDrawer: true })}
                    className="px-3 py-2.5 rounded-xl glass-subtle text-sky-300 flex items-center justify-center active:scale-95"
                    title="新建云端任务"
                  >
                    <Cloud className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => void runClick('新建对话', { exact: true, region: 'sidebar', ct: 'Hyperlink', closeDrawer: true })}
                  className="w-full py-2.5 px-3 rounded-xl bg-white text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>新建对话</span>
                </button>
              )}

              {/* All Original Sidebar Navigation Items */}
              <div className="space-y-1">
                {snap.sidebar.navItems
                  .filter((item) => item.label !== '新建任务' && item.label !== '新建对话')
                  .map((item) => (
                    <button
                      key={item.label}
                      onClick={() => void runClick(item.label, { exact: true, region: 'sidebar', closeDrawer: true, waitMs: 850 })}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition active:scale-[0.98] ${
                        item.active ? 'bg-indigo-500/20 text-white font-semibold' : 'text-slate-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      {getNavIcon(item.label)}
                      <span>{item.label}</span>
                    </button>
                  ))}
              </div>

              {/* Local / Cloud Environment Switch (MiniMax) */}
              {!isAntigravity && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#090c12] border border-white/[0.06] text-xs">
                {(['本地', '云端'] as const).map((env) => (
                  <button
                    key={env}
                    onClick={() => void runClick(env, { exact: true, region: 'sidebar', ct: 'RadioButton', waitMs: 650 })}
                    className={`py-1.5 rounded-lg font-medium flex items-center justify-center gap-1.5 ${
                      snap.sidebar.envMode === env ? 'bg-[#1c2333] text-white shadow' : 'text-slate-400'
                    }`}
                  >
                    {env === '本地' ? <Laptop className="w-3.5 h-3.5" /> : <Cloud className="w-3.5 h-3.5" />}
                    <span>{env}</span>
                  </button>
                ))}
              </div>
              )}

              {/* Projects Section (MiniMax) */}
              {!isAntigravity && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-2 text-[11px] font-semibold text-slate-500">
                  <span>项目 ({snap.sidebar.projects.length})</span>
                  <button
                    onClick={() => void runClick('新建项目', { exact: true, region: 'sidebar', closeDrawer: true })}
                    className="text-sky-400 flex items-center gap-0.5"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>新建</span>
                  </button>
                </div>
                {snap.sidebar.projects.map((p) => (
                  <button
                    key={p.clickName}
                    onClick={() =>
                      void runClick(p.clickName, { exact: true, region: 'sidebar', maxH: 52, closeDrawer: true, waitMs: 850 })
                    }
                    className="w-full text-left px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.05] flex items-center gap-2.5 active:scale-[0.98]"
                  >
                    <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-100 truncate">{p.name}</div>
                      {p.path && <div className="text-[10px] text-slate-500 truncate">{p.path}</div>}
                    </div>
                  </button>
                ))}
              </div>
              )}

              {/* Recent Tasks / Conversations Section */}
              <div className="space-y-1.5">
                <div className="px-2 text-[11px] font-semibold text-slate-500">
                  {isAntigravity ? '历史对话' : '最近任务'} ({snap.sidebar.recentTasks.length})
                </div>
                {snap.sidebar.recentTasks.map((t) => (
                  <button
                    key={t.clickName}
                    onClick={() =>
                      void runClick(t.clickName, {
                        exact: true,
                        region: 'sidebar',
                        ct: isAntigravity ? 'Hyperlink' : undefined,
                        maxH: 52,
                        closeDrawer: true,
                        waitMs: 900,
                      })
                    }
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs flex items-center gap-2 active:scale-[0.98] ${
                      t.active ? 'bg-indigo-500/20 border border-indigo-400/35 text-white font-semibold' : 'bg-white/[0.02] text-slate-300'
                    }`}
                  >
                    <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${t.active ? 'text-emerald-400' : 'text-slate-500'}`} />
                    <span className="truncate">{t.title}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Drawer Footer (User & Credits) */}
            <div className="px-4 py-3 border-t border-white/[0.06] bg-[#0b0e16] text-[11px] text-slate-400 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">{snap.sidebar.userName || '已登录账号'}</span>
                {snap.sidebar.unreadText && (
                  <span className="flex items-center gap-1 text-amber-300">
                    <Bell className="w-3 h-3" />
                    <span>{snap.sidebar.unreadText.replace('站内信，', '')}</span>
                  </span>
                )}
              </div>
              {snap.sidebar.creditsText && <div className="text-[10px] text-slate-500">{snap.sidebar.creditsText}</div>}
            </div>
          </aside>
        </div>
      )}

      {/* ==================== MODEL & THINKING EFFORT BOTTOM SHEET ==================== */}
      {modelSheet && (() => {
        const normalizedOpts =
          modelSheet.modelOptions && modelSheet.modelOptions.length > 0
            ? modelSheet.modelOptions
            : modelSheet.models.map((m) => ({
                name: m,
                clickName: m,
                badge: '',
                requiresVip: false,
                selected: m.toLowerCase() === modelSheet.currentModel.toLowerCase(),
                efforts: undefined as string[] | undefined,
                currentEffort: modelSheet.currentEffort,
                effortGroupLabel: '思考力度',
              }));

        const focusedModelName = isAntigravity
          ? selectedModelDraft || modelSheet.currentModel
          : modelSheet.currentModel;
        const focusedOpt =
          normalizedOpts.find((o) => o.name.toLowerCase() === focusedModelName.toLowerCase()) || normalizedOpts[0];

        const effortList =
          isAntigravity && focusedOpt?.efforts && focusedOpt.efforts.length > 0
            ? focusedOpt.efforts.map((e) => ({ id: e, label: e }))
            : modelSheet.efforts;
        const activeEffortVal =
          isAntigravity && focusedOpt?.currentEffort
            ? focusedOpt.currentEffort
            : modelSheet.currentEffort;
        const effortTitle =
          isAntigravity && focusedOpt?.effortGroupLabel
            ? `${focusedOpt.name} · ${focusedOpt.effortGroupLabel}`
            : '思考强度 (Think Effort)';

        return (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end justify-center p-3">
          <div className="w-full max-w-md bg-[#121725] border border-white/10 rounded-3xl p-4 space-y-4">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">
                  {isAntigravity ? '反重力模型与思考力度' : '模型与思考强度'}
                </h3>
              </div>
              <button onClick={() => setModelSheet(null)} className="text-slate-400 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-medium text-slate-400">
                  {isAntigravity ? '第 1 步：点选模型（再选下方思考力度）' : '选择模型'}
                </span>
                <span className="text-[11px] text-slate-400">
                  当前：{modelSheet.currentModel}
                  {modelSheet.currentEffort ? ` · ${formatEffort(modelSheet.currentEffort)}` : ''}
                </span>
              </div>
              <div className="space-y-1.5 max-h-[34vh] overflow-y-auto">
                {normalizedOpts.map((opt) => {
                  const isCurrent = opt.name.toLowerCase() === modelSheet.currentModel.toLowerCase();
                  const isFocused = opt.name.toLowerCase() === focusedModelName.toLowerCase();
                  return (
                    <button
                      key={opt.clickName}
                      onClick={() => {
                        if (isAntigravity) {
                          setSelectedModelDraft(opt.name);
                          if (!opt.efforts || opt.efforts.length === 0) {
                            void applyModelOrEffort({ model: opt.name, closeOnDone: true });
                          }
                        } else {
                          void applyModelOrEffort({ model: opt.name, requiresVip: opt.requiresVip });
                        }
                      }}
                      className={`w-full text-left px-4 py-3 rounded-2xl border text-sm flex items-center justify-between gap-2 active:scale-[0.98] ${
                        isFocused
                          ? 'bg-sky-500/15 border-sky-400/45 text-white font-semibold'
                          : 'bg-white/[0.04] border-white/[0.07] text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="truncate">{opt.name}</span>
                        {isAntigravity && opt.currentEffort && (
                          <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-white/[0.08] text-slate-300 shrink-0">
                            {opt.currentEffort}
                          </span>
                        )}
                        {opt.badge && (
                          <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium shrink-0 ${
                            opt.requiresVip
                              ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                              : 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                          }`}>
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isCurrent && <Check className="w-4 h-4 text-emerald-400" />}
                        {isAntigravity && <ChevronRight className="w-4 h-4 text-slate-500" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {effortList.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-medium text-slate-400">
                    {isAntigravity ? `第 2 步：${effortTitle}` : effortTitle}
                  </span>
                  <span className="text-[11px] text-sky-300 font-medium">
                    当前：{formatEffort(activeEffortVal)}
                  </span>
                </div>
                <div className={`grid gap-2 ${effortList.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
                  {effortList.map((eff) => {
                    const active =
                      eff.id.toLowerCase() === (activeEffortVal || '').toLowerCase() &&
                      (!isAntigravity || focusedModelName.toLowerCase() === modelSheet.currentModel.toLowerCase());
                    return (
                      <button
                        key={eff.id}
                        onClick={() =>
                          void applyModelOrEffort({
                            model: isAntigravity ? focusedModelName : undefined,
                            effort: eff.id,
                            closeOnDone: isAntigravity,
                          })
                        }
                        className={`py-2.5 px-2 rounded-2xl border text-xs font-medium active:scale-95 transition ${
                          active
                            ? 'bg-white text-slate-950 border-white font-bold shadow'
                            : 'bg-white/[0.04] border-white/[0.08] text-slate-200'
                        }`}
                      >
                        {eff.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              onClick={() => setModelSheet(null)}
              className="w-full py-2.5 rounded-2xl glass-subtle text-xs font-medium text-slate-300 active:scale-[0.99]"
            >
              完成
            </button>
          </div>
        </div>
        );
      })()}

      {/* ==================== PC LOCAL FILE PICKER MODAL (ATTACH COMPUTER FILES DIRECTLY!) ==================== */}
      {pcPickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center p-2 sm:p-4">
          <div className="w-full max-w-lg h-[78vh] bg-[#101522] border border-white/10 rounded-3xl flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">选择电脑本地文件</h3>
              </div>
              <button onClick={() => setPcPickerOpen(false)} className="text-slate-400 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Authorized PC Workspace Tabs */}
            <div className="px-3 pt-2.5 pb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/[0.05]">
              {config.workspaces.map((ws) => (
                <button
                  key={ws.id}
                  onClick={() => {
                    setPcWsId(ws.id);
                    setPcPath('');
                    setPcSearch('');
                    void loadPcFiles(ws.id, '');
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap ${
                    pcWsId === ws.id ? 'bg-white text-slate-950 font-semibold' : 'glass-subtle text-slate-300'
                  }`}
                >
                  {ws.name}
                </button>
              ))}
            </div>

            {/* Search + Back Bar */}
            <div className="px-3 py-2 flex items-center gap-2 border-b border-white/[0.05]">
              {pcPath && !pcSearch && (
                <button
                  onClick={() => {
                    const parent = pcPath.includes('/') ? pcPath.split('/').slice(0, -1).join('/') : '';
                    setPcPath(parent);
                    void loadPcFiles(pcWsId, parent);
                  }}
                  className="px-2.5 py-1.5 rounded-xl glass-subtle text-xs text-slate-200 flex items-center gap-1 shrink-0"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>上级</span>
                </button>
              )}
              <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/[0.08]">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  value={pcSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPcSearch(val);
                    void loadPcFiles(pcWsId, pcPath, val);
                  }}
                  placeholder={pcPath ? `/${pcPath} 搜索文件名…` : '搜索电脑文件…'}
                  className="bg-transparent text-xs text-white placeholder-slate-500 w-full focus:outline-none"
                />
              </div>
            </div>

            {/* File List */}
            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5">
              {pcLoading ? (
                <div className="py-12 text-center text-xs text-slate-400">正在读取电脑目录…</div>
              ) : pcEntries.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">当前目录暂无文件</div>
              ) : (
                pcEntries.map((entry) => {
                  const selected = pcDraftSelected.some((x) => x.workspaceId === pcWsId && x.relativePath === entry.relativePath);
                  return (
                    <button
                      key={entry.relativePath}
                      onClick={() => {
                        if (entry.isDirectory) {
                          setPcSearch('');
                          setPcPath(entry.relativePath);
                          void loadPcFiles(pcWsId, entry.relativePath);
                        } else {
                          togglePcDraftFile(entry);
                        }
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-2xl border flex items-center gap-3 active:scale-[0.99] ${
                        selected
                          ? 'bg-sky-500/15 border-sky-400/45 text-white'
                          : 'bg-white/[0.03] border-white/[0.06] text-slate-200'
                      }`}
                    >
                      {entry.isDirectory ? (
                        <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                      ) : (
                        <FileText className="w-4 h-4 text-sky-300 shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium truncate">{entry.name}</div>
                        {!entry.isDirectory && (
                          <div className="text-[10px] text-slate-500">
                            {entry.size >= 1048576
                              ? `${(entry.size / 1048576).toFixed(1)} MB`
                              : `${Math.max(1, Math.round(entry.size / 1024))} KB`}
                          </div>
                        )}
                      </div>
                      {entry.isDirectory ? (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : selected ? (
                        <span className="w-5 h-5 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full border border-white/20 shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Confirm */}
            <div className="px-4 py-3 border-t border-white/[0.07] bg-[#0c101a] flex items-center justify-between gap-3">
              <span className="text-xs text-slate-400">已选 {pcDraftSelected.length} 个电脑文件</span>
              <button
                onClick={confirmPcFiles}
                disabled={pcDraftSelected.length === 0}
                className="px-5 py-2.5 rounded-2xl bg-white text-slate-950 disabled:opacity-30 text-xs font-bold active:scale-95"
              >
                添加到对话框 ({pcDraftSelected.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== VIP / MEMBERSHIP REMINDER MODAL (MINIMAX) ==================== */}
      {snap?.chat.activePrompt && snap.chat.activePrompt.kind === 'vip_required' && (
        <div className="fixed inset-0 z-50 bg-black/78 backdrop-blur-sm flex items-center justify-center p-5">
          <div className="w-full max-w-sm bg-[#131929] border border-amber-400/35 rounded-3xl p-5 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-amber-300" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white">{snap.chat.activePrompt.title}</h3>
              {snap.chat.activePrompt.detail && (
                <p className="text-xs text-slate-300 leading-relaxed">{snap.chat.activePrompt.detail}</p>
              )}
            </div>
            <div className="flex gap-2">
              {snap.chat.activePrompt.actions.map((act) => (
                <button
                  key={act.clickName}
                  onClick={() =>
                    void runClick(act.clickName, {
                      exact: true,
                      region: '',
                      waitMs: 500,
                      label: '正在关闭电脑端会员提示窗口…',
                    })
                  }
                  className="flex-1 py-2.5 rounded-2xl bg-white text-slate-950 text-sm font-bold active:scale-95"
                >
                  {act.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== POPUP OPTION PICKER SHEET (PERMISSION) ==================== */}
      {popupSheet && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end justify-center p-3">
          <div className="w-full max-w-md bg-[#121725] border border-white/10 rounded-3xl p-4 space-y-3">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-sm font-semibold text-white">选择 {popupSheet.title}</h3>
              <button onClick={() => setPopupSheet(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-[50vh] overflow-y-auto">
              {popupSheet.options.map((opt) => {
                const spaceIdx = opt.indexOf(' ');
                const title = isAntigravity && spaceIdx > 0 ? opt.slice(0, spaceIdx) : opt;
                const desc = isAntigravity && spaceIdx > 0 ? opt.slice(spaceIdx + 1).trim() : '';
                const isActive =
                  snap?.chat.composer.permissionLabel &&
                  title.toLowerCase() === snap.chat.composer.permissionLabel.toLowerCase();
                return (
                  <button
                    key={opt}
                    onClick={() => void pickDropdownOption(title)}
                    className={`w-full text-left px-4 py-3 rounded-2xl border active:scale-[0.98] flex items-center justify-between gap-2 ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-white'
                        : 'bg-white/[0.04] border-white/[0.07] text-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{title}</div>
                      {desc && <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">{desc}</div>}
                    </div>
                    {isActive && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ==================== LIVE DESKTOP PREVIEW MODAL (WORKSPACE / TERMINAL / 3D / GAME) ==================== */}
      {previewOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col safe-top safe-bottom">
          <div className="px-4 py-3 flex items-center justify-between border-b border-white/10 bg-[#0d111a]">
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setPreviewMode('right');
                  void loadPreviewImage('right', true);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-medium ${previewMode === 'right' ? 'bg-white text-slate-950' : 'glass-subtle text-slate-300'}`}
              >
                预览/工作区
              </button>
              <button
                onClick={() => {
                  setPreviewMode('full');
                  void loadPreviewImage('full', true);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-medium ${previewMode === 'full' ? 'bg-white text-slate-950' : 'glass-subtle text-slate-300'}`}
              >
                完整窗口
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void loadPreviewImage(previewMode, false)}
                className="w-8 h-8 rounded-full glass-subtle flex items-center justify-center text-sky-300"
              >
                <RefreshCw className={`w-4 h-4 ${previewLoading ? 'animate-spin' : ''}`} />
              </button>
              <button onClick={() => setPreviewOpen(false)} className="w-8 h-8 rounded-full glass-subtle flex items-center justify-center text-slate-300">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-3 flex items-center justify-center">
            {previewImg ? (
              <img src={previewImg} alt="电脑端实时预览" className="max-w-full rounded-xl border border-white/10 shadow-2xl" />
            ) : (
              <div className="text-xs text-slate-400">正在加载电脑端预览画面…</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ==================== MOBILE-READABLE STRUCTURED BLOCK RENDERER ====================
const RenderChatBlock: React.FC<{
  block: ChatBlockItem;
  onClickThinking: (name: string) => void;
  onClickChoice?: (name: string) => void;
  onToast: (msg: string) => void;
}> = ({ block, onClickThinking, onClickChoice, onToast }) => {
  if (block.kind === 'choices') {
    return (
      <div className="space-y-2 pt-1">
        {block.items.map((item) => (
          <button
            key={item.clickName}
            onClick={() => onClickChoice?.(item.clickName)}
            className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white/[0.05] border border-white/[0.1] text-[13.5px] text-sky-200 flex items-center justify-between gap-2 active:scale-[0.98]"
          >
            <span>{item.label}</span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        ))}
      </div>
    );
  }
  if (block.kind === 'heading') {
    return <h3 className="text-[16px] font-bold text-white pt-1">{block.text}</h3>;
  }

  if (block.kind === 'text') {
    return <p className="whitespace-pre-wrap break-words">{block.text}</p>;
  }

  if (block.kind === 'thinking') {
    return (
      <button
        onClick={() => onClickThinking(block.buttonName)}
        className="w-full text-left px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs text-slate-300 flex items-center justify-between gap-2 active:scale-[0.99]"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="truncate">{block.text}</span>
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      </button>
    );
  }

  if (block.kind === 'list') {
    return (
      <ul className="space-y-1.5 pl-4 list-disc marker:text-sky-400">
        {block.items.map((it, idx) => (
          <li key={idx} className="break-words text-[14.5px] leading-relaxed">
            {it}
          </li>
        ))}
      </ul>
    );
  }

  if (block.kind === 'code') {
    return (
      <div className="rounded-xl bg-[#070a10] border border-white/[0.08] overflow-hidden">
        <div className="px-3 py-1.5 bg-white/[0.04] border-b border-white/[0.06] flex items-center justify-between text-[11px] text-slate-400">
          <span>代码</span>
          <button
            onClick={() => {
              void navigator.clipboard.writeText(block.text).catch(() => {});
              onToast('已复制代码');
            }}
            className="flex items-center gap-1 text-sky-300"
          >
            <Copy className="w-3 h-3" />
            <span>复制代码</span>
          </button>
        </div>
        <pre className="p-3 text-xs font-mono text-emerald-200 overflow-x-auto whitespace-pre">{block.text}</pre>
      </div>
    );
  }

  if (block.kind === 'table') {
    const [head, ...body] = block.rows;
    if (!head) return null;
    return (
      <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#10141f]">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-white/[0.05] border-b border-white/[0.08]">
              {head.map((cell, ci) => (
                <th key={ci} className="px-3 py-2 font-semibold text-slate-200 whitespace-nowrap">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {body.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci} className="px-3 py-2 text-slate-300 break-words max-w-[220px]">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (block.kind === 'link') {
    return (
      <a
        href={block.url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-sky-400 underline break-all text-sm"
      >
        <span>{block.text}</span>
        <ExternalLink className="w-3 h-3 shrink-0" />
      </a>
    );
  }

  return null;
};
