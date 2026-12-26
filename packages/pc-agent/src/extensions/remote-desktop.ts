import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  RemoteDesktopState,
  RemoteKeyAction,
  RemoteMonitorInfo,
  RemoteMouseAction,
} from '@bridgedeck/shared';

const execFileAsync = promisify(execFile);

const REMOTE_WORKER_CS = `
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class BridgeRemoteWorker {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx, dy;
    public uint mouseData, dwFlags, time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk, wScan;
    public uint dwFlags, time;
    public IntPtr dwExtraInfo;
  }

  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const uint KEYEVENTF_UNICODE = 0x0004;

  const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  const uint MOUSEEVENTF_LEFTUP = 0x0004;
  const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  const uint MOUSEEVENTF_WHEEL = 0x0800;
  const uint MOUSEEVENTF_HWHEEL = 0x01000;

  static readonly JavaScriptSerializer JSON = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
  static ImageCodecInfo JpgCodec = null;

  static void EnableDpi() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {
      try { SetProcessDPIAware(); } catch {}
    }
  }

  static Rectangle GetMonitorBounds(int monitorIndex) {
    var screens = Screen.AllScreens;
    if (monitorIndex == -1 && screens.Length > 1) {
      return SystemInformation.VirtualScreen;
    }
    if (monitorIndex >= 0 && monitorIndex < screens.Length) {
      return screens[monitorIndex].Bounds;
    }
    return Screen.PrimaryScreen != null ? Screen.PrimaryScreen.Bounds : new Rectangle(0, 0, 1920, 1080);
  }

  static void GetNormalizedCursor(Rectangle bounds, out double rx, out double ry) {
    POINT pt;
    GetCursorPos(out pt);
    rx = bounds.Width > 0 ? Math.Max(0.0, Math.Min(1.0, (double)(pt.X - bounds.Left) / bounds.Width)) : 0.5;
    ry = bounds.Height > 0 ? Math.Max(0.0, Math.Min(1.0, (double)(pt.Y - bounds.Top) / bounds.Height)) : 0.5;
  }

  static List<Dictionary<string, object>> ListMonitors() {
    var list = new List<Dictionary<string, object>>();
    var screens = Screen.AllScreens;
    for (int i = 0; i < screens.Length; i++) {
      var s = screens[i];
      var b = s.Bounds;
      var d = new Dictionary<string, object>();
      d["index"] = i;
      d["name"] = string.Format("显示器 {0}{1} ({2}×{3})", i + 1, s.Primary ? " · 主屏" : "", b.Width, b.Height);
      d["left"] = b.Left;
      d["top"] = b.Top;
      d["width"] = b.Width;
      d["height"] = b.Height;
      d["primary"] = s.Primary;
      list.Add(d);
    }
    if (screens.Length > 1) {
      var vs = SystemInformation.VirtualScreen;
      var all = new Dictionary<string, object>();
      all["index"] = -1;
      all["name"] = string.Format("全部显示器拼接 ({0}×{1})", vs.Width, vs.Height);
      all["left"] = vs.Left;
      all["top"] = vs.Top;
      all["width"] = vs.Width;
      all["height"] = vs.Height;
      all["primary"] = false;
      list.Add(all);
    }
    return list;
  }

  static void DrawCursorOverlay(Graphics g, int cx, int cy) {
    Point[] arrow = new Point[] {
      new Point(cx, cy),
      new Point(cx, cy + 18),
      new Point(cx + 5, cy + 14),
      new Point(cx + 9, cy + 22),
      new Point(cx + 12, cy + 20),
      new Point(cx + 8, cy + 12),
      new Point(cx + 14, cy + 12)
    };
    using (var shadowBrush = new SolidBrush(Color.FromArgb(180, 0, 0, 0)))
    using (var whiteBrush = new SolidBrush(Color.White))
    using (var outlinePen = new Pen(Color.FromArgb(230, 15, 23, 42), 1.6f)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.FillPolygon(whiteBrush, arrow);
      g.DrawPolygon(outlinePen, arrow);
    }
  }

  static string CaptureFrameBase64(int monitorIndex, int quality, int maxWidth, bool drawCursor, out double curRx, out double curRy, out int srcW, out int srcH) {
    Rectangle bounds = GetMonitorBounds(monitorIndex);
    srcW = bounds.Width;
    srcH = bounds.Height;
    GetNormalizedCursor(bounds, out curRx, out curRy);

    int outW = bounds.Width;
    int outH = bounds.Height;
    if (maxWidth > 320 && bounds.Width > maxWidth) {
      double scale = (double)maxWidth / bounds.Width;
      outW = maxWidth;
      outH = Math.Max(180, (int)Math.Round(bounds.Height * scale));
    }

    using (var rawBmp = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb)) {
      using (var gRaw = Graphics.FromImage(rawBmp)) {
        gRaw.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);
        if (drawCursor) {
          POINT pt;
          GetCursorPos(out pt);
          int cx = pt.X - bounds.Left;
          int cy = pt.Y - bounds.Top;
          if (cx >= 0 && cy >= 0 && cx <= bounds.Width && cy <= bounds.Height) {
            DrawCursorOverlay(gRaw, cx, cy);
          }
        }
      }

      Bitmap targetBmp = rawBmp;
      Bitmap scaledBmp = null;
      try {
        if (outW != bounds.Width) {
          scaledBmp = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
          using (var gs = Graphics.FromImage(scaledBmp)) {
            gs.InterpolationMode = InterpolationMode.Bilinear;
            gs.DrawImage(rawBmp, 0, 0, outW, outH);
          }
          targetBmp = scaledBmp;
        }

        using (var ms = new MemoryStream()) {
          if (JpgCodec != null) {
            var ep = new EncoderParameters(1);
            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(30, Math.Min(95, quality)));
            targetBmp.Save(ms, JpgCodec, ep);
          } else {
            targetBmp.Save(ms, ImageFormat.Jpeg);
          }
          return Convert.ToBase64String(ms.ToArray());
        }
      } finally {
        if (scaledBmp != null) scaledBmp.Dispose();
      }
    }
  }

  static ushort ResolveVk(string key) {
    if (string.IsNullOrEmpty(key)) return 0;
    string k = key.Trim();
    string lo = k.ToLowerInvariant();
    switch (lo) {
      case "esc": case "escape": return 0x1B;
      case "tab": return 0x09;
      case "enter": case "return": return 0x0D;
      case "backspace": case "bksp": return 0x08;
      case "delete": case "del": return 0x2E;
      case "insert": case "ins": return 0x2D;
      case "space": return 0x20;
      case "up": case "arrowup": return 0x26;
      case "down": case "arrowdown": return 0x28;
      case "left": case "arrowleft": return 0x25;
      case "right": case "arrowright": return 0x27;
      case "home": return 0x24;
      case "end": return 0x23;
      case "pgup": case "pageup": return 0x21;
      case "pgdn": case "pagedown": return 0x22;
      case "win": case "lwin": case "meta": return 0x5B;
      case "apps": case "contextmenu": return 0x5D;
      case "prtsc": case "printscreen": return 0x2C;
      case "f1": return 0x70; case "f2": return 0x71; case "f3": return 0x72; case "f4": return 0x73;
      case "f5": return 0x74; case "f6": return 0x75; case "f7": return 0x76; case "f8": return 0x77;
      case "f9": return 0x78; case "f10": return 0x79; case "f11": return 0x7A; case "f12": return 0x7B;
      case "-": case "minus": return 0xBD;
      case "=": case "equal": return 0xBB;
      case "[": return 0xDB; case "]": return 0xDD; case "\\\\": return 0xDC;
      case ";": return 0xBA; case "'": return 0xDE;
      case ",": return 0xBC; case ".": return 0xBE; case "/": return 0xBF; case "\`": return 0xC0;
    }
    if (k.Length == 1) {
      char c = char.ToUpperInvariant(k[0]);
      if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (ushort)c;
    }
    return 0;
  }

  static INPUT MakeVkInput(ushort vk, bool up) {
    var inp = new INPUT();
    inp.type = INPUT_KEYBOARD;
    inp.U.ki = new KEYBDINPUT {
      wVk = vk,
      wScan = 0,
      dwFlags = up ? KEYEVENTF_KEYUP : 0u,
      time = 0,
      dwExtraInfo = IntPtr.Zero
    };
    return inp;
  }

  static void SendKeyCombo(string key, object[] mods) {
    var modVks = new List<ushort>();
    if (mods != null) {
      foreach (var m in mods) {
        string ms = (m ?? "").ToString().ToLowerInvariant();
        if (ms == "ctrl" || ms == "control") modVks.Add(0x11);
        else if (ms == "alt") modVks.Add(0x12);
        else if (ms == "shift") modVks.Add(0x10);
        else if (ms == "win" || ms == "meta") modVks.Add(0x5B);
      }
    }
    ushort mainVk = ResolveVk(key);
    var seq = new List<INPUT>();
    foreach (var mv in modVks) seq.Add(MakeVkInput(mv, false));
    if (mainVk != 0) {
      seq.Add(MakeVkInput(mainVk, false));
      seq.Add(MakeVkInput(mainVk, true));
    }
    for (int i = modVks.Count - 1; i >= 0; i--) seq.Add(MakeVkInput(modVks[i], true));
    if (seq.Count > 0) {
      SendInput((uint)seq.Count, seq.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    }
  }

  static void SendUnicodeString(string text, bool pressEnter) {
    if (!string.IsNullOrEmpty(text)) {
      var seq = new List<INPUT>();
      foreach (char ch in text) {
        if (ch == '\\r') continue;
        if (ch == '\\n') {
          seq.Add(MakeVkInput(0x0D, false));
          seq.Add(MakeVkInput(0x0D, true));
          continue;
        }
        var down = new INPUT { type = INPUT_KEYBOARD };
        down.U.ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = KEYEVENTF_UNICODE };
        var up = new INPUT { type = INPUT_KEYBOARD };
        up.U.ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP };
        seq.Add(down);
        seq.Add(up);
      }
      if (seq.Count > 0) {
        SendInput((uint)seq.Count, seq.ToArray(), Marshal.SizeOf(typeof(INPUT)));
      }
    }
    if (pressEnter) {
      Thread.Sleep(25);
      var ent = new INPUT[] { MakeVkInput(0x0D, false), MakeVkInput(0x0D, true) };
      SendInput(2, ent, Marshal.SizeOf(typeof(INPUT)));
    }
  }

  [STAThread]
  public static void Main(string[] args) {
    Console.InputEncoding = Encoding.UTF8;
    Console.OutputEncoding = Encoding.UTF8;
    EnableDpi();
    foreach (var c in ImageCodecInfo.GetImageDecoders()) {
      if (c.FormatID == ImageFormat.Jpeg.Guid) { JpgCodec = c; break; }
    }

    string line;
    while ((line = Console.ReadLine()) != null) {
      if (string.IsNullOrWhiteSpace(line)) continue;
      string reqId = "";
      try {
        var req = JSON.Deserialize<Dictionary<string, object>>(line);
        reqId = req.ContainsKey("id") ? Convert.ToString(req["id"]) : "";
        string cmd = req.ContainsKey("cmd") ? Convert.ToString(req["cmd"]) : "";
        int mon = req.ContainsKey("monitor") ? Convert.ToInt32(req["monitor"]) : 0;

        if (cmd == "state") {
          Rectangle b = GetMonitorBounds(mon);
          double rx, ry;
          GetNormalizedCursor(b, out rx, out ry);
          Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
            { "id", reqId }, { "ok", true }, { "monitors", ListMonitors() },
            { "cursorXRatio", rx }, { "cursorYRatio", ry }
          }));
          continue;
        }

        if (cmd == "frame") {
          int q = req.ContainsKey("quality") ? Convert.ToInt32(req["quality"]) : 72;
          int maxW = req.ContainsKey("maxWidth") ? Convert.ToInt32(req["maxWidth"]) : 1600;
          bool drawCur = !req.ContainsKey("drawCursor") || Convert.ToBoolean(req["drawCursor"]);
          double rx, ry;
          int sw, sh;
          string b64 = CaptureFrameBase64(mon, q, maxW, drawCur, out rx, out ry, out sw, out sh);
          Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
            { "id", reqId }, { "ok", true }, { "jpegBase64", b64 },
            { "cursorXRatio", rx }, { "cursorYRatio", ry }, { "width", sw }, { "height", sh }
          }));
          continue;
        }

        if (cmd == "mouse") {
          Rectangle b = GetMonitorBounds(mon);
          string kind = req.ContainsKey("kind") ? Convert.ToString(req["kind"]) : "";
          if (kind == "move_abs") {
            double xRatio = Convert.ToDouble(req["xRatio"]);
            double yRatio = Convert.ToDouble(req["yRatio"]);
            int tx = b.Left + (int)Math.Round(b.Width * Math.Max(0.0, Math.Min(1.0, xRatio)));
            int ty = b.Top + (int)Math.Round(b.Height * Math.Max(0.0, Math.Min(1.0, yRatio)));
            SetCursorPos(tx, ty);
          } else if (kind == "move_rel") {
            POINT pt; GetCursorPos(out pt);
            int dx = Convert.ToInt32(Math.Round(Convert.ToDouble(req["dx"])));
            int dy = Convert.ToInt32(Math.Round(Convert.ToDouble(req["dy"])));
            int tx = Math.Max(b.Left, Math.Min(b.Right - 1, pt.X + dx));
            int ty = Math.Max(b.Top, Math.Min(b.Bottom - 1, pt.Y + dy));
            SetCursorPos(tx, ty);
          } else if (kind == "click") {
            if (req.ContainsKey("xRatio") && req["xRatio"] != null && req.ContainsKey("yRatio") && req["yRatio"] != null) {
              double xr = Convert.ToDouble(req["xRatio"]);
              double yr = Convert.ToDouble(req["yRatio"]);
              SetCursorPos(b.Left + (int)Math.Round(b.Width * Math.Max(0.0, Math.Min(1.0, xr))),
                           b.Top + (int)Math.Round(b.Height * Math.Max(0.0, Math.Min(1.0, yr))));
              Thread.Sleep(18);
            }
            string btn = req.ContainsKey("button") ? Convert.ToString(req["button"]) : "left";
            bool dbl = req.ContainsKey("double") && Convert.ToBoolean(req["double"]);
            uint dn = btn == "right" ? MOUSEEVENTF_RIGHTDOWN : btn == "middle" ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_LEFTDOWN;
            uint up = btn == "right" ? MOUSEEVENTF_RIGHTUP : btn == "middle" ? MOUSEEVENTF_MIDDLEUP : MOUSEEVENTF_LEFTUP;
            mouse_event(dn, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(18);
            mouse_event(up, 0, 0, 0, UIntPtr.Zero);
            if (dbl) {
              Thread.Sleep(45);
              mouse_event(dn, 0, 0, 0, UIntPtr.Zero);
              Thread.Sleep(18);
              mouse_event(up, 0, 0, 0, UIntPtr.Zero);
            }
          } else if (kind == "button_state") {
            if (req.ContainsKey("xRatio") && req["xRatio"] != null && req.ContainsKey("yRatio") && req["yRatio"] != null) {
              double xr = Convert.ToDouble(req["xRatio"]);
              double yr = Convert.ToDouble(req["yRatio"]);
              SetCursorPos(b.Left + (int)Math.Round(b.Width * Math.Max(0.0, Math.Min(1.0, xr))),
                           b.Top + (int)Math.Round(b.Height * Math.Max(0.0, Math.Min(1.0, yr))));
            }
            string btn = req.ContainsKey("button") ? Convert.ToString(req["button"]) : "left";
            bool down = req.ContainsKey("down") && Convert.ToBoolean(req["down"]);
            uint flg = btn == "right"
              ? (down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP)
              : (down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP);
            mouse_event(flg, 0, 0, 0, UIntPtr.Zero);
          } else if (kind == "wheel") {
            int dy = req.ContainsKey("deltaY") ? Convert.ToInt32(req["deltaY"]) : 0;
            int dx = req.ContainsKey("deltaX") ? Convert.ToInt32(req["deltaX"]) : 0;
            if (dy != 0) mouse_event(MOUSEEVENTF_WHEEL, 0, 0, dy, UIntPtr.Zero);
            if (dx != 0) mouse_event(MOUSEEVENTF_HWHEEL, 0, 0, dx, UIntPtr.Zero);
          }
          double crx, cry;
          GetNormalizedCursor(b, out crx, out cry);
          Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
            { "id", reqId }, { "ok", true }, { "cursorXRatio", crx }, { "cursorYRatio", cry }
          }));
          continue;
        }

        if (cmd == "key") {
          string text = req.ContainsKey("text") && req["text"] != null ? Convert.ToString(req["text"]) : "";
          bool pressEnter = req.ContainsKey("pressEnter") && Convert.ToBoolean(req["pressEnter"]);
          if (!string.IsNullOrEmpty(text)) {
            SendUnicodeString(text, pressEnter);
          } else {
            string key = req.ContainsKey("key") && req["key"] != null ? Convert.ToString(req["key"]) : "";
            object[] mods = null;
            if (req.ContainsKey("modifiers") && req["modifiers"] is System.Collections.ArrayList) {
              mods = ((System.Collections.ArrayList)req["modifiers"]).ToArray();
            } else if (req.ContainsKey("modifiers") && req["modifiers"] is object[]) {
              mods = (object[])req["modifiers"];
            }
            SendKeyCombo(key, mods);
          }
          Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
            { "id", reqId }, { "ok", true }
          }));
          continue;
        }

        Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
          { "id", reqId }, { "ok", false }, { "error", "Unknown cmd: " + cmd }
        }));
      } catch (Exception ex) {
        Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
          { "id", reqId }, { "ok", false }, { "error", ex.Message ?? "Worker error" }
        }));
      }
    }
  }
}
`;

