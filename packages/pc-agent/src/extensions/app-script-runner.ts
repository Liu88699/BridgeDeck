import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  AppAdapterScript,
  AppScriptModalPrompt,
  AppScriptModelConfig,
  AppScriptModelOption,
  AppScriptSnapshot,
  ChatBlockItem,
  MuseComputerUseSettings,
  ScriptChatTurn,
  SystemDialogInfo,
  UiaInspectBundle,
} from '@bridgedeck/shared';

const execFileAsync = promisify(execFile);

interface RawUiaNode {
  ct: string; // ControlType (Button, Text, Group, RadioButton, TabItem, ListItem, DataItem, Hyperlink, Edit, Separator)
  nm: string; // Name
  x: number;
  y: number;
  w: number;
  h: number;
  sel?: boolean; // IsSelected / ToggleState
}

interface RawUiaDump {
  ok: boolean;
  error?: string;
  running: boolean;
  title?: string;
  winW?: number;
  winH?: number;
  nodes?: RawUiaNode[];
  options?: string[];
  currentModel?: string;
  currentEffort?: string;
  models?: string[];
  modelOptions?: AppScriptModelOption[];
  enabled?: boolean;
  permissionMode?: string;
  dialogs?: SystemDialogInfo[];
}

// Compiled ONCE via built-in Windows .NET csc.exe into ~/.bridgedeck/BridgeUiaHelper_v1.exe
const UIA_HELPER_CS = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

