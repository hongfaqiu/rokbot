import os from 'node:os';
import path from 'node:path';
import type { CuaActionLogEntry, CuaActiveTaskSnapshot, CuaDisplayDescriptor, CuaDriverSnapshot, CuaPermissionsDescriptor, DesktopPlatform } from '../../shared/desktop-bridge.js';
import { executeLocalCommand } from '../local-exec.js';
import { isTryCuaToolBlocked, isTryCuaToolReadOnly } from '../trycua-driver-client.js';
import { isHostApprovalToken, LocalToolDeniedError, MUTATING_CUA_ACTIONS, rememberConsumedApproval, type LocalPermissionStore } from '../local-permissions.js';
import { CUA_PLUGIN_ID, CUA_CAPABILITIES, CUA_TOOL_NAMES, CUA_BATCH_ALLOWED_TOOLS, computeScreenByteDiffRatio, type CuaPlatformAdapter, type CuaDriverOptions, DEFAULT_DISPLAY, BLOCKED_HOTKEY_COMBOS, normalizeHotkeyCombo, normalizeActionName } from './helpers.js';
import { createNullSafeAdapter } from './electron-adapter.js';

export class CuaDriver {
  readonly pluginId = CUA_PLUGIN_ID;
  private readonly platform: DesktopPlatform;
  private readonly machineId: string;
  private readonly version: string;
  private readonly maxActionLog: number;
  private readonly maxTextLength: number;
  private readonly adapter: CuaPlatformAdapter;
  private readonly permissionStore?: LocalPermissionStore;
  private readonly userDataDir?: string;
  private readonly onStatusChange?: (snapshot: CuaDriverSnapshot) => void;

  private enabled: boolean;
  private emergencyStopped = false;
  private runningCount = 0;
  private taskSeq = 0;
  private updatedAtMs = Date.now();
  private readonly activeTasks = new Map<string, CuaActiveTaskSnapshot>();
  private readonly logs: CuaActionLogEntry[] = [];
  private activeAbortControllers = new Set<AbortController>();
  private readonly consumedHostApprovals = new Set<string>();