export class RemoteDesktopExtension {
  private readonly csPath: string;
  private readonly exePath: string;
  private compiled = false;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private seq = 1;
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  constructor(dataDir: string) {
    const hash = crypto.createHash('sha256').update(REMOTE_WORKER_CS).digest('hex').slice(0, 8);
    this.csPath = path.join(dataDir, `BridgeRemoteWorker_${hash}.cs`);
    this.exePath = path.join(dataDir, `BridgeRemoteWorker_${hash}.exe`);
  }

  private async ensureCompiled(): Promise<string> {
    if (process.platform !== 'win32') {
      throw new Error('远程桌面控制当前仅支持 Windows 电脑端');
    }
    if (this.compiled && fs.existsSync(this.exePath)) return this.exePath;

    const expected = '\uFEFF' + REMOTE_WORKER_CS;
    if (!fs.existsSync(this.exePath) || !fs.existsSync(this.csPath) || fs.readFileSync(this.csPath, 'utf8') !== expected) {
      fs.writeFileSync(this.csPath, expected, 'utf8');
      const fwDir = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
      const csc = path.join(fwDir, 'csc.exe');
      await execFileAsync(
        csc,
        [
          '/nologo',
          '/target:exe',
          '/optimize+',
          `/out:${this.exePath}`,
          `/r:${path.join(fwDir, 'System.Windows.Forms.dll')}`,
          `/r:${path.join(fwDir, 'System.Drawing.dll')}`,
          `/r:${path.join(fwDir, 'System.Web.Extensions.dll')}`,
          this.csPath,
        ],
        { timeout: 20000, windowsHide: true },
      );
    }
    this.compiled = true;
    return this.exePath;
  }

