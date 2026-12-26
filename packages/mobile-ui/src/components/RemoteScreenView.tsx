import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  CornerDownLeft,
  Hand,
  Keyboard,
  Maximize2,
  Monitor,
  MousePointer,
  Pause,
  Play,
  RotateCcw,
  Send,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { RemoteMonitorInfo } from '@bridgedeck/shared';
import { api } from '../api/client';

interface RemoteScreenViewProps {
  deviceName: string;
  onBack: () => void;
  onToast: (msg: string) => void;
}

type MouseMode = 'trackpad' | 'touch';
type ModKey = 'ctrl' | 'alt' | 'shift' | 'win';

const QUICK_COMBOS: Array<{ label: string; key: string; modifiers: ModKey[] }> = [
  { label: '复制 Ctrl+C', key: 'c', modifiers: ['ctrl'] },
  { label: '粘贴 Ctrl+V', key: 'v', modifiers: ['ctrl'] },
  { label: '撤销 Ctrl+Z', key: 'z', modifiers: ['ctrl'] },
  { label: '全选 Ctrl+A', key: 'a', modifiers: ['ctrl'] },
  { label: '保存 Ctrl+S', key: 's', modifiers: ['ctrl'] },
  { label: '切窗 Alt+Tab', key: 'tab', modifiers: ['alt'] },
  { label: '桌面 Win+D', key: 'd', modifiers: ['win'] },
  { label: '关窗 Alt+F4', key: 'f4', modifiers: ['alt'] },
  { label: '任务管理', key: 'esc', modifiers: ['ctrl', 'shift'] },
];

const SPECIAL_KEYS: Array<{ label: string; key: string }> = [
  { label: 'Esc', key: 'esc' },
  { label: 'Tab', key: 'tab' },
  { label: 'Backspace', key: 'backspace' },
  { label: 'Del', key: 'delete' },
  { label: 'Space', key: 'space' },
  { label: 'Enter', key: 'enter' },
  { label: 'Home', key: 'home' },
  { label: 'End', key: 'end' },
  { label: 'PgUp', key: 'pgup' },
  { label: 'PgDn', key: 'pgdn' },
];

