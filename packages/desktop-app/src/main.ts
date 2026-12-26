import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { startBridgeDeckServer, BridgeDeckRuntime } from '@bridgedeck/pc-agent';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let runtime: BridgeDeckRuntime | null = null;
let isQuitting = false;

function resolveAssetPath(...segments: string[]): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, ...segments);
  }
  return path.join(app.getAppPath(), ...segments);
}

function resolveMobileDistDir(): string {
  const packagedPath = path.join(process.resourcesPath, 'mobile-dist');
  if (app.isPackaged && fs.existsSync(packagedPath)) {
    return packagedPath;
  }
  return path.resolve(app.getAppPath(), '../mobile-ui/dist');
}

function resolveDesktopRendererDir(): string {
  const packagedPath = path.join(process.resourcesPath, 'desktop-renderer');
  if (app.isPackaged && fs.existsSync(packagedPath)) {
    return packagedPath;
  }
  return path.join(app.getAppPath(), 'renderer');
}

function resolveAgentBinDir(): string | undefined {
  const packagedPath = path.join(process.resourcesPath, 'agent-bin');
  if (app.isPackaged && fs.existsSync(packagedPath)) {
    return packagedPath;
  }
  return undefined;
}

function createTray(): void {
  const iconPng = resolveAssetPath('assets', 'icon.png');
  const image = fs.existsSync(iconPng) ? nativeImage.createFromPath(iconPng) : nativeImage.createEmpty();
  tray = new Tray(image.resize({ width: 16, height: 16 }));
  tray.setToolTip('BridgeDeck — 手机直连电脑与 AI 遥控台');

  const buildMenu = () =>
    Menu.buildFromTemplate([
      {
        label: '打开 BridgeDeck 控制面板',
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: '开机自动启动',
        type: 'checkbox',
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked });
        },
      },
      { type: 'separator' },
      {
        label: '完全退出 BridgeDeck',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

  tray.setContextMenu(buildMenu());
  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function createWindow(): void {
  const iconPath = resolveAssetPath('assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    title: 'BridgeDeck — 电脑端控制台与应用适配脚本',
    backgroundColor: '#070a10',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  let shown = false;
  const revealWindow = () => {
    if (shown || !mainWindow || mainWindow.isDestroyed()) return;
    shown = true;
    mainWindow.show();
    mainWindow.focus();
  };
  mainWindow.once('ready-to-show', revealWindow);
  setTimeout(revealWindow, 2500);

  if (runtime) {
    void mainWindow.loadURL(`http://127.0.0.1:${runtime.port}/__desktop/index.html`);
  } else {
    const rendererHtml = path.join(resolveDesktopRendererDir(), 'index.html');
    void mainWindow.loadFile(rendererHtml);
  }

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

async function boot(): Promise<void> {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  await app.whenReady();

  runtime = await startBridgeDeckServer({
    mobileDistDir: resolveMobileDistDir(),
    desktopRendererDir: resolveDesktopRendererDir(),
    bundledAgentBinDir: resolveAgentBinDir(),
    electronExePath: process.execPath,
  });

  ipcMain.handle('bd:getBootstrap', async () => {
    if (!runtime) throw new Error('服务尚未初始化');
    return {
      port: runtime.port,
      adminSecret: runtime.adminSecret,
      apiBase: `http://127.0.0.1:${runtime.port}`,
      pairing: await runtime.getPairingBundle(),
    };
  });

  ipcMain.handle('bd:pickFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择要授权给手机访问的电脑文件夹',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('bd:openExternal', async (_ev, url: string) => {
    if (typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'))) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('bd:focusSelf', async () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  createTray();
  createWindow();
}

app.on('before-quit', async () => {
  isQuitting = true;
  if (runtime) {
    await runtime.close();
    runtime = null;
  }
});

boot().catch((err) => {
  console.error('[BridgeDeck Desktop] 启动失败:', err);
  dialog.showErrorBox('BridgeDeck 启动失败', String(err?.message || err));
  app.quit();
});
