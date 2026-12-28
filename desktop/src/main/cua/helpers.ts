import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CuaDisplayDescriptor, CuaDriverSnapshot, CuaPermissionsDescriptor, DesktopPlatform } from '../../shared/desktop-bridge.js';
import type { TryCuaCallResult } from '../trycua-driver-client.js';
import type { LocalPermissionStore } from '../local-permissions.js';

export const execFileAsync = promisify(execFile);

export const CUA_PLUGIN_ID = 'cua-driver' as const;

export const CUA_CAPABILITIES = [
  'cua',
  'cua-v2',
  'screen',
  'input',
  'accessibility',
  'clipboard',
  'windows',
] as const;

export const CUA_TOOL_NAMES = [
  'cua_displays',
  'cua_active_window',
  'cua_list_windows',
  'cua_focus_window',
  'cua_launch_app',
  'cua_screenshot',
  'cua_observe',
  'cua_zoom',
  'cua_act',
  'cua_ax_press',
  'cua_permissions',
  'cua_ui_tree',
  'cua_mouse_move',
  'cua_click',
  'cua_drag',
  'cua_scroll',
  'cua_type_text',
  'cua_hotkey',
  'cua_clipboard_read',
  'cua_clipboard_write',
  'cua_wait',
  'cua_batch',
  'cua_driver_call',
  'local_exec',
] as const;

export const CUA_BATCH_ALLOWED_TOOLS = new Set([
  'cua_click',
  'cua_double_click',
  'cua_right_click',
  'cua_mouse_move',
  'cua_drag',
  'cua_scroll',
  'cua_type_text',
  'cua_hotkey',
  'cua_wait',
  'cua_focus_window',
  'cua_launch_app',
  'cua_ax_press',
]);

export function computeScreenByteDiffRatio(
  prevBase64: string,
  nextBase64: string,
  byteThreshold = 8,
  samples = 1024,
): number {
  if (!prevBase64 && !nextBase64) return 0;
  if (!prevBase64 || !nextBase64) return 1;
  if (prevBase64 === nextBase64) return 0;
  const prev = Buffer.from(prevBase64, 'base64');
  const next = Buffer.from(nextBase64, 'base64');
  if (prev.length === 0 && next.length === 0) return 0;
  if (prev.length === 0 || next.length === 0) return 1;
  const sizeDiff = Math.abs(prev.length - next.length) / Math.max(prev.length, next.length);
  if (sizeDiff > 0.015) return Math.min(1, sizeDiff + 0.05);
  const count = Math.max(16, Math.min(samples, prev.length, next.length));
  const stepP = prev.length / count;
  const stepN = next.length / count;
  let changed = 0;
  for (let i = 0; i < count; i++) {
    const a = prev[Math.min(prev.length - 1, Math.floor(i * stepP))] ?? 0;
    const b = next[Math.min(next.length - 1, Math.floor(i * stepN))] ?? 0;
    if (Math.abs(a - b) > byteThreshold) changed += 1;
  }
  return changed / count;
}

export interface CuaWindowDescriptor {
  id: string;
  title: string;
  appName: string;
  pid?: number;
  bounds: { x: number; y: number; width: number; height: number };
  isFocused: boolean;
  isMinimized: boolean;
}

export interface CuaUiNode {
  role: string;
  title?: string;
  value?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  children?: CuaUiNode[];
}

export interface CuaScreenshotResult {
  ok: boolean;
  action: 'screenshot';
  screenshotBase64: string;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  scaleFactor: number;
  displayId: string;
  durationMs: number;
}

export type CuaTypeTextMethod = 'xdotool' | 'clipboard-paste';

export interface CuaTypeTextResult {
  method?: CuaTypeTextMethod;
}