  private async ensureWorker(): Promise<ChildProcessWithoutNullStreams> {
    if (this.worker && !this.worker.killed) return this.worker;
    const exe = await this.ensureCompiled();
    const child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.worker = child;

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line);
        const entry = this.pending.get(String(msg.id));
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(String(msg.id));
          if (msg.ok === false) entry.reject(new Error(msg.error || '远程桌面执行失败'));
          else entry.resolve(msg);
        }
      } catch {
        // ignore
      }
    });

    child.on('exit', () => {
      this.worker = null;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('远程桌面辅助进程已退出'));
      }
      this.pending.clear();
    });

    return child;
  }

  private async callWorker<T>(payload: Record<string, unknown>, timeoutMs = 8000): Promise<T> {
    const child = await this.ensureWorker();
    const id = String(this.seq++);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('远程桌面操作超时'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ ...payload, id }) + '\n', 'utf8');
    });
  }

  async getState(monitor = 0): Promise<RemoteDesktopState> {
    const res = await this.callWorker<{
      monitors: RemoteMonitorInfo[];
      cursorXRatio: number;
      cursorYRatio: number;
    }>({ cmd: 'state', monitor });
    return {
      monitors: res.monitors || [],
      cursorXRatio: res.cursorXRatio ?? 0.5,
      cursorYRatio: res.cursorYRatio ?? 0.5,
    };
  }

  async captureFrame(options: {
    monitor?: number;
    quality?: number;
    maxWidth?: number;
    drawCursor?: boolean;
  } = {}): Promise<{
    buffer: Buffer;
    cursorXRatio: number;
    cursorYRatio: number;
    width: number;
    height: number;
  }> {
    const res = await this.callWorker<{
      jpegBase64: string;
      cursorXRatio: number;
      cursorYRatio: number;
      width: number;
      height: number;
    }>({
      cmd: 'frame',
      monitor: options.monitor ?? 0,
      quality: options.quality ?? 70,
      maxWidth: options.maxWidth ?? 1600,
      drawCursor: options.drawCursor !== false,
    });
    return {
      buffer: Buffer.from(res.jpegBase64, 'base64'),
      cursorXRatio: res.cursorXRatio ?? 0.5,
      cursorYRatio: res.cursorYRatio ?? 0.5,
      width: res.width || 1920,
      height: res.height || 1080,
    };
  }

  async sendMouse(action: RemoteMouseAction): Promise<{ cursorXRatio: number; cursorYRatio: number }> {
    const res = await this.callWorker<{ cursorXRatio: number; cursorYRatio: number }>({
      cmd: 'mouse',
      ...action,
    });
    return {
      cursorXRatio: res.cursorXRatio ?? 0.5,
      cursorYRatio: res.cursorYRatio ?? 0.5,
    };
  }

  async sendKey(action: RemoteKeyAction): Promise<{ ok: boolean }> {
    await this.callWorker({
      cmd: 'key',
      ...action,
    });
    return { ok: true };
  }

  cleanup(): void {
    if (this.worker && !this.worker.killed) {
      try {
        this.worker.kill();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }
}
