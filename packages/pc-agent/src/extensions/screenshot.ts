import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class ScreenshotExtension {
  async capturePngBuffer(): Promise<Buffer> {
    const tmpFile = path.join(os.tmpdir(), `bridgedeck-shot-${crypto.randomBytes(6).toString('hex')}.png`);
    try {
      if (process.platform === 'win32') {
        const escaped = tmpFile.replace(/'/g, "''");
        const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
if ($bounds.Width -le 0 -or $bounds.Height -le 0) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
}
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`;
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
          timeout: 10000,
          windowsHide: true,
        });
      } else if (process.platform === 'darwin') {
        await execFileAsync('screencapture', ['-x', tmpFile], { timeout: 10000 });
      } else {
        await execFileAsync('scrot', [tmpFile], { timeout: 10000 });
      }
      return fs.readFileSync(tmpFile);
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.rmSync(tmpFile, { force: true });
      }
    }
  }
}
