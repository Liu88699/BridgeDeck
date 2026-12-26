import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { ConfigStore } from '../config.js';
import { FileService } from '../files.js';
import { ChatAttachment } from '@bridgedeck/shared';

const execAsync = promisify(exec);

function globMatch(fileName: string, pattern: string): boolean {
  const p = pattern.trim();
  if (!p || p === '*') return true;
  const regexStr = '^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  return new RegExp(regexStr, 'i').test(fileName);
}

export class InboxEngine {
  constructor(
    private readonly store: ConfigStore,
    private readonly files: FileService,
  ) {}

  async handleUploadedFile(
    uploaded: {
      workspaceId: string;
      relativePath: string;
      absolutePath: string;
      fileName: string;
      size: number;
      mimeType: string;
    },
    triggerAiPrompt: (channelId: string, prompt: string, attachments: ChatAttachment[]) => Promise<void>,
    broadcast: (ruleName: string, fileName: string, channelId?: string, output?: string) => void,
  ): Promise<void> {
    const rules = this.store.get().inboxRules.filter((r) => r.enabled && r.workspaceId === uploaded.workspaceId);
    const normUploaded = uploaded.relativePath.replace(/\\/g, '/');

    for (const rule of rules) {
      const folder = rule.folderRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const matchesFolder = folder === '' || normUploaded === folder || normUploaded.startsWith(`${folder}/`);
      if (!matchesFolder) continue;
      if (!globMatch(uploaded.fileName, rule.filePattern)) continue;

      if (rule.actionType === 'ai_prompt' && rule.channelId && rule.promptTemplate) {
        const prompt = rule.promptTemplate
          .replace(/\{\{fileName\}\}/g, uploaded.fileName)
          .replace(/\{\{relativePath\}\}/g, normUploaded)
          .replace(/\{\{absolutePath\}\}/g, uploaded.absolutePath);
        const attachment: ChatAttachment = {
          id: `inbox-${Date.now()}`,
          name: uploaded.fileName,
          workspaceId: uploaded.workspaceId,
          relativePath: normUploaded,
          absolutePath: uploaded.absolutePath,
          mimeType: uploaded.mimeType,
          size: uploaded.size,
          isImage: uploaded.mimeType.startsWith('image/'),
        };
        broadcast(rule.name, uploaded.fileName, rule.channelId, '已触发 AI 自动分析');
        void triggerAiPrompt(rule.channelId, prompt, [attachment]);
      } else if (rule.actionType === 'shell_command' && rule.commandTemplate) {
        const ws = this.files.getWorkspace(uploaded.workspaceId);
        const cmd = rule.commandTemplate
          .replace(/\{\{fileName\}\}/g, uploaded.fileName)
          .replace(/\{\{relativePath\}\}/g, normUploaded)
          .replace(/\{\{absolutePath\}\}/g, uploaded.absolutePath);
        try {
          const { stdout, stderr } = await execAsync(cmd, { cwd: ws.path, timeout: 60000 });
          broadcast(rule.name, uploaded.fileName, undefined, (stdout || stderr || '执行完成').slice(0, 500));
        } catch (err) {
          broadcast(rule.name, uploaded.fileName, undefined, `执行失败：${(err as Error).message}`);
        }
      }
    }
  }
}
