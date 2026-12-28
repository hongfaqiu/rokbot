import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CuaDisplayDescriptor, CuaPermissionsDescriptor, DesktopPlatform } from '../../shared/desktop-bridge.js';
import { createOsInputDriver, resolveWindowsVkCode, type OsExecRunner } from '../cua-os-drivers.js';
import type { CredentialStore } from '../credential-store.js';
import type { HostBridge } from '../host-bridge.js';
import { MacOsCuaDaemonClient } from '../macos-cua-daemon.js';
import { findTryCuaDriverBinary, TryCuaDriverClient } from '../trycua-driver-client.js';
import { WindowsCuaWorkerClient } from '../win-cua-worker.js';
import type { LocalPermissionStore } from '../local-permissions.js';
import type { PluginHost } from '../plugin-sdk.js';
import { type CuaWindowDescriptor, type CuaUiNode, type CuaPlatformAdapter, DEFAULT_DISPLAY, runExecFile, launchLinuxApp } from './helpers.js';
import { CuaDriver } from './driver.js';

export function createNullSafeAdapter(platform: DesktopPlatform = 'darwin'): CuaPlatformAdapter {
  let clip = '';
  return {
    platform,
    getDisplays: () => [DEFAULT_DISPLAY],
    getPermissions: () => ({
      accessibility: 'granted',
      screenRecording: 'granted',
      canPrompt: false,
    }),
    openPermissionSettings: async () => false,
    captureScreen: async ({ display, format }) => ({
      base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      width: display?.width ?? 1440,
      height: display?.height ?? 900,
      mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
    }),
    getActiveWindow: async () => ({
      id: 'win-1',
      title: 'RokBot',
      appName: 'RokBot',
      bounds: { x: 0, y: 0, width: 1200, height: 800 },
      isFocused: true,
      isMinimized: false,
    }),
    listWindows: async () => [
      {
        id: 'win-1',
        title: 'RokBot',
        appName: 'RokBot',
        bounds: { x: 0, y: 0, width: 1200, height: 800 },
        isFocused: true,
        isMinimized: false,
      },
    ],
    focusWindow: async () => true,
    launchApp: async ({ appName }) => ({ launched: true, appName }),
    getUiTree: async () => ({ appName: 'RokBot', windowTitle: 'RokBot', nodes: [] }),
    mouseMove: async () => undefined,
    mouseClick: async () => undefined,
    mouseDrag: async () => undefined,
    mouseScroll: async () => undefined,
    typeText: async () => undefined,
    hotkey: async () => undefined,
    clipboardRead: async () => clip,
    clipboardWrite: async (text) => {
      clip = text;
    },
  };
}

export interface ElectronCuaDeps {
  platform: DesktopPlatform;
  screen: {
    getAllDisplays(): Array<{
      id: number;
      label?: string;
      bounds: { x: number; y: number; width: number; height: number };
      scaleFactor: number;
    }>;
    getPrimaryDisplay(): { id: number };
  };
  desktopCapturer?: {
    getSources(opts: {
      types: Array<'screen' | 'window'>;
      thumbnailSize?: { width: number; height: number };
    }): Promise<Array<{ id: string; display_id?: string; thumbnail: { isEmpty(): boolean; toPNG(): Buffer; toJPEG(q: number): Buffer; getSize(): { width: number; height: number } } }>>;
  };
  systemPreferences?: {
    getMediaAccessStatus?: (mediaType: 'screen' | 'microphone' | 'camera') => string;
    isTrustedAccessibilityClient?: (prompt: boolean) => boolean;
  };
  clipboard: {
    readText(): string | Promise<string>;
    writeText(text: string): void | Promise<void>;
  };
  shell: {
    openExternal(url: string): Promise<void>;
  };
  osExecRunner?: OsExecRunner;
  /** Delay before restoring the previous clipboard after a paste fallback. */
  clipboardPasteRestoreDelayMs?: number;
  /** Explicit trycua/cua `cua-driver` binary path override. */
  tryCuaDriverBin?: string | null;
  /** Explicit `TryCuaDriverClient` instance (used for testing / DI). */
  tryCuaClient?: TryCuaDriverClient | null;
}

export function findBundledTryCuaDriverCandidates(): string[] {
  const exe = process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver';
  const resPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  return [
    resPath ? path.join(resPath, 'app.asar.unpacked', 'assets', 'bin', exe) : '',
    resPath ? path.join(resPath, 'assets', 'bin', exe) : '',
    path.join(process.cwd(), 'assets', 'bin', exe),
    path.join(process.cwd(), 'desktop', 'assets', 'bin', exe),
  ].filter(Boolean);
}

