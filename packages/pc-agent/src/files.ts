import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mime from 'mime-types';
import { ConfigStore } from './config.js';
import { FileEntry, WorkspaceConfig } from '@bridgedeck/shared';

const execFileAsync = promisify(execFile);

export interface ChunkUploadSession {
  uploadId: string;
  workspaceId: string;
  targetRelativePath: string;
  fileName: string;
  totalSize: number;
  totalChunks: number;
  receivedChunks: Set<number>;
  tempDir: string;
  createdAt: number;
}

export class FileService {
  private readonly uploads = new Map<string, ChunkUploadSession>();
  private readonly uploadTempRoot: string;

  constructor(private readonly store: ConfigStore) {
    this.uploadTempRoot = path.join(this.store.getDataDir(), 'tmp-uploads');
    fs.mkdirSync(this.uploadTempRoot, { recursive: true });
  }

  getWorkspace(workspaceId: string): WorkspaceConfig {
    const ws = this.store.get().workspaces.find((w) => w.id === workspaceId);
    if (!ws) {
      throw Object.assign(new Error(`工作区不存在: ${workspaceId}`), { statusCode: 404 });
    }
    return ws;
  }

  /**
   * Strict sandbox path resolver: prevents ../ traversal and symlink escape.
   */
  resolveSafePath(workspaceId: string, relativePath = ''): { workspace: WorkspaceConfig; absPath: string; normRel: string } {
    const ws = this.getWorkspace(workspaceId);
    const rootReal = fs.existsSync(ws.path) ? fs.realpathSync(ws.path) : path.resolve(ws.path);
    const cleaned = (relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const candidate = path.resolve(rootReal, cleaned);

    const isInside = (target: string, root: string): boolean => {
      const rel = path.relative(root, target);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    };

    if (!isInside(candidate, rootReal)) {
      throw Object.assign(new Error('安全拦截：禁止访问授权工作区之外的路径'), { statusCode: 403 });
    }

    // Walk up to deepest existing ancestor to verify realpath doesn't escape via symlink
    let probe = candidate;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    if (fs.existsSync(probe)) {
      const probeReal = fs.realpathSync(probe);
      if (!isInside(probeReal, rootReal)) {
        throw Object.assign(new Error('安全拦截：检测到符号链接越权路径'), { statusCode: 403 });
      }
    }

    const normRel = path.relative(rootReal, candidate).replace(/\\/g, '/');
    return { workspace: ws, absPath: candidate, normRel };
  }

  listDirectory(workspaceId: string, relativePath = ''): { currentPath: string; entries: FileEntry[] } {
    const { absPath, normRel } = this.resolveSafePath(workspaceId, relativePath);
    if (!fs.existsSync(absPath)) {
      throw Object.assign(new Error('目录不存在'), { statusCode: 404 });
    }
    const stat = fs.statSync(absPath);
    if (!stat.isDirectory()) {
      throw Object.assign(new Error('目标不是文件夹'), { statusCode: 400 });
    }

    const dirents = fs.readdirSync(absPath, { withFileTypes: true });
    const entries: FileEntry[] = [];
    for (const d of dirents) {
      if (d.name === 'desktop.ini' || d.name === 'Thumbs.db' || d.name === '$RECYCLE.BIN') continue;
      const itemAbs = path.join(absPath, d.name);
      try {
        const s = fs.statSync(itemAbs);
        const ext = d.isDirectory() ? '' : path.extname(d.name).toLowerCase();
        entries.push({
          name: d.name,
          relativePath: normRel ? `${normRel}/${d.name}` : d.name,
          isDirectory: s.isDirectory(),
          size: s.isDirectory() ? 0 : s.size,
          modifiedAt: s.mtime.toISOString(),
          extension: ext,
          mimeType: s.isDirectory() ? 'inode/directory' : String(mime.lookup(d.name) || 'application/octet-stream'),
        });
      } catch {
        // Ignore locked system entries
      }
    }

    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

    return { currentPath: normRel, entries };
  }

  searchFiles(workspaceId: string, query: string, baseRelPath = '', maxResults = 80): FileEntry[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const { absPath, normRel } = this.resolveSafePath(workspaceId, baseRelPath);
    const results: FileEntry[] = [];
    const ignoreDirs = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', '$RECYCLE.BIN']);

    const walk = (dir: string, relPrefix: string, depth: number) => {
      if (depth > 6 || results.length >= maxResults) return;
      let items: fs.Dirent[];
      try {
        items = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const item of items) {
        if (results.length >= maxResults) break;
        if (item.isDirectory() && ignoreDirs.has(item.name)) continue;
        const itemRel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        const itemAbs = path.join(dir, item.name);
        if (item.name.toLowerCase().includes(q)) {
          try {
            const s = fs.statSync(itemAbs);
            results.push({
              name: item.name,
              relativePath: itemRel,
              isDirectory: s.isDirectory(),
              size: s.isDirectory() ? 0 : s.size,
              modifiedAt: s.mtime.toISOString(),
              extension: s.isDirectory() ? '' : path.extname(item.name).toLowerCase(),
              mimeType: s.isDirectory() ? 'inode/directory' : String(mime.lookup(item.name) || 'application/octet-stream'),
            });
          } catch {
            // skip
          }
        }
        if (item.isDirectory()) {
          walk(itemAbs, itemRel, depth + 1);
        }
      }
    };

    walk(absPath, normRel, 0);
    return results;
  }

  readFilePreview(workspaceId: string, relativePath: string, maxBytes = 512 * 1024): {
    name: string;
    relativePath: string;
    size: number;
    mimeType: string;
    kind: 'text' | 'image' | 'pdf' | 'media' | 'binary';
    content?: string;
    truncated?: boolean;
  } {
    const { absPath, normRel } = this.resolveSafePath(workspaceId, relativePath);
    if (!fs.existsSync(absPath)) {
      throw Object.assign(new Error('文件不存在'), { statusCode: 404 });
    }
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      throw Object.assign(new Error('无法预览目录'), { statusCode: 400 });
    }
    const name = path.basename(absPath);
    const mimeType = String(mime.lookup(name) || 'application/octet-stream');
    const ext = path.extname(name).toLowerCase();

    if (mimeType.startsWith('image/')) {
      return { name, relativePath: normRel, size: stat.size, mimeType, kind: 'image' };
    }
    if (mimeType === 'application/pdf') {
      return { name, relativePath: normRel, size: stat.size, mimeType, kind: 'pdf' };
    }
    if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
      return { name, relativePath: normRel, size: stat.size, mimeType, kind: 'media' };
    }