export const RemoteScreenView: React.FC<RemoteScreenViewProps> = ({ deviceName, onBack, onToast }) => {
  const [monitors, setMonitors] = useState<RemoteMonitorInfo[]>([]);
  const [monitorIdx, setMonitorIdx] = useState(0);
  const [streaming, setStreaming] = useState(true);
  const [hdMode, setHdMode] = useState(false);
  const [frameSrc, setFrameSrc] = useState('');
  const [screenSize, setScreenSize] = useState({ w: 1920, h: 1080 });

  // Cursor normalized coordinates (0..1)
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const cursorRef = useRef({ x: 0.5, y: 0.5 });

  // Zoom & Pan state (1x ~ 4x)
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });

  // Mouse & Keyboard UI state
  const [mouseMode, setMouseMode] = useState<MouseMode>('trackpad');
  const [touchRightClick, setTouchRightClick] = useState(false);
  const [dragLocked, setDragLocked] = useState(false);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [showFnRow, setShowFnRow] = useState(false);
  const [activeMods, setActiveMods] = useState<ModKey[]>([]);
  const [textInput, setTextInput] = useState('');
  const [enterAfterText, setEnterAfterText] = useState(false);
  const [tapRipple, setTapRipple] = useState<{ x: number; y: number } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const refreshTriggerRef = useRef<(() => void) | null>(null);

  // Touch gesture tracking
  const gestureRef = useRef<{
    type: 'none' | 'single' | 'pinch';
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    startTime: number;
    startDist: number;
    startZoom: number;
    startPanX: number;
    startPanY: number;
    midStartX: number;
    midStartY: number;
  }>({
    type: 'none',
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
    startTime: 0,
    startDist: 1,
    startZoom: 1,
    startPanX: 0,
    startPanY: 0,
    midStartX: 0,
    midStartY: 0,
  });

  // Throttle mouse move network packets to ~35fps max
  const pendingDeltaRef = useRef({ dx: 0, dy: 0 });
  const moveFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    zoomRef.current = zoom;
    if (zoom <= 1.01) {
      setPan({ x: 0, y: 0 });
      panRef.current = { x: 0, y: 0 };
    }
  }, [zoom]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  useEffect(() => {
    api
      .getRemoteDesktopState(0)
      .then((st) => {
        setMonitors(st.monitors || []);
        const nextCur = { x: st.cursorXRatio, y: st.cursorYRatio };
        setCursor(nextCur);
        cursorRef.current = nextCur;
      })
      .catch((err) => onToast(`读取显示器失败：${(err as Error).message}`));
  }, []);

  // Adaptive request-after-response frame loop (never piles up over 5G Relay!)
  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const pullFrame = async () => {
      if (cancelled) return;
      try {
        const quality = hdMode || zoomRef.current >= 1.8 ? 82 : 64;
        const maxWidth = hdMode || zoomRef.current >= 1.8 ? 2560 : 1440;
        const url = api.buildAuthedUrl(
          `/api/remote-desktop/frame?monitor=${monitorIdx}&q=${quality}&maxWidth=${maxWidth}&cursor=1&t=${Date.now()}`,
        );
        const res = await fetch(url);
        if (res.ok && !cancelled) {
          const cx = Number(res.headers.get('X-Cursor-X'));
          const cy = Number(res.headers.get('X-Cursor-Y'));
          const sw = Number(res.headers.get('X-Screen-W'));
          const sh = Number(res.headers.get('X-Screen-H'));
          if (!Number.isNaN(cx) && !Number.isNaN(cy) && cx >= 0 && cy >= 0) {
            const c = { x: cx, y: cy };
            setCursor(c);
            cursorRef.current = c;
          }
          if (sw > 100 && sh > 100) {
            setScreenSize({ w: sw, h: sh });
          }
          const blob = await res.blob();
          const objUrl = URL.createObjectURL(blob);
          setFrameSrc((prev) => {
            if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
            return objUrl;
          });
        }
      } catch {
        // ignore transient frame error
      }
      if (!cancelled && streaming) {
        timerId = window.setTimeout(() => void pullFrame(), hdMode ? 320 : 210);
      }
    };

    refreshTriggerRef.current = () => {
      if (timerId) window.clearTimeout(timerId);
      void pullFrame();
    };

    if (streaming) {
      void pullFrame();
    }

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [streaming, hdMode, monitorIdx]);

  const clampPan = (nx: number, ny: number, z = zoomRef.current) => {
    const el = stageRef.current;
    if (!el || z <= 1.01) return { x: 0, y: 0 };
    const maxX = ((z - 1) * el.clientWidth) / 2;
    const maxY = ((z - 1) * el.clientHeight) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  };

  const applyZoomStep = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(4, Number(nextZoom.toFixed(2))));
    setZoom(clamped);
    setPan((prev) => clampPan(prev.x, prev.y, clamped));
  };

  const flushRelativeMove = () => {
    moveFlushTimerRef.current = null;
    const { dx, dy } = pendingDeltaRef.current;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    pendingDeltaRef.current = { dx: 0, dy: 0 };
    void api
      .sendRemoteMouse({ kind: 'move_rel', monitor: monitorIdx, dx: Math.round(dx), dy: Math.round(dy) })
      .then((r) => {
        setCursor({ x: r.cursorXRatio, y: r.cursorYRatio });
        cursorRef.current = { x: r.cursorXRatio, y: r.cursorYRatio };
      })
      .catch(() => {});
  };

  const queueRelativeMove = (dxScreenPx: number, dyScreenPx: number) => {
    // Sensitivity scales inversely with zoom so zoomed-in fine pointer work feels razor-precise!
    const stageW = stageRef.current?.clientWidth || 360;
    const baseScale = (screenSize.w / stageW) * (1.15 / Math.sqrt(zoomRef.current));
    const pcDx = dxScreenPx * baseScale;
    const pcDy = dyScreenPx * baseScale;

    // Optimistic local cursor preview
    const nextLocal = {
      x: Math.max(0, Math.min(1, cursorRef.current.x + pcDx / screenSize.w)),
      y: Math.max(0, Math.min(1, cursorRef.current.y + pcDy / screenSize.h)),
    };
    cursorRef.current = nextLocal;
    setCursor(nextLocal);

    pendingDeltaRef.current.dx += pcDx;
    pendingDeltaRef.current.dy += pcDy;
    if (!moveFlushTimerRef.current) {
      moveFlushTimerRef.current = window.setTimeout(flushRelativeMove, 32);
    }
  };

  const clientPointToImageRatio = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
      gestureRef.current = {
        ...gestureRef.current,
        type: 'pinch',
        startDist: dist,
        startZoom: zoomRef.current,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        midStartX: (t1.clientX + t2.clientX) / 2,
        midStartY: (t1.clientY + t2.clientY) / 2,
        moved: true,
      };
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      gestureRef.current = {
        ...gestureRef.current,
        type: 'single',
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        moved: false,
        startTime: Date.now(),
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (e.touches.length === 2 && g.type === 'pinch') {
      e.preventDefault();
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
      const nextZoom = Math.max(1, Math.min(4, Number(((dist / g.startDist) * g.startZoom).toFixed(2))));
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;
      setZoom(nextZoom);
      zoomRef.current = nextZoom;
      const nextPan = clampPan(g.startPanX + (midX - g.midStartX), g.startPanY + (midY - g.midStartY), nextZoom);
      setPan(nextPan);
      panRef.current = nextPan;
      return;
    }

    if (e.touches.length === 1 && g.type === 'single') {
      const t = e.touches[0];
      const dx = t.clientX - g.lastX;
      const dy = t.clientY - g.lastY;
      if (Math.hypot(t.clientX - g.startX, t.clientY - g.startY) > 6) {
        g.moved = true;
      }
      g.lastX = t.clientX;
      g.lastY = t.clientY;

      if (!g.moved) return;

      if (mouseMode === 'trackpad') {
        queueRelativeMove(dx, dy);
      } else if (zoomRef.current > 1.02) {
        // In direct-touch mode when zoomed in, single-finger drag pans the viewport!
        const nextPan = clampPan(g.startPanX + (t.clientX - g.startX), g.startPanY + (t.clientY - g.startY));
        setPan(nextPan);
        panRef.current = nextPan;
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g.type === 'single' && !g.moved && Date.now() - g.startTime < 450) {
      if (mouseMode === 'trackpad') {
        // Tap on trackpad = Left Click at current virtual cursor!
        void triggerMouseClick('left', false);
      } else {
        const pt = clientPointToImageRatio(g.startX, g.startY);
        if (pt) {
          setTapRipple(pt);
          window.setTimeout(() => setTapRipple(null), 500);
          void triggerMouseClick(touchRightClick ? 'right' : 'left', false, pt);
        }
      }
    }
    if (e.touches.length === 0) {
      gestureRef.current.type = 'none';
    }
  };

  const triggerMouseClick = async (
    button: 'left' | 'right' | 'middle',
    double = false,
    at?: { x: number; y: number },
  ) => {
    try {
      const res = await api.sendRemoteMouse({
        kind: 'click',
        monitor: monitorIdx,
        button,
        double,
        xRatio: at?.x,
        yRatio: at?.y,
      });
      setCursor({ x: res.cursorXRatio, y: res.cursorYRatio });
      cursorRef.current = { x: res.cursorXRatio, y: res.cursorYRatio };
      window.setTimeout(() => refreshTriggerRef.current?.(), 120);
    } catch (err) {
      onToast(`鼠标点击失败：${(err as Error).message}`);
    }
  };

  const toggleDragLock = async () => {
    const next = !dragLocked;
    setDragLocked(next);
    try {
      await api.sendRemoteMouse({
        kind: 'button_state',
        monitor: monitorIdx,
        button: 'left',
        down: next,
      });
      onToast(next ? '已按住鼠标左键（滑动屏幕即可拖拽窗口或框选文字）' : '已松开鼠标左键');
    } catch (err) {
      setDragLocked(!next);
      onToast(`拖拽操作失败：${(err as Error).message}`);
    }
  };

  const triggerWheel = async (deltaY: number) => {
    try {
      await api.sendRemoteMouse({ kind: 'wheel', monitor: monitorIdx, deltaY });
      window.setTimeout(() => refreshTriggerRef.current?.(), 120);
    } catch {
      // ignore
    }
  };

  const toggleMod = (m: ModKey) => {
    setActiveMods((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  const pressVirtualKey = async (key: string, explicitMods?: ModKey[]) => {
    const mods = explicitMods ?? activeMods;
    try {
      await api.sendRemoteKey({ key, modifiers: mods });
      if (!explicitMods && activeMods.length > 0) {
        setActiveMods([]);
      }
      window.setTimeout(() => refreshTriggerRef.current?.(), 140);
    } catch (err) {
      onToast(`按键发送失败：${(err as Error).message}`);
    }
  };

  const handleSendText = async () => {
    if (!textInput) return;
    const payload = textInput;
    setTextInput('');
    try {
      await api.sendRemoteKey({ text: payload, pressEnter: enterAfterText });
      window.setTimeout(() => refreshTriggerRef.current?.(), 150);
    } catch (err) {
      onToast(`输入失败：${(err as Error).message}`);
    }
  };

  return (
    <div className="h-full bg-[#06090f] text-slate-100 flex flex-col safe-top safe-bottom select-none overflow-hidden">
      {/* ==================== TOP HEADER ==================== */}
      <header className="px-3 pt-2.5 pb-2 bg-[#0c111d] border-b border-white/[0.07] flex items-center justify-between gap-1.5 shrink-0">
        <button
          onClick={() => {
            if (dragLocked) {
              void api.sendRemoteMouse({ kind: 'button_state', monitor: monitorIdx, button: 'left', down: false });
            }
            onBack();
          }}
          className="flex items-center gap-1 pl-2 pr-2.5 py-1.5 rounded-full glass-subtle text-xs font-medium text-slate-200 active:scale-95 shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>返回</span>
        </button>

        <div className="min-w-0 text-center flex-1">
          <div className="text-xs font-bold text-white truncate">{deviceName} · 远程屏幕</div>
          <div className="text-[10px] text-slate-400">
            {screenSize.w}×{screenSize.h} · {zoom.toFixed(1)}x 缩放 · {mouseMode === 'trackpad' ? '触控板鼠标' : '触屏直点'}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {monitors.length > 1 && (
            <button
              onClick={() => {
                const idx = monitors.findIndex((m) => m.index === monitorIdx);
                const next = monitors[(idx + 1) % monitors.length];
                if (next) setMonitorIdx(next.index);
              }}
              className="px-2.5 py-1.5 rounded-full glass-subtle text-[11px] text-sky-300 flex items-center gap-1 active:scale-95"
              title="切换显示器"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>{monitorIdx === -1 ? '全屏' : `屏${monitorIdx + 1}`}</span>
            </button>
          )}
          <button
            onClick={() => setHdMode((v) => !v)}
            className={`px-2.5 py-1.5 rounded-full text-[11px] font-semibold border active:scale-95 ${
              hdMode ? 'bg-sky-500 text-slate-950 border-sky-400' : 'glass-subtle text-slate-300 border-white/10'
            }`}
          >
            {hdMode ? '高清' : '流畅'}
          </button>
          <button
            onClick={() => setStreaming((v) => !v)}
            className="w-8 h-8 rounded-full glass-subtle flex items-center justify-center text-slate-200 active:scale-95"
          >
            {streaming ? <Pause className="w-3.5 h-3.5 text-emerald-400" /> : <Play className="w-3.5 h-3.5 text-amber-300" />}
          </button>
        </div>
      </header>

      {/* ==================== ZOOM + MODE QUICK BAR ==================== */}
      <div className="px-3 py-1.5 bg-[#0a0e18] border-b border-white/[0.06] flex items-center justify-between gap-2 text-[11px] shrink-0">
        {/* Mouse Mode Switch */}
        <div className="flex p-0.5 rounded-full bg-white/[0.05] border border-white/[0.08]">
          <button
            onClick={() => setMouseMode('trackpad')}
            className={`px-2.5 py-1 rounded-full flex items-center gap-1 font-medium transition ${
              mouseMode === 'trackpad' ? 'bg-white text-slate-950 font-semibold' : 'text-slate-300'
            }`}
          >
            <MousePointer className="w-3 h-3" />
            <span>触控鼠标</span>
          </button>
          <button
            onClick={() => setMouseMode('touch')}
            className={`px-2.5 py-1 rounded-full flex items-center gap-1 font-medium transition ${
              mouseMode === 'touch' ? 'bg-white text-slate-950 font-semibold' : 'text-slate-300'
            }`}
          >
            <Hand className="w-3 h-3" />
            <span>触屏直点</span>
          </button>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => applyZoomStep(zoom - 0.5)}
            disabled={zoom <= 1}
            className="w-7 h-7 rounded-full glass-subtle flex items-center justify-center disabled:opacity-35 active:scale-95"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => applyZoomStep(zoom >= 3 ? 1 : zoom + 0.75)}
            className="px-2 py-1 rounded-full bg-white/[0.06] text-sky-300 font-mono text-[11px]"
          >
            {zoom.toFixed(1)}x
          </button>
          <button
            onClick={() => applyZoomStep(zoom + 0.5)}
            disabled={zoom >= 4}
            className="w-7 h-7 rounded-full glass-subtle flex items-center justify-center disabled:opacity-35 active:scale-95"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          {zoom > 1.02 && (
            <button
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="w-7 h-7 rounded-full glass-subtle flex items-center justify-center text-amber-300 active:scale-95"
              title="复位画面"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* ==================== ZOOMABLE / PANNABLE LIVE SCREEN CANVAS ==================== */}
      <div
        ref={stageRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onClick={(e) => {
          // Desktop browser mouse fallback testing support
          if ('ontouchstart' in window) return;
          const pt = clientPointToImageRatio(e.clientX, e.clientY);
          if (pt) void triggerMouseClick(touchRightClick ? 'right' : 'left', false, pt);
        }}
        className="flex-1 min-h-0 relative bg-black overflow-hidden flex items-center justify-center touch-none"
      >
        {frameSrc ? (
          <div
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: 'center center',
            }}
            className="relative w-full max-h-full flex items-center justify-center transition-transform duration-75"
          >
            <div className="relative inline-block max-w-full max-h-full">
              <img
                ref={imgRef}
                src={frameSrc}
                alt="PC Desktop"
                draggable={false}
                className="max-w-full max-h-[68vh] w-auto h-auto block pointer-events-none"
              />

              {/* Crisp local virtual pointer crosshair in Trackpad Mode */}
              {mouseMode === 'trackpad' && (
                <div
                  style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                >
                  <div className="w-5 h-5 rounded-full border-2 border-cyan-400 bg-cyan-400/20 shadow-[0_0_10px_rgba(34,211,238,0.8)]" />
                </div>
              )}

              {/* Direct-touch ripple */}
              {tapRipple && (
                <div
                  style={{ left: `${tapRipple.x * 100}%`, top: `${tapRipple.y * 100}%` }}
                  className="pointer-events-none absolute w-7 h-7 -ml-3.5 -mt-3.5 rounded-full border-2 border-sky-400 bg-sky-400/30 animate-ping"
                />
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-400">正在连接电脑实时屏幕画面…</div>
        )}

        {/* Helpful subtle hint pill */}
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/65 border border-white/10 text-[10px] text-slate-300 whitespace-nowrap">
          {mouseMode === 'trackpad'
            ? '单指滑动移鼠标 · 轻点左键 · 双指捏合放大平移'
            : '单指点画面直点 · 双指捏合放大 · 放大后单指拖画面'}
        </div>
      </div>

      {/* ==================== VIRTUAL MOUSE BUTTON BAR ==================== */}
      <div className="px-2.5 py-2 bg-[#0c111d] border-t border-white/[0.08] shrink-0 space-y-2">
        <div className="grid grid-cols-6 gap-1.5 text-xs">
          <button
            onClick={() => void triggerMouseClick('left', false)}
            className="py-2.5 rounded-xl bg-[#161f33] border border-white/10 font-semibold text-white active:bg-sky-500 active:text-slate-950"
          >
            左键
          </button>
          <button
            onClick={() => void triggerMouseClick('left', true)}
            className="py-2.5 rounded-xl bg-[#161f33] border border-white/10 font-medium text-sky-200 active:bg-sky-500 active:text-slate-950"
          >
            双击
          </button>
          <button
            onClick={() => {
              if (mouseMode === 'touch') {
                setTouchRightClick((v) => !v);
              } else {
                void triggerMouseClick('right', false);
              }
            }}
            className={`py-2.5 rounded-xl border font-semibold active:scale-95 ${
              mouseMode === 'touch' && touchRightClick
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-[#161f33] border-white/10 text-white'
            }`}
          >
            右键
          </button>
          <button
            onClick={() => void toggleDragLock()}
            className={`py-2.5 rounded-xl border font-medium active:scale-95 ${
              dragLocked
                ? 'bg-emerald-400 text-slate-950 border-emerald-300 font-bold'
                : 'bg-[#161f33] border-white/10 text-slate-200'
            }`}
          >
            {dragLocked ? '松开' : '拖拽'}
          </button>
          <div className="flex gap-1">
            <button
              onClick={() => void triggerWheel(360)}
              className="flex-1 py-2.5 rounded-xl bg-[#161f33] border border-white/10 flex items-center justify-center text-slate-200 active:bg-white/20"
              title="滚轮向上"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <button
              onClick={() => void triggerWheel(-360)}
              className="flex-1 py-2.5 rounded-xl bg-[#161f33] border border-white/10 flex items-center justify-center text-slate-200 active:bg-white/20"
              title="滚轮向下"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
          </div>
          <button
            onClick={() => setShowKeyboard((v) => !v)}
            className={`py-2.5 rounded-xl border flex items-center justify-center gap-1 font-semibold active:scale-95 ${
              showKeyboard
                ? 'bg-indigo-500 text-white border-indigo-400'
                : 'bg-[#161f33] border-indigo-400/35 text-indigo-200'
            }`}
          >
            <Keyboard className="w-4 h-4" />
            <span>键盘</span>
          </button>
        </div>

        {/* ==================== COLLAPSIBLE VIRTUAL PC KEYBOARD ==================== */}
        {showKeyboard && (
          <div className="pt-1.5 border-t border-white/[0.07] space-y-2">
            {/* Direct Text Input (Chinese / English / Symbols via phone IME, zero clipboard clobber!) */}
            <div className="flex items-center gap-1.5">
              <input
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSendText();
                  }
                }}
                placeholder="用手机输入法打字直输到电脑光标处…"
                className="flex-1 px-3 py-2 rounded-xl bg-[#080c14] border border-white/12 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
              />
              <button
                onClick={() => setEnterAfterText((v) => !v)}
                className={`px-2.5 py-2 rounded-xl border text-[11px] flex items-center gap-1 shrink-0 ${
                  enterAfterText
                    ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                    : 'bg-white/[0.04] border-white/10 text-slate-400'
                }`}
                title="发送文字后自动按回车"
              >
                <CornerDownLeft className="w-3.5 h-3.5" />
                <span>含回车</span>
              </button>
              <button
                onClick={() => void handleSendText()}
                disabled={!textInput}
                className="px-3.5 py-2 rounded-xl bg-white text-slate-950 disabled:opacity-30 text-xs font-bold flex items-center gap-1 shrink-0 active:scale-95"
              >
                <Send className="w-3.5 h-3.5" />
                <span>输入</span>
              </button>
            </div>

            {/* Quick System Shortcuts */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {QUICK_COMBOS.map((c) => (
                <button
                  key={c.label}
                  onClick={() => void pressVirtualKey(c.key, c.modifiers)}
                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.08] text-[11px] text-sky-200 whitespace-nowrap active:bg-sky-500 active:text-slate-950"
                >
                  {c.label}
                </button>
              ))}
            </div>

            {/* Sticky Modifier Row + F-Keys Toggle */}
            <div className="grid grid-cols-5 gap-1.5 text-[11px]">
              {(['ctrl', 'alt', 'shift', 'win'] as ModKey[]).map((mod) => {
                const on = activeMods.includes(mod);
                return (
                  <button
                    key={mod}
                    onClick={() => toggleMod(mod)}
                    className={`py-2 rounded-lg border uppercase font-bold transition ${
                      on
                        ? 'bg-amber-400 text-slate-950 border-amber-300 shadow'
                        : 'bg-[#141c2e] border-white/10 text-slate-200'
                    }`}
                  >
                    {mod}
                  </button>
                );
              })}
              <button
                onClick={() => setShowFnRow((v) => !v)}
                className={`py-2 rounded-lg border font-semibold ${
                  showFnRow ? 'bg-sky-500/25 border-sky-400 text-sky-200' : 'bg-[#141c2e] border-white/10 text-slate-300'
                }`}
              >
                F1-12
              </button>
            </div>

            {activeMods.length > 0 && (
              <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-[11px] text-amber-200">
                <span>已锁定组合键：{activeMods.map((m) => m.toUpperCase()).join(' + ')} + 点击任意字母/按键</span>
                <button onClick={() => setActiveMods([])} className="flex items-center gap-0.5 text-amber-300">
                  <RotateCcw className="w-3 h-3" />
                  <span>清除</span>
                </button>
              </div>
            )}

            {/* Optional F1 ~ F12 Row */}
            {showFnRow && (
              <div className="grid grid-cols-6 gap-1 text-[11px]">
                {Array.from({ length: 12 }, (_, i) => `F${i + 1}`).map((fk) => (
                  <button
                    key={fk}
                    onClick={() => void pressVirtualKey(fk.toLowerCase())}
                    className="py-1.5 rounded-lg bg-[#141c2e] border border-white/10 text-slate-200 font-mono active:bg-white/20"
                  >
                    {fk}
                  </button>
                ))}
              </div>
            )}

            {/* Common Special Keys + Arrow Pad */}
            <div className="grid grid-cols-5 gap-1 text-[11px]">
              {SPECIAL_KEYS.map((sk) => (
                <button
                  key={sk.key}
                  onClick={() => void pressVirtualKey(sk.key)}
                  className="py-2 rounded-lg bg-[#141c2e] border border-white/10 text-slate-200 font-medium active:bg-white/20 truncate px-1"
                >
                  {sk.label}
                </button>
              ))}
            </div>

            {/* Arrow Keys + Common Combo Letters */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar flex-1">
                {['A', 'C', 'V', 'X', 'Z', 'S', 'F', 'W', 'T', 'R'].map((ch) => (
                  <button
                    key={ch}
                    onClick={() => void pressVirtualKey(ch.toLowerCase())}
                    className="w-8 h-8 rounded-lg bg-white/[0.05] border border-white/10 text-xs font-mono font-bold text-slate-200 shrink-0 active:bg-sky-400 active:text-slate-950"
                  >
                    {ch}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => void pressVirtualKey('left')}
                  className="w-8 h-8 rounded-lg bg-[#162036] border border-white/10 flex items-center justify-center active:bg-white/20"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={() => void pressVirtualKey('up')}
                  className="w-8 h-8 rounded-lg bg-[#162036] border border-white/10 flex items-center justify-center active:bg-white/20"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  onClick={() => void pressVirtualKey('down')}
                  className="w-8 h-8 rounded-lg bg-[#162036] border border-white/10 flex items-center justify-center active:bg-white/20"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  onClick={() => void pressVirtualKey('right')}
                  className="w-8 h-8 rounded-lg bg-[#162036] border border-white/10 flex items-center justify-center active:bg-white/20"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
