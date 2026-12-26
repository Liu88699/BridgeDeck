import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  File as FileIcon,
  FileCode,
  FileImage,
  Folder,
  FolderPlus,
  Home,
  MonitorPlay,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FileEntry } from '@bridgedeck/shared';
import { api, PublicConfigResponse } from '../api/client';

interface FilesTabProps {
  config: PublicConfigResponse;
  onBack?: () => void;
  onToast: (msg: string) => void;
  onSendFileToVisual: (file: { workspaceId: string; relativePath: string; name: string }) => void;
  onSendFileToChat: (file: { workspaceId: string; relativePath: string; name: string; mimeType: string; size: number }) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export const FilesTab: React.FC<FilesTabProps> = ({ config, onBack, onToast, onSendFileToVisual, onSendFileToChat }) => {
  const workspaces = config.workspaces || [];
  const [wsId, setWsId] = useState<string>(workspaces[0]?.id || '');
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadName, setUploadName] = useState('');

  // Preview Modal
  const [preview, setPreview] = useState<{
    entry: FileEntry;
    kind: 'text' | 'image' | 'pdf' | 'media' | 'binary';
    content?: string;
    truncated?: boolean;
  } | null>(null);
  const [editingText, setEditingText] = useState(false);
  const [draftText, setDraftText] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!wsId && workspaces[0]) setWsId(workspaces[0].id);
  }, [workspaces, wsId]);

  const loadDir = async (targetWs = wsId, targetPath = currentPath) => {
    if (!targetWs) return;
    setLoading(true);
    try {
      const res = await api.listFiles(targetWs, targetPath);
      setCurrentPath(res.currentPath);
      setEntries(res.entries);
    } catch (err) {
      onToast(`加载目录失败: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (wsId && !searchQuery) {
      void loadDir(wsId, currentPath);
    }
  }, [wsId, currentPath]);

  const handleSearch = async () => {
    if (!searchQuery.trim()) {
      void loadDir(wsId, currentPath);
      return;
    }
    setLoading(true);
    try {
      const res = await api.searchFiles(wsId, searchQuery.trim());
      setEntries(res.entries);
    } catch (err) {
      onToast(`搜索失败: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !wsId) return;
    try {
      for (const file of Array.from(fileList)) {
        setUploadName(file.name);
        setUploadPct(0);
        await api.uploadFileSmart(wsId, currentPath, file, (p) => setUploadPct(p));
      }
      onToast(`成功上传 ${fileList.length} 个文件到电脑`);
      void loadDir(wsId, currentPath);
    } catch (err) {
      onToast(`上传失败: ${(err as Error).message}`);
    } finally {
      setUploadPct(null);
      setUploadName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleMkdir = async () => {
    const name = window.prompt('请输入新建文件夹名称：');
    if (!name || !name.trim()) return;
    try {
      const target = currentPath ? `${currentPath}/${name.trim()}` : name.trim();
      await api.mkdir(wsId, target);
      onToast(`已新建文件夹 ${name.trim()}`);
      void loadDir(wsId, currentPath);
    } catch (err) {
      onToast(`创建失败: ${(err as Error).message}`);
    }
  };

  const openEntry = async (entry: FileEntry) => {
    if (entry.isDirectory) {
      setSearchQuery('');
      setCurrentPath(entry.relativePath);
      return;
    }
    try {
      const res = await api.previewFile(wsId, entry.relativePath);
      setPreview({ entry, kind: res.kind, content: res.content, truncated: res.truncated });
      setDraftText(res.content || '');
      setEditingText(false);
    } catch (err) {
      onToast(`预览失败: ${(err as Error).message}`);
    }
  };

  const handleRename = async (entry: FileEntry) => {
    const nextName = window.prompt('重命名为：', entry.name);
    if (!nextName || !nextName.trim() || nextName.trim() === entry.name) return;
    const parent = entry.relativePath.includes('/') ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf('/')) : '';
    const toRel = parent ? `${parent}/${nextName.trim()}` : nextName.trim();
    try {
      await api.renameFile(wsId, entry.relativePath, toRel);
      onToast('已重命名');
      setPreview(null);
      void loadDir(wsId, currentPath);
    } catch (err) {
      onToast(`重命名失败: ${(err as Error).message}`);
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    if (!window.confirm(`确定将「${entry.name}」移入电脑回收站吗？`)) return;
    try {
      const res = await api.deleteFile(wsId, entry.relativePath, false);
      onToast(res.recycled ? '已移入电脑回收站' : '已删除');
      setPreview(null);
      void loadDir(wsId, currentPath);
    } catch (err) {
      onToast(`删除失败: ${(err as Error).message}`);
    }
  };

  const handleSaveText = async () => {
    if (!preview) return;
    try {
      await api.writeFile(wsId, preview.entry.relativePath, draftText);
      setPreview({ ...preview, content: draftText });
      setEditingText(false);
      onToast('文件修改已保存到电脑');
    } catch (err) {
      onToast(`保存失败: ${(err as Error).message}`);
    }
  };

  const breadcrumbs = currentPath ? currentPath.split('/') : [];

  return (
    <div className="flex flex-col h-full bg-[#070a10] safe-top safe-bottom">
      {onBack && (
        <header className="px-4 pt-3 pb-2.5 flex items-center justify-between border-b border-white/[0.06] shrink-0">
          <button
            onClick={onBack}
            className="flex items-center gap-1 pl-2 pr-3 py-1.5 rounded-full glass-subtle text-xs font-medium text-slate-200 active:scale-95"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>返回</span>
          </button>
          <h1 className="text-base font-semibold text-white">电脑文件</h1>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-full bg-white text-slate-950 text-xs font-semibold flex items-center gap-1 active:scale-95"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>上传</span>
          </button>
        </header>
      )}
      {/* Workspace Selector & Toolbar */}
      <div className="px-3.5 pt-2.5 pb-2.5 border-b border-white/[0.06] bg-[#0a0e17] space-y-2.5 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {workspaces.map((w) => (
            <button
              key={w.id}
              onClick={() => {
                setWsId(w.id);
                setCurrentPath('');
                setSearchQuery('');
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap border transition ${
                w.id === wsId
                  ? 'bg-sky-600 text-white border-sky-400'
                  : 'bg-slate-800/70 text-slate-300 border-slate-700'
              }`}
            >
              {w.name}
            </button>
          ))}
        </div>

        {/* Search + Upload Action Buttons */}
        <div className="flex items-center gap-1.5">
          <div className="flex-1 flex items-center bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5">
            <Search className="w-4 h-4 text-slate-400 mr-1.5 shrink-0" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleSearch()}
              placeholder="搜索电脑文件..."
              className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  void loadDir(wsId, currentPath);
                }}
                className="text-slate-400"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => void handleUploadFiles(e.target.files)} />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleUploadFiles(e.target.files)}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-medium active:scale-95 shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>上传</span>
          </button>
          <button
            onClick={() => cameraInputRef.current?.click()}
            className="p-1.5 rounded-xl bg-slate-800 border border-slate-700 text-emerald-300 active:scale-95 shrink-0"
            title="拍照上传到当前目录"
          >
            <Camera className="w-4 h-4" />
          </button>
          <button
            onClick={() => void handleMkdir()}
            className="p-1.5 rounded-xl bg-slate-800 border border-slate-700 text-amber-300 active:scale-95 shrink-0"
            title="新建文件夹"
          >
            <FolderPlus className="w-4 h-4" />
          </button>
          <button
            onClick={() => void loadDir(wsId, currentPath)}
            className="p-1.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 active:scale-95 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Breadcrumbs */}
        <div className="flex items-center gap-1 text-[11px] text-slate-400 overflow-x-auto whitespace-nowrap">
          <button onClick={() => setCurrentPath('')} className="flex items-center gap-1 text-sky-300">
            <Home className="w-3.5 h-3.5" />
            <span>根目录</span>
          </button>
          {breadcrumbs.map((seg, i) => {
            const pathTo = breadcrumbs.slice(0, i + 1).join('/');
            return (
              <React.Fragment key={pathTo}>
                <ChevronRight className="w-3 h-3 shrink-0 text-slate-600" />
                <button
                  onClick={() => setCurrentPath(pathTo)}
                  className={i === breadcrumbs.length - 1 ? 'text-slate-100 font-medium' : 'text-slate-400'}
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {uploadPct !== null && (
          <div className="bg-slate-900 rounded-xl p-2 border border-indigo-500/40 text-xs space-y-1">
            <div className="flex justify-between text-indigo-200">
              <span className="truncate">正在上传：{uploadName}</span>
              <span>{uploadPct}%</span>
            </div>
            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-indigo-500 transition-all" style={{ width: `${uploadPct}%` }} />
            </div>
          </div>
        )}
      </div>

      {/* File List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {entries.map((entry) => {
          const isImg = entry.mimeType.startsWith('image/');
          const isCode = /\.(ts|tsx|js|jsx|py|json|md|html|css|sh|ps1|go|rs|java|yml|yaml)$/i.test(entry.name);
          return (
            <div
              key={entry.relativePath}
              onClick={() => void openEntry(entry)}
              className="flex items-center gap-3 px-3.5 py-2.5 active:bg-slate-800/60 cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                {entry.isDirectory ? (
                  <Folder className="w-5 h-5 text-amber-400" />
                ) : isImg ? (
                  <FileImage className="w-5 h-5 text-emerald-400" />
                ) : isCode ? (
                  <FileCode className="w-5 h-5 text-sky-400" />
                ) : (
                  <FileIcon className="w-5 h-5 text-slate-400" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm text-slate-100 truncate font-medium">{entry.name}</div>
                <div className="text-[11px] text-slate-500 flex items-center gap-2">
                  <span>{entry.isDirectory ? '文件夹' : formatSize(entry.size)}</span>
                  <span>{new Date(entry.modifiedAt).toLocaleDateString()}</span>
                </div>
              </div>
              {!entry.isDirectory && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onSendFileToVisual({ workspaceId: wsId, relativePath: entry.relativePath, name: entry.name });
                  }}
                  className="px-2 py-1 rounded-lg bg-indigo-600/20 border border-indigo-500/40 text-[11px] text-indigo-200 shrink-0 active:scale-95"
                  title="传到 MiniMax 视觉遥控窗"
                >
                  传给 AI
                </button>
              )}
            </div>
          );
        })}
        {!loading && entries.length === 0 && (
          <div className="py-16 text-center text-slate-500 text-xs">当前目录为空，可点击右上角“上传”从手机传文件</div>
        )}
      </div>

      {/* File Preview & Actions Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
          <div className="w-full max-w-lg bg-[#111827] border border-slate-700 rounded-2xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{preview.entry.name}</div>
                <div className="text-[11px] text-slate-400">{formatSize(preview.entry.size)} · {preview.entry.relativePath}</div>
              </div>
              <button onClick={() => setPreview(null)} className="text-slate-400 ml-2">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Action Buttons */}
            <div className="flex flex-wrap gap-1.5 px-3 py-2 border-b border-slate-800 bg-slate-900/60 text-xs">
              <button
                onClick={() => {
                  onSendFileToVisual({ workspaceId: wsId, relativePath: preview.entry.relativePath, name: preview.entry.name });
                  setPreview(null);
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                <span>发到适配软件</span>
              </button>
              <button
                onClick={() => {
                  onSendFileToChat({
                    workspaceId: wsId,
                    relativePath: preview.entry.relativePath,
                    name: preview.entry.name,
                    mimeType: preview.entry.mimeType,
                    size: preview.entry.size,
                  });
                  setPreview(null);
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600/25 border border-sky-500/40 text-sky-200"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>发到我的 AI</span>
              </button>
              <a
                href={api.buildAuthedUrl(`/api/files/download?workspaceId=${encodeURIComponent(wsId)}&path=${encodeURIComponent(preview.entry.relativePath)}`)}
                download={preview.entry.name}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载</span>
              </a>
              <button
                onClick={() => void handleRename(preview.entry)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>重命名</span>
              </button>
              <button
                onClick={() => void handleDelete(preview.entry)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除</span>
              </button>
            </div>

            {/* Content Viewer */}
            <div className="flex-1 overflow-y-auto p-3">
              {preview.kind === 'image' && (
                <img
                  src={api.buildAuthedUrl(`/api/files/download?workspaceId=${encodeURIComponent(wsId)}&path=${encodeURIComponent(preview.entry.relativePath)}&inline=1`)}
                  alt={preview.entry.name}
                  className="max-w-full rounded-xl mx-auto"
                />
              )}
              {preview.kind === 'text' && (
                <div className="space-y-2">
                  <div className="flex justify-end gap-2">
                    {!editingText ? (
                      <button
                        onClick={() => setEditingText(true)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs text-sky-300"
                      >
                        在线编辑此文件
                      </button>
                    ) : (
                      <button
                        onClick={() => void handleSaveText()}
                        className="flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-medium"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>保存到电脑</span>
                      </button>
                    )}
                  </div>
                  {editingText ? (
                    <textarea
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      rows={16}
                      className="w-full p-3 rounded-xl bg-slate-950 border border-indigo-500/50 text-xs font-mono text-slate-100 focus:outline-none"
                    />
                  ) : (
                    <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap break-all">
                      {preview.content}
                    </pre>
                  )}
                </div>
              )}
              {(preview.kind === 'binary' || preview.kind === 'pdf' || preview.kind === 'media') && (
                <div className="py-10 text-center text-xs text-slate-400 space-y-2">
                  <p>该文件类型（{preview.entry.mimeType}）可直接下载或发送到电脑 AI 处理。</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
