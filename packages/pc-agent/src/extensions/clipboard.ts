import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class ClipboardExtension {
  async readText(): Promise<string> {
    if (process.platform === 'win32') {
      const ps = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $t = Get-Clipboard -Raw -ErrorAction SilentlyContinue; if ($t) { [Console]::Write($t) }';
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        timeout: 5000,
        maxBuffer: 2 * 1024 * 1024,
      });
      return stdout;
    }
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync('pbpaste', [], { timeout: 5000 });
      return stdout;
    }
    try {
      const { stdout } = await execFileAsync('xclip', ['-o', '-selection', 'clipboard'], { timeout: 5000 });
      return stdout;
    } catch {
      return '';
    }
  }

  async writeText(text: string): Promise<void> {
    if (process.platform === 'win32') {
      const b64 = Buffer.from(text, 'utf8').toString('base64');
      const ps = `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')); Set-Clipboard -Value $txt`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        timeout: 5000,
      });
      return;
    }
    if (process.platform === 'darwin') {
      await new Promise<void>((resolve, reject) => {
        const p = execFile('pbcopy', [], (err) => (err ? reject(err) : resolve()));
        p.stdin?.end(text);
      });
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const p = execFile('xclip', ['-i', '-selection', 'clipboard'], (err) => (err ? reject(err) : resolve()));
      p.stdin?.end(text);
    });
  }
}
