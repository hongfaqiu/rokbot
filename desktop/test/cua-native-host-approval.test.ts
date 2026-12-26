import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CuaDriver, type CuaPlatformAdapter } from '../src/main/cua-driver.js';
import { LocalPermissionStore, LocalToolDeniedError } from '../src/main/local-permissions.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockAdapter(): { adapter: CuaPlatformAdapter; clicks: number } {
  const state = { clicks: 0 };
  const adapter: CuaPlatformAdapter = {
    platform: 'win32',
    getDisplays: () => [],
    getPermissions: () => ({ accessibility: 'granted', screenRecording: 'granted', canPrompt: true }),
    openPermissionSettings: async () => true,
    captureScreen: async () => ({ base64: '', width: 1, height: 1, mimeType: 'image/png' }),
    getActiveWindow: async () => null,
    listWindows: async () => [],
    focusWindow: async () => true,
    launchApp: async () => ({ launched: true }),
    getUiTree: async () => ({ nodes: [] }),
    mouseMove: async () => undefined,
    mouseClick: async () => {
      state.clicks += 1;
    },
    mouseDrag: async () => undefined,
    mouseScroll: async () => undefined,
    typeText: async () => undefined,
    pressHotkey: async () => undefined,
    readClipboard: async () => '',
    writeClipboard: async () => undefined,
  };
  return {
    adapter,
    get clicks() {
      return state.clicks;
    },
  };
}

describe('Native CuaDriver single-use Host approval token enforcement', () => {
  it('accepts a single-use rokbot-host-approval token in ask mode, blocks replay, and still hard-blocks never mode', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rokbot-cua-native-appr-'));
    tempDirs.push(dir);
    const permissionStore = new LocalPermissionStore({
      baseDir: path.join(dir, 'local-exec'),
      defaultPermission: 'ask',
    });
    await permissionStore.load();

    const mock = createMockAdapter();
    const driver = new CuaDriver({
      platform: 'win32',
      permissionStore,
      userDataDir: dir,
      adapter: mock.adapter,
    });

    // 1. Without approvalId in ask mode -> LOCAL_TOOL_APPROVAL_REQUIRED
    await expect(driver.executeCommand('cua_click', { x: 10, y: 20 })).rejects.toMatchObject({
      name: 'LocalToolDeniedError',
      code: 'LOCAL_TOOL_APPROVAL_REQUIRED',
    });

    // 2. With a valid Host approval token in ask mode -> allowed once
    const res = await driver.executeCommand('cua_click', {
      x: 10,
      y: 20,
      approvalId: 'rokbot-host-approval:single-use-1',
    });
    expect(res.ok).toBe(true);
    expect(mock.clicks).toBe(1);

    // 3. Replaying the same token -> denied
    await expect(
      driver.executeCommand('cua_click', {
        x: 10,
        y: 20,
        approvalId: 'rokbot-host-approval:single-use-1',
      }),
    ).rejects.toBeInstanceOf(LocalToolDeniedError);
    expect(mock.clicks).toBe(1);

    // 4. Empty suffix token -> still rejected
    await expect(
      driver.executeCommand('cua_click', {
        x: 10,
        y: 20,
        approvalId: 'rokbot-host-approval:',
      }),
    ).rejects.toMatchObject({
      code: 'LOCAL_TOOL_APPROVAL_REQUIRED',
    });

    // 5. In never mode -> even a fresh Host approval token is denied
    await permissionStore.setPermission('never');
    await expect(
      driver.executeCommand('cua_click', {
        x: 10,
        y: 20,
        approvalId: 'rokbot-host-approval:fresh-in-never',
      }),
    ).rejects.toMatchObject({
      code: 'LOCAL_TOOL_DENIED',
    });
    expect(mock.clicks).toBe(1);
  });
});
