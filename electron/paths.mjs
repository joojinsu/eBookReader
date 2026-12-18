/**
 * Runtime path and window state helpers for the Electron desktop shell.
 * Kept free of `electron` imports so it can be unit-tested directly with `node:test`.
 */

import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_WINDOW_STATE = {
  width: 1360,
  height: 880,
  isMaximized: false,
};

export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 640;

/**
 * Resolves `envDir`, `dataDir`, and `windowStateFile` based on how the desktop app is running:
 * - `portable`: `PORTABLE_EXECUTABLE_DIR` is set by electron-builder portable stub
 * - `installed`: packaged non-portable app -> uses OS userData dir
 * - `development`: unpackaged -> uses repository/app root dir
 * `SEOJAE_DATA_DIR` always overrides `dataDir` when non-empty.
 */
export function resolveElectronRuntimePaths({
  isPackaged,
  appDir,
  userDataDir,
  portableExecutableDir,
  env = process.env,
}) {
  const trimmedPortableDir =
    typeof portableExecutableDir === 'string' ? portableExecutableDir.trim() : '';

  let runtimeMode;
  let envDir;

  if (trimmedPortableDir) {
    runtimeMode = 'portable';
    envDir = path.resolve(trimmedPortableDir);
  } else if (isPackaged) {
    runtimeMode = 'installed';
    envDir = path.resolve(userDataDir);
  } else {
    runtimeMode = 'development';
    envDir = path.resolve(appDir);
  }

  const overrideDataDir =
    typeof env?.SEOJAE_DATA_DIR === 'string' ? env.SEOJAE_DATA_DIR.trim() : '';
  const dataDirOverridden = Boolean(overrideDataDir);
  const dataDir = dataDirOverridden
    ? path.resolve(overrideDataDir)
    : path.join(envDir, 'library-data');

  const windowStateFile = path.join(envDir, 'window-state.json');

  return {
    runtimeMode,
    envDir,
    dataDir,
    dataDirOverridden,
    windowStateFile,
  };
}

/**
 * Reads persisted window bounds from disk, clamping dimensions and falling back safely.
 */
export function loadWindowState(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return { ...DEFAULT_WINDOW_STATE };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_WINDOW_STATE };
    }

    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width)
        ? Math.max(MIN_WINDOW_WIDTH, Math.round(parsed.width))
        : DEFAULT_WINDOW_STATE.width;
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height)
        ? Math.max(MIN_WINDOW_HEIGHT, Math.round(parsed.height))
        : DEFAULT_WINDOW_STATE.height;

    const state = {
      width,
      height,
      isMaximized: Boolean(parsed.isMaximized),
    };

    if (typeof parsed.x === 'number' && Number.isFinite(parsed.x)) {
      state.x = Math.round(parsed.x);
    }
    if (typeof parsed.y === 'number' && Number.isFinite(parsed.y)) {
      state.y = Math.round(parsed.y);
    }

    return state;
  } catch {
    return { ...DEFAULT_WINDOW_STATE };
  }
}

/**
 * Persists window bounds atomically to `filePath`.
 */
export function saveWindowState(filePath, state) {
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const sanitized = {
      width:
        typeof state?.width === 'number' && Number.isFinite(state.width)
          ? Math.max(MIN_WINDOW_WIDTH, Math.round(state.width))
          : DEFAULT_WINDOW_STATE.width,
      height:
        typeof state?.height === 'number' && Number.isFinite(state.height)
          ? Math.max(MIN_WINDOW_HEIGHT, Math.round(state.height))
          : DEFAULT_WINDOW_STATE.height,
      isMaximized: Boolean(state?.isMaximized),
      ...(typeof state?.x === 'number' && Number.isFinite(state.x)
        ? { x: Math.round(state.x) }
        : {}),
      ...(typeof state?.y === 'number' && Number.isFinite(state.y)
        ? { y: Math.round(state.y) }
        : {}),
    };
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(sanitized, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Non-fatal: window state persistence failure should never block closing
  }
}