  constructor(options: CuaDriverOptions = {}) {
    this.platform =
      options.platform ??
      (process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win32' : 'linux');
    this.machineId = options.machineId ?? os.hostname() ?? 'desktop-local';
    this.version = options.version ?? '0.1.1';
    this.enabled = options.enabled ?? true;
    this.maxActionLog = Math.max(10, options.maxActionLog ?? 200);
    this.maxTextLength = Math.max(64, options.maxTextLength ?? 10_000);
    this.onStatusChange = options.onStatusChange;
    this.permissionStore = options.permissionStore;
    this.userDataDir = options.userDataDir;
    this.adapter = options.adapter ?? createNullSafeAdapter(this.platform);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getPlatform(): DesktopPlatform {
    return this.platform;
  }

  isEmergencyStopped(): boolean {
    return this.emergencyStopped;
  }

  async setEnabled(enabled: boolean): Promise<CuaDriverSnapshot> {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.abortInFlight();
    }
    this.updatedAtMs = Date.now();
    const snap = await this.getStatus();
    this.onStatusChange?.(snap);
    return snap;
  }

  async emergencyStop(reason = 'user-requested'): Promise<CuaDriverSnapshot> {
    this.emergencyStopped = true;
    this.activeTasks.clear();
    this.abortInFlight();
    this.appendLog({
      id: `cua-${Date.now()}-stop`,
      action: 'emergency_stop',
      timestampMs: Date.now(),
      ok: true,
      durationMs: 0,
      summary: `Emergency stop triggered (${reason})`,
    });
    this.updatedAtMs = Date.now();
    const snap = await this.getStatus();
    this.onStatusChange?.(snap);
    return snap;
  }

  async resetEmergencyStop(): Promise<CuaDriverSnapshot> {
    this.emergencyStopped = false;
    this.updatedAtMs = Date.now();
    const snap = await this.getStatus();
    this.onStatusChange?.(snap);
    return snap;
  }

  getActionLog(): CuaActionLogEntry[] {
    return [...this.logs];
  }

  async getDisplays(): Promise<CuaDisplayDescriptor[]> {
    const list = await this.adapter.getDisplays();
    return list.length > 0 ? list : [DEFAULT_DISPLAY];
  }

  async getPermissions(): Promise<CuaPermissionsDescriptor> {
    return this.adapter.getPermissions();
  }

  async openPermissionSettings(kind: 'screenRecording' | 'accessibility'): Promise<boolean> {
    return this.adapter.openPermissionSettings(kind);
  }

  private getOrderedActiveTasks(): CuaActiveTaskSnapshot[] {
    return [...this.activeTasks.values()].sort((a, b) => a.startedAtMs - b.startedAtMs);
  }

  async getStatus(): Promise<CuaDriverSnapshot> {
    const [displays, permissions] = await Promise.all([
      this.getDisplays().catch(() => [DEFAULT_DISPLAY]),
      this.getPermissions().catch(
        (): CuaPermissionsDescriptor => ({
          accessibility: 'not-determined',
          screenRecording: 'not-determined',
          canPrompt: true,
        }),
      ),
    ]);
    const ordered = this.getOrderedActiveTasks();
    return {
      pluginId: CUA_PLUGIN_ID,
      enabled: this.enabled,
      available: true,
      running: !this.emergencyStopped && this.runningCount > 0,
      emergencyStopped: this.emergencyStopped,
      platform: this.platform,
      machineId: this.machineId,
      version: this.version,
      mode: 'native',
      engine:
        this.adapter.engine ??
        (this.platform === 'darwin'
          ? 'electron-cgevent'
          : this.platform === 'win32'
            ? 'win32-sendinput'
            : 'x11-xdotool'),
      capabilities: [...new Set([...CUA_CAPABILITIES, ...(this.adapter.capabilities ?? [])])],
      permissions,
      displays,
      actionLogCount: this.logs.length,
      updatedAtMs: this.updatedAtMs,
      ...(ordered.length > 0
        ? {
            activeTask: { ...ordered[0]! },
            activeTasks: ordered.map((t) => ({ ...t })),
          }
        : {}),
    };
  }

  private emitStatusSnapshot(): void {
    this.updatedAtMs = Date.now();
    if (!this.onStatusChange) return;
    void this.getStatus()
      .then((snap) => this.onStatusChange?.(snap))
      .catch(() => undefined);
  }

  private setActiveTaskEntry(taskId: string, next: CuaActiveTaskSnapshot | undefined): void {
    if (next) {
      this.activeTasks.set(taskId, next);
    } else {
      this.activeTasks.delete(taskId);
    }
    this.emitStatusSnapshot();
  }

  listPluginDescriptor() {
    return {
      id: CUA_PLUGIN_ID,
      name: 'CUA 图形驱动 / CUA GUI Driver',
      description: 'Built-in cleanroom desktop screen, accessibility tree, pointer, keyboard & clipboard driver.',
      version: this.version,
      enabled: this.enabled,
      running: !this.emergencyStopped && this.enabled,
      hasUi: false,
      capabilities: [...new Set([...CUA_CAPABILITIES, ...(this.adapter.capabilities ?? [])])],
      tools: CUA_TOOL_NAMES.map((name) => ({
        name,
        namespacedName: `plg_cua_driver_${name}`,
        description: `Desktop CUA action ${name}`,
        inputSchema: { type: 'object' },
      })),
    };
  }

  async executeCommand(
    toolOrAction: string,
    rawArgs: Record<string, unknown> = {},
    execOpts?: {
      skipPermissionCheck?: boolean;
      allowHostApprovalToken?: boolean;
      agentId?: string;
      conversationAgentId?: string;
      silent?: boolean;
    },
  ): Promise<Record<string, unknown>> {
    const action = normalizeActionName(toolOrAction);
    const startedAt = Date.now();

    // Control commands always bypass emergencyStopped/enabled locks.
    if (action === 'cua_emergency_stop') {
      const reason = typeof rawArgs.reason === 'string' && rawArgs.reason.trim() ? rawArgs.reason.trim() : 'remote-stop';
      await this.emergencyStop(reason);
      return { ok: true, action, emergencyStopped: true, durationMs: Date.now() - startedAt };
    }
    if (action === 'cua_reset_emergency_stop') {
      await this.resetEmergencyStop();
      return { ok: true, action, emergencyStopped: false, durationMs: Date.now() - startedAt };
    }

    // Read-only status/permission queries are allowed even when emergencyStopped is true.
    const isReadOnlyMeta = action === 'cua_permissions' || action === 'cua_displays';
    let isDriverCallMutating = false;
    if (action === 'cua_driver_call') {
      const subTool = typeof rawArgs.tool === 'string' ? rawArgs.tool.trim() : '';
      if (!subTool) {
        throw new Error('cua_driver_call requires a non-empty "tool" name');
      }
      if (isTryCuaToolBlocked(subTool)) {
        throw new Error(`cua-driver tool "${subTool}" is blocked by RokBot safety policy`);
      }
      const subArgs =
        rawArgs.args && typeof rawArgs.args === 'object' && !Array.isArray(rawArgs.args)
          ? (rawArgs.args as Record<string, unknown>)
          : {};
      isDriverCallMutating = !isTryCuaToolReadOnly(subTool, subArgs);
    }
    if (!this.enabled && !isReadOnlyMeta) {
      throw new Error('CUA driver is disabled');
    }
    if (this.emergencyStopped && !isReadOnlyMeta) {
      throw new Error('CUA driver halted by emergency stop');
    }

    if (this.permissionStore && !execOpts?.skipPermissionCheck) {
      const isMutating =
        action === 'cua_driver_call' ? isDriverCallMutating : MUTATING_CUA_ACTIONS.has(action);
      const approvalId = typeof rawArgs.approvalId === 'string' ? rawArgs.approvalId : undefined;
      const mode = await this.permissionStore.getPermission();
      if (
        execOpts?.allowHostApprovalToken &&
        mode === 'ask' &&
        isMutating &&
        !isReadOnlyMeta &&
        isHostApprovalToken(approvalId)
      ) {
        if (!rememberConsumedApproval(this.consumedHostApprovals, approvalId)) {
          throw new LocalToolDeniedError(
            'LOCAL_TOOL_DENIED',
            'Approval token already used.',
            action,
            'ask',
          );
        }
      } else {
        const appName = typeof rawArgs.appName === 'string' ? rawArgs.appName.trim() : undefined;
        const target =
          appName ||
          (typeof rawArgs.path === 'string' ? rawArgs.path.trim() : undefined) ||
          (typeof rawArgs.title === 'string' ? rawArgs.title.trim() : undefined) ||
          (action === 'cua_local_exec' && typeof rawArgs.command === 'string'
            ? rawArgs.command.trim().slice(0, 200)
            : undefined);
        await this.permissionStore.checkAndConsume({
          tool: action,
          target,
          appName,
          approvalId,
          isReadOnlyMeta,
          isMutating,
        });
      }
    }

    const controller = new AbortController();
    const isSilent = execOpts?.silent === true;
    const isMetaRead = action === 'cua_displays' || action === 'cua_permissions';
    const trackTask = !isMetaRead && !isSilent;
    const agentId =
      typeof execOpts?.agentId === 'string' && execOpts.agentId.trim()
        ? execOpts.agentId.trim()
        : undefined;
    const conversationAgentId =
      typeof execOpts?.conversationAgentId === 'string' && execOpts.conversationAgentId.trim()
        ? execOpts.conversationAgentId.trim()
        : undefined;
    const taskId = trackTask ? `task-${++this.taskSeq}` : undefined;
    const taskCtx =
      trackTask && taskId
        ? { taskId, startedAtMs: startedAt, agentId, conversationAgentId }
        : undefined;

    if (!isSilent) {
      this.activeAbortControllers.add(controller);
    }
    if (trackTask && taskId) {
      this.runningCount += 1;
      this.setActiveTaskEntry(taskId, {
        action,
        summary:
          typeof rawArgs.stepSummary === 'string' && rawArgs.stepSummary.trim()
            ? rawArgs.stepSummary.trim().slice(0, 120)
            : summarizeAction(action, rawArgs),
        startedAtMs: startedAt,
        ...(agentId ? { agentId } : {}),
        ...(conversationAgentId ? { conversationAgentId } : {}),
      });
    }

    try {
      const result = await this.dispatchAction(action, rawArgs, controller.signal, taskCtx);
      const durationMs = Math.max(0, Date.now() - startedAt);
      this.appendLog({
        id: `cua-${startedAt}-${Math.random().toString(36).slice(2, 7)}`,
        action,
        timestampMs: startedAt,
        ok: true,
        durationMs,
        summary: summarizeAction(action, rawArgs),
      });
      this.updatedAtMs = Date.now();
      return { ok: true, action, durationMs, ...result };
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const message = err instanceof Error ? err.message : String(err);
      this.appendLog({
        id: `cua-${startedAt}-${Math.random().toString(36).slice(2, 7)}`,
        action,
        timestampMs: startedAt,
        ok: false,
        durationMs,
        summary: summarizeAction(action, rawArgs),
        error: message,
      });
      this.updatedAtMs = Date.now();
      throw err;
    } finally {
      if (!isSilent) {
        this.activeAbortControllers.delete(controller);
      }
      if (trackTask && taskId) {
        this.runningCount = Math.max(0, this.runningCount - 1);
        this.setActiveTaskEntry(taskId, undefined);
      }
    }
  }

  private abortInFlight(): void {
    for (const ctrl of this.activeAbortControllers) {
      ctrl.abort();
    }
    this.activeAbortControllers.clear();
  }

  private appendLog(entry: CuaActionLogEntry): void {
    this.logs.push(entry);
    if (this.logs.length > this.maxActionLog) {
      this.logs.splice(0, this.logs.length - this.maxActionLog);
    }
  }

  private async resolveCoordinates(
    x: unknown,
    y: unknown,
    coordinateSpace?: unknown,
    displayId?: string,
  ): Promise<{ x: number; y: number }> {
    const rawX = Number(x);
    const rawY = Number(y);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      throw new Error(`Invalid pointer coordinates: (${String(x)}, ${String(y)})`);
    }
    const displays = await this.getDisplays();
    if (coordinateSpace === 'normalized') {
      const disp =
        (displayId ? displays.find((d) => d.id === displayId) : undefined) ??
        displays.find((d) => d.isPrimary) ??
        displays[0] ??
        DEFAULT_DISPLAY;
      const cx = Math.max(0, Math.min(999, rawX));
      const cy = Math.max(0, Math.min(999, rawY));
      return {
        x: Math.round(disp.x + (cx / 999) * Math.max(1, disp.width - 1)),
        y: Math.round(disp.y + (cy / 999) * Math.max(1, disp.height - 1)),
      };
    }
    const insideAny = displays.some(
      (d) =>
        rawX >= d.x - 16 &&
        rawY >= d.y - 16 &&
        rawX <= d.x + d.width + 16 &&
        rawY <= d.y + d.height + 16,
    );
    if (!insideAny) {
      throw new Error(`Pointer coordinates (${rawX}, ${rawY}) fall outside available display bounds`);
    }
    return { x: Math.round(rawX), y: Math.round(rawY) };
  }