export interface CuaPlatformAdapter {
  platform: DesktopPlatform;
  engine?: string;
  capabilities?: string[];
  getDisplays(): Promise<CuaDisplayDescriptor[]> | CuaDisplayDescriptor[];
  getPermissions(): Promise<CuaPermissionsDescriptor> | CuaPermissionsDescriptor;
  openPermissionSettings(kind: 'screenRecording' | 'accessibility'): Promise<boolean>;
  captureScreen(opts: {
    display?: CuaDisplayDescriptor;
    format: 'png' | 'jpeg';
    quality: number;
    crop?: { x: number; y: number; width: number; height: number };
    targetWidth?: number;
  }): Promise<{ base64: string; width: number; height: number; mimeType: 'image/png' | 'image/jpeg'; cropBounds?: { x: number; y: number; width: number; height: number } }>;
  axPress?(opts: {
    pid?: number;
    role?: string;
    title?: string;
    x?: number;
    y?: number;
    elementToken?: string;
    windowId?: string;
  }): Promise<{ ok: boolean; pressed?: boolean; fallbackRequired?: boolean; detail?: string; role?: string; title?: string }>;
  callTryCuaDriver?(
    tool: string,
    args: Record<string, unknown>,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<TryCuaCallResult>;
  dispose?(): void;
  cropAndScale?(
    base64: string,
    mimeType: 'image/png' | 'image/jpeg',
    crop: { x: number; y: number; width: number; height: number },
    logicalSize: { width: number; height: number },
    opts?: { targetWidth?: number; format?: 'png' | 'jpeg'; quality?: number },
  ): Promise<{ base64: string; width: number; height: number; mimeType: 'image/png' | 'image/jpeg'; cropApplied: boolean }>;
  getActiveWindow(): Promise<CuaWindowDescriptor | null>;
  listWindows(): Promise<CuaWindowDescriptor[]>;
  focusWindow(target: { windowId?: string; appName?: string; title?: string }): Promise<boolean>;
  launchApp(target: { appName?: string; path?: string; args?: string[] }): Promise<{ launched: boolean; appName?: string; pid?: number; command?: string }>;
  getUiTree(opts: { maxDepth: number; maxNodes: number }): Promise<{ appName: string; windowTitle: string; nodes: CuaUiNode[] }>;
  mouseMove(x: number, y: number): Promise<void>;
  mouseClick(x: number, y: number, button: 'left' | 'right' | 'middle', clickCount: 1 | 2 | 3): Promise<void>;
  mouseDrag(fromX: number, fromY: number, toX: number, toY: number, button: 'left' | 'right', durationMs: number): Promise<void>;
  mouseScroll(x: number, y: number, deltaX: number, deltaY: number): Promise<void>;
  typeText(text: string, delayMs: number): Promise<CuaTypeTextResult | void>;
  hotkey(keys: string[]): Promise<void>;
  clipboardRead(): Promise<string>;
  clipboardWrite(text: string): Promise<void>;
}

export interface CuaDriverOptions {
  platform?: DesktopPlatform;
  machineId?: string;
  version?: string;
  enabled?: boolean;
  maxActionLog?: number;
  maxTextLength?: number;
  adapter?: CuaPlatformAdapter;
  permissionStore?: LocalPermissionStore;
  userDataDir?: string;
  onStatusChange?: (snapshot: CuaDriverSnapshot) => void;
}

export const DEFAULT_DISPLAY: CuaDisplayDescriptor = {
  id: 'display-1',
  name: 'Primary Display',
  width: 1440,
  height: 900,
  scaleFactor: 1,
  x: 0,
  y: 0,
  isPrimary: true,
};

export const BLOCKED_HOTKEY_COMBOS = new Set([
  'cmd+q',
  'meta+q',
  'alt+f4',
  'ctrl+alt+delete',
  'ctrl+alt+del',
]);

export async function runExecFile(
  file: string,
  args: string[],
  timeoutMs = 8000,
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(file, args, {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
}

export interface LinuxLaunchOptions {
  /** How long the spawned process must stay alive before launch counts as verified. */
  verifyMs?: number;
  env?: NodeJS.ProcessEnv;
  /** Override XDG applications dirs (tests). */
  applicationsDirs?: string[];
}

export const LINUX_LAUNCH_VERIFY_MS = 1500;

export function parseDesktopExec(execLine: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  let hasCurrent = false;
  for (let i = 0; i < execLine.length; i += 1) {
    const ch = execLine[i]!;
    if (ch === '\\' && i + 1 < execLine.length) {
      current += execLine[i + 1];
      hasCurrent = true;
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
      hasCurrent = true;
    } else if (!inQuotes && /\s/.test(ch)) {
      if (hasCurrent) {
        tokens.push(current);
        current = '';
        hasCurrent = false;
      }
    } else {
      current += ch;
      hasCurrent = true;
    }
  }
  if (hasCurrent) tokens.push(current);
  return tokens
    .map((t) => (t === '%%' ? '%' : t))
    .filter((t) => !/^%[fFuUdDnNickvm]$/.test(t));
}

export function linuxApplicationsDirs(env: NodeJS.ProcessEnv): string[] {
  const dirs: string[] = [];
  const dataHome = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  dirs.push(path.join(dataHome, 'applications'));
  const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
  for (const d of dataDirs) dirs.push(path.join(d, 'applications'));
  return [...new Set(dirs)];
}

export function resolveDesktopEntryArgv(
  target: string,
  env: NodeJS.ProcessEnv,
  applicationsDirs?: string[],
): string[] | null {
  const fileNames = target.endsWith('.desktop') ? [target] : [`${target}.desktop`];
  const candidates: string[] = [];
  if (target.includes('/')) candidates.push(target);
  for (const dir of applicationsDirs ?? linuxApplicationsDirs(env)) {
    for (const name of fileNames) candidates.push(path.join(dir, name));
  }
  for (const file of candidates) {
    let content: string;
    try {
      content = fsSync.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    let inEntry = false;
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('[')) {
        inEntry = trimmed === '[Desktop Entry]';
        continue;
      }
      if (inEntry && trimmed.startsWith('Exec=')) {
        const argv = parseDesktopExec(trimmed.slice('Exec='.length).trim());
        if (argv.length > 0) return argv;
      }
    }
  }
  return null;
}

export function spawnAndVerifyLinuxApp(
  command: string,
  args: string[],
  verifyMs: number,
  env: NodeJS.ProcessEnv,
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env,
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8').slice(0, 4096 - stderr.length);
    });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      // Still alive after the verify window: detach fully so the app
      // outlives this client and never blocks its event loop.
      child.stderr?.destroy();
      child.unref();
      resolve(child.pid);
    }, verifyMs);
    child.once('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const detail = signal ? `signal ${signal}` : `exit code ${code ?? 'unknown'}`;
      const firstStderrLine = stderr.trim().split(/\r?\n/)[0]?.trim();
      const hint =
        code === 0
          ? ' (a single-instance app may have handed off to an already-running instance; verify with a screenshot)'
          : '';
      const err = new Error(
        `launch_app: "${command}" exited within ${verifyMs}ms (${detail})${firstStderrLine ? `: ${firstStderrLine}` : ''}${hint}`,
      ) as NodeJS.ErrnoException;
      err.code = 'EARLY_EXIT';
      reject(err);
    });
  });
}

