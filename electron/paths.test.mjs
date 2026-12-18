import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_WINDOW_STATE,
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  resolveElectronRuntimePaths,
  saveWindowState,
} from './paths.mjs';

test('resolveElectronRuntimePaths selects development mode when unpackaged', () => {
  const appDir = path.join(os.tmpdir(), 'seojae-app-dev');
  const userDataDir = path.join(os.tmpdir(), 'seojae-user-data');

  const resolved = resolveElectronRuntimePaths({
    isPackaged: false,
    appDir,
    userDataDir,
    portableExecutableDir: '',
    env: {},
  });

  assert.equal(resolved.runtimeMode, 'development');
  assert.equal(resolved.envDir, path.resolve(appDir));
  assert.equal(resolved.dataDir, path.join(path.resolve(appDir), 'library-data'));
  assert.equal(resolved.dataDirOverridden, false);
  assert.equal(resolved.windowStateFile, path.join(path.resolve(appDir), 'window-state.json'));
});

test('resolveElectronRuntimePaths selects installed mode with userDataDir when packaged', () => {
  const appDir = path.join(os.tmpdir(), 'seojae-program-files');
  const userDataDir = path.join(os.tmpdir(), 'seojae-appdata');

  const resolved = resolveElectronRuntimePaths({
    isPackaged: true,
    appDir,
    userDataDir,
    portableExecutableDir: undefined,
    env: {},
  });

  assert.equal(resolved.runtimeMode, 'installed');
  assert.equal(resolved.envDir, path.resolve(userDataDir));
  assert.equal(resolved.dataDir, path.join(path.resolve(userDataDir), 'library-data'));
  assert.equal(resolved.dataDirOverridden, false);
  assert.equal(resolved.windowStateFile, path.join(path.resolve(userDataDir), 'window-state.json'));
});

test('resolveElectronRuntimePaths prioritizes portableExecutableDir and SEOJAE_DATA_DIR override', () => {
  const appDir = path.join(os.tmpdir(), 'seojae-asar');
  const userDataDir = path.join(os.tmpdir(), 'seojae-appdata');
  const portableDir = path.join(os.tmpdir(), 'seojae-usb');
  const customDataDir = path.join(os.tmpdir(), 'seojae-custom-library');

  const portableResolved = resolveElectronRuntimePaths({
    isPackaged: true,
    appDir,
    userDataDir,
    portableExecutableDir: portableDir,
    env: {},
  });

  assert.equal(portableResolved.runtimeMode, 'portable');
  assert.equal(portableResolved.envDir, path.resolve(portableDir));
  assert.equal(portableResolved.dataDir, path.join(path.resolve(portableDir), 'library-data'));
  assert.equal(portableResolved.dataDirOverridden, false);

  const overridden = resolveElectronRuntimePaths({
    isPackaged: true,
    appDir,
    userDataDir,
    portableExecutableDir: portableDir,
    env: { SEOJAE_DATA_DIR: customDataDir },
  });

  assert.equal(overridden.runtimeMode, 'portable');
  assert.equal(overridden.envDir, path.resolve(portableDir));
  assert.equal(overridden.dataDir, path.resolve(customDataDir));
  assert.equal(overridden.dataDirOverridden, true);
});

test('loadWindowState and saveWindowState round-trip, clamp bounds, and handle corrupt files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seojae-win-state-'));
  const stateFile = path.join(tmpDir, 'nested', 'window-state.json');

  try {
    // Missing file -> defaults
    assert.deepEqual(loadWindowState(stateFile), DEFAULT_WINDOW_STATE);

    // Save with small dimensions -> clamped to minimums
    saveWindowState(stateFile, {
      x: 120.4,
      y: 80.7,
      width: 400,
      height: 300,
      isMaximized: true,
    });
    assert.deepEqual(loadWindowState(stateFile), {
      x: 120,
      y: 81,
      width: MIN_WINDOW_WIDTH,
      height: MIN_WINDOW_HEIGHT,
      isMaximized: true,
    });

    // Corrupt JSON -> defaults
    fs.writeFileSync(stateFile, '{not valid json', 'utf-8');
    assert.deepEqual(loadWindowState(stateFile), DEFAULT_WINDOW_STATE);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