  private async assertValidCoordinates(x: unknown, y: unknown): Promise<{ x: number; y: number }> {
    return await this.resolveCoordinates(x, y);
  }

  private async dispatchAction(
    action: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    taskCtx?: {
      taskId: string;
      startedAtMs: number;
      agentId?: string;
      conversationAgentId?: string;
    },
  ): Promise<Record<string, unknown>> {
    if (signal.aborted) {
      throw new Error('CUA action aborted');
    }

    switch (action) {
      case 'cua_displays': {
        const displays = await this.getDisplays();
        return { displays };
      }

      case 'cua_observe': {
        const displays = await this.getDisplays();
        const displayId = typeof args.displayId === 'string' ? args.displayId : undefined;
        const display =
          (displayId ? displays.find((d) => d.id === displayId) : undefined) ??
          displays.find((d) => d.isPrimary) ??
          displays[0] ??
          DEFAULT_DISPLAY;
        const format = args.format === 'png' ? 'png' : 'jpeg';
        const quality = Math.min(100, Math.max(10, Math.round(Number(args.quality ?? 80))));
        const shot = await this.adapter.captureScreen({ display, format, quality });
        const activeWindow = await this.adapter.getActiveWindow().catch(() => null);
        let uiTree: unknown;
        if (args.includeUiTree === true) {
          const maxDepth = Math.min(8, Math.max(1, Math.round(Number(args.maxDepth ?? 6))));
          const maxNodes = Math.min(500, Math.max(10, Math.round(Number(args.maxNodes ?? 120))));
          uiTree = await this.adapter.getUiTree({ maxDepth, maxNodes }).catch(() => ({ appName: '', windowTitle: '', nodes: [] }));
        }
        return {
          screenshotBase64: shot.base64,
          mimeType: shot.mimeType,
          width: shot.width,
          height: shot.height,
          logicalWidth: display.width,
          logicalHeight: display.height,
          scaleFactor: display.scaleFactor,
          displayId: display.id,
          displays,
          activeWindow,
          coordinateSpaces: ['logical', 'normalized (0-999)'],
          ...(uiTree !== undefined ? { uiTree } : {}),
        };
      }

      case 'cua_zoom': {
        const displays = await this.getDisplays();
        const displayId = typeof args.displayId === 'string' ? args.displayId : undefined;
        const display =
          (displayId ? displays.find((d) => d.id === displayId) : undefined) ??
          displays.find((d) => d.isPrimary) ??
          displays[0] ??
          DEFAULT_DISPLAY;
        const format = args.format === 'png' ? 'png' : 'jpeg';
        const quality = Math.min(100, Math.max(10, Math.round(Number(args.quality ?? 85))));
        const rawX = Number(args.x);
        const rawY = Number(args.y);
        const rawW = Number(args.width);
        const rawH = Number(args.height);
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || !Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
          throw new Error('cua_zoom requires positive width/height and finite x/y');
        }
        let cropX: number;
        let cropY: number;
        let cropW: number;
        let cropH: number;
        if (args.coordinateSpace === 'normalized') {
          cropX = Math.round((Math.max(0, Math.min(999, rawX)) / 999) * display.width);
          cropY = Math.round((Math.max(0, Math.min(999, rawY)) / 999) * display.height);
          cropW = Math.max(1, Math.round((Math.max(1, Math.min(1000, rawW)) / 999) * display.width));
          cropH = Math.max(1, Math.round((Math.max(1, Math.min(1000, rawH)) / 999) * display.height));
        } else {
          cropX = Math.round(rawX - display.x);
          cropY = Math.round(rawY - display.y);
          cropW = Math.round(rawW);
          cropH = Math.round(rawH);
        }
        cropX = Math.max(0, Math.min(display.width - 1, cropX));
        cropY = Math.max(0, Math.min(display.height - 1, cropY));
        cropW = Math.max(1, Math.min(display.width - cropX, cropW));
        cropH = Math.max(1, Math.min(display.height - cropY, cropH));
        const targetWidth =
          typeof args.targetWidth === 'number' && Number.isFinite(args.targetWidth)
            ? Math.min(2560, Math.max(64, Math.round(args.targetWidth)))
            : Math.min(2048, Math.max(cropW, 1024));
        const crop = { x: cropX, y: cropY, width: cropW, height: cropH };
        const shot = await this.adapter.captureScreen({ display, format: 'png', quality: 100, crop, targetWidth });
        let outBase64 = shot.base64;
        let outMime = shot.mimeType;
        let outW = shot.width;
        let outH = shot.height;
        let cropApplied = Boolean(shot.cropBounds);
        if (!cropApplied && this.adapter.cropAndScale) {
          const cropped = await this.adapter.cropAndScale(
            shot.base64,
            shot.mimeType,
            crop,
            { width: display.width, height: display.height },
            { targetWidth, format, quality },
          );
          outBase64 = cropped.base64;
          outMime = cropped.mimeType;
          outW = cropped.width;
          outH = cropped.height;
          cropApplied = cropped.cropApplied;
        }
        return {
          screenshotBase64: outBase64,
          mimeType: outMime,
          width: outW,
          height: outH,
          logicalWidth: display.width,
          logicalHeight: display.height,
          fullWidth: display.width,
          fullHeight: display.height,
          cropBounds: { x: display.x + cropX, y: display.y + cropY, width: cropW, height: cropH },
          cropApplied,
          coordinateSpace: 'logical',
          displayId: display.id,
        };
      }

      case 'cua_ax_press': {
        const res = this.adapter.axPress
          ? await this.adapter.axPress({
              pid: typeof args.pid === 'number' ? args.pid : undefined,
              role: typeof args.role === 'string' ? args.role : undefined,
              title: typeof args.title === 'string' ? args.title : undefined,
              x: typeof args.x === 'number' ? args.x : undefined,
              y: typeof args.y === 'number' ? args.y : undefined,
              elementToken:
                typeof args.elementToken === 'string'
                  ? args.elementToken
                  : typeof args.element_token === 'string'
                    ? args.element_token
                    : undefined,
              windowId:
                typeof args.windowId === 'string'
                  ? args.windowId
                  : typeof args.window_id === 'string' || typeof args.window_id === 'number'
                    ? String(args.window_id)
                    : undefined,
            })
          : { ok: false, fallbackRequired: true, detail: 'AXPress unavailable' };
        if (res.ok) return { ...res, method: 'ax-press' };
        if (args.fallbackToClick !== false && typeof args.x === 'number' && typeof args.y === 'number') {
          const pt = await this.resolveCoordinates(args.x, args.y, args.coordinateSpace, typeof args.displayId === 'string' ? args.displayId : undefined);
          await this.adapter.mouseClick(pt.x, pt.y, 'left', 1);
          return { ok: true, pressed: false, method: 'click-fallback', x: pt.x, y: pt.y, detail: res.detail };
        }
        return { ok: false, fallbackRequired: res.fallbackRequired !== false, detail: res.detail };
      }

      case 'cua_driver_call': {
        const subTool = typeof args.tool === 'string' ? args.tool.trim() : '';
        if (!subTool) {
          throw new Error('cua_driver_call requires a non-empty "tool" name');
        }
        if (isTryCuaToolBlocked(subTool)) {
          throw new Error(`cua-driver tool "${subTool}" is blocked by RokBot safety policy`);
        }
        if (!this.adapter.callTryCuaDriver) {
          throw new Error('cua-driver (trycua/cua) is not installed on this desktop. Use computer_observe/computer_act instead.');
        }
        const subArgs =
          args.args && typeof args.args === 'object' && !Array.isArray(args.args)
            ? (args.args as Record<string, unknown>)
            : {};
        const timeoutMs =
          typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs)
            ? Math.min(120_000, Math.max(1_000, Math.round(args.timeoutMs)))
            : undefined;
        const res = await this.adapter.callTryCuaDriver(subTool, subArgs, { timeoutMs, signal });
        return {
          ok: res.ok,
          engine: 'trycua-driver',
          tool: subTool,
          ...(res.text !== undefined ? { text: res.text } : {}),
          ...(res.structured ? { structured: res.structured } : {}),
          ...(res.screenshotBase64
            ? {
                screenshotBase64: res.screenshotBase64,
                mimeType: res.mimeType ?? 'image/png',
                ...(res.width !== undefined ? { width: res.width } : {}),
                ...(res.height !== undefined ? { height: res.height } : {}),
                ...(res.logicalWidth !== undefined ? { logicalWidth: res.logicalWidth } : {}),
                ...(res.logicalHeight !== undefined ? { logicalHeight: res.logicalHeight } : {}),
              }
            : {}),
          ...(res.isError ? { isError: true, error: res.error ?? res.text ?? 'cua-driver error' } : {}),
        };
      }