export async function launchLinuxApp(
  target: string,
  args: string[] = [],
  options: LinuxLaunchOptions = {},
): Promise<{ launched: true; appName: string; pid?: number; command: string }> {
  const verifyMs = options.verifyMs ?? LINUX_LAUNCH_VERIFY_MS;
  const env = options.env ?? process.env;
  const attempts: Array<{ command: string; argv: string[] }> = [];
  if (target.endsWith('.desktop')) {
    const argv = resolveDesktopEntryArgv(target, env, options.applicationsDirs);
    if (argv) attempts.push({ command: argv[0]!, argv: [...argv.slice(1), ...args] });
  } else {
    attempts.push({ command: target, argv: args });
    if (!target.includes('/')) {
      const argv = resolveDesktopEntryArgv(target, env, options.applicationsDirs);
      if (argv) attempts.push({ command: argv[0]!, argv: [...argv.slice(1), ...args] });
    }
  }
  let lastError: NodeJS.ErrnoException | undefined;
  for (const attempt of attempts) {
    try {
      const pid = await spawnAndVerifyLinuxApp(attempt.command, attempt.argv, verifyMs, env);
      return { launched: true, appName: target, pid, command: attempt.command };
    } catch (err) {
      lastError = err as NodeJS.ErrnoException;
      // Only a missing command falls through to the desktop-entry attempt;
      // an app that started and died is a real failure, report it as-is.
      if (lastError.code !== 'ENOENT') throw lastError;
    }
  }
  throw new Error(
    `launch_app: "${target}" not found. Supported forms: a command on PATH (e.g. "kwrite"), ` +
      `an executable path, or a desktop-entry id (e.g. "org.kde.kwrite").`,
  );
}

