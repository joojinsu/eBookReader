import { app, BrowserWindow, Menu, dialog, screen, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalAppServer } from '../local-http-server.mjs';
import {
  OCR_MODEL,
  resolveAntigravityCliConfig,
  resolveLocalGeminiConfig,
} from '../local-ocr-api.mjs';
import {
  loadWindowState,
  resolveElectronRuntimePaths,
  saveWindowState,
} from './paths.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isSmokeTest = process.argv.includes('--smoke-test');

let mainWindow = null;
let serverHandle = null;
let runtimePaths = null;
let isQuitting = false;

const gotSingleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function isPointVisibleOnAnyDisplay(x, y, width, height) {
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const area = display.workArea;
    const overlapX = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const overlapY = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
    return overlapX >= 100 && overlapY >= 80;
  });
}

function buildAppMenu(paths, serverUrl) {
  const template = [
    {
      label: '파일',
      submenu: [
        {
          label: '서재 데이터 폴더 열기',
          click: () => {
            fs.mkdirSync(paths.dataDir, { recursive: true });
            void shell.openPath(paths.dataDir);
          },
        },
        {
          label: '.env 설정 폴더 열기',
          click: () => {
            fs.mkdirSync(paths.envDir, { recursive: true });
            void shell.openPath(paths.envDir);
          },
        },
        { type: 'separator' },
        {
          label: '종료',
          accelerator: 'Alt+F4',
          role: 'quit',
        },
      ],
    },
    {
      label: '편집',
      submenu: [
        { label: '실행 취소', role: 'undo' },
        { label: '다시 실행', role: 'redo' },
        { type: 'separator' },
        { label: '잘라내기', role: 'cut' },
        { label: '복사', role: 'copy' },
        { label: '붙여넣기', role: 'paste' },
        { label: '전체 선택', role: 'selectAll' },
      ],
    },
    {
      label: '보기',
      submenu: [
        { label: '새로고침', role: 'reload' },
        { label: '강제 새로고침', role: 'forceReload' },
        { type: 'separator' },
        { label: '확대', role: 'zoomIn' },
        { label: '축소', role: 'zoomOut' },
        { label: '원래 크기', role: 'resetZoom' },
        { type: 'separator' },
        { label: '전체 화면', role: 'togglefullscreen' },
        { label: '개발자 도구', role: 'toggleDevTools' },
      ],
    },
    {
      label: '도움말',
      submenu: [
        {
          label: '서재 정보',
          click: () => {
            const geminiCfg = resolveLocalGeminiConfig(paths.envDir);
            const agyCfg = resolveAntigravityCliConfig(paths.envDir);
            const modeLabel =
              paths.runtimeMode === 'portable'
                ? '포터블 (Portable)'
                : paths.runtimeMode === 'installed'
                  ? '설치형 (Installed)'
                  : '개발 모드 (Development)';
            const detail = [
              `버전: ${app.getVersion()}`,
              `실행 모드: ${modeLabel}`,
              `로컬 서버: ${serverUrl}`,
              `서재 데이터: ${paths.dataDir}`,
              `.env 폴더: ${paths.envDir}`,
              `Gemini API OCR: ${geminiCfg.apiKey ? `사용 가능 (${OCR_MODEL})` : '미설정'}`,
              `Antigravity CLI: ${agyCfg.available ? '사용 가능' : '미감지'}`,
            ].join('\n');

            if (mainWindow && !mainWindow.isDestroyed()) {
              void dialog.showMessageBox(mainWindow, {
                type: 'info',
                title: '서재 — E-Book 리더 정보',
                message: '서재 — E-Book 리더',
                detail,
                buttons: ['확인'],
              });
            }
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function attachWindowStatePersistence(win, windowStateFile) {
  let saveTimer = null;
  let lastNormalBounds = loadWindowState(windowStateFile);

  const captureBounds = () => {
    if (win.isDestroyed()) return;
    const isMaximized = win.isMaximized();
    if (!isMaximized) {
      const bounds = win.getBounds();
      lastNormalBounds = {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isMaximized: false,
      };
    } else {
      lastNormalBounds = {
        ...lastNormalBounds,
        isMaximized: true,
      };
    }
  };

  const scheduleSave = () => {
    captureBounds();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveWindowState(windowStateFile, lastNormalBounds);
    }, 300);
  };

  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('maximize', scheduleSave);
  win.on('unmaximize', scheduleSave);
  win.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    captureBounds();
    saveWindowState(windowStateFile, lastNormalBounds);
  });
}

async function createDesktopWindow() {
  const appDir = app.getAppPath();
  runtimePaths = resolveElectronRuntimePaths({
    isPackaged: app.isPackaged,
    appDir,
    userDataDir: app.getPath('userData'),
    portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    env: process.env,
  });

  const distDir = path.join(appDir, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error(`Built frontend not found at ${distIndex}. Run "npm run build" first.`);
  }

  serverHandle = await startLocalAppServer({
    mode: 'dist',
    distDir,
    dataDir: runtimePaths.dataDir,
    envDir: runtimePaths.envDir,
    startPort: 4173,
  });

  buildAppMenu(runtimePaths, serverHandle.url);

  const savedBounds = loadWindowState(runtimePaths.windowStateFile);
  const windowOptions = {
    title: '서재 — E-Book 리더',
    width: savedBounds.width,
    height: savedBounds.height,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#f7f5f0',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };

  if (
    typeof savedBounds.x === 'number' &&
    typeof savedBounds.y === 'number' &&
    isPointVisibleOnAnyDisplay(savedBounds.x, savedBounds.y, savedBounds.width, savedBounds.height)
  ) {
    windowOptions.x = savedBounds.x;
    windowOptions.y = savedBounds.y;
  }

  const iconPath = path.join(appDir, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  if (fs.existsSync(iconPath)) {
    windowOptions.icon = iconPath;
  }

  mainWindow = new BrowserWindow(windowOptions);

  // External link & navigation guards
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!serverHandle || !targetUrl.startsWith(serverHandle.url)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  if (!isSmokeTest) {
    attachWindowStatePersistence(mainWindow, runtimePaths.windowStateFile);
    mainWindow.once('ready-to-show', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (savedBounds.isMaximized) {
        mainWindow.maximize();
      }
      mainWindow.show();
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(serverHandle.url);

  if (isSmokeTest) {
    const statusRes = await fetch(`${serverHandle.url}/api/local-storage/status`);
    if (!statusRes.ok) {
      throw new Error(`Local storage status check failed with HTTP ${statusRes.status}`);
    }
    const ttsRes = await fetch(`${serverHandle.url}/api/tts/status`);
    if (!ttsRes.ok) {
      throw new Error(`TTS status check failed with HTTP ${ttsRes.status}`);
    }
    const pageTitle = mainWindow.getTitle();
    if (!pageTitle.includes('서재')) {
      throw new Error(`Unexpected window title during smoke test: ${pageTitle}`);
    }
    console.log(
      'ELECTRON_SMOKE_OK',
      JSON.stringify({
        url: serverHandle.url,
        title: pageTitle,
        runtimeMode: runtimePaths.runtimeMode,
        dataDir: runtimePaths.dataDir,
        envDir: runtimePaths.envDir,
      })
    );
    await shutdownAndExit(0);
  }
}

async function shutdownServer() {
  if (serverHandle) {
    const handle = serverHandle;
    serverHandle = null;
    await handle.close();
  }
}

async function shutdownAndExit(code = 0) {
  isQuitting = true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.destroy();
    mainWindow = null;
  }
  await shutdownServer();
  app.exit(code);
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      await createDesktopWindow();
    } catch (err) {
      console.error('[서재] Desktop startup failed:', err);
      if (isSmokeTest) {
        await shutdownAndExit(1);
        return;
      }
      dialog.showErrorBox(
        '서재 — 실행 오류',
        err instanceof Error ? err.message : String(err)
      );
      await shutdownAndExit(1);
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && !isQuitting) {
      void createDesktopWindow();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    void shutdownServer();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