      case 'cua_double_click': {
        const pt = await this.resolveCoordinates(args.x, args.y, args.coordinateSpace, typeof args.displayId === 'string' ? args.displayId : undefined);
        await this.adapter.mouseClick(pt.x, pt.y, 'left', 2);
        return { x: pt.x, y: pt.y, button: 'left', clickCount: 2 };
      }

      case 'cua_right_click': {
        const pt = await this.resolveCoordinates(args.x, args.y, args.coordinateSpace, typeof args.displayId === 'string' ? args.displayId : undefined);
        await this.adapter.mouseClick(pt.x, pt.y, 'right', 1);
        return { x: pt.x, y: pt.y, button: 'right', clickCount: 1 };
      }

      case 'cua_act': {
        const rawActions = Array.isArray(args.actions)
          ? (args.actions as Record<string, unknown>[])
          : args.action
            ? [args]
            : [];
        if (rawActions.length === 0) {
          throw new Error('cua_act requires either actions[] or a single action field');
        }
        if (rawActions.length > 20) {
          throw new Error('cua_act supports at most 20 actions per call');
        }
        const displays = await this.getDisplays();
        const displayId = typeof args.displayId === 'string' ? args.displayId : undefined;
        const display =
          (displayId ? displays.find((d) => d.id === displayId) : undefined) ??
          displays.find((d) => d.isPrimary) ??
          displays[0] ??
          DEFAULT_DISPLAY;
        const captureAfter = args.captureAfter !== false;
        const finalFormat = args.format === 'png' ? 'png' : 'jpeg';
        const finalQuality = Math.min(100, Math.max(10, Math.round(Number(args.quality ?? 80))));
        const settleMs =
          typeof args.settleMs === 'number' && Number.isFinite(args.settleMs)
            ? Math.min(3000, Math.max(0, Math.round(args.settleMs)))
            : 150;
        const stepResults: Array<{
          index: number;
          action: string;
          intent?: string;
          ok: boolean;
          result?: Record<string, unknown>;
          error?: string;
          changed?: boolean;
        }> = [];
        let stoppedReason: 'completed' | 'no_visible_change' | 'step_error' | 'aborted' = 'completed';
        let stoppedAtStep: number | undefined;
        let lastStepSlept = false;
        let lastStepAction = '';

        for (let i = 0; i < rawActions.length; i++) {
          if (signal.aborted) {
            stoppedReason = 'aborted';
            stoppedAtStep = i;
            break;
          }
          const step = rawActions[i]!;
          const stepAction = normalizeActionName(String(step.action ?? step.tool ?? ''));
          if (!CUA_BATCH_ALLOWED_TOOLS.has(stepAction)) {
            stepResults.push({
              index: i,
              action: stepAction,
              ok: false,
              error: `Tool not allowed in computer_act: ${stepAction}`,
            });
            stoppedReason = 'step_error';
            stoppedAtStep = i;
            break;
          }
          lastStepAction = stepAction;
          lastStepSlept = false;
          const intent =
            typeof step.intent === 'string' && step.intent.trim()
              ? step.intent.trim()
              : typeof args.stepSummary === 'string' && args.stepSummary.trim()
                ? args.stepSummary.trim()
                : `${stepAction} (${i + 1}/${rawActions.length})`;
          if (taskCtx) {
            this.setActiveTaskEntry(taskCtx.taskId, {
              action: 'cua_act',
              summary: intent,
              startedAtMs: taskCtx.startedAtMs,
              stepIndex: i + 1,
              totalSteps: rawActions.length,
              ...(taskCtx.agentId ? { agentId: taskCtx.agentId } : {}),
              ...(taskCtx.conversationAgentId ? { conversationAgentId: taskCtx.conversationAgentId } : {}),
            });
          }
          const stepArgs: Record<string, unknown> = {
            ...step,
            coordinateSpace: step.coordinateSpace ?? args.coordinateSpace,
            displayId: step.displayId ?? displayId,
          };
          const expectChange = step.expectChange === true;
          const delayMs =
            typeof step.delayMs === 'number' && Number.isFinite(step.delayMs)
              ? Math.min(5000, Math.max(0, Math.round(step.delayMs)))
              : expectChange
                ? 150
                : 0;
          let beforeShot: string | null = null;
          if (expectChange) {
            beforeShot = await this.adapter
              .captureScreen({ display, format: 'jpeg', quality: 50 })
              .then((s) => s.base64)
              .catch(() => null);
          }
          try {
            const out = await this.dispatchAction(stepAction, stepArgs, signal);
            if (delayMs > 0 && !signal.aborted) {
              await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, delayMs);
                t.unref?.();
              });
              lastStepSlept = true;
            }
            let changed: boolean | undefined;
            if (expectChange && beforeShot) {
              const afterShot = await this.adapter
                .captureScreen({ display, format: 'jpeg', quality: 50 })
                .then((s) => s.base64)
                .catch(() => null);
              if (afterShot) {
                changed = computeScreenByteDiffRatio(beforeShot, afterShot) > 0.005;
              }
            }
            stepResults.push({
              index: i,
              action: stepAction,
              intent,
              ok: out.ok !== false,
              result: out,
              ...(changed !== undefined ? { changed } : {}),
            });
            if (expectChange && changed === false) {
              stoppedReason = 'no_visible_change';
              stoppedAtStep = i;
              break;
            }
          } catch (err) {
            stepResults.push({
              index: i,
              action: stepAction,
              intent,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
            stoppedReason = 'step_error';
            stoppedAtStep = i;
            break;
          }
        }

        if (
          captureAfter &&
          stoppedReason === 'completed' &&
          settleMs > 0 &&
          !lastStepSlept &&
          lastStepAction !== 'cua_wait' &&
          !signal.aborted
        ) {
          await new Promise<void>((resolve) => {
            const onAbort = () => {
              clearTimeout(t);
              resolve();
            };
            const t = setTimeout(() => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            }, settleMs);
            t.unref?.();
            signal.addEventListener('abort', onAbort, { once: true });
          });
        }

        const finalShot = captureAfter
          ? await this.adapter.captureScreen({ display, format: finalFormat, quality: finalQuality }).catch(() => null)
          : null;
        return {
          ok: stoppedReason === 'completed' || stoppedReason === 'no_visible_change',
          executedSteps: stepResults.length,
          totalSteps: rawActions.length,
          stoppedReason,
          ...(stoppedAtStep !== undefined ? { stoppedAtStep } : {}),
          stepResults,
          ...(finalShot
            ? {
                screenshotBase64: finalShot.base64,
                mimeType: finalShot.mimeType,
                width: finalShot.width,
                height: finalShot.height,
                logicalWidth: display.width,
                logicalHeight: display.height,
                scaleFactor: display.scaleFactor,
                displayId: display.id,
              }
            : {}),
        };
      }

      case 'cua_permissions': {
        const permissions = await this.getPermissions();
        return { permissions };
      }

      case 'cua_active_window': {
        const window = await this.adapter.getActiveWindow();
        // Mirror under `data`: legacy Host relays only pass through
        // whitelisted fields plus `data`/`metadata`.
        return { window, data: { window } };
      }

      case 'cua_local_exec': {
        const command = typeof args.command === 'string' ? args.command.trim() : '';
        if (!command) {
          throw new Error('local_exec requires a non-empty command');
        }
        // Permission was already checked in executeCommand (cua_local_exec is
        // a mutating action, target = command). executeLocalCommand adds the
        // sensitive-path guard for cwd and path-like arguments; do not pass
        // permissionStore again or a one-shot approval would be consumed twice.
        const res = await executeLocalCommand(
          {
            command,
            args: Array.isArray(args.args)
              ? args.args.filter((a): a is string => typeof a === 'string')
              : undefined,
            cwd: typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : undefined,
            timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
            maxOutputBytes:
              typeof args.maxOutputBytes === 'number' ? args.maxOutputBytes : undefined,
          },
          { userDataDir: this.userDataDir },
        );
        const data = {
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr,
          timedOut: res.timedOut,
          truncated: res.truncated,
        };
        // `data` survives any Host relay whitelist; top-level duplicates are
        // for direct/local callers. Non-zero exit is an honest failure.
        return { ok: res.exitCode === 0 && !res.timedOut, ...data, data };
      }

      case 'cua_list_windows': {
        const windows = await this.adapter.listWindows();
        return { windows };
      }

      case 'cua_focus_window': {
        const windowId = typeof args.windowId === 'string' ? args.windowId : undefined;
        const appName = typeof args.appName === 'string' ? args.appName : undefined;
        const title = typeof args.title === 'string' ? args.title : undefined;
        if (!windowId && !appName && !title) {
          throw new Error('focus_window requires windowId, appName, or title');
        }
        const focused = await this.adapter.focusWindow({ windowId, appName, title });
        return { focused };
      }

      case 'cua_launch_app': {
        const appName = typeof args.appName === 'string' ? args.appName.trim() : undefined;
        const appPath = typeof args.path === 'string' ? args.path.trim() : undefined;
        const launchArgs = Array.isArray(args.args)
          ? args.args.filter((a): a is string => typeof a === 'string')
          : undefined;
        if (!appName && !appPath) {
          throw new Error('launch_app requires appName or path');
        }
        const res = await this.adapter.launchApp({ appName, path: appPath, args: launchArgs });
        return res;
      }

      case 'cua_screenshot': {
        const displays = await this.getDisplays();
        const displayId = typeof args.displayId === 'string' ? args.displayId : undefined;
        const display = (displayId ? displays.find((d) => d.id === displayId) : undefined) ??
          displays.find((d) => d.isPrimary) ??
          displays[0] ??
          DEFAULT_DISPLAY;
        const format = args.format === 'jpeg' ? 'jpeg' : 'png';
        const quality =
          typeof args.quality === 'number' && Number.isFinite(args.quality)
            ? Math.min(100, Math.max(10, Math.round(args.quality)))
            : 90;
        const shot = await this.adapter.captureScreen({ display, format, quality });
        const dataUrl = `data:${shot.mimeType};base64,${shot.base64}`;
        return {
          screenshotBase64: shot.base64,
          dataUrl,
          mimeType: shot.mimeType,
          width: shot.width,
          height: shot.height,
          scaleFactor: display.scaleFactor,
          displayId: display.id,
        };
      }

      case 'cua_ui_tree': {
        const maxDepth =
          typeof args.maxDepth === 'number' && Number.isFinite(args.maxDepth)
            ? Math.min(8, Math.max(1, Math.round(args.maxDepth)))
            : 4;
        const maxNodes =
          typeof args.maxNodes === 'number' && Number.isFinite(args.maxNodes)
            ? Math.min(500, Math.max(10, Math.round(args.maxNodes)))
            : 120;
        const tree = await this.adapter.getUiTree({ maxDepth, maxNodes });
        return tree;
      }

      case 'cua_mouse_move': {
        const { x, y } = await this.resolveCoordinates(
          args.x,
          args.y,
          args.coordinateSpace,
          typeof args.displayId === 'string' ? args.displayId : undefined,
        );
        await this.adapter.mouseMove(x, y);
        return { x, y };
      }

      case 'cua_click': {
        const { x, y } = await this.resolveCoordinates(
          args.x,
          args.y,
          args.coordinateSpace,
          typeof args.displayId === 'string' ? args.displayId : undefined,
        );
        const button =
          args.button === 'right' ? 'right' : args.button === 'middle' ? 'middle' : 'left';
        const clickCountRaw = Number(args.clickCount ?? 1);
        const clickCount: 1 | 2 | 3 = clickCountRaw >= 3 ? 3 : clickCountRaw === 2 ? 2 : 1;
        await this.adapter.mouseClick(x, y, button, clickCount);
        return { x, y, button, clickCount };
      }

      case 'cua_drag': {
        const dispId = typeof args.displayId === 'string' ? args.displayId : undefined;
        const from = await this.resolveCoordinates(args.fromX, args.fromY, args.coordinateSpace, dispId);
        const to = await this.resolveCoordinates(args.toX, args.toY, args.coordinateSpace, dispId);
        const button = args.button === 'right' ? 'right' : 'left';
        const durationMs =
          typeof args.durationMs === 'number' && Number.isFinite(args.durationMs)
            ? Math.min(5000, Math.max(0, Math.round(args.durationMs)))
            : 250;
        await this.adapter.mouseDrag(from.x, from.y, to.x, to.y, button, durationMs);
        return { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, button, durationMs };
      }

      case 'cua_scroll': {
        const { x, y } = await this.resolveCoordinates(
          args.x ?? 0,
          args.y ?? 0,
          args.coordinateSpace,
          typeof args.displayId === 'string' ? args.displayId : undefined,
        );
        const dir = typeof args.direction === 'string' ? args.direction.trim().toLowerCase() : '';
        let deltaX: number;
        let deltaY: number;
        if (dir === 'down' || dir === 'up' || dir === 'left' || dir === 'right') {
          const amountRaw = Number(args.amount ?? 3);
          const amount = Number.isFinite(amountRaw) ? Math.max(1, Math.min(30, amountRaw)) : 3;
          const px = Math.round(amount * 120);
          deltaX = dir === 'right' ? -px : dir === 'left' ? px : 0;
          deltaY = dir === 'down' ? -px : dir === 'up' ? px : 0;
        } else {
          deltaX = Number.isFinite(Number(args.deltaX)) ? Math.round(Number(args.deltaX)) : 0;
          deltaY = Number.isFinite(Number(args.deltaY)) ? Math.round(Number(args.deltaY)) : -240;
        }
        await this.adapter.mouseScroll(x, y, deltaX, deltaY);
        return { x, y, deltaX, deltaY };
      }

      case 'cua_type_text': {
        const text = typeof args.text === 'string' ? args.text : '';
        if (!text) {
          throw new Error('type_text requires non-empty text');
        }
        if (text.length > this.maxTextLength) {
          throw new Error(`Text length ${text.length} exceeds safety limit (${this.maxTextLength})`);
        }
        const delayMs =
          typeof args.delayMs === 'number' && Number.isFinite(args.delayMs)
            ? Math.min(200, Math.max(0, Math.round(args.delayMs)))
            : 0;
        const typeResult = await this.adapter.typeText(text, delayMs);
        return {
          typedLength: text.length,
          ...(typeResult?.method ? { method: typeResult.method } : {}),
        };
      }

      case 'cua_hotkey': {
        let keys: string[] = [];
        if (Array.isArray(args.keys)) {
          keys = args.keys.filter((k): k is string => typeof k === 'string' && k.trim().length > 0);
        } else if (typeof args.key === 'string' && args.key.trim()) {
          const mods = Array.isArray(args.modifiers)
            ? args.modifiers.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            : [];
          keys = [...mods, args.key.trim()];
        }
        if (keys.length === 0) {
          throw new Error('hotkey requires non-empty keys');
        }
        const combo = normalizeHotkeyCombo(keys);
        if (BLOCKED_HOTKEY_COMBOS.has(combo) && args.allowDangerous !== true) {
          throw new Error(`Safety guard blocked dangerous hotkey: ${combo}`);
        }
        await this.adapter.hotkey(keys);
        return { keys };
      }

      case 'cua_clipboard_read': {
        const text = await this.adapter.clipboardRead();
        return { text };
      }

      case 'cua_clipboard_write': {
        const text = typeof args.text === 'string' ? args.text : '';
        if (text.length > this.maxTextLength * 10) {
          throw new Error('Clipboard text exceeds safety limit');
        }
        await this.adapter.clipboardWrite(text);
        return { length: text.length };
      }

      case 'cua_wait': {
        const durationMs = Math.min(30_000, Math.max(0, Math.round(Number(args.durationMs ?? 500))));
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          }, durationMs);
          const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('CUA wait aborted by emergency stop'));
          };
          signal.addEventListener('abort', onAbort, { once: true });
        });
        return { waitedMs: durationMs };
      }

      case 'cua_batch': {
        const rawSteps = args.steps;
        if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
          throw new Error('cua_batch requires a non-empty steps array');
        }
        if (rawSteps.length > 20) {
          throw new Error('cua_batch supports at most 20 steps per call');
        }
        const displays = await this.getDisplays();
        const displayId = typeof args.displayId === 'string' ? args.displayId : undefined;
        const display =
          (displayId ? displays.find((d) => d.id === displayId) : undefined) ??
          displays.find((d) => d.isPrimary) ??
          displays[0] ??
          DEFAULT_DISPLAY;
        const finalFormat = args.format === 'png' ? 'png' : 'jpeg';
        const finalQuality =
          typeof args.quality === 'number' && Number.isFinite(args.quality)
            ? Math.min(100, Math.max(10, Math.round(args.quality)))
            : 80;
        const batchSummary =
          typeof args.stepSummary === 'string' && args.stepSummary.trim()
            ? args.stepSummary.trim().slice(0, 120)
            : `batch (${rawSteps.length} steps)`;

        const stepResults: Array<{
          index: number;
          tool: string;
          ok: boolean;
          result?: Record<string, unknown>;
          error?: string;
          diffRatio?: number;
        }> = [];
        let stoppedReason: 'completed' | 'no_visible_change' | 'step_error' | 'aborted' = 'completed';
        let stoppedAtStep: number | undefined;
        let lastPreviewDataUrl: string | undefined;

        for (let i = 0; i < rawSteps.length; i++) {
          if (signal.aborted || this.emergencyStopped) {
            stoppedReason = 'aborted';
            stoppedAtStep = i;
            break;
          }
          const rawStep = rawSteps[i] as Record<string, unknown> | null;
          if (!rawStep || typeof rawStep !== 'object') {
            stepResults.push({ index: i, tool: 'invalid', ok: false, error: 'Step must be an object' });
            stoppedReason = 'step_error';
            stoppedAtStep = i;
            break;
          }
          const stepTool = normalizeActionName(String(rawStep.tool ?? ''));
          if (!CUA_BATCH_ALLOWED_TOOLS.has(stepTool)) {
            stepResults.push({
              index: i,
              tool: stepTool,
              ok: false,
              error: `Tool not allowed in cua_batch: ${stepTool}`,
            });
            stoppedReason = 'step_error';
            stoppedAtStep = i;
            break;
          }
          const stepArgs =
            rawStep.args && typeof rawStep.args === 'object' && !Array.isArray(rawStep.args)
              ? (rawStep.args as Record<string, unknown>)
              : {};
          const expectChange = rawStep.expectChange === true || rawStep.expect_change === true;
          const delayMs =
            typeof rawStep.delayMs === 'number' && Number.isFinite(rawStep.delayMs)
              ? Math.min(5000, Math.max(0, Math.round(rawStep.delayMs)))
              : 0;

          if (taskCtx) {
            this.setActiveTaskEntry(taskCtx.taskId, {
              action: 'cua_batch',
              summary: `${batchSummary} · ${i + 1}/${rawSteps.length} ${summarizeAction(stepTool, stepArgs)}`,
              startedAtMs: taskCtx.startedAtMs,
              stepIndex: i + 1,
              totalSteps: rawSteps.length,
              ...(lastPreviewDataUrl ? { previewDataUrl: lastPreviewDataUrl } : {}),
              ...(taskCtx.agentId ? { agentId: taskCtx.agentId } : {}),
              ...(taskCtx.conversationAgentId ? { conversationAgentId: taskCtx.conversationAgentId } : {}),
            });
          }

          let beforeBase64: string | undefined;
          if (expectChange) {
            const beforeShot = await this.adapter.captureScreen({ display, format: 'jpeg', quality: 65 });
            beforeBase64 = beforeShot.base64;
            lastPreviewDataUrl = `data:${beforeShot.mimeType};base64,${beforeShot.base64}`;
          }

          try {
            const res = await this.dispatchAction(stepTool, stepArgs, signal);
            if (delayMs > 0 && !signal.aborted) {
              await this.dispatchAction('cua_wait', { durationMs: delayMs }, signal);
            }
            let diffRatio: number | undefined;
            if (expectChange && beforeBase64 !== undefined) {
              const afterShot = await this.adapter.captureScreen({ display, format: 'jpeg', quality: 65 });
              lastPreviewDataUrl = `data:${afterShot.mimeType};base64,${afterShot.base64}`;
              diffRatio = computeScreenByteDiffRatio(beforeBase64, afterShot.base64);
              if (diffRatio <= 0.005) {
                stepResults.push({ index: i, tool: stepTool, ok: true, result: res, diffRatio });
                stoppedReason = 'no_visible_change';
                stoppedAtStep = i;
                break;
              }
            }
            stepResults.push({
              index: i,
              tool: stepTool,
              ok: true,
              result: res,
              ...(diffRatio !== undefined ? { diffRatio } : {}),
            });
          } catch (stepErr) {
            stepResults.push({
              index: i,
              tool: stepTool,
              ok: false,
              error: stepErr instanceof Error ? stepErr.message : String(stepErr),
            });
            stoppedReason = signal.aborted || this.emergencyStopped ? 'aborted' : 'step_error';
            stoppedAtStep = i;
            break;
          }
        }

        const finalShot = await this.adapter
          .captureScreen({ display, format: finalFormat, quality: finalQuality })
          .catch(() => null);
        const finalDataUrl = finalShot ? `data:${finalShot.mimeType};base64,${finalShot.base64}` : undefined;
        if (finalDataUrl && taskCtx) {
          this.setActiveTaskEntry(taskCtx.taskId, {
            action: 'cua_batch',
            summary: batchSummary,
            startedAtMs: taskCtx.startedAtMs,
            stepIndex: stepResults.length,
            totalSteps: rawSteps.length,
            previewDataUrl: finalDataUrl,
            ...(taskCtx.agentId ? { agentId: taskCtx.agentId } : {}),
            ...(taskCtx.conversationAgentId ? { conversationAgentId: taskCtx.conversationAgentId } : {}),
          });
        }
        return {
          ok: stoppedReason === 'completed',
          executedSteps: stepResults.length,
          totalSteps: rawSteps.length,
          stoppedReason,
          ...(stoppedAtStep !== undefined ? { stoppedAtStep } : {}),
          stepResults,
          ...(finalShot
            ? {
                screenshotBase64: finalShot.base64,
                mimeType: finalShot.mimeType,
                width: finalShot.width,
                height: finalShot.height,
                scaleFactor: display.scaleFactor,
                displayId: display.id,
              }
            : {}),
        };
      }

      default:
        throw new Error(`Unsupported CUA action: ${action}`);
    }
  }
}