public class BridgeUiaHelper {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool altTab);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);
  [DllImport("user32.dll")] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);

  static readonly JavaScriptSerializer JSON = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

  static void EnableDpiAwareness() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {
      try { SetProcessDPIAware(); } catch {}
    }
  }

  static Process FindAppProcess(string match) {
    string needle = (match ?? "").ToLowerInvariant();
    Process best = null;
    long bestScore = -1;
    foreach (var p in Process.GetProcesses()) {
      try {
        IntPtr hw = p.MainWindowHandle;
        if (hw == IntPtr.Zero) continue;
        string pn = (p.ProcessName ?? "").ToLowerInvariant();
        string wt = (p.MainWindowTitle ?? "").ToLowerInvariant();
        if (!pn.Contains(needle) && !wt.Contains(needle)) continue;

        bool visible = IsWindowVisible(hw);
        bool iconic = IsIconic(hw);
        RECT cr; GetClientRect(hw, out cr);
        long area = (long)Math.Max(0, cr.R - cr.L) * (long)Math.Max(0, cr.B - cr.T);
        // Reject tiny helper/toast/tray windows (e.g. 244x32 title="") when not minimized!
        if (!iconic && ((cr.R - cr.L) < 320 || (cr.B - cr.T) < 220)) continue;

        long score = area;
        if (visible) score += 100000000L;
        if (!string.IsNullOrEmpty(wt)) score += 50000000L;
        if (wt.Contains(needle)) score += 50000000L;
        if (score > bestScore) {
          bestScore = score;
          best = p;
        }
      } catch {}
    }
    return best;
  }

  static void WakeChromiumAccessibility(IntPtr h) {
    IntPtr res;
    SendMessageTimeout(h, 0x003D, IntPtr.Zero, new IntPtr(-4), 2, 700, out res);
    IntPtr child = FindWindowEx(h, IntPtr.Zero, "Chrome_RenderWidgetHostHWND", null);
    if (child != IntPtr.Zero) SendMessageTimeout(child, 0x003D, IntPtr.Zero, new IntPtr(-4), 2, 700, out res);
  }

  static void ForceForeground(IntPtr h) {
    if (IsIconic(h)) { ShowWindow(h, 9); Thread.Sleep(160); }
    IntPtr fg = GetForegroundWindow();
    if (fg == h) return;
    uint curTid = GetCurrentThreadId();
    uint pid1, pid2;
    uint fgTid = GetWindowThreadProcessId(fg, out pid1);
    uint tgtTid = GetWindowThreadProcessId(h, out pid2);
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(curTid, fgTid, true);
    if (tgtTid != 0 && tgtTid != curTid) AttachThreadInput(curTid, tgtTid, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    SwitchToThisWindow(h, true);
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(curTid, fgTid, false);
    if (tgtTid != 0 && tgtTid != curTid) AttachThreadInput(curTid, tgtTid, false);
    Thread.Sleep(160);
  }

  static Rectangle EnsureFocusAndWake(IntPtr h, bool bringToFront, bool maximize) {
    EnableDpiAwareness();
    if (bringToFront) {
      if (IsIconic(h)) { ShowWindow(h, 9); Thread.Sleep(160); }
      if (maximize && !IsZoomed(h)) { ShowWindow(h, 3); Thread.Sleep(180); }
      ForceForeground(h);
    } else if (IsIconic(h)) {
      ShowWindow(h, 4);
      Thread.Sleep(160);
    }
    WakeChromiumAccessibility(h);
    if (bringToFront) Thread.Sleep(100);

    RECT cr; GetClientRect(h, out cr);
    POINT pt = new POINT { X = 0, Y = 0 }; ClientToScreen(h, ref pt);
    Screen scr = Screen.FromHandle(h);
    Rectangle raw = new Rectangle(pt.X, pt.Y, cr.R - cr.L, cr.B - cr.T);
    Rectangle clipped = Rectangle.Intersect(raw, scr.Bounds);
    return (clipped.Width > 50 && clipped.Height > 50) ? clipped : raw;
  }

  static bool TryBackgroundInvoke(AutomationElement el) {
    try {
      object pat;
      if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) {
        ((SelectionItemPattern)pat).Select();
        return true;
      }
      if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) {
        ((InvokePattern)pat).Invoke();
        return true;
      }
      if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) {
        ((TogglePattern)pat).Toggle();
        return true;
      }
    } catch {}
    return false;
  }

  static void ClickScreen(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(50);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(30);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  static AutomationElementCollection SafeFindAll(AutomationElement root, Condition cond, CacheRequest cacheReq) {
    for (int attempt = 0; attempt < 4; attempt++) {
      try {
        if (cacheReq != null) {
          using (cacheReq.Activate()) {
            return root.FindAll(TreeScope.Descendants, cond);
          }
        }
        return root.FindAll(TreeScope.Descendants, cond);
      } catch {
        Thread.Sleep(300);
      }
    }
    return null;
  }

  static AutomationElement ResolveUiaRoot(IntPtr hostHwnd, string uiaMatch) {
    if (!string.IsNullOrEmpty(uiaMatch)) {
      string needle = uiaMatch.ToLowerInvariant();
      foreach (var p in Process.GetProcessesByName("msedgewebview2")) {
        try {
          if (p.MainWindowHandle != IntPtr.Zero && (p.MainWindowTitle ?? "").ToLowerInvariant().Contains(needle)) {
            return AutomationElement.FromHandle(p.MainWindowHandle);
          }
        } catch {}
      }
      try {
        foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children, Condition.TrueCondition)) {
          try {
            string nm = (w.Current.Name ?? "").ToLowerInvariant();
            if (nm == needle || nm.Contains(needle)) return w;
          } catch {}
        }
      } catch {}
    }
    return AutomationElement.FromHandle(hostHwnd);
  }

  static int GetSidebarBoundary(AutomationElement root, Rectangle winRect) {
    try {
      var sepEl = root.FindFirst(TreeScope.Descendants, new AndCondition(
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Separator),
        new PropertyCondition(AutomationElement.NameProperty, "Resize sidebar")
      ));
      if (sepEl != null) {
        var sbr = sepEl.Current.BoundingRectangle;
        if (!double.IsInfinity(sbr.Left)) return (int)(sbr.Left - winRect.Left);
      }
    } catch {}
    return 0;
  }

  static List<Dictionary<string, object>> CollectNodesOnce(AutomationElement root, Rectangle winRect, int maxNodes) {
    var cacheReq = new CacheRequest();
    cacheReq.Add(AutomationElement.ControlTypeProperty);
    cacheReq.Add(AutomationElement.NameProperty);
    cacheReq.Add(AutomationElement.BoundingRectangleProperty);
    cacheReq.Add(SelectionItemPattern.Pattern);
    cacheReq.Add(SelectionItemPattern.IsSelectedProperty);
    cacheReq.TreeScope = TreeScope.Element;

    Condition typeCond = new OrCondition(
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Group),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataItem),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Separator),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Slider),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.StatusBar),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window)
    );

    bool useCached = true;
    var all = SafeFindAll(root, typeCond, cacheReq);
    if (all == null) {
      useCached = false;
      all = SafeFindAll(root, typeCond, null);
    }
    if (all == null) return new List<Dictionary<string, object>>();

    var list = new List<Dictionary<string, object>>();
    int count = 0;
    foreach (AutomationElement el in all) {
      if (count >= maxNodes) break;
      try {
        string ct = (useCached ? el.Cached.ControlType : el.Current.ControlType).ProgrammaticName.Replace("ControlType.", "");
        string nm = ((useCached ? el.Cached.Name : el.Current.Name) ?? "").Replace("\\r", " ").Replace("\\n", " ").Trim();
        if (ct == "Window" && !nm.Contains("套餐") && !nm.Contains("升级") && !nm.Contains("会员") && !nm.Contains("批准")) continue;
        var br = useCached ? el.Cached.BoundingRectangle : el.Current.BoundingRectangle;
        if (double.IsInfinity(br.Left) || (br.Width < 2 && br.Height < 2)) continue;
        if (string.IsNullOrEmpty(nm) && ct != "Edit" && ct != "ComboBox" && ct != "Separator") continue;

        bool selected = false;
        try {
          object pat;
          if (useCached && el.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) {
            selected = ((SelectionItemPattern)pat).Cached.IsSelected;
          } else if (!useCached && el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) {
            selected = ((SelectionItemPattern)pat).Current.IsSelected;
          }
        } catch {}

        var item = new Dictionary<string, object>();
        item["ct"] = ct;
        item["nm"] = nm;
        item["x"] = (int)Math.Round(br.Left - winRect.Left);
        item["y"] = (int)Math.Round(br.Top - winRect.Top);
        item["w"] = (int)Math.Round(br.Width);
        item["h"] = (int)Math.Round(br.Height);
        if (selected) item["sel"] = true;
        list.Add(item);
        count++;
      } catch {}
    }
    return list;
  }

  static List<Dictionary<string, object>> CollectNodes(IntPtr hostHwnd, string uiaMatch, Rectangle winRect, int maxNodes) {
    var root = ResolveUiaRoot(hostHwnd, uiaMatch);
    var list = CollectNodesOnce(root, winRect, maxNodes);
    if (list.Count <= 5) {
      // Cold-start Chromium / WebView2 accessibility wakeup retry!
      Thread.Sleep(360);
      WakeChromiumAccessibility(hostHwnd);
      Thread.Sleep(180);
      root = ResolveUiaRoot(hostHwnd, uiaMatch);
      list = CollectNodesOnce(root, winRect, maxNodes);
    }
    return list;
  }

  class Cand {
    public AutomationElement El;
    public bool IsExact;
    public double Left, Top, Width, Height;
    public int Order;
  }

  static AutomationElement FindElement(AutomationElement root, Rectangle winRect, string name, bool exact, string region, int occurrence, string ctFilter, int maxH) {
    int sepX = (region == "main" || region == "sidebar") ? GetSidebarBoundary(root, winRect) : 0;

    var cacheReq = new CacheRequest();
    cacheReq.Add(AutomationElement.ControlTypeProperty);
    cacheReq.Add(AutomationElement.NameProperty);
    cacheReq.Add(AutomationElement.BoundingRectangleProperty);
    cacheReq.TreeScope = TreeScope.Element;

    Condition searchCond = Condition.TrueCondition;
    if (exact && !string.IsNullOrEmpty(name)) {
      searchCond = new PropertyCondition(AutomationElement.NameProperty, name);
    } else if (ctFilter == "Button") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
    } else if (ctFilter == "Edit") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit);
    } else if (ctFilter == "ComboBox") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox);
    } else if (ctFilter == "RadioButton") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton);
    } else if (ctFilter == "Slider") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Slider);
    } else if (ctFilter == "Menu") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu);
    } else if (ctFilter == "Hyperlink") {
      searchCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink);
    }

    bool useCached = true;
    var all = SafeFindAll(root, searchCond, cacheReq);
    if (all == null) {
      useCached = false;
      all = SafeFindAll(root, searchCond, null);
    }
    if (all == null) return null;

    var cands = new List<Cand>();
    int idx = 0;
    foreach (AutomationElement el in all) {
      idx++;
      try {
        string ct = (useCached ? el.Cached.ControlType : el.Current.ControlType).ProgrammaticName.Replace("ControlType.", "");
        if (!string.IsNullOrEmpty(ctFilter) && ct != ctFilter) continue;
        string nm = ((useCached ? el.Cached.Name : el.Current.Name) ?? "").Trim();
        bool isExact = (nm == name);
        bool match = exact ? isExact : nm.Contains(name);
        if (!match) continue;
        var br = useCached ? el.Cached.BoundingRectangle : el.Current.BoundingRectangle;
        if (double.IsInfinity(br.Left) || br.Width < 4 || br.Height < 4) continue;
        if (maxH > 0 && br.Height > maxH) continue;
        int rx = (int)(br.Left - winRect.Left);
        int ry = (int)(br.Top - winRect.Top);
        if (region == "sidebar") {
          int limit = sepX > 0 ? sepX : 540;
          if (rx >= limit) continue;
        }
        if (region == "main" && sepX > 0 && rx < sepX) continue;
        if (region == "visible" && (ry < 0 || ry > winRect.Height)) continue;

        cands.Add(new Cand { El = el, IsExact = isExact, Left = br.Left, Top = br.Top, Width = br.Width, Height = br.Height, Order = idx });
      } catch {}
    }

    if (cands.Count == 0) return null;

    // Prefer exact matches over substring wrappers (e.g. '打招呼与初次对话' beats '安装... 打招呼与初次对话')
    bool hasExact = false;
    foreach (var c in cands) if (c.IsExact) { hasExact = true; break; }
    if (hasExact) {
      var exactOnly = new List<Cand>();
      foreach (var c in cands) if (c.IsExact) exactOnly.Add(c);
      cands = exactOnly;
    }

    // Discard parent container wrappers that strictly enclose another matching child!
    var leaves = new List<Cand>();
    for (int i = 0; i < cands.Count; i++) {
      var a = cands[i];
      bool isParentWrapper = false;
      for (int j = 0; j < cands.Count; j++) {
        if (i == j) continue;
        var b = cands[j];
        bool bInsideA = b.Left >= a.Left - 4 && b.Top >= a.Top - 4 && (b.Left + b.Width) <= (a.Left + a.Width) + 4 && (b.Top + b.Height) <= (a.Top + a.Height) + 4;
        if (bInsideA && (b.Height < a.Height - 6 || b.Width < a.Width - 6)) {
          isParentWrapper = true;
          break;
        }
      }
      if (!isParentWrapper) leaves.Add(a);
    }
    if (leaves.Count > 0) cands = leaves;

    // Deduplicate overlapping nested buttons at the exact same position, keeping the deepest/innermost leaf!
    var dedup = new List<Cand>();
    foreach (var c in cands) {
      int existingIdx = -1;
      for (int k = 0; k < dedup.Count; k++) {
        if (Math.Abs(dedup[k].Left - c.Left) <= 8 && Math.Abs(dedup[k].Top - c.Top) <= 8) {
          existingIdx = k;
          break;
        }
      }
      if (existingIdx >= 0) {
        if (c.Height < dedup[existingIdx].Height || (Math.Abs(c.Height - dedup[existingIdx].Height) <= 2 && c.Order > dedup[existingIdx].Order)) {
          dedup[existingIdx] = c;
        }
      } else {
        dedup.Add(c);
      }
    }

    if (occurrence >= 0 && occurrence < dedup.Count) return dedup[occurrence].El;
    return dedup[0].El;
  }

  static AutomationElement FindModelTrigger(AutomationElement root, Rectangle winRect) {
    string[] hints = new string[] { "选择模型 ·", "M3.1", "M4", "M3", "M2.", "DeepSeek", "Flash", "选择推理强度" };
    int sepX = GetSidebarBoundary(root, winRect);
    var all = SafeFindAll(root, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), null);
    if (all == null) return null;
    foreach (var hint in hints) {
      foreach (AutomationElement el in all) {
        try {
          string nm = (el.Current.Name ?? "").Trim();
          if (string.IsNullOrEmpty(nm) || nm.StartsWith("选择模型:") || nm.EndsWith(" 升级")) continue;
          if (!nm.Contains(hint)) continue;
          var br = el.Current.BoundingRectangle;
          if (double.IsInfinity(br.Left) || br.Width < 20 || br.Height < 18 || br.Height > 56) continue;
          int rx = (int)(br.Left - winRect.Left);
          if (sepX > 0 && rx < sepX) continue;
          return el;
        } catch {}
      }
    }
    return null;
  }

  static bool IsModelPopoverOpen(AutomationElement root, Rectangle winRect) {
    return FindElement(root, winRect, "选择模型:", false, "main", 0, "Button", 80) != null;
  }

  static bool IsModelMenuOpen(AutomationElement root, Rectangle winRect) {
    return FindElement(root, winRect, "选择模型", true, "main", 0, "Menu", 0) != null;
  }

  static bool EnsureModelPopoverOpen(AutomationElement root, Rectangle winRect) {
    if (IsModelPopoverOpen(root, winRect)) return true;
    var trig = FindModelTrigger(root, winRect);
    if (trig == null) return false;
    var tbr = trig.Current.BoundingRectangle;
    ClickScreen((int)(tbr.Left + tbr.Width / 2), (int)(tbr.Top + tbr.Height / 2));
    Thread.Sleep(460);
    return IsModelPopoverOpen(root, winRect);
  }

  static bool EnsureModelMenuOpen(AutomationElement root, Rectangle winRect) {
    if (IsModelMenuOpen(root, winRect)) return true;
    if (!EnsureModelPopoverOpen(root, winRect)) return false;
    var lvl1 = FindElement(root, winRect, "选择模型:", false, "main", 0, "Button", 80);
    if (lvl1 == null) return false;
    var lbr = lvl1.Current.BoundingRectangle;
    ClickScreen((int)(lbr.Left + lbr.Width / 2), (int)(lbr.Top + lbr.Height / 2));
    Thread.Sleep(480);
    return IsModelMenuOpen(root, winRect);
  }

  static void CloseModelPopover(AutomationElement root, Rectangle winRect) {
    if (!IsModelPopoverOpen(root, winRect) && !IsModelMenuOpen(root, winRect)) return;
    var tog = FindElement(root, winRect, "选择推理强度", true, "main", 0, "Button", 60);
    if (tog == null) tog = FindModelTrigger(root, winRect);
    if (tog != null) {
      var br = tog.Current.BoundingRectangle;
      ClickScreen((int)(br.Left - 180), (int)(br.Top + br.Height / 2));
      Thread.Sleep(280);
      if (!IsModelPopoverOpen(root, winRect) && !IsModelMenuOpen(root, winRect)) return;
      ClickScreen((int)(br.Left + br.Width / 2), (int)(br.Top + br.Height / 2));
      Thread.Sleep(280);
      if (!IsModelPopoverOpen(root, winRect) && !IsModelMenuOpen(root, winRect)) return;
    }
    SendKeys.SendWait("{ESC}");
    Thread.Sleep(220);
  }

  static List<Dictionary<string, object>> ReadModelMenuOptions(AutomationElement root, Rectangle winRect, string curModel) {
    var result = new List<Dictionary<string, object>>();
    var menu = FindElement(root, winRect, "选择模型", true, "main", 0, "Menu", 0);
    if (menu == null) return result;
    // Query DIRECT descendants of Menu|选择模型 ONLY so background page buttons underneath never bleed in!
    var btns = SafeFindAll(menu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), null);
    if (btns == null) return result;
    var seen = new HashSet<string>();
    foreach (AutomationElement b in btns) {
      try {
        var bbr = b.Current.BoundingRectangle;
        if (double.IsInfinity(bbr.Left) || bbr.Width < 40 || bbr.Height < 20 || bbr.Height > 70) continue;
        string rawNm = (b.Current.Name ?? "").Trim();
        if (string.IsNullOrEmpty(rawNm)) continue;
        bool requiresVip = rawNm.EndsWith("升级") || rawNm.Contains(" 升级") || rawNm.Contains("会员");
        string cleanName = rawNm.Replace(" 升级", "").Replace("升级", "").Trim();
        if (string.IsNullOrEmpty(cleanName) || seen.Contains(cleanName)) continue;
        seen.Add(cleanName);
        var opt = new Dictionary<string, object>();
        opt["name"] = cleanName;
        opt["clickName"] = rawNm;
        opt["badge"] = requiresVip ? "需要会员" : "";
        opt["requiresVip"] = requiresVip;
        opt["selected"] = cleanName.Equals(curModel ?? "", StringComparison.OrdinalIgnoreCase);
        result.Add(opt);
      } catch {}
    }
    return result;
  }

  static void ParseModelTriggerLabel(string raw, out string model, out string effort) {
    model = "";
    effort = "default";
    if (string.IsNullOrEmpty(raw)) return;
    string clean = raw.Replace("选择模型", "").Replace("·", " ").Trim();
    string[] parts = clean.Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
    if (parts.Length >= 1) model = parts[0];
    if (parts.Length >= 2) {
      string last = parts[parts.Length - 1].ToLowerInvariant();
      if (last == "default" || last == "low" || last == "medium" || last == "high" || last == "xhigh" || last == "max") {
        effort = last;
        if (parts.Length > 2) model = string.Join(" ", parts, 0, parts.Length - 1);
      } else {
        model = clean;
      }
    }
  }

  static AutomationElement FindExactByType(AutomationElement root, ControlType ct, string name, bool startsWith) {
    var all = SafeFindAll(root, new PropertyCondition(AutomationElement.ControlTypeProperty, ct), null);
    if (all == null) return null;
    foreach (AutomationElement el in all) {
      try {
        string nm = (el.Current.Name ?? "").Trim();
        bool match = startsWith ? nm.StartsWith(name) : (nm == name);
        if (!match) continue;
        var br = el.Current.BoundingRectangle;
        if (double.IsInfinity(br.Left) || br.Width < 4 || br.Height < 4) continue;
        return el;
      } catch {}
    }
    return null;
  }

  static bool EnsureMuseComputerUseOpen(IntPtr hostHwnd, AutomationElement hatch, Rectangle rect) {
    // Dismiss any stray host dialog or open ComboBox popup before navigating!
    try {
      var hostRoot = AutomationElement.FromHandle(hostHwnd);
      var cancelBtn = FindExactByType(hostRoot, ControlType.Button, "取消", false);
      if (cancelBtn != null) { TryBackgroundInvoke(cancelBtn); Thread.Sleep(300); }
    } catch {}
    if (FindExactByType(hatch, ControlType.ListItem, "每次询问", false) != null &&
        FindExactByType(hatch, ControlType.Button, "关闭：在此电脑上操控计算机", false) == null &&
        FindExactByType(hatch, ControlType.Button, "开启：在此电脑上操控计算机", false) == null) {
      SendKeys.SendWait("{ESC}");
      Thread.Sleep(260);
    }

    if (FindExactByType(hatch, ControlType.Button, "关闭：在此电脑上操控计算机", false) != null ||
        FindExactByType(hatch, ControlType.Button, "开启：在此电脑上操控计算机", false) != null) {
      return true;
    }
    var cuBtn = FindExactByType(hatch, ControlType.Button, "电脑使用", false);
    if (cuBtn == null) {
      // Find bottom-left 设置 button
      var allBtns = SafeFindAll(hatch, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), null);
      AutomationElement settingsBtn = null;
      if (allBtns != null) {
        foreach (AutomationElement b in allBtns) {
          try {
            if ((b.Current.Name ?? "").Trim() != "设置") continue;
            var br = b.Current.BoundingRectangle;
            if (double.IsInfinity(br.Left) || br.Width < 8) continue;
            settingsBtn = b;
            if (br.Top > rect.Top + rect.Height - 180) break;
          } catch {}
        }
      }
      if (settingsBtn != null) {
        var sbr = settingsBtn.Current.BoundingRectangle;
        ClickScreen((int)(sbr.Left + sbr.Width / 2), (int)(sbr.Top + sbr.Height / 2));
        Thread.Sleep(380);
        var mi = FindExactByType(hatch, ControlType.MenuItem, "设置", true);
        if (mi != null) {
          var mbr = mi.Current.BoundingRectangle;
          ClickScreen((int)(mbr.Left + mbr.Width / 2), (int)(mbr.Top + mbr.Height / 2));
          Thread.Sleep(480);
        }
      }
      cuBtn = FindExactByType(hatch, ControlType.Button, "电脑使用", false);
    }
    if (cuBtn != null) {
      var cbr = cuBtn.Current.BoundingRectangle;
      ClickScreen((int)(cbr.Left + cbr.Width / 2), (int)(cbr.Top + cbr.Height / 2));
      Thread.Sleep(380);
    }
    for (int i = 0; i < 3; i++) {
      if (FindExactByType(hatch, ControlType.Button, "关闭：在此电脑上操控计算机", false) != null ||
          FindExactByType(hatch, ControlType.Button, "开启：在此电脑上操控计算机", false) != null) {
        return true;
      }
      Thread.Sleep(220);
    }
    return false;
  }

  static void ReadMuseComputerUseState(AutomationElement hatch, out bool enabled, out string mode) {
    enabled = false;
    mode = "每次询问";
    if (FindExactByType(hatch, ControlType.Button, "关闭：在此电脑上操控计算机", false) != null) {
      enabled = true;
    } else if (FindExactByType(hatch, ControlType.Button, "开启：在此电脑上操控计算机", false) != null) {
      enabled = false;
    }
    var combo = FindExactByType(hatch, ControlType.ComboBox, "电脑控制", false);
    if (combo != null) {
      var cbr = combo.Current.BoundingRectangle;
      var texts = SafeFindAll(combo, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text), null);
      if (texts != null) {
        foreach (AutomationElement t in texts) {
          try {
            string tn = (t.Current.Name ?? "").Trim();
            if (tn == "每次询问" || tn == "始终允许" || tn == "始终拒绝") {
              mode = tn;
              return;
            }
          } catch {}
        }
      }
      // Fallback: check Text overlapping ComboBox rect in hatch
      var allTexts = SafeFindAll(hatch, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text), null);
      if (allTexts != null) {
        foreach (AutomationElement t in allTexts) {
          try {
            string tn = (t.Current.Name ?? "").Trim();
            if (tn != "每次询问" && tn != "始终允许" && tn != "始终拒绝") continue;
            var tbr = t.Current.BoundingRectangle;
            if (tbr.Left >= cbr.Left - 10 && tbr.Left <= cbr.Right + 10 && tbr.Top >= cbr.Top - 10 && tbr.Top <= cbr.Bottom + 10) {
              mode = tn;
              return;
            }
          } catch {}
        }
      }
    }
  }

  static void CloseMuseSettings(AutomationElement hatch, Rectangle rect) {
    var allBtns = SafeFindAll(hatch, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), null);
    if (allBtns != null) {
      foreach (AutomationElement b in allBtns) {
        try {
          if ((b.Current.Name ?? "").Trim() != "关闭") continue;
          var br = b.Current.BoundingRectangle;
          if (!double.IsInfinity(br.Top) && br.Top > rect.Top + 100 && br.Width >= 18 && br.Height >= 18) {
            ClickScreen((int)(br.Left + br.Width / 2), (int)(br.Top + br.Height / 2));
            Thread.Sleep(300);
            break;
          }
        } catch {}
      }
    }
    if (FindExactByType(hatch, ControlType.Button, "电脑使用", false) != null) {
      SendKeys.SendWait("{ESC}");
      Thread.Sleep(240);
    }
  }

  static bool IsAgyNonModelItem(string nm) {
    if (string.IsNullOrEmpty(nm)) return true;
    if (nm.Contains("查看用量") || nm.Contains("用量") || nm.Contains("Upgrade") || nm.Contains("Google AI") || nm.Contains("在浏览器中打开") || nm.Contains("刷新") || nm.Contains("配额")) {
      return true;
    }
    return false;
  }

  static void ParseAgyModelMenuItem(string rawNm, out string cleanName, out string effort, out string badge) {
    cleanName = rawNm.Trim();
    effort = "";
    badge = "";
    string s = rawNm.Trim();
    // Strip trailing Chinese/English tooltips & badges
    if (s.Contains("新功能")) { badge = "新功能"; s = s.Replace("新功能", "").Trim(); }
    else if (s.EndsWith(" 新") || s.Contains(" 新 ")) { badge = "新"; s = s.Replace(" 新", "").Trim(); }

    int descIdx = s.IndexOf("适用于");
    if (descIdx > 0) s = s.Substring(0, descIdx).Trim();
    int engDescIdx = s.IndexOf("The precursor");
    if (engDescIdx > 0) s = s.Substring(0, engDescIdx).Trim();

    if (s.StartsWith("Orchestrator")) {
      cleanName = "Orchestrator";
      string rest = s.Substring("Orchestrator".Length).Trim();
      effort = rest;
      return;
    }

    string[] effTokens = new string[] { "极高", "高", "中", "低" };
    foreach (var et in effTokens) {
      if (s.EndsWith(" " + et)) {
        effort = et;
        cleanName = s.Substring(0, s.Length - et.Length - 1).Trim();
        return;
      }
    }
    cleanName = s.Trim();
  }

  static AutomationElement FindAgyModelButton(AutomationElement root) {
    return FindExactByType(root, ControlType.Button, "选择模型", true);
  }

  static AutomationElement FindAgyPermButton(AutomationElement root) {
    return FindExactByType(root, ControlType.Button, "智能体权限预设", true);
  }

  static AutomationElement FindAgyMenuByPrefix(AutomationElement root, string prefix) {
    return FindExactByType(root, ControlType.Menu, prefix, true);
  }

  static AutomationElement FindAgySubMenu(AutomationElement root, double minLeft) {
    var all = SafeFindAll(root, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu), null);
    if (all == null) return null;
    foreach (AutomationElement m in all) {
      try {
        var r = m.Current.BoundingRectangle;
        if (!double.IsInfinity(r.Left) && r.Width >= 60 && r.Left >= minLeft) return m;
      } catch {}
    }
    return null;
  }

  static void CloseAgyMenus(AutomationElement root) {
    for (int i = 0; i < 3; i++) {
      if (FindAgyMenuByPrefix(root, "选择模型") == null && FindAgyMenuByPrefix(root, "智能体权限预设") == null) break;
      SendKeys.SendWait("{ESC}");
      Thread.Sleep(180);
    }
  }

  static bool IsActionButtonLabel(string s, out bool isPrimary, out bool isDanger) {
    isPrimary = false;
    isDanger = false;
    if (string.IsNullOrEmpty(s) || s.Length > 32) return false;
    string clean = Regex.Replace(s.Replace("&", "").Trim(), @"[\(（][A-Za-z][\)）]$", "").Trim();
    string lo = clean.ToLowerInvariant();
    if (clean == "允许" || clean == "允许访问" || clean == "是" || clean == "确定" || clean == "同意" || clean == "继续" || clean == "安装" || clean == "重试" || clean == "应用" || clean == "确认" || clean == "开启" ||
        lo == "allow" || lo == "allow access" || lo == "yes" || lo == "ok" || lo == "continue" || lo == "install" || lo == "retry" || lo == "accept" || lo == "confirm") {
      isPrimary = true;
      return true;
    }
    if (clean == "拒绝" || clean == "否" || clean == "取消" || clean == "不允许" || clean == "忽略" || clean == "终止" || clean == "停止" ||
        lo == "deny" || lo == "no" || lo == "cancel" || lo == "ignore" || lo == "decline" || lo == "don't allow" || lo == "abort") {
      isDanger = true;
      return true;
    }
    return false;
  }

  static List<Dictionary<string, object>> ScanGlobalDialogs() {
    var result = new List<Dictionary<string, object>>();
    string nowIso = DateTime.UtcNow.ToString("o");

    // 1. Read-only detection of Windows UAC (consent.exe on Secure Desktop)
    try {
      var uacProcs = Process.GetProcessesByName("consent");
      if (uacProcs != null && uacProcs.Length > 0) {
        var uac = new Dictionary<string, object>();
        uac["id"] = "uac-consent";
        uac["hwnd"] = "0";
        uac["kind"] = "uac";
        uac["appName"] = "Windows 用户帐户控制 (UAC)";
        uac["title"] = "你要允许此应用对你的设备进行更改吗？";
        uac["detail"] = "电脑端刚刚弹出 Windows 用户帐户控制 (UAC) 提权窗口。\\n\\n受 Windows 安全桌面保护机制限制，便携版普通用户程序无法远程代点「是 / 否」，请在电脑前确认；确认完成后本提示会自动消失。";
        uac["canRemoteClick"] = false;
        uac["actions"] = new List<Dictionary<string, object>>();
        uac["detectedAt"] = nowIso;
        result.Add(uac);
      }
    } catch {}

    // 2. Scan visible normal-desktop system/security/confirmation dialogs via Win32 EnumWindows + UIA (non-intrusive, zero focus stealing!)
    var candidateHwnds = new List<IntPtr>();
    EnumWindows(delegate(IntPtr hw, IntPtr lParam) {
      try {
        if (!IsWindowVisible(hw) || IsIconic(hw)) return true;
        RECT wr;
        if (!GetWindowRect(hw, out wr)) return true;
        int w = wr.R - wr.L;
        int h = wr.B - wr.T;
        if (w < 210 || h < 95) return true;

        var clsSb = new StringBuilder(128);
        GetClassName(hw, clsSb, clsSb.Capacity);
        string cls = clsSb.ToString();
        if (cls == "Shell_TrayWnd" || cls == "Progman" || cls == "WorkerW" || cls == "EdgeUiInputTopWndClass" || cls == "Windows.UI.Core.CoreWindow") return true;

        var titleSb = new StringBuilder(256);
        GetWindowText(hw, titleSb, titleSb.Capacity);
        string title = titleSb.ToString().Trim();

        uint pid;
        GetWindowThreadProcessId(hw, out pid);
        string procName = "";
        try { procName = Process.GetProcessById((int)pid).ProcessName ?? ""; } catch {}
        string pLo = procName.ToLowerInvariant();
        if (pLo == "bridgedeck" || pLo == "antigravity" || pLo == "minimax code" || pLo == "muse.root" || pLo == "msedgewebview2" || pLo == "qq" || pLo == "wechat" || pLo == "weixin") return true;

        bool isStdDialogClass = (cls == "#32770" || cls == "Credential Dialog Xaml Host" || cls == "Shell_Dialog" || cls == "NUIDialog");
        bool isSecTitle = title.Contains("Windows 安全中心") || title.Contains("Windows Security") || title.Contains("防火墙") || title.Contains("Firewall") || title.Contains("安全警告") || title.Contains("Security Warning") || title.Contains("用户帐户控制");
        bool isCompactPrompt = (w <= 820 && h <= 580 && !string.IsNullOrEmpty(title));

        if (isStdDialogClass || isSecTitle || isCompactPrompt) {
          candidateHwnds.Add(hw);
        }
      } catch {}
      return true;
    }, IntPtr.Zero);

    int inspected = 0;
    foreach (IntPtr hw in candidateHwnds) {
      if (inspected >= 6) break;
      inspected++;
      try {
        var titleSb = new StringBuilder(256);
        GetWindowText(hw, titleSb, titleSb.Capacity);
        string title = titleSb.ToString().Trim();

        uint pid;
        GetWindowThreadProcessId(hw, out pid);
        string procName = "";
        try { procName = Process.GetProcessById((int)pid).ProcessName ?? ""; } catch {}

        var el = AutomationElement.FromHandle(hw);
        if (el == null) continue;

        var actions = new List<Dictionary<string, object>>();
        var seenAct = new HashSet<string>();
        var btnCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
        var btns = el.FindAll(TreeScope.Descendants, btnCond);
        if (btns != null) {
          foreach (AutomationElement b in btns) {
            try {
              string bnm = (b.Current.Name ?? "").Trim();
              if (string.IsNullOrEmpty(bnm)) continue;
              if (bnm == "最小化" || bnm == "最大化" || bnm == "关闭" || bnm == "Minimize" || bnm == "Maximize" || bnm == "Close" || bnm == "系统" || bnm == "显示更多" || bnm == "详细信息") continue;
              bool isPri, isDng;
              if (!IsActionButtonLabel(bnm, out isPri, out isDng)) continue;
              if (seenAct.Contains(bnm)) continue;
              seenAct.Add(bnm);
              var act = new Dictionary<string, object>();
              act["label"] = bnm;
              act["clickName"] = bnm;
              act["primary"] = isPri;
              act["danger"] = isDng;
              actions.Add(act);
            } catch {}
          }
        }
        if (actions.Count == 0) continue;

        var texts = new List<string>();
        var seenTxt = new HashSet<string>();
        var txtCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text);
        var txtEls = el.FindAll(TreeScope.Descendants, txtCond);
        if (txtEls != null) {
          foreach (AutomationElement t in txtEls) {
            try {
              string tnm = (t.Current.Name ?? "").Replace("\\r", " ").Replace("\\n", " ").Trim();
              if (string.IsNullOrEmpty(tnm) || tnm == title || seenTxt.Contains(tnm) || seenAct.Contains(tnm)) continue;
              seenTxt.Add(tnm);
              texts.Add(tnm);
              if (texts.Count >= 8) break;
            } catch {}
          }
        }

        string detail = string.Join("\\n", texts);
        if (detail.Length > 420) detail = detail.Substring(0, 420) + "…";
        bool isSec = title.Contains("安全") || title.Contains("Security") || title.Contains("防火墙") || title.Contains("Firewall") || procName.ToLowerInvariant().Contains("credential") || procName.ToLowerInvariant().Contains("consent");

        var dlg = new Dictionary<string, object>();
        dlg["id"] = "dlg-" + hw.ToInt64().ToString();
        dlg["hwnd"] = hw.ToInt64().ToString();
        dlg["kind"] = isSec ? "security" : "confirm";
        dlg["appName"] = string.IsNullOrEmpty(procName) ? "Windows 系统弹窗" : procName;
        dlg["title"] = string.IsNullOrEmpty(title) ? (texts.Count > 0 ? texts[0] : "系统确认弹窗") : title;
        dlg["detail"] = detail;
        dlg["canRemoteClick"] = true;
        dlg["actions"] = actions;
        dlg["detectedAt"] = nowIso;
        result.Add(dlg);
      } catch {}
    }
    return result;
  }

  static string GetArg(string[] args, string key, string defVal) {
    for (int i = 0; i < args.Length - 1; i++) {
      if (args[i] == key) return args[i + 1];
    }
    return defVal;
  }

  static string DecodeB64(string b64) {
    if (string.IsNullOrEmpty(b64)) return "";
    return Encoding.UTF8.GetString(Convert.FromBase64String(b64));
  }

  [STAThread]
  public static void Main(string[] args) {
    Console.OutputEncoding = Encoding.UTF8;
    try {
      RunMain(args);
    } catch (Exception ex) {
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", false }, { "running", false }, { "error", ex.Message ?? "UIA 运行异常" }
      }));
    }
  }

  static void RunMain(string[] args) {
    EnableDpiAwareness();

    string cmd = args.Length > 0 ? args[0] : "dump";

    if (cmd == "scan-dialogs") {
      var dialogs = ScanGlobalDialogs();
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", true }, { "running", true }, { "dialogs", dialogs }
      }));
      return;
    }

    if (cmd == "click-dialog") {
      string hwndStr = GetArg(args, "--hwnd", "0");
      string btnName = DecodeB64(GetArg(args, "--name-b64", "")).Trim();
      long hwndVal = 0;
      long.TryParse(hwndStr, out hwndVal);
      IntPtr dlgHwnd = new IntPtr(hwndVal);
      bool clicked = false;
      string errMsg = "";
      if (dlgHwnd != IntPtr.Zero && IsWindow(dlgHwnd)) {
        try {
          var dlgEl = AutomationElement.FromHandle(dlgHwnd);
          var btns = dlgEl.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button));
          AutomationElement targetBtn = null;
          if (btns != null) {
            foreach (AutomationElement b in btns) {
              try {
                string bnm = (b.Current.Name ?? "").Trim();
                if (bnm.Equals(btnName, StringComparison.OrdinalIgnoreCase) || bnm.Replace("&", "").Equals(btnName, StringComparison.OrdinalIgnoreCase)) {
                  targetBtn = b;
                  break;
                }
              } catch {}
            }
          }
          if (targetBtn != null) {
            if (!TryBackgroundInvoke(targetBtn)) {
              ForceForeground(dlgHwnd);
              Thread.Sleep(150);
              var br = targetBtn.Current.BoundingRectangle;
              if (!double.IsInfinity(br.Left) && br.Width >= 4) {
                ClickScreen((int)(br.Left + br.Width / 2), (int)(br.Top + br.Height / 2));
              }
            }
            clicked = true;
            Thread.Sleep(380);
          } else {
            errMsg = "未在目标弹窗中找到按钮: " + btnName;
          }
        } catch (Exception ex) {
          errMsg = ex.Message ?? "操作弹窗失败";
        }
      } else {
        errMsg = "目标系统弹窗已关闭或受安全桌面保护";
      }
      var remaining = ScanGlobalDialogs();
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", clicked }, { "running", true }, { "error", errMsg }, { "dialogs", remaining }
      }));
      return;
    }

    string match = DecodeB64(GetArg(args, "--match-b64", ""));
    if (string.IsNullOrEmpty(match)) match = GetArg(args, "--match", "MiniMax");
    string uiaMatch = DecodeB64(GetArg(args, "--uia-match-b64", ""));

    var proc = FindAppProcess(match);
    if (proc == null) {
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", false }, { "running", false }, { "error", "未检测到目标软件窗口运行" }
      }));
      return;
    }

    IntPtr h = proc.MainWindowHandle;
    bool needForeground = (cmd == "focus" || cmd == "send" || cmd == "scroll" || cmd == "popup-options" || cmd == "popup-select" || cmd == "model-info" || cmd == "model-set" || cmd == "muse-settings-get" || cmd == "muse-settings-set" || cmd == "agy-model-info" || cmd == "agy-model-set" || cmd == "agy-perm-info" || cmd == "agy-perm-set");
    bool focusOnly = GetArg(args, "--front", "0") == "1";
    bool focusMax = GetArg(args, "--maximize", "0") == "1";
    Rectangle rect = EnsureFocusAndWake(h, needForeground || focusMax || focusOnly, focusMax);
    var root = ResolveUiaRoot(h, uiaMatch);

    if (cmd == "focus") {
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", true }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }
      }));
      return;
    }

    if (cmd == "agy-model-info") {
      string curModel = "";
      string curEffort = "";
      var models = new List<string>();
      var modelOptions = new List<Dictionary<string, object>>();

      var trig = FindAgyModelButton(root);
      if (trig != null) {
        string tnm = (trig.Current.Name ?? "").Trim();
        int idxCur = tnm.IndexOf("当前：");
        if (idxCur >= 0) {
          string rest = tnm.Substring(idxCur + 3);
          int dotIdx = rest.IndexOf(". ");
          if (dotIdx > 0) rest = rest.Substring(0, dotIdx);
          int cnDotIdx = rest.IndexOf('。');
          if (cnDotIdx > 0) rest = rest.Substring(0, cnDotIdx);
          string bTmp;
          ParseAgyModelMenuItem(rest.Trim(), out curModel, out curEffort, out bTmp);
        }

        CloseAgyMenus(root);
        var tbr = trig.Current.BoundingRectangle;
        ClickScreen((int)(tbr.Left + tbr.Width / 2), (int)(tbr.Top + tbr.Height / 2));
        Thread.Sleep(450);

        var menu1 = FindAgyMenuByPrefix(root, "选择模型");
        if (menu1 == null) {
          ForceForeground(h);
          Thread.Sleep(180);
          ClickScreen((int)(tbr.Left + tbr.Width / 2), (int)(tbr.Top + tbr.Height / 2));
          Thread.Sleep(500);
          menu1 = FindAgyMenuByPrefix(root, "选择模型");
        }
        if (menu1 != null) {
          var m1Rect = menu1.Current.BoundingRectangle;
          // Pass 1: Snapshot all real model rows & coordinates BEFORE hovering (hovering re-renders DOM & invalidates live COM handles!)
          var rawRows = new List<Dictionary<string, object>>();
          var items = SafeFindAll(menu1, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), null);
          if (items != null) {
            var seen = new HashSet<string>();
            foreach (AutomationElement mi in items) {
              try {
                string rawNm = (mi.Current.Name ?? "").Trim();
                if (IsAgyNonModelItem(rawNm)) continue;
                var mbr = mi.Current.BoundingRectangle;
                if (double.IsInfinity(mbr.Left) || mbr.Width < 60 || mbr.Height < 18) continue;

                string cleanName, rowEffort, badge;
                ParseAgyModelMenuItem(rawNm, out cleanName, out rowEffort, out badge);
                if (string.IsNullOrEmpty(cleanName) || seen.Contains(cleanName)) continue;
                seen.Add(cleanName);

                var row = new Dictionary<string, object>();
                row["rawNm"] = rawNm;
                row["cleanName"] = cleanName;
                row["rowEffort"] = rowEffort;
                row["badge"] = badge;
                row["hx"] = (int)(mbr.Left + 80);
                row["hy"] = (int)(mbr.Top + mbr.Height / 2);
                rawRows.Add(row);
              } catch {}
            }
          }

          // Pass 2: Hover each recorded row coordinate to read its Level-2 thinking efforts or sub-models!
          foreach (var row in rawRows) {
            try {
              string rawNm = (string)row["rawNm"];
              string cleanName = (string)row["cleanName"];
              string rowEffort = (string)row["rowEffort"];
              string badge = (string)row["badge"];
              int hx = (int)row["hx"];
              int hy = (int)row["hy"];

              SetCursorPos(hx, hy);
              Thread.Sleep(300);

              var effList = new List<string>();
              string effGroupLabel = "思考力度";
              string selectedSubEffort = rowEffort;
              var subMenu = FindAgySubMenu(root, m1Rect.Right - 25);
              if (subMenu != null) {
                var radios = SafeFindAll(subMenu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton), null);
                if (radios != null && radios.Count > 0) {
                  foreach (AutomationElement rb in radios) {
                    try {
                      string rnm = (rb.Current.Name ?? "").Trim();
                      if (string.IsNullOrEmpty(rnm) || effList.Contains(rnm)) continue;
                      effList.Add(rnm);
                      object sp;
                      if (rb.TryGetCurrentPattern(SelectionItemPattern.Pattern, out sp) && ((SelectionItemPattern)sp).Current.IsSelected) {
                        selectedSubEffort = rnm;
                      }
                    } catch {}
                  }
                } else {
                  var subItems = SafeFindAll(subMenu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), null);
                  if (subItems != null && subItems.Count > 0) {
                    effGroupLabel = "底层编排模型";
                    foreach (AutomationElement smi in subItems) {
                      try {
                        string snm = (smi.Current.Name ?? "").Trim();
                        if (IsAgyNonModelItem(snm)) continue;
                        string scName, scEff, scBadge;
                        ParseAgyModelMenuItem(snm, out scName, out scEff, out scBadge);
                        if (!string.IsNullOrEmpty(scName) && !effList.Contains(scName)) effList.Add(scName);
                      } catch {}
                    }
                  }
                }
              }

              models.Add(cleanName);
              var opt = new Dictionary<string, object>();
              opt["name"] = cleanName;
              opt["clickName"] = rawNm;
              opt["badge"] = badge;
              opt["requiresVip"] = false;
              opt["selected"] = cleanName.Equals(curModel, StringComparison.OrdinalIgnoreCase);
              opt["efforts"] = effList;
              opt["currentEffort"] = selectedSubEffort;
              opt["effortGroupLabel"] = effGroupLabel;
              modelOptions.Add(opt);
            } catch {}
          }
        }
        CloseAgyMenus(root);
      }

      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", modelOptions.Count > 0 },
        { "running", true },
        { "currentModel", curModel },
        { "currentEffort", curEffort },
        { "models", models },
        { "modelOptions", modelOptions }
      }));
      return;
    }

    if (cmd == "agy-model-set") {
      string targetModel = DecodeB64(GetArg(args, "--model-b64", "")).Trim();
      string targetEffort = DecodeB64(GetArg(args, "--effort-b64", "")).Trim();
      bool ok = false;

      var trig = FindAgyModelButton(root);
      if (trig != null && !string.IsNullOrEmpty(targetModel)) {
        CloseAgyMenus(root);
        var tbr = trig.Current.BoundingRectangle;
        ClickScreen((int)(tbr.Left + tbr.Width / 2), (int)(tbr.Top + tbr.Height / 2));
        Thread.Sleep(450);

        var menu1 = FindAgyMenuByPrefix(root, "选择模型");
        if (menu1 == null) {
          ForceForeground(h);
          Thread.Sleep(180);
          ClickScreen((int)(tbr.Left + tbr.Width / 2), (int)(tbr.Top + tbr.Height / 2));
          Thread.Sleep(500);
          menu1 = FindAgyMenuByPrefix(root, "选择模型");
        }
        if (menu1 != null) {
          var m1Rect = menu1.Current.BoundingRectangle;
          var items = SafeFindAll(menu1, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), null);
          AutomationElement targetMi = null;
          if (items != null) {
            foreach (AutomationElement mi in items) {
              try {
                string rawNm = (mi.Current.Name ?? "").Trim();
                if (IsAgyNonModelItem(rawNm)) continue;
                string cleanName, rowEff, badge;
                ParseAgyModelMenuItem(rawNm, out cleanName, out rowEff, out badge);
                if (cleanName.Equals(targetModel, StringComparison.OrdinalIgnoreCase) || rawNm.StartsWith(targetModel, StringComparison.OrdinalIgnoreCase)) {
                  targetMi = mi;
                  break;
                }
              } catch {}
            }
          }

          if (targetMi != null) {
            var mbr = targetMi.Current.BoundingRectangle;
            // Hover the model row to open Level-2 submenu!
            SetCursorPos((int)(mbr.Left + 80), (int)(mbr.Top + mbr.Height / 2));
            Thread.Sleep(420);

            var subMenu = FindAgySubMenu(root, m1Rect.Right - 25);
            if (subMenu != null) {
              var sRect = subMenu.Current.BoundingRectangle;
              var radios = SafeFindAll(subMenu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton), null);
              if (radios != null && radios.Count > 0) {
                AutomationElement chosenRadio = null;
                AutomationElement selectedRadio = null;
                foreach (AutomationElement rb in radios) {
                  try {
                    string rnm = (rb.Current.Name ?? "").Trim();
                    object sp;
                    if (rb.TryGetCurrentPattern(SelectionItemPattern.Pattern, out sp) && ((SelectionItemPattern)sp).Current.IsSelected) {
                      selectedRadio = rb;
                    }
                    if (!string.IsNullOrEmpty(targetEffort) && rnm.Equals(targetEffort, StringComparison.OrdinalIgnoreCase)) {
                      chosenRadio = rb;
                      break;
                    }
                  } catch {}
                }
                if (chosenRadio == null) chosenRadio = selectedRadio ?? radios[0];
                var rbr = chosenRadio.Current.BoundingRectangle;
                // Move horizontally into submenu first so pointer doesn't cross another model row!
                SetCursorPos((int)(sRect.Left + 30), (int)(mbr.Top + mbr.Height / 2));
                Thread.Sleep(70);
                ClickScreen((int)(rbr.Left + rbr.Width / 2), (int)(rbr.Top + rbr.Height / 2));
                ok = true;
                Thread.Sleep(450);
              } else {
                // Orchestrator Level-2 sub-model MenuItems (Gemini Neon / Gemini Carbon / Claude Opus 5.5)
                var subItems = SafeFindAll(subMenu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), null);
                AutomationElement chosenSub = null;
                if (subItems != null && subItems.Count > 0) {
                  foreach (AutomationElement smi in subItems) {
                    try {
                      string snm = (smi.Current.Name ?? "").Trim();
                      if (!string.IsNullOrEmpty(targetEffort) && snm.StartsWith(targetEffort, StringComparison.OrdinalIgnoreCase)) {
                        chosenSub = smi;
                        break;
                      }
                    } catch {}
                  }
                  if (chosenSub == null) chosenSub = subItems[0];
                  var smbr = chosenSub.Current.BoundingRectangle;
                  SetCursorPos((int)(sRect.Left + 30), (int)(mbr.Top + mbr.Height / 2));
                  Thread.Sleep(70);
                  SetCursorPos((int)(smbr.Left + 60), (int)(smbr.Top + smbr.Height / 2));
                  Thread.Sleep(380);
                  // Check if Level-3 RadioButton menu opened for Orchestrator's chosen sub-model
                  var l3Menu = FindAgySubMenu(root, sRect.Right - 25);
                  if (l3Menu != null) {
                    var l3Radios = SafeFindAll(l3Menu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton), null);
                    if (l3Radios != null && l3Radios.Count > 0) {
                      AutomationElement l3Pick = l3Radios[l3Radios.Count > 1 ? 1 : 0];
                      foreach (AutomationElement rb in l3Radios) {
                        try {
                          object sp;
                          if (rb.TryGetCurrentPattern(SelectionItemPattern.Pattern, out sp) && ((SelectionItemPattern)sp).Current.IsSelected) {
                            l3Pick = rb;
                            break;
                          }
                        } catch {}
                      }
                      var l3r = l3Pick.Current.BoundingRectangle;
                      ClickScreen((int)(l3r.Left + l3r.Width / 2), (int)(l3r.Top + l3r.Height / 2));
                      ok = true;
                      Thread.Sleep(450);
                    }
                  }
                  if (!ok) {
                    ClickScreen((int)(smbr.Left + smbr.Width / 2), (int)(smbr.Top + smbr.Height / 2));
                    ok = true;
                    Thread.Sleep(450);
                  }
                }
              }
            }
            if (!ok) {
              ClickScreen((int)(mbr.Left + mbr.Width / 2), (int)(mbr.Top + mbr.Height / 2));
              ok = true;
              Thread.Sleep(420);
            }
          }
        }
        CloseAgyMenus(root);
      }

      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", ok }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes }
      }));
      return;
    }

    if (cmd == "agy-perm-info" || cmd == "agy-perm-set") {
      var permBtn = FindAgyPermButton(root);
      if (permBtn == null) {
        Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
          { "ok", false }, { "running", true }, { "error", "未找到反重力权限预设按钮" }
        }));
        return;
      }
      string pnm = (permBtn.Current.Name ?? "").Trim();
      if (!permBtn.Current.IsEnabled || pnm.Contains("无法更改")) {
        Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
          { "ok", false }, { "running", true }, { "error", "智能体正在运行时无法更改审查权限，请等待当前任务完成后切换" },
          { "options", new string[] { "请求审查", "自动", "极速" } }
        }));
        return;
      }

      CloseAgyMenus(root);
      var pbr = permBtn.Current.BoundingRectangle;
      ClickScreen((int)(pbr.Left + pbr.Width / 2), (int)(pbr.Top + pbr.Height / 2));
      Thread.Sleep(450);

      var pMenu = FindAgyMenuByPrefix(root, "智能体权限预设");
      if (pMenu == null) {
        ForceForeground(h);
        Thread.Sleep(180);
        ClickScreen((int)(pbr.Left + pbr.Width / 2), (int)(pbr.Top + pbr.Height / 2));
        Thread.Sleep(500);
        pMenu = FindAgyMenuByPrefix(root, "智能体权限预设");
      }
      var opts = new List<string>();
      bool selectedOk = false;
      string targetOpt = DecodeB64(GetArg(args, "--option-b64", "")).Trim();
      if (pMenu != null) {
        var items = SafeFindAll(pMenu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), null);
        if (items != null) {
          foreach (AutomationElement mi in items) {
            try {
              string inm = (mi.Current.Name ?? "").Trim();
              if (string.IsNullOrEmpty(inm)) continue;
              if (cmd == "agy-perm-info") {
                if (!opts.Contains(inm)) opts.Add(inm);
              } else {
                string shortKey = targetOpt.Split(' ')[0];
                if (inm.Equals(targetOpt, StringComparison.OrdinalIgnoreCase) || inm.StartsWith(shortKey, StringComparison.OrdinalIgnoreCase)) {
                  var ibr = mi.Current.BoundingRectangle;
                  ClickScreen((int)(ibr.Left + ibr.Width / 2), (int)(ibr.Top + ibr.Height / 2));
                  selectedOk = true;
                  Thread.Sleep(420);
                  break;
                }
              }
            } catch {}
          }
        }
      }
      CloseAgyMenus(root);

      if (cmd == "agy-perm-info") {
        Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
          { "ok", opts.Count > 0 }, { "running", true }, { "options", opts }
        }));
        return;
      }

      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", selectedOk }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes },
        { "error", selectedOk ? "" : ("未找到权限选项: " + targetOpt) }
      }));
      return;
    }

    if (cmd == "muse-settings-get" || cmd == "muse-settings-set") {
      bool opened = EnsureMuseComputerUseOpen(h, root, rect);
      bool enabled = false;
      string mode = "每次询问";
      if (opened) {
        ReadMuseComputerUseState(root, out enabled, out mode);
        if (cmd == "muse-settings-set") {
          string wantEnabled = GetArg(args, "--enabled", "");
          string wantMode = DecodeB64(GetArg(args, "--mode-b64", "")).Trim();
          var hostRoot = AutomationElement.FromHandle(h);

          // Helper lambda-like sequence: if turning ON, turn ON before changing mode; if turning OFF, change mode before turning OFF!
          if (wantEnabled == "1" && !enabled) {
            var offBtn = FindExactByType(root, ControlType.Button, "开启：在此电脑上操控计算机", false);
            if (offBtn != null) {
              var obr = offBtn.Current.BoundingRectangle;
              ClickScreen((int)(obr.Left + obr.Width / 2), (int)(obr.Top + obr.Height / 2));
              Thread.Sleep(520);
              // Confirm native WinUI 3 dialog ('开启电脑使用？' -> '开启') inside Muse host window!
              for (int attempt = 0; attempt < 5; attempt++) {
                var confirmBtn = FindExactByType(hostRoot, ControlType.Button, "开启", false);
                if (confirmBtn != null) {
                  if (!TryBackgroundInvoke(confirmBtn)) {
                    var cbr = confirmBtn.Current.BoundingRectangle;
                    ClickScreen((int)(cbr.Left + cbr.Width / 2), (int)(cbr.Top + cbr.Height / 2));
                  }
                  Thread.Sleep(780);
                  ForceForeground(h);
                  Thread.Sleep(200);
                  break;
                }
                Thread.Sleep(240);
              }
            }
            ReadMuseComputerUseState(root, out enabled, out mode);
          }

          if (!string.IsNullOrEmpty(wantMode) && enabled) {
            ReadMuseComputerUseState(root, out enabled, out mode);
            for (int tryMode = 0; tryMode < 2 && mode != wantMode; tryMode++) {
              var combo = FindExactByType(root, ControlType.ComboBox, "电脑控制", false);
              if (combo == null || !combo.Current.IsEnabled) break;
              try {
                combo.SetFocus();
                Thread.Sleep(150);
                SendKeys.SendWait(" ");
              } catch {
                var cbr = combo.Current.BoundingRectangle;
                ClickScreen((int)(cbr.Left + cbr.Width / 2), (int)(cbr.Top + cbr.Height / 2));
              }
              Thread.Sleep(400);
              var item = FindExactByType(root, ControlType.ListItem, wantMode, false);
              if (item == null) item = FindExactByType(root, ControlType.MenuItem, wantMode, false);
              if (item != null) {
                if (tryMode == 0) {
                  // Horizontal hover INSIDE target ListItem (triggers Radix pointerenter without crossing sibling items!) + click
                  var ibr = item.Current.BoundingRectangle;
                  int ix = (int)(ibr.Left + ibr.Width / 2);
                  int iy = (int)(ibr.Top + ibr.Height / 2);
                  SetCursorPos(ix - 14, iy);
                  Thread.Sleep(50);
                  SetCursorPos(ix, iy);
                  Thread.Sleep(100);
                  mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
                  Thread.Sleep(40);
                  mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
                } else {
                  try {
                    item.SetFocus();
                    Thread.Sleep(150);
                    SendKeys.SendWait("{ENTER}");
                  } catch {}
                }
                Thread.Sleep(480);

                // If switching to '始终允许' triggers native WinUI 3 '允许更多访问权限？' -> '允许' dialog, confirm it!
                for (int cTry = 0; cTry < 4; cTry++) {
                  var allowBtn = FindExactByType(hostRoot, ControlType.Button, "允许", false);
                  if (allowBtn == null) allowBtn = FindExactByType(hostRoot, ControlType.Button, "确认", false);
                  if (allowBtn != null) {
                    if (!TryBackgroundInvoke(allowBtn)) {
                      var abr = allowBtn.Current.BoundingRectangle;
                      ClickScreen((int)(abr.Left + abr.Width / 2), (int)(abr.Top + abr.Height / 2));
                    }
                    Thread.Sleep(650);
                    ForceForeground(h);
                    Thread.Sleep(150);
                    break;
                  }
                  if (cTry == 0) Thread.Sleep(220);
                  else break;
                }
              } else {
                SendKeys.SendWait("{ESC}");
                Thread.Sleep(240);
              }
              ReadMuseComputerUseState(root, out enabled, out mode);
            }
          }

          if (wantEnabled == "0" && enabled) {
            var onBtn = FindExactByType(root, ControlType.Button, "关闭：在此电脑上操控计算机", false);
            if (onBtn != null) {
              var obr = onBtn.Current.BoundingRectangle;
              ClickScreen((int)(obr.Left + obr.Width / 2), (int)(obr.Top + obr.Height / 2));
              Thread.Sleep(600);
            }
          }
          ReadMuseComputerUseState(root, out enabled, out mode);
        }
        CloseMuseSettings(root, rect);
      }

      var resp = new Dictionary<string, object> {
        { "ok", opened },
        { "running", true },
        { "enabled", enabled },
        { "permissionMode", mode },
        { "options", new string[] { "每次询问", "始终允许", "始终拒绝" } }
      };
      if (cmd == "muse-settings-set") {
        resp["title"] = proc.MainWindowTitle;
        resp["winW"] = rect.Width;
        resp["winH"] = rect.Height;
        resp["nodes"] = CollectNodes(h, uiaMatch, rect, 750);
      }
      Console.WriteLine(JSON.Serialize(resp));
      return;
    }

    if (cmd == "click") {
      string name = DecodeB64(GetArg(args, "--name-b64", ""));
      bool exact = GetArg(args, "--exact", "0") == "1";
      string region = GetArg(args, "--region", "");
      int occ = int.Parse(GetArg(args, "--occ", "0"));
      string ctFilter = GetArg(args, "--ct", "");
      int maxH = int.Parse(GetArg(args, "--max-h", "0"));
      bool forceClick = GetArg(args, "--force-click", "0") == "1";
      int waitMs = int.Parse(GetArg(args, "--wait", "550"));

      if (name == "__CLOSE_MINIMAX_VIP__") {
        bool closed = false;
        var closeBtns = SafeFindAll(root, new AndCondition(
          new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
          new PropertyCondition(AutomationElement.NameProperty, "关闭")
        ), null);
        if (closeBtns != null) {
          foreach (AutomationElement cb in closeBtns) {
            try {
              var cbr = cb.Current.BoundingRectangle;
              if (!double.IsInfinity(cbr.Top) && cbr.Top > rect.Top + 40 && cbr.Width >= 20) {
                if (!TryBackgroundInvoke(cb)) {
                  rect = EnsureFocusAndWake(h, true, false);
                  ClickScreen((int)(cbr.Left + cbr.Width / 2), (int)(cbr.Top + cbr.Height / 2));
                }
                closed = true;
                Thread.Sleep(420);
                break;
              }
            } catch {}
          }
        }
        if (!closed) {
          EnsureFocusAndWake(h, true, false);
          SendKeys.SendWait("{ESC}");
          Thread.Sleep(320);
        }
        var afterNodes = CollectNodes(h, uiaMatch, rect, 750);
        Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
          { "ok", true }, { "running", true }, { "title", proc.MainWindowTitle },
          { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", afterNodes }
        }));
        return;
      }

      var el = FindElement(root, rect, name, exact, region, occ, ctFilter, maxH);
      if (el == null && exact) el = FindElement(root, rect, name, false, region, occ, ctFilter, maxH);
      if (el != null) {
        bool invoked = !forceClick && TryBackgroundInvoke(el);
        if (!invoked) {
          rect = EnsureFocusAndWake(h, true, false);
          root = ResolveUiaRoot(h, uiaMatch);
          var freshEl = FindElement(root, rect, name, exact, region, occ, ctFilter, maxH);
          if (freshEl == null) freshEl = el;
          var br = freshEl.Current.BoundingRectangle;
          int clickX = (region == "sidebar" && br.Width > 180)
            ? (int)(br.Left + Math.Min(90, br.Width / 2))
            : (int)(br.Left + br.Width / 2);
          ClickScreen(clickX, (int)(br.Top + br.Height / 2));
        }
        Thread.Sleep(waitMs);
      }
      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", el != null }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes },
        { "error", el == null ? ("未找到控件: " + name) : "" }
      }));
      return;
    }

    if (cmd == "model-info") {
      var trig = FindModelTrigger(root, rect);
      string curModel = "";
      string curEffort = "default";
      var models = new List<string>();
      var modelOptions = new List<Dictionary<string, object>>();

      if (trig != null) {
        ParseModelTriggerLabel(trig.Current.Name, out curModel, out curEffort);
      }
      bool openedL1 = EnsureModelPopoverOpen(root, rect);
      if (openedL1) {
        var slider = FindElement(root, rect, "推理等级", false, "main", 0, "Slider", 0);
        if (slider != null) {
          try {
            object vp;
            if (slider.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) {
              string sv = (((ValuePattern)vp).Current.Value ?? "").Trim().ToLowerInvariant();
              if (!string.IsNullOrEmpty(sv)) curEffort = sv;
            }
          } catch {}
        } else {
          var adj = FindElement(root, rect, "调节推理强度", false, "main", 0, "Button", 60);
          if (adj != null) curEffort = "default";
        }

        // Open Level-2 Model List Menu ('选择模型: <current>' -> 'Menu|选择模型')!
        if (EnsureModelMenuOpen(root, rect)) {
          modelOptions = ReadModelMenuOptions(root, rect, curModel);
          foreach (var opt in modelOptions) {
            string mName = (string)opt["name"];
            if (!models.Contains(mName)) models.Add(mName);
          }
        }
        CloseModelPopover(root, rect);
      }
      if (models.Count == 0 && !string.IsNullOrEmpty(curModel)) {
        models.Add(curModel);
        modelOptions.Add(new Dictionary<string, object> {
          { "name", curModel }, { "clickName", curModel }, { "badge", "" }, { "requiresVip", false }, { "selected", true }
        });
      }
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", openedL1 }, { "running", true },
        { "currentModel", curModel }, { "currentEffort", curEffort },
        { "models", models }, { "modelOptions", modelOptions }
      }));
      return;
    }

    if (cmd == "model-set") {
      string targetModel = DecodeB64(GetArg(args, "--model-b64", "")).Trim();
      string targetEffort = DecodeB64(GetArg(args, "--effort-b64", "")).Trim().ToLowerInvariant();
      bool ok = false;
      bool vipOpened = false;

      if (!string.IsNullOrEmpty(targetModel)) {
        if (EnsureModelMenuOpen(root, rect)) {
          var menu = FindElement(root, rect, "选择模型", true, "main", 0, "Menu", 0);
          AutomationElement chosen = null;
          if (menu != null) {
            var btns = SafeFindAll(menu, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), null);
            if (btns != null) {
              foreach (AutomationElement b in btns) {
                try {
                  var bbr = b.Current.BoundingRectangle;
                  if (double.IsInfinity(bbr.Left) || bbr.Width < 40 || bbr.Height < 20) continue;
                  string rawNm = (b.Current.Name ?? "").Trim();
                  string cleanNm = rawNm.Replace(" 升级", "").Replace("升级", "").Trim();
                  if (rawNm.Equals(targetModel, StringComparison.OrdinalIgnoreCase) || cleanNm.Equals(targetModel, StringComparison.OrdinalIgnoreCase)) {
                    chosen = b;
                    break;
                  }
                } catch {}
              }
            }
          }
          if (chosen != null) {
            var cbr = chosen.Current.BoundingRectangle;
            ClickScreen((int)(cbr.Left + cbr.Width / 2), (int)(cbr.Top + cbr.Height / 2));
            ok = true;
            Thread.Sleep(750);
            // Check if clicking a VIP model opened the '选择套餐' membership overlay!
            var vipWin = FindElement(root, rect, "选择套餐", false, "", 0, "", 0);
            if (vipWin != null) {
              vipOpened = true;
            }
          }
        }
        if (!vipOpened) CloseModelPopover(root, rect);
      }

      if (!vipOpened && !string.IsNullOrEmpty(targetEffort)) {
        if (EnsureModelPopoverOpen(root, rect)) {
          if (targetEffort == "default") {
            var rst = FindElement(root, rect, "恢复默认", false, "main", 0, "Button", 60);
            if (rst != null) {
              var rbr = rst.Current.BoundingRectangle;
              ClickScreen((int)(rbr.Left + rbr.Width / 2), (int)(rbr.Top + rbr.Height / 2));
              Thread.Sleep(300);
            }
            ok = true;
          } else {
            int levelIdx = -1;
            if (targetEffort == "low") levelIdx = 0;
            else if (targetEffort == "medium") levelIdx = 1;
            else if (targetEffort == "high") levelIdx = 2;
            else if (targetEffort == "xhigh") levelIdx = 3;
            else if (targetEffort == "max") levelIdx = 4;

            if (levelIdx >= 0) {
              var slider = FindElement(root, rect, "推理等级", false, "main", 0, "Slider", 0);
              if (slider == null) {
                var adj = FindElement(root, rect, "调节推理强度", false, "main", 0, "Button", 60);
                if (adj != null) {
                  var abr = adj.Current.BoundingRectangle;
                  ClickScreen((int)(abr.Left + abr.Width / 2), (int)(abr.Top + abr.Height / 2));
                  Thread.Sleep(380);
                }
                slider = FindElement(root, rect, "推理等级", false, "main", 0, "Slider", 0);
              }
              if (slider != null) {
                var sbr = slider.Current.BoundingRectangle;
                double ratio = levelIdx / 4.0;
                int trackX = (int)(sbr.Left + 10 + (sbr.Width - 20) * ratio);
                ClickScreen(trackX, (int)(sbr.Top + sbr.Height / 2));
                Thread.Sleep(240);

                try {
                  object pat;
                  if (slider.TryGetCurrentPattern(RangeValuePattern.Pattern, out pat)) {
                    var rv = (RangeValuePattern)pat;
                    for (int step = 0; step < 5; step++) {
                      int cur = (int)Math.Round(rv.Current.Value);
                      if (cur == levelIdx) break;
                      SendKeys.SendWait(cur < levelIdx ? "{RIGHT}" : "{LEFT}");
                      Thread.Sleep(150);
                    }
                  }
                } catch {}
                Thread.Sleep(180);
                ok = true;
              }
            }
          }
          CloseModelPopover(root, rect);
          Thread.Sleep(350);
        }
      }

      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", ok }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes }
      }));
      return;
    }

    if (cmd == "send") {
      string hintsRaw = DecodeB64(GetArg(args, "--hints-b64", ""));
      string text = DecodeB64(GetArg(args, "--text-b64", ""));
      string filePath = DecodeB64(GetArg(args, "--file-b64", ""));
      string filesRaw = DecodeB64(GetArg(args, "--files-b64", ""));
      string sendBtnHints = DecodeB64(GetArg(args, "--send-b64", ""));

      var fileList = new System.Collections.Specialized.StringCollection();
      if (!string.IsNullOrEmpty(filesRaw)) {
        foreach (var line in filesRaw.Split(new char[] { '\\r', '\\n' }, StringSplitOptions.RemoveEmptyEntries)) {
          string fp = line.Trim();
          if (!string.IsNullOrEmpty(fp) && System.IO.File.Exists(fp)) fileList.Add(fp);
        }
      }
      if (!string.IsNullOrEmpty(filePath) && System.IO.File.Exists(filePath) && !fileList.Contains(filePath)) {
        fileList.Add(filePath);
      }

      AutomationElement inputEl = null;
      foreach (var hint in hintsRaw.Split('|')) {
        string hh = hint.Trim();
        if (string.IsNullOrEmpty(hh)) continue;
        inputEl = FindElement(root, rect, hh, false, "main", 0, "", 220);
        if (inputEl != null) break;
      }
      if (inputEl == null) inputEl = FindElement(root, rect, "", false, "main", 0, "Edit", 220);
      if (inputEl == null) inputEl = FindElement(root, rect, "", false, "main", 0, "ComboBox", 220);

      if (inputEl != null) {
        var br = inputEl.Current.BoundingRectangle;
        ClickScreen((int)(br.Left + Math.Min(90, br.Width / 2)), (int)(br.Top + Math.Min(24, br.Height / 2)));
        Thread.Sleep(120);
      } else {
        ClickScreen(rect.Left + (int)(rect.Width * 0.56), rect.Top + (int)(rect.Height * 0.88));
        Thread.Sleep(120);
      }

      if (fileList.Count > 0) {
        Clipboard.SetFileDropList(fileList);
        Thread.Sleep(90);
        SendKeys.SendWait("^v");
        Thread.Sleep(550);
      }

      if (!string.IsNullOrEmpty(text)) {
        Clipboard.SetText(text);
        Thread.Sleep(60);
        SendKeys.SendWait("^v");
        Thread.Sleep(180);
      }

      bool sent = false;
      foreach (var sb in sendBtnHints.Split('|')) {
        string sbn = sb.Trim();
        if (string.IsNullOrEmpty(sbn)) continue;
        var sEl = FindElement(root, rect, sbn, true, "main", 0, "Button", 60);
        if (sEl != null) {
          var sbr = sEl.Current.BoundingRectangle;
          if (sbr.Top > rect.Top + rect.Height * 0.30) {
            ClickScreen((int)(sbr.Left + sbr.Width / 2), (int)(sbr.Top + sbr.Height / 2));
            sent = true;
            break;
          }
        }
      }
      if (!sent) {
        SendKeys.SendWait("{ENTER}");
      }
      Thread.Sleep(700);

      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", true }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes }
      }));
      return;
    }

    if (cmd == "popup-options") {
      string trigger = DecodeB64(GetArg(args, "--trigger-b64", ""));
      var before = CollectNodes(h, uiaMatch, rect, 750);
      var beforeSet = new HashSet<string>();
      foreach (var b in before) beforeSet.Add(b["ct"] + "|" + b["nm"] + "|" + b["x"] + "|" + b["y"]);

      var trigEl = FindElement(root, rect, trigger, false, "main", 0, "Button", 60);
      var options = new List<string>();
      if (trigEl != null) {
        var br = trigEl.Current.BoundingRectangle;
        ClickScreen((int)(br.Left + br.Width / 2), (int)(br.Top + br.Height / 2));
        Thread.Sleep(480);
        var after = CollectNodes(h, uiaMatch, rect, 780);
        foreach (var a in after) {
          string key = a["ct"] + "|" + a["nm"] + "|" + a["x"] + "|" + a["y"];
          string ct = (string)a["ct"];
          string nm = (string)a["nm"];
          if ((ct == "Button" || ct == "MenuItem" || ct == "ListItem") && !string.IsNullOrEmpty(nm) && !beforeSet.Contains(key)) {
            if (!options.Contains(nm)) options.Add(nm);
          }
        }
        SendKeys.SendWait("{ESC}");
        Thread.Sleep(200);
      }
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", trigEl != null }, { "running", true }, { "options", options }
      }));
      return;
    }

    if (cmd == "popup-select") {
      string trigger = DecodeB64(GetArg(args, "--trigger-b64", ""));
      string option = DecodeB64(GetArg(args, "--option-b64", ""));
      var trigEl = FindElement(root, rect, trigger, false, "main", 0, "Button", 60);
      bool ok = false;
      if (trigEl != null) {
        var tbr = trigEl.Current.BoundingRectangle;
        ClickScreen((int)(tbr.Left + tbr.Width / 2), (int)(tbr.Top + tbr.Height / 2));
        Thread.Sleep(480);

        AutomationElement optEl = null;
        var popCond = new OrCondition(
          new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
          new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
          new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem)
        );
        var popBtns = SafeFindAll(root, popCond, null);
        if (popBtns != null) {
          foreach (AutomationElement el in popBtns) {
            try {
              string nm = (el.Current.Name ?? "").Trim();
              if (nm != option && !nm.Contains(option)) continue;
              var obr = el.Current.BoundingRectangle;
              if (double.IsInfinity(obr.Left) || obr.Width < 4 || obr.Height < 4) continue;
              if (Math.Abs(obr.Top - tbr.Top) <= 10 && Math.Abs(obr.Left - tbr.Left) <= 10) continue;
              optEl = el;
              if (nm == option) break;
            } catch {}
          }
        }

        if (optEl != null) {
          var obr = optEl.Current.BoundingRectangle;
          ClickScreen((int)(obr.Left + obr.Width / 2), (int)(obr.Top + obr.Height / 2));
          ok = true;
          Thread.Sleep(400);
        } else {
          SendKeys.SendWait("{ESC}");
          Thread.Sleep(200);
        }
      }
      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", ok }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes }
      }));
      return;
    }

    if (cmd == "scroll") {
      int delta = int.Parse(GetArg(args, "--delta", "-480"));
      SetCursorPos(rect.Left + (int)(rect.Width * 0.56), rect.Top + (int)(rect.Height * 0.50));
      Thread.Sleep(30);
      mouse_event(0x0800, 0, 0, delta, UIntPtr.Zero);
      Thread.Sleep(260);
      var nodes = CollectNodes(h, uiaMatch, rect, 750);
      Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
        { "ok", true }, { "running", true }, { "title", proc.MainWindowTitle },
        { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", nodes }
      }));
      return;
    }

    // Default: dump
    var dumped = CollectNodes(h, uiaMatch, rect, 750);
    Console.WriteLine(JSON.Serialize(new Dictionary<string, object> {
      { "ok", true }, { "running", true }, { "title", proc.MainWindowTitle },
      { "winW", rect.Width }, { "winH", rect.Height }, { "nodes", dumped }
    }));
  }
}
`;

export function createBuiltinMiniMaxScript(primaryWsId: string): AppAdapterScript {
  return {
    id: 'script-minimax-code',
    name: 'MiniMax Code',
    version: '1.1.0',
    author: 'BridgeDeck Official',
    description:
      '基于 Windows UI Automation 的 MiniMax Code 全功能脚本适配：自动对齐侧边栏、项目、任务、聊天流、思考过程、表格、模型与授权切换及实时预览，支持中英双语回退与跨电脑自动寻路。',
    category: 'both',
    driver: 'minimax_uia_v1',
    app: {
      processNames: ['MiniMax Code', 'MiniMax'],
      windowTitleMatch: 'MiniMax',
      launchExeCandidates: [
        '%LOCALAPPDATA%\\Programs\\MiniMax Code\\MiniMax Code.exe',
        'C:\\Program Files\\MiniMax Code\\MiniMax Code.exe',
        'D:\\Program Files\\MiniMax Code\\MiniMax Code.exe',
      ],
      launchArgs: ['--force-renderer-accessibility'],
    },
    selectors: {
      sidebarSeparator: 'Resize sidebar',
      expandSidebar: '展开侧边栏',
      collapseSidebar: '收起侧边栏',
      navItems: ['新建任务', 'Bunny', '轻应用', '插件・技能', '定时', '资料空间', '网站', '远程'],
      envTabs: ['本地', '云端'],
      inputBoxHints: ['试试按 ↑', '输入消息', '问任何问题', '输入 @', 'Ask anything', 'Type a message'],
      sendButtons: ['发送消息', '继续执行', '停止生成', '暂停', 'Send message', 'Send', 'Continue', 'Stop'],
      attachButton: '添加附件或技能',
      modelButtonHints: ['选择模型', 'Select model', 'M3.1', 'M4', 'M3', 'DeepSeek', 'Flash', 'Claude', 'GPT'],
      permissionButtonHints: ['始终授权', '智能授权', '主动询问', 'Always allow', 'Smart allow', 'Ask every time'],
      terminalButton: '打开终端',
      workspaceButton: '工作区面板',
    },
    rules: {
      defaultSidebarWidth: 300,
      taskItemControlTypes: ['Button'],
      userTurnEndButtons: ['回退', 'Rollback', 'Revert'],
      assistantTurnEndButtons: ['点赞', 'Like', 'Upvote'],
      thinkingIndicators: ['停止', '暂停', 'Stop', 'Pause'],
      approvalButtonKeywords: ['允许', '批准', '同意', '拒绝', '取消', 'Allow', 'Approve', 'Deny', 'Reject'],
    },
    workspaceId: primaryWsId,
    uploadFolder: '.bridgedeck-inbox/minimax',
    builtIn: true,
    updatedAt: new Date().toISOString(),
  };
}

export function createBuiltinAntigravityScript(primaryWsId: string): AppAdapterScript {
  return {
    id: 'script-antigravity',
    name: 'Antigravity 反重力',
    version: '1.1.0',
    author: 'BridgeDeck Official',
    description:
      '基于 Windows UI Automation 的 Antigravity (反重力) 跨电脑适配脚本：自动同步左侧对话列表、主对话流、任务计划进度、二级模型与思考力度切换、审查权限预设、文件直传与实时预览。',
    category: 'both',
    driver: 'antigravity_uia_v1',
    app: {
      processNames: ['Antigravity'],
      windowTitleMatch: 'Antigravity',
      launchExeCandidates: [
        '%LOCALAPPDATA%\\Programs\\antigravity\\Antigravity.exe',
        'C:\\Program Files\\Antigravity\\Antigravity.exe',
        'D:\\Program Files\\Antigravity\\Antigravity.exe',
      ],
      launchArgs: ['--force-renderer-accessibility'],
    },
    selectors: {
      sidebarSeparator: 'Resize sidebar',
      expandSidebar: '显示/隐藏侧边栏',
      collapseSidebar: '显示/隐藏侧边栏',
      navItems: ['新建对话', '自动化', '插件'],
      envTabs: [],
      inputBoxHints: ['消息输入框', '随时提问', 'Message input', 'Ask anything'],
      sendButtons: ['发送消息', '停止', 'Send message', 'Send', 'Stop'],
      attachButton: '添加上下文',
      modelButtonHints: ['选择模型，当前：', '选择模型', 'Select model', 'Gemini', 'Claude', 'Orchestrator'],
      permissionButtonHints: ['智能体权限预设', 'Agent permission'],
      terminalButton: '',
      workspaceButton: '显示/隐藏概览面板',
    },
    rules: {
      defaultSidebarWidth: 325,
      taskItemControlTypes: ['Hyperlink'],
      userTurnStartMarkers: ['您说', 'You said'],
      assistantTurnStartMarkers: ['智能体正在工作', 'Agent is working'],
      assistantTurnEndButtons: ['答得好', 'Good response'],
      thinkingIndicators: ['智能体正在工作', 'Agent is working', '停止', 'Stop'],
      approvalButtonKeywords: ['允许', '批准', '同意', '继续', '执行', 'Proceed', 'Allow', 'Accept', 'Run', '拒绝', '取消', 'Reject', 'Deny'],
    },
    workspaceId: primaryWsId,
    uploadFolder: '.bridgedeck-inbox/antigravity',
    builtIn: true,
    updatedAt: new Date().toISOString(),
  };
}

export function createBuiltinMuseScript(primaryWsId: string): AppAdapterScript {
  return {
    id: 'script-muse',
    name: 'Muse 暮色',
    version: '1.1.0',
    author: 'BridgeDeck Official',
    description:
      '基于 Windows UI Automation 的 Muse (暮色) 聊天与电脑控制适配脚本：支持聊天与手机/电脑文件直传、思考等待状态，手机端可直接通过可视按键开关「在此电脑上操控计算机」并切换「每次询问 / 始终允许 / 始终拒绝」；关闭或每次询问时自动保留电脑端批准卡片按键供一键确认。',
    category: 'both',
    driver: 'muse_uia_v1',
    app: {
      processNames: ['Muse.Root', 'Muse'],
      windowTitleMatch: 'Muse',
      uiaWindowMatch: 'Hatch',
      appUserModelId: 'Facebook.Muse_8xx8rvfyw5nnt!App',
      launchExeCandidates: ['%USERPROFILE%\\Desktop\\Muse.lnk'],
    },
    selectors: {
      sidebarSeparator: '',
      expandSidebar: '',
      collapseSidebar: '',
      navItems: [],
      envTabs: [],
      inputBoxHints: ['消息', 'Message', 'Type a message'],
      sendButtons: ['发送', 'Send', '停止', 'Stop'],
      attachButton: '附加文件',
      modelButtonHints: [],
      permissionButtonHints: [],
      terminalButton: '',
      workspaceButton: '',
    },
    rules: {
      defaultSidebarWidth: 100,
      userTurnStartMarkers: ['你：', '你:', 'You:'],
      userTurnEndButtons: ['复制回复', 'Copy reply'],
      assistantTurnEndButtons: ['留下心情', 'Add reaction', 'React'],
      thinkingIndicators: ['正在输入', '思考', '处理', 'Typing', 'Thinking', '停止', 'Stop'],
      approvalButtonKeywords: ['允许', '批准', '同意', '确认', '拒绝', '取消', 'Allow', 'Approve', 'Deny', 'Reject'],
    },
    workspaceId: primaryWsId,
    uploadFolder: '.bridgedeck-inbox/muse',
    builtIn: true,
    updatedAt: new Date().toISOString(),
  };
}

export class AppScriptRunner {
  private readonly helperExePath: string;
  private readonly helperCsPath: string;
  private compiled = false;

  constructor(private readonly dataDir: string) {
    const hash = crypto.createHash('sha256').update(UIA_HELPER_CS).digest('hex').slice(0, 8);
    this.helperCsPath = path.join(this.dataDir, `BridgeUiaHelper_${hash}.cs`);
    this.helperExePath = path.join(this.dataDir, `BridgeUiaHelper_${hash}.exe`);
  }

  private async ensureCompiled(): Promise<string> {
    if (process.platform !== 'win32') {
      throw new Error('Windows UI Automation 脚本引擎仅支持 Windows 电脑');
    }
    if (this.compiled && fs.existsSync(this.helperExePath)) {
      return this.helperExePath;
    }

    const expectedCs = '\uFEFF' + UIA_HELPER_CS;
    const needRebuild =
      !fs.existsSync(this.helperExePath) ||
      !fs.existsSync(this.helperCsPath) ||
      fs.readFileSync(this.helperCsPath, 'utf8') !== expectedCs;

    if (needRebuild) {
      fs.writeFileSync(this.helperCsPath, expectedCs, 'utf8');
      const fwDir = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
      const csc = path.join(fwDir, 'csc.exe');
      if (!fs.existsSync(csc)) {
        throw new Error('未找到系统自带 .NET 编译器 csc.exe');
      }
      await execFileAsync(
        csc,
        [
          '/nologo',
          '/target:exe',
          '/optimize+',
          `/out:${this.helperExePath}`,
          `/r:${path.join(fwDir, 'System.Windows.Forms.dll')}`,
          `/r:${path.join(fwDir, 'System.Drawing.dll')}`,
          `/r:${path.join(fwDir, 'System.Web.Extensions.dll')}`,
          `/r:${path.join(fwDir, 'WPF\\WindowsBase.dll')}`,
          `/r:${path.join(fwDir, 'WPF\\UIAutomationClient.dll')}`,
          `/r:${path.join(fwDir, 'WPF\\UIAutomationTypes.dll')}`,
          this.helperCsPath,
        ],
        { timeout: 25000, windowsHide: true },
      );
    }
    this.compiled = true;
    return this.helperExePath;
  }

  private async execHelper(args: string[]): Promise<RawUiaDump & { options?: string[] }> {
    const exe = await this.ensureCompiled();
    const { stdout } = await execFileAsync(exe, args, {
      timeout: 20000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    const text = stdout.trim();
    const lastBrace = text.indexOf('{');
    if (lastBrace < 0) {
      return { ok: false, running: false, error: text || '无返回数据' };
    }
    return JSON.parse(text.slice(lastBrace)) as RawUiaDump & { options?: string[] };
  }

  private b64(val: string): string {
    return Buffer.from(val || '', 'utf8').toString('base64');
  }

  private expandEnvPath(p: string): string {
    return p.replace(/%([^%]+)%/g, (_, key) => process.env[key] || '');
  }

  private matchArgs(script: AppAdapterScript): string[] {
    const args = ['--match-b64', this.b64(script.app.windowTitleMatch)];
    if (script.app.uiaWindowMatch) {
      args.push('--uia-match-b64', this.b64(script.app.uiaWindowMatch));
    }
    return args;
  }

  private async discoverInstalledExe(script: AppAdapterScript): Promise<string | null> {
    if (process.platform !== 'win32') return null;
    const needles = Array.from(
      new Set([script.app.windowTitleMatch, ...(script.app.processNames || [])].map((s) => s.trim().toLowerCase()).filter(Boolean)),
    );
    if (needles.length === 0) return null;

    // 1. Fast recursive scan of Start Menu .lnk shortcuts (%APPDATA% & %PROGRAMDATA%)
    const menuRoots = [
      path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(os.homedir(), 'Desktop'),
    ];
    const scanLinks = (dir: string, depth = 0): string | null => {
      if (depth > 3 || !dir || !fs.existsSync(dir)) return null;
      try {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            const found = scanLinks(full, depth + 1);
            if (found) return found;
          } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.lnk')) {
            const base = ent.name.slice(0, -4).toLowerCase();
            if (! base.includes('uninstall') && !base.includes('卸载') && needles.some((n) => base.includes(n))) {
              return full;
            }
          }
        }
      } catch {
        // ignore permission errors
      }
      return null;
    };
    for (const r of menuRoots) {
      const lnk = scanLinks(r, 0);
      if (lnk) return lnk;
    }

    // 2. Fallback: query Windows Uninstall Registry keys for custom install drives (D:\, E:\, etc.)
    try {
      const needleFilter = needles.map((n) => n.replace(/'/g, "''")).join('|');
      const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$paths = @(
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$items = Get-ItemProperty $paths -EA SilentlyContinue | Where-Object { $_.DisplayName -match '${needleFilter}' }
foreach ($it in $items) {
  if ($it.DisplayIcon) {
    $ico = ($it.DisplayIcon -split ',')[0].Trim('"')
    if ($ico.EndsWith('.exe') -and (Test-Path $ico)) { Write-Output $ico; exit 0 }
  }
  if ($it.InstallLocation -and (Test-Path $it.InstallLocation)) {
    $exe = Get-ChildItem -Path $it.InstallLocation -Filter '*.exe' -EA SilentlyContinue | Where-Object { $_.Name -notmatch 'unins|update|crash' } | Select-Object -First 1
    if ($exe) { Write-Output $exe.FullName; exit 0 }
  }
}
`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        timeout: 6000,
        windowsHide: true,
      });
      const hit = stdout.trim().split(/\r?\n/)[0]?.trim();
      if (hit && fs.existsSync(hit)) return hit;
    } catch {
      // ignore
    }
    return null;
  }

  async ensureAppRunning(script: AppAdapterScript): Promise<{ launched: boolean; running: boolean; exePath?: string }> {
    const probe = await this.execHelper(['dump', ...this.matchArgs(script), '--maximize', '0']);
    if (probe.running) {
      return { launched: false, running: true };
    }
    if (script.app.appUserModelId) {
      try {
        await execFileAsync(
          'cmd.exe',
          ['/c', 'start', '', `shell:AppsFolder\\${script.app.appUserModelId}`],
          { timeout: 8000, windowsHide: true },
        );
      } catch {
        // Fallback via PowerShell Start-Process
        try {
          await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-Command', `Start-Process explorer.exe "shell:AppsFolder\\${script.app.appUserModelId}"`],
            { timeout: 8000, windowsHide: true },
          );
        } catch {
          // ignore
        }
      }
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const check = await this.execHelper(['dump', ...this.matchArgs(script), '--maximize', '0']);
        if (check.running) return { launched: true, running: true, exePath: script.app.appUserModelId };
      }
      return { launched: true, running: false, exePath: script.app.appUserModelId };
    }

    const candidates = (script.app.launchExeCandidates || []).map((c) => this.expandEnvPath(c)).filter(Boolean);
    let targetPath = candidates.find((p) => fs.existsSync(p)) || null;
    if (!targetPath) {
      targetPath = await this.discoverInstalledExe(script);
    }

    if (targetPath && fs.existsSync(targetPath)) {
      if (targetPath.toLowerCase().endsWith('.lnk')) {
        await execFileAsync('cmd.exe', ['/c', 'start', '', targetPath], { timeout: 6000, windowsHide: true }).catch(() => {});
      } else {
        const child = spawn(targetPath, script.app.launchArgs || ['--force-renderer-accessibility'], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      }
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const check = await this.execHelper(['dump', ...this.matchArgs(script), '--maximize', '0']);
        if (check.running) return { launched: true, running: true, exePath: targetPath };
      }
      return { launched: true, running: false, exePath: targetPath };
    }
    return { launched: false, running: false };
  }

  async getSnapshot(script: AppAdapterScript, ensureSidebar = false): Promise<AppScriptSnapshot> {
    let raw = await this.execHelper(['dump', ...this.matchArgs(script), '--maximize', '0']);
    if (!raw.running) {
      await this.ensureAppRunning(script);
      raw = await this.execHelper(['dump', ...this.matchArgs(script), '--maximize', '0']);
    }
    if (ensureSidebar && script.driver === 'minimax_uia_v1' && raw.running && raw.nodes && script.selectors.expandSidebar) {
      const hasExpand = raw.nodes.some((n) => n.ct === 'Button' && n.nm.includes(script.selectors.expandSidebar));
      if (hasExpand) {
        raw = await this.execHelper([
          'click',
          ...this.matchArgs(script),
          '--name-b64',
          this.b64(script.selectors.expandSidebar),
          '--exact',
          '0',
          '--wait',
          '400',
        ]);
      }
    }
    return this.parseSnapshot(script, raw);
  }

  async clickControl(
    script: AppAdapterScript,
    params: {
      name: string;
      exact?: boolean;
      region?: string;
      occ?: number;
      ct?: string;
      waitMs?: number;
      maxH?: number;
      forceClick?: boolean;
    },
  ): Promise<AppScriptSnapshot> {
    // If clicking a sidebar item on MiniMax while sidebar is collapsed, auto-expand first!
    if (params.region === 'sidebar' && script.driver === 'minimax_uia_v1' && script.selectors.expandSidebar) {
      const pre = await this.execHelper(['dump', ...this.matchArgs(script), '--maximize', '0']);
      const collapsed = pre.nodes?.some((n) => n.ct === 'Button' && n.nm.includes(script.selectors.expandSidebar));
      if (collapsed) {
        await this.execHelper([
          'click',
          ...this.matchArgs(script),
          '--name-b64',
          this.b64(script.selectors.expandSidebar),
          '--wait',
          '350',
        ]);
      }
    }

    const raw = await this.execHelper([
      'click',
      ...this.matchArgs(script),
      '--name-b64',
      this.b64(params.name),
      '--exact',
      params.exact ? '1' : '0',
      '--region',
      params.region || '',
      '--occ',
      String(params.occ || 0),
      '--ct',
      params.ct || '',
      '--max-h',
      String(params.maxH || 0),
      '--force-click',
      params.forceClick ? '1' : '0',
      '--wait',
      String(params.waitMs ?? 550),
    ]);
    return this.parseSnapshot(script, raw);
  }

  async sendMessage(script: AppAdapterScript, text: string, fileAbsPaths: string | string[] = []): Promise<AppScriptSnapshot> {
    const list = Array.isArray(fileAbsPaths) ? fileAbsPaths.filter(Boolean) : fileAbsPaths ? [fileAbsPaths] : [];
    const raw = await this.execHelper([
      'send',
      ...this.matchArgs(script),
      '--hints-b64',
      this.b64((script.selectors.inputBoxHints || []).join('|')),
      '--send-b64',
      this.b64((script.selectors.sendButtons || []).join('|')),
      '--text-b64',
      this.b64(text),
      '--files-b64',
      this.b64(list.join('\n')),
    ]);
    return this.parseSnapshot(script, raw);
  }

  async getModelConfig(script: AppAdapterScript): Promise<AppScriptModelConfig> {
    if (script.driver === 'generic_uia_v1') {
      const snap = await this.getSnapshot(script, false);
      const trigger = snap.chat.composer.modelButtonName || script.selectors.modelButtonHints?.[0] || '';
      const opts = trigger ? await this.getPopupOptions(script, trigger).catch(() => []) : [];
      const curModel = snap.chat.composer.modelLabel || opts[0] || '默认模型';
      const models = opts.length > 0 ? opts : [curModel];
      return {
        currentModel: curModel,
        currentEffort: snap.chat.composer.effortLabel || '',
        models,
        modelOptions: models.map((m) => ({
          name: m,
          clickName: m,
          selected: m.toLowerCase() === curModel.toLowerCase(),
        })),
        efforts: [],
      };
    }
    if (script.driver === 'antigravity_uia_v1') {
      const res = await this.execHelper(['agy-model-info', ...this.matchArgs(script)]);
      const curModel = res.currentModel || 'Gemini Neon';
      const curEffort = res.currentEffort || '中';
      const rawOpts = res.modelOptions && res.modelOptions.length > 0 ? res.modelOptions : undefined;
      const models = res.models && res.models.length > 0 ? res.models : [curModel];
      const activeOpt = rawOpts?.find((o) => o.selected) || rawOpts?.[0];
      const activeEfforts =
        activeOpt?.efforts && activeOpt.efforts.length > 0
          ? activeOpt.efforts.map((e) => ({ id: e, label: e }))
          : [
              { id: '低', label: '低' },
              { id: '中', label: '中' },
              { id: '高', label: '高' },
              { id: '极高', label: '极高' },
            ];
      return {
        currentModel: curModel,
        currentEffort: curEffort,
        models,
        modelOptions:
          rawOpts ||
          models.map((m) => ({
            name: m,
            clickName: m,
            selected: m.toLowerCase() === curModel.toLowerCase(),
            efforts: ['低', '中', '高', '极高'],
            currentEffort: curEffort,
          })),
        efforts: activeEfforts,
      };
    }

    const res = await this.execHelper(['model-info', ...this.matchArgs(script)]);
    const curModel = res.currentModel || 'M3.1-Flash';
    const rawOpts = res.modelOptions && res.modelOptions.length > 0 ? res.modelOptions : undefined;
    const models = res.models && res.models.length > 0 ? res.models : [curModel];
    return {
      currentModel: curModel,
      currentEffort: (res.currentEffort || 'default').toLowerCase(),
      models,
      modelOptions:
        rawOpts ||
        models.map((m) => ({
          name: m,
          clickName: m,
          selected: m.toLowerCase() === curModel.toLowerCase(),
        })),
      efforts: [
        { id: 'default', label: '默认' },
        { id: 'low', label: '低 (Low)' },
        { id: 'medium', label: '中 (Medium)' },
        { id: 'high', label: '高 (High)' },
        { id: 'xhigh', label: '超高 (Xhigh)' },
        { id: 'max', label: '极限 (Max)' },
      ],
    };
  }

  async setModelConfig(script: AppAdapterScript, params: { model?: string; effort?: string }): Promise<AppScriptSnapshot> {
    if (script.driver === 'generic_uia_v1') {
      const snap = await this.getSnapshot(script, false);
      const trigger = snap.chat.composer.modelButtonName || script.selectors.modelButtonHints?.[0] || '';
      if (trigger && params.model) {
        return this.selectPopupOption(script, trigger, params.model);
      }
      return snap;
    }
    if (script.driver === 'antigravity_uia_v1') {
      const raw = await this.execHelper([
        'agy-model-set',
        ...this.matchArgs(script),
        '--model-b64',
        this.b64(params.model || ''),
        '--effort-b64',
        this.b64(params.effort || ''),
      ]);
      return this.parseSnapshot(script, raw);
    }

    const raw = await this.execHelper([
      'model-set',
      ...this.matchArgs(script),
      '--model-b64',
      this.b64(params.model || ''),
      '--effort-b64',
      this.b64(params.effort || ''),
    ]);
    return this.parseSnapshot(script, raw);
  }

  async getPopupOptions(script: AppAdapterScript, triggerName: string): Promise<string[]> {
    if (script.driver === 'antigravity_uia_v1' && triggerName.includes('权限预设')) {
      const res = await this.execHelper(['agy-perm-info', ...this.matchArgs(script)]);
      if (!res.ok && res.error) {
        throw new Error(res.error);
      }
      return res.options || [];
    }
    const res = await this.execHelper([
      'popup-options',
      ...this.matchArgs(script),
      '--trigger-b64',
      this.b64(triggerName),
    ]);
    return res.options || [];
  }

  async selectPopupOption(script: AppAdapterScript, triggerName: string, optionName: string): Promise<AppScriptSnapshot> {
    if (script.driver === 'antigravity_uia_v1' && triggerName.includes('权限预设')) {
      const raw = await this.execHelper([
        'agy-perm-set',
        ...this.matchArgs(script),
        '--option-b64',
        this.b64(optionName),
      ]);
      if (!raw.ok && raw.error) {
        throw new Error(raw.error);
      }
      return this.parseSnapshot(script, raw);
    }
    const raw = await this.execHelper([
      'popup-select',
      ...this.matchArgs(script),
      '--trigger-b64',
      this.b64(triggerName),
      '--option-b64',
      this.b64(optionName),
    ]);
    return this.parseSnapshot(script, raw);
  }

  async scrollMain(script: AppAdapterScript, delta: number): Promise<AppScriptSnapshot> {
    const raw = await this.execHelper([
      'scroll',
      ...this.matchArgs(script),
      '--delta',
      String(Math.round(delta)),
    ]);
    return this.parseSnapshot(script, raw);
  }

  private scanningDialogs = false;

  async scanSystemDialogs(): Promise<SystemDialogInfo[]> {
    if (process.platform !== 'win32') return [];
    if (this.scanningDialogs) return [];
    this.scanningDialogs = true;
    try {
      const res = await this.execHelper(['scan-dialogs']);
      return Array.isArray(res.dialogs) ? res.dialogs : [];
    } catch {
      return [];
    } finally {
      this.scanningDialogs = false;
    }
  }

  async clickSystemDialog(hwnd: string, buttonName: string): Promise<{ ok: boolean; error?: string; dialogs: SystemDialogInfo[] }> {
    if (process.platform !== 'win32') {
      return { ok: false, error: '仅支持 Windows', dialogs: [] };
    }
    const res = await this.execHelper([
      'click-dialog',
      '--hwnd',
      String(hwnd || '0'),
      '--name-b64',
      this.b64(buttonName),
    ]);
    return {
      ok: Boolean(res.ok),
      error: res.error || undefined,
      dialogs: Array.isArray(res.dialogs) ? res.dialogs : [],
    };
  }

  async getMuseSettings(script: AppAdapterScript): Promise<MuseComputerUseSettings> {
    let raw = await this.execHelper(['muse-settings-get', ...this.matchArgs(script)]);
    if (!raw.running) {
      await this.ensureAppRunning(script);
      raw = await this.execHelper(['muse-settings-get', ...this.matchArgs(script)]);
    }
    return {
      enabled: Boolean(raw.enabled),
      permissionMode: raw.permissionMode || '每次询问',
      options: raw.options && raw.options.length > 0 ? raw.options : ['每次询问', '始终允许', '始终拒绝'],
    };
  }

  async setMuseSettings(
    script: AppAdapterScript,
    params: { enabled?: boolean; permissionMode?: string },
  ): Promise<{ settings: MuseComputerUseSettings; snapshot: AppScriptSnapshot }> {
    const args = ['muse-settings-set', ...this.matchArgs(script)];
    if (typeof params.enabled === 'boolean') {
      args.push('--enabled', params.enabled ? '1' : '0');
    }
    if (params.permissionMode) {
      args.push('--mode-b64', this.b64(params.permissionMode));
    }
    const raw = await this.execHelper(args);
    return {
      settings: {
        enabled: Boolean(raw.enabled),
        permissionMode: raw.permissionMode || '每次询问',
        options: raw.options && raw.options.length > 0 ? raw.options : ['每次询问', '始终允许', '始终拒绝'],
      },
      snapshot: this.parseSnapshot(script, raw),
    };
  }

  /**
   * Fast raw window operations for CLI / MCP / Predefined TaskFlow Engine (works on ANY Windows app).
   */
  async focusWindow(windowMatch: string, maximize = false): Promise<{ ok: boolean; running: boolean; title?: string }> {
    const res = await this.execHelper([
      'focus',
      '--match-b64',
      this.b64(windowMatch),
      '--front',
      '1',
      '--maximize',
      maximize ? '1' : '0',
    ]);
    return { ok: Boolean(res.ok), running: Boolean(res.running), title: res.title };
  }

  async dumpRawWindowNodes(windowMatch: string, uiaWindowMatch?: string): Promise<RawUiaDump> {
    const args = ['dump', '--match-b64', this.b64(windowMatch), '--maximize', '0'];
    if (uiaWindowMatch) args.push('--uia-match-b64', this.b64(uiaWindowMatch));
    return this.execHelper(args);
  }

  async clickRawWindowControl(
    windowMatch: string,
    params: {
      name: string;
      uiaWindowMatch?: string;
      exact?: boolean;
      region?: string;
      occ?: number;
      ct?: string;
      waitMs?: number;
      forceClick?: boolean;
    },
  ): Promise<{ ok: boolean; running: boolean; error?: string; title?: string; nodeCount: number }> {
    const args = [
      'click',
      '--match-b64',
      this.b64(windowMatch),
      '--name-b64',
      this.b64(params.name),
      '--exact',
      params.exact ? '1' : '0',
      '--region',
      params.region || '',
      '--occ',
      String(params.occ || 0),
      '--ct',
      params.ct || '',
      '--force-click',
      params.forceClick ? '1' : '0',
      '--wait',
      String(params.waitMs ?? 250),
    ];
    if (params.uiaWindowMatch) args.push('--uia-match-b64', this.b64(params.uiaWindowMatch));
    const raw = await this.execHelper(args);
    return {
      ok: Boolean(raw.ok),
      running: Boolean(raw.running),
      error: raw.error,
      title: raw.title,
      nodeCount: raw.nodes?.length || 0,
    };
  }

  async sendRawWindowInput(
    windowMatch: string,
    params: {
      text?: string;
      files?: string[];
      inputHints?: string[];
      sendButtons?: string[];
      uiaWindowMatch?: string;
    },
  ): Promise<{ ok: boolean; running: boolean; title?: string }> {
    const args = [
      'send',
      '--match-b64',
      this.b64(windowMatch),
      '--hints-b64',
      this.b64((params.inputHints || []).join('|')),
      '--send-b64',
      this.b64((params.sendButtons || []).join('|')),
      '--text-b64',
      this.b64(params.text || ''),
      '--files-b64',
      this.b64((params.files || []).filter(Boolean).join('\n')),
    ];
    if (params.uiaWindowMatch) args.push('--uia-match-b64', this.b64(params.uiaWindowMatch));
    const raw = await this.execHelper(args);
    return { ok: Boolean(raw.ok), running: Boolean(raw.running), title: raw.title };
  }

  /**
   * Sends a message to an adapted app and optionally waits until `isThinking` becomes false,
   * returning the latest assistant reply text + structured snapshot.
   */
  async sendAndWaitForReply(
    script: AppAdapterScript,
    text: string,
    fileAbsPaths: string[] = [],
    options: { waitForCompletion?: boolean; timeoutMs?: number } = {},
  ): Promise<{ snapshot: AppScriptSnapshot; assistantReply: string; completed: boolean }> {
    await this.ensureAppRunning(script);
    let snap = await this.sendMessage(script, text, fileAbsPaths);
    if (!options.waitForCompletion) {
      const lastAsst = [...(snap.chat.messages || [])].reverse().find((m) => m.role === 'assistant');
      const reply = lastAsst
        ? lastAsst.blocks.map((b) => ('text' in b ? b.text : b.kind === 'list' ? b.items.join('\n') : '')).filter(Boolean).join('\n')
        : '';
      return { snapshot: snap, assistantReply: reply, completed: !snap.chat.isThinking };
    }

    const deadline = Date.now() + Math.max(3000, options.timeoutMs ?? 60000);
    // Brief initial grace period so target app enters thinking state
    await new Promise((r) => setTimeout(r, 900));
    let idleStreak = 0;
    while (Date.now() < deadline) {
      snap = await this.getSnapshot(script, false);
      if (snap.chat.activePrompt) {
        // Paused on approval or VIP prompt — return immediately so caller Agent can handle!
        break;
      }
      if (!snap.chat.isThinking) {
        idleStreak++;
        if (idleStreak >= 2) break;
      } else {
        idleStreak = 0;
      }
      await new Promise((r) => setTimeout(r, 850));
    }

    const lastAsst = [...(snap.chat.messages || [])].reverse().find((m) => m.role === 'assistant');
    const assistantReply = lastAsst
      ? lastAsst.blocks
          .map((b) => ('text' in b ? b.text : b.kind === 'list' ? b.items.join('\n') : ''))
          .filter(Boolean)
          .join('\n')
      : '';
    return {
      snapshot: snap,
      assistantReply,
      completed: !snap.chat.isThinking && !snap.chat.activePrompt,
    };
  }

  /**
   * Privacy-sanitized UIA tree inspector for AI Agent self-adaptation:
   * Preserves all UI control types, coordinates, and button/menu labels intact,
   * while redacting user profile paths, IPs, emails, and long private chat text (>48 chars).
   */
  async inspectWindowUia(windowMatch: string): Promise<UiaInspectBundle> {
    const raw = await this.execHelper(['dump', '--match-b64', this.b64(windowMatch), '--maximize', '0']);
    if (!raw.running) {
      throw new Error(`未检测到匹配「${windowMatch}」的运行窗口，请先在电脑上打开该软件。`);
    }
    const sanitizeLabel = (ct: string, text: string): string => {
      let s = (text || '')
        .replace(/[A-Za-z]:\\Users\\[^\\/\s"']+/gi, '%USERPROFILE%')
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<IP>')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<EMAIL>')
        .trim();
      if ((ct === 'Text' || ct === 'ListItem' || ct === 'DataItem' || ct === 'Edit') && s.length > 48) {
        s = `${s.slice(0, 10)}… <长文本已脱敏 ${s.length}字>`;
      }
      return s;
    };
    const nodes = (raw.nodes || []).map((n) => ({
      ct: n.ct,
      nm: sanitizeLabel(n.ct, n.nm),
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
      ...(n.sel ? { sel: true } : {}),
    }));
    return {
      capturedAt: new Date().toISOString(),
      windowMatch,
      windowTitle: sanitizeLabel('Window', raw.title || windowMatch),
      winW: raw.winW || 1920,
      winH: raw.winH || 1080,
      nodeCount: nodes.length,
      nodes,
    };
  }

  /**
   * Deterministic offline test hook for cross-PC CI / locale / custom-theme verification.
   */
  public parseRawNodesForTest(
    script: AppAdapterScript,
    raw: { running: boolean; title?: string; winW?: number; winH?: number; nodes: RawUiaNode[] },
  ): AppScriptSnapshot {
    return this.parseSnapshot(script, { ok: true, ...raw });
  }

  // ==================== MINIMAX CODE SEMANTIC SNAPSHOT PARSER ====================
  private parseSnapshot(script: AppAdapterScript, raw: RawUiaDump): AppScriptSnapshot {
    const now = new Date().toISOString();
    const empty: AppScriptSnapshot = {
      scriptId: script.id,
      appName: script.name,
      appRunning: Boolean(raw.running),
      windowTitle: raw.title || script.name,
      pageType: 'unknown',
      pageTitle: script.name,
      capturedAt: now,
      sidebar: {
        expanded: false,
        envMode: '本地',
        navItems: script.selectors.navItems.map((l) => ({ label: l, active: false })),
        projects: [],
        recentTasks: [],
      },
      chat: {
        messages: [],
        progressSteps: [],
        suggestions: [],
        categories: [],
        templates: [],
        composer: {
          placeholder: '问任何问题…',
          modelLabel: '',
          modelButtonName: '',
          permissionLabel: '',
          permissionButtonName: '',
          contextUsage: '',
          statsText: '',
          primaryAction: 'send',
          primaryButtonName: '发送消息',
          hasTerminal: false,
          hasWorkspace: false,
          hasFolderPicker: false,
        },
      },
    };

    if (!raw.running || !raw.nodes || raw.nodes.length === 0) {
      return empty;
    }

    if (script.driver === 'antigravity_uia_v1') {
      return this.parseAntigravitySnapshot(script, raw, empty);
    }
    if (script.driver === 'muse_uia_v1') {
      return this.parseMuseSnapshot(script, raw, empty);
    }
    if (script.driver === 'generic_uia_v1') {
      return this.parseGenericSnapshot(script, raw, empty);
    }

    const winW = raw.winW || 1920;
    const winH = raw.winH || 1080;
    const nodes = raw.nodes;

    // Detect MiniMax VIP / Membership upgrade modal overlay ('选择套餐')!
    const hasVipOverlay =
      nodes.some((n) => n.ct === 'Window' && n.nm.includes('选择套餐')) ||
      (nodes.some((n) => n.ct === 'Text' && n.nm === '选择套餐') &&
        nodes.some((n) => n.ct === 'Button' && n.nm === '购买积分'));
    const vipPrompt: AppScriptModalPrompt | null = hasVipOverlay
      ? {
          kind: 'vip_required',
          title: '该模型需要开通 MiniMax 会员',
          detail: '电脑端已弹出会员升级提示窗口（当前账号未开通会员，暂无法使用该模型）。点下方按钮即可关闭电脑上的提示窗口。',
          actions: [{ label: '关闭弹窗', clickName: '__CLOSE_MINIMAX_VIP__', primary: true, closeModal: true }],
        }
      : null;

    // 1. Detect sidebar boundary dynamically from 'Resize sidebar' separator!
    const sep = nodes.find((n) => n.ct === 'Separator' && n.nm.includes(script.selectors.sidebarSeparator));
    const sidebarRight = sep ? sep.x : 300;
    const hasCollapseBtn = nodes.some((n) => n.ct === 'Button' && n.nm.includes(script.selectors.collapseSidebar));
    const sidebarNodes = nodes.filter((n) => n.x < sidebarRight && n.y >= 40);
    const mainNodes = nodes.filter((n) => n.x >= sidebarRight && n.y >= -20000);

    // Parse Sidebar
    const expanded = hasCollapseBtn || Boolean(sep);
    const localRadio = sidebarNodes.find((n) => n.ct === 'RadioButton' && n.nm === '本地');
    const cloudRadio = sidebarNodes.find((n) => n.ct === 'RadioButton' && n.nm === '云端');
    const envMode: '本地' | '云端' = cloudRadio?.sel ? '云端' : localRadio?.sel ? '本地' : '本地';

    const projHeader = sidebarNodes.find((n) => n.ct === 'Button' && n.nm === '项目');
    const recentHeader = sidebarNodes.find((n) => n.ct === 'Button' && n.nm === '最近任务');
    const checkinGrp = sidebarNodes.find((n) => (n.ct === 'Group' || n.ct === 'Text') && n.nm.includes('每日签到'));
    const projY = projHeader ? projHeader.y : 450;
    const recentY = recentHeader ? recentHeader.y : 540;
    const recentBottomLimit = checkinGrp ? Math.min(winH - 90, checkinGrp.y - 6) : winH - 90;

    const projects: AppScriptSnapshot['sidebar']['projects'] = [];
    const seenProj = new Set<string>();
    const recentTasks: AppScriptSnapshot['sidebar']['recentTasks'] = [];
    const seenTasks = new Set<string>();

    const ignoreSideBtns = new Set([
      '项目', '最近任务', '筛选与分组', '新建项目', '新建无项目任务', '更改项目图标', '项目操作', '在该项目中新建任务',
      '置顶', '归档', '新建任务', '新建云端任务', '更新', '收起侧边栏', '展开侧边栏', '搜索',
      '关闭签到', '关于签到积分',
      ...script.selectors.navItems,
    ]);

    for (const n of sidebarNodes) {
      if (n.ct !== 'Button' || !n.nm || ignoreSideBtns.has(n.nm)) continue;
      if (n.nm.startsWith('签到') || n.nm.startsWith('用量:') || n.nm.startsWith('站内信')) continue;
      // CRITICAL: Ignore tall multi-row wrapper containers (h > 52) like "任务A 任务B" (h=77)!
      if (n.h < 22 || n.h > 52) continue;
      if (n.y > projY + 12 && n.y < recentY - 6 && n.w > 120) {
        const clean = n.nm.trim();
        const commaIdx = clean.indexOf(', ');
        const name = commaIdx > 0 ? clean.slice(0, commaIdx) : clean;
        const pPath = commaIdx > 0 ? clean.slice(commaIdx + 2) : undefined;
        if (!seenProj.has(name)) {
          seenProj.add(name);
          projects.push({ name, path: pPath, clickName: clean });
        }
      } else if (n.y > recentY + 12 && n.y < recentBottomLimit && n.w > 120) {
        const clean = n.nm.replace(/\s+(置顶|归档)(\s+(置顶|归档))*$/, '').trim();
        if (clean && !seenTasks.has(clean)) {
          seenTasks.add(clean);
          recentTasks.push({ title: clean, clickName: clean, active: false });
        }
      }
    }

    const creditsNode = sidebarNodes.find((n) => n.nm.startsWith('用量'));
    const unreadNode = sidebarNodes.find((n) => n.nm.startsWith('站内信'));
    const userNode = sidebarNodes.find((n) => n.ct === 'Text' && n.y > winH - 90 && n.nm.length <= 24);

    // 2. Detect Active Page Type from Main Content!
    const topMain = mainNodes.filter((n) => n.y >= 40 && n.y <= 130);
    const hasTextInTop = (t: string) => topMain.some((n) => n.nm === t);
    const hasAny = (ct: string, sub: string) => mainNodes.some((n) => n.ct === ct && n.nm.includes(sub));

    let pageType: AppScriptSnapshot['pageType'] = 'chat';
    let pageTitle = script.name;

    if (hasAny('TabItem', 'Bunny 工作台') || hasAny('Text', '我是 Bunny')) {
      pageType = 'bunny';
      pageTitle = 'Bunny · AI 管家';
    } else if (hasTextInTop('轻应用')) {
      pageType = 'apps';
      pageTitle = '轻应用';
    } else if (hasTextInTop('插件・技能') || hasAny('RadioButton', '插件')) {
      pageType = 'plugins';
      pageTitle = '插件・技能';
    } else if (hasTextInTop('定时任务')) {
      pageType = 'cron';
      pageTitle = '定时任务';
    } else if (hasTextInTop('资料空间')) {
      pageType = 'space';
      pageTitle = '资料空间';
    } else if (hasTextInTop('网站')) {
      pageType = 'sites';
      pageTitle = '网站';
    } else if (hasTextInTop('远程')) {
      pageType = 'remote';
      pageTitle = '远程';
    } else if (hasAny('Group', '案例展示') || hasAny('Button', '预览案例：')) {
      pageType = 'home';
      pageTitle = '新建任务';
    } else {
      pageType = 'chat';
      const titleBtn = topMain.find((n) => n.ct === 'Button' && n.x < sidebarRight + 220 && n.nm && n.nm !== '会话操作');
      pageTitle = titleBtn?.nm || '对话任务';
      // Mark active task in sidebar
      for (const t of recentTasks) {
        if (t.title === pageTitle || pageTitle.includes(t.title)) t.active = true;
      }
    }

    const navActiveMap: Record<string, string> = {
      home: '新建任务',
      bunny: 'Bunny',
      apps: '轻应用',
      plugins: '插件・技能',
      cron: '定时',
      space: '资料空间',
      sites: '网站',
      remote: '远程',
    };

    const result: AppScriptSnapshot = {
      ...empty,
      pageType,
      pageTitle,
      sidebar: {
        expanded,
        envMode,
        navItems: script.selectors.navItems.map((label) => ({
          label,
          active: navActiveMap[pageType] === label,
        })),
        projects,
        recentTasks,
        userName: userNode?.nm,
        creditsText: creditsNode?.nm,
        unreadText: unreadNode?.nm,
      },
      chat: {
        ...empty.chat,
        activePrompt: vipPrompt,
      },
    };

    // 3. Parse Composer Metadata (shared by home / chat / bunny)
    const composerNodes = mainNodes.filter((n) => n.y > winH * 0.30);
    const inputNode = composerNodes.find(
      (n) => (n.ct === 'Group' || n.ct === 'Edit') && script.selectors.inputBoxHints.some((h) => n.nm.includes(h)),
    );
    const modelBtn = composerNodes.find(
      (n) => n.ct === 'Button' && script.selectors.modelButtonHints.some((h) => n.nm.includes(h)) && !n.nm.startsWith('选择模型:'),
    );
    const permBtn = composerNodes.find(
      (n) => n.ct === 'Button' && script.selectors.permissionButtonHints.some((h) => n.nm.includes(h)),
    );
    const ctxBtn = composerNodes.find((n) => n.ct === 'Button' && n.nm.includes('上下文已使用'));
    const statsGrp = composerNodes.find((n) => n.ct === 'Group' && n.nm.startsWith('会话统计'));
    const stopBtn = composerNodes.find((n) => n.ct === 'Button' && (n.nm.includes('停止') || n.nm === '暂停'));
    const contBtn = composerNodes.find((n) => n.ct === 'Button' && n.nm === '继续执行');
    const sendBtn = composerNodes.find((n) => n.ct === 'Button' && n.nm === '发送消息');

    const rawModelLabel = (modelBtn?.nm || '').replace(/^选择模型\s*·\s*/, '').trim();
    const effortMatch = rawModelLabel.match(/^(.*?)\s*(?:·|\s)\s*(default|low|medium|high|xhigh|max)$/i);
    const parsedModelName = effortMatch ? effortMatch[1].trim() : rawModelLabel;
    const parsedEffort = effortMatch ? effortMatch[2].toLowerCase() : '';

    result.chat.isThinking = Boolean(stopBtn);
    if (stopBtn) {
      result.chat.statusText = 'MiniMax 正在思考与执行中…';
    }
    result.chat.composer = {
      placeholder: inputNode?.nm || '问任何问题…',
      modelLabel: parsedModelName,
      effortLabel: parsedEffort,
      modelButtonName: modelBtn?.nm || '选择模型',
      permissionLabel: permBtn?.nm || '',
      permissionButtonName: permBtn?.nm || '始终授权',
      contextUsage: ctxBtn?.nm || '',
      statsText: (statsGrp?.nm || '').replace(/^会话统计:\s*/, ''),
      primaryAction: stopBtn ? 'stop' : contBtn ? 'continue' : 'send',
      primaryButtonName: stopBtn?.nm || contBtn?.nm || sendBtn?.nm || '发送消息',
      hasTerminal: topMain.some((n) => n.ct === 'Button' && n.nm.includes(script.selectors.terminalButton)),
      hasWorkspace: topMain.some((n) => n.ct === 'Button' && n.nm.includes(script.selectors.workspaceButton)),
      hasFolderPicker: mainNodes.some((n) => n.ct === 'Button' && n.nm.includes('选择文件夹')),
    };

    // 4. Parse Page-Specific Structured Content
    if (pageType === 'home') {
      const greet = mainNodes.find((n) => n.ct === 'Text' && n.y > 220 && n.y < 460 && n.nm.length >= 4 && n.nm.length <= 40);
      result.chat.greeting = greet?.nm || 'MiniMax，让工作更简单';
      const catNames = ['3D 网页', '代码视频', '3D 建模', '游戏', '图片生成', '网站', '视频生成', 'PPT', '研究报告'];
      result.chat.categories = mainNodes.filter((n) => n.ct === 'Button' && catNames.includes(n.nm)).map((n) => n.nm);
      result.chat.templates = mainNodes
        .filter((n) => n.ct === 'Button' && n.nm.startsWith('预览案例：'))
        .slice(0, 12)
        .map((n) => ({
          title: n.nm.replace(/^预览案例：/, ''),
          previewButton: n.nm,
        }));
      return result;
    }

    if (pageType === 'bunny') {
      const bunnyRightX = Math.round(winW * 0.72);
      const bunnyMain = mainNodes.filter((n) => n.x < bunnyRightX && n.y > 100 && n.y < winH - 120);
      const msgs: ScriptChatTurn[] = [];
      const suggestions: string[] = [];
      const textParts: ChatBlockItem[] = [];
      for (const n of bunnyMain) {
        if (n.ct === 'Text' && n.nm.length > 2 && !n.nm.includes('问任何问题') && !n.nm.includes('内容由AI生成')) {
          textParts.push({ kind: 'text', text: n.nm });
        } else if (n.ct === 'Button' && n.w > 180 && n.h >= 36 && n.h <= 65 && n.nm.length > 4) {
          suggestions.push(n.nm);
        }
      }
      if (textParts.length > 0) {
        msgs.push({ id: 'bunny-0', role: 'assistant', blocks: textParts, actions: [] });
      }
      result.chat.messages = msgs;
      result.chat.suggestions = suggestions.slice(0, 8);
      return result;
    }

    if (pageType === 'chat') {
      // Extract right-side Progress steps ("进度")
      const progBtn = mainNodes.find((n) => n.ct === 'Button' && n.nm === '进度' && n.x > winW * 0.72);
      const rightPanelX = progBtn ? progBtn.x - 40 : winW * 0.82;
      if (progBtn) {
        const rightTexts = mainNodes.filter((n) => n.ct === 'Text' && n.x >= rightPanelX && n.y > progBtn.y);
        for (let i = 0; i < rightTexts.length; i++) {
          if (/^\d+$/.test(rightTexts[i].nm) && rightTexts[i + 1]) {
            result.chat.progressSteps.push({ num: rightTexts[i].nm, text: rightTexts[i + 1].nm });
            i++;
          }
        }
      }

      // Extract structured Chat turns from the central column cleanly!
      const composerTopY = inputNode ? inputNode.y - 30 : winH - 160;
      const chatNodes = mainNodes.filter(
        (n) =>
          n.x < rightPanelX &&
          n.y < composerTopY &&
          n.nm !== pageTitle &&
          n.nm !== '会话操作' &&
          !n.nm.startsWith('跳转到第') &&
          !n.nm.startsWith('单击跳转'),
      );

      result.chat.messages = this.parseChatTurns(chatNodes, winW);
      return result;
    }

    // 5. Subpages (apps, plugins, cron, space, sites, remote)
    const subNodes = mainNodes.filter((n) => n.y >= 45);
    const tabs = subNodes
      .filter((n) => n.ct === 'TabItem' || (n.ct === 'RadioButton' && n.y < 140))
      .map((n) => ({ label: n.nm, selected: Boolean(n.sel) }));
    const toolbarButtons = subNodes
      .filter((n) => n.ct === 'Button' && n.y <= 115 && n.nm && n.nm.length <= 12 && !n.nm.includes('关闭'))
      .map((n) => n.nm);
    const searchEdit = subNodes.find((n) => n.ct === 'Edit');
    const categories = subNodes
      .filter((n) => n.ct === 'Button' && n.y >= 240 && n.y <= 340 && n.h >= 30 && n.h <= 48 && n.w < 160 && n.nm.length <= 10)
      .map((n) => n.nm);

    const cards: NonNullable<AppScriptSnapshot['subpage']>['cards'] = [];
    if (pageType === 'plugins') {
      let actionIdx = 0;
      for (let i = 0; i < subNodes.length; i++) {
        const n = subNodes[i];
        if (n.ct === 'Button' && n.nm.endsWith(' 详情')) {
          const title = n.nm.replace(/ 详情$/, '');
          // Look ahead for nearest '使用' or '安装' button
          let actionLabel = '打开';
          for (let j = i + 1; j < Math.min(subNodes.length, i + 6); j++) {
            if (subNodes[j].ct === 'Button' && (subNodes[j].nm === '使用' || subNodes[j].nm === '安装')) {
              actionLabel = subNodes[j].nm;
              break;
            }
          }
          cards.push({ title, actionLabel, clickName: n.nm, actionIndex: actionIdx++ });
        }
      }
    } else if (pageType === 'sites') {
      for (const n of subNodes) {
        if (n.ct === 'Button' && n.nm.includes('使用这个示例')) {
          const title = n.nm.split(',')[0].trim();
          cards.push({ title, subtitle: '网站示例模板', actionLabel: '使用示例', clickName: n.nm });
        }
      }
    } else if (pageType === 'apps') {
      for (const n of subNodes) {
        if (n.ct === 'Button' && n.w > 260 && n.h > 55 && n.nm.length > 4) {
          const parts = n.nm.split(' ');
          cards.push({ title: parts[0], subtitle: parts.slice(1).join(' '), actionLabel: '使用', clickName: n.nm });
        }
      }
    }

    const emptyNode = subNodes.find((n) => n.ct === 'Text' && (n.nm.startsWith('暂无') || n.nm.includes('还没有')));
    const subTitleNode = subNodes.find((n) => n.ct === 'Text' && n.y >= 80 && n.y <= 220 && n.nm !== pageTitle && n.nm.length >= 6);

    result.subpage = {
      title: pageTitle,
      subtitle: subTitleNode?.nm,
      tabs,
      categories,
      toolbarButtons: Array.from(new Set(toolbarButtons)).slice(0, 6),
      searchPlaceholder: searchEdit?.nm,
      cards: cards.slice(0, 24),
      emptyText: emptyNode?.nm,
    };

    return result;
  }

  /**
   * Reconstructs clean, properly ordered, mobile-readable User & Assistant turns
   * directly from MiniMax Code's Accessibility Tree nodes!
   */
  private parseChatTurns(nodes: RawUiaNode[], _winW: number): ScriptChatTurn[] {
    const turns: ScriptChatTurn[] = [];
    let currentBlocks: ChatBlockItem[] = [];
    let currentRole: 'user' | 'assistant' | null = null;
    let currentMeta: { timestamp?: string; duration?: string; speed?: string; actions: string[] } = { actions: [] };

    // Track recently seen ListItem / DataItem text to avoid duplicate child spans
    let lastContainerText = '';
    let pendingTableRows: Array<{ y: number; cells: string[] }> = [];
    let pendingListItems: string[] = [];

    const flushPendingStructures = () => {
      if (pendingListItems.length > 0) {
        currentBlocks.push({ kind: 'list', items: [...pendingListItems] });
        pendingListItems = [];
      }
      if (pendingTableRows.length > 0) {
        currentBlocks.push({ kind: 'table', rows: pendingTableRows.map((r) => r.cells) });
        pendingTableRows = [];
      }
    };

    const commitTurn = (forcedRole?: 'user' | 'assistant') => {
      flushPendingStructures();
      if (currentBlocks.length === 0) return;
      const role = forcedRole || currentRole || 'assistant';
      turns.push({
        id: `turn-${turns.length}`,
        role,
        timestamp: currentMeta.timestamp,
        duration: currentMeta.duration,
        speed: currentMeta.speed,
        blocks: currentBlocks,
        actions: Array.from(new Set(currentMeta.actions)),
      });
      currentBlocks = [];
      currentRole = null;
      currentMeta = { actions: [] };
      lastContainerText = '';
    };

    const isTimeStamp = (s: string) => /^\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}$/.test(s) || /^\d{1,2}:\d{2}$/.test(s);

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const nm = n.nm.trim();
      if (!nm) continue;

      // Turn footer markers
      if (n.ct === 'Button' && nm === '回退') {
        currentMeta.actions.push('回退');
        // Look ahead for 编辑 / 复制 belonging to this user turn footer
        while (i + 1 < nodes.length && nodes[i + 1].ct === 'Button' && ['编辑', '复制'].includes(nodes[i + 1].nm)) {
          currentMeta.actions.push(nodes[i + 1].nm);
          i++;
        }
        commitTurn('user');
        continue;
      }

      if (n.ct === 'Button' && nm === '点赞') {
        currentMeta.actions.push('复制', '点赞', '点踩');
        while (
          i + 1 < nodes.length &&
          ((nodes[i + 1].ct === 'Button' && ['点踩', '复制为新会话'].includes(nodes[i + 1].nm)) ||
            (nodes[i + 1].ct === 'Text' && isTimeStamp(nodes[i + 1].nm)))
        ) {
          const nxt = nodes[i + 1];
          if (nxt.ct === 'Text' && isTimeStamp(nxt.nm)) currentMeta.timestamp = nxt.nm;
          else currentMeta.actions.push(nxt.nm);
          i++;
        }
        commitTurn('assistant');
        continue;
      }

      // Skip standalone '复制' right before '点赞'
      if (n.ct === 'Button' && nm === '复制' && nodes[i + 1]?.nm === '点赞') {
        continue;
      }

      // Assistant turn header metadata
      if (nm.startsWith('共执行 ')) {
        if (currentBlocks.length > 0 && currentRole !== 'assistant') commitTurn('user');
        currentRole = 'assistant';
        currentMeta.duration = nm;
        continue;
      }
      if (nm === '输出速度' || nm === ':') continue;
      if (/\d+\s*token\/s/i.test(nm)) {
        currentMeta.speed = nm;
        continue;
      }
      if (isTimeStamp(nm)) {
        currentMeta.timestamp = nm;
        continue;
      }
      if (nm === '查看全部' || nm === '开启自动换行') continue;

      // Thinking / Tool summary pill buttons
      if (n.ct === 'Button' && (nm.startsWith('思考') || nm.startsWith('调用了'))) {
        flushPendingStructures();
        currentRole = 'assistant';
        currentBlocks.push({ kind: 'thinking', text: nm, buttonName: nm });
        continue;
      }

      // Code block marker ('复制代码' right before code text)
      if (n.ct === 'Button' && nm === '复制代码') {
        flushPendingStructures();
        if (nodes[i + 1]?.ct === 'Text') {
          currentBlocks.push({ kind: 'code', text: nodes[i + 1].nm });
          i++;
        }
        continue;
      }

      // Table DataItem grouped by row Y coordinate
      if (n.ct === 'DataItem') {
        if (pendingListItems.length > 0) {
          currentBlocks.push({ kind: 'list', items: [...pendingListItems] });
          pendingListItems = [];
        }
        lastContainerText = nm;
        const lastRow = pendingTableRows[pendingTableRows.length - 1];
        if (lastRow && Math.abs(lastRow.y - n.y) <= 10) {
          lastRow.cells.push(nm);
        } else {
          pendingTableRows.push({ y: n.y, cells: [nm] });
        }
        continue;
      }

      // Bullet ListItem
      if (n.ct === 'ListItem') {
        if (pendingTableRows.length > 0) {
          currentBlocks.push({ kind: 'table', rows: pendingTableRows.map((r) => r.cells) });
          pendingTableRows = [];
        }
        lastContainerText = nm;
        pendingListItems.push(nm);
        continue;
      }

      // Hyperlink
      if (n.ct === 'Hyperlink') {
        if (lastContainerText && lastContainerText.includes(nm)) continue;
        flushPendingStructures();
        currentBlocks.push({ kind: 'link', text: nm, url: nm.startsWith('http') ? nm : `https://${nm}` });
        continue;
      }

      // Text paragraph (deduplicate child spans inside ListItem / DataItem, merge inline fragments on same line!)
      if (n.ct === 'Text') {
        if (nm === 'text' && nodes[i + 1]?.nm === '开启自动换行') continue;
        if (lastContainerText && nm.length < lastContainerText.length && lastContainerText.includes(nm)) {
          continue;
        }
        flushPendingStructures();
        lastContainerText = '';

        // Detect true heading (single-line tall header, not a 2-line wrapped sentence!)
        if (n.h >= 28 && n.h <= 38 && n.w > 650 && nm.length <= 56 && !/^[，。；：、）]/.test(nm) && !nm.endsWith('。')) {
          currentBlocks.push({ kind: 'heading', text: nm });
          continue;
        }

        // Merge consecutive inline text runs that belong to the same paragraph
        const prev = currentBlocks[currentBlocks.length - 1];
        const prevNode = nodes[i - 1];
        if (prev && prev.kind === 'text' && prevNode && prevNode.ct === 'Text' && Math.abs(n.y - prevNode.y) <= 34 && prev.text.length < 600) {
          const sep = /[A-Za-z0-9]$/.test(prev.text) && /^[A-Za-z0-9]/.test(nm) ? ' ' : '';
          prev.text = `${prev.text}${sep}${nm}`;
        } else {
          currentBlocks.push({ kind: 'text', text: nm });
        }
      }
    }

    if (currentBlocks.length > 0) {
      commitTurn();
    }

    return turns;
  }

  // ==================== ANTIGRAVITY (反重力) SEMANTIC SNAPSHOT PARSER ====================
  private parseAntigravitySnapshot(script: AppAdapterScript, raw: RawUiaDump, empty: AppScriptSnapshot): AppScriptSnapshot {
    const winW = raw.winW || 2560;
    const winH = raw.winH || 1380;
    const nodes = raw.nodes || [];

    const sidebarRight = 325;
    const viewerGrp = nodes.find((n) => n.ct === 'Group' && n.nm.includes('文件查看器') && n.x > 600);
    const rightPaneX = viewerGrp ? viewerGrp.x - 10 : winW;

    const sidebarNodes = nodes.filter((n) => n.x < sidebarRight && n.y >= 40);
    const chatColNodes = nodes.filter((n) => n.x >= sidebarRight && n.x < rightPaneX);

    // Conversations list from sidebar Hyperlinks
    const recentTasks: AppScriptSnapshot['sidebar']['recentTasks'] = [];
    const seenTasks = new Set<string>();
    const titleBtn = chatColNodes.find((n) => n.ct === 'Button' && (n.nm.startsWith('对话：') || n.nm.startsWith('Conversation:')));
    const pageTitle = titleBtn ? titleBtn.nm.replace(/^(?:对话：|Conversation:\s*)/, '').trim() : raw.title || 'Antigravity';

    for (const n of sidebarNodes) {
      if (n.ct !== 'Hyperlink' || !n.nm) continue;
      if (['新建对话', '插件', '自动化', 'New conversation', 'Plugins', 'Automations'].includes(n.nm)) continue;
      if (n.y < 240 || n.w < 150) continue;
      if (!seenTasks.has(n.nm)) {
        seenTasks.add(n.nm);
        recentTasks.push({
          title: n.nm,
          clickName: n.nm,
          active: n.nm === pageTitle || pageTitle.startsWith(n.nm.slice(0, 14)),
        });
      }
    }

    // Composer metadata (supports Chinese & English locales)
    const inputNode = chatColNodes.find(
      (n) => (n.ct === 'ComboBox' || n.ct === 'Edit') && script.selectors.inputBoxHints.some((h) => n.nm.includes(h)),
    );
    const composerTopY = inputNode ? inputNode.y - 25 : winH - 170;

    const modelBtn = chatColNodes.find(
      (n) => n.ct === 'Button' && (n.nm.startsWith('选择模型') || n.nm.startsWith('Select model')),
    );
    const rawModelMatch = modelBtn?.nm.match(/(?:当前：|Current:\s*)(.*?)(?:\.(?=\s|$)|。|$)/);
    const rawModelFull = rawModelMatch ? rawModelMatch[1].trim() : modelBtn?.nm || '';
    const agyEffMatch = rawModelFull.match(/^(.*?)\s+(极高|高|中|低|XHigh|High|Medium|Low)$/i);
    const modelLabel = rawModelFull.startsWith('Orchestrator')
      ? 'Orchestrator'
      : agyEffMatch
        ? agyEffMatch[1].trim()
        : rawModelFull;
    const effortLabel = rawModelFull.startsWith('Orchestrator')
      ? rawModelFull.replace(/^Orchestrator\s*/, '').trim()
      : agyEffMatch
        ? agyEffMatch[2].trim()
        : '';

    const permBtn = chatColNodes.find(
      (n) => n.ct === 'Button' && (n.nm.startsWith('智能体权限预设') || n.nm.startsWith('Agent permission')),
    );
    const rawPermMatch = permBtn?.nm.match(/(?:当前：|预设：|Current:\s*|Preset:\s*)([^，,。.]+)/);
    const permissionLabel = rawPermMatch ? rawPermMatch[1].trim() : '';
    const permissionDisabled = Boolean(permBtn?.nm.includes('无法更改') || permBtn?.nm.toLowerCase().includes('cannot'));

    const workingNode = chatColNodes.find(
      (n) => n.ct === 'Text' && (n.nm.includes('智能体正在工作') || n.nm.includes('Agent is working')),
    );
    const stopBtn = chatColNodes.find(
      (n) => n.ct === 'Button' && n.y > composerTopY && (n.nm === '停止' || n.nm.includes('停止生成') || n.nm === 'Stop'),
    );
    const isThinking = Boolean(workingNode || stopBtn);

    // Extract Plan / Steps checklist if present
    const progressSteps: Array<{ num: string; text: string }> = [];
    let stepIdx = 1;
    for (const n of chatColNodes) {
      if (n.ct === 'ListItem' && n.y < composerTopY && /(进行中|已完成|未开始)$/.test(n.nm)) {
        const clean = n.nm.replace(/(进行中|已完成|未开始)$/, '').trim();
        const tag = n.nm.endsWith('已完成') ? '✓ ' : n.nm.endsWith('进行中') ? '▶ ' : '';
        progressSteps.push({ num: String(stepIdx++), text: `${tag}${clean}` });
      }
    }

    // Status focus text (the full-width status bar button right above composer when working)
    const statusBtn = chatColNodes.find(
      (n) => n.ct === 'Button' && n.y < composerTopY && n.y > composerTopY - 260 && n.w > 450 && n.h >= 30 && n.h <= 52,
    );

    // Detect interactive approval/proceed buttons inside chat column
    let activePrompt: AppScriptModalPrompt | null = null;
    const approvalBtns = chatColNodes.filter(
      (n) =>
        n.ct === 'Button' &&
        n.y > 100 &&
        n.y < composerTopY &&
        /^(允许|批准|同意|继续|执行|Proceed|Allow|Accept|Run|拒绝|取消|Reject|Deny)$/i.test(n.nm),
    );
    if (approvalBtns.length > 0) {
      const seenA = new Set<string>();
      const actions = approvalBtns
        .filter((b) => {
          if (seenA.has(b.nm)) return false;
          seenA.add(b.nm);
          return true;
        })
        .map((b) => ({
          label: b.nm,
          clickName: b.nm,
          primary: /^(允许|批准|同意|继续|执行|Proceed|Allow|Accept|Run)$/i.test(b.nm),
          danger: /^(拒绝|取消|Reject|Deny)$/i.test(b.nm),
        }));
      activePrompt = {
        kind: 'approval_request',
        title: 'Antigravity 等待你的操作确认',
        detail: statusBtn?.nm || '电脑端 Antigravity 弹出了确认按钮，请点击下方按钮继续或拒绝。',
        actions,
      };
    }

    // Parse visible chat turns cleanly
    const streamNodes = chatColNodes.filter(
      (n) =>
        n.y >= 50 &&
        n.y < composerTopY - 10 &&
        !n.nm.startsWith('对话：') &&
        n.nm !== '滚动到顶部' &&
        n.nm !== '隐藏季节性点缀' &&
        n.nm !== '更多操作' &&
        n.nm !== '显示/隐藏概览面板' &&
        n.nm !== '审查' &&
        !n.nm.startsWith('所属对话：'),
    );

    const turns: ScriptChatTurn[] = [];
    let curRole: 'user' | 'assistant' = 'assistant';
    let curBlocks: ChatBlockItem[] = [];
    let curTime = '';
    const flush = () => {
      if (curBlocks.length === 0) return;
      turns.push({
        id: `agy-${turns.length}`,
        role: curRole,
        timestamp: curTime || undefined,
        blocks: curBlocks,
        actions: curRole === 'assistant' ? ['复制', '答得好', '答得不好'] : ['复制'],
      });
      curBlocks = [];
      curTime = '';
    };

    const agyIgnore = new Set([
      '复制', 'Fork 对话', '答得好', '答得不好', '撤销到此处', '展开消息', '回答操作',
      'Copy', 'Fork conversation', 'Good response', 'Bad response', 'Revert to here', 'Expand message', 'Response actions',
    ]);
    let lastListText = '';
    for (const n of streamNodes) {
      const nm = n.nm.trim();
      if (!nm || agyIgnore.has(nm)) continue;
      if (nm === '您说' || nm === 'You said') {
        flush();
        curRole = 'user';
        continue;
      }
      if (nm === '智能体正在工作' || nm === 'Agent is working') {
        flush();
        curRole = 'assistant';
        continue;
      }
      if (/^\d+\s*(分钟前|小时前|天前|秒前|m ago|h ago|d ago|s ago)$/i.test(nm)) {
        curTime = nm;
        continue;
      }
      if (n.ct === 'Group' && (nm === '回答操作' || nm === 'Response actions')) {
        flush();
        curRole = 'assistant';
        continue;
      }
      if (n.ct === 'ListItem') {
        if (/(进行中|已完成|未开始)$/.test(nm)) {
          lastListText = nm;
          continue;
        }
        lastListText = nm;
        const prev = curBlocks[curBlocks.length - 1];
        if (prev && prev.kind === 'list') prev.items.push(nm);
        else curBlocks.push({ kind: 'list', items: [nm] });
        continue;
      }
      if (n.ct === 'Text') {
        if (lastListText && lastListText.includes(nm)) continue;
        lastListText = '';
        curBlocks.push({ kind: 'text', text: nm });
      }
    }
    flush();

    return {
      ...empty,
      pageType: 'chat',
      pageTitle,
      sidebar: {
        expanded: true,
        envMode: '本地',
        navItems: script.selectors.navItems.map((l) => ({ label: l, active: false })),
        projects: [],
        recentTasks: recentTasks.slice(0, 30),
      },
      chat: {
        ...empty.chat,
        isThinking,
        statusText: statusBtn?.nm || (isThinking ? 'Antigravity 正在思考与执行中…' : undefined),
        activePrompt,
        messages: turns.slice(-24),
        progressSteps,
        composer: {
          placeholder: '发消息给电脑上的 Antigravity…',
          modelLabel,
          effortLabel,
          modelButtonName: modelBtn?.nm || '选择模型，当前：',
          permissionLabel,
          permissionButtonName: permBtn?.nm || '智能体权限预设',
          permissionDisabled,
          contextUsage: '',
          statsText: '',
          primaryAction: stopBtn ? 'stop' : 'send',
          primaryButtonName: stopBtn?.nm || '发送消息',
          hasTerminal: false,
          hasWorkspace: true,
          hasFolderPicker: false,
        },
      },
    };
  }

  // ==================== MUSE (暮色 / WebView2 Hatch) SEMANTIC SNAPSHOT PARSER ====================
  private parseMuseSnapshot(script: AppAdapterScript, raw: RawUiaDump, empty: AppScriptSnapshot): AppScriptSnapshot {
    const nodes = raw.nodes || [];

    // 1. Detect Thinking / Waiting State & Avatar Status
    const typingBar = nodes.find((n) => n.ct === 'StatusBar' && (n.nm.includes('正在输入') || n.nm.includes('思考') || n.nm.includes('处理')));
    const stopBtn = nodes.find((n) => n.ct === 'Button' && (n.nm === '停止' || n.nm === '停止生成'));
    const avatarStatusBtn = nodes.find((n) => n.ct === 'Button' && n.nm.startsWith('Muse') && n.nm.length > 4 && n.y < 180);
    const isThinking = Boolean(typingBar || stopBtn);
    const statusText = typingBar
      ? 'Muse 正在思考与执行中…'
      : stopBtn
        ? 'Muse 正在处理指令…'
        : avatarStatusBtn
          ? avatarStatusBtn.nm.replace(/^Muse[，,\s]*/, '').trim()
          : undefined;

    // 2. Dynamically Detect ANY Request / Approval / Confirmation Card (电脑控制的批准请求 等)!
    let activePrompt: AppScriptModalPrompt | null = null;
    const reqGroup = nodes.find(
      (n) =>
        n.ct === 'Group' &&
        /(批准|请求|审核|确认|授权|权限)/.test(n.nm) &&
        n.nm !== '聊天对话' &&
        n.nm !== '聊天消息',
    );
    const editNode = nodes.find((n) => n.ct === 'Edit' && (n.nm === '消息' || n.nm.includes('消息')));
    const composerTopY = editNode ? editNode.y - 20 : (raw.winH || 1100) - 90;

    if (reqGroup) {
      const gx1 = reqGroup.x - 10;
      const gy1 = reqGroup.y - 10;
      const gx2 = reqGroup.x + reqGroup.w + 10;
      const gy2 = reqGroup.y + reqGroup.h + 10;
      const inside = nodes.filter(
        (n) => n !== reqGroup && n.x >= gx1 && n.y >= gy1 && n.x <= gx2 && n.y <= gy2,
      );
      const texts = inside.filter((n) => n.ct === 'Text' && n.nm).map((n) => n.nm);
      const detailBtn = inside.find((n) => n.ct === 'Button' && (n.nm.includes('查看详情') || n.nm.includes('详情')));
      const actionBtns = inside.filter((n) => n.ct === 'Button' && n !== detailBtn && n.nm && n.h >= 24 && n.h <= 64);

      const bannerHint = nodes.find((n) => n.ct === 'Text' && n.nm.includes('需要批准'))?.nm;
      activePrompt = {
        kind: 'approval_request',
        title: texts[0] || reqGroup.nm,
        detail: [detailBtn?.nm.replace(/\s*查看详情$/, ''), texts.slice(1).join('\n'), bannerHint].filter(Boolean).join('\n'),
        detailButtonName: detailBtn?.nm,
        actions: actionBtns.map((b) => ({
          label: b.nm,
          clickName: b.nm,
          primary: /(允许|同意|批准|确认|继续|是|Allow|Approve|Confirm)/i.test(b.nm),
          danger: /(拒绝|取消|否|Deny|Reject|Cancel)/i.test(b.nm),
        })),
      };
    } else {
      // Generic fallback: detect standalone approval/confirm button pairs right above composer
      const pendingHint = nodes.find((n) => n.ct === 'Text' && /(需要批准|需要审核|等待确认|请求使用)/.test(n.nm));
      if (pendingHint) {
        const nearBtns = nodes.filter(
          (n) =>
            n.ct === 'Button' &&
            n.y >= pendingHint.y - 20 &&
            n.y <= composerTopY + 10 &&
            /(允许|批准|同意|确认|拒绝|取消|继续)/.test(n.nm),
        );
        if (nearBtns.length > 0) {
          activePrompt = {
            kind: 'approval_request',
            title: pendingHint.nm,
            actions: nearBtns.map((b) => ({
              label: b.nm,
              clickName: b.nm,
              primary: /(允许|批准|同意|确认|继续)/.test(b.nm),
              danger: /(拒绝|取消)/.test(b.nm),
            })),
          };
        }
      }
    }

    // 3. Parse Muse Chat Messages (Both Historical Single-Text & Recent Structured Turns + Interactive Choices!)
    const turns: ScriptChatTurn[] = [];
    const reqYMin = reqGroup ? reqGroup.y - 12 : 999999;
    const museIgnore = new Set([
      '聊天', 'Muse 互联功能', '资源库', '更多', '设置', '聊天 打开聊天和旁聊', '通话', '邀请',
      '聊天对话', '聊天消息', '附加文件', '语音输入一条消息', '停止', '停止生成',
      '回复', '更多选项', 'Muse',
    ]);

    let curRole: 'user' | 'assistant' | null = null;
    let curBlocks: ChatBlockItem[] = [];
    let curChoices: Array<{ label: string; clickName: string }> = [];
    let curTime = '';
    let lastListText = '';

    const flushMuseTurn = (forcedRole?: 'user' | 'assistant') => {
      if (curChoices.length > 0) {
        curBlocks.push({ kind: 'choices', items: [...curChoices] });
        curChoices = [];
      }
      if (curBlocks.length === 0) return;
      turns.push({
        id: `muse-${turns.length}`,
        role: forcedRole || curRole || 'assistant',
        timestamp: curTime || undefined,
        blocks: curBlocks,
        actions: ['复制'],
      });
      curBlocks = [];
      curRole = null;
      curTime = '';
      lastListText = '';
    };

    const msgNodes = nodes.filter(
      (n) =>
        n.x >= 100 &&
        n.y < Math.min(composerTopY, reqYMin) &&
        !n.nm.startsWith('Muse，') &&
        !n.nm.includes('需要批准。你可以继续输入'),
    );

    for (let i = 0; i < msgNodes.length; i++) {
      const n = msgNodes[i];
      const nm = n.nm.trim();
      if (!nm || museIgnore.has(nm) || n.ct === 'StatusBar' || n.ct === 'Edit') continue;
      if (reqGroup && n.y >= reqGroup.y - 10 && n.y <= reqGroup.y + reqGroup.h + 10) continue;

      // Date/time divider
      if (n.ct === 'Text' && (/^\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2}$/.test(nm) || /^\d{1,2}:\d{2}$/.test(nm))) {
        curTime = nm;
        continue;
      }

      // Historical single-node messages ('用户消息：...' / '助手消息：...')
      if (n.ct === 'Text' && nm.startsWith('用户消息：')) {
        flushMuseTurn();
        turns.push({
          id: `muse-${turns.length}`,
          role: 'user',
          timestamp: curTime || undefined,
          blocks: [{ kind: 'text', text: nm.replace(/^用户消息：/, '').trim() }],
          actions: ['复制'],
        });
        curTime = '';
        continue;
      }
      if (n.ct === 'Text' && nm.startsWith('助手消息：')) {
        flushMuseTurn();
        turns.push({
          id: `muse-${turns.length}`,
          role: 'assistant',
          timestamp: curTime || undefined,
          blocks: [{ kind: 'text', text: nm.replace(/^助手消息：/, '').trim() }],
          actions: ['复制'],
        });
        curTime = '';
        continue;
      }

      // Recent structured User turn prefix ('你：')
      if (n.ct === 'Text' && (nm === '你：' || nm === '你:')) {
        flushMuseTurn();
        curRole = 'user';
        continue;
      }

      // Turn end markers ('复制回复' -> user turn end; '留下心情' -> assistant turn end)
      if (n.ct === 'Button' && nm === '复制回复') {
        flushMuseTurn('user');
        continue;
      }
      if (n.ct === 'Button' && nm === '留下心情') {
        flushMuseTurn('assistant');
        continue;
      }

      // Interactive choice buttons inside assistant bubble (wide full-row buttons!)
      if (n.ct === 'Button' && n.w >= 260 && n.h >= 34 && n.h <= 72 && !nm.includes('查看详情')) {
        curRole = 'assistant';
        curChoices.push({ label: nm, clickName: nm });
        continue;
      }

      // Attached file/image card buttons in chat
      if (n.ct === 'Button' && /\.(jpg|jpeg|png|webp|pdf|md|txt|zip|docx?|xlsx?)$/i.test(nm)) {
        curBlocks.push({ kind: 'text', text: `📎 ${nm}` });
        continue;
      }

      if (n.ct === 'ListItem') {
        lastListText = nm;
        const prev = curBlocks[curBlocks.length - 1];
        if (prev && prev.kind === 'list') prev.items.push(nm);
        else curBlocks.push({ kind: 'list', items: [nm] });
        continue;
      }

      if (n.ct === 'Hyperlink') {
        if (lastListText && lastListText.includes(nm)) continue;
        if (/^https?:\/\/|^[\w-]+\.[a-z]{2,}/i.test(nm)) {
          curBlocks.push({ kind: 'link', text: nm, url: nm.startsWith('http') ? nm : `https://${nm}` });
        } else {
          curBlocks.push({ kind: 'choices', items: [{ label: nm, clickName: nm }] });
        }
        continue;
      }

      if (n.ct === 'Text') {
        if (lastListText && nm.length < lastListText.length && lastListText.includes(nm)) continue;
        lastListText = '';
        const prev = curBlocks[curBlocks.length - 1];
        const prevNode = msgNodes[i - 1];
        if (prev && prev.kind === 'text' && prevNode && prevNode.ct === 'Text' && Math.abs(n.y - prevNode.y) <= 32 && prev.text.length < 500) {
          prev.text = `${prev.text}${nm}`;
        } else {
          curBlocks.push({ kind: 'text', text: nm });
        }
      }
    }
    flushMuseTurn();

    return {
      ...empty,
      pageType: 'chat',
      pageTitle: 'Muse 暮色',
      sidebar: {
        expanded: false,
        envMode: '本地',
        navItems: [],
        projects: [],
        recentTasks: [],
      },
      chat: {
        ...empty.chat,
        isThinking,
        statusText,
        activePrompt,
        messages: turns.slice(-26),
        composer: {
          placeholder: '发消息给 Muse 暮色…',
          modelLabel: '',
          modelButtonName: '',
          permissionLabel: '',
          permissionButtonName: '',
          contextUsage: '',
          statsText: '',
          primaryAction: stopBtn ? 'stop' : 'send',
          primaryButtonName: stopBtn?.nm || '发送消息',
          hasTerminal: false,
          hasWorkspace: false,
          hasFolderPicker: false,
        },
      },
    };
  }

  // ==================== DECLARATIVE GENERIC UIA ENGINE (generic_uia_v1) ====================
  /**
   * Zero-recompile data-driven UIA parser!
   * Any user or local AI Agent can adapt a brand-new desktop AI/chat app (Claude Desktop, Cursor,
   * ChatGPT Desktop, Windsurf, Trae, or custom-themed/plugin-modified software) purely by writing
   * `selectors` + `rules` in `.bridgedeck-script.json` and importing it into BridgeDeck.
   */
  private parseGenericSnapshot(script: AppAdapterScript, raw: RawUiaDump, empty: AppScriptSnapshot): AppScriptSnapshot {
    const winW = raw.winW || 1920;
    const winH = raw.winH || 1080;
    const nodes = raw.nodes || [];
    const sel = script.selectors;
    const rules = script.rules || {};

    // 1. Dynamic Sidebar Split
    const sep = sel.sidebarSeparator
      ? nodes.find((n) => n.ct === 'Separator' && n.nm.toLowerCase().includes(sel.sidebarSeparator.toLowerCase()))
      : undefined;
    const defaultSideW = rules.defaultSidebarWidth ?? 280;
    const sidebarRight = sep ? sep.x : defaultSideW;
    const hasCollapseBtn = sel.collapseSidebar
      ? nodes.some((n) => n.ct === 'Button' && n.nm.includes(sel.collapseSidebar))
      : sidebarRight > 60;

    const sidebarNodes = sidebarRight > 0 ? nodes.filter((n) => n.x < sidebarRight && n.y >= 32) : [];
    const mainNodes = nodes.filter((n) => n.x >= sidebarRight);

    const taskTypes = new Set(rules.taskItemControlTypes && rules.taskItemControlTypes.length > 0 ? rules.taskItemControlTypes : ['Button', 'Hyperlink', 'ListItem', 'TabItem']);
    const ignoreSide = new Set([
      ...(sel.navItems || []),
      ...(sel.envTabs || []),
      ...(rules.ignoreSidebarNames || []),
      sel.expandSidebar,
      sel.collapseSidebar,
      '项目', '最近任务', '历史记录', '设置', 'Settings', 'Projects', 'Recent', 'History', 'Search', '搜索',
    ].filter(Boolean));

    const recentTasks: AppScriptSnapshot['sidebar']['recentTasks'] = [];
    const seenTask = new Set<string>();
    for (const n of sidebarNodes) {
      if (!taskTypes.has(n.ct) || !n.nm) continue;
      const clean = n.nm.trim();
      if (!clean || ignoreSide.has(clean)) continue;
      if (n.h < 20 || n.h > 60 || n.w < 90) continue;
      if (!seenTask.has(clean)) {
        seenTask.add(clean);
        recentTasks.push({ title: clean, clickName: clean, active: Boolean(n.sel) });
      }
    }

    // 2. Composer & Controls Detection
    const lowerMain = mainNodes.filter((n) => n.y > winH * 0.35);
    const matchesAny = (nm: string, hints: string[] = []) =>
      hints.some((h) => h && nm.toLowerCase().includes(h.toLowerCase()));

    const inputNode =
      lowerMain.find(
        (n) => (n.ct === 'Edit' || n.ct === 'ComboBox' || n.ct === 'Group') && matchesAny(n.nm, sel.inputBoxHints),
      ) || lowerMain.find((n) => n.ct === 'Edit' || n.ct === 'ComboBox');
    const composerTopY = inputNode ? inputNode.y - 24 : winH - 150;

    const modelBtn = lowerMain.find(
      (n) => (n.ct === 'Button' || n.ct === 'ComboBox') && matchesAny(n.nm, sel.modelButtonHints),
    );
    const permBtn = lowerMain.find(
      (n) => (n.ct === 'Button' || n.ct === 'ComboBox') && matchesAny(n.nm, sel.permissionButtonHints),
    );

    const thinkHints = rules.thinkingIndicators && rules.thinkingIndicators.length > 0
      ? rules.thinkingIndicators
      : ['停止', '暂停', '正在思考', '正在输入', 'Stop', 'Pause', 'Thinking', 'Generating'];
    const stopBtn = lowerMain.find((n) => n.ct === 'Button' && matchesAny(n.nm, thinkHints));
    const thinkStatusNode = mainNodes.find(
      (n) => (n.ct === 'Text' || n.ct === 'StatusBar') && n.y < composerTopY && matchesAny(n.nm, thinkHints),
    );
    const sendBtn = lowerMain.find((n) => n.ct === 'Button' && matchesAny(n.nm, sel.sendButtons));

    const isThinking = Boolean(stopBtn || thinkStatusNode);

    // 3. Approval / Confirmation Prompt Card Detection
    const approvalKeys = rules.approvalButtonKeywords && rules.approvalButtonKeywords.length > 0
      ? rules.approvalButtonKeywords
      : ['允许', '批准', '同意', '确认', '继续', '执行', '拒绝', '取消', 'Allow', 'Approve', 'Confirm', 'Proceed', 'Accept', 'Reject', 'Deny', 'Cancel'];
    const approvalBtns = mainNodes.filter(
      (n) =>
        n.ct === 'Button' &&
        n.y >= 80 &&
        n.y < composerTopY &&
        approvalKeys.some((k) => n.nm.toLowerCase() === k.toLowerCase() || (k.length >= 2 && n.nm.includes(k))),
    );
    let activePrompt: AppScriptModalPrompt | null = null;
    const hasPrimaryApprove = approvalBtns.some((b) =>
      /(允许|批准|同意|确认|继续|执行|Allow|Approve|Confirm|Proceed|Accept)/i.test(b.nm),
    );
    if (hasPrimaryApprove && approvalBtns.length > 0) {
      const seenBtn = new Set<string>();
      const actions = approvalBtns
        .filter((b) => {
          if (seenBtn.has(b.nm)) return false;
          seenBtn.add(b.nm);
          return true;
        })
        .slice(0, 4)
        .map((b) => ({
          label: b.nm,
          clickName: b.nm,
          primary: /(允许|批准|同意|确认|继续|执行|Allow|Approve|Confirm|Proceed|Accept)/i.test(b.nm),
          danger: /(拒绝|取消|否|Reject|Deny|Cancel)/i.test(b.nm),
        }));
      activePrompt = {
        kind: 'approval_request',
        title: `${script.name} 等待你的操作确认`,
        detail: '检测到电脑端弹出操作确认按钮，可在手机上直接点击处理。',
        actions,
      };
    }

    // 4. Declarative Chat Stream Reconstruction
    const userStarts = new Set((rules.userTurnStartMarkers || ['您说', 'You said', '你：', '你:', 'You:']).map((s) => s.toLowerCase()));
    const asstStarts = new Set((rules.assistantTurnStartMarkers || ['智能体正在工作', 'Agent is working', 'Assistant:', 'AI:']).map((s) => s.toLowerCase()));
    const userEnds = new Set((rules.userTurnEndButtons || ['回退', '复制回复', 'Rollback', 'Revert', 'Edit message']).map((s) => s.toLowerCase()));
    const asstEnds = new Set((rules.assistantTurnEndButtons || ['点赞', '留下心情', '答得好', 'Like', 'Upvote', 'Good response', 'Regenerate']).map((s) => s.toLowerCase()));
    const ignoreChat = new Set([
      ...(rules.ignoreChatNames || []),
      ...(sel.navItems || []),
      '复制', 'Copy', '点踩', 'Dislike', 'Downvote', '答得不好', 'Bad response', '更多', 'More',
    ]);

    const streamNodes = mainNodes.filter((n) => n.y >= 42 && n.y < composerTopY - 8);
    const turns: ScriptChatTurn[] = [];
    let curRole: 'user' | 'assistant' = 'assistant';
    let curBlocks: ChatBlockItem[] = [];
    let curTime = '';
    let lastListText = '';

    const flushTurn = (forcedRole?: 'user' | 'assistant') => {
      if (curBlocks.length === 0) return;
      turns.push({
        id: `gen-${turns.length}`,
        role: forcedRole || curRole,
        timestamp: curTime || undefined,
        blocks: curBlocks,
        actions: ['复制'],
      });
      curBlocks = [];
      curTime = '';
      lastListText = '';
    };

    for (const n of streamNodes) {
      const nm = n.nm.trim();
      if (!nm || ignoreChat.has(nm) || n.ct === 'Edit' || n.ct === 'Separator') continue;
      const lower = nm.toLowerCase();

      if (userStarts.has(lower)) {
        flushTurn();
        curRole = 'user';
        continue;
      }
      if (asstStarts.has(lower)) {
        flushTurn();
        curRole = 'assistant';
        continue;
      }
      if (n.ct === 'Button' && userEnds.has(lower)) {
        flushTurn('user');
        curRole = 'assistant';
        continue;
      }
      if ((n.ct === 'Button' || n.ct === 'Group') && asstEnds.has(lower)) {
        flushTurn('assistant');
        continue;
      }
      if (/^(?:用户消息：|User:\s*)/i.test(nm)) {
        flushTurn();
        turns.push({
          id: `gen-${turns.length}`,
          role: 'user',
          blocks: [{ kind: 'text', text: nm.replace(/^(?:用户消息：|User:\s*)/i, '').trim() }],
          actions: ['复制'],
        });
        continue;
      }
      if (/^(?:助手消息：|Assistant:\s*)/i.test(nm)) {
        flushTurn();
        turns.push({
          id: `gen-${turns.length}`,
          role: 'assistant',
          blocks: [{ kind: 'text', text: nm.replace(/^(?:助手消息：|Assistant:\s*)/i, '').trim() }],
          actions: ['复制'],
        });
        continue;
      }
      if (/^\d{1,2}:\d{2}$/.test(nm) || /^\d+\s*(分钟前|小时前|天前|m ago|h ago|d ago)$/i.test(nm)) {
        curTime = nm;
        continue;
      }

      if (n.ct === 'ListItem') {
        lastListText = nm;
        const prev = curBlocks[curBlocks.length - 1];
        if (prev && prev.kind === 'list') prev.items.push(nm);
        else curBlocks.push({ kind: 'list', items: [nm] });
        continue;
      }
      if (n.ct === 'Hyperlink' && /^https?:\/\//i.test(nm)) {
        curBlocks.push({ kind: 'link', text: nm, url: nm });
        continue;
      }
      if (n.ct === 'Text') {
        if (lastListText && lastListText.includes(nm)) continue;
        lastListText = '';
        curBlocks.push({ kind: 'text', text: nm });
      }
    }
    flushTurn();

    return {
      ...empty,
      pageType: 'chat',
      pageTitle: raw.title || script.name,
      sidebar: {
        expanded: Boolean(hasCollapseBtn || sep),
        envMode: '本地',
        navItems: (sel.navItems || []).map((l) => ({ label: l, active: false })),
        projects: [],
        recentTasks: recentTasks.slice(0, 30),
      },
      chat: {
        ...empty.chat,
        isThinking,
        statusText: thinkStatusNode?.nm || (isThinking ? `${script.name} 正在思考与处理中…` : undefined),
        activePrompt,
        messages: turns.slice(-28),
        composer: {
          placeholder: inputNode?.nm || `发消息给电脑上的 ${script.name}…`,
          modelLabel: modelBtn?.nm || '',
          modelButtonName: modelBtn?.nm || sel.modelButtonHints?.[0] || '',
          permissionLabel: permBtn?.nm || '',
          permissionButtonName: permBtn?.nm || sel.permissionButtonHints?.[0] || '',
          contextUsage: '',
          statsText: '',
          primaryAction: stopBtn ? 'stop' : 'send',
          primaryButtonName: stopBtn?.nm || sendBtn?.nm || sel.sendButtons?.[0] || '发送',
          hasTerminal: Boolean(sel.terminalButton),
          hasWorkspace: Boolean(sel.workspaceButton),
          hasFolderPicker: false,
        },
      },
    };
  }
}