    const textExts = new Set([
      '.txt', '.md', '.json', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java',
      '.kt', '.c', '.cpp', '.h', '.cs', '.css', '.scss', '.html', '.xml', '.yaml', '.yml', '.toml', '.ini',
      '.env', '.sh', '.ps1', '.bat', '.sql', '.csv', '.log', '.vue', '.svelte', '.gradle', '.dockerfile',
    ]);
    const isText = mimeType.startsWith('text/') || mimeType.includes('json') || mimeType.includes('xml') || textExts.has(ext) || name.toLowerCase() === 'dockerfile';

    if (!isText) {
      return { name, relativePath: normRel, size: stat.size, mimeType, kind: 'binary' };
    }

    const readLen = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(readLen);
    const fd = fs.openSync(absPath, 'r');
    try {
      fs.readSync(fd, buf, 0, readLen, 0);
    } finally {
      fs.closeSync(fd);
    }

    return {
      name,
      relativePath: normRel,
      size: stat.size,
      mimeType,
      kind: 'text',
      content: buf.toString('utf8'),
      truncated: stat.size > maxBytes,
    };
  }

  writeTextFile(workspaceId: string, relativePath: string, content: string): { relativePath: string; size: number } {
    const { workspace, absPath, normRel } = this.resolveSafePath(workspaceId, relativePath);
    if (workspace.readOnly) {
      throw Object.assign(new Error('当前工作区为只读模式'), { statusCode: 403 });
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
    const stat = fs.statSync(absPath);
    return { relativePath: normRel, size: stat.size };
  }

  createDirectory(workspaceId: string, relativePath: string): { relativePath: string } {
    const { workspace, absPath, normRel } = this.resolveSafePath(workspaceId, relativePath);
    if (workspace.readOnly) {
      throw Object.assign(new Error('当前工作区为只读模式'), { statusCode: 403 });
    }
    fs.mkdirSync(absPath, { recursive: true });
    return { relativePath: normRel };
  }

  renameOrMove(workspaceId: string, fromRel: string, toRel: string): { relativePath: string } {
    const src = this.resolveSafePath(workspaceId, fromRel);
    const dst = this.resolveSafePath(workspaceId, toRel);
    if (src.workspace.readOnly) {
      throw Object.assign(new Error('当前工作区为只读模式'), { statusCode: 403 });
    }
    if (!fs.existsSync(src.absPath)) {
      throw Object.assign(new Error('源文件或目录不存在'), { statusCode: 404 });
    }
    fs.mkdirSync(path.dirname(dst.absPath), { recursive: true });
    fs.renameSync(src.absPath, dst.absPath);
    return { relativePath: dst.normRel };
  }

  async deletePath(workspaceId: string, relativePath: string, permanent = false): Promise<{ deleted: string; recycled: boolean }> {
    const { workspace, absPath, normRel } = this.resolveSafePath(workspaceId, relativePath);
    if (workspace.readOnly) {
      throw Object.assign(new Error('当前工作区为只读模式'), { statusCode: 403 });
    }
    if (!normRel) {
      throw Object.assign(new Error('禁止删除工作区根目录'), { statusCode: 403 });
    }
    if (!fs.existsSync(absPath)) {
      throw Object.assign(new Error('文件或目录不存在'), { statusCode: 404 });
    }

    if (!permanent && process.platform === 'win32') {
      const stat = fs.statSync(absPath);
      const escaped = absPath.replace(/'/g, "''");
      const psCmd = stat.isDirectory()
        ? `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}','OnlyErrorDialogs','SendToRecycleBin')`
        : `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}','OnlyErrorDialogs','SendToRecycleBin')`;
      try {
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { timeout: 15000 });
        return { deleted: normRel, recycled: true };
      } catch {
        // fallback to permanent if recycle bin unavailable (e.g. network drive)
      }
    }

    fs.rmSync(absPath, { recursive: true, force: true });
    return { deleted: normRel, recycled: false };
  }

  // Save direct uploaded buffer
  saveBuffer(
    workspaceId: string,
    folderRelativePath: string,
    fileName: string,
    data: Buffer,
  ): { relativePath: string; absolutePath: string; size: number; mimeType: string } {
    const safeName = path.basename(fileName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || `upload_${Date.now()}`;
    const targetRel = folderRelativePath ? `${folderRelativePath.replace(/\/+$/, '')}/${safeName}` : safeName;
    const { workspace, absPath, normRel } = this.resolveSafePath(workspaceId, targetRel);
    if (workspace.readOnly) {
      throw Object.assign(new Error('当前工作区为只读模式'), { statusCode: 403 });
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, data);
    return {
      relativePath: normRel,
      absolutePath: absPath,
      size: data.length,
      mimeType: String(mime.lookup(safeName) || 'application/octet-stream'),
    };
  }

  // Chunked resumable upload API
  initChunkUpload(params: {
    workspaceId: string;
    folderRelativePath: string;
    fileName: string;
    totalSize: number;
    totalChunks: number;
  }): { uploadId: string; targetRelativePath: string } {
    const safeName = path.basename(params.fileName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || `file_${Date.now()}`;
    const targetRel = params.folderRelativePath
      ? `${params.folderRelativePath.replace(/\/+$/, '')}/${safeName}`
      : safeName;
    const { workspace, normRel } = this.resolveSafePath(params.workspaceId, targetRel);
    if (workspace.readOnly) {
      throw Object.assign(new Error('当前工作区为只读模式'), { statusCode: 403 });
    }

    const uploadId = crypto.randomUUID();
    const tempDir = path.join(this.uploadTempRoot, uploadId);
    fs.mkdirSync(tempDir, { recursive: true });

    this.uploads.set(uploadId, {
      uploadId,
      workspaceId: params.workspaceId,
      targetRelativePath: normRel,
      fileName: safeName,
      totalSize: params.totalSize,
      totalChunks: params.totalChunks,
      receivedChunks: new Set(),
      tempDir,
      createdAt: Date.now(),
    });
    return { uploadId, targetRelativePath: normRel };
  }

  writeChunk(uploadId: string, chunkIndex: number, data: Buffer): { received: number; totalChunks: number } {
    const session = this.uploads.get(uploadId);
    if (!session) {
      throw Object.assign(new Error('上传会话不存在或已过期'), { statusCode: 404 });
    }
    if (chunkIndex < 0 || chunkIndex >= session.totalChunks) {
      throw Object.assign(new Error('无效分片索引'), { statusCode: 400 });
    }
    fs.writeFileSync(path.join(session.tempDir, `${chunkIndex}.part`), data);
    session.receivedChunks.add(chunkIndex);
    return { received: session.receivedChunks.size, totalChunks: session.totalChunks };
  }

  completeChunkUpload(uploadId: string, expectedSha256?: string): {
    workspaceId: string;
    relativePath: string;
    absolutePath: string;
    fileName: string;
    size: number;
    sha256: string;
    mimeType: string;
  } {
    const session = this.uploads.get(uploadId);
    if (!session) {
      throw Object.assign(new Error('上传会话不存在或已过期'), { statusCode: 404 });
    }
    if (session.receivedChunks.size !== session.totalChunks) {
      throw Object.assign(
        new Error(`分片不完整：已收到 ${session.receivedChunks.size}/${session.totalChunks}`),
        { statusCode: 400 },
      );
    }

    const { absPath, normRel } = this.resolveSafePath(session.workspaceId, session.targetRelativePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    const hash = crypto.createHash('sha256');
    const outFd = fs.openSync(absPath, 'w');
    let written = 0;
    try {
      for (let i = 0; i < session.totalChunks; i++) {
        const chunkBuf = fs.readFileSync(path.join(session.tempDir, `${i}.part`));
        hash.update(chunkBuf);
        fs.writeSync(outFd, chunkBuf);
        written += chunkBuf.length;
      }
    } finally {
      fs.closeSync(outFd);
      fs.rmSync(session.tempDir, { recursive: true, force: true });
      this.uploads.delete(uploadId);
    }

    const sha256 = hash.digest('hex');
    if (expectedSha256 && expectedSha256.toLowerCase() !== sha256.toLowerCase()) {
      fs.rmSync(absPath, { force: true });
      throw Object.assign(new Error('文件 SHA-256 校验失败，请重新上传'), { statusCode: 400 });
    }

    return {
      workspaceId: session.workspaceId,
      relativePath: normRel,
      absolutePath: absPath,
      fileName: session.fileName,
      size: written,
      sha256,
      mimeType: String(mime.lookup(session.fileName) || 'application/octet-stream'),
    };
  }
}