export function summarizeAction(action: string, args: Record<string, unknown>): string {
  switch (action) {
    case 'cua_click':
      return `click (${String(args.x)}, ${String(args.y)}) ${String(args.button ?? 'left')}`;
    case 'cua_mouse_move':
      return `move (${String(args.x)}, ${String(args.y)})`;
    case 'cua_type_text':
      return `type ${String(typeof args.text === 'string' ? args.text.length : 0)} chars`;
    case 'cua_hotkey':
      return `hotkey ${Array.isArray(args.keys) ? args.keys.join('+') : String(args.key ?? '')}`;
    case 'cua_screenshot':
      return `screenshot ${String(args.displayId ?? 'primary')}`;
    case 'cua_batch':
      return `batch ${String(Array.isArray(args.steps) ? args.steps.length : 0)} steps`;
    case 'cua_driver_call': {
      const subTool = typeof args.tool === 'string' ? args.tool.trim() : '';
      const subArgs =
        args.args && typeof args.args === 'object' && !Array.isArray(args.args)
          ? (args.args as Record<string, unknown>)
          : undefined;
      if (subTool === 'run_steps' && Array.isArray(subArgs?.steps)) {
        return `cua-driver: run_steps (${subArgs.steps.length} steps)`;
      }
      return subTool ? `cua-driver: ${subTool}` : 'cua-driver';
    }
    default:
      return action;
  }
}
