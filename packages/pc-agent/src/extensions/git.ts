import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitStatusInfo } from '@bridgedeck/shared';

const execFileAsync = promisify(execFile);

export class GitExtension {
  private async runGit(cwd: string, args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  }

  async getStatus(cwd: string): Promise<GitStatusInfo> {
    try {
      const branch = (await this.runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      const raw = await this.runGit(cwd, ['status', '--porcelain=v1', '-b']);
      const lines = raw.split(/\r?\n/).filter(Boolean);
      let ahead = 0;
      let behind = 0;
      const files: GitStatusInfo['files'] = [];

      for (const line of lines) {
        if (line.startsWith('## ')) {
          const aheadM = line.match(/ahead (\d+)/);
          const behindM = line.match(/behind (\d+)/);
          if (aheadM) ahead = Number(aheadM[1]);
          if (behindM) behind = Number(behindM[1]);
          continue;
        }
        const x = line[0] || ' ';
        const y = line[1] || ' ';
        const filePath = line.slice(3).trim();
        const staged = x !== ' ' && x !== '?';
        const status = (x + y).trim() || 'M';
        files.push({ path: filePath, status, staged });
      }
      return { isRepo: true, branch, ahead, behind, files };
    } catch {
      return { isRepo: false, branch: '', ahead: 0, behind: 0, files: [] };
    }
  }

  async getDiff(cwd: string, filePath?: string): Promise<string> {
    try {
      const args = ['diff'];
      if (filePath) args.push('--', filePath);
      const unstaged = await this.runGit(cwd, args);
      const stagedArgs = ['diff', '--cached'];
      if (filePath) stagedArgs.push('--', filePath);
      const staged = await this.runGit(cwd, stagedArgs);
      return [staged ? `=== Staged Changes ===\n${staged}` : '', unstaged ? `=== Unstaged Changes ===\n${unstaged}` : '']
        .filter(Boolean)
        .join('\n\n') || '当前工作区无未提交的代码变更。';
    } catch (err) {
      return `无法获取 Git Diff：${(err as Error).message}`;
    }
  }

  async commitAll(cwd: string, message: string): Promise<string> {
    if (!message.trim()) {
      throw new Error('提交信息不能为空');
    }
    await this.runGit(cwd, ['add', '-A']);
    return await this.runGit(cwd, ['commit', '-m', message.trim()]);
  }

  async revertFile(cwd: string, filePath: string): Promise<string> {
    return await this.runGit(cwd, ['checkout', '--', filePath]);
  }
}
