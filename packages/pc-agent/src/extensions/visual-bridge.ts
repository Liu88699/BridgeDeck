import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WindowInfo } from '@bridgedeck/shared';

const execFileAsync = promisify(execFile);

export interface WindowCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
  snapSplitters?: boolean;
}

const WIN32_CAPTURE_CS = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class BridgeWinCapture {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

  static Rectangle GetPureClientScreenRect(IntPtr hWnd) {
    RECT cr;
    if (GetClientRect(hWnd, out cr) && cr.Right > 50 && cr.Bottom > 50) {
      POINT pt = new POINT { X = 0, Y = 0 };
      if (ClientToScreen(hWnd, ref pt)) {
        var raw = new Rectangle(pt.X, pt.Y, cr.Right - cr.Left, cr.Bottom - cr.Top);
        Screen scr = Screen.FromHandle(hWnd);
        Rectangle clipped = Rectangle.Intersect(raw, scr.Bounds);
        if (clipped.Width > 50 && clipped.Height > 50) return clipped;
        return raw;
      }
    }
    RECT wr;
    if (GetWindowRect(hWnd, out wr) && (wr.Right - wr.Left) > 50 && (wr.Bottom - wr.Top) > 50) {
      return new Rectangle(wr.Left, wr.Top, wr.Right - wr.Left, wr.Bottom - wr.Top);
    }
    return Screen.PrimaryScreen.Bounds;
  }

  public static List<string> ListWindows() {
    SetProcessDPIAware();
    var lines = new List<string>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      var sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString().Trim();
      if (string.IsNullOrEmpty(title)) return true;
      Rectangle rect = GetPureClientScreenRect(hWnd);
      if (rect.Width < 120 || rect.Height < 80) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      string pname = "";
      string ppath = "";
      try {
        var p = Process.GetProcessById((int)pid);
        pname = p.ProcessName;
        try { ppath = p.MainModule.FileName; } catch {}
      } catch {}
      lines.Add(string.Format("{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}",
        hWnd.ToInt64(),
        pname.Replace("|"," "),
        title.Replace("|"," "),
        rect.Left, rect.Top, rect.Width, rect.Height,
        ppath.Replace("|","")));
      return true;
    }, IntPtr.Zero);
    return lines;
  }

  public static IntPtr FindMatchingWindow(string match) {
    SetProcessDPIAware();
    if (string.IsNullOrEmpty(match) || match == "__FULLSCREEN__") return IntPtr.Zero;
    long hwndNum;
    if (long.TryParse(match, out hwndNum) && hwndNum > 0) {
      return new IntPtr(hwndNum);
    }
    string needle = match.ToLowerInvariant();
    IntPtr found = IntPtr.Zero;
    long bestArea = -1;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      var sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      string pname = "";
      try { pname = Process.GetProcessById((int)pid).ProcessName; } catch {}
      if (title.ToLowerInvariant().Contains(needle) || pname.ToLowerInvariant().Contains(needle)) {
        Rectangle rect = GetPureClientScreenRect(hWnd);
        long area = (long)rect.Width * (long)rect.Height;
        if (rect.Width >= 320 && rect.Height >= 220 && area > bestArea) {
          bestArea = area;
          found = hWnd;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static string ExtractIconBase64(string match, string explicitExePath) {
    SetProcessDPIAware();
    string exePath = explicitExePath;
    if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) {
      IntPtr hWnd = FindMatchingWindow(match);
      if (hWnd != IntPtr.Zero) {
        uint pid;
        GetWindowThreadProcessId(hWnd, out pid);
        try { exePath = Process.GetProcessById((int)pid).MainModule.FileName; } catch {}
      }
    }
    if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return "";
    try {
      using (Icon ico = Icon.ExtractAssociatedIcon(exePath)) {
        if (ico == null) return "";
        using (Bitmap bmp = ico.ToBitmap())
        using (var ms = new MemoryStream()) {
          bmp.Save(ms, ImageFormat.Png);
          return Convert.ToBase64String(ms.ToArray());
        }
      }
    } catch {
      return "";
    }
  }

  public static Rectangle GetTargetRect(string match, bool focusFirst) {
    SetProcessDPIAware();
    IntPtr hWnd = FindMatchingWindow(match);
    if (hWnd != IntPtr.Zero) {
      if (focusFirst) {
        if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
        SetForegroundWindow(hWnd);
        Thread.Sleep(130);
      }
      return GetPureClientScreenRect(hWnd);
    }
    return Screen.PrimaryScreen.Bounds;
  }

  static List<int> DetectVerticalSplitters(Bitmap fullBmp) {
    var splitters = new List<int>();
    int w = fullBmp.Width;
    int h = fullBmp.Height;
    if (w < 400 || h < 250) return splitters;

    int sampleRows = 48;
    int yStart = (int)(h * 0.14);
    int yEnd = (int)(h * 0.86);
    int yStep = Math.Max(1, (yEnd - yStart) / sampleRows);

    var bdata = fullBmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    try {
      int stride = bdata.Stride;
      byte[] pixels = new byte[stride * h];
      Marshal.Copy(bdata.Scan0, pixels, 0, pixels.Length);

      var candidates = new List<int>();
      for (int x = 30; x < w - 30; x++) {
        int uniformMatches = 0;
        int contrastHits = 0;
        int prevLum = -1;
        int samples = 0;

        for (int y = yStart; y < yEnd; y += yStep) {
          int off = y * stride + x * 4;
          int lum = (pixels[off] + pixels[off + 1] + pixels[off + 2]) / 3;
          int offL = y * stride + (x - 3) * 4;
          int offR = y * stride + (x + 3) * 4;
          int lumL = (pixels[offL] + pixels[offL + 1] + pixels[offL + 2]) / 3;
          int lumR = (pixels[offR] + pixels[offR + 1] + pixels[offR + 2]) / 3;

          if (prevLum >= 0 && Math.Abs(lum - prevLum) <= 8) uniformMatches++;
          prevLum = lum;

          int diffLine = Math.Max(Math.Abs(lum - lumL), Math.Abs(lum - lumR));
          int diffBg = Math.Abs(lumL - lumR);
          if (diffLine >= 12 || diffBg >= 10) contrastHits++;
          samples++;
        }

        if (samples > 10 && uniformMatches >= (int)(samples * 0.82) && contrastHits >= (int)(samples * 0.72)) {
          candidates.Add(x);
        }
      }

      int i = 0;
      while (i < candidates.Count) {
        int start = candidates[i];
        int end = start;
        while (i + 1 < candidates.Count && candidates[i + 1] <= end + 6) {
          i++;
          end = candidates[i];
        }
        splitters.Add((start + end) / 2);
        i++;
      }
    } finally {
      fullBmp.UnlockBits(bdata);
    }
    return splitters;
  }

  public static string CaptureCropJpeg(string match, double rx, double ry, double rw, double rh, string outPath, int quality, bool focusFirst, bool snapSplitters) {
    Rectangle fullRect = GetTargetRect(match, focusFirst);
    double cx = Math.Max(0.0, Math.Min(0.99, rx));
    double cy = Math.Max(0.0, Math.Min(0.99, ry));
    double cw = Math.Max(0.01, Math.Min(1.0 - cx, rw));
    double ch = Math.Max(0.01, Math.Min(1.0 - cy, rh));

    using (var fullBmp = new Bitmap(fullRect.Width, fullRect.Height)) {
      using (var gFull = Graphics.FromImage(fullBmp)) {
        gFull.CopyFromScreen(fullRect.Left, fullRect.Top, 0, 0, fullRect.Size);
      }

      if (snapSplitters && cw < 0.96) {
        var splitters = DetectVerticalSplitters(fullBmp);
        if (splitters.Count > 0) {
          double leftEdge = cx;
          double rightEdge = cx + cw;
          double maxSnap = 0.28;

          if (leftEdge > 0.03) {
            double best = leftEdge;
            double bestDist = maxSnap;
            foreach (int sx in splitters) {
              double sr = (double)sx / fullRect.Width;
              double d = Math.Abs(sr - leftEdge);
              if (d < bestDist && sr < rightEdge - 0.12) { bestDist = d; best = sr; }
            }
            leftEdge = best;
          }

          if (rightEdge < 0.97) {
            double best = rightEdge;
            double bestDist = maxSnap;
            foreach (int sx in splitters) {
              double sr = (double)sx / fullRect.Width;
              double d = Math.Abs(sr - rightEdge);
              if (d < bestDist && sr > leftEdge + 0.12) { bestDist = d; best = sr; }
            }
            rightEdge = best;
          }

          if (rightEdge - leftEdge >= 0.10) {
            cx = leftEdge;
            cw = rightEdge - leftEdge;
          }
        }
      }

      int capX = (int)Math.Round(fullRect.Width * cx);
      int capY = (int)Math.Round(fullRect.Height * cy);
      int capW = Math.Max(16, Math.Min(fullRect.Width - capX, (int)Math.Round(fullRect.Width * cw)));
      int capH = Math.Max(16, Math.Min(fullRect.Height - capY, (int)Math.Round(fullRect.Height * ch)));

      using (var cropBmp = fullBmp.Clone(new Rectangle(capX, capY, capW, capH), fullBmp.PixelFormat)) {
        ImageCodecInfo jpgEncoder = null;
        foreach (var c in ImageCodecInfo.GetImageDecoders()) {
          if (c.FormatID == ImageFormat.Jpeg.Guid) { jpgEncoder = c; break; }
        }
        if (jpgEncoder != null) {
          var ep = new EncoderParameters(1);
          ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
          cropBmp.Save(outPath, jpgEncoder, ep);
        } else {
          cropBmp.Save(outPath, ImageFormat.Jpeg);
        }
      }
    }
    return string.Format(System.Globalization.CultureInfo.InvariantCulture, "{0}|{1}|{2}|{3}|{4:F4}|{5:F4}|{6:F4}|{7:F4}",
      fullRect.Left, fullRect.Top, fullRect.Width, fullRect.Height, cx, cy, cw, ch);
  }
}
`;

export class VisualBridgeExtension {
  private readonly helperPath: string;

  constructor(dataDir: string) {
    this.helperPath = path.join(dataDir, 'BridgeWinCapture.cs');
    fs.writeFileSync(this.helperPath, WIN32_CAPTURE_CS, 'utf8');
  }

  private async runPs(body: string, timeout = 15000): Promise<string> {
    if (process.platform !== 'win32') {
      throw new Error('窗口图标与预览抓拍当前仅在 Windows 电脑端支持');
    }
    const csEscaped = this.helperPath.replace(/'/g, "''");
    const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -Path '${csEscaped}' -ReferencedAssemblies System.Windows.Forms,System.Drawing
${body}
`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-STA', '-NoProfile', '-NonInteractive', '-Command', script],
      { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    );
    return stdout;
  }

  async listWindows(): Promise<WindowInfo[]> {
    if (process.platform !== 'win32') return [];
    const out = await this.runPs('[BridgeWinCapture]::ListWindows() | ForEach-Object { Write-Output $_ }');
    const results: WindowInfo[] = [];
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split('|');
      if (parts.length < 7) continue;
      results.push({
        hwnd: parts[0],
        processName: parts[1],
        title: parts[2],
        left: Number(parts[3]) || 0,
        top: Number(parts[4]) || 0,
        width: Number(parts[5]) || 0,
        height: Number(parts[6]) || 0,
        processPath: parts[7] || undefined,
      });
    }
    return results;
  }

  async extractWindowIconDataUrl(windowMatch: string, explicitExePath = ''): Promise<string> {
    if (process.platform !== 'win32') return '';
    const mEsc = (windowMatch || '').replace(/'/g, "''");
    const pEsc = (explicitExePath || '').replace(/'/g, "''");
    const b64 = (await this.runPs(`Write-Output ([BridgeWinCapture]::ExtractIconBase64('${mEsc}', '${pEsc}'))`)).trim();
    return b64 ? `data:image/png;base64,${b64}` : '';
  }

  async captureCropJpeg(
    windowMatch: string,
    crop: WindowCropRect = { x: 0, y: 0, w: 1, h: 1 },
    quality = 76,
    focusFirst = false,
  ): Promise<{ buffer: Buffer; rect: { left: number; top: number; width: number; height: number }; effectiveCrop: WindowCropRect }> {
    const tmpFile = path.join(os.tmpdir(), `bd-crop-${crypto.randomBytes(6).toString('hex')}.jpg`);
    try {
      const mEsc = (windowMatch || '__FULLSCREEN__').replace(/'/g, "''");
      const fEsc = tmpFile.replace(/'/g, "''");
      const q = Math.max(30, Math.min(95, quality));
      const snap = Boolean(crop.snapSplitters);
      const out = await this.runPs(
        `Write-Output ([BridgeWinCapture]::CaptureCropJpeg('${mEsc}', ${crop.x}, ${crop.y}, ${crop.w}, ${crop.h}, '${fEsc}', ${q}, $${focusFirst ? 'true' : 'false'}, $${snap ? 'true' : 'false'}))`,
      );
      const parts = out.trim().split('|').map((n) => Number(n) || 0);
      const [left, top, width, height, ex, ey, ew, eh] = parts;
      const buffer = fs.readFileSync(tmpFile);
      return {
        buffer,
        rect: { left, top, width, height },
        effectiveCrop: { x: ex ?? crop.x, y: ey ?? crop.y, w: ew || crop.w, h: eh || crop.h, snapSplitters: snap },
      };
    } finally {
      if (fs.existsSync(tmpFile)) fs.rmSync(tmpFile, { force: true });
    }
  }
}