export function findBundledMacOsCuaHelper(): string | null {
  if (process.platform !== 'darwin') return null;
  const resPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  const candidates = [
    process.env.ROKBOT_MACOS_CUA_HELPER || '',
    resPath ? path.join(resPath, 'app.asar.unpacked', 'assets', 'bin', 'rokbot-cua-helper') : '',
    resPath ? path.join(resPath, 'assets', 'bin', 'rokbot-cua-helper') : '',
    path.join(process.cwd(), 'assets', 'bin', 'rokbot-cua-helper'),
    path.join(process.cwd(), 'desktop', 'assets', 'bin', 'rokbot-cua-helper'),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fsSync.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

export function createElectronPlatformAdapter(deps: ElectronCuaDeps): CuaPlatformAdapter {
  const osInput = createOsInputDriver(deps.platform, deps.osExecRunner);
  const macHelper = deps.platform === 'darwin' && !deps.osExecRunner ? findBundledMacOsCuaHelper() : null;
  const macDaemon = macHelper ? new MacOsCuaDaemonClient(macHelper) : null;
  const winWorker = deps.platform === 'win32' && !deps.osExecRunner ? new WindowsCuaWorkerClient('powershell') : null;
  const tryCuaClient: TryCuaDriverClient | null = (() => {
    if (deps.tryCuaClient !== undefined) return deps.tryCuaClient;
    if (deps.tryCuaDriverBin) return new TryCuaDriverClient(deps.tryCuaDriverBin);
    if (deps.tryCuaDriverBin === null) return null;
    if (deps.osExecRunner) return null;
    const bin = findTryCuaDriverBinary(findBundledTryCuaDriverCandidates());
    return bin ? new TryCuaDriverClient(bin) : null;
  })();

  const callMacDaemon = async (
    cmd: string,
    flags: Record<string, string | number | boolean | undefined>,
    timeoutMs = 10_000,
  ): Promise<Record<string, unknown> | null> => {
    if (!macDaemon) return null;
    try {
      const resp = await macDaemon.call(cmd, flags, timeoutMs);
      return resp?.ok === true ? resp : null;
    } catch {
      return null;
    }
  };

  const getDisplays = (): CuaDisplayDescriptor[] => {
    const primaryId = deps.screen.getPrimaryDisplay().id;
    return deps.screen.getAllDisplays().map((d, idx) => ({
      id: String(d.id || `display-${idx + 1}`),
      name: d.label || `Display ${idx + 1}`,
      width: Math.max(1, Math.round(d.bounds.width)),
      height: Math.max(1, Math.round(d.bounds.height)),
      scaleFactor: d.scaleFactor || 1,
      x: Math.round(d.bounds.x),
      y: Math.round(d.bounds.y),
      isPrimary: d.id === primaryId || idx === 0,
    }));
  };

  const getPermissions = async (): Promise<CuaPermissionsDescriptor> => {
    const base: CuaPermissionsDescriptor =
      deps.platform === 'darwin' && deps.systemPreferences
        ? (() => {
            const srRaw = deps.systemPreferences.getMediaAccessStatus?.('screen') ?? 'not-determined';
            const screenRecording =
              srRaw === 'granted' || srRaw === 'denied' || srRaw === 'not-determined'
                ? srRaw
                : 'not-determined';
            const ax = deps.systemPreferences.isTrustedAccessibilityClient?.(false) ? 'granted' : 'denied';
            return {
              accessibility: ax,
              screenRecording,
              canPrompt: true,
            };
          })()
        : {
            accessibility: 'granted',
            screenRecording: 'granted',
            canPrompt: false,
          };

    if (tryCuaClient && deps.platform === 'darwin') {
      try {
        const res = await tryCuaClient.callTool('check_permissions', {}, { timeoutMs: 4000 });
        if (res.ok && res.structured) {
          const ax =
            base.accessibility === 'granted' || res.structured.accessibility === true
              ? 'granted'
              : base.accessibility;
          const sr =
            base.screenRecording === 'granted' || res.structured.screen_recording === true
              ? 'granted'
              : base.screenRecording;
          return { ...base, accessibility: ax, screenRecording: sr };
        }
      } catch {
        // ignore and return Electron base status
      }
    }
    return base;
  };

  return {
    platform: deps.platform,
    engine: tryCuaClient
      ? 'trycua-driver'
      : macHelper
        ? 'screen-capture-kit'
        : deps.platform === 'darwin'
          ? 'electron-cgevent'
          : deps.platform === 'win32'
            ? 'win32-sendinput'
            : 'x11-xdotool',
    ...(tryCuaClient ? { capabilities: ['trycua-driver', 'background-cua'] } : {}),
    getDisplays,
    getPermissions,
    ...(tryCuaClient
      ? {
          callTryCuaDriver: (tool, args, opts) => tryCuaClient.callTool(tool, args, opts),
          dispose: () => {
            tryCuaClient.dispose();
            macDaemon?.dispose();
            winWorker?.dispose();
          },
        }
      : macDaemon || winWorker
        ? {
            dispose: () => {
              macDaemon?.dispose();
              winWorker?.dispose();
            },
          }
        : {}),
    openPermissionSettings: async (kind) => {
      if (deps.platform === 'darwin') {
        const url =
          kind === 'screenRecording'
            ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
            : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
        await deps.shell.openExternal(url);
        return true;
      }
      return false;
    },
    captureScreen: async ({ display, format, quality, crop, targetWidth }) => {
      const targetDisplay = display ?? getDisplays()[0] ?? DEFAULT_DISPLAY;
      // 0. On macOS, prefer persistent ScreenCaptureKit daemon (supports window, cursor, max-edge & crop natively).
      if (macDaemon) {
        const parsed = await callMacDaemon(
          'screenshot',
          {
            format,
            quality,
            'display-id': targetDisplay.id || undefined,
            crop: crop
              ? `${Math.round(crop.x)},${Math.round(crop.y)},${Math.round(crop.width)},${Math.round(crop.height)}`
              : undefined,
            'target-width': typeof targetWidth === 'number' && targetWidth > 0 ? Math.round(targetWidth) : undefined,
            'max-edge': !crop && !targetWidth ? 1440 : undefined,
          },
          10_000,
        );
        if (parsed && typeof parsed.base64 === 'string' && parsed.base64.length > 0) {
          return {
            base64: parsed.base64,
            width: Number(parsed.width ?? targetDisplay.width),
            height: Number(parsed.height ?? targetDisplay.height),
            mimeType: parsed.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
            ...(parsed.cropBounds ? { cropBounds: parsed.cropBounds as { x: number; y: number; width: number; height: number } } : {}),
          };
        }
      }
      // 1. Try Electron desktopCapturer (capped to 1440px long edge for fast encoding & vision tokens)
      if (deps.desktopCapturer) {
        try {
          const baseW = Math.max(1, Math.round(targetDisplay.width));
          const baseH = Math.max(1, Math.round(targetDisplay.height));
          const cap = Math.max(baseW, baseH) > 1440 ? 1440 / Math.max(baseW, baseH) : 1;
          const sources = await deps.desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: {
              width: Math.max(1, Math.round(baseW * cap)),
              height: Math.max(1, Math.round(baseH * cap)),
            },
          });
          const match =
            sources.find((s) => s.display_id && String(s.display_id) === targetDisplay.id) ??
            sources[0];
          if (match && !match.thumbnail.isEmpty()) {
            const buf = format === 'jpeg' ? match.thumbnail.toJPEG(quality) : match.thumbnail.toPNG();
            const sz = match.thumbnail.getSize();
            return {
              base64: buf.toString('base64'),
              width: sz.width || targetDisplay.width,
              height: sz.height || targetDisplay.height,
              mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
            };
          }
        } catch {
          // fall through to OS capture command
        }
      }

      // 2. OS fallback capture
      const tmpFile = path.join(os.tmpdir(), `rokbot-cua-shot-${Date.now()}.${format === 'jpeg' ? 'jpg' : 'png'}`);
      try {
        if (deps.platform === 'darwin') {
          const rectArg =
            targetDisplay.width > 0 && targetDisplay.height > 0
              ? ['-R', `${targetDisplay.x},${targetDisplay.y},${targetDisplay.width},${targetDisplay.height}`]
              : [];
          await runExecFile('screencapture', ['-x', ...rectArg, '-t', format === 'jpeg' ? 'jpg' : 'png', tmpFile]);
        } else if (deps.platform === 'win32') {
          const fmtEnum = format === 'jpeg' ? 'Jpeg' : 'Png';
          const ps = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size); $bmp.Save('${tmpFile.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::${fmtEnum})`;
          await runExecFile('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')]);
        } else {
          try {
            await runExecFile('grim', [tmpFile]);
          } catch {
            await runExecFile('scrot', [tmpFile]);
          }
        }
        const buf = await fs.readFile(tmpFile);
        return {
          base64: buf.toString('base64'),
          width: targetDisplay.width,
          height: targetDisplay.height,
          mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
        };
      } finally {
        await fs.rm(tmpFile, { force: true }).catch(() => undefined);
      }
    },
    getActiveWindow: async () => {
      if (deps.platform === 'darwin') {
        if (macDaemon) {
          const dResp = await callMacDaemon('active-window', {}, 4000);
          if (dResp && 'window' in dResp) {
            return (dResp.window ?? null) as CuaWindowDescriptor | null;
          }
        }
        const script =
          'tell application "System Events" to set p to first application process whose frontmost is true\n' +
          'set appName to name of p\n' +
          'set winTitle to ""\n' +
          'try\nset winTitle to name of front window of p\nend try\n' +
          'return appName & "\\t" & winTitle';
        const { stdout } = await runExecFile('osascript', ['-e', script]).catch(() => ({ stdout: '' }));
        const [appName = '', title = ''] = stdout.trim().split('\t');
        return {
          id: `win-${appName || 'front'}`,
          appName,
          title,
          bounds: { x: 0, y: 0, width: 1200, height: 800 },
          isFocused: true,
          isMinimized: false,
        };
      }
      if (deps.platform === 'win32') {
        if (winWorker) {
          try {
            const wResp = await winWorker.call({ cmd: 'activeWindow' }, 4000);
            if (wResp.ok === true && 'window' in wResp) {
              return (wResp.window ?? null) as CuaWindowDescriptor | null;
            }
          } catch {
            // fallback below
          }
        }
        const ps =
          '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); $OutputEncoding = [Console]::OutputEncoding; $p = Get-Process | Where-Object {$_.MainWindowTitle -ne ""} | Select-Object -First 1 Id,ProcessName,MainWindowTitle; if ($p) { "$($p.Id)|$($p.ProcessName)|$($p.MainWindowTitle)" }';
        const { stdout } = await runExecFile('powershell', ['-NoProfile', '-Command', ps]).catch(() => ({
          stdout: '',
        }));
        const [pidRaw, appName = '', title = ''] = stdout.trim().split('|');
        return {
          id: `win-${pidRaw || '1'}`,
          appName,
          title,
          pid: Number(pidRaw) || undefined,
          bounds: { x: 0, y: 0, width: 1200, height: 800 },
          isFocused: true,
          isMinimized: false,
        };
      }
      const { stdout } = await runExecFile('xdotool', ['getactivewindow', 'getwindowname']).catch(() => ({
        stdout: '',
      }));
      return {
        id: 'win-active',
        appName: 'X11',
        title: stdout.trim(),
        bounds: { x: 0, y: 0, width: 1200, height: 800 },
        isFocused: true,
        isMinimized: false,
      };
    },
    listWindows: async () => {
      if (tryCuaClient) {
        try {
          const res = await tryCuaClient.callTool('list_windows', {}, { timeoutMs: 5000 });
          const rawWins = res.ok && Array.isArray(res.structured?.windows)
            ? (res.structured.windows as Array<Record<string, unknown>>)
            : null;
          if (rawWins) {
            return rawWins.map((w, i) => {
              const b = (w.bounds && typeof w.bounds === 'object'
                ? (w.bounds as Record<string, unknown>)
                : {}) as Record<string, unknown>;
              const onScreen = w.is_on_screen !== false;
              return {
                id: String(w.window_id ?? w.id ?? `win-${i + 1}`),
                appName: String(w.app_name ?? w.appName ?? ''),
                title: String(w.title ?? ''),
                ...(typeof w.pid === 'number' ? { pid: w.pid } : {}),
                bounds: {
                  x: typeof b.x === 'number' ? b.x : 0,
                  y: typeof b.y === 'number' ? b.y : 0,
                  width: typeof b.width === 'number' ? b.width : 1200,
                  height: typeof b.height === 'number' ? b.height : 800,
                },
                isFocused: Boolean(onScreen && (w.z_index === 0 || w.focused === true)),
                isMinimized: !onScreen,
              };
            });
          }
        } catch {
          // fallback below
        }
      }
      if (deps.platform === 'darwin') {
        if (macDaemon) {
          const dResp = await callMacDaemon('list-windows', {}, 4000);
          if (dResp && Array.isArray(dResp.windows)) {
            return dResp.windows as CuaWindowDescriptor[];
          }
        }
        const script =
          'tell application "System Events"\n' +
          'set out to ""\n' +
          'repeat with p in (every application process whose visible is true)\n' +
          'set aname to name of p\n' +
          'set wtitle to ""\n' +
          'try\nset wtitle to name of front window of p\nend try\n' +
          'set out to out & aname & "\\t" & wtitle & "\\n"\n' +
          'end repeat\n' +
          'return out\n' +
          'end tell';
        const { stdout } = await runExecFile('osascript', ['-e', script]).catch(() => ({ stdout: '' }));
        return stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line, i) => {
            const [appName = '', title = ''] = line.split('\t');
            return {
              id: `win-${i + 1}`,
              appName,
              title,
              bounds: { x: 0, y: 0, width: 1200, height: 800 },
              isFocused: i === 0,
              isMinimized: false,
            };
          });
      }
      if (deps.platform === 'win32') {
        if (winWorker) {
          try {
            const wResp = await winWorker.call({ cmd: 'listWindows' }, 5000);
            if (wResp.ok === true && Array.isArray(wResp.windows)) {
              return wResp.windows as CuaWindowDescriptor[];
            }
          } catch {
            // fallback below
          }
        }
        const ps =
          'Get-Process | Where-Object {$_.MainWindowTitle -ne ""} | ForEach-Object { "$($_.Id)|$($_.ProcessName)|$($_.MainWindowTitle)" }';
        const { stdout } = await runExecFile('powershell', ['-NoProfile', '-Command', ps]).catch(() => ({
          stdout: '',
        }));
        return stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line, i) => {
            const [pidRaw, appName = '', title = ''] = line.split('|');
            return {
              id: `win-${pidRaw || i}`,
              appName,
              title,
              pid: Number(pidRaw) || undefined,
              bounds: { x: 0, y: 0, width: 1200, height: 800 },
              isFocused: i === 0,
              isMinimized: false,
            };
          });
      }
      const { stdout } = await runExecFile('wmctrl', ['-l']).catch(() => ({ stdout: '' }));
      return stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line, i) => {
          const parts = line.trim().split(/\s+/);
          return {
            id: parts[0] || `win-${i}`,
            appName: parts[2] || 'X11',
            title: parts.slice(3).join(' '),
            bounds: { x: 0, y: 0, width: 1200, height: 800 },
            isFocused: i === 0,
            isMinimized: false,
          };
        });
    },
    focusWindow: async ({ windowId, appName, title }) => {
      if (tryCuaClient) {
        try {
          let targetPid: number | undefined;
          let targetWinId: number | undefined =
            windowId && /^\d+$/.test(windowId) ? Number(windowId) : undefined;
          if (!targetWinId && (appName || title || windowId)) {
            const listRes = await tryCuaClient.callTool('list_windows', appName ? { app: appName } : {}, {
              timeoutMs: 4000,
            });
            const rawWins = listRes.ok && Array.isArray(listRes.structured?.windows)
              ? (listRes.structured.windows as Array<Record<string, unknown>>)
              : [];
            const needleTitle = title?.toLowerCase() ?? '';
            const needleApp = appName?.toLowerCase() ?? '';
            const matched = rawWins.find((w) => {
              if (windowId && String(w.window_id ?? '') === windowId) return true;
              const wt = String(w.title ?? '').toLowerCase();
              const wa = String(w.app_name ?? '').toLowerCase();
              if (needleApp && !wa.includes(needleApp)) return false;
              if (needleTitle && !wt.includes(needleTitle)) return false;
              return Boolean(needleApp || needleTitle);
            });
            if (matched) {
              if (typeof matched.pid === 'number') targetPid = matched.pid;
              if (typeof matched.window_id === 'number') targetWinId = matched.window_id;
            }
          }
          if (targetWinId !== undefined || targetPid !== undefined) {
            const focusRes = await tryCuaClient.callTool(
              'bring_to_front',
              {
                ...(targetPid !== undefined ? { pid: targetPid } : {}),
                ...(targetWinId !== undefined ? { window_id: targetWinId } : {}),
              },
              { timeoutMs: 4000 },
            );
            if (focusRes.ok) return true;
          }
        } catch {
          // fallback below
        }
      }
      if (deps.platform === 'darwin') {
        if (macDaemon) {
          const dResp = await callMacDaemon(
            'focus-window',
            { 'window-id': windowId, 'app-name': appName, title },
            4000,
          );
          if (dResp && dResp.focused === true) return true;
        }
        const target = appName || title || '';
        if (!target) return false;
        await runExecFile('osascript', ['-e', `tell application ${JSON.stringify(target)} to activate`]);
        return true;
      }
      if (deps.platform === 'linux' && windowId) {
        await runExecFile('wmctrl', ['-i', '-a', windowId]);
        return true;
      }
      if (deps.platform === 'win32') {
        const needle = (title || appName || '').replace(/'/g, "''");
        if (!needle) return false;
        const ps = [
          `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);' -Name Win32Focus -Namespace RokBot;`,
          `$p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -like "*${needle}*" -or $_.MainWindowTitle -like "*${needle}*") } | Select-Object -First 1;`,
          `if ($p) { [RokBot.Win32Focus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [RokBot.Win32Focus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; 'OK' } else { 'MISS' }`,
        ].join(' ');
        await runExecFile('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')]);
        return true;
      }
      return Boolean(windowId || appName || title);
    },
    launchApp: async ({ appName, path: appPath, args = [] }) => {
      if (tryCuaClient) {
        try {
          const target = appPath || appName || '';
          const res = await tryCuaClient.callTool(
            'launch_app',
            {
              name: target,
              ...(args.length > 0 ? { additional_arguments: args } : {}),
            },
            { timeoutMs: 8000 },
          );
          if (res.ok) {
            const pid = typeof res.structured?.pid === 'number' ? res.structured.pid : undefined;
            return { launched: true, appName: target, ...(pid !== undefined ? { pid } : {}) };
          }
        } catch {
          // fallback below
        }
      }
      if (deps.platform === 'darwin') {
        const target = appPath || appName || '';
        await runExecFile('open', ['-a', target, ...(args.length ? ['--args', ...args] : [])]);
        return { launched: true, appName: target };
      }
      if (deps.platform === 'win32') {
        const target = (appPath || appName || '').replace(/'/g, "''");
        const argList = args.map((a) => `'${String(a).replace(/'/g, "''")}'`).join(', ');
        const ps = argList
          ? `Start-Process -FilePath '${target}' -ArgumentList @(${argList})`
          : `Start-Process -FilePath '${target}'`;
        await runExecFile('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')]);
        return { launched: true, appName: appPath || appName || '' };
      }
      const target = appPath || appName || '';
      return launchLinuxApp(target, args);
    },
    axPress:
      macDaemon || tryCuaClient
        ? async ({ pid, role, title, x, y, elementToken, windowId }) => {
            if (elementToken && tryCuaClient) {
              try {
                const res = await tryCuaClient.callTool(
                  'click',
                  {
                    element_token: elementToken,
                    delivery_mode: 'background',
                    ...(typeof pid === 'number' ? { pid: Math.round(pid) } : {}),
                    ...(windowId && /^\d+$/.test(windowId) ? { window_id: Number(windowId) } : {}),
                  },
                  { timeoutMs: 6_000 },
                );
                if (res.ok) {
                  return {
                    ok: true,
                    pressed: true,
                    detail: res.text,
                  };
                }
                return {
                  ok: false,
                  fallbackRequired: true,
                  detail: res.error ?? res.text ?? 'cua-driver background element click failed',
                };
              } catch (err) {
                return {
                  ok: false,
                  fallbackRequired: true,
                  detail: err instanceof Error ? err.message : String(err),
                };
              }
            }
            if (!macDaemon) {
              return { ok: false, fallbackRequired: true, detail: 'AXPress unavailable without elementToken' };
            }
            try {
              const parsed = await macDaemon.call(
                'ax-press',
                {
                  pid: typeof pid === 'number' ? Math.round(pid) : undefined,
                  role: typeof role === 'string' && role.trim() ? role.trim() : undefined,
                  title: typeof title === 'string' && title.trim() ? title.trim() : undefined,
                  x: typeof x === 'number' ? Math.round(x) : undefined,
                  y: typeof y === 'number' ? Math.round(y) : undefined,
                },
                6_000,
              );
              return {
                ok: Boolean(parsed?.ok),
                pressed: typeof parsed?.pressed === 'boolean' ? parsed.pressed : undefined,
                fallbackRequired: typeof parsed?.fallbackRequired === 'boolean' ? parsed.fallbackRequired : undefined,
                detail: typeof parsed?.reason === 'string' ? parsed.reason : undefined,
                role: typeof parsed?.role === 'string' ? parsed.role : undefined,
                title: typeof parsed?.title === 'string' ? parsed.title : undefined,
              };
            } catch (err) {
              return { ok: false, fallbackRequired: true, detail: err instanceof Error ? err.message : String(err) };
            }
          }
        : undefined,
    cropAndScale: async (base64, mimeType, crop, logicalSize, opts) => {
      try {
        const { nativeImage } = await import('electron');
        const img = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
        if (!img.isEmpty()) {
          const sz = img.getSize();
          const scaleX = sz.width / Math.max(1, logicalSize.width);
          const scaleY = sz.height / Math.max(1, logicalSize.height);
          const cx = Math.max(0, Math.min(sz.width - 1, Math.round(crop.x * scaleX)));
          const cy = Math.max(0, Math.min(sz.height - 1, Math.round(crop.y * scaleY)));
          const cw = Math.max(1, Math.min(sz.width - cx, Math.round(crop.width * scaleX)));
          const ch = Math.max(1, Math.min(sz.height - cy, Math.round(crop.height * scaleY)));
          let cropped = img.crop({ x: cx, y: cy, width: cw, height: ch });
          const targetW = Math.min(2560, Math.max(64, Math.round(opts?.targetWidth ?? Math.max(cw, 1024))));
          const targetH = Math.max(1, Math.round((ch / Math.max(1, cw)) * targetW));
          cropped = cropped.resize({ width: targetW, height: targetH, quality: 'best' });
          const outFmt = opts?.format === 'jpeg' ? 'jpeg' : 'png';
          const outBuf = outFmt === 'jpeg' ? cropped.toJPEG(opts?.quality ?? 90) : cropped.toPNG();
          const outSz = cropped.getSize();
          return {
            base64: outBuf.toString('base64'),
            width: outSz.width || targetW,
            height: outSz.height || targetH,
            mimeType: outFmt === 'jpeg' ? 'image/jpeg' : 'image/png',
            cropApplied: true,
          };
        }
      } catch {
        // Fallback below if running outside Electron runtime
      }
      return {
        base64,
        width: logicalSize.width,
        height: logicalSize.height,
        mimeType,
        cropApplied: false,
      };
    },
    getUiTree: async ({ maxDepth, maxNodes }) => {
      if (macDaemon) {
        const parsed = await callMacDaemon(
          'ui-tree',
          { 'max-depth': maxDepth, 'max-nodes': maxNodes },
          8_000,
        );
        if (parsed && Array.isArray(parsed.nodes)) {
          return {
            appName: String(parsed.appName ?? ''),
            windowTitle: String(parsed.windowTitle ?? ''),
            nodes: parsed.nodes as CuaUiNode[],
          };
        }
      }
      if (deps.platform === 'win32' && winWorker) {
        try {
          const wResp = await winWorker.call({ cmd: 'uiTree', maxDepth, maxNodes }, 8_000);
          if (wResp.ok === true && Array.isArray(wResp.nodes)) {
            return {
              appName: String(wResp.appName ?? ''),
              windowTitle: String(wResp.windowTitle ?? ''),
              nodes: wResp.nodes as CuaUiNode[],
            };
          }
        } catch {
          // fall through
        }
      }
      if (deps.platform === 'darwin') {
        const script =
          `tell application "System Events"\n` +
          `set p to first application process whose frontmost is true\n` +
          `set aname to name of p\n` +
          `set wname to ""\n` +
          `try\nset wname to name of front window of p\nend try\n` +
          `set elems to every UI element of front window of p\n` +
          `set out to aname & "\\n" & wname & "\\n"\n` +
          `set cnt to 0\n` +
          `repeat with el in elems\n` +
          `if cnt >= ${maxNodes} then exit repeat\n` +
          `set r to ""\n` +
          `set t to ""\n` +
          `try\nset r to role of el\nend try\n` +
          `try\nset t to title of el\nend try\n` +
          `set out to out & r & "\\t" & t & "\\n"\n` +
          `set cnt to cnt + 1\n` +
          `end repeat\n` +
          `return out\n` +
          `end tell`;
        const { stdout } = await runExecFile('osascript', ['-e', script]).catch(() => ({ stdout: '' }));
        const lines = stdout.split(/\r?\n/);
        const appName = lines[0] ?? '';
        const windowTitle = lines[1] ?? '';
        const nodes: CuaUiNode[] = lines
          .slice(2)
          .filter(Boolean)
          .map((l) => {
            const [role = 'AXUnknown', title = ''] = l.split('\t');
            return { role, ...(title ? { title } : {}) };
          });
        return { appName, windowTitle, nodes, maxDepth };
      }
      return { appName: '', windowTitle: '', nodes: [] };
    },
    mouseMove: async (x, y) => {
      if (macDaemon && (await callMacDaemon('mouse-move', { x: Math.round(x), y: Math.round(y) }))) return;
      if (winWorker) {
        try {
          const r = await winWorker.call({ cmd: 'mouseMove', x: Math.round(x), y: Math.round(y) });
          if (r.ok === true) return;
        } catch { /* fallback */ }
      }
      await osInput.execute({ type: 'mouseMove', x, y });
    },
    mouseClick: async (x, y, button, clickCount) => {
      if (macDaemon && (await callMacDaemon('mouse-click', { x: Math.round(x), y: Math.round(y), button, count: clickCount }))) return;
      if (winWorker) {
        try {
          const r = await winWorker.call({ cmd: 'mouseClick', x: Math.round(x), y: Math.round(y), button, count: clickCount });
          if (r.ok === true) return;
        } catch { /* fallback */ }
      }
      await osInput.execute({ type: 'mouseClick', x, y, button, clickCount });
    },
    mouseDrag: async (fromX, fromY, toX, toY, button, durationMs) => {
      if (
        macDaemon &&
        (await callMacDaemon(
          'mouse-drag',
          {
            'from-x': Math.round(fromX),
            'from-y': Math.round(fromY),
            'to-x': Math.round(toX),
            'to-y': Math.round(toY),
            button,
            'duration-ms': Math.min(5000, Math.max(0, Math.round(durationMs))),
          },
          8000 + durationMs,
        ))
      ) {
        return;
      }
      if (winWorker) {
        try {
          const r = await winWorker.call(
            {
              cmd: 'mouseDrag',
              fromX: Math.round(fromX),
              fromY: Math.round(fromY),
              toX: Math.round(toX),
              toY: Math.round(toY),
              button,
              durationMs: Math.min(5000, Math.max(0, Math.round(durationMs))),
            },
            8000 + durationMs,
          );
          if (r.ok === true) return;
        } catch { /* fallback */ }
      }
      await osInput.execute({ type: 'mouseDrag', fromX, fromY, toX, toY, button, durationMs });
    },
    mouseScroll: async (x, y, deltaX, deltaY) => {
      if (
        macDaemon &&
        (await callMacDaemon('mouse-scroll', {
          x: Math.round(x),
          y: Math.round(y),
          'delta-x': Math.round(deltaX),
          'delta-y': Math.round(deltaY),
        }))
      ) {
        return;
      }
      if (winWorker) {
        try {
          const r = await winWorker.call({
            cmd: 'mouseScroll',
            x: Math.round(x),
            y: Math.round(y),
            deltaX: Math.round(deltaX),
            deltaY: Math.round(deltaY),
          });
          if (r.ok === true) return;
        } catch { /* fallback */ }
      }
      await osInput.execute({ type: 'mouseScroll', x, y, deltaX, deltaY });
    },
    typeText: async (text, delayMs) => {
      if (macDaemon) {
        const dResp = await callMacDaemon(
          'type-text',
          {
            'text-b64': Buffer.from(text, 'utf8').toString('base64'),
            'delay-ms': Math.min(200, Math.max(0, Math.round(delayMs))),
          },
          Math.max(8000, 4000 + text.length * Math.min(200, Math.max(1, delayMs))),
        );
        if (dResp) {
          return dResp.method === 'clipboard-paste' ? { method: 'clipboard-paste' as const } : undefined;
        }
      }
      if (winWorker) {
        try {
          const r = await winWorker.call({
            cmd: 'typeText',
            textB64: Buffer.from(text, 'utf8').toString('base64'),
            delayMs: Math.min(200, Math.max(0, Math.round(delayMs))),
          });
          if (r.ok === true) return;
        } catch { /* fallback */ }
      }
      // xdotool type only handles characters in the current keyboard mapping
      // and fails on multi-byte text (verified on KDE Wayland: Chinese input
      // errors with "Invalid multi-byte sequence"). On Linux, route any
      // non-ASCII text through clipboard + ctrl+v instead, which pastes
      // Unicode intact into regular GUI apps. Terminals that expect
      // ctrl+shift+v are a known boundary; no app detection is attempted.
      if (deps.platform !== 'linux' || !/[^\x00-\x7F]/.test(text)) {
        await osInput.execute({ type: 'typeText', text, delayMs });
        return deps.platform === 'linux' ? { method: 'xdotool' as const } : undefined;
      }
      let previous: string;
      try {
        previous = await deps.clipboard.readText();
      } catch (err) {
        throw new Error(
          `type_text clipboard paste fallback failed reading current clipboard: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        await deps.clipboard.writeText(text);
      } catch (err) {
        throw new Error(
          `type_text clipboard paste fallback failed writing clipboard: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Only a non-empty previous text can be restored faithfully: an empty
      // read may mean an empty clipboard or non-text content (e.g. an
      // image), and writing '' back would destroy the latter. In that case
      // the pasted text stays on the clipboard.
      const restorePrevious = async (): Promise<void> => {
        if (!previous) return;
        const restoreDelayMs = Math.min(
          2000,
          Math.max(0, Math.round(deps.clipboardPasteRestoreDelayMs ?? 200)),
        );
        if (restoreDelayMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, restoreDelayMs));
        }
        await deps.clipboard.writeText(previous);
      };
      try {
        await osInput.execute({ type: 'hotkey', keys: ['ctrl', 'v'] });
      } catch (err) {
        await restorePrevious().catch(() => undefined);
        throw new Error(
          `type_text clipboard paste fallback failed sending ctrl+v: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        await restorePrevious();
      } catch (err) {
        throw new Error(
          `type_text paste was sent but restoring the previous clipboard failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return { method: 'clipboard-paste' as const };
    },
    hotkey: async (keys) => {
      if (macDaemon && (await callMacDaemon('hotkey', { keys: keys.join(',') }))) return;
      if (winWorker) {
        try {
          const vks = keys.map((k) => resolveWindowsVkCode(k));
          const r = await winWorker.call({ cmd: 'hotkey', vks });
          if (r.ok === true) return;
        } catch { /* fallback */ }
      }
      await osInput.execute({ type: 'hotkey', keys });
    },
    clipboardRead: async () => await deps.clipboard.readText(),
    clipboardWrite: async (text) => {
      await deps.clipboard.writeText(text);
    },
  };
}

export interface CuaHostRelayOptions {
  driver: CuaDriver;
  hostBridge: HostBridge;
  store: CredentialStore;
  machineId: string;
  label?: string;
  pollIntervalMs?: number;
  /** HTTP long-poll hold duration in ms (default 25000; 0 disables long-poll). */
  longPollMs?: number;
  permissionStore?: LocalPermissionStore;
  pluginHost?: PluginHost;
  userDataDir?: string;
  enableLegacyBridge?: boolean;
  onUnauthorized?: (accountId: string) => void;
  getDesktopMeta?: () => {
    appVersion: string;
    updateChannel?: string;
    updateState?: string;
    updateProgress?: number;
    latestVersion?: string;
  };
  onRemoteUpdateCommand?: (cmd: Record<string, unknown>) => void;
}

export type DesktopLocalToolPermission = 'ask' | 'always' | 'never';

export interface HostLocalToolPermissionSettings {
  localToolPermission?: unknown;
  localToolPermissionByMachineId?: Record<string, unknown>;
}

export function isValidLocalToolPermission(v: unknown): v is DesktopLocalToolPermission {
  return v === 'ask' || v === 'always' || v === 'never';
}

export const FORBIDDEN_MACHINE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