export function normalizeHotkeyCombo(keys: string[]): string {
  return keys
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
    .map((k) => (k === 'command' || k === 'super' ? 'cmd' : k === 'control' ? 'ctrl' : k))
    .join('+');
}

export function normalizeActionName(raw: string): string {
  let clean = raw.trim().toLowerCase();
  if (clean.startsWith('plg_cua_driver_')) {
    clean = clean.slice('plg_cua_driver_'.length);
  }
  const map: Record<string, string> = {
    displays: 'cua_displays',
    cua_displays: 'cua_displays',
    computer_displays: 'cua_displays',
    observe: 'cua_observe',
    cua_observe: 'cua_observe',
    computer_observe: 'cua_observe',
    zoom: 'cua_zoom',
    cua_zoom: 'cua_zoom',
    computer_zoom: 'cua_zoom',
    act: 'cua_act',
    cua_act: 'cua_act',
    computer_act: 'cua_act',
    ax_press: 'cua_ax_press',
    cua_ax_press: 'cua_ax_press',
    cua_driver_call: 'cua_driver_call',
    computer_driver: 'cua_driver_call',
    emergency_stop: 'cua_emergency_stop',
    cua_emergency_stop: 'cua_emergency_stop',
    reset_emergency_stop: 'cua_reset_emergency_stop',
    cua_reset_emergency_stop: 'cua_reset_emergency_stop',
    active_window: 'cua_active_window',
    cua_active_window: 'cua_active_window',
    list_windows: 'cua_list_windows',
    cua_list_windows: 'cua_list_windows',
    focus_window: 'cua_focus_window',
    cua_focus_window: 'cua_focus_window',
    launch_app: 'cua_launch_app',
    cua_launch_app: 'cua_launch_app',
    screenshot: 'cua_screenshot',
    cua_screenshot: 'cua_screenshot',
    permissions: 'cua_permissions',
    cua_permissions: 'cua_permissions',
    computer_permissions: 'cua_permissions',
    ui_tree: 'cua_ui_tree',
    cua_ui_tree: 'cua_ui_tree',
    move: 'cua_mouse_move',
    mouse_move: 'cua_mouse_move',
    cua_mouse_move: 'cua_mouse_move',
    click: 'cua_click',
    cua_click: 'cua_click',
    double_click: 'cua_double_click',
    right_click: 'cua_right_click',
    drag: 'cua_drag',
    cua_drag: 'cua_drag',
    scroll: 'cua_scroll',
    cua_scroll: 'cua_scroll',
    type: 'cua_type_text',
    type_text: 'cua_type_text',
    cua_type_text: 'cua_type_text',
    key: 'cua_hotkey',
    hotkey: 'cua_hotkey',
    cua_hotkey: 'cua_hotkey',
    clipboard_read: 'cua_clipboard_read',
    cua_clipboard_read: 'cua_clipboard_read',
    clipboard_write: 'cua_clipboard_write',
    cua_clipboard_write: 'cua_clipboard_write',
    local_exec: 'cua_local_exec',
    cua_local_exec: 'cua_local_exec',
    exec: 'cua_local_exec',
    wait: 'cua_wait',
    cua_wait: 'cua_wait',
    batch: 'cua_batch',
    cua_batch: 'cua_batch',
    computer_batch: 'cua_batch',
    computer_screenshot: 'cua_screenshot',
    computer_click: 'cua_click',
    computer_move: 'cua_mouse_move',
    computer_drag: 'cua_drag',
    computer_type: 'cua_type_text',
    computer_key: 'cua_hotkey',
    computer_scroll: 'cua_scroll',
    computer_wait: 'cua_wait',
    computer_check_permissions: 'cua_permissions',
  };
  return map[clean] ?? clean;
}
